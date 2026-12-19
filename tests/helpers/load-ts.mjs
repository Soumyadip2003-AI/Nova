import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import ts from "typescript";
import * as rustCore from "../../src/lib/rust-core/index.mjs";

const root = resolve(import.meta.dirname, "../..");
const nodeRequire = createRequire(import.meta.url);

export function loadTs(relPath, mocks = {}, globals = {}) {
  const fullPath = resolve(root, relPath);
  const source = readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    fileName: fullPath,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });

  const mod = { exports: {} };
  const localRequire = (specifier) => {
    if (Object.prototype.hasOwnProperty.call(mocks, specifier)) {
      return mocks[specifier];
    }
    if (specifier === "@/lib/rust-core/index.mjs" || specifier === "./lib/rust-core/index.mjs") {
      return rustCore;
    }
    if (specifier.startsWith("./") || specifier.startsWith("../")) {
      const target = resolve(dirname(fullPath), specifier);
      for (const candidate of [`${target}.ts`, `${target}.tsx`, `${target}.js`, `${target}.mjs`]) {
        try {
          return loadTs(candidate.slice(root.length + 1), mocks, globals);
        } catch (err) {
          if (err?.code !== "ENOENT") throw err;
        }
      }
    }
    if (specifier.startsWith("@/")) {
      const target = resolve(root, "src", specifier.slice(2));
      for (const candidate of [`${target}.ts`, `${target}.tsx`, `${target}.js`, `${target}.mjs`]) {
        try {
          return loadTs(candidate.slice(root.length + 1), mocks, globals);
        } catch (err) {
          if (err?.code !== "ENOENT") throw err;
        }
      }
    }
    return nodeRequire(specifier);
  };

  vm.runInNewContext(outputText, {
    module: mod,
    exports: mod.exports,
    require: localRequire,
    Buffer,
    Date,
    URL,
    AbortSignal,
    Response,
    Headers,
    setTimeout,
    clearTimeout,
    console,
    process,
    fetch,
    __novaRustCore: globalThis.__novaRustCore,
    ...globals,
  });

  return mod.exports;
}
