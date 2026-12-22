import CryptoStreamMode from "./crypto-stream-mode.js";
import Stream from "../core/stream.js";
import SymmetricAlgorithm from "./symmetric-algorithm.js";
import type CipherMode from "./cipher-mode.js";
import type PaddingMode from "./padding-mode.js";
import type { CryptoTransform } from "./transform.js";
export type { CryptoTransform } from "./transform.js";
/**
 * {@link CryptoStream.create} 使用的算法与流生命周期选项。
 */
export interface CryptoStreamCreateOptions {
    /** 对称算法的密钥字节；提供时覆盖算法实例当前密钥。 */
    key?: Uint8Array;
    /** 初始化向量字节；提供时覆盖算法实例当前 IV。 */
    iv?: Uint8Array;
    /** 分组工作模式；可为 {@link CipherMode} 枚举值或对应的小写名称。 */
    mode?: CipherMode | string;
    /** 块填充方式；可为 {@link PaddingMode} 枚举值或对应的小写名称。 */
    padding?: PaddingMode | string;
    /** 为 true 时关闭加密流不会关闭基础流，默认为 false。 */
    leaveOpen?: boolean;
}
/**
 * 通过加密转换器读取或写入数据，实现类似 C# CryptoStream 的功能。
 * 支持同步转换器（Node.js crypto 等）和异步转换器（Web Crypto API）。
 */
export default class CryptoStream extends Stream {
    #private;
    /**
     * 基于底层流、转换器和读写模式创建加密流。
     * @param stream 提供或接收数据的基础流。
     * @param transform 实现 `transformBlock` 的同步或异步加密转换器。
     * @param mode 读取（解密）或写入（加密）模式。
     * @param leaveOpen 关闭时是否保留基础流打开，默认 false。
     * @throws {TypeError} 基础流或转换器不符合接口要求时抛出。
     */
    constructor(stream: Stream, transform: CryptoTransform, mode: CryptoStreamMode | "read" | "write", leaveOpen?: boolean);
    /**
     * 当前处于读取模式且尚未关闭时为 true。
     * @returns 能从流中读取转换结果时为 `true`。
     */
    get canRead(): boolean;
    /**
     * 加密流不支持随机定位，始终返回 false。
     * @returns 始终为 `false`。
     */
    get canSeek(): boolean;
    /**
     * 当前处于写入模式且尚未关闭时为 true。
     * @returns 处于写入模式且流未关闭时为 `true`；不代表最终块尚未写出。
     */
    get canWrite(): boolean;
    /**
     * 加密后的长度无法预先确定，访问时抛出异常。
     * @returns 不返回长度，访问时始终抛出异常。
     * @throws {EvalError} 访问该属性时始终抛出。
     */
    get length(): number;
    /**
     * 加密流不维护可查询的位置，访问时抛出异常。
     * @returns 不返回位置，访问时始终抛出异常。
     * @throws {EvalError} 访问该属性时始终抛出。
     */
    get position(): number;
    /**
     * 加密流不支持设置位置，赋值时抛出异常。
     * @param value 尝试设置的新位置（未使用）。
     * @throws {EvalError} 访问该属性时始终抛出。
     */
    set position(value: number);
    /**
     * 获取当前转换器生成的认证标签（例如 AES-GCM 的标签），不支持或尚未生成时为 null。
     * @returns 认证标签的字节数组；转换器未提供标签或读取失败时为 `null`。
     */
    get authTag(): Uint8Array | null;
    /**
     * 同步写入明文，经转换器加密后输出到基础流；仅支持同步转换器。
     * @param buffer 包含待写入明文的缓冲区。
     * @param offset 待写入数据的起始偏移量。
     * @param count 待写入的字节数。
     * @throws {EvalError} 流不处于写入模式时抛出。
     * @throws {TypeError} 缓冲区不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 偏移量与长度超出缓冲区范围时抛出。
     * @throws {Error} 流已结束或转换器异步执行时抛出。
     */
    write(buffer: Uint8Array, offset: number, count: number): void;
    /**
     * 异步写入明文并等待转换和基础流写出完成，支持异步转换器与取消操作。
     * @param buffer 包含待写入明文的缓冲区。
     * @param offset 待写入数据的起始偏移量。
     * @param count 待写入的字节数。
     * @param signal 可选的取消信号。
     * @returns 实际提交给转换器的字节数。
     * @throws {EvalError} 流不处于写入模式时抛出。
     * @throws {TypeError} 缓冲区不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 偏移量与长度超出缓冲区范围时抛出。
     * @throws {Error} 流已结束或被取消时抛出。
     */
    writeAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<any>;
    /**
     * 同步完成加密：写出最终块或认证标签、刷新基础流并标记流已完成。
     * @throws {EvalError} 流不处于写入模式时抛出。
     * @throws {Error} 转换器异步执行时抛出。
     */
    flushFinalBlock(): void;
    /**
     * 异步完成加密：等待最终块写出并刷新基础流，支持异步转换器与取消操作。
     * @param signal 可选的取消信号。
     * @returns 最终块已写出且基础流刷新完毕后兑现的 Promise；若已收尾则立即完成。
     * @throws {EvalError} 流不处于写入模式时抛出。
     */
    flushFinalBlockAsync(signal?: AbortSignal): Promise<void>;
    /**
     * 同步从基础流读取并解密数据；输入结束时自动处理最终块与填充。
     * @param buffer 接收解密结果的缓冲区。
     * @param offset 写入结果的起始偏移量。
     * @param count 最多读取的解密字节数。
     * @returns 实际返回的明文字节数，可能小于 `count`。
     * @throws {EvalError} 流不处于读取模式时抛出。
     * @throws {TypeError} 缓冲区不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 偏移量与长度超出缓冲区范围时抛出。
     * @throws {Error} 使用异步转换器或填充校验失败时抛出。
     */
    read(buffer: Uint8Array, offset: number, count: number): number;
    /**
     * 异步读取并解密数据，支持异步转换器与取消操作；到达输入末尾时处理最终块。
     * @param buffer 接收解密结果的缓冲区。
     * @param offset 写入结果的起始偏移量。
     * @param count 最多读取的解密字节数。
     * @param signal 可选的取消信号。
     * @returns 包含本次实际读取明文的切片。
     * @throws {EvalError} 流不处于读取模式时抛出。
     * @throws {TypeError} 缓冲区不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 偏移量与长度超出缓冲区范围时抛出。
     * @throws {Error} 基础流读取失败、转换器失败或操作被取消时抛出。
     */
    readAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<Uint8Array>;
    /**
     * 写入模式下刷新基础流中已输出的加密数据，读取模式不执行任何操作。
     */
    flush(): void;
    /**
     * 尝试定位加密流；由于数据位置与明密文映射不可随机访问，始终抛出异常。
     * @param offset 相对原点的偏移量（未使用）。
     * @param origin 定位原点（未使用）。
     * @returns 不会正常返回。
     * @throws {EvalError} 调用时始终抛出。
     */
    seek(offset: number, origin: any): number;
    /**
     * 尝试设置加密流长度；加密流不支持调整长度，始终抛出异常。
     * @param value 目标长度（未使用）。
     * @throws {EvalError} 调用时始终抛出。
     */
    setLength(value: number): void;
    /**
     * 使用内置对称算法或已有算法实例创建加密流，并按选项配置算法。
     * @param stream 提供或接收数据的基础流。
     * @param mode 读取（解密）或写入（加密）模式。
     * @param algorithm 算法名称（如 `"AES"`、`"DES"`、`"TripleDES"`、`"RC2"`）或 {@link SymmetricAlgorithm} 实例。
     * @param options 可选的密钥、IV、工作模式、填充及流生命周期选项。
     * @returns 已绑定加密或解密转换器的新加密流。
     * @throws {TypeError} 基础流、模式或算法无效时抛出。
     */
    static create(stream: Stream, mode: CryptoStreamMode | "read" | "write", algorithm: string | SymmetricAlgorithm, options?: CryptoStreamCreateOptions): CryptoStream;
    /**
     * 释放加密流；写入模式下先同步输出最终块，再按 `leaveOpen` 决定是否关闭基础流。
     * @throws {Error} 写入模式使用异步转换器、无法同步完成收尾时抛出。
     */
    [Symbol.dispose](): void;
    /**
     * 异步关闭加密流；写入模式下等待最终块输出，并按 `leaveOpen` 决定是否关闭基础流。
     * @returns 本次关闭及资源释放完成后兑现的 Promise；流已关闭时立即完成。
     */
    closeAsync(): Promise<void>;
}
//# sourceMappingURL=crypto-stream.d.ts.map