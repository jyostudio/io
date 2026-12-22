import overload from "@jyostudio/overload";
import { setDisposeStatus, hideStaticOverloads } from "../internal/utils.js";
import TextReader from "./text-reader.js";
/**
 * 实现从字符串读取的 TextReader。
 */
export default class StringReader extends TextReader {
    /**
     * 要读取的字符串。
     */
    #string: string = "";
    /**
     * 当前位置。
     */
    #position: number = 0;
    /**
     * 字符串长度。
     */
    #length: number = 0;
    /**
     * 基于指定的字符串初始化 StringReader 类的新实例。
     * @param s StringReader 应从其中进行初始化的字符串。
     */
    public constructor(s: string);
    /**
     * 基于运行时参数分派到对应构造重载，创建字符串读取器。
     * @param params 首个参数应为要读取的字符串。
     */
    public constructor(...params: any) {
        super();
        StringReader.stringReaderConstructorOverload.apply(this, params);
    }
    /**
     * 校验并保存待读取字符串的构造重载分派器。
     */
    private static readonly stringReaderConstructorOverload = overload([String],
        /**
         * 保存源字符串及其长度。
         * @param this 当前字符串读取器实例。
         * @param s 作为读取源的字符串。
         */
        function (this: StringReader, s: string) {
            this.#string = s;
            this.#length = s.length;
        }).compile();
    /**
     * 关闭 StringReader 并释放与该 StringReader 关联的所有系统资源。
     */
    public override close(): void;
    /**
     * 按无参重载关闭字符串读取器并释放内部引用。
     * @param params 应为空参数列表。
     */
    public override close(...params: any): any {
        return StringReader.stringReaderCloseOverload.apply(this, params);
    }
    /**
     * 将关闭调用转发至资源释放逻辑的重载分派器。
     */
    private static readonly stringReaderCloseOverload = overload([],
        /**
         * 释放读取器占用的资源。
         * @param this 当前字符串读取器实例。
         */
        function (this: StringReader): void {
            StringReader.prototype[Symbol.dispose].apply(this);
        }).compile();
    /**
     * 释放此字符串读取器使用的所有资源。
     */
    public override [Symbol.dispose](): void {
        this.#string = "";
        this.#position = 0;
        this.#length = 0;
        setDisposeStatus(this);
    }
    /**
     * 读取下一个字符，而不更改读取器状态或字符源。返回下一个可用字符，而实际上并不从读取器中读取此字符。
     * @returns 一个表示下一个要读取的字符的整数；如果没有更多可读取的字符或该读取器不支持查找，则为 -1。
     */
    public override peek(): number;
    /**
     * 按无参重载查看下一个字符；其他参数形式交由基类重载处理。
     * @param params 应为空参数列表。
     */
    public override peek(...params: any): any {
        return StringReader.stringReaderPeekOverload.apply(this, params);
    }
    /**
     * 返回当前字符码且不推进位置的预览重载分派器。
     */
    private static readonly stringReaderPeekOverload = overload([],
        /**
         * 查看当前位置的字符码，不推进游标。
         * @param this 当前字符串读取器实例。
         */
        function (this: StringReader): number {
            if (this.#position === this.#length) {
                return -1;
            }
            return this.#string.charCodeAt(this.#position);
        }).any(
            /**
             * 将未匹配的调用转交给基类的 peek 方法。
             * @param this 当前字符串读取器实例。
             * @param args 原样转发给基类的实参列表。
             */
            function (this: any, ...args: any[]) { return (TextReader.prototype.peek as Function).apply(this, args); }).compile();
    /**
     * 读取文本读取器中的下一个字符并使该字符的位置前移一个字符。
     * @returns 文本读取器中的下一个字符，或为 -1（如果没有更多可用字符）。
     */
    public override read(): number;
    /**
     * 从当前读取器中读取指定数目的字符并从指定索引开始将该数据写入缓冲区。
     * @param buffer 此方法返回时，包含指定的字符数组，该数组的 index 和 (index + count - 1) 之间的值由从当前源中读取的字符替换。
     * @param index 在 buffer 中开始写入的位置。
     * @param count 要读取的最大字符数。如果在将指定数量的字符读入缓冲区之前就已达读取器的末尾，则返回该方法。
     * @returns 已读取的字符数。该数会小于或等于 count，具体取决于读取器中是否有可用的数据。如果调用此方法时没有留下更多的字符供读取，则此方法返回 0（零）。
     */
    public override read(buffer: string[], index: number, count: number): number;
    /**
     * 分派无参单字符读取或带缓冲区的批量读取重载。
     * @param params 空参数，或 `buffer、index、count`。
     */
    public override read(...params: any): any {
        return StringReader.stringReaderReadOverload.apply(this, params);
    }
    /**
     * 支持单字符读取与字符数组区间读取的重载分派器。
     */
    private static readonly stringReaderReadOverload = overload()
        .add([],
            /**
             * 读取当前字符码并推进游标，末尾返回 -1。
             * @param this 当前字符串读取器实例。
             */
            function (this: StringReader): number {
                if (this.#position === this.#length) {
                    return -1;
                }
                return this.#string.charCodeAt(this.#position++);
            })
        .add([Array, Number, Number],
            /**
             * 复制剩余字符串中的可用字符并推进游标。
             * @param this 当前字符串读取器实例。
             * @param buffer 接收读取结果的字符数组。
             * @param index 目标数组中开始写入的下标。
             * @param count 请求读取的字符数。
             */
            function (this: StringReader, buffer: string[], index: number, count: number): number {
                if (index < 0) {
                    throw new RangeError("“index”不能小于 0。");
                }
                if (count < 0) {
                    throw new RangeError("“count”不能小于 0。");
                }
                if (buffer.length - index < count) {
                    throw new RangeError("缓冲区长度减去索引小于计数。");
                }
                let n = this.#length - this.#position;
                if (n > 0) {
                    if (n > count) {
                        n = count;
                    }
                    for (let i = 0; i < n; i++) {
                        buffer[index + i] = this.#string.charAt(this.#position + i);
                    }
                    this.#position += n;
                }
                return n;
            })
        .any(
            /**
             * 将未匹配的调用转交给基类的 read 方法。
             * @param this 当前字符串读取器实例。
             * @param args 原样转发给基类的实参列表。
             */
            function (this: any, ...args: any[]) { return (TextReader.prototype.read as Function).apply(this, args); }).compile();
    /**
     * 读取从当前位置到文本读取器末尾的所有字符并将它们作为一个字符串返回。
     * @returns 一个包含从当前位置到文本读取器末尾的所有字符的字符串。
     */
    public override readToEnd(): string;
    /**
     * 按无参重载读取当前位置至末尾的全部文本。
     * @param params 应为空参数列表。
     */
    public override readToEnd(...params: any): any {
        return StringReader.stringReaderReadToEndOverload.apply(this, params);
    }
    /**
     * 截取剩余字符串并推进到末尾的重载分派器。
     */
    private static readonly stringReaderReadToEndOverload = overload([],
        /**
         * 截取剩余字符串并将游标移到末尾。
         * @param this 当前字符串读取器实例。
         */
        function (this: StringReader): string {
            let result = "";
            if (this.#position === 0) {
                result = this.#string;
            }
            else {
                result = this.#string.substring(this.#position, this.#length);
            }
            this.#position = this.#length;
            return result;
        }).any(
            /**
             * 将未匹配的调用转交给基类的 readToEnd 方法。
             * @param this 当前字符串读取器实例。
             * @param args 原样转发给基类的实参列表。
             */
            function (this: any, ...args: any[]) { return (TextReader.prototype.readToEnd as Function).apply(this, args); }).compile();
    /**
     * 从文本读取器中读取一行字符并将数据作为字符串返回。
     * @returns 读取器中的下一行，或 null（如果已读取所有字符）。
     */
    public override readLine(): string | null;
    /**
     * 按无参重载读取下一行并自动识别 CR、LF、CRLF 行结束符。
     * @param params 应为空参数列表。
     */
    public override readLine(...params: any): any {
        return StringReader.stringReaderReadLineOverload.apply(this, params);
    }
    /**
     * 在底层字符串中定位行结束符并返回该行内容的重载分派器。
     */
    private static readonly stringReaderReadLineOverload = overload([],
        /**
         * 读取一行文本，识别并略过行尾的 CR、LF 或 CRLF。
         * @param this 当前字符串读取器实例。
         */
        function (this: StringReader): string | null {
            const str = this.#string;
            let i = this.#position;
            const length = this.#length;
            while (i < length) {
                const ch = str.charCodeAt(i);
                if (ch === "\r".charCodeAt(0) || ch === "\n".charCodeAt(0)) {
                    const result = str.substring(this.#position, i);
                    this.#position = i + 1;
                    if (ch === "\r".charCodeAt(0) && this.#position < length && str.charCodeAt(this.#position) === "\n".charCodeAt(0)) {
                        this.#position++;
                    }
                    return result;
                }
                i++;
            }
            if (i > this.#position) {
                const result = str.substring(this.#position, i);
                this.#position = i;
                return result;
            }
            return null;
        }).any(
            /**
             * 将未匹配的调用转交给基类的 readLine 方法。
             * @param this 当前字符串读取器实例。
             * @param args 原样转发给基类的实参列表。
             */
            function (this: any, ...args: any[]) { return (TextReader.prototype.readLine as Function).apply(this, args); }).compile();
}
hideStaticOverloads(StringReader);
