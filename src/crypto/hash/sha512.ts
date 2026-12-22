import { assertByteArray, HashAlgorithm } from "./hash-algorithm.js";
const MASK_64 = 0xffffffffffffffffn;
const INITIAL_SHA512 = [
    0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
    0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n
];
const INITIAL_SHA384 = [
    0xcbbb9d5dc1059ed8n, 0x629a292a367cd507n, 0x9159015a3070dd17n, 0x152fecd8f70e5939n,
    0x67332667ffc00b31n, 0x8eb44a8768581511n, 0xdb0c2e0d64f98fa7n, 0x47b5481dbefa4fa4n
];
const K = [
    0x428a2f98d728ae22n, 0x7137449123ef65cdn, 0xb5c0fbcfec4d3b2fn, 0xe9b5dba58189dbbcn,
    0x3956c25bf348b538n, 0x59f111f1b605d019n, 0x923f82a4af194f9bn, 0xab1c5ed5da6d8118n,
    0xd807aa98a3030242n, 0x12835b0145706fben, 0x243185be4ee4b28cn, 0x550c7dc3d5ffb4e2n,
    0x72be5d74f27b896fn, 0x80deb1fe3b1696b1n, 0x9bdc06a725c71235n, 0xc19bf174cf692694n,
    0xe49b69c19ef14ad2n, 0xefbe4786384f25e3n, 0x0fc19dc68b8cd5b5n, 0x240ca1cc77ac9c65n,
    0x2de92c6f592b0275n, 0x4a7484aa6ea6e483n, 0x5cb0a9dcbd41fbd4n, 0x76f988da831153b5n,
    0x983e5152ee66dfabn, 0xa831c66d2db43210n, 0xb00327c898fb213fn, 0xbf597fc7beef0ee4n,
    0xc6e00bf33da88fc2n, 0xd5a79147930aa725n, 0x06ca6351e003826fn, 0x142929670a0e6e70n,
    0x27b70a8546d22ffcn, 0x2e1b21385c26c926n, 0x4d2c6dfc5ac42aedn, 0x53380d139d95b3dfn,
    0x650a73548baf63den, 0x766a0abb3c77b2a8n, 0x81c2c92e47edaee6n, 0x92722c851482353bn,
    0xa2bfe8a14cf10364n, 0xa81a664bbc423001n, 0xc24b8b70d0f89791n, 0xc76c51a30654be30n,
    0xd192e819d6ef5218n, 0xd69906245565a910n, 0xf40e35855771202an, 0x106aa07032bbd1b8n,
    0x19a4c116b8d2d0c8n, 0x1e376c085141ab53n, 0x2748774cdf8eeb99n, 0x34b0bcb5e19b48a8n,
    0x391c0cb3c5c95a63n, 0x4ed8aa4ae3418acbn, 0x5b9cca4f7763e373n, 0x682e6ff3d6b2b8a3n,
    0x748f82ee5defb2fcn, 0x78a5636f43172f60n, 0x84c87814a1f0ab72n, 0x8cc702081a6439ecn,
    0x90befffa23631e28n, 0xa4506cebde82bde9n, 0xbef9a3f7b2c67915n, 0xc67178f2e372532bn,
    0xca273eceea26619cn, 0xd186b8c721c0c207n, 0xeada7dd6cde0eb1en, 0xf57d4f7fee6ed178n,
    0x06f067aa72176fban, 0x0a637dc5a2c898a6n, 0x113f9804bef90daen, 0x1b710b35131c471bn,
    0x28db77f523047d84n, 0x32caab7b40c72493n, 0x3c9ebe0a15c9bebcn, 0x431d67c49c100d4cn,
    0x4cc5d4becb3e42b6n, 0x597f299cfc657e2an, 0x5fcb6fab3ad6faecn, 0x6c44198c4a475817n
];
/**
 * 将 64 位无符号整数循环右移指定位数。
 * @param value 待移位的 64 位整数。
 * @param shift 循环右移位数。
 * @returns 循环右移后的 64 位结果。
 */
function rotr64(value: bigint, shift: number): bigint {
    const s = BigInt(shift);
    return ((value >> s) | (value << (64n - s))) & MASK_64;
}
/**
 * 从指定偏移量按大端字节序读取一个 64 位无符号整数。
 * @param block 输入字节数组。
 * @param offset 八字节数据的起始偏移量。
 * @returns 大端表示的无符号 64 位整数。
 */
function readUint64BE(block: Uint8Array, offset: number): bigint {
    let value = 0n;
    for (let i = 0; i < 8; i++)
        value = (value << 8n) | BigInt(block[offset + i]);
    return value;
}
/**
 * 将 64 位无符号整数按大端字节序写入目标数组。
 * @param value 待写入的 64 位整数。
 * @param out 接收写入的目标字节数组。
 * @param offset 八字节数据的起始偏移量。
 */
function writeUint64BE(value: bigint, out: Uint8Array, offset: number): void {
    for (let i = 7; i >= 0; i--) {
        out[offset + i] = Number(value & 0xffn);
        value >>= 8n;
    }
}
/**
 * SHA-384 / SHA-512 的共同实现（64 位字，使用 BigInt 保证精确计算）。
 */
abstract class Sha512Base extends HashAlgorithm {
    /**
     * 具体算法对应的八个 64 位初始链接变量。
     */
    private readonly initial: readonly bigint[];
    /**
     * 八个 64 位链接变量组成的当前摘要状态。
     */
    private readonly state: bigint[] = new Array<bigint>(8);
    /**
     * 保存尚未凑满 128 字节分组的消息尾部。
     */
    private readonly block = new Uint8Array(128);
    /**
     * 每个分组扩展得到的 80 个 64 位消息调度字。
     */
    private readonly schedule = new Array<bigint>(80);
    /**
     * 最终输出摘要的字节数，由具体算法（SHA-384 或 SHA-512）决定。
     */
    private readonly outputBytes: number;
    /**
     * 当前分组缓存中的有效字节数（0 到 127）。
     */
    private blockLength = 0;
    /**
     * 已追加到消息中的总字节数，用于生成末尾 128 位长度字段。
     */
    private totalBytes = 0;
    /**
     * 初始化 SHA-384/SHA-512 共有状态。
     * @param initial 八个初始链接变量。
     * @param outputBytes 输出摘要字节数（48 或 64）。
     */
    protected constructor(initial: readonly bigint[], outputBytes: number) {
        super();
        this.initial = initial;
        this.outputBytes = outputBytes;
        this.reset();
    }
    /**
     * 获取 SHA-384/SHA-512 输入分组大小（128 字节）。
     * @returns 每个输入分组固定为 128 字节。
     */
    public override get blockSize(): number {
        return 128;
    }
    /**
     * 增量追加消息字节，并按 128 字节分组立即压缩已凑满的部分。
     * @param data 待加入当前消息的字节。
     * @returns 当前实例，以便链式调用。
     * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
     */
    public override append(data: Uint8Array): this {
        assertByteArray(data, "data");
        if (data.length === 0)
            return this;
        this.totalBytes += data.length;
        let offset = 0;
        if (this.blockLength > 0) {
            const take = Math.min(128 - this.blockLength, data.length);
            this.block.set(data.subarray(0, take), this.blockLength);
            this.blockLength += take;
            offset += take;
            if (this.blockLength === 128) {
                this.compress(this.block, 0);
                this.blockLength = 0;
            }
        }
        while (offset + 128 <= data.length) {
            this.compress(data, offset);
            offset += 128;
        }
        if (offset < data.length) {
            this.block.set(data.subarray(offset), 0);
            this.blockLength = data.length - offset;
        }
        return this;
    }
    /**
     * 追加 SHA-384/SHA-512 填充和 128 位消息长度，输出大端序摘要并自动重置。
     * @returns 当前消息的 48 或 64 字节摘要。
     */
    public override digest(): Uint8Array {
        const totalBytes = this.totalBytes;
        const block = this.block;
        block[this.blockLength] = 0x80;
        for (let i = this.blockLength + 1; i < 128; i++)
            block[i] = 0;
        if (this.blockLength >= 112) {
            this.compress(block, 0);
            block.fill(0);
        }
        // 消息位长度按 128 位大端序写入最后 16 字节。
        const bitLength = BigInt(totalBytes) * 8n;
        writeUint64BE(bitLength >> 64n, block, 112);
        writeUint64BE(bitLength & MASK_64, block, 120);
        this.compress(block, 0);
        const out = new Uint8Array(this.outputBytes);
        const wordCount = this.outputBytes / 8;
        for (let i = 0; i < wordCount; i++) {
            writeUint64BE(this.state[i], out, 8 * i);
        }
        this.reset();
        return out;
    }
    /**
     * 恢复本算法的初始链接变量并清空分组缓存、调度表与字节计数。
     */
    public override reset(): void {
        for (let i = 0; i < 8; i++)
            this.state[i] = this.initial[i];
        this.block.fill(0);
        this.schedule.fill(0n);
        this.blockLength = 0;
        this.totalBytes = 0;
    }
    /**
     * 将 128 字节消息分组扩展为 80 个 64 位字并执行 80 轮 SHA-512 压缩。
     * @param block 包含待压缩分组的字节数组。
     * @param offset 分组在 `block` 中的起始偏移量。
     */
    private compress(block: Uint8Array, offset: number): void {
        const w = this.schedule;
        for (let i = 0; i < 16; i++)
            w[i] = readUint64BE(block, offset + 8 * i);
        for (let i = 16; i < 80; i++) {
            const w15 = w[i - 15];
            const w2 = w[i - 2];
            const s0 = rotr64(w15, 1) ^ rotr64(w15, 8) ^ (w15 >> 7n);
            const s1 = rotr64(w2, 19) ^ rotr64(w2, 61) ^ (w2 >> 6n);
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) & MASK_64;
        }
        let a = this.state[0];
        let b = this.state[1];
        let c = this.state[2];
        let d = this.state[3];
        let e = this.state[4];
        let f = this.state[5];
        let g = this.state[6];
        let h = this.state[7];
        for (let i = 0; i < 80; i++) {
            const S1 = rotr64(e, 14) ^ rotr64(e, 18) ^ rotr64(e, 41);
            const ch = (e & f) ^ (~e & g);
            const temp1 = (h + S1 + ch + K[i] + w[i]) & MASK_64;
            const S0 = rotr64(a, 28) ^ rotr64(a, 34) ^ rotr64(a, 39);
            const maj = (a & b) ^ (a & c) ^ (b & c);
            const temp2 = (S0 + maj) & MASK_64;
            h = g;
            g = f;
            f = e;
            e = (d + temp1) & MASK_64;
            d = c;
            c = b;
            b = a;
            a = (temp1 + temp2) & MASK_64;
        }
        this.state[0] = (this.state[0] + a) & MASK_64;
        this.state[1] = (this.state[1] + b) & MASK_64;
        this.state[2] = (this.state[2] + c) & MASK_64;
        this.state[3] = (this.state[3] + d) & MASK_64;
        this.state[4] = (this.state[4] + e) & MASK_64;
        this.state[5] = (this.state[5] + f) & MASK_64;
        this.state[6] = (this.state[6] + g) & MASK_64;
        this.state[7] = (this.state[7] + h) & MASK_64;
    }
}
/**
 * SHA-512 哈希算法（FIPS 180-4），输出 512 位（64 字节）大端序摘要。
 */
export class SHA512 extends Sha512Base {
    /**
     * 使用 SHA-512 初始向量初始化实例，并配置 64 字节输出。
     */
    public constructor() {
        super(INITIAL_SHA512, 64);
    }
    /**
     * 获取 SHA-512 摘要长度（512 位）。
     * @returns 固定为 512 位，即 64 字节。
     */
    public override get hashSize(): number {
        return 512;
    }
}
/**
 * SHA-384 哈希算法（FIPS 180-4），输出 384 位（48 字节）大端序摘要。
 */
export class SHA384 extends Sha512Base {
    /**
     * 使用 SHA-384 初始向量初始化实例，并配置 48 字节输出。
     */
    public constructor() {
        super(INITIAL_SHA384, 48);
    }
    /**
     * 获取 SHA-384 摘要长度（384 位）。
     * @returns 固定为 384 位，即 48 字节。
     */
    public override get hashSize(): number {
        return 384;
    }
}
export default SHA512;
