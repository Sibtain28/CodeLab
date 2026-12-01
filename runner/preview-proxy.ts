import { execFile } from "node:child_process";
import { request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { createConnection } from "node:net";
import { promisify } from "node:util";
import { getProjectDevContainerName, sanitizeProjectId } from "./dev-session";

const execFileAsync = promisify(execFile);

// Cache container IPs to avoid running docker inspect on every asset request
const containerIpCache = new Map<string, { ip: string; cachedAt: number }>();
const CACHE_TTL_MS = 60_000;

/**
 * Tests whether a TCP target is reachable from the runner host within timeoutMs.
 */
function canConnectTcp(host: string, port: number, timeoutMs = 400): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.once("timeout", () => done(false));
  });
}

/**
 * Resolves the IP address or host/port target for a container.
 */
export async function resolveContainerTarget(
  containerName: string,
  port: number,
): Promise<{ host: string; port: number; viaExec?: boolean }> {
  // 1. Check if Docker port mapped to host loopback (works on macOS, Windows, and Linux)
  try {
    const { stdout } = await execFileAsync("docker", ["port", containerName, `${port}/tcp`]);
    const lines = stdout.trim().split("\n");
    for (const line of lines) {
      const match = line.match(/(?:127\.0\.0\.1|0\.0\.0\.0):(\d+)/);
      if (match) {
        const mappedPort = parseInt(match[1], 10);
        if (await canConnectTcp("127.0.0.1", mappedPort, 300)) {
          return { host: "127.0.0.1", port: mappedPort };
        }
      }
    }
  } catch {
    // Port not mapped via docker port
  }

  // 2. Check container IP from inspect (works on Linux hosts; test reachability on macOS/Windows)
  let containerIp = containerIpCache.get(containerName)?.ip;
  const cached = containerIpCache.get(containerName);
  if (!cached || Date.now() - cached.cachedAt >= CACHE_TTL_MS) {
    try {
      const { stdout } = await execFileAsync("docker", [
        "inspect",
        "-f",
        "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}",
        containerName,
      ]);
      const ip = stdout.trim();
      if (ip) {
        containerIp = ip;
        containerIpCache.set(containerName, { ip, cachedAt: Date.now() });
      }
    } catch {
      // Docker inspect failed
    }
  }

  if (containerIp && (await canConnectTcp(containerIp, port, 300))) {
    return { host: containerIp, port };
  }

  // 3. Port is not directly routable via docker port or bridge IP (e.g. custom port in macOS Docker VM).
  // Use in-container exec HTTP forwarder to reach container's 127.0.0.1:port safely.
  return { host: "127.0.0.1", port, viaExec: true };
}

/**
 * Injects a <base> tag and client-side path interceptor into HTML documents.
 */
export function transformHtmlForPreview(html: string, prefixPath: string): string {
  // Ensure trailing slash on base href
  const baseHref = prefixPath.endsWith("/") ? prefixPath : `${prefixPath}/`;

  const scriptInterceptor = `
<base href="${baseHref}">
<script>
  (function() {
    var prefix = "${prefixPath.endsWith("/") ? prefixPath.slice(0, -1) : prefixPath}";
    // Intercept relative / absolute fetch requests
    if (window.fetch) {
      var origFetch = window.fetch;
      window.fetch = function(url, init) {
        if (typeof url === 'string') {
          if (url.startsWith('/') && !url.startsWith(prefix)) {
            url = prefix + url;
          }
        }
        return origFetch.call(this, url, init);
      };
    }
    // Prevent dev-server HMR WebSockets from connecting to the host IDE port (e.g. :3000) and triggering infinite reload loops
    if (window.WebSocket) {
      var OrigWebSocket = window.WebSocket;
      window.WebSocket = function(url, protocols) {
        if (typeof url === 'string' && (url.indexOf('webpack-hmr') !== -1 || url.indexOf('turbopack-hmr') !== -1)) {
          return {
            readyState: 1,
            close: function() {},
            send: function() {},
            addEventListener: function() {},
            removeEventListener: function() {},
          };
        }
        return protocols !== undefined ? new OrigWebSocket(url, protocols) : new OrigWebSocket(url);
      };
      window.WebSocket.prototype = OrigWebSocket.prototype;
    }
    // Inform parent frame about current location
    function notifyLocation() {
      try {
        var sub = window.location.pathname;
        if (sub.startsWith(prefix)) {
          sub = sub.slice(prefix.length) || '/';
        }
        window.parent.postMessage({ type: 'codelab-preview-navigate', path: sub + window.location.search }, '*');
      } catch(e) {}
    }
    window.addEventListener('load', notifyLocation);
    window.addEventListener('popstate', notifyLocation);
  })();
</script>
`;

  // Inject into <head> if present, otherwise prepend
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/(<head[^>]*>)/i, `$1\n${scriptInterceptor}`);
  }
  return scriptInterceptor + "\n" + html;
}

/**
 * Handles reverse proxying an HTTP request from Next.js to the container's dev server.
 */
export async function proxyPreviewRequest(
  req: IncomingMessage,
  res: ServerResponse,
  params: {
    projectId: string;
    port: number;
    subpath: string;
    urlPrefix: string;
  },
): Promise<void> {
  const { projectId, port, subpath, urlPrefix } = params;
  const safeId = sanitizeProjectId(projectId);
  if (!safeId) {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: false, error: "Invalid project ID." }));
    return;
  }

  const containerName = getProjectDevContainerName(projectId);
  const target = await resolveContainerTarget(containerName, port);

  // Format destination path
  const targetPath = subpath.startsWith("/") ? subpath : `/${subpath}`;

  // If the port isn't mapped via docker port (e.g. a custom arbitrary port on macOS/Windows),
  // proxy the HTTP request via docker exec into the container's loopback interface (Node.js first, Python fallback).
  if (target.viaExec) {
    try {
      const nodeProxyScript = `
const http = require("http");
const req = http.request({ host: "127.0.0.1", port: ${port}, path: process.argv[2], method: process.argv[1], headers: { host: "localhost:${port}", "accept-encoding": "identity" }, timeout: 8000 }, (res) => {
  const chunks = [];
  res.on("data", (c) => chunks.push(c));
  res.on("end", () => {
    const body = Buffer.concat(chunks);
    const headers = {};
    for (const [k, v] of Object.entries(res.headers)) {
      if (!["transfer-encoding", "content-encoding", "x-frame-options", "content-security-policy"].includes(k.toLowerCase())) {
        headers[k] = Array.isArray(v) ? v.join(", ") : String(v);
      }
    }
    process.stdout.write(JSON.stringify({ status: res.statusCode || 200, headers }) + "\\n---BODY---\\n");
    process.stdout.write(body);
  });
});
req.on("error", (e) => { process.stderr.write(e.message); process.exit(1); });
req.on("timeout", () => { req.destroy(); process.stderr.write("timeout"); process.exit(1); });
req.end();
`;
      const pyScript = `
import http.client, json, sys
try:
    conn = http.client.HTTPConnection("127.0.0.1", ${port}, timeout=8)
    conn.request(sys.argv[1], sys.argv[2], headers={"Host": "localhost:${port}", "Accept-Encoding": "identity"})
    resp = conn.getresponse()
    body = resp.read()
    headers = {k: v for k, v in resp.getheaders() if k.lower() not in ("transfer-encoding", "content-encoding", "x-frame-options", "content-security-policy")}
    sys.stdout.buffer.write(json.dumps({"status": resp.status, "headers": headers}).encode() + b"\\n---BODY---\\n" + body)
except Exception as e:
    sys.stderr.write(str(e))
    sys.exit(1)
`;
      const execCmd = `if command -v node >/dev/null 2>&1; then exec node -e "$1" "$2" "$3"; else exec python3 -c "$4" "$2" "$3"; fi`;
      const { stdout } = await execFileAsync(
        "docker",
        [
          "exec",
          containerName,
          "/bin/sh",
          "-c",
          execCmd,
          "sh",
          nodeProxyScript,
          req.method || "GET",
          targetPath,
          pyScript,
        ],
        { encoding: "buffer", maxBuffer: 15 * 1024 * 1024 },
      );
      const marker = Buffer.from("\n---BODY---\n");
      const splitIdx = stdout.indexOf(marker);
      if (splitIdx !== -1) {
        const meta = JSON.parse(stdout.subarray(0, splitIdx).toString("utf8")) as {
          status: number;
          headers: Record<string, string>;
        };
        let body = stdout.subarray(splitIdx + marker.length);
        const contentType = Object.entries(meta.headers).find(
          ([k]) => k.toLowerCase() === "content-type",
        )?.[1];
        if (contentType && contentType.includes("text/html")) {
          const transformed = transformHtmlForPreview(body.toString("utf8"), urlPrefix);
          body = Buffer.from(transformed, "utf8");
        }
        const outHeaders: Record<string, string> = { ...meta.headers };
        outHeaders["content-length"] = body.length.toString();
        res.writeHead(meta.status || 200, outHeaders);
        res.end(body);
        return;
      }
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: false,
            error: `Could not connect to development server on port ${port}. Is it running? (${(err as Error).message})`,
          }),
        );
      }
      return;
    }
  }

  // Forward incoming headers, modifying host and requesting uncompressed for HTML transformation
  const headers = { ...req.headers };
  headers.host = `localhost:${port}`;
  // Prevent upstream compression so we can safely inject HTML base tags
  headers["accept-encoding"] = "identity";
  delete headers["content-length"];

  const proxyReq = httpRequest(
    {
      hostname: target.host,
      port: target.port,
      path: targetPath,
      method: req.method,
      headers,
      timeout: 10000,
    },
    (proxyRes) => {
      const contentType = proxyRes.headers["content-type"] || "";
      const isHtml = typeof contentType === "string" && contentType.includes("text/html");

      // Set response headers (strip hop-by-hop headers like transfer-encoding to avoid Content-Length conflicts)
      const resHeaders = { ...proxyRes.headers };
      delete resHeaders["transfer-encoding"];
      delete resHeaders["connection"];

      // Allow iframe embedding within CodeLab origin
      delete resHeaders["x-frame-options"];
      delete resHeaders["content-security-policy"];

      if (isHtml) {
        // Collect full HTML body to inject base href
        const chunks: Buffer[] = [];
        proxyRes.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
        });

        proxyRes.on("end", () => {
          try {
            const rawHtml = Buffer.concat(chunks).toString("utf8");
            const transformed = transformHtmlForPreview(rawHtml, urlPrefix);
            const outputBuffer = Buffer.from(transformed, "utf8");

            resHeaders["content-length"] = outputBuffer.length.toString();
            res.writeHead(proxyRes.statusCode || 200, resHeaders);
            res.end(outputBuffer);
          } catch {
            const raw = Buffer.concat(chunks);
            resHeaders["content-length"] = raw.length.toString();
            res.writeHead(proxyRes.statusCode || 200, resHeaders);
            res.end(raw);
          }
        });
      } else {
        // Stream non-HTML assets directly (CSS, JS, images, JSON)
        res.writeHead(proxyRes.statusCode || 200, resHeaders);
        proxyRes.pipe(res);
      }
    },
  );

  proxyReq.on("error", (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: `Could not connect to development server on port ${port}. Is it running? (${err.message})`,
        }),
      );
    }
  });

  proxyReq.on("timeout", () => {
    proxyReq.destroy();
    if (!res.headersSent) {
      res.writeHead(504, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error: `Connection to development server on port ${port} timed out.`,
        }),
      );
    }
  });

  // Pipe request body for POST/PUT requests
  req.pipe(proxyReq);
}
