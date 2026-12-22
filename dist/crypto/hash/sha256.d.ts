import { HashAlgorithm } from "./hash-algorithm.js";
/**
 * SHA-256 哈希算法（FIPS 180-4），输出 256 位（32 字节）大端序摘要。
 */
export declare class SHA256 extends HashAlgorithm {
    /**
     * 八个 32 位链接变量组成的当前 SHA-256 摘要状态。
     */
    private readonly state;
    /**
     * 保存尚未凑满 64 字节分组的消息尾部。
     */
    private readonly block;
    /**
     * 每个分组扩展得到的 64 个 32 位消息调度字。
     */
    private readonly schedule;
    /**
     * 当前分组缓存中的有效字节数（0 到 63）。
     */
    private blockLength;
    /**
     * 已追加到消息中的总字节数，用于生成末尾 64 位长度字段。
     */
    private totalBytes;
    /**
     * 初始化 SHA-256 算法实例并重置摘要状态。
     */
    constructor();
    /**
     * 获取 SHA-256 输入分组大小（64 字节）。
     * @returns 每个输入分组固定为 64 字节。
     */
    get blockSize(): number;
    /**
     * 获取 SHA-256 摘要长度（256 位）。
     * @returns 固定为 256 位，即 32 字节。
     */
    get hashSize(): number;
    /**
     * 增量追加消息字节，并按 64 字节分组立即压缩已凑满的部分。
     * @param data 待加入当前消息的字节。
     * @returns 当前 SHA-256 实例，以便链式调用。
     * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
     */
    append(data: Uint8Array): this;
    /**
     * 追加 SHA-256 填充和消息位长度，输出 32 字节大端序摘要并自动重置。
     * @returns 当前消息的 256 位 SHA-256 摘要。
     */
    digest(): Uint8Array;
    /**
     * 恢复 SHA-256 初始链接变量并清空分组缓存与字节计数。
     */
    reset(): void;
    /**
     * 将 64 字节消息分组扩展为 64 字调度表并执行 64 轮 SHA-256 压缩。
     * @param block 包含待压缩分组的字节数组。
     * @param offset 分组在 `block` 中的起始偏移量。
     */
    private compress;
}
export default SHA256;
//# sourceMappingURL=sha256.d.ts.map