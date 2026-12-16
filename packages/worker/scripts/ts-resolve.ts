import { registerHooks } from "node:module";

// The Worker's sources import siblings without an extension (bundler style); Node needs `.ts`.
// Loaded with `node --import` before the indexing script.
registerHooks({
  resolve(specifier, context, nextResolve) {
    const fromTs = context.parentURL?.endsWith(".ts") === true;
    const relative = specifier.startsWith("./") || specifier.startsWith("../");
    if (fromTs && relative && !/\.[cm]?[jt]s$|\.json$/.test(specifier)) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});
