import { assertByteArray, HashAlgorithm } from "./hash-algorithm.js";
const INITIAL_STATE = new Uint32Array([
    0x67452301,
    0xefcdab89,
    0x98badcfe,
    0x10325476
]);
const SHIFTS = new Uint8Array([
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
]);
// RFC 1321 轮常量：K[i] = floor(2^32 * abs(sin(i + 1)))
const K = new Uint32Array(64);
for (let i = 0; i < 64; i++) {
    K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
}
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
 * MD5 哈希算法（RFC 1321），输出 128 位（16 字节）小端序摘要。
 */
export class MD5 extends HashAlgorithm {
    /**
     * 四个 32 位链接变量（A、B、C、D）组成的当前摘要状态。
     */
    private readonly state = new Uint32Array(4);
    /**
     * 保存尚未凑满 64 字节分组的消息尾部。
     */
    private readonly buffer = new Uint8Array(64);
    /**
     * 分组缓冲区当前有效字节数（0 到 63）。
     */
    private bufferLength = 0;
    /**
     * 已追加到消息中的总字节数，用于生成末尾 64 位长度字段。
     */
    private totalBytes = 0;
    /**
     * 初始化 MD5 算法实例并重置摘要状态。
     */
    public constructor() {
        super();
        this.reset();
    }
    /**
     * 获取 MD5 输入分组大小（64 字节）。
     * @returns 每个输入分组固定为 64 字节。
     */
    public override get blockSize(): number {
        return 64;
    }
    /**
     * 获取 MD5 摘要长度（128 位）。
     * @returns 固定为 128 位，即 16 字节。
     */
    public override get hashSize(): number {
        return 128;
    }
    /**
     * 增量追加消息字节，并按 64 字节分组立即压缩已凑满的部分。
     * @param data 待加入当前消息的字节。
     * @returns 当前 MD5 实例，以便链式调用。
     * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
     */
    public override append(data: Uint8Array): this {
        assertByteArray(data, "data");
        if (data.length === 0)
            return this;
        this.totalBytes += data.length;
        let offset = 0;
        if (this.bufferLength > 0) {
            const take = Math.min(64 - this.bufferLength, data.length);
            this.buffer.set(data.subarray(0, take), this.bufferLength);
            this.bufferLength += take;
            offset += take;
            if (this.bufferLength === 64) {
                this.compress(this.buffer, 0);
                this.bufferLength = 0;
            }
        }
        while (offset + 64 <= data.length) {
            this.compress(data, offset);
            offset += 64;
        }
        if (offset < data.length) {
            const remaining = data.length - offset;
            this.buffer.set(data.subarray(offset), 0);
            this.bufferLength = remaining;
        }
        return this;
    }
    /**
     * 追加 MD5 填充和消息位长度，输出 16 字节小端序摘要并自动重置。
     * @returns 当前消息的 128 位 MD5 摘要。
     */
    public override digest(): Uint8Array {
        const totalBytes = this.totalBytes;
        const buffer = this.buffer;
        buffer[this.bufferLength] = 0x80;
        for (let i = this.bufferLength + 1; i < 64; i++)
            buffer[i] = 0;
        if (this.bufferLength >= 56) {
            this.compress(buffer, 0);
            buffer.fill(0);
        }
        // 消息位长度按 64 位小端序写入最后 8 字节。
        let bitLength = BigInt(totalBytes) * 8n;
        for (let i = 0; i < 8; i++) {
            buffer[56 + i] = Number(bitLength & 0xffn);
            bitLength >>= 8n;
        }
        this.compress(buffer, 0);
        const out = new Uint8Array(16);
        for (let i = 0; i < 4; i++) {
            const word = this.state[i];
            out[4 * i] = word & 0xff;
            out[4 * i + 1] = (word >>> 8) & 0xff;
            out[4 * i + 2] = (word >>> 16) & 0xff;
            out[4 * i + 3] = (word >>> 24) & 0xff;
        }
        this.reset();
        return out;
    }
    /**
     * 恢复 MD5 初始链接变量并清空分组缓存与字节计数。
     */
    public override reset(): void {
        this.state.set(INITIAL_STATE);
        this.buffer.fill(0);
        this.bufferLength = 0;
        this.totalBytes = 0;
    }
    /**
     * 将 64 字节消息分组拆为 16 个小端 32 位字，执行 64 步 MD5 压缩并更新状态。
     * @param block 包含待压缩分组的字节数组。
     * @param offset 分组在 `block` 中的起始偏移量。
     */
    private compress(block: Uint8Array, offset: number): void {
        const M = new Uint32Array(16);
        for (let i = 0; i < 16; i++) {
            const o = offset + 4 * i;
            M[i] = (block[o] | (block[o + 1] << 8) | (block[o + 2] << 16) | (block[o + 3] << 24)) >>> 0;
        }
        let a = this.state[0];
        let b = this.state[1];
        let c = this.state[2];
        let d = this.state[3];
        for (let i = 0; i < 64; i++) {
            let f: number;
            let g: number;
            if (i < 16) {
                f = (b & c) | (~b & d);
                g = i;
            }
            else if (i < 32) {
                f = (d & b) | (~d & c);
                g = (5 * i + 1) & 15;
            }
            else if (i < 48) {
                f = b ^ c ^ d;
                g = (3 * i + 5) & 15;
            }
            else {
                f = c ^ (b | ~d);
                g = (7 * i) & 15;
            }
            const sum = (a + f + K[i] + M[g]) >>> 0;
            const rotated = rotl32(sum, SHIFTS[i]);
            const nextB = (b + rotated) >>> 0;
            a = d;
            d = c;
            c = b;
            b = nextB;
        }
        this.state[0] = (this.state[0] + a) >>> 0;
        this.state[1] = (this.state[1] + b) >>> 0;
        this.state[2] = (this.state[2] + c) >>> 0;
        this.state[3] = (this.state[3] + d) >>> 0;
    }
}
export default MD5;
