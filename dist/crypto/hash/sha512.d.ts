import { HashAlgorithm } from "./hash-algorithm.js";
/**
 * SHA-384 / SHA-512 的共同实现（64 位字，使用 BigInt 保证精确计算）。
 */
declare abstract class Sha512Base extends HashAlgorithm {
    /**
     * 具体算法对应的八个 64 位初始链接变量。
     */
    private readonly initial;
    /**
     * 八个 64 位链接变量组成的当前摘要状态。
     */
    private readonly state;
    /**
     * 保存尚未凑满 128 字节分组的消息尾部。
     */
    private readonly block;
    /**
     * 每个分组扩展得到的 80 个 64 位消息调度字。
     */
    private readonly schedule;
    /**
     * 最终输出摘要的字节数，由具体算法（SHA-384 或 SHA-512）决定。
     */
    private readonly outputBytes;
    /**
     * 当前分组缓存中的有效字节数（0 到 127）。
     */
    private blockLength;
    /**
     * 已追加到消息中的总字节数，用于生成末尾 128 位长度字段。
     */
    private totalBytes;
    /**
     * 初始化 SHA-384/SHA-512 共有状态。
     * @param initial 八个初始链接变量。
     * @param outputBytes 输出摘要字节数（48 或 64）。
     */
    protected constructor(initial: readonly bigint[], outputBytes: number);
    /**
     * 获取 SHA-384/SHA-512 输入分组大小（128 字节）。
     * @returns 每个输入分组固定为 128 字节。
     */
    get blockSize(): number;
    /**
     * 增量追加消息字节，并按 128 字节分组立即压缩已凑满的部分。
     * @param data 待加入当前消息的字节。
     * @returns 当前实例，以便链式调用。
     * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
     */
    append(data: Uint8Array): this;
    /**
     * 追加 SHA-384/SHA-512 填充和 128 位消息长度，输出大端序摘要并自动重置。
     * @returns 当前消息的 48 或 64 字节摘要。
     */
    digest(): Uint8Array;
    /**
     * 恢复本算法的初始链接变量并清空分组缓存、调度表与字节计数。
     */
    reset(): void;
    /**
     * 将 128 字节消息分组扩展为 80 个 64 位字并执行 80 轮 SHA-512 压缩。
     * @param block 包含待压缩分组的字节数组。
     * @param offset 分组在 `block` 中的起始偏移量。
     */
    private compress;
}
/**
 * SHA-512 哈希算法（FIPS 180-4），输出 512 位（64 字节）大端序摘要。
 */
export declare class SHA512 extends Sha512Base {
    /**
     * 使用 SHA-512 初始向量初始化实例，并配置 64 字节输出。
     */
    constructor();
    /**
     * 获取 SHA-512 摘要长度（512 位）。
     * @returns 固定为 512 位，即 64 字节。
     */
    get hashSize(): number;
}
/**
 * SHA-384 哈希算法（FIPS 180-4），输出 384 位（48 字节）大端序摘要。
 */
export declare class SHA384 extends Sha512Base {
    /**
     * 使用 SHA-384 初始向量初始化实例，并配置 48 字节输出。
     */
    constructor();
    /**
     * 获取 SHA-384 摘要长度（384 位）。
     * @returns 固定为 384 位，即 48 字节。
     */
    get hashSize(): number;
}
export default SHA512;
//# sourceMappingURL=sha512.d.ts.map