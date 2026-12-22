/** 认证加密（AEAD）的输出结果，包含与明文等长的密文及独立认证标签。 */
export interface AeadEncryptResult {
    /** 加密得到的密文，长度与明文一致。 */
    ciphertext: Uint8Array;
    /** 用于解密时校验完整性与真实性的认证标签。 */
    tag: Uint8Array;
}
/** 共享的空字节数组（只读使用，不得修改）。 */
export declare const EMPTY_BYTES: Uint8Array<ArrayBuffer>;
/**
 * 断言传入值确实是字节数组，不是时抛出类型错误。
 * @param value 待校验的任意值。
 * @param name 用于错误信息的参数名称。
 * @returns 不返回值；检查通过后，`value` 的类型收窄为 `Uint8Array`。
 * @throws {TypeError} 值不是 `Uint8Array` 时抛出。
 */
export declare function assertBytes(value: unknown, name: string): asserts value is Uint8Array;
/**
 * 校验密钥类型及其长度是否在算法允许的字节长度集合内。
 * @param key 待校验的密钥字节。
 * @param allowedLengths 当前算法允许的密钥长度（字节）。
 * @param algorithm 用于错误信息展示的算法名称。
 * @throws {TypeError} 密钥不是 `Uint8Array` 时抛出。
 * @throws {RangeError} 密钥长度不在允许集合中时抛出。
 */
export declare function assertKey(key: Uint8Array, allowedLengths: readonly number[], algorithm: string): void;
/**
 * 校验随机数（nonce）的类型与长度范围。
 * @param nonce 待校验的 nonce 字节。
 * @param minLength 允许的最小字节长度。
 * @param maxLength 允许的最大字节长度。
 * @param algorithm 用于错误信息展示的算法名称。
 * @throws {TypeError} nonce 不是 `Uint8Array` 时抛出。
 * @throws {RangeError} nonce 长度超出允许范围时抛出。
 */
export declare function assertNonce(nonce: Uint8Array, minLength: number, maxLength: number, algorithm: string): void;
/**
 * 以恒定时间比较两个字节数组的内容，避免因提前返回泄露认证标签比较信息。
 * @param a 第一个字节数组。
 * @param b 第二个字节数组。
 * @returns 长度与内容完全相同时为 true。
 */
export declare function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean;
/**
 * 将非负整数按大端字节序写入目标数组的指定区间。
 * @param value 待写入的整数或大整数。
 * @param out 接收写入的目标字节数组。
 * @param offset 写入起始偏移量。
 * @param length 写入的字节长度。
 */
export declare function writeBigEndian(value: bigint | number, out: Uint8Array, offset: number, length: number): void;
/**
 * 从指定偏移量按小端字节序读取一个 32 位无符号整数。
 * @param bytes 输入字节数组。
 * @param offset 四字节数据的起始偏移量。
 * @returns 读取到的无符号整数。
 */
export declare function readUint32LE(bytes: Uint8Array, offset: number): number;
/**
 * 将 32 位无符号整数按小端字节序写入目标数组。
 * @param value 待写入的整数。
 * @param out 接收写入的目标字节数组。
 * @param offset 四字节数据的起始偏移量。
 */
export declare function writeUint32LE(value: number, out: Uint8Array, offset: number): void;
//# sourceMappingURL=common.d.ts.map