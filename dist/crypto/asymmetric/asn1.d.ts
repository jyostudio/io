/**
 * 将非负大整数编码为 DER INTEGER；最高位为 1 时自动添加前导 0x00 以保持正数。
 * @param value 待编码的非负大整数。
 * @returns 完整的 DER INTEGER 编码（含标签与长度）。
 * @throws {RangeError} 输入不是非负 `bigint` 时抛出。
 */
export declare function encodeDerInteger(value: bigint): Uint8Array;
/**
 * 将若干完整的 DER 元素封装为 DER SEQUENCE。
 * @param items 依次放入 SEQUENCE 的子元素 DER 编码。
 * @returns 完整的 DER SEQUENCE 字节。
 * @throws {TypeError} 任一子元素不是 `Uint8Array` 时抛出。
 */
export declare function encodeDerSequence(...items: Uint8Array[]): Uint8Array;
/**
 * 解析一个 DER SEQUENCE，返回各子元素的完整编码（含标签与长度），并拒绝尾随数据。
 * @param data 完整的 DER SEQUENCE 字节。
 * @returns 按原顺序排列的子元素 DER 编码列表。
 * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
 * @throws {Error} 数据不是 SEQUENCE、编码非法或存在尾随数据时抛出。
 */
export declare function decodeDerSequence(data: Uint8Array): Uint8Array[];
/**
 * 将签名分量 r、s 编码为 DSA/ECDSA 使用的 DER `SEQUENCE { INTEGER r, INTEGER s }`。
 * @param r 签名的第一个正整数分量。
 * @param s 签名的第二个正整数分量。
 * @returns DER 签名编码。
 * @throws {RangeError} 任一分量不大于 0 时抛出。
 */
export declare function encodeDerSignature(r: bigint, s: bigint): Uint8Array;
/**
 * 解码 DER 签名并校验其为恰含两个正整数的 SEQUENCE。
 * @param signature DER 签名字节。
 * @returns 解析出的签名分量 `r` 与 `s`。
 * @throws {TypeError} 输入不是字节数组时抛出。
 * @throws {Error} 签名结构、分量数量或整数编码不合法时抛出。
 */
export declare function decodeDerSignature(signature: Uint8Array): {
    /**
     * 签名的第一个正整数分量。
     */
    r: bigint;
    /**
     * 签名的第二个正整数分量。
     */
    s: bigint;
};
//# sourceMappingURL=asn1.d.ts.map