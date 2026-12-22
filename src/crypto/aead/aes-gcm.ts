import { createAesKeySchedule, encryptAesBlock, type AesKeySchedule } from "../aes.js";
import { assertBytes, assertKey, assertNonce, constantTimeEqual, EMPTY_BYTES, writeBigEndian, type AeadEncryptResult } from "./common.js";
const KEY_LENGTHS = [16, 24, 32] as const;
const ZERO_BLOCK = new Uint8Array(16);
// GHASH 的约简常量 R = 11100001 || 0^120
const GHASH_R = 0xe1000000000000000000000000000000n;
/**
 * 从指定偏移量按大端序读取一个 128 位分组并转换为大整数。
 * @param block 包含分组的字节数组。
 * @param offset 分组起始偏移量，默认 0。
 * @returns 大端表示的无符号 128 位整数。
 */
function readBlock128(block: Uint8Array, offset = 0): bigint {
    let value = 0n;
    for (let i = 0; i < 16; i++) {
        value = (value << 8n) | BigInt(block[offset + i]);
    }
    return value;
}
/**
 * 读取从指定偏移开始的至多 16 字节，并在右侧补零组成 128 位大端整数。
 * @param data 输入字节数组。
 * @param offset 起始读取位置。
 * @returns 右侧补零后的 128 位整数。
 */
function readPaddedBlock128(data: Uint8Array, offset: number): bigint {
    const end = Math.min(data.length, offset + 16);
    let value = 0n;
    for (let i = offset; i < end; i++) {
        value = (value << 8n) | BigInt(data[i]);
    }
    const remaining = offset + 16 - end;
    if (remaining > 0)
        value <<= BigInt(remaining * 8);
    return value;
}
/**
 * 将一个 128 位非负整数按大端序写入目标数组。
 * @param value 待写入的 128 位整数。
 * @param out 接收写入的目标字节数组。
 * @param offset 写入起始偏移量，默认 0。
 */
function writeBlock128(value: bigint, out: Uint8Array, offset = 0): void {
    writeBigEndian(value, out, offset, 16);
}
/**
 * GF(2^128) 乘法（GCM 使用的位反射多项式表示，约简多项式 x^128 + x^7 + x^2 + x + 1）。
 * @param x 第一个 128 位域元素。
 * @param y 第二个 128 位域元素。
 * @returns GCM 域中的乘积。
 */
function ghashMultiply(x: bigint, y: bigint): bigint {
    let z = 0n;
    let v = y;
    for (let i = 0; i < 128; i++) {
        if ((x >> BigInt(127 - i)) & 1n)
            z ^= v;
        const lsb = v & 1n;
        v >>= 1n;
        if (lsb)
            v ^= GHASH_R;
    }
    return z;
}
/**
 * 将一段数据按 16 字节补零分块并连续吸收到 GHASH 状态。
 * @param state 进入本阶段前的 GHASH 累积值。
 * @param data 待吸收的任意长度字节序列。
 * @param h 由 AES 对全零分组加密得出的 GHASH 子密钥。
 * @returns 吸收数据后的 GHASH 状态。
 */
function ghashUpdate(state: bigint, data: Uint8Array, h: bigint): bigint {
    let value = state;
    for (let offset = 0; offset < data.length; offset += 16) {
        value = ghashMultiply(value ^ readPaddedBlock128(data, offset), h);
    }
    return value;
}
/**
 * 按 NIST SP 800-38D 计算附加认证数据与密文的 GHASH 值，并纳入两者位长度分组。
 * @param h GHASH 子密钥。
 * @param additionalData 附加认证数据（AAD）。
 * @param ciphertext 待认证的密文。
 * @returns 最终的 GHASH 状态值。
 */
function computeGhash(h: bigint, additionalData: Uint8Array, ciphertext: Uint8Array): bigint {
    let state = ghashUpdate(0n, additionalData, h);
    state = ghashUpdate(state, ciphertext, h);
    const lengthBlock = (BigInt(additionalData.length) * 8n << 64n) | (BigInt(ciphertext.length) * 8n);
    return ghashMultiply(state ^ lengthBlock, h);
}
/**
 * 由 nonce 计算 GCM 的计数器初值 J0；12 字节 nonce 直接拼接计数器 1，其余长度使用 GHASH 推导。
 * @param h GHASH 子密钥。
 * @param nonce 1 到 2^31-1 字节的随机数。
 * @returns 128 位 J0 初值。
 */
function computeJ0(h: bigint, nonce: Uint8Array): bigint {
    if (nonce.length === 12) {
        let j0 = 0n;
        for (let i = 0; i < 12; i++)
            j0 = (j0 << 8n) | BigInt(nonce[i]);
        return (j0 << 32n) | 1n;
    }
    // 非 96 位 nonce：J0 = GHASH_H(IV || 0^(s+64) || [len(IV)]_64)
    let state = ghashUpdate(0n, nonce, h);
    state = ghashMultiply(state ^ (BigInt(nonce.length) * 8n), h);
    return state;
}
/**
 * 保持前 96 位不变，仅将计数器块末 32 位加一并对 2^32 取模。
 * @param counterBlock 当前 128 位计数器块值。
 * @returns 递增后的计数器块。
 */
function incrementCounter32(counterBlock: bigint): bigint {
    const high = (counterBlock >> 32n) << 32n;
    const low = (counterBlock + 1n) & 0xffffffffn;
    return high | low;
}
/**
 * 使用 GCM 的 GCTR 模式生成密钥流并与输入逐字节异或，用于加密或解密。
 * @param schedule AES 扩展密钥。
 * @param j0 计数器初值。
 * @param input 明文或密文字节。
 * @returns 与输入等长的密文或明文。
 */
function gctr(schedule: AesKeySchedule, j0: bigint, input: Uint8Array): Uint8Array {
    const out = new Uint8Array(input.length);
    let counter = j0;
    const counterBlock = new Uint8Array(16);
    for (let offset = 0; offset < input.length; offset += 16) {
        counter = incrementCounter32(counter);
        writeBlock128(counter, counterBlock);
        const keystream = encryptAesBlock(counterBlock, schedule);
        const end = Math.min(offset + 16, input.length);
        for (let i = offset; i < end; i++) {
            out[i] = input[i] ^ keystream[i - offset];
        }
    }
    return out;
}
/**
 * 计算完整 16 字节 GCM 标签：GHASH 值与 AES 加密后的 J0 逐字节异或。
 * @param schedule AES 扩展密钥。
 * @param h GHASH 子密钥。
 * @param j0 计数器初值。
 * @param additionalData 附加认证数据。
 * @param ciphertext 待认证密文。
 * @returns 16 字节完整认证标签。
 */
function computeTag(schedule: AesKeySchedule, h: bigint, j0: bigint, additionalData: Uint8Array, ciphertext: Uint8Array): Uint8Array {
    const ghash = computeGhash(h, additionalData, ciphertext);
    const j0Bytes = new Uint8Array(16);
    writeBlock128(j0, j0Bytes);
    const ej0 = readBlock128(encryptAesBlock(j0Bytes, schedule));
    const tag = new Uint8Array(16);
    writeBlock128(ghash ^ ej0, tag);
    return tag;
}
/**
 * 执行 AES-GCM 加密并生成指定字节数的截断认证标签。
 * @param key 16、24 或 32 字节 AES 密钥。
 * @param nonce 1 到 2^31-1 字节的 nonce。
 * @param plaintext 待加密明文。
 * @param additionalData 仅认证、不加密的附加数据。
 * @param tagLength 认证标签长度（4 到 16 字节）。
 * @returns 密文及截断后的认证标签。
 * @throws {TypeError} 密钥、nonce、明文或附加数据类型无效时抛出。
 * @throws {RangeError} 密钥长度、nonce 长度或标签长度无效时抛出。
 */
function coreEncrypt(key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, additionalData: Uint8Array, tagLength: number): AeadEncryptResult {
    assertKey(key, KEY_LENGTHS, "AES-GCM");
    assertNonce(nonce, 1, 0x7fffffff, "AES-GCM");
    assertBytes(plaintext, "plaintext");
    assertBytes(additionalData, "additionalData");
    if (!Number.isInteger(tagLength) || tagLength < 4 || tagLength > 16) {
        throw new RangeError("AES-GCM 标签长度必须为 4 到 16 字节。");
    }
    const schedule = createAesKeySchedule(key);
    const h = readBlock128(encryptAesBlock(ZERO_BLOCK, schedule));
    const j0 = computeJ0(h, nonce);
    const ciphertext = gctr(schedule, j0, plaintext);
    const fullTag = computeTag(schedule, h, j0, additionalData, ciphertext);
    return {
        /** 加密得到的密文，长度与明文一致。 */
        ciphertext,
        /** 用于解密时校验完整性与真实性的认证标签。 */
        tag: fullTag.slice(0, tagLength)
    };
}
/**
 * 先以恒定时间校验 AES-GCM 认证标签，再解密密文。
 * @param key 16、24 或 32 字节 AES 密钥。
 * @param nonce 加密时使用的 nonce。
 * @param ciphertext 待解密密文。
 * @param tag 加密时生成或截断后的认证标签。
 * @param additionalData 加密时提供的附加认证数据。
 * @returns 校验通过后还原的明文。
 * @throws {TypeError} 输入参数类型无效时抛出。
 * @throws {RangeError} 密钥、nonce 或标签长度无效时抛出。
 * @throws {Error} 认证标签不匹配时抛出。
 */
function coreDecrypt(key: Uint8Array, nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, additionalData: Uint8Array): Uint8Array {
    assertKey(key, KEY_LENGTHS, "AES-GCM");
    assertNonce(nonce, 1, 0x7fffffff, "AES-GCM");
    assertBytes(ciphertext, "ciphertext");
    assertBytes(tag, "tag");
    assertBytes(additionalData, "additionalData");
    if (tag.length < 4 || tag.length > 16) {
        throw new RangeError("AES-GCM 标签长度必须为 4 到 16 字节。");
    }
    const schedule = createAesKeySchedule(key);
    const h = readBlock128(encryptAesBlock(ZERO_BLOCK, schedule));
    const j0 = computeJ0(h, nonce);
    const expectedTag = computeTag(schedule, h, j0, additionalData, ciphertext).slice(0, tag.length);
    if (!constantTimeEqual(expectedTag, tag)) {
        throw new Error("AES-GCM 认证标签校验失败。");
    }
    return gctr(schedule, j0, ciphertext);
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
export class AesGcm {
    /**
     * 构造时绑定并复制的 AES 密钥；未绑定密钥的实例需在每次调用时显式传入密钥。
     */
    private readonly boundKey?: Uint8Array;
    /**
     * 创建 AES-GCM 实例；传入密钥后实例绑定该密钥，省略时使用无密钥便捷调用形式。
     * @param key 可选的 16、24 或 32 字节 AES 密钥。
     * @throws {TypeError} 密钥不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 密钥长度不受支持时抛出。
     */
    public constructor(key?: Uint8Array) {
        if (key !== undefined) {
            assertKey(key, KEY_LENGTHS, "AES-GCM");
            this.boundKey = key.slice();
        }
    }
    /**
     * 使用显式给定的密钥对明文执行 AES-GCM 认证加密。
     * @param key 16、24 或 32 字节 AES 密钥。
     * @param nonce 1 到 2^31-1 字节的 nonce。
     * @param plaintext 待加密明文。
     * @param additionalData 附加认证数据，默认空数组。
     * @param tagLength 认证标签长度，默认 16 字节。
     * @returns 密文及前缀截断后的认证标签。
     */
    public static encrypt(key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, additionalData: Uint8Array = EMPTY_BYTES, tagLength: number = 16): AeadEncryptResult {
        return coreEncrypt(key, nonce, plaintext, additionalData, tagLength);
    }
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
    public static decrypt(key: Uint8Array, nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, additionalData: Uint8Array = EMPTY_BYTES): Uint8Array {
        return coreDecrypt(key, nonce, ciphertext, tag, additionalData);
    }
    /**
     * 在无密钥实例上显式传入密钥、nonce 与明文，返回新分配的密文与认证标签。
     * @param key 16、24 或 32 字节 AES 密钥。
     * @param nonce 1 到 2^31-1 字节的 nonce。
     * @param plaintext 待加密明文。
     * @param additionalData 可选附加认证数据。
     * @param tagLength 可选认证标签长度，默认 16 字节。
     * @returns 密文及认证标签。
     */
    public encrypt(key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, additionalData?: Uint8Array, tagLength?: number): AeadEncryptResult;
    /**
     * 在已绑定密钥的实例上加密明文字节。
     * @param nonce 1 到 2^31-1 字节的 nonce。
     * @param plaintext 待加密明文。
     * @param additionalData 可选附加认证数据。
     * @param tagLength 可选认证标签长度，默认 16 字节。
     * @returns 密文及认证标签。
     */
    public encrypt(nonce: Uint8Array, plaintext: Uint8Array, additionalData?: Uint8Array, tagLength?: number): AeadEncryptResult;
    /**
     * .NET 风格加密：将密文和认证标签分别写入调用方提供的输出缓冲区，不返回结果对象。
     * @param nonce 1 到 2^31-1 字节的 nonce。
     * @param plaintext 待加密明文。
     * @param ciphertextOut 长度须与明文相同的密文输出缓冲区。
     * @param tagOut 指定标签长度（4 到 16 字节）的标签输出缓冲区。
     * @param associatedData 可选附加认证数据。
     */
    public encrypt(nonce: Uint8Array, plaintext: Uint8Array, ciphertextOut: Uint8Array, tagOut: Uint8Array, associatedData?: Uint8Array): void;
    /**
     * 按实例是否绑定密钥分派 AES-GCM 加密重载，并填充输出缓冲区或返回新结果。
     * @param args 与各公开重载对应的运行时参数列表。
     * @returns 非缓冲区重载返回 `{ ciphertext, tag }`，.NET 风格重载无返回值。
     * @throws {TypeError} 参数数量或类型不符合对应重载时抛出。
     * @throws {RangeError} 长度或认证参数无效时抛出。
     */
    public encrypt(...args: unknown[]): AeadEncryptResult | void {
        if (this.boundKey === undefined) {
            if (args.length < 3 || args.length > 5) {
                throw new TypeError("AesGcm.encrypt 无密钥实例需要参数 (key, nonce, plaintext, additionalData?, tagLength?)。");
            }
            return coreEncrypt(args[0] as Uint8Array, args[1] as Uint8Array, args[2] as Uint8Array, args[3] === undefined ? EMPTY_BYTES : args[3] as Uint8Array, args[4] === undefined ? 16 : args[4] as number);
        }
        if (!isDotNetEncryptArgs(args)) {
            if (args.length < 2 || args.length > 4) {
                throw new TypeError("AesGcm.encrypt 参数数量无效。");
            }
            return coreEncrypt(this.boundKey, args[0] as Uint8Array, args[1] as Uint8Array, args[2] === undefined ? EMPTY_BYTES : args[2] as Uint8Array, args[3] === undefined ? 16 : args[3] as number);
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
        const result = coreEncrypt(this.boundKey, nonce, plaintext, additionalData, tagOut.length);
        ciphertextOut.set(result.ciphertext);
        tagOut.set(result.tag);
    }
    /**
     * 在无密钥实例上显式传入密钥、nonce、密文与认证标签进行解密。
     * @param key 16、24 或 32 字节 AES 密钥。
     * @param nonce 加密时使用的 nonce。
     * @param ciphertext 待解密密文。
     * @param tag 待校验认证标签。
     * @param additionalData 可选附加认证数据。
     * @returns 校验通过后的明文。
     */
    public decrypt(key: Uint8Array, nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, additionalData?: Uint8Array): Uint8Array;
    /**
     * 在已绑定密钥的实例上解密并校验密文。
     * @param nonce 加密时使用的 nonce。
     * @param ciphertext 待解密密文。
     * @param tag 待校验认证标签。
     * @param additionalData 可选附加认证数据；若长度恰与密文相同，会被当作输出缓冲区处理。
     * @returns 校验通过后的明文。
     */
    public decrypt(nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, additionalData?: Uint8Array): Uint8Array;
    /**
     * .NET 风格解密：将校验并解密后的明文写入调用方提供的输出缓冲区。
     * @param nonce 加密时使用的 nonce。
     * @param ciphertext 待解密密文。
     * @param tag 待校验的认证标签。
     * @param plaintextOut 长度须与密文相同的明文输出缓冲区。
     * @param associatedData 可选附加认证数据。
     */
    public decrypt(nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, plaintextOut: Uint8Array, associatedData?: Uint8Array): void;
    /**
     * 按实例是否绑定密钥分派 AES-GCM 解密重载，并兼容四参数中“输出缓冲区或 AAD”的判定。
     * @param args 与各公开重载对应的运行时参数列表。
     * @returns 普通重载及兼容四参数重载返回明文；五参数缓冲区重载无返回值。
     * @throws {TypeError} 参数数量或类型不符合对应重载时抛出。
     * @throws {RangeError} 输出缓冲区长度或认证参数无效时抛出。
     * @throws {Error} 认证标签校验失败时抛出。
     */
    public decrypt(...args: unknown[]): Uint8Array | void {
        if (this.boundKey === undefined) {
            if (args.length < 4 || args.length > 5) {
                throw new TypeError("AesGcm.decrypt 无密钥实例需要参数 (key, nonce, ciphertext, tag, additionalData?)。");
            }
            return coreDecrypt(args[0] as Uint8Array, args[1] as Uint8Array, args[2] as Uint8Array, args[3] as Uint8Array, args[4] === undefined ? EMPTY_BYTES : args[4] as Uint8Array);
        }
        if (args.length < 3 || args.length > 5) {
            throw new TypeError("AesGcm.decrypt 参数数量无效。");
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
