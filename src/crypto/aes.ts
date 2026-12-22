import SymmetricAlgorithm, { randomBytes } from "./symmetric-algorithm.js";
/**
 * 在 AES 的有限域 GF(2^8) 中按不可约多项式 x^8+x^4+x^3+x+1 做乘法。
 * @param a 第一个域元素（0 到 255）。
 * @param b 第二个域元素（0 到 255）。
 * @returns 两元素在 GF(2^8) 中的乘积。
 */
function gfMul(a: number, b: number): number {
    let p = 0;
    for (let i = 0; i < 8; i++) {
        if (b & 1)
            p ^= a;
        const hi = a & 0x80;
        a = (a << 1) & 0xFF;
        if (hi)
            a ^= 0x1B;
        b >>= 1;
    }
    return p & 0xFF;
}
/**
 * 计算 AES 有限域 GF(2^8) 中非零元素的乘法逆元。
 * @param a 待求逆的字节值。
 * @returns 对应的乘法逆元；0 的逆元按 AES 约定返回 0。
 */
function gfInv(a: number): number {
    if (a === 0)
        return 0;
    let result = 1;
    let base = a;
    let exponent = 254;
    while (exponent > 0) {
        if (exponent & 1)
            result = gfMul(result, base);
        base = gfMul(base, base);
        exponent >>= 1;
    }
    return result;
}
/**
 * 将 8 位无符号整数循环左移。
 * @param value 待移位的 8 位数值。
 * @param shift 循环左移位数。
 * @returns 循环左移后的 8 位结果。
 */
function rotl8(value: number, shift: number): number {
    return ((value << shift) | (value >>> (8 - shift))) & 0xFF;
}
const SBOX = new Uint8Array(256);
const INV_SBOX = new Uint8Array(256);
for (let x = 0; x < 256; x++) {
    const inv = gfInv(x);
    const s = (inv ^ rotl8(inv, 1) ^ rotl8(inv, 2) ^ rotl8(inv, 3) ^ rotl8(inv, 4) ^ 0x63) & 0xFF;
    SBOX[x] = s;
    INV_SBOX[s] = x;
}
/**
 * 在 GF(2^8) 中计算元素乘以 x（二进制 0x02），必要时按 AES 模多项式约减。
 * @param value 待乘以 x 的字节值。
 * @returns 约减后的 8 位结果。
 */
function xtime(value: number): number {
    return ((value << 1) ^ ((value & 0x80) ? 0x1B : 0)) & 0xFF;
}
/**
 * 对 32 位字的四个字节分别应用 AES S 盒。
 * @param word 待代换的 32 位字。
 * @returns 字节代换后的 32 位字。
 */
function subWord(word: number): number {
    return ((SBOX[(word >>> 24) & 0xFF] << 24) |
        (SBOX[(word >>> 16) & 0xFF] << 16) |
        (SBOX[(word >>> 8) & 0xFF] << 8) |
        SBOX[word & 0xFF]) >>> 0;
}
/**
 * 将 32 位字按字节循环左移一位。
 * @param word 待旋转的 32 位字。
 * @returns 循环左移一个字节后的 32 位字。
 */
function rotWord(word: number): number {
    return ((word << 8) | (word >>> 24)) >>> 0;
}
/**
 * 按 AES 密钥扩展算法由 16、24 或 32 字节密钥生成轮密钥。
 * @param key AES 原始密钥字节。
 * @returns 轮密钥字数组与对应的轮数（10、12 或 14）。
 */
function expandKey(key: Uint8Array): {
    /** 按轮次顺序展开的 32 位轮密钥字。 */
    words: Uint32Array;  
    /** 加密轮数，由密钥长度决定为 10、12 或 14。 */
    rounds: number;
} {
    const nk = key.length / 4;
    const rounds = nk + 6;
    const words = new Uint32Array(4 * (rounds + 1));
    for (let i = 0; i < nk; i++) {
        words[i] = ((key[4 * i] << 24) | (key[4 * i + 1] << 16) | (key[4 * i + 2] << 8) | key[4 * i + 3]) >>> 0;
    }
    let rcon = 1;
    for (let i = nk; i < words.length; i++) {
        let temp = words[i - 1];
        if (i % nk === 0) {
            temp = (subWord(rotWord(temp)) ^ (rcon << 24)) >>> 0;
            rcon = xtime(rcon);
        }
        else if (nk > 6 && i % nk === 4) {
            temp = subWord(temp);
        }
        words[i] = (words[i - nk] ^ temp) >>> 0;
    }
    return {
        /** 按轮次顺序展开的 32 位轮密钥字。 */
        words,
        /** 加密轮数，由密钥长度决定为 10、12 或 14。 */
        rounds
    };
}
/**
 * 将指定轮次的轮密钥逐字节异或到 AES 状态中。
 * @param state 16 字节 AES 状态（按列主序存放）。
 * @param words 扩展后的轮密钥字数组。
 * @param round 要使用的轮次下标。
 */
function addRoundKey(state: Uint8Array, words: Uint32Array, round: number): void {
    for (let col = 0; col < 4; col++) {
        const key = words[round * 4 + col];
        state[4 * col] ^= (key >>> 24) & 0xFF;
        state[4 * col + 1] ^= (key >>> 16) & 0xFF;
        state[4 * col + 2] ^= (key >>> 8) & 0xFF;
        state[4 * col + 3] ^= key & 0xFF;
    }
}
/**
 * 对 AES 状态的全部 16 个字节应用 S 盒非线性代换。
 * @param state 将被就地更新的 16 字节状态。
 */
function subBytes(state: Uint8Array): void {
    for (let i = 0; i < 16; i++)
        state[i] = SBOX[state[i]];
}
/**
 * 对 AES 状态的全部 16 个字节应用逆 S 盒代换。
 * @param state 将被就地更新的 16 字节状态。
 */
function invSubBytes(state: Uint8Array): void {
    for (let i = 0; i < 16; i++)
        state[i] = INV_SBOX[state[i]];
}
/**
 * 对 AES 状态执行正向行移位变换。
 * @param state 将被就地更新的 16 字节状态。
 */
function shiftRows(state: Uint8Array): void {
    const copy = state.slice();
    for (let row = 1; row < 4; row++) {
        for (let col = 0; col < 4; col++) {
            state[4 * col + row] = copy[4 * ((col + row) % 4) + row];
        }
    }
}
/**
 * 对 AES 状态执行逆向行移位变换。
 * @param state 将被就地更新的 16 字节状态。
 */
function invShiftRows(state: Uint8Array): void {
    const copy = state.slice();
    for (let row = 1; row < 4; row++) {
        for (let col = 0; col < 4; col++) {
            state[4 * col + row] = copy[4 * ((col - row + 4) % 4) + row];
        }
    }
}
/**
 * 对 AES 状态的每一列执行正向列混合变换。
 * @param state 将被就地更新的 16 字节状态。
 */
function mixColumns(state: Uint8Array): void {
    for (let col = 0; col < 4; col++) {
        const i = 4 * col;
        const a0 = state[i], a1 = state[i + 1], a2 = state[i + 2], a3 = state[i + 3];
        state[i] = xtime(a0) ^ xtime(a1) ^ a1 ^ a2 ^ a3;
        state[i + 1] = a0 ^ xtime(a1) ^ xtime(a2) ^ a2 ^ a3;
        state[i + 2] = a0 ^ a1 ^ xtime(a2) ^ xtime(a3) ^ a3;
        state[i + 3] = xtime(a0) ^ a0 ^ a1 ^ a2 ^ xtime(a3);
    }
}
/**
 * 对 AES 状态的每一列执行逆向列混合变换。
 * @param state 将被就地更新的 16 字节状态。
 */
function invMixColumns(state: Uint8Array): void {
    for (let col = 0; col < 4; col++) {
        const i = 4 * col;
        const a0 = state[i], a1 = state[i + 1], a2 = state[i + 2], a3 = state[i + 3];
        state[i] = gfMul(a0, 14) ^ gfMul(a1, 11) ^ gfMul(a2, 13) ^ gfMul(a3, 9);
        state[i + 1] = gfMul(a0, 9) ^ gfMul(a1, 14) ^ gfMul(a2, 11) ^ gfMul(a3, 13);
        state[i + 2] = gfMul(a0, 13) ^ gfMul(a1, 9) ^ gfMul(a2, 14) ^ gfMul(a3, 11);
        state[i + 3] = gfMul(a0, 11) ^ gfMul(a1, 13) ^ gfMul(a2, 9) ^ gfMul(a3, 14);
    }
}
/**
 * 使用扩展轮密钥加密单个 16 字节 AES 数据块。
 * @param block 16 字节明文块。
 * @param words 扩展后的轮密钥字数组。
 * @param rounds 加密轮数。
 * @returns 新的 16 字节密文块。
 */
function encryptBlock(block: Uint8Array, words: Uint32Array, rounds: number): Uint8Array {
    const state = new Uint8Array(block);
    addRoundKey(state, words, 0);
    for (let round = 1; round < rounds; round++) {
        subBytes(state);
        shiftRows(state);
        mixColumns(state);
        addRoundKey(state, words, round);
    }
    subBytes(state);
    shiftRows(state);
    addRoundKey(state, words, rounds);
    return state;
}
/**
 * 使用扩展轮密钥解密单个 16 字节 AES 数据块。
 * @param block 16 字节密文块。
 * @param words 扩展后的轮密钥字数组。
 * @param rounds 加密轮数。
 * @returns 新的 16 字节明文块。
 */
function decryptBlock(block: Uint8Array, words: Uint32Array, rounds: number): Uint8Array {
    const state = new Uint8Array(block);
    addRoundKey(state, words, rounds);
    for (let round = rounds - 1; round > 0; round--) {
        invShiftRows(state);
        invSubBytes(state);
        addRoundKey(state, words, round);
        invMixColumns(state);
    }
    invShiftRows(state);
    invSubBytes(state);
    addRoundKey(state, words, 0);
    return state;
}
/**
 * AES 扩展密钥（供 AEAD 等原生扩展复用）。
 */
export interface AesKeySchedule {
    /** 按轮次顺序展开、长度为 `4 × (rounds + 1)` 的 32 位轮密钥字。 */
    readonly words: Uint32Array;
    /** 加密轮数：128 位密钥为 10 轮，192 位为 12 轮，256 位为 14 轮。 */
    readonly rounds: number;
}
/**
 * 校验 AES 密钥长度，并按 AES 密钥扩展算法生成轮密钥。
 * @param key 16 字节（AES-128）、24 字节（AES-192）或 32 字节（AES-256）密钥。
 * @returns 可供块加解密及 AEAD 实现复用的扩展密钥。
 * @throws {RangeError} 密钥长度不是 16、24 或 32 字节时抛出。
 */
export function createAesKeySchedule(key: Uint8Array): AesKeySchedule {
    if (!(key instanceof Uint8Array) || (key.length !== 16 && key.length !== 24 && key.length !== 32)) {
        throw new RangeError("AES 密钥长度必须为 16、24 或 32 字节。");
    }
    return expandKey(key);
}
/**
 * 将原始密钥或已有扩展密钥统一解析为已校验的 AES 扩展密钥。
 * @param keyOrSchedule AES 原始密钥或已扩展的轮密钥结构。
 * @returns 可直接用于 AES 块运算的扩展密钥。
 * @throws {RangeError} 原始密钥长度无效时抛出。
 * @throws {TypeError} 扩展密钥结构、轮数或字数组长度无效时抛出。
 */
function resolveAesKeySchedule(keyOrSchedule: Uint8Array | AesKeySchedule): AesKeySchedule {
    if (keyOrSchedule instanceof Uint8Array) {
        return createAesKeySchedule(keyOrSchedule);
    }
    if (!keyOrSchedule || !(keyOrSchedule.words instanceof Uint32Array) ||
        (keyOrSchedule.rounds !== 10 && keyOrSchedule.rounds !== 12 && keyOrSchedule.rounds !== 14) ||
        keyOrSchedule.words.length !== 4 * (keyOrSchedule.rounds + 1)) {
        throw new TypeError("无效的 AES 扩展密钥。");
    }
    return keyOrSchedule;
}
/**
 * 加密单个 16 字节 AES 块，不修改传入的块。
 * @param block 16 字节明文块。
 * @param keyOrSchedule 16、24 或 32 字节原始密钥，或已扩展的 AES 轮密钥。
 * @returns 新的 16 字节密文块。
 * @throws {RangeError} 数据块不是 16 字节或密钥长度无效时抛出。
 * @throws {TypeError} 扩展密钥结构无效时抛出。
 */
export function encryptAesBlock(block: Uint8Array, keyOrSchedule: Uint8Array | AesKeySchedule): Uint8Array {
    if (!(block instanceof Uint8Array) || block.length !== 16) {
        throw new RangeError("AES 块长度必须为 16 字节。");
    }
    const schedule = resolveAesKeySchedule(keyOrSchedule);
    return encryptBlock(block, schedule.words, schedule.rounds);
}
/**
 * 解密单个 16 字节 AES 块，不修改传入的块。
 * @param block 16 字节密文块。
 * @param keyOrSchedule 16、24 或 32 字节原始密钥，或已扩展的 AES 轮密钥。
 * @returns 新的 16 字节明文块。
 * @throws {RangeError} 数据块不是 16 字节或密钥长度无效时抛出。
 * @throws {TypeError} 扩展密钥结构无效时抛出。
 */
export function decryptAesBlock(block: Uint8Array, keyOrSchedule: Uint8Array | AesKeySchedule): Uint8Array {
    if (!(block instanceof Uint8Array) || block.length !== 16) {
        throw new RangeError("AES 块长度必须为 16 字节。");
    }
    const schedule = resolveAesKeySchedule(keyOrSchedule);
    return decryptBlock(block, schedule.words, schedule.rounds);
}
/**
 * 高级加密标准（AES/Rijndael，块大小 128 位；支持 128/192/256 位密钥）。
 */
export default class Aes extends SymmetricAlgorithm {
    /**
     * 创建使用默认配置的新 AES 实例（对应 .NET 的 `Aes.Create()`）。
     * @returns 新的 AES 算法实例。
     */
    public static create(): Aes {
        return new Aes();
    }
    /**
     * 初始化 AES 实例，块大小为 128 位、默认密钥长度为 256 位，并生成随机密钥与 IV。
     */
    public constructor() {
        super(16, 32);
    }
    /**
     * 获取当前 AES 密钥长度（以位为单位）。
     * @returns 当前密钥的位数，为 128、192 或 256。
     */
    public override get keySize(): number {
        return this._key.length * 8;
    }
    /**
     * 设置 AES 密钥长度，并生成对应长度的新随机密钥。
     * @param value 密钥长度，仅支持 128、192 或 256 位。
     * @throws {RangeError} 密钥长度不是受支持值时抛出。
     */
    public set keySize(value: number) {
        if (value !== 128 && value !== 192 && value !== 256) {
            throw new RangeError("AES 密钥大小必须为 128、192 或 256 位。");
        }
        this._key = randomBytes(value / 8);
    }
    /**
     * 校验 AES 密钥长度是否为 16、24 或 32 字节。
     * @param key 待校验的密钥字节。
     * @throws {RangeError} 密钥长度无效时抛出。
     */
    protected override validateKey(key: Uint8Array): void {
        if (key.length !== 16 && key.length !== 24 && key.length !== 32) {
            throw new RangeError("AES 密钥长度必须为 16、24 或 32 字节。");
        }
    }
    /**
     * 创建对单个完整 16 字节数据块执行 AES 加解密的函数。
     * @param encrypt 为 true 时执行加密轮变换，为 false 时执行逆向轮变换。
     * @returns 接收 16 字节数据块并返回转换结果的函数。
     * @throws {RangeError} 当前密钥或传入块长度无效时抛出。
     */
    public override createCipher(encrypt: boolean): (/** 一个完整的 AES 分组。 */ block: Uint8Array) => Uint8Array {
        this.validateKey(this._key);
        const { words, rounds } = expandKey(this._key);
        return /** 复用已展开的 AES 子密钥处理单个分组。 @param block 16 字节输入分组。 @returns 与输入等长的密文或明文分组。 */ (block: Uint8Array): Uint8Array => {
            if (block.length !== 16)
                throw new RangeError("AES 块长度必须为 16 字节。");
            return encrypt ? encryptBlock(block, words, rounds) : decryptBlock(block, words, rounds);
        };
    }
}
