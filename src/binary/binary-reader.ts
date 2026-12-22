import overload from "@jyostudio/overload";
import { checkSetterType } from "@jyostudio/overload/decorator";
import Encoding from "@jyostudio/text/dist/encoding.js";
import UTF8Encoding from "@jyostudio/text/dist/utf8-encoding.js";
import BufferHelper from "../internal/buffer.js";
import { setDisposeStatus, hideStaticOverloads } from "../internal/utils.js";
import SeekOrigin from "../core/seek-origin.js";
import Stream from "../core/stream.js";
import Decimal from "./decimal.js";
/**
 * 用特定的编码将基元数据类型读作二进制值。
 */
export default class BinaryReader {
    /**
     * 基础流
     */
    #stream: Stream | null = null;
    /**
     * 用于读取数据的字符编码
     */
    #encoding: Encoding | null = null;
    /**
     * 用于读取数据的字节缓冲区
     */
    #buffer: Uint8Array | null = null;
    /**
     * 用于读取数据的视图
     */
    #view: DataView | null = null;
    /**
     * 用于读取数据的字符字节数组
     */
    #charBytes: Uint8Array | null = null;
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
     * 公开对 BinaryReader 的基础流的访问。
     * @returns 与 BinaryReader 关联的基础流。
     */
    public get baseStream(): Stream | null {
        return this.#stream;
    }
    /**
     * 公开对 BinaryReader 的基础流的访问（.NET BaseStream 命名兼容）。
     * @returns 与 BinaryReader 关联的基础流。
     */
    public get BaseStream(): Stream | null {
        return this.#stream;
    }
    /**
     * 基于所指定的流和特定的 UTF-8 编码，初始化 BinaryReader 类的新实例。
     * @param input 输入流。
     */
    public constructor(input: Stream);
    /**
     * 基于所指定的流和特定的字符编码，初始化 BinaryReader 类的新实例。
     * @param input 输入流。
     * @param encoding 要使用的字符编码。
     */
    public constructor(input: Stream, encoding: Encoding);
    /**
     * 基于所指定的流和特定的字符编码，初始化 BinaryReader 类的新实例。
     * @param input 输入流。
     * @param encoding 要使用的字符编码。
     * @param bigEndian 是否使用大端字节序。
     */
    public constructor(input: Stream, encoding: Encoding, bigEndian: boolean);
    /**
     * 按输入流、可选字符编码与大端标志分派构造重载。
     * @param params 输入流及可选的编码、字节序参数。
     */
    public constructor(...params: any) {
        BinaryReader.binaryReaderConstructorOverload.apply(this, params);
    }
    /**
     * 根据输入流、编码与字节序创建读取器状态的重载分派器。
     */
    private static readonly binaryReaderConstructorOverload = overload()
        .add([Stream],
            /**
             * 以 UTF-8 编码和小端字节序初始化。
             * @param this 当前二进制读取器实例。
             * @param input 提供二进制数据的可读流。
             */
            function (this: BinaryReader, input: Stream) {
                BinaryReader.binaryReaderConstructorOverload.call(this, input, new UTF8Encoding(), false);
            })
        .add([Stream, Encoding],
            /**
             * 使用指定编码，并采用默认的小端字节序。
             * @param this 当前二进制读取器实例。
             * @param input 提供二进制数据的可读流。
             * @param encoding 用于字符和字符串转换的编码。
             */
            function (this: BinaryReader, input: Stream, encoding: Encoding) {
                BinaryReader.binaryReaderConstructorOverload.call(this, input, encoding, false);
            })
        .add([Stream, Encoding, Boolean],
            /**
             * 校验基础流的读取能力，保存编码和字节序并分配缓冲区。
             * @param this 当前二进制读取器实例。
             * @param input 提供二进制数据的可读流。
             * @param encoding 用于字符和字符串转换的编码。
             * @param bigEndian 为 true 时按大端字节序处理多字节数值。
             */
            function (this: BinaryReader, input: Stream, encoding: Encoding, bigEndian: boolean) {
                if (!input.canRead)
                    throw new EvalError("这个流不支持读取。");
                this.#stream = input;
                this.#encoding = encoding;
                this.#bigEndian = bigEndian;
                let bufferLength = 16;
                try {
                    const streamLength = input.length;
                    if (Number.isFinite(streamLength) && streamLength > bufferLength) {
                        bufferLength = streamLength;
                    }
                }
                catch {
                    bufferLength = 16;
                }
                this.#buffer = new Uint8Array(bufferLength);
                this.#view = new DataView(this.#buffer.buffer);
                this.#charBytes = new Uint8Array(12);
            })
        .compile();
    /**
     * 用从流中读取的指定字节数填充内部缓冲区。
     * @param numBytes 要读取的字节数。
     */
    #fillBuffer(numBytes: number): void {
        const buffer = this.#buffer as Uint8Array;
        const stream = this.#stream as Stream;
        if (!stream.canRead) {
            throw new EvalError("当前流不支持读取。");
        }
        if (numBytes < 0 || numBytes > buffer.byteLength) {
            throw new RangeError("“numBytes”超出范围。");
        }
        let bytesRead = 0;
        let n = 0;
        if (numBytes === 1) {
            n = stream.readByte();
            if (n === -1)
                throw new RangeError("流已到达结尾。");
            buffer[0] = n;
            return;
        }
        do {
            n = stream.read(buffer, bytesRead, numBytes - bytesRead);
            if (n === 0)
                throw new RangeError("流已到达结尾。");
            bytesRead += n;
        } while (bytesRead < numBytes);
    }
    /**
     * 释放此读取器使用的所有资源。
     */
    public [Symbol.dispose]() {
        this.#stream?.close();
        this.#stream = null;
        this.#encoding = null;
        this.#buffer = null;
        this.#view = null;
        this.#charBytes = null;
        setDisposeStatus(this);
    }
    /**
     * 关闭当前阅读器及基础流。
     */
    public close(): void;
    /**
     * 按无参重载关闭读取器及其基础流。
     * @param params 应为空参数列表。
     */
    public close(...params: any): any {
        return BinaryReader.binaryReaderCloseOverload.apply(this, params);
    }
    /**
     * 将无参关闭调用转发至资源释放逻辑的重载分派器。
     */
    private static readonly binaryReaderCloseOverload = overload([],
        /**
         * 释放当前实例及其基础流。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): void {
            this[Symbol.dispose]();
        }).compile();
    /**
     * 返回下一个可用的字符，并且不提升字节或字符的位置。
     * @returns 下一个可用的字符，或者，如果没有可用字符或者流不支持查找时为 -1。
     */
    public peekChar(): number;
    /**
     * 按无参重载查看下一个字符码，不改变流位置。
     * @param params 应为空参数列表。
     */
    public peekChar(...params: any): any {
        return BinaryReader.binaryReaderPeekCharOverload.apply(this, params);
    }
    /**
     * 保存并恢复流位置以预览下一个字符的重载分派器。
     */
    private static readonly binaryReaderPeekCharOverload = overload([],
        /**
         * 在可定位流中预读下一个字符码，不支持定位时返回 -1。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): number {
            if (!this.#stream!.canSeek) {
                return -1;
            }
            const origPos = this.#stream!.position;
            const ch = this.read();
            this.#stream!.position = origPos;
            return ch;
        }).compile();
    /**
     * 从基础流中读取字符，并根据所使用的 Encoding 和从流中读取的特定字符，提升流的当前位置。
     * @returns 输入流中的下一个字符，如果当前无可用字符则为 -1。
     */
    public read(): number;
    /**
     * 从字节数组中的指定点开始，从流中读取指定的字节数。
     * @param buffer 将数据读入的缓冲区。
     * @param index 缓冲区中的起始点，在该处开始读入缓冲区。
     * @param count 要读取的字节数。
     * @returns 读入 buffer 的字节数。 如果可用的字节没有请求的那么多，此数可能小于所请求的字节数；如果到达了流的末尾，此数可能为零。
     */
    public read(buffer: Uint8Array, index: number, count: number): number;
    /**
     * 从字符数组中的指定点开始，从流中读取指定的字符数。
     * @param buffer 将数据读入的缓冲区。
     * @param index 缓冲区中的起始点，在该处开始读入缓冲区。
     * @param count 要读取的字符数。
     * @returns 读入缓冲区的总字符数。 如果当前可用的字节没有请求的那么多，此数可能小于所请求的字符数；如果到达了流的末尾，此数可能为零。
     */
    public read(buffer: Array<string>, index: number, count: number): number;
    /**
     * 按参数形态分派单字符、字节数组或字符数组读取。
     * @param params 空参数，或 `buffer、index、count`。
     */
    public read(...params: any): any {
        return BinaryReader.binaryReaderReadOverload.apply(this, params);
    }
    /**
     * 支持单字符、字节数组和字符数组读取的重载分派器。
     */
    private static readonly binaryReaderReadOverload = overload()
        .add([],
            /**
             * 按当前编码读取字符并返回首个 UTF-16 码元。
             * @param this 当前二进制读取器实例。
             */
            function (this: BinaryReader): number {
                const length = 1;
                const encoding = this.#encoding as Encoding;
                if (encoding instanceof UTF8Encoding) {
                    let charBytes = this.#charBytes as Uint8Array;
                    let hasBytesCount = 0;
                    charBytes[0] = this.#stream!.readByte();
                    let r = charBytes[0].toString(2).padStart(8, "0");
                    for (let i = 0; i < r.length; i++) {
                        if (r[i] === "1" && i === hasBytesCount) {
                            hasBytesCount++;
                        }
                        else {
                            break;
                        }
                    }
                    if (hasBytesCount) {
                        hasBytesCount--;
                    }
                    for (let i = 0; i < hasBytesCount; i++) {
                        charBytes[i + 1] = this.#stream!.readByte();
                    }
                    return encoding.getString(charBytes, 0, hasBytesCount + 1).charCodeAt(0);
                }
                const charBytes = new Uint8Array(length);
                for (let i = 0; i < length; i++) {
                    let r = this.#stream!.readByte();
                    charBytes[i] = r;
                }
                return encoding.getString(charBytes).charCodeAt(0);
            })
        .add([Uint8Array, Number, Number],
            /**
             * 校验目标区间后从基础流读取字节。
             * @param this 当前二进制读取器实例。
             * @param buffer 接收读取结果的字节数组。
             * @param index 目标数组中开始写入的下标。
             * @param count 请求读取的字节数。
             */
            function (this: BinaryReader, buffer: Uint8Array, index: number, count: number) {
                if (index < 0) {
                    throw new RangeError("“index”超出范围。");
                }
                if (count < 0) {
                    throw new RangeError("“count”超出范围。");
                }
                if (buffer.byteLength - index < count) {
                    throw new Error("缓冲区太小。");
                }
                return this.#stream!.read(buffer, index, count);
            })
        .add([Array, Number, Number],
            /**
             * 依次解码字符并填入目标数组的指定区间。
             * @param this 当前二进制读取器实例。
             * @param buffer 接收读取结果的字符数组。
             * @param index 目标数组中开始写入的下标。
             * @param count 请求读取的字符数。
             */
            function (this: BinaryReader, buffer: Array<string>, index: number, count: number) {
                for (let i = 0; i < count; i++) {
                    buffer[index + i] = this.readChar();
                }
                return count;
            }).compile();
    /**
     * 以压缩格式读入 32 位整数。
     * @returns 压缩格式的 32 位整数。
     */
    public read7BitEncodedInt(): number;
    /**
     * 按无参重载读取 7 位变长编码的 32 位整数。
     * @param params 应为空参数列表。
     */
    public read7BitEncodedInt(...params: any): any {
        return BinaryReader.binaryReaderRead7BitEncodedIntOverload.apply(this, params);
    }
    /**
     * 从至多 5 个字节解码 7 位变长 32 位整数的重载分派器。
     */
    private static readonly binaryReaderRead7BitEncodedIntOverload = overload([],
        /**
         * 读取按每组 7 位编码的整数。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): number {
            let count = 0;
            let shift = 0;
            let b;
            do {
                if (shift === 5 * 7) {
                    throw new SyntaxError("无效的 7 位编码整数。");
                }
                b = this.readByte();
                count |= (b & 0x7F) << shift;
                shift += 7;
            } while ((b & 0x80) !== 0);
            return count;
        }).compile();
    /**
     * 以压缩格式读入 64 位有符号整数。
     * 正数按 7 位分组编码；负数按 64 位二进制补码语义编码为 10 个字节。
     * @returns 压缩格式的 64 位有符号整数。
     */
    public read7BitEncodedInt64(): bigint;
    /**
     * 按无参重载读取 7 位变长编码的 64 位有符号整数。
     * @param params 应为空参数列表。
     */
    public read7BitEncodedInt64(...params: any): any {
        return BinaryReader.binaryReaderRead7BitEncodedInt64Overload.apply(this, params);
    }
    /**
     * 从至多 10 个字节解码 64 位有符号变长整数的重载分派器。
     */
    private static readonly binaryReaderRead7BitEncodedInt64Overload = overload([],
        /**
         * 读取按每组 7 位编码的 64 位整数。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): bigint {
            let result = 0n;
            let shift = 0n;
            for (let i = 0; i < 9; i++) {
                const b = this.readByte();
                result |= BigInt(b & 0x7F) << shift;
                shift += 7n;
                if ((b & 0x80) === 0) {
                    return BigInt.asIntN(64, result);
                }
            }
            const last = this.readByte();
            if (last > 0x01) {
                throw new SyntaxError("无效的 7 位编码 64 位整数。");
            }
            result |= BigInt(last) << 63n;
            return BigInt.asIntN(64, result);
        }).compile();
    /**
     * 从当前流中读取 Boolean 值，并使该流的当前位置提升 1 个字节。
     * @returns 如果字节为非零，则为 true，否则为 false。
     */
    public readBoolean(): boolean;
    /**
     * 按无参重载读取一个字节并解释为布尔值。
     * @param params 应为空参数列表。
     */
    public readBoolean(...params: any): any {
        return BinaryReader.binaryReaderReadBooleanOverload.apply(this, params);
    }
    /**
     * 读取 1 字节并按非零为真返回布尔值的重载分派器。
     */
    private static readonly binaryReaderReadBooleanOverload = overload([],
        /**
         * 读取一个字节，非零值表示真。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): boolean {
            this.#fillBuffer(1);
            return this.#buffer![0] !== 0;
        }).compile();
    /**
     * 从当前流中读取下一个字节，并使流的当前位置提升 1 个字节。
     * @returns 从当前流中读取的下一个字节。
     */
    public readByte(): number;
    /**
     * 按无参重载读取单个无符号字节。
     * @param params 应为空参数列表。
     */
    public readByte(...params: any): any {
        return BinaryReader.binaryReaderReadByteOverload.apply(this, params);
    }
    /**
     * 读取单个无符号字节并在流末尾抛出错误的重载分派器。
     */
    private static readonly binaryReaderReadByteOverload = overload([],
        /**
         * 读取无符号字节，遇到流末尾时抛出错误。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): number {
            const b = this.#stream!.readByte();
            if (b === -1) {
                throw new Error("流已到达结尾。");
            }
            return b;
        }).compile();
    /**
     * 从当前流中读取指定的字节数以写入字节数组中，并将当前位置前移相应的字节数。
     * @param count 要读取的字节数。 此值必须为 0 或非负数字，否则将出现异常。
     * @returns 包含从基础流中读取的数据的字节数组。 如果到达了流的末尾，则该字节数组可能小于所请求的字节数。
     */
    public readBytes(count: number): Uint8Array;
    /**
     * 按字节数读取至多指定长度的字节数组。
     * @param params 首个参数为期望读取的字节数。
     */
    public readBytes(...params: any): any {
        return BinaryReader.binaryReaderReadBytesOverload.apply(this, params);
    }
    /**
     * 读取指定字节数并按实际读到的长度返回副本的重载分派器。
     */
    private static readonly binaryReaderReadBytesOverload = overload([Number],
        /**
         * 循环读取请求的字节，提前到达末尾时返回已读部分。
         * @param this 当前二进制读取器实例。
         * @param count 请求读取的字节数。
         */
        function (this: BinaryReader, count: number): Uint8Array {
            if (count === 0) {
                return new Uint8Array(0);
            }
            let result = new Uint8Array(count);
            let numRead = 0;
            do {
                const n = this.#stream!.read(result, numRead, count);
                if (n === 0) {
                    break;
                }
                numRead += n;
                count -= n;
            } while (count > 0);
            if (numRead != result.length) {
                const copy = new Uint8Array(numRead);
                BufferHelper.blockCopy(result, 0, copy, 0, numRead);
                result = copy;
            }
            return result;
        }).compile();
    /**
     * 从当前流中读取下一个字符，并根据所使用的 Encoding 和从流中读取的特定字符，提升流的当前位置。
     * @returns 从当前流中读取的字符。
     */
    public readChar(): string;
    /**
     * 按无参重载读取下一个字符。
     * @param params 应为空参数列表。
     */
    public readChar(...params: any): any {
        return BinaryReader.binaryReaderReadCharOverload.apply(this, params);
    }
    /**
     * 读取下一个字符码并转换为单字符字符串的重载分派器。
     */
    private static readonly binaryReaderReadCharOverload = overload([],
        /**
         * 将读取的字符码转换为单字符字符串。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): string {
            const value = this.read();
            if (value === -1) {
                throw new Error("流已到达结尾。");
            }
            return String.fromCharCode(value);
        }).compile();
    /**
     * 从当前流中读取指定的字符数，并以字符数组的形式返回数据，然后根据所使用的 Encoding 和从流中读取的特定字符，将当前位置前移。
     * @param count 要读取的字符数。
     * @returns 包含从基础流中读取的数据的字符数组。 如果到达了流的末尾，则该字符数组可能小于所请求的字符数。
     */
    public readChars(count: number): Array<string>;
    /**
     * 按指定数量读取字符数组。
     * @param params 首个参数为要读取的字符数。
     */
    public readChars(...params: any): any {
        return BinaryReader.binaryReaderReadCharsOverload.apply(this, params);
    }
    /**
     * 连续读取指定数量字符并返回数组的重载分派器。
     */
    private static readonly binaryReaderReadCharsOverload = overload([Number],
        /**
         * 逐个调用 readChar 并返回字符数组。
         * @param this 当前二进制读取器实例。
         * @param count 请求读取的字符数。
         */
        function (this: BinaryReader, count: number): Array<string> {
            const chars = [];
            for (let i = 0; i < count; i++) {
                chars[i] = this.readChar();
            }
            return chars;
        }).compile();
    /**
     * 从当前流中读取 16 字节的 .NET Decimal 原始字（不校验 flags 保留位）。
     * @returns 原始 lo、mid、hi、flags 字。
     */
    public readDecimalRaw(): {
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
    };
    /**
     * 按无参重载读取 16 字节原始 Decimal 字。
     * @param params 应为空参数列表。
     */
    public readDecimalRaw(...params: any): any {
        return BinaryReader.binaryReaderReadDecimalRawOverload.apply(this, params);
    }
    /**
     * 返回未校验标志位的 16 字节 Decimal 原始字的重载分派器。
     */
    private static readonly binaryReaderReadDecimalRawOverload = overload([],
        /**
         * 固定按小端字节序读取十进制数的四个原始字，不受读取器字节序设置影响。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): {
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
        } {
            return this.#readDecimalWords();
        }).compile();
    /**
     * 读取 16 字节 .NET Decimal 的原始字。
     * @returns 原始 lo、mid、hi、flags 字。
     */
    #readDecimalWords(): {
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
    } {
        this.#fillBuffer(16);
        const view = this.#view as DataView;
        return {
            /** 96 位十进制系数的低 32 位。 */
            lo: view.getUint32(0, true),
            /** 96 位十进制系数的中间 32 位。 */
            mid: view.getUint32(4, true),
            /** 96 位十进制系数的高 32 位。 */
            hi: view.getUint32(8, true),
            /** 第 16 至 23 位为小数位数，第 31 位为符号位。 */
            flags: view.getUint32(12, true)
        };
    }
    /**
     * 从当前流中精确读取 16 字节的 .NET Decimal 值。
     * 字节布局固定为小端的 lo、mid、hi、flags（scale 位于 flags 的 bit 16-23，符号位为 bit 31），
     * 不受 bigEndian 属性影响。保留 96 位系数与 scale 的完整精度。
     * @returns 精确的 Decimal 值。
     */
    public readDecimal(): Decimal;
    /**
     * 按无参重载读取精确 Decimal 值。
     * @param params 应为空参数列表。
     */
    public readDecimal(...params: any): any {
        return BinaryReader.binaryReaderReadDecimalOverload.apply(this, params);
    }
    /**
     * 由原始四字构造精确 Decimal 值的重载分派器。
     */
    private static readonly binaryReaderReadDecimalOverload = overload([],
        /**
         * 从四个原始字还原 Decimal 值。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): Decimal {
            return Decimal.fromRawWords(this.#readDecimalWords());
        }).compile();
    /**
     * 从当前流中读取 16 字节 .NET Decimal 并转换为 JS number 的便捷方法。
     * @returns 转换为 JS number 的 Decimal 值。
     */
    public readDecimalNumber(): number;
    /**
     * 按无参重载读取 Decimal 并转换成 JavaScript 数值。
     * @param params 应为空参数列表。
     */
    public readDecimalNumber(...params: any): any {
        return BinaryReader.binaryReaderReadDecimalNumberOverload.apply(this, params);
    }
    /**
     * 读取 Decimal 并转换为 number 的重载分派器。
     */
    private static readonly binaryReaderReadDecimalNumberOverload = overload([],
        /**
         * 还原 Decimal 后转换为可能损失精度的数值。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): number {
            return Decimal.fromRawWords(this.#readDecimalWords()).toNumber();
        }).compile();
    /**
     * 从当前流中读取具有 15 位整数和 16 位小数的定点数。
     * @returns 从当前流中读取的具有 15 位整数和 16 位小数的定点数。
     */
    public readS15Fixed16(): number;
    /**
     * 按当前字节序读取 4 字节 S15.16 有符号定点数。
     * @param params 应为空参数列表。
     */
    public readS15Fixed16(...params: any): any {
        return BinaryReader.binaryReaderReadS15Fixed16Overload.apply(this, params);
    }
    /**
     * 按大小端顺序读取 S15.16 有符号定点数的重载分派器。
     */
    private static readonly binaryReaderReadS15Fixed16Overload = overload([],
        /**
         * 按符号位、15 位整数和 16 位小数解析定点数。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): number {
            if (!this.#bigEndian) {
                // 小端序：先读小数部分，再读整数部分
                const fractional = (this.readByte() & 0xFF) |
                    (this.readByte() & 0xFF) << 8;
                const integer = (this.readByte() & 0xFF) |
                    (this.readByte() & 0xFF) << 8;
                // 处理符号：最高位是符号位，剩下15位是整数部分
                const isNegative = (integer & 0x8000) !== 0;
                // 取低15位作为整数部分
                const integerPart = integer & 0x7FFF;
                const result = integerPart + fractional / 65536;
                return isNegative ? -result : result;
            }
            else {
                // 大端序：先读整数部分，再读小数部分
                const integer = (this.readByte() & 0xFF) << 8 |
                    (this.readByte() & 0xFF);
                const fractional = (this.readByte() & 0xFF) << 8 |
                    (this.readByte() & 0xFF);
                // 处理符号：最高位是符号位，剩下15位是整数部分
                const isNegative = (integer & 0x8000) !== 0;
                // 取低15位作为整数部分
                const integerPart = integer & 0x7FFF;
                const result = integerPart + fractional / 65536;
                return isNegative ? -result : result;
            }
        }).compile();
    /**
     * 从当前流中读取具有 16 位整数和 16 位小数的定点数。
     * @returns 从当前流中读取的具有 16 位整数和 16 位小数的定点数。
     */
    public readFixed(): number;
    /**
     * 按当前字节序读取 4 字节 16.16 无符号定点数。
     * @param params 应为空参数列表。
     */
    public readFixed(...params: any): any {
        return BinaryReader.binaryReaderReadFixedOverload.apply(this, params);
    }
    /**
     * 按大小端顺序读取 16.16 无符号定点数的重载分派器。
     */
    private static readonly binaryReaderReadFixedOverload = overload([],
        /**
         * 读取由 16 位整数和 16 位小数组成的无符号定点数。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): number {
            if (!this.#bigEndian) {
                // 小端序：先读小数部分，再读整数部分
                const fractional = (this.readByte() & 0xFF) |
                    (this.readByte() & 0xFF) << 8;
                const integer = (this.readByte() & 0xFF) |
                    (this.readByte() & 0xFF) << 8;
                // 16.16 无符号定点数：16位整数 + 16位小数
                return integer + fractional / 65536;
            }
            else {
                // 大端序：先读整数部分，再读小数部分
                const integer = (this.readByte() & 0xFF) << 8 |
                    (this.readByte() & 0xFF);
                const fractional = (this.readByte() & 0xFF) << 8 |
                    (this.readByte() & 0xFF);
                // 16.16 无符号定点数：16位整数 + 16位小数
                return integer + fractional / 65536;
            }
        }).compile();
    /**
     * 从当前流中读取 8 字节浮点值，并使流的当前位置提升 8 个字节。
     * @returns 从当前流中读取的 8 字节浮点值。
     */
    public readDouble(): number;
    /**
     * 按当前字节序读取 8 字节双精度浮点数。
     * @param params 应为空参数列表。
     */
    public readDouble(...params: any): any {
        return BinaryReader.binaryReaderReadDoubleOverload.apply(this, params);
    }
    /**
     * 读取 64 位 IEEE 754 浮点数的重载分派器。
     */
    private static readonly binaryReaderReadDoubleOverload = overload([],
        /**
         * 按当前字节序读取双精度浮点数。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): number {
            this.#fillBuffer.call(this, 8);
            return this.#view!.getFloat64(0, !this.#bigEndian);
        }).compile();
    /**
     * 从当前流中读取 2 字节有符号整数，并使流的当前位置提升 2 个字节。
     * @returns 从当前流中读取的 2 字节有符号整数。
     */
    public readInt16(): number;
    /**
     * 按当前字节序读取 2 字节有符号整数。
     * @param params 应为空参数列表。
     */
    public readInt16(...params: any): any {
        return BinaryReader.binaryReaderReadInt16Overload.apply(this, params);
    }
    /**
     * 读取 16 位有符号整数的重载分派器。
     */
    private static readonly binaryReaderReadInt16Overload = overload([],
        /**
         * 按当前字节序读取16 位有符号整数。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): number {
            this.#fillBuffer.call(this, 2);
            return this.#view!.getInt16(0, !this.#bigEndian);
        }).compile();
    /**
     * 从当前流中读取 4 字节有符号整数，并使流的当前位置提升 4 个字节。
     * @returns 从当前流中读取的 4 字节有符号整数。
     */
    public readInt32(): number;
    /**
     * 按当前字节序读取 4 字节有符号整数。
     * @param params 应为空参数列表。
     */
    public readInt32(...params: any): any {
        return BinaryReader.binaryReaderReadInt32Overload.apply(this, params);
    }
    /**
     * 读取 32 位有符号整数的重载分派器。
     */
    private static readonly binaryReaderReadInt32Overload = overload([],
        /**
         * 按当前字节序读取32 位有符号整数。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): number {
            this.#fillBuffer.call(this, 4);
            return this.#view!.getInt32(0, !this.#bigEndian);
        }).compile();
    /**
     * 从当前流中读取 8 字节有符号整数，并使流的当前位置提升 8 个字节。
     * @returns 从当前流中读取的 8 字节有符号整数。
     */
    public readInt64(): bigint;
    /**
     * 按当前字节序读取 8 字节有符号整数。
     * @param params 应为空参数列表。
     */
    public readInt64(...params: any): any {
        return BinaryReader.binaryReaderReadInt64Overload.apply(this, params);
    }
    /**
     * 读取 64 位有符号整数的重载分派器。
     */
    private static readonly binaryReaderReadInt64Overload = overload([],
        /**
         * 按当前字节序读取64 位有符号整数。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): bigint {
            this.#fillBuffer.call(this, 8);
            return this.#view!.getBigInt64(0, !this.#bigEndian);
        }).compile();
    /**
     * 从此流中读取 1 个有符号字节，并使流的当前位置提升 1 个字节。
     * @returns 从当前流中读取的一个有符号字节。
     */
    public readSByte(): number;
    /**
     * 按无参重载读取 1 字节有符号整数。
     * @param params 应为空参数列表。
     */
    public readSByte(...params: any): any {
        return BinaryReader.binaryReaderReadSByteOverload.apply(this, params);
    }
    /**
     * 按二进制补码读取 8 位有符号整数的重载分派器。
     */
    private static readonly binaryReaderReadSByteOverload = overload([],
        /**
         * 读取有符号字节。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): number {
            this.#fillBuffer.call(this, 1);
            let value = this.#buffer![0];
            if (value > 127) {
                value -= 256;
            }
            return value;
        }).compile();
    /**
     * 从当前流中读取 4 字节浮点值，并使流的当前位置提升 4 个字节。
     * @returns 从当前流中读取的 4 字节浮点值。
     */
    public readSingle(): number;
    /**
     * 按当前字节序读取 4 字节单精度浮点数。
     * @param params 应为空参数列表。
     */
    public readSingle(...params: any): any {
        return BinaryReader.binaryReaderReadSingleOverload.apply(this, params);
    }
    /**
     * 读取 32 位 IEEE 754 浮点数的重载分派器。
     */
    private static readonly binaryReaderReadSingleOverload = overload([],
        /**
         * 按当前字节序读取单精度浮点数。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): number {
            this.#fillBuffer.call(this, 4);
            return this.#view!.getFloat32(0, !this.#bigEndian);
        }).compile();
    /**
     * 从当前流中读取一个字符串。 字符串有长度前缀，一次 7 位地被编码为整数。
     * @returns 正被读取的字符串。
     */
    public readString(): string;
    /**
     * 从当前流中读取一个字符串。 无前缀，字符长度根据参数指定。
     * @param count 要读取的字符数。
     * @returns 正被读取的字符串。
     */
    public readString(count: number): string;
    /**
     * 分派长度前缀字符串读取或指定字符数的字符串读取。
     * @param params 空参数，或要读取的字符数。
     */
    public readString(...params: any): any {
        return BinaryReader.binaryReaderReadStringOverload.apply(this, params);
    }
    /**
     * 支持 7 位长度前缀与固定字符数两种读取方式的重载分派器。
     */
    private static readonly binaryReaderReadStringOverload = overload()
        .add([],
            /**
             * 读取每组 7 位编码的字节长度，再解码相应的字节。
             * @param this 当前二进制读取器实例。
             */
            function (this: BinaryReader): string {
                const length = this.read7BitEncodedInt();
                return this.#encoding!.getString(new Uint8Array(this.readBytes(length)));
            })
        .add([Number],
            /**
             * 不读取长度前缀，按指定字符数读取并拼接。
             * @param this 当前二进制读取器实例。
             * @param count 请求读取的字符数。
             */
            function (this: BinaryReader, count: number) {
                return this.readChars(count).join("");
            }).compile();
    /**
     * 从当前流中读取 2 字节无符号整数，并将流的位置提升 2 个字节。
     * @returns 从该流中读取的 2 字节无符号整数。
     */
    public readUInt16(): number;
    /**
     * 按当前字节序读取 2 字节无符号整数。
     * @param params 应为空参数列表。
     */
    public readUInt16(...params: any): any {
        return BinaryReader.binaryReaderReadUInt16Overload.apply(this, params);
    }
    /**
     * 读取 16 位无符号整数的重载分派器。
     */
    private static readonly binaryReaderReadUInt16Overload = overload([],
        /**
         * 按当前字节序读取16 位无符号整数。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): number {
            this.#fillBuffer.call(this, 2);
            return this.#view!.getUint16(0, !this.#bigEndian);
        }).compile();
    /**
     * 从当前流中读取 4 字节无符号整数并使流的当前位置提升 4 个字节。
     * @returns 从该流中读取的 4 字节无符号整数。
     */
    public readUInt32(): number;
    /**
     * 按当前字节序读取 4 字节无符号整数。
     * @param params 应为空参数列表。
     */
    public readUInt32(...params: any): any {
        return BinaryReader.binaryReaderReadUInt32Overload.apply(this, params);
    }
    /**
     * 读取 32 位无符号整数的重载分派器。
     */
    private static readonly binaryReaderReadUInt32Overload = overload([],
        /**
         * 按当前字节序读取32 位无符号整数。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): number {
            this.#fillBuffer.call(this, 4);
            return this.#view!.getUint32(0, !this.#bigEndian);
        }).compile();
    /**
     * 从当前流中读取 8 字节无符号整数并使流的当前位置提升 8 个字节。
     * @returns 从该流中读取的 8 字节无符号整数。
     */
    public readUInt64(): bigint;
    /**
     * 按当前字节序读取 8 字节无符号整数。
     * @param params 应为空参数列表。
     */
    public readUInt64(...params: any): any {
        return BinaryReader.binaryReaderReadUInt64Overload.apply(this, params);
    }
    /**
     * 读取 64 位无符号整数的重载分派器。
     */
    private static readonly binaryReaderReadUInt64Overload = overload([],
        /**
         * 按当前字节序读取64 位无符号整数。
         * @param this 当前二进制读取器实例。
         */
        function (this: BinaryReader): bigint {
            this.#fillBuffer.call(this, 8);
            return this.#view!.getBigUint64(0, !this.#bigEndian);
        }).compile();
    /**
     * 在指定位置执行读取操作，仅当回调成功完成时恢复原位置。
     * @param moveTo 相对流起点的目标字节位置。
     * @param action 定位后执行的无参回调，可在回调中使用当前读取器。
     * @returns 恢复原位置后以回调结果兑现的 Promise。
     */
    public pointer(moveTo: number, action: Function): Promise<any>;
    /**
     * 按定位地址与回调参数分派临时指针访问。
     * @param params 目标位置及无参回调函数。
     */
    public pointer(...params: any): any {
        return BinaryReader.binaryReaderPointerOverload.apply(this, params);
    }
    /**
     * 按目标字节位置和操作回调匹配临时定位重载。
     */
    private static readonly binaryReaderPointerOverload = overload([Number, Function],
        /**
         * 临时定位并等待回调完成；回调正常返回后恢复原位置。
         * @param this 当前二进制读取器实例。
         * @param moveTo 相对流起点的目标字节位置。
         * @param action 定位后执行的无参回调，可返回异步结果。
         */
        async function (this: BinaryReader, moveTo: number, action: Function): Promise<any> {
            if (!this.#stream!.canSeek) {
                throw new EvalError("当前流不支持查找。");
            }
            const position = this.#stream!.position;
            this.#stream!.seek(moveTo, SeekOrigin.begin);
            const res = await action();
            this.#stream!.seek(position, SeekOrigin.begin);
            return res;
        }).compile();
}
hideStaticOverloads(BinaryReader);
