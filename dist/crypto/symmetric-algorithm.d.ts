import CipherMode from "./cipher-mode.js";
import PaddingMode from "./padding-mode.js";
import type { CryptoTransform } from "./transform.js";
/**
 * 内部使用的规范化分组工作模式键名。
 */
export type CipherModeKey = "cbc" | "ecb" | "ofb" | "cfb" | "ctr" | "cts";
/**
 * 内部使用的规范化块填充模式键名。
 */
export type PaddingModeKey = "none" | "pkcs7" | "zeros" | "ansix923" | "iso10126";
/**
 * 将分组模式枚举值或字符串规范化为内部键名，未指定时默认使用 CBC。
 * @param mode 分组模式枚举值或模式名称字符串。
 * @returns 小写模式键名。
 * @throws {TypeError} 传入的模式不受支持时抛出。
 */
export declare function resolveCipherMode(mode: CipherMode | string | undefined): CipherModeKey;
/**
 * 将填充模式枚举值或字符串规范化为内部键名，未指定时默认使用 PKCS#7。
 * @param padding 填充模式枚举值或模式名称字符串。
 * @returns 小写填充模式键名。
 * @throws {TypeError} 传入的填充模式不受支持时抛出。
 */
export declare function resolvePaddingMode(padding: PaddingMode | string | undefined): PaddingModeKey;
/**
 * 生成密码学安全的随机字节，底层由运行环境的加密随机源提供。
 * @param length 需生成的随机字节数。
 * @returns 指定长度的随机字节数组。
 */
export declare function randomBytes(length: number): Uint8Array;
/**
 * 对称加密算法抽象基类（对应 .NET SymmetricAlgorithm）。
 */
export default abstract class SymmetricAlgorithm {
    /** 当前密钥的私有副本。 */
    protected _key: Uint8Array;
    /** 当前初始化向量（IV）的私有副本。 */
    protected _iv: Uint8Array;
    /** 当前分组工作模式的内部键名，默认 CBC。 */
    protected _mode: CipherModeKey;
    /** 当前块填充模式的内部键名，默认 PKCS#7。 */
    protected _padding: PaddingModeKey;
    /** CFB 模式使用的反馈大小（位），默认 8 位。 */
    protected _feedbackSize: number;
    /** 算法分组大小（字节），由具体对称算法构造时确定。 */
    protected readonly _blockSizeBytes: number;
    /**
     * 初始化算法公共状态，并生成随机默认密钥与初始化向量。
     * @param blockSizeBytes 分组大小（字节）。
     * @param keyBytes 默认密钥长度（字节）。
     */
    protected constructor(blockSizeBytes: number, keyBytes: number);
    /**
     * 获取算法分组大小（位）。
     * @returns 单个完整分组占用的位数。
     */
    get blockSize(): number;
    /**
     * 获取当前密钥的副本，防止外部修改实例内部状态。
     * @returns 与内部密钥不共享存储的字节数组。
     */
    get key(): Uint8Array;
    /**
     * 设置密钥；会先按具体算法校验长度，再保存一份独立副本。
     * @param value 新的密钥字节数组。
     * @throws {TypeError} 传入值不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 密钥长度不符合具体算法要求时抛出。
     */
    set key(value: Uint8Array);
    /**
     * 获取当前初始化向量（IV）的副本。
     * @returns 长度为一个分组的独立字节数组。
     */
    get iv(): Uint8Array;
    /**
     * 设置初始化向量（IV）；长度必须等于算法分组大小，并保存独立副本。
     * @param value 新的 IV 字节数组。
     * @throws {RangeError} 传入值不是 `Uint8Array` 或长度不等于分组大小时抛出。
     */
    set iv(value: Uint8Array);
    /**
     * 获取当前分组工作模式对应的 {@link CipherMode} 枚举值。
     * @returns 当前使用的模式枚举值，默认为 CBC。
     */
    get mode(): CipherMode;
    /**
     * 设置分组工作模式，接受枚举值或其名称字符串。
     * @param value 目标分组工作模式。
     * @throws {TypeError} 模式无效时抛出。
     */
    set mode(value: CipherMode | string);
    /**
     * 获取当前块填充模式对应的 {@link PaddingMode} 枚举值。
     * @returns 当前使用的填充枚举值，默认为 PKCS#7。
     */
    get padding(): PaddingMode;
    /**
     * 设置块填充模式，接受枚举值或其名称字符串。
     * @param value 目标填充模式。
     * @throws {TypeError} 填充模式无效时抛出。
     */
    set padding(value: PaddingMode | string);
    /**
     * 获取 CFB 模式的反馈大小（位），默认 8 位。
     * @returns 每轮反馈到移位寄存器的位数。
     */
    get feedbackSize(): number;
    /**
     * 设置 CFB 模式的反馈大小。
     * @param value 8 到分组位数之间、且为 8 的倍数的反馈大小（位）。
     * @throws {RangeError} 取值越界或不是 8 的倍数时抛出。
     */
    set feedbackSize(value: number);
    /**
     * 获取当前算法实际使用的密钥长度（位）。
     * @returns 当前密钥的位数，不包含初始化向量。
     */
    abstract get keySize(): number;
    /**
     * 校验密钥是否满足具体算法的长度与格式要求。
     * @param key 待校验的密钥字节。
     * @throws {RangeError} 密钥不满足算法要求时由实现抛出。
     */
    protected abstract validateKey(key: Uint8Array): void;
    /**
     * 按当前 `keySize` 生成并替换为新的随机密钥。
     */
    generateKey(): void;
    /**
     * 生成与当前分组等长的新随机初始化向量（IV）。
     */
    generateIV(): void;
    /**
     * 创建作用于单个完整分组的底层加解密函数。
     * @param encrypt 为 true 时加密，为 false 时解密。
     * @returns 接收一个完整分组并返回新数组的转换函数。
     */
    abstract createCipher(encrypt: boolean): (/** 一个完整的密码分组。 */ block: Uint8Array) => Uint8Array;
    /**
     * 按当前密钥、IV、工作模式和填充设置创建流式加密转换器。
     * @returns 可传给 {@link CryptoStream} 的加密转换器。
     */
    createEncryptor(): CryptoTransform;
    /**
     * 按当前密钥、IV、工作模式和填充设置创建流式解密转换器。
     * @returns 可传给 {@link CryptoStream} 的解密转换器。
     */
    createDecryptor(): CryptoTransform;
}
/**
 * 为对称算法创建通用流式转换器，统一处理分组拼接、填充、CBC/ECB/CFB/OFB/CTR/CTS 模式与跨调用状态。
 * @param algorithm 已配置密钥、IV、模式与填充的对称算法。
 * @param encrypt 为 true 时创建加密转换器，为 false 时创建解密转换器。
 * @returns 对外提供 `transformBlock` 与 `transformFinalBlock` 的转换器。
 */
export declare function createSymmetricTransform(algorithm: SymmetricAlgorithm, encrypt: boolean): CryptoTransform;
//# sourceMappingURL=symmetric-algorithm.d.ts.map