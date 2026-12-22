import { assertByteArray, HashAlgorithm } from "./hash-algorithm.js";
import { MD5 } from "./md5.js";
import { SHA1 } from "./sha1.js";
import { SHA256 } from "./sha256.js";
import { SHA384, SHA512 } from "./sha512.js";
const EMPTY_KEY = new Uint8Array(0);
/**
 * 基于 HMAC（RFC 2104）的哈希算法基类。
 * 支持增量 append/update + digest，以及 .NET 风格 computeHash。
 */
export class HMAC extends HashAlgorithm {
    /**
     * 每次重置或计算外层摘要时创建底层哈希算法实例的工厂。
     * @returns 已初始化、可接收消息字节的哈希实例。
     */
    private readonly createHash: () => HashAlgorithm;
    /**
     * 底层哈希算法的输入分组大小（字节），用于确定填充后密钥长度。
     */
    private readonly blockSizeBytes: number;
    /**
     * HMAC 最终输出的摘要长度（位）。
     */
    private readonly digestSizeBits: number;
    /**
     * 当前原始 HMAC 密钥的副本，供读取或重新设置密钥时使用。
     */
    private originalKey: Uint8Array;
    /**
     * 预计算的内部填充字节（规范化密钥与 0x36 逐字节异或后补足到分组大小）。
     */
    private innerPad: Uint8Array;
    /**
     * 预计算的外部填充字节（规范化密钥与 0x5c 逐字节异或后补足到分组大小）。
     */
    private outerPad: Uint8Array;
    /**
     * 持续吸收消息并已预先写入内部填充的底层哈希实例。
     */
    private inner: HashAlgorithm;
    /**
     * 创建 HMAC 实例并初始化内外填充。
     * @param createHash 创建底层哈希算法实例的工厂。
     * @param blockSizeBytes 底层哈希算法的输入块大小（字节）。
     * @param key 密钥；超过块大小时会先做一次底层哈希。
     * @throws {TypeError} 工厂不是函数或密钥不是字节数组时抛出。
     * @throws {RangeError} 块大小不是正整数时抛出。
     */
    public constructor(createHash: () => HashAlgorithm, blockSizeBytes: number, key: Uint8Array = EMPTY_KEY) {
        super();
        if (typeof createHash !== "function") {
            throw new TypeError("“createHash”必须是函数。");
        }
        if (!Number.isInteger(blockSizeBytes) || blockSizeBytes <= 0) {
            throw new RangeError("“blockSizeBytes”必须是正整数。");
        }
        assertByteArray(key, "key");
        this.createHash = createHash;
        this.blockSizeBytes = blockSizeBytes;
        this.digestSizeBits = createHash().hashSize;
        this.originalKey = key.slice();
        this.innerPad = new Uint8Array(blockSizeBytes);
        this.outerPad = new Uint8Array(blockSizeBytes);
        this.inner = createHash();
        this.setKeyInternal(this.originalKey);
    }
    /**
     * 获取底层哈希算法的输入分组大小（字节）。
     * @returns 计算内外填充时使用的分组字节数。
     */
    public override get blockSize(): number {
        return this.blockSizeBytes;
    }
    /**
     * 获取 HMAC 输出摘要长度（位）。
     * @returns 底层哈希算法输出的摘要位数。
     */
    public override get hashSize(): number {
        return this.digestSizeBits;
    }
    /**
     * 获取当前 HMAC 密钥的独立副本。
     * @returns 未经分组填充的原始密钥字节副本。
     */
    public get key(): Uint8Array {
        return this.originalKey.slice();
    }
    /**
     * 设置 HMAC 密钥并重新计算内外填充；长度超过分组的密钥会先经过底层哈希压缩。
     * @param value 新的 HMAC 密钥字节。
     * @throws {TypeError} 密钥不是 `Uint8Array` 时抛出。
     */
    public set key(value: Uint8Array) {
        assertByteArray(value, "key");
        this.originalKey = value.slice();
        this.setKeyInternal(this.originalKey);
    }
    /**
     * 将新数据追加到内部哈希状态。
     * @param data 要参与 HMAC 的消息字节。
     * @returns 当前 HMAC 实例，以便链式调用。
     */
    public override append(data: Uint8Array): this {
        assertByteArray(data, "data");
        this.inner.append(data);
        return this;
    }
    /**
     * 完成内部摘要、计算外部摘要并自动重置，返回 HMAC 结果。
     * @returns HMAC 摘要字节。
     */
    public override digest(): Uint8Array {
        const innerDigest = this.inner.digest();
        const outer = this.createHash();
        outer.append(this.outerPad);
        outer.append(innerDigest);
        const result = outer.digest();
        this.reset();
        return result;
    }
    /**
     * 重新创建内部哈希并写入内部填充，丢弃此前累积的消息状态。
     */
    public override reset(): void {
        this.inner = this.createHash();
        this.inner.append(this.innerPad);
    }
    /**
     * 将密钥规范化并重新生成内部与外部填充块。
     * @param key 已校验类型的原始 HMAC 密钥。
     */
    private setKeyInternal(key: Uint8Array): void {
        let normalized: Uint8Array;
        if (key.length > this.blockSizeBytes) {
            normalized = this.createHash().computeHash(key);
        }
        else {
            normalized = key;
        }
        this.innerPad.fill(0);
        this.outerPad.fill(0);
        for (let i = 0; i < normalized.length; i++) {
            this.innerPad[i] = normalized[i] ^ 0x36;
            this.outerPad[i] = normalized[i] ^ 0x5c;
        }
        for (let i = normalized.length; i < this.blockSizeBytes; i++) {
            this.innerPad[i] = 0x36;
            this.outerPad[i] = 0x5c;
        }
        this.reset();
    }
}
/** HMAC-MD5（RFC 2104，块大小 64 字节）。 */
export class HMACMD5 extends HMAC {
    /**
     * 创建使用可选密钥的 HMAC-MD5 实例。
     * @param key HMAC 密钥，默认空密钥。
     */
    public constructor(key: Uint8Array = EMPTY_KEY) {
        super(/** 为 HMAC 创建哈希器。 @returns 新的 MD5 实例。 */ () => new MD5(), 64, key);
    }
}
/** HMAC-SHA1（RFC 2104，块大小 64 字节）。 */
export class HMACSHA1 extends HMAC {
    /**
     * 创建使用可选密钥的 HMAC-SHA1 实例。
     * @param key HMAC 密钥，默认空密钥。
     */
    public constructor(key: Uint8Array = EMPTY_KEY) {
        super(/** 为 HMAC 创建哈希器。 @returns 新的 SHA1 实例。 */ () => new SHA1(), 64, key);
    }
}
/** HMAC-SHA256（RFC 2104，块大小 64 字节）。 */
export class HMACSHA256 extends HMAC {
    /**
     * 创建使用可选密钥的 HMAC-SHA256 实例。
     * @param key HMAC 密钥，默认空密钥。
     */
    public constructor(key: Uint8Array = EMPTY_KEY) {
        super(/** 为 HMAC 创建哈希器。 @returns 新的 SHA256 实例。 */ () => new SHA256(), 64, key);
    }
}
/** HMAC-SHA384（RFC 2104，块大小 128 字节）。 */
export class HMACSHA384 extends HMAC {
    /**
     * 创建使用可选密钥的 HMAC-SHA384 实例。
     * @param key HMAC 密钥，默认空密钥。
     */
    public constructor(key: Uint8Array = EMPTY_KEY) {
        super(/** 为 HMAC 创建哈希器。 @returns 新的 SHA384 实例。 */ () => new SHA384(), 128, key);
    }
}
/** HMAC-SHA512（RFC 2104，块大小 128 字节）。 */
export class HMACSHA512 extends HMAC {
    /**
     * 创建使用可选密钥的 HMAC-SHA512 实例。
     * @param key HMAC 密钥，默认空密钥。
     */
    public constructor(key: Uint8Array = EMPTY_KEY) {
        super(/** 为 HMAC 创建哈希器。 @returns 新的 SHA512 实例。 */ () => new SHA512(), 128, key);
    }
}
