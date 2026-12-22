/**
 * 最小 DER 编解码工具，用于 DSA / ECDSA 的 DER 签名（SEQUENCE { INTEGER r, INTEGER s }）。
 * 仅支持本目录所需的 DER 正长度、定长编码子集；解析器拒绝非最短长度、负数、非最短 INTEGER 及尾随数据。
 */
import { bigIntToBytes, bytesToBigInt, concatBytes } from "./encoding.js";
/**
 * 按 DER 最短长度编码规则写入长度字段。
 * @param length 待编码的非负内容长度。
 * @returns DER 长度字段字节。
 * @throws {RangeError} 长度不是非负 32 位整数时抛出。
 */
function encodeDerLength(length: number): Uint8Array {
    if (!Number.isInteger(length) || length < 0 || length > 0x7fffffff) {
        throw new RangeError("DER 长度必须是非负 32 位整数。");
    }
    if (length < 0x80)
        return Uint8Array.of(length);
    const bytes: number[] = [];
    let remaining = length;
    while (remaining > 0) {
        bytes.unshift(remaining & 0xff);
        remaining = Math.floor(remaining / 256);
    }
    return Uint8Array.from([0x80 | bytes.length, ...bytes]);
}
/**
 * 从 DER 字节流中解析出的单个标签—长度—值元素。
 */
interface DerElement {
    /**
     * 元素的 DER 标签字节。
     */
    tag: number;
    /**
     * 不包含标签与长度字段的内容字节视图。
     */
    value: Uint8Array;
    /**
     * 当前元素结束位置，即下一个元素在原始数组中的偏移量。
     */
    next: number;
}
/**
 * 从指定偏移解析一个定长 DER 元素，并严格检查最短长度编码与边界。
 * @param data 包含 DER 编码的字节数组。
 * @param offset 元素起始偏移量。
 * @returns 解析出的标签、内容视图与结束偏移量。
 * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
 * @throws {Error} 编码不完整、不定长、非最短或越界时抛出。
 */
function readDerElement(data: Uint8Array, offset: number): DerElement {
    if (!(data instanceof Uint8Array))
        throw new TypeError("DER 数据必须是 Uint8Array。");
    if (offset < 0 || offset >= data.length)
        throw new Error("DER 数据不完整。");
    let cursor = offset;
    const tag = data[cursor++];
    if (cursor >= data.length)
        throw new Error("DER 长度字段不完整。");
    const firstLength = data[cursor++];
    let length: number;
    if (firstLength < 0x80) {
        length = firstLength;
    }
    else {
        if (firstLength === 0x80)
            throw new Error("DER 不允许不定长编码。");
        const count = firstLength & 0x7f;
        if (count > 4)
            throw new Error("DER 长度字段过长。");
        if (cursor + count > data.length)
            throw new Error("DER 长度字段不完整。");
        if (data[cursor] === 0)
            throw new Error("DER 长度字段不是最短编码。");
        length = 0;
        for (let i = 0; i < count; i++) {
            length = length * 256 + data[cursor++];
        }
        if (length < 0x80)
            throw new Error("DER 长度字段不是最短编码。");
    }
    const end = cursor + length;
    if (end > data.length)
        throw new Error("DER 内容长度超出输入。");
    return {
        /** 元素的 DER 标签字节。 */
        tag,
        /** 不包含标签与长度字段的内容字节视图。 */
        value: data.subarray(cursor, end),
        /** 当前元素结束位置，即下一个元素在原始数组中的偏移量。 */
        next: end
    };
}
/**
 * 将非负大整数编码为 DER INTEGER；最高位为 1 时自动添加前导 0x00 以保持正数。
 * @param value 待编码的非负大整数。
 * @returns 完整的 DER INTEGER 编码（含标签与长度）。
 * @throws {RangeError} 输入不是非负 `bigint` 时抛出。
 */
export function encodeDerInteger(value: bigint): Uint8Array {
    if (typeof value !== "bigint" || value < 0n) {
        throw new RangeError("DER INTEGER 必须是非负 bigint。");
    }
    let content = bigIntToBytes(value);
    if (content.length === 0)
        content = new Uint8Array([0]);
    if ((content[0] & 0x80) !== 0) {
        content = concatBytes(Uint8Array.of(0), content);
    }
    return concatBytes(Uint8Array.of(0x02), encodeDerLength(content.length), content);
}
/**
 * 将若干完整的 DER 元素封装为 DER SEQUENCE。
 * @param items 依次放入 SEQUENCE 的子元素 DER 编码。
 * @returns 完整的 DER SEQUENCE 字节。
 * @throws {TypeError} 任一子元素不是 `Uint8Array` 时抛出。
 */
export function encodeDerSequence(...items: Uint8Array[]): Uint8Array {
    for (const item of items) {
        if (!(item instanceof Uint8Array)) {
            throw new TypeError("DER SEQUENCE 的子元素必须是 Uint8Array。");
        }
    }
    const content = concatBytes(...items);
    return concatBytes(Uint8Array.of(0x30), encodeDerLength(content.length), content);
}
/**
 * 解析一个 DER SEQUENCE，返回各子元素的完整编码（含标签与长度），并拒绝尾随数据。
 * @param data 完整的 DER SEQUENCE 字节。
 * @returns 按原顺序排列的子元素 DER 编码列表。
 * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
 * @throws {Error} 数据不是 SEQUENCE、编码非法或存在尾随数据时抛出。
 */
export function decodeDerSequence(data: Uint8Array): Uint8Array[] {
    if (!(data instanceof Uint8Array))
        throw new TypeError("DER 数据必须是 Uint8Array。");
    const sequence = readDerElement(data, 0);
    if (sequence.tag !== 0x30)
        throw new Error("DER 数据不是 SEQUENCE。");
    if (sequence.next !== data.length)
        throw new Error("DER SEQUENCE 后存在尾随数据。");
    const items: Uint8Array[] = [];
    const content = sequence.value;
    let offset = 0;
    while (offset < content.length) {
        const item = readDerElement(content, offset);
        items.push(content.slice(offset, item.next));
        offset = item.next;
    }
    return items;
}
/**
 * 解析一个完整 DER INTEGER 元素，要求其为内容非空、最短编码的正整数。
 * @param item 完整的 DER INTEGER 字节。
 * @returns 解析出的正大整数。
 * @throws {Error} 标签错误、存在多余数据、为空、为负数或非最短编码时抛出。
 */
function decodePositiveDerInteger(item: Uint8Array): bigint {
    const element = readDerElement(item, 0);
    if (element.tag !== 0x02)
        throw new Error("DER 元素不是 INTEGER。");
    if (element.next !== item.length)
        throw new Error("DER INTEGER 后存在多余数据。");
    const content = element.value;
    if (content.length === 0)
        throw new Error("DER INTEGER 内容为空。");
    if ((content[0] & 0x80) !== 0)
        throw new Error("DER INTEGER 不能为负数。");
    if (content.length > 1 && content[0] === 0 && (content[1] & 0x80) === 0) {
        throw new Error("DER INTEGER 不是最短编码。");
    }
    const value = bytesToBigInt(content);
    if (value <= 0n)
        throw new Error("签名 INTEGER 必须大于 0。");
    return value;
}
/**
 * 将签名分量 r、s 编码为 DSA/ECDSA 使用的 DER `SEQUENCE { INTEGER r, INTEGER s }`。
 * @param r 签名的第一个正整数分量。
 * @param s 签名的第二个正整数分量。
 * @returns DER 签名编码。
 * @throws {RangeError} 任一分量不大于 0 时抛出。
 */
export function encodeDerSignature(r: bigint, s: bigint): Uint8Array {
    if (r <= 0n || s <= 0n)
        throw new RangeError("签名分量 r、s 必须大于 0。");
    return encodeDerSequence(encodeDerInteger(r), encodeDerInteger(s));
}
/**
 * 解码 DER 签名并校验其为恰含两个正整数的 SEQUENCE。
 * @param signature DER 签名字节。
 * @returns 解析出的签名分量 `r` 与 `s`。
 * @throws {TypeError} 输入不是字节数组时抛出。
 * @throws {Error} 签名结构、分量数量或整数编码不合法时抛出。
 */
export function decodeDerSignature(signature: Uint8Array): {
    /**
     * 签名的第一个正整数分量。
     */
    r: bigint;  
    /**
     * 签名的第二个正整数分量。
     */
    s: bigint;
} {
    const items = decodeDerSequence(signature);
    if (items.length !== 2)
        throw new Error("DER 签名必须包含两个 INTEGER。");
    return {
        /** 签名的第一个正整数分量。 */
        r: decodePositiveDerInteger(items[0]),
        /** 签名的第二个正整数分量。 */
        s: decodePositiveDerInteger(items[1])
    };
}
