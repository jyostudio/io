import { HashAlgorithm } from "./hash-algorithm.js";
/**
 * 基于 HMAC（RFC 2104）的哈希算法基类。
 * 支持增量 append/update + digest，以及 .NET 风格 computeHash。
 */
export declare class HMAC extends HashAlgorithm {
    /**
     * 每次重置或计算外层摘要时创建底层哈希算法实例的工厂。
     * @returns 已初始化、可接收消息字节的哈希实例。
     */
    private readonly createHash;
    /**
     * 底层哈希算法的输入分组大小（字节），用于确定填充后密钥长度。
     */
    private readonly blockSizeBytes;
    /**
     * HMAC 最终输出的摘要长度（位）。
     */
    private readonly digestSizeBits;
    /**
     * 当前原始 HMAC 密钥的副本，供读取或重新设置密钥时使用。
     */
    private originalKey;
    /**
     * 预计算的内部填充字节（规范化密钥与 0x36 逐字节异或后补足到分组大小）。
     */
    private innerPad;
    /**
     * 预计算的外部填充字节（规范化密钥与 0x5c 逐字节异或后补足到分组大小）。
     */
    private outerPad;
    /**
     * 持续吸收消息并已预先写入内部填充的底层哈希实例。
     */
    private inner;
    /**
     * 创建 HMAC 实例并初始化内外填充。
     * @param createHash 创建底层哈希算法实例的工厂。
     * @param blockSizeBytes 底层哈希算法的输入块大小（字节）。
     * @param key 密钥；超过块大小时会先做一次底层哈希。
     * @throws {TypeError} 工厂不是函数或密钥不是字节数组时抛出。
     * @throws {RangeError} 块大小不是正整数时抛出。
     */
    constructor(createHash: () => HashAlgorithm, blockSizeBytes: number, key?: Uint8Array);
    /**
     * 获取底层哈希算法的输入分组大小（字节）。
     * @returns 计算内外填充时使用的分组字节数。
     */
    get blockSize(): number;
    /**
     * 获取 HMAC 输出摘要长度（位）。
     * @returns 底层哈希算法输出的摘要位数。
     */
    get hashSize(): number;
    /**
     * 获取当前 HMAC 密钥的独立副本。
     * @returns 未经分组填充的原始密钥字节副本。
     */
    get key(): Uint8Array;
    /**
     * 设置 HMAC 密钥并重新计算内外填充；长度超过分组的密钥会先经过底层哈希压缩。
     * @param value 新的 HMAC 密钥字节。
     * @throws {TypeError} 密钥不是 `Uint8Array` 时抛出。
     */
    set key(value: Uint8Array);
    /**
     * 将新数据追加到内部哈希状态。
     * @param data 要参与 HMAC 的消息字节。
     * @returns 当前 HMAC 实例，以便链式调用。
     */
    append(data: Uint8Array): this;
    /**
     * 完成内部摘要、计算外部摘要并自动重置，返回 HMAC 结果。
     * @returns HMAC 摘要字节。
     */
    digest(): Uint8Array;
    /**
     * 重新创建内部哈希并写入内部填充，丢弃此前累积的消息状态。
     */
    reset(): void;
    /**
     * 将密钥规范化并重新生成内部与外部填充块。
     * @param key 已校验类型的原始 HMAC 密钥。
     */
    private setKeyInternal;
}
/** HMAC-MD5（RFC 2104，块大小 64 字节）。 */
export declare class HMACMD5 extends HMAC {
    /**
     * 创建使用可选密钥的 HMAC-MD5 实例。
     * @param key HMAC 密钥，默认空密钥。
     */
    constructor(key?: Uint8Array);
}
/** HMAC-SHA1（RFC 2104，块大小 64 字节）。 */
export declare class HMACSHA1 extends HMAC {
    /**
     * 创建使用可选密钥的 HMAC-SHA1 实例。
     * @param key HMAC 密钥，默认空密钥。
     */
    constructor(key?: Uint8Array);
}
/** HMAC-SHA256（RFC 2104，块大小 64 字节）。 */
export declare class HMACSHA256 extends HMAC {
    /**
     * 创建使用可选密钥的 HMAC-SHA256 实例。
     * @param key HMAC 密钥，默认空密钥。
     */
    constructor(key?: Uint8Array);
}
/** HMAC-SHA384（RFC 2104，块大小 128 字节）。 */
export declare class HMACSHA384 extends HMAC {
    /**
     * 创建使用可选密钥的 HMAC-SHA384 实例。
     * @param key HMAC 密钥，默认空密钥。
     */
    constructor(key?: Uint8Array);
}
/** HMAC-SHA512（RFC 2104，块大小 128 字节）。 */
export declare class HMACSHA512 extends HMAC {
    /**
     * 创建使用可选密钥的 HMAC-SHA512 实例。
     * @param key HMAC 密钥，默认空密钥。
     */
    constructor(key?: Uint8Array);
}
//# sourceMappingURL=hmac.d.ts.map