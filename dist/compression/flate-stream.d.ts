import CompressionMode from "./compression-mode.js";
import { type CompressionLevelInput } from "./compression-level.js";
import { type GzipHeader, type GzipHeaderOptions } from "./deflate-codec.js";
import Stream from "../core/stream.js";
/** 联动调用方取消与流关闭；不丢弃取消时底层已经交付的输入。 */
export declare class DecodeRead {
    private readonly source?;
    /** 用于联动调用方取消信号与内部等待的 AbortController。 */
    readonly controller: AbortController;
    /** 用于取消操作的 AbortSignal。 */
    readonly signal: AbortSignal;
    /** 中止内部控制器并把原始取消原因传递给底层读取。 */
    readonly cancel: () => void;
    /**
     * 创建一次异步解压读取的取消关联；把调用方 AbortSignal 的取消同步到内部信号。
     * @param source 调用方的 AbortSignal；取消时联动中止内部读取并保留取消原因。
     */
    constructor(source?: AbortSignal | undefined);
    /** 解除对调用方 AbortSignal 的监听，避免已结束读取继续持有回调。 */
    end(): void;
}
/**
 * 解析并校验 maxOutputBytes：省略表示不限制，否则必须为非负安全整数。
 * @param value 待校验的 maxOutputBytes 值；undefined 表示不限制。
 * @returns 允许的最大累计解压字节数；未指定时为 Infinity。
 */
export declare function outputLimit(value?: number): number;
/** 压缩流支持的封装格式。 */
export type FlateKind = "gzip" | "deflate" | "zlib";
/** FlateStream 选项。 */
export interface FlateStreamOptions {
    /** 解压时单次从底层流读取的压缩数据块大小，默认 16384。 */
    chunkSize?: number;
    /** GZip 头部元数据（压缩模式）。 */
    gzip?: GzipHeaderOptions;
    /** 压缩级别与策略；缺省为 optimal。none/level0 会输出不压缩的 DEFLATE 存储块。 */
    level?: CompressionLevelInput;
    /** 作为选项对象传入时，指定关闭流时是否保留基础流打开；缺省为 false。 */
    leaveOpen?: boolean;
    /** 解压输出的最大字节数；超出时抛出 RangeError。 */
    maxOutputBytes?: number;
}
/**
 * 统一解析流构造参数：第三参数可为 leaveOpen 布尔值或选项对象，第四参数为可选选项对象。
 * @param leaveOpenOrOptions 第三参数：leaveOpen 布尔值，或流选项对象。
 * @param maybeOptions 可选的第四参数选项对象，与第三参数选项合并。
 * @returns 是否保留基础流打开的标志，以及合并后的选项副本。
 */
export declare function parseFlateStreamArgs(leaveOpenOrOptions?: boolean | Record<string, unknown>, maybeOptions?: Record<string, unknown>): {
    /** 解析得到的 leaveOpen 布尔值（默认 false）。 */
    leaveOpen: boolean;
    /** 除 leaveOpen 以外传给压缩流实现的选项对象副本。 */
    options: Record<string, unknown>;
};
/**
 * GZipStream、DeflateStream 与 ZLibStream 的公共基础实现。
 * 压缩写入时 write 立即输出非最终 DEFLATE 块，flush 刷新当前可用输出且仍可继续写入，finish 或释放时输出 BFINAL 尾块与格式校验尾部；解压读取按底层流分块增量解码，支持 maxOutputBytes 累计输出上限、AbortSignal 取消以及多成员 GZip。
 */
export default abstract class FlateStream extends Stream {
    #private;
    /**
     * 创建并校验压缩流，绑定基础流、格式、分块大小、压缩级别及解压输出上限。
     * @param stream 底层基础流：压缩时接收格式输出，解压时提供格式输入。
     * @param mode 压缩写入或解压读取模式。
     * @param leaveOpen 关闭时是否保留基础流打开。
     * @param kind 封装格式：deflate、gzip 或 zlib。
     * @param options 输入分块大小、压缩级别、GZip 头部元数据与解压累计输出上限等选项。
     */
    protected constructor(stream: Stream, mode: CompressionMode | string, leaveOpen: boolean, kind: FlateKind, options?: FlateStreamOptions);
    /**
     * 当前是否为未关闭的解压读取模式。
     * @returns 仅在流未关闭且处于解压模式时为 true。
     */
    get canRead(): boolean;
    /**
     * 压缩流不支持随机定位，恒返回 false。
     * @returns 始终为 false。
     */
    get canSeek(): boolean;
    /**
     * 当前是否为未关闭的压缩写入模式。
     * @returns 仅在流未关闭且处于压缩模式时为 true。
     */
    get canWrite(): boolean;
    /**
     * 压缩流没有可预先确定的长度，访问时抛出 EvalError。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    get length(): number;
    /**
     * 压缩流没有可查询的位置，访问时抛出 EvalError。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    get position(): number;
    /**
     * 压缩流不支持设置位置，赋值时抛出 EvalError。
     * @param value 将被忽略的新位置值；该压缩流不支持设置位置并会直接抛出 EvalError。
     */
    set position(value: number);
    /**
     * 解压时最近解析到的 GZip 头部元数据（多成员时随当前成员更新）；非 GZip 或尚未解析时为 null。
     * @returns 最近解析的成员头；尚未取得头部或格式不是 GZip 时为 null。
     */
    get metadata(): GzipHeader | null;
    /**
     * metadata 的别名。
     * @returns 与 metadata 相同的成员头或 null。
     */
    get header(): GzipHeader | null;
    /**
     * 已经解析的 GZip 成员数量。
     * @returns 已读成员计数。
     */
    get membersRead(): number;
    /**
     * 同步读取解压数据：驱动状态机并在需要时从底层流增量拉取压缩输入。
     * @param buffer 接收读取结果或提供待写入数据的字节数组。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
     * @returns 实际写入目标缓冲区的解压字节数；未取得数据时为 0。
     */
    read(buffer: Uint8Array, offset: number, count: number): number;
    /**
     * 异步读取解压数据：等待底层 readAsync 提供输入，支持 AbortSignal 取消并累计校验各 GZip 成员与 ZLib 校验和。
     * @param buffer 接收读取结果或提供待写入数据的字节数组。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
     * @param signal 用于取消本次异步解压及底层等待的 AbortSignal。
     * @returns 解析为本次解压数据副本的 Promise；没有数据时得到空数组。
     */
    readAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<Uint8Array>;
    /**
     * 写入待压缩数据：更新相应格式的校验和并立即输出可用的非最终 DEFLATE 块。
     * @param buffer 接收读取结果或提供待写入数据的字节数组。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
     */
    write(buffer: Uint8Array, offset: number, count: number): void;
    /** 结束压缩写入并输出 BFINAL 尾块与格式尾部；可在不关闭流的情况下调用。 */
    finish(): void;
    /** 压缩时写出当前可用的编码结果并刷新基础流，不写流尾；解压时不执行操作。 */
    flush(): void;
    /**
     * 压缩流不支持定位，调用时抛出 EvalError。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param origin 定位起点（SeekOrigin），该流不支持查找时忽略。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    seek(offset: number, origin: any): number;
    /**
     * 压缩流不支持修改长度，调用时抛出 EvalError。
     * @param value 将被忽略的新长度值；该压缩流不支持修改长度并会直接抛出 EvalError。
     */
    setLength(value: number): void;
    /** 关闭或释放流：压缩模式先写完 BFINAL 与格式尾部，取消挂起异步读取，并按 leaveOpen 清理底层流与解码状态。 */
    [Symbol.dispose](): void;
}
//# sourceMappingURL=flate-stream.d.ts.map