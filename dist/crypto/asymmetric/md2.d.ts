import { HashAlgorithm } from "../hash/hash-algorithm.js";
/**
 * MD2 消息摘要（RFC 1319），输出 128 位（16 字节）摘要。
 * 仅用于兼容旧式 PBES1（pbeWithMD2AndDES-CBC / pbeWithMD2AndRC2-CBC）等遗留协议。
 */
export declare class MD2 extends HashAlgorithm {
    /**
     * MD2 的 48 字节状态（X 块）。
     */
    private readonly state;
    /**
     * 随每个消息分组更新的 16 字节校验和块。
     */
    private readonly checksum;
    /**
     * 缓存尚未凑满 16 字节分组的消息尾部。
     */
    private readonly buffer;
    /**
     * 分组缓存中当前有效字节数（0 到 15）。
     */
    private bufferLength;
    /**
     * 初始化 MD2 摘要实例并清空状态。
     */
    constructor();
    /**
     * 获取 MD2 输入分组大小（16 字节）。
     * @returns 每个输入分组固定为 16 字节。
     */
    get blockSize(): number;
    /**
     * 获取 MD2 摘要长度（128 位）。
     * @returns 固定为 128 位，即 16 字节。
     */
    get hashSize(): number;
    /**
     * 增量追加消息字节，并按 16 字节分组执行 MD2 变换与校验和更新。
     * @param data 待加入当前消息的字节。
     * @returns 当前 MD2 实例，以便链式调用。
     * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
     */
    append(data: Uint8Array): this;
    /**
     * 追加 RFC 1319 填充字节，压缩校验和块，返回 16 字节摘要并重置状态。
     * @returns 当前消息的 128 位 MD2 摘要。
     */
    digest(): Uint8Array;
    /**
     * 清空 MD2 状态、校验和、分组缓存及长度计数。
     */
    reset(): void;
    /**
     * 对一个 16 字节分组执行 18 轮置换变换，并同步更新校验和。
     * @param block 待处理的完整 16 字节消息分组。
     */
    private transform;
}
//# sourceMappingURL=md2.d.ts.map