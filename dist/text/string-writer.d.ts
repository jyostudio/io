import Encoding from "@jyostudio/text/dist/encoding.js";
import StringBuilder from "@jyostudio/text/dist/string-builder.js";
import "@jyostudio/text/dist/unicode-encoding.js";
import TextWriter from "./text-writer.js";
/**
 * 实现 TextWriter 用于将字符写入到字符串中。
 */
export default class StringWriter extends TextWriter {
    #private;
    /**
     * 当在派生类中重写时，返回用来写输出的该字符编码。
     * @returns 用来写入输出的字符编码。
     */
    get encoding(): Encoding;
    /**
     * 初始化 StringWriter 类的新实例，使用默认的 StringBuilder。
     */
    constructor();
    /**
     * 使用指定的 StringBuilder 初始化 StringWriter 类的新实例。
     * @param sb 要写入的 StringBuilder。
     */
    constructor(sb: StringBuilder);
    /**
     * 创建默认或指定字符串构建器的构造重载分派器。
     */
    private static readonly stringWriterConstructorOverload;
    /**
     * 关闭当前 StringWriter 并释放任何与该 StringWriter 关联的系统资源。
     */
    close(): void;
    /**
     * 将关闭调用转发至资源释放逻辑的重载分派器。
     */
    private static readonly stringWriterCloseOverload;
    /**
     * 释放此字符串写入器使用的所有资源。
     */
    [Symbol.dispose](): void;
    /**
     * 返回此 StringWriter 写入的基础 StringBuilder。
     * @returns 基础 StringBuilder。
     */
    getStringBuilder(): StringBuilder;
    /**
     * 无参获取底层 StringBuilder 的重载分派器。
     */
    private static readonly stringWriterGetStringBuilderOverload;
    /**
     * 返回包含到此为止写入当前 StringWriter 的字符的字符串。
     * @returns 包含到此为止写入当前 StringWriter 的字符的字符串。
     */
    toString(): string;
    /**
     * 无参获取当前累计写入文本的重载分派器。
     */
    private static readonly stringWriterToStringOverload;
    /**
     * 将每个字节按字符码转换成一个字符，再追加到字符串构建器中。
     * @param buffer 提供字符码的字节数组，不按多字节编码解码。
     */
    write(buffer: Uint8Array): void;
    /**
     * 将字符串数组写入当前 StringWriter。
     * @param buffer 要写入的字符数组。
     */
    write(buffer: Array<string>): void;
    /**
     * 将字符串或字符数组写入当前 StringWriter。
     * @param value 要写入的字符串。
     */
    write(value: string): void;
    /**
     * 将字符数组的一部分写入当前 StringWriter。
     * @param buffer 包含要写入的字符的字符数组。
     * @param index 要开始写入的缓冲区中的起始索引。
     * @param count 要写入的字符数。
     */
    write(buffer: Array<string>, index: number, count: number): void;
    /**
     * 将布尔值写入当前 StringWriter。
     * @param value 要写入的布尔值。
     */
    write(value: boolean): void;
    /**
     * 将数字写入当前 StringWriter。
     * @param value 要写入的数字。
     */
    write(value: number): void;
    /**
     * 将对象写入当前 StringWriter。
     * @param value 要写入的对象。
     */
    write(value: object): void;
    /**
     * 将字符串和字符数组区间追加到底层 StringBuilder 的重载分派器。
     */
    private static readonly stringWriterWriteOverload;
}
//# sourceMappingURL=string-writer.d.ts.map