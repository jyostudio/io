/**
 * 非对称算法内部使用的字节 / 大整数 / Base64URL 工具。
 * 仅依赖标准 JavaScript，不依赖 Node.js 或 Web Crypto 的加解密实现。
 */
/** 可转换为非负 BigInteger 的输入形式。数字必须是非负安全整数。 */
export type BigIntLike = bigint | number | Uint8Array;
/**
 * 将无符号大端字节序列转换为非负大整数。
 * @param bytes 待转换的字节数组。
 * @returns 对应的大整数。
 * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
 */
export declare function bytesToBigInt(bytes: Uint8Array): bigint;
/**
 * 将非负 bigint 转换为大端字节序列。
 * 未指定 length 时返回最短无符号表示（0 表示为单字节 0x00）；
 * 指定 length 时左填充 0，若数值无法容纳则抛出 RangeError。
 * @param value 待转换的非负大整数。
 * @param length 可选的固定输出字节长度。
 * @returns 大端字节数组。
 * @throws {RangeError} 输入为负、长度非法或数值无法容纳时抛出。
 */
export declare function bigIntToBytes(value: bigint, length?: number): Uint8Array;
/**
 * 将大整数、非负安全整数或大端字节数组统一规范化为非负大整数。
 * @param value 待转换的数值或字节数组。
 * @param name 用于错误信息的参数名称。
 * @returns 非负大整数。
 * @throws {RangeError} 输入为负或数字不是安全整数时抛出。
 * @throws {TypeError} 输入类型不受支持时抛出。
 */
export declare function toBigInt(value: BigIntLike, name?: string): bigint;
/**
 * 解析十六进制字符串为字节数组，忽略空白与可选的 `0x` 前缀。
 * @param hex 待解析的十六进制文本。
 * @returns 解析得到的字节数组。
 * @throws {TypeError} 输入不是字符串时抛出。
 * @throws {RangeError} 含有非法字符或长度为奇数时抛出。
 */
export declare function hexToBytes(hex: string): Uint8Array;
/**
 * 将字节序列编码为每字节两位的小写十六进制字符串。
 * @param bytes 待编码的字节数组。
 * @returns 小写十六进制文本。
 */
export declare function bytesToHex(bytes: Uint8Array): string;
/**
 * 按参数顺序拼接多个字节数组。
 * @param parts 待拼接的字节数组片段。
 * @returns 拼接后的新字节数组。
 */
export declare function concatBytes(...parts: Uint8Array[]): Uint8Array;
/**
 * 对两个等长字节数组逐字节异或。
 * @param left 第一个操作数字节数组。
 * @param right 第二个操作数字节数组。
 * @returns 逐字节异或后的新数组。
 * @throws {RangeError} 两个数组长度不同时抛出。
 */
export declare function xorBytes(left: Uint8Array, right: Uint8Array): Uint8Array;
/**
 * 以恒定时间比较两个字节数组是否完全相等。
 * @param left 第一个字节数组。
 * @param right 第二个字节数组。
 * @returns 长度与内容均相同时为 true。
 */
export declare function equalBytes(left: Uint8Array, right: Uint8Array): boolean;
/**
 * 将字节数组编码为无填充 Base64URL 字符串（RFC 4648 §5，用于 JWK 等场景）。
 * @param bytes 待编码的字节数组。
 * @returns 不含 `=` 填充的 Base64URL 文本。
 */
export declare function base64UrlEncode(bytes: Uint8Array): string;
/**
 * 解码 Base64URL 字符串，并校验可选填充、字符集与末尾未使用位。
 * @param text 待解码的 Base64URL 文本。
 * @returns 解码得到的字节数组。
 * @throws {TypeError} 输入不是字符串时抛出。
 * @throws {RangeError} 长度、填充、字符或末尾比特非法时抛出。
 */
export declare function base64UrlDecode(text: string): Uint8Array;
//# sourceMappingURL=encoding.d.ts.map