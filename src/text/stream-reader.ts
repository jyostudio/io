import Encoding from "@jyostudio/text/dist/encoding.js";
import UTF8Encoding from "@jyostudio/text/dist/utf8-encoding.js";
import UnicodeEncoding from "@jyostudio/text/dist/unicode-encoding.js";
import UTF32Encoding from "@jyostudio/text/dist/utf32-encoding.js";
import { setDisposeStatus } from "../internal/utils.js";
import { waitWithSignal } from "../internal/async-wait-queue.js";
import Stream from "../core/stream.js";
import TextReader from "./text-reader.js";
/**
 * 为流式字节解码选择的具体处理器类别。
 */
type DecoderKind = "utf8" | "utf16le" | "utf16be" | "utf32le" | "utf32be" | "text-decoder" | "other";
/**
 * 从 Encoding 的名称属性中收集可供 TextDecoder 尝试的候选标签。
 * @param encoding 目标编码。
 * @returns 去重后的候选标签列表。
 */
function getEncodingLabelCandidates(encoding: Encoding): string[] {
    const candidates: string[] = [];
    const properties = ["webName", "bodyName", "headerName", "encodingName"] as const;
    for (const property of properties) {
        try {
            const value = (encoding as any)[property];
            if (typeof value === "string") {
                const label = value.trim();
                if (label.length > 0 && !candidates.includes(label)) {
                    candidates.push(label);
                }
            }
        }
        catch {
            // 某些自定义 Encoding 可能未实现名称属性，忽略并继续尝试下一个候选。
        }
    }
    return candidates;
}
/**
 * 尝试为指定的 Encoding 创建流式 TextDecoder。
 * @param encoding 目标编码。
 * @returns 可用的 TextDecoder；当前环境不支持该编码标签时返回 null。
 */
function createTextDecoderForEncoding(encoding: Encoding): TextDecoder | null {
    if (typeof TextDecoder === "undefined") {
        return null;
    }
    for (const label of getEncodingLabelCandidates(encoding)) {
        try {
            return new TextDecoder(label, {
                /** 遇到无效字节时使用替换字符，不中断解码。 */
                fatal: false
            });
        }
        catch {
            // 当前环境不支持该标签，继续尝试下一个候选。
        }
    }
    return null;
}
/**
 * 实现一个 TextReader，使其以一种特定的编码从字节流中读取字符。
 */
export default class StreamReader extends TextReader {
    /**
     * 基础流。
     */
    #stream: Stream;
    /**
     * 当前使用的字符编码。
     */
    #encoding: Encoding;
    /**
     * 是否检测字节顺序标记（BOM）。
     */
    #detectEncodingFromByteOrderMarks: boolean;
    /**
     * 关闭时是否保留基础流打开。
     */
    #leaveOpen: boolean;
    /**
     * 复用的底层字节读取缓冲区。
     */
    #readBuffer: Uint8Array;
    /**
     * 尚未组成完整字符的尾部字节。
     */
    #byteRemainder: Uint8Array = new Uint8Array(0);
    /**
     * 当前编码的增量解码方式。
     */
    #decoderKind: DecoderKind = "other";
    /**
     * 用于非 UTF 编码的流式 TextDecoder。
     */
    #textDecoder: TextDecoder | null = null;
    /**
     * 是否已经完成初始化（包括必要的 BOM 检测）。
     */
    #initialized: boolean = false;
    /**
     * 底层流是否已到达结尾。
     */
    #reachedEnd: boolean = false;
    /**
     * 同步读取是否已经从底层流获得过字节。
     */
    #syncReadSucceeded: boolean = false;
    /**
     * 已解码但尚未读取的文本。
     */
    #text: string = "";
    /**
     * 当前文本缓冲区中的读取位置。
     */
    #position: number = 0;
    /**
     * 是否已关闭。
     */
    #closed: boolean = false;
    /**
     * 在读取器关闭时中止所有进行中的异步读取操作。
     */
    #closeController: AbortController = new AbortController();
    /** 共享解码状态只允许一个读取者；取消后底层操作可能仍在写入缓冲区。 */
    #reading = false;
    /** 是否已有一个底层异步读取正在填充共享字节缓冲区。 */
    #rawPending = false;
    /**
     * 使用默认的 UTF-8 编码初始化 StreamReader 类的新实例。
     * @param stream 提供字节数据的底层流。
     */
    public constructor(stream: Stream);
    /**
     * 使用指定字符编码和默认检测/BOM/缓冲区/留开选项初始化流读取器。
     * @param stream 提供字节数据的底层流。
     * @param encoding 用于解释字节的字符编码。
     */
    public constructor(stream: Stream, encoding: Encoding);
    /**
     * 使用指定编码与 BOM 检测开关初始化流读取器。
     * @param stream 提供字节数据的底层流。
     * @param encoding 默认字符编码。
     * @param detectEncodingFromByteOrderMarks 是否根据开头的 BOM 自动切换编码。
     */
    public constructor(stream: Stream, encoding: Encoding, detectEncodingFromByteOrderMarks: boolean);
    /**
     * 使用指定编码、BOM 检测与字节缓冲区大小初始化流读取器。
     * @param stream 提供字节数据的底层流。
     * @param encoding 默认字符编码。
     * @param detectEncodingFromByteOrderMarks 是否根据 BOM 自动检测编码。
     * @param bufferSize 每次从底层流读取字节使用的缓冲区大小。
     */
    public constructor(stream: Stream, encoding: Encoding, detectEncodingFromByteOrderMarks: boolean, bufferSize: number);
    /**
     * 使用全部选项初始化流读取器，并控制关闭时是否保留底层流。
     * @param stream 提供字节数据的底层流。
     * @param encoding 默认字符编码。
     * @param detectEncodingFromByteOrderMarks 是否根据 BOM 自动检测编码。
     * @param bufferSize 每次读取字节使用的缓冲区大小。
     * @param leaveOpen 关闭读取器时是否保持底层流打开。
     */
    public constructor(stream: Stream, encoding: Encoding, detectEncodingFromByteOrderMarks: boolean, bufferSize: number, leaveOpen: boolean);
    /**
     * 校验参数并创建流读取器，默认使用 UTF-8、启用 BOM 检测、缓冲区 1024 字节且关闭时关闭底层流。
     * @param stream 提供字节数据的底层流。
     * @param encoding 默认字符编码。
     * @param detectEncodingFromByteOrderMarks 是否根据 BOM 自动检测编码，默认 true。
     * @param bufferSize 字节读取缓冲区大小，默认 1024。
     * @param leaveOpen 关闭时是否保留底层流打开，默认 false。
     * @throws {TypeError} 流或编码类型无效时抛出。
     * @throws {RangeError} 缓冲区大小不是正整数时抛出。
     */
    public constructor(stream: any, encoding: any = new UTF8Encoding(), detectEncodingFromByteOrderMarks: boolean = true, bufferSize: any = 1024, leaveOpen: boolean = false) {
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
        this.#detectEncodingFromByteOrderMarks = !!detectEncodingFromByteOrderMarks;
        this.#leaveOpen = !!leaveOpen;
        this.#readBuffer = new Uint8Array(bufferSize);
    }
    /**
     * 获取当前使用的字符编码。
     */
    public get encoding(): Encoding {
        return this.#encoding;
    }
    /**
     * 获取基础流。
     */
    public get baseStream(): Stream {
        return this.#stream;
    }
    /**
     * 判断文本缓冲区中是否仍有尚未读取的字符。
     */
    #hasBufferedText(): boolean {
        return this.#position < this.#text.length;
    }
    /**
     * 当文本缓冲区已被完全读取时清空内容并将读取位置归零。
     */
    #resetTextIfConsumed(): void {
        if (this.#position >= this.#text.length) {
            this.#text = "";
            this.#position = 0;
        }
    }
    /**
     * 将新解码文本追加到未消费的缓冲文本之后，并回收已消费的前缀。
     * @param value 新解码得到的字符串。
     */
    #appendText(value: string): void {
        if (!value)
            return;
        if (this.#position >= this.#text.length) {
            this.#text = value;
            this.#position = 0;
        }
        else if (this.#position > 0) {
            this.#text = this.#text.substring(this.#position) + value;
            this.#position = 0;
        }
        else {
            this.#text += value;
        }
    }
    /**
     * 取出并清空当前缓冲区中所有尚未读取的文本。
     * @returns 尚未读取的文本；为空时返回空字符串。
     */
    #consumeAllText(): string {
        this.#resetTextIfConsumed();
        if (!this.#text)
            return "";
        const result = this.#position === 0 ? this.#text : this.#text.substring(this.#position);
        this.#text = "";
        this.#position = 0;
        return result;
    }
    /**
     * 将文本读取位置前移一个字符，并在消费完毕后清理缓冲区。
     */
    #advanceText(): void {
        this.#position++;
        this.#resetTextIfConsumed();
    }
    /**
     * 将新读到的原始字节追加到跨块保留的未解码字节尾部。
     * @param buffer 包含新读入字节的源缓冲区。
     * @param count 本次有效字节数。
     */
    #appendRawBytes(buffer: Uint8Array, count: number): void {
        if (count <= 0)
            return;
        const remainder = this.#byteRemainder;
        if (remainder.length === 0) {
            this.#byteRemainder = buffer.slice(0, count);
            return;
        }
        const merged = new Uint8Array(remainder.length + count);
        merged.set(remainder, 0);
        merged.set(buffer.subarray(0, count), remainder.length);
        this.#byteRemainder = merged;
    }
    /**
     * 同步从底层流读取一批字节并追加到待解码缓冲区。
     * @returns 本次读取的字节数；流结束时返回 0。
     * @throws {RangeError} 底层流返回非法字节数时抛出。
     */
    #readRawSync(): number {
        const n = this.#stream.read(this.#readBuffer, 0, this.#readBuffer.length);
        if (n <= 0)
            return 0;
        if (!Number.isInteger(n) || n > this.#readBuffer.length) {
            throw new RangeError("底层流返回了无效的读取字节数。");
        }
        this.#syncReadSucceeded = true;
        this.#appendRawBytes(this.#readBuffer, n);
        return n;
    }
    /**
     * 在底层流只支持异步读取时抛出提示使用异步 API 的异常。
     * @throws {Error} 调用时始终抛出。
     */
    #throwSyncReadUnavailable(): never {
        throw new Error("底层流未提供同步读取数据，请使用 readAsync()、readLineAsync() 或 readToEndAsync() 进行异步读取。");
    }
    /**
     * 判断同步读取返回 0 是否可以安全视为流结束（之前已成功读取或底层未重写异步读取）。
     */
    #canTreatSyncZeroAsEof(): boolean {
        return this.#syncReadSucceeded || this.#stream.readAsync === Stream.prototype.readAsync;
    }
    /**
     * 异步从底层流读取一批字节，并保证取消等待时不会丢失已读取记录。
     * @param signal 当前读取操作的取消信号。
     * @returns 本次读取的字节数。
     */
    #readRawAsync(signal: AbortSignal): Promise<number> {
        signal.throwIfAborted();
        this.#rawPending = true;
        const pending = this.#fillBytesAsync(signal).finally(/** 底层填充成功或失败后都解除读取占用标记。 */ () => { this.#rawPending = false; });
        return waitWithSignal(pending, signal);
    }
    /**
     * 执行一次底层异步读取并把读到的字节加入待解码队列；即使调用方取消，仍等待底层结束以保留下次可用数据。
     * @param signal 当前读取操作的取消信号。
     * @returns 实际读到的字节数。
     */
    async #fillBytesAsync(signal: AbortSignal): Promise<number> {
        const result = await this.#stream.readAsync(this.#readBuffer, 0, this.#readBuffer.length, signal);
        this.#closeController.signal.throwIfAborted();
        if (result instanceof Error)
            throw result;
        let n = 0;
        if (typeof result === "number") {
            if (!Number.isInteger(result) || result < 0 || result > this.#readBuffer.length) {
                throw new RangeError("底层流返回了无效的读取字节数。");
            }
            n = result;
        }
        else if (result instanceof Uint8Array) {
            if (result.length > this.#readBuffer.length) {
                throw new RangeError("底层流返回了无效的读取字节数。");
            }
            n = result.length;
            if (n > 0) {
                this.#readBuffer.set(result.subarray(0, n), 0);
            }
        }
        else if (result instanceof ArrayBuffer) {
            const bytes = new Uint8Array(result);
            if (bytes.length > this.#readBuffer.length) {
                throw new RangeError("底层流返回了无效的读取字节数。");
            }
            n = bytes.length;
            if (n > 0) {
                this.#readBuffer.set(bytes.subarray(0, n), 0);
            }
        }
        else if (result !== null && result !== undefined) {
            throw new TypeError("底层流的 readAsync 返回了无效结果。");
        }
        if (n > 0) {
            this.#appendRawBytes(this.#readBuffer, n);
        }
        return n;
    }
    /**
     * 完成首次同步初始化：按需读取 BOM 前缀、检测编码并配置增量解码器。
     */
    #initializeSync(): void {
        if (this.#initialized)
            return;
        if (this.#detectEncodingFromByteOrderMarks) {
            while (this.#byteRemainder.length < 4 && !this.#reachedEnd && this.#bomPrefixStillPossible(this.#byteRemainder)) {
                const n = this.#readRawSync();
                if (n <= 0) {
                    if (!this.#canTreatSyncZeroAsEof()) {
                        this.#throwSyncReadUnavailable();
                    }
                    this.#reachedEnd = true;
                    break;
                }
            }
            this.#detectEncodingFromBom();
        }
        this.#initialized = true;
        this.#configureDecoder();
    }
    /**
     * 异步完成首次初始化：按需读取 BOM 前缀、检测编码并配置增量解码器。
     * @param signal 当前读取操作的取消信号。
     */
    async #initializeAsync(signal: AbortSignal): Promise<void> {
        if (this.#initialized)
            return;
        if (this.#detectEncodingFromByteOrderMarks) {
            while (this.#byteRemainder.length < 4 && !this.#reachedEnd && this.#bomPrefixStillPossible(this.#byteRemainder)) {
                const n = await this.#readRawAsync(signal);
                signal.throwIfAborted();
                if (n <= 0) {
                    this.#reachedEnd = true;
                    break;
                }
            }
            this.#detectEncodingFromBom();
        }
        this.#initialized = true;
        this.#configureDecoder();
    }
    /**
     * 判断当前已读字节前缀是否仍可能是受支持 UTF BOM 的开头。
     * @param bytes 当前待确认的字节前缀。
     * @returns 仍可能匹配某个 BOM 时为 true。
     */
    #bomPrefixStillPossible(bytes: Uint8Array): boolean {
        const length = bytes.length;
        if (length === 0)
            return true;
        if (length >= 4)
            return false;
        const first = bytes[0];
        if (first === 0xEF) {
            if (length === 1)
                return true;
            if (bytes[1] !== 0xBB)
                return false;
            return length === 2;
        }
        if (first === 0xFE) {
            return length === 1;
        }
        if (first === 0xFF) {
            if (length === 1)
                return true;
            if (bytes[1] !== 0xFE)
                return false;
            if (length === 2)
                return true;
            return bytes[2] === 0x00;
        }
        if (first === 0x00) {
            if (length === 1)
                return true;
            if (bytes[1] !== 0x00)
                return false;
            if (length === 2)
                return true;
            return bytes[2] === 0xFE;
        }
        return false;
    }
    /**
     * 检测 UTF-8、UTF-16 或 UTF-32 BOM，切换编码并从待解码字节中剥离 BOM。
     */
    #detectEncodingFromBom(): void {
        const bytes = this.#byteRemainder;
        let skip = 0;
        if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
            this.#encoding = new UTF8Encoding();
            skip = 3;
        }
        else if (bytes.length >= 4 && bytes[0] === 0xFF && bytes[1] === 0xFE && bytes[2] === 0x00 && bytes[3] === 0x00) {
            this.#encoding = new UTF32Encoding(false, true);
            skip = 4;
        }
        else if (bytes.length >= 4 && bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0xFE && bytes[3] === 0xFF) {
            this.#encoding = new UTF32Encoding(true, true);
            skip = 4;
        }
        else if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) {
            this.#encoding = new UnicodeEncoding(false, true);
            skip = 2;
        }
        else if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) {
            this.#encoding = new UnicodeEncoding(true, true);
            skip = 2;
        }
        if (skip > 0) {
            this.#byteRemainder = bytes.slice(skip);
        }
    }
    /**
     * 按当前编码选择 UTF 增量解码路径或浏览器 `TextDecoder`。
     */
    #configureDecoder(): void {
        this.#textDecoder = null;
        if (this.#encoding instanceof UTF8Encoding) {
            this.#decoderKind = "utf8";
            return;
        }
        if (this.#encoding instanceof UnicodeEncoding) {
            let codePage = 0;
            try {
                codePage = this.#encoding.codePage;
            }
            catch {
                codePage = 0;
            }
            this.#decoderKind = codePage === 1201 ? "utf16be" : "utf16le";
            return;
        }
        if (this.#encoding instanceof UTF32Encoding) {
            let codePage = 0;
            try {
                codePage = this.#encoding.codePage;
            }
            catch {
                codePage = 0;
            }
            this.#decoderKind = codePage === 12001 ? "utf32be" : "utf32le";
            return;
        }
        const textDecoder = createTextDecoderForEncoding(this.#encoding);
        if (textDecoder) {
            this.#textDecoder = textDecoder;
            this.#decoderKind = "text-decoder";
            return;
        }
        this.#decoderKind = "other";
    }
    /**
     * 计算 UTF-8 字节块中可安全解码的长度，保留末尾尚未完整的字符序列。
     * @param bytes 待解码的 UTF-8 字节块。
     * @returns 可立即解码的安全字节数。
     */
    #findUtf8SafeLength(bytes: Uint8Array): number {
        const length = bytes.length;
        if (length === 0)
            return 0;
        let index = length - 1;
        let continuations = 0;
        while (index >= 0 && continuations < 3 && (bytes[index] & 0xC0) === 0x80) {
            index--;
            continuations++;
        }
        if (index < 0)
            return length;
        const lead = bytes[index];
        let expected = 0;
        if (lead >= 0xC2 && lead <= 0xDF) {
            expected = 2;
        }
        else if (lead >= 0xE0 && lead <= 0xEF) {
            expected = 3;
        }
        else if (lead >= 0xF0 && lead <= 0xF4) {
            expected = 4;
        }
        if (expected > 0 && length - index < expected) {
            return index;
        }
        return length;
    }
    /**
     * 将待解码字节转换为文本；按编码保留跨块的 UTF-8、UTF-16 高代理或 UTF-32 残片。
     * @param atEndOfStream 是否已到流末尾，为 true 时冲刷所有剩余字节。
     */
    #decodePending(atEndOfStream: boolean): void {
        const bytes = this.#byteRemainder;
        if (this.#decoderKind === "text-decoder") {
            const decoder = this.#textDecoder as TextDecoder;
            if (bytes.length === 0 && !atEndOfStream)
                return;
            const text = decoder.decode(bytes, {
                /** 在流结束前保留未完成的字符，结束时冲刷解码器状态。 */
                stream: !atEndOfStream
            });
            this.#byteRemainder = new Uint8Array(0);
            if (text) {
                this.#appendText(text);
            }
            return;
        }
        if (bytes.length === 0)
            return;
        if (atEndOfStream) {
            this.#appendText(this.#encoding.getString(bytes));
            this.#byteRemainder = new Uint8Array(0);
            return;
        }
        if (this.#decoderKind === "utf8") {
            const safeLength = this.#findUtf8SafeLength(bytes);
            if (safeLength <= 0)
                return;
            this.#appendText(this.#encoding.getString(bytes.subarray(0, safeLength)));
            this.#byteRemainder = safeLength === bytes.length ? new Uint8Array(0) : bytes.slice(safeLength);
            return;
        }
        if (this.#decoderKind === "utf16le" || this.#decoderKind === "utf16be") {
            let safeLength = bytes.length - (bytes.length % 2);
            if (safeLength >= 2) {
                const index = safeLength - 2;
                const unit = this.#decoderKind === "utf16be"
                    ? (bytes[index] << 8) | bytes[index + 1]
                    : bytes[index] | (bytes[index + 1] << 8);
                // 保留高代理项，等待可能位于下一块的低代理项。
                if (unit >= 0xD800 && unit <= 0xDBFF) {
                    safeLength -= 2;
                }
            }
            if (safeLength <= 0)
                return;
            this.#appendText(this.#encoding.getString(bytes.subarray(0, safeLength)));
            this.#byteRemainder = safeLength === bytes.length ? new Uint8Array(0) : bytes.slice(safeLength);
            return;
        }
        if (this.#decoderKind === "utf32le" || this.#decoderKind === "utf32be") {
            const safeLength = bytes.length - (bytes.length % 4);
            if (safeLength <= 0)
                return;
            this.#appendText(this.#encoding.getString(bytes.subarray(0, safeLength)));
            this.#byteRemainder = safeLength === bytes.length ? new Uint8Array(0) : bytes.slice(safeLength);
            return;
        }
        // 其他编码没有可用的流式解码信息，按当前已读取的字节整体解码。
        this.#appendText(this.#encoding.getString(bytes));
        this.#byteRemainder = new Uint8Array(0);
    }
    /**
     * 确保同步读取路径取得至少一个可读字符，必要时初始化并继续从底层流填充。
     * @returns 有可用文本时为 true，到达流末尾时为 false。
     */
    #ensureTextSync(): boolean {
        this.#assertIdle();
        if (this.#hasBufferedText())
            return true;
        this.#resetTextIfConsumed();
        if (!this.#initialized)
            this.#initializeSync();
        this.#decodePending(false);
        if (this.#hasBufferedText())
            return true;
        while (!this.#reachedEnd) {
            const n = this.#readRawSync();
            if (n <= 0) {
                if (!this.#canTreatSyncZeroAsEof()) {
                    this.#throwSyncReadUnavailable();
                }
                this.#reachedEnd = true;
                break;
            }
            this.#decodePending(false);
            if (this.#hasBufferedText())
                return true;
        }
        this.#decodePending(true);
        return this.#hasBufferedText();
    }
    /**
     * 断言当前没有正在执行的同步或异步读取，防止并发推进共享解码状态。
     * @throws {Error} 已有读取尚未结束时抛出。
     */
    #assertIdle(): void {
        if (this.#reading || this.#rawPending)
            throw new Error("上一项读取尚未结束，不能并发读取。");
    }
    /**
     * 串行化整个异步读取过程，防止两个读取者同时推进共享文本和字节缓冲区。
     * @template T 读取操作成功时返回的结果类型。
     * @param signal 调用方传入的可选取消信号。
     * @param read 在组合取消信号下执行的实际读取回调。
     * @returns 回调返回值。
     */
    async #readExclusive<T>(signal: AbortSignal | undefined, read: (/** 合并读取器关闭和调用方取消请求的信号。 */ active: AbortSignal) => Promise<T>): Promise<T> {
        const close = this.#closeController.signal;
        const combined = signal === undefined ? close : AbortSignal.any([close, signal]);
        combined.throwIfAborted();
        this.#assertIdle();
        this.#reading = true;
        try {
            return await read(combined);
        }
        finally {
            this.#reading = false;
        }
    }
    /**
     * 确保异步读取路径取得至少一个可读字符，必要时初始化并等待底层流填充。
     * @param signal 当前读取操作的取消信号。
     * @returns 有可用文本时为 true，到达流末尾时为 false。
     */
    async #ensureTextAsync(signal: AbortSignal): Promise<boolean> {
        signal.throwIfAborted();
        if (this.#hasBufferedText())
            return true;
        this.#resetTextIfConsumed();
        if (!this.#initialized)
            await this.#initializeAsync(signal);
        signal.throwIfAborted();
        this.#decodePending(false);
        if (this.#hasBufferedText())
            return true;
        while (!this.#reachedEnd) {
            const n = await this.#readRawAsync(signal);
            signal.throwIfAborted();
            if (n <= 0) {
                this.#reachedEnd = true;
                break;
            }
            this.#decodePending(false);
            if (this.#hasBufferedText())
                return true;
        }
        this.#decodePending(true);
        return this.#hasBufferedText();
    }
    /**
     * 查看下一个字符的字符码而不推进读取位置。
     * @returns 下一个字符码；流结束时为 -1。
     */
    public override peek(): number;
    /**
     * 拒绝参数并返回下一个字符码，不改变读取位置。
     * @param params 应为空参数列表。
     * @returns 下一个字符码；流结束时为 -1。
     * @throws {TypeError} 传入参数时抛出。
     */
    public override peek(...params: any): any {
        if (params.length > 0) {
            throw new TypeError("peek 不接受参数。");
        }
        if (!this.#ensureTextSync())
            return -1;
        return this.#text.charCodeAt(this.#position);
    }
    /**
     * 读取下一个字符并使位置前移一个字符。
     * @returns 下一个字符码；流结束时为 -1。
     */
    public override read(): number;
    /**
     * 同步读取至多指定数量的字符到字符数组。
     * @param buffer 接收字符的数组。
     * @param index 在缓冲区中的写入起始位置。
     * @param count 最多读取的字符数。
     * @returns 实际读取的字符数；流结束时可能为 0。
     */
    public override read(buffer: string[], index: number, count: number): number;
    /**
     * 分派单字符或字符数组区间的同步读取；其他参数数量抛出错误。
     * @param params 空参数，或 `buffer、index、count`。
     * @returns 单个字符码或实际读取字符数。
     * @throws {TypeError} 参数数量不是 0 或 3，或缓冲区不是数组时抛出。
     * @throws {RangeError} 索引、计数或缓冲区范围无效时抛出。
     */
    public override read(...params: any): any {
        if (params.length === 0) {
            if (!this.#ensureTextSync())
                return -1;
            const code = this.#text.charCodeAt(this.#position);
            this.#advanceText();
            return code;
        }
        if (params.length !== 3) {
            throw new TypeError("read 需要 0 个或 3 个参数。");
        }
        const [buffer, index, count] = params;
        if (!Array.isArray(buffer)) {
            throw new TypeError("“buffer”必须是字符数组。");
        }
        if (index < 0) {
            throw new RangeError("“index”不能小于 0。");
        }
        if (count < 0) {
            throw new RangeError("“count”不能小于 0。");
        }
        if (buffer.length - index < count) {
            throw new RangeError("缓冲区长度减去索引小于计数。");
        }
        if (count === 0)
            return 0;
        let n = 0;
        while (n < count) {
            if (!this.#ensureTextSync())
                break;
            const available = this.#text.length - this.#position;
            const take = Math.min(count - n, available);
            for (let i = 0; i < take; i++) {
                buffer[index + n + i] = this.#text.charAt(this.#position + i);
            }
            this.#position += take;
            n += take;
            this.#resetTextIfConsumed();
        }
        return n;
    }
    /**
     * 异步读取下一个字符，或在 EOF 时返回 -1。
     * @param signal 可选的取消信号。
     * @returns 下一个字符码，流结束时为 -1。
     */
    public readAsync(signal?: AbortSignal): Promise<number>;
    /**
     * 异步读取指定数目的字符。
     * @param buffer 接收字符的数组。
     * @param index 在缓冲区中的写入起始位置。
     * @param count 最多读取的字符数。
     * @param signal 可选的取消信号。
     * @returns 实际读取的字符数。
     */
    public readAsync(buffer: string[], index: number, count: number, signal?: AbortSignal): Promise<number>;
    /**
     * 串行化并分派异步单字符或字符数组区间读取，末尾可携带取消信号。
     * @param params 读取参数及可选取消信号。
     * @returns 单个字符码或实际读取字符数。
     */
    public async readAsync(...params: any): Promise<number> {
        const signal = params.length === 1 || params.length === 4 ? params.pop() : undefined;
        return this.#readExclusive(signal,
            /** 独占解码状态并按请求读取字符。 @param active 读取或关闭时使用的组合取消信号。 */
            active => this.#readCharsAsync(params, active));
    }
    /**
     * 在异步读取独占锁内执行单字符读取或字符数组区间读取。
     * @param params 空参数，或 `buffer、index、count`。
     * @param signal 当前操作的组合取消信号。
     * @returns 单个字符码或实际读取字符数。
     */
    async #readCharsAsync(params: any[], signal: AbortSignal): Promise<number> {
        if (params.length === 0) {
            const available = await this.#ensureTextAsync(signal);
            signal.throwIfAborted();
            if (!available)
                return -1;
            const code = this.#text.charCodeAt(this.#position);
            this.#advanceText();
            return code;
        }
        if (params.length !== 3) {
            throw new TypeError("readAsync 需要 0 个或 3 个参数。");
        }
        const [buffer, index, count] = params;
        if (!Array.isArray(buffer)) {
            throw new TypeError("“buffer”必须是字符数组。");
        }
        if (index < 0) {
            throw new RangeError("“index”不能小于 0。");
        }
        if (count < 0) {
            throw new RangeError("“count”不能小于 0。");
        }
        if (buffer.length - index < count) {
            throw new RangeError("缓冲区长度减去索引小于计数。");
        }
        if (count === 0)
            return 0;
        let n = 0;
        while (n < count) {
            const ready = await this.#ensureTextAsync(signal);
            signal.throwIfAborted();
            if (!ready)
                break;
            const available = this.#text.length - this.#position;
            const take = Math.min(count - n, available);
            for (let i = 0; i < take; i++) {
                buffer[index + n + i] = this.#text.charAt(this.#position + i);
            }
            this.#position += take;
            n += take;
            this.#resetTextIfConsumed();
        }
        return n;
    }
    /**
     * 校验读取长度上限并返回默认上限。
     * @param maxLength 可选的最大字符数，默认 `Number.MAX_SAFE_INTEGER`。
     * @returns 校验后的上限。
     * @throws {RangeError} 上限不是非负安全整数时抛出。
     */
    #limit(maxLength = Number.MAX_SAFE_INTEGER): number {
        if (!Number.isSafeInteger(maxLength) || maxLength < 0)
            throw new RangeError("“maxLength”必须是非负安全整数。");
        return maxLength;
    }
    /**
     * 同步读取当前位置至流末尾的全部文本，并限制最大读取字符数。
     * @param maxLength 可选的最大字符数限制。
     * @returns 剩余的全部文本。
     * @throws {RangeError} 读取内容超过上限时抛出。
     */
    public override readToEnd(maxLength?: number): string {
        let remaining = this.#limit(maxLength);
        const parts: string[] = [];
        while (this.#ensureTextSync()) {
            remaining -= this.#text.length - this.#position;
            if (remaining < 0)
                throw new RangeError("读取内容超过 maxLength。");
            parts.push(this.#consumeAllText());
        }
        return parts.join("");
    }
    /**
     * 异步读取当前位置至流末尾的全部文本，并支持最大长度限制与取消。
     * @param maxLength 可选的最大字符数，或直接传入取消信号。
     * @param signal 可选的取消信号。
     * @returns 剩余的全部文本。
     */
    public async readToEndAsync(maxLength?: number | AbortSignal, signal?: AbortSignal): Promise<string> {
        if (typeof maxLength === "object") {
            signal = maxLength;
            maxLength = undefined;
        }
        const limit = this.#limit(maxLength);
        return this.#readExclusive(signal,
            /** 在长度限制内读取剩余文本。 @param active 读取或关闭时使用的组合取消信号。 */
            active => this.#readToEndAsync(limit, active));
    }
    /**
     * 在独占锁内持续异步读取并拼接剩余文本，直至流结束或达到长度上限。
     * @param remaining 仍允许读取的最大字符数。
     * @param signal 当前操作的组合取消信号。
     * @returns 剩余的全部文本。
     */
    async #readToEndAsync(remaining: number, signal: AbortSignal): Promise<string> {
        const parts: string[] = [];
        while (await this.#ensureTextAsync(signal)) {
            signal.throwIfAborted();
            remaining -= this.#text.length - this.#position;
            if (remaining < 0)
                throw new RangeError("读取内容超过 maxLength。");
            parts.push(this.#consumeAllText());
        }
        signal.throwIfAborted();
        return parts.join("");
    }
    /**
     * 从当前缓冲位置截取到行结束符或缓冲区末尾的一段文本，不消费结束符。
     * @param remaining 当前行仍允许读取的字符数。
     * @returns 截取得到的行片段。
     * @throws {RangeError} 行长度超过上限时抛出。
     */
    #linePart(remaining: number): string {
        const start = this.#position;
        let end = start;
        while (end < this.#text.length) {
            const ch = this.#text.charCodeAt(end);
            if (ch === 10 || ch === 13)
                break;
            if (end - start >= remaining)
                throw new RangeError("行长度超过 maxLength。");
            end++;
        }
        this.#position = end;
        return this.#text.slice(start, end);
    }
    /**
     * 同步读取下一行文本，识别 CR、LF 与 CRLF 并应用可选长度上限。
     * @param maxLength 可选的最大行字符数。
     * @returns 下一行文本；已到流末尾且没有剩余字符时为 null。
     * @throws {RangeError} 长度上限无效或行过长时抛出。
     */
    public override readLine(maxLength?: number): string | null {
        let remaining = this.#limit(maxLength);
        const parts: string[] = [];
        while (this.#ensureTextSync()) {
            const part = this.#linePart(remaining);
            parts.push(part);
            remaining -= part.length;
            if (!this.#hasBufferedText())
                continue;
            const cr = this.#text.charCodeAt(this.#position) === 13;
            this.#advanceText();
            if (cr && this.#ensureTextSync() && this.#text.charCodeAt(this.#position) === 10)
                this.#advanceText();
            return parts.join("");
        }
        return parts.length ? parts.join("") : null;
    }
    /**
     * 异步读取下一行文本，支持最大长度限制与取消。
     * @param maxLength 可选的最大行字符数，或直接传入取消信号。
     * @param signal 可选的取消信号。
     * @returns 下一行文本；流末尾无剩余内容时为 null。
     */
    public async readLineAsync(maxLength?: number | AbortSignal, signal?: AbortSignal): Promise<string | null> {
        if (typeof maxLength === "object") {
            signal = maxLength;
            maxLength = undefined;
        }
        const limit = this.#limit(maxLength);
        return this.#readExclusive(signal,
            /** 读取下一行并检查行长度上限。 @param active 读取或关闭时使用的组合取消信号。 */
            active => this.#readLineAsync(limit, active));
    }
    /**
     * 在独占锁内异步读取一行文本，正确处理跨字节块的行结束符。
     * @param remaining 当前行仍允许读取的最大字符数。
     * @param signal 当前操作的组合取消信号。
     * @returns 下一行文本；流末尾无剩余内容时为 null。
     */
    async #readLineAsync(remaining: number, signal: AbortSignal): Promise<string | null> {
        const parts: string[] = [];
        while (await this.#ensureTextAsync(signal)) {
            signal.throwIfAborted();
            const part = this.#linePart(remaining);
            parts.push(part);
            remaining -= part.length;
            if (!this.#hasBufferedText())
                continue;
            const cr = this.#text.charCodeAt(this.#position) === 13;
            this.#advanceText();
            if (cr) {
                const ready = await this.#ensureTextAsync(signal);
                signal.throwIfAborted();
                if (ready && this.#text.charCodeAt(this.#position) === 10)
                    this.#advanceText();
            }
            return parts.join("");
        }
        signal.throwIfAborted();
        return parts.length ? parts.join("") : null;
    }
    /**
     * 关闭流读取器，取消进行中的异步读取并释放内部缓冲区。
     */
    public override close(): void;
    /**
     * 拒绝参数并调用流读取器的资源释放逻辑。
     * @param params 应为空参数列表。
     * @throws {TypeError} 传入参数时抛出。
     */
    public override close(...params: any): any {
        if (params.length > 0) {
            throw new TypeError("close 不接受参数。");
        }
        this.#dispose();
    }
    /**
     * 幂等地标记读取器关闭、中止活动操作，并按 `leaveOpen` 释放底层流和缓冲区。
     */
    #dispose(): void {
        if (this.#closed)
            return;
        this.#closed = true;
        this.#closeController.abort();
        try {
            if (!this.#leaveOpen) {
                this.#stream.close();
            }
        }
        finally {
            this.#text = "";
            this.#position = 0;
            this.#byteRemainder = new Uint8Array(0);
            this.#textDecoder = null;
            this.#readBuffer = new Uint8Array(0);
            this.#stream = Stream.null;
            this.#reachedEnd = true;
            setDisposeStatus(this);
        }
    }
    /**
     * 通过显式资源管理协议释放流读取器。
     */
    public override [Symbol.dispose](): void {
        this.#dispose();
    }
}
