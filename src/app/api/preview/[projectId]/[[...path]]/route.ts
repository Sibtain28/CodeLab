import { type NextRequest, NextResponse } from "next/server";
import { requireProjectAccess } from "@/server/dal";
import { ensureRunnerAvailable, RUNNER_URL } from "@/server/runner-supervisor";

const RUNNER_SECRET =
  process.env.RUNNER_SECRET || process.env.BETTER_AUTH_SECRET || "codelab-runner-dev-secret";

interface RouteContext {
  params: Promise<{
    projectId: string;
    path?: string[];
  }>;
}

async function handlePreview(request: NextRequest, context: RouteContext) {
  const { projectId, path: pathSegments } = await context.params;

  if (!projectId) {
    return NextResponse.json({ ok: false, error: "Missing projectId." }, { status: 400 });
  }

  // 1. Authorization: check project access via session
  if (projectId !== "demo") {
    try {
      await requireProjectAccess(projectId);
    } catch {
      // Return a styled error page if accessed directly by unauthorized user in iframe
      return new NextResponse(
        `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Unauthorized Preview</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0c0d0e; color: #f4f5f6; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
    .box { text-align: center; max-width: 400px; padding: 2rem; border: 1px solid #27272a; border-radius: 8px; background: #141416; }
    h2 { font-size: 1.1rem; margin-bottom: 0.5rem; color: #ef4444; }
    p { font-size: 0.85rem; color: #a1a1aa; line-height: 1.4; }
  </style>
</head>
<body>
  <div class="box">
    <h2>Access Denied</h2>
    <p>You do not have permission to preview this project. Please sign in or ask the project owner for access.</p>
  </div>
</body>
</html>`,
        {
          status: 403,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        },
      );
    }
  }

  // 2. Parse port and subpath from path segments
  // Format can be:
  // /api/preview/:projectId/3000/about -> port=3000, subpath=/about
  // /api/preview/:projectId/about      -> port=3000, subpath=/about
  // /api/preview/:projectId            -> port=3000, subpath=/
  let port = 3000;
  let remainingSegments: string[] = [];

  if (pathSegments && pathSegments.length > 0) {
    const firstNum = parseInt(pathSegments[0], 10);
    if (!isNaN(firstNum) && firstNum > 80 && firstNum < 65535) {
      port = firstNum;
      remainingSegments = pathSegments.slice(1);
    } else {
      remainingSegments = pathSegments;
    }
  }

  const url = new URL(request.url);
  const subpath = "/" + remainingSegments.join("/") + url.search;

  // 3. Forward request to Runner Server preview proxy
  const runnerReady = await ensureRunnerAvailable();
  if (!runnerReady.ok) {
    return new NextResponse(
      `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>Runner Unavailable</title></head>
<body style="font-family:system-ui,sans-serif;background:#0c0d0e;color:#f4f5f6;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
  <div style="text-align:center;max-width:440px;padding:2rem;border:1px solid #27272a;border-radius:8px;background:#141416;">
    <h2 style="font-size:1.15rem;margin-bottom:0.5rem;color:#ef4444;">Runner Service Unreachable</h2>
    <p style="font-size:0.85rem;color:#a1a1aa;line-height:1.5;">${runnerReady.error || "CodeLab development runner is not responding."}</p>
  </div>
</body>
</html>`,
      {
        status: 503,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      },
    );
  }

  const runnerTargetUrl = `${RUNNER_URL}/preview/${projectId}/${port}${subpath}`;

  try {
    const forwardHeaders = new Headers();
    request.headers.forEach((value, key) => {
      // Strip hop-by-hop and connection headers
      if (!["host", "connection", "transfer-encoding"].includes(key.toLowerCase())) {
        forwardHeaders.set(key, value);
      }
    });

    forwardHeaders.set("X-Runner-Secret", RUNNER_SECRET);

    const bodyMethods = ["POST", "PUT", "PATCH"];
    const hasBody = bodyMethods.includes(request.method) && request.body;

    const runnerRes = await fetch(runnerTargetUrl, {
      method: request.method,
      headers: forwardHeaders,
      body: hasBody ? request.body : undefined,
      // @ts-expect-error duplex required for streaming request body in Node.js fetch
      duplex: hasBody ? "half" : undefined,
      cache: "no-store",
    });

    const responseHeaders = new Headers();
    runnerRes.headers.forEach((value, key) => {
      if (!["content-encoding", "transfer-encoding", "connection"].includes(key.toLowerCase())) {
        responseHeaders.set(key, value);
      }
    });

    // Ensure iframe can render within same-origin CodeLab IDE
    responseHeaders.delete("x-frame-options");
    responseHeaders.delete("content-security-policy");

    return new NextResponse(runnerRes.body, {
      status: runnerRes.status,
      headers: responseHeaders,
    });
  } catch {
    return new NextResponse(
      `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Server Unavailable</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0c0d0e; color: #f4f5f6; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
    .box { text-align: center; max-width: 440px; padding: 2rem; border: 1px solid #27272a; border-radius: 8px; background: #141416; }
    h2 { font-size: 1.15rem; margin-bottom: 0.5rem; color: #fbbf24; }
    p { font-size: 0.85rem; color: #a1a1aa; line-height: 1.5; }
    code { font-family: monospace; background: #27272a; padding: 2px 6px; border-radius: 4px; color: #38bdf8; }
  </style>
</head>
<body>
  <div class="box">
    <h2>Development Server Not Responding</h2>
    <p>Could not reach the web server on port <code>${port}</code>.</p>
    <p>Make sure your development server is started in CodeLab (e.g. <code>npm run dev</code>) and listening on <code>0.0.0.0:${port}</code>.</p>
  </div>
</body>
</html>`,
      {
        status: 502,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      },
    );
  }
}

export {
  handlePreview as GET,
  handlePreview as POST,
  handlePreview as PUT,
  handlePreview as DELETE,
  handlePreview as PATCH,
  handlePreview as HEAD,
  handlePreview as OPTIONS,
};
