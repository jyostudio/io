import { setDisposeStatus } from "../internal/utils.js";
import CryptoStreamMode from "./crypto-stream-mode.js";
import Stream from "../core/stream.js";
import { createSymmetricAlgorithm } from "./algorithms.js";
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
 * 将枚举值或字符串规范化为内部使用的读取/写入模式标识。
 * @param mode 加密流模式枚举值或 `"read"`、`"write"` 字符串。
 * @returns 规范化后的 `"read"` 或 `"write"`。
 * @throws {TypeError} 传入值不是受支持的读取或写入模式时抛出。
 */
function resolveMode(mode: CryptoStreamMode | string): "read" | "write" {
    if (typeof mode === "string") {
        const lower = mode.toLowerCase();
        if (lower === "read")
            return "read";
        if (lower === "write")
            return "write";
    }
    else if (mode === CryptoStreamMode.read || mode === CryptoStreamMode.write) {
        return mode === CryptoStreamMode.read ? "read" : "write";
    }
    throw new TypeError("“mode”必须是 CryptoStreamMode.read 或 CryptoStreamMode.write。");
}
/**
 * 判断值是否为具有 `then` 方法的 Promise 或类 Promise 对象。
 * @template T 异步操作完成时交付的值类型。
 * @param value 任意待检测值。
 * @returns 该值可作为 Promise 等待时为 true。
 */
function isPromise<T = any>(value: any): value is Promise<T> {
    return !!value && typeof value.then === "function";
}
/**
 * 根据取消信号构造操作中止异常；信号自带 Error 原因时优先沿用该异常。
 * @param signal 可选的取消信号。
 * @returns 带有 `AbortError` 名称或信号原始原因的异常。
 */
function abortError(signal?: AbortSignal): Error {
    if (signal && signal.reason instanceof Error)
        return signal.reason;
    const error = new Error("操作已取消。");
    error.name = "AbortError";
    return error;
}
/**
 * 等待 Promise 或普通值完成，并在取消信号触发时立即以中止异常拒绝。
 * @template T 等待完成后得到的值类型。
 * @param value 待等待的 Promise 或同步值。
 * @param signal 可选的取消信号。
 * @returns 完成值；若信号已取消则返回被拒绝的 Promise。
 */
function awaitWithSignal<T>(value: Promise<T> | T, signal?: AbortSignal): Promise<T> {
    if (!signal)
        return Promise.resolve(value);
    if (signal.aborted) {
        void Promise.resolve(value).catch(/** 等待已取消，接收原操作稍后可能产生的拒绝。 */ () => { });
        return Promise.reject(abortError(signal));
    }
    return new Promise<T>(
        /**
         * 同时监听原操作和取消信号。
         * @param resolve 将原操作的结果交给等待方。
         * @param reject 将原操作异常或取消原因交给等待方。
         */
        (resolve, reject) => {
            /** 取消信号触发时移除监听器并拒绝当前等待。 */
            const onAbort = (): void => { signal.removeEventListener("abort", onAbort); reject(abortError(signal)); };
            signal.addEventListener("abort", onAbort, {
                /** 触发一次后自动移除监听器。 */
                once: true
            });
            Promise.resolve(value).then(
                /** 移除取消监听并交付结果。 @param resolved 原操作的完成值。 */
                resolved => { signal.removeEventListener("abort", onAbort); resolve(resolved); },
                /** 移除取消监听并传递异常。 @param error 原操作的拒绝原因。 */
                error => { signal.removeEventListener("abort", onAbort); reject(error); }
            );
        }
    );
}
/**
 * 通过加密转换器读取或写入数据，实现类似 C# CryptoStream 的功能。
 * 支持同步转换器（Node.js crypto 等）和异步转换器（Web Crypto API）。
 */
export default class CryptoStream extends Stream {
    /** 承载密文或明文的底层数据流。 */
    #stream: Stream;
    /** 逐块或逐段执行加解密、认证的转换器。 */
    #transform: CryptoTransform;
    /** 当前工作模式：读取时解密，写入时加密。 */
    #mode: "read" | "write";
    /** 关闭加密流时是否保留底层流不关闭。 */
    #leaveOpen: boolean;
    /** 已转换但尚未被调用方读取的明文分片队列。 */
    #outChunks: Uint8Array[] = [];
    /** 队首分片已消费的字节偏移量。 */
    #outOffset: number = 0;
    /** 从底层流批量读取密文时复用的临时缓冲区。 */
    #inputBuffer: Uint8Array = new Uint8Array(0);
    /** 取消时已从底层读出、尚待转换的单个分片。 */
    #pendingInput: Uint8Array | null = null;
    /** 取消等待后仍未完成的单次底层读取或转换。 */
    #pendingRead: Promise<void> | null = null;
    /** 阻止两个调用同时消费读出队列。 */
    #reading = false;
    /** 收尾可能消耗转换器状态；取消等待或改用异步关闭时复用同一次收尾。 */
    #finalOutput: Uint8Array | Promise<Uint8Array> | null = null;
    /** 是否正在异步输出最终块，防止并发收尾。 */
    #finishing = false;
    /** 底层输入流是否已返回流结束标志。 */
    #inputEnded: boolean = false;
    /** 关闭时用于中止仍在等待的异步读写。 */
    #closeController = new AbortController();
    /** 写入模式是否已经输出最终块，防止重复收尾或继续写入。 */
    #finalized: boolean = false;
    /** 加密流是否已经关闭并释放内部缓冲。 */
    #closed: boolean = false;
    /**
     * 基于底层流、转换器和读写模式创建加密流。
     * @param stream 提供或接收数据的基础流。
     * @param transform 实现 `transformBlock` 的同步或异步加密转换器。
     * @param mode 读取（解密）或写入（加密）模式。
     * @param leaveOpen 关闭时是否保留基础流打开，默认 false。
     * @throws {TypeError} 基础流或转换器不符合接口要求时抛出。
     */
    public constructor(stream: Stream, transform: CryptoTransform, mode: CryptoStreamMode | "read" | "write", leaveOpen: boolean = false) {
        super();
        if (!(stream instanceof Stream)) {
            throw new TypeError("“stream”必须是 Stream 实例。");
        }
        if (!transform || typeof transform.transformBlock !== "function") {
            throw new TypeError("“transform”必须提供 transformBlock 方法。");
        }
        this.#stream = stream;
        this.#transform = transform;
        this.#mode = resolveMode(mode);
        if (this.#mode === "read")
            this.#inputBuffer = new Uint8Array(16384);
        this.#leaveOpen = !!leaveOpen;
    }
    /**
     * 当前处于读取模式且尚未关闭时为 true。
     * @returns 能从流中读取转换结果时为 `true`。
     */
    public override get canRead(): boolean {
        return this.#mode === "read" && !this.#closed;
    }
    /**
     * 加密流不支持随机定位，始终返回 false。
     * @returns 始终为 `false`。
     */
    public override get canSeek(): boolean {
        return false;
    }
    /**
     * 当前处于写入模式且尚未关闭时为 true。
     * @returns 处于写入模式且流未关闭时为 `true`；不代表最终块尚未写出。
     */
    public override get canWrite(): boolean {
        return this.#mode === "write" && !this.#closed;
    }
    /**
     * 加密后的长度无法预先确定，访问时抛出异常。
     * @returns 不返回长度，访问时始终抛出异常。
     * @throws {EvalError} 访问该属性时始终抛出。
     */
    public override get length(): number {
        throw new EvalError("CryptoStream 不支持获取长度。");
    }
    /**
     * 加密流不维护可查询的位置，访问时抛出异常。
     * @returns 不返回位置，访问时始终抛出异常。
     * @throws {EvalError} 访问该属性时始终抛出。
     */
    public override get position(): number {
        throw new EvalError("CryptoStream 不支持获取位置。");
    }
    /**
     * 加密流不支持设置位置，赋值时抛出异常。
     * @param value 尝试设置的新位置（未使用）。
     * @throws {EvalError} 访问该属性时始终抛出。
     */
    public override set position(value: number) {
        throw new EvalError("CryptoStream 不支持设置位置。");
    }
    /**
     * 获取当前转换器生成的认证标签（例如 AES-GCM 的标签），不支持或尚未生成时为 null。
     * @returns 认证标签的字节数组；转换器未提供标签或读取失败时为 `null`。
     */
    public get authTag(): Uint8Array | null {
        try {
            return this.#transform.getAuthTag?.() ?? null;
        }
        catch {
            return null;
        }
    }
    /**
     * 将转换后的非空字节同步写入基础流。
     * @param data 转换器输出的数据，可能为空。
     */
    #writeOutput(data: Uint8Array | undefined): void {
        if (data && data.length > 0) {
            this.#stream.write(data, 0, data.length);
        }
    }
    /**
     * 将转换后的非空字节异步写入基础流，并响应取消信号。
     * @param data 转换器输出的数据，可能为空。
     * @param signal 可选的取消信号。
     * @returns 基础流完成写入后兑现的 Promise；没有待写数据时立即完成。
     */
    async #writeOutputAsync(data: Uint8Array | undefined, signal?: AbortSignal): Promise<void> {
        if (!data || data.length === 0)
            return;
        const result = await awaitWithSignal(signal ? this.#stream.writeAsync(data, 0, data.length, signal) : this.#stream.writeAsync(data, 0, data.length), signal);
        if (result instanceof Error)
            throw result;
    }
    /**
     * 将转换器输出复制一份加入读出队列，避免后续转换覆盖已缓存数据。
     * @param data 转换器输出的数据，可能为空。
     */
    #enqueueOutput(data: Uint8Array | undefined): void {
        if (data && data.length > 0) {
            this.#outChunks.push(new Uint8Array(data));
        }
    }
    /**
     * 调用转换器的最终块处理；未实现该方法时返回空字节数组。
     * @param input 结束前需追加转换的尾随字节。
     * @returns 最终块输出或异步输出。
     */
    #callFinal(input: Uint8Array): Uint8Array | Promise<Uint8Array> {
        return this.#transform.transformFinalBlock?.(input) ?? new Uint8Array(0);
    }
    /**
     * 仅创建一次写入最终块，避免同步探测与异步重试重复调用转换器。
     * @returns 缓存的最终块字节，或正在生成这些字节的 Promise。
     */
    #finalBlock(): Uint8Array | Promise<Uint8Array> {
        return this.#finalOutput ??= this.#callFinal(new Uint8Array(0));
    }
    /**
     * 从读出队列复制至多 `count` 字节到目标缓冲区，并清理已耗尽的分片。
     * @param buffer 接收明文的目标缓冲区。
     * @param offset 目标缓冲区中的写入起始偏移量。
     * @param count 本次最多复制的字节数。
     * @returns 实际复制的字节数。
     */
    #drainOut(buffer: Uint8Array, offset: number, count: number): number {
        let total = 0;
        while (total < count && this.#outChunks.length > 0) {
            const chunk = this.#outChunks[0];
            const available = chunk.length - this.#outOffset;
            if (available <= 0) {
                this.#outChunks.shift();
                this.#outOffset = 0;
                continue;
            }
            const n = Math.min(count - total, available);
            buffer.set(chunk.subarray(this.#outOffset, this.#outOffset + n), offset + total);
            this.#outOffset += n;
            total += n;
            if (this.#outOffset >= chunk.length) {
                this.#outChunks.shift();
                this.#outOffset = 0;
            }
        }
        return total;
    }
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
    public override write(buffer: Uint8Array, offset: number, count: number): void {
        if (this.#mode !== "write") {
            throw new EvalError("当前加密流处于读取模式，不支持写入。");
        }
        if (!(buffer instanceof Uint8Array)) {
            throw new TypeError("“buffer”必须是 Uint8Array。");
        }
        if (offset < 0 || count < 0 || buffer.length - offset < count) {
            throw new RangeError("“offset”和“count”超出范围。");
        }
        if (this.#closed || this.#finalized || this.#finalOutput) {
            throw new Error("加密流已结束，无法继续写入。");
        }
        if (count === 0)
            return;
        const result = this.#transform.transformBlock(new Uint8Array(buffer.subarray(offset, offset + count)));
        if (isPromise(result)) {
            void Promise.resolve(result).catch(/** 同步写入已报错，接收异步转换稍后可能产生的拒绝。 */ () => { });
            throw new Error("当前加密转换是异步的，请使用 writeAsync()。");
        }
        this.#writeOutput(result);
    }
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
    public override async writeAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<any> {
        if (this.#mode !== "write") {
            throw new EvalError("当前加密流处于读取模式，不支持写入。");
        }
        if (!(buffer instanceof Uint8Array)) {
            throw new TypeError("“buffer”必须是 Uint8Array。");
        }
        if (offset < 0 || count < 0 || buffer.length - offset < count) {
            throw new RangeError("“offset”和“count”超出范围。");
        }
        if (this.#closed || this.#finalized || this.#finalOutput) {
            throw new Error("加密流已结束，无法继续写入。");
        }
        if (count === 0)
            return 0;
        const activeSignal = signal ? AbortSignal.any([signal, this.#closeController.signal]) : this.#closeController.signal;
        if (activeSignal.aborted)
            throw abortError(activeSignal);
        const result = this.#transform.transformBlock(new Uint8Array(buffer.subarray(offset, offset + count)));
        const output = isPromise(result) ? await awaitWithSignal(result, activeSignal) : result;
        if (activeSignal.aborted)
            throw abortError(activeSignal);
        await this.#writeOutputAsync(output, activeSignal);
        return count;
    }
    /**
     * 同步完成加密：写出最终块或认证标签、刷新基础流并标记流已完成。
     * @throws {EvalError} 流不处于写入模式时抛出。
     * @throws {Error} 转换器异步执行时抛出。
     */
    public flushFinalBlock(): void {
        if (this.#mode !== "write") {
            throw new EvalError("仅写入模式的加密流支持结束加密块。");
        }
        if (this.#finalized)
            return;
        if (this.#finishing)
            throw new Error("已有未完成的最终块写入。");
        const result = this.#finalBlock();
        if (isPromise(result)) {
            void Promise.resolve(result).catch(/** 同步收尾已报错，接收最终块生成失败产生的拒绝。 */ () => { });
            throw new Error("当前加密转换是异步的，请使用 flushFinalBlockAsync()。");
        }
        this.#writeOutput(result);
        this.#finalized = true;
        this.#finalOutput = null;
        this.#stream.flush();
    }
    /**
     * 异步完成加密：等待最终块写出并刷新基础流，支持异步转换器与取消操作。
     * @param signal 可选的取消信号。
     * @returns 最终块已写出且基础流刷新完毕后兑现的 Promise；若已收尾则立即完成。
     * @throws {EvalError} 流不处于写入模式时抛出。
     */
    public async flushFinalBlockAsync(signal?: AbortSignal): Promise<void> {
        if (this.#mode !== "write") {
            throw new EvalError("仅写入模式的加密流支持结束加密块。");
        }
        if (this.#finalized)
            return;
        const activeSignal = signal ? AbortSignal.any([signal, this.#closeController.signal]) : this.#closeController.signal;
        if (activeSignal.aborted)
            throw abortError(activeSignal);
        if (this.#finishing)
            throw new Error("已有未完成的最终块写入。");
        this.#finishing = true;
        try {
            const result = this.#finalBlock();
            const output = isPromise(result) ? await awaitWithSignal(result, activeSignal) : result;
            if (activeSignal.aborted)
                throw abortError(activeSignal);
            await this.#writeOutputAsync(output, activeSignal);
            this.#finalized = true;
            this.#finalOutput = null;
            if (activeSignal.aborted)
                throw abortError(activeSignal);
            await awaitWithSignal(this.#stream.flushAsync(), activeSignal);
        }
        finally {
            this.#finishing = false;
        }
    }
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
    public override read(buffer: Uint8Array, offset: number, count: number): number {
        if (this.#mode !== "read") {
            throw new EvalError("当前加密流处于写入模式，不支持读取。");
        }
        if (!(buffer instanceof Uint8Array)) {
            throw new TypeError("“buffer”必须是 Uint8Array。");
        }
        if (offset < 0 || count < 0 || buffer.length - offset < count) {
            throw new RangeError("“offset”和“count”超出范围。");
        }
        if (count === 0)
            return 0;
        if (this.#reading || this.#pendingRead)
            throw new Error("已有未完成的加密读取。");
        let total = 0;
        while (total < count) {
            total += this.#drainOut(buffer, offset + total, count - total);
            if (total >= count || this.#inputEnded)
                break;
            if (!this.#pendingInput) {
                const n = this.#stream.read(this.#inputBuffer, 0, this.#inputBuffer.length);
                this.#pendingInput = this.#inputBuffer.slice(0, Math.max(0, n));
            }
            const result = this.#transformInput();
            if (result) {
                void result.catch(/** 同步读取已报错，接收异步读取稍后可能产生的拒绝。 */ () => { });
                throw new Error("当前加密转换是异步的，请使用 readAsync()。");
            }
        }
        return total;
    }
    /**
     * 接收已经从底层取走的输入；取消只结束调用方等待，不丢弃迟到的数据。
     * @param signal 用于取消底层读取的信号。
     * @returns 本次读取结果处理完毕后兑现的 Promise；流已关闭时丢弃结果。
     */
    async #fetchInput(signal: AbortSignal): Promise<void> {
        const input = this.#inputBuffer;
        const value = await this.#stream.readAsync(input, 0, input.length, signal);
        if (this.#closed)
            return;
        if (value instanceof Error)
            throw value;
        const chunk = typeof value === "number" ? input.subarray(0, value) : value;
        if (chunk?.length || !signal.aborted)
            this.#pendingInput = new Uint8Array(chunk ?? 0);
    }
    /**
     * 取消时不重复执行可能已经更新内部状态的转换。
     * @returns 异步转换时返回跟踪本次操作的 Promise；同步完成时为 `undefined`。
     */
    #transformInput(): Promise<void> | undefined {
        const chunk = this.#pendingInput!;
        this.#pendingInput = null;
        this.#inputEnded = chunk.length === 0;
        const result = this.#inputEnded ? this.#callFinal(chunk) : this.#transform.transformBlock(chunk);
        if (isPromise(result)) {
            return this.#trackRead(Promise.resolve(result).then(/** 仅在流仍打开时缓存异步输出。 @param output 本次转换生成的字节。 */ output => {
                if (!this.#closed)
                    this.#enqueueOutput(output);
            }));
        }
        this.#enqueueOutput(result);
    }
    /**
     * 仅允许一个在途请求，重试不会越过尚未完成的读取或转换。
     * @param operation 正在进行的读取或转换 Promise。
     * @returns 操作结束并清除待处理标记后，以原操作结果完成的 Promise。
     */
    #trackRead(operation: Promise<void>): Promise<void> {
        return this.#pendingRead = operation.finally(/** 无论读取成功还是失败，都解除待处理标记。 */ () => { this.#pendingRead = null; });
    }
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
    public override async readAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<Uint8Array> {
        if (this.#mode !== "read") {
            throw new EvalError("当前加密流处于写入模式，不支持读取。");
        }
        if (!(buffer instanceof Uint8Array)) {
            throw new TypeError("“buffer”必须是 Uint8Array。");
        }
        if (offset < 0 || count < 0 || buffer.length - offset < count) {
            throw new RangeError("“offset”和“count”超出范围。");
        }
        if (count === 0)
            return buffer.slice(offset, offset);
        if (this.#closed)
            return buffer.slice(offset, offset);
        if (this.#reading)
            throw new Error("已有未完成的加密读取。");
        const activeSignal = signal ? AbortSignal.any([signal, this.#closeController.signal]) : this.#closeController.signal;
        this.#reading = true;
        try {
            while (true) {
                if (activeSignal.aborted)
                    throw abortError(activeSignal);
                // 有输出便交付；下一次等待被取消时，调用方不必猜测已读字节数。
                const n = this.#drainOut(buffer, offset, count);
                if (n || (this.#inputEnded && !this.#pendingRead))
                    return buffer.slice(offset, offset + n);
                const pending = this.#pendingRead ?? (this.#pendingInput
                    ? this.#transformInput()
                    : this.#trackRead(this.#fetchInput(activeSignal)));
                if (pending)
                    await awaitWithSignal(pending, activeSignal);
            }
        }
        finally {
            this.#reading = false;
        }
    }
    /**
     * 写入模式下刷新基础流中已输出的加密数据，读取模式不执行任何操作。
     */
    public override flush(): void {
        if (this.#mode === "write") {
            this.#stream.flush();
        }
    }
    /**
     * 尝试定位加密流；由于数据位置与明密文映射不可随机访问，始终抛出异常。
     * @param offset 相对原点的偏移量（未使用）。
     * @param origin 定位原点（未使用）。
     * @returns 不会正常返回。
     * @throws {EvalError} 调用时始终抛出。
     */
    public override seek(offset: number, origin: any): number {
        throw new EvalError("CryptoStream 不支持查找。");
    }
    /**
     * 尝试设置加密流长度；加密流不支持调整长度，始终抛出异常。
     * @param value 目标长度（未使用）。
     * @throws {EvalError} 调用时始终抛出。
     */
    public override setLength(value: number): void {
        throw new EvalError("CryptoStream 不支持设置长度。");
    }
    /**
     * 使用内置对称算法或已有算法实例创建加密流，并按选项配置算法。
     * @param stream 提供或接收数据的基础流。
     * @param mode 读取（解密）或写入（加密）模式。
     * @param algorithm 算法名称（如 `"AES"`、`"DES"`、`"TripleDES"`、`"RC2"`）或 {@link SymmetricAlgorithm} 实例。
     * @param options 可选的密钥、IV、工作模式、填充及流生命周期选项。
     * @returns 已绑定加密或解密转换器的新加密流。
     * @throws {TypeError} 基础流、模式或算法无效时抛出。
     */
    public static create(stream: Stream, mode: CryptoStreamMode | "read" | "write", algorithm: string | SymmetricAlgorithm, options?: CryptoStreamCreateOptions): CryptoStream {
        if (!(stream instanceof Stream)) {
            throw new TypeError("“stream”必须是 Stream 实例。");
        }
        const modeKey = resolveMode(mode);
        const algorithmInstance = typeof algorithm === "string" ? createSymmetricAlgorithm(algorithm) : algorithm;
        if (!(algorithmInstance instanceof SymmetricAlgorithm)) {
            throw new TypeError("“algorithm”必须是算法名称或 SymmetricAlgorithm 实例。");
        }
        const opts = options ?? {};
        if (opts.key !== undefined)
            algorithmInstance.key = opts.key;
        if (opts.iv !== undefined)
            algorithmInstance.iv = opts.iv;
        if (opts.mode !== undefined)
            algorithmInstance.mode = opts.mode;
        if (opts.padding !== undefined)
            algorithmInstance.padding = opts.padding;
        const transform = modeKey === "write" ? algorithmInstance.createEncryptor() : algorithmInstance.createDecryptor();
        return new CryptoStream(stream, transform, modeKey, !!opts.leaveOpen);
    }
    /**
     * 释放加密流；写入模式下先同步输出最终块，再按 `leaveOpen` 决定是否关闭基础流。
     * @throws {Error} 写入模式使用异步转换器、无法同步完成收尾时抛出。
     */
    public override [Symbol.dispose](): void {
        if (this.#closed)
            return;
        try {
            if (this.#mode === "write" && !this.#finalized && !this.#finishing) {
                this.flushFinalBlock();
            }
        }
        finally {
            // 同步调用碰到异步收尾时，保留该调用结果供 closeAsync 继续处理。
            if (this.#finishing || !isPromise(this.#finalOutput)) {
                this.#closed = true;
                this.#closeController.abort();
                try {
                    if (!this.#leaveOpen)
                        this.#stream.close();
                }
                finally {
                    this.#release();
                }
            }
        }
    }
    /** 即使底层关闭失败，也断开对基础流、转换器和所有中间结果的引用。 */
    #release(): void {
        this.#inputBuffer.fill(0);
        for (const chunk of this.#outChunks)
            chunk.fill(0);
        this.#outChunks.length = 0;
        this.#outOffset = 0;
        this.#pendingInput = null;
        this.#pendingRead = null;
        this.#finalOutput = null;
        this.#inputBuffer = new Uint8Array(0);
        this.#stream = Stream.null;
        this.#transform = {
            /** 转换一个输入数据块（或流片段）。 */
            transformBlock: /** 替换已经释放的转换器。 @returns 不包含任何数据的空数组。 */ () => new Uint8Array(0)
        };
        setDisposeStatus(this);
    }
    /**
     * 异步关闭加密流；写入模式下等待最终块输出，并按 `leaveOpen` 决定是否关闭基础流。
     * @returns 本次关闭及资源释放完成后兑现的 Promise；流已关闭时立即完成。
     */
    public async closeAsync(): Promise<void> {
        if (this.#closed)
            return;
        this.#closed = true;
        this.#closeController.abort();
        try {
            if (this.#mode === "write" && !this.#finalized && !this.#finishing) {
                const result = this.#finalBlock();
                const output = isPromise(result) ? await result : result;
                await this.#writeOutputAsync(output);
                this.#finalized = true;
                await this.#stream.flushAsync();
            }
        }
        finally {
            try {
                if (!this.#leaveOpen)
                    await this.#stream[Symbol.asyncDispose]();
            }
            finally {
                this.#release();
            }
        }
    }
}
