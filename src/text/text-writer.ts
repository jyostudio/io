import overload from "@jyostudio/overload";
import { checkSetterType } from "@jyostudio/overload/decorator";
import Encoding from "@jyostudio/text/dist/encoding.js";
import { setDisposeStatus, hideStaticOverloads } from "../internal/utils.js";
/**
 * 表示可以编写一个有序字符系列的编写器。
 */
export default abstract class TextWriter {
    /**
     * 指定无后备存储的 TextWriter。
     */
    static #null: NullTextWriter | null = null;
    /**
     * 提供 TextWriter，它不带任何可写入但无法从中读取的后备存储。
     * @returns 无后备存储的 TextWriter。
     */
    static get null(): NullTextWriter {
        return this.#null ??= new NullTextWriter();
    }
    /**
     * 初始换行符
     */
    #initialNewLine = "\r\n";
    /**
     * 核心换行符字符数组
     */
    #coreNewLine: string[] = ["\r", "\n"];
    /**
     * 获取由当前 TextWriter 使用的行结束符字符串。
     * @returns 当前 TextWriter 的行结束符字符串。
     */
    public get newLine(): string {
        return this.#coreNewLine.join("");
    }
    /**
     * 设置由当前 TextWriter 使用的行结束符字符串。
     * @param value 当前 TextWriter 的行结束符字符串。
     */
    @checkSetterType(String)
    public set newLine(value: string) {
        this.#coreNewLine = value.split("");
    }
    /**
     * 当在派生类中重写时，返回用来写输出的该字符编码。
     * @returns 用来写入输出的字符编码。
     */
    public abstract get encoding(): Encoding;
    /**
     * 基于所指定的构造参数，初始化 TextWriter 类的新实例。
     */
    public constructor();
    /**
     * 初始化文本写入器基类；直接实例化抽象类时抛出异常。
     * @param params 当前抽象基类构造重载不接受参数。
     * @throws {EvalError} 直接以 `TextWriter` 为目标构造时抛出。
     */
    public constructor(...params: any) {
        if (new.target === TextWriter) {
            throw new EvalError("无法创建抽象类“TextWriter”的实例。");
        }
        TextWriter.textWriterConstructorOverload.apply(this, params);
    }
    /**
     * 文本写入器基类的无参构造重载分派器。
     */
    private static readonly textWriterConstructorOverload = overload([],
        /**
         * 初始化文本写入器基类，无需额外状态。
         * @param this 当前文本写入器实例。
         */
        function (this: TextWriter) { }).compile();
    /**
     * 关闭当前编写器并释放任何与该编写器关联的系统资源。
     */
    public close(): void;
    /**
     * 按无参重载关闭文本写入器并释放资源。
     * @param params 应为空参数列表。
     */
    public close(...params: any): any {
        return TextWriter.textWriterCloseOverload.apply(this, params);
    }
    /**
     * 将关闭调用转发至资源释放逻辑的重载分派器。
     */
    private static readonly textWriterCloseOverload = overload([],
        /**
         * 释放写入器持有的资源。
         * @param this 当前文本写入器实例。
         */
        function (this: TextWriter): void {
            TextWriter.prototype[Symbol.dispose].apply(this);
        }).compile();
    /**
     * 释放此写入器使用的所有资源。
     */
    public [Symbol.dispose](): void {
        setDisposeStatus(this);
    }
    /**
     * 清理当前编写器的所有缓冲区，使所有缓冲数据写入基础设备。
     */
    public flush(): void;
    /**
     * 按无参重载刷新写入器缓冲区。
     * @param params 应为空参数列表。
     */
    public flush(...params: any): any {
        return TextWriter.textWriterFlushOverload.apply(this, params);
    }
    /**
     * 基类默认不执行额外操作的刷新重载分派器。
     */
    private static readonly textWriterFlushOverload = overload([],
        /**
         * 基类不维护写入缓冲区，无需额外刷新。
         * @param this 当前文本写入器实例。
         */
        function (this: TextWriter): void { }).compile();
    /**
     * 异步清理当前编写器的所有缓冲区，使所有缓冲数据写入基础设备。
     * 默认委托给同步 flush 实现；派生类可重写以提供真正的异步刷新。
     * @returns 表示异步刷新操作完成的 Promise。
     */
    public flushAsync(): Promise<void> {
        try {
            this.flush();
            return Promise.resolve();
        }
        catch (error) {
            return Promise.reject(error);
        }
    }
    /**
     * 将字节数组写入该文本字符串或流。
     * @param buffer 要写入文本流中的字节数组。
     */
    public write(buffer: Uint8Array): void;
    /**
     * 将字符数组写入该文本字符串或流。
     * @param buffer 要写入文本流中的字符数组。
     */
    public write(buffer: Array<string>): void;
    /**
     * 将字符的子数组写入文本字符串或流。
     * @param buffer 要从中写出数据的字符数组。
     * @param index 在开始接收数据时缓存中的字符位置。
     * @param count 要写入的字符数。
     */
    public write(buffer: Array<string>, index: number, count: number): void;
    /**
     * 将 Boolean 值的文本表示形式写入文本字符串或流。
     * @param value 要写入的 Boolean 值。
     */
    public write(value: boolean): void;
    /**
     * 将数值的文本表示形式写入文本字符串或流。
     * @param value 要写入的数值。
     */
    public write(value: number): void;
    /**
     * 将字符串写入到文本字符串或流。
     * @param value 要写入的字符串。
     */
    public write(value: string): void;
    /**
     * 通过在对象上调用 toString 方法将此对象的文本表示形式写入文本字符串或流。
     * @param value 要写入的对象。
     */
    public write(value: object): void;
    /**
     * 按参数类型分派字符串、字符、字节、布尔、数值和对象的写入重载。
     * @param params 要写入的值及可选区间参数。
     */
    public write(...params: any): any {
        return TextWriter.textWriterWriteOverload.apply(this, params);
    }
    /**
     * 将各类值转换为文本并写入目标的重载分派器。
     */
    private static readonly textWriterWriteOverload = overload()
        .add([Uint8Array],
            /**
             * 写入字节数组对应的字符。
             * @param this 当前文本写入器实例。
             * @param buffer 提供待写内容的字节数组。
             */
            function (this: TextWriter, buffer: Uint8Array): void {
                // 将字节数组转换为字符数组
                const chars = Array.from(buffer,
                    /** 将单个字节映射为同码值的字符。 @param byte 输入字节值。 */
                    byte => String.fromCharCode(byte));
                this.write(chars, 0, chars.length);
            })
        .add([Array],
            /**
             * 写入字符数组。
             * @param this 当前文本写入器实例。
             * @param buffer 提供待写内容的字符数组。
             */
            function (this: TextWriter, buffer: Array<string>): void {
                this.write(buffer, 0, buffer.length);
            })
        .add([[Uint8Array, Array], Number, Number],
            /**
             * 写入指定数组区间。
             * @param this 当前文本写入器实例。
             * @param buffer 提供待写内容的字节数组或字符数组。
             * @param index 从源数据开始读取的下标。
             * @param count 要写入的元素数。
             */
            function (this: TextWriter, buffer: Uint8Array | Array<string>, index: number, count: number): void {
                if (index < 0) {
                    throw new RangeError("“index”不能小于 0。");
                }
                if (count < 0) {
                    throw new RangeError("“count”不能小于 0。");
                }
                if (buffer.length - index < count) {
                    throw new RangeError("缓冲区长度减去索引小于计数。");
                }
                if (buffer instanceof Uint8Array) {
                    for (let i = 0; i < count; i++) {
                        this.write(String.fromCharCode(buffer[index + i]));
                    }
                }
                else {
                    for (let i = 0; i < count; i++) {
                        this.write(buffer[index + i]);
                    }
                }
            })
        .add([Boolean],
            /**
             * 写入布尔值的文本表示。
             * @param this 当前文本写入器实例。
             * @param value 待写入的布尔值。
             */
            function (this: TextWriter, value: boolean): void {
                this.write(value ? "True" : "False");
            })
        .add([Number],
            /**
             * 写入数值的文本表示。
             * @param this 当前文本写入器实例。
             * @param value 待写入的数值。
             */
            function (this: TextWriter, value: number): void {
                this.write(value.toString());
            })
        .add([String],
            /**
             * 写入字符串。
             * @param this 当前文本写入器实例。
             * @param value 待写入的字符串。
             */
            function (this: TextWriter, value: string): void {
                const chars = value.split("");
                this.write(chars, 0, chars.length);
            })
        .add([Object],
            /**
             * 写入对象的文本表示。
             * @param this 当前文本写入器实例。
             * @param value 待写入的对象，可为 null。
             */
            function (this: TextWriter, value: {} | null): void {
                this.write(value?.toString() ?? "");
            }).compile();
    /**
     * 将行结束符的字符串写入文本字符串或流。
     */
    public writeLine(): void;
    /**
     * 将后跟行结束符的字符串写入文本字符串或流。
     * @param value 要写入的字符串。
     */
    public writeLine(value: string): void;
    /**
     * 将后跟行结束符的字符数组写入文本字符串或流。
     * @param buffer 从其读取数据的字符数组。
     */
    public writeLine(buffer: Array<string>): void;
    /**
     * 将后跟行结束符的字符子数组写入文本字符串或流。
     * @param buffer 从其读取数据的字符数组。
     * @param index 在开始读取数据时 buffer 中的字符位置。
     * @param count 要写入的最大字符数。
     */
    public writeLine(buffer: Array<string>, index: number, count: number): void;
    /**
     * 将后面带有行结束符的 Boolean 值的文本表示形式写入文本字符串或流。
     * @param value 要写入的 Boolean 值。
     */
    public writeLine(value: boolean): void;
    /**
     * 将后跟行结束符的数值的文本表示形式写入文本字符串或流。
     * @param value 要写入的数值。
     */
    public writeLine(value: number): void;
    /**
     * 通过在对象上调用 toString 方法将后跟行结束符的此对象的文本表示形式写入文本字符串或流。
     * @param value 要写入的对象。
     */
    public writeLine(value: object): void;
    /**
     * 分派写入内容后追加当前行结束符的各类重载。
     * @param params 可选的单个值、字符数组或区间参数。
     */
    public writeLine(...params: any): any {
        return TextWriter.textWriterWriteLineOverload.apply(this, params);
    }
    /**
     * 写入内容并追加 `newLine` 的重载分派器。
     */
    private static readonly textWriterWriteLineOverload = overload()
        .add([],
            /**
             * 写入当前行结束符。
             * @param this 当前文本写入器实例。
             */
            function (this: TextWriter): void {
                for (const char of this.#coreNewLine) {
                    this.write(char);
                }
            })
        .add([String],
            /**
             * 写入字符串并追加行结束符。
             * @param this 当前文本写入器实例。
             * @param value 待写入的字符串。
             */
            function (this: TextWriter, value: string): void {
                const coreNewLine = this.#coreNewLine;
                const vLen = value.length;
                const nlLen = coreNewLine.length;
                const chars = value.split("");
                if (nlLen === 2) {
                    chars[vLen] = coreNewLine[0];
                    chars[vLen + 1] = coreNewLine[1];
                }
                else if (nlLen === 1) {
                    chars[vLen] = coreNewLine[0];
                }
                else {
                    for (let i = 0; i < nlLen; i++) {
                        chars[vLen + i] = coreNewLine[i];
                    }
                }
                this.write(chars, 0, vLen + nlLen);
            })
        .add([Array],
            /**
             * 写入字符数组并追加行结束符。
             * @param this 当前文本写入器实例。
             * @param buffer 提供待写内容的字符数组。
             */
            function (this: TextWriter, buffer: Array<string>): void {
                this.write(buffer);
                this.writeLine();
            })
        .add([Array<string>, Number, Number],
            /**
             * 写入指定数组区间并追加行结束符。
             * @param this 当前文本写入器实例。
             * @param buffer 提供待写内容的字符数组。
             * @param index 从源数据开始读取的下标。
             * @param count 要写入的字符数。
             */
            function (this: TextWriter, buffer: Array<string>, index: number, count: number): void {
                this.write(buffer, index, count);
                this.writeLine();
            })
        .add([Boolean],
            /**
             * 写入布尔值的文本表示并追加行结束符。
             * @param this 当前文本写入器实例。
             * @param value 待写入的布尔值。
             */
            function (this: TextWriter, value: boolean): void {
                this.write(value);
                this.writeLine();
            })
        .add([Number],
            /**
             * 写入数值的文本表示并追加行结束符。
             * @param this 当前文本写入器实例。
             * @param value 待写入的数值。
             */
            function (this: TextWriter, value: number): void {
                this.write(value);
                this.writeLine();
            })
        .add([Object],
            /**
             * 写入对象的文本表示并追加行结束符。
             * @param this 当前文本写入器实例。
             * @param value 待写入的对象，可为 null。
             */
            function (this: TextWriter, value: {} | null): void {
                this.write(value as object);
                this.writeLine();
            }).compile();
    /**
     * 异步将字节数组写入该文本字符串或流。
     * 默认委托给同步 write 实现；派生类可重写以提供真正的异步写入。
     * @param buffer 要写入文本流中的字节数组。
     */
    public writeAsync(buffer: Uint8Array): Promise<void>;
    /**
     * 异步将字符数组写入该文本字符串或流。
     * @param buffer 要写入文本流中的字符数组。
     */
    public writeAsync(buffer: Array<string>): Promise<void>;
    /**
     * 异步将字符的子数组写入文本字符串或流。
     * @param buffer 要从中写出数据的字符数组。
     * @param index 在开始接收数据时缓存中的字符位置。
     * @param count 要写入的字符数。
     */
    public writeAsync(buffer: Array<string>, index: number, count: number): Promise<void>;
    /**
     * 异步将 Boolean 值的文本表示形式写入文本字符串或流。
     * @param value 要写入的 Boolean 值。
     */
    public writeAsync(value: boolean): Promise<void>;
    /**
     * 异步将数值的文本表示形式写入文本字符串或流。
     * @param value 要写入的数值。
     */
    public writeAsync(value: number): Promise<void>;
    /**
     * 异步将字符串写入到文本字符串或流。
     * @param value 要写入的字符串。
     */
    public writeAsync(value: string): Promise<void>;
    /**
     * 异步通过在对象上调用 toString 方法将此对象的文本表示形式写入文本字符串或流。
     * @param value 要写入的对象。
     */
    public writeAsync(value: object): Promise<void>;
    /**
     * 异步写入；基类按参数类型将调用委托给同步 `write`。
     * @param params 要写入的值及可选区间参数。
     */
    public async writeAsync(...params: any): Promise<void> {
        return TextWriter.textWriterWriteAsyncOverload.apply(this, params);
    }
    /**
     * 将异步写入重载委托给同步 `write` 的分派器。
     */
    private static readonly textWriterWriteAsyncOverload = overload()
        .add([Uint8Array],
            /**
             * 委托同步方法写入字节数组对应的字符。
             * @param this 当前文本写入器实例。
             * @param buffer 提供待写内容的字节数组。
             */
            function (this: TextWriter, buffer: Uint8Array): void {
                this.write(buffer);
            })
        .add([Array],
            /**
             * 委托同步方法写入字符数组。
             * @param this 当前文本写入器实例。
             * @param buffer 提供待写内容的字符数组。
             */
            function (this: TextWriter, buffer: Array<string>): void {
                this.write(buffer);
            })
        .add([[Uint8Array, Array], Number, Number],
            /**
             * 委托同步方法写入指定数组区间。
             * @param this 当前文本写入器实例。
             * @param buffer 提供待写内容的字节数组或字符数组。
             * @param index 从源数据开始读取的下标。
             * @param count 要写入的元素数。
             */
            function (this: TextWriter, buffer: Uint8Array | Array<string>, index: number, count: number): void {
                if (buffer instanceof Uint8Array) {
                    (this.write as any)(buffer, index, count);
                }
                else {
                    this.write(buffer, index, count);
                }
            })
        .add([Boolean],
            /**
             * 委托同步方法写入布尔值的文本表示。
             * @param this 当前文本写入器实例。
             * @param value 待写入的布尔值。
             */
            function (this: TextWriter, value: boolean): void {
                this.write(value);
            })
        .add([Number],
            /**
             * 委托同步方法写入数值的文本表示。
             * @param this 当前文本写入器实例。
             * @param value 待写入的数值。
             */
            function (this: TextWriter, value: number): void {
                this.write(value);
            })
        .add([String],
            /**
             * 委托同步方法写入字符串。
             * @param this 当前文本写入器实例。
             * @param value 待写入的字符串。
             */
            function (this: TextWriter, value: string): void {
                this.write(value);
            })
        .add([Object],
            /**
             * 委托同步方法写入对象的文本表示。
             * @param this 当前文本写入器实例。
             * @param value 待写入的对象，可为 null。
             */
            function (this: TextWriter, value: {} | null): void {
                this.write(value as object);
            }).compile();
    /**
     * 异步将行结束符的字符串写入文本字符串或流。
     * 默认委托给同步 writeLine 实现；派生类可重写以提供真正的异步写入。
     */
    public writeLineAsync(): Promise<void>;
    /**
     * 异步将后跟行结束符的字符串写入文本字符串或流。
     * @param value 要写入的字符串。
     */
    public writeLineAsync(value: string): Promise<void>;
    /**
     * 异步将后跟行结束符的字符数组写入文本字符串或流。
     * @param buffer 从其读取数据的字符数组。
     */
    public writeLineAsync(buffer: Array<string>): Promise<void>;
    /**
     * 异步将后跟行结束符的字符子数组写入文本字符串或流。
     * @param buffer 从其读取数据的字符数组。
     * @param index 在开始读取数据时 buffer 中的字符位置。
     * @param count 要写入的最大字符数。
     */
    public writeLineAsync(buffer: Array<string>, index: number, count: number): Promise<void>;
    /**
     * 异步将后面带有行结束符的 Boolean 值的文本表示形式写入文本字符串或流。
     * @param value 要写入的 Boolean 值。
     */
    public writeLineAsync(value: boolean): Promise<void>;
    /**
     * 异步将后跟行结束符的数值的文本表示形式写入文本字符串或流。
     * @param value 要写入的数值。
     */
    public writeLineAsync(value: number): Promise<void>;
    /**
     * 异步通过在对象上调用 toString 方法将后跟行结束符的此对象的文本表示形式写入文本字符串或流。
     * @param value 要写入的对象。
     */
    public writeLineAsync(value: object): Promise<void>;
    /**
     * 异步写入一行；基类按参数类型委托给同步 `writeLine`。
     * @param params 可选的单个值、字符数组或区间参数。
     */
    public async writeLineAsync(...params: any): Promise<void> {
        return TextWriter.textWriterWriteLineAsyncOverload.apply(this, params);
    }
    /**
     * 将异步写入行重载委托给同步 `writeLine` 的分派器。
     */
    private static readonly textWriterWriteLineAsyncOverload = overload()
        .add([],
            /**
             * 委托同步方法写入当前行结束符。
             * @param this 当前文本写入器实例。
             */
            function (this: TextWriter): void {
                this.writeLine();
            })
        .add([String],
            /**
             * 委托同步方法写入字符串并追加行结束符。
             * @param this 当前文本写入器实例。
             * @param value 待写入的字符串。
             */
            function (this: TextWriter, value: string): void {
                this.writeLine(value);
            })
        .add([Array],
            /**
             * 委托同步方法写入字符数组并追加行结束符。
             * @param this 当前文本写入器实例。
             * @param buffer 提供待写内容的字符数组。
             */
            function (this: TextWriter, buffer: Array<string>): void {
                this.writeLine(buffer);
            })
        .add([Array<string>, Number, Number],
            /**
             * 委托同步方法写入指定数组区间并追加行结束符。
             * @param this 当前文本写入器实例。
             * @param buffer 提供待写内容的字符数组。
             * @param index 从源数据开始读取的下标。
             * @param count 要写入的字符数。
             */
            function (this: TextWriter, buffer: Array<string>, index: number, count: number): void {
                this.writeLine(buffer, index, count);
            })
        .add([Boolean],
            /**
             * 委托同步方法写入布尔值的文本表示并追加行结束符。
             * @param this 当前文本写入器实例。
             * @param value 待写入的布尔值。
             */
            function (this: TextWriter, value: boolean): void {
                this.writeLine(value);
            })
        .add([Number],
            /**
             * 委托同步方法写入数值的文本表示并追加行结束符。
             * @param this 当前文本写入器实例。
             * @param value 待写入的数值。
             */
            function (this: TextWriter, value: number): void {
                this.writeLine(value);
            })
        .add([Object],
            /**
             * 委托同步方法写入对象的文本表示并追加行结束符。
             * @param this 当前文本写入器实例。
             * @param value 待写入的对象，可为 null。
             */
            function (this: TextWriter, value: {} | null): void {
                this.writeLine(value as object);
            }).compile();
}
/**
 * 不带任何可写入但无法从中读取的后备存储 TextWriter。
 */
class NullTextWriter extends TextWriter {
    /**
     * 当在派生类中重写时，返回用来写输出的该字符编码。
     * @returns 用来写入输出的字符编码。
     */
    public get encoding(): Encoding {
        return Encoding.utf8;
    }
    /**
     * 将字符数组写入该文本字符串或流。
     * @param buffer 要写入文本流中的字符数组。
     */
    public override write(buffer: Array<string>): void;
    /**
     * 将字符的子数组写入文本字符串或流。
     * @param buffer 要从中写出数据的字符数组。
     * @param index 在开始接收数据时缓存中的字符位置。
     * @param count 要写入的字符数。
     */
    public override write(buffer: Array<string>, index: number, count: number): void;
    /**
     * 将 Boolean 值的文本表示形式写入文本字符串或流。
     * @param value 要写入的 Boolean 值。
     */
    public override write(value: boolean): void;
    /**
     * 将数值的文本表示形式写入文本字符串或流。
     * @param value 要写入的数值。
     */
    public override write(value: number): void;
    /**
     * 将字符串写入到文本字符串或流。
     * @param value 要写入的字符串。
     */
    public override write(value: string): void;
    /**
     * 通过在对象上调用 toString 方法将此对象的文本表示形式写入文本字符串或流。
     * @param value 要写入的对象。
     */
    public override write(value: object): void;
    /**
     * 分派不保存任何内容的空写入重载。
     * @param params 要丢弃的写入值或区间参数。
     */
    public override write(...params: any): any {
        return NullTextWriter.nullTextWriterWriteOverload.apply(this, params);
    }
    /**
     * 接收参数但不产生输出的空写入重载分派器。
     */
    private static readonly nullTextWriterWriteOverload = overload()
        .add([Array, Number, Number],
            /**
             * 忽略指定数组区间，不产生输出。
             * @param this 当前空文本写入器实例。
             * @param buffer 提供待写内容的字符数组。
             * @param index 从源数据开始读取的下标。
             * @param count 要写入的字符数。
             */
            function (this: NullTextWriter, buffer: Array<string>, index: number, count: number): void { })
        .add([String],
            /**
             * 忽略字符串，不产生输出。
             * @param this 当前空文本写入器实例。
             * @param value 待写入的字符串。
             */
            function (this: NullTextWriter, value: string): void { })
        .any(
            /**
             * 将未匹配的调用转交给基类的 write 方法。
             * @param this 当前空文本写入器实例。
             * @param args 原样转发给基类的实参列表。
             */
            function (this: any, ...args: any[]) { return (TextWriter.prototype.write as Function).apply(this, args); }).compile();
    /**
     * 将行结束符的字符串写入文本字符串或流。
     */
    public override writeLine(): void;
    /**
     * 将后跟行结束符的字符串写入文本字符串或流。
     * @param value 要写入的字符串。
     */
    public override writeLine(value: string): void;
    /**
     * 将后跟行结束符的字符数组写入文本字符串或流。
     * @param buffer 从其读取数据的字符数组。
     */
    public override writeLine(buffer: Array<string>): void;
    /**
     * 将后跟行结束符的字符子数组写入文本字符串或流。
     * @param buffer 从其读取数据的字符数组。
     * @param index 在开始读取数据时 buffer 中的字符位置。
     * @param count 要写入的最大字符数。
     */
    public override writeLine(buffer: Array<string>, index: number, count: number): void;
    /**
     * 将后面带有行结束符的 Boolean 值的文本表示形式写入文本字符串或流。
     * @param value 要写入的 Boolean 值。
     */
    public override writeLine(value: boolean): void;
    /**
     * 将后跟行结束符的数值的文本表示形式写入文本字符串或流。
     * @param value 要写入的数值。
     */
    public override writeLine(value: number): void;
    /**
     * 通过在对象上调用 toString 方法将后跟行结束符的此对象的文本表示形式写入文本字符串或流。
     * @param value 要写入的对象。
     */
    public override writeLine(value: object): void;
    /**
     * 分派不保存任何内容的空写入行重载。
     * @param params 要丢弃的写入值或区间参数。
     */
    public override writeLine(...params: any): any {
        return NullTextWriter.nullTextWriterWriteLineOverload.apply(this, params);
    }
    /**
     * 接收参数但不产生输出的空写入行重载分派器。
     */
    private static readonly nullTextWriterWriteLineOverload = overload()
        .add([],
            /**
             * 忽略换行请求，不产生输出。
             * @param this 当前空文本写入器实例。
             */
            function (this: NullTextWriter): void { })
        .add([String],
            /**
             * 忽略字符串，不产生输出。
             * @param this 当前空文本写入器实例。
             * @param value 待写入的字符串。
             */
            function (this: NullTextWriter, value: string): void { })
        .add([Object],
            /**
             * 忽略对象的文本表示，不产生输出。
             * @param this 当前空文本写入器实例。
             * @param value 待写入的对象，可为 null。
             */
            function (this: NullTextWriter, value: {} | null): void { })
        .any(
            /**
             * 将未匹配的调用转交给基类的 writeLine 方法。
             * @param this 当前空文本写入器实例。
             * @param args 原样转发给基类的实参列表。
             */
            function (this: any, ...args: any[]) { return (TextWriter.prototype.writeLine as Function).apply(this, args); }).compile();
}
hideStaticOverloads(TextWriter);
hideStaticOverloads(NullTextWriter);
