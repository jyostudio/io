import { type AeadEncryptResult } from "./common.js";
/**
 * ChaCha20 单块函数（RFC 8439 第 2.3 节），返回 64 字节密钥流块。
 *
 * @param key 32 字节 ChaCha20 密钥。
 * @param counter 32 位块计数器（0 到 0xffffffff）。
 * @param nonce 12 字节随机数。
 * @returns 由 20 轮运算生成的 64 字节密钥流块。
 * @throws {TypeError} 密钥或 nonce 不是字节数组时抛出。
 * @throws {RangeError} 密钥/nonce 长度或计数器取值无效时抛出。
 */
export declare function chacha20Block(key: Uint8Array, counter: number, nonce: Uint8Array): Uint8Array;
/**
 * Poly1305 一次性认证码（RFC 8439 第 2.5 节），使用 BigInt 精确模运算。
 *
 * @param message 待认证消息。
 * @param key 32 字节一次性密钥（前 16 字节为 r，后 16 字节为 s）。
 * @returns 16 字节 Poly1305 认证标签。
 * @throws {TypeError} 消息或密钥不是字节数组时抛出。
 * @throws {RangeError} 密钥长度不是 32 字节时抛出。
 */
export declare function poly1305(message: Uint8Array, key: Uint8Array): Uint8Array;
/**
 * ChaCha20-Poly1305 AEAD（RFC 8439）。
 *
 * 使用方式与 AesGcm 一致：
 * - 静态/无密钥便捷方式：`encrypt(key, nonce, plaintext, additionalData?)` 返回 `{ ciphertext, tag }`；
 *   `decrypt(key, nonce, ciphertext, tag, additionalData?)` 返回明文。
 * - 绑定密钥的 .NET 风格：`new ChaCha20Poly1305(key)` 后使用 `(nonce, ...)` 调用；
 *   `encrypt(nonce, plaintext, ciphertextOut, tagOut, associatedData?)` 和
 *   `decrypt(nonce, ciphertext, tag, plaintextOut, associatedData?)` 写入调用方缓冲区。
 */
export declare class ChaCha20Poly1305 {
    /**
     * 构造时绑定并复制的 32 字节密钥；未绑定密钥的实例需在每次调用时显式传入密钥。
     */
    private readonly boundKey?;
    /**
     * 创建 ChaCha20-Poly1305 实例；传入密钥后实例绑定该密钥，省略时使用无密钥便捷调用形式。
     * @param key 可选的 32 字节 ChaCha20 密钥。
     * @throws {TypeError} 密钥不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 密钥长度不是 32 字节时抛出。
     */
    constructor(key?: Uint8Array);
    /**
     * 使用显式给定的密钥执行 ChaCha20-Poly1305 认证加密。
     * @param key 32 字节 ChaCha20 密钥。
     * @param nonce 12 字节随机数。
     * @param plaintext 待加密明文。
     * @param additionalData 附加认证数据，默认空数组。
     * @returns 密文及 16 字节认证标签。
     */
    static encrypt(key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, additionalData?: Uint8Array): AeadEncryptResult;
    /**
     * 使用显式给定的密钥解密 ChaCha20-Poly1305 密文并校验 16 字节标签。
     * @param key 32 字节 ChaCha20 密钥。
     * @param nonce 加密时使用的 12 字节随机数。
     * @param ciphertext 待解密密文。
     * @param tag 16 字节认证标签。
     * @param additionalData 附加认证数据，默认空数组。
     * @returns 认证通过后的明文。
     * @throws {Error} 认证标签校验失败时抛出。
     */
    static decrypt(key: Uint8Array, nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, additionalData?: Uint8Array): Uint8Array;
    /**
     * 在无密钥实例上显式传入密钥、nonce 与明文，返回新分配的密文与认证标签。
     * @param key 32 字节 ChaCha20 密钥。
     * @param nonce 12 字节随机数。
     * @param plaintext 待加密明文。
     * @param additionalData 可选附加认证数据。
     * @returns 密文及认证标签。
     */
    encrypt(key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, additionalData?: Uint8Array): AeadEncryptResult;
    /**
     * 在已绑定密钥的实例上加密明文字节。
     * @param nonce 12 字节随机数。
     * @param plaintext 待加密明文。
     * @param additionalData 可选附加认证数据。
     * @returns 密文及认证标签。
     */
    encrypt(nonce: Uint8Array, plaintext: Uint8Array, additionalData?: Uint8Array): AeadEncryptResult;
    /**
     * .NET 风格加密：将密文和 16 字节认证标签写入调用方提供的输出缓冲区。
     * @param nonce 12 字节随机数。
     * @param plaintext 待加密明文。
     * @param ciphertextOut 长度须与明文相同的密文输出缓冲区。
     * @param tagOut 长度须为 16 字节的标签输出缓冲区。
     * @param associatedData 可选附加认证数据。
     */
    encrypt(nonce: Uint8Array, plaintext: Uint8Array, ciphertextOut: Uint8Array, tagOut: Uint8Array, associatedData?: Uint8Array): void;
    /**
     * 在无密钥实例上显式传入密钥、nonce、密文与认证标签进行解密。
     * @param key 32 字节 ChaCha20 密钥。
     * @param nonce 加密时使用的 12 字节随机数。
     * @param ciphertext 待解密密文。
     * @param tag 16 字节认证标签。
     * @param additionalData 可选附加认证数据。
     * @returns 认证通过后的明文。
     */
    decrypt(key: Uint8Array, nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, additionalData?: Uint8Array): Uint8Array;
    /**
     * 在已绑定密钥的实例上解密并校验密文。
     * @param nonce 加密时使用的 12 字节随机数。
     * @param ciphertext 待解密密文。
     * @param tag 16 字节认证标签。
     * @param additionalData 可选附加认证数据；若长度恰与密文相同，会被当作输出缓冲区处理。
     * @returns 认证通过后的明文。
     */
    decrypt(nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, additionalData?: Uint8Array): Uint8Array;
    /**
     * .NET 风格解密：将校验并解密后的明文写入调用方提供的输出缓冲区。
     * @param nonce 加密时使用的 12 字节随机数。
     * @param ciphertext 待解密密文。
     * @param tag 16 字节认证标签。
     * @param plaintextOut 长度须与密文相同的明文输出缓冲区。
     * @param associatedData 可选附加认证数据。
     */
    decrypt(nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, plaintextOut: Uint8Array, associatedData?: Uint8Array): void;
}
//# sourceMappingURL=chacha20-poly1305.d.ts.map