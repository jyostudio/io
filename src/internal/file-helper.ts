import overload from "@jyostudio/overload";
import { hideStaticOverloads } from "./utils.js";
/**
 * 浏览器环境下的文件加载与路径解析辅助工具。
 * 提供基于 `fetch` 的异步加载、基于同步 `XMLHttpRequest` 的同步加载，以及相对路径归一化；
 * 同步加载会阻塞主线程，仅适合初始化阶段的小文件读取。
 */
export default class FileHelper {
    /**
     * 将传入路径转换为可供请求的地址：已包含协议分隔符 `://` 的绝对地址原样返回，
     * 否则以当前页面地址（`globalThis.location.href`，不存在时为空字符串）为基准解析为绝对路径。
     * @param path 用户传入的文件路径或完整 URL。
     * @returns 可直接交给 `fetch` 或 `XMLHttpRequest` 的请求地址。
     */
    static #getRequestPath(path: string): string {
        if (path.indexOf("://") >= 0) {
            return path;
        }
        return this.resolveAbsolutePath(globalThis?.location?.href ?? "", path);
    }
    /**
     * 基于基准路径解析相对路径，并折叠路径中的 `.` 与 `..` 段。
     * 若 `relative` 以 `/` 开头则视为根相对路径并原样返回；否则去掉基准路径最后一段文件名后拼接相对路径。
     * 路径处理只做字符串层面的斜杠分段，不访问文件系统。
     * @param path 基准绝对路径（通常为当前页面地址或目录地址）。
     * @param relative 相对于基准路径的目标路径；以 `/` 开头时直接作为结果返回。
     * @returns 拼接并归一化后的路径字符串。
     */
    public static resolveAbsolutePath(path: string, relative: string): string;
    /**
     * 运行时重载入口，将两个路径参数派发给已编译的绝对路径解析实现。
     * @param params 依次为基准路径和相对路径。
     * @returns 解析后的路径字符串。
     */
    public static resolveAbsolutePath(...params: any): any {
        return FileHelper.fileHelperResolveAbsolutePathOverload.apply(this, params);
    }
    /** 预编译的绝对路径解析重载。 */
    private static readonly fileHelperResolveAbsolutePathOverload = overload([String, String],
        /**
         * 移除基准路径的最后一段，处理相对路径中的 `.` 与 `..`，再拼接其余路径段。
         * @param path 基准绝对路径。
         * @param relative 相对于基准路径的目标路径。
         * @returns 以 `/` 开头的目标路径原样返回，否则返回拼接结果。
         */
        function (path: string, relative: string) {
            if (relative[0] === "/")
                return relative;
            let newPath = path.split("/");
            newPath.pop();
            let relativeArr = relative.split("/");
            for (let i = 0; i < relativeArr.length; i++) {
                switch (relativeArr[i]) {
                    case "..":
                        newPath.pop();
                        relativeArr.shift();
                        i--;
                        break;
                    case ".":
                        relativeArr.shift();
                        i--;
                        break;
                }
            }
            return newPath.concat(relativeArr).join("/");
        }
    ).compile();
    /**
     * 通过 `fetch` 异步加载文件，并读取完整响应体为字节数组。
     * 请求路径会先经协议检测与相对路径解析；HTTP 错误状态不会被显式检查，响应体读取失败时 Promise 会拒绝。
     * 并发调用各自发起独立请求，彼此不共享状态。
     * @param path 文件路径（相对于当前页面地址）或完整 URL。
     * @returns 请求完成后解析为响应体字节数组的 Promise。
     */
    public static async(path: string): Promise<Uint8Array>;
    /**
     * 运行时重载入口，将文件路径派发给已编译的异步加载实现。
     * @param params 仅包含一个参数：要加载的文件路径。
     * @returns 解析为文件字节内容的 Promise。
     */
    public static async(...params: any): any {
        return FileHelper.fileHelperAsyncOverload.apply(this, params);
    }
    /** 预编译的异步文件加载重载。 */
    private static readonly fileHelperAsyncOverload = overload([String],
        /**
         * 用 `fetch` 获取资源并将响应体转换为字节数组。
         * @param path 文件路径或完整请求地址。
         * @returns 请求完成后解析为响应体字节数组的 Promise。
         */
        async function (path: string): Promise<Uint8Array> {
            return new Uint8Array(await (await fetch(FileHelper.#getRequestPath(path))).arrayBuffer());
        }
    ).compile();
    /**
     * 通过同步 `XMLHttpRequest` 加载文件，将二进制响应逐字节映射为 `Uint8Array`。
     * 请求会覆盖 MIME 类型为 `text/plain; charset=x-user-defined` 以保留原始字节；
     * 状态码为 0（例如本地文件协议）或 200 视为成功，其他状态码抛出包含路径与状态码的错误。
     * 该方法在请求期间阻塞调用线程，不应在频繁或并发的异步流程中使用。
     * @param path 文件路径（相对于当前页面地址）或完整 URL。
     * @returns 包含文件全部字节的 `Uint8Array`。
     * @throws {Error} 响应状态码既不是 0 也不是 200 时抛出。
     */
    public static sync(path: string): Uint8Array;
    /**
     * 运行时重载入口，将文件路径派发给已编译的同步加载实现。
     * @param params 仅包含一个参数：要加载的文件路径。
     * @returns 文件字节内容。
     */
    public static sync(...params: any): any {
        return FileHelper.fileHelperSyncOverload.apply(this, params);
    }
    /** 预编译的同步文件加载重载。 */
    private static readonly fileHelperSyncOverload = overload([String],
        /**
         * 同步发起请求，取每个响应字符编码的低 8 位还原文件字节。
         * @param path 文件路径或完整请求地址。
         * @returns 包含响应体字节的数组。
         * @throws {Error} 响应状态码既不是 0 也不是 200 时抛出。
         */
        function (path: string): Uint8Array {
            let xhr = new XMLHttpRequest();
            xhr.overrideMimeType('text/plain; charset=x-user-defined');
            xhr.open("GET", FileHelper.#getRequestPath(path), false);
            xhr.send();
            if (xhr.status == 0 || xhr.status == 200) {
                let byte = [];
                for (let i = 0, len = xhr.response.length; i < len; ++i) {
                    let c = xhr.response.charCodeAt(i);
                    byte[byte.length] = c & 0xFF;
                }
                return Uint8Array.from(byte);
            }
            throw new Error(`加载文件失败：${path}，状态码：${xhr.status}`);
        }
    ).compile();
}
hideStaticOverloads(FileHelper);
