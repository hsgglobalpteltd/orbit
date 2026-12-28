import fs from "node:fs";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

const NO_CACHE_HEADER_RULES = `
/version.json
  Cache-Control: no-cache, no-store, must-revalidate

/index.html
  Cache-Control: no-cache, no-store, must-revalidate

/
  Cache-Control: no-cache, no-store, must-revalidate
`.trimStart();

/**
 * Generates a unique build stamp (`__ORBIT_BUILD_VERSION__`), serves `/version.json`
 * in dev, and writes `dist/version.json` + no-cache `_headers` on build.
 */
export function orbitBuildVersionPlugin() {
  const buildVersion = String(Date.now());
  let outDir = "dist";
  let rootDir = process.cwd();

  return {
    name: "orbit-build-version",
    config() {
      return {
        define: {
          __ORBIT_BUILD_VERSION__: JSON.stringify(buildVersion),
        },
      };
    },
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
        const urlPath = (req.url || "").split("?")[0];
        if (urlPath !== "/version.json") return next();
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
        res.end(JSON.stringify({ version: buildVersion }));
      });
    },
    closeBundle() {
      const targetDir = path.resolve(rootDir, outDir);
      fs.mkdirSync(targetDir, { recursive: true });
      fs.writeFileSync(
        path.join(targetDir, "version.json"),
        JSON.stringify({ version: buildVersion }),
        "utf-8"
      );

      const headersPath = path.join(targetDir, "_headers");
      const existing = fs.existsSync(headersPath)
        ? fs.readFileSync(headersPath, "utf-8")
        : "";
      if (!existing.includes("/version.json")) {
        const nextHeaders = existing
          ? `${existing.trimEnd()}\n\n${NO_CACHE_HEADER_RULES}`
          : NO_CACHE_HEADER_RULES;
        fs.writeFileSync(headersPath, nextHeaders, "utf-8");
      }
    },
  };
}
