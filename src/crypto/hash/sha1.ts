import { assertByteArray, HashAlgorithm } from "./hash-algorithm.js";
const INITIAL_STATE = new Uint32Array([
    0x67452301,
    0xefcdab89,
    0x98badcfe,
    0x10325476,
    0xc3d2e1f0
]);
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
 * SHA-1 哈希算法（FIPS 180-4），输出 160 位（20 字节）大端序摘要。
 */
export class SHA1 extends HashAlgorithm {
    /**
     * 五个 32 位链接变量组成的当前 SHA-1 摘要状态。
     */
    private readonly state = new Uint32Array(5);
    /**
     * 保存尚未凑满 64 字节分组的消息尾部。
     */
    private readonly block = new Uint8Array(64);
    /**
     * 每个分组扩展得到的 80 个 32 位消息调度字。
     */
    private readonly schedule = new Uint32Array(80);
    /**
     * 当前分组缓存中的有效字节数（0 到 63）。
     */
    private blockLength = 0;
    /**
     * 已追加到消息中的总字节数，用于生成末尾 64 位长度字段。
     */
    private totalBytes = 0;
    /**
     * 初始化 SHA-1 算法实例并重置摘要状态。
     */
    public constructor() {
        super();
        this.reset();
    }
    /**
     * 获取 SHA-1 输入分组大小（64 字节）。
     * @returns 每个输入分组固定为 64 字节。
     */
    public override get blockSize(): number {
        return 64;
    }
    /**
     * 获取 SHA-1 摘要长度（160 位）。
     * @returns 固定为 160 位，即 20 字节。
     */
    public override get hashSize(): number {
        return 160;
    }
    /**
     * 增量追加消息字节，并按 64 字节分组立即压缩已凑满的部分。
     * @param data 待加入当前消息的字节。
     * @returns 当前 SHA-1 实例，以便链式调用。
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
     * 追加 SHA-1 填充和消息位长度，输出 20 字节大端序摘要并自动重置。
     * @returns 当前消息的 160 位 SHA-1 摘要。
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
        // 消息位长度按 64 位大端序写入最后 8 字节。
        let bitLength = BigInt(totalBytes) * 8n;
        for (let i = 63; i >= 56; i--) {
            block[i] = Number(bitLength & 0xffn);
            bitLength >>= 8n;
        }
        this.compress(block, 0);
        const out = new Uint8Array(20);
        for (let i = 0; i < 5; i++) {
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
     * 恢复 SHA-1 初始链接变量并清空分组缓存与字节计数。
     */
    public override reset(): void {
        this.state.set(INITIAL_STATE);
        this.block.fill(0);
        this.blockLength = 0;
        this.totalBytes = 0;
    }
    /**
     * 将 64 字节消息分组扩展为 80 字调度表并执行 80 轮 SHA-1 压缩。
     * @param block 包含待压缩分组的字节数组。
     * @param offset 分组在 `block` 中的起始偏移量。
     */
    private compress(block: Uint8Array, offset: number): void {
        const w = this.schedule;
        for (let i = 0; i < 16; i++) {
            const o = offset + 4 * i;
            w[i] = ((block[o] << 24) | (block[o + 1] << 16) | (block[o + 2] << 8) | block[o + 3]) >>> 0;
        }
        for (let i = 16; i < 80; i++) {
            w[i] = rotl32(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
        }
        let a = this.state[0];
        let b = this.state[1];
        let c = this.state[2];
        let d = this.state[3];
        let e = this.state[4];
        for (let i = 0; i < 80; i++) {
            let f: number;
            let k: number;
            if (i < 20) {
                f = (b & c) | (~b & d);
                k = 0x5a827999;
            }
            else if (i < 40) {
                f = b ^ c ^ d;
                k = 0x6ed9eba1;
            }
            else if (i < 60) {
                f = (b & c) | (b & d) | (c & d);
                k = 0x8f1bbcdc;
            }
            else {
                f = b ^ c ^ d;
                k = 0xca62c1d6;
            }
            const temp = (rotl32(a, 5) + f + e + k + w[i]) >>> 0;
            e = d;
            d = c;
            c = rotl32(b, 30);
            b = a;
            a = temp;
        }
        this.state[0] = (this.state[0] + a) >>> 0;
        this.state[1] = (this.state[1] + b) >>> 0;
        this.state[2] = (this.state[2] + c) >>> 0;
        this.state[3] = (this.state[3] + d) >>> 0;
        this.state[4] = (this.state[4] + e) >>> 0;
    }
}
export default SHA1;
