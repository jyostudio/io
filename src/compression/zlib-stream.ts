import CompressionMode from "./compression-mode.js";
import FlateStream, { parseFlateStreamArgs, type FlateStreamOptions } from "./flate-stream.js";
import Stream from "../core/stream.js";
/** ZLibStream 构造选项（与 FlateStreamOptions 相同，支持 level）。 */
export type ZLibStreamOptions = FlateStreamOptions;
/**
 * 使用 ZLib（RFC 1950）格式压缩或解压流。
 * 头部校验 CMF/FLG，拒绝预设字典（FDICT），尾部校验 Adler32。
 */
export class ZLibStream extends FlateStream {
    /**
     * 初始化 ZLibStream 类的新实例。
     * 构造签名与 GZipStream 一致：第三参数为 boolean 时表示 leaveOpen，也可传入选项对象。
     * @param stream 底层基础流：压缩时接收 ZLib 输出，解压时提供 ZLib 输入。
     * @param mode 压缩写入或解压读取模式。
     * @param leaveOpen 关闭时是否保留基础流打开，默认 false；也可在选项对象中设置同名字段。
     * @param options 压缩级别、输入分块大小及累计解压输出上限等选项。
     */
    public constructor(stream: Stream, mode: CompressionMode | "compress" | "decompress", leaveOpen: boolean | ZLibStreamOptions = false, options?: ZLibStreamOptions) {
        const parsed = parseFlateStreamArgs(leaveOpen as boolean | Record<string, unknown>, options as Record<string, unknown> | undefined);
        super(stream, mode, parsed.leaveOpen, "zlib", parsed.options as FlateStreamOptions);
    }
}
export default ZLibStream;
