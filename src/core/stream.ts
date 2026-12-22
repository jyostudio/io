import overload from "@jyostudio/overload";
import { checkSetterType } from "@jyostudio/overload/decorator";
import { setDisposeStatus, hideStaticOverloads } from "../internal/utils.js";
import { WaitQueue } from "../internal/async-wait-queue.js";
import SeekOrigin from "./seek-origin.js";
/**
 * 根据取消信号创建取消错误。若信号已中止且其原因是 `Error`，直接复用该原因；否则创建
 * `name` 为 `"AbortError"`、消息为“操作已取消。”的新错误。
 * @param signal 可选的取消信号；已中止且带有 `Error` 类型原因时，该原因会被原样复用。
 * @returns 表示操作已取消的 `Error`；未提供信号或信号原因不是 `Error` 时为默认的 `AbortError`。
 */
function createAbortError(signal?: AbortSignal): Error {
    if (signal && signal.reason instanceof Error)
        return signal.reason;
    const error = new Error("操作已取消。");
    error.name = "AbortError";
    return error;
}
/**
 * 让底层 Promise 与取消信号竞速。信号已经中止时立即拒绝并吞掉底层 Promise 的后续拒绝；
 * 否则监听一次 `abort`，在底层 Promise 完成或失败时移除监听。取消只影响等待结果，
 * 不会撤销不支持取消的底层异步操作。
 * @template T 底层 Promise 的兑现值类型。
 * @param promise 正在等待的底层异步操作；取消后它仍可能继续执行。
 * @param signal 可选的取消信号；中止时以该信号对应的取消错误拒绝返回的 Promise。
 * @returns 与 `promise` 同步兑现或拒绝，并被 `signal` 提前取消的 Promise。
 */
function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!signal)
        return promise;
    if (signal.aborted) {
        void promise.catch(/** 接收取消后迟到的拒绝，避免出现未处理的异常。 */ () => { });
        return Promise.reject(createAbortError(signal));
    }
    return new Promise<T>(
        /**
         * 等待底层操作和取消信号中先到达的一方。
         * @param resolve 交付底层操作结果。
         * @param reject 传递取消或底层失败原因。
         */
        (resolve, reject) => {
            /**
             * 响应取消信号的监听器：用信号对应的取消错误拒绝外层竞速 Promise。
             */
            const onAbort = (): void => reject(createAbortError(signal));
            signal.addEventListener("abort", onAbort, {
                /** 取消后自动移除该监听，防止重复拒绝等待。 */
                once: true
            });
            promise.then(
                /**
                 * 成功时解绑取消监听并转发结果。
                 * @param value 底层操作的返回值。
                 */
                value => { signal.removeEventListener("abort", onAbort); resolve(value); },
                /**
                 * 失败时解绑取消监听并转发异常。
                 * @param error 底层操作的拒绝原因。
                 */
                error => { signal.removeEventListener("abort", onAbort); reject(error); });
        });
}
/**
 * 检查取消信号是否已经中止；中止时同步抛出该信号对应的取消错误。
 * @param signal 可选的取消信号；未提供或尚未中止时正常返回。
 * @throws {Error} 信号已中止时抛出 `signal.reason`（若为 `Error`）或默认 `AbortError`。
 */
function checkAbort(signal?: AbortSignal): void {
    if (signal?.aborted)
        throw createAbortError(signal);
}
// 不向运行时重载传入显式 undefined。第三方流可能不响应取消，故保留取消等待的兜底。
/**
 * 在可选取消信号的约束下从流读取一段字节。调用前先同步检查取消状态；提供信号时，
 * 用 `raceAbort` 包裹底层的异步读取，避免不响应 `signal` 的第三方流阻塞取消等待。
 * 底层读取仍可能迟到完成，单次读取是否真正中止取决于流实现是否支持取消。
 * @param stream 要读取的源流。
 * @param buffer 接收读取数据的字节数组。
 * @param offset 写入 `buffer` 的起始字节偏移量。
 * @param count 本次最多读取的字节数。
 * @param signal 可选的取消信号；中止时使返回的 Promise 以取消错误拒绝。
 * @returns 底层 `readAsync` 的结果；有信号时会额外响应取消事件。
 */
function readPart(stream: Stream, buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<any> {
    checkAbort(signal);
    return signal ? raceAbort(Promise.resolve(stream.readAsync(buffer, offset, count, signal)), signal)
        : stream.readAsync(buffer, offset, count);
}
/**
 * 在可选取消信号的约束下向流写入一段字节。调用前先同步检查取消状态；提供信号时，
 * 用 `raceAbort` 包裹底层的异步写入，保证不响应 `signal` 的目标流也不会阻塞取消等待。
 * 取消后底层写入可能仍会完成，是否可撤销取决于目标流实现。
 * @param stream 要写入的目标流。
 * @param buffer 提供待写入数据的字节数组。
 * @param offset 从 `buffer` 开始读取数据的起始字节偏移量。
 * @param count 本次最多写入的字节数。
 * @param signal 可选的取消信号；中止时使返回的 Promise 以取消错误拒绝。
 * @returns 底层 `writeAsync` 的结果；有信号时会额外响应取消事件。
 */
function writePart(stream: Stream, buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<any> {
    checkAbort(signal);
    return signal ? raceAbort(Promise.resolve(stream.writeAsync(buffer, offset, count, signal)), signal)
        : stream.writeAsync(buffer, offset, count);
}
/**
 * 为 Node 风格事件目标注册监听器，并返回幂等的移除函数。优先使用 `on`/`off`，
 * 缺少时分别回退到一次性的 `once` 与 `removeListener`；不支持事件接口时立即抛出类型错误。
 * @param target 支持 `on`（或 `once`）以及 `off`（或 `removeListener`）的事件目标。
 * @param event 要监听的事件名称，例如 `drain`、`finish`、`error`、`close`。
 * @param listener 事件触发时调用的回调函数。
 * @returns 用于移除本次注册监听器的函数。
 * @throws {TypeError} 目标不提供可用的事件注册与移除方法时抛出。
 */
function onNode(target: any, event: string, listener: (/** 事件触发时由目标传入的所有实参。 */ ...args: any[]) => void): () => void {
    const on = target.on ?? target.once;
    const off = target.off ?? target.removeListener;
    if (typeof on !== "function" || typeof off !== "function")
        throw new TypeError("目标流不支持事件监听和移除。");
    on.call(target, event, listener);
    return /** 移除本次注册的事件监听器。 */ () => off.call(target, event, listener);
}
/**
 * 等待 Node 风格可写流发出指定事件（`drain` 或 `finish`），并同时监听 `error`、`close`
 * 与取消信号。目标已经销毁或关闭时直接拒绝；在全部监听就绪后才执行可选动作，
 * 避免动作同步触发事件时漏接。任一终止路径都会清理所有监听器。
 * @param target Node 风格事件目标，例如可写流。
 * @param event 表示写入可继续或结束完成的成功事件：`"drain"` 或 `"finish"`。
 * @param signal 可选的取消信号；中止时以取消错误拒绝等待。
 * @param action 监听器全部注册后执行的可选动作，例如调用目标的 `end()`。
 * @returns 成功事件到达时兑现、发生错误/提前关闭/已关闭或取消时拒绝的 Promise。
 */
function waitNode(target: any, event: "drain" | "finish", signal?: AbortSignal, action?: () => void): Promise<void> {
    return new Promise<void>(
        /**
         * 先注册成功、失败和取消监听，再执行可选动作。
         * @param resolve 收到目标事件时结束等待。
         * @param reject 传递错误、提前关闭或取消原因。
         */
        (resolve, reject) => {
            checkAbort(signal);
            if (target.destroyed || target.closed)
                throw new Error("目标流已关闭。");
            /** 清除等待期间注册的成功、错误和关闭事件监听器。 */
            const cleanups: Array<() => void> = [];
            /**
             * 清理本次等待注册的全部资源：移除取消监听、事件监听以及调用方清理函数。
             * 通过 `splice` 取走回调和监听，重复调用不会重复解绑。
             */
            const cleanup = (): void => {
                signal?.removeEventListener("abort", abort);
                for (const off of cleanups.splice(0))
                    off();
            };
            /**
             * 以统一方式结束等待：先清理监听，再把非 `Error` 的拒绝原因包装为 `Error` 后拒绝。
             * @param error 导致等待失败的原因；可以是任意值。
             */
            const fail = (error: unknown): void => { cleanup(); reject(error instanceof Error ? error : new Error(String(error))); };
            /**
             * 响应取消信号的监听器：以信号对应的取消错误结束等待。
             */
            const abort = (): void => fail(createAbortError(signal));
            try {
                signal?.addEventListener("abort", abort, {
                    /** 仅响应第一次取消，随后自动移除监听器。 */
                    once: true
                });
                cleanups.push(onNode(target, event, /** 收到目标事件后清理监听并结束等待。 */ () => { cleanup(); resolve(); }));
                cleanups.push(onNode(target, "error", fail));
                cleanups.push(onNode(target, "close", /** 在目标事件到达前关闭时报告失败。 */ () => fail(new Error("目标流提前关闭。"))));
                action?.();
            }
            catch (error) {
                fail(error);
            }
        });
}
/**
 * 校验缓冲区视图及读写区间是否合法。要求 `buffer` 为 `Uint8Array`，`offset` 与 `count`
 * 均为非负整数，且区间 `[offset, offset + count)` 不超出缓冲区长度。
 * @param buffer 待校验的字节数组。
 * @param offset 起始字节偏移量，必须为非负整数。
 * @param count 要处理的字节数，必须为非负整数。
 * @throws {TypeError} `buffer` 不是 `Uint8Array` 时抛出。
 * @throws {RangeError} `offset`、`count` 非整数、为负数或区间越界时抛出。
 */
function validateRange(buffer: Uint8Array, offset: number, count: number): void {
    if (!(buffer instanceof Uint8Array))
        throw new TypeError("“buffer”必须是 Uint8Array。");
    if (!Number.isInteger(offset) || !Number.isInteger(count) || offset < 0 || count < 0 || offset + count > buffer.length) {
        throw new RangeError("“offset”和“count”超出范围。");
    }
}
/**
 * 将读取到的数据块规范化为 `Uint8Array` 视图。字节视图保留原底层缓冲区且不复制；
 * 字符串按 UTF-8 编码；`Blob` 异步读取其全部字节；`null`/`undefined` 返回 `null`。
 * @param chunk 待规范化数据块，可为 `Uint8Array`、`ArrayBuffer`、`SharedArrayBuffer`、
 * 其他 `ArrayBufferView`、字符串或 `Blob`。
 * @returns 规范化后的字节视图；`null` 或 `undefined` 返回 `null`。
 * @throws {TypeError} 数据块类型不受支持时抛出。
 */
async function normalizeChunk(chunk: any): Promise<Uint8Array | null> {
    if (chunk === null || chunk === undefined)
        return null;
    if (chunk instanceof Uint8Array)
        return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    if (chunk instanceof ArrayBuffer)
        return new Uint8Array(chunk);
    if (typeof SharedArrayBuffer !== "undefined" && chunk instanceof SharedArrayBuffer)
        return new Uint8Array(chunk);
    if (ArrayBuffer.isView(chunk))
        return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    if (typeof chunk === "string")
        return new TextEncoder().encode(chunk);
    if (typeof Blob !== "undefined" && chunk instanceof Blob)
        return new Uint8Array(await chunk.arrayBuffer());
    throw new TypeError("流数据块必须是 Uint8Array、ArrayBuffer、视图或字符串。");
}
/**
 * 为异步可读源创建统一的异步迭代器。依次识别：带 `getReader` 的 ReadableStream（返回的
 * 迭代器在提前 `return()` 时会尽力取消 reader 并释放锁）、原生异步迭代器、带 `body`
 * 的响应对象（递归适配其 body），以及仅提供 `arrayBuffer()` 的 Blob/Response（只产出一次）。
 * `return()` 的取消是尽力而为且不等待完成，无法保证阻止不响应取消的底层读取。
 * @param source 异步可读源对象。
 * @returns 提供 `next` 以及（对 reader 源）`return` 的异步迭代器。
 * @throws {TypeError} 对象不提供任何受支持的异步读取接口时抛出。
 */
function createAsyncIterator(source: any): AsyncIterator<any> {
    if (source && typeof source.getReader === "function") {
        const reader = source.getReader();
        let released = false;
        /** 释放读取器锁；若读取尚未结束，保留未释放状态以便稍后重试。 */
        const release = (): void => {
            if (released) return;
            try {
                reader.releaseLock?.();
                released = true;
            }
            catch { /* 尚有未完成的读取时，等它结束后重试 */ }
        };
        return {
            /**
             * 从 reader 读取下一块数据。读取完成或读取被标记为结束时释放 reader 锁；
             * 读取失败时也尽力释放锁，再向上传播原始错误。
             * @returns 解析为包含 `{ value, done }` 的迭代结果的 Promise。
             */
            async next() {
                try {
                    const result = await reader.read();
                    if (result.done)
                        release();
                    return {
                        /** 读取器交付的原始数据块。 */
                        value: result.value,
                        /** 将底层结束标志转换为布尔值。 */
                        done: !!result.done
                    };
                }
                catch (error) {
                    release();
                    throw error;
                }
            },
            /**
             * 提前结束迭代：异步发起 `reader.cancel()` 并故意不等待其完成，随后尽力释放锁，
             * 忽略取消或释放过程中抛出的错误，始终返回已结束的迭代结果。
             * @returns 始终解析为 `{ value: undefined, done: true }` 的 Promise。
             */
            async return() {
                try {
                    if (!released)
                        void Promise.resolve(reader.cancel?.()).catch(/** 忽略读取器异步取消失败，仍按提前结束处理。 */ () => { });
                }
                catch { /* 忽略取消错误 */ }
                release();
                return {
                    /** 提前结束时不再提供数据块。 */
                    value: undefined,
                    /** 通知调用方停止拉取。 */
                    done: true
                };
            }
        };
    }
    if (source && typeof source[Symbol.asyncIterator] === "function")
        return source[Symbol.asyncIterator]();
    if (source && typeof source.body === "object" && source.body !== null && (typeof source.body[Symbol.asyncIterator] === "function" || typeof source.body.getReader === "function")) {
        return createAsyncIterator(source.body);
    }
    if (source && typeof source.arrayBuffer === "function") {
        let loaded = false;
        return {
            /**
             * 仅在首次调用时异步调用源的 `arrayBuffer()` 并返回全部字节；后续调用直接结束。
             * @returns 首次解析为包含完整字节的未结束结果，之后解析为 `done: true` 的 Promise。
             */
            async next() {
                if (loaded)
                    return {
                        /** 单次读取源的内容已经交付。 */
                        value: undefined,
                        /** 标记该源不再有后续数据。 */
                        done: true
                    };
                loaded = true;
                return {
                    /** 一次性读取的全部内容，以字节视图交付。 */
                    value: new Uint8Array(await source.arrayBuffer()),
                    /** 本次仍有数据，下一次拉取才报告结束。 */
                    done: false
                };
            }
        };
    }
    throw new TypeError("source 必须是 Stream、Uint8Array/ArrayBuffer/字符串，或提供异步迭代/Readable 接口的对象。");
}
/**
 * 字节序列的抽象基类。定义同步/异步读取、写入、复制、定位、超时与释放等统一接口；
 * 派生类负责实现具体存储与传输机制。基类不维护读写缓冲区：同步读写由派生类决定
 * 是否阻塞或背压，默认异步适配把同步能力包装为结果 Promise，并以 `Error` 值兑现失败。
 */
export default abstract class Stream {
    /**
     * 惰性缓存的空流单例；首次访问 `Stream.null` 时创建，之后所有调用共享同一实例。
     */
    static #nullStreamInstance: Stream | null = null;
    /**
     * 同步复制、异步复制、异步迭代和管道默认使用的临时字节缓冲区大小（81920 字节，即 80 KiB）。
     */
    static #DEFAULT_COPY_BUFFER_SIZE = 81920;
    /**
     * 获取无后备存储的空流单例。写入会被丢弃，读取立即到达流末尾，位置与长度恒为 0。
     * @returns 共享的只读/可写空流实例。
     */
    public static get null(): Stream {
        return this.#nullStreamInstance ??= new NullStream();
    }
    /**
     * 指示当前流是否支持读写超时。基类默认不支持，派生流可重写为 `true` 并实现对应超时逻辑。
     * @returns 支持超时时为 `true`，否则为 `false`。
     */
    public get canTimeout(): boolean {
        return false;
    }
    /**
     * 指示当前流是否可读取。派生类需在重写中反映其打开、结束和缓冲状态。
     * @returns 可读取时为 `true`，否则为 `false`。
     */
    public abstract get canRead(): boolean;
    /**
     * 指示当前流是否支持随机定位（`seek` 与改写位置）。
     * @returns 支持定位时为 `true`，否则为 `false`。
     */
    public abstract get canSeek(): boolean;
    /**
     * 指示当前流当前是否可写入。派生类需结合打开状态、缓存上限或背压状态作出判断。
     * @returns 可写入时为 `true`，否则为 `false`。
     */
    public abstract get canWrite(): boolean;
    /**
     * 获取当前流的总长度（字节）。不可获取长度的派生流应抛出异常。
     * @returns 以字节为单位的流长度。
     */
    public abstract get length(): number;
    /**
     * 获取当前读写游标在流中的字节位置。
     * @returns 当前字节位置。
     */
    public abstract get position(): number;
    /**
     * 设置当前读写游标在流中的字节位置；派生类负责校验位置有效性。
     * @param value 新的字节位置。
     */
    public abstract set position(value: number);
    /**
     * 获取异步读取等待超时（毫秒）；具体含义由支持超时的派生流定义。
     * 基类不支持读取超时，访问时抛出 `EvalError`。
     * @returns 读取超时毫秒数。
     * @throws {EvalError} 当前流不支持读取超时时抛出。
     */
    public get readTimeout(): number {
        throw new EvalError("当前流不支持读取超时。");
    }
    /**
     * 设置异步读取等待超时（毫秒）。基类在参数非负时仍以“不支持”错误拒绝，参数为负数时
     * 优先抛出范围错误。
     * @param value 读取超时毫秒数，不能为负数。
     * @throws {RangeError} `value` 小于 0 时抛出。
     * @throws {EvalError} 当前流不支持读取超时时抛出。
     */
    public set readTimeout(value: number) {
        if (value < 0) {
            throw new RangeError("“value”不能小于 0。");
        }
        throw new EvalError("当前流不支持读取超时。");
    }
    /**
     * 获取异步写入等待超时（毫秒）；具体含义由支持超时的派生流定义。
     * 基类不支持写入超时，访问时抛出 `EvalError`。
     * @returns 写入超时毫秒数。
     * @throws {EvalError} 当前流不支持写入超时时抛出。
     */
    public get writeTimeout(): number {
        throw new EvalError("当前流不支持写入超时。");
    }
    /**
     * 设置异步写入等待超时（毫秒）。基类在参数非负时仍以“不支持”错误拒绝，参数为负数时
     * 优先抛出范围错误。
     * @param value 写入超时毫秒数，不能为负数。
     * @throws {RangeError} `value` 小于 0 时抛出。
     * @throws {EvalError} 当前流不支持写入超时时抛出。
     */
    public set writeTimeout(value: number) {
        if (value < 0) {
            throw new RangeError("“value”不能小于 0。");
        }
        throw new EvalError("当前流不支持写入超时。");
    }
    /**
     * 派生类构造器无参重载的声明签名；供类型系统匹配 `super()` 调用，
     * 不包含运行时实现。
     */
    protected constructor();
    /**
     * 初始化派生流实例。禁止直接实例化抽象基类 `Stream`，并把构造参数交给空参数重载表验证。
     * @param params 传给构造重载解析器的参数；基类仅接受空参数列表，派生类不应依赖额外参数。
     * @throws {EvalError} 试图直接 `new Stream()` 时抛出。
     */
    protected constructor(...params: any) {
        if (new.target === Stream) {
            throw new EvalError("无法创建抽象类“Stream”的实例。");
        }
        Stream.streamConstructorOverload.apply(this, params);
    }
    /**
     * 基类构造器的空参数重载表，用于在派生类调用 `super()` 时统一校验参数列表。
     */
    private static readonly streamConstructorOverload = overload([], /** 匹配基类的无参构造，不分配额外资源。 */ () => { }).compile();
    /**
     * 异步读取当前流中的字节，并返回包含所读数据的副本。派生流可重写以提供真正的非阻塞
     * 读取、背压等待和取消；基类默认实现只是把同步 `read` 包装为已兑现的 Promise：
     * 能力不足、区间越界、到达流末尾或读取抛错时以 `Error` 值兑现而非拒绝；已取消的
     * `signal` 也以 `AbortError` 值兑现。调用方应将兑现的 `Error` 视为失败。
     * @param buffer 用于接收读取数据的字节数组；默认实现不会直接写入此缓冲区，而是返回所读片段的副本。
     * @param offset 从 `buffer` 开始存储读取数据的零基字节偏移量。
     * @param count 本次最多读取的字节数。
     * @param signal 可选的取消信号；默认实现仅在开始前检查其是否已中止，不会中途打断同步读取。
     * @returns 解析为读取到的 `Uint8Array` 副本、空结果或错误对象的 Promise；具体派生实现也可能直接拒绝。
     */
    public readAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<any>;
    /**
     * 按参数个数选择是否在读取前检查取消信号。
     * @param params 与公开重载一致的参数列表：`buffer`、`offset`、`count` 及可选的 `signal`。
     * @returns 匹配重载返回的读取结果 Promise。
     */
    public readAsync(...params: any): any {
        return Stream.streamReadAsyncOverload.apply(this, params);
    }
    /**
     * `readAsync` 的重载表：三参数签名把同步 `read` 适配为结果 Promise；
     * 四参数签名先检查取消状态，已取消时以 `AbortError` 值兑现，否则委托三参数路径。
     */
    private static readonly streamReadAsyncOverload = overload()
        .add([Uint8Array, Number, Number],
            /**
             * 同步读取指定区间，以实际字节切片或错误值兑现结果。
             * @param this 当前字节流实例。
             * @param buffer 接收读取结果的字节数组。
             * @param offset 目标数组的起始字节下标。
             * @param count 请求读取的字节数。
             */
            function (this: Stream, buffer: Uint8Array, offset: number, count: number): Promise<any> {
                return new Promise(
                    /**
                     * 将同步读取包装为字节切片或错误值。
                     * @param resolve 交付已读字节或读取错误。
                     */
                    (resolve) => {
                        if (!this.canRead) {
                            resolve(new EvalError("当前流不支持读取。"));
                            return;
                        }
                        if (offset < 0 || count < 0 || offset + count > buffer.length) {
                            resolve(new RangeError("“offset”和“count”超出范围。"));
                            return;
                        }
                        try {
                            const bytesRead = this.read(buffer, offset, count);
                            if (bytesRead < 0) {
                                resolve(new RangeError("流已到达结尾。"));
                                return;
                            }
                            resolve(buffer.slice(offset, offset + bytesRead));
                        }
                        catch (error) {
                            resolve(error);
                        }
                    });
            })
        .add([Uint8Array, Number, Number, Object],
            /**
             * 先检查取消信号，再委托不带信号的读取重载。
             * @param this 当前字节流实例。
             * @param buffer 接收读取结果的字节数组。
             * @param offset 目标数组的起始字节下标。
             * @param count 请求读取的字节数。
             * @param signal 开始读写前检查的取消信号。
             */
            function (this: Stream, buffer: Uint8Array, offset: number, count: number, signal: any): Promise<any> {
                if (signal && signal.aborted) {
                    const error = signal.reason instanceof Error ? signal.reason : Object.assign(new Error("操作已取消。"), {
                        /** 将已取消的读取标记为标准取消错误。 */
                        name: "AbortError"
                    });
                    return Promise.resolve(error);
                }
                return this.readAsync(buffer, offset, count);
            }).compile();
    /**
     * 异步将字节写入当前流。派生流可重写以等待背压或网络发送；基类默认实现把同步 `write`
     * 包装为已兑现的 Promise：成功时以写入字节数（`count`）兑现，能力不足、区间越界、
     * 写入异常或已取消的 `signal` 则以 `Error` 值兑现而非拒绝。调用方应检查兑现值是否为错误。
     * @param buffer 提供待写入数据的字节数组。
     * @param offset 从 `buffer` 读取待写入数据的零基字节偏移量。
     * @param count 要写入的字节数。
     * @param signal 可选的取消信号；默认实现仅在开始前检查其是否已中止，不会中途打断同步写入。
     * @returns 解析为成功写入字节数或错误对象的 Promise；具体派生实现也可能直接拒绝。
     */
    public writeAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<any>;
    /**
     * 按参数个数选择是否在写入前检查取消信号。
     * @param params 与公开重载一致的参数列表：`buffer`、`offset`、`count` 及可选的 `signal`。
     * @returns 匹配重载返回的写入结果 Promise。
     */
    public writeAsync(...params: any): any {
        return Stream.streamWriteAsyncOverload.apply(this, params);
    }
    /**
     * `writeAsync` 的重载表：三参数签名执行同步写入并产出字节数或错误对象；
     * 四参数签名先检查取消状态，已取消时以 `AbortError` 值兑现，否则委托三参数路径。
     */
    private static readonly streamWriteAsyncOverload = overload()
        .add([Uint8Array, Number, Number],
            /**
             * 同步写入指定区间，以写入字节数或错误值兑现结果。
             * @param this 当前字节流实例。
             * @param buffer 提供待写内容的字节数组。
             * @param offset 源数组的起始字节下标。
             * @param count 要写入的字节数。
             */
            function (this: Stream, buffer: Uint8Array, offset: number, count: number): Promise<any> {
                return new Promise(
                    /**
                     * 将同步写入包装为写入计数或错误值。
                     * @param resolve 交付已写字节数或写入错误。
                     */
                    (resolve) => {
                        if (!this.canWrite) {
                            resolve(new EvalError("当前流不支持写入。"));
                            return;
                        }
                        if (offset < 0 || count < 0 || offset + count > buffer.length) {
                            resolve(new RangeError("“offset”和“count”超出范围。"));
                            return;
                        }
                        try {
                            this.write(buffer, offset, count);
                            resolve(count);
                        }
                        catch (error) {
                            resolve(error);
                        }
                    });
            })
        .add([Uint8Array, Number, Number, Object],
            /**
             * 先检查取消信号，再委托不带信号的写入重载。
             * @param this 当前字节流实例。
             * @param buffer 提供待写内容的字节数组。
             * @param offset 源数组的起始字节下标。
             * @param count 要写入的字节数。
             * @param signal 开始读写前检查的取消信号。
             */
            function (this: Stream, buffer: Uint8Array, offset: number, count: number, signal: any): Promise<any> {
                if (signal && signal.aborted) {
                    const error = signal.reason instanceof Error ? signal.reason : Object.assign(new Error("操作已取消。"), {
                        /** 将已取消的写入标记为标准取消错误。 */
                        name: "AbortError"
                    });
                    return Promise.resolve(error);
                }
                return this.writeAsync(buffer, offset, count);
            }).compile();
    /**
     * 同步从当前流读取全部剩余字节并写入目标流，直到 `read` 返回 0。内部使用默认的
     * 81920 字节缓冲区循环执行“读取一块、写入一块”，因此目标流的同步写入必须自行处理
     * 或接受其背压语义；复制过程不可取消。
     * @param destination 接收复制内容的目标流。
     * @throws {Error} 当前流或目标流已关闭、当前流不可读或目标流不可写时抛出。
     */
    public copyTo(destination: Stream): void;
    /**
     * 使用指定大小的临时缓冲区同步复制剩余字节到目标流。每轮最多读取 `bufferSize` 字节
     * 并立即同步写入，直到源流返回 0 或少于请求的字节数后下一轮返回 0；过程不可取消。
     * @param destination 接收复制内容的目标流。
     * @param bufferSize 临时缓冲区大小（字节），必须大于 0。
     * @throws {RangeError} `bufferSize` 小于等于 0 时抛出。
     * @throws {Error} 当前流或目标流已关闭、当前流不可读或目标流不可写时抛出。
     */
    public copyTo(destination: Stream, bufferSize: number): void;
    /**
     * `copyTo` 的可变参数派发入口，根据参数个数选择使用默认缓冲或自定义缓冲的同步复制重载。
     * @param params 目标流，或目标流加一个正数缓冲区大小。
     * @returns 同步复制完成后的返回值（无实际返回值）。
     */
    public copyTo(...params: any): any {
        return Stream.streamCopyToOverload.apply(this, params);
    }
    /**
     * `copyTo` 的重载表：单参数调用采用默认 80 KiB 缓冲区；双参数调用先校验缓冲大小及
     * 源/目标流的可读写状态，再分配缓冲区循环执行同步读取和写入，直到源流没有更多字节。
     */
    private static readonly streamCopyToOverload = overload()
        .add([Stream],
            /**
             * 使用默认缓冲区复制剩余字节。
             * @param this 当前字节流实例。
             * @param destination 接收剩余字节的可写流。
             */
            function (this: Stream, destination: Stream): void {
                return this.copyTo(destination, Stream.#DEFAULT_COPY_BUFFER_SIZE);
            })
        .add([Stream, Number],
            /**
             * 检查读写能力后分块复制，直到源流不再返回数据。
             * @param this 当前字节流实例。
             * @param destination 接收剩余字节的可写流。
             * @param bufferSize 每次复制使用的临时缓冲区字节数。
             */
            function (this: Stream, destination: Stream, bufferSize: number): void {
                if (bufferSize <= 0) {
                    throw new RangeError("缓冲区大小必须大于 0。");
                }
                if (!this.canRead && !this.canWrite) {
                    throw new Error("流已关闭，无法进行读取或写入操作。");
                }
                if (!destination.canRead && !destination.canWrite) {
                    throw new Error("目标流已关闭，无法进行读取或写入操作。");
                }
                if (!this.canRead) {
                    throw new Error("当前流不支持读取操作。");
                }
                if (!destination.canWrite) {
                    throw new Error("目标流不支持写入操作。");
                }
                const buffer = new Uint8Array(bufferSize);
                let bytesRead = 0;
                while ((bytesRead = this.read(buffer, 0, bufferSize)) > 0) {
                    destination.write(buffer, 0, bytesRead);
                }
            }).compile();
    /**
     * 异步将当前流中的字节逐块复制到目标流。每轮先等待源流读取至多 `bufferSize` 字节，
     * 再等待目标流写完这一块后才读取下一块，形成顺序反压；若读取或写入结果为 `Error`
     * 值则将其作为异常抛出。取消信号同时传递给读、写操作，并在每块开始前检查；
     * 第三方流若忽略取消信号，底层 I/O 仍可能迟到完成。
     * @param destination 接收字节的目标流，必须可写。
     * @param bufferSize 每轮使用的临时 `Uint8Array` 大小（字节），默认为 81920。
     * @param signal 可选的取消信号；在读写前及等待读写期间中止时以取消错误拒绝。
     * @returns 所有字节复制完成后兑现的 Promise。
     * @throws {TypeError} `destination` 不是 `Stream` 时抛出。
     * @throws {RangeError} `bufferSize` 不是正整数时抛出。
     * @throws {EvalError} 当前流不可读或目标流不可写时抛出。
     * @throws {Error} 读写返回错误值、底层操作失败或被取消时抛出。
     */
    public async copyToAsync(destination: Stream, bufferSize: number = Stream.#DEFAULT_COPY_BUFFER_SIZE, signal?: AbortSignal): Promise<void> {
        if (!(destination instanceof Stream))
            throw new TypeError("“destination”必须是 Stream。");
        if (!Number.isInteger(bufferSize) || bufferSize <= 0)
            throw new RangeError("缓冲区大小必须大于 0。");
        if (!this.canRead)
            throw new EvalError("当前流不支持读取操作。");
        if (!destination.canWrite)
            throw new EvalError("目标流不支持写入操作。");
        checkAbort(signal);
        const buffer = new Uint8Array(bufferSize);
        while (true) {
            const readResult = await readPart(this, buffer, 0, bufferSize, signal);
            if (readResult instanceof Error)
                throw readResult;
            const bytesRead = typeof readResult === "number" ? readResult : readResult?.length ?? 0;
            if (bytesRead <= 0)
                break;
            const writeResult = await writePart(destination, buffer, 0, bytesRead, signal);
            if (writeResult instanceof Error)
                throw writeResult;
        }
    }
    /**
     * 异步刷新流：调用同步 `flush()` 并把同步返回或抛错统一转换为已兑现或已拒绝的 Promise，
     * 便于与异步 API 组合。是否等待真正落盘或发送完成由派生流的 `flush()` 决定。
     * @returns `flush()` 成功返回后兑现；若 `flush()` 抛出异常，则以该异常拒绝。
     */
    public flushAsync(): Promise<void> {
        try {
            this.flush();
            return Promise.resolve();
        }
        catch (error) {
            return Promise.reject(error);
        }
    }
    /**
     * 同步循环读取，直到恰好填满指定区间。某次 `read` 返回 0 即表示提前到达流末尾，
     * 此时抛出错误，但已读取的字节会保留在 `buffer` 中；`count` 为 0 时不做任何读取。
     * @param buffer 接收数据的字节数组。
     * @param offset 开始写入的字节偏移量，默认为 0。
     * @param count 必须读取的字节数，默认为从 `offset` 到缓冲区末尾的长度。
     * @throws {TypeError} `buffer` 不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 区间非法或越界时抛出。
     * @throws {Error} 流在读取满 `count` 字节前结束（`read` 返回 0）时抛出。
     */
    public readExactly(buffer: Uint8Array, offset: number = 0, count: number = buffer.length - offset): void {
        validateRange(buffer, offset, count);
        let total = 0;
        while (total < count) {
            const n = this.read(buffer, offset + total, count - total);
            if (n <= 0)
                throw new Error("流意外结束，无法读取指定数量的字节。");
            total += n;
        }
    }
    /**
     * 异步循环读取，直到恰好读取指定字节数。内部调用 `readAtLeastAsync` 并要求达到
     * `count` 字节；若流提前结束导致实际读取数不足，则抛出异常。取消时可能留下部分数据。
     * @param buffer 接收数据的字节数组。
     * @param offset 开始写入的字节偏移量，默认为 0。
     * @param count 必须读取的字节数，默认为从 `offset` 到缓冲区末尾的长度。
     * @param signal 可选的取消信号；在开始前或等待读取期间中止时以取消错误拒绝。
     * @returns 恰好读取 `count` 字节后兑现的 Promise。
     * @throws {Error} 流提前结束、底层读取失败或被取消时拒绝。
     */
    public async readExactlyAsync(buffer: Uint8Array, offset: number = 0, count: number = buffer.length - offset, signal?: AbortSignal): Promise<void> {
        const n = await this.readAtLeastAsync(buffer, offset, count, count, signal);
        if (n !== count)
            throw new Error("流意外结束，无法读取指定数量的字节。");
    }
    /**
     * 同步尝试读取至少 `minBytes` 字节、至多 `count` 字节，并返回实际读取数。持续读取直到
     * 达到 `minBytes` 或 `read` 返回 0（流末尾）为止；到达末尾时返回值可能小于 `minBytes`，
     * 因此本方法不把提前 EOF 当作异常。`minBytes` 为 0 时不执行读取。
     * @param buffer 接收数据的字节数组。
     * @param offset 开始写入的字节偏移量。
     * @param count 本次最多读取的字节数，必须与 `offset` 一同位于缓冲区范围内。
     * @param minBytes 目标最少读取字节数，必须为 0 到 `count` 之间的整数。
     * @returns 实际读取到 `buffer` 的字节数，范围为 0 到 `count`。
     * @throws {TypeError} `buffer` 不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 区间越界或 `minBytes` 不合法时抛出。
     */
    public readAtLeast(buffer: Uint8Array, offset: number, count: number, minBytes: number): number {
        validateRange(buffer, offset, count);
        if (!Number.isInteger(minBytes) || minBytes < 0 || minBytes > count)
            throw new RangeError("“minBytes”必须在 0 到 count 之间。");
        let total = 0;
        while (total < minBytes) {
            const n = this.read(buffer, offset + total, count - total);
            if (n <= 0)
                break;
            total += n;
        }
        return total;
    }
    /**
     * 异步尝试读取至少 `minBytes` 字节、至多 `count` 字节，并返回实际读取数；到达 EOF
     * 时允许返回小于 `minBytes` 的值。提供取消信号时，内部先读入独立的暂存区，只有读取
     * 成功后才复制进调用方缓冲区，避免不响应取消的流在取消后迟到写入调用方内存；
     * 暂存区每次最多使用默认的 80 KiB，因此循环可能需要多次读取。
     * @param buffer 接收数据的字节数组。
     * @param offset 开始写入的字节偏移量。
     * @param count 本次最多读取的字节数。
     * @param minBytes 目标最少读取字节数，必须为 0 到 `count` 之间的整数。
     * @param signal 可选的取消信号；在开始前或任意等待期间中止时以取消错误拒绝。
     * @returns 实际读取到 `buffer` 的字节数，范围为 0 到 `count`，提前结束时可能小于 `minBytes`。
     * @throws {TypeError} `buffer` 不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 区间越界或 `minBytes` 不合法时抛出。
     * @throws {Error} 底层读取返回错误值、失败或被取消时拒绝。
     */
    public async readAtLeastAsync(buffer: Uint8Array, offset: number, count: number, minBytes: number, signal?: AbortSignal): Promise<number> {
        validateRange(buffer, offset, count);
        if (!Number.isInteger(minBytes) || minBytes < 0 || minBytes > count)
            throw new RangeError("“minBytes”必须在 0 到 count 之间。");
        checkAbort(signal);
        let total = 0;
        // 即使自定义流忽略 signal，迟到的写入也只会触及内部缓冲区。
        const scratch = signal && minBytes ? new Uint8Array(Math.min(count, Stream.#DEFAULT_COPY_BUFFER_SIZE)) : null;
        while (total < minBytes) {
            const result = await readPart(this, scratch ?? buffer, scratch ? 0 : offset + total, scratch ? Math.min(scratch.length, count - total) : count - total, signal);
            if (result instanceof Error)
                throw result;
            const n = typeof result === "number" ? result : result?.length ?? 0;
            if (n <= 0)
                break;
            if (scratch)
                buffer.set(scratch.subarray(0, n), offset + total);
            total += n;
        }
        return total;
    }
    /**
     * 将当前流包装为标准 `AsyncIterable<Uint8Array>` 异步迭代器，可直接用于 `for await...of`
     * 或交给 `Stream.from`。每次 `next()` 尝试读取一块非空字节；到达 EOF 后永久结束。
     * 迭代器的 `return()` 会触发内部取消以打断正在等待的读取，但不会关闭底层流；
     * 若底层流忽略取消信号，挂起的底层读取仍可能迟到完成。
     * @param options 可选配置，包括单次读取缓冲区大小与取消信号。
     * @param options.bufferSize 每次 `next()` 分配的读缓冲区字节数，默认 81920，必须为正整数。
     * @param options.signal 可选的调用方取消信号；中止时 `next()` 以取消错误拒绝（已调用 `return()` 后则转为正常结束）。
     * @returns 支持异步迭代协议的迭代器，每次产出非空 `Uint8Array` 块，结束后 `done` 为 `true`。
     * @throws {RangeError} `options.bufferSize` 不是正整数时抛出。
     */
    public toAsyncIterable(options?: {
        /**
         * 每次拉取数据时临时分配的 `Uint8Array` 长度（字节），默认 81920。
         */
        bufferSize?: number;  
        /**
         * 取消整个异步迭代的外部信号；同时控制正在等待的读取和后续 `next()` 调用。
         */
        signal?: AbortSignal;
    }): AsyncIterableIterator<Uint8Array> {
        const stream = this;
        const bufferSize = options?.bufferSize ?? Stream.#DEFAULT_COPY_BUFFER_SIZE;
        const signal = options?.signal;
        if (!Number.isInteger(bufferSize) || bufferSize <= 0)
            throw new RangeError("缓冲区大小必须大于 0。");
        const stopped = new AbortController();
        const active = signal ? AbortSignal.any([signal, stopped.signal]) : stopped.signal;
        let finished = false;
        const iterator: AsyncIterableIterator<Uint8Array> = {
            /**
             * 返回迭代器自身，使该对象既实现异步可迭代协议，也可直接调用 `next()`/`return()`。
             * @returns 当前迭代器对象。
             */
            [Symbol.asyncIterator]() { return this; },
            /**
             * 读取下一块非空字节。已经结束或已被 `return()` 停止时立即返回 `done: true`；
             * 活跃读取被取消时抛出取消错误，而在停止后到达的读取失败则转为正常结束。
             * 空读取视为 EOF，不会阻塞等待填满缓冲区。每次调用都分配新的读取缓冲区。
             * @returns 解析为非空字节块（`done: false`）或结束标记（`done: true`）的迭代结果。
             */
            async next(): Promise<IteratorResult<Uint8Array>> {
                if (finished)
                    return {
                        /** 迭代器已结束，不再向源流发起读取。 */
                        done: true,
                        /** 结束后不再返回数据。 */
                        value: undefined
                    };
                checkAbort(signal);
                const buffer = new Uint8Array(bufferSize);
                let read;
                try {
                    read = await readPart(stream, buffer, 0, bufferSize, active);
                }
                catch (error) {
                    if (finished)
                        return {
                            /** 等待期间迭代已停止，忽略随后到达的读取异常。 */
                            done: true,
                            /** 停止后不再向调用方交付数据。 */
                            value: undefined
                        };
                    throw error;
                }
                if (finished)
                    return {
                        /** 读取完成前迭代已停止。 */
                        done: true,
                        /** 丢弃停止后到达的数据块。 */
                        value: undefined
                    };
                checkAbort(signal);
                if (read instanceof Error)
                    throw read;
                const result = typeof read === "number" ? buffer.subarray(0, read) : read;
                if (result instanceof Uint8Array && result.length > 0)
                    return {
                        /** 本次有数据，允许继续拉取。 */
                        done: false,
                        /** 只返回本次实际取得的非空字节块。 */
                        value: result
                    };
                finished = true;
                return {
                    /** 空读取表示已到达流末尾。 */
                    done: true,
                    /** 流末尾没有可交付的字节块。 */
                    value: undefined
                };
            },
            /**
             * 提前终止迭代：标记已结束、触发内部取消控制器以打断当前等待的读取，
             * 并返回结束结果；不会关闭底层流，也不撤销底层迭代器或 reader。
             * @returns 始终解析为 `{ done: true, value: undefined }` 的 Promise。
             */
            async return(): Promise<IteratorResult<Uint8Array>> {
                finished = true;
                stopped.abort();
                return {
                    /** 显式结束异步迭代。 */
                    done: true,
                    /** 提前返回时不附带数据块。 */
                    value: undefined
                };
            }
        };
        return iterator;
    }
    /**
     * 将当前流的全部剩余字节异步管道到目标，自动识别三类目标：`Stream`、带 `getWriter` 的
     * Web `WritableStream`、带 `write` 的 Node 风格可写流。复制按块顺序进行并尊重目标背压：
     * Web 目标会等待每次 `writer.write()`；Node 目标在 `write` 返回 `false` 时等待 `drain`。
     * 目标提前关闭/报错或取消信号触发时中止复制，并尽力中止/销毁目标、清理事件监听；
     * 对 `Stream` 目标直接委托 `copyToAsync`，不会调用“结束”操作。
     * @param destination 接收字节的目标流：`Stream`、Web `WritableStream` 或 Node 风格可写流。
     * @param options 可选管道配置。
     * @param options.bufferSize 每次从源流读取的块大小（字节），默认 81920，必须为正整数。
     * @param options.signal 可选的取消信号；在开始前、读取/写入期间或等待排空期间中止时停止复制。
     * @param options.end 复制完成后是否结束目标：默认 `true`，Web 目标调用 `close()`，Node 目标在存在 `end()` 时调用并等待 `finish`；设为 `false` 时写完即释放锁/清理且不关闭目标。对 `Stream` 目标不生效。
     * @returns 全部数据写入（并按需结束目标）后兑现的 Promise。
     * @throws {RangeError} `bufferSize` 不是正整数时抛出。
     * @throws {TypeError} 目标为空、类型无效，或 Node 目标不支持事件监听时拒绝。
     * @throws {Error} 源或目标失败、目标提前关闭或取消时拒绝。
     */
    public async pipeTo(destination: any, options?: {
        /**
         * 每次读取并写入的块大小（字节），默认 81920。
         */
        bufferSize?: number;  
        /**
         * 取消整次管道复制的可选信号。
         */
        signal?: AbortSignal;  
        /**
         * 复制完成时是否结束目标流，默认 `true`；为 `false` 时只复制数据。
         */
        end?: boolean;
    }): Promise<void> {
        const bufferSize = options?.bufferSize ?? Stream.#DEFAULT_COPY_BUFFER_SIZE;
        const signal = options?.signal;
        const end = options?.end !== false;
        if (!Number.isInteger(bufferSize) || bufferSize <= 0)
            throw new RangeError("缓冲区大小必须大于 0。");
        checkAbort(signal);
        if (destination instanceof Stream) {
            await this.copyToAsync(destination, bufferSize, signal);
            return;
        }
        if (!destination)
            throw new TypeError("无效的目标流。");
        if (typeof destination.getWriter === "function") {
            const writer = destination.getWriter();
            const failed = new AbortController();
            const active = signal ? AbortSignal.any([signal, failed.signal]) : failed.signal;
            let closing = false;
            try {
                // 源尚在等待读取时，目标也可能已经失败。
                writer.closed?.then(/** 区分主动关闭和意外关闭，后者应打断源读取。 */ () => {
                    if (!closing)
                        failed.abort(new Error("目标流提前关闭。"));
                }, /** 将写入器故障传递给尚未完成的读取。 @param error 写入器关闭失败的原因。 */ (error: unknown) => failed.abort(error));
                for await (const chunk of this.toAsyncIterable({
                    /** 每次提交给 Web 写入器的数据块大小上限。 */
                    bufferSize,
                    /** 调用方取消或目标写入器失败时中止源读取。 */
                    signal: active
                })) {
                    checkAbort(active);
                    await raceAbort(Promise.resolve(writer.write(chunk)), active);
                }
                checkAbort(active);
                closing = true;
                if (end)
                    await raceAbort(Promise.resolve(writer.close()), active);
            }
            catch (error) {
                // abort 可能等待尚未完成的写入；不让它阻塞锁释放。
                try {
                    void Promise.resolve(writer.abort?.(error)).catch(/** 忽略中止写入时的次生异常，保留原始错误。 */ () => { });
                }
                catch { /* 保留原始错误 */ }
                throw error;
            }
            finally {
                try {
                    writer.releaseLock?.();
                }
                catch { /* 忽略释放错误 */ }
            }
            return;
        }
        if (typeof destination.write === "function") {
            // 写入返回 true 后也可能异步出错；目标关闭时同时撤销正在等待的源读取。
            const controller = new AbortController();
            /**
             * 响应调用方取消信号，停止源读取和对目标 `drain`、`finish` 事件的等待。
             */
            const abort = (): void => controller.abort(createAbortError(signal));
            /** 管道结束时用于解绑目标流错误和关闭事件的回调。 */
            const cleanup: Array<() => void> = [];
            /**
             * 以指定原因中止内部控制器，把目标的 `error`/`close` 事件传播为管道失败。
             * @param err 目标失败原因；非 `Error` 时转换为字符串后包装为 `Error`。
             */
            const fail = (err: unknown): void => controller.abort(err instanceof Error ? err : new Error(String(err)));
            const active = controller.signal;
            try {
                signal?.addEventListener("abort", abort, {
                    /** 收到取消请求后自动移除本次管道监听。 */
                    once: true
                });
                if (destination.on || destination.once) {
                    cleanup.push(onNode(destination, "error", fail));
                    cleanup.push(onNode(destination, "close", /** 复制尚未完成时，将目标流关闭视为失败。 */ () => fail(new Error("目标流提前关闭。"))));
                }
                if (destination.destroyed || destination.closed)
                    throw new Error("目标流已关闭。");
                for await (const chunk of this.toAsyncIterable({
                    /** 向 Node 可写流传递的单个数据块大小上限。 */
                    bufferSize,
                    /** 目标流关闭、报错或调用方取消时中断源读取。 */
                    signal: active
                })) {
                    checkAbort(active);
                    const ok = destination.write(chunk);
                    if (ok === false)
                        await waitNode(destination, "drain", active);
                }
                checkAbort(active);
                if (end && typeof destination.end === "function") {
                    await waitNode(destination, "finish", active, /** 在完成事件监听就绪后结束目标流。 */ () => destination.end());
                }
            }
            catch (error) {
                // destroy(error) 会在移除监听器后再次异步发出 error。
                try {
                    destination.destroy?.();
                }
                catch { /* 保留原始错误 */ }
                throw error;
            }
            finally {
                signal?.removeEventListener("abort", abort);
                for (const off of cleanup)
                    off();
            }
            return;
        }
        throw new TypeError("destination 必须是 Stream、WritableStream 或可写流。");
    }
    /**
     * 从数据源创建适配流。传入 `Stream` 时原样返回；传入二进制内存数据、字符串或异步可读
     * 对象时创建只读的 `SourceStream`；传入同时具备读写能力的 Node Duplex 或 Web 双向流时
     * 创建可读写的 `DuplexStreamAdapter`。异步源按需拉取，不在创建时预读；每次只拉取一块，
     * 同时等待读取的请求最多 1024 个。Web 写入最多等待 1024 个请求，超限以 `RangeError` 拒绝。
     * @param source 输入数据源：`Stream`、`Uint8Array`、`ArrayBuffer`、`SharedArrayBuffer`、
     * 其他 `ArrayBufferView`、字符串、异步可迭代对象、Web `ReadableStream`、Node 流、
     * `Blob`/`Response` 或双向流。
     * @param options 可选包装选项。
     * @param options.bufferSize 异步源单次内部缓存的最大字节数，默认 81920，必须为正整数；
     * 超过该大小的底层数据块会被拆分，多余部分留待后续读取。内存源直接引用原视图，不受此项影响。
     * @returns 包装后的流；`source` 本身已是 `Stream` 时返回同一实例。
     * @throws {TypeError} 数据源为空或不受支持时抛出。
     * @throws {RangeError} `bufferSize` 不是正整数时抛出。
     */
    public static from(source: any, options?: {
        /**
         * 异步源单次内部缓存的最大字节数，默认 81920，必须为正整数。
         */
        bufferSize?: number;
    }): Stream {
        if (source instanceof Stream)
            return source;
        if (source === null || source === undefined)
            throw new TypeError("source 不能为空。");
        const bufferSize = options?.bufferSize ?? Stream.#DEFAULT_COPY_BUFFER_SIZE;
        if (!Number.isInteger(bufferSize) || bufferSize <= 0)
            throw new RangeError("bufferSize 必须是正整数。");
        const isDuplex = source && ((typeof source.write === "function" && (typeof source[Symbol.asyncIterator] === "function" || typeof source.getReader === "function" || typeof source.read === "function")) ||
            (source.readable && source.writable && (typeof source.readable.getReader === "function" || typeof source.readable[Symbol.asyncIterator] === "function") && typeof source.writable.getWriter === "function"));
        if (isDuplex)
            return new DuplexStreamAdapter(source, bufferSize);
        return new SourceStream(source, bufferSize);
    }
    /**
     * 返回底层流的串行化包装视图，为通过队列提交的异步操作（`readAsync`、`writeAsync`、
     * `flushAsync`）提供 FIFO 互斥：同一时刻至多一个操作执行，其余请求排队等待，避免并发
     * 操作破坏流状态。正在执行的操作不计入排队上限，默认最多再排队 1024 项；队列满时新请求
     * 立即被拒绝。同步 `read`/`write`/`flush`/`seek` 等方法直接委托底层，不经过该队列。
     * @param stream 要串行化的底层流。
     * @param options 可选的队列容量配置。
     * @param options.maxPending 已有操作执行时允许排队等待的异步请求数量上限，默认 1024；不含正在执行的一个，必须为非负安全整数。
     * @returns 支持取消、排队上限与异步释放的串行化包装流。
     * @throws {TypeError} `stream` 不是 `Stream` 时抛出。
     * @throws {RangeError} `maxPending` 不是非负安全整数时抛出。
     */
    public static synchronized(stream: Stream, options?: {
        /**
         * 活动操作之外允许同时排队的请求数量上限，默认 1024。
         */
        maxPending?: number;
    }): Stream {
        if (!(stream instanceof Stream))
            throw new TypeError("“stream”必须是 Stream。");
        const limit = options?.maxPending ?? 1024;
        if (!Number.isSafeInteger(limit) || limit < 0)
            throw new RangeError("maxPending 必须是非负安全整数。");
        return new SynchronizedStream(stream, limit);
    }
    /**
     * 同步释放此流实例。基类通过 `setDisposeStatus` 把当前实例的方法与属性访问器替换为
     * 抛出“已释放”错误的实现，从而阻止后续调用；派生流若重写，应在调用基类实现前释放
     * 自身持有的缓冲区、文件句柄、套接字或迭代器等资源。基类方法本身不负责回收这些底层资源。
     */
    public [Symbol.dispose]() {
        setDisposeStatus(this);
    }
    /**
     * 异步释放流资源。若实例提供可调用的 `closeAsync()`，优先等待它完成优雅关闭；
     * 否则回退到同步的 `[Symbol.dispose]()`。适合 `await using` 语法。
     * @returns 释放完成后兑现的 Promise；底层异步关闭失败时拒绝。
     */
    public async [Symbol.asyncDispose](): Promise<void> {
        const candidate = (this as any).closeAsync;
        if (typeof candidate === "function") {
            await candidate.call(this);
        }
        else {
            this[Symbol.dispose]();
        }
    }
    /**
     * 关闭当前流并释放关联资源，等价于调用 `[Symbol.dispose]()`。具体资源回收由派生流的
     * 释放实现负责；调用后该实例上的后续方法调用会被“已释放”错误拦截。
     */
    public close(): void;
    /**
     * `close()` 的可变参数派发入口，通过空参数重载校验后执行同步释放。
     * @param params 传给关闭重载的参数；当前只接受空参数列表。
     * @returns 释放完成后的返回值（无实际返回值）。
     */
    public close(...params: any): any {
        return Stream.streamCloseOverload.apply(this, params);
    }
    /**
     * `close` 的空参数重载表：校验无参数后调用当前实例的同步释放方法。
     */
    private static readonly streamCloseOverload = overload([],
        /**
         * 调用当前流的同步释放方法。
         * @param this 当前字节流实例。
         */
        function (this: Stream): void {
            this[Symbol.dispose]();
        }).compile();
    /**
     * 刷新当前流：清除所有中间缓冲区，并尽可能把缓冲数据写入底层设备或传输层。
     * 是否需要等待完成、是否可能阻塞以及背压行为均由派生流决定。
     */
    public abstract flush(): void;
    /**
     * 设置当前流的读写位置并返回新位置。仅支持定位的派生流应实现此方法。
     * @param offset 相对于 `origin` 的字节偏移量，允许为负但最终位置必须有效。
     * @param origin 定位参考点，指示从开头、当前位置还是末尾计算新位置。
     * @returns 移动后的新字节位置。
     */
    public abstract seek(offset: number, origin: SeekOrigin): number;
    /**
     * 调整当前流的长度（字节）。支持截断或扩展的派生流负责实现具体语义。
     * @param value 期望的新长度（字节）。
     */
    public abstract setLength(value: number): void;
    /**
     * 同步从当前流读取至多 `count` 字节到目标缓冲区，并把流位置前移实际读取的字节数。
     * 派生流可实现非阻塞读取（暂时无数据时返回 0）、阻塞读取或反压等待。
     * @param buffer 接收读取数据的字节数组。
     * @param offset 写入 `buffer` 的零基字节偏移量。
     * @param count 本次最多读取的字节数。
     * @returns 实际读入的字节数；暂无数据或到达流末尾时可小于 `count` 或为 0。
     */
    public abstract read(buffer: Uint8Array, offset: number, count: number): number;
    /**
     * 同步读取一个字节并把流位置前移 1 字节；到达流末尾时返回 -1。
     * @returns 读到的字节值（0 到 255），或流已结束时的 -1。
     */
    public readByte(): number;
    /**
     * `readByte()` 的可变参数派发入口，将空参数调用转交给单字节读取重载。
     * @param params 传给读取重载的参数；只接受空参数列表。
     * @returns 读到的字节值，或流末尾的 -1。
     */
    public readByte(...params: any): any {
        return Stream.streamReadByteOverload.apply(this, params);
    }
    /**
     * `readByte` 的空参数重载表：先确认流可读，再通过一字节临时缓冲区调用同步 `read`，
     * 未读到字节时返回 -1，否则返回该字节的无符号值。
     */
    private static readonly streamReadByteOverload = overload([],
        /**
         * 通过单字节缓冲区读取数据，流结束时返回 -1。
         * @param this 当前字节流实例。
         */
        function (this: Stream): number {
            if (!this.canRead) {
                throw new EvalError("当前流不支持读取。");
            }
            const oneByteArray = new Uint8Array(1);
            const r = this.read(oneByteArray, 0, 1);
            if (r === 0) {
                return -1;
            }
            return oneByteArray[0];
        }).compile();
    /**
     * 同步向当前流写入 `buffer` 指定区间的字节，并把流位置前移写入的字节数。
     * 写入是否立即完成、是否复制数据或如何处理背压由派生流决定。
     * @param buffer 提供待写入数据的字节数组。
     * @param offset 从 `buffer` 开始读取写入数据的零基字节偏移量。
     * @param count 要写入的字节数。
     */
    public abstract write(buffer: Uint8Array, offset: number, count: number): void;
    /**
     * 同步写入一个字节并把流位置前移 1 字节。
     * @param value 要写入的字节值，范围为 0 到 255。
     * @throws {EvalError} 当前流不可写时抛出。
     * @throws {RangeError} `value` 不在 0 到 255 之间时抛出。
     */
    public writeByte(value: number): void;
    /**
     * `writeByte()` 的可变参数派发入口，将单字节写入调用转交给对应重载。
     * @param params 传给写入重载的参数列表，仅含一个字节值。
     * @returns 写入完成后的返回值（无实际返回值）。
     */
    public writeByte(...params: any): any {
        return Stream.streamWriteByteOverload.apply(this, params);
    }
    /**
     * `writeByte` 的单数字参数重载表：确认流可写并校验 0..255 范围后，
     * 通过一字节临时缓冲区调用同步 `write`。
     */
    private static readonly streamWriteByteOverload = overload([Number],
        /**
         * 校验字节值并通过单字节缓冲区写入。
         * @param this 当前字节流实例。
         * @param value 待写入的字节值。
         */
        function (this: Stream, value: number): void {
            if (!this.canWrite) {
                throw new EvalError("当前流不支持写入。");
            }
            if (value < 0 || value > 255) {
                throw new RangeError("“value”必须是介于 0 到 255 之间的整数。");
            }
            const oneByteArray = new Uint8Array(1);
            oneByteArray[0] = value;
            this.write(oneByteArray, 0, 1);
        }).compile();
}
/**
 * 无后备存储区的空流实现。读取总是立即到达 EOF（单字节读取返回 -1），写入被静默丢弃，
 * 长度与当前位置恒为 0，定位始终返回 0；所有操作均同步完成且不产生 I/O。
 * 通常通过 `Stream.null` 获取共享单例，而不是直接实例化。
 */
class NullStream extends Stream {
    /**
     * `flush` 的空参数重载表：仅校验调用没有参数，刷新空流无任何副作用。
     */
    private static readonly nullStreamFlushOverload = overload([],
        /** 空流不缓存数据，刷新时无需操作。 */
        function (): void { }).compile();
    /**
     * 空流始终声明可读，读取会立即返回 EOF。
     * @returns 恒为 `true`。
     */
    public override get canRead(): boolean {
        return true;
    }
    /**
     * 空流始终声明可写，但写入的数据会被丢弃。
     * @returns 恒为 `true`。
     */
    public override get canWrite(): boolean {
        return true;
    }
    /**
     * 空流始终声明支持定位，定位操作无实际效果。
     * @returns 恒为 `true`。
     */
    public override get canSeek(): boolean {
        return true;
    }
    /**
     * 空流没有数据，长度恒为 0。
     * @returns 恒为 0。
     */
    public override get length(): number {
        return 0;
    }
    /**
     * 空流的位置恒为 0。
     * @returns 恒为 0。
     */
    public override get position(): number {
        return 0;
    }
    /**
     * 接收位置设置请求但忽略其值，空流位置始终保持 0。
     * @param value 调用方请求设置的位置；会被忽略，仅需为数字类型。
     * @throws {TypeError} `value` 不是数字时由类型检查装饰器抛出。
     */
    @checkSetterType(Number)
    public override set position(value: number) { }
    /**
     * 刷新空流：没有缓冲数据可写出，经重载校验无参数后直接返回。
     * @param params 传给空参数重载检查器的参数；不应传入任何参数。
     * @returns 无实际返回值。
     */
    public override flush(...params: any): any {
        return NullStream.nullStreamFlushOverload.apply(this, params);
    }
    /**
     * `seek` 的两参数重载表：只校验参数类型为数字与 `SeekOrigin`，忽略定位目标并返回 0。
     */
    private static readonly nullStreamSeekOverload = overload([Number, SeekOrigin],
        /**
         * 忽略定位请求，始终返回位置 0。
         * @param this 当前空字节流实例。
         * @param offset 相对定位基准的字节偏移量。
         * @param origin 计算新位置时采用的定位基准。
         */
        function (this: Stream, offset: number, origin: SeekOrigin): number {
            return 0;
        }).compile();
    /**
     * 定位空流：不改变任何状态，也不校验偏移量是否落在数据范围内。
     * @param params 传给定位重载的参数列表：偏移量和定位参考点。
     * @returns 恒为 0，表示空流的唯一位置。
     */
    public override seek(...params: any): any {
        return NullStream.nullStreamSeekOverload.apply(this, params);
    }
    /**
     * `setLength` 的单数字参数重载表：校验参数类型后忽略长度调整请求。
     */
    private static readonly nullStreamSetLengthOverload = overload([Number],
        /**
         * 忽略长度设置，保持空流长度为 0。
         * @param this 当前空字节流实例。
         * @param value 请求设置的流长度，单位为字节。
         */
        function (this: Stream, value: number): void { }).compile();
    /**
     * 修改空流长度：长度始终为 0，非负数值会被忽略，不分配或释放任何存储。
     * @param params 传给长度重载的参数列表，仅含目标长度数值。
     * @returns 无实际返回值。
     */
    public override setLength(...params: any): any {
        return NullStream.nullStreamSetLengthOverload.apply(this, params);
    }
    /**
     * `read` 的三参数重载表：校验缓冲区、偏移量与计数类型，不写入缓冲区并返回 0（EOF）。
     */
    private static readonly nullStreamReadOverload = overload([Uint8Array, Number, Number],
        /**
         * 不修改目标数组，返回读取字节数 0。
         * @param this 当前空字节流实例。
         * @param buffer 接收读取结果的字节数组。
         * @param offset 目标数组的起始字节下标。
         * @param count 请求读取的字节数。
         */
        function (this: Stream, buffer: Uint8Array, offset: number, count: number): number {
            return 0;
        }).compile();
    /**
     * 从空流读取：参数只经过重载签名匹配，目标缓冲区保持不变并立即返回 0。
     * @param params 传给读取重载的参数列表：缓冲区、偏移量和读取数量。
     * @returns 恒为 0，表示已到达流末尾。
     */
    public override read(...params: any): any {
        return NullStream.nullStreamReadOverload.apply(this, params);
    }
    /**
     * `readByte` 的空参数重载表：空流没有可读字节，直接返回 EOF 标记 -1。
     */
    private static readonly nullStreamReadByteOverload = overload([],
        /**
         * 空流已到末尾，返回 -1。
         * @param this 当前空字节流实例。
         */
        function (this: Stream): number {
            return -1;
        }).compile();
    /**
     * 从空流读取单字节：不产生数据，始终返回 -1。
     * @param params 传给单字节读取重载的参数列表；只接受空参数。
     * @returns 恒为 -1。
     */
    public override readByte(...params: any): any {
        return NullStream.nullStreamReadByteOverload.apply(this, params);
    }
    /**
     * `write` 的三参数重载表：校验参数类型后丢弃整段写入，不访问数据。
     */
    private static readonly nullStreamWriteOverload = overload([Uint8Array, Number, Number],
        /**
         * 丢弃指定区间的字节，不改变流位置。
         * @param this 当前空字节流实例。
         * @param buffer 提供待写内容的字节数组。
         * @param offset 源数组的起始字节下标。
         * @param count 要写入的字节数。
         */
        function (this: Stream, buffer: Uint8Array, offset: number, count: number): void { }).compile();
    /**
     * 向空流写入数据：只匹配参数签名，所有字节均被丢弃且不复制数据。
     * @param params 传给写入重载的参数列表：缓冲区、偏移量和写入数量。
     * @returns 无实际返回值。
     */
    public override write(...params: any): any {
        return NullStream.nullStreamWriteOverload.apply(this, params);
    }
    /**
     * `writeByte` 的单数字参数重载表：校验参数类型后丢弃该字节写入。
     */
    private static readonly nullStreamWriteByteOverload = overload([Number],
        /**
         * 丢弃传入的字节，不改变流位置。
         * @param this 当前空字节流实例。
         * @param value 待写入的字节值。
         */
        function (this: Stream, value: number): void { }).compile();
    /**
     * 向空流写入单字节：仅校验参数为数字并丢弃，不校验是否处于 0..255 范围。
     * @param params 传给单字节写入重载的参数列表，仅含待丢弃的数值。
     * @returns 无实际返回值。
     */
    public override writeByte(...params: any): any {
        return NullStream.nullStreamWriteByteOverload.apply(this, params);
    }
}
/**
 * 只读源流适配器。内存源（二进制视图或字符串）被直接封装为可定位的字节视图，不复制
 * `Uint8Array`/`ArrayBuffer` 背后的存储；其他源通过异步迭代器按需拉取，一次只缓存
 * 一个已规范化的数据块。异步读取在无缓存块时等待单次拉取，不预读后续块；取消只会移除
 * 对应的等待者，不会撤销进行中的底层 `next()`，其迟到结果仍会写入内部块缓存。
 * 该流不支持写入和修改长度；释放时会使等待者失败并尽力通知底层迭代器结束。
 */
class SourceStream extends Stream {
    /**
     * 内存源规范化后的 `Uint8Array` 视图；异步源时为 `null`。定位和 `length` 仅在该值存在时有效。
     */
    #bytes: Uint8Array | null = null;
    /**
     * 内存源下一次读取的字节偏移量；异步源不使用此游标。
     */
    #position: number = 0;
    /**
     * 异步源的迭代器；内存源、迭代结束或释放后为 `null`。
     */
    #iterator: AsyncIterator<any> | null = null;
    /**
     * 异步源当前正在消费的已规范化字节块；尚未拉取、块已被读完或释放后为 `null`。
     */
    #chunk: Uint8Array | null = null;
    /**
     * 当前 `#chunk` 中已消费的前缀字节数；换入新块时归零。
     */
    #chunkOffset = 0;
    /** 单次内部拉取最多缓存的字节数；更小的块直接使用，大块在 #remainder 中排队。 */
    #bufferSize: number;
    /** 上一次已拉取但尚未暴露给读取方的剩余字节。 */
    #remainder: Uint8Array | null = null;
    /** 避免很小的视图或剩余尾部长期引用大块存储；只在占用降至四分之一时复制。 */
    #compactChunk(): void {
        const chunk = this.#chunk!;
        if (chunk.buffer.byteLength >= 65536 && chunk.length - this.#chunkOffset <= chunk.buffer.byteLength / 4) {
            this.#chunk = chunk.slice(this.#chunkOffset);
            this.#chunkOffset = 0;
        }
    }
    /**
     * 是否已有一次底层迭代器拉取正在进行；用于合并并发等待者，避免对同一迭代器并发调用 `next()`。
     */
    #pulling = false;
    /**
     * 等待当前拉取结束的异步读取回调集合；每个元素接收可选的失败原因，取消时会从中移除自身。
     */
    #waiters = new Set<(/** 拉取失败的原因；成功时省略。 */ error?: Error) => void>();
    /**
     * 首次发生的异步拉取错误或本地释放错误；保存后 `canRead` 变为 `false`，读取会重新抛出。
     */
    #failure?: Error;
    /**
     * 根据源类型初始化只读适配器。内存源会立即规范化，但不复制底层字节存储；
     * 其他源仅创建异步迭代器，不立即开始拉取。
     * @param source 数据源：`Uint8Array`、`ArrayBuffer`、`SharedArrayBuffer`、其他
     * `ArrayBufferView`、按 UTF-8 编码的字符串，或受支持的异步可读对象。
     * @throws {TypeError} 源不提供任何受支持的同步内存格式或异步读取接口时抛出。
     */
    constructor(source: any, bufferSize = 81920) {
        super();
        if (!Number.isInteger(bufferSize) || bufferSize <= 0)
            throw new RangeError("bufferSize 必须是正整数。");
        this.#bufferSize = bufferSize;
        if (source instanceof Uint8Array) {
            this.#bytes = new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
            return;
        }
        if (source instanceof ArrayBuffer) {
            this.#bytes = new Uint8Array(source);
            return;
        }
        if (typeof SharedArrayBuffer !== "undefined" && source instanceof SharedArrayBuffer) {
            this.#bytes = new Uint8Array(source);
            return;
        }
        if (ArrayBuffer.isView(source)) {
            this.#bytes = new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
            return;
        }
        if (typeof source === "string") {
            this.#bytes = new TextEncoder().encode(source);
            return;
        }
        this.#iterator = createAsyncIterator(source);
    }
    /**
     * 指示该流是否仍可读取；仅当底层拉取或释放记录了未恢复的失败时为 `false`。
     * @returns 没有失败记录时为 `true`。
     */
    public override get canRead(): boolean { return !this.#failure; }
    /**
     * 指示该流是否支持定位；只有内存字节源支持，异步拉取源不可定位。
     * @returns 源为内存字节时为 `true`，否则为 `false`。
     */
    public override get canSeek(): boolean { return this.#bytes !== null; }
    /**
     * 指示该流是否可写；源流适配器始终只读。
     * @returns 恒为 `false`。
     */
    public override get canWrite(): boolean { return false; }
    /**
     * 获取内存源的总字节长度；异步源长度未知，访问时抛出 `EvalError`。
     * @returns 内存源的字节长度。
     * @throws {EvalError} 源为异步数据、无法预先获知长度时抛出。
     */
    public override get length(): number {
        if (this.#bytes)
            return this.#bytes.length;
        throw new EvalError("该流不支持获取长度。");
    }
    /**
     * 获取当前读取位置。仅内存源支持；异步源始终从内部块缓存顺序消费，不维护可查询游标。
     * @returns 内存源的下一次读取字节偏移量。
     * @throws {EvalError} 源为异步数据时抛出。
     */
    public override get position(): number {
        if (this.#bytes)
            return this.#position;
        throw new EvalError("该流不支持获取位置。");
    }
    /**
     * 设置内存源的读取位置。允许设置为 0 到长度之间的任意整数（包括末尾位置），
     * 不影响底层字节内容。
     * @param value 新的字节偏移量，必须为整数且位于 `[0, length]` 范围内。
     * @throws {EvalError} 源为异步数据、不支持定位时抛出。
     * @throws {RangeError} `value` 不是整数或超出内存源范围时抛出。
     */
    public override set position(value: number) {
        if (!this.#bytes)
            throw new EvalError("该流不支持设置位置。");
        if (!Number.isInteger(value) || value < 0 || value > this.#bytes.length)
            throw new RangeError("“position”超出范围。");
        this.#position = value;
    }
    /**
     * 从异步源当前缓存块中顺序取出最多 `count` 字节并复制到目标缓冲区；块被完全消费后
     * 清空引用与偏移，返回实际复制的字节数。没有缓存块时返回 0，不会触发拉取。
     * @param buffer 接收数据的字节数组。
     * @param offset 写入 `buffer` 的起始字节偏移量。
     * @param count 本次最多复制的字节数。
     * @returns 实际复制的字节数，范围为 0 到 `count`。
     */
    #drain(buffer: Uint8Array, offset: number, count: number): number {
        if (!this.#chunk)
            return 0;
        const n = Math.min(count, this.#chunk.length - this.#chunkOffset);
        buffer.set(this.#chunk.subarray(this.#chunkOffset, this.#chunkOffset + n), offset);
        this.#chunkOffset += n;
        if (this.#chunkOffset === this.#chunk.length) {
            this.#chunk = null;
            this.#chunkOffset = 0;
        }
        else
            this.#compactChunk();
        return n;
    }
    // 每个 next 只注册一次后续处理。取消仅删除等待者，不把调用方缓冲区挂在未完成的 next 上。
    /**
     * 等待当前拉取结束。注册一个等待回调；若尚无拉取则启动一次 `#pull`。取消只移除本回调
     * 并以取消错误拒绝本次等待，不会中止共享的底层拉取，也不会直接持有调用方缓冲区。
     * @param signal 可选的取消信号；中止时使本次等待以取消错误拒绝。
     * @returns 当前拉取成功时兑现、拉取失败或被取消时拒绝的 Promise。
     */
    #wait(signal?: AbortSignal): Promise<void> {
        return new Promise<void>(
            /**
             * 登记本次等待，按需启动共享的底层拉取。
             * @param resolve 拉取完成后唤醒等待者。
             * @param reject 通知拉取错误或取消原因。
             */
            (resolve, reject) => {
                if (this.#waiters.size >= 1024)
                    throw new RangeError("流读取等待队列已满。");
                /**
                 * 响应取消信号的监听器：以取消错误结束本次等待登记。
                 */
                const abort = (): void => finish(createAbortError(signal));
                /**
                 * 结束本次等待登记：移除取消监听与等待者集合项，并按是否有错误决定兑现或拒绝。
                 * @param error 可选的失败原因；存在时以该错误拒绝，否则正常兑现。
                 */
                const finish = (error?: Error): void => {
                    signal?.removeEventListener("abort", abort);
                    this.#waiters.delete(finish);
                    if (error)
                        reject(error);
                    else
                        resolve();
                };
                this.#waiters.add(finish);
                signal?.addEventListener("abort", abort, {
                    /** 当前等待者只需处理一次取消事件。 */
                    once: true
                });
                if (!this.#pulling)
                    void this.#pull();
            });
    }
    /**
     * 执行一次底层异步拉取：等待迭代器的 `next()`，在其结束时清理迭代器；非空结果
     * 经 `normalizeChunk` 规范化为字节块后缓存。异常会被保存为 `#failure`（仅当迭代器
     * 仍有效，未被释放），无论成功失败都会通知全部等待者，并在结束时复位 `#pulling`。
     * @returns 当前拉取处理完成（包括成功、失败与通知等待者）后兑现的 Promise。
     */
    async #pull(): Promise<void> {
        this.#pulling = true;
        try {
            if (this.#remainder) {
                const size = Math.min(this.#bufferSize, this.#remainder.length);
                this.#chunk = this.#remainder.subarray(0, size);
                this.#remainder = size < this.#remainder.length ? this.#remainder.subarray(size) : null;
                this.#chunkOffset = 0;
                return;
            }
            const result = await this.#iterator!.next();
            if (!this.#iterator)
                return;
            if (result.done)
                this.#iterator = null;
            else {
                const chunk = await normalizeChunk(result.value);
                if (this.#iterator && chunk?.length) {
                    if (chunk.length > this.#bufferSize) {
                        this.#chunk = chunk.subarray(0, this.#bufferSize);
                        this.#remainder = chunk.subarray(this.#bufferSize);
                    }
                    else {
                        this.#chunk = chunk;
                    }
                    this.#compactChunk();
                }
            }
        }
        catch (error) {
            if (this.#iterator) {
                // 即使拒绝原因无法转成字符串，也要结束拉取而不是让等待者再次 next()。
                this.#failure = error instanceof Error ? error : new Error("源流读取失败。", {
                    /** 保留底层拉取失败时抛出的原始值。 */
                    cause: error
                });
                this.#chunk = null;
                this.#returnIterator();
            }
        }
        finally {
            this.#pulling = false;
            for (const finish of this.#waiters)
                finish(this.#failure);
        }
    }
    /**
     * 同步读取至多 `count` 字节到目标缓冲区。内存源从当前游标复制并前移游标；
     * 异步源只消费当前已缓存块，没有缓存时返回 0，不会启动拉取。`count` 为 0 时直接返回 0。
     * @param buffer 接收数据的字节数组。
     * @param offset 写入 `buffer` 的起始字节偏移量。
     * @param count 本次最多读取的字节数。
     * @returns 实际读取的字节数，范围为 0 到 `count`；异步源暂无缓存块时为 0。
     * @throws {TypeError} `buffer` 不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 读写区间非法或越界时抛出。
     * @throws {Error} 异步源此前已记录拉取失败或已释放时抛出。
     */
    public override read(buffer: Uint8Array, offset: number, count: number): number {
        validateRange(buffer, offset, count);
        if (this.#failure)
            throw this.#failure;
        if (count === 0)
            return 0;
        if (this.#bytes) {
            const available = this.#bytes.length - this.#position;
            const n = Math.min(count, available);
            if (n <= 0)
                return 0;
            buffer.set(this.#bytes.subarray(this.#position, this.#position + n), offset);
            this.#position += n;
            return n;
        }
        return this.#drain(buffer, offset, count);
    }
    /**
     * 异步读取至多 `count` 字节并返回读取内容的副本。内存源直接读取当前游标；异步源在
     * 当前没有缓存块且迭代器尚未结束时循环等待拉取完成，每次等待后重新检查取消与失败。
     * 返回值可少于 `count`（只消费当前块），空结果表示 EOF；取消只放弃本次等待，
     * 底层拉取可能继续完成并缓存数据。`count` 为 0 时直接返回空数组。
     * @param buffer 接收数据的字节数组。
     * @param offset 写入 `buffer` 的起始字节偏移量。
     * @param count 本次最多读取的字节数。
     * @param signal 可选的取消信号；中止时以取消错误拒绝等待。
     * @returns 解析为读取内容副本的 Promise；无数据可读时为长度 0 的数组。
     * @throws {TypeError} `buffer` 不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 读写区间非法或越界时抛出。
     * @throws {Error} 信号取消、已记录失败或底层拉取失败时拒绝。
     */
    public override async readAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<Uint8Array> {
        validateRange(buffer, offset, count);
        checkAbort(signal);
        if (this.#failure)
            throw this.#failure;
        while (count && !this.#chunk && this.#iterator) {
            await this.#wait(signal);
            checkAbort(signal);
            if (this.#failure)
                throw this.#failure;
        }
        const n = this.read(buffer, offset, count);
        return buffer.slice(offset, offset + n);
    }
    /**
     * 拒绝同步写入；只读源适配器不支持任何写入操作。
     * @param buffer 调用方提供的字节数组（不会被读取）。
     * @param offset 调用方指定的写入偏移（不会被使用）。
     * @param count 调用方指定的写入数量（不会被使用）。
     * @throws {EvalError} 调用此方法时始终抛出。
     */
    public override write(buffer: Uint8Array, offset: number, count: number): void {
        throw new EvalError("当前流不支持写入。");
    }
    /**
     * 刷新只读源流：没有待写出的缓冲数据，执行空操作且不改变任何状态。
     */
    public override flush(): void { }
    /**
     * 设置内存源的读取位置。支持 `SeekOrigin.begin`/`current`/`end` 及对应字符串，
     * 从指定参考点加上可正可负的 `offset` 计算目标位置，目标必须为有效范围内的整数。
     * @param offset 相对于 `origin` 的字节偏移量；目标位置必须落在 `[0, length]`。
     * @param origin 定位参考点，可为 `SeekOrigin` 枚举或字符串 `"begin"`、`"current"`、`"end"`。
     * @returns 定位后的新字节位置。
     * @throws {EvalError} 源为异步数据、不支持定位时抛出。
     * @throws {SyntaxError} `origin` 不是受支持的定位参考点时抛出。
     * @throws {RangeError} 计算出的目标位置不是整数或超出 `[0, length]` 时抛出。
     */
    public override seek(offset: number, origin: SeekOrigin): number {
        if (!this.#bytes)
            throw new EvalError("该流不支持查找。");
        const originKey: any = origin;
        let target: number;
        if (originKey === SeekOrigin.begin || originKey === "begin")
            target = offset;
        else if (originKey === SeekOrigin.current || originKey === "current")
            target = this.#position + offset;
        else if (originKey === SeekOrigin.end || originKey === "end")
            target = this.#bytes.length + offset;
        else
            throw new SyntaxError("无效的查找起始位置。");
        if (!Number.isInteger(target) || target < 0 || target > this.#bytes.length)
            throw new RangeError("查找超出范围。");
        this.#position = target;
        return target;
    }
    /**
     * 拒绝修改长度；只读源适配器不允许截断或扩展。
     * @param value 调用方请求的新长度（不会被使用）。
     * @throws {EvalError} 调用此方法时始终抛出。
     */
    public override setLength(value: number): void {
        throw new EvalError("当前流不支持设置长度。");
    }
    /** 读失败（包括块转换失败）和关闭共用同一清理路径，不等待可能挂起的 return。 */
    #returnIterator(): void {
        const iterator = this.#iterator;
        this.#iterator = null;
        try {
            void Promise.resolve(iterator?.return?.()).catch(/** 释放时忽略底层迭代器提前返回的失败。 */ () => { });
        }
        catch { /* 保留原始错误 */ }
    }
    /**
     * 释放只读源适配器：先清空内存视图与缓存块，再以“流已关闭。”记录失败，
     * 让所有等待中的读取立即失败；随后尽力调用迭代器的 `return()`（不等待异步结果，吞掉
     * 同步/异步错误），最后调用基类释放逻辑使实例后续成员不可再用。
     */
    public override [Symbol.dispose](): void {
        this.#bytes = this.#chunk = this.#remainder = null;
        this.#failure = new Error("流已关闭。");
        for (const finish of this.#waiters)
            finish(this.#failure);
        this.#returnIterator();
        super[Symbol.dispose]();
    }
}
/**
 * 串行化流包装器。为经队列提交的异步操作（`readAsync`、`writeAsync`、`flushAsync`）
 * 提供 FIFO 互斥：同一时刻只执行一个操作，避免并发操作破坏底层流状态；等待队列有容量上限。
 * 排队中的请求被取消时可立即移出队列而不占用执行槽；已开始的可取消读取使用独立暂存区，
 * 调用方取消后可立即释放自己的缓冲区，但底层流若不响应取消，执行槽仍会被占用到其真正完成。
 * 同步操作直接转发到底层流，不参与异步队列；释放或 `closeAsync` 会使等待中的请求失败。
 */
class SynchronizedStream extends Stream {
    /**
     * 被包装并串行访问的底层流；同步操作、属性和超时配置均直接转发给它。
     */
    #stream: Stream;
    /**
     * 在活动操作之外允许排队等待的异步请求数量上限；由构造器调用方预先校验。
     */
    #limit: number;
    /**
     * 当前是否存在已占用串行槽、尚未结束的异步操作。
     */
    #active = false;
    /**
     * 按提交顺序保存等待执行的队列项；每项可被启动或取消，正在执行的操作不在该集合中。
     */
    #pending = new Set<{
        /**
         * 启动并执行该项对应的异步操作：从队列与取消监听中清理自己，占用活动槽并异步调用操作工厂。
         */
        run: () => void;
        /**
         * 在尚未启动时取消该项：将其移出队列并以取消原因或“流已关闭。”拒绝对应 Promise。
         */
        cancel: () => void;
    }>();
    /**
     * 关闭时通知活动操作，不等待不响应取消的第三方 I/O。
     */
    #stopped = new AbortController();
    /**
     * 创建串行化包装器。构造器本身不校验参数；`Stream.synchronized` 会先验证流类型及
     * `limit` 为非负安全整数。
     * @param stream 要被串行访问的底层流。
     * @param limit 活动操作之外允许同时排队的异步请求数量上限（不含正在执行的一个），0 表示不允许额外排队。
     */
    constructor(stream: Stream, limit: number) {
        super();
        this.#stream = stream;
        this.#limit = limit;
    }
    /**
     * 获取被包装的底层流，可用于查询其能力或状态。直接调用底层异步方法会绕过本包装器的串行队列。
     * @returns 构造时传入的底层 `Stream` 实例。
     */
    public get baseStream(): Stream { return this.#stream; }
    /**
     * 推进串行队列：若存在等待项，立即启动最早入队的一项；否则将活动标志复位为 `false`。
     * 在操作成功或失败后调用，保证一次只执行一个队列操作。
     */
    #next(): void {
        const next = this.#pending.values().next().value;
        if (next)
            next.run();
        else
            this.#active = false;
    }
    /**
     * 将操作工厂提交到串行队列。若当前空闲则立即占用执行槽并异步启动；否则加入 FIFO 队列，
     * 在信号中止时移除并拒绝。队列容量仅统计等待项，活动操作不占名额。操作工厂被调用前
     * 会再次检查取消与关闭状态，并在取出后清空引用以避免重复执行。
     * @template T 操作成功时的结果类型。
     * @param operation 执行实际异步工作并返回 Promise 的操作工厂；进入执行槽时调用一次。
     * @param signal 可选的取消信号；排队期间中止会立即移除并拒绝该请求，开始后用于检查及向下传递。
     * @returns 操作成功时以其结果兑现、发生取消/关闭/队列已满/操作失败时拒绝的 Promise。
     */
    #enqueue<T>(operation: ((/** 合并流关闭和调用方取消请求的信号。 */ active: AbortSignal) => Promise<T>) | undefined, signal?: AbortSignal): Promise<T> {
        return new Promise<T>(
            /**
             * 登记串行操作，在空闲时启动，否则加入等待队列。
             * @param resolve 交付本次操作的结果。
             * @param reject 传递执行失败或请求取消的原因。
             */
            (resolve, reject) => {
                checkAbort(signal);
                checkAbort(this.#stopped.signal);
                if (this.#active && this.#pending.size >= this.#limit)
                    throw new RangeError("流等待队列已满。");
                /**
                 * 从等待队列移除当前项，并解绑其取消信号监听；可由启动、取消或关闭路径重复调用。
                 */
                const remove = (): void => {
                    this.#pending.delete(entry);
                    signal?.removeEventListener("abort", entry.cancel);
                };
                const entry = {
                    /** 撤销未启动的请求并以取消或关闭原因拒绝等待。 */
                    cancel: (): void => {
                        remove();
                        reject(signal?.aborted ? createAbortError(signal) : new Error("流已关闭。"));
                    },
                    /** 取得串行执行权，移除等待监听后启动本次操作。 */
                    run: (): void => {
                        remove();
                        this.#active = true;
                        const active = signal ? AbortSignal.any([signal, this.#stopped.signal]) : this.#stopped.signal;
                        const work = Promise.resolve().then(/** 在异步执行前再次检查取消状态，并取出仅能执行一次的操作。 */ () => {
                            checkAbort(active);
                            const start = operation!;
                            operation = undefined;
                            return start(active);
                        }).finally(/** 无论执行成功与否，都将执行权交给下一项。 */ () => this.#next());
                        // 只提前结束调用方的等待；串行槽必须等真正的 I/O 完成后才可让出。
                        raceAbort(work, active).then(resolve, reject);
                    }
                };
                if (!this.#active)
                    entry.run();
                else {
                    this.#pending.add(entry);
                    signal?.addEventListener("abort", entry.cancel, {
                        /** 排队期间仅响应一次外部取消请求。 */
                        once: true
                    });
                }
            });
    }
    /**
     * 取消排队中的请求，结束活动操作的等待，并通知支持取消的底层流。
     */
    #stop(): void {
        this.#stopped.abort(new Error("流已关闭。"));
        for (const entry of this.#pending)
            entry.cancel();
    }
    /**
     * 指示底层流是否支持读写超时；直接转发底层能力查询。
     * @returns 底层流 `canTimeout` 的结果。
     */
    public override get canTimeout(): boolean { return this.#stream.canTimeout; }
    /**
     * 获取底层流的异步读取超时（毫秒）；底层不支持时按其原始语义抛出错误。
     * @returns 底层流的 `readTimeout` 值。
     */
    public override get readTimeout(): number { return this.#stream.readTimeout; }
    /**
     * 设置底层流的异步读取超时（毫秒），校验和错误行为由底层流决定。
     * @param value 要传给底层流的读取超时毫秒数。
     */
    public override set readTimeout(value: number) { this.#stream.readTimeout = value; }
    /**
     * 获取底层流的异步写入超时（毫秒）；底层不支持时按其原始语义抛出错误。
     * @returns 底层流的 `writeTimeout` 值。
     */
    public override get writeTimeout(): number { return this.#stream.writeTimeout; }
    /**
     * 设置底层流的异步写入超时（毫秒），校验和错误行为由底层流决定。
     * @param value 要传给底层流的写入超时毫秒数。
     */
    public override set writeTimeout(value: number) { this.#stream.writeTimeout = value; }
    /**
     * 指示底层流当前是否可读取；不经过串行队列，直接反映底层状态。
     * @returns 底层流 `canRead` 的结果。
     */
    public override get canRead(): boolean { return this.#stream.canRead; }
    /**
     * 指示底层流是否支持随机定位；不经过串行队列，直接反映底层能力。
     * @returns 底层流 `canSeek` 的结果。
     */
    public override get canSeek(): boolean { return this.#stream.canSeek; }
    /**
     * 指示底层流当前是否可写入；不经过串行队列，直接反映底层状态。
     * @returns 底层流 `canWrite` 的结果。
     */
    public override get canWrite(): boolean { return this.#stream.canWrite; }
    /**
     * 获取底层流的总长度（字节）；底层不支持获取长度时按其原始语义抛出错误。
     * @returns 底层流的 `length` 值。
     */
    public override get length(): number { return this.#stream.length; }
    /**
     * 获取底层流当前的读写位置；不经过串行队列。
     * @returns 底层流的 `position` 值。
     */
    public override get position(): number { return this.#stream.position; }
    /**
     * 设置底层流当前的读写位置，直接委托底层流处理，不经过串行队列。
     * @param value 要传给底层流的新字节位置。
     */
    public override set position(value: number) { this.#stream.position = value; }
    /**
     * 同步读取：直接调用底层流的 `read`，不占用或等待串行队列。
     * @param buffer 接收数据的字节数组。
     * @param offset 写入 `buffer` 的起始字节偏移量。
     * @param count 本次最多读取的字节数。
     * @returns 底层 `read` 返回的实际读取字节数。
     */
    public override read(buffer: Uint8Array, offset: number, count: number): number {
        return this.#stream.read(buffer, offset, count);
    }
    /**
     * 同步写入：直接调用底层流的 `write`，不占用或等待串行队列。
     * @param buffer 提供待写入数据的字节数组。
     * @param offset 从 `buffer` 开始读取数据的起始字节偏移量。
     * @param count 要写入的字节数。
     */
    public override write(buffer: Uint8Array, offset: number, count: number): void {
        this.#stream.write(buffer, offset, count);
    }
    /**
     * 串行执行异步读取。即使调用方没有提供信号，关闭也可随时结束等待，因此在执行时
     * 分配暂存区隔离迟到的写入；底层若忽略取消，执行槽仍会占用至其真正完成。
     * @param buffer 接收数据的字节数组。
     * @param offset 写入 `buffer` 的起始字节偏移量。
     * @param count 本次最多读取的字节数。
     * @param signal 可选的取消信号；中止后调用方 Promise 可立即以取消错误拒绝。
     * @returns 底层读取结果；排队已满、已关闭或取消时拒绝。
     */
    public override async readAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<any> {
        validateRange(buffer, offset, count);
        const { result, scratch } = await this.#enqueue(
            /**
             * 在独立暂存区完成底层读取。
             * @param active 读取期间生效的组合取消信号。
             */
            async active => {
                const scratch = new Uint8Array(count);
                const result = await this.#stream.readAsync(scratch, 0, count, active);
                return {
                    /** 底层读取返回的字节数、数据块或错误值。 */
                    result,
                    /** 隔离迟到的底层写入，取消后不再修改调用方缓冲区。 */
                    scratch
                };
            }, signal);
        checkAbort(signal);
        checkAbort(this.#stopped.signal);
        if (result instanceof Uint8Array)
            buffer.set(scratch.subarray(0, result.length), offset);
        else if (typeof result === "number" && result > 0)
            buffer.set(scratch.subarray(0, result), offset);
        return result;
    }
    /**
     * 串行执行异步写入。轮到执行后先复制出独立字节快照再写入，因此取消或关闭后
     * 调用方可立即复用原缓冲区，但底层若继续写入仍占用执行槽直至真正完成。
     * @param buffer 提供待写入数据的字节数组。
     * @param offset 从 `buffer` 开始读取数据的起始字节偏移量。
     * @param count 要写入的字节数。
     * @param signal 可选的取消信号；中止时以取消错误拒绝等待。
     * @returns 底层写入结果；排队已满、已关闭、取消或写入失败时拒绝。
     */
    public override writeAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<any> {
        return this.#enqueue(
            /**
             * 在取得执行权后复制待写区间并交给底层流。
             * @param active 写入期间生效的组合取消信号。
             */
            active => {
                validateRange(buffer, offset, count);
                const copy = new Uint8Array(buffer.subarray(offset, offset + count));
                return this.#stream.writeAsync(copy, 0, count, active);
            }, signal);
    }
    /**
     * 同步刷新：直接调用底层流的 `flush`，不经过串行队列，也不等待通过队列提交的操作。
     */
    public override flush(): void { this.#stream.flush(); }
    /**
     * 通过串行队列异步刷新底层流，确保它与已排队的异步读写按提交顺序执行。
     * @returns 底层 `flushAsync()` 的 Promise；排队已满或已关闭时拒绝。
     */
    public override flushAsync(): Promise<void> { return this.#enqueue(/** 在先前的排队操作结束后刷新底层流。 */ () => this.#stream.flushAsync()); }
    /**
     * 同步定位：直接调用底层流的 `seek`，不经过串行队列。
     * @param offset 相对于 `origin` 的字节偏移量。
     * @param origin 定位参考点。
     * @returns 底层 `seek` 返回的新位置。
     */
    public override seek(offset: number, origin: SeekOrigin): number { return this.#stream.seek(offset, origin); }
    /**
     * 同步修改长度：直接调用底层流的 `setLength`，不经过串行队列。
     * @param value 请求设置的新长度（字节）。
     */
    public override setLength(value: number): void { this.#stream.setLength(value); }
    /**
     * 释放包装器：先停止接收并立即拒绝所有仍在排队的异步请求，再同步释放底层流和基类状态。
     * 已经占用执行槽的操作不会在这里被等待，是否中止由底层流的释放实现决定。
     */
    public override [Symbol.dispose](): void {
        this.#stop();
        this.#stream[Symbol.dispose]();
        super[Symbol.dispose]();
    }
    /**
     * 异步关闭包装器：重复调用直接返回；首次调用先停止并取消等待队列，再等待底层流的
     * `[Symbol.asyncDispose]()`（若底层提供 `closeAsync()` 则优先使用）完成优雅关闭。
     * @returns 底层异步释放完成后兑现的 Promise；底层关闭失败时拒绝，等待队列此时已全部拒绝。
     */
    public async closeAsync(): Promise<void> {
        if (this.#stopped.signal.aborted)
            return;
        this.#stop();
        await this.#stream[Symbol.asyncDispose]();
    }
}
/**
 * 双向流适配器。读侧复用 `SourceStream` 对可读源或异步迭代器的适配；写侧把数据委托给
 * Node 风格可写流的 `write`/`drain`，或 Web `WritableStream` 的 `writer.write()`。
 * Node 同步写入遇到背压时数据已交给底层，但方法会抛错提示改用异步写入；异步写入会等待
 * `drain` 或 writer Promise，并尊重取消信号。本地释放会中止内部关闭控制器、释放读取迭代器
 * 与写入锁（尽力而为）；`closeAsync` 会在关闭写入侧后释放全部本地资源。
 */
class DuplexStreamAdapter extends SourceStream {
    /**
     * 原始的 Node 双向流或 Web 双向流对象；释放后置为 `null`。
     */
    #source: any;
    /**
     * Web 可写侧的默认写入器；仅在 Web 双向流创建成功且未释放时存在。
     */
    #writer: any = null;
    /** 只给 Web writer 提交一个实际写入。排队期间不复制输入，也不向阻塞的 Promise 追加监听。 */
    #writes = new WaitQueue(1024);
    /** 是否已有异步写入正在进行，用于串行化 Web writer 写入。 */
    #writing = false;
    /**
     * 绑定到 Node 风格源流的同步写入函数；仅当源对象提供 `write` 方法时存在。
     */
    #nodeWrite: ((/** 要提交给底层流的字节块。 */ chunk: Uint8Array) => boolean) | null = null;
    /**
     * 本地释放时触发的中止控制器；用于打断等待 Web 写入、Node `drain` 或 `finish` 的异步写入。
     */
    #closing = new AbortController();
    /**
     * 初始化双向流适配器。Web 双向流先通过 `SourceStream` 适配其 `readable`，再获取
     * `writable.getWriter()`；Node 双向流直接把自身交给 `SourceStream` 并以 `write` 作为写入口。
     * 写入器获取失败时会先释放已经建立的读侧，再重新抛出错误。
     * @param source 同时提供可读接口与 `write` 的 Node 双向流，或具备 `readable` 及带
     * `getWriter` 的 `writable` 的 Web 双向流。
     * @throws {Error} 写入器获取失败、读侧无法适配时抛出；获取失败前会释放读侧资源。
     */
    constructor(source: any, bufferSize = 81920) {
        super(typeof source.writable?.getWriter === "function" ? source.readable : source, bufferSize);
        this.#source = source;
        if (typeof source.write === "function") {
            this.#nodeWrite = /** 保留源流作为写入方法的接收者。 @param chunk 本次提交的字节块。 */ (chunk: Uint8Array) => source.write(chunk);
        }
        else {
            try {
                this.#writer = source.writable.getWriter();
            }
            catch (error) {
                super[Symbol.dispose]();
                throw error;
            }
        }
    }
    /**
     * 指示该双向适配器是否可写。实际能否立即写入、是否触发背压或是否已结束由底层流决定；
     * 本地释放后实例方法会被基类释放逻辑拦截。
     * @returns 恒为 `true`。
     */
    public override get canWrite(): boolean { return true; }
    /**
     * 同步写入一段字节。先把指定区间复制为独立块，再交给 Node 风格底层流的 `write`。
     * 若底层 `write` 返回 `false`，该块其实已经交给底层，但本方法仍抛出 `EvalError` 提醒
     * 进入背压状态并建议改用 `writeAsync()`；Web 双向流不支持同步写入。`count` 为 0 时直接返回。
     * @param buffer 提供待写入数据的字节数组。
     * @param offset 从 `buffer` 开始读取数据的起始字节偏移量。
     * @param count 要写入的字节数。
     * @throws {TypeError} `buffer` 不是 `Uint8Array` 时抛出。
     * @throws {RangeError} `offset`/`count` 为负数或区间越界时抛出。
     * @throws {EvalError} 底层返回背压、目标只支持异步写入或当前没有写入通道时抛出。
     */
    public override write(buffer: Uint8Array, offset: number, count: number): void {
        if (!(buffer instanceof Uint8Array))
            throw new TypeError("“buffer”必须是 Uint8Array。");
        if (offset < 0 || count < 0 || buffer.length - offset < count)
            throw new RangeError("“offset”和“count”超出范围。");
        if (count === 0)
            return;
        if (this.#nodeWrite) {
            const chunk = new Uint8Array(buffer.subarray(offset, offset + count));
            const ok = this.#nodeWrite(chunk);
            if (ok === false)
                throw new EvalError("底层可写流背压已满，请使用 writeAsync()。");
            return;
        }
        throw new EvalError("该双向流不支持同步写入，请使用 writeAsync()。");
    }
    /**
     * 异步写入一段字节。先校验参数、取消状态并复制独立数据块。Web 目标等待
     * `writer.write(chunk)` 真正完成后才提交下一笔，即便前一笔的等待被取消；
     * Node 目标调用 `write(chunk)`，当它返回 `false` 时等待
     * `drain`。等待过程同时响应调用方取消信号和本地释放控制器。Node 数据已交给底层后
     * 若等待 `drain` 被取消，底层仍可能已经接受或写出该块；`count` 为 0 时直接返回 0。
     * @param buffer 提供待写入数据的字节数组。
     * @param offset 从 `buffer` 开始读取数据的起始字节偏移量。
     * @param count 要写入的字节数。
     * @param signal 可选的取消信号；在开始前或等待底层写入/排空期间中止时以取消错误拒绝。
     * @returns 成功交给底层（并在需要时排空）后兑现写入字节数的 Promise。
     * @throws {TypeError} `buffer` 不是 `Uint8Array` 时抛出。
     * @throws {RangeError} `offset`/`count` 为负数或区间越界时抛出。
     * @throws {Error} 写入失败、底层提前关闭、取消或没有可用写入通道时拒绝。
     */
    public override async writeAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<any> {
        validateRange(buffer, offset, count);
        const active = signal ? AbortSignal.any([signal, this.#closing.signal]) : this.#closing.signal;
        checkAbort(active);
        if (count === 0)
            return 0;
        if (this.#writer) {
            if (this.#writing) {
                await this.#writes.submit(/** 尝试占用唯一的 Web 写入槽，已占用时继续等待。 */ () => {
                    if (this.#writing) return undefined;
                    this.#writing = true;
                    return true;
                }, -1, "写入", active);
            }
            else this.#writing = true;
            // 调用方取消只放弃等待；直到 write 自身完成才放行下一笔。
            await raceAbort(this.#writeWeb(buffer, offset, count, active), active);
            return count;
        }
        if (this.#nodeWrite) {
            const chunk = new Uint8Array(buffer.subarray(offset, offset + count));
            const ok = this.#nodeWrite(chunk);
            if (ok === false)
                await waitNode(this.#source, "drain", active);
            return count;
        }
        throw new EvalError("当前流不支持写入。");
    }
    /**
     * 通过 Web WritableStream writer 写入一块数据并等待背压完成。
     * @param buffer 提供待写入数据的缓冲区。
     * @param offset 起始偏移量。
     * @param count 要写入的字节数。
     * @param active 组合后的取消信号。
     */
    #writeWeb(buffer: Uint8Array, offset: number, count: number, active: AbortSignal): Promise<void> {
        try {
            checkAbort(active);
            const chunk = new Uint8Array(buffer.subarray(offset, offset + count));
            return Promise.resolve(this.#writer.write(chunk)).finally(this.#finishWrite);
        }
        catch (error) {
            this.#finishWrite();
            throw error;
        }
    }
    /** 清除正在写入标记并推进等待队列。 */
    #finishWrite = (): void => {
        this.#writing = false;
        this.#writes.pump();
    };
    /**
     * 释放双向适配器：先中止内部关闭控制器以拒绝正在等待的写入，再尽力释放 Web 写入锁，
     * 清空源流与写入函数引用，最后释放继承自只读侧的迭代器/缓存并调用基类释放逻辑。
     * 不主动调用底层 `destroy()` 或 `writer.abort()`，也不等待正在进行的底层 I/O 结束。
     */
    public override [Symbol.dispose](): void {
        this.#closing.abort();
        try {
            this.#writer?.releaseLock?.();
        }
        catch { /* 已释放 */ }
        this.#writer = this.#source = this.#nodeWrite = null;
        super[Symbol.dispose]();
    }
    /**
     * 异步关闭双向适配器：Web 目标先等待 `writer.close()` 完成；Node 目标在提供 `end()`
     * 时调用它（不等待其 `finish` 事件）。无论关闭成功还是抛错，最后都会执行本地同步释放，
     * 中止等待中的写入并释放读写侧本地资源。
     * @returns 写入侧关闭且本地释放完成后兑现的 Promise；`writer.close()` 或 `end()` 抛错时拒绝。
     */
    public async closeAsync(): Promise<void> {
        try {
            if (this.#writer)
                await this.#writer.close();
            else if (typeof this.#source.end === "function")
                this.#source.end();
        }
        finally {
            this[Symbol.dispose]();
        }
    }
}
hideStaticOverloads(Stream);
hideStaticOverloads(NullStream);
