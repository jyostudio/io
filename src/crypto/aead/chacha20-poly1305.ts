import { assertBytes, assertKey, assertNonce, constantTimeEqual, EMPTY_BYTES, readUint32LE, writeUint32LE, type AeadEncryptResult } from "./common.js";
const CHACHA_CONSTANTS = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574] as const;
const POLY1305_P = (1n << 130n) - 5n;
const MASK_128 = (1n << 128n) - 1n;
/**
 * 将 32 位无符号整数循环左移指定位数。
 * @param value 待移位的 32 位数值。
 * @param shift 循环左移位数。
 * @returns 循环左移后的无符号 32 位结果。
 */
function rotl32(value: number, shift: number): number {
    return ((value << shift) | (value >>> (32 - shift))) >>> 0;
}
/**
 * 按 RFC 8439 对 ChaCha20 状态中的四个指定字执行一次四分之一轮混合。
 * @param state 含 16 个 32 位字的 ChaCha20 可变状态。
 * @param a 第一个字的下标。
 * @param b 第二个字的下标。
 * @param c 第三个字的下标。
 * @param d 第四个字的下标。
 */
function quarterRound(state: Uint32Array, a: number, b: number, c: number, d: number): void {
    state[a] = (state[a] + state[b]) >>> 0;
    state[d] = rotl32(state[d] ^ state[a], 16);
    state[c] = (state[c] + state[d]) >>> 0;
    state[b] = rotl32(state[b] ^ state[c], 12);
    state[a] = (state[a] + state[b]) >>> 0;
    state[d] = rotl32(state[d] ^ state[a], 8);
    state[c] = (state[c] + state[d]) >>> 0;
    state[b] = rotl32(state[b] ^ state[c], 7);
}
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
export function chacha20Block(key: Uint8Array, counter: number, nonce: Uint8Array): Uint8Array {
    assertBytes(key, "key");
    if (key.length !== 32) {
        throw new RangeError("ChaCha20 密钥长度必须为 32 字节。");
    }
    assertNonce(nonce, 12, 12, "ChaCha20");
    if (!Number.isInteger(counter) || counter < 0 || counter > 0xffffffff) {
        throw new RangeError("ChaCha20 计数器必须是 0 到 0xffffffff 的整数。");
    }
    const initial = new Uint32Array(16);
    initial[0] = CHACHA_CONSTANTS[0];
    initial[1] = CHACHA_CONSTANTS[1];
    initial[2] = CHACHA_CONSTANTS[2];
    initial[3] = CHACHA_CONSTANTS[3];
    for (let i = 0; i < 8; i++)
        initial[4 + i] = readUint32LE(key, 4 * i);
    initial[12] = counter >>> 0;
    for (let i = 0; i < 3; i++)
        initial[13 + i] = readUint32LE(nonce, 4 * i);
    const state = initial.slice();
    for (let round = 0; round < 10; round++) {
        // 列轮
        quarterRound(state, 0, 4, 8, 12);
        quarterRound(state, 1, 5, 9, 13);
        quarterRound(state, 2, 6, 10, 14);
        quarterRound(state, 3, 7, 11, 15);
        // 对角轮
        quarterRound(state, 0, 5, 10, 15);
        quarterRound(state, 1, 6, 11, 12);
        quarterRound(state, 2, 7, 8, 13);
        quarterRound(state, 3, 4, 9, 14);
    }
    const out = new Uint8Array(64);
    for (let i = 0; i < 16; i++) {
        writeUint32LE((state[i] + initial[i]) >>> 0, out, 4 * i);
    }
    return out;
}
/**
 * 从字节数组读取指定长度的小端无符号整数。
 * @param bytes 输入字节数组。
 * @param offset 起始读取偏移量，默认 0。
 * @param length 读取字节数，默认读取剩余全部字节。
 * @returns 小端表示的无符号大整数。
 */
function readLittleEndian(bytes: Uint8Array, offset = 0, length = bytes.length - offset): bigint {
    let value = 0n;
    for (let i = length - 1; i >= 0; i--) {
        value = (value << 8n) | BigInt(bytes[offset + i]);
    }
    return value;
}
/**
 * 将无符号整数按小端字节序写入目标数组的指定区间。
 * @param value 待写入的非负整数。
 * @param out 接收写入的目标字节数组。
 * @param offset 写入起始偏移量。
 * @param length 写入的字节长度。
 */
function writeLittleEndian(value: bigint, out: Uint8Array, offset: number, length: number): void {
    let v = value;
    for (let i = 0; i < length; i++) {
        out[offset + i] = Number(v & 0xffn);
        v >>= 8n;
    }
}
/**
 * Poly1305 一次性认证码（RFC 8439 第 2.5 节），使用 BigInt 精确模运算。
 *
 * @param message 待认证消息。
 * @param key 32 字节一次性密钥（前 16 字节为 r，后 16 字节为 s）。
 * @returns 16 字节 Poly1305 认证标签。
 * @throws {TypeError} 消息或密钥不是字节数组时抛出。
 * @throws {RangeError} 密钥长度不是 32 字节时抛出。
 */
export function poly1305(message: Uint8Array, key: Uint8Array): Uint8Array {
    assertBytes(message, "message");
    assertBytes(key, "key");
    if (key.length !== 32) {
        throw new RangeError("Poly1305 一次性密钥长度必须为 32 字节。");
    }
    // 对 r（前 16 字节小端整数）执行 clamp。
    const rBytes = key.slice(0, 16);
    rBytes[3] &= 15;
    rBytes[7] &= 15;
    rBytes[11] &= 15;
    rBytes[15] &= 15;
    rBytes[4] &= 252;
    rBytes[8] &= 252;
    rBytes[12] &= 252;
    const r = readLittleEndian(rBytes);
    const s = readLittleEndian(key, 16, 16);
    let accumulator = 0n;
    for (let offset = 0; offset < message.length; offset += 16) {
        const length = Math.min(16, message.length - offset);
        const block = readLittleEndian(message, offset, length) + (1n << BigInt(8 * length));
        accumulator = ((accumulator + block) * r) % POLY1305_P;
    }
    const tagValue = (accumulator + s) & MASK_128;
    const tag = new Uint8Array(16);
    writeLittleEndian(tagValue, tag, 0, 16);
    return tag;
}
/**
 * 使用 ChaCha20 从指定计数器起生成密钥流，并与输入数据逐字节异或。
 * @param key 32 字节 ChaCha20 密钥。
 * @param initialCounter 起始 32 位块计数器。
 * @param nonce 12 字节随机数。
 * @param input 明文或密文字节。
 * @returns 与输入等长的转换结果。
 * @throws {RangeError} 密钥流生成期间计数器溢出 32 位时抛出。
 */
function chacha20Xor(key: Uint8Array, initialCounter: number, nonce: Uint8Array, input: Uint8Array): Uint8Array {
    const out = new Uint8Array(input.length);
    let counter = initialCounter;
    for (let offset = 0; offset < input.length; offset += 64) {
        if (counter > 0xffffffff) {
            throw new RangeError("ChaCha20 计数器溢出。");
        }
        const keystream = chacha20Block(key, counter, nonce);
        const end = Math.min(offset + 64, input.length);
        for (let i = offset; i < end; i++) {
            out[i] = input[i] ^ keystream[i - offset];
        }
        counter++;
    }
    return out;
}
/**
 * 按 RFC 8439 拼装 Poly1305 输入：AAD、密文、各自 16 字节对齐填充及长度字段。
 * @param additionalData 附加认证数据。
 * @param ciphertext 密文字节。
 * @returns 可直接传给 {@link poly1305} 的消息字节数组。
 */
function buildPoly1305Input(additionalData: Uint8Array, ciphertext: Uint8Array): Uint8Array {
    const aadPad = (16 - (additionalData.length % 16)) % 16;
    const ciphertextPad = (16 - (ciphertext.length % 16)) % 16;
    const out = new Uint8Array(additionalData.length + aadPad + ciphertext.length + ciphertextPad + 16);
    let offset = 0;
    out.set(additionalData, offset);
    offset += additionalData.length + aadPad;
    out.set(ciphertext, offset);
    offset += ciphertext.length + ciphertextPad;
    writeLittleEndian(BigInt(additionalData.length), out, offset, 8);
    writeLittleEndian(BigInt(ciphertext.length), out, offset + 8, 8);
    return out;
}
/**
 * 计算 ChaCha20-Poly1305 的 16 字节认证标签。
 * @param key 32 字节 ChaCha20 密钥。
 * @param nonce 12 字节随机数。
 * @param additionalData 附加认证数据。
 * @param ciphertext 待认证密文。
 * @returns Poly1305 计算出的 16 字节标签。
 */
function computeTag(key: Uint8Array, nonce: Uint8Array, additionalData: Uint8Array, ciphertext: Uint8Array): Uint8Array {
    // 一次性 Poly1305 密钥为 counter=0 时 ChaCha20 块的前 32 字节。
    const oneTimeKey = chacha20Block(key, 0, nonce).subarray(0, 32);
    return poly1305(buildPoly1305Input(additionalData, ciphertext), oneTimeKey);
}
/**
 * 执行 ChaCha20-Poly1305 认证加密，使用计数器 1 加密并以计数器 0 块派生认证密钥。
 * @param key 32 字节 ChaCha20 密钥。
 * @param nonce 12 字节随机数。
 * @param plaintext 待加密明文。
 * @param additionalData 仅认证、不加密的附加数据。
 * @returns 密文及 16 字节认证标签。
 * @throws {TypeError} 输入参数类型无效时抛出。
 * @throws {RangeError} 密钥或 nonce 长度无效时抛出。
 */
function coreEncrypt(key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, additionalData: Uint8Array): AeadEncryptResult {
    assertKey(key, [32], "ChaCha20-Poly1305");
    assertNonce(nonce, 12, 12, "ChaCha20-Poly1305");
    assertBytes(plaintext, "plaintext");
    assertBytes(additionalData, "additionalData");
    // RFC 8439 第 2.8 节：加密从 counter=1 开始，counter=0 用于生成 Poly1305 密钥。
    const ciphertext = chacha20Xor(key, 1, nonce, plaintext);
    const tag = computeTag(key, nonce, additionalData, ciphertext);
    return {
        /** 加密得到的密文，长度与明文一致。 */
        ciphertext,
        /** 用于解密时校验完整性与真实性的认证标签。 */
        tag
    };
}
/**
 * 校验 ChaCha20-Poly1305 认证标签后解密密文。
 * @param key 32 字节 ChaCha20 密钥。
 * @param nonce 加密时使用的 12 字节随机数。
 * @param ciphertext 待解密密文。
 * @param tag 16 字节认证标签。
 * @param additionalData 加密时提供的附加认证数据。
 * @returns 认证通过后的明文。
 * @throws {TypeError} 输入参数类型无效时抛出。
 * @throws {RangeError} 密钥、nonce 或标签长度无效时抛出。
 * @throws {Error} 认证标签校验失败时抛出。
 */
function coreDecrypt(key: Uint8Array, nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, additionalData: Uint8Array): Uint8Array {
    assertKey(key, [32], "ChaCha20-Poly1305");
    assertNonce(nonce, 12, 12, "ChaCha20-Poly1305");
    assertBytes(ciphertext, "ciphertext");
    assertBytes(tag, "tag");
    assertBytes(additionalData, "additionalData");
    if (tag.length !== 16) {
        throw new RangeError("ChaCha20-Poly1305 标签长度必须为 16 字节。");
    }
    const expectedTag = computeTag(key, nonce, additionalData, ciphertext);
    if (!constantTimeEqual(expectedTag, tag)) {
        throw new Error("ChaCha20-Poly1305 认证标签校验失败。");
    }
    return chacha20Xor(key, 1, nonce, ciphertext);
}
/**
 * 判断传入参数是否符合 .NET 风格“输出缓冲区”加密重载的形态。
 * @param args 运行时收集的参数列表。
 * @returns 第三、第四个参数均为字节数组时为 true。
 */
function isDotNetEncryptArgs(args: unknown[]): boolean {
    return (args.length === 4 || args.length === 5) && args[2] instanceof Uint8Array && args[3] instanceof Uint8Array;
}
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
export class ChaCha20Poly1305 {
    /**
     * 构造时绑定并复制的 32 字节密钥；未绑定密钥的实例需在每次调用时显式传入密钥。
     */
    private readonly boundKey?: Uint8Array;
    /**
     * 创建 ChaCha20-Poly1305 实例；传入密钥后实例绑定该密钥，省略时使用无密钥便捷调用形式。
     * @param key 可选的 32 字节 ChaCha20 密钥。
     * @throws {TypeError} 密钥不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 密钥长度不是 32 字节时抛出。
     */
    public constructor(key?: Uint8Array) {
        if (key !== undefined) {
            assertKey(key, [32], "ChaCha20-Poly1305");
            this.boundKey = key.slice();
        }
    }
    /**
     * 使用显式给定的密钥执行 ChaCha20-Poly1305 认证加密。
     * @param key 32 字节 ChaCha20 密钥。
     * @param nonce 12 字节随机数。
     * @param plaintext 待加密明文。
     * @param additionalData 附加认证数据，默认空数组。
     * @returns 密文及 16 字节认证标签。
     */
    public static encrypt(key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, additionalData: Uint8Array = EMPTY_BYTES): AeadEncryptResult {
        return coreEncrypt(key, nonce, plaintext, additionalData);
    }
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
    public static decrypt(key: Uint8Array, nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, additionalData: Uint8Array = EMPTY_BYTES): Uint8Array {
        return coreDecrypt(key, nonce, ciphertext, tag, additionalData);
    }
    /**
     * 在无密钥实例上显式传入密钥、nonce 与明文，返回新分配的密文与认证标签。
     * @param key 32 字节 ChaCha20 密钥。
     * @param nonce 12 字节随机数。
     * @param plaintext 待加密明文。
     * @param additionalData 可选附加认证数据。
     * @returns 密文及认证标签。
     */
    public encrypt(key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, additionalData?: Uint8Array): AeadEncryptResult;
    /**
     * 在已绑定密钥的实例上加密明文字节。
     * @param nonce 12 字节随机数。
     * @param plaintext 待加密明文。
     * @param additionalData 可选附加认证数据。
     * @returns 密文及认证标签。
     */
    public encrypt(nonce: Uint8Array, plaintext: Uint8Array, additionalData?: Uint8Array): AeadEncryptResult;
    /**
     * .NET 风格加密：将密文和 16 字节认证标签写入调用方提供的输出缓冲区。
     * @param nonce 12 字节随机数。
     * @param plaintext 待加密明文。
     * @param ciphertextOut 长度须与明文相同的密文输出缓冲区。
     * @param tagOut 长度须为 16 字节的标签输出缓冲区。
     * @param associatedData 可选附加认证数据。
     */
    public encrypt(nonce: Uint8Array, plaintext: Uint8Array, ciphertextOut: Uint8Array, tagOut: Uint8Array, associatedData?: Uint8Array): void;
    /**
     * 按实例是否绑定密钥分派 ChaCha20-Poly1305 加密重载，并填充输出缓冲区或返回新结果。
     * @param args 与各公开重载对应的运行时参数列表。
     * @returns 非缓冲区重载返回 `{ ciphertext, tag }`，.NET 风格重载无返回值。
     * @throws {TypeError} 参数数量或类型不符合对应重载时抛出。
     * @throws {RangeError} 输出缓冲区长度无效时抛出。
     */
    public encrypt(...args: unknown[]): AeadEncryptResult | void {
        if (this.boundKey === undefined) {
            if (args.length < 3 || args.length > 4) {
                throw new TypeError("ChaCha20Poly1305.encrypt 无密钥实例需要参数 (key, nonce, plaintext, additionalData?)。");
            }
            return coreEncrypt(args[0] as Uint8Array, args[1] as Uint8Array, args[2] as Uint8Array, args[3] === undefined ? EMPTY_BYTES : args[3] as Uint8Array);
        }
        if (!isDotNetEncryptArgs(args)) {
            if (args.length < 2 || args.length > 3) {
                throw new TypeError("ChaCha20Poly1305.encrypt 参数数量无效。");
            }
            return coreEncrypt(this.boundKey, args[0] as Uint8Array, args[1] as Uint8Array, args[2] === undefined ? EMPTY_BYTES : args[2] as Uint8Array);
        }
        const nonce = args[0];
        const plaintext = args[1];
        const ciphertextOut = args[2];
        const tagOut = args[3];
        const additionalData = args[4] === undefined ? EMPTY_BYTES : args[4];
        assertBytes(nonce, "nonce");
        assertBytes(plaintext, "plaintext");
        assertBytes(ciphertextOut, "ciphertext");
        assertBytes(tagOut, "tag");
        assertBytes(additionalData, "additionalData");
        if (ciphertextOut.length !== plaintext.length) {
            throw new RangeError("ciphertext 输出缓冲区长度必须与明文长度一致。");
        }
        if (tagOut.length !== 16) {
            throw new RangeError("ChaCha20-Poly1305 标签长度必须为 16 字节。");
        }
        const result = coreEncrypt(this.boundKey, nonce, plaintext, additionalData);
        ciphertextOut.set(result.ciphertext);
        tagOut.set(result.tag);
    }
    /**
     * 在无密钥实例上显式传入密钥、nonce、密文与认证标签进行解密。
     * @param key 32 字节 ChaCha20 密钥。
     * @param nonce 加密时使用的 12 字节随机数。
     * @param ciphertext 待解密密文。
     * @param tag 16 字节认证标签。
     * @param additionalData 可选附加认证数据。
     * @returns 认证通过后的明文。
     */
    public decrypt(key: Uint8Array, nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, additionalData?: Uint8Array): Uint8Array;
    /**
     * 在已绑定密钥的实例上解密并校验密文。
     * @param nonce 加密时使用的 12 字节随机数。
     * @param ciphertext 待解密密文。
     * @param tag 16 字节认证标签。
     * @param additionalData 可选附加认证数据；若长度恰与密文相同，会被当作输出缓冲区处理。
     * @returns 认证通过后的明文。
     */
    public decrypt(nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, additionalData?: Uint8Array): Uint8Array;
    /**
     * .NET 风格解密：将校验并解密后的明文写入调用方提供的输出缓冲区。
     * @param nonce 加密时使用的 12 字节随机数。
     * @param ciphertext 待解密密文。
     * @param tag 16 字节认证标签。
     * @param plaintextOut 长度须与密文相同的明文输出缓冲区。
     * @param associatedData 可选附加认证数据。
     */
    public decrypt(nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, plaintextOut: Uint8Array, associatedData?: Uint8Array): void;
    /**
     * 按实例是否绑定密钥分派 ChaCha20-Poly1305 解密重载，并兼容四参数中“输出缓冲区或 AAD”的判定。
     * @param args 与各公开重载对应的运行时参数列表。
     * @returns 普通重载及兼容四参数重载返回明文；五参数缓冲区重载无返回值。
     * @throws {TypeError} 参数数量或类型不符合对应重载时抛出。
     * @throws {RangeError} 输出缓冲区长度无效时抛出。
     * @throws {Error} 认证标签校验失败时抛出。
     */
    public decrypt(...args: unknown[]): Uint8Array | void {
        if (this.boundKey === undefined) {
            if (args.length < 4 || args.length > 5) {
                throw new TypeError("ChaCha20Poly1305.decrypt 无密钥实例需要参数 (key, nonce, ciphertext, tag, additionalData?)。");
            }
            return coreDecrypt(args[0] as Uint8Array, args[1] as Uint8Array, args[2] as Uint8Array, args[3] as Uint8Array, args[4] === undefined ? EMPTY_BYTES : args[4] as Uint8Array);
        }
        if (args.length < 3 || args.length > 5) {
            throw new TypeError("ChaCha20Poly1305.decrypt 参数数量无效。");
        }
        const nonce = args[0] as Uint8Array;
        const ciphertext = args[1] as Uint8Array;
        const tag = args[2] as Uint8Array;
        assertBytes(nonce, "nonce");
        assertBytes(ciphertext, "ciphertext");
        assertBytes(tag, "tag");
        if (args.length === 3) {
            return coreDecrypt(this.boundKey, nonce, ciphertext, tag, EMPTY_BYTES);
        }
        if (args.length === 5) {
            const plaintextOut = args[3];
            const additionalData = args[4] === undefined ? EMPTY_BYTES : args[4];
            assertBytes(plaintextOut, "plaintext");
            assertBytes(additionalData, "additionalData");
            if (plaintextOut.length !== ciphertext.length) {
                throw new RangeError("plaintext 输出缓冲区长度必须与密文长度一致。");
            }
            const plaintext = coreDecrypt(this.boundKey, nonce, ciphertext, tag, additionalData);
            plaintextOut.set(plaintext);
            return;
        }
        const fourth = args[3];
        if (fourth === undefined) {
            return coreDecrypt(this.boundKey, nonce, ciphertext, tag, EMPTY_BYTES);
        }
        assertBytes(fourth, "additionalData");
        if (fourth.length === ciphertext.length) {
            const plaintext = coreDecrypt(this.boundKey, nonce, ciphertext, tag, EMPTY_BYTES);
            fourth.set(plaintext);
            return plaintext;
        }
        return coreDecrypt(this.boundKey, nonce, ciphertext, tag, fourth);
    }
}
