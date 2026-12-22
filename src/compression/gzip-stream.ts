import CompressionMode from "./compression-mode.js";
import FlateStream, { parseFlateStreamArgs, type FlateStreamOptions } from "./flate-stream.js";
import type { CompressionLevelInput } from "./compression-level.js";
import Stream from "../core/stream.js";
import type { GzipHeaderOptions } from "./deflate-codec.js";
export type { GzipHeader, GzipHeaderOptions } from "./deflate-codec.js";
/** GZipStream 构造选项：支持 GZip 头部元数据与解压输入块大小。 */
export interface GZipStreamOptions extends GzipHeaderOptions {
    /** 解压时单次从底层流读取的压缩数据块大小，默认 16384。 */
    chunkSize?: number;
    /** 所有成员累计解压输出上限，默认不限制。 */
    maxOutputBytes?: number;
    /** 关闭 GZip 流时是否保留底层基础流打开，默认 false。 */
    leaveOpen?: boolean;
    /** 嵌套的 GZip 头部元数据选项（与顶层元数据字段等价）。 */
    gzip?: GzipHeaderOptions;
    /** 压缩级别；缺省为 optimal。 */
    level?: CompressionLevelInput;
}
/** 使用 GZip 格式压缩或解压流。 */
export default class GZipStream extends FlateStream {
    /**
     * 初始化 GZipStream 类的新实例。
     * 第三参数为 boolean 时沿用 leaveOpen 语义；也可直接传入选项对象或作为第四参数传入。
     * @param stream 底层基础流：压缩时接收 GZip 输出，解压时提供 GZip 输入。
     * @param mode 压缩写入或解压读取模式。
     * @param leaveOpen 关闭时是否保留基础流打开，默认 false；也可在选项对象中设置同名字段。
     * @param options GZip 头部元数据、压缩级别、输入分块大小及所有成员累计解压输出上限。
     */
    public constructor(stream: Stream, mode: CompressionMode | "compress" | "decompress", leaveOpen: boolean | GZipStreamOptions | FlateStreamOptions = false, options?: GZipStreamOptions | FlateStreamOptions) {
        const parsed = parseFlateStreamArgs(leaveOpen as boolean | Record<string, unknown>, options as Record<string, unknown> | undefined);
        const raw = parsed.options;
        const gzip: GzipHeaderOptions = {};
        if (raw.gzip && typeof raw.gzip === "object") {
            Object.assign(gzip, raw.gzip as GzipHeaderOptions);
        }
        const keys: Array<keyof GzipHeaderOptions> = ["mtime", "filename", "comment", "extra", "os", "xfl", "text", "headerCrc"];
        for (const key of keys) {
            if (raw[key] !== undefined) {
                (gzip as Record<string, unknown>)[key] = raw[key];
            }
        }
        const flat: FlateStreamOptions = {
            /** 解压时单次从底层流读取的压缩数据块大小，默认 16384。 */
            chunkSize: raw.chunkSize as number | undefined,
            /** 解压输出的最大字节数；超出时抛出 RangeError。 */
            maxOutputBytes: raw.maxOutputBytes as number | undefined,
            /** GZip 头部元数据（压缩模式）。 */
            gzip,
            /** 压缩级别与策略；缺省为 optimal。none/level0 会输出不压缩的 DEFLATE 存储块。 */
            level: (raw.level ?? (raw.gzip as Record<string, unknown> | undefined)?.level) as CompressionLevelInput | undefined
        };
        super(stream, mode, parsed.leaveOpen, "gzip", flat);
    }
}
