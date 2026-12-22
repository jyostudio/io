/**
 * 浏览器环境下的文件加载与路径解析辅助工具。
 * 提供基于 `fetch` 的异步加载、基于同步 `XMLHttpRequest` 的同步加载，以及相对路径归一化；
 * 同步加载会阻塞主线程，仅适合初始化阶段的小文件读取。
 */
export default class FileHelper {
    #private;
    /**
     * 基于基准路径解析相对路径，并折叠路径中的 `.` 与 `..` 段。
     * 若 `relative` 以 `/` 开头则视为根相对路径并原样返回；否则去掉基准路径最后一段文件名后拼接相对路径。
     * 路径处理只做字符串层面的斜杠分段，不访问文件系统。
     * @param path 基准绝对路径（通常为当前页面地址或目录地址）。
     * @param relative 相对于基准路径的目标路径；以 `/` 开头时直接作为结果返回。
     * @returns 拼接并归一化后的路径字符串。
     */
    static resolveAbsolutePath(path: string, relative: string): string;
    /** 预编译的绝对路径解析重载。 */
    private static readonly fileHelperResolveAbsolutePathOverload;
    /**
     * 通过 `fetch` 异步加载文件，并读取完整响应体为字节数组。
     * 请求路径会先经协议检测与相对路径解析；HTTP 错误状态不会被显式检查，响应体读取失败时 Promise 会拒绝。
     * 并发调用各自发起独立请求，彼此不共享状态。
     * @param path 文件路径（相对于当前页面地址）或完整 URL。
     * @returns 请求完成后解析为响应体字节数组的 Promise。
     */
    static async(path: string): Promise<Uint8Array>;
    /** 预编译的异步文件加载重载。 */
    private static readonly fileHelperAsyncOverload;
    /**
     * 通过同步 `XMLHttpRequest` 加载文件，将二进制响应逐字节映射为 `Uint8Array`。
     * 请求会覆盖 MIME 类型为 `text/plain; charset=x-user-defined` 以保留原始字节；
     * 状态码为 0（例如本地文件协议）或 200 视为成功，其他状态码抛出包含路径与状态码的错误。
     * 该方法在请求期间阻塞调用线程，不应在频繁或并发的异步流程中使用。
     * @param path 文件路径（相对于当前页面地址）或完整 URL。
     * @returns 包含文件全部字节的 `Uint8Array`。
     * @throws {Error} 响应状态码既不是 0 也不是 200 时抛出。
     */
    static sync(path: string): Uint8Array;
    /** 预编译的同步文件加载重载。 */
    private static readonly fileHelperSyncOverload;
}
//# sourceMappingURL=file-helper.d.ts.map