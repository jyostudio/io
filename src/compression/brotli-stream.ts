import { setDisposeStatus } from "../internal/utils.js";
import CompressionMode from "./compression-mode.js";
import { checkAbort } from "../internal/async-wait-queue.js";
import { DecodeRead, outputLimit, parseFlateStreamArgs } from "./flate-stream.js";
import { BrotliDecoder, BrotliEncoder, validateBrotliLgwin, validateBrotliQuality } from "./brotli-codec.js";
import Stream from "../core/stream.js";
/** BrotliStream 的构造选项，控制输入分块、编码压缩参数与解压输出内存上限。 */
export interface BrotliStreamOptions {
    /** 解压时单次从底层流读取的压缩数据块大小，默认 16384。 */
    chunkSize?: number;
    /** 累计解压输出字节数上限，默认不限制。 */
    maxOutputBytes?: number;
    /** 关闭 Brotli 流时是否保留底层基础流打开，默认 false。 */
    leaveOpen?: boolean;
    /** 编码质量 0..11，默认 5。0 为仅存储；数值越大 LZ77 搜索越充分。 */
    quality?: number;
    /** 滑动窗口位数 10..24，默认 22（4 MiB 窗口）。 */
    lgwin?: number;
}
/**
 * 把传入的模式值归一化为 compress 或 decompress，拒绝未知模式。
 * @param mode 压缩写入或解压读取模式的枚举值或字符串。
 * @returns 规范化的模式字符串 compress 或 decompress。
 */
function resolveCompressionMode(mode: CompressionMode | string): "compress" | "decompress" {
    if (typeof mode === "string") {
        const lower = mode.toLowerCase();
        if (lower === "compress")
            return "compress";
        if (lower === "decompress")
            return "decompress";
    }
    else if (mode === CompressionMode.compress) {
        return "compress";
    }
    else if (mode === CompressionMode.decompress) {
        return "decompress";
    }
    throw new TypeError("“mode”必须是 CompressionMode.compress 或 CompressionMode.decompress。");
}
/**
 * 基于 RFC 7932 的 Brotli 压缩/解压流。
 *
 * 压缩模式先把小分块聚合到阈值，再以 LZ77 + Huffman 输出压缩元块；flush 输出当前可编码数据，finish 或释放写出流尾。
 * 解压模式按底层流分块增量解码，可通过 maxOutputBytes 限制累计输出，并在 readAsync 中响应 AbortSignal 与流关闭，取消或出错后保持终止状态。
 */
export default class BrotliStream extends Stream {
    /** 底层基础流：压缩时接收压缩输出，解压时提供压缩输入。 */
    #stream: Stream;
    /** 当前工作方向：压缩写入或解压读取。 */
    #mode: "compress" | "decompress";
    /** 关闭或释放 Brotli 流时是否保留底层基础流打开。 */
    #leaveOpen: boolean;
    /** 解压时单次读取底层流的输入块大小。 */
    #chunkSize: number;
    /** Brotli 编码质量档位（0..11）。 */
    #quality: number;
    /** 解压累计输出上限（字节）；超限时抛出 RangeError。 */
    #maxOutputBytes: number;
    /** 当前尚未结束的异步解压读取操作及其取消关联。 */
    #pending: DecodeRead | null = null;
    /** 解压输入是否已全部完成且缓冲输出已被调用方取空。 */
    #drained = false;
    /** Brotli 滑动窗口位数（10..24）。 */
    #lgwin: number;
    /** Brotli 流是否已关闭。 */
    #closed = false;
    /** 编码或解码是否已经进入结束状态。 */
    #finished = false;
    /** 底层流式编码器实例。 */
    #encoder: BrotliEncoder | null = null;
    /** 按需创建的 Brotli 增量解码器。 */
    #decoder: BrotliDecoder | null = null;
    /** 首次解压失败时记录的错误；后续读取会继续抛出同一错误。 */
    #decodeError: Error | null = null;
    /**
     * 初始化 BrotliStream 类的新实例。
     * 第三参数可以是 leaveOpen 布尔值，也可以直接传入选项对象。
     * @param stream 底层基础流：压缩时接收压缩输出，解压时提供压缩输入。
     * @param mode 压缩写入或解压读取模式，可传枚举或对应字符串。
     * @param leaveOpen 关闭时是否保留基础流打开，默认为 false；或选项对象。
     * @param options BrotliStreamOptions：压缩质量、窗口位数、输入分块大小及解压累计输出上限。
     */
    public constructor(stream: Stream, mode: CompressionMode | "compress" | "decompress", leaveOpen?: boolean, options?: BrotliStreamOptions);
    /**
     * 以 (stream, mode, options) 形式构造 Brotli 流，选项对象可同时设置 leaveOpen。
     * @param stream 底层基础流：压缩时接收压缩输出，解压时提供压缩输入。
     * @param mode 压缩写入或解压读取模式，可传枚举或对应字符串。
     * @param options BrotliStreamOptions：压缩质量、窗口位数、输入分块大小及解压累计输出上限。
     */
    public constructor(stream: Stream, mode: CompressionMode | "compress" | "decompress", options?: BrotliStreamOptions);
    /**
     * 解析选项对象中的 leaveOpen 与压缩/解压配置，创建 Brotli 流。
     * @param stream 底层基础流：压缩时接收压缩输出，解压时提供压缩输入。
     * @param mode 压缩写入或解压读取模式，可传枚举或对应字符串。
     * @param leaveOpenOrOptions 第三参数：leaveOpen 布尔值，或 BrotliStreamOptions 选项对象。
     * @param maybeOptions 可选的附加 Brotli 选项，与第三参数中的选项合并。
     */
    public constructor(stream: Stream, mode: CompressionMode | "compress" | "decompress", leaveOpenOrOptions: boolean | BrotliStreamOptions = false, maybeOptions?: BrotliStreamOptions) {
        super();
        if (!(stream instanceof Stream)) {
            throw new TypeError("“stream”必须是 Stream 实例。");
        }
        this.#stream = stream;
        this.#mode = resolveCompressionMode(mode as CompressionMode | string);
        const parsed = parseFlateStreamArgs(leaveOpenOrOptions as boolean | Record<string, unknown>, maybeOptions as Record<string, unknown> | undefined);
        this.#leaveOpen = parsed.leaveOpen;
        const raw = parsed.options as BrotliStreamOptions;
        const chunkSize = raw.chunkSize ?? 16384;
        if (!Number.isFinite(chunkSize) || chunkSize < 1) {
            throw new RangeError("“chunkSize”必须是正整数。");
        }
        this.#chunkSize = Math.floor(chunkSize);
        this.#maxOutputBytes = outputLimit(raw.maxOutputBytes);
        validateBrotliQuality(raw.quality);
        this.#quality = raw.quality ?? 5;
        validateBrotliLgwin(raw.lgwin);
        this.#lgwin = raw.lgwin ?? 22;
    }
    /**
     * 当前是否为未关闭的解压读取模式；Brotli 流始终不支持查找。
     * @returns 仅在流未关闭且处于解压模式时为 true。
     */
    public override get canRead(): boolean {
        return this.#mode === "decompress" && !this.#closed;
    }
    /**
     * Brotli 压缩流不支持随机定位，恒返回 false。
     * @returns 始终为 false。
     */
    public override get canSeek(): boolean {
        return false;
    }
    /**
     * 当前是否为未关闭的压缩写入模式。
     * @returns 仅在流未关闭且处于压缩模式时为 true。
     */
    public override get canWrite(): boolean {
        return this.#mode === "compress" && !this.#closed;
    }
    /**
     * Brotli 压缩流没有可预先确定的长度，访问时抛出 EvalError。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    public override get length(): number {
        throw new EvalError("压缩流不支持获取长度。");
    }
    /**
     * Brotli 压缩流没有可查询的位置，访问时抛出 EvalError。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    public override get position(): number {
        throw new EvalError("压缩流不支持获取位置。");
    }
    /**
     * Brotli 压缩流不支持修改位置，赋值时抛出 EvalError。
     * @param _value 未使用的新值占位参数；该流不支持修改位置或长度。
     */
    public override set position(_value: number) {
        throw new EvalError("压缩流不支持设置位置。");
    }
    /**
     * 把编码器新产生的非空字节直接写入底层流。
     * @param bytes 编码器刚输出的压缩字节。
     */
    #writeOut(bytes: Uint8Array): void {
        if (bytes.length > 0) {
            this.#stream.write(bytes, 0, bytes.length);
        }
    }
    /**
     * 按需创建并复用具有配置质量与窗口位数的 Brotli 编码器。
     * @returns 当前流复用的 Brotli 编码器。
     */
    #ensureEncoder(): BrotliEncoder {
        if (!this.#encoder)
            this.#encoder = new BrotliEncoder(this.#quality, this.#lgwin);
        return this.#encoder;
    }
    /**
     * 按需创建并复用带累计输出上限的 Brotli 解码器。
     * @returns 当前流复用的 Brotli 解码器。
     */
    #ensureDecoder(): BrotliDecoder {
        if (!this.#decoder)
            this.#decoder = new BrotliDecoder(this.#maxOutputBytes);
        return this.#decoder;
    }
    /**
     * 同步读取解压字节：循环从底层流拉取压缩块并解码，直到填满目标或暂时无数据。
     * @param buffer 接收本次解压结果的字节数组。
     * @param offset buffer 中开始写入的字节偏移。
     * @param count 本次最多读取的未压缩字节数。
     * @returns 实际写入目标缓冲区的解压字节数；未取得数据时为 0。
     */
    public override read(buffer: Uint8Array, offset: number, count: number): number {
        if (this.#mode !== "decompress") {
            throw new EvalError("当前压缩流处于压缩写入模式，不支持读取。");
        }
        if (!(buffer instanceof Uint8Array)) {
            throw new TypeError("“buffer”必须是 Uint8Array。");
        }
        if (offset < 0 || count < 0 || buffer.length - offset < count) {
            throw new RangeError("“offset”和“count”超出范围。");
        }
        if (count === 0)
            return 0;
        if (this.#closed || this.#drained)
            return 0;
        if (this.#pending)
            throw new Error("已有未完成的解压读取。");
        try {
            if (this.#decodeError)
                throw this.#decodeError;
            const decoder = this.#ensureDecoder();
            let total = 0;
            while (total < count) {
                const n = decoder.read(buffer, offset + total, count - total);
                total += n;
                if (decoder.drained) {
                    this.#decoder = null;
                    this.#drained = true;
                    break;
                }
                if (total >= count)
                    break;
                if (n > 0)
                    continue;
                if (decoder.finished)
                    break;
                // 解码器需要更多压缩输入。
                if (!this.#stream.canRead) {
                    decoder.markEof();
                    continue;
                }
                const chunk = new Uint8Array(this.#chunkSize);
                const got = this.#stream.read(chunk, 0, chunk.length);
                if (got > 0) {
                    decoder.push(chunk.subarray(0, got));
                    continue;
                }
                const eof = this.#stream.canSeek || !this.#stream.canRead;
                if (eof) {
                    decoder.markEof();
                    continue;
                }
                break; // 非阻塞底层流当前暂无数据
            }
            return total;
        }
        catch (error) {
            this.#decoder = null;
            this.#decodeError = error instanceof Error ? error : new Error(String(error));
            throw error;
        }
    }
    /**
     * 异步读取解压字节：等待底层 readAsync，响应 AbortSignal 取消，并遵守累计输出上限。
     * @param buffer 接收读取结果或提供待写入数据的字节数组。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
     * @param signal 用于取消本次异步解压及底层等待的 AbortSignal。
     * @returns 解析为本次解压数据副本的 Promise；没有数据时得到空数组。
     */
    public override async readAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<Uint8Array> {
        if (this.#mode !== "decompress") {
            throw new EvalError("当前压缩流处于压缩写入模式，不支持读取。");
        }
        if (!(buffer instanceof Uint8Array)) {
            throw new TypeError("“buffer”必须是 Uint8Array。");
        }
        if (offset < 0 || count < 0 || buffer.length - offset < count) {
            throw new RangeError("“offset”和“count”超出范围。");
        }
        if (count === 0)
            return buffer.slice(offset, offset);
        if (this.#closed || this.#drained)
            return buffer.slice(offset, offset);
        if (this.#pending)
            throw new Error("已有未完成的解压读取。");
        const read = this.#pending = new DecodeRead(signal);
        try {
            if (this.#decodeError)
                throw this.#decodeError;
            const decoder = this.#ensureDecoder();
            let total = 0;
            while (total < count) {
                const n = decoder.read(buffer, offset + total, count - total);
                total += n;
                if (decoder.drained) {
                    this.#decoder = null;
                    this.#drained = true;
                    break;
                }
                if (total >= count)
                    break;
                if (n > 0)
                    continue;
                if (decoder.finished)
                    break;
                if (total > 0)
                    break;
                const chunk = new Uint8Array(this.#chunkSize);
                const value = await (read.signal ? this.#stream.readAsync(chunk, 0, chunk.length, read.signal) : this.#stream.readAsync(chunk, 0, chunk.length));
                if (this.#closed)
                    throw read.signal.reason;
                if (value instanceof Error)
                    throw value;
                if (value instanceof Uint8Array && value.length)
                    decoder.push(value);
                else if (!read.signal.aborted)
                    decoder.markEof();
                checkAbort(read.signal);
            }
            return buffer.slice(offset, offset + total);
        }
        catch (error) {
            checkAbort(read.signal);
            this.#decoder = null;
            this.#decodeError = error instanceof Error ? error : new Error(String(error));
            throw error;
        }
        finally {
            read.end();
            this.#pending = null;
        }
    }
    /**
     * 写入待压缩字节；输入先交给编码器，再把本次产生的压缩数据写到基础流。
     * @param buffer 接收读取结果或提供待写入数据的字节数组。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
     */
    public override write(buffer: Uint8Array, offset: number, count: number): void {
        if (this.#mode !== "compress") {
            throw new EvalError("当前压缩流处于解压读取模式，不支持写入。");
        }
        if (!(buffer instanceof Uint8Array)) {
            throw new TypeError("“buffer”必须是 Uint8Array。");
        }
        if (offset < 0 || count < 0 || buffer.length - offset < count) {
            throw new RangeError("“offset”和“count”超出范围。");
        }
        if (this.#finished) {
            throw new Error("压缩流已结束，无法继续写入。");
        }
        if (count === 0)
            return;
        const encoder = this.#ensureEncoder();
        const out = encoder.write(buffer.subarray(offset, offset + count));
        this.#writeOut(out);
    }
    /** 结束压缩写入并输出流尾；可在不关闭流的情况下调用。 */
    public finish(): void {
        if (this.#mode !== "compress" || this.#finished)
            return;
        this.#finished = true;
        const encoder = this.#ensureEncoder();
        this.#encoder = null;
        this.#writeOut(encoder.finish());
        this.#stream.flush();
    }
    /** 压缩时写出当前可用的编码结果并刷新基础流，不写流尾；解压时不执行操作。 */
    public override flush(): void {
        if (this.#mode !== "compress") {
            return;
        }
        if (!this.#finished && this.#encoder) {
            const out = this.#encoder.flush();
            this.#writeOut(out);
        }
        this.#stream.flush();
    }
    /**
     * Brotli 流不支持随机定位。
     * @param _offset 未使用的偏移量占位参数；该流不支持查找。
     * @param _origin 未使用的定位起点占位参数；该流不支持查找。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    public override seek(_offset: number, _origin: any): number {
        throw new EvalError("压缩流不支持查找。");
    }
    /**
     * Brotli 压缩流不支持修改长度，调用时抛出 EvalError。
     * @param _value 未使用的新值占位参数；该流不支持修改位置或长度。
     */
    public override setLength(_value: number): void {
        throw new EvalError("压缩流不支持设置长度。");
    }
    /** 关闭或释放流：压缩模式先写完流尾，取消挂起读取，并按 leaveOpen 决定是否关闭基础流，同时清理编码器、解码器与错误状态。 */
    public override [Symbol.dispose](): void {
        if (this.#closed)
            return;
        this.#closed = true;
        this.#pending?.cancel();
        try {
            if (this.#mode === "compress") {
                this.finish();
            }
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
            this.#stream = Stream.null;
            this.#encoder = null;
            this.#decoder = null;
            this.#decodeError = null;
            setDisposeStatus(this);
        }
    }
}
export { BrotliStream };
