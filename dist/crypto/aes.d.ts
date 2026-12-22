import SymmetricAlgorithm from "./symmetric-algorithm.js";
/**
 * AES 扩展密钥（供 AEAD 等原生扩展复用）。
 */
export interface AesKeySchedule {
    /** 按轮次顺序展开、长度为 `4 × (rounds + 1)` 的 32 位轮密钥字。 */
    readonly words: Uint32Array;
    /** 加密轮数：128 位密钥为 10 轮，192 位为 12 轮，256 位为 14 轮。 */
    readonly rounds: number;
}
/**
 * 校验 AES 密钥长度，并按 AES 密钥扩展算法生成轮密钥。
 * @param key 16 字节（AES-128）、24 字节（AES-192）或 32 字节（AES-256）密钥。
 * @returns 可供块加解密及 AEAD 实现复用的扩展密钥。
 * @throws {RangeError} 密钥长度不是 16、24 或 32 字节时抛出。
 */
export declare function createAesKeySchedule(key: Uint8Array): AesKeySchedule;
/**
 * 加密单个 16 字节 AES 块，不修改传入的块。
 * @param block 16 字节明文块。
 * @param keyOrSchedule 16、24 或 32 字节原始密钥，或已扩展的 AES 轮密钥。
 * @returns 新的 16 字节密文块。
 * @throws {RangeError} 数据块不是 16 字节或密钥长度无效时抛出。
 * @throws {TypeError} 扩展密钥结构无效时抛出。
 */
export declare function encryptAesBlock(block: Uint8Array, keyOrSchedule: Uint8Array | AesKeySchedule): Uint8Array;
/**
 * 解密单个 16 字节 AES 块，不修改传入的块。
 * @param block 16 字节密文块。
 * @param keyOrSchedule 16、24 或 32 字节原始密钥，或已扩展的 AES 轮密钥。
 * @returns 新的 16 字节明文块。
 * @throws {RangeError} 数据块不是 16 字节或密钥长度无效时抛出。
 * @throws {TypeError} 扩展密钥结构无效时抛出。
 */
export declare function decryptAesBlock(block: Uint8Array, keyOrSchedule: Uint8Array | AesKeySchedule): Uint8Array;
/**
 * 高级加密标准（AES/Rijndael，块大小 128 位；支持 128/192/256 位密钥）。
 */
export default class Aes extends SymmetricAlgorithm {
    /**
     * 创建使用默认配置的新 AES 实例（对应 .NET 的 `Aes.Create()`）。
     * @returns 新的 AES 算法实例。
     */
    static create(): Aes;
    /**
     * 初始化 AES 实例，块大小为 128 位、默认密钥长度为 256 位，并生成随机密钥与 IV。
     */
    constructor();
    /**
     * 获取当前 AES 密钥长度（以位为单位）。
     * @returns 当前密钥的位数，为 128、192 或 256。
     */
    get keySize(): number;
    /**
     * 设置 AES 密钥长度，并生成对应长度的新随机密钥。
     * @param value 密钥长度，仅支持 128、192 或 256 位。
     * @throws {RangeError} 密钥长度不是受支持值时抛出。
     */
    set keySize(value: number);
    /**
     * 校验 AES 密钥长度是否为 16、24 或 32 字节。
     * @param key 待校验的密钥字节。
     * @throws {RangeError} 密钥长度无效时抛出。
     */
    protected validateKey(key: Uint8Array): void;
    /**
     * 创建对单个完整 16 字节数据块执行 AES 加解密的函数。
     * @param encrypt 为 true 时执行加密轮变换，为 false 时执行逆向轮变换。
     * @returns 接收 16 字节数据块并返回转换结果的函数。
     * @throws {RangeError} 当前密钥或传入块长度无效时抛出。
     */
    createCipher(encrypt: boolean): (/** 一个完整的 AES 分组。 */ block: Uint8Array) => Uint8Array;
}
//# sourceMappingURL=aes.d.ts.map