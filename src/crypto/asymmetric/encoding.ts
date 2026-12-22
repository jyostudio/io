/**
 * 非对称算法内部使用的字节 / 大整数 / Base64URL 工具。
 * 仅依赖标准 JavaScript，不依赖 Node.js 或 Web Crypto 的加解密实现。
 */
/** 可转换为非负 BigInteger 的输入形式。数字必须是非负安全整数。 */
export type BigIntLike = bigint | number | Uint8Array;
const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const BASE64URL_DECODE_TABLE = (/** 初始化 Base64URL 解码表。 @returns 以 ASCII 码为下标的数值表，非法字符对应 -1。 */ () => {
    const table = new Int16Array(128);
    table.fill(-1);
    for (let i = 0; i < BASE64URL_ALPHABET.length; i++) {
        table[BASE64URL_ALPHABET.charCodeAt(i)] = i;
    }
    return table;
})();
/**
 * 将无符号大端字节序列转换为非负大整数。
 * @param bytes 待转换的字节数组。
 * @returns 对应的大整数。
 * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
 */
export function bytesToBigInt(bytes: Uint8Array): bigint {
    if (!(bytes instanceof Uint8Array)) {
        throw new TypeError("bytes 必须是 Uint8Array。");
    }
    let result = 0n;
    for (let i = 0; i < bytes.length; i++) {
        result = (result << 8n) | BigInt(bytes[i]);
    }
    return result;
}
/**
 * 将非负 bigint 转换为大端字节序列。
 * 未指定 length 时返回最短无符号表示（0 表示为单字节 0x00）；
 * 指定 length 时左填充 0，若数值无法容纳则抛出 RangeError。
 * @param value 待转换的非负大整数。
 * @param length 可选的固定输出字节长度。
 * @returns 大端字节数组。
 * @throws {RangeError} 输入为负、长度非法或数值无法容纳时抛出。
 */
export function bigIntToBytes(value: bigint, length?: number): Uint8Array {
    if (typeof value !== "bigint" || value < 0n) {
        throw new RangeError("value 必须是非负 bigint。");
    }
    if (length !== undefined) {
        if (!Number.isInteger(length) || length < 0) {
            throw new RangeError("length 必须是非负整数。");
        }
        const out = new Uint8Array(length);
        let remaining = value;
        for (let i = length - 1; i >= 0 && remaining > 0n; i--) {
            out[i] = Number(remaining & 0xffn);
            remaining >>= 8n;
        }
        if (remaining > 0n) {
            throw new RangeError(`整数无法容纳在 ${length} 字节内。`);
        }
        return out;
    }
    if (value === 0n) {
        return new Uint8Array([0]);
    }
    let hex = value.toString(16);
    if (hex.length % 2 !== 0)
        hex = "0" + hex;
    const out = new Uint8Array(hex.length / 2);
    for (let i = 0; i < out.length; i++) {
        out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
}
/**
 * 将大整数、非负安全整数或大端字节数组统一规范化为非负大整数。
 * @param value 待转换的数值或字节数组。
 * @param name 用于错误信息的参数名称。
 * @returns 非负大整数。
 * @throws {RangeError} 输入为负或数字不是安全整数时抛出。
 * @throws {TypeError} 输入类型不受支持时抛出。
 */
export function toBigInt(value: BigIntLike, name = "value"): bigint {
    if (typeof value === "bigint") {
        if (value < 0n)
            throw new RangeError(`${name} 必须是非负整数。`);
        return value;
    }
    if (typeof value === "number") {
        if (!Number.isSafeInteger(value) || value < 0) {
            throw new RangeError(`${name} 必须是非负安全整数。`);
        }
        return BigInt(value);
    }
    if (value instanceof Uint8Array) {
        return bytesToBigInt(value);
    }
    throw new TypeError(`${name} 必须是 bigint、number 或 Uint8Array。`);
}
/**
 * 解析十六进制字符串为字节数组，忽略空白与可选的 `0x` 前缀。
 * @param hex 待解析的十六进制文本。
 * @returns 解析得到的字节数组。
 * @throws {TypeError} 输入不是字符串时抛出。
 * @throws {RangeError} 含有非法字符或长度为奇数时抛出。
 */
export function hexToBytes(hex: string): Uint8Array {
    if (typeof hex !== "string")
        throw new TypeError("hex 必须是字符串。");
    let clean = hex.replace(/\s+/g, "");
    if (clean.startsWith("0x") || clean.startsWith("0X"))
        clean = clean.slice(2);
    if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length % 2 !== 0) {
        throw new RangeError("无效的十六进制字符串。");
    }
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) {
        out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
}
/**
 * 将字节序列编码为每字节两位的小写十六进制字符串。
 * @param bytes 待编码的字节数组。
 * @returns 小写十六进制文本。
 */
export function bytesToHex(bytes: Uint8Array): string {
    let out = "";
    for (let i = 0; i < bytes.length; i++) {
        out += bytes[i].toString(16).padStart(2, "0");
    }
    return out;
}
/**
 * 按参数顺序拼接多个字节数组。
 * @param parts 待拼接的字节数组片段。
 * @returns 拼接后的新字节数组。
 */
export function concatBytes(...parts: Uint8Array[]): Uint8Array {
    let total = 0;
    for (const part of parts)
        total += part.length;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
}
/**
 * 对两个等长字节数组逐字节异或。
 * @param left 第一个操作数字节数组。
 * @param right 第二个操作数字节数组。
 * @returns 逐字节异或后的新数组。
 * @throws {RangeError} 两个数组长度不同时抛出。
 */
export function xorBytes(left: Uint8Array, right: Uint8Array): Uint8Array {
    if (left.length !== right.length) {
        throw new RangeError("异或运算要求两个字节数组长度相同。");
    }
    const out = new Uint8Array(left.length);
    for (let i = 0; i < left.length; i++)
        out[i] = left[i] ^ right[i];
    return out;
}
/**
 * 以恒定时间比较两个字节数组是否完全相等。
 * @param left 第一个字节数组。
 * @param right 第二个字节数组。
 * @returns 长度与内容均相同时为 true。
 */
export function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
    if (left.length !== right.length)
        return false;
    let diff = 0;
    for (let i = 0; i < left.length; i++)
        diff |= left[i] ^ right[i];
    return diff === 0;
}
/**
 * 将字节数组编码为无填充 Base64URL 字符串（RFC 4648 §5，用于 JWK 等场景）。
 * @param bytes 待编码的字节数组。
 * @returns 不含 `=` 填充的 Base64URL 文本。
 */
export function base64UrlEncode(bytes: Uint8Array): string {
    let out = "";
    let i = 0;
    for (; i + 2 < bytes.length; i += 3) {
        const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
        out += BASE64URL_ALPHABET[(n >>> 18) & 63];
        out += BASE64URL_ALPHABET[(n >>> 12) & 63];
        out += BASE64URL_ALPHABET[(n >>> 6) & 63];
        out += BASE64URL_ALPHABET[n & 63];
    }
    const remaining = bytes.length - i;
    if (remaining === 1) {
        const n = bytes[i];
        out += BASE64URL_ALPHABET[n >>> 2];
        out += BASE64URL_ALPHABET[(n & 3) << 4];
    }
    else if (remaining === 2) {
        const n = (bytes[i] << 8) | bytes[i + 1];
        out += BASE64URL_ALPHABET[n >>> 10];
        out += BASE64URL_ALPHABET[(n >>> 4) & 63];
        out += BASE64URL_ALPHABET[(n & 15) << 2];
    }
    return out;
}
/**
 * 解码 Base64URL 字符串，并校验可选填充、字符集与末尾未使用位。
 * @param text 待解码的 Base64URL 文本。
 * @returns 解码得到的字节数组。
 * @throws {TypeError} 输入不是字符串时抛出。
 * @throws {RangeError} 长度、填充、字符或末尾比特非法时抛出。
 */
export function base64UrlDecode(text: string): Uint8Array {
    if (typeof text !== "string")
        throw new TypeError("Base64URL 输入必须是字符串。");
    let end = text.length;
    let padding = 0;
    while (end > 0 && text.charCodeAt(end - 1) === 61 && padding < 3) {
        end--;
        padding++;
    }
    if (padding > 2)
        throw new RangeError("无效的 Base64URL 填充。");
    const bodyLength = end;
    if (bodyLength % 4 === 1)
        throw new RangeError("无效的 Base64URL 长度。");
    const expectedPadding = bodyLength % 4 === 0 ? 0 : 4 - (bodyLength % 4);
    if (padding !== 0 && padding !== expectedPadding) {
        throw new RangeError("无效的 Base64URL 填充。");
    }
    const out: number[] = [];
    let buffer = 0;
    let bits = 0;
    for (let i = 0; i < bodyLength; i++) {
        const code = text.charCodeAt(i);
        const value = code < 128 ? BASE64URL_DECODE_TABLE[code] : -1;
        if (value < 0)
            throw new RangeError("Base64URL 包含非法字符。");
        buffer = (buffer << 6) | value;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out.push((buffer >>> bits) & 0xff);
            buffer &= (1 << bits) - 1;
        }
    }
    if (bits > 0 && buffer !== 0) {
        throw new RangeError("Base64URL 末尾包含非零填充位。");
    }
    return Uint8Array.from(out);
}
