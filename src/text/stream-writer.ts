import overload from "@jyostudio/overload";
import Encoding from "@jyostudio/text/dist/encoding.js";
import UTF8Encoding from "@jyostudio/text/dist/utf8-encoding.js";
import { hideStaticOverloads, setDisposeStatus } from "../internal/utils.js";
import { WaitQueue, waitWithSignal } from "../internal/async-wait-queue.js";
import Stream from "../core/stream.js";
import TextWriter from "./text-writer.js";
/**
 * 实现一个 TextWriter，用于将字符写入字节流。
 */
export default class StreamWriter extends TextWriter {
    /**
     * 基础流。
     */
    #stream: Stream;
    /**
     * 使用的字符编码。
     */
    #encoding: Encoding;
    /**
     * 内部字节缓冲区。
     */
    #buffer: Uint8Array;
    /**
     * 缓冲区中已使用的字节数。
     */
    #bufferPos: number = 0;
    /**
     * 关闭时是否保留基础流打开。
     */
    #leaveOpen: boolean;
    /**
     * 是否在每次写入后自动刷新。
     */
    #autoFlush: boolean = false;
    /**
     * 是否已写入编码前导码。
     */
    #preambleWritten: boolean = false;
    /**
     * 是否已关闭。
     */
    #closed: boolean = false;
    /**
     * 是否已经使用过异步写入/刷新/关闭路径。
     */
    #usedAsync: boolean = false;
    /** 上限可动态调整，入队前检查；保留独立的关闭通道。 */
    #waiters = new WaitQueue(Number.MAX_SAFE_INTEGER);
    /** 未完成异步操作上限，防止未 await 调用造成无界排队。 */
    #maxPendingAsyncOperations: number = 1024;
    /** 仅持有写入权的操作可以使用共享字节缓冲区。 */
    #asyncBusy = false;
    /**
     * 正在进行中的异步关闭操作，用于保证多次关闭只执行一次。
     */
    #closing?: Promise<void>;
    /**
     * 在关闭时中止所有尚未完成的异步写入、刷新操作的信号源。
     */
    #stop = new AbortController();
    /**
     * 使用默认的 UTF-8 编码初始化 StreamWriter 类的新实例。
     * @param stream 基础流。
     */
    public constructor(stream: Stream);
    /**
     * 使用指定编码初始化 StreamWriter 类的新实例。
     * @param stream 接收写入字节的底层流。
     * @param encoding 用于把字符编码为字节的编码器。
     */
    public constructor(stream: Stream, encoding: Encoding);
    /**
     * 使用指定编码和缓冲区大小初始化 StreamWriter 类的新实例。
     * @param stream 接收写入字节的底层流。
     * @param encoding 用于把字符编码为字节的编码器。
     * @param bufferSize 内部字节缓冲区大小。
     */
    public constructor(stream: Stream, encoding: Encoding, bufferSize: number);
    /**
     * 使用指定编码、缓冲区大小和留开选项初始化 StreamWriter 类的新实例。
     * @param stream 接收写入字节的底层流。
     * @param encoding 用于把字符编码为字节的编码器。
     * @param bufferSize 内部字节缓冲区大小。
     * @param leaveOpen 关闭写入器时是否保持底层流打开。
     */
    public constructor(stream: Stream, encoding: Encoding, bufferSize: number, leaveOpen: boolean);
    /**
     * 校验参数并创建流写入器，默认使用 UTF-8、1024 字节缓冲且关闭时关闭底层流。
     * @param stream 接收写入字节的底层流。
     * @param encoding 字符编码器，默认 UTF-8。
     * @param bufferSize 内部字节缓冲区大小，默认 1024。
     * @param leaveOpen 关闭时是否保留底层流打开，默认 false。
     * @throws {TypeError} 流或编码类型无效时抛出。
     * @throws {RangeError} 缓冲区大小不是正整数时抛出。
     */
    public constructor(stream: any, encoding: any = new UTF8Encoding(), bufferSize: any = 1024, leaveOpen: boolean = false) {
        super();
        if (!(stream instanceof Stream)) {
            throw new TypeError("“stream”必须是 Stream 实例。");
        }
        if (!(encoding instanceof Encoding)) {
            throw new TypeError("“encoding”必须是 Encoding 实例。");
        }
        if (!Number.isInteger(bufferSize) || bufferSize <= 0) {
            throw new RangeError("“bufferSize”必须是大于 0 的整数。");
        }
        this.#stream = stream;
        this.#encoding = encoding;
        this.#buffer = new Uint8Array(bufferSize);
        this.#leaveOpen = !!leaveOpen;
    }
    /**
     * 获取将字符转换为写到基础流的字节时使用的字符编码。
     */
    public override get encoding(): Encoding {
        return this.#encoding;
    }
    /**
     * 获取基础流。
     */
    public get baseStream(): Stream {
        return this.#stream;
    }
    /** 获取或设置未完成的异步写入/刷新操作数量上限，包含正在执行的操作，默认 1024。 */
    public get maxPendingAsyncOperations(): number { return this.#maxPendingAsyncOperations; }
    /**
     * 设置允许同时排队与执行的异步写入/刷新操作上限。
     * @param value 大于 0 的安全整数上限。
     * @throws {RangeError} 取值不是正安全整数时抛出。
     */
    public set maxPendingAsyncOperations(value: number) {
        if (!Number.isSafeInteger(value) || value <= 0)
            throw new RangeError("“maxPendingAsyncOperations”必须是大于 0 的安全整数。");
        this.#maxPendingAsyncOperations = value;
    }
    /**
     * 获取或设置是否在每次写入后自动刷新缓冲区。
     */
    public get autoFlush(): boolean {
        return this.#autoFlush;
    }
    /**
     * 设置是否在每次写入后自动刷新；同步写入器开启时会立即刷出已有缓冲区。
     * @param value 是否启用自动刷新。
     */
    public set autoFlush(value: boolean) {
        this.#autoFlush = !!value;
        // 保留同步写入器开启 autoFlush 时立即刷新的既有行为；
        // 异步流或已使用异步路径时，不在同步 setter 中强制走同步写入。
        if (this.#autoFlush && !this.#usedAsync && (this.#bufferPos > 0 || !this.#looksAsyncCapable())) {
            this.flush();
        }
    }
    /**
     * 检查底层流是否重写了异步读取、写入、刷新或关闭方法。
     */
    #looksAsyncCapable(): boolean {
        const stream = this.#stream as any;
        return stream.readAsync !== Stream.prototype.readAsync
            || stream.writeAsync !== Stream.prototype.writeAsync
            || stream.flushAsync !== Stream.prototype.flushAsync
            || typeof stream.closeAsync === "function";
    }
    /**
     * 断言写入器未关闭且没有进行中的异步操作，以允许同步访问共享缓冲区。
     * @throws {Error} 已关闭或异步操作尚未结束时抛出。
     */
    #assertOpen(): void {
        if (this.#closed) {
            throw new Error("实例已被释放，无法调用方法。");
        }
        if (this.#asyncBusy || this.#closing)
            throw new Error("异步操作尚未结束，无法同步写入或刷新。");
    }
    /**
     * 在格式化输入前检查关闭状态、取消信号与异步操作容量，避免为已满队列构造大字符串。
     * @param signal 可选的调用方取消信号。
     * @throws {Error} 写入器正在关闭或信号已取消时抛出。
     * @throws {RangeError} 异步操作排队达到上限时抛出。
     */
    #checkCapacity(signal?: AbortSignal): void {
        if (this.#closed || this.#closing)
            throw new Error("写入器正在关闭。");
        signal?.throwIfAborted();
        if (this.#waiters.size + Number(this.#asyncBusy) >= this.#maxPendingAsyncOperations)
            throw new RangeError("异步操作排队已达到上限，请等待已有操作完成后再写入。");
    }
    /**
     * 申请共享缓冲区的独占写入权；取消等待时直接移除任务而不保留依赖前序操作的 Promise 链。
     * @param signal 可选的取消信号。
     * @returns 获得写入权时完成的 Promise。
     */
    #acquire(signal?: AbortSignal): Promise<boolean> {
        return this.#waiters.submit(/** 仅在缓冲区空闲时取得独占写入权。 */ () => {
            if (this.#asyncBusy)
                return undefined;
            this.#asyncBusy = true;
            return true;
        }, -1, "异步写入", signal);
    }
    /**
     * 检查容量并将写入或刷新操作加入串行队列，等待取得独占权后执行。
     * @param operation 在独占写入权下执行的异步操作。
     * @param signal 可选的调用方取消信号。
     * @returns 操作完成或取消后的 Promise。
     */
    async #enqueueAsync(operation: (/** 写入器关闭或调用方取消时中止的信号。 */ signal: AbortSignal) => Promise<void>, signal?: AbortSignal): Promise<void> {
        this.#checkCapacity(signal);
        const effective = signal === undefined ? this.#stop.signal : AbortSignal.any([signal, this.#stop.signal]);
        await this.#acquire(effective);
        return waitWithSignal(this.#runAsync(operation, effective), effective);
    }
    /**
     * 执行已取得独占权的异步操作；即使调用方取消等待，也会等待底层操作结束后再释放共享缓冲区。
     * @param operation 接收组合取消信号的异步操作。
     * @param effective 调用方信号与关闭信号合并后的有效取消信号。
     * @returns 操作结束并释放独占权后的 Promise。
     */
    async #runAsync(operation: (/** 执行写入或刷新时应监听的组合信号。 */ signal: AbortSignal) => Promise<void>, effective: AbortSignal): Promise<void> {
        try {
            effective.throwIfAborted();
            await operation(effective);
            effective.throwIfAborted();
        }
        finally {
            this.#asyncBusy = false;
            this.#waiters.pump();
        }
    }
    /**
     * 将字节数组的指定区间按字节码逐个转为字符串。
     * @param buffer 输入字节数组。
     * @param index 起始偏移量，默认 0。
     * @param count 转换的字节数，默认读取至末尾。
     * @returns 转换得到的字符串。
     */
    #bytesToText(buffer: Uint8Array, index: number = 0, count: number = buffer.length): string {
        let value = "";
        for (let i = 0; i < count; i++) {
            value += String.fromCharCode(buffer[index + i]);
        }
        return value;
    }
    /**
     * 将字符数组的指定区间拼接为字符串。
     * @param buffer 输入字符数组。
     * @param index 起始索引，默认 0。
     * @param count 拼接字符数，默认读取至末尾。
     * @returns 拼接得到的字符串。
     */
    #charsToText(buffer: Array<string>, index: number = 0, count: number = buffer.length): string {
        let value = "";
        for (let i = 0; i < count; i++) {
            value += buffer[index + i];
        }
        return value;
    }
    /**
     * 将字节数组写入文本流。
     * @param buffer 待写入的字节数组。
     */
    public override write(buffer: Uint8Array): void;
    /**
     * 将字符数组写入文本流。
     * @param buffer 待写入的字符数组。
     */
    public override write(buffer: Array<string>): void;
    /**
     * 将字符的子数组写入文本流。
     * @param buffer 待写入字符的数组。
     * @param index 在缓冲区中的起始索引。
     * @param count 要写入的字符数。
     */
    public override write(buffer: Array<string>, index: number, count: number): void;
    /**
     * 将 Boolean 值的文本表示形式写入文本流。
     * @param value 要写入的布尔值。
     */
    public override write(value: boolean): void;
    /**
     * 将数值的文本表示形式写入文本流。
     * @param value 要写入的数值。
     */
    public override write(value: number): void;
    /**
     * 将字符串写入文本流。
     * @param value 要写入的字符串。
     */
    public override write(value: string): void;
    /**
     * 将对象的文本表示形式写入文本流。
     * @param value 要写入的对象。
     */
    public override write(value: object): void;
    /**
     * 断言写入器可同步使用后，分派各类型的同步写入重载。
     * @param params 要写入的值及可选区间参数。
     * @returns 同步写入无返回值。
     */
    public override write(...params: any): any {
        this.#assertOpen();
        return StreamWriter.streamWriterWriteOverload.apply(this, params);
    }
    /**
     * 将字节、字符数组或各类值转为文本并同步写入流的重载分派器。
     */
    private static readonly streamWriterWriteOverload = overload()
        .add([Uint8Array],
            /**
             * 写入字节数组对应的字符。
             * @param this 当前流式文本写入器实例。
             * @param buffer 提供待写内容的字节数组。
             */
            function (this: StreamWriter, buffer: Uint8Array): void {
                let value = "";
                for (let i = 0; i < buffer.length; i++) {
                    value += String.fromCharCode(buffer[i]);
                }
                this.#writeString(value);
            })
        .add([Array],
            /**
             * 写入字符数组。
             * @param this 当前流式文本写入器实例。
             * @param buffer 提供待写内容的字符数组。
             */
            function (this: StreamWriter, buffer: Array<string>): void {
                this.#writeString(buffer.join(""));
            })
        .add([[Uint8Array, Array], Number, Number],
            /**
             * 写入指定数组区间。
             * @param this 当前流式文本写入器实例。
             * @param buffer 提供待写内容的字节数组或字符数组。
             * @param index 从源数据开始读取的下标。
             * @param count 要写入的元素数。
             */
            function (this: StreamWriter, buffer: Uint8Array | Array<string>, index: number, count: number): void {
                if (index < 0) {
                    throw new RangeError("“index”不能小于 0。");
                }
                if (count < 0) {
                    throw new RangeError("“count”不能小于 0。");
                }
                if (buffer.length - index < count) {
                    throw new RangeError("缓冲区长度减去索引小于计数。");
                }
                let value = "";
                if (buffer instanceof Uint8Array) {
                    for (let i = 0; i < count; i++) {
                        value += String.fromCharCode(buffer[index + i]);
                    }
                }
                else {
                    for (let i = 0; i < count; i++) {
                        value += buffer[index + i];
                    }
                }
                this.#writeString(value);
            })
        .add([Boolean],
            /**
             * 写入布尔值的文本表示。
             * @param this 当前流式文本写入器实例。
             * @param value 待写入的布尔值。
             */
            function (this: StreamWriter, value: boolean): void {
                this.#writeString(value ? "True" : "False");
            })
        .add([Number],
            /**
             * 写入数值的文本表示。
             * @param this 当前流式文本写入器实例。
             * @param value 待写入的数值。
             */
            function (this: StreamWriter, value: number): void {
                this.#writeString(value.toString());
            })
        .add([String],
            /**
             * 写入字符串。
             * @param this 当前流式文本写入器实例。
             * @param value 待写入的字符串。
             */
            function (this: StreamWriter, value: string): void {
                this.#writeString(value);
            })
        .add([Object],
            /**
             * 写入对象的文本表示。
             * @param this 当前流式文本写入器实例。
             * @param value 待写入的对象，可为 null。
             */
            function (this: StreamWriter, value: {} | null): void {
                this.#writeString(value?.toString() ?? "");
            }).compile();
    /**
     * 异步写入字节数组。
     * @param buffer 待写入的字节数组。
     * @returns 写入操作完成的 Promise。
     */
    public writeAsync(buffer: Uint8Array): Promise<void>;
    /**
     * 异步写入字符数组。
     * @param buffer 待写入的字符数组。
     * @returns 写入操作完成的 Promise。
     */
    public writeAsync(buffer: Array<string>): Promise<void>;
    /**
     * 异步写入字符数组的指定范围。
     * @param buffer 待写入字符的数组。
     * @param index 在缓冲区中的起始索引。
     * @param count 要写入的字符数。
     * @returns 写入操作完成的 Promise。
     */
    public writeAsync(buffer: Array<string>, index: number, count: number): Promise<void>;
    /**
     * 异步写入 Boolean 值的文本表示形式。
     * @param value 要写入的布尔值。
     * @returns 写入操作完成的 Promise。
     */
    public writeAsync(value: boolean): Promise<void>;
    /**
     * 异步写入数值的文本表示形式。
     * @param value 要写入的数值。
     * @returns 写入操作完成的 Promise。
     */
    public writeAsync(value: number): Promise<void>;
    /**
     * 异步写入字符串。
     * @param value 要写入的字符串。
     * @returns 写入操作完成的 Promise。
     */
    public writeAsync(value: string): Promise<void>;
    /**
     * 异步写入对象的文本表示形式。
     * @param value 要写入的对象。
     * @returns 写入操作完成的 Promise。
     */
    public writeAsync(value: object): Promise<void>;
    /**
     * 异步写入单个值，可在末尾传入取消信号。
     * @param value 要写入的字符串、数值、布尔值或对象。
     * @param signal 可选的取消信号。
     * @returns 写入操作完成的 Promise。
     */
    public writeAsync(value: string | number | boolean | object, signal?: AbortSignal): Promise<void>;
    /**
     * 异步写入字符数组的指定区间，并在末尾接受取消信号。
     * @param buffer 待写入字符的数组。
     * @param index 起始索引。
     * @param count 要写入的字符数。
     * @param signal 可选的取消信号。
     * @returns 写入操作完成的 Promise。
     */
    public writeAsync(buffer: string[], index: number, count: number, signal?: AbortSignal): Promise<void>;
    /**
     * 将异步写入格式化后加入串行队列，并在授权后写入底层流。
     * @param params 写入值、可选区间参数及末尾取消信号。
     * @returns 入队写入完成的 Promise。
     */
    public async writeAsync(...params: any): Promise<void> {
        this.#usedAsync = true;
        const signal = params.length === 2 || params.length === 4 ? params.pop() : undefined;
        this.#checkCapacity(signal);
        const text = StreamWriter.streamWriterWriteAsyncOverload.apply(this, params);
        return this.#enqueueAsync(
            /** 按队列顺序写入已格式化的文本。 @param active 当前写入的组合取消信号。 */
            active => this.#writeStringInternalAsync(text, active), signal);
    }
    /**
     * 将异步写入的第一阶段参数格式化为待写文本的重载分派器。
     */
    private static readonly streamWriterWriteAsyncOverload = overload()
        .add([Uint8Array],
            /**
             * 将字节数组对应的字符格式化为待写文本。
             * @param this 当前流式文本写入器实例。
             * @param buffer 提供待写内容的字节数组。
             */
            function (this: StreamWriter, buffer: Uint8Array): string {
                return this.#bytesToText(buffer);
            })
        .add([Array],
            /**
             * 将字符数组格式化为待写文本。
             * @param this 当前流式文本写入器实例。
             * @param buffer 提供待写内容的字符数组。
             */
            function (this: StreamWriter, buffer: Array<string>): string {
                return buffer.join("");
            })
        .add([[Uint8Array, Array], Number, Number],
            /**
             * 将指定数组区间格式化为待写文本。
             * @param this 当前流式文本写入器实例。
             * @param buffer 提供待写内容的字节数组或字符数组。
             * @param index 从源数据开始读取的下标。
             * @param count 要写入的元素数。
             */
            function (this: StreamWriter, buffer: Uint8Array | Array<string>, index: number, count: number): string {
                if (index < 0) {
                    throw new RangeError("“index”不能小于 0。");
                }
                if (count < 0) {
                    throw new RangeError("“count”不能小于 0。");
                }
                if (buffer.length - index < count) {
                    throw new RangeError("缓冲区长度减去索引小于计数。");
                }
                const value = buffer instanceof Uint8Array
                    ? this.#bytesToText(buffer, index, count)
                    : this.#charsToText(buffer, index, count);
                return value;
            })
        .add([Boolean],
            /**
             * 将布尔值的文本表示格式化为待写文本。
             * @param this 当前流式文本写入器实例。
             * @param value 待写入的布尔值。
             */
            function (this: StreamWriter, value: boolean): string {
                return value ? "True" : "False";
            })
        .add([Number],
            /**
             * 将数值的文本表示格式化为待写文本。
             * @param this 当前流式文本写入器实例。
             * @param value 待写入的数值。
             */
            function (this: StreamWriter, value: number): string {
                return value.toString();
            })
        .add([String],
            /**
             * 将字符串格式化为待写文本。
             * @param this 当前流式文本写入器实例。
             * @param value 待写入的字符串。
             */
            function (this: StreamWriter, value: string): string {
                return value;
            })
        .add([Object],
            /**
             * 将对象的文本表示格式化为待写文本。
             * @param this 当前流式文本写入器实例。
             * @param value 待写入的对象，可为 null。
             */
            function (this: StreamWriter, value: {} | null): string {
                return value?.toString() ?? "";
            }).compile();
    /**
     * 异步写入行结束符。
     */
    public writeLineAsync(): Promise<void>;
    /**
     * 异步写入后跟行结束符的字符串。
     * @param value 要写入的字符串。
     * @returns 写入操作完成的 Promise。
     */
    public writeLineAsync(value: string): Promise<void>;
    /**
     * 异步写入后跟行结束符的字符数组。
     * @param buffer 要写入的字符数组。
     * @returns 写入操作完成的 Promise。
     */
    public writeLineAsync(buffer: Array<string>): Promise<void>;
    /**
     * 异步写入后跟行结束符的字符子数组。
     * @param buffer 要写入的字符数组。
     * @param index 起始索引。
     * @param count 要写入的字符数。
     * @returns 写入操作完成的 Promise。
     */
    public writeLineAsync(buffer: Array<string>, index: number, count: number): Promise<void>;
    /**
     * 异步写入后跟行结束符的 Boolean 值文本。
     * @param value 要写入的布尔值。
     * @returns 写入操作完成的 Promise。
     */
    public writeLineAsync(value: boolean): Promise<void>;
    /**
     * 异步写入后跟行结束符的数值文本。
     * @param value 要写入的数值。
     * @returns 写入操作完成的 Promise。
     */
    public writeLineAsync(value: number): Promise<void>;
    /**
     * 异步写入后跟行结束符的对象文本。
     * @param value 要写入的对象。
     * @returns 写入操作完成的 Promise。
     */
    public writeLineAsync(value: object): Promise<void>;
    /**
     * 异步写入单个值及行结束符，可在末尾传入取消信号。
     * @param value 要写入的字符串、数值、布尔值或对象。
     * @param signal 可选的取消信号。
     * @returns 写入操作完成的 Promise。
     */
    public writeLineAsync(value: string | number | boolean | object, signal?: AbortSignal): Promise<void>;
    /**
     * 异步写入字符数组区间及行结束符，并在末尾接受取消信号。
     * @param buffer 要写入的字符数组。
     * @param index 起始索引。
     * @param count 要写入的字符数。
     * @param signal 可选的取消信号。
     * @returns 写入操作完成的 Promise。
     */
    public writeLineAsync(buffer: string[], index: number, count: number, signal?: AbortSignal): Promise<void>;
    /**
     * 格式化待写入的带换行文本，并加入串行异步写入队列。
     * @param params 写入值、区间参数及末尾取消信号。
     * @returns 入队写入完成的 Promise。
     */
    public async writeLineAsync(...params: any): Promise<void> {
        this.#usedAsync = true;
        const signal = params.length === 2 || params.length === 4 || (params.length === 1 && params[0] instanceof AbortSignal) ? params.pop() : undefined;
        this.#checkCapacity(signal);
        const text = StreamWriter.streamWriterWriteLineAsyncOverload.apply(this, params);
        return this.#enqueueAsync(
            /** 按队列顺序写入文本及行结束符。 @param active 当前写行操作的组合取消信号。 */
            active => this.#writeStringInternalAsync(text, active), signal);
    }
    /**
     * 将各类值和字符数组区间格式化为带 `newLine` 文本的重载分派器。
     */
    private static readonly streamWriterWriteLineAsyncOverload = overload()
        .add([],
            /**
             * 返回当前行结束符，供异步写入。
             * @param this 当前流式文本写入器实例。
             */
            function (this: StreamWriter): string {
                return this.newLine;
            })
        .add([String],
            /**
             * 将字符串格式化为待写文本并追加行结束符。
             * @param this 当前流式文本写入器实例。
             * @param value 待写入的字符串。
             */
            function (this: StreamWriter, value: string): string {
                return value + this.newLine;
            })
        .add([Array],
            /**
             * 将字符数组格式化为待写文本并追加行结束符。
             * @param this 当前流式文本写入器实例。
             * @param buffer 提供待写内容的字符数组。
             */
            function (this: StreamWriter, buffer: Array<string>): string {
                return buffer.join("") + this.newLine;
            })
        .add([Array<string>, Number, Number],
            /**
             * 将指定数组区间格式化为待写文本并追加行结束符。
             * @param this 当前流式文本写入器实例。
             * @param buffer 提供待写内容的字符数组。
             * @param index 从源数据开始读取的下标。
             * @param count 要写入的字符数。
             */
            function (this: StreamWriter, buffer: Array<string>, index: number, count: number): string {
                if (index < 0) {
                    throw new RangeError("“index”不能小于 0。");
                }
                if (count < 0) {
                    throw new RangeError("“count”不能小于 0。");
                }
                if (buffer.length - index < count) {
                    throw new RangeError("缓冲区长度减去索引小于计数。");
                }
                return this.#charsToText(buffer, index, count) + this.newLine;
            })
        .add([Boolean],
            /**
             * 将布尔值的文本表示格式化为待写文本并追加行结束符。
             * @param this 当前流式文本写入器实例。
             * @param value 待写入的布尔值。
             */
            function (this: StreamWriter, value: boolean): string {
                return (value ? "True" : "False") + this.newLine;
            })
        .add([Number],
            /**
             * 将数值的文本表示格式化为待写文本并追加行结束符。
             * @param this 当前流式文本写入器实例。
             * @param value 待写入的数值。
             */
            function (this: StreamWriter, value: number): string {
                return value.toString() + this.newLine;
            })
        .add([Object],
            /**
             * 将对象的文本表示格式化为待写文本并追加行结束符。
             * @param this 当前流式文本写入器实例。
             * @param value 待写入的对象，可为 null。
             */
            function (this: StreamWriter, value: {} | null): string {
                const text = value instanceof Uint8Array ? this.#bytesToText(value) : (value?.toString() ?? "");
                return text + this.newLine;
            }).compile();
    /**
     * 解析并记录需要写出的前导码。
     */
    #takePreamble(): Uint8Array | null {
        if (this.#preambleWritten)
            return null;
        this.#preambleWritten = true;
        let preamble: Uint8Array | undefined;
        try {
            preamble = (this.#encoding as any).getPreamble?.();
        }
        catch {
            preamble = undefined;
        }
        if (!preamble || preamble.length === 0)
            return null;
        let atBeginning = true;
        try {
            if (this.#stream.canSeek && this.#stream.position !== 0) {
                atBeginning = false;
            }
        }
        catch {
            atBeginning = true;
        }
        return atBeginning ? preamble : null;
    }
    /**
     * 写入编码前导码（若存在且基础流位置为开头）。
     */
    #ensurePreamble(): void {
        const preamble = this.#takePreamble();
        if (preamble) {
            this.#writeBytes(preamble);
        }
    }
    /**
     * 若编码具有前导码且尚未写入，则异步写入该前导码。
     * @param signal 可选的取消信号。
     */
    async #ensurePreambleAsync(signal?: AbortSignal): Promise<void> {
        signal?.throwIfAborted();
        const preamble = this.#takePreamble();
        if (preamble) {
            await this.#writeBytesAsync(preamble, signal);
        }
    }
    /**
     * 将内部字节缓冲区中已有的数据同步写到基础流并清空缓冲计数。
     */
    #flushBuffer(): void {
        if (this.#bufferPos > 0) {
            this.#stream.write(this.#buffer, 0, this.#bufferPos);
            this.#bufferPos = 0;
        }
    }
    /**
     * 异步写出内部缓冲区内容，并在写出前清零缓冲计数以避免同步重复刷出。
     * @param signal 可选的取消信号。
     */
    async #flushBufferAsync(signal?: AbortSignal): Promise<void> {
        signal?.throwIfAborted();
        if (this.#bufferPos > 0) {
            // 正在写出的缓冲区不能再被同步 close 重复刷出。
            const count = this.#bufferPos;
            this.#bufferPos = 0;
            await this.#writeAllToStreamAsync(this.#buffer, 0, count, signal);
        }
    }
    /**
     * 循环调用底层异步写入直至指定区间全部写出；部分写出失败时保留剩余缓冲数据。
     * @param bytes 包含待写入数据的数组。
     * @param offset 起始字节偏移量。
     * @param count 要写出的总字节数。
     * @param signal 可选的取消信号。
     * @throws {RangeError} 底层流返回非法写入数时抛出。
     * @throws {Error} 底层流返回零进度时抛出。
     */
    async #writeAllToStreamAsync(bytes: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<void> {
        let remaining = count;
        let currentOffset = offset;
        try {
            while (remaining > 0) {
                signal?.throwIfAborted();
                const result = signal ? await this.#stream.writeAsync(bytes, currentOffset, remaining, signal)
                    : await this.#stream.writeAsync(bytes, currentOffset, remaining);
                if (result instanceof Error)
                    throw result;
                const written = typeof result === "number" ? result : remaining;
                if (!Number.isInteger(written) || written < 0 || written > remaining)
                    throw new RangeError("底层流返回了无效的写入字节数。");
                if (written === 0)
                    throw new Error("底层流未能写入字节。");
                currentOffset += written;
                remaining -= written;
            }
        }
        finally {
            // 短写后中止或失败，下次刷新只重试未写出的尾部。
            if (remaining && bytes === this.#buffer && !this.#closed) {
                bytes.copyWithin(0, currentOffset, currentOffset + remaining);
                this.#bufferPos = remaining;
            }
        }
    }
    /**
     * 将字节同步写入内部缓冲区；大块且缓冲为空时直接写入基础流。
     * @param bytes 待写入字节。
     */
    #writeBytes(bytes: Uint8Array): void {
        if (bytes.length === 0)
            return;
        if (bytes.length >= this.#buffer.length && this.#bufferPos === 0) {
            this.#stream.write(bytes, 0, bytes.length);
            return;
        }
        let offset = 0;
        while (offset < bytes.length) {
            const n = Math.min(bytes.length - offset, this.#buffer.length - this.#bufferPos);
            this.#buffer.set(bytes.subarray(offset, offset + n), this.#bufferPos);
            this.#bufferPos += n;
            offset += n;
            if (this.#bufferPos === this.#buffer.length) {
                this.#flushBuffer();
            }
        }
    }
    /**
     * 将字节异步写入内部缓冲区；大块且缓冲为空时直接写出，满缓冲时等待刷新。
     * @param bytes 待写入字节。
     * @param signal 可选的取消信号。
     */
    async #writeBytesAsync(bytes: Uint8Array, signal?: AbortSignal): Promise<void> {
        signal?.throwIfAborted();
        if (bytes.length === 0)
            return;
        if (bytes.length >= this.#buffer.length && this.#bufferPos === 0) {
            await this.#writeAllToStreamAsync(bytes, 0, bytes.length, signal);
            return;
        }
        let offset = 0;
        while (offset < bytes.length) {
            const n = Math.min(bytes.length - offset, this.#buffer.length - this.#bufferPos);
            this.#buffer.set(bytes.subarray(offset, offset + n), this.#bufferPos);
            this.#bufferPos += n;
            offset += n;
            if (this.#bufferPos === this.#buffer.length) {
                await this.#flushBufferAsync(signal);
                signal?.throwIfAborted();
            }
        }
    }
    /**
     * 将字符串编码为字节并同步写入，必要时写出编码前导码并自动刷新。
     * @param value 待写入字符串。
     */
    #writeString(value: string): void {
        if (!value)
            return;
        this.#ensurePreamble();
        this.#writeBytes(this.#encoding.getBytes(value));
        if (this.#autoFlush) {
            this.flush();
        }
    }
    /**
     * 在异步写入队列持有共享缓冲区所有权时，将字符串编码并写到基础流。
     * @param value 待写入字符串。
     * @param signal 当前异步操作的取消信号。
     */
    async #writeStringInternalAsync(value: string, signal: AbortSignal): Promise<void> {
        if (!value)
            return;
        await this.#ensurePreambleAsync(signal);
        signal.throwIfAborted();
        await this.#writeBytesAsync(this.#encoding.getBytes(value), signal);
        if (this.#autoFlush) {
            await this.#flushInternalAsync(signal);
        }
    }
    /**
     * 优先异步刷新底层流，底层不支持时退回同步刷新。
     * @param signal 可选的取消信号。
     */
    async #flushStreamAsync(signal?: AbortSignal): Promise<void> {
        signal?.throwIfAborted();
        const stream = this.#stream as any;
        if (typeof stream.flushAsync === "function") {
            const result = await stream.flushAsync();
            if (result instanceof Error)
                throw result;
            return;
        }
        this.#stream.flush();
    }
    /**
     * 异步写出前导码、内部缓冲区并刷新底层流。
     * @param signal 可选的取消信号。
     */
    async #flushInternalAsync(signal?: AbortSignal): Promise<void> {
        signal?.throwIfAborted();
        await this.#ensurePreambleAsync(signal);
        await this.#flushBufferAsync(signal);
        await this.#flushStreamAsync(signal);
    }
    /**
     * 同步写出前导码和内部缓冲区，并刷新基础流。
     */
    public override flush(): void;
    /**
     * 拒绝参数后执行同步刷新。
     * @param params 应为空参数列表。
     * @throws {TypeError} 传入参数时抛出。
     */
    public override flush(...params: any): any {
        if (params.length > 0) {
            throw new TypeError("flush 不接受参数。");
        }
        this.#assertOpen();
        this.#ensurePreamble();
        this.#flushBuffer();
        this.#stream.flush();
    }
    /**
     * 异步刷新缓冲区、前导码和基础流。
     * @param signal 可选的取消信号。
     * @returns 刷新操作完成的 Promise。
     */
    public async flushAsync(signal?: AbortSignal): Promise<void> {
        this.#usedAsync = true;
        return this.#enqueueAsync(
            /** 等待先前写入结束后刷新缓冲区。 @param active 当前刷新的组合取消信号。 */
            active => this.#flushInternalAsync(active), signal);
    }
    /**
     * 同步刷新并关闭流写入器，按 `leaveOpen` 决定是否关闭底层流。
     */
    public override close(): void;
    /**
     * 按无参重载关闭写入器。
     * @param params 应为空参数列表。
     */
    public override close(...params: any): any {
        return StreamWriter.streamWriterCloseOverload.apply(this, params);
    }
    /**
     * 将同步关闭调用转发到资源释放逻辑的重载分派器。
     */
    private static readonly streamWriterCloseOverload = overload([],
        /**
         * 释放写入器持有的资源。
         * @param this 当前流式文本写入器实例。
         */
        function (this: StreamWriter): void {
            this.#dispose();
        }).compile();
    /**
     * 异步刷新并关闭当前写入器。
     */
    public closeAsync(): Promise<void>;
    /**
     * 异步刷新并关闭写入器；重复调用共享同一个关闭 Promise。
     * @param params 应为空参数列表。
     * @returns 刷新并释放资源完成的 Promise。
     */
    public async closeAsync(...params: any): Promise<void> {
        if (params.length > 0) {
            throw new TypeError("closeAsync 不接受参数。");
        }
        this.#usedAsync = true;
        return this.#closing ??= this.#acquire().then(/** 取得独占权后再异步释放写入器。 */ () => this.#disposeAsync());
    }
    /**
     * 幂等地标记写入器关闭、中止排队任务，并同步刷新内部缓冲与基础流。
     */
    #dispose(): void {
        if (this.#closed)
            return;
        this.#closed = true;
        this.#stop.abort();
        try {
            this.#ensurePreamble();
            this.#flushBuffer();
            this.#stream.flush();
        }
        finally {
            if (!this.#leaveOpen) {
                try {
                    this.#stream.close();
                }
                catch {
                    // 忽略关闭基础流时的异常。
                }
            }
            this.#bufferPos = 0;
            this.#buffer = new Uint8Array(0);
            this.#stream = Stream.null;
            setDisposeStatus(this);
        }
    }
    /**
     * 按 `leaveOpen` 设置异步关闭底层流；不支持异步关闭时退回同步关闭。
     */
    async #closeUnderlyingAsync(): Promise<void> {
        if (this.#leaveOpen)
            return;
        try {
            const stream = this.#stream as any;
            if (typeof stream.closeAsync === "function") {
                const result = await stream.closeAsync();
                if (result instanceof Error)
                    throw result;
            }
            else {
                this.#stream.close();
            }
        }
        catch {
            // 与同步 close 一致，忽略关闭基础流时的异常。
        }
    }
    /**
     * 幂等地异步刷新所有缓冲并按设置关闭底层流，随后释放内部数组。
     */
    async #disposeAsync(): Promise<void> {
        if (this.#closed)
            return;
        this.#closed = true;
        // 队列已排空，先让最后一个成功写入的 Promise 完成，再释放取消信号。
        try {
            await this.#flushInternalAsync();
        }
        finally {
            this.#stop.abort();
            await this.#closeUnderlyingAsync();
            this.#bufferPos = 0;
            this.#buffer = new Uint8Array(0);
            this.#stream = Stream.null;
            setDisposeStatus(this);
        }
    }
    /**
     * 通过显式资源管理协议同步释放流写入器。
     */
    public override [Symbol.dispose](): void {
        this.#dispose();
    }
}
hideStaticOverloads(StreamWriter);
