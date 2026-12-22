import { assertByteArray, HashAlgorithm } from "./hash-algorithm.js";
const INITIAL_STATE = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
]);
const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);
/**
 * 将 32 位无符号整数循环右移指定位数。
 * @param value 待移位的 32 位数值。
 * @param shift 循环右移位数。
 * @returns 循环右移后的无符号 32 位结果。
 */
function rotr32(value: number, shift: number): number {
    return ((value >>> shift) | (value << (32 - shift))) >>> 0;
}
/**
 * SHA-256 哈希算法（FIPS 180-4），输出 256 位（32 字节）大端序摘要。
 */
export class SHA256 extends HashAlgorithm {
    /**
     * 八个 32 位链接变量组成的当前 SHA-256 摘要状态。
     */
    private readonly state = new Uint32Array(8);
    /**
     * 保存尚未凑满 64 字节分组的消息尾部。
     */
    private readonly block = new Uint8Array(64);
    /**
     * 每个分组扩展得到的 64 个 32 位消息调度字。
     */
    private readonly schedule = new Uint32Array(64);
    /**
     * 当前分组缓存中的有效字节数（0 到 63）。
     */
    private blockLength = 0;
    /**
     * 已追加到消息中的总字节数，用于生成末尾 64 位长度字段。
     */
    private totalBytes = 0;
    /**
     * 初始化 SHA-256 算法实例并重置摘要状态。
     */
    public constructor() {
        super();
        this.reset();
    }
    /**
     * 获取 SHA-256 输入分组大小（64 字节）。
     * @returns 每个输入分组固定为 64 字节。
     */
    public override get blockSize(): number {
        return 64;
    }
    /**
     * 获取 SHA-256 摘要长度（256 位）。
     * @returns 固定为 256 位，即 32 字节。
     */
    public override get hashSize(): number {
        return 256;
    }
    /**
     * 增量追加消息字节，并按 64 字节分组立即压缩已凑满的部分。
     * @param data 待加入当前消息的字节。
     * @returns 当前 SHA-256 实例，以便链式调用。
     * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
     */
    public override append(data: Uint8Array): this {
        assertByteArray(data, "data");
        if (data.length === 0)
            return this;
        this.totalBytes += data.length;
        let offset = 0;
        if (this.blockLength > 0) {
            const take = Math.min(64 - this.blockLength, data.length);
            this.block.set(data.subarray(0, take), this.blockLength);
            this.blockLength += take;
            offset += take;
            if (this.blockLength === 64) {
                this.compress(this.block, 0);
                this.blockLength = 0;
            }
        }
        while (offset + 64 <= data.length) {
            this.compress(data, offset);
            offset += 64;
        }
        if (offset < data.length) {
            this.block.set(data.subarray(offset), 0);
            this.blockLength = data.length - offset;
        }
        return this;
    }
    /**
     * 追加 SHA-256 填充和消息位长度，输出 32 字节大端序摘要并自动重置。
     * @returns 当前消息的 256 位 SHA-256 摘要。
     */
    public override digest(): Uint8Array {
        const totalBytes = this.totalBytes;
        const block = this.block;
        block[this.blockLength] = 0x80;
        for (let i = this.blockLength + 1; i < 64; i++)
            block[i] = 0;
        if (this.blockLength >= 56) {
            this.compress(block, 0);
            block.fill(0);
        }
        let bitLength = BigInt(totalBytes) * 8n;
        for (let i = 63; i >= 56; i--) {
            block[i] = Number(bitLength & 0xffn);
            bitLength >>= 8n;
        }
        this.compress(block, 0);
        const out = new Uint8Array(32);
        for (let i = 0; i < 8; i++) {
            const word = this.state[i];
            out[4 * i] = (word >>> 24) & 0xff;
            out[4 * i + 1] = (word >>> 16) & 0xff;
            out[4 * i + 2] = (word >>> 8) & 0xff;
            out[4 * i + 3] = word & 0xff;
        }
        this.reset();
        return out;
    }
    /**
     * 恢复 SHA-256 初始链接变量并清空分组缓存与字节计数。
     */
    public override reset(): void {
        this.state.set(INITIAL_STATE);
        this.block.fill(0);
        this.blockLength = 0;
        this.totalBytes = 0;
    }
    /**
     * 将 64 字节消息分组扩展为 64 字调度表并执行 64 轮 SHA-256 压缩。
     * @param block 包含待压缩分组的字节数组。
     * @param offset 分组在 `block` 中的起始偏移量。
     */
    private compress(block: Uint8Array, offset: number): void {
        const w = this.schedule;
        for (let i = 0; i < 16; i++) {
            const o = offset + 4 * i;
            w[i] = ((block[o] << 24) | (block[o + 1] << 16) | (block[o + 2] << 8) | block[o + 3]) >>> 0;
        }
        for (let i = 16; i < 64; i++) {
            const w15 = w[i - 15];
            const w2 = w[i - 2];
            const s0 = (rotr32(w15, 7) ^ rotr32(w15, 18) ^ (w15 >>> 3)) >>> 0;
            const s1 = (rotr32(w2, 17) ^ rotr32(w2, 19) ^ (w2 >>> 10)) >>> 0;
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
        }
        let a = this.state[0];
        let b = this.state[1];
        let c = this.state[2];
        let d = this.state[3];
        let e = this.state[4];
        let f = this.state[5];
        let g = this.state[6];
        let h = this.state[7];
        for (let i = 0; i < 64; i++) {
            const S1 = (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) >>> 0;
            const ch = ((e & f) ^ (~e & g)) >>> 0;
            const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
            const S0 = (rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) >>> 0;
            const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
            const temp2 = (S0 + maj) >>> 0;
            h = g;
            g = f;
            f = e;
            e = (d + temp1) >>> 0;
            d = c;
            c = b;
            b = a;
            a = (temp1 + temp2) >>> 0;
        }
        this.state[0] = (this.state[0] + a) >>> 0;
        this.state[1] = (this.state[1] + b) >>> 0;
        this.state[2] = (this.state[2] + c) >>> 0;
        this.state[3] = (this.state[3] + d) >>> 0;
        this.state[4] = (this.state[4] + e) >>> 0;
        this.state[5] = (this.state[5] + f) >>> 0;
        this.state[6] = (this.state[6] + g) >>> 0;
        this.state[7] = (this.state[7] + h) >>> 0;
    }
}
export default SHA256;
