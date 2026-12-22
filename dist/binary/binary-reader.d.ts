import Encoding from "@jyostudio/text/dist/encoding.js";
import Stream from "../core/stream.js";
import Decimal from "./decimal.js";
/**
 * 用特定的编码将基元数据类型读作二进制值。
 */
export default class BinaryReader {
    #private;
    /**
     * 获取一个值，该值指示当前流是否使用大端字节序。
     * @returns 如果流使用大端字节序，则为 true；否则为 false。
     */
    get bigEndian(): boolean;
    /**
     * 设置一个值，该值指示当前流是否使用大端字节序。
     * @param value 如果流使用大端字节序，则为 true；否则为 false。
     */
    set bigEndian(value: boolean);
    /**
     * 公开对 BinaryReader 的基础流的访问。
     * @returns 与 BinaryReader 关联的基础流。
     */
    get baseStream(): Stream | null;
    /**
     * 公开对 BinaryReader 的基础流的访问（.NET BaseStream 命名兼容）。
     * @returns 与 BinaryReader 关联的基础流。
     */
    get BaseStream(): Stream | null;
    /**
     * 基于所指定的流和特定的 UTF-8 编码，初始化 BinaryReader 类的新实例。
     * @param input 输入流。
     */
    constructor(input: Stream);
    /**
     * 基于所指定的流和特定的字符编码，初始化 BinaryReader 类的新实例。
     * @param input 输入流。
     * @param encoding 要使用的字符编码。
     */
    constructor(input: Stream, encoding: Encoding);
    /**
     * 基于所指定的流和特定的字符编码，初始化 BinaryReader 类的新实例。
     * @param input 输入流。
     * @param encoding 要使用的字符编码。
     * @param bigEndian 是否使用大端字节序。
     */
    constructor(input: Stream, encoding: Encoding, bigEndian: boolean);
    /**
     * 根据输入流、编码与字节序创建读取器状态的重载分派器。
     */
    private static readonly binaryReaderConstructorOverload;
    /**
     * 释放此读取器使用的所有资源。
     */
    [Symbol.dispose](): void;
    /**
     * 关闭当前阅读器及基础流。
     */
    close(): void;
    /**
     * 将无参关闭调用转发至资源释放逻辑的重载分派器。
     */
    private static readonly binaryReaderCloseOverload;
    /**
     * 返回下一个可用的字符，并且不提升字节或字符的位置。
     * @returns 下一个可用的字符，或者，如果没有可用字符或者流不支持查找时为 -1。
     */
    peekChar(): number;
    /**
     * 保存并恢复流位置以预览下一个字符的重载分派器。
     */
    private static readonly binaryReaderPeekCharOverload;
    /**
     * 从基础流中读取字符，并根据所使用的 Encoding 和从流中读取的特定字符，提升流的当前位置。
     * @returns 输入流中的下一个字符，如果当前无可用字符则为 -1。
     */
    read(): number;
    /**
     * 从字节数组中的指定点开始，从流中读取指定的字节数。
     * @param buffer 将数据读入的缓冲区。
     * @param index 缓冲区中的起始点，在该处开始读入缓冲区。
     * @param count 要读取的字节数。
     * @returns 读入 buffer 的字节数。 如果可用的字节没有请求的那么多，此数可能小于所请求的字节数；如果到达了流的末尾，此数可能为零。
     */
    read(buffer: Uint8Array, index: number, count: number): number;
    /**
     * 从字符数组中的指定点开始，从流中读取指定的字符数。
     * @param buffer 将数据读入的缓冲区。
     * @param index 缓冲区中的起始点，在该处开始读入缓冲区。
     * @param count 要读取的字符数。
     * @returns 读入缓冲区的总字符数。 如果当前可用的字节没有请求的那么多，此数可能小于所请求的字符数；如果到达了流的末尾，此数可能为零。
     */
    read(buffer: Array<string>, index: number, count: number): number;
    /**
     * 支持单字符、字节数组和字符数组读取的重载分派器。
     */
    private static readonly binaryReaderReadOverload;
    /**
     * 以压缩格式读入 32 位整数。
     * @returns 压缩格式的 32 位整数。
     */
    read7BitEncodedInt(): number;
    /**
     * 从至多 5 个字节解码 7 位变长 32 位整数的重载分派器。
     */
    private static readonly binaryReaderRead7BitEncodedIntOverload;
    /**
     * 以压缩格式读入 64 位有符号整数。
     * 正数按 7 位分组编码；负数按 64 位二进制补码语义编码为 10 个字节。
     * @returns 压缩格式的 64 位有符号整数。
     */
    read7BitEncodedInt64(): bigint;
    /**
     * 从至多 10 个字节解码 64 位有符号变长整数的重载分派器。
     */
    private static readonly binaryReaderRead7BitEncodedInt64Overload;
    /**
     * 从当前流中读取 Boolean 值，并使该流的当前位置提升 1 个字节。
     * @returns 如果字节为非零，则为 true，否则为 false。
     */
    readBoolean(): boolean;
    /**
     * 读取 1 字节并按非零为真返回布尔值的重载分派器。
     */
    private static readonly binaryReaderReadBooleanOverload;
    /**
     * 从当前流中读取下一个字节，并使流的当前位置提升 1 个字节。
     * @returns 从当前流中读取的下一个字节。
     */
    readByte(): number;
    /**
     * 读取单个无符号字节并在流末尾抛出错误的重载分派器。
     */
    private static readonly binaryReaderReadByteOverload;
    /**
     * 从当前流中读取指定的字节数以写入字节数组中，并将当前位置前移相应的字节数。
     * @param count 要读取的字节数。 此值必须为 0 或非负数字，否则将出现异常。
     * @returns 包含从基础流中读取的数据的字节数组。 如果到达了流的末尾，则该字节数组可能小于所请求的字节数。
     */
    readBytes(count: number): Uint8Array;
    /**
     * 读取指定字节数并按实际读到的长度返回副本的重载分派器。
     */
    private static readonly binaryReaderReadBytesOverload;
    /**
     * 从当前流中读取下一个字符，并根据所使用的 Encoding 和从流中读取的特定字符，提升流的当前位置。
     * @returns 从当前流中读取的字符。
     */
    readChar(): string;
    /**
     * 读取下一个字符码并转换为单字符字符串的重载分派器。
     */
    private static readonly binaryReaderReadCharOverload;
    /**
     * 从当前流中读取指定的字符数，并以字符数组的形式返回数据，然后根据所使用的 Encoding 和从流中读取的特定字符，将当前位置前移。
     * @param count 要读取的字符数。
     * @returns 包含从基础流中读取的数据的字符数组。 如果到达了流的末尾，则该字符数组可能小于所请求的字符数。
     */
    readChars(count: number): Array<string>;
    /**
     * 连续读取指定数量字符并返回数组的重载分派器。
     */
    private static readonly binaryReaderReadCharsOverload;
    /**
     * 从当前流中读取 16 字节的 .NET Decimal 原始字（不校验 flags 保留位）。
     * @returns 原始 lo、mid、hi、flags 字。
     */
    readDecimalRaw(): {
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
     * 返回未校验标志位的 16 字节 Decimal 原始字的重载分派器。
     */
    private static readonly binaryReaderReadDecimalRawOverload;
    /**
     * 从当前流中精确读取 16 字节的 .NET Decimal 值。
     * 字节布局固定为小端的 lo、mid、hi、flags（scale 位于 flags 的 bit 16-23，符号位为 bit 31），
     * 不受 bigEndian 属性影响。保留 96 位系数与 scale 的完整精度。
     * @returns 精确的 Decimal 值。
     */
    readDecimal(): Decimal;
    /**
     * 由原始四字构造精确 Decimal 值的重载分派器。
     */
    private static readonly binaryReaderReadDecimalOverload;
    /**
     * 从当前流中读取 16 字节 .NET Decimal 并转换为 JS number 的便捷方法。
     * @returns 转换为 JS number 的 Decimal 值。
     */
    readDecimalNumber(): number;
    /**
     * 读取 Decimal 并转换为 number 的重载分派器。
     */
    private static readonly binaryReaderReadDecimalNumberOverload;
    /**
     * 从当前流中读取具有 15 位整数和 16 位小数的定点数。
     * @returns 从当前流中读取的具有 15 位整数和 16 位小数的定点数。
     */
    readS15Fixed16(): number;
    /**
     * 按大小端顺序读取 S15.16 有符号定点数的重载分派器。
     */
    private static readonly binaryReaderReadS15Fixed16Overload;
    /**
     * 从当前流中读取具有 16 位整数和 16 位小数的定点数。
     * @returns 从当前流中读取的具有 16 位整数和 16 位小数的定点数。
     */
    readFixed(): number;
    /**
     * 按大小端顺序读取 16.16 无符号定点数的重载分派器。
     */
    private static readonly binaryReaderReadFixedOverload;
    /**
     * 从当前流中读取 8 字节浮点值，并使流的当前位置提升 8 个字节。
     * @returns 从当前流中读取的 8 字节浮点值。
     */
    readDouble(): number;
    /**
     * 读取 64 位 IEEE 754 浮点数的重载分派器。
     */
    private static readonly binaryReaderReadDoubleOverload;
    /**
     * 从当前流中读取 2 字节有符号整数，并使流的当前位置提升 2 个字节。
     * @returns 从当前流中读取的 2 字节有符号整数。
     */
    readInt16(): number;
    /**
     * 读取 16 位有符号整数的重载分派器。
     */
    private static readonly binaryReaderReadInt16Overload;
    /**
     * 从当前流中读取 4 字节有符号整数，并使流的当前位置提升 4 个字节。
     * @returns 从当前流中读取的 4 字节有符号整数。
     */
    readInt32(): number;
    /**
     * 读取 32 位有符号整数的重载分派器。
     */
    private static readonly binaryReaderReadInt32Overload;
    /**
     * 从当前流中读取 8 字节有符号整数，并使流的当前位置提升 8 个字节。
     * @returns 从当前流中读取的 8 字节有符号整数。
     */
    readInt64(): bigint;
    /**
     * 读取 64 位有符号整数的重载分派器。
     */
    private static readonly binaryReaderReadInt64Overload;
    /**
     * 从此流中读取 1 个有符号字节，并使流的当前位置提升 1 个字节。
     * @returns 从当前流中读取的一个有符号字节。
     */
    readSByte(): number;
    /**
     * 按二进制补码读取 8 位有符号整数的重载分派器。
     */
    private static readonly binaryReaderReadSByteOverload;
    /**
     * 从当前流中读取 4 字节浮点值，并使流的当前位置提升 4 个字节。
     * @returns 从当前流中读取的 4 字节浮点值。
     */
    readSingle(): number;
    /**
     * 读取 32 位 IEEE 754 浮点数的重载分派器。
     */
    private static readonly binaryReaderReadSingleOverload;
    /**
     * 从当前流中读取一个字符串。 字符串有长度前缀，一次 7 位地被编码为整数。
     * @returns 正被读取的字符串。
     */
    readString(): string;
    /**
     * 从当前流中读取一个字符串。 无前缀，字符长度根据参数指定。
     * @param count 要读取的字符数。
     * @returns 正被读取的字符串。
     */
    readString(count: number): string;
    /**
     * 支持 7 位长度前缀与固定字符数两种读取方式的重载分派器。
     */
    private static readonly binaryReaderReadStringOverload;
    /**
     * 从当前流中读取 2 字节无符号整数，并将流的位置提升 2 个字节。
     * @returns 从该流中读取的 2 字节无符号整数。
     */
    readUInt16(): number;
    /**
     * 读取 16 位无符号整数的重载分派器。
     */
    private static readonly binaryReaderReadUInt16Overload;
    /**
     * 从当前流中读取 4 字节无符号整数并使流的当前位置提升 4 个字节。
     * @returns 从该流中读取的 4 字节无符号整数。
     */
    readUInt32(): number;
    /**
     * 读取 32 位无符号整数的重载分派器。
     */
    private static readonly binaryReaderReadUInt32Overload;
    /**
     * 从当前流中读取 8 字节无符号整数并使流的当前位置提升 8 个字节。
     * @returns 从该流中读取的 8 字节无符号整数。
     */
    readUInt64(): bigint;
    /**
     * 读取 64 位无符号整数的重载分派器。
     */
    private static readonly binaryReaderReadUInt64Overload;
    /**
     * 在指定位置执行读取操作，仅当回调成功完成时恢复原位置。
     * @param moveTo 相对流起点的目标字节位置。
     * @param action 定位后执行的无参回调，可在回调中使用当前读取器。
     * @returns 恢复原位置后以回调结果兑现的 Promise。
     */
    pointer(moveTo: number, action: Function): Promise<any>;
    /**
     * 按目标字节位置和操作回调匹配临时定位重载。
     */
    private static readonly binaryReaderPointerOverload;
}
//# sourceMappingURL=binary-reader.d.ts.map