/**
 * 非对称算法支持的标准哈希算法规范名称。
 */
export type HashAlgorithm = "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512";
/**
 * 将不同大小写与分隔写法的哈希名称规范化为标准名称。
 * @param name 哈希算法名称字符串。
 * @returns 规范化的哈希算法名称。
 * @throws {TypeError} 名称不是字符串时抛出。
 * @throws {RangeError} 算法不受支持时抛出。
 */
export declare function normalizeHashAlgorithm(name: string): HashAlgorithm;
/**
 * 获取指定哈希算法输出的固定字节长度。
 * @param algorithm 哈希算法名称。
 * @returns SHA-1、SHA-256、SHA-384、SHA-512 分别对应的 20、32、48、64 字节。
 */
export declare function hashOutputLength(algorithm: HashAlgorithm): number;
/**
 * 获取指定哈希算法用于消息填充与 HMAC 的内部块大小（字节）。
 * @param algorithm 哈希算法名称。
 * @returns SHA-384/SHA-512 为 128 字节，其余为 64 字节。
 */
export declare function hashBlockSize(algorithm: HashAlgorithm): number;
/**
 * 计算 SHA-1 摘要，仅用于兼容旧 DSA 或 RSA PKCS#1 v1.5 场景，新设计不应使用。
 * @param data 待哈希消息字节。
 * @returns 20 字节 SHA-1 摘要。
 * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
 */
export declare function sha1(data: Uint8Array): Uint8Array;
/**
 * 按 FIPS 180-4 计算 SHA-256 摘要。
 * @param data 待哈希消息字节。
 * @returns 32 字节摘要。
 * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
 */
export declare function sha256(data: Uint8Array): Uint8Array;
/**
 * 按 FIPS 180-4 计算 SHA-384 摘要。
 * @param data 待哈希消息字节。
 * @returns 48 字节摘要。
 */
export declare function sha384(data: Uint8Array): Uint8Array;
/**
 * 按 FIPS 180-4 计算 SHA-512 摘要。
 * @param data 待哈希消息字节。
 * @returns 64 字节摘要。
 */
export declare function sha512(data: Uint8Array): Uint8Array;
/**
 * 按指定算法计算任意消息的一次性哈希摘要。
 * @param algorithm 哈希算法名称。
 * @param data 待哈希消息字节。
 * @returns 对应算法的摘要字节。
 * @throws {TypeError} 数据不是字节数组或算法名称不是字符串时抛出。
 * @throws {RangeError} 哈希算法不受支持时抛出。
 */
export declare function hashBytes(algorithm: HashAlgorithm | string, data: Uint8Array): Uint8Array;
/**
 * 按 RFC 2104 计算基于指定哈希算法的一次性 HMAC。
 * @param algorithm 底层哈希算法名称。
 * @param key HMAC 密钥字节；长于分组大小时会先被哈希压缩。
 * @param data 待认证消息字节。
 * @returns HMAC 认证码字节。
 */
export declare function hmacBytes(algorithm: HashAlgorithm | string, key: Uint8Array, data: Uint8Array): Uint8Array;
/**
 * 按 RFC 5869 从输入密钥材料执行 HKDF 提取与扩展，派生指定长度的密钥材料。
 * @param algorithm 用于 HKDF 的底层哈希算法名称。
 * @param ikm 输入密钥材料（IKM）。
 * @param salt 可选盐值；空数组按 RFC 5869 等同 HashLen 个零字节。
 * @param info 可选上下文与绑定信息。
 * @param length 输出密钥材料长度（1 到 255 × HashLen 字节）。
 * @returns 指定长度的派生密钥字节。
 * @throws {RangeError} 输出长度不是允许范围内的整数时抛出。
 * @throws {TypeError} IKM、salt 或 info 不是字节数组时抛出。
 */
export declare function hkdfDerive(algorithm: HashAlgorithm | string, ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, length: number): Uint8Array;
//# sourceMappingURL=hash.d.ts.map