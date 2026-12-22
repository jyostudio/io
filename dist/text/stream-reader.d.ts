import Encoding from "@jyostudio/text/dist/encoding.js";
import Stream from "../core/stream.js";
import TextReader from "./text-reader.js";
/**
 * 实现一个 TextReader，使其以一种特定的编码从字节流中读取字符。
 */
export default class StreamReader extends TextReader {
    #private;
    /**
     * 使用默认的 UTF-8 编码初始化 StreamReader 类的新实例。
     * @param stream 提供字节数据的底层流。
     */
    constructor(stream: Stream);
    /**
     * 使用指定字符编码和默认检测/BOM/缓冲区/留开选项初始化流读取器。
     * @param stream 提供字节数据的底层流。
     * @param encoding 用于解释字节的字符编码。
     */
    constructor(stream: Stream, encoding: Encoding);
    /**
     * 使用指定编码与 BOM 检测开关初始化流读取器。
     * @param stream 提供字节数据的底层流。
     * @param encoding 默认字符编码。
     * @param detectEncodingFromByteOrderMarks 是否根据开头的 BOM 自动切换编码。
     */
    constructor(stream: Stream, encoding: Encoding, detectEncodingFromByteOrderMarks: boolean);
    /**
     * 使用指定编码、BOM 检测与字节缓冲区大小初始化流读取器。
     * @param stream 提供字节数据的底层流。
     * @param encoding 默认字符编码。
     * @param detectEncodingFromByteOrderMarks 是否根据 BOM 自动检测编码。
     * @param bufferSize 每次从底层流读取字节使用的缓冲区大小。
     */
    constructor(stream: Stream, encoding: Encoding, detectEncodingFromByteOrderMarks: boolean, bufferSize: number);
    /**
     * 使用全部选项初始化流读取器，并控制关闭时是否保留底层流。
     * @param stream 提供字节数据的底层流。
     * @param encoding 默认字符编码。
     * @param detectEncodingFromByteOrderMarks 是否根据 BOM 自动检测编码。
     * @param bufferSize 每次读取字节使用的缓冲区大小。
     * @param leaveOpen 关闭读取器时是否保持底层流打开。
     */
    constructor(stream: Stream, encoding: Encoding, detectEncodingFromByteOrderMarks: boolean, bufferSize: number, leaveOpen: boolean);
    /**
     * 获取当前使用的字符编码。
     */
    get encoding(): Encoding;
    /**
     * 获取基础流。
     */
    get baseStream(): Stream;
    /**
     * 查看下一个字符的字符码而不推进读取位置。
     * @returns 下一个字符码；流结束时为 -1。
     */
    peek(): number;
    /**
     * 读取下一个字符并使位置前移一个字符。
     * @returns 下一个字符码；流结束时为 -1。
     */
    read(): number;
    /**
     * 同步读取至多指定数量的字符到字符数组。
     * @param buffer 接收字符的数组。
     * @param index 在缓冲区中的写入起始位置。
     * @param count 最多读取的字符数。
     * @returns 实际读取的字符数；流结束时可能为 0。
     */
    read(buffer: string[], index: number, count: number): number;
    /**
     * 异步读取下一个字符，或在 EOF 时返回 -1。
     * @param signal 可选的取消信号。
     * @returns 下一个字符码，流结束时为 -1。
     */
    readAsync(signal?: AbortSignal): Promise<number>;
    /**
     * 异步读取指定数目的字符。
     * @param buffer 接收字符的数组。
     * @param index 在缓冲区中的写入起始位置。
     * @param count 最多读取的字符数。
     * @param signal 可选的取消信号。
     * @returns 实际读取的字符数。
     */
    readAsync(buffer: string[], index: number, count: number, signal?: AbortSignal): Promise<number>;
    /**
     * 同步读取当前位置至流末尾的全部文本，并限制最大读取字符数。
     * @param maxLength 可选的最大字符数限制。
     * @returns 剩余的全部文本。
     * @throws {RangeError} 读取内容超过上限时抛出。
     */
    readToEnd(maxLength?: number): string;
    /**
     * 异步读取当前位置至流末尾的全部文本，并支持最大长度限制与取消。
     * @param maxLength 可选的最大字符数，或直接传入取消信号。
     * @param signal 可选的取消信号。
     * @returns 剩余的全部文本。
     */
    readToEndAsync(maxLength?: number | AbortSignal, signal?: AbortSignal): Promise<string>;
    /**
     * 同步读取下一行文本，识别 CR、LF 与 CRLF 并应用可选长度上限。
     * @param maxLength 可选的最大行字符数。
     * @returns 下一行文本；已到流末尾且没有剩余字符时为 null。
     * @throws {RangeError} 长度上限无效或行过长时抛出。
     */
    readLine(maxLength?: number): string | null;
    /**
     * 异步读取下一行文本，支持最大长度限制与取消。
     * @param maxLength 可选的最大行字符数，或直接传入取消信号。
     * @param signal 可选的取消信号。
     * @returns 下一行文本；流末尾无剩余内容时为 null。
     */
    readLineAsync(maxLength?: number | AbortSignal, signal?: AbortSignal): Promise<string | null>;
    /**
     * 关闭流读取器，取消进行中的异步读取并释放内部缓冲区。
     */
    close(): void;
    /**
     * 通过显式资源管理协议释放流读取器。
     */
    [Symbol.dispose](): void;
}
//# sourceMappingURL=stream-reader.d.ts.map