import List from "@jyostudio/list";
import overload from "@jyostudio/overload";
import { checkSetterType } from "@jyostudio/overload/decorator";
import Encoding from "@jyostudio/text/dist/encoding.js";
import StringBuilder from "@jyostudio/text/dist/string-builder.js";
import UTF8Encoding from "@jyostudio/text/dist/utf8-encoding.js";
import { setDisposeStatus, hideStaticOverloads } from "../internal/utils.js";
import SeekOrigin from "../core/seek-origin.js";
import Stream from "../core/stream.js";
import Decimal from "./decimal.js";
const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;
/**
 * 将 bigint 或 number 规范化为位于 64 位有符号整数范围内的 bigint。
 * @param value 要规范化的值。
 * @returns 规范化后的 bigint。
 */
function toInt64BigInt(value: bigint | number): bigint {
    let result: bigint;
    if (typeof value === "bigint") {
        result = value;
    }
    else if (typeof value === "number") {
        if (!Number.isFinite(value) || !Number.isInteger(value)) {
            throw new RangeError("值必须是 64 位整数。");
        }
        result = BigInt(value);
    }
    else {
        throw new TypeError("值必须是 bigint 或 number。");
    }
    if (result < INT64_MIN || result > INT64_MAX) {
        throw new RangeError("值超出 64 位有符号整数范围。");
    }
    return result;
}
/**
 * 将二进制中的基元类型写入流并支持用特定的编码写入字符串。
 */
export default class BinaryWriter {
    /**
     * 指定无后备存储的 BinaryWriter。
     */
    static #null: BinaryWriter | null = null;
    /**
     * 指定无后备存储的 BinaryWriter。
     * @returns 无后备存储的 BinaryWriter。
     */
    static get null(): BinaryWriter {
        return this.#null ??= new BinaryWriter(Stream.null);
    }
    /**
     * 基础流
     */
    #stream: Stream | null = null;
    /**
     * 用于写入数据的字节缓冲区
     */
    #buffer: Uint8Array | null = null;
    /**
     * 用于写入数据的视图
     */
    #view: DataView | null = null;
    /**
     * 用于写入数据的字符编码
     */
    #encoding: Encoding | null = null;
    /**
     * 表示当前流是否使用大端字节序。
     */
    #bigEndian: boolean = false;
    /**
     * 获取一个值，该值指示当前流是否使用大端字节序。
     * @returns 如果流使用大端字节序，则为 true；否则为 false。
     */
    public get bigEndian(): boolean {
        return this.#bigEndian;
    }
    /**
     * 设置一个值，该值指示当前流是否使用大端字节序。
     * @param value 如果流使用大端字节序，则为 true；否则为 false。
     */
    @checkSetterType(Boolean)
    public set bigEndian(value: boolean) {
        this.#bigEndian = value;
    }
    /**
     * 获取 BinaryWriter 的基础流。
     * @returns 与 BinaryWriter 关联的基础流。
     */
    public get baseStream(): Stream | null {
        return this.#stream;
    }
    /**
     * 获取 BinaryWriter 的基础流（.NET BaseStream 命名兼容）。
     * @returns 与 BinaryWriter 关联的基础流。
     */
    public get BaseStream(): Stream | null {
        return this.#stream;
    }
    /**
     * 基于所指定的流和特定的 UTF-8 编码，初始化 BinaryWriter 类的新实例。
     * @param output 输出流。
     */
    public constructor(output: Stream);
    /**
     * 基于所指定的流和特定的字符编码，初始化 BinaryWriter 类的新实例。
     * @param output 输出流。
     * @param encoding 要使用的字符编码。
     */
    public constructor(output: Stream, encoding: Encoding);
    /**
     * 基于所指定的流和特定的字符编码，初始化 BinaryWriter 类的新实例。
     * @param output 输出流。
     * @param encoding 要使用的字符编码。
     * @param bigEndian 是否使用大端字节序。
     */
    public constructor(output: Stream, encoding: Encoding, bigEndian: boolean);
    /**
     * 按输出流、可选字符编码与大端标志分派构造重载。
     * @param params 输出流及可选的编码、字节序参数。
     */
    public constructor(...params: any) {
        BinaryWriter.binaryWriterConstructorOverload.apply(this, params);
    }
    /**
     * 根据输出流、编码与字节序创建写入器状态的重载分派器。
     */
    private static readonly binaryWriterConstructorOverload = overload()
        .add([Stream],
            /**
             * 以 UTF-8 编码和小端字节序初始化。
             * @param this 当前二进制写入器实例。
             * @param output 接收二进制数据的可写流。
             */
            function (this: BinaryWriter, output: Stream) {
                BinaryWriter.binaryWriterConstructorOverload.call(this, output, new UTF8Encoding(), false);
            })
        .add([Stream, Encoding],
            /**
             * 使用指定编码，并采用默认的小端字节序。
             * @param this 当前二进制写入器实例。
             * @param output 接收二进制数据的可写流。
             * @param encoding 用于字符和字符串转换的编码。
             */
            function (this: BinaryWriter, output: Stream, encoding: Encoding) {
                BinaryWriter.binaryWriterConstructorOverload.call(this, output, encoding, false);
            })
        .add([Stream, Encoding, Boolean],
            /**
             * 校验基础流的写入能力，保存编码和字节序并分配缓冲区。
             * @param this 当前二进制写入器实例。
             * @param output 接收二进制数据的可写流。
             * @param encoding 用于字符和字符串转换的编码。
             * @param bigEndian 为 true 时按大端字节序处理多字节数值。
             */
            function (this: BinaryWriter, output: Stream, encoding: Encoding, bigEndian: boolean) {
                if (!output.canWrite)
                    throw new EvalError("这个流不支持写入。");
                this.#stream = output;
                this.#encoding = encoding;
                this.#bigEndian = bigEndian;
                this.#buffer = new Uint8Array(16);
                this.#view = new DataView(this.#buffer.buffer);
            })
        .compile();
    /**
     * 关闭当前的 BinaryWriter 和基础流。
     */
    public close(): void;
    /**
     * 按无参重载关闭写入器及其基础流。
     * @param params 应为空参数列表。
     */
    public close(...params: any): any {
        return BinaryWriter.binaryWriterCloseOverload.apply(this, params);
    }
    /**
     * 将无参关闭调用转发至资源释放逻辑的重载分派器。
     */
    private static readonly binaryWriterCloseOverload = overload([],
        /**
         * 释放当前实例及其基础流。
         * @param this 当前二进制写入器实例。
         */
        function (this: BinaryWriter): void {
            BinaryWriter.prototype[Symbol.dispose].apply(this);
        }).compile();
    /**
     * 释放此写入器使用的所有资源。
     */
    public [Symbol.dispose]() {
        this.#stream!.close();
        this.#stream = null;
        this.#encoding = null;
        this.#buffer = null;
        this.#view = null;
        setDisposeStatus(this);
    }
    /**
     * 清理当前编写器的所有缓冲区，使所有缓冲数据写入基础设备。
     */
    public flush(): void;
    /**
     * 按无参重载刷新基础流。
     * @param params 应为空参数列表。
     */
    public flush(...params: any): any {
        return BinaryWriter.binaryWriterFlushOverload.apply(this, params);
    }
    /**
     * 调用基础流 `flush` 的重载分派器。
     */
    private static readonly binaryWriterFlushOverload = overload([],
        /**
         * 将积压的输出刷新到基础流。
         * @param this 当前二进制写入器实例。
         */
        function (this: BinaryWriter): void {
            this.#stream!.flush();
        }).compile();
    /**
     * 设置当前流中的位置。
     * @param offset 相对于 origin 的字节偏移量。
     * @param origin SeekOrigin 的一个字段，指示获取新位置所依据的参考点。
     * @returns 包含当前流的位置。
     */
    public seek(offset: number, origin: SeekOrigin): number;
    /**
     * 按偏移量与定位原点设置当前流位置。
     * @param params 字节偏移量及 `SeekOrigin` 原点。
     */
    public seek(...params: any): any {
        return BinaryWriter.binaryWriterSeekOverload.apply(this, params);
    }
    /**
     * 将定位请求转发给基础流的重载分派器。
     */
    private static readonly binaryWriterSeekOverload = overload([Number, SeekOrigin],
        /**
         * 将相对定位请求交给基础流，返回新位置。
         * @param this 当前二进制写入器实例。
         * @param offset 相对定位基准的字节偏移量。
         * @param origin 计算新位置时采用的定位基准。
         */
        function (this: BinaryWriter, offset: number, origin: SeekOrigin): number {
            const stream = this.#stream;
            if (!stream) {
                throw new Error("BinaryWriter 的基础流不可用。");
            }
            return stream.seek(offset, origin);
        }).compile();
    /**
     * 将单字节 Boolean 值写入当前流，其中 0 表示 false，1 表示 true。
     * @param value 要写入的 Boolean 值。
     */
    public writeBoolean(value: boolean): void;
    /**
     * 将布尔值写为 0 或 1 的单字节整数。
     * @param params 首个参数为要写入的布尔值。
     */
    public writeBoolean(...params: any): any {
        return BinaryWriter.binaryWriterWriteBooleanOverload.apply(this, params);
    }
    /**
     * 以单字节 0/1 编码写入布尔值的重载分派器。
     */
    private static readonly binaryWriterWriteBooleanOverload = overload([Boolean],
        /**
         * 将真值写为字节 1，假值写为字节 0。
         * @param this 当前二进制写入器实例。
         * @param value 待写入的布尔值。
         */
        function (this: BinaryWriter, value: boolean): void {
            this.#view!.setUint8(0, value ? 1 : 0);
            this.#stream!.write(this.#buffer as Uint8Array, 0, 1);
        }).compile();
    /**
     * 将一个无符号字节写入当前流，并将流的位置提升 1 个字节。
     * @param value 要写入的无符号字节。
     */
    public writeByte(value: number): void;
    /**
     * 写入一个无符号字节。
     * @param params 首个参数为要写入的无符号字节值。
     */
    public writeByte(...params: any): any {
        return BinaryWriter.binaryWriterWriteByteOverload.apply(this, params);
    }
    /**
     * 将无符号字节写入基础流的重载分派器。
     */
    private static readonly binaryWriterWriteByteOverload = overload([Number],
        /**
         * 写入无符号字节。
         * @param this 当前二进制写入器实例。
         * @param value 待写入的无符号字节。
         */
        function (this: BinaryWriter, value: number): void {
            this.#stream!.writeByte(value);
        }).compile();
    /**
     * 将字节数组写入基础流。
     * @param buffer 包含要写入的数据的字节数组。
     */
    public writeBytes(buffer: Uint8Array): void;
    /**
     * 将字节数组区域写入当前流。
     * @param buffer 包含要写入的数据的字节数组。
     * @param index 要从 buffer 中读取且要写入流的第一个字节的索引。
     * @param count 要从 buffer 中读取且要写入流的字节数。
     */
    public writeBytes(buffer: Uint8Array, index: number, count: number): void;
    /**
     * 分派整段字节数组或字节数组区间写入。
     * @param params 字节数组及可选 `index、count`。
     */
    public writeBytes(...params: any): any {
        return BinaryWriter.binaryWriterWriteBytesOverload.apply(this, params);
    }
    /**
     * 支持整体与区间字节写入的重载分派器。
     */
    private static readonly binaryWriterWriteBytesOverload = overload()
        .add([Uint8Array],
            /**
             * 将整个字节数组交给基础流写入。
             * @param this 当前二进制写入器实例。
             * @param buffer 提供待写内容的字节数组。
             */
            function (this: BinaryWriter, buffer: Uint8Array): void {
                this.#stream!.write(buffer, 0, buffer.length);
            })
        .add([Uint8Array, Number, Number],
            /**
             * 将指定字节区间交给基础流写入。
             * @param this 当前二进制写入器实例。
             * @param buffer 提供待写内容的字节数组。
             * @param index 从源数据开始读取的下标。
             * @param count 要写入的字节数。
             */
            function (this: BinaryWriter, buffer: Uint8Array, index: number, count: number): void {
                this.#stream!.write(buffer, index, count);
            }).compile();
    /**
     * 将 Unicode 字符写入当前流，并根据所使用的 Encoding 和向流中写入的特定字符，提升流的当前位置。
     * @param ch 要写入的非代理项 Unicode 字符。
     */
    public writeChar(ch: string): void;
    /**
     * 将单个非代理项字符按当前编码写入流。
     * @param params 首个参数为长度为 1 的字符串。
     */
    public writeChar(...params: any): any {
        return BinaryWriter.binaryWriterWriteCharOverload.apply(this, params);
    }
    /**
     * 校验单字符并按当前编码写出字节的重载分派器。
     */
    private static readonly binaryWriterWriteCharOverload = overload([String],
        /**
         * 校验字符串长度为 1，再按当前编码写入。
         * @param this 当前二进制写入器实例。
         * @param value 待写入的单个字符。
         */
        function (this: BinaryWriter, value: string): void {
            if (value.length !== 1) {
                throw new RangeError("值必须是单个字符。");
            }
            const bytes = this.#encoding!.getBytes(value);
            this.#stream!.write(bytes, 0, bytes.length);
        }).compile();
    /**
     * 将字符数组写入当前流，并根据所使用的 Encoding 和向流中写入的特定字符，提升流的当前位置。
     * @param chars 包含要写入的数据的字符数组。
     */
    public writeChars(chars: List<String>): void;
    /**
     * 将字符数组部分写入当前流，并根据所使用的 Encoding（可能还根据向流中写入的特定字符），提升流的当前位置。
     * @param chars 包含要写入的数据的字符数组。
     * @param index 要从 chars 中读取且要写入流的第一个字符的索引。
     * @param count 要从 chars 中读取且要写入流的字符数。
     */
    public writeChars(chars: List<String>, index: number, count: number): void;
    /**
     * 分派字符列表整体或指定区间的写入。
     * @param params 字符列表及可选 `index、count`。
     */
    public writeChars(...params: any): any {
        return BinaryWriter.binaryWriterWriteCharsOverload.apply(this, params);
    }
    /**
     * 将字符列表或其区间编码后写入基础流的重载分派器。
     */
    private static readonly binaryWriterWriteCharsOverload = overload()
        .add([List.T(String)],
            /**
             * 将完整字符列表交给区间写入重载。
             * @param this 当前二进制写入器实例。
             * @param value 待写入的字符列表。
             */
            function (this: BinaryWriter, value: List<String>): void {
                this.writeChars.call(this, value, 0, value.length);
            })
        .add([List.T(String), Number, Number],
            /**
             * 拼接指定范围内的字符并编码写入。
             * @param this 当前二进制写入器实例。
             * @param chars 提供待编码字符的列表。
             * @param index 从源数据开始读取的下标。
             * @param count 要写入的字符数。
             */
            function (this: BinaryWriter, chars: List<String>, index: number, count: number): void {
                const str = new StringBuilder();
                for (let i = index; i < index + count; i++) {
                    const ch = chars[i];
                    if (ch === null || ch.length !== 1) {
                        throw new RangeError("值必须是单个字符。");
                    }
                    str.append(ch);
                }
                const bytes = this.#encoding!.getBytes(str.toString());
                this.#stream!.write(bytes, 0, bytes.length);
            }).compile();
    /**
     * 将 8 字节浮点值写入当前流，并将流的位置提升 8 个字节。
     * @param value 要写入的 8 字节浮点值。
     */
    public writeDouble(value: number): void;
    /**
     * 按当前字节序写入 8 字节双精度浮点数。
     * @param params 首个参数为要写入的数值。
     */
    public writeDouble(...params: any): any {
        return BinaryWriter.binaryWriterWriteDoubleOverload.apply(this, params);
    }
    /**
     * 写入 IEEE 754 双精度浮点数的重载分派器。
     */
    private static readonly binaryWriterWriteDoubleOverload = overload([Number],
        /**
         * 按当前字节序写入双精度浮点数。
         * @param this 当前二进制写入器实例。
         * @param value 待写入的双精度浮点数。
         */
        function (this: BinaryWriter, value: number): void {
            this.#view!.setFloat64(0, value, !this.#bigEndian);
            this.#stream!.write(this.#buffer as Uint8Array, 0, 8);
        }).compile();
    /**
     * 将 4 字节浮点值写入当前流，并将流的位置提升 4 个字节。
     * @param value 要写入的 4 字节浮点值。
     */
    public writeSingle(value: number): void;
    /**
     * 按当前字节序写入 4 字节单精度浮点数。
     * @param params 首个参数为要写入的数值。
     */
    public writeSingle(...params: any): any {
        return BinaryWriter.binaryWriterWriteSingleOverload.apply(this, params);
    }
    /**
     * 写入 IEEE 754 单精度浮点数的重载分派器。
     */
    private static readonly binaryWriterWriteSingleOverload = overload([Number],
        /**
         * 按当前字节序写入单精度浮点数。
         * @param this 当前二进制写入器实例。
         * @param value 待写入的单精度浮点数。
         */
        function (this: BinaryWriter, value: number): void {
            this.#view!.setFloat32(0, value, !this.#bigEndian);
            this.#stream!.write(this.#buffer as Uint8Array, 0, 4);
        }).compile();
    /**
     * 将有长度前缀的字符串按 BinaryWriter 的当前编码写入此流，并根据所使用的编码和写入流的特定字符，提升流的当前位置。
     * @param value 要写入的值。
     */
    public writeString(value: string): void;
    /**
     * 将字符串编码并写入 7 位长度前缀与内容字节。
     * @param params 首个参数为要写入的字符串。
     */
    public writeString(...params: any): any {
        return BinaryWriter.binaryWriterWriteStringOverload.apply(this, params);
    }
    /**
     * 写入 7 位变长字节长度前缀及编码内容的字符串重载分派器。
     */
    private static readonly binaryWriterWriteStringOverload = overload([String],
        /**
         * 先写入每组 7 位编码的字节长度，再写入编码结果。
         * @param this 当前二进制写入器实例。
         * @param value 待写入的字符串。
         */
        function (this: BinaryWriter, value: string): void {
            const bytes = this.#encoding!.getBytes(value);
            this.write7BitEncodedInt(bytes.length);
            this.#stream!.write(bytes, 0, bytes.length);
        }).compile();
    /**
     * 将 2 字节带符号整数写入当前流，并将流的位置提升 2 个字节。
     * @param value 要写入的 2 字节带符号整数。
     */
    public writeInt16(value: number): void;
    /**
     * 按当前字节序写入 2 字节有符号整数。
     * @param params 首个参数为要写入的数值。
     */
    public writeInt16(...params: any): any {
        return BinaryWriter.binaryWriterWriteInt16Overload.apply(this, params);
    }
    /**
     * 写入 16 位有符号整数的重载分派器。
     */
    private static readonly binaryWriterWriteInt16Overload = overload([Number],
        /**
         * 按当前字节序写入16 位有符号整数。
         * @param this 当前二进制写入器实例。
         * @param value 待写入的16 位有符号整数。
         */
        function (this: BinaryWriter, value: number): void {
            this.#view!.setInt16(0, value, !this.#bigEndian);
            this.#stream!.write(this.#buffer as Uint8Array, 0, 2);
        }).compile();
    /**
     * 将 4 字节带符号整数写入当前流，并将流的位置提升 4 个字节。
     * @param value 要写入的 4 字节带符号整数。
     */
    public writeInt32(value: number): void;
    /**
     * 按当前字节序写入 4 字节有符号整数。
     * @param params 首个参数为要写入的数值。
     */
    public writeInt32(...params: any): any {
        return BinaryWriter.binaryWriterWriteInt32Overload.apply(this, params);
    }
    /**
     * 写入 32 位有符号整数的重载分派器。
     */
    private static readonly binaryWriterWriteInt32Overload = overload([Number],
        /**
         * 按当前字节序写入32 位有符号整数。
         * @param this 当前二进制写入器实例。
         * @param value 待写入的32 位有符号整数。
         */
        function (this: BinaryWriter, value: number): void {
            this.#view!.setInt32(0, value, !this.#bigEndian);
            this.#stream!.write(this.#buffer as Uint8Array, 0, 4);
        }).compile();
    /**
     * 将 8 字节带符号整数写入当前流，并将流的位置提升 8 个字节。
     * @param value 要写入的 8 字节带符号整数。
     */
    public writeInt64(value: number): void;
    /**
     * 将 8 字节带符号整数写入当前流，并将流的位置提升 8 个字节。
     * @param value 要写入的 8 字节带符号整数。
     */
    public writeInt64(value: bigint): void;
    /**
     * 按当前字节序将 64 位有符号整数写为大端或小端字节。
     * @param params 首个参数为 number 或 bigint 数值。
     */
    public writeInt64(...params: any): any {
        return BinaryWriter.binaryWriterWriteInt64Overload.apply(this, params);
    }
    /**
     * 写入 64 位有符号整数的重载分派器。
     */
    private static readonly binaryWriterWriteInt64Overload = overload([[Number, BigInt]],
        /**
         * 按当前字节序写入64 位有符号整数。
         * @param this 当前二进制写入器实例。
         * @param value 待写入的64 位有符号整数。
         */
        function (this: BinaryWriter, value: number | bigint): void {
            this.#view!.setBigInt64(0, BigInt(value), !this.#bigEndian);
            this.#stream!.write(this.#buffer as Uint8Array, 0, 8);
        }).compile();
    /**
     * 将一个带符号字节写入当前流，并将流的位置提升 1 个字节。
     * @param value 要写入的带符号字节。
     * @throws {RangeError} 如果值不在 -128 到 127 之间。
     */
    public writeSByte(value: number): void;
    /**
     * 将数字按有符号字节范围校验后写入 1 字节。
     * @param params 首个参数为 -128 到 127 的值。
     */
    public writeSByte(...params: any): any {
        return BinaryWriter.binaryWriterWriteSByteOverload.apply(this, params);
    }
    /**
     * 按二进制补码写入 8 位有符号整数的重载分派器。
     */
    private static readonly binaryWriterWriteSByteOverload = overload([Number],
        /**
         * 写入有符号字节。
         * @param this 当前二进制写入器实例。
         * @param value 待写入的有符号字节。
         */
        function (this: BinaryWriter, value: number): void {
            if (value > 127) {
                value -= 256;
            }
            if (value < -128 || value > 127) {
                throw new RangeError("值必须在 -128 到 127 之间。");
            }
            this.#view!.setInt8(0, value);
            this.#stream!.write(this.#buffer as Uint8Array, 0, 1);
        }).compile();
    /**
     * 将 2 字节无符号整数写入当前流，并将流的位置提升 2 个字节。
     * @param value 要写入的 2 字节无符号整数。
     */
    public writeUInt16(value: number): void;
    /**
     * 按当前字节序写入 2 字节无符号整数。
     * @param params 首个参数为要写入的数值。
     */
    public writeUInt16(...params: any): any {
        return BinaryWriter.binaryWriterWriteUInt16Overload.apply(this, params);
    }
    /**
     * 写入 16 位无符号整数的重载分派器。
     */
    private static readonly binaryWriterWriteUInt16Overload = overload([Number],
        /**
         * 按当前字节序写入16 位无符号整数。
         * @param this 当前二进制写入器实例。
         * @param value 待写入的16 位无符号整数。
         */
        function (this: BinaryWriter, value: number): void {
            this.#view!.setUint16(0, value, !this.#bigEndian);
            this.#stream!.write(this.#buffer as Uint8Array, 0, 2);
        }).compile();
    /**
     * 将 4 字节无符号整数写入当前流，并将流的位置提升 4 个字节。
     * @param value 要写入的 4 字节无符号整数。
     */
    public writeUInt32(value: number): void;
    /**
     * 按当前字节序写入 4 字节无符号整数。
     * @param params 首个参数为要写入的数值。
     */
    public writeUInt32(...params: any): any {
        return BinaryWriter.binaryWriterWriteUInt32Overload.apply(this, params);
    }
    /**
     * 写入 32 位无符号整数的重载分派器。
     */
    private static readonly binaryWriterWriteUInt32Overload = overload([Number],
        /**
         * 按当前字节序写入32 位无符号整数。
         * @param this 当前二进制写入器实例。
         * @param value 待写入的32 位无符号整数。
         */
        function (this: BinaryWriter, value: number): void {
            this.#view!.setUint32(0, value, !this.#bigEndian);
            this.#stream!.write(this.#buffer as Uint8Array, 0, 4);
        }).compile();
    /**
     * 将 8 字节无符号整数写入当前流，并将流的位置提升 8 个字节。
     * @param value 要写入的 8 字节无符号整数。
     */
    public writeUInt64(value: number): void;
    /**
     * 将 8 字节无符号整数写入当前流，并将流的位置提升 8 个字节。
     * @param value 要写入的 8 字节无符号整数。
     */
    public writeUInt64(value: bigint): void;
    /**
     * 按当前字节序将 64 位无符号整数写为大端或小端字节。
     * @param params 首个参数为 number 或 bigint 数值。
     */
    public writeUInt64(...params: any): any {
        return BinaryWriter.binaryWriterWriteUInt64Overload.apply(this, params);
    }
    /**
     * 写入 64 位无符号整数的重载分派器。
     */
    private static readonly binaryWriterWriteUInt64Overload = overload([[Number, BigInt]],
        /**
         * 按当前字节序写入64 位无符号整数。
         * @param this 当前二进制写入器实例。
         * @param value 待写入的64 位无符号整数。
         */
        function (this: BinaryWriter, value: number | bigint): void {
            this.#view!.setBigUint64(0, BigInt(value), !this.#bigEndian);
            this.#stream!.write(this.#buffer as Uint8Array, 0, 8);
        }).compile();
    /**
     * 以压缩格式写入 32 位整数。
     * @param value 要写入的 32 位整数。
     */
    public write7BitEncodedInt(value: number): void;
    /**
     * 将 32 位整数按 7 位一组写入变长编码。
     * @param params 首个参数为要写入的整数。
     */
    public write7BitEncodedInt(...params: any): any {
        return BinaryWriter.binaryWriterWrite7BitEncodedIntOverload.apply(this, params);
    }
    /**
     * 写入 7 位变长编码 32 位整数的重载分派器。
     */
    private static readonly binaryWriterWrite7BitEncodedIntOverload = overload([Number],
        /**
         * 写入按每组 7 位编码的整数。
         * @param this 当前二进制写入器实例。
         * @param value 待写入的按每组 7 位编码的整数。
         */
        function (this: BinaryWriter, value: number): void {
            let v = +value;
            while (v >= 0x80) {
                this.writeByte((v & 0x7F) | 0x80);
                v >>= 7;
            }
            this.writeByte(v & 0x7F);
        }).compile();
    /**
     * 以压缩格式写入 64 位有符号整数。
     * 正数按 7 位分组写入；负数使用 64 位二进制补码语义，固定编码为 10 个字节。
     * 超出 Number 安全整数范围时请传入 bigint。
     * @param value 要写入的 64 位有符号整数。
     */
    public write7BitEncodedInt64(value: bigint | number): void;
    /**
     * 将 64 位有符号整数按 7 位变长格式写入流。
     * @param params 首个参数为 number 或 bigint 整数。
     */
    public write7BitEncodedInt64(...params: any): any {
        return BinaryWriter.binaryWriterWrite7BitEncodedInt64Overload.apply(this, params);
    }
    /**
     * 写入 7 位变长编码 64 位有符号整数的重载分派器。
     */
    private static readonly binaryWriterWrite7BitEncodedInt64Overload = overload([[BigInt, Number]],
        /**
         * 写入按每组 7 位编码的 64 位整数。
         * @param this 当前二进制写入器实例。
         * @param value 待写入的按每组 7 位编码的 64 位整数。
         */
        function (this: BinaryWriter, value: bigint | number): void {
            let remaining = BigInt.asUintN(64, toInt64BigInt(value));
            while (remaining >= 0x80n) {
                this.writeByte(Number(remaining & 0x7fn) | 0x80);
                remaining >>= 7n;
            }
            this.writeByte(Number(remaining));
        }).compile();
    /**
     * 将 16 字节的 .NET Decimal 值写入当前流。
     * 字节布局固定为小端的 lo、mid、hi、flags（scale 位于 flags 的 bit 16-23，符号位为 bit 31），
     * 不受 bigEndian 属性影响。Decimal/string/bigint 精确保留原始系数与 scale；
     * number 使用 String(value) 的最短十进制表示构造，避免二进制浮点误差。
     * @param value 要写入的 Decimal、字符串、整数或数值。
     */
    public writeDecimal(value: Decimal | string | bigint | number): void;
    /**
     * 将 Decimal 可接受输入规范化为精确值后写入 16 字节布局。
     * @param params 首个参数为 Decimal、字符串、整数或数值。
     */
    public writeDecimal(...params: any): any {
        return BinaryWriter.binaryWriterWriteDecimalOverload.apply(this, params);
    }
    /**
     * 将各类 Decimal 输入转换并写入底层流的重载分派器。
     */
    private static readonly binaryWriterWriteDecimalOverload = overload([[Decimal, String, BigInt, Number]],
        /**
         * 将输入规范化为 Decimal，再写入四个原始字。
         * @param this 当前二进制写入器实例。
         * @param value 待写入的十进制值。
         */
        function (this: BinaryWriter, value: Decimal | string | bigint | number): void {
            this.#writeDecimalWords(Decimal.from(value).toRawWords());
        }).compile();
    /**
     * 将原始 4 个 32 位字按 .NET Decimal 小端布局写入当前流。
     * @param lo 低 32 位系数。
     * @param mid 中间 32 位系数。
     * @param hi 高 32 位系数。
     * @param flags 比例与符号标志。
     */
    public writeDecimalRaw(lo: number, mid: number, hi: number, flags: number): void;
    /**
     * 按四个 32 位原始字写入 Decimal 小端布局。
     * @param params `lo、mid、hi、flags` 四个参数。
     */
    public writeDecimalRaw(...params: any): any {
        return BinaryWriter.binaryWriterWriteDecimalRawOverload.apply(this, params);
    }
    /**
     * 校验并写入原始四字 Decimal 数据的重载分派器。
     */
    private static readonly binaryWriterWriteDecimalRawOverload = overload([Number, Number, Number, Number],
        /**
         * 校验系数和标志字，再按当前字节序写入。
         * @param this 当前二进制写入器实例。
         * @param lo 十进制系数的低 32 位。
         * @param mid 十进制系数的中间 32 位。
         * @param hi 十进制系数的高 32 位。
         * @param flags 包含符号和小数位数的标志字。
         */
        function (this: BinaryWriter, lo: number, mid: number, hi: number, flags: number): void {
            this.#writeDecimalWords(Decimal.fromRawWords(lo, mid, hi, flags).toRawWords());
        }).compile();
    /**
     * 将已校验的原始字写入底层流。
     * @param words 原始字。
     */
    #writeDecimalWords(words: {
        /**
         * 96 位系数的最低 32 位字。
         */
        lo: number;  
        /**
         * 96 位系数的中间 32 位字。
         */
        mid: number;  
        /**
         * 96 位系数的最高 32 位字。
         */
        hi: number;  
        /**
         * Decimal 标志字，包含小数位缩放与符号位。
         */
        flags: number;
    }): void {
        const buffer = this.#buffer as Uint8Array;
        const view = this.#view as DataView;
        view.setUint32(0, words.lo, true);
        view.setUint32(4, words.mid, true);
        view.setUint32(8, words.hi, true);
        view.setUint32(12, words.flags, true);
        this.#stream!.write(buffer, 0, 16);
    }
}
hideStaticOverloads(BinaryWriter);
