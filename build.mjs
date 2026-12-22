import { rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import overloadPlugin from "@jyostudio/overload/esbuild";
import { entries } from "./scripts/entries.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));

await rm(path.join(root, "dist"), { recursive: true, force: true });

let report;
await build({
    absWorkingDir: root,
    entryPoints: entries,
    outdir: "dist",
    bundle: true,
    splitting: true,
    chunkNames: "chunks/[name]-[hash]",
    external: [
        "@jyostudio/enum",
        "@jyostudio/list",
        "@jyostudio/overload",
        "@jyostudio/overload/decorator",
        "@jyostudio/text",
        "@jyostudio/text/dist/encoding.js",
        "@jyostudio/text/dist/string-builder.js",
        "@jyostudio/text/dist/unicode-encoding.js",
        "@jyostudio/text/dist/utf8-encoding.js",
        "@jyostudio/text/dist/utf32-encoding.js"
    ],
    format: "esm",
    platform: "browser",
    target: "es2020",
    minify: true,
    entryNames: "[name]",
    banner: {
        js: "Symbol.dispose || (Symbol.dispose = Symbol(\"Symbol.dispose\")); Symbol.asyncDispose || (Symbol.asyncDispose = Symbol(\"Symbol.asyncDispose\"));"
    },
    logLevel: "info",
    plugins: [
        overloadPlugin({
            include: /[\\/]src[\\/]/,
            onReport(value) {
                report = value;
            }
        })
    ]
});

console.log("overload AOT:", JSON.stringify(report));

if (!report || report.declarations === 0) {
    throw new Error("overload AOT 未识别到任何重载声明，请检查构建配置。");
}
