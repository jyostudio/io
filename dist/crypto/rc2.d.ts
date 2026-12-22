import SymmetricAlgorithm from "./symmetric-algorithm.js";
/**
 * RC2 块加密算法（RFC 2268）。
 */
export default class RC2 extends SymmetricAlgorithm {
    #private;
    /**
     * 创建使用默认配置的新 RC2 实例（对应 .NET 的 `RC2.Create()`）。
     * @returns 新的 RC2 算法实例。
     */
    static create(): RC2;
    /**
     * 初始化 RC2 实例，块大小为 64 位、默认密钥长度为 128 位，并生成随机密钥与 IV。
     */
    constructor();
    /**
     * 获取当前 RC2 密钥长度（以位为单位）。
     * @returns 原始密钥占用的位数，与 `effectiveKeyBits` 分开设置。
     */
    get keySize(): number;
    /**
     * 设置 RC2 密钥长度，并生成对应长度的新随机密钥。
     * @param value 密钥长度（8 到 1024 位，且为 8 的倍数）。
     * @throws {RangeError} 密钥长度不在范围内或不是 8 的倍数时抛出。
     */
    set keySize(value: number);
    /**
     * 获取参与密钥扩展的有效密钥位数。
     * @returns 扩展密钥时使用的有效位数，默认为 128。
     */
    get effectiveKeyBits(): number;
    /**
     * 设置参与密钥扩展的有效密钥位数。
     * @param value 1 到 1024 之间的整数。
     * @throws {RangeError} 取值越界或不是整数时抛出。
     */
    set effectiveKeyBits(value: number);
    /**
     * 校验 RC2 密钥长度。
     * @param key 待校验的密钥字节。
     * @throws {RangeError} 密钥不是 1 到 128 字节时抛出。
     */
    protected validateKey(key: Uint8Array): void;
    /**
     * 创建对单个完整 8 字节数据块执行 RC2 加解密的函数。
     * @param encrypt 为 true 时执行 16 轮混合与 Mash 运算，为 false 时按逆过程解密。
     * @returns 接收 8 字节数据块并返回转换结果的函数。
     */
    createCipher(encrypt: boolean): (/** 一个完整的 RC2 分组。 */ block: Uint8Array) => Uint8Array;
}
//# sourceMappingURL=rc2.d.ts.map