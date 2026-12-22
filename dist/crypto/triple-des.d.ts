import SymmetricAlgorithm from "./symmetric-algorithm.js";
/**
 * 三重数据加密标准（TripleDES/3DES，EDE 模式，支持 2-key 与 3-key）。
 */
export default class TripleDES extends SymmetricAlgorithm {
    /**
     * 创建使用默认配置的新 TripleDES 实例（对应 .NET 的 `TripleDES.Create()`）。
     * @returns 新的 TripleDES 算法实例。
     */
    static create(): TripleDES;
    /**
     * 初始化 TripleDES 实例，块大小为 64 位、默认密钥长度为 192 位，并生成随机密钥与 IV。
     */
    constructor();
    /**
     * 获取当前 TripleDES 密钥长度（以位为单位）。
     * @returns 使用两把子密钥时为 128 位，使用三把时为 192 位。
     */
    get keySize(): number;
    /**
     * 设置密钥长度，并生成对应长度的新随机密钥。
     * @param value 密钥长度，仅支持 128 位（2-key）或 192 位（3-key）。
     * @throws {RangeError} 密钥长度不是 128 或 192 位时抛出。
     */
    set keySize(value: number);
    /**
     * 校验 TripleDES 密钥长度。
     * @param key 待校验的密钥字节。
     * @throws {RangeError} 密钥不是 16 或 24 字节时抛出。
     */
    protected validateKey(key: Uint8Array): void;
    /**
     * 创建对单个完整 8 字节数据块执行 TripleDES EDE 加解密的函数。
     * @param encrypt 为 true 时按 EDE 顺序加密，为 false 时按逆序解密。
     * @returns 接收 8 字节数据块并返回转换结果的函数。
     */
    createCipher(encrypt: boolean): (/** 一个完整的 TripleDES 分组。 */ block: Uint8Array) => Uint8Array;
}
//# sourceMappingURL=triple-des.d.ts.map