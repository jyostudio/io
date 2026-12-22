import SymmetricAlgorithm, { randomBytes } from "./symmetric-algorithm.js";
// Rijndael 与 AES 使用同一个 GF(2^8) 不可约多项式 x^8 + x^4 + x^3 + x + 1（0x11B）。
// 这里复用相同的有限域运算与 S 盒构造，并将轮函数推广到 Nb=4/6/8。
/**
 * 在 Rijndael 使用的 GF(2^8) 有限域中按不可约多项式 0x11B 做乘法。
 * @param a 第一个域元素（0 到 255）。
 * @param b 第二个域元素（0 到 255）。
 * @returns 两元素在 GF(2^8) 中的乘积。
 */
function gfMul(a: number, b: number): number {
    let product = 0;
    for (let i = 0; i < 8; i++) {
        if (b & 1)
            product ^= a;
        const high = a & 0x80;
        a = (a << 1) & 0xff;
        if (high)
            a ^= 0x1b;
        b >>= 1;
    }
    return product & 0xff;
}
/**
 * 计算 GF(2^8) 中非零字节的乘法逆元。
 * @param a 待求逆的字节值。
 * @returns 对应逆元；0 按 S 盒构造约定返回 0。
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
    return ((value << shift) | (value >>> (8 - shift))) & 0xff;
}
const SBOX = new Uint8Array(256);
const INV_SBOX = new Uint8Array(256);
for (let x = 0; x < 256; x++) {
    const inv = gfInv(x);
    const s = (inv ^ rotl8(inv, 1) ^ rotl8(inv, 2) ^ rotl8(inv, 3) ^ rotl8(inv, 4) ^ 0x63) & 0xff;
    SBOX[x] = s;
    INV_SBOX[s] = x;
}
/**
 * 在 GF(2^8) 中计算元素乘以 x（0x02），必要时按 0x11B 约减。
 * @param value 待乘的字节值。
 * @returns 约减后的 8 位结果。
 */
function xtime(value: number): number {
    return ((value << 1) ^ ((value & 0x80) ? 0x1b : 0)) & 0xff;
}
/**
 * 对 32 位字的四个字节分别应用 Rijndael S 盒。
 * @param word 待代换的 32 位字。
 * @returns 代换后的 32 位字。
 */
function subWord(word: number): number {
    return ((SBOX[(word >>> 24) & 0xff] << 24) |
        (SBOX[(word >>> 16) & 0xff] << 16) |
        (SBOX[(word >>> 8) & 0xff] << 8) |
        SBOX[word & 0xff]) >>> 0;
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
 * Rijndael 展开后的轮密钥结构。
 */
interface RijndaelKeySchedule {
    /**
     * 按轮次排列的 32 位轮密钥字数组。
     */
    readonly words: Uint32Array;
    /**
     * 按分组列数 Nb 与密钥列数 Nk 计算出的轮数。
     */
    readonly rounds: number;
}
/**
 * 通用 Rijndael 密钥扩展：Nb 为状态列数（4/6/8），Nk 为密钥列数（4/6/8），
 * 轮数 Nr = max(Nb, Nk) + 6，共生成 Nb * (Nr + 1) 个字。
 * @param key 16、24 或 32 字节密钥。
 * @param nb 当前分组状态的列数（4、6 或 8）。
 * @returns 与当前分组宽度匹配的扩展轮密钥。
 */
function expandKey(key: Uint8Array, nb: number): RijndaelKeySchedule {
    const nk = key.length / 4;
    const rounds = Math.max(nb, nk) + 6;
    const totalWords = nb * (rounds + 1);
    const words = new Uint32Array(totalWords);
    for (let i = 0; i < nk; i++) {
        words[i] = ((key[4 * i] << 24) |
            (key[4 * i + 1] << 16) |
            (key[4 * i + 2] << 8) |
            key[4 * i + 3]) >>> 0;
    }
    let rcon = 1;
    for (let i = nk; i < totalWords; i++) {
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
        /** 按轮次排列的 32 位轮密钥字数组。 */
        words,
        /** 按分组列数 Nb 与密钥列数 Nk 计算出的轮数。 */
        rounds
    };
}
/**
 * 将指定轮次的轮密钥逐字节异或到 Rijndael 状态中。
 * @param state 按列主序存放的当前状态。
 * @param schedule 扩展后的轮密钥。
 * @param round 要使用的轮次下标。
 */
function addRoundKey(state: Uint8Array, schedule: RijndaelKeySchedule, round: number): void {
    const nb = state.length / 4;
    for (let col = 0; col < nb; col++) {
        const key = schedule.words[round * nb + col];
        state[4 * col] ^= (key >>> 24) & 0xff;
        state[4 * col + 1] ^= (key >>> 16) & 0xff;
        state[4 * col + 2] ^= (key >>> 8) & 0xff;
        state[4 * col + 3] ^= key & 0xff;
    }
}
/**
 * 对状态中所有字节应用 Rijndael S 盒代换。
 * @param state 将被就地更新的状态数组。
 */
function subBytes(state: Uint8Array): void {
    for (let i = 0; i < state.length; i++)
        state[i] = SBOX[state[i]];
}
/**
 * 对状态中所有字节应用 Rijndael 逆 S 盒代换。
 * @param state 将被就地更新的状态数组。
 */
function invSubBytes(state: Uint8Array): void {
    for (let i = 0; i < state.length; i++)
        state[i] = INV_SBOX[state[i]];
}
/**
 * Rijndael ShiftRows 偏移：Nb=4/6 时为 [0,1,2,3]，Nb=8 时为 [0,1,3,4]。
 * @param state 将被就地更新的状态数组。
 * @param inverse 为 true 时执行逆向行移位，为 false 时执行正向行移位。
 */
function shiftRows(state: Uint8Array, inverse: boolean): void {
    const nb = state.length / 4;
    const shifts = nb === 8 ? [0, 1, 3, 4] : [0, 1, 2, 3];
    const copy = state.slice();
    for (let row = 1; row < 4; row++) {
        const shift = shifts[row];
        for (let col = 0; col < nb; col++) {
            const sourceCol = inverse ? (col - shift + nb) % nb : (col + shift) % nb;
            state[4 * col + row] = copy[4 * sourceCol + row];
        }
    }
}
/**
 * 对 Rijndael 状态的每一列执行正向列混合变换。
 * @param state 将被就地更新的状态数组。
 */
function mixColumns(state: Uint8Array): void {
    const nb = state.length / 4;
    for (let col = 0; col < nb; col++) {
        const i = 4 * col;
        const a0 = state[i], a1 = state[i + 1], a2 = state[i + 2], a3 = state[i + 3];
        state[i] = xtime(a0) ^ xtime(a1) ^ a1 ^ a2 ^ a3;
        state[i + 1] = a0 ^ xtime(a1) ^ xtime(a2) ^ a2 ^ a3;
        state[i + 2] = a0 ^ a1 ^ xtime(a2) ^ xtime(a3) ^ a3;
        state[i + 3] = xtime(a0) ^ a0 ^ a1 ^ a2 ^ xtime(a3);
    }
}
/**
 * 对 Rijndael 状态的每一列执行逆向列混合变换。
 * @param state 将被就地更新的状态数组。
 */
function invMixColumns(state: Uint8Array): void {
    const nb = state.length / 4;
    for (let col = 0; col < nb; col++) {
        const i = 4 * col;
        const a0 = state[i], a1 = state[i + 1], a2 = state[i + 2], a3 = state[i + 3];
        state[i] = gfMul(a0, 14) ^ gfMul(a1, 11) ^ gfMul(a2, 13) ^ gfMul(a3, 9);
        state[i + 1] = gfMul(a0, 9) ^ gfMul(a1, 14) ^ gfMul(a2, 11) ^ gfMul(a3, 13);
        state[i + 2] = gfMul(a0, 13) ^ gfMul(a1, 9) ^ gfMul(a2, 14) ^ gfMul(a3, 11);
        state[i + 3] = gfMul(a0, 11) ^ gfMul(a1, 13) ^ gfMul(a2, 9) ^ gfMul(a3, 14);
    }
}
/**
 * 使用指定轮密钥加密单个 Rijndael 数据块。
 * @param block 与当前块大小等长的明文块。
 * @param schedule 扩展轮密钥。
 * @returns 新的密文块。
 */
function encryptBlock(block: Uint8Array, schedule: RijndaelKeySchedule): Uint8Array {
    const state = new Uint8Array(block);
    addRoundKey(state, schedule, 0);
    for (let round = 1; round < schedule.rounds; round++) {
        subBytes(state);
        shiftRows(state, false);
        mixColumns(state);
        addRoundKey(state, schedule, round);
    }
    subBytes(state);
    shiftRows(state, false);
    addRoundKey(state, schedule, schedule.rounds);
    return state;
}
/**
 * 使用指定轮密钥解密单个 Rijndael 数据块。
 * @param block 与当前块大小等长的密文块。
 * @param schedule 扩展轮密钥。
 * @returns 新的明文块。
 */
function decryptBlock(block: Uint8Array, schedule: RijndaelKeySchedule): Uint8Array {
    const state = new Uint8Array(block);
    addRoundKey(state, schedule, schedule.rounds);
    for (let round = schedule.rounds - 1; round > 0; round--) {
        shiftRows(state, true);
        invSubBytes(state);
        addRoundKey(state, schedule, round);
        invMixColumns(state);
    }
    shiftRows(state, true);
    invSubBytes(state);
    addRoundKey(state, schedule, 0);
    return state;
}
/**
 * 通用 Rijndael 块密码（对应 .NET Rijndael 语义）。
 *
 * 与固定 128 位块的 AES 不同，Rijndael 支持块大小 128/192/256 位，密钥大小
 * 128/192/256 位，Nb（列数）= 4/6/8，Nk = 4/6/8。默认块大小 128 位、密钥 256 位。
 * 128 位块、128/192/256 位密钥时与 AES 完全一致；192/256 位块使用推广的
 * ShiftRows 偏移与密钥扩展，不能由 Node.js 的 aes-*-ecb 直接验证。
 *
 * 修改 `blockSize` 会同时生成对应长度的新随机 IV，以保证 `iv` 始终合法。
 */
export class Rijndael extends SymmetricAlgorithm {
    /**
     * 当前 Rijndael 分组大小（字节），支持 16、24 或 32 字节。
     */
    private _rijndaelBlockBytes = 16;
    /**
     * 创建使用默认配置的新 Rijndael 实例（默认 128 位分组、256 位密钥）。
     * @returns 新的 Rijndael 算法实例。
     */
    public static create(): Rijndael {
        return new Rijndael();
    }
    /**
     * 初始化 Rijndael 实例，默认分组 128 位、密钥 256 位，并生成随机密钥与 IV。
     */
    public constructor() {
        super(16, 32);
    }
    /**
     * 获取或设置块大小（128/192/256 位）。
     * @returns 当前分组的位数，为 128、192 或 256。
     */
    public override get blockSize(): number {
        return this._rijndaelBlockBytes * 8;
    }
    /**
     * 设置 Rijndael 分组大小（128、192 或 256 位）；改变分组大小时重新生成匹配长度的 IV。
     * @param value 新的分组大小（位）。
     * @throws {RangeError} 分组大小不是 128、192 或 256 位时抛出。
     */
    public set blockSize(value: number) {
        if (value !== 128 && value !== 192 && value !== 256) {
            throw new RangeError("Rijndael 块大小必须为 128、192 或 256 位。");
        }
        const bytes = value / 8;
        if (bytes !== this._rijndaelBlockBytes) {
            this._rijndaelBlockBytes = bytes;
            this._iv = randomBytes(bytes);
        }
    }
    /**
     * 获取或设置初始化向量；长度必须与当前块大小一致。
     * @returns 与当前分组等长的初始化向量副本。
     */
    public override get iv(): Uint8Array {
        return this._iv.slice();
    }
    /**
     * 设置初始化向量（IV）；长度必须等于当前 Rijndael 分组字节数，并保存独立副本。
     * @param value 新的 IV 字节数组。
     * @throws {RangeError} 传入值不是 `Uint8Array` 或长度不匹配时抛出。
     */
    public override set iv(value: Uint8Array) {
        if (!(value instanceof Uint8Array) || value.length !== this._rijndaelBlockBytes) {
            throw new RangeError(`“iv”长度必须为 ${this._rijndaelBlockBytes} 字节。`);
        }
        this._iv = new Uint8Array(value);
    }
    /**
     * 获取或设置密钥大小（128/192/256 位）；修改时生成新的随机密钥。
     * @returns 当前密钥的位数，不包含初始化向量。
     */
    public override get keySize(): number {
        return this._key.length * 8;
    }
    /**
     * 设置 Rijndael 密钥大小（128、192 或 256 位），并生成对应长度的新随机密钥。
     * @param value 密钥长度（位）。
     * @throws {RangeError} 密钥大小不受支持时抛出。
     */
    public set keySize(value: number) {
        if (value !== 128 && value !== 192 && value !== 256) {
            throw new RangeError("Rijndael 密钥大小必须为 128、192 或 256 位。");
        }
        this._key = randomBytes(value / 8);
    }
    /**
     * 按当前分组大小生成并替换新的随机初始化向量（IV）。
     */
    public override generateIV(): void {
        this._iv = randomBytes(this._rijndaelBlockBytes);
    }
    /**
     * 校验 Rijndael 密钥长度是否为 16、24 或 32 字节。
     * @param key 待校验的密钥字节。
     * @throws {RangeError} 密钥长度无效时抛出。
     */
    protected override validateKey(key: Uint8Array): void {
        if (key.length !== 16 && key.length !== 24 && key.length !== 32) {
            throw new RangeError("Rijndael 密钥长度必须为 16、24 或 32 字节。");
        }
    }
    /**
     * 创建作用于单个完整 Rijndael 分组的加解密函数。
     * @param encrypt 为 true 时加密，为 false 时解密。
     * @returns 接收当前分组长度数据块并返回转换结果的函数。
     * @throws {RangeError} 当前密钥或传入数据块长度无效时抛出。
     */
    public override createCipher(encrypt: boolean): (/** 一个完整的 Rijndael 分组。 */ block: Uint8Array) => Uint8Array {
        this.validateKey(this._key);
        const blockBytes = this._rijndaelBlockBytes;
        const schedule = expandKey(this._key, blockBytes / 4);
        return /** 复用已展开的 Rijndael 子密钥处理单个分组。 @param block 与当前分组等长的输入分组。 @returns 与输入等长的密文或明文分组。 */ (block: Uint8Array): Uint8Array => {
            if (!(block instanceof Uint8Array) || block.length !== blockBytes) {
                throw new RangeError(`Rijndael 块长度必须为 ${blockBytes} 字节。`);
            }
            return encrypt ? encryptBlock(block, schedule) : decryptBlock(block, schedule);
        };
    }
}
export default Rijndael;
