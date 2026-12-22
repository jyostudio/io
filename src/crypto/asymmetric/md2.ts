import { assertByteArray, HashAlgorithm } from "../hash/hash-algorithm.js";
/** RFC 1319 附录定义的 256 字节置换表（PI_SUBST）。 */
const PI_SUBST = Uint8Array.of(41, 46, 67, 201, 162, 216, 124, 1, 61, 54, 84, 161, 236, 240, 6, 19, 98, 167, 5, 243, 192, 199, 115, 140, 152, 147, 43, 217, 188, 76, 130, 202, 30, 155, 87, 60, 253, 212, 224, 22, 103, 66, 111, 24, 138, 23, 229, 18, 190, 78, 196, 214, 218, 158, 222, 73, 160, 251, 245, 142, 187, 47, 238, 122, 169, 104, 121, 145, 21, 178, 7, 63, 148, 194, 16, 137, 11, 34, 95, 33, 128, 127, 93, 154, 90, 144, 50, 39, 53, 62, 204, 231, 191, 247, 151, 3, 255, 25, 48, 179, 72, 165, 181, 209, 215, 94, 146, 42, 172, 86, 170, 198, 79, 184, 56, 210, 150, 164, 125, 182, 118, 252, 107, 226, 156, 116, 4, 241, 69, 157, 112, 89, 100, 113, 135, 32, 134, 91, 207, 101, 230, 45, 168, 2, 27, 96, 37, 173, 174, 176, 185, 246, 28, 70, 97, 105, 52, 64, 126, 15, 85, 71, 163, 35, 221, 81, 175, 58, 195, 92, 249, 206, 186, 197, 234, 38, 44, 83, 13, 110, 133, 40, 132, 9, 211, 223, 205, 244, 65, 129, 77, 82, 106, 220, 55, 200, 108, 193, 171, 250, 36, 225, 123, 8, 12, 189, 177, 74, 120, 136, 149, 139, 227, 99, 232, 109, 233, 203, 213, 254, 59, 0, 29, 57, 242, 239, 183, 14, 102, 88, 208, 228, 166, 119, 114, 248, 235, 117, 75, 10, 49, 68, 80, 180, 143, 237, 31, 26, 219, 153, 141, 51, 159, 17, 131, 20);
/**
 * MD2 消息摘要（RFC 1319），输出 128 位（16 字节）摘要。
 * 仅用于兼容旧式 PBES1（pbeWithMD2AndDES-CBC / pbeWithMD2AndRC2-CBC）等遗留协议。
 */
export class MD2 extends HashAlgorithm {
    /**
     * MD2 的 48 字节状态（X 块）。
     */
    private readonly state = new Uint8Array(48);
    /**
     * 随每个消息分组更新的 16 字节校验和块。
     */
    private readonly checksum = new Uint8Array(16);
    /**
     * 缓存尚未凑满 16 字节分组的消息尾部。
     */
    private readonly buffer = new Uint8Array(16);
    /**
     * 分组缓存中当前有效字节数（0 到 15）。
     */
    private bufferLength = 0;
    /**
     * 初始化 MD2 摘要实例并清空状态。
     */
    public constructor() {
        super();
        this.reset();
    }
    /**
     * 获取 MD2 输入分组大小（16 字节）。
     * @returns 每个输入分组固定为 16 字节。
     */
    public override get blockSize(): number {
        return 16;
    }
    /**
     * 获取 MD2 摘要长度（128 位）。
     * @returns 固定为 128 位，即 16 字节。
     */
    public override get hashSize(): number {
        return 128;
    }
    /**
     * 增量追加消息字节，并按 16 字节分组执行 MD2 变换与校验和更新。
     * @param data 待加入当前消息的字节。
     * @returns 当前 MD2 实例，以便链式调用。
     * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
     */
    public override append(data: Uint8Array): this {
        assertByteArray(data, "data");
        if (data.length === 0)
            return this;
        let offset = 0;
        if (this.bufferLength > 0) {
            const take = Math.min(16 - this.bufferLength, data.length);
            this.buffer.set(data.subarray(0, take), this.bufferLength);
            this.bufferLength += take;
            offset += take;
            if (this.bufferLength === 16) {
                this.transform(this.buffer);
                this.bufferLength = 0;
            }
        }
        while (offset + 16 <= data.length) {
            this.transform(data.subarray(offset, offset + 16));
            offset += 16;
        }
        if (offset < data.length) {
            this.buffer.set(data.subarray(offset), 0);
            this.bufferLength = data.length - offset;
        }
        return this;
    }
    /**
     * 追加 RFC 1319 填充字节，压缩校验和块，返回 16 字节摘要并重置状态。
     * @returns 当前消息的 128 位 MD2 摘要。
     */
    public override digest(): Uint8Array {
        const padLength = 16 - this.bufferLength;
        const padding = new Uint8Array(padLength);
        padding.fill(padLength);
        this.append(padding);
        // 追加 16 字节校验和块并执行最后一次变换。
        this.transform(this.checksum);
        const out = new Uint8Array(16);
        out.set(this.state.subarray(0, 16));
        this.reset();
        return out;
    }
    /**
     * 清空 MD2 状态、校验和、分组缓存及长度计数。
     */
    public override reset(): void {
        this.state.fill(0);
        this.checksum.fill(0);
        this.buffer.fill(0);
        this.bufferLength = 0;
    }
    /**
     * 对一个 16 字节分组执行 18 轮置换变换，并同步更新校验和。
     * @param block 待处理的完整 16 字节消息分组。
     */
    private transform(block: Uint8Array): void {
        const x = new Uint8Array(48);
        x.set(this.state.subarray(0, 16), 0);
        x.set(block.subarray(0, 16), 16);
        for (let i = 0; i < 16; i++)
            x[32 + i] = this.state[i] ^ block[i];
        let t = 0;
        for (let round = 0; round < 18; round++) {
            for (let k = 0; k < 48; k++) {
                t = (x[k] ^ PI_SUBST[t]) & 0xff;
                x[k] = t;
            }
            t = (t + round) & 0xff;
        }
        this.state.set(x.subarray(0, 16));
        let l = this.checksum[15];
        for (let i = 0; i < 16; i++) {
            l = this.checksum[i] = (this.checksum[i] ^ PI_SUBST[block[i] ^ l]) & 0xff;
        }
    }
}
