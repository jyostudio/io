/** 原生 DEFLATE（RFC 1951）与 GZip（RFC 1952）编解码实现，不依赖任何第三方库。 */
import { type CompressionLevelInput } from "./compression-level.js";
/**
 * 计算完整字节数组的 IEEE 802.3 CRC32 校验值。
 * @param data 待处理或写入的原始字节数据。
 * @returns 数据的无符号 32 位循环冗余校验值。
 */
export declare function crc32(data: Uint8Array): number;
/**
 * 增量更新 CRC32。
 * @param crc 上一次 update 的结果（初始值为 0）。
 * @param data 包含待校验字节区间的数组。
 * @param offset 起始偏移量。
 * @param count 本次计入校验值的字节数。
 * @returns 计入指定字节区间后的 CRC32，可继续用于下一次更新。
 */
export declare function crc32Update(crc: number, data: Uint8Array, offset?: number, count?: number): number;
/**
 * 使用单字节继续更新已有 CRC32，返回新的校验值（初始值为 0）。
 * @param crc 上一次计算的 CRC32 值（初始值为 0）或待校验的 CRC32。
 * @param byte 待处理或写入的单字节值（0 到 255）。
 * @returns 计入该字节后的 CRC32。
 */
export declare function crc32UpdateByte(crc: number, byte: number): number;
/**
 * 计算或增量更新 Adler32 校验和。
 * @param data 本次参与 Adler32 校验的字节。
 * @param initial 初始 Adler32 值（初始为 1）。
 * @returns 计入本段数据后的无符号 32 位校验值。
 */
export declare function adler32(data: Uint8Array, initial?: number): number;
/**
 * 一次性解压不含封装的原始 DEFLATE 数据，支持存储块、固定树块和动态树块。
 * @param input 待处理或编码的输入字节数据。
 * @returns 所有数据块解压后的连续字节。
 */
export declare function inflateRaw(input: Uint8Array): Uint8Array;
/** 原始 DEFLATE 压缩选项。 */
export interface DeflateOptions {
    /** 压缩级别；缺省为 optimal。 */
    level?: CompressionLevelInput;
}
/**
 * 压缩为原始 DEFLATE 数据（不含 zlib/GZip 头部）。
 * `level` 可为 CompressionLevel/名称/数值，也可传入 `{ level }` 选项对象。
 * @param input 待处理或编码的输入字节数据。
 * @param options 压缩级别快捷值，或包含 level 的 DeflateOptions 对象；省略时采用 optimal。
 * @returns 不含封装头与尾部校验值的压缩数据。
 */
export declare function deflateRaw(input: Uint8Array, options?: DeflateOptions | CompressionLevelInput): Uint8Array;
/**
 * 增量原始 DEFLATE 编码器。
 * 每次 push 会立即把输入编码为一个或多个非最终固定 Huffman 块并输出已完成的字节；
 * finish 写入最终空块（BFINAL=1）并按字节对齐。
 */
export interface RawDeflateEncoderOptions {
    /** 单个 DEFLATE 块的最大未压缩字节数，默认 32768。 */
    blockSize?: number;
    /** 压缩级别；缺省为 optimal。none 时输出 stored 块。 */
    level?: CompressionLevelInput;
}
/** 增量原始 DEFLATE 编码器：每次 push 输出非最终块，finish 写出 BFINAL 尾块。 */
export declare class RawDeflateEncoder {
    #private;
    /**
     * 校验块大小与压缩级别，并创建增量 DEFLATE 编码器。
     * @param options 块大小与压缩级别配置；省略时采用 32768 与 optimal。
     */
    constructor(options?: RawDeflateEncoderOptions);
    /**
     * 编码器是否已调用 finish 并结束输出。
     * @returns 已经写出最终块时为真。
     */
    get finished(): boolean;
    /**
     * 立即把输入拆分为一个或多个非最终块进行编码，返回本次新产生的完整字节。
     * @param data 待处理或写入的原始字节数据。
     * @returns 本次编码生成的完整字节，不含仍在位缓冲中的部分。
     */
    push(data: Uint8Array): Uint8Array;
    /**
     * 输出当前已经完成的字节（不结束流）。
     * @returns 已可交付的压缩字节。
     */
    flush(): Uint8Array;
    /**
     * 写入 BFINAL 尾块并完成编码。
     * @returns 包含最终块的剩余编码结果。
     */
    finish(): Uint8Array;
}
/** 增量解码结果。 */
export interface InflateResult {
    /** 本次写入目标缓冲区的解压字节数。 */
    written: number;
    /** 是否已经到达最终块并完成解压。 */
    done: boolean;
    /** 当前是否因输入不足而暂停。 */
    needsInput: boolean;
}
/** 增量原始 DEFLATE 解码器。支持 stored/fixed/dynamic 块在任意字节边界被拆分。 */
export declare class RawInflater {
    #private;
    /**
     * 创建增量 DEFLATE 解码器，并设定累计解压输出上限（Infinity 表示不限制）。
     * @param maxOutputBytes 累计解压输出字节数上限；Infinity 表示不限制。
     */
    constructor(maxOutputBytes?: number);
    /**
     * 解码器是否已经到达最终块的结束符号。
     * @returns 已经解码到最后一个块的末尾时为真。
     */
    get finished(): boolean;
    /**
     * 已经解压产生的累计未压缩字节数。
     * @returns 从解码开始累计产生的字节数。
     */
    get totalOutput(): number;
    /**
     * 追加一块压缩输入，等待 inflateInto 消费。
     * @param chunk 待追加或处理的输入数据块。
     */
    push(chunk: Uint8Array): void;
    /**
     * 从已推送输入解码到目标缓冲区，最多写入 count 字节，返回本次进度与完成状态。
     * @param target 接收输出字节的目标缓冲区。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
     * @returns 本次写入量、是否完成解码及是否需要更多输入。
     */
    inflateInto(target: Uint8Array, offset?: number, count?: number): InflateResult;
    /**
     * 在解压结束后取出尚未消费的输入字节（例如 GZip/ZLib 尾部或下一个成员的字节）。
     * @returns 结束标记之后尚未消费的字节。
     */
    takeRemainingInput(): Uint8Array;
}
/** 解析后的 GZip 头部元数据。 */
export interface GzipHeader {
    /** 修改时间（Unix 秒，uint32）。 */
    mtime: number;
    /** 原始文件名字节解码后的字符串（若存在 FNAME）。 */
    filename?: string;
    /** 注释字符串（若存在 FCOMMENT）。 */
    comment?: string;
    /** 额外字段内容（若存在 FEXTRA）。 */
    extra?: Uint8Array;
    /** XFL 字节。 */
    xfl: number;
    /** 操作系统标识字节。 */
    os: number;
    /** 原始 FLG 字节。 */
    flags: number;
    /** 是否包含 FTEXT 标志。 */
    text: boolean;
    /** 是否存在并校验通过的 FHCRC。 */
    headerCrc: boolean;
}
/** GZip 压缩时写入头部的选项。 */
export interface GzipHeaderOptions {
    /** 修改时间，秒（number）或 Date。默认 0。 */
    mtime?: number | Date;
    /** 原始文件名。 */
    filename?: string;
    /** 注释。 */
    comment?: string;
    /** 额外字段（最大 65535 字节）。 */
    extra?: Uint8Array;
    /** 操作系统标识，默认 255。 */
    os?: number;
    /** 额外标志字节 XFL，默认 0。 */
    xfl?: number;
    /** 设置 FTEXT 标志。 */
    text?: boolean;
    /** 写入并计算 FHCRC。 */
    headerCrc?: boolean;
    /** 压缩级别；缺省为 optimal。该选项不会写入 GZip 头部。 */
    level?: CompressionLevelInput;
}
/** 逐字节解析 GZip 头部（可跨越任意输入块）。 */
export declare class GzipHeaderParser {
    #private;
    /**
     * 已喂入解析器的 GZip 头部字节总数。
     * @returns 已处理的头部字节数。
     */
    get filled(): number;
    /**
     * 解析完成后得到的 GZip 头部；尚未完成时为 null。
     * @returns 完整的头部元数据；尚未解析完毕时为 null。
     */
    get header(): GzipHeader | null;
    /**
     * 向头部解析器喂入一个字节；完成时返回 GZip 头部，否则返回 null。
     * @param byte 待处理或写入的单字节值（0 到 255）。
     * @returns 读完最后一个头部字节时为解析结果，否则为 null。
     */
    feed(byte: number): GzipHeader | null;
}
/**
 * 从 input 的 offset 开始逐字节解析 GZip 头部，返回元数据及下一偏移。
 * @param input 待处理或编码的输入字节数据。
 * @param offset 字节数组或数据视图中的起始字节偏移。
 * @returns 解码后的成员头和紧接头部的输入偏移。
 */
export declare function parseGzipHeader(input: Uint8Array, offset?: number): {
    /** 解析得到的 GZip 头部元数据。 */
    header: GzipHeader;
    /** GZip 头部结束后的下一个输入偏移。 */
    nextOffset: number;
    /** GZip 头部占用的总字节数。 */
    headerLength: number;
};
/**
 * 按选项生成 GZip 头部字节（含可选 FEXTRA/FNAME/FCOMMENT/FHCRC）。
 * @param options GZip 头部元数据选项：时间、文件名、注释、扩展字段与标志位。
 * @returns 按格式规定的字段顺序排列的完整头部字节。
 */
export declare function encodeGzipHeader(options?: GzipHeaderOptions): Uint8Array;
/**
 * 按头部选项编码 GZip 成员数据，返回头部、原始 DEFLATE 负载与 CRC32/ISIZE 尾部。
 * @param input 待处理或编码的输入字节数据。
 * @param options GZip 头部元数据选项，并可通过 level 指定压缩级别。
 * @returns 包含头部、压缩负载及校验尾部的单个成员。
 */
export declare function gzip(input: Uint8Array, options?: GzipHeaderOptions): Uint8Array;
/**
 * 解压一个或多个串联的 GZip 成员，逐成员校验 CRC32 与 ISIZE。
 * @param input 待处理或编码的输入字节数据。
 * @returns 按成员顺序拼接的未压缩数据。
 */
export declare function gunzip(input: Uint8Array): Uint8Array;
/**
 * 生成默认 ZLib 头部（CMF/FLG，CM=8，32K 窗口，FCHECK 正确）。
 * @returns 包含 CMF 和 FLG 的两个头部字节。
 */
export declare function encodeZlibHeader(): Uint8Array;
/**
 * 按指定级别编码 ZLib 封装数据，并在尾部写入大端 Adler32 校验值。
 * @param input 待处理或编码的输入字节数据。
 * @param options 压缩级别快捷值，或包含 level 的 DeflateOptions 对象。
 * @returns 含封装头、压缩数据与 Adler32 尾部的完整字节序列。
 */
export declare function zlibDeflate(input: Uint8Array, options?: DeflateOptions | CompressionLevelInput): Uint8Array;
/**
 * 校验 ZLib 头的 CMF/FLG 合法性、窗口范围、FCHECK 与预设字典标志。
 * @param cmf ZLib 头部的压缩方法和窗口信息字节（CMF）。
 * @param flg ZLib 头部的标志与校验字段（FLG）。
 */
export declare function validateZlibHeader(cmf: number, flg: number): void;
/**
 * 解压 ZLib 封装数据，校验 Adler32 并在不完整或校验失败时抛出错误。
 * @param input 待处理或编码的输入字节数据。
 * @returns 通过 Adler32 校验的未压缩数据。
 */
export declare function zlibInflate(input: Uint8Array): Uint8Array;
//# sourceMappingURL=deflate-codec.d.ts.map