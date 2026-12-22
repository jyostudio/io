import { HashAlgorithm } from "./hash-algorithm.js";
/**
 * MD5 哈希算法（RFC 1321），输出 128 位（16 字节）小端序摘要。
 */
export declare class MD5 extends HashAlgorithm {
    /**
     * 四个 32 位链接变量（A、B、C、D）组成的当前摘要状态。
     */
    private readonly state;
    /**
     * 保存尚未凑满 64 字节分组的消息尾部。
     */
    private readonly buffer;
    /**
     * 分组缓冲区当前有效字节数（0 到 63）。
     */
    private bufferLength;
    /**
     * 已追加到消息中的总字节数，用于生成末尾 64 位长度字段。
     */
    private totalBytes;
    /**
     * 初始化 MD5 算法实例并重置摘要状态。
     */
    constructor();
    /**
     * 获取 MD5 输入分组大小（64 字节）。
     * @returns 每个输入分组固定为 64 字节。
     */
    get blockSize(): number;
    /**
     * 获取 MD5 摘要长度（128 位）。
     * @returns 固定为 128 位，即 16 字节。
     */
    get hashSize(): number;
    /**
     * 增量追加消息字节，并按 64 字节分组立即压缩已凑满的部分。
     * @param data 待加入当前消息的字节。
     * @returns 当前 MD5 实例，以便链式调用。
     * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
     */
    append(data: Uint8Array): this;
    /**
     * 追加 MD5 填充和消息位长度，输出 16 字节小端序摘要并自动重置。
     * @returns 当前消息的 128 位 MD5 摘要。
     */
    digest(): Uint8Array;
    /**
     * 恢复 MD5 初始链接变量并清空分组缓存与字节计数。
     */
    reset(): void;
    /**
     * 将 64 字节消息分组拆为 16 个小端 32 位字，执行 64 步 MD5 压缩并更新状态。
     * @param block 包含待压缩分组的字节数组。
     * @param offset 分组在 `block` 中的起始偏移量。
     */
    private compress;
}
export default MD5;
//# sourceMappingURL=md5.d.ts.map