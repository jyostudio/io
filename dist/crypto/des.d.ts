import SymmetricAlgorithm from "./symmetric-algorithm.js";
/**
 * 由 8 字节 DES 密钥经 PC-1 置换和循环移位，生成 16 轮 48 位子密钥。
 * @param key 8 字节 DES 密钥（含奇偶校验位）。
 * @returns 按加密轮次排列的 16 个子密钥。
 */
export declare function createDESSubkeys(key: Uint8Array): bigint[];
/**
 * 对单个 8 字节 DES 数据块执行 16 轮 Feistel 变换。
 * @param block 8 字节明文或密文块。
 * @param subkeys 由 {@link createDESSubkeys} 生成的 16 个子密钥。
 * @param decrypt 为 true 时按逆序使用子密钥进行解密。
 * @returns 转换后的 8 字节数据块。
 */
export declare function desCryptBlock(block: Uint8Array, subkeys: bigint[], decrypt: boolean): Uint8Array;
/**
 * 数据加密标准（DES，块大小 64 位，密钥 64 位含奇偶校验位）。
 */
export default class DES extends SymmetricAlgorithm {
    /**
     * 创建使用默认配置的新 DES 实例（对应 .NET 的 `DES.Create()`）。
     * @returns 新的 DES 算法实例。
     */
    static create(): DES;
    /**
     * 初始化 DES 实例，块大小和密钥长度均为 64 位，并生成随机密钥与 IV。
     */
    constructor();
    /**
     * 获取当前 DES 密钥长度（固定为 64 位）。
     * @returns 固定为 64 位，其中包含奇偶校验位。
     */
    get keySize(): number;
    /**
     * 校验 DES 密钥长度。
     * @param key 待校验的密钥字节。
     * @throws {RangeError} 密钥不是 8 字节时抛出。
     */
    protected validateKey(key: Uint8Array): void;
    /**
     * 创建对单个完整 8 字节数据块执行 DES 加解密的函数。
     * @param encrypt 为 true 时加密，为 false 时解密。
     * @returns 接收 8 字节数据块并返回转换结果的函数。
     */
    createCipher(encrypt: boolean): (/** 一个完整的 DES 分组。 */ block: Uint8Array) => Uint8Array;
}
//# sourceMappingURL=des.d.ts.map