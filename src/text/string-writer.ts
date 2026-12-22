import overload from "@jyostudio/overload";
import Encoding from "@jyostudio/text/dist/encoding.js";
import StringBuilder from "@jyostudio/text/dist/string-builder.js";
import "@jyostudio/text/dist/unicode-encoding.js";
import { setDisposeStatus, hideStaticOverloads } from "../internal/utils.js";
import TextWriter from "./text-writer.js";
/**
 * 实现 TextWriter 用于将字符写入到字符串中。
 */
export default class StringWriter extends TextWriter {
    /**
     * 字符编码。
     */
    #encoding: Encoding | null = null;
    /**
     * 字符串构建器。
     */
    #stringBuilder: StringBuilder | null = null;
    /**
     * 当在派生类中重写时，返回用来写输出的该字符编码。
     * @returns 用来写入输出的字符编码。
     */
    public get encoding(): Encoding {
        return this.#encoding!;
    }
    /**
     * 初始化 StringWriter 类的新实例，使用默认的 StringBuilder。
     */
    public constructor();
    /**
     * 使用指定的 StringBuilder 初始化 StringWriter 类的新实例。
     * @param sb 要写入的 StringBuilder。
     */
    public constructor(sb: StringBuilder);
    /**
     * 按运行时参数分派无参构造或指定 StringBuilder 的构造重载。
     * @param params 空参数，或一个 `StringBuilder` 实例。
     */
    public constructor(...params: any) {
        super();
        StringWriter.stringWriterConstructorOverload.apply(this, params);
    }
    /**
     * 创建默认或指定字符串构建器的构造重载分派器。
     */
    private static readonly stringWriterConstructorOverload = overload()
        .add([],
            /**
             * 创建默认的字符串构建器。
             * @param this 当前字符串写入器实例。
             */
            function (this: StringWriter) {
                StringWriter.stringWriterConstructorOverload.call(this, new StringBuilder());
            })
        .add([StringBuilder],
            /**
             * 绑定传入的字符串构建器并使用 Unicode 编码。
             * @param this 当前字符串写入器实例。
             * @param sb 接收追加文本的字符串构建器。
             */
            function (this: StringWriter, sb: StringBuilder) {
                this.#stringBuilder = sb;
                this.#encoding = Encoding.unicode;
            })
        .compile();
    /**
     * 关闭当前 StringWriter 并释放任何与该 StringWriter 关联的系统资源。
     */
    public override close(): void;
    /**
     * 按无参重载关闭字符串写入器并释放内部引用。
     * @param params 应为空参数列表。
     */
    public override close(...params: any): any {
        return StringWriter.stringWriterCloseOverload.apply(this, params);
    }
    /**
     * 将关闭调用转发至资源释放逻辑的重载分派器。
     */
    private static readonly stringWriterCloseOverload = overload([],
        /**
         * 释放写入器持有的资源。
         * @param this 当前字符串写入器实例。
         */
        function (this: StringWriter): void {
            StringWriter.prototype[Symbol.dispose].apply(this);
        }).compile();
    /**
     * 释放此字符串写入器使用的所有资源。
     */
    public override [Symbol.dispose](): void {
        this.#encoding = null;
        this.#stringBuilder = null;
        setDisposeStatus(this);
    }
    /**
     * 返回此 StringWriter 写入的基础 StringBuilder。
     * @returns 基础 StringBuilder。
     */
    public getStringBuilder(): StringBuilder;
    /**
     * 按无参重载返回写入器底层的 StringBuilder。
     * @param params 应为空参数列表。
     */
    public getStringBuilder(...params: any): any {
        return StringWriter.stringWriterGetStringBuilderOverload.apply(this, params);
    }
    /**
     * 无参获取底层 StringBuilder 的重载分派器。
     */
    private static readonly stringWriterGetStringBuilderOverload = overload([],
        /**
         * 返回接收写入内容的底层字符串构建器。
         * @param this 当前字符串写入器实例。
         */
        function (this: StringWriter): StringBuilder {
            return this.#stringBuilder!;
        }).compile();
    /**
     * 返回包含到此为止写入当前 StringWriter 的字符的字符串。
     * @returns 包含到此为止写入当前 StringWriter 的字符的字符串。
     */
    public override toString(): string;
    /**
     * 按无参重载返回截至当前写入内容的字符串。
     * @param params 应为空参数列表。
     */
    public override toString(...params: any): any {
        return StringWriter.stringWriterToStringOverload.apply(this, params);
    }
    /**
     * 无参获取当前累计写入文本的重载分派器。
     */
    private static readonly stringWriterToStringOverload = overload([],
        /**
         * 将构建器中累计的内容转换为字符串。
         * @param this 当前字符串写入器实例。
         */
        function (this: StringWriter): string {
            return this.#stringBuilder!.toString();
        }).compile();
    /**
     * 将每个字节按字符码转换成一个字符，再追加到字符串构建器中。
     * @param buffer 提供字符码的字节数组，不按多字节编码解码。
     */
    public override write(buffer: Uint8Array): void;
    /**
     * 将字符串数组写入当前 StringWriter。
     * @param buffer 要写入的字符数组。
     */
    public override write(buffer: Array<string>): void;
    /**
     * 将字符串或字符数组写入当前 StringWriter。
     * @param value 要写入的字符串。
     */
    public override write(value: string): void;
    /**
     * 将字符数组的一部分写入当前 StringWriter。
     * @param buffer 包含要写入的字符的字符数组。
     * @param index 要开始写入的缓冲区中的起始索引。
     * @param count 要写入的字符数。
     */
    public override write(buffer: Array<string>, index: number, count: number): void;
    /**
     * 将布尔值写入当前 StringWriter。
     * @param value 要写入的布尔值。
     */
    public override write(value: boolean): void;
    /**
     * 将数字写入当前 StringWriter。
     * @param value 要写入的数字。
     */
    public override write(value: number): void;
    /**
     * 将对象写入当前 StringWriter。
     * @param value 要写入的对象。
     */
    public override write(value: object): void;
    /**
     * 按参数类型分派字符串、字符数组、字节数组及基类类型的写入重载。
     * @param params 要写入的值及可选区间参数。
     */
    public override write(...params: any): any {
        return StringWriter.stringWriterWriteOverload.apply(this, params);
    }
    /**
     * 将字符串和字符数组区间追加到底层 StringBuilder 的重载分派器。
     */
    private static readonly stringWriterWriteOverload = overload()
        .add([String],
            /**
             * 写入字符串。
             * @param this 当前字符串写入器实例。
             * @param value 待写入的字符串。
             */
            function (this: StringWriter, value: string): void {
                this.#stringBuilder!.append(value);
            })
        .add([Array, Number, Number],
            /**
             * 写入指定数组区间。
             * @param this 当前字符串写入器实例。
             * @param buffer 提供待写内容的字符数组。
             * @param index 从源数据开始读取的下标。
             * @param count 要写入的字符数。
             */
            function (this: StringWriter, buffer: Array<string>, index: number, count: number): void {
                if (index < 0) {
                    throw new RangeError("“index”不能小于 0。");
                }
                if (count < 0) {
                    throw new RangeError("“count”不能小于 0。");
                }
                if (buffer.length - index < count) {
                    throw new RangeError("缓冲区长度减去索引小于计数。");
                }
                this.#stringBuilder!.append(buffer, index, count);
            })
        .any(
            /**
             * 将未匹配的调用转交给基类的 write 方法。
             * @param this 当前字符串写入器实例。
             * @param args 原样转发给基类的实参列表。
             */
            function (this: any, ...args: any[]) { return (TextWriter.prototype.write as Function).apply(this, args); }).compile();
}
hideStaticOverloads(StringWriter);
