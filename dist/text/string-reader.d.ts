import TextReader from "./text-reader.js";
/**
 * 实现从字符串读取的 TextReader。
 */
export default class StringReader extends TextReader {
    #private;
    /**
     * 基于指定的字符串初始化 StringReader 类的新实例。
     * @param s StringReader 应从其中进行初始化的字符串。
     */
    constructor(s: string);
    /**
     * 校验并保存待读取字符串的构造重载分派器。
     */
    private static readonly stringReaderConstructorOverload;
    /**
     * 关闭 StringReader 并释放与该 StringReader 关联的所有系统资源。
     */
    close(): void;
    /**
     * 将关闭调用转发至资源释放逻辑的重载分派器。
     */
    private static readonly stringReaderCloseOverload;
    /**
     * 释放此字符串读取器使用的所有资源。
     */
    [Symbol.dispose](): void;
    /**
     * 读取下一个字符，而不更改读取器状态或字符源。返回下一个可用字符，而实际上并不从读取器中读取此字符。
     * @returns 一个表示下一个要读取的字符的整数；如果没有更多可读取的字符或该读取器不支持查找，则为 -1。
     */
    peek(): number;
    /**
     * 返回当前字符码且不推进位置的预览重载分派器。
     */
    private static readonly stringReaderPeekOverload;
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
     * 支持单字符读取与字符数组区间读取的重载分派器。
     */
    private static readonly stringReaderReadOverload;
    /**
     * 读取从当前位置到文本读取器末尾的所有字符并将它们作为一个字符串返回。
     * @returns 一个包含从当前位置到文本读取器末尾的所有字符的字符串。
     */
    readToEnd(): string;
    /**
     * 截取剩余字符串并推进到末尾的重载分派器。
     */
    private static readonly stringReaderReadToEndOverload;
    /**
     * 从文本读取器中读取一行字符并将数据作为字符串返回。
     * @returns 读取器中的下一行，或 null（如果已读取所有字符）。
     */
    readLine(): string | null;
    /**
     * 在底层字符串中定位行结束符并返回该行内容的重载分派器。
     */
    private static readonly stringReaderReadLineOverload;
}
//# sourceMappingURL=string-reader.d.ts.map