import CompressionMode from "./compression-mode.js";
import Stream from "../core/stream.js";
/** BrotliStream 的构造选项，控制输入分块、编码压缩参数与解压输出内存上限。 */
export interface BrotliStreamOptions {
    /** 解压时单次从底层流读取的压缩数据块大小，默认 16384。 */
    chunkSize?: number;
    /** 累计解压输出字节数上限，默认不限制。 */
    maxOutputBytes?: number;
    /** 关闭 Brotli 流时是否保留底层基础流打开，默认 false。 */
    leaveOpen?: boolean;
    /** 编码质量 0..11，默认 5。0 为仅存储；数值越大 LZ77 搜索越充分。 */
    quality?: number;
    /** 滑动窗口位数 10..24，默认 22（4 MiB 窗口）。 */
    lgwin?: number;
}
/**
 * 基于 RFC 7932 的 Brotli 压缩/解压流。
 *
 * 压缩模式先把小分块聚合到阈值，再以 LZ77 + Huffman 输出压缩元块；flush 输出当前可编码数据，finish 或释放写出流尾。
 * 解压模式按底层流分块增量解码，可通过 maxOutputBytes 限制累计输出，并在 readAsync 中响应 AbortSignal 与流关闭，取消或出错后保持终止状态。
 */
export default class BrotliStream extends Stream {
    #private;
    /**
     * 初始化 BrotliStream 类的新实例。
     * 第三参数可以是 leaveOpen 布尔值，也可以直接传入选项对象。
     * @param stream 底层基础流：压缩时接收压缩输出，解压时提供压缩输入。
     * @param mode 压缩写入或解压读取模式，可传枚举或对应字符串。
     * @param leaveOpen 关闭时是否保留基础流打开，默认为 false；或选项对象。
     * @param options BrotliStreamOptions：压缩质量、窗口位数、输入分块大小及解压累计输出上限。
     */
    constructor(stream: Stream, mode: CompressionMode | "compress" | "decompress", leaveOpen?: boolean, options?: BrotliStreamOptions);
    /**
     * 以 (stream, mode, options) 形式构造 Brotli 流，选项对象可同时设置 leaveOpen。
     * @param stream 底层基础流：压缩时接收压缩输出，解压时提供压缩输入。
     * @param mode 压缩写入或解压读取模式，可传枚举或对应字符串。
     * @param options BrotliStreamOptions：压缩质量、窗口位数、输入分块大小及解压累计输出上限。
     */
    constructor(stream: Stream, mode: CompressionMode | "compress" | "decompress", options?: BrotliStreamOptions);
    /**
     * 当前是否为未关闭的解压读取模式；Brotli 流始终不支持查找。
     * @returns 仅在流未关闭且处于解压模式时为 true。
     */
    get canRead(): boolean;
    /**
     * Brotli 压缩流不支持随机定位，恒返回 false。
     * @returns 始终为 false。
     */
    get canSeek(): boolean;
    /**
     * 当前是否为未关闭的压缩写入模式。
     * @returns 仅在流未关闭且处于压缩模式时为 true。
     */
    get canWrite(): boolean;
    /**
     * Brotli 压缩流没有可预先确定的长度，访问时抛出 EvalError。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    get length(): number;
    /**
     * Brotli 压缩流没有可查询的位置，访问时抛出 EvalError。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    get position(): number;
    /**
     * Brotli 压缩流不支持修改位置，赋值时抛出 EvalError。
     * @param _value 未使用的新值占位参数；该流不支持修改位置或长度。
     */
    set position(_value: number);
    /**
     * 同步读取解压字节：循环从底层流拉取压缩块并解码，直到填满目标或暂时无数据。
     * @param buffer 接收本次解压结果的字节数组。
     * @param offset buffer 中开始写入的字节偏移。
     * @param count 本次最多读取的未压缩字节数。
     * @returns 实际写入目标缓冲区的解压字节数；未取得数据时为 0。
     */
    read(buffer: Uint8Array, offset: number, count: number): number;
    /**
     * 异步读取解压字节：等待底层 readAsync，响应 AbortSignal 取消，并遵守累计输出上限。
     * @param buffer 接收读取结果或提供待写入数据的字节数组。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
     * @param signal 用于取消本次异步解压及底层等待的 AbortSignal。
     * @returns 解析为本次解压数据副本的 Promise；没有数据时得到空数组。
     */
    readAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<Uint8Array>;
    /**
     * 写入待压缩字节；输入先交给编码器，再把本次产生的压缩数据写到基础流。
     * @param buffer 接收读取结果或提供待写入数据的字节数组。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
     */
    write(buffer: Uint8Array, offset: number, count: number): void;
    /** 结束压缩写入并输出流尾；可在不关闭流的情况下调用。 */
    finish(): void;
    /** 压缩时写出当前可用的编码结果并刷新基础流，不写流尾；解压时不执行操作。 */
    flush(): void;
    /**
     * Brotli 流不支持随机定位。
     * @param _offset 未使用的偏移量占位参数；该流不支持查找。
     * @param _origin 未使用的定位起点占位参数；该流不支持查找。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    seek(_offset: number, _origin: any): number;
    /**
     * Brotli 压缩流不支持修改长度，调用时抛出 EvalError。
     * @param _value 未使用的新值占位参数；该流不支持修改位置或长度。
     */
    setLength(_value: number): void;
    /** 关闭或释放流：压缩模式先写完流尾，取消挂起读取，并按 leaveOpen 决定是否关闭基础流，同时清理编码器、解码器与错误状态。 */
    [Symbol.dispose](): void;
}
export { BrotliStream };
//# sourceMappingURL=brotli-stream.d.ts.map