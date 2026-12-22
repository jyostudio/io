import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import entries from "./entries.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");

let written = 0;
for (const [name, source] of Object.entries(entries)) {
    if (name === "index") continue;
    const declaration = path.join(dist, `${name}.d.ts`);
    if (fs.existsSync(declaration)) continue;

    const relative = path.posix.join(
        path.posix.dirname(source.slice("src/".length)),
        path.posix.basename(source, ".ts") + ".js",
    );
    const targetDeclaration = path.join(dist, relative.replace(/\.js$/, ".d.ts"));
    if (!fs.existsSync(targetDeclaration)) {
        throw new Error(`入口 ${name} 的声明目标 ${relative} 不存在，请先执行 tsc --emitDeclarationOnly。`);
    }

    const text = fs.readFileSync(path.join(root, source), "utf8");
    const hasDefault = /^\s*export\s+default\b/m.test(text) || /^\s*export\s*\{\s*default\b/m.test(text);
    const lines = [`export * from "./${relative}";`];
    if (hasDefault) lines.push(`export { default } from "./${relative}";`);
    fs.writeFileSync(declaration, lines.join("\n") + "\n");
    written++;
}

console.log(`已生成 ${written} 个顶层类型声明入口。`);
