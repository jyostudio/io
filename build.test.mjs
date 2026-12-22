import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import overloadPlugin from "@jyostudio/overload/esbuild";

const root = path.dirname(fileURLToPath(import.meta.url));

let report;
await build({
    absWorkingDir: root,
    entryPoints: ["test/index.ts"],
    outfile: "test/test.bundle.js",
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2020",
    logLevel: "info",
    banner: {
        js: "Symbol.dispose || (Symbol.dispose = Symbol(\"Symbol.dispose\")); Symbol.asyncDispose || (Symbol.asyncDispose = Symbol(\"Symbol.asyncDispose\"));"
    },
    plugins: [
        overloadPlugin({
            include: /[\\/]src[\\/]/,
            onReport(value) {
                report = value;
            }
        })
    ]
});

console.log("overload AOT (test):", JSON.stringify(report));

if (!report || report.declarations === 0) {
    throw new Error("overload AOT 未识别到任何重载声明，请检查构建配置。");
}
