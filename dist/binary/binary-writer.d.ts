import List from "@jyostudio/list";
import Encoding from "@jyostudio/text/dist/encoding.js";
import SeekOrigin from "../core/seek-origin.js";
import Stream from "../core/stream.js";
import Decimal from "./decimal.js";
/**
 * 将二进制中的基元类型写入流并支持用特定的编码写入字符串。
 */
export default class BinaryWriter {
    #private;
    /**
     * 指定无后备存储的 BinaryWriter。
     * @returns 无后备存储的 BinaryWriter。
     */
    static get null(): BinaryWriter;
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
     * 获取 BinaryWriter 的基础流。
     * @returns 与 BinaryWriter 关联的基础流。
     */
    get baseStream(): Stream | null;
    /**
     * 获取 BinaryWriter 的基础流（.NET BaseStream 命名兼容）。
     * @returns 与 BinaryWriter 关联的基础流。
     */
    get BaseStream(): Stream | null;
    /**
     * 基于所指定的流和特定的 UTF-8 编码，初始化 BinaryWriter 类的新实例。
     * @param output 输出流。
     */
    constructor(output: Stream);
    /**
     * 基于所指定的流和特定的字符编码，初始化 BinaryWriter 类的新实例。
     * @param output 输出流。
     * @param encoding 要使用的字符编码。
     */
    constructor(output: Stream, encoding: Encoding);
    /**
     * 基于所指定的流和特定的字符编码，初始化 BinaryWriter 类的新实例。
     * @param output 输出流。
     * @param encoding 要使用的字符编码。
     * @param bigEndian 是否使用大端字节序。
     */
    constructor(output: Stream, encoding: Encoding, bigEndian: boolean);
    /**
     * 根据输出流、编码与字节序创建写入器状态的重载分派器。
     */
    private static readonly binaryWriterConstructorOverload;
    /**
     * 关闭当前的 BinaryWriter 和基础流。
     */
    close(): void;
    /**
     * 将无参关闭调用转发至资源释放逻辑的重载分派器。
     */
    private static readonly binaryWriterCloseOverload;
    /**
     * 释放此写入器使用的所有资源。
     */
    [Symbol.dispose](): void;
    /**
     * 清理当前编写器的所有缓冲区，使所有缓冲数据写入基础设备。
     */
    flush(): void;
    /**
     * 调用基础流 `flush` 的重载分派器。
     */
    private static readonly binaryWriterFlushOverload;
    /**
     * 设置当前流中的位置。
     * @param offset 相对于 origin 的字节偏移量。
     * @param origin SeekOrigin 的一个字段，指示获取新位置所依据的参考点。
     * @returns 包含当前流的位置。
     */
    seek(offset: number, origin: SeekOrigin): number;
    /**
     * 将定位请求转发给基础流的重载分派器。
     */
    private static readonly binaryWriterSeekOverload;
    /**
     * 将单字节 Boolean 值写入当前流，其中 0 表示 false，1 表示 true。
     * @param value 要写入的 Boolean 值。
     */
    writeBoolean(value: boolean): void;
    /**
     * 以单字节 0/1 编码写入布尔值的重载分派器。
     */
    private static readonly binaryWriterWriteBooleanOverload;
    /**
     * 将一个无符号字节写入当前流，并将流的位置提升 1 个字节。
     * @param value 要写入的无符号字节。
     */
    writeByte(value: number): void;
    /**
     * 将无符号字节写入基础流的重载分派器。
     */
    private static readonly binaryWriterWriteByteOverload;
    /**
     * 将字节数组写入基础流。
     * @param buffer 包含要写入的数据的字节数组。
     */
    writeBytes(buffer: Uint8Array): void;
    /**
     * 将字节数组区域写入当前流。
     * @param buffer 包含要写入的数据的字节数组。
     * @param index 要从 buffer 中读取且要写入流的第一个字节的索引。
     * @param count 要从 buffer 中读取且要写入流的字节数。
     */
    writeBytes(buffer: Uint8Array, index: number, count: number): void;
    /**
     * 支持整体与区间字节写入的重载分派器。
     */
    private static readonly binaryWriterWriteBytesOverload;
    /**
     * 将 Unicode 字符写入当前流，并根据所使用的 Encoding 和向流中写入的特定字符，提升流的当前位置。
     * @param ch 要写入的非代理项 Unicode 字符。
     */
    writeChar(ch: string): void;
    /**
     * 校验单字符并按当前编码写出字节的重载分派器。
     */
    private static readonly binaryWriterWriteCharOverload;
    /**
     * 将字符数组写入当前流，并根据所使用的 Encoding 和向流中写入的特定字符，提升流的当前位置。
     * @param chars 包含要写入的数据的字符数组。
     */
    writeChars(chars: List<String>): void;
    /**
     * 将字符数组部分写入当前流，并根据所使用的 Encoding（可能还根据向流中写入的特定字符），提升流的当前位置。
     * @param chars 包含要写入的数据的字符数组。
     * @param index 要从 chars 中读取且要写入流的第一个字符的索引。
     * @param count 要从 chars 中读取且要写入流的字符数。
     */
    writeChars(chars: List<String>, index: number, count: number): void;
    /**
     * 将字符列表或其区间编码后写入基础流的重载分派器。
     */
    private static readonly binaryWriterWriteCharsOverload;
    /**
     * 将 8 字节浮点值写入当前流，并将流的位置提升 8 个字节。
     * @param value 要写入的 8 字节浮点值。
     */
    writeDouble(value: number): void;
    /**
     * 写入 IEEE 754 双精度浮点数的重载分派器。
     */
    private static readonly binaryWriterWriteDoubleOverload;
    /**
     * 将 4 字节浮点值写入当前流，并将流的位置提升 4 个字节。
     * @param value 要写入的 4 字节浮点值。
     */
    writeSingle(value: number): void;
    /**
     * 写入 IEEE 754 单精度浮点数的重载分派器。
     */
    private static readonly binaryWriterWriteSingleOverload;
    /**
     * 将有长度前缀的字符串按 BinaryWriter 的当前编码写入此流，并根据所使用的编码和写入流的特定字符，提升流的当前位置。
     * @param value 要写入的值。
     */
    writeString(value: string): void;
    /**
     * 写入 7 位变长字节长度前缀及编码内容的字符串重载分派器。
     */
    private static readonly binaryWriterWriteStringOverload;
    /**
     * 将 2 字节带符号整数写入当前流，并将流的位置提升 2 个字节。
     * @param value 要写入的 2 字节带符号整数。
     */
    writeInt16(value: number): void;
    /**
     * 写入 16 位有符号整数的重载分派器。
     */
    private static readonly binaryWriterWriteInt16Overload;
    /**
     * 将 4 字节带符号整数写入当前流，并将流的位置提升 4 个字节。
     * @param value 要写入的 4 字节带符号整数。
     */
    writeInt32(value: number): void;
    /**
     * 写入 32 位有符号整数的重载分派器。
     */
    private static readonly binaryWriterWriteInt32Overload;
    /**
     * 将 8 字节带符号整数写入当前流，并将流的位置提升 8 个字节。
     * @param value 要写入的 8 字节带符号整数。
     */
    writeInt64(value: number): void;
    /**
     * 将 8 字节带符号整数写入当前流，并将流的位置提升 8 个字节。
     * @param value 要写入的 8 字节带符号整数。
     */
    writeInt64(value: bigint): void;
    /**
     * 写入 64 位有符号整数的重载分派器。
     */
    private static readonly binaryWriterWriteInt64Overload;
    /**
     * 将一个带符号字节写入当前流，并将流的位置提升 1 个字节。
     * @param value 要写入的带符号字节。
     * @throws {RangeError} 如果值不在 -128 到 127 之间。
     */
    writeSByte(value: number): void;
    /**
     * 按二进制补码写入 8 位有符号整数的重载分派器。
     */
    private static readonly binaryWriterWriteSByteOverload;
    /**
     * 将 2 字节无符号整数写入当前流，并将流的位置提升 2 个字节。
     * @param value 要写入的 2 字节无符号整数。
     */
    writeUInt16(value: number): void;
    /**
     * 写入 16 位无符号整数的重载分派器。
     */
    private static readonly binaryWriterWriteUInt16Overload;
    /**
     * 将 4 字节无符号整数写入当前流，并将流的位置提升 4 个字节。
     * @param value 要写入的 4 字节无符号整数。
     */
    writeUInt32(value: number): void;
    /**
     * 写入 32 位无符号整数的重载分派器。
     */
    private static readonly binaryWriterWriteUInt32Overload;
    /**
     * 将 8 字节无符号整数写入当前流，并将流的位置提升 8 个字节。
     * @param value 要写入的 8 字节无符号整数。
     */
    writeUInt64(value: number): void;
    /**
     * 将 8 字节无符号整数写入当前流，并将流的位置提升 8 个字节。
     * @param value 要写入的 8 字节无符号整数。
     */
    writeUInt64(value: bigint): void;
    /**
     * 写入 64 位无符号整数的重载分派器。
     */
    private static readonly binaryWriterWriteUInt64Overload;
    /**
     * 以压缩格式写入 32 位整数。
     * @param value 要写入的 32 位整数。
     */
    write7BitEncodedInt(value: number): void;
    /**
     * 写入 7 位变长编码 32 位整数的重载分派器。
     */
    private static readonly binaryWriterWrite7BitEncodedIntOverload;
    /**
     * 以压缩格式写入 64 位有符号整数。
     * 正数按 7 位分组写入；负数使用 64 位二进制补码语义，固定编码为 10 个字节。
     * 超出 Number 安全整数范围时请传入 bigint。
     * @param value 要写入的 64 位有符号整数。
     */
    write7BitEncodedInt64(value: bigint | number): void;
    /**
     * 写入 7 位变长编码 64 位有符号整数的重载分派器。
     */
    private static readonly binaryWriterWrite7BitEncodedInt64Overload;
    /**
     * 将 16 字节的 .NET Decimal 值写入当前流。
     * 字节布局固定为小端的 lo、mid、hi、flags（scale 位于 flags 的 bit 16-23，符号位为 bit 31），
     * 不受 bigEndian 属性影响。Decimal/string/bigint 精确保留原始系数与 scale；
     * number 使用 String(value) 的最短十进制表示构造，避免二进制浮点误差。
     * @param value 要写入的 Decimal、字符串、整数或数值。
     */
    writeDecimal(value: Decimal | string | bigint | number): void;
    /**
     * 将各类 Decimal 输入转换并写入底层流的重载分派器。
     */
    private static readonly binaryWriterWriteDecimalOverload;
    /**
     * 将原始 4 个 32 位字按 .NET Decimal 小端布局写入当前流。
     * @param lo 低 32 位系数。
     * @param mid 中间 32 位系数。
     * @param hi 高 32 位系数。
     * @param flags 比例与符号标志。
     */
    writeDecimalRaw(lo: number, mid: number, hi: number, flags: number): void;
    /**
     * 校验并写入原始四字 Decimal 数据的重载分派器。
     */
    private static readonly binaryWriterWriteDecimalRawOverload;
}
//# sourceMappingURL=binary-writer.d.ts.map