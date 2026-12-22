import { HashAlgorithm } from "./hash-algorithm.js";
/** 可传给 PBKDF2 的密码/盐类型：字节数组，或按 UTF-8 编码的字符串。 */
export type Pbkdf2Input = Uint8Array | string;
/** 可传给 PBKDF2 的哈希描述：算法名称、HashAlgorithm 实例或无参哈希类。 */
export type Pbkdf2Hash = string | HashAlgorithm | (new () => HashAlgorithm);
/**
 * 基于 HMAC 的 PBKDF2（RFC 8018 / RFC 2898）密钥派生类。
 * 对应 .NET 的 Rfc2898DeriveBytes；多次 getBytes 调用会依次返回连续的派生字节流。
 */
export declare class Rfc2898DeriveBytes {
    /**
     * 以字节保存的密码；作为 HMAC 的密钥参与每一次伪随机计算。
     */
    private readonly password;
    /**
     * 派生时附加在块索引之前的盐字节副本。
     */
    private readonly _salt;
    /**
     * 每个输出块执行的 HMAC 迭代次数。
     */
    private readonly _iterations;
    /**
     * 实际使用的底层哈希规范名称（大写）。
     */
    private readonly _hashName;
    /**
     * 以密码为密钥的 HMAC 伪随机函数实例。
     */
    private readonly prf;
    /**
     * 下一个待派生数据块的 1 起始编号。
     */
    private blockIndex;
    /**
     * 最近一次派生并缓存的数据块。
     */
    private block;
    /**
     * 当前缓存数据块中下一个待输出的字节偏移量。
     */
    private blockOffset;
    /**
     * 创建基于 HMAC 的 PBKDF2 密钥派生器。
     * @param password 密码（Uint8Array 或 UTF-8 字符串）。
     * @param salt 盐（Uint8Array 或 UTF-8 字符串）。
     * @param iterations 迭代次数，必须为正整数。
     * @param hash 哈希算法名称、HashAlgorithm 实例或哈希类，默认 SHA1。
     * @throws {RangeError} 迭代次数不是大于等于 1 的安全整数时抛出。
     * @throws {TypeError} 密码、盐或哈希描述无效时抛出。
     */
    constructor(password: Pbkdf2Input, salt: Pbkdf2Input, iterations: number, hash?: Pbkdf2Hash);
    /**
     * 获取当前派生器配置的迭代次数。
     * @returns 每个派生分组进行的 HMAC 运算次数。
     */
    get iterations(): number;
    /**
     * 获取当前盐字节的独立副本。
     * @returns 构造时提供的盐字节副本，修改副本不影响派生状态。
     */
    get salt(): Uint8Array;
    /**
     * 获取实际使用的底层哈希规范名称（大写）。
     * @returns 内置哈希的大写名称或自定义哈希的类名或标签。
     */
    get hashAlgorithm(): string;
    /**
     * 获取接下来的 length 个派生字节；调用会推进内部派生流位置。
     * @param length 本次需要取得的派生字节数。
     * @returns 连续派生流中的下一段字节。
     * @throws {RangeError} 长度不是非负安全整数或超过块计数上限时抛出。
     */
    getBytes(length: number): Uint8Array;
    /**
     * 重置派生流位置，使后续 getBytes 从头开始返回相同字节。
     */
    reset(): void;
    /**
     * 按 RFC 8018 计算指定 1 起始编号的 PBKDF2 输出块。
     * @param blockIndex 输出块编号（1 到 2^32-1）。
     * @returns 长度为底层 HMAC 摘要长度的派生块。
     */
    private deriveBlock;
}
/**
 * PBKDF2 便捷函数（RFC 8018），等价于 new Rfc2898DeriveBytes(...).getBytes(length)。
 * @param password 密码或口令（字节数组或 UTF-8 字符串）。
 * @param salt 盐（字节数组或 UTF-8 字符串）。
 * @param iterations 迭代次数，必须为正整数。
 * @param length 要派生的密钥字节数。
 * @param hash 底层哈希描述，默认 SHA1。
 * @returns 指定长度的派生密钥字节。
 */
export declare function pbkdf2(password: Pbkdf2Input, salt: Pbkdf2Input, iterations: number, length: number, hash?: Pbkdf2Hash): Uint8Array;
//# sourceMappingURL=pbkdf2.d.ts.map