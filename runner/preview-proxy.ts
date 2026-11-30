import { execFile } from "node:child_process";
import { request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { promisify } from "node:util";
import { getProjectDevContainerName, sanitizeProjectId } from "./dev-session";

const execFileAsync = promisify(execFile);

// Cache container IPs to avoid running docker inspect on every asset request
const containerIpCache = new Map<string, { ip: string; cachedAt: number }>();
const CACHE_TTL_MS = 60_000;

/**
 * Resolves the IP address or host/port target for a container.
 */
export async function resolveContainerTarget(
  containerName: string,
  port: number,
): Promise<{ host: string; port: number }> {
  // 1. Check if Docker port mapped to localhost
  try {
    const { stdout } = await execFileAsync("docker", ["port", containerName, `${port}/tcp`]);
    const lines = stdout.trim().split("\n");
    for (const line of lines) {
      const match = line.match(/(?:127\.0\.0\.1|0\.0\.0\.0):(\d+)/);
      if (match) {
        return { host: "127.0.0.1", port: parseInt(match[1], 10) };
      }
    }
  } catch {
    // Port not mapped via docker port
  }

  // 2. Check container IP from inspect
  const cached = containerIpCache.get(containerName);
  if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
    return { host: cached.ip, port };
  }

  try {
    const { stdout } = await execFileAsync("docker", [
      "inspect",
      "-f",
      "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}",
      containerName,
    ]);
    const ip = stdout.trim();
    if (ip) {
      containerIpCache.set(containerName, { ip, cachedAt: Date.now() });
      return { host: ip, port };
    }
  } catch {
    // Docker inspect failed
  }

  // Fallback to loopback
  return { host: "127.0.0.1", port };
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

      // Set response headers
      const resHeaders = { ...proxyRes.headers };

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
