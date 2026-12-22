import overload from "@jyostudio/overload";
import { setDisposeStatus, hideStaticOverloads } from "../internal/utils.js";
/**
 * 表示可读取有序字符系列的读取器。
 */
export default abstract class TextReader {
    /**
     * 指定无数据可供读取的 TextReader。
     */
    static #null: NullTextReader | null = null;
    /**
     * 提供一个无数据可供读取的 TextReader。
     * @returns 无数据可供读取的 TextReader。
     */
    static get null(): NullTextReader {
        return this.#null ??= new NullTextReader();
    }
    /**
     * 基于所指定的构造参数，初始化 TextReader 类的新实例。
     */
    public constructor();
    /**
     * 初始化文本读取器基类；直接实例化抽象类时抛出异常。
     * @param params 当前抽象基类构造重载不接受参数。
     * @throws {EvalError} 直接以 `TextReader` 为目标构造时抛出。
     */
    public constructor(...params: any) {
        if (new.target === TextReader) {
            throw new EvalError("无法创建抽象类“TextReader”的实例。");
        }
        TextReader.textReaderConstructorOverload.apply(this, params);
    }
    /**
     * 文本读取器基类的无参构造重载分派器。
     */
    private static readonly textReaderConstructorOverload = overload([],
        /**
         * 初始化文本读取器基类，无需额外状态。
         * @param this 当前文本读取器实例。
         */
        function (this: TextReader) { }).compile();
    /**
     * 关闭 TextReader 并释放与该 TextReader 关联的所有系统资源。
     */
    public close(): void;
    /**
     * 按无参重载关闭文本读取器并释放资源。
     * @param params 应为空参数列表。
     */
    public close(...params: any): any {
        return TextReader.textReaderCloseOverload.apply(this, params);
    }
    /**
     * 将关闭调用转发至资源释放逻辑的重载分派器。
     */
    private static readonly textReaderCloseOverload = overload([],
        /**
         * 释放读取器占用的资源。
         * @param this 当前文本读取器实例。
         */
        function (this: TextReader): void {
            TextReader.prototype[Symbol.dispose].apply(this);
        }).compile();
    /**
     * 释放此读取器使用的所有资源。
     */
    public [Symbol.dispose](): void {
        setDisposeStatus(this);
    }
    /**
     * 读取下一个字符，而不更改读取器状态或字符源。返回下一个可用字符，而实际上并不从读取器中读取此字符。
     * @returns 一个表示下一个要读取的字符的整数；如果没有更多可读取的字符或该读取器不支持查找，则为 -1。
     */
    public peek(): number;
    /**
     * 按无参重载查看下一个字符。
     * @param params 应为空参数列表。
     */
    public peek(...params: any): any {
        return TextReader.textReaderPeekOverload.apply(this, params);
    }
    /**
     * 基类默认返回 -1 的字符预览重载分派器。
     */
    private static readonly textReaderPeekOverload = overload([],
        /**
         * 基类不提供预读，返回 -1。
         * @param this 当前文本读取器实例。
         */
        function (this: TextReader): number {
            return -1;
        }).compile();
    /**
     * 读取文本读取器中的下一个字符并使该字符的位置前移一个字符。
     * @returns 文本读取器中的下一个字符，或为 -1（如果没有更多可用字符）。
     */
    public read(): number;
    /**
     * 从当前读取器中读取指定数目的字符并从指定索引开始将该数据写入缓冲区。
     * @param buffer 此方法返回时，包含指定的字符数组，该数组的 index 和 (index + count - 1) 之间的值由从当前源中读取的字符替换。
     * @param index 在 buffer 中开始写入的位置。
     * @param count 要读取的最大字符数。如果在将指定数量的字符读入缓冲区之前就已达读取器的末尾，则返回该方法。
     * @returns 已读取的字符数。该数会小于或等于 count，具体取决于读取器中是否有可用的数据。如果调用此方法时没有留下更多的字符供读取，则此方法返回 0（零）。
     */
    public read(buffer: string[], index: number, count: number): number;
    /**
     * 分派单字符读取或字符数组区间读取重载。
     * @param params 空参数，或 `buffer、index、count`。
     */
    public read(...params: any): any {
        return TextReader.textReaderReadOverload.apply(this, params);
    }
    /**
     * 支持单字符和字符数组批量读取的重载分派器。
     */
    private static readonly textReaderReadOverload = overload()
        .add([],
            /**
             * 基类没有字符源，默认返回 -1。
             * @param this 当前文本读取器实例。
             */
            function (this: TextReader): number {
                return -1;
            })
        .add([Array, Number, Number],
            /**
             * 逐个读取字符并写入数组，遇到末尾即停止。
             * @param this 当前文本读取器实例。
             * @param buffer 接收读取结果的字符数组。
             * @param index 目标数组中开始写入的下标。
             * @param count 请求读取的字符数。
             */
            function (this: TextReader, buffer: string[], index: number, count: number): number {
                if (index < 0) {
                    throw new RangeError("“index”不能小于 0。");
                }
                if (count < 0) {
                    throw new RangeError("“count”不能小于 0。");
                }
                if (buffer.length - index < count) {
                    throw new RangeError(`缓冲区长度减去索引小于计数。`);
                }
                let n = 0;
                do {
                    let ch = this.read();
                    if (ch === -1) {
                        break;
                    }
                    buffer[index + n++] = String.fromCharCode(ch);
                } while (n < count);
                return n;
            }).compile();
    /**
     * 读取从当前位置到文本读取器末尾的所有字符并将它们作为一个字符串返回。
     * @returns 一个包含从当前位置到文本读取器末尾的所有字符的字符串。
     */
    public readToEnd(): string;
    /**
     * 按无参重载读取当前位置至末尾的全部字符。
     * @param params 应为空参数列表。
     */
    public readToEnd(...params: any): any {
        return TextReader.textReaderReadToEndOverload.apply(this, params);
    }
    /**
     * 循环批量读取并拼接剩余字符的重载分派器。
     */
    private static readonly textReaderReadToEndOverload = overload([],
        /**
         * 分块读取剩余字符并拼接为一个字符串。
         * @param this 当前文本读取器实例。
         */
        function (this: TextReader): string {
            let sb: string[] = [];
            let chars = new Array<string>(4096);
            let len = 0;
            while ((len = this.read(chars, 0, chars.length)) !== 0) {
                sb = sb.concat(chars.slice(0, len));
            }
            return sb.join('');
        }).compile();
    /**
     * 从当前文本读取器中读取指定的最大字符数并从指定索引处开始将该数据写入缓冲区。
     * @param buffer 此方法返回时，此参数包含指定的字符数组，该数组中从 index 到 (index + count -1) 之间的值由从当前源中读取的字符替换。
     * @param index 在 buffer 中开始写入的位置。
     * @param count 要读取的最大字符数。
     * @returns 已读取的字符数。该数字将小于或等于 count，取决于是否所有的输入字符都已读取。
     */
    public readBlock(buffer: string[], index: number, count: number): number;
    /**
     * 按缓冲区读取重载持续读取，直到填满请求或到达流末尾。
     * @param params 依次为目标字符数组、写入起始索引和请求读取的字符数。
     */
    public readBlock(...params: any): any {
        return TextReader.textReaderReadBlockOverload.apply(this, params);
    }
    /**
     * 循环调用 `read` 以尽量填满字符缓冲区的重载分派器。
     */
    private static readonly textReaderReadBlockOverload = overload([Array, Number, Number],
        /**
         * 反复读取，直至填满目标区间或到达末尾。
         * @param this 当前文本读取器实例。
         * @param buffer 接收读取结果的字符数组。
         * @param index 目标数组中开始写入的下标。
         * @param count 请求读取的字符数。
         */
        function (this: TextReader, buffer: string[], index: number, count: number): number {
            let i = 0;
            let n = 0;
            do {
                n += (i = this.read(buffer, index + n, count - n));
            } while (i > 0 && n < count);
            return n;
        }).compile();
    /**
     * 异步读取文本读取器中的下一个字符并使该字符的位置前移一个字符。
     * 默认委托给同步 read 实现；派生类可重写以提供真正的异步读取。
     * @returns 包含下一个字符（或在没有更多可用字符时为 -1）的 Promise。
     */
    public readAsync(): Promise<number>;
    /**
     * 异步从当前读取器中读取指定数目的字符并从指定索引开始将该数据写入缓冲区。
     * 默认委托给同步 read 实现；派生类可重写以提供真正的异步读取。
     * @param buffer 此方法返回时，包含指定的字符数组，该数组的 index 和 (index + count - 1) 之间的值由从当前源中读取的字符替换。
     * @param index 在 buffer 中开始写入的位置。
     * @param count 要读取的最大字符数。
     * @returns 包含已读取字符数的 Promise。
     */
    public readAsync(buffer: string[], index: number, count: number): Promise<number>;
    /**
     * 分派无参单字符或带缓冲区的异步读取重载。
     * @param params 空参数，或 `buffer、index、count`。
     */
    public async readAsync(...params: any): Promise<number> {
        return TextReader.textReaderReadAsyncOverload.apply(this, params);
    }
    /**
     * 将异步读取重载委托给同步 `read` 实现的分派器。
     */
    private static readonly textReaderReadAsyncOverload = overload()
        .add([],
            /**
             * 调用同步读取方法取得下一个字符码。
             * @param this 当前文本读取器实例。
             */
            function (this: TextReader): number {
                return this.read();
            })
        .add([Array, Number, Number],
            /**
             * 校验数组区间，再调用同步批量读取方法。
             * @param this 当前文本读取器实例。
             * @param buffer 接收读取结果的字符数组。
             * @param index 目标数组中开始写入的下标。
             * @param count 请求读取的字符数。
             */
            function (this: TextReader, buffer: string[], index: number, count: number): number {
                if (index < 0) {
                    throw new RangeError("“index”不能小于 0。");
                }
                if (count < 0) {
                    throw new RangeError("“count”不能小于 0。");
                }
                if (buffer.length - index < count) {
                    throw new RangeError("缓冲区长度减去索引小于计数。");
                }
                return this.read(buffer, index, count);
            }).compile();
    /**
     * 异步从文本读取器中读取一行字符并将数据作为字符串返回。
     * 默认委托给同步 readLine 实现；派生类可重写以提供真正的异步读取。
     * @returns 包含读取器中的下一行或 null（如果已读取所有字符）的 Promise。
     */
    public readLineAsync(): Promise<string | null>;
    /**
     * 异步读取下一行；默认委托给同步 `readLine`。
     * @param params 应为空参数列表。
     * @throws {TypeError} 传入参数时抛出。
     */
    public async readLineAsync(...params: any): Promise<string | null> {
        if (params.length > 0) {
            throw new TypeError("readLineAsync 不接受参数。");
        }
        return this.readLine();
    }
    /**
     * 异步读取从当前位置到文本读取器末尾的所有字符并将它们作为一个字符串返回。
     * 默认委托给同步 readToEnd 实现；派生类可重写以提供真正的异步读取。
     * @returns 包含从当前位置到文本读取器末尾的所有字符的 Promise。
     */
    public readToEndAsync(): Promise<string>;
    /**
     * 异步读取剩余全部文本；默认委托给同步 `readToEnd`。
     * @param params 应为空参数列表。
     * @throws {TypeError} 传入参数时抛出。
     */
    public async readToEndAsync(...params: any): Promise<string> {
        if (params.length > 0) {
            throw new TypeError("readToEndAsync 不接受参数。");
        }
        return this.readToEnd();
    }
    /**
     * 从文本读取器中读取一行字符并将数据作为字符串返回。
     * @returns 读取器中的下一行，或 null（如果已读取所有字符）。
     */
    public readLine(): string | null;
    /**
     * 按无参重载读取下一行文本。
     * @param params 应为空参数列表。
     */
    public readLine(...params: any): any {
        return TextReader.textReaderReadLineOverload.apply(this, params);
    }
    /**
     * 逐字符读取并在 CR、LF、CRLF 处结束一行的重载分派器。
     */
    private static readonly textReaderReadLineOverload = overload([],
        /**
         * 读取一行文本，识别并略过行尾的 CR、LF 或 CRLF。
         * @param this 当前文本读取器实例。
         */
        function (this: TextReader): string | null {
            let sb: string[] = [];
            while (true) {
                let ch = this.read();
                if (ch === -1) {
                    if (sb.length === 0) {
                        return null;
                    }
                    break;
                }
                if (ch === "\r".charCodeAt(0) || ch === "\n".charCodeAt(0)) {
                    if (ch === "\r".charCodeAt(0) && this.peek() === "\n".charCodeAt(0)) {
                        this.read();
                    }
                    return sb.join("");
                }
                sb.push(String.fromCharCode(ch));
            }
            return sb.join("");
        }).compile();
}
/**
 * 无数据可供读取的 TextReader。
 */
class NullTextReader extends TextReader {
    /**
     * 关闭 NullTextReader 并释放与该读取器关联的所有系统资源。
     */
    public close(): void;
    /**
     * 按无参重载关闭空文本读取器。
     * @param params 应为空参数列表。
     */
    public close(...params: any): any {
        return NullTextReader.nullTextReaderCloseOverload.apply(this, params);
    }
    /**
     * 将空读取器关闭调用转发至基类释放逻辑的重载分派器。
     */
    private static readonly nullTextReaderCloseOverload = overload([],
        /**
         * 释放读取器占用的资源。
         * @param this 当前空文本读取器实例。
         */
        function (this: NullTextReader): void {
            TextReader.prototype.close.apply(this);
        }).compile();
    /**
     * 读取文本读取器中的下一个字符并使该字符的位置前移一个字符。
     * @returns 文本读取器中的下一个字符，或为 -1（如果没有更多可用字符）。
     */
    public read(): number;
    /**
     * 从当前读取器中读取指定数目的字符并从指定索引开始将该数据写入缓冲区。
     * @param buffer 此方法返回时，包含指定的字符数组，该数组的 index 和 (index + count - 1) 之间的值由从当前源中读取的字符替换。
     * @param index 在 buffer 中开始写入的位置。
     * @param count 要读取的最大字符数。
     * @returns 已读取的字符数。
     */
    public read(buffer: string[], index: number, count: number): number;
    /**
     * 分派始终返回流结束标志的空读取重载。
     * @param params 空参数，或 `buffer、index、count`。
     */
    public read(...params: any): any {
        return NullTextReader.nullTextReaderReadOverload.apply(this, params);
    }
    /**
     * 始终返回 -1 或 0 的空读取重载分派器。
     */
    private static readonly nullTextReaderReadOverload = overload()
        .add([],
            /**
             * 空读取器始终返回 -1。
             * @param this 当前空文本读取器实例。
             */
            function (this: NullTextReader): number {
                return -1;
            })
        .add([Array, Number, Number],
            /**
             * 不修改字符数组，返回读取字符数 0。
             * @param this 当前空文本读取器实例。
             * @param buffer 接收读取结果的字符数组。
             * @param index 目标数组中开始写入的下标。
             * @param count 请求读取的字符数。
             */
            function (this: NullTextReader, buffer: string[], index: number, count: number): number {
                return 0;
            }).compile();
    /**
     * 从文本读取器中读取一行字符并将数据作为字符串返回。
     * @returns 空字符串。
     */
    public readLine(): string | null;
    /**
     * 按无参重载读取空文本读取器的下一行。
     * @param params 应为空参数列表。
     */
    public readLine(...params: any): any {
        return NullTextReader.nullTextReaderReadLineOverload.apply(this, params);
    }
    /**
     * 始终返回空字符串的空读取行重载分派器。
     */
    private static readonly nullTextReaderReadLineOverload = overload([],
        /**
         * 空读取器直接返回空字符串。
         * @param this 当前空文本读取器实例。
         */
        function (this: NullTextReader): string {
            return "";
        }).compile();
}
hideStaticOverloads(TextReader);
hideStaticOverloads(NullTextReader);
