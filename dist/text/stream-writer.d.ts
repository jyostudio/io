import Encoding from "@jyostudio/text/dist/encoding.js";
import Stream from "../core/stream.js";
import TextWriter from "./text-writer.js";
/**
 * 实现一个 TextWriter，用于将字符写入字节流。
 */
export default class StreamWriter extends TextWriter {
    #private;
    /**
     * 使用默认的 UTF-8 编码初始化 StreamWriter 类的新实例。
     * @param stream 基础流。
     */
    constructor(stream: Stream);
    /**
     * 使用指定编码初始化 StreamWriter 类的新实例。
     * @param stream 接收写入字节的底层流。
     * @param encoding 用于把字符编码为字节的编码器。
     */
    constructor(stream: Stream, encoding: Encoding);
    /**
     * 使用指定编码和缓冲区大小初始化 StreamWriter 类的新实例。
     * @param stream 接收写入字节的底层流。
     * @param encoding 用于把字符编码为字节的编码器。
     * @param bufferSize 内部字节缓冲区大小。
     */
    constructor(stream: Stream, encoding: Encoding, bufferSize: number);
    /**
     * 使用指定编码、缓冲区大小和留开选项初始化 StreamWriter 类的新实例。
     * @param stream 接收写入字节的底层流。
     * @param encoding 用于把字符编码为字节的编码器。
     * @param bufferSize 内部字节缓冲区大小。
     * @param leaveOpen 关闭写入器时是否保持底层流打开。
     */
    constructor(stream: Stream, encoding: Encoding, bufferSize: number, leaveOpen: boolean);
    /**
     * 获取将字符转换为写到基础流的字节时使用的字符编码。
     */
    get encoding(): Encoding;
    /**
     * 获取基础流。
     */
    get baseStream(): Stream;
    /** 获取或设置未完成的异步写入/刷新操作数量上限，包含正在执行的操作，默认 1024。 */
    get maxPendingAsyncOperations(): number;
    /**
     * 设置允许同时排队与执行的异步写入/刷新操作上限。
     * @param value 大于 0 的安全整数上限。
     * @throws {RangeError} 取值不是正安全整数时抛出。
     */
    set maxPendingAsyncOperations(value: number);
    /**
     * 获取或设置是否在每次写入后自动刷新缓冲区。
     */
    get autoFlush(): boolean;
    /**
     * 设置是否在每次写入后自动刷新；同步写入器开启时会立即刷出已有缓冲区。
     * @param value 是否启用自动刷新。
     */
    set autoFlush(value: boolean);
    /**
     * 将字节数组写入文本流。
     * @param buffer 待写入的字节数组。
     */
    write(buffer: Uint8Array): void;
    /**
     * 将字符数组写入文本流。
     * @param buffer 待写入的字符数组。
     */
    write(buffer: Array<string>): void;
    /**
     * 将字符的子数组写入文本流。
     * @param buffer 待写入字符的数组。
     * @param index 在缓冲区中的起始索引。
     * @param count 要写入的字符数。
     */
    write(buffer: Array<string>, index: number, count: number): void;
    /**
     * 将 Boolean 值的文本表示形式写入文本流。
     * @param value 要写入的布尔值。
     */
    write(value: boolean): void;
    /**
     * 将数值的文本表示形式写入文本流。
     * @param value 要写入的数值。
     */
    write(value: number): void;
    /**
     * 将字符串写入文本流。
     * @param value 要写入的字符串。
     */
    write(value: string): void;
    /**
     * 将对象的文本表示形式写入文本流。
     * @param value 要写入的对象。
     */
    write(value: object): void;
    /**
     * 将字节、字符数组或各类值转为文本并同步写入流的重载分派器。
     */
    private static readonly streamWriterWriteOverload;
    /**
     * 异步写入字节数组。
     * @param buffer 待写入的字节数组。
     * @returns 写入操作完成的 Promise。
     */
    writeAsync(buffer: Uint8Array): Promise<void>;
    /**
     * 异步写入字符数组。
     * @param buffer 待写入的字符数组。
     * @returns 写入操作完成的 Promise。
     */
    writeAsync(buffer: Array<string>): Promise<void>;
    /**
     * 异步写入字符数组的指定范围。
     * @param buffer 待写入字符的数组。
     * @param index 在缓冲区中的起始索引。
     * @param count 要写入的字符数。
     * @returns 写入操作完成的 Promise。
     */
    writeAsync(buffer: Array<string>, index: number, count: number): Promise<void>;
    /**
     * 异步写入 Boolean 值的文本表示形式。
     * @param value 要写入的布尔值。
     * @returns 写入操作完成的 Promise。
     */
    writeAsync(value: boolean): Promise<void>;
    /**
     * 异步写入数值的文本表示形式。
     * @param value 要写入的数值。
     * @returns 写入操作完成的 Promise。
     */
    writeAsync(value: number): Promise<void>;
    /**
     * 异步写入字符串。
     * @param value 要写入的字符串。
     * @returns 写入操作完成的 Promise。
     */
    writeAsync(value: string): Promise<void>;
    /**
     * 异步写入对象的文本表示形式。
     * @param value 要写入的对象。
     * @returns 写入操作完成的 Promise。
     */
    writeAsync(value: object): Promise<void>;
    /**
     * 异步写入单个值，可在末尾传入取消信号。
     * @param value 要写入的字符串、数值、布尔值或对象。
     * @param signal 可选的取消信号。
     * @returns 写入操作完成的 Promise。
     */
    writeAsync(value: string | number | boolean | object, signal?: AbortSignal): Promise<void>;
    /**
     * 异步写入字符数组的指定区间，并在末尾接受取消信号。
     * @param buffer 待写入字符的数组。
     * @param index 起始索引。
     * @param count 要写入的字符数。
     * @param signal 可选的取消信号。
     * @returns 写入操作完成的 Promise。
     */
    writeAsync(buffer: string[], index: number, count: number, signal?: AbortSignal): Promise<void>;
    /**
     * 将异步写入的第一阶段参数格式化为待写文本的重载分派器。
     */
    private static readonly streamWriterWriteAsyncOverload;
    /**
     * 异步写入行结束符。
     */
    writeLineAsync(): Promise<void>;
    /**
     * 异步写入后跟行结束符的字符串。
     * @param value 要写入的字符串。
     * @returns 写入操作完成的 Promise。
     */
    writeLineAsync(value: string): Promise<void>;
    /**
     * 异步写入后跟行结束符的字符数组。
     * @param buffer 要写入的字符数组。
     * @returns 写入操作完成的 Promise。
     */
    writeLineAsync(buffer: Array<string>): Promise<void>;
    /**
     * 异步写入后跟行结束符的字符子数组。
     * @param buffer 要写入的字符数组。
     * @param index 起始索引。
     * @param count 要写入的字符数。
     * @returns 写入操作完成的 Promise。
     */
    writeLineAsync(buffer: Array<string>, index: number, count: number): Promise<void>;
    /**
     * 异步写入后跟行结束符的 Boolean 值文本。
     * @param value 要写入的布尔值。
     * @returns 写入操作完成的 Promise。
     */
    writeLineAsync(value: boolean): Promise<void>;
    /**
     * 异步写入后跟行结束符的数值文本。
     * @param value 要写入的数值。
     * @returns 写入操作完成的 Promise。
     */
    writeLineAsync(value: number): Promise<void>;
    /**
     * 异步写入后跟行结束符的对象文本。
     * @param value 要写入的对象。
     * @returns 写入操作完成的 Promise。
     */
    writeLineAsync(value: object): Promise<void>;
    /**
     * 异步写入单个值及行结束符，可在末尾传入取消信号。
     * @param value 要写入的字符串、数值、布尔值或对象。
     * @param signal 可选的取消信号。
     * @returns 写入操作完成的 Promise。
     */
    writeLineAsync(value: string | number | boolean | object, signal?: AbortSignal): Promise<void>;
    /**
     * 异步写入字符数组区间及行结束符，并在末尾接受取消信号。
     * @param buffer 要写入的字符数组。
     * @param index 起始索引。
     * @param count 要写入的字符数。
     * @param signal 可选的取消信号。
     * @returns 写入操作完成的 Promise。
     */
    writeLineAsync(buffer: string[], index: number, count: number, signal?: AbortSignal): Promise<void>;
    /**
     * 将各类值和字符数组区间格式化为带 `newLine` 文本的重载分派器。
     */
    private static readonly streamWriterWriteLineAsyncOverload;
    /**
     * 同步写出前导码和内部缓冲区，并刷新基础流。
     */
    flush(): void;
    /**
     * 异步刷新缓冲区、前导码和基础流。
     * @param signal 可选的取消信号。
     * @returns 刷新操作完成的 Promise。
     */
    flushAsync(signal?: AbortSignal): Promise<void>;
    /**
     * 同步刷新并关闭流写入器，按 `leaveOpen` 决定是否关闭底层流。
     */
    close(): void;
    /**
     * 将同步关闭调用转发到资源释放逻辑的重载分派器。
     */
    private static readonly streamWriterCloseOverload;
    /**
     * 异步刷新并关闭当前写入器。
     */
    closeAsync(): Promise<void>;
    /**
     * 通过显式资源管理协议同步释放流写入器。
     */
    [Symbol.dispose](): void;
}
//# sourceMappingURL=stream-writer.d.ts.map