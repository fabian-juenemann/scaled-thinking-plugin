import { build as bundle } from "esbuild";
import { existsSync } from "node:fs";
import { isBuiltin, createRequire } from "node:module";
import { resolve, isAbsolute, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// In managed workspaces the parent of the project may not be listable.
// Resolve only requested imports. Keep the normal esbuild path for ordinary builds.
const scoped = {
  name: "project-imports",
  setup(builder) {
    builder.onResolve({ filter: /.*/ }, ({ path, importer, resolveDir, kind }) => {
      if (isBuiltin(path)) return { path, external: true };
      const absolute = resolve(resolveDir, path);
      if (isAbsolute(path) || path.startsWith(".")) {
        const ts = absolute.replace(/\.js$/, ".ts");
        if (!existsSync(absolute) && existsSync(ts)) return { path: ts };
        if (existsSync(absolute)) return { path: absolute };
      }
      const from = importer || join(resolveDir, "index.js");
      if (kind.startsWith("require")) return { path: createRequire(from).resolve(path) };
      const url = import.meta.resolve(path, pathToFileURL(from));
      return { path: fileURLToPath(url) };
    });
  },
};

export function build(options) {
  return bundle(process.env.ST_SCOPED_BUILD === "1" ? { ...options, plugins: [scoped, ...(options.plugins ?? [])] } : options);
}
