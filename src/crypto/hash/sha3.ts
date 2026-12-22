import { assertByteArray, HashAlgorithm } from "./hash-algorithm.js";
const MASK_64 = (1n << 64n) - 1n;
// Keccak-f[1600] 的 24 轮常量（FIPS 202）。
const ROUND_CONSTANTS: readonly bigint[] = [
    0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
    0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
    0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
    0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
    0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
    0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n
];
// r[x][y] 旋转偏移表；lane 索引按 x + 5 * y 排列。
const ROTATION_OFFSETS: readonly (readonly number[])[] = [
    [0, 36, 3, 41, 18],
    [1, 44, 10, 45, 2],
    [62, 6, 43, 15, 61],
    [28, 55, 25, 21, 56],
    [27, 20, 39, 8, 14]
];
/**
 * 将 64 位无符号整数循环左移指定位数。
 * @param value 待移位的 64 位整数。
 * @param shift 循环左移位数。
 * @returns 循环左移后的 64 位结果。
 */
function rotl64(value: bigint, shift: number): bigint {
    if (shift === 0)
        return value & MASK_64;
    const s = BigInt(shift);
    return ((value << s) | (value >> (64n - s))) & MASK_64;
}
/**
 * Keccak-f[1600] 置换，原位更新 25 个 64 位 lane。
 * @param state 长度为 25 的 lane 状态数组，将被原位更新。
 */
function keccakF1600(state: bigint[]): void {
    const c = new Array<bigint>(5);
    const d = new Array<bigint>(5);
    const b = new Array<bigint>(25);
    for (let round = 0; round < 24; round++) {
        // θ：计算各列的奇偶校验值，并混入相邻列的信息。
        for (let x = 0; x < 5; x++) {
            c[x] = state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20];
        }
        for (let x = 0; x < 5; x++) {
            d[x] = c[(x + 4) % 5] ^ rotl64(c[(x + 1) % 5], 1);
        }
        for (let y = 0; y < 5; y++) {
            for (let x = 0; x < 5; x++) {
                state[x + 5 * y] = (state[x + 5 * y] ^ d[x]) & MASK_64;
            }
        }
        // ρ 和 π：循环移位各个字，并按置换规则调整位置。
        for (let x = 0; x < 5; x++) {
            for (let y = 0; y < 5; y++) {
                b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl64(state[x + 5 * y], ROTATION_OFFSETS[x][y]);
            }
        }
        // χ：将同一行内相邻两个字的非线性组合异或到当前字。
        for (let y = 0; y < 5; y++) {
            for (let x = 0; x < 5; x++) {
                const index = x + 5 * y;
                const next1 = b[((x + 1) % 5) + 5 * y];
                const next2 = b[((x + 2) % 5) + 5 * y];
                state[index] = (b[index] ^ ((~next1) & next2)) & MASK_64;
            }
        }
        // ι：在首个字中异或本轮常量。
        state[0] = (state[0] ^ ROUND_CONSTANTS[round]) & MASK_64;
    }
}
/**
 * Keccak 海绵结构：rate 以字节计，domainSuffix 为 SHA-3（0x06）或 SHAKE（0x1F）域分隔字节，
 * 末尾的 pad10*1 位（0x80）始终位于 rate 的最后一个字节。
 */
class KeccakSponge {
    /**
     * 由 25 个 64 位 lane 组成的 Keccak 内部状态。
     */
    private readonly state: bigint[] = new Array<bigint>(25).fill(0n);
    /**
     * 海绵吸收与挤出阶段的速率（字节）。
     */
    private readonly rateBytes: number;
    /**
     * 速率区包含的 64 位 lane 数量。
     */
    private readonly rateLanes: number;
    /**
     * 域分隔字节：SHA-3 为 0x06，SHAKE 为 0x1F。
     */
    private readonly domainSuffix: number;
    /**
     * 暂存尚未异或到状态中的速率块数据。
     */
    private readonly buffer: Uint8Array;
    /**
     * 速率缓冲区中当前有效字节数。
     */
    private bufferLength = 0;
    /**
     * 挤出阶段已从当前速率区输出的字节偏移量。
     */
    private squeezeOffset = 0;
    /**
     * 是否已经完成填充并进入不可再吸收输入的挤出阶段。
     */
    private squeezing = false;
    /**
     * 创建具有指定速率和域分隔符的 Keccak 海绵。
     * @param rateBytes 速率字节数（每块吸收长度）。
     * @param domainSuffix 填充前异或的域分隔字节。
     */
    public constructor(rateBytes: number, domainSuffix: number) {
        this.rateBytes = rateBytes;
        this.rateLanes = rateBytes / 8;
        this.domainSuffix = domainSuffix;
        this.buffer = new Uint8Array(rateBytes);
    }
    /**
     * 清空海绵状态与缓冲，退出挤出阶段以开始新消息。
     */
    public reset(): void {
        this.state.fill(0n);
        this.buffer.fill(0);
        this.bufferLength = 0;
        this.squeezeOffset = 0;
        this.squeezing = false;
    }
    /**
     * 向海绵吸收数据；不足一个速率块的尾部会缓存，满块时执行异或与 Keccak-f 置换。
     * @param data 待吸收的消息字节。
     * @throws {Error} 已经进入挤出阶段时抛出。
     */
    public append(data: Uint8Array): void {
        if (this.squeezing) {
            throw new Error("海绵已进入 squeeze 阶段，继续输入数据前请先调用 reset()。");
        }
        if (data.length === 0)
            return;
        let offset = 0;
        if (this.bufferLength > 0) {
            const take = Math.min(this.rateBytes - this.bufferLength, data.length);
            this.buffer.set(data.subarray(0, take), this.bufferLength);
            this.bufferLength += take;
            offset += take;
            if (this.bufferLength === this.rateBytes) {
                this.xorAndPermute(this.buffer);
                this.buffer.fill(0);
                this.bufferLength = 0;
            }
        }
        while (offset + this.rateBytes <= data.length) {
            this.xorAndPermute(data.subarray(offset, offset + this.rateBytes));
            offset += this.rateBytes;
        }
        if (offset < data.length) {
            this.buffer.set(data.subarray(offset), 0);
            this.bufferLength = data.length - offset;
        }
    }
    /**
     * 完成填充并切换到 squeeze 阶段；可被重复调用但只在第一次执行置换。
     */
    private finishAbsorb(): void {
        if (this.squeezing)
            return;
        this.buffer[this.bufferLength] ^= this.domainSuffix;
        this.buffer[this.rateBytes - 1] ^= 0x80;
        this.xorAndPermute(this.buffer);
        this.buffer.fill(0);
        this.bufferLength = 0;
        this.squeezeOffset = 0;
        this.squeezing = true;
    }
    /**
     * 完成域填充并进入挤出阶段，输出指定字节数的 XOF 字节流。
     * @param length 本次要挤出的字节数。
     * @returns 从当前挤出位置继续取得的字节数组。
     * @throws {RangeError} 长度不是非负整数时抛出。
     */
    public squeeze(length: number): Uint8Array {
        if (!Number.isInteger(length) || length < 0) {
            throw new RangeError("“length”必须是非负整数。");
        }
        this.finishAbsorb();
        const output = new Uint8Array(length);
        for (let i = 0; i < length; i++) {
            if (this.squeezeOffset >= this.rateBytes) {
                keccakF1600(this.state);
                this.squeezeOffset = 0;
            }
            const laneIndex = Math.floor(this.squeezeOffset / 8);
            const shift = BigInt((this.squeezeOffset % 8) * 8);
            output[i] = Number((this.state[laneIndex] >> shift) & 0xffn);
            this.squeezeOffset++;
        }
        return output;
    }
    /**
     * 将完整速率块按小端 lane 异或进海绵状态，然后执行 Keccak-f[1600] 置换。
     * @param block 长度为速率的完整输入块。
     */
    private xorAndPermute(block: Uint8Array): void {
        // Keccak 的字节序为小端：每个 8 字节块对应一个 lane。
        for (let lane = 0; lane < this.rateLanes; lane++) {
            const offset = lane * 8;
            let word = 0n;
            for (let i = 7; i >= 0; i--) {
                word = (word << 8n) | BigInt(block[offset + i]);
            }
            this.state[lane] ^= word;
        }
        keccakF1600(this.state);
    }
}
/**
 * SHA-3 固定长度摘要的共同实现（FIPS 202，域分隔 0x06）。
 */
abstract class Sha3Base extends HashAlgorithm {
    /**
     * 使用 SHA-3 域分隔字节的 Keccak 海绵实例。
     */
    private readonly sponge: KeccakSponge;
    /**
     * 当前 SHA-3 变体的速率（字节），同时作为增量分组大小。
     */
    private readonly rateBytes: number;
    /**
     * 固定摘要输出的字节数。
     */
    private readonly outputBytes: number;
    /**
     * 固定摘要输出的位数。
     */
    private readonly outputBits: number;
    /**
     * 初始化固定输出长度的 SHA-3 算法状态。
     * @param rateBytes 海绵速率（字节）。
     * @param outputBits 摘要输出位数。
     */
    protected constructor(rateBytes: number, outputBits: number) {
        super();
        this.rateBytes = rateBytes;
        this.outputBits = outputBits;
        this.outputBytes = outputBits / 8;
        this.sponge = new KeccakSponge(rateBytes, 0x06);
    }
    /**
     * 吸收率（rate）对应的字节块大小。
     * @returns 每次可吸收的完整分组字节数。
     */
    public override get blockSize(): number {
        return this.rateBytes;
    }
    /**
     * 获取 SHA-3 变体的固定摘要长度（位）。
     * @returns 当前变体的输出位数，即 `digest()` 结果长度的 8 倍。
     */
    public override get hashSize(): number {
        return this.outputBits;
    }
    /**
     * 将消息字节吸收进 SHA-3 海绵。
     * @param data 待加入当前消息的字节。
     * @returns 当前算法实例，以便链式调用。
     * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
     * @throws {Error} 摘要输出后未重置便继续追加时抛出。
     */
    public override append(data: Uint8Array): this {
        assertByteArray(data, "data");
        this.sponge.append(data);
        return this;
    }
    /**
     * 挤出固定长度的 SHA-3 摘要，并重置海绵以开始下一条消息。
     * @returns 当前消息的 SHA-3 摘要。
     */
    public override digest(): Uint8Array {
        const result = this.sponge.squeeze(this.outputBytes);
        this.sponge.reset();
        return result;
    }
    /**
     * 重置 Keccak 海绵状态，丢弃当前消息的吸收与挤出进度。
     */
    public override reset(): void {
        this.sponge.reset();
    }
}
/**
 * SHA3-256（FIPS 202），输出 256 位（32 字节）摘要，rate=136 字节。
 */
export class SHA3_256 extends Sha3Base {
    /**
     * 初始化 SHA3-256 实例（速率 136 字节，摘要 256 位）。
     */
    public constructor() {
        super(136, 256);
    }
}
/**
 * SHA3-384（FIPS 202），输出 384 位（48 字节）摘要，rate=104 字节。
 */
export class SHA3_384 extends Sha3Base {
    /**
     * 初始化 SHA3-384 实例（速率 104 字节，摘要 384 位）。
     */
    public constructor() {
        super(104, 384);
    }
}
/**
 * SHA3-512（FIPS 202），输出 512 位（64 字节）摘要，rate=72 字节。
 */
export class SHA3_512 extends Sha3Base {
    /**
     * 初始化 SHA3-512 实例（速率 72 字节，摘要 512 位）。
     */
    public constructor() {
        super(72, 512);
    }
}
/**
 * SHAKE 可扩展输出函数（XOF，FIPS 202）的共同实现。
 *
 * 用法：
 * - 增量吸收：`append` / `update` 可多次调用；之后调用 `squeeze(length)` 进入输出阶段并返回
 *   `length` 字节。重复调用 `squeeze` 会从同一输出流继续取字节（不是重新开始）。
 * - 一次性：`computeHash(data, outputLength)` 先重置、吸收整个 data、输出 `outputLength` 字节，
 *   最后再次重置实例。
 * - `squeeze` 之后不能再 `append`，需先 `reset()` 开始新消息。
 * - SHAKE 没有固定的 `hashSize` / `digest()`，因此直接提供 XOF 接口而不是继承 `HashAlgorithm`；
 *   `rate`（以及 `blockSize`）返回吸收率字节数（SHAKE128 为 168，SHAKE256 为 136）。
 */
abstract class ShakeBase {
    /**
     * 使用 SHAKE 域分隔字节的 Keccak 海绵实例。
     */
    private readonly sponge: KeccakSponge;
    /**
     * 当前 SHAKE 变体的吸收与挤出速率（字节）。
     */
    private readonly rateBytes: number;
    /**
     * 初始化可扩展输出函数（XOF）的共享状态。
     * @param rateBytes 海绵速率（字节）。
     */
    protected constructor(rateBytes: number) {
        this.rateBytes = rateBytes;
        this.sponge = new KeccakSponge(rateBytes, 0x1f);
    }
    /**
     * 吸收率字节数（SHAKE 的 rate，而非固定摘要块大小）。
     * @returns 每次可吸收的字节数，与 `rate` 相同。
     */
    public get blockSize(): number {
        return this.rateBytes;
    }
    /**
     * 吸收率字节数。
     * @returns 海绵结构每次吸收或挤出的最大字节数。
     */
    public get rate(): number {
        return this.rateBytes;
    }
    /**
     * 向海绵吸收数据；处于挤出阶段时会抛出错误，需先调用 `reset()`。
     * @param data 待吸收的消息字节。
     * @returns 当前 XOF 实例，以便链式调用。
     * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
     * @throws {Error} 已进入 squeeze 阶段时抛出。
     */
    public append(data: Uint8Array): this {
        assertByteArray(data, "data");
        this.sponge.append(data);
        return this;
    }
    /**
     * `append` 的别名，用于增量吸收消息字节。
     * @param data 待吸收的消息字节。
     * @returns 当前 XOF 实例，以便链式调用。
     */
    public update(data: Uint8Array): this {
        return this.append(data);
    }
    /**
     * 输出下一段 `length` 字节。首次调用会完成填充并进入 squeeze 阶段，
     * 后续调用延续同一输出流。
     * @param length 本次需要输出的字节数。
     * @returns 从当前 XOF 输出流取得的下一段字节。
     * @throws {RangeError} 长度不是非负整数时抛出。
     */
    public squeeze(length: number): Uint8Array {
        return this.sponge.squeeze(length);
    }
    /**
     * 一次性计算 `data` 的 XOF 输出，返回 `outputLength` 字节；结束后实例已重置。
     * @param data 要吸收的完整输入消息。
     * @param outputLength 要输出的 XOF 字节数。
     * @returns 指定长度的 XOF 输出。
     * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 输出长度不是非负整数时抛出。
     */
    public computeHash(data: Uint8Array, outputLength: number): Uint8Array {
        assertByteArray(data, "data");
        if (!Number.isInteger(outputLength) || outputLength < 0) {
            throw new RangeError("“outputLength”必须是非负整数。");
        }
        this.reset();
        this.append(data);
        const output = this.squeeze(outputLength);
        this.reset();
        return output;
    }
    /** 清空吸收状态并重新开始。 */
    public reset(): void {
        this.sponge.reset();
    }
}
/**
 * SHAKE128（FIPS 202）：rate=168 字节，capacity=256 位，域分隔 0x1F。
 */
export class SHAKE128 extends ShakeBase {
    /**
     * 初始化 SHAKE128（速率 168 字节、容量 256 位）。
     */
    public constructor() {
        super(168);
    }
}
/**
 * SHAKE256（FIPS 202）：rate=136 字节，capacity=512 位，域分隔 0x1F。
 */
export class SHAKE256 extends ShakeBase {
    /**
     * 初始化 SHAKE256（速率 136 字节、容量 512 位）。
     */
    public constructor() {
        super(136);
    }
}
export default SHA3_256;
