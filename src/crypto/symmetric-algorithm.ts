import CipherMode from "./cipher-mode.js";
import { secureBytes } from "../internal/random.js";
import PaddingMode from "./padding-mode.js";
import type { CryptoTransform } from "./transform.js";
/**
 * 内部使用的规范化分组工作模式键名。
 */
export type CipherModeKey = "cbc" | "ecb" | "ofb" | "cfb" | "ctr" | "cts";
/**
 * 内部使用的规范化块填充模式键名。
 */
export type PaddingModeKey = "none" | "pkcs7" | "zeros" | "ansix923" | "iso10126";
/**
 * 将分组模式枚举值或字符串规范化为内部键名，未指定时默认使用 CBC。
 * @param mode 分组模式枚举值或模式名称字符串。
 * @returns 小写模式键名。
 * @throws {TypeError} 传入的模式不受支持时抛出。
 */
export function resolveCipherMode(mode: CipherMode | string | undefined): CipherModeKey {
    if (mode === undefined)
        return "cbc";
    if (typeof mode === "string") {
        const lower = mode.toLowerCase();
        if (lower === "cbc" || lower === "ecb" || lower === "ofb" || lower === "cfb" || lower === "ctr" || lower === "cts")
            return lower;
    }
    else if (mode === CipherMode.cbc)
        return "cbc";
    else if (mode === CipherMode.ecb)
        return "ecb";
    else if (mode === CipherMode.ofb)
        return "ofb";
    else if (mode === CipherMode.cfb)
        return "cfb";
    else if (mode === CipherMode.ctr)
        return "ctr";
    else if (mode === CipherMode.cts)
        return "cts";
    throw new TypeError("无效的 CipherMode。");
}
/**
 * 将填充模式枚举值或字符串规范化为内部键名，未指定时默认使用 PKCS#7。
 * @param padding 填充模式枚举值或模式名称字符串。
 * @returns 小写填充模式键名。
 * @throws {TypeError} 传入的填充模式不受支持时抛出。
 */
export function resolvePaddingMode(padding: PaddingMode | string | undefined): PaddingModeKey {
    if (padding === undefined)
        return "pkcs7";
    if (typeof padding === "string") {
        const lower = padding.toLowerCase();
        if (lower === "none" || lower === "pkcs7" || lower === "zeros" || lower === "ansix923" || lower === "iso10126")
            return lower;
    }
    else if (padding === PaddingMode.none)
        return "none";
    else if (padding === PaddingMode.pkcs7)
        return "pkcs7";
    else if (padding === PaddingMode.zeros)
        return "zeros";
    else if (padding === PaddingMode.ansix923)
        return "ansix923";
    else if (padding === PaddingMode.iso10126)
        return "iso10126";
    throw new TypeError("无效的 PaddingMode。");
}
/**
 * 生成密码学安全的随机字节，底层由运行环境的加密随机源提供。
 * @param length 需生成的随机字节数。
 * @returns 指定长度的随机字节数组。
 */
export function randomBytes(length: number): Uint8Array {
    return secureBytes(length);
}
/**
 * 对称加密算法抽象基类（对应 .NET SymmetricAlgorithm）。
 */
export default abstract class SymmetricAlgorithm {
    /** 当前密钥的私有副本。 */
    protected _key: Uint8Array;
    /** 当前初始化向量（IV）的私有副本。 */
    protected _iv: Uint8Array;
    /** 当前分组工作模式的内部键名，默认 CBC。 */
    protected _mode: CipherModeKey = "cbc";
    /** 当前块填充模式的内部键名，默认 PKCS#7。 */
    protected _padding: PaddingModeKey = "pkcs7";
    /** CFB 模式使用的反馈大小（位），默认 8 位。 */
    protected _feedbackSize: number = 8;
    /** 算法分组大小（字节），由具体对称算法构造时确定。 */
    protected readonly _blockSizeBytes: number;
    /**
     * 初始化算法公共状态，并生成随机默认密钥与初始化向量。
     * @param blockSizeBytes 分组大小（字节）。
     * @param keyBytes 默认密钥长度（字节）。
     */
    protected constructor(blockSizeBytes: number, keyBytes: number) {
        this._blockSizeBytes = blockSizeBytes;
        this._key = randomBytes(keyBytes);
        this._iv = randomBytes(blockSizeBytes);
    }
    /**
     * 获取算法分组大小（位）。
     * @returns 单个完整分组占用的位数。
     */
    public get blockSize(): number {
        return this._blockSizeBytes * 8;
    }
    /**
     * 获取当前密钥的副本，防止外部修改实例内部状态。
     * @returns 与内部密钥不共享存储的字节数组。
     */
    public get key(): Uint8Array {
        return this._key.slice();
    }
    /**
     * 设置密钥；会先按具体算法校验长度，再保存一份独立副本。
     * @param value 新的密钥字节数组。
     * @throws {TypeError} 传入值不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 密钥长度不符合具体算法要求时抛出。
     */
    public set key(value: Uint8Array) {
        if (!(value instanceof Uint8Array)) {
            throw new TypeError("“key”必须是 Uint8Array。");
        }
        this.validateKey(value);
        this._key = new Uint8Array(value);
    }
    /**
     * 获取当前初始化向量（IV）的副本。
     * @returns 长度为一个分组的独立字节数组。
     */
    public get iv(): Uint8Array {
        return this._iv.slice();
    }
    /**
     * 设置初始化向量（IV）；长度必须等于算法分组大小，并保存独立副本。
     * @param value 新的 IV 字节数组。
     * @throws {RangeError} 传入值不是 `Uint8Array` 或长度不等于分组大小时抛出。
     */
    public set iv(value: Uint8Array) {
        if (!(value instanceof Uint8Array) || value.length !== this._blockSizeBytes) {
            throw new RangeError(`“iv”长度必须为 ${this._blockSizeBytes} 字节。`);
        }
        this._iv = new Uint8Array(value);
    }
    /**
     * 获取当前分组工作模式对应的 {@link CipherMode} 枚举值。
     * @returns 当前使用的模式枚举值，默认为 CBC。
     */
    public get mode(): CipherMode {
        if (this._mode === "cbc")
            return CipherMode.cbc;
        if (this._mode === "ecb")
            return CipherMode.ecb;
        if (this._mode === "ofb")
            return CipherMode.ofb;
        if (this._mode === "cfb")
            return CipherMode.cfb;
        if (this._mode === "ctr")
            return CipherMode.ctr;
        return CipherMode.cts;
    }
    /**
     * 设置分组工作模式，接受枚举值或其名称字符串。
     * @param value 目标分组工作模式。
     * @throws {TypeError} 模式无效时抛出。
     */
    public set mode(value: CipherMode | string) {
        this._mode = resolveCipherMode(value);
    }
    /**
     * 获取当前块填充模式对应的 {@link PaddingMode} 枚举值。
     * @returns 当前使用的填充枚举值，默认为 PKCS#7。
     */
    public get padding(): PaddingMode {
        if (this._padding === "none")
            return PaddingMode.none;
        if (this._padding === "pkcs7")
            return PaddingMode.pkcs7;
        if (this._padding === "zeros")
            return PaddingMode.zeros;
        if (this._padding === "ansix923")
            return PaddingMode.ansix923;
        return PaddingMode.iso10126;
    }
    /**
     * 设置块填充模式，接受枚举值或其名称字符串。
     * @param value 目标填充模式。
     * @throws {TypeError} 填充模式无效时抛出。
     */
    public set padding(value: PaddingMode | string) {
        this._padding = resolvePaddingMode(value);
    }
    /**
     * 获取 CFB 模式的反馈大小（位），默认 8 位。
     * @returns 每轮反馈到移位寄存器的位数。
     */
    public get feedbackSize(): number {
        return this._feedbackSize;
    }
    /**
     * 设置 CFB 模式的反馈大小。
     * @param value 8 到分组位数之间、且为 8 的倍数的反馈大小（位）。
     * @throws {RangeError} 取值越界或不是 8 的倍数时抛出。
     */
    public set feedbackSize(value: number) {
        if (!Number.isInteger(value) || value < 8 || value % 8 !== 0 || value > this._blockSizeBytes * 8) {
            throw new RangeError(`反馈大小必须是 8 到 ${this._blockSizeBytes * 8} 之间、8 的倍数。`);
        }
        this._feedbackSize = value;
    }
    /**
     * 获取当前算法实际使用的密钥长度（位）。
     * @returns 当前密钥的位数，不包含初始化向量。
     */
    public abstract get keySize(): number;
    /**
     * 校验密钥是否满足具体算法的长度与格式要求。
     * @param key 待校验的密钥字节。
     * @throws {RangeError} 密钥不满足算法要求时由实现抛出。
     */
    protected abstract validateKey(key: Uint8Array): void;
    /**
     * 按当前 `keySize` 生成并替换为新的随机密钥。
     */
    public generateKey(): void {
        this._key = randomBytes(this.keySize / 8);
    }
    /**
     * 生成与当前分组等长的新随机初始化向量（IV）。
     */
    public generateIV(): void {
        this._iv = randomBytes(this._blockSizeBytes);
    }
    /**
     * 创建作用于单个完整分组的底层加解密函数。
     * @param encrypt 为 true 时加密，为 false 时解密。
     * @returns 接收一个完整分组并返回新数组的转换函数。
     */
    public abstract createCipher(encrypt: boolean): (/** 一个完整的密码分组。 */ block: Uint8Array) => Uint8Array;
    /**
     * 按当前密钥、IV、工作模式和填充设置创建流式加密转换器。
     * @returns 可传给 {@link CryptoStream} 的加密转换器。
     */
    public createEncryptor(): CryptoTransform {
        return createSymmetricTransform(this, true);
    }
    /**
     * 按当前密钥、IV、工作模式和填充设置创建流式解密转换器。
     * @returns 可传给 {@link CryptoStream} 的解密转换器。
     */
    public createDecryptor(): CryptoTransform {
        return createSymmetricTransform(this, false);
    }
}
/**
 * 将多个字节分片按顺序拼接为一个连续数组。
 * @param chunks 待拼接的分片列表。
 * @param total 所有分片的总字节数。
 * @returns 拼接后的连续字节数组。
 */
function concatChunks(chunks: Uint8Array[], total: number): Uint8Array {
    if (chunks.length === 1 && chunks[0].length === total)
        return chunks[0];
    const result = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.length;
    }
    return result;
}
/**
 * 为对称算法创建通用流式转换器，统一处理分组拼接、填充、CBC/ECB/CFB/OFB/CTR/CTS 模式与跨调用状态。
 * @param algorithm 已配置密钥、IV、模式与填充的对称算法。
 * @param encrypt 为 true 时创建加密转换器，为 false 时创建解密转换器。
 * @returns 对外提供 `transformBlock` 与 `transformFinalBlock` 的转换器。
 */
export function createSymmetricTransform(algorithm: SymmetricAlgorithm, encrypt: boolean): CryptoTransform {
    const blockSize = algorithm.blockSize / 8;
    const mode = resolveCipherMode(algorithm.mode);
    const padding = resolvePaddingMode(algorithm.padding);
    const iv = algorithm.iv;
    const streamMode = mode === "ofb" || mode === "cfb" || mode === "ctr";
    const cipher = algorithm.createCipher(streamMode || encrypt);
    const feedbackBytes = Math.max(1, Math.min(blockSize, Math.floor(algorithm.feedbackSize / 8)));
    const pending = new Uint8Array(mode === "cts" ? 2 * blockSize : blockSize);
    let used = 0;
    let cbcPrevious: Uint8Array = iv.slice();
    let ofbFeedback: Uint8Array = iv.slice();
    let ofbKeystream: Uint8Array | null = null;
    let ofbOffset = 0;
    const ctrCounter: Uint8Array = iv.slice();
    let ctrKeystream: Uint8Array | null = null;
    let ctrOffset = 0;
    const cfbFeedback = iv.slice();
    /**
     * 对两个等长字节数组逐字节异或。
     * @param a 第一个操作数数组。
     * @param b 第二个操作数数组，长度应与 `a` 相同。
     * @returns 异或后的新分组数组。
     */
    const xorBlock = (a: Uint8Array, b: Uint8Array): Uint8Array => {
        const out = new Uint8Array(blockSize);
        for (let i = 0; i < blockSize; i++)
            out[i] = a[i] ^ b[i];
        return out;
    };
    /**
     * 按当前填充模式补齐最后一个分组。
     * @param data 尚不足一个完整分组的尾部数据。
     * @returns 补充填充后的数据；无需填充时返回原数据。
     * @throws {Error} 无填充模式下的数据长度不是分组大小的整数倍时抛出。
     */
    const addPadding = (data: Uint8Array): Uint8Array => {
        if (padding === "none") {
            if (data.length % blockSize !== 0) {
                throw new Error("数据长度不是块大小的整数倍，且填充模式为 none。");
            }
            return data;
        }
        if (padding === "zeros") {
            const padLen = (blockSize - (data.length % blockSize)) % blockSize;
            if (padLen === 0)
                return data;
            const out = new Uint8Array(data.length + padLen);
            out.set(data, 0);
            return out;
        }
        const padLen = blockSize - (data.length % blockSize);
        const out = new Uint8Array(data.length + padLen);
        out.set(data, 0);
        if (padding === "pkcs7") {
            out.fill(padLen, data.length);
        }
        else if (padding === "ansix923") {
            out[out.length - 1] = padLen;
        }
        else if (padding === "iso10126") {
            if (padLen > 1)
                out.set(randomBytes(padLen - 1), data.length);
            out[out.length - 1] = padLen;
        }
        return out;
    };
    /**
     * 校验并移除 PKCS#7、ANSI X9.23 或 ISO 10126 填充；无填充与零填充保持不变。
     * @param data 已解密的一个或多个分组。
     * @returns 去除填充后的明文字节。
     * @throws {Error} 填充字节非法或与填充模式不一致时抛出。
     */
    const removePadding = (data: Uint8Array): Uint8Array => {
        // Zeros 没有记录填充长度，不能区分合法尾零与填充字节。
        if (padding === "none" || padding === "zeros" || data.length === 0)
            return data;
        const padLen = data[data.length - 1];
        if (padLen < 1 || padLen > blockSize || padLen > data.length)
            throw new Error("填充无效，无法移除。");
        if (padding === "pkcs7") {
            for (let i = data.length - padLen; i < data.length; i++) {
                if (data[i] !== padLen)
                    throw new Error("填充无效，无法移除。");
            }
        }
        else if (padding === "ansix923") {
            for (let i = data.length - padLen; i < data.length - 1; i++) {
                if (data[i] !== 0)
                    throw new Error("填充无效，无法移除。");
            }
        }
        return data.slice(0, data.length - padLen);
    };
    /**
     * 按 ECB 或 CBC 模式处理一个完整分组，并维护 CBC 链式状态。
     * @param block 单个完整分组字节。
     * @returns 加密或解密后的分组结果。
     */
    const processBlock = (block: Uint8Array): Uint8Array => {
        if (mode === "ecb")
            return cipher(new Uint8Array(block));
        // CBC 模式在加密之前或解密之后与前一密文分组异或，首分组使用初始化向量。
        if (encrypt) {
            const encrypted = cipher(xorBlock(block, cbcPrevious));
            cbcPrevious = encrypted;
            return encrypted;
        }
        const decrypted = xorBlock(cipher(new Uint8Array(block)), cbcPrevious);
        cbcPrevious.set(block);
        return decrypted;
    };
    // 已输出的 CTS 前缀与 CBC 相同。这里只处理最后一个完整块及可选残片。
    /**
     * 完成 CBC-CS3 密文窃取模式最后一个完整分组与残片的转换。
     * @param data 留待最终处理的 1 到 2 个分组长度数据。
     * @returns 保留原始长度的 CTS 密文或还原出的明文。
     * @throws {Error} 非空数据长度小于一个完整分组时抛出。
     */
    const finishCts = (data: Uint8Array): Uint8Array => {
        if (!data.length)
            return new Uint8Array(0);
        if (data.length < blockSize)
            throw new Error("CTS 模式要求数据长度至少为一个块大小（或为空）。");
        if (data.length === blockSize)
            return processBlock(data);
        const out = new Uint8Array(data.length);
        const full = data.subarray(0, blockSize);
        const tail = data.subarray(blockSize);
        if (encrypt) {
            const previous = processBlock(full);
            const padded = new Uint8Array(blockSize);
            padded.set(tail);
            out.set(processBlock(padded));
            out.set(previous.subarray(0, tail.length), blockSize);
        }
        else {
            const previous = cipher(full);
            for (let i = 0; i < tail.length; i++)
                out[blockSize + i] = previous[i] ^ tail[i];
            previous.set(tail);
            out.set(processBlock(previous));
        }
        return out;
    };
    /**
     * 以逐字节密钥流方式处理 OFB 或 CTR 模式数据，不改变数据长度。
     * @param input 任意长度的输入字节。
     * @returns 与输入等长的转换结果。
     */
    const processStreamBytes = (input: Uint8Array): Uint8Array => {
        const out = new Uint8Array(input.length);
        if (mode === "ofb") {
            for (let i = 0; i < input.length; i++) {
                if (!ofbKeystream || ofbOffset >= blockSize) {
                    ofbFeedback = cipher(ofbFeedback);
                    ofbKeystream = ofbFeedback;
                    ofbOffset = 0;
                }
                out[i] = input[i] ^ ofbKeystream[ofbOffset++];
            }
            return out;
        }
        if (mode === "ctr") {
            for (let i = 0; i < input.length; i++) {
                if (!ctrKeystream || ctrOffset >= blockSize) {
                    ctrKeystream = cipher(ctrCounter.slice());
                    for (let j = blockSize - 1; j >= 0; j--) {
                        ctrCounter[j] = (ctrCounter[j] + 1) & 0xFF;
                        if (ctrCounter[j] !== 0)
                            break;
                    }
                    ctrOffset = 0;
                }
                out[i] = input[i] ^ ctrKeystream[ctrOffset++];
            }
            return out;
        }
        return out;
    };
    // 只拼接跨输入边界的分组，完整分组直接从输入读取，输出一次分配。
    /**
     * 合并跨调用遗留字节与新输入，按当前模式输出可安全处理的完整单位。
     * @param input 本次调用追加的新输入字节。
     * @param final 是否正在执行最终块处理，以决定是否释放残片。
     * @returns 本次可输出的转换后数据。
     */
    const update = (input: Uint8Array, final: boolean): Uint8Array => {
        if (mode === "ofb" || mode === "ctr")
            return processStreamBytes(input);
        const unit = mode === "cfb" ? feedbackBytes : blockSize;
        const reserve = mode === "cts" ? blockSize :
            mode !== "cfb" && !encrypt && padding !== "zeros" && padding !== "none" ? 1 : 0;
        const total = used + input.length;
        const length = mode === "cfb" && final ? total : Math.floor(Math.max(0, total - reserve) / unit) * unit;
        const out = new Uint8Array(length);
        let pos = 0;
        for (let offset = 0; offset < length; offset += unit) {
            const size = Math.min(unit, length - offset);
            let block: Uint8Array;
            if (used) {
                const take = Math.max(0, size - used);
                if (take)
                    pending.set(input.subarray(pos, pos + take), used);
                pos += take;
                block = pending.subarray(0, size);
                used = Math.max(0, used - size);
            }
            else {
                block = input.subarray(pos, pos + size);
                pos += size;
            }
            if (mode === "cfb") {
                const key = cipher(cfbFeedback);
                cfbFeedback.copyWithin(0, size);
                for (let i = 0; i < size; i++) {
                    out[offset + i] = block[i] ^ key[i];
                    cfbFeedback[blockSize - size + i] = encrypt ? out[offset + i] : block[i];
                }
            }
            else {
                out.set(processBlock(block), offset);
            }
            if (used)
                pending.copyWithin(0, size, size + used);
        }
        pending.set(input.subarray(pos), used);
        used += input.length - pos;
        return out;
    };
    return {
        /**
         * 转换一段连续输入；不足一个分组（或反馈单位）的尾部会暂存供下次调用拼接。
         * @param input 本次输入的明文字节或密文字节。
         * @returns 已形成的完整分组对应的转换结果。
         */
        transformBlock(input: Uint8Array): Uint8Array {
            return update(input, false);
        },
        /**
         * 处理最后一段输入，并按模式完成填充、去除填充、最终分组或 CTS 收尾。
         * @param input 转换结束时补充的尾随字节。
         * @returns 收尾阶段产生的转换结果。
         * @throws {Error} 数据长度不合法或解密填充无效时抛出。
         */
        transformFinalBlock(input: Uint8Array): Uint8Array {
            const prefix = update(input, true);
            const tail = pending.subarray(0, used);
            used = 0;
            try {
                if (streamMode)
                    return prefix;
                let last: Uint8Array;
                if (mode === "cts") {
                    last = finishCts(tail);
                    cbcPrevious = iv.slice();
                }
                else if (encrypt) {
                    const padded = addPadding(tail);
                    if (!padded.length)
                        return prefix;
                    last = processBlock(padded);
                }
                else {
                    if (!tail.length)
                        return prefix;
                    if (tail.length !== blockSize)
                        throw new Error("数据长度不是块大小的整数倍。");
                    last = removePadding(processBlock(tail));
                }
                if (!prefix.length)
                    return last;
                if (!last.length)
                    return prefix;
                return concatChunks([prefix, last], prefix.length + last.length);
            }
            finally {
                pending.fill(0);
            }
        }
    };
}
