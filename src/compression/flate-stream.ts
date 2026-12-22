import { setDisposeStatus } from "../internal/utils.js";
import CompressionMode from "./compression-mode.js";
import CompressionLevel, { normalizeCompressionLevel, type CompressionLevelInput } from "./compression-level.js";
import { adler32, crc32Update, encodeGzipHeader, encodeZlibHeader, GzipHeaderParser, RawDeflateEncoder, RawInflater, validateZlibHeader, type GzipHeader, type GzipHeaderOptions } from "./deflate-codec.js";
import Stream from "../core/stream.js";
import { checkAbort } from "../internal/async-wait-queue.js";
/** 联动调用方取消与流关闭；不丢弃取消时底层已经交付的输入。 */
export class DecodeRead {
    /** 用于联动调用方取消信号与内部等待的 AbortController。 */
    readonly controller = new AbortController();
    /** 用于取消操作的 AbortSignal。 */
    readonly signal = this.controller.signal;
    /** 中止内部控制器并把原始取消原因传递给底层读取。 */
    readonly cancel = () => this.controller.abort(this.source?.reason);
    /**
     * 创建一次异步解压读取的取消关联；把调用方 AbortSignal 的取消同步到内部信号。
     * @param source 调用方的 AbortSignal；取消时联动中止内部读取并保留取消原因。
     */
    constructor(private readonly source?: AbortSignal) {
        checkAbort(source);
        source?.addEventListener("abort", this.cancel, {
            /** 触发一次后自动移除监听器。 */
            once: true
        });
    }
    /** 解除对调用方 AbortSignal 的监听，避免已结束读取继续持有回调。 */
    end(): void {
        this.source?.removeEventListener("abort", this.cancel);
    }
}
/**
 * 解析并校验 maxOutputBytes：省略表示不限制，否则必须为非负安全整数。
 * @param value 待校验的 maxOutputBytes 值；undefined 表示不限制。
 * @returns 允许的最大累计解压字节数；未指定时为 Infinity。
 */
export function outputLimit(value?: number): number {
    if (value === undefined)
        return Infinity;
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new RangeError("“maxOutputBytes”必须是非负安全整数。");
    }
    return value;
}
/** 压缩流支持的封装格式。 */
export type FlateKind = "gzip" | "deflate" | "zlib";
/** FlateStream 选项。 */
export interface FlateStreamOptions {
    /** 解压时单次从底层流读取的压缩数据块大小，默认 16384。 */
    chunkSize?: number;
    /** GZip 头部元数据（压缩模式）。 */
    gzip?: GzipHeaderOptions;
    /** 压缩级别与策略；缺省为 optimal。none/level0 会输出不压缩的 DEFLATE 存储块。 */
    level?: CompressionLevelInput;
    /** 作为选项对象传入时，指定关闭流时是否保留基础流打开；缺省为 false。 */
    leaveOpen?: boolean;
    /** 解压输出的最大字节数；超出时抛出 RangeError。 */
    maxOutputBytes?: number;
}
/**
 * 统一解析流构造参数：第三参数可为 leaveOpen 布尔值或选项对象，第四参数为可选选项对象。
 * @param leaveOpenOrOptions 第三参数：leaveOpen 布尔值，或流选项对象。
 * @param maybeOptions 可选的第四参数选项对象，与第三参数选项合并。
 * @returns 是否保留基础流打开的标志，以及合并后的选项副本。
 */
export function parseFlateStreamArgs(leaveOpenOrOptions?: boolean | Record<string, unknown>, maybeOptions?: Record<string, unknown>): {
    /** 解析得到的 leaveOpen 布尔值（默认 false）。 */
    leaveOpen: boolean;  
    /** 除 leaveOpen 以外传给压缩流实现的选项对象副本。 */
    options: Record<string, unknown>;
} {
    if (typeof leaveOpenOrOptions === "object" && leaveOpenOrOptions !== null) {
        const { leaveOpen, ...rest } = leaveOpenOrOptions;
        return {
            /** 解析得到的 leaveOpen 布尔值（默认 false）。 */
            leaveOpen: typeof leaveOpen === "boolean" ? leaveOpen : false,
            /** 除 leaveOpen 以外传给压缩流实现的选项对象副本。 */
            options: {
                /** 复制剔除独立参数后的其余设置。 */
                ...rest,
                /** 合并显式传入的附加设置，同名字段以后者为准。 */
                ...(maybeOptions ?? {})
            }
        };
    }
    return {
        /** 解析得到的 leaveOpen 布尔值（默认 false）。 */
        leaveOpen: !!leaveOpenOrOptions,
        /** 除 leaveOpen 以外传给压缩流实现的选项对象副本。 */
        options: {
            /** 合并显式传入的附加设置，同名字段以后者为准。 */
            ...(maybeOptions ?? {})
        }
    };
}
/**
 * 把传入的模式值归一化为 compress 或 decompress，未知模式抛出 TypeError。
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
const STAGE_NONE = -1;
const STAGE_GZIP_HEADER = 0;
const STAGE_INFLATE = 1;
const STAGE_GZIP_TRAILER = 2;
const STAGE_GZIP_AFTER_TRAILER = 3;
const STAGE_ZLIB_HEADER = 4;
const STAGE_ZLIB_TRAILER = 5;
const STAGE_DONE = 6;
/**
 * GZipStream、DeflateStream 与 ZLibStream 的公共基础实现。
 * 压缩写入时 write 立即输出非最终 DEFLATE 块，flush 刷新当前可用输出且仍可继续写入，finish 或释放时输出 BFINAL 尾块与格式校验尾部；解压读取按底层流分块增量解码，支持 maxOutputBytes 累计输出上限、AbortSignal 取消以及多成员 GZip。
 */
export default abstract class FlateStream extends Stream {
    /** 基础流。 */
    #stream: Stream;
    /** 压缩/解压模式。 */
    #mode: "compress" | "decompress";
    /** 关闭或释放压缩流时是否保留底层基础流打开。 */
    #leaveOpen: boolean;
    /** 压缩格式。 */
    #kind: FlateKind;
    /** 解压读取的输入块大小。 */
    #chunkSize: number;
    /** 压缩级别。 */
    #level: CompressionLevel;
    /** 所有成员累计解压输出上限（字节）；超限时抛出 RangeError。 */
    #maxOutputBytes: number;
    /** GZip 压缩头部选项。 */
    #gzipOptions: GzipHeaderOptions;
    /** 是否已关闭。 */
    #closed: boolean = false;
    // ---- 压缩状态 ----
    /** 编码或解码是否已经进入结束状态。 */
    #finished: boolean = false;
    /** 是否已经写出格式头并开始压缩。 */
    #compressStarted: boolean = false;
    /** 当前使用的原始 DEFLATE 编码器。 */
    #encoder: RawDeflateEncoder | null = null;
    /** 压缩路径中已写入数据的 CRC32 累计值（GZip）。 */
    #compressCrc: number = 0;
    /** 压缩路径中已写入数据的 Adler32 累计值（ZLib）。 */
    #compressAdler: number = 1;
    /** 压缩路径中已写入的未压缩字节数（按 uint32 截断）。 */
    #compressLength: number = 0;
    // ---- 解压状态 ----
    /** 是否已经初始化解压状态机。 */
    #decodeStarted: boolean = false;
    /** 当前解压状态机阶段编号。 */
    #stage: number = STAGE_NONE;
    /** 当前 GZip 头部的逐字节解析器。 */
    #gzipParser: GzipHeaderParser | null = null;
    /** 当前成员负载的原始 DEFLATE 增量解码器。 */
    #inflater: RawInflater | null = null;
    /** 按顺序等待解压器消费的输入块队列。 */
    #inputQueue: Uint8Array[] = [];
    /** 输入块队列的头部索引。 */
    #inputHead: number = 0;
    /** 当前输入块内已消费到的字节偏移。 */
    #inputPos: number = 0;
    /** 格式尾部八字节缓存。 */
    #trailer = new Uint8Array(8);
    /** 尾部缓存中已读取的字节数。 */
    #trailerLen: number = 0;
    /** 当前 GZip 成员输出的 CRC32 累计值。 */
    #memberCrc: number = 0;
    /** 当前 ZLib 成员输出的 Adler32 累计值。 */
    #memberAdler: number = 1;
    /** 当前成员已解压字节数（uint32 回绕）。 */
    #memberLength: number = 0;
    /** 最近解析到的 GZip 头部元数据。 */
    #metadata: GzipHeader | null = null;
    /** 已完整解析的 GZip 成员数量。 */
    #membersRead: number = 0;
    /** 当前尚未结束的异步解压读取操作。 */
    #pending: DecodeRead | null = null;
    /** 首次解压失败记录的错误，后续读取继续抛出。 */
    #decodeError: Error | null = null;
    /**
     * 创建并校验压缩流，绑定基础流、格式、分块大小、压缩级别及解压输出上限。
     * @param stream 底层基础流：压缩时接收格式输出，解压时提供格式输入。
     * @param mode 压缩写入或解压读取模式。
     * @param leaveOpen 关闭时是否保留基础流打开。
     * @param kind 封装格式：deflate、gzip 或 zlib。
     * @param options 输入分块大小、压缩级别、GZip 头部元数据与解压累计输出上限等选项。
     */
    protected constructor(stream: Stream, mode: CompressionMode | string, leaveOpen: boolean, kind: FlateKind, options: FlateStreamOptions = {}) {
        super();
        if (!(stream instanceof Stream)) {
            throw new TypeError("“stream”必须是 Stream 实例。");
        }
        this.#stream = stream;
        this.#mode = resolveCompressionMode(mode);
        this.#leaveOpen = !!leaveOpen;
        this.#kind = kind;
        const chunkSize = options?.chunkSize ?? 16384;
        if (!Number.isFinite(chunkSize) || chunkSize < 1) {
            throw new RangeError("“chunkSize”必须是正整数。");
        }
        this.#chunkSize = Math.floor(chunkSize);
        const gzip = this.#mode === "compress" && kind === "gzip" ? options?.gzip : undefined;
        this.#gzipOptions = gzip ? {
            /** 复制 GZip 头部配置。 */
            ...gzip
        } : {};
        if (gzip?.extra)
            this.#gzipOptions.extra = new Uint8Array(gzip.extra);
        this.#level = normalizeCompressionLevel(options?.level);
        this.#maxOutputBytes = outputLimit(options?.maxOutputBytes);
    }
    /**
     * 当前是否为未关闭的解压读取模式。
     * @returns 仅在流未关闭且处于解压模式时为 true。
     */
    public override get canRead(): boolean {
        return this.#mode === "decompress" && !this.#closed;
    }
    /**
     * 压缩流不支持随机定位，恒返回 false。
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
     * 压缩流没有可预先确定的长度，访问时抛出 EvalError。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    public override get length(): number {
        throw new EvalError("压缩流不支持获取长度。");
    }
    /**
     * 压缩流没有可查询的位置，访问时抛出 EvalError。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    public override get position(): number {
        throw new EvalError("压缩流不支持获取位置。");
    }
    /**
     * 压缩流不支持设置位置，赋值时抛出 EvalError。
     * @param value 将被忽略的新位置值；该压缩流不支持设置位置并会直接抛出 EvalError。
     */
    public override set position(value: number) {
        throw new EvalError("压缩流不支持设置位置。");
    }
    /**
     * 解压时最近解析到的 GZip 头部元数据（多成员时随当前成员更新）；非 GZip 或尚未解析时为 null。
     * @returns 最近解析的成员头；尚未取得头部或格式不是 GZip 时为 null。
     */
    public get metadata(): GzipHeader | null {
        return this.#metadata;
    }
    /**
     * metadata 的别名。
     * @returns 与 metadata 相同的成员头或 null。
     */
    public get header(): GzipHeader | null {
        return this.#metadata;
    }
    /**
     * 已经解析的 GZip 成员数量。
     * @returns 已读成员计数。
     */
    public get membersRead(): number {
        return this.#membersRead;
    }
    // ======================== 压缩路径 ========================
    /**
     * 把新产生的非空编码字节写入基础流。
     * @param bytes 待解析、转换或写入的字节序列。
     */
    #writeOut(bytes: Uint8Array): void {
        if (bytes.length > 0) {
            this.#stream.write(bytes, 0, bytes.length);
        }
    }
    /** 首次写入时写出对应格式头（GZip 或 ZLib），并创建底层原始 DEFLATE 编码器。 */
    #ensureCompressStarted(): void {
        if (this.#compressStarted)
            return;
        this.#compressStarted = true;
        this.#encoder = new RawDeflateEncoder({
            /** 本次编码使用的压缩级别。 */
            level: this.#level
        });
        if (this.#kind === "gzip") {
            this.#writeOut(encodeGzipHeader(this.#gzipOptions));
        }
        else if (this.#kind === "zlib") {
            this.#writeOut(encodeZlibHeader());
        }
    }
    // ======================== 解压路径 ========================
    /** 首次解压时初始化格式阶段状态、GZip 头部解析器或原始 DEFLATE 解码器。 */
    #ensureDecodeStarted(): void {
        if (this.#decodeStarted)
            return;
        this.#decodeStarted = true;
        this.#trailerLen = 0;
        this.#metadata = null;
        this.#membersRead = 0;
        if (this.#kind === "gzip") {
            this.#gzipParser = new GzipHeaderParser();
            this.#stage = STAGE_GZIP_HEADER;
        }
        else if (this.#kind === "zlib") {
            this.#stage = STAGE_ZLIB_HEADER;
        }
        else {
            this.#inflater = new RawInflater(this.#maxOutputBytes);
            this.#stage = STAGE_INFLATE;
        }
    }
    /** 回收 inputQueue 中已经耗尽的头部块，并在合适时压缩清理队列前缀。 */
    #normalizeInputQueue(): void {
        while (this.#inputHead < this.#inputQueue.length) {
            const chunk = this.#inputQueue[this.#inputHead];
            if (this.#inputPos < chunk.length)
                return;
            this.#inputHead++;
            this.#inputPos = 0;
        }
        if (this.#inputHead > 0) {
            this.#inputQueue = [];
            this.#inputHead = 0;
            this.#inputPos = 0;
        }
    }
    /**
     * 整理输入队列并判断当前是否仍有可消费的压缩输入。
     * @returns 仍有可消费的输入字节时为 true。
     */
    #hasQueuedInput(): boolean {
        this.#normalizeInputQueue();
        return this.#inputHead < this.#inputQueue.length;
    }
    /**
     * 从输入队列头部消费一个字节；没有剩余输入时返回 -1。
     * @returns 下一个无符号字节；没有输入时为 -1。
     */
    #consumeByte(): number {
        this.#normalizeInputQueue();
        if (this.#inputHead >= this.#inputQueue.length)
            return -1;
        const chunk = this.#inputQueue[this.#inputHead];
        const byte = chunk[this.#inputPos++];
        if (this.#inputPos >= chunk.length) {
            this.#inputHead++;
            this.#inputPos = 0;
        }
        return byte;
    }
    /**
     * 把新的压缩输入块追加到队列尾部，跳过空块。
     * @param chunk 待追加或处理的输入数据块。
     */
    #appendInput(chunk: Uint8Array): void {
        if (chunk.length === 0)
            return;
        this.#normalizeInputQueue();
        this.#inputQueue.push(chunk);
    }
    /**
     * 把队列中尚未消费的全部输入转为连续视图并清空队列，供解码器一次性接收。
     * @returns 按消费顺序排列的未读字节视图。
     */
    #drainInputViews(): Uint8Array[] {
        this.#normalizeInputQueue();
        const views: Uint8Array[] = [];
        if (this.#inputHead < this.#inputQueue.length) {
            const first = this.#inputQueue[this.#inputHead];
            if (this.#inputPos < first.length)
                views.push(first.subarray(this.#inputPos));
            for (let i = this.#inputHead + 1; i < this.#inputQueue.length; i++) {
                if (this.#inputQueue[i].length > 0)
                    views.push(this.#inputQueue[i]);
            }
        }
        this.#inputQueue = [];
        this.#inputHead = 0;
        this.#inputPos = 0;
        return views;
    }
    /**
     * 把一块输入放回队列头部，置于当前尚未消费的其余输入之前。
     * @param chunk 待追加或处理的输入数据块。
     */
    #prependInput(chunk: Uint8Array): void {
        if (chunk.length === 0)
            return;
        this.#normalizeInputQueue();
        const remaining = this.#drainInputViews();
        this.#inputQueue = [chunk, ...remaining];
        this.#inputHead = 0;
        this.#inputPos = 0;
    }
    /**
     * 推进解压状态机（头部、DEFLATE、尾部与多成员），最多向目标写入 count 字节并报告是否还需输入。
     * @param target 接收解压输出的字节数组。
     * @param offset target 中开始写入的字节偏移。
     * @param count 本次最多产出的未压缩字节数。
     * @returns 写入字节数和是否需要补充输入的标志。
     */
    #pumpDecode(target: Uint8Array, offset: number, count: number): {
        /** 本次状态机推进写入目标缓冲区的字节数。 */
        written: number;  
        /** 当前是否因缺少输入而暂停。 */
        needsInput: boolean;
    } {
        let written = 0;
        let needsInput = false;
        outer: while (written < count && this.#stage !== STAGE_DONE) {
            switch (this.#stage) {
                case STAGE_GZIP_HEADER: {
                    let complete = false;
                    while (this.#hasQueuedInput()) {
                        const byte = this.#consumeByte();
                        const header = this.#gzipParser!.feed(byte);
                        if (header) {
                            this.#metadata = header;
                            this.#gzipParser = null;
                            this.#membersRead++;
                            this.#memberCrc = 0;
                            this.#memberLength = 0;
                            this.#inflater = new RawInflater(this.#maxOutputBytes);
                            this.#stage = STAGE_INFLATE;
                            complete = true;
                            break;
                        }
                    }
                    if (!complete) {
                        needsInput = true;
                        break outer;
                    }
                    continue;
                }
                case STAGE_ZLIB_HEADER: {
                    while (this.#trailerLen < 2 && this.#hasQueuedInput()) {
                        this.#trailer[this.#trailerLen++] = this.#consumeByte();
                    }
                    if (this.#trailerLen < 2) {
                        needsInput = true;
                        break outer;
                    }
                    validateZlibHeader(this.#trailer[0], this.#trailer[1]);
                    this.#trailerLen = 0;
                    this.#memberAdler = 1;
                    this.#memberLength = 0;
                    this.#inflater = new RawInflater(this.#maxOutputBytes);
                    this.#stage = STAGE_INFLATE;
                    continue;
                }
                case STAGE_INFLATE: {
                    if (this.#hasQueuedInput()) {
                        const views = this.#drainInputViews();
                        for (const view of views)
                            this.#inflater!.push(view);
                    }
                    const result = this.#inflater!.inflateInto(target, offset + written, count - written);
                    if (result.written > 0) {
                        const produced = target.subarray(offset + written, offset + written + result.written);
                        if (this.#kind === "gzip") {
                            this.#memberCrc = crc32Update(this.#memberCrc, produced);
                            this.#memberLength = (this.#memberLength + result.written) >>> 0;
                        }
                        else if (this.#kind === "zlib") {
                            this.#memberAdler = adler32(produced, this.#memberAdler);
                            this.#memberLength = (this.#memberLength + result.written) >>> 0;
                        }
                        written += result.written;
                    }
                    if (result.done) {
                        // 按成员扣减实际输出，不能用回绕到 uint32 的 GZip ISIZE。
                        this.#maxOutputBytes -= this.#inflater!.totalOutput;
                        const rest = this.#kind === "deflate" ? null : this.#inflater!.takeRemainingInput();
                        this.#inflater = null;
                        if (rest && rest.length > 0) {
                            this.#prependInput(rest);
                        }
                        this.#trailerLen = 0;
                        if (this.#kind === "deflate") {
                            this.#stage = STAGE_DONE;
                        }
                        else if (this.#kind === "gzip") {
                            this.#stage = STAGE_GZIP_TRAILER;
                        }
                        else {
                            this.#stage = STAGE_ZLIB_TRAILER;
                        }
                        continue;
                    }
                    if (result.needsInput) {
                        needsInput = true;
                        break outer;
                    }
                    if (result.written === 0) {
                        throw new Error("解压状态机未取得进展。");
                    }
                    continue;
                }
                case STAGE_GZIP_TRAILER: {
                    while (this.#trailerLen < 8 && this.#hasQueuedInput()) {
                        this.#trailer[this.#trailerLen++] = this.#consumeByte();
                    }
                    if (this.#trailerLen < 8) {
                        needsInput = true;
                        break outer;
                    }
                    const expectedCrc = (this.#trailer[0] | (this.#trailer[1] << 8) | (this.#trailer[2] << 16) | (this.#trailer[3] << 24)) >>> 0;
                    const expectedSize = (this.#trailer[4] | (this.#trailer[5] << 8) | (this.#trailer[6] << 16) | (this.#trailer[7] << 24)) >>> 0;
                    if (this.#memberCrc !== expectedCrc) {
                        throw new Error("GZip CRC 校验失败。");
                    }
                    if ((this.#memberLength >>> 0) !== expectedSize) {
                        throw new Error("GZip 长度校验失败。");
                    }
                    this.#trailerLen = 0;
                    this.#stage = STAGE_GZIP_AFTER_TRAILER;
                    continue;
                }
                case STAGE_ZLIB_TRAILER: {
                    while (this.#trailerLen < 4 && this.#hasQueuedInput()) {
                        this.#trailer[this.#trailerLen++] = this.#consumeByte();
                    }
                    if (this.#trailerLen < 4) {
                        needsInput = true;
                        break outer;
                    }
                    const expectedAdler = ((this.#trailer[0] << 24) | (this.#trailer[1] << 16) | (this.#trailer[2] << 8) | this.#trailer[3]) >>> 0;
                    if (this.#memberAdler !== expectedAdler) {
                        throw new Error("ZLib Adler32 校验失败。");
                    }
                    this.#trailerLen = 0;
                    this.#stage = STAGE_DONE;
                    this.#clearDecodeBuffers();
                    continue;
                }
                case STAGE_GZIP_AFTER_TRAILER: {
                    if (!this.#hasQueuedInput()) {
                        needsInput = true;
                        break outer;
                    }
                    this.#gzipParser = new GzipHeaderParser();
                    this.#stage = STAGE_GZIP_HEADER;
                    continue;
                }
                default:
                    break outer;
            }
        }
        return {
            /** 本次状态机推进写入目标缓冲区的字节数。 */
            written,
            /** 当前是否因缺少输入而暂停。 */
            needsInput
        };
    }
    /** 输入到达 EOF 时校验当前解析进度；未完成的成员或空 GZip 流会抛出相应错误。 */
    #finishAtEof(): void {
        if (this.#stage === STAGE_DONE)
            return;
        if (this.#kind === "gzip" && this.#stage === STAGE_GZIP_AFTER_TRAILER) {
            this.#stage = STAGE_DONE;
            return;
        }
        if (this.#kind === "gzip" && this.#stage === STAGE_GZIP_HEADER && this.#membersRead === 0 && (this.#gzipParser?.filled ?? 0) === 0) {
            throw new Error("无效的 GZip 数据。");
        }
        throw new Error("压缩数据不完整。");
    }
    // ======================== 公共读写接口 ========================
    /** 释放当前成员的头解析器、解压器与输入队列状态。 */
    #clearDecodeBuffers(): void {
        this.#inflater = null;
        this.#gzipParser = null;
        this.#inputQueue = [];
        this.#inputHead = 0;
        this.#inputPos = 0;
    }
    /**
     * 同步读取解压数据：驱动状态机并在需要时从底层流增量拉取压缩输入。
     * @param buffer 接收读取结果或提供待写入数据的字节数组。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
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
        if (this.#closed)
            return 0;
        if (this.#pending)
            throw new Error("已有未完成的解压读取。");
        try {
            this.#ensureDecodeStarted();
            if (this.#decodeError)
                throw this.#decodeError;
            if (this.#stage === STAGE_DONE)
                return 0;
            let total = 0;
            while (total < count) {
                const result = this.#pumpDecode(buffer, offset + total, count - total);
                total += result.written;
                if (this.#stage === STAGE_DONE)
                    break;
                if (total >= count)
                    break;
                if (!result.needsInput) {
                    if (result.written === 0)
                        throw new Error("解压状态机未取得进展。");
                    continue;
                }
                if (!this.#stream.canRead) {
                    this.#finishAtEof();
                    break;
                }
                const chunk = new Uint8Array(this.#chunkSize);
                const n = this.#stream.read(chunk, 0, chunk.length);
                if (n <= 0) {
                    const eof = this.#stream.canSeek || !this.#stream.canRead;
                    if (!eof)
                        break; // 非阻塞流当前暂无数据
                    this.#finishAtEof();
                    break;
                }
                this.#appendInput(chunk.subarray(0, n));
            }
            return total;
        }
        catch (error) {
            this.#clearDecodeBuffers();
            this.#decodeError = error instanceof Error ? error : new Error(String(error));
            throw error;
        }
    }
    /**
     * 异步读取解压数据：等待底层 readAsync 提供输入，支持 AbortSignal 取消并累计校验各 GZip 成员与 ZLib 校验和。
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
        if (this.#closed)
            return buffer.slice(offset, offset);
        if (this.#pending)
            throw new Error("已有未完成的解压读取。");
        const read = this.#pending = new DecodeRead(signal);
        try {
            this.#ensureDecodeStarted();
            if (this.#decodeError)
                throw this.#decodeError;
            if (this.#stage === STAGE_DONE)
                return buffer.slice(offset, offset);
            let total = 0;
            while (total < count) {
                checkAbort(read.signal);
                const result = this.#pumpDecode(buffer, offset + total, count - total);
                total += result.written;
                if (this.#stage === STAGE_DONE)
                    break;
                if (total >= count)
                    break;
                if (!result.needsInput) {
                    if (result.written === 0)
                        throw new Error("解压状态机未取得进展。");
                    continue;
                }
                if (total > 0)
                    break;
                const chunk = new Uint8Array(this.#chunkSize);
                const value = await (read.signal ? this.#stream.readAsync(chunk, 0, chunk.length, read.signal) : this.#stream.readAsync(chunk, 0, chunk.length));
                if (this.#closed)
                    throw read.signal.reason;
                if (value instanceof Error)
                    throw value;
                if (value instanceof Uint8Array && value.length) {
                    this.#appendInput(new Uint8Array(value));
                }
                else {
                    checkAbort(read.signal);
                    this.#finishAtEof();
                    break;
                }
            }
            return buffer.slice(offset, offset + total);
        }
        catch (error) {
            checkAbort(read.signal);
            this.#clearDecodeBuffers();
            this.#decodeError = error instanceof Error ? error : new Error(String(error));
            throw error;
        }
        finally {
            read.end();
            this.#pending = null;
        }
    }
    /**
     * 写入待压缩数据：更新相应格式的校验和并立即输出可用的非最终 DEFLATE 块。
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
        this.#ensureCompressStarted();
        const data = buffer.subarray(offset, offset + count);
        if (this.#kind === "gzip") {
            this.#compressCrc = crc32Update(this.#compressCrc, data);
        }
        else if (this.#kind === "zlib") {
            this.#compressAdler = adler32(data, this.#compressAdler);
        }
        this.#compressLength = (this.#compressLength + count) >>> 0;
        const out = this.#encoder!.push(data);
        this.#writeOut(out);
    }
    /** 结束压缩写入并输出 BFINAL 尾块与格式尾部；可在不关闭流的情况下调用。 */
    public finish(): void {
        if (this.#mode !== "compress" || this.#finished)
            return;
        this.#finished = true;
        try {
            this.#ensureCompressStarted();
            this.#writeOut(this.#encoder!.finish());
        }
        finally {
            this.#encoder = null;
            this.#gzipOptions = {};
        }
        if (this.#kind === "gzip") {
            const trailer = new Uint8Array(8);
            const crc = this.#compressCrc;
            const size = this.#compressLength >>> 0;
            trailer[0] = crc & 0xFF;
            trailer[1] = (crc >>> 8) & 0xFF;
            trailer[2] = (crc >>> 16) & 0xFF;
            trailer[3] = (crc >>> 24) & 0xFF;
            trailer[4] = size & 0xFF;
            trailer[5] = (size >>> 8) & 0xFF;
            trailer[6] = (size >>> 16) & 0xFF;
            trailer[7] = (size >>> 24) & 0xFF;
            this.#writeOut(trailer);
        }
        else if (this.#kind === "zlib") {
            const trailer = new Uint8Array(4);
            const adler = this.#compressAdler;
            trailer[0] = (adler >>> 24) & 0xFF;
            trailer[1] = (adler >>> 16) & 0xFF;
            trailer[2] = (adler >>> 8) & 0xFF;
            trailer[3] = adler & 0xFF;
            this.#writeOut(trailer);
        }
        this.#stream.flush();
    }
    /** 压缩时写出当前可用的编码结果并刷新基础流，不写流尾；解压时不执行操作。 */
    public override flush(): void {
        if (this.#mode !== "compress") {
            return;
        }
        if (this.#finished) {
            this.#stream.flush();
            return;
        }
        this.#ensureCompressStarted();
        const out = this.#encoder!.flush();
        this.#writeOut(out);
        this.#stream.flush();
    }
    /**
     * 压缩流不支持定位，调用时抛出 EvalError。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param origin 定位起点（SeekOrigin），该流不支持查找时忽略。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    public override seek(offset: number, origin: any): number {
        throw new EvalError("压缩流不支持查找。");
    }
    /**
     * 压缩流不支持修改长度，调用时抛出 EvalError。
     * @param value 将被忽略的新长度值；该压缩流不支持修改长度并会直接抛出 EvalError。
     */
    public override setLength(value: number): void {
        throw new EvalError("压缩流不支持设置长度。");
    }
    /** 关闭或释放流：压缩模式先写完 BFINAL 与格式尾部，取消挂起异步读取，并按 leaveOpen 清理底层流与解码状态。 */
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
            this.#encoder = null;
            this.#stream = Stream.null;
            this.#clearDecodeBuffers();
            this.#metadata = null;
            this.#decodeError = null;
            setDisposeStatus(this);
        }
    }
}
