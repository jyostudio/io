import CompressionMode from "./compression-mode.js";
import FlateStream, { parseFlateStreamArgs, type FlateStreamOptions } from "./flate-stream.js";
import Stream from "../core/stream.js";
/** DeflateStream 构造选项（与 FlateStreamOptions 相同，支持 level）。 */
export type DeflateStreamOptions = FlateStreamOptions;
/** 使用 Deflate 格式压缩或解压流。 */
export default class DeflateStream extends FlateStream {
    /**
     * 初始化 DeflateStream 类的新实例。
     * 第三参数为 boolean 时沿用 leaveOpen 语义；也可直接传入选项对象或作为第四参数传入。
     * @param stream 底层基础流：压缩时接收 Deflate 输出，解压时提供 Deflate 输入。
     * @param mode 压缩写入或解压读取模式。
     * @param leaveOpen 关闭时是否保留基础流打开，默认 false；也可在选项对象中设置同名字段。
     * @param options 压缩级别、输入分块大小及累计解压输出上限等选项。
     */
    public constructor(stream: Stream, mode: CompressionMode | "compress" | "decompress", leaveOpen: boolean | DeflateStreamOptions = false, options?: DeflateStreamOptions) {
        const parsed = parseFlateStreamArgs(leaveOpen as boolean | Record<string, unknown>, options as Record<string, unknown> | undefined);
        super(stream, mode, parsed.leaveOpen, "deflate", parsed.options as FlateStreamOptions);
    }
}
