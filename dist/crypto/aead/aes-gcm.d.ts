import { type AeadEncryptResult } from "./common.js";
/**
 * AES-GCM 认证加密（NIST SP 800-38D）。
 *
 * 支持两种使用方式：
 * 1. 便捷方式（静态或无密钥实例）：`encrypt(key, nonce, plaintext, additionalData?, tagLength?)`
 *    返回 `{ ciphertext, tag }`；`decrypt(key, nonce, ciphertext, tag, additionalData?)` 返回明文。
 * 2. 绑定密钥的 .NET 风格：`new AesGcm(key)`。
 *    - `encrypt(nonce, plaintext, additionalData?, tagLength?)` 返回 `{ ciphertext, tag }`
 *    - `encrypt(nonce, plaintext, ciphertextOut, tagOut, associatedData?)` 写入调用方缓冲区并返回 void
 *    - `decrypt(nonce, ciphertext, tag, additionalData?)` 返回明文
 *    - `decrypt(nonce, ciphertext, tag, plaintextOut, associatedData?)` 写入调用方缓冲区并返回 void
 *
 * 说明：绑定密钥实例的 4 参数 `decrypt(nonce, ct, tag, arg4)` 在 `arg4.length === ct.length` 时按
 * .NET 风格视为输出缓冲区（同时返回明文），否则视为 AAD；若 AAD 恰好与密文等长，请改用静态/无密钥实例，
 * 或使用带输出缓冲区的 5 参数形式。
 */
export declare class AesGcm {
    /**
     * 构造时绑定并复制的 AES 密钥；未绑定密钥的实例需在每次调用时显式传入密钥。
     */
    private readonly boundKey?;
    /**
     * 创建 AES-GCM 实例；传入密钥后实例绑定该密钥，省略时使用无密钥便捷调用形式。
     * @param key 可选的 16、24 或 32 字节 AES 密钥。
     * @throws {TypeError} 密钥不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 密钥长度不受支持时抛出。
     */
    constructor(key?: Uint8Array);
    /**
     * 使用显式给定的密钥对明文执行 AES-GCM 认证加密。
     * @param key 16、24 或 32 字节 AES 密钥。
     * @param nonce 1 到 2^31-1 字节的 nonce。
     * @param plaintext 待加密明文。
     * @param additionalData 附加认证数据，默认空数组。
     * @param tagLength 认证标签长度，默认 16 字节。
     * @returns 密文及前缀截断后的认证标签。
     */
    static encrypt(key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, additionalData?: Uint8Array, tagLength?: number): AeadEncryptResult;
    /**
     * 使用显式给定的密钥解密 AES-GCM 密文，并以恒定时间校验认证标签。
     * @param key 16、24 或 32 字节 AES 密钥。
     * @param nonce 加密时使用的 nonce。
     * @param ciphertext 待解密密文。
     * @param tag 待校验的认证标签（4 到 16 字节）。
     * @param additionalData 加密时提供的附加认证数据，默认空数组。
     * @returns 标签校验通过后还原的明文。
     * @throws {Error} 认证标签校验失败时抛出。
     */
    static decrypt(key: Uint8Array, nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, additionalData?: Uint8Array): Uint8Array;
    /**
     * 在无密钥实例上显式传入密钥、nonce 与明文，返回新分配的密文与认证标签。
     * @param key 16、24 或 32 字节 AES 密钥。
     * @param nonce 1 到 2^31-1 字节的 nonce。
     * @param plaintext 待加密明文。
     * @param additionalData 可选附加认证数据。
     * @param tagLength 可选认证标签长度，默认 16 字节。
     * @returns 密文及认证标签。
     */
    encrypt(key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, additionalData?: Uint8Array, tagLength?: number): AeadEncryptResult;
    /**
     * 在已绑定密钥的实例上加密明文字节。
     * @param nonce 1 到 2^31-1 字节的 nonce。
     * @param plaintext 待加密明文。
     * @param additionalData 可选附加认证数据。
     * @param tagLength 可选认证标签长度，默认 16 字节。
     * @returns 密文及认证标签。
     */
    encrypt(nonce: Uint8Array, plaintext: Uint8Array, additionalData?: Uint8Array, tagLength?: number): AeadEncryptResult;
    /**
     * .NET 风格加密：将密文和认证标签分别写入调用方提供的输出缓冲区，不返回结果对象。
     * @param nonce 1 到 2^31-1 字节的 nonce。
     * @param plaintext 待加密明文。
     * @param ciphertextOut 长度须与明文相同的密文输出缓冲区。
     * @param tagOut 指定标签长度（4 到 16 字节）的标签输出缓冲区。
     * @param associatedData 可选附加认证数据。
     */
    encrypt(nonce: Uint8Array, plaintext: Uint8Array, ciphertextOut: Uint8Array, tagOut: Uint8Array, associatedData?: Uint8Array): void;
    /**
     * 在无密钥实例上显式传入密钥、nonce、密文与认证标签进行解密。
     * @param key 16、24 或 32 字节 AES 密钥。
     * @param nonce 加密时使用的 nonce。
     * @param ciphertext 待解密密文。
     * @param tag 待校验认证标签。
     * @param additionalData 可选附加认证数据。
     * @returns 校验通过后的明文。
     */
    decrypt(key: Uint8Array, nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, additionalData?: Uint8Array): Uint8Array;
    /**
     * 在已绑定密钥的实例上解密并校验密文。
     * @param nonce 加密时使用的 nonce。
     * @param ciphertext 待解密密文。
     * @param tag 待校验认证标签。
     * @param additionalData 可选附加认证数据；若长度恰与密文相同，会被当作输出缓冲区处理。
     * @returns 校验通过后的明文。
     */
    decrypt(nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, additionalData?: Uint8Array): Uint8Array;
    /**
     * .NET 风格解密：将校验并解密后的明文写入调用方提供的输出缓冲区。
     * @param nonce 加密时使用的 nonce。
     * @param ciphertext 待解密密文。
     * @param tag 待校验的认证标签。
     * @param plaintextOut 长度须与密文相同的明文输出缓冲区。
     * @param associatedData 可选附加认证数据。
     */
    decrypt(nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, plaintextOut: Uint8Array, associatedData?: Uint8Array): void;
}
//# sourceMappingURL=aes-gcm.d.ts.map