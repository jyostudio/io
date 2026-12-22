import { createAesKeySchedule, encryptAesBlock, type AesKeySchedule } from "../aes.js";
import { assertBytes, assertKey, assertNonce, constantTimeEqual, EMPTY_BYTES, writeBigEndian, type AeadEncryptResult } from "./common.js";
const KEY_LENGTHS = [16, 24, 32] as const;
const ALLOWED_TAG_LENGTHS = [4, 6, 8, 10, 12, 14, 16] as const;
/**
 * 校验 AES-CCM 认证标签长度是否为规范允许的偶数字节值。
 * @param tagLength 待校验的标签长度（字节）。
 * @throws {RangeError} 长度不在 4、6、8、10、12、14、16 中时抛出。
 */
function validateTagLength(tagLength: number): void {
    if (!(ALLOWED_TAG_LENGTHS as readonly number[]).includes(tagLength)) {
        throw new RangeError("AES-CCM 标签长度必须为 4、6、8、10、12、14 或 16 字节。");
    }
}
/**
 * 校验明文或密文长度是否可由当前 nonce 对应的 L 字节计数器域表示。
 * @param length 消息长度（字节）。
 * @param L RFC 3610 中长度字段所占字节数（2 到 8）。
 * @throws {RangeError} 消息长度超过 `2^(8L)` 上限时抛出。
 */
function validateMessageLength(length: number, L: number): void {
    if (BigInt(length) >= (1n << BigInt(8 * L))) {
        throw new RangeError("AES-CCM 明文/密文长度超出当前 nonce 长度所允许的 L 字节上限。");
    }
}
/**
 * 构造 CBC-MAC 的第一个认证分组 B0，编码标志、nonce、消息长度及 AAD 存在位。
 * @param nonce 7 到 13 字节的 nonce。
 * @param L 长度字段字节数，等于 `15 - nonce.length`。
 * @param messageLength 明文长度（字节）。
 * @param adataPresent 是否存在附加认证数据。
 * @param tagLength 认证标签长度（字节）。
 * @returns 16 字节的 B0 分组。
 */
function createB0(nonce: Uint8Array, L: number, messageLength: number, adataPresent: boolean, tagLength: number): Uint8Array {
    const block = new Uint8Array(16);
    let flags = L - 1;
    if (adataPresent)
        flags |= 0x40;
    flags |= ((tagLength - 2) / 2) << 3;
    block[0] = flags;
    block.set(nonce, 1);
    writeBigEndian(messageLength, block, 16 - L, L);
    return block;
}
/**
 * 构造 AES-CCM 的计数器分组 Ai，包含标志、nonce 和计数器值。
 * @param nonce 7 到 13 字节的 nonce。
 * @param L 计数器字段字节数。
 * @param counter 本次使用的计数器值。
 * @returns 16 字节的计数器分组。
 */
function createCounterBlock(nonce: Uint8Array, L: number, counter: number | bigint): Uint8Array {
    const block = new Uint8Array(16);
    block[0] = L - 1;
    block.set(nonce, 1);
    writeBigEndian(counter, block, 16 - L, L);
    return block;
}
/**
 * 按 RFC 3610 为附加认证数据生成长度编码前缀（2、6 或 10 字节）。
 * @param length 附加认证数据的总字节数。
 * @returns 用于前置到 AAD 前的长度头。
 */
function createAadHeader(length: number): Uint8Array {
    if (length < 0xff00) {
        const header = new Uint8Array(2);
        header[0] = (length >>> 8) & 0xff;
        header[1] = length & 0xff;
        return header;
    }
    if (length <= 0xffffffff) {
        const header = new Uint8Array(6);
        header[0] = 0xff;
        header[1] = 0xfe;
        writeBigEndian(BigInt(length), header, 2, 4);
        return header;
    }
    const header = new Uint8Array(10);
    header[0] = 0xff;
    header[1] = 0xff;
    writeBigEndian(BigInt(length), header, 2, 8);
    return header;
}
/**
 * CBC-MAC 分块喂入器：保持块对齐，在末尾自动补零。
 */
class CbcMacFeeder {
    /**
     * CBC-MAC 当前的 16 字节中间认证状态。
     */
    private readonly y = new Uint8Array(16);
    /**
     * 缓存尚未凑满一个分组的输入尾部。
     */
    private readonly buffer = new Uint8Array(16);
    /**
     * 分组缓存中当前有效字节数（0 到 16）。
     */
    private bufferLength = 0;
    /**
     * 用于分组加密的 AES 扩展密钥。
     */
    private readonly schedule: AesKeySchedule;
    /**
     * 以 AES 加密后的 B0 作为初始 CBC-MAC 状态，创建流式分块喂入器。
     * @param schedule AES 扩展密钥。
     * @param b0 16 字节初始认证分组 B0。
     */
    public constructor(schedule: AesKeySchedule, b0: Uint8Array) {
        this.schedule = schedule;
        this.y.set(encryptAesBlock(b0, schedule));
    }
    /**
     * 将数据持续吸收到 CBC-MAC 中；不足 16 字节的尾部会留待下一次喂入或补零结束。
     * @param data 待认证的数据片段。
     */
    public feed(data: Uint8Array): void {
        let offset = 0;
        if (this.bufferLength > 0) {
            const take = Math.min(16 - this.bufferLength, data.length);
            this.buffer.set(data.subarray(0, take), this.bufferLength);
            this.bufferLength += take;
            offset += take;
            if (this.bufferLength === 16) {
                this.compress(this.buffer);
                this.bufferLength = 0;
            }
        }
        while (offset + 16 <= data.length) {
            this.compress(data.subarray(offset, offset + 16));
            offset += 16;
        }
        if (offset < data.length) {
            this.buffer.set(data.subarray(offset), 0);
            this.bufferLength = data.length - offset;
        }
    }
    /**
     * 将缓存尾部补零并压入 CBC-MAC，返回最终 16 字节 MAC 值。
     * @returns 当前 CBC-MAC 状态的副本。
     */
    public finish(): Uint8Array {
        this.pad();
        return this.y.slice();
    }
    /**
     * 把当前不足一个分组的缓存右侧补零并立即压入 CBC-MAC，用于 AAD 边界对齐。
     */
    public pad(): void {
        if (this.bufferLength > 0) {
            this.buffer.fill(0, this.bufferLength);
            this.compress(this.buffer);
            this.bufferLength = 0;
        }
    }
    /**
     * 执行一轮 CBC-MAC 压缩：当前状态异或输入分组后再用 AES 加密。
     * @param block 待处理的完整 16 字节分组。
     */
    private compress(block: Uint8Array): void {
        const input = new Uint8Array(16);
        for (let i = 0; i < 16; i++)
            input[i] = this.y[i] ^ block[i];
        this.y.set(encryptAesBlock(input, this.schedule));
    }
}
/**
 * 按 RFC 3610 计算 AES-CCM 认证标签：对 B0、AAD 与明文做 CBC-MAC，再与 AES 加密的 A0 异或。
 * @param schedule AES 扩展密钥。
 * @param nonce 7 到 13 字节的 nonce。
 * @param L 长度字段字节数。
 * @param plaintext 明文消息。
 * @param additionalData 附加认证数据。
 * @param tagLength 需要输出的标签字节数。
 * @returns 指定长度的认证标签。
 */
function computeCcmTag(schedule: AesKeySchedule, nonce: Uint8Array, L: number, plaintext: Uint8Array, additionalData: Uint8Array, tagLength: number): Uint8Array {
    const b0 = createB0(nonce, L, plaintext.length, additionalData.length > 0, tagLength);
    const feeder = new CbcMacFeeder(schedule, b0);
    if (additionalData.length > 0) {
        feeder.feed(createAadHeader(additionalData.length));
        feeder.feed(additionalData);
        // AAD 必须在消息块开始前单独补零到块边界（RFC 3610 2.2）。
        feeder.pad();
    }
    if (plaintext.length > 0)
        feeder.feed(plaintext);
    const mac = feeder.finish();
    const s0 = encryptAesBlock(createCounterBlock(nonce, L, 0), schedule);
    const tag = new Uint8Array(tagLength);
    for (let i = 0; i < tagLength; i++)
        tag[i] = mac[i] ^ s0[i];
    return tag;
}
/**
 * 使用从计数器 1 开始的 AES-CTR 密钥流对输入做原地等价异或转换。
 * @param schedule AES 扩展密钥。
 * @param nonce 7 到 13 字节的 nonce。
 * @param L 计数器字段字节数。
 * @param input 明文或密文字节。
 * @returns 与输入等长的密文或明文。
 */
function ctrCrypt(schedule: AesKeySchedule, nonce: Uint8Array, L: number, input: Uint8Array): Uint8Array {
    const out = new Uint8Array(input.length);
    let counter = 1;
    for (let offset = 0; offset < input.length; offset += 16) {
        const keystream = encryptAesBlock(createCounterBlock(nonce, L, counter), schedule);
        const end = Math.min(offset + 16, input.length);
        for (let i = offset; i < end; i++) {
            out[i] = input[i] ^ keystream[i - offset];
        }
        counter++;
    }
    return out;
}
/**
 * 执行 AES-CCM 认证加密：先计算标签，再以计数器模式加密明文。
 * @param key 16、24 或 32 字节 AES 密钥。
 * @param nonce 7 到 13 字节的 nonce。
 * @param plaintext 待加密明文。
 * @param additionalData 仅认证、不加密的附加数据。
 * @param tagLength 认证标签长度（4 到 16 字节的允许值）。
 * @returns 密文及认证标签。
 * @throws {TypeError} 输入参数类型无效时抛出。
 * @throws {RangeError} 密钥、nonce、标签长度或消息长度无效时抛出。
 */
function coreEncrypt(key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, additionalData: Uint8Array, tagLength: number): AeadEncryptResult {
    assertKey(key, KEY_LENGTHS, "AES-CCM");
    assertNonce(nonce, 7, 13, "AES-CCM");
    assertBytes(plaintext, "plaintext");
    assertBytes(additionalData, "additionalData");
    validateTagLength(tagLength);
    const L = 15 - nonce.length;
    validateMessageLength(plaintext.length, L);
    const schedule = createAesKeySchedule(key);
    const tag = computeCcmTag(schedule, nonce, L, plaintext, additionalData, tagLength);
    const ciphertext = ctrCrypt(schedule, nonce, L, plaintext);
    return {
        /** 加密得到的密文，长度与明文一致。 */
        ciphertext,
        /** 用于解密时校验完整性与真实性的认证标签。 */
        tag
    };
}
/**
 * 执行 AES-CCM 解密，并在返回明文前以恒定时间校验认证标签。
 * @param key 16、24 或 32 字节 AES 密钥。
 * @param nonce 加密时使用的 nonce。
 * @param ciphertext 待解密密文。
 * @param tag 待校验认证标签。
 * @param additionalData 加密时提供的附加认证数据。
 * @returns 标签校验通过后的明文。
 * @throws {TypeError} 输入参数类型无效时抛出。
 * @throws {RangeError} 密钥、nonce、标签长度或消息长度无效时抛出。
 * @throws {Error} 认证标签校验失败时抛出。
 */
function coreDecrypt(key: Uint8Array, nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, additionalData: Uint8Array): Uint8Array {
    assertKey(key, KEY_LENGTHS, "AES-CCM");
    assertNonce(nonce, 7, 13, "AES-CCM");
    assertBytes(ciphertext, "ciphertext");
    assertBytes(tag, "tag");
    assertBytes(additionalData, "additionalData");
    validateTagLength(tag.length);
    const L = 15 - nonce.length;
    validateMessageLength(ciphertext.length, L);
    const schedule = createAesKeySchedule(key);
    const plaintext = ctrCrypt(schedule, nonce, L, ciphertext);
    const expectedTag = computeCcmTag(schedule, nonce, L, plaintext, additionalData, tag.length);
    if (!constantTimeEqual(expectedTag, tag)) {
        throw new Error("AES-CCM 认证标签校验失败。");
    }
    return plaintext;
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
 * AES-CCM 认证加密（NIST SP 800-38C / RFC 3610）。
 *
 * - nonce 长度支持 7 到 13 字节（对应 L = 8 到 2）。
 * - 标签长度支持 4、6、8、10、12、14、16 字节，默认 16。
 * - 与 AesGcm 相同，同时支持静态/无密钥便捷调用与绑定密钥的 .NET 风格调用。
 */
export class AesCcm {
    /**
     * 构造时绑定并复制的 AES 密钥；未绑定密钥的实例需在每次调用时显式传入密钥。
     */
    private readonly boundKey?: Uint8Array;
    /**
     * 创建 AES-CCM 实例；传入密钥后实例绑定该密钥，省略时使用无密钥便捷调用形式。
     * @param key 可选的 16、24 或 32 字节 AES 密钥。
     * @throws {TypeError} 密钥不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 密钥长度不受支持时抛出。
     */
    public constructor(key?: Uint8Array) {
        if (key !== undefined) {
            assertKey(key, KEY_LENGTHS, "AES-CCM");
            this.boundKey = key.slice();
        }
    }
    /**
     * 使用显式给定的密钥执行 AES-CCM 认证加密，返回新分配的密文与认证标签。
     * @param key 16、24 或 32 字节 AES 密钥。
     * @param nonce 7 到 13 字节的 nonce。
     * @param plaintext 待加密明文。
     * @param additionalData 附加认证数据，默认空数组。
     * @param tagLength 认证标签长度，默认 16 字节。
     * @returns 密文及认证标签。
     */
    public static encrypt(key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, additionalData: Uint8Array = EMPTY_BYTES, tagLength: number = 16): AeadEncryptResult {
        return coreEncrypt(key, nonce, plaintext, additionalData, tagLength);
    }
    /**
     * 使用显式给定的密钥解密 AES-CCM 密文，并在标签校验失败时抛出异常。
     * @param key 16、24 或 32 字节 AES 密钥。
     * @param nonce 加密时使用的 nonce。
     * @param ciphertext 待解密密文。
     * @param tag 待校验认证标签。
     * @param additionalData 加密时提供的附加认证数据，默认空数组。
     * @returns 校验通过后的明文。
     * @throws {Error} 认证标签校验失败时抛出。
     */
    public static decrypt(key: Uint8Array, nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, additionalData: Uint8Array = EMPTY_BYTES): Uint8Array {
        return coreDecrypt(key, nonce, ciphertext, tag, additionalData);
    }
    /**
     * 在无密钥实例上显式传入密钥、nonce 与明文，返回新分配的密文与认证标签。
     * @param key 16、24 或 32 字节 AES 密钥。
     * @param nonce 7 到 13 字节的 nonce。
     * @param plaintext 待加密明文。
     * @param additionalData 可选附加认证数据。
     * @param tagLength 可选认证标签长度，默认 16 字节。
     * @returns 密文及认证标签。
     */
    public encrypt(key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, additionalData?: Uint8Array, tagLength?: number): AeadEncryptResult;
    /**
     * 在已绑定密钥的实例上加密明文字节。
     * @param nonce 7 到 13 字节的 nonce。
     * @param plaintext 待加密明文。
     * @param additionalData 可选附加认证数据。
     * @param tagLength 可选认证标签长度，默认 16 字节。
     * @returns 密文及认证标签。
     */
    public encrypt(nonce: Uint8Array, plaintext: Uint8Array, additionalData?: Uint8Array, tagLength?: number): AeadEncryptResult;
    /**
     * .NET 风格加密：将密文和认证标签写入调用方提供的输出缓冲区。
     * @param nonce 7 到 13 字节的 nonce。
     * @param plaintext 待加密明文。
     * @param ciphertextOut 长度须与明文相同的密文输出缓冲区。
     * @param tagOut 长度决定标签长度的输出缓冲区。
     * @param associatedData 可选附加认证数据。
     */
    public encrypt(nonce: Uint8Array, plaintext: Uint8Array, ciphertextOut: Uint8Array, tagOut: Uint8Array, associatedData?: Uint8Array): void;
    /**
     * 按实例是否绑定密钥分派 AES-CCM 加密重载，并填充输出缓冲区或返回新结果。
     * @param args 与各公开重载对应的运行时参数列表。
     * @returns 非缓冲区重载返回 `{ ciphertext, tag }`，.NET 风格重载无返回值。
     * @throws {TypeError} 参数数量或类型不符合对应重载时抛出。
     * @throws {RangeError} 长度或认证参数无效时抛出。
     */
    public encrypt(...args: unknown[]): AeadEncryptResult | void {
        if (this.boundKey === undefined) {
            if (args.length < 3 || args.length > 5) {
                throw new TypeError("AesCcm.encrypt 无密钥实例需要参数 (key, nonce, plaintext, additionalData?, tagLength?)。");
            }
            return coreEncrypt(args[0] as Uint8Array, args[1] as Uint8Array, args[2] as Uint8Array, args[3] === undefined ? EMPTY_BYTES : args[3] as Uint8Array, args[4] === undefined ? 16 : args[4] as number);
        }
        if (!isDotNetEncryptArgs(args)) {
            if (args.length < 2 || args.length > 4) {
                throw new TypeError("AesCcm.encrypt 参数数量无效。");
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
     * @param tag 待校验认证标签。
     * @param plaintextOut 长度须与密文相同的明文输出缓冲区。
     * @param associatedData 可选附加认证数据。
     */
    public decrypt(nonce: Uint8Array, ciphertext: Uint8Array, tag: Uint8Array, plaintextOut: Uint8Array, associatedData?: Uint8Array): void;
    /**
     * 按实例是否绑定密钥分派 AES-CCM 解密重载，并兼容四参数中“输出缓冲区或 AAD”的判定。
     * @param args 与各公开重载对应的运行时参数列表。
     * @returns 普通重载及兼容四参数重载返回明文；五参数缓冲区重载无返回值。
     * @throws {TypeError} 参数数量或类型不符合对应重载时抛出。
     * @throws {RangeError} 输出缓冲区长度或认证参数无效时抛出。
     * @throws {Error} 认证标签校验失败时抛出。
     */
    public decrypt(...args: unknown[]): Uint8Array | void {
        if (this.boundKey === undefined) {
            if (args.length < 4 || args.length > 5) {
                throw new TypeError("AesCcm.decrypt 无密钥实例需要参数 (key, nonce, ciphertext, tag, additionalData?)。");
            }
            return coreDecrypt(args[0] as Uint8Array, args[1] as Uint8Array, args[2] as Uint8Array, args[3] as Uint8Array, args[4] === undefined ? EMPTY_BYTES : args[4] as Uint8Array);
        }
        if (args.length < 3 || args.length > 5) {
            throw new TypeError("AesCcm.decrypt 参数数量无效。");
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
