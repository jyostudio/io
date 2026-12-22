import { assertByteArray, HashAlgorithm } from "./hash/hash-algorithm.js";
import PaddingMode from "./padding-mode.js";
import { randomBytes, resolvePaddingMode, type PaddingModeKey } from "./symmetric-algorithm.js";
import TripleDES from "./triple-des.js";
/**
 * MACTripleDES（.NET 旧式 MAC-CBC-3DES 算法，ISO 9797-1 MAC Algorithm 1 的零填充形式）。
 *
 * 实现说明（与 .NET Framework 的 `MACTripleDES` 参考实现对照）：
 * - 使用 TripleDES 的 CBC 加密，IV 固定为零，输出最后一个密文块（8 字节）作为 MAC。
 * - 默认填充为 `PaddingMode.zeros`（与 .NET 参考实现中 `des.Padding = PaddingMode.Zeros` 一致）：
 *   仅在末尾不足 8 字节时补零，正好对齐时不追加额外的全零块。
 * - 与 .NET 的 `CryptoStream` + `TailStream` 行为一致：没有任何数据块时输出 8 字节全零；
 *   数据恰好对齐且使用零填充时不会因为额外的填充块改变 MAC。
 * - `padding` 属性可像 .NET 一样改为 `none` / `pkcs7` / `zeros` / `ansix923` / `iso10126`；
 *   除 `zeros` 外其余带填充模式会始终追加填充块（`none` 要求数据为 8 字节整数倍）。
 * - 同时继承 HashAlgorithm 的增量 append/update/digest 与 CryptoTransform 方法，可用于 CryptoStream。
 */
export class MACTripleDES extends HashAlgorithm {
    /**
     * 当前 TripleDES MAC 密钥的私有副本。
     */
    private _key: Uint8Array;
    /**
     * 当前末尾填充模式键名，默认零填充以匹配 .NET 行为。
     */
    private _padding: PaddingModeKey = "zeros";
    /**
     * 缓存尚未凑满 8 字节分组的消息尾部。
     */
    private readonly buffer = new Uint8Array(8);
    /**
     * 分组缓存中当前有效字节数（0 到 7）。
     */
    private bufferLength = 0;
    /**
     * CBC 链中上一个密文分组，同时作为最终输出的 MAC 值。
     */
    private previous: Uint8Array = new Uint8Array(8);
    /**
     * 是否已经压缩过至少一个分组；为空消息时以此区分全零 MAC。
     */
    private hasCiphertext = false;
    /**
     * 使用当前密钥初始化的单分组 TripleDES 加密函数。
     * @param block 与上一密文分组异或后的 8 字节输入。
     * @returns 加密得到的 8 字节密文分组。
     */
    private encryptBlock: (block: Uint8Array) => Uint8Array;
    /**
     * 创建 MACTripleDES 实例；省略密钥时生成随机 24 字节 3-key 密钥。
     * @param key 16 字节（2-key TripleDES，K1/K2/K1）或 24 字节（3-key）密钥；省略时生成随机 24 字节密钥。
     * @throws {TypeError} 密钥不是字节数组时抛出。
     * @throws {RangeError} 密钥长度不是 16 或 24 字节时抛出。
     */
    public constructor(key?: Uint8Array) {
        super();
        if (key === undefined) {
            this._key = randomBytes(24);
        }
        else {
            assertByteArray(key, "key");
            this.validateKey(key);
            this._key = key.slice();
        }
        this.encryptBlock = this.createBlockCipher();
        this.reset();
    }
    /**
     * 获取底部 TripleDES 的输入分组大小（64 位）。
     * @returns 每个输入分组固定占 8 字节。
     */
    public override get blockSize(): number {
        return 8;
    }
    /**
     * 获取输出 MAC 的固定长度（64 位）。
     * @returns 固定为 64 位，即 8 字节。
     */
    public override get hashSize(): number {
        return 64;
    }
    /**
     * 当前密钥长度（位）。
     * @returns 当前密钥占用的位数，为 128 或 192。
     */
    public get keySize(): number {
        return this._key.length * 8;
    }
    /**
     * 获取或设置 TripleDES 密钥（返回/设置副本）；设置后重置 MAC 状态。
     * @returns 原始密钥的独立字节副本。
     */
    public get key(): Uint8Array {
        return this._key.slice();
    }
    /**
     * 设置新的 TripleDES 密钥，重建分组加密函数并重置 MAC 状态。
     * @param value 16 或 24 字节的新密钥。
     * @throws {TypeError} 密钥不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 密钥长度无效时抛出。
     */
    public set key(value: Uint8Array) {
        assertByteArray(value, "key");
        this.validateKey(value);
        this._key = value.slice();
        this.encryptBlock = this.createBlockCipher();
        this.reset();
    }
    /**
     * 获取或设置末尾填充模式；默认与 .NET MACTripleDES 一致为 `PaddingMode.zeros`。
     * @returns 用于末尾分组的填充模式枚举值。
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
     * 设置末尾填充模式，接受 {@link PaddingMode} 枚举值或名称字符串。
     * @param value 目标填充模式。
     * @throws {TypeError} 填充模式不受支持时抛出。
     */
    public set padding(value: PaddingMode | string) {
        this._padding = resolvePaddingMode(value);
    }
    /**
     * 增量追加待计算 MAC 的消息，并按 8 字节分组执行 CBC 压缩。
     * @param data 待加入当前消息的字节。
     * @returns 当前实例，以便链式调用。
     * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
     */
    public override append(data: Uint8Array): this {
        assertByteArray(data, "data");
        if (data.length === 0)
            return this;
        let offset = 0;
        if (this.bufferLength > 0) {
            const take = Math.min(8 - this.bufferLength, data.length);
            this.buffer.set(data.subarray(0, take), this.bufferLength);
            this.bufferLength += take;
            offset += take;
            if (this.bufferLength === 8) {
                this.processBlock(this.buffer);
                this.buffer.fill(0);
                this.bufferLength = 0;
            }
        }
        while (offset + 8 <= data.length) {
            this.processBlock(data.subarray(offset, offset + 8));
            offset += 8;
        }
        if (offset < data.length) {
            this.buffer.set(data.subarray(offset), 0);
            this.bufferLength = data.length - offset;
        }
        return this;
    }
    /**
     * 按当前填充模式处理尾部，返回最后一个密文分组作为 8 字节 MAC，并重置状态。
     * @returns 当前消息的 8 字节 MAC；空消息返回全零。
     * @throws {Error} 无填充模式下消息长度不是 8 字节的整数倍时抛出。
     */
    public override digest(): Uint8Array {
        if (this._padding === "none") {
            if (this.bufferLength !== 0) {
                throw new Error("数据长度不是块大小的整数倍，且填充模式为 none。");
            }
        }
        else if (this._padding === "zeros") {
            if (this.bufferLength > 0) {
                const block = new Uint8Array(8);
                block.set(this.buffer.subarray(0, this.bufferLength), 0);
                this.processBlock(block);
            }
        }
        else {
            const padLength = 8 - this.bufferLength;
            const block = new Uint8Array(8);
            block.set(this.buffer.subarray(0, this.bufferLength), 0);
            if (this._padding === "pkcs7") {
                block.fill(padLength, this.bufferLength);
            }
            else if (this._padding === "ansix923") {
                block[7] = padLength;
            }
            else if (this._padding === "iso10126") {
                if (padLength > 1)
                    block.set(randomBytes(padLength - 1), this.bufferLength);
                block[7] = padLength;
            }
            this.processBlock(block);
        }
        // 与 .NET TailStream 一致：未处理过任何块时保留初始的全零缓冲区。
        const result = this.hasCiphertext ? this.previous.slice() : new Uint8Array(8);
        this.reset();
        return result;
    }
    /**
     * 清空消息缓存、CBC 前一密文分组及已压缩标志。
     */
    public override reset(): void {
        this.buffer.fill(0);
        this.bufferLength = 0;
        this.previous = new Uint8Array(8);
        this.hasCiphertext = false;
    }
    /**
     * 校验 MAC 密钥长度是否为 16 或 24 字节。
     * @param key 待校验的密钥字节。
     * @throws {RangeError} 长度无效时抛出。
     */
    private validateKey(key: Uint8Array): void {
        if (key.length !== 16 && key.length !== 24) {
            throw new RangeError("MACTripleDES 密钥长度必须为 16 或 24 字节。");
        }
    }
    /**
     * 使用当前密钥创建用于 MAC-CBC 的单分组 TripleDES 加密函数。
     * @returns 接收 8 字节输入并返回加密分组的函数。
     */
    private createBlockCipher(): (/** 一个完整的 MAC-CBC 分组。 */ block: Uint8Array) => Uint8Array {
        const des = new TripleDES();
        des.key = this._key;
        return des.createCipher(true);
    }
    /**
     * 将分组与前一密文异或后进行 TripleDES-CBC 加密，并保存为新的 MAC 中间值。
     * @param block 8 字节消息分组。
     */
    private processBlock(block: Uint8Array): void {
        const input = new Uint8Array(8);
        for (let i = 0; i < 8; i++)
            input[i] = block[i] ^ this.previous[i];
        this.previous = this.encryptBlock(input);
        this.hasCiphertext = true;
    }
}
export default MACTripleDES;
