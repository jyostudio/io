import { HashAlgorithm } from "./hash-algorithm.js";
/**
 * SHA-3 固定长度摘要的共同实现（FIPS 202，域分隔 0x06）。
 */
declare abstract class Sha3Base extends HashAlgorithm {
    /**
     * 使用 SHA-3 域分隔字节的 Keccak 海绵实例。
     */
    private readonly sponge;
    /**
     * 当前 SHA-3 变体的速率（字节），同时作为增量分组大小。
     */
    private readonly rateBytes;
    /**
     * 固定摘要输出的字节数。
     */
    private readonly outputBytes;
    /**
     * 固定摘要输出的位数。
     */
    private readonly outputBits;
    /**
     * 初始化固定输出长度的 SHA-3 算法状态。
     * @param rateBytes 海绵速率（字节）。
     * @param outputBits 摘要输出位数。
     */
    protected constructor(rateBytes: number, outputBits: number);
    /**
     * 吸收率（rate）对应的字节块大小。
     * @returns 每次可吸收的完整分组字节数。
     */
    get blockSize(): number;
    /**
     * 获取 SHA-3 变体的固定摘要长度（位）。
     * @returns 当前变体的输出位数，即 `digest()` 结果长度的 8 倍。
     */
    get hashSize(): number;
    /**
     * 将消息字节吸收进 SHA-3 海绵。
     * @param data 待加入当前消息的字节。
     * @returns 当前算法实例，以便链式调用。
     * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
     * @throws {Error} 摘要输出后未重置便继续追加时抛出。
     */
    append(data: Uint8Array): this;
    /**
     * 挤出固定长度的 SHA-3 摘要，并重置海绵以开始下一条消息。
     * @returns 当前消息的 SHA-3 摘要。
     */
    digest(): Uint8Array;
    /**
     * 重置 Keccak 海绵状态，丢弃当前消息的吸收与挤出进度。
     */
    reset(): void;
}
/**
 * SHA3-256（FIPS 202），输出 256 位（32 字节）摘要，rate=136 字节。
 */
export declare class SHA3_256 extends Sha3Base {
    /**
     * 初始化 SHA3-256 实例（速率 136 字节，摘要 256 位）。
     */
    constructor();
}
/**
 * SHA3-384（FIPS 202），输出 384 位（48 字节）摘要，rate=104 字节。
 */
export declare class SHA3_384 extends Sha3Base {
    /**
     * 初始化 SHA3-384 实例（速率 104 字节，摘要 384 位）。
     */
    constructor();
}
/**
 * SHA3-512（FIPS 202），输出 512 位（64 字节）摘要，rate=72 字节。
 */
export declare class SHA3_512 extends Sha3Base {
    /**
     * 初始化 SHA3-512 实例（速率 72 字节，摘要 512 位）。
     */
    constructor();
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
declare abstract class ShakeBase {
    /**
     * 使用 SHAKE 域分隔字节的 Keccak 海绵实例。
     */
    private readonly sponge;
    /**
     * 当前 SHAKE 变体的吸收与挤出速率（字节）。
     */
    private readonly rateBytes;
    /**
     * 初始化可扩展输出函数（XOF）的共享状态。
     * @param rateBytes 海绵速率（字节）。
     */
    protected constructor(rateBytes: number);
    /**
     * 吸收率字节数（SHAKE 的 rate，而非固定摘要块大小）。
     * @returns 每次可吸收的字节数，与 `rate` 相同。
     */
    get blockSize(): number;
    /**
     * 吸收率字节数。
     * @returns 海绵结构每次吸收或挤出的最大字节数。
     */
    get rate(): number;
    /**
     * 向海绵吸收数据；处于挤出阶段时会抛出错误，需先调用 `reset()`。
     * @param data 待吸收的消息字节。
     * @returns 当前 XOF 实例，以便链式调用。
     * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
     * @throws {Error} 已进入 squeeze 阶段时抛出。
     */
    append(data: Uint8Array): this;
    /**
     * `append` 的别名，用于增量吸收消息字节。
     * @param data 待吸收的消息字节。
     * @returns 当前 XOF 实例，以便链式调用。
     */
    update(data: Uint8Array): this;
    /**
     * 输出下一段 `length` 字节。首次调用会完成填充并进入 squeeze 阶段，
     * 后续调用延续同一输出流。
     * @param length 本次需要输出的字节数。
     * @returns 从当前 XOF 输出流取得的下一段字节。
     * @throws {RangeError} 长度不是非负整数时抛出。
     */
    squeeze(length: number): Uint8Array;
    /**
     * 一次性计算 `data` 的 XOF 输出，返回 `outputLength` 字节；结束后实例已重置。
     * @param data 要吸收的完整输入消息。
     * @param outputLength 要输出的 XOF 字节数。
     * @returns 指定长度的 XOF 输出。
     * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 输出长度不是非负整数时抛出。
     */
    computeHash(data: Uint8Array, outputLength: number): Uint8Array;
    /** 清空吸收状态并重新开始。 */
    reset(): void;
}
/**
 * SHAKE128（FIPS 202）：rate=168 字节，capacity=256 位，域分隔 0x1F。
 */
export declare class SHAKE128 extends ShakeBase {
    /**
     * 初始化 SHAKE128（速率 168 字节、容量 256 位）。
     */
    constructor();
}
/**
 * SHAKE256（FIPS 202）：rate=136 字节，capacity=512 位，域分隔 0x1F。
 */
export declare class SHAKE256 extends ShakeBase {
    /**
     * 初始化 SHAKE256（速率 136 字节、容量 512 位）。
     */
    constructor();
}
export default SHA3_256;
//# sourceMappingURL=sha3.d.ts.map