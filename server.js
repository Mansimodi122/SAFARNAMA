import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { config, ROOT_DIR } from "./backend/config.js";
import { initDb } from "./backend/db.js";
import { createRateLimiter } from "./backend/rateLimit.js";
import { handleApiRequest } from "./backend/routes/api.js";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp"
};

const BLOCKED_PREFIXES = ["/backend", "/data", "/tests", "/.env", "/package.json", "/server.js"];

function serveStaticFile(req, res, url) {
  let relPath = decodeURIComponent(url.pathname);
  if (relPath === "/") relPath = "/index.html";

  if (BLOCKED_PREFIXES.some(prefix => relPath === prefix || relPath.startsWith(`${prefix}/`))) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  const normalized = path.normalize(relPath).replace(/^(\.\.[/\\])+/, "");
  const fullPath = path.resolve(ROOT_DIR, `.${path.sep}${normalized}`);

  if (!fullPath.startsWith(ROOT_DIR)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
    return;
  }

  const ext = path.extname(fullPath).toLowerCase();
  const contentType = MIME_TYPES[ext] || "application/octet-stream";
  res.writeHead(200, {
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin"
  });
  fs.createReadStream(fullPath).pipe(res);
}

export function createAppServer({ dbPath, onPasswordReset, corsConfig, rateLimitConfig } = {}) {
  initDb(dbPath);
  const rateLimiter = createRateLimiter(rateLimitConfig);

  return http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

    if (url.pathname.startsWith("/api/")) {
      await handleApiRequest(req, res, url, { onPasswordReset, corsConfig, rateLimiter });
      return;
    }

    if (req.method === "GET" || req.method === "HEAD") {
      serveStaticFile(req, res, url);
      return;
    }

    res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Method Not Allowed");
  });
}

// Start server if executed directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(ROOT_DIR, "server.js");
if (isMain) {
  const server = createAppServer();
  server.listen(config.port, "0.0.0.0", () => {
    console.log(`Safarnama server running at http://localhost:${config.port}`);
    console.log(
      `Google Maps API: ${config.googleMapsApiKey ? "ENABLED" : "Fallback (OpenStreetMap + OSRM + Rural Hub Index)"}`
    );
  });
}
