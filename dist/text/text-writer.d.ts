import Encoding from "@jyostudio/text/dist/encoding.js";
/**
 * 表示可以编写一个有序字符系列的编写器。
 */
export default abstract class TextWriter {
    #private;
    /**
     * 提供 TextWriter，它不带任何可写入但无法从中读取的后备存储。
     * @returns 无后备存储的 TextWriter。
     */
    static get null(): NullTextWriter;
    /**
     * 获取由当前 TextWriter 使用的行结束符字符串。
     * @returns 当前 TextWriter 的行结束符字符串。
     */
    get newLine(): string;
    /**
     * 设置由当前 TextWriter 使用的行结束符字符串。
     * @param value 当前 TextWriter 的行结束符字符串。
     */
    set newLine(value: string);
    /**
     * 当在派生类中重写时，返回用来写输出的该字符编码。
     * @returns 用来写入输出的字符编码。
     */
    abstract get encoding(): Encoding;
    /**
     * 基于所指定的构造参数，初始化 TextWriter 类的新实例。
     */
    constructor();
    /**
     * 文本写入器基类的无参构造重载分派器。
     */
    private static readonly textWriterConstructorOverload;
    /**
     * 关闭当前编写器并释放任何与该编写器关联的系统资源。
     */
    close(): void;
    /**
     * 将关闭调用转发至资源释放逻辑的重载分派器。
     */
    private static readonly textWriterCloseOverload;
    /**
     * 释放此写入器使用的所有资源。
     */
    [Symbol.dispose](): void;
    /**
     * 清理当前编写器的所有缓冲区，使所有缓冲数据写入基础设备。
     */
    flush(): void;
    /**
     * 基类默认不执行额外操作的刷新重载分派器。
     */
    private static readonly textWriterFlushOverload;
    /**
     * 异步清理当前编写器的所有缓冲区，使所有缓冲数据写入基础设备。
     * 默认委托给同步 flush 实现；派生类可重写以提供真正的异步刷新。
     * @returns 表示异步刷新操作完成的 Promise。
     */
    flushAsync(): Promise<void>;
    /**
     * 将字节数组写入该文本字符串或流。
     * @param buffer 要写入文本流中的字节数组。
     */
    write(buffer: Uint8Array): void;
    /**
     * 将字符数组写入该文本字符串或流。
     * @param buffer 要写入文本流中的字符数组。
     */
    write(buffer: Array<string>): void;
    /**
     * 将字符的子数组写入文本字符串或流。
     * @param buffer 要从中写出数据的字符数组。
     * @param index 在开始接收数据时缓存中的字符位置。
     * @param count 要写入的字符数。
     */
    write(buffer: Array<string>, index: number, count: number): void;
    /**
     * 将 Boolean 值的文本表示形式写入文本字符串或流。
     * @param value 要写入的 Boolean 值。
     */
    write(value: boolean): void;
    /**
     * 将数值的文本表示形式写入文本字符串或流。
     * @param value 要写入的数值。
     */
    write(value: number): void;
    /**
     * 将字符串写入到文本字符串或流。
     * @param value 要写入的字符串。
     */
    write(value: string): void;
    /**
     * 通过在对象上调用 toString 方法将此对象的文本表示形式写入文本字符串或流。
     * @param value 要写入的对象。
     */
    write(value: object): void;
    /**
     * 将各类值转换为文本并写入目标的重载分派器。
     */
    private static readonly textWriterWriteOverload;
    /**
     * 将行结束符的字符串写入文本字符串或流。
     */
    writeLine(): void;
    /**
     * 将后跟行结束符的字符串写入文本字符串或流。
     * @param value 要写入的字符串。
     */
    writeLine(value: string): void;
    /**
     * 将后跟行结束符的字符数组写入文本字符串或流。
     * @param buffer 从其读取数据的字符数组。
     */
    writeLine(buffer: Array<string>): void;
    /**
     * 将后跟行结束符的字符子数组写入文本字符串或流。
     * @param buffer 从其读取数据的字符数组。
     * @param index 在开始读取数据时 buffer 中的字符位置。
     * @param count 要写入的最大字符数。
     */
    writeLine(buffer: Array<string>, index: number, count: number): void;
    /**
     * 将后面带有行结束符的 Boolean 值的文本表示形式写入文本字符串或流。
     * @param value 要写入的 Boolean 值。
     */
    writeLine(value: boolean): void;
    /**
     * 将后跟行结束符的数值的文本表示形式写入文本字符串或流。
     * @param value 要写入的数值。
     */
    writeLine(value: number): void;
    /**
     * 通过在对象上调用 toString 方法将后跟行结束符的此对象的文本表示形式写入文本字符串或流。
     * @param value 要写入的对象。
     */
    writeLine(value: object): void;
    /**
     * 写入内容并追加 `newLine` 的重载分派器。
     */
    private static readonly textWriterWriteLineOverload;
    /**
     * 异步将字节数组写入该文本字符串或流。
     * 默认委托给同步 write 实现；派生类可重写以提供真正的异步写入。
     * @param buffer 要写入文本流中的字节数组。
     */
    writeAsync(buffer: Uint8Array): Promise<void>;
    /**
     * 异步将字符数组写入该文本字符串或流。
     * @param buffer 要写入文本流中的字符数组。
     */
    writeAsync(buffer: Array<string>): Promise<void>;
    /**
     * 异步将字符的子数组写入文本字符串或流。
     * @param buffer 要从中写出数据的字符数组。
     * @param index 在开始接收数据时缓存中的字符位置。
     * @param count 要写入的字符数。
     */
    writeAsync(buffer: Array<string>, index: number, count: number): Promise<void>;
    /**
     * 异步将 Boolean 值的文本表示形式写入文本字符串或流。
     * @param value 要写入的 Boolean 值。
     */
    writeAsync(value: boolean): Promise<void>;
    /**
     * 异步将数值的文本表示形式写入文本字符串或流。
     * @param value 要写入的数值。
     */
    writeAsync(value: number): Promise<void>;
    /**
     * 异步将字符串写入到文本字符串或流。
     * @param value 要写入的字符串。
     */
    writeAsync(value: string): Promise<void>;
    /**
     * 异步通过在对象上调用 toString 方法将此对象的文本表示形式写入文本字符串或流。
     * @param value 要写入的对象。
     */
    writeAsync(value: object): Promise<void>;
    /**
     * 将异步写入重载委托给同步 `write` 的分派器。
     */
    private static readonly textWriterWriteAsyncOverload;
    /**
     * 异步将行结束符的字符串写入文本字符串或流。
     * 默认委托给同步 writeLine 实现；派生类可重写以提供真正的异步写入。
     */
    writeLineAsync(): Promise<void>;
    /**
     * 异步将后跟行结束符的字符串写入文本字符串或流。
     * @param value 要写入的字符串。
     */
    writeLineAsync(value: string): Promise<void>;
    /**
     * 异步将后跟行结束符的字符数组写入文本字符串或流。
     * @param buffer 从其读取数据的字符数组。
     */
    writeLineAsync(buffer: Array<string>): Promise<void>;
    /**
     * 异步将后跟行结束符的字符子数组写入文本字符串或流。
     * @param buffer 从其读取数据的字符数组。
     * @param index 在开始读取数据时 buffer 中的字符位置。
     * @param count 要写入的最大字符数。
     */
    writeLineAsync(buffer: Array<string>, index: number, count: number): Promise<void>;
    /**
     * 异步将后面带有行结束符的 Boolean 值的文本表示形式写入文本字符串或流。
     * @param value 要写入的 Boolean 值。
     */
    writeLineAsync(value: boolean): Promise<void>;
    /**
     * 异步将后跟行结束符的数值的文本表示形式写入文本字符串或流。
     * @param value 要写入的数值。
     */
    writeLineAsync(value: number): Promise<void>;
    /**
     * 异步通过在对象上调用 toString 方法将后跟行结束符的此对象的文本表示形式写入文本字符串或流。
     * @param value 要写入的对象。
     */
    writeLineAsync(value: object): Promise<void>;
    /**
     * 将异步写入行重载委托给同步 `writeLine` 的分派器。
     */
    private static readonly textWriterWriteLineAsyncOverload;
}
/**
 * 不带任何可写入但无法从中读取的后备存储 TextWriter。
 */
declare class NullTextWriter extends TextWriter {
    /**
     * 当在派生类中重写时，返回用来写输出的该字符编码。
     * @returns 用来写入输出的字符编码。
     */
    get encoding(): Encoding;
    /**
     * 将字符数组写入该文本字符串或流。
     * @param buffer 要写入文本流中的字符数组。
     */
    write(buffer: Array<string>): void;
    /**
     * 将字符的子数组写入文本字符串或流。
     * @param buffer 要从中写出数据的字符数组。
     * @param index 在开始接收数据时缓存中的字符位置。
     * @param count 要写入的字符数。
     */
    write(buffer: Array<string>, index: number, count: number): void;
    /**
     * 将 Boolean 值的文本表示形式写入文本字符串或流。
     * @param value 要写入的 Boolean 值。
     */
    write(value: boolean): void;
    /**
     * 将数值的文本表示形式写入文本字符串或流。
     * @param value 要写入的数值。
     */
    write(value: number): void;
    /**
     * 将字符串写入到文本字符串或流。
     * @param value 要写入的字符串。
     */
    write(value: string): void;
    /**
     * 通过在对象上调用 toString 方法将此对象的文本表示形式写入文本字符串或流。
     * @param value 要写入的对象。
     */
    write(value: object): void;
    /**
     * 接收参数但不产生输出的空写入重载分派器。
     */
    private static readonly nullTextWriterWriteOverload;
    /**
     * 将行结束符的字符串写入文本字符串或流。
     */
    writeLine(): void;
    /**
     * 将后跟行结束符的字符串写入文本字符串或流。
     * @param value 要写入的字符串。
     */
    writeLine(value: string): void;
    /**
     * 将后跟行结束符的字符数组写入文本字符串或流。
     * @param buffer 从其读取数据的字符数组。
     */
    writeLine(buffer: Array<string>): void;
    /**
     * 将后跟行结束符的字符子数组写入文本字符串或流。
     * @param buffer 从其读取数据的字符数组。
     * @param index 在开始读取数据时 buffer 中的字符位置。
     * @param count 要写入的最大字符数。
     */
    writeLine(buffer: Array<string>, index: number, count: number): void;
    /**
     * 将后面带有行结束符的 Boolean 值的文本表示形式写入文本字符串或流。
     * @param value 要写入的 Boolean 值。
     */
    writeLine(value: boolean): void;
    /**
     * 将后跟行结束符的数值的文本表示形式写入文本字符串或流。
     * @param value 要写入的数值。
     */
    writeLine(value: number): void;
    /**
     * 通过在对象上调用 toString 方法将后跟行结束符的此对象的文本表示形式写入文本字符串或流。
     * @param value 要写入的对象。
     */
    writeLine(value: object): void;
    /**
     * 接收参数但不产生输出的空写入行重载分派器。
     */
    private static readonly nullTextWriterWriteLineOverload;
}
export {};
//# sourceMappingURL=text-writer.d.ts.map