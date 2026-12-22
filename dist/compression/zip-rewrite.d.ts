import Stream from "../core/stream.js";
import { type ZipArchiveOptions, type ZipCompressionMethod, type ZipEncryption, type ZipPassword } from "./zip-archive.js";
/**
 * 转换回调观察到的顺序条目只读信息。
 * 带数据描述符的条目在数据读完前无法取得大小与 CRC，因此相关字段可能为 undefined。
 */
export interface ZipRewriteEntryInfo {
    /** 条目在归档内的完整相对路径名称（目录以“/”结尾）。 */
    readonly fullName: string;
    /** 该条目是否为目录条目（名称以“/”结尾）。 */
    readonly isDirectory: boolean;
    /** 原始压缩方法：0 表示 Store，8 表示 Deflate。 */
    readonly compressionMethod: ZipCompressionMethod;
    /** 原始条目的加密方式。 */
    readonly encryption: ZipEncryption;
    /** 原始压缩数据大小；顺序读取器尚未得知时为 undefined。 */
    readonly compressedSize: number | undefined;
    /** 原始未压缩数据大小；顺序读取器尚未得知时为 undefined。 */
    readonly uncompressedSize: number | undefined;
    /** 原始未压缩数据的 CRC32；顺序读取器尚未得知时为 undefined。 */
    readonly crc32: number | undefined;
    /** 原始最后修改时间（由本地文件头 DOS 时间与日期字段解码得到）。 */
    readonly lastWriteTime: Date;
    /** 原始条目注释；本地顺序解析阶段无法取得中央目录注释，当前通常为 undefined。 */
    readonly comment?: string;
}
/** 异步重写时转换回调可返回的替换数据源。 */
export type ZipRewriteReplacement = Uint8Array | string | Stream | AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
/** 异步转换回调的返回值：undefined/void 表示保留原条目，null 表示删除，其余值表示替换未压缩数据。 */
export type ZipRewriteTransformResult = void | null | ZipRewriteReplacement | PromiseLike<void | null | ZipRewriteReplacement>;
/**
 * 异步重写使用的转换回调签名；data 为原条目一次性异步解压数据视图。
 * 对 data 提前 break 或调用 return() 只结束该视图循环，不会取消底层条目；
 * 返回 undefined 时只复制底层尚未被消费的剩余数据，若已读取部分数据并希望完整保留应返回替换内容或不消费 data。
 * @param entry 当前条目的只读元数据。
 * @param data 只能按顺序消费一次的异步解压数据块。
 * @returns 保留剩余数据的 undefined、删除条目的 null、替换数据源或相应的异步结果。
 */
export type ZipRewriteTransform = (/** 当前条目的元数据。 */ entry: ZipRewriteEntryInfo, /** 只能顺序消费的异步解压数据。 */ data: AsyncIterable<Uint8Array>) => ZipRewriteTransformResult;
/** 同步重写时转换回调可返回的替换数据源（不支持 Promise 与 AsyncIterable）。 */
export type ZipRewriteSyncReplacement = Uint8Array | string | Stream | Iterable<Uint8Array>;
/** 同步转换回调的返回值：undefined/void 表示保留原条目，null 表示删除，其余值表示替换未压缩数据。 */
export type ZipRewriteSyncTransformResult = void | null | ZipRewriteSyncReplacement;
/**
 * 同步重写使用的转换回调签名；data 为原条目一次性同步解压数据视图。
 * 对 data 提前 break 或调用 return() 只结束该视图循环，不会取消底层条目；
 * 返回 undefined 时只复制底层尚未被消费的剩余数据，若已读取部分数据并希望完整保留应返回替换内容或不消费 data。
 * @param entry 当前条目的只读元数据。
 * @param data 只能按顺序消费一次的同步解压数据块。
 * @returns 保留剩余数据的 undefined、删除条目的 null 或同步替换数据源。
 */
export type ZipRewriteSyncTransform = (/** 当前条目的元数据。 */ entry: ZipRewriteEntryInfo, /** 只能顺序消费的同步解压数据。 */ data: Iterable<Uint8Array>) => ZipRewriteSyncTransformResult;
/**
 * ZIP 顺序重写选项。
 * 除重写专用字段外，其余字段与 ZipArchiveOptions 一致并透传给目标 ZipArchive.create，
 * 用于配置输出密码、加密方式、AES 版本、salt、强制 ZIP64 及后续归档级加密选项。
 */
export interface ZipRewriteOptions extends Omit<ZipArchiveOptions, "leaveOpen"> {
    /**
     * 是否在重写结束（包括异常结束）后保留调用方传入的 source 与 destination 打开。
     * 默认 true：不关闭调用方流；设为 false 时成功与失败路径都会尽力关闭两个调用方流。
     * 内部创建的条目写入流、输出背压流以及转换回调返回的替换 Stream 始终会被释放。
     */
    leaveOpen?: boolean;
    /**
     * 输入解密密码；省略时回退使用 options.password。
     * 当输入与输出密码不同时，可通过它单独指定输入密码，而 options.password 用于目标归档加密。
     */
    inputPassword?: ZipPassword;
    /** 单次写入与替换流读取的分块大小（字节），默认 65536；必须是正整数。 */
    chunkSize?: number;
    /** 可选取消信号；在条目边界、块边界以及异步读写前检查，已中止时抛出取消错误。 */
    signal?: AbortSignal;
}
/**
 * 异步顺序重写 ZIP：从不可定位的源流逐条读取本地记录，经可选回调筛选/替换后顺序写入目标流。
 * 回调返回 undefined 保留原条目未消费的剩余数据，返回 null 删除条目，
 * 返回 Uint8Array、字符串、Stream、AsyncIterable 或 Iterable 时以该内容替换未压缩数据；
 * 回调也可返回 Promise。目标条目保留原名称、目录标记、压缩方法、最后修改时间与可用注释。
 * 输出加密选项通过 options 透传给 ZipArchive.create。默认 leaveOpen 为 true，不关闭调用方流；
 * 设为 false 时无论成功或异常都会尽力关闭 source 与 destination。
 * @param source 顺序读取的原 ZIP 源流；只使用 readAsync，不要求 seek 或 length。
 * @param destination 接收新 ZIP 的目标流；只使用 writeAsync 顺序写入，不要求 seek。
 * @param options 可选重写与输出归档选项（密码、加密、AES 版本、ZIP64、leaveOpen、取消信号等）。
 * @param transform 可选转换回调，用于按条目决定保留、删除或替换未压缩数据。
 * @returns 重写完成后兑现的 Promise，读取、转换或写入失败时被拒绝。
 */
export declare function rewriteZipStream(source: Stream, destination: Stream, options?: ZipRewriteOptions, transform?: ZipRewriteTransform): Promise<void>;
/**
 * 同步顺序重写 ZIP：从不可定位的源流逐条读取本地记录，经可选同步回调筛选/替换后顺序写入目标流。
 * 回调返回 undefined 保留原条目未消费的剩余数据，返回 null 删除条目，
 * 返回 Uint8Array、字符串、Stream 或同步 Iterable 时替换未压缩数据；不支持 Promise 与 AsyncIterable。
 * 输出加密选项通过 options 透传给 ZipArchive.create。默认 leaveOpen 为 true，不关闭调用方流；
 * 设为 false 时无论成功或异常都会尽力关闭 source 与 destination。
 * @param source 顺序读取的原 ZIP 源流；只使用同步 read，不要求 seek 或 length。
 * @param destination 接收新 ZIP 的目标流；只使用同步 write 顺序写入，不要求 seek。
 * @param options 可选重写与输出归档选项（密码、加密、AES 版本、ZIP64、leaveOpen 等）。
 * @param transform 可选同步转换回调，用于按条目决定保留、删除或替换未压缩数据。
 */
export declare function rewriteZipStreamSync(source: Stream, destination: Stream, options?: ZipRewriteOptions, transform?: ZipRewriteSyncTransform): void;
//# sourceMappingURL=zip-rewrite.d.ts.map