import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

const LOGOS_DIR = path.resolve(import.meta.dirname, "../logos");

const MIME_MAP: Record<string, string> = {
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".js": "application/javascript",
  ".webmanifest": "application/manifest+json",
};

export function sharedOrbitLogos() {
  let outDir = "dist";
  let rootDir = process.cwd();

  return {
    name: "shared-orbit-logos",
    configResolved(config: { root: string; build: { outDir: string } }) {
      rootDir = config.root;
      outDir = config.build.outDir;
    },
    configureServer(server: {
      middlewares: {
        use: (fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void;
      };
    }) {
      server.middlewares.use((req, res, next) => {
        const urlPath = (req.url || "").split("?")[0].replace(/^\/+/, "");
        if (!urlPath || urlPath.includes("/") || urlPath.includes("..")) return next();
        const filePath = path.join(LOGOS_DIR, urlPath);
        if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return next();
        const ext = path.extname(filePath).toLowerCase();
        res.setHeader("Content-Type", MIME_MAP[ext] || "application/octet-stream");
        fs.createReadStream(filePath).pipe(res);
      });
    },
    closeBundle() {
      if (!fs.existsSync(LOGOS_DIR)) return;
      const targetDir = path.resolve(rootDir, outDir);
      fs.mkdirSync(targetDir, { recursive: true });
      for (const file of fs.readdirSync(LOGOS_DIR)) {
        const src = path.join(LOGOS_DIR, file);
        if (fs.statSync(src).isFile()) {
          fs.copyFileSync(src, path.join(targetDir, file));
        }
      }
    },
  };
}
