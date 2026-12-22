/**
 * 表示可读取有序字符系列的读取器。
 */
export default abstract class TextReader {
    #private;
    /**
     * 提供一个无数据可供读取的 TextReader。
     * @returns 无数据可供读取的 TextReader。
     */
    static get null(): NullTextReader;
    /**
     * 基于所指定的构造参数，初始化 TextReader 类的新实例。
     */
    constructor();
    /**
     * 文本读取器基类的无参构造重载分派器。
     */
    private static readonly textReaderConstructorOverload;
    /**
     * 关闭 TextReader 并释放与该 TextReader 关联的所有系统资源。
     */
    close(): void;
    /**
     * 将关闭调用转发至资源释放逻辑的重载分派器。
     */
    private static readonly textReaderCloseOverload;
    /**
     * 释放此读取器使用的所有资源。
     */
    [Symbol.dispose](): void;
    /**
     * 读取下一个字符，而不更改读取器状态或字符源。返回下一个可用字符，而实际上并不从读取器中读取此字符。
     * @returns 一个表示下一个要读取的字符的整数；如果没有更多可读取的字符或该读取器不支持查找，则为 -1。
     */
    peek(): number;
    /**
     * 基类默认返回 -1 的字符预览重载分派器。
     */
    private static readonly textReaderPeekOverload;
    /**
     * 读取文本读取器中的下一个字符并使该字符的位置前移一个字符。
     * @returns 文本读取器中的下一个字符，或为 -1（如果没有更多可用字符）。
     */
    read(): number;
    /**
     * 从当前读取器中读取指定数目的字符并从指定索引开始将该数据写入缓冲区。
     * @param buffer 此方法返回时，包含指定的字符数组，该数组的 index 和 (index + count - 1) 之间的值由从当前源中读取的字符替换。
     * @param index 在 buffer 中开始写入的位置。
     * @param count 要读取的最大字符数。如果在将指定数量的字符读入缓冲区之前就已达读取器的末尾，则返回该方法。
     * @returns 已读取的字符数。该数会小于或等于 count，具体取决于读取器中是否有可用的数据。如果调用此方法时没有留下更多的字符供读取，则此方法返回 0（零）。
     */
    read(buffer: string[], index: number, count: number): number;
    /**
     * 支持单字符和字符数组批量读取的重载分派器。
     */
    private static readonly textReaderReadOverload;
    /**
     * 读取从当前位置到文本读取器末尾的所有字符并将它们作为一个字符串返回。
     * @returns 一个包含从当前位置到文本读取器末尾的所有字符的字符串。
     */
    readToEnd(): string;
    /**
     * 循环批量读取并拼接剩余字符的重载分派器。
     */
    private static readonly textReaderReadToEndOverload;
    /**
     * 从当前文本读取器中读取指定的最大字符数并从指定索引处开始将该数据写入缓冲区。
     * @param buffer 此方法返回时，此参数包含指定的字符数组，该数组中从 index 到 (index + count -1) 之间的值由从当前源中读取的字符替换。
     * @param index 在 buffer 中开始写入的位置。
     * @param count 要读取的最大字符数。
     * @returns 已读取的字符数。该数字将小于或等于 count，取决于是否所有的输入字符都已读取。
     */
    readBlock(buffer: string[], index: number, count: number): number;
    /**
     * 循环调用 `read` 以尽量填满字符缓冲区的重载分派器。
     */
    private static readonly textReaderReadBlockOverload;
    /**
     * 异步读取文本读取器中的下一个字符并使该字符的位置前移一个字符。
     * 默认委托给同步 read 实现；派生类可重写以提供真正的异步读取。
     * @returns 包含下一个字符（或在没有更多可用字符时为 -1）的 Promise。
     */
    readAsync(): Promise<number>;
    /**
     * 异步从当前读取器中读取指定数目的字符并从指定索引开始将该数据写入缓冲区。
     * 默认委托给同步 read 实现；派生类可重写以提供真正的异步读取。
     * @param buffer 此方法返回时，包含指定的字符数组，该数组的 index 和 (index + count - 1) 之间的值由从当前源中读取的字符替换。
     * @param index 在 buffer 中开始写入的位置。
     * @param count 要读取的最大字符数。
     * @returns 包含已读取字符数的 Promise。
     */
    readAsync(buffer: string[], index: number, count: number): Promise<number>;
    /**
     * 将异步读取重载委托给同步 `read` 实现的分派器。
     */
    private static readonly textReaderReadAsyncOverload;
    /**
     * 异步从文本读取器中读取一行字符并将数据作为字符串返回。
     * 默认委托给同步 readLine 实现；派生类可重写以提供真正的异步读取。
     * @returns 包含读取器中的下一行或 null（如果已读取所有字符）的 Promise。
     */
    readLineAsync(): Promise<string | null>;
    /**
     * 异步读取从当前位置到文本读取器末尾的所有字符并将它们作为一个字符串返回。
     * 默认委托给同步 readToEnd 实现；派生类可重写以提供真正的异步读取。
     * @returns 包含从当前位置到文本读取器末尾的所有字符的 Promise。
     */
    readToEndAsync(): Promise<string>;
    /**
     * 从文本读取器中读取一行字符并将数据作为字符串返回。
     * @returns 读取器中的下一行，或 null（如果已读取所有字符）。
     */
    readLine(): string | null;
    /**
     * 逐字符读取并在 CR、LF、CRLF 处结束一行的重载分派器。
     */
    private static readonly textReaderReadLineOverload;
}
/**
 * 无数据可供读取的 TextReader。
 */
declare class NullTextReader extends TextReader {
    /**
     * 关闭 NullTextReader 并释放与该读取器关联的所有系统资源。
     */
    close(): void;
    /**
     * 将空读取器关闭调用转发至基类释放逻辑的重载分派器。
     */
    private static readonly nullTextReaderCloseOverload;
    /**
     * 读取文本读取器中的下一个字符并使该字符的位置前移一个字符。
     * @returns 文本读取器中的下一个字符，或为 -1（如果没有更多可用字符）。
     */
    read(): number;
    /**
     * 从当前读取器中读取指定数目的字符并从指定索引开始将该数据写入缓冲区。
     * @param buffer 此方法返回时，包含指定的字符数组，该数组的 index 和 (index + count - 1) 之间的值由从当前源中读取的字符替换。
     * @param index 在 buffer 中开始写入的位置。
     * @param count 要读取的最大字符数。
     * @returns 已读取的字符数。
     */
    read(buffer: string[], index: number, count: number): number;
    /**
     * 始终返回 -1 或 0 的空读取重载分派器。
     */
    private static readonly nullTextReaderReadOverload;
    /**
     * 从文本读取器中读取一行字符并将数据作为字符串返回。
     * @returns 空字符串。
     */
    readLine(): string | null;
    /**
     * 始终返回空字符串的空读取行重载分派器。
     */
    private static readonly nullTextReaderReadLineOverload;
}
export {};
//# sourceMappingURL=text-reader.d.ts.map