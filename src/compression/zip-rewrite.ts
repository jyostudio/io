/**
 * ZIP 顺序流式重写模块。
 * 从仅支持顺序读取的源流按本地文件头逐条读取，经可选转换回调筛选或替换未压缩数据后，
 * 顺序写入新的 ZIP 目标流；整个过程中不缓存完整归档，也不要求输入或输出支持随机定位。
 */
import SeekOrigin from "../core/seek-origin.js";
import Stream from "../core/stream.js";
import ZipArchive, {
    type ZipArchiveOptions,
    type ZipCompressionMethod,
    type ZipEncryption,
    type ZipEntryOptions,
    type ZipPassword,
    type ZipSequentialAsyncEntry,
    type ZipSequentialEntry
} from "./zip-archive.js";

/** UTF-8 编码器，用于把字符串替换内容与文件名编码为 ZIP 字节。 */
const UTF8_ENCODER = new TextEncoder();
/** UTF-8 解码器，用于把可选注释字节还原为字符串。 */
const UTF8_DECODER = new TextDecoder("utf-8");
/** 重写时单次交给压缩写入器和输出背压层的建议分块大小（字节）。 */
const DEFAULT_CHUNK_SIZE = 65536;
/** ZIP Store 压缩方法编号。 */
const METHOD_STORE = 0;
/** ZIP Deflate 压缩方法编号。 */
const METHOD_DEFLATE = 8;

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

/** 内部解析后的重写配置。 */
interface ResolvedRewriteOptions {
    /** 是否保留调用方源流和目标流打开。 */
    leaveOpen: boolean;
    /** 单次写入与读取分块大小（字节）。 */
    chunkSize: number;
    /** 用于解密输入条目的密码；未指定时为 undefined。 */
    inputPassword: ZipPassword | undefined;
    /** 可选取消信号。 */
    signal: AbortSignal | undefined;
    /** 透传给目标 ZipArchive.create 的归档选项（已移除重写专用字段）。 */
    archiveOptions: Omit<ZipArchiveOptions, "leaveOpen">;
}

/**
 * 读取顺序条目对象上的最后修改时间字段。
 * 优先读取标准 lastWriteTime，同时兼容毫秒时间戳、lastModified 别名以及 DOS 原始时间字段。
 * @param entry 顺序读取器产出的条目对象。
 * @returns 可用的修改时间；没有相应字段时为 undefined。
 */
function readEntryLastWriteTime(entry: object): Date | undefined {
    const record = entry as Record<string, unknown>;
    for (const value of [record.lastWriteTime, record.lastModified]) {
        if (value instanceof Date && Number.isFinite(value.getTime()))
            return new Date(value.getTime());
        if (typeof value === "number" && Number.isFinite(value)) {
            const converted = new Date(value);
            if (!Number.isNaN(converted.getTime()))
                return converted;
        }
    }
    const dosTime = record.dosTime;
    const dosDate = record.dosDate;
    if (typeof dosTime === "number" && typeof dosDate === "number")
        return dosToDate(dosTime, dosDate);
    return undefined;
}

/**
 * 把 DOS 时间与日期字段还原为本地时区的 Date，与 ZIP 归档写入时的打包规则保持一致。
 * @param time DOS 格式的时间字段。
 * @param date DOS 格式的日期字段。
 * @returns 本地时区的修改时间。
 */
function dosToDate(time: number, date: number): Date {
    const year = 1980 + ((date >>> 9) & 0x7F);
    const month = ((date >>> 5) & 0x0F) || 1;
    const day = (date & 0x1F) || 1;
    const hours = (time >>> 11) & 0x1F;
    const minutes = (time >>> 5) & 0x3F;
    const seconds = (time & 0x1F) * 2;
    return new Date(year, month - 1, day, hours, minutes, seconds);
}

/**
 * 读取顺序条目对象上可选暴露的条目注释字段。
 * @param entry 顺序读取器产出的条目对象。
 * @returns 解码后的注释；没有注释时为 undefined。
 */
function readEntryComment(entry: object): string | undefined {
    const record = entry as Record<string, unknown>;
    if (typeof record.comment === "string")
        return record.comment;
    if (record.commentBytes instanceof Uint8Array)
        return UTF8_DECODER.decode(record.commentBytes);
    return undefined;
}

/**
 * 从顺序条目构造传给转换回调的只读信息快照。
 * @param entry 顺序读取器产出的条目对象。
 * @returns 可传给转换回调的条目快照。
 */
function buildEntryInfo(entry: ZipSequentialEntry | ZipSequentialAsyncEntry): ZipRewriteEntryInfo {
    const lastWriteTime = readEntryLastWriteTime(entry) ?? new Date(0);
    const comment = readEntryComment(entry);
    return {
        /** 条目在归档内的完整相对路径名称（目录以“/”结尾）。 */
        fullName: entry.fullName,
        /** 该条目是否为目录条目（名称以“/”结尾）。 */
        isDirectory: entry.isDirectory,
        /** 原始压缩方法：0 表示 Store，8 表示 Deflate。 */
        compressionMethod: entry.compressionMethod,
        /** 原始条目的加密方式。 */
        encryption: entry.encryption,
        /** 原始压缩数据大小；顺序读取器尚未得知时为 undefined。 */
        compressedSize: entry.compressedSize,
        /** 原始未压缩数据大小；顺序读取器尚未得知时为 undefined。 */
        uncompressedSize: entry.uncompressedSize,
        /** 原始未压缩数据的 CRC32；顺序读取器尚未得知时为 undefined。 */
        crc32: entry.crc32,
        /** 原始最后修改时间（由本地文件头 DOS 时间与日期字段解码得到）。 */
        lastWriteTime,
        /** 仅在存在注释时将其写入条目信息。 */
        ...(comment !== undefined ? {
            /** 原始条目注释；本地顺序解析阶段无法取得中央目录注释，当前通常为 undefined。 */
            comment
        } : {})
    };
}

/**
 * 根据顺序条目信息生成目标条目选项，保留名称、目录标记、压缩方法、最后修改时间与注释。
 * @param info 当前条目的只读信息。
 * @returns 用于创建目标条目的选项。
 */
function buildTargetEntryOptions(info: ZipRewriteEntryInfo): ZipEntryOptions {
    let compressionMethod: "store" | "deflate";
    if (info.compressionMethod === METHOD_STORE) {
        compressionMethod = "store";
    }
    else if (info.compressionMethod === METHOD_DEFLATE) {
        compressionMethod = "deflate";
    }
    else {
        throw new Error(`不支持的 ZIP 压缩方法：${String(info.compressionMethod)}。`);
    }
    const options: ZipEntryOptions = {
        /** 覆盖压缩方法；未指定时由 compressionLevel 推导（none → Store，其余 → Deflate）。 */
        compressionMethod
    };
    if (info.lastWriteTime instanceof Date && Number.isFinite(info.lastWriteTime.getTime()))
        options.lastWriteTime = new Date(info.lastWriteTime.getTime());
    if (typeof info.comment === "string")
        options.comment = info.comment;
    return options;
}

/**
 * 在取消信号已中止时抛出对应错误。
 * @param signal 可选的取消信号。
 */
function throwIfAborted(signal?: AbortSignal): void {
    if (!signal?.aborted)
        return;
    const reason = signal.reason;
    if (reason instanceof Error)
        throw reason;
    const error = new Error("ZIP 重写操作已取消。");
    error.name = "AbortError";
    throw error;
}

/**
 * 判断一个值是否为 PromiseLike（具有可调用的 then 方法）。
 * @param value 待判断的任意值。
 * @returns 值具有可调用的 then 方法时为 true。
 */
function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
    return (typeof value === "object" || typeof value === "function") && value !== null &&
        typeof (value as {
            /** 用于判定此值能否作为异步结果等待的方法。 */
            then?: unknown
        }).then === "function";
}

/**
 * 判断一个值是否实现异步迭代协议。
 * @param value 待判断的任意值。
 * @returns 对象提供异步迭代器工厂时为 true。
 */
function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
    return typeof value === "object" && value !== null &&
        typeof (value as {
            /** 待检查的异步迭代器工厂。 */
            [Symbol.asyncIterator]?: unknown
        })[Symbol.asyncIterator] === "function";
}

/**
 * 判断一个值是否实现同步迭代协议。
 * @param value 待判断的任意值。
 * @returns 对象提供同步迭代器工厂时为 true。
 */
function isSyncIterable(value: unknown): value is Iterable<unknown> {
    return typeof value === "object" && value !== null &&
        typeof (value as {
            /** 待检查的同步迭代器工厂。 */
            [Symbol.iterator]?: unknown
        })[Symbol.iterator] === "function";
}

/**
 * 校验数据块必须是 Uint8Array，否则抛出中文类型错误。
 * @param chunk 待校验的数据块。
 * @param label 错误消息中描述数据来源的中文标签。
 * @returns 无返回值；正常结束后可将数据块视为 Uint8Array。
 */
function assertChunk(chunk: unknown, label: string): asserts chunk is Uint8Array {
    if (!(chunk instanceof Uint8Array))
        throw new TypeError(`${label}的数据块必须是 Uint8Array。`);
}

/**
 * 为转换回调包装一个安全的异步迭代视图：提前 break 触发的 return() 只结束本次循环，
 * 不会取消底层顺序条目数据生成器，重写器仍可继续排空剩余数据以定位下一条目。
 * @param data 顺序读取器提供的原始异步数据迭代器。
 * @returns 仅代理读取、不转发提前结束请求的异步视图。
 */
function createSafeAsyncIterable(data: AsyncIterableIterator<Uint8Array>): AsyncIterableIterator<Uint8Array> {
    const view: AsyncIterableIterator<Uint8Array> = {
        /**
         * 返回视图自身，使其可被 for await 直接消费。
         * @returns 当前异步迭代视图。
         */
        [Symbol.asyncIterator]() { return view; },
        /**
         * 读取底层迭代器的下一块数据。
         * @returns 解析为下一块数据或结束标记的 Promise。
         */
        next() { return data.next(); },
        /**
         * 只结束当前循环视图，不向底层生成器发送取消信号。
         * @returns 立即解析为结束标记的 Promise。
         */
        return() { return Promise.resolve({
            /** 标记迭代器已结束。 */
            done: true,
            /** 结束迭代时不再返回数据块。 */
            value: undefined
        }); }
    };
    return view;
}

/**
 * 为转换回调包装一个安全的同步迭代视图：提前 break 触发的 return() 只结束本次循环，
 * 不会取消底层顺序条目数据生成器，重写器仍可继续排空剩余数据以定位下一条目。
 * @param data 顺序读取器提供的原始同步数据迭代器。
 * @returns 仅代理读取、不转发提前结束请求的同步视图。
 */
function createSafeIterable(data: IterableIterator<Uint8Array>): IterableIterator<Uint8Array> {
    const view: IterableIterator<Uint8Array> = {
        /**
         * 返回视图自身，使其可被 for-of 直接消费。
         * @returns 当前同步迭代视图。
         */
        [Symbol.iterator]() { return view; },
        /**
         * 读取底层迭代器的下一块数据。
         * @returns 下一块数据或结束标记。
         */
        next() { return data.next(); },
        /**
         * 只结束当前循环视图，不向底层生成器发送取消信号。
         * @returns 表示迭代完成的结果。
         */
        return() { return {
            /** 标记迭代器已结束。 */
            done: true,
            /** 结束迭代时不再返回数据块。 */
            value: undefined
        }; }
    };
    return view;
}

/**
 * 校验并解析重写选项，拆分重写专用字段与透传给 ZipArchive 的归档选项。
 * @param options 调用方传入的可选重写配置。
 * @returns 已填入默认值的重写配置和归档选项。
 */
function resolveRewriteOptions(options?: ZipRewriteOptions): ResolvedRewriteOptions {
    if (options !== undefined && (typeof options !== "object" || options === null))
        throw new TypeError("“options”必须是选项对象。");
    const source = options ?? {} as ZipRewriteOptions;
    const {
        leaveOpen = true,
        chunkSize = DEFAULT_CHUNK_SIZE,
        inputPassword,
        signal,
        ...archiveOptions
    } = source;
    if (typeof leaveOpen !== "boolean")
        throw new TypeError("“leaveOpen”必须是布尔值。");
    if (typeof chunkSize !== "number" || !Number.isSafeInteger(chunkSize) || chunkSize <= 0)
        throw new RangeError("“chunkSize”必须是正整数。");
    if (signal !== undefined && (typeof signal !== "object" || signal === null || typeof (signal as AbortSignal).aborted !== "boolean"))
        throw new TypeError("“signal”必须是有效的 AbortSignal。");
    return {
        /** 是否保留调用方源流和目标流打开。 */
        leaveOpen,
        /** 单次写入与读取分块大小（字节）。 */
        chunkSize,
        /** 用于解密输入条目的密码；未指定时为 undefined。 */
        inputPassword: inputPassword ?? source.password,
        /** 可选取消信号。 */
        signal,
        /** 透传给目标 ZipArchive.create 的归档选项（已移除重写专用字段）。 */
        archiveOptions: archiveOptions as Omit<ZipArchiveOptions, "leaveOpen">
    };
}

/**
 * 校验调用方传入的源流、目标流以及两者不能为同一流。
 * @param source 顺序读取的原 ZIP 源流。
 * @param destination 顺序写入的新 ZIP 目标流。
 */
function validateStreams(source: Stream, destination: Stream): void {
    if (!(source instanceof Stream))
        throw new TypeError("“source”必须是 Stream。");
    if (!(destination instanceof Stream))
        throw new TypeError("“destination”必须是 Stream。");
    if (source === destination)
        throw new RangeError("ZIP 重写的源流与目标流不能是同一个流。");
    if (!source.canRead)
        throw new EvalError("ZIP 重写源流不支持读取。");
    if (!destination.canWrite)
        throw new EvalError("ZIP 重写目标流不支持写入。");
}

/**
 * 当目标流支持定位时清空既有内容，确保重写结果不会残留旧尾部；不可定位时从当前位置追加。
 * @param destination 新 ZIP 的写入目标流。
 */
function resetDestinationIfSeekable(destination: Stream): void {
    if (!destination.canSeek)
        return;
    destination.seek(0, SeekOrigin.begin);
    destination.setLength(0);
}

/**
 * 把 Uint8Array 字节块按 chunkSize 切片同步写入 ZIP 条目写入器。
 * @param writer ZIP 条目写入流。
 * @param chunk 待写入的未压缩数据块。
 * @param chunkSize 每次写入的最大字节数。
 * @param signal 可选取消信号，在每片写入前检查。
 */
function writeChunkSync(writer: Stream, chunk: Uint8Array, chunkSize: number, signal?: AbortSignal): void {
    for (let offset = 0; offset < chunk.length; offset += chunkSize) {
        throwIfAborted(signal);
        const length = Math.min(chunkSize, chunk.length - offset);
        writer.write(chunk, offset, length);
    }
}

/**
 * 把 Uint8Array 字节块按 chunkSize 切片写入条目写入器，并在每片写入后等待输出泵刷新以施加背压。
 * @param writer ZIP 条目写入流。
 * @param chunk 待写入的未压缩数据块。
 * @param chunkSize 每次写入的最大字节数。
 * @param pump 内部异步输出泵，用于把同步写入帧转交目标 writeAsync 并等待背压。
 * @param signal 可选取消信号。
 * @returns 所有切片写完后兑现的 Promise。
 */
async function writeChunkAsync(writer: Stream, chunk: Uint8Array, chunkSize: number, pump: AsyncWritePumpStream, signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal);
    for (let offset = 0; offset < chunk.length; offset += chunkSize) {
        const length = Math.min(chunkSize, chunk.length - offset);
        writer.write(chunk, offset, length);
        await pump.flushPending(signal);
        throwIfAborted(signal);
    }
}

/**
 * 异步写出一段连续字节直到目标 writeAsync 接受全部数据，兼容返回字节数、返回字节数组或不返回值的实现。
 * @param target 实际接收字节的目标流。
 * @param chunk 待写入的完整字节块。
 * @param signal 可选取消信号。
 * @returns 目标接收全部字节后兑现的 Promise。
 */
async function writeAllAsync(target: Stream, chunk: Uint8Array, signal?: AbortSignal): Promise<void> {
    let offset = 0;
    while (offset < chunk.length) {
        throwIfAborted(signal);
        const slice = chunk.subarray(offset);
        let result: unknown;
        try {
            result = signal
                ? await target.writeAsync(slice, 0, slice.length, signal)
                : await target.writeAsync(slice, 0, slice.length);
        }
        catch (error) {
            if (error instanceof Error)
                throw error;
            throw new Error(`ZIP 输出流异步写入失败：${String(error)}`);
        }
        if (result instanceof Error)
            throw result;
        if (typeof result === "number") {
            if (!Number.isInteger(result) || result <= 0 || result > slice.length)
                throw new Error("ZIP 输出流异步写入返回了无效的字节数。");
            offset += result;
        }
        else if (result === undefined || result === null) {
            offset += slice.length;
        }
        else if (result instanceof Uint8Array) {
            if (result.length === 0 && slice.length > 0)
                throw new Error("ZIP 输出流异步写入未接受任何数据。");
            if (result.length > slice.length)
                throw new Error("ZIP 输出流异步写入返回的字节数超出请求长度。");
            offset += result.length;
        }
        else {
            throw new Error("ZIP 输出流异步写入返回了不支持的结果类型。");
        }
    }
}

/**
 * 从替换流异步读取一块数据到指定缓冲区；返回 0 表示到达流末尾。
 * @param stream 转换回调返回的替换输入流。
 * @param buffer 用于接收读取数据的可复用缓冲区。
 * @param signal 可选取消信号。
 * @returns 解析为实际读取字节数的 Promise，流末尾为 0。
 */
async function readStreamChunkAsync(stream: Stream, buffer: Uint8Array, signal?: AbortSignal): Promise<number> {
    throwIfAborted(signal);
    let result: unknown;
    try {
        result = signal
            ? await stream.readAsync(buffer, 0, buffer.length, signal)
            : await stream.readAsync(buffer, 0, buffer.length);
    }
    catch (error) {
        if (error instanceof Error)
            throw error;
        throw new Error(`ZIP 替换流异步读取失败：${String(error)}`);
    }
    if (result instanceof Error)
        throw result;
    if (typeof result === "number") {
        if (!Number.isInteger(result) || result < 0 || result > buffer.length)
            throw new Error("ZIP 替换流异步读取返回了无效的字节数。");
        return result;
    }
    if (result instanceof Uint8Array) {
        if (result.length > buffer.length)
            throw new Error("ZIP 替换流异步读取返回的数据超出请求长度。");
        if (result.length > 0)
            buffer.set(result, 0);
        return result.length;
    }
    if (result === undefined || result === null)
        return 0;
    throw new Error("ZIP 替换流异步读取返回了不支持的结果类型。");
}

/**
 * 从替换流同步读取一块数据到指定缓冲区；返回 0 表示到达流末尾。
 * @param stream 转换回调返回的替换输入流。
 * @param buffer 用于接收读取数据的可复用缓冲区。
 * @returns 实际读取的字节数；到达流末尾时为 0。
 */
function readStreamChunkSync(stream: Stream, buffer: Uint8Array): number {
    const result = stream.read(buffer, 0, buffer.length);
    if (!Number.isInteger(result) || result < 0 || result > buffer.length)
        throw new Error("ZIP 替换流读取返回了无效的字节数。");
    return result;
}

/**
 * 同步关闭一个 Stream，异常由调用方按当前错误上下文处理。
 * @param stream 待关闭的流。
 */
function closeStreamSync(stream: Stream): void {
    stream.close();
}

/**
 * 异步关闭一个 Stream：优先等待 closeAsync，缺失时回退到同步 close（兼容只重写 close 或释放方法的流）。
 * @param stream 待关闭的流。
 * @returns 关闭操作完成后兑现的 Promise。
 */
async function closeStreamAsync(stream: Stream): Promise<void> {
    const candidate = (stream as unknown as {
        /** 流实现可选提供的异步关闭方法。 */
        closeAsync?: unknown
    }).closeAsync;
    if (typeof candidate === "function") {
        await (candidate as
            /**
             * 以当前流作为接收者执行异步关闭。
             * @returns 关闭完成时兑现的 Promise。
             */
            () => Promise<void>
        ).call(stream);
        return;
    }
    stream.close();
}

/**
 * 同步刷新目标流。
 * @param destination 新 ZIP 的输出目标流。
 */
function flushDestinationSync(destination: Stream): void {
    destination.flush();
}

/**
 * 异步刷新目标流，等待派生流的 flushAsync 完成。
 * @param destination 新 ZIP 的输出目标流。
 * @returns 目标流完成刷新后兑现的 Promise。
 */
async function flushDestinationAsync(destination: Stream): Promise<void> {
    await destination.flushAsync();
}

/**
 * 同步把原条目的未压缩数据流复制到条目写入器，并在结束后关闭写入器写出描述符与尾部。
 * @param writer 目标 ZIP 条目写入流。
 * @param data 顺序读取器提供的未压缩数据迭代器。
 * @param chunkSize 每次写入的最大字节数。
 * @param signal 可选取消信号。
 */
function writeEntryDataSync(writer: Stream, data: Iterable<Uint8Array>, chunkSize: number, signal?: AbortSignal): void {
    for (const chunk of data) {
        throwIfAborted(signal);
        assertChunk(chunk, "ZIP 条目");
        writeChunkSync(writer, chunk, chunkSize, signal);
    }
    writer.close();
}

/**
 * 异步把原条目的未压缩数据流复制到条目写入器，逐块刷新输出泵并最终关闭写入器。
 * @param writer 目标 ZIP 条目写入流。
 * @param data 顺序读取器提供的异步未压缩数据迭代器。
 * @param pump 内部异步输出泵。
 * @param chunkSize 每次写入的最大字节数。
 * @param signal 可选取消信号。
 * @returns 原条目的剩余数据复制完毕后兑现的 Promise。
 */
async function writeEntryDataAsync(writer: Stream, data: AsyncIterable<Uint8Array>, pump: AsyncWritePumpStream, chunkSize: number, signal?: AbortSignal): Promise<void> {
    for await (const chunk of data) {
        throwIfAborted(signal);
        assertChunk(chunk, "ZIP 条目");
        await writeChunkAsync(writer, chunk, chunkSize, pump, signal);
    }
    writer.close();
    await pump.flushPending(signal);
}

/**
 * 把同步转换回调返回的替换数据（字节数组、字符串、Stream 或同步可迭代块）写入条目写入器。
 * 返回的 Stream 会在读取完成或失败后关闭。
 * @param writer 目标 ZIP 条目写入流。
 * @param replacement 转换回调返回的非空替换数据源。
 * @param chunkSize 每次读取或写入的最大字节数。
 * @param signal 可选取消信号。
 */
function writeReplacementSync(writer: Stream, replacement: unknown, chunkSize: number, signal?: AbortSignal): void {
    if (typeof replacement === "string") {
        writeChunkSync(writer, UTF8_ENCODER.encode(replacement), chunkSize, signal);
        return;
    }
    if (replacement instanceof Uint8Array) {
        writeChunkSync(writer, replacement, chunkSize, signal);
        return;
    }
    if (replacement instanceof Stream) {
        const buffer = new Uint8Array(chunkSize);
        let completed = false;
        try {
            while (true) {
                throwIfAborted(signal);
                const count = readStreamChunkSync(replacement, buffer);
                if (count <= 0)
                    break;
                writeChunkSync(writer, buffer.subarray(0, count), chunkSize, signal);
            }
            completed = true;
        }
        finally {
            try {
                closeStreamSync(replacement);
            }
            catch (error) {
                if (completed)
                    throw error;
            }
        }
        return;
    }
    if (isPromiseLike(replacement))
        throw new TypeError("同步重写不支持转换回调返回 Promise；请使用 rewriteZipStream。");
    if (isAsyncIterable(replacement) && !isSyncIterable(replacement))
        throw new TypeError("同步重写不支持 AsyncIterable 替换内容；请使用 rewriteZipStream。");
    if (isSyncIterable(replacement)) {
        for (const chunk of replacement) {
            throwIfAborted(signal);
            if (isPromiseLike(chunk))
                throw new TypeError("同步重写不支持异步数据块替换内容；请使用 rewriteZipStream。");
            assertChunk(chunk, "ZIP 替换 Iterable");
            writeChunkSync(writer, chunk, chunkSize, signal);
        }
        return;
    }
    throw new TypeError("ZIP 重写回调返回了不支持的替换数据类型；应返回 Uint8Array、字符串、Stream、AsyncIterable 或 Iterable。");
}

/**
 * 把异步转换回调返回的替换数据（字节数组、字符串、Stream、AsyncIterable 或 Iterable）逐块写入条目写入器。
 * 返回的 Stream 会在读取完成或失败后异步关闭；异步可迭代对象在提前结束时会调用其迭代器 return()。
 * @param writer 目标 ZIP 条目写入流。
 * @param replacement 转换回调返回的非空替换数据源。
 * @param pump 内部异步输出泵。
 * @param chunkSize 每次读取或写入的最大字节数。
 * @param signal 可选取消信号。
 * @returns 替换内容写完后兑现的 Promise。
 */
async function writeReplacementAsync(writer: Stream, replacement: unknown, pump: AsyncWritePumpStream, chunkSize: number, signal?: AbortSignal): Promise<void> {
    if (typeof replacement === "string") {
        await writeChunkAsync(writer, UTF8_ENCODER.encode(replacement), chunkSize, pump, signal);
        return;
    }
    if (replacement instanceof Uint8Array) {
        await writeChunkAsync(writer, replacement, chunkSize, pump, signal);
        return;
    }
    if (replacement instanceof Stream) {
        const buffer = new Uint8Array(chunkSize);
        let completed = false;
        try {
            while (true) {
                const count = await readStreamChunkAsync(replacement, buffer, signal);
                if (count <= 0)
                    break;
                await writeChunkAsync(writer, buffer.subarray(0, count), chunkSize, pump, signal);
            }
            completed = true;
        }
        finally {
            try {
                await closeStreamAsync(replacement);
            }
            catch (error) {
                if (completed)
                    throw error;
            }
        }
        return;
    }
    if (isAsyncIterable(replacement)) {
        for await (const chunk of replacement) {
            throwIfAborted(signal);
            assertChunk(chunk, "ZIP 替换 AsyncIterable");
            await writeChunkAsync(writer, chunk, chunkSize, pump, signal);
        }
        return;
    }
    if (isSyncIterable(replacement)) {
        for (const chunk of replacement) {
            throwIfAborted(signal);
            assertChunk(chunk, "ZIP 替换 Iterable");
            await writeChunkAsync(writer, chunk, chunkSize, pump, signal);
        }
        return;
    }
    throw new TypeError("ZIP 重写回调返回了不支持的替换数据类型；应返回 Uint8Array、字符串、Stream、AsyncIterable 或 Iterable。");
}

/**
 * 异步输出泵：向 ZIP 写入器提供同步 write 接口，把每次写入复制入队，
 * 再由 flushPending 逐块调用真实目标流的 writeAsync 并等待背压与取消。
 */
class AsyncWritePumpStream extends Stream {
    /** 实际接收 ZIP 字节的目标流。 */
    readonly #target: Stream;
    /** 待发送给目标流的字节块队列。 */
    #queue: Uint8Array[] = [];
    /** 队列中下一块待发送数据的下标。 */
    #head = 0;
    /** 已由同步写入接口接收的总字节数。 */
    #writtenBytes = 0;
    /** 是否已关闭或放弃当前输出泵。 */
    #closed = false;

    /**
     * 创建绑定目标流的异步输出泵。
     * @param target 实际接收 ZIP 字节的目标流。
     */
    public constructor(target: Stream) {
        super();
        this.#target = target;
    }

    /**
     * 输出泵不支持读取。
     * @returns 始终为 false。
     */
    public override get canRead(): boolean { return false; }
    /**
     * 输出泵仅支持顺序追加写入，不支持定位。
     * @returns 始终为 false。
     */
    public override get canSeek(): boolean { return false; }
    /**
     * 输出泵在关闭或放弃前可继续写入。
     * @returns 输出泵仍可接收字节时为 true。
     */
    public override get canWrite(): boolean { return !this.#closed; }
    /**
     * 返回已被输出泵接收的总字节数。
     * @returns 已经接收的累计字节数。
     */
    public override get length(): number { return this.#writtenBytes; }
    /**
     * 返回输出泵当前写入位置（等于已接收总字节数）。
     * @returns 与累计接收字节数相等的位置。
     */
    public override get position(): number { return this.#writtenBytes; }
    /**
     * 输出泵不支持设置位置。
     * @param _value 未使用的新位置占位参数。
     */
    public override set position(_value: number) { throw new EvalError("ZIP 异步输出泵不支持设置写入位置。"); }
    /**
     * 输出泵不支持读取。
     * @param _buffer 未使用的目标缓冲区占位参数。
     * @param _offset 未使用的偏移量占位参数。
     * @param _count 未使用的读取长度占位参数。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    public override read(_buffer: Uint8Array, _offset: number, _count: number): number {
        throw new EvalError("ZIP 异步输出泵不支持读取。");
    }
    /**
     * 同步接收一段 ZIP 输出字节并复制入队，等待后续 flushPending 发送。
     * @param buffer 提供待写入数据的字节数组。
     * @param offset 待写入区间的起始偏移。
     * @param count 待写入的字节数。
     */
    public override write(buffer: Uint8Array, offset: number, count: number): void {
        if (!(buffer instanceof Uint8Array))
            throw new TypeError("“buffer”必须是 Uint8Array。");
        if (!Number.isInteger(offset) || !Number.isInteger(count) || offset < 0 || count < 0 || offset + count > buffer.length)
            throw new RangeError("“offset”和“count”超出范围。");
        if (this.#closed)
            throw new Error("ZIP 异步输出泵已关闭。");
        if (count === 0)
            return;
        this.#queue.push(buffer.slice(offset, offset + count));
        this.#writtenBytes += count;
    }
    /** 输出泵刷新为空操作，真实刷新由调用方在队列发送完毕后执行。 */
    public override flush(): void { /* 队列由 flushPending 与目标流 flushAsync 处理 */ }
    /**
     * 输出泵不支持定位。
     * @param _offset 未使用的偏移量占位参数。
     * @param _origin 未使用的定位起点占位参数。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    public override seek(_offset: number, _origin: SeekOrigin): number {
        throw new EvalError("ZIP 异步输出泵不支持随机定位。");
    }
    /**
     * 输出泵不支持设置长度。
     * @param _value 未使用的新长度占位参数。
     */
    public override setLength(_value: number): void {
        throw new EvalError("ZIP 异步输出泵不支持设置长度。");
    }
    /**
     * 关闭或释放输出泵并丢弃尚未发送的队列；不关闭真实目标流。
     */
    public override [Symbol.dispose](): void {
        this.discard();
    }
    /**
     * 丢弃尚未发送的队列并标记输出泵关闭；可重复调用。
     */
    public discard(): void {
        this.#queue = [];
        this.#head = 0;
        this.#closed = true;
    }
    /**
     * 逐块等待真实目标流的 writeAsync 完成，把队列中已接收的 ZIP 字节按顺序发送并施加背压。
     * 目标写入失败时丢弃剩余队列并向上抛出原始错误。
     * @param signal 可选取消信号。
     * @returns 待写队列排空后兑现的 Promise。
     */
    public async flushPending(signal?: AbortSignal): Promise<void> {
        while (this.#head < this.#queue.length) {
            throwIfAborted(signal);
            const chunk = this.#queue[this.#head];
            try {
                await writeAllAsync(this.#target, chunk, signal);
            }
            catch (error) {
                this.discard();
                throw error;
            }
            this.#head++;
        }
        this.#queue = [];
        this.#head = 0;
    }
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
export async function rewriteZipStream(
    source: Stream,
    destination: Stream,
    options?: ZipRewriteOptions,
    transform?: ZipRewriteTransform
): Promise<void> {
    const resolved = resolveRewriteOptions(options);
    validateStreams(source, destination);
    const pump = new AsyncWritePumpStream(destination);
    let failure: unknown = undefined;
    try {
        resetDestinationIfSeekable(destination);
        const archive = ZipArchive.create(pump, true, resolved.archiveOptions);
        const inputOptions: Pick<ZipArchiveOptions, "password" | "leaveOpen"> = {
            /** 以选项对象作为第三参数时指定 leaveOpen；缺省 false。 */
            leaveOpen: true,
            /** 仅在指定输入口令时传给顺序读取器。 */
            ...(resolved.inputPassword !== undefined ? {
                /** 默认密码（读取加密条目或创建加密条目时使用）。 */
                password: resolved.inputPassword
            } : {})
        };
        for await (const entry of ZipArchive.readSequentialAsync(source, inputOptions)) {
            throwIfAborted(resolved.signal);
            const info = buildEntryInfo(entry);
            const decision: unknown = transform
                ? await transform(info, createSafeAsyncIterable(entry.data))
                : undefined;
            if (decision === null)
                continue;
            throwIfAborted(resolved.signal);
            const outputEntry = archive.createEntry(info.fullName, buildTargetEntryOptions(info));
            const writer = outputEntry.open();
            if (decision === undefined) {
                await writeEntryDataAsync(writer, entry.data, pump, resolved.chunkSize, resolved.signal);
                continue;
            }
            await writeReplacementAsync(writer, decision, pump, resolved.chunkSize, resolved.signal);
            writer.close();
            await pump.flushPending(resolved.signal);
        }
        archive.close();
        await pump.flushPending(resolved.signal);
        pump.discard();
        await flushDestinationAsync(destination);
    }
    catch (error) {
        failure = error;
        throw error;
    }
    finally {
        pump.discard();
        let cleanupError: unknown = undefined;
        if (!resolved.leaveOpen) {
            try {
                await closeStreamAsync(destination);
            }
            catch (error) {
                cleanupError = error;
            }
            try {
                await closeStreamAsync(source);
            }
            catch (error) {
                if (cleanupError === undefined)
                    cleanupError = error;
            }
        }
        if (failure === undefined && cleanupError !== undefined)
            throw cleanupError;
    }
}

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
export function rewriteZipStreamSync(
    source: Stream,
    destination: Stream,
    options?: ZipRewriteOptions,
    transform?: ZipRewriteSyncTransform
): void {
    const resolved = resolveRewriteOptions(options);
    validateStreams(source, destination);
    let failure: unknown = undefined;
    try {
        resetDestinationIfSeekable(destination);
        const archive = ZipArchive.create(destination, true, resolved.archiveOptions);
        const inputOptions: Pick<ZipArchiveOptions, "password" | "leaveOpen"> = {
            /** 以选项对象作为第三参数时指定 leaveOpen；缺省 false。 */
            leaveOpen: true,
            /** 仅在指定输入口令时传给顺序读取器。 */
            ...(resolved.inputPassword !== undefined ? {
                /** 默认密码（读取加密条目或创建加密条目时使用）。 */
                password: resolved.inputPassword
            } : {})
        };
        for (const entry of ZipArchive.readSequential(source, inputOptions)) {
            throwIfAborted(resolved.signal);
            const info = buildEntryInfo(entry);
            let decision: unknown = undefined;
            if (transform) {
                decision = transform(info, createSafeIterable(entry.data));
                if (isPromiseLike(decision))
                    throw new TypeError("同步重写不支持转换回调返回 Promise；请使用 rewriteZipStream。");
            }
            if (decision === null)
                continue;
            throwIfAborted(resolved.signal);
            const outputEntry = archive.createEntry(info.fullName, buildTargetEntryOptions(info));
            const writer = outputEntry.open();
            if (decision === undefined) {
                writeEntryDataSync(writer, entry.data, resolved.chunkSize, resolved.signal);
                continue;
            }
            writeReplacementSync(writer, decision, resolved.chunkSize, resolved.signal);
            writer.close();
        }
        archive.close();
        flushDestinationSync(destination);
    }
    catch (error) {
        failure = error;
        throw error;
    }
    finally {
        let cleanupError: unknown = undefined;
        if (!resolved.leaveOpen) {
            try {
                closeStreamSync(destination);
            }
            catch (error) {
                cleanupError = error;
            }
            try {
                closeStreamSync(source);
            }
            catch (error) {
                if (cleanupError === undefined)
                    cleanupError = error;
            }
        }
        if (failure === undefined && cleanupError !== undefined)
            throw cleanupError;
    }
}
