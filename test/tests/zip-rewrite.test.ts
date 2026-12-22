import { describe, it, expect } from "../runner";
import MemoryStream from "../../src/core/memory-stream";
import SeekOrigin from "../../src/core/seek-origin";
import Stream from "../../src/core/stream";
import ZipArchive, { ZipArchiveMode, type ZipArchiveOptions, type ZipEntryOptions } from "../../src/compression/zip-archive";
import {
    rewriteZipStream,
    rewriteZipStreamSync,
    type ZipRewriteEntryInfo
} from "../../src/compression/zip-rewrite";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * 把字符串编码为 UTF-8 字节。
 * @param text 待编码文本。
 */
function encodeText(text: string): Uint8Array {
    return textEncoder.encode(text);
}

/**
 * 把 UTF-8 字节解码为字符串。
 * @param bytes 待解码字节。
 */
function decodeText(bytes: Uint8Array): string {
    return textDecoder.decode(bytes);
}

/**
 * 拼接多个字节块为一个连续数组。
 * @param chunks 按顺序拼接的字节块列表。
 */
function concatBytes(...chunks: Uint8Array[]): Uint8Array {
    let total = 0;
    for (const chunk of chunks) total += chunk.length;
    const result = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.length;
    }
    return result;
}

/**
 * 断言两个字节数组逐字节相等。
 * @param actual 实际字节。
 * @param expected 期望字节。
 * @param message 失败时附加的中文说明。
 */
function expectBytesEqual(actual: Uint8Array, expected: Uint8Array, message: string = ""): void {
    expect(actual.length).toBe(expected.length);
    for (let i = 0; i < actual.length; i++) {
        if (actual[i] !== expected[i])
            throw new Error(`${message} 字节不匹配，索引 ${i}: ${actual[i]} !== ${expected[i]}`);
    }
}

/**
 * 断言同步操作抛出异常并返回异常对象。
 * @param action 需要执行并检查抛错的同步函数。
 */
function captureSyncError(action: () => void): Error {
    try {
        action();
    }
    catch (error) {
        return error instanceof Error ? error : new Error(String(error));
    }
    throw new Error("期望同步操作抛出异常，但操作正常完成。");
}

/**
 * 断言异步操作拒绝并返回异常对象。
 * @param action 需要执行并检查拒绝的异步函数。
 */
async function captureAsyncError(action: () => Promise<unknown>): Promise<Error> {
    try {
        await action();
    }
    catch (error) {
        return error instanceof Error ? error : new Error(String(error));
    }
    throw new Error("期望异步操作被拒绝，但操作正常完成。");
}

/**
 * 断言错误消息包含指定中文片段。
 * @param error 捕获到的错误对象。
 * @param fragment 期望出现在消息中的片段。
 */
function expectMessageContains(error: Error, fragment: string): void {
    if (!error.message.includes(fragment))
        throw new Error(`错误消息未包含“${fragment}”，实际消息：${error.message}`);
}

/** 不可定位的写入收集流，用于验证只追加顺序输出。 */
class NonSeekSink extends Stream {
    /** 已写入的字节块副本列表。 */
    public chunks: Uint8Array[] = [];
    /** 流是否已被关闭或释放。 */
    public closed = false;
    /** 同步 write 调用的累计次数。 */
    public writes = 0;
    /** 单次同步 write 接收的最大字节数。 */
    public maxWrite = 0;
    /** 当前累计写入长度。 */
    #length = 0;

    /** 创建空的不可定位写入流。 */
    public constructor() {
        super();
    }

    /** 返回全部已写入字节的连续副本。 */
    public get bytes(): Uint8Array {
        return concatBytes(...this.chunks);
    }

    /** 不可定位收集流不支持读取。 */
    public override get canRead(): boolean { return false; }
    /** 关闭前可继续写入。 */
    public override get canWrite(): boolean { return !this.closed; }
    /** 明确声明不支持随机定位。 */
    public override get canSeek(): boolean { return false; }
    /** 返回当前累计写入字节数。 */
    public override get length(): number { return this.#length; }
    /** 返回当前写入位置（等于累计字节数）。 */
    public override get position(): number { return this.#length; }
    /**
     * 不可定位输出流不支持设置位置。
     * @param _value 未使用的新位置占位参数。
     */
    public override set position(_value: number) { throw new EvalError("不可定位写入流不支持设置位置。"); }
    /**
     * 不可定位收集流不支持读取。
     * @param _buffer 未使用的目标缓冲区占位参数。
     * @param _offset 未使用的偏移量占位参数。
     * @param _count 未使用的读取长度占位参数。
     */
    public override read(_buffer: Uint8Array, _offset: number, _count: number): number {
        throw new EvalError("不可定位写入流不支持读取。");
    }
    /**
     * 同步追加一段字节并复制保存。
     * @param buffer 提供待写入字节的缓冲区。
     * @param offset 待写入区间的起始偏移。
     * @param count 待写入的字节数。
     */
    public override write(buffer: Uint8Array, offset: number, count: number): void {
        if (this.closed)
            throw new Error("目标写入流已关闭。");
        if (count === 0)
            return;
        this.chunks.push(buffer.slice(offset, offset + count));
        this.#length += count;
        this.writes++;
        if (count > this.maxWrite)
            this.maxWrite = count;
    }
    /** 刷新为空操作，收集数据已保存在内存块列表中。 */
    public override flush(): void { /* 无需刷新 */ }
    /**
     * 不可定位收集流不支持查找。
     * @param _offset 未使用的偏移量占位参数。
     * @param _origin 未使用的定位起点占位参数。
     */
    public override seek(_offset: number, _origin: SeekOrigin): number {
        throw new EvalError("不可定位写入流不支持查找。");
    }
    /**
     * 不可定位收集流不支持设置长度。
     * @param _value 未使用的新长度占位参数。
     */
    public override setLength(_value: number): void {
        throw new EvalError("不可定位写入流不支持设置长度。");
    }
    /** 释放流并标记关闭，但保留已收集字节便于测试检查。 */
    public override [Symbol.dispose](): void {
        this.closed = true;
    }
}

/** 不可定位的顺序读取流，禁止查询长度、位置与定位。 */
class NonSeekSource extends Stream {
    /** 完整源字节内容。 */
    protected readonly sourceBytes: Uint8Array;
    /** 当前读取偏移。 */
    protected sourcePosition = 0;
    /** 单次同步或异步读取最多返回的字节数上限。 */
    public readonly readCap: number;
    /** 流是否已关闭。 */
    public closed = false;
    /** read 调用次数。 */
    public reads = 0;
    /** 累计已从源读取的字节数。 */
    public bytesRead = 0;

    /**
     * 用给定 ZIP 字节创建不可定位顺序读取流。
     * @param bytes 完整 ZIP 字节内容。
     * @param readCap 单次读取允许返回的最大字节数。
     */
    public constructor(bytes: Uint8Array, readCap: number = 37) {
        super();
        this.sourceBytes = bytes;
        this.readCap = readCap;
    }

    /** 关闭前可读。 */
    public override get canRead(): boolean { return !this.closed; }
    /** 只读流不支持写入。 */
    public override get canWrite(): boolean { return false; }
    /** 明确声明不支持随机定位。 */
    public override get canSeek(): boolean { return false; }
    /** 禁止查询长度，验证顺序重写不依赖 length。 */
    public override get length(): number { throw new Error("禁止查询不可定位源流长度。"); }
    /** 禁止查询位置，验证顺序重写不依赖 position。 */
    public override get position(): number { throw new Error("禁止查询不可定位源流位置。"); }
    /**
     * 禁止设置位置。
     * @param _value 未使用的新位置占位参数。
     */
    public override set position(_value: number) { throw new Error("禁止设置不可定位源流位置。"); }
    /**
     * 从源读取一小段字节。
     * @param buffer 接收数据的缓冲区。
     * @param offset 接收数据的起始偏移。
     * @param count 最多读取的字节数。
     */
    public override read(buffer: Uint8Array, offset: number, count: number): number {
        if (this.closed)
            throw new Error("源读取流已关闭。");
        const available = this.sourceBytes.length - this.sourcePosition;
        const n = Math.min(count, this.readCap, available);
        if (n <= 0)
            return 0;
        buffer.set(this.sourceBytes.subarray(this.sourcePosition, this.sourcePosition + n), offset);
        this.sourcePosition += n;
        this.reads++;
        this.bytesRead += n;
        return n;
    }
    /**
     * 只读流不支持写入。
     * @param _buffer 未使用的数据缓冲区占位参数。
     * @param _offset 未使用的偏移量占位参数。
     * @param _count 未使用的写入长度占位参数。
     */
    public override write(_buffer: Uint8Array, _offset: number, _count: number): void {
        throw new EvalError("只读源流不支持写入。");
    }
    /** 刷新为空操作。 */
    public override flush(): void { /* 无需刷新 */ }
    /**
     * 不可定位源流禁止查找。
     * @param _offset 未使用的偏移量占位参数。
     * @param _origin 未使用的定位起点占位参数。
     */
    public override seek(_offset: number, _origin: SeekOrigin): number {
        throw new Error("禁止定位不可定位源流。");
    }
    /**
     * 只读源流不支持设置长度。
     * @param _value 未使用的新长度占位参数。
     */
    public override setLength(_value: number): void {
        throw new Error("只读源流不支持设置长度。");
    }
    /** 释放源流并标记已关闭。 */
    public override [Symbol.dispose](): void {
        this.closed = true;
    }
}

/** 仅实现 readAsync 的不可定位异步源流，同步 read 一律抛错。 */
class AsyncOnlySource extends NonSeekSource {
    /**
     * 创建仅异步可读的源流。
     * @param bytes 完整 ZIP 字节内容。
     * @param readCap 单次异步读取允许返回的最大字节数。
     */
    public constructor(bytes: Uint8Array, readCap: number = 1024) {
        super(bytes, readCap);
    }

    /** 禁止同步读取，确保异步重写只走 readAsync。 */
    public override read(): never {
        throw new Error("禁止同步读取异步源流。");
    }

    /**
     * 异步读取一块 ZIP 数据，交替返回 Uint8Array 副本与写入缓冲区的字节数，覆盖两种合法约定。
     * @param buffer 接收数据的缓冲区。
     * @param offset 接收数据的起始偏移。
     * @param count 最多读取的字节数。
     */
    public override async readAsync(buffer: Uint8Array, offset: number, count: number): Promise<Uint8Array | number> {
        if (this.closed)
            throw new Error("源读取流已关闭。");
        await Promise.resolve();
        const available = this.sourceBytes.length - this.sourcePosition;
        const n = Math.min(count, this.readCap, available);
        if (n <= 0)
            return 0;
        buffer.set(this.sourceBytes.subarray(this.sourcePosition, this.sourcePosition + n), offset);
        this.sourcePosition += n;
        this.reads++;
        this.bytesRead += n;
        return this.reads % 2 === 1 ? buffer.slice(offset, offset + n) : n;
    }

    /** 异步关闭源流并标记关闭。 */
    public async closeAsync(): Promise<void> {
        this.closed = true;
    }
}

/** 仅支持 writeAsync 的不可定位异步目标流，同步 write 一律抛错并记录调用。 */
class AsyncOnlySink extends Stream {
    /** 已写入的字节块副本列表。 */
    public chunks: Uint8Array[] = [];
    /** 流是否已关闭。 */
    public closed = false;
    /** 同步 write 被调用的次数（应保持为 0）。 */
    public syncWriteCalls = 0;
    /** 异步 writeAsync 成功写入的调用次数。 */
    public asyncWriteCalls = 0;
    /** 单次成功异步写入接收的最大字节数。 */
    public maxWrite = 0;
    /** 曾经同时处于写入中的最大调用数（串行背压应为 1）。 */
    public maxActive = 0;
    /** 每次异步写入的模拟延迟毫秒数。 */
    public delayMs = 0;
    /** 在第几次异步写入尝试时故意抛错；undefined 表示不失败。 */
    public failAt: number | undefined = undefined;
    /** 每次成功写入后的可选回调，用于观测背压水位。 */
    public onWritten: ((sink: AsyncOnlySink) => void) | undefined = undefined;
    /** 当前累计写入字节数。 */
    #length = 0;
    /** 当前正在执行的异步写入数量。 */
    #active = 0;

    /** 创建空的异步专用写入流。 */
    public constructor() {
        super();
    }

    /** 返回全部已写入字节的连续副本。 */
    public get bytes(): Uint8Array {
        return concatBytes(...this.chunks);
    }

    /** 异步目标流不支持读取。 */
    public override get canRead(): boolean { return false; }
    /** 关闭前可继续异步写入。 */
    public override get canWrite(): boolean { return !this.closed; }
    /** 异步目标流仅支持顺序追加。 */
    public override get canSeek(): boolean { return false; }
    /** 返回已成功写入的字节总数。 */
    public override get length(): number { return this.#length; }
    /** 返回当前写入位置（等于已写入字节总数）。 */
    public override get position(): number { return this.#length; }
    /**
     * 异步目标流不支持设置位置。
     * @param _value 未使用的新位置占位参数。
     */
    public override set position(_value: number) { throw new EvalError("异步目标流不支持设置位置。"); }
    /**
     * 异步目标流不支持读取。
     * @param _buffer 未使用的目标缓冲区占位参数。
     * @param _offset 未使用的偏移量占位参数。
     * @param _count 未使用的读取长度占位参数。
     */
    public override read(_buffer: Uint8Array, _offset: number, _count: number): number {
        throw new EvalError("异步目标流不支持读取。");
    }
    /**
     * 同步 write 被禁用，确保异步重写通过 writeAsync 施加背压。
     * @param _buffer 未使用的数据缓冲区占位参数。
     * @param _offset 未使用的偏移量占位参数。
     * @param _count 未使用的写入长度占位参数。
     */
    public override write(_buffer: Uint8Array, _offset: number, _count: number): void {
        this.syncWriteCalls++;
        throw new EvalError("异步目标流禁止同步写入。");
    }
    /**
     * 异步写入一段字节并模拟延迟，返回成功写入的字节数。
     * @param buffer 提供待写入数据的字节数组。
     * @param offset 待写入区间的起始偏移。
     * @param count 待写入的字节数。
     */
    public override async writeAsync(buffer: Uint8Array, offset: number, count: number): Promise<number> {
        if (this.closed)
            throw new Error("异步目标流已关闭。");
        if (!Number.isInteger(offset) || !Number.isInteger(count) || offset < 0 || count < 0 || offset + count > buffer.length)
            throw new RangeError("异步目标流写入区间越界。");
        if (count === 0)
            return 0;
        this.#active++;
        if (this.#active > this.maxActive)
            this.maxActive = this.#active;
        try {
            if (this.delayMs > 0)
                await new Promise<void>(resolve => setTimeout(resolve, this.delayMs));
            else
                await Promise.resolve();
            if (this.failAt !== undefined && this.asyncWriteCalls >= this.failAt)
                throw new Error("目标异步写入失败。");
            this.chunks.push(buffer.slice(offset, offset + count));
            this.#length += count;
            this.asyncWriteCalls++;
            if (count > this.maxWrite)
                this.maxWrite = count;
            this.onWritten?.(this);
            return count;
        }
        finally {
            this.#active--;
        }
    }
    /** 刷新为空操作。 */
    public override flush(): void { /* 无需刷新 */ }
    /**
     * 异步目标流不支持定位。
     * @param _offset 未使用的偏移量占位参数。
     * @param _origin 未使用的定位起点占位参数。
     */
    public override seek(_offset: number, _origin: SeekOrigin): number {
        throw new EvalError("异步目标流不支持随机定位。");
    }
    /**
     * 异步目标流不支持设置长度。
     * @param _value 未使用的新长度占位参数。
     */
    public override setLength(_value: number): void {
        throw new EvalError("异步目标流不支持设置长度。");
    }
    /** 释放异步目标流并标记关闭，但保留字节便于检查。 */
    public override [Symbol.dispose](): void {
        this.closed = true;
    }
    /** 异步关闭目标流并标记关闭。 */
    public async closeAsync(): Promise<void> {
        this.closed = true;
    }
}

/** 由 Python zipfile 写入不可寻址流生成的标准 ZIP：两个条目均带经典 16/12 字节 DataDescriptor。 */
const DATA_DESCRIPTOR_ZIP = Uint8Array.from([
    80, 75, 3, 4, 20, 0, 8, 0, 0, 0, 19, 136, 150, 93, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 12, 0, 0, 0,
    100, 100, 45, 115, 116, 111, 114, 101, 46, 116, 120, 116, 100, 101, 115, 99, 114, 105, 112, 116,
    111, 114, 32, 115, 116, 111, 114, 101, 32, 100, 97, 116, 97, 80, 75, 7, 8, 187, 93, 142, 243, 21,
    0, 0, 0, 21, 0, 0, 0, 80, 75, 3, 4, 20, 0, 8, 0, 8, 0, 19, 136, 150, 93, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 14, 0, 0, 0, 100, 100, 45, 100, 101, 102, 108, 97, 116, 101, 46, 116, 120, 116, 75,
    73, 45, 78, 46, 202, 44, 40, 201, 47, 82, 72, 73, 77, 203, 73, 44, 73, 85, 72, 73, 44, 73, 84,
    4, 242, 70, 37, 208, 36, 0, 80, 75, 7, 8, 251, 238, 185, 20, 31, 0, 0, 0, 44, 1, 0, 0, 80, 75,
    1, 2, 20, 3, 20, 0, 8, 0, 0, 0, 19, 136, 150, 93, 187, 93, 142, 243, 21, 0, 0, 0, 21, 0, 0, 0,
    12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 128, 1, 0, 0, 0, 0, 100, 100, 45, 115, 116, 111, 114, 101,
    46, 116, 120, 116, 80, 75, 1, 2, 20, 3, 20, 0, 8, 0, 8, 0, 19, 136, 150, 93, 251, 238, 185, 20,
    31, 0, 0, 0, 44, 1, 0, 0, 14, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 128, 1, 79, 0, 0, 0, 100, 100,
    45, 100, 101, 102, 108, 97, 116, 101, 46, 116, 120, 116, 80, 75, 5, 6, 0, 0, 0, 0, 2, 0, 2, 0,
    118, 0, 0, 0, 170, 0, 0, 0, 0, 0
]);

/** 测试用 ZIP 条目描述。 */
interface FixtureEntrySpec {
    /** 条目完整名称；以“/”结尾时表示目录。 */
    name: string;
    /** 条目未压缩数据；字符串按 UTF-8 编码，省略时为空。 */
    data?: Uint8Array | string;
    /** 传给 ZipArchive.addEntry 的条目选项。 */
    options?: ZipEntryOptions;
}

/**
 * 通过不可定位输出构造带 ZIP64/DataDescriptor 结构的测试 ZIP。
 * @param entries 按顺序写入的条目列表。
 * @param archiveOptions 可选的归档级密码、加密与 ZIP64 选项。
 */
function buildZip(entries: FixtureEntrySpec[], archiveOptions?: ZipArchiveOptions): Uint8Array {
    const sink = new NonSeekSink();
    const archive = new ZipArchive(sink, ZipArchiveMode.create, true, archiveOptions);
    for (const spec of entries) {
        const data = spec.data === undefined
            ? new Uint8Array(0)
            : typeof spec.data === "string" ? encodeText(spec.data) : spec.data;
        archive.addEntry(spec.name, data, spec.options ?? {});
    }
    archive.close();
    return sink.bytes;
}

/**
 * 读取归档内指定条目的完整未压缩数据，并在结束后关闭条目读取流。
 * @param archive 已打开的 ZIP 归档。
 * @param name 条目完整名称。
 * @param password 条目可选密码。
 */
function readEntryData(archive: ZipArchive, name: string, password?: string): Uint8Array {
    const entry = archive.getEntry(name);
    if (!entry)
        throw new Error(`归档中缺少条目：${name}`);
    const stream = entry.open(password);
    const chunks: Uint8Array[] = [];
    const buffer = new Uint8Array(257);
    try {
        while (true) {
            const n = stream.read(buffer, 0, buffer.length);
            if (n <= 0)
                break;
            chunks.push(buffer.slice(0, n));
        }
    }
    finally {
        stream.close();
    }
    return concatBytes(...chunks);
}

/**
 * 探测当前顺序读取器是否在条目对象上暴露可选的 lastWriteTime 与 comment 字段。
 * @param bytes 用于探测的 ZIP 字节内容。
 */
async function probeSequentialMetadata(bytes: Uint8Array): Promise<{ lastWriteTime: boolean; comment: boolean }> {
    for await (const entry of ZipArchive.readSequentialAsync(new NonSeekSource(bytes), { leaveOpen: true })) {
        const record = entry as unknown as Record<string, unknown>;
        return {
            lastWriteTime: record.lastWriteTime instanceof Date,
            comment: typeof record.comment === "string"
        };
    }
    return { lastWriteTime: false, comment: false };
}

describe("ZIP 顺序流式重写", () => {
    it("异步重写应保留 Store/Deflate、目录、空文件与可用的时间/注释元数据", async () => {
        const directoryTime = new Date(2020, 0, 2, 3, 4, 6);
        const storeTime = new Date(2021, 4, 6, 7, 8, 10);
        const deflateTime = new Date(2022, 8, 10, 11, 12, 14);
        const payload = encodeText("deflate 中文载荷 ".repeat(400));
        const sourceBytes = buildZip([
            { name: "docs/", data: new Uint8Array(0), options: { compressionMethod: 0, lastWriteTime: directoryTime, comment: "目录注释" } },
            { name: "docs/store.txt", data: encodeText("store 数据\0\u0007\b"), options: { compressionMethod: 0, lastWriteTime: storeTime, comment: "原样保留的注释" } },
            { name: "docs/deflate.bin", data: payload, options: { compressionMethod: 8, lastWriteTime: deflateTime, comment: "压缩注释" } },
            { name: "empty.txt", data: new Uint8Array(0), options: { compressionMethod: 0, lastWriteTime: storeTime, comment: "空文件" } },
            { name: "empty-deflate.bin", data: new Uint8Array(0), options: { compressionMethod: 8, lastWriteTime: deflateTime } }
        ]);
        const commentSupported = (await probeSequentialMetadata(sourceBytes)).comment;
        const source = new NonSeekSource(sourceBytes);
        const destination = new NonSeekSink();
        const observed: ZipRewriteEntryInfo[] = [];
        await rewriteZipStream(source, destination, undefined, (info) => {
            observed.push(info);
            return undefined;
        });
        // 默认 leaveOpen 为 true：不关闭调用方传入的源流与目标流。
        expect(source.closed).toBe(false);
        expect(destination.closed).toBe(false);
        expect(observed.map(item => item.fullName).join("|")).toBe("docs/|docs/store.txt|docs/deflate.bin|empty.txt|empty-deflate.bin");
        expect(observed[0].isDirectory).toBe(true);
        expect(observed[1].compressionMethod).toBe(0);
        expect(observed[2].compressionMethod).toBe(8);
        expect(observed[0].encryption).toBe("none");
        const reader = new ZipArchive(destination.bytes, ZipArchiveMode.read, true);
        try {
            expect(reader.entries.map(entry => entry.fullName).join("|")).toBe("docs/|docs/store.txt|docs/deflate.bin|empty.txt|empty-deflate.bin");
            expect(reader.entries[0].isDirectory).toBe(true);
            expect(reader.entries[1].isDirectory).toBe(false);
            expect(reader.entries[1].compressionMethod).toBe(0);
            expect(reader.entries[2].compressionMethod).toBe(8);
            expect(reader.entries[3].compressionMethod).toBe(0);
            expect(reader.entries[4].compressionMethod).toBe(8);
            expectBytesEqual(readEntryData(reader, "docs/store.txt"), encodeText("store 数据\0\u0007\b"), "store");
            expectBytesEqual(readEntryData(reader, "docs/deflate.bin"), payload, "deflate");
            expect(readEntryData(reader, "empty.txt").length).toBe(0);
            expect(readEntryData(reader, "empty-deflate.bin").length).toBe(0);
            expect(readEntryData(reader, "docs/").length).toBe(0);
            // 最后修改时间来自本地文件头，必须在重写后原样保留。
            expect(reader.entries[0].lastWriteTime.getTime()).toBe(directoryTime.getTime());
            expect(reader.entries[1].lastWriteTime.getTime()).toBe(storeTime.getTime());
            expect(reader.entries[2].lastWriteTime.getTime()).toBe(deflateTime.getTime());
            // 条目注释位于中央目录，仅当顺序读取器未来暴露可选注释字段时验证保留。
            if (commentSupported) {
                expect(reader.entries[0].comment).toBe("目录注释");
                expect(reader.entries[1].comment).toBe("原样保留的注释");
                expect(reader.entries[2].comment).toBe("压缩注释");
                expect(reader.entries[3].comment).toBe("空文件");
            }
        }
        finally {
            reader.close();
        }
        // 输出还能通过顺序读取器完整读回。
        const sequentialNames: string[] = [];
        const sequentialData: Uint8Array[] = [];
        for (const entry of ZipArchive.readSequential(new NonSeekSource(destination.bytes), { leaveOpen: true })) {
            sequentialNames.push(entry.fullName);
            const chunks: Uint8Array[] = [];
            for (const chunk of entry.data) chunks.push(chunk);
            sequentialData.push(concatBytes(...chunks));
        }
        expect(sequentialNames.join("|")).toBe("docs/|docs/store.txt|docs/deflate.bin|empty.txt|empty-deflate.bin");
        expectBytesEqual(sequentialData[2], payload, "顺序读回 deflate");
    });

    it("异步转换回调应支持删除、保留以及 Uint8Array/string/Stream/AsyncIterable/Iterable 替换", async () => {
        const sourceBytes = buildZip([
            { name: "keep.txt", data: "保留原内容", options: { compressionMethod: 8 } },
            { name: "keep-default.txt", data: "缺省返回 undefined 也保留", options: { compressionMethod: 0 } },
            { name: "delete.txt", data: "将被删除", options: { compressionMethod: 8 } },
            { name: "bytes.bin", data: "旧字节", options: { compressionMethod: 0 } },
            { name: "text.txt", data: "旧文本", options: { compressionMethod: 8 } },
            { name: "stream.txt", data: "旧流内容", options: { compressionMethod: 8 } },
            { name: "async.txt", data: "旧异步内容", options: { compressionMethod: 0 } },
            { name: "async-stream.txt", data: "旧异步流转内容", options: { compressionMethod: 8 } },
            { name: "iter.txt", data: "旧迭代内容", options: { compressionMethod: 8 } },
            { name: "consume-delete.txt", data: "先消费再删除 ".repeat(200), options: { compressionMethod: 8 } },
            { name: "partial.txt", data: "部分读取后替换 ".repeat(700), options: { compressionMethod: 0 } },
            { name: "promise.txt", data: "旧 Promise 内容", options: { compressionMethod: 8 } }
        ]);
        const source = new NonSeekSource(sourceBytes);
        const destination = new NonSeekSink();
        const observed: string[] = [];
        let consumeDeleteBytes = 0;
        let partialBreakBytes = 0;
        const replacementBytes = Uint8Array.from([0, 1, 2, 3, 254, 255]);
        const streamReplacement = new MemoryStream(encodeText("来自 Stream 的替换内容"));
        await rewriteZipStream(source, destination, { leaveOpen: true }, async (info, data) => {
            observed.push(info.fullName);
            switch (info.fullName) {
                case "keep.txt":
                case "keep-default.txt":
                    return undefined;
                case "delete.txt":
                    return null;
                case "bytes.bin":
                    return replacementBytes;
                case "text.txt":
                    return "替换为中文文本 🚀";
                case "stream.txt":
                    return streamReplacement;
                case "async.txt":
                    return (async function* () {
                        yield encodeText("异步 ");
                        await Promise.resolve();
                        yield encodeText("生成器");
                    })();
                case "async-stream.txt":
                    return new AsyncOnlySource(encodeText("仅 readAsync 的替换流"), 5);
                case "iter.txt":
                    return [encodeText("同步 "), encodeText("迭代块")];
                case "consume-delete.txt":
                    for await (const chunk of data) consumeDeleteBytes += chunk.length;
                    return null;
                case "partial.txt":
                    for await (const chunk of data) {
                        partialBreakBytes += chunk.length;
                        break;
                    }
                    return "部分读取后完整替换";
                case "promise.txt":
                    return Promise.resolve("Promise 替换结果");
                default:
                    return undefined;
            }
        });
        expect(observed.length).toBe(12);
        expect(consumeDeleteBytes).toBe(encodeText("先消费再删除 ".repeat(200)).length);
        expect(partialBreakBytes > 0).toBe(true);
        const reader = new ZipArchive(destination.bytes, ZipArchiveMode.read, true);
        try {
            expect(reader.entries.map(entry => entry.fullName).join("|")).toBe("keep.txt|keep-default.txt|bytes.bin|text.txt|stream.txt|async.txt|async-stream.txt|iter.txt|partial.txt|promise.txt");
            expect(decodeText(readEntryData(reader, "keep.txt"))).toBe("保留原内容");
            expect(decodeText(readEntryData(reader, "keep-default.txt"))).toBe("缺省返回 undefined 也保留");
            expect(reader.getEntry("delete.txt")).toBe(undefined);
            expect(reader.getEntry("consume-delete.txt")).toBe(undefined);
            expectBytesEqual(readEntryData(reader, "bytes.bin"), replacementBytes, "Uint8Array 替换");
            expect(decodeText(readEntryData(reader, "text.txt"))).toBe("替换为中文文本 🚀");
            expect(decodeText(readEntryData(reader, "stream.txt"))).toBe("来自 Stream 的替换内容");
            expect(decodeText(readEntryData(reader, "async.txt"))).toBe("异步 生成器");
            expect(decodeText(readEntryData(reader, "async-stream.txt"))).toBe("仅 readAsync 的替换流");
            expect(decodeText(readEntryData(reader, "iter.txt"))).toBe("同步 迭代块");
            expect(decodeText(readEntryData(reader, "partial.txt"))).toBe("部分读取后完整替换");
            expect(decodeText(readEntryData(reader, "promise.txt"))).toBe("Promise 替换结果");
            // 替换数据不改变原条目的压缩方法。
            expect(reader.getEntry("bytes.bin")!.compressionMethod).toBe(0);
            expect(reader.getEntry("text.txt")!.compressionMethod).toBe(8);
            expect(reader.getEntry("iter.txt")!.compressionMethod).toBe(8);
            expect(reader.getEntry("async.txt")!.compressionMethod).toBe(0);
        }
        finally {
            reader.close();
        }
    });

    it("同步重写应支持保留、删除、字节/文本/流/同步迭代替换并拒绝异步返回值", async () => {
        const sourceBytes = buildZip([
            { name: "keep.txt", data: "同步保留", options: { compressionMethod: 8 } },
            { name: "remove.txt", data: "同步删除", options: { compressionMethod: 0 } },
            { name: "bytes.bin", data: "旧", options: { compressionMethod: 0 } },
            { name: "text.txt", data: "旧", options: { compressionMethod: 8 } },
            { name: "stream.txt", data: "旧", options: { compressionMethod: 0 } },
            { name: "iter.txt", data: "旧", options: { compressionMethod: 8 } }
        ]);
        const source = new NonSeekSource(sourceBytes);
        const destination = new NonSeekSink();
        rewriteZipStreamSync(source, destination, undefined, (info) => {
            switch (info.fullName) {
                case "remove.txt":
                    return null;
                case "bytes.bin":
                    return Uint8Array.from([9, 8, 7, 6]);
                case "text.txt":
                    return "同步中文替换";
                case "stream.txt":
                    return new MemoryStream(encodeText("同步流替换"));
                case "iter.txt":
                    return (function* () {
                        yield encodeText("同步 ");
                        yield encodeText("生成器");
                    })();
                default:
                    return undefined;
            }
        });
        expect(source.closed).toBe(false);
        expect(destination.closed).toBe(false);
        const reader = new ZipArchive(destination.bytes, ZipArchiveMode.read, true);
        try {
            expect(reader.entries.map(entry => entry.fullName).join("|")).toBe("keep.txt|bytes.bin|text.txt|stream.txt|iter.txt");
            expect(decodeText(readEntryData(reader, "keep.txt"))).toBe("同步保留");
            expectBytesEqual(readEntryData(reader, "bytes.bin"), Uint8Array.from([9, 8, 7, 6]), "同步字节替换");
            expect(decodeText(readEntryData(reader, "text.txt"))).toBe("同步中文替换");
            expect(decodeText(readEntryData(reader, "stream.txt"))).toBe("同步流替换");
            expect(decodeText(readEntryData(reader, "iter.txt"))).toBe("同步 生成器");
        }
        finally {
            reader.close();
        }
        // leaveOpen=false 时同步版本也应关闭调用方源流与目标流。
        const closingSource = new NonSeekSource(sourceBytes);
        const closingSink = new NonSeekSink();
        rewriteZipStreamSync(closingSource, closingSink, { leaveOpen: false }, undefined);
        expect(closingSource.closed).toBe(true);
        expect(closingSink.closed).toBe(true);
        // 同步版本拒绝 Promise 与 AsyncIterable 替换。
        const promiseError = await captureAsyncError(async () => {
            rewriteZipStreamSync(new NonSeekSource(sourceBytes), new NonSeekSink(), undefined, () => Promise.resolve("x") as never);
        });
        expectMessageContains(promiseError, "Promise");
        const asyncIterError = await captureAsyncError(async () => {
            rewriteZipStreamSync(new NonSeekSource(sourceBytes), new NonSeekSink(), undefined, () => (async function* () {
                yield encodeText("x");
            })() as never);
        });
        expectMessageContains(asyncIterError, "AsyncIterable");
    });

    it("加密输入可通过密码解密，输出加密选项应透传给目标 ZipArchive", async () => {
        const plainStore = encodeText("加密归档中的 Store 内容 ".repeat(80));
        const plainDeflate = encodeText("encrypted deflate payload ".repeat(600));
        const encryptedBytes = buildZip([
            { name: "secret-store.bin", data: plainStore, options: { compressionMethod: 0 } },
            { name: "secret-deflate.bin", data: plainDeflate, options: { compressionMethod: 8 } }
        ], { password: "in-secret", encryption: "zipcrypto" });
        const observedEncryption: string[] = [];
        const plainSink = new NonSeekSink();
        await rewriteZipStream(new AsyncOnlySource(encryptedBytes), plainSink, {
            password: "in-secret",
            encryption: "none",
            leaveOpen: true
        }, (info) => {
            observedEncryption.push(info.encryption);
            return undefined;
        });
        expect(observedEncryption.join("|")).toBe("zipcrypto|zipcrypto");
        const plainReader = new ZipArchive(plainSink.bytes, ZipArchiveMode.read, true);
        try {
            expect(plainReader.entries.length).toBe(2);
            expect(plainReader.entries[0].encryption).toBe("none");
            expect(plainReader.entries[1].encryption).toBe("none");
            expectBytesEqual(readEntryData(plainReader, "secret-store.bin"), plainStore, "解密 store");
            expectBytesEqual(readEntryData(plainReader, "secret-deflate.bin"), plainDeflate, "解密 deflate");
        }
        finally {
            plainReader.close();
        }
        // 使用相同密码同时解密输入并加密输出。
        const zipCryptoOut = new NonSeekSink();
        await rewriteZipStream(new NonSeekSource(encryptedBytes), zipCryptoOut, {
            password: "in-secret",
            leaveOpen: true
        });
        const zipCryptoReader = new ZipArchive(zipCryptoOut.bytes, ZipArchiveMode.read, true, { password: "in-secret" });
        try {
            expect(zipCryptoReader.entries[0].encryption).toBe("zipcrypto");
            expectBytesEqual(readEntryData(zipCryptoReader, "secret-store.bin"), plainStore, "重加密 store");
            expectBytesEqual(readEntryData(zipCryptoReader, "secret-deflate.bin"), plainDeflate, "重加密 deflate");
        }
        finally {
            zipCryptoReader.close();
        }
        // 输出 AES-256 AE-2 选项透传，输入与输出密码可通过 inputPassword 分离。
        const aesOut = new NonSeekSink();
        await rewriteZipStream(new AsyncOnlySource(encryptedBytes), aesOut, {
            inputPassword: "in-secret",
            password: "out-secret",
            encryption: "aes256",
            aesVersion: 2,
            leaveOpen: true
        });
        const aesWithoutPassword = new ZipArchive(aesOut.bytes, ZipArchiveMode.read, true);
        try {
            expect(aesWithoutPassword.entries[0].encryption).toBe("aes256");
            const noPassError = captureSyncError(() => readEntryData(aesWithoutPassword, "secret-store.bin"));
            expectMessageContains(noPassError, "密码");
        }
        finally {
            aesWithoutPassword.close();
        }
        const aesReader = new ZipArchive(aesOut.bytes, ZipArchiveMode.read, true, { password: "out-secret" });
        try {
            expect(aesReader.entries.length).toBe(2);
            expect(aesReader.entries[0].encryption).toBe("aes256");
            expect(aesReader.entries[0].aesVersion).toBe(2);
            expect(aesReader.entries[1].encryption).toBe("aes256");
            expect(aesReader.entries[1].aesVersion).toBe(2);
            expectBytesEqual(readEntryData(aesReader, "secret-store.bin"), plainStore, "AES 输出 store");
            expectBytesEqual(readEntryData(aesReader, "secret-deflate.bin"), plainDeflate, "AES 输出 deflate");
        }
        finally {
            aesReader.close();
        }
        // 错误密码应导致明确失败，且不向目标写入空归档。
        const failedSink = new NonSeekSink();
        const wrongPassError = await captureAsyncError(async () => {
            await rewriteZipStream(new AsyncOnlySource(encryptedBytes), failedSink, {
                password: "wrong-secret",
                encryption: "none",
                leaveOpen: true
            });
        });
        expectMessageContains(wrongPassError, "密码");
        expect(failedSink.length).toBe(0);
    });

    it("仅异步源与异步目标应正确背压、串行写入并遵守 leaveOpen 与异常关闭语义", async () => {
        const big = new Uint8Array(384 * 1024);
        for (let i = 0; i < big.length; i++) big[i] = (i * 31 + (i >>> 8)) & 0xFF;
        const repeated = encodeText("backpressure deflate payload 中文 ".repeat(3500));
        const sourceBytes = buildZip([
            { name: "big.bin", data: big, options: { compressionMethod: 0 } },
            { name: "repeat.bin", data: repeated, options: { compressionMethod: 8 } }
        ]);
        const source = new AsyncOnlySource(sourceBytes, 1024);
        const destination = new AsyncOnlySink();
        destination.delayMs = 1;
        let peakLag = 0;
        destination.onWritten = sink => {
            const lag = source.bytesRead - sink.length;
            if (lag > peakLag)
                peakLag = lag;
        };
        await rewriteZipStream(source, destination, undefined, undefined);
        expect(source.closed).toBe(false);
        expect(destination.closed).toBe(false);
        expect(destination.syncWriteCalls).toBe(0);
        expect(destination.maxActive).toBe(1);
        expect(destination.asyncWriteCalls > 0).toBe(true);
        // 目标慢速异步写入时应产生背压，源读取不能无界超前。
        expect(peakLag < 160 * 1024).toBe(true);
        const reader = new ZipArchive(destination.bytes, ZipArchiveMode.read, true);
        try {
            expectBytesEqual(readEntryData(reader, "big.bin"), big, "背压 store");
            expectBytesEqual(readEntryData(reader, "repeat.bin"), repeated, "背压 deflate");
        }
        finally {
            reader.close();
        }
        // leaveOpen=false：成功路径关闭源与目标。
        const closingSource = new AsyncOnlySource(buildZip([{ name: "close.txt", data: "关闭我" }]));
        const closingSink = new AsyncOnlySink();
        await rewriteZipStream(closingSource, closingSink, { leaveOpen: false });
        expect(closingSource.closed).toBe(true);
        expect(closingSink.closed).toBe(true);
        const closingReader = new ZipArchive(closingSink.bytes, ZipArchiveMode.read, true);
        try {
            expect(decodeText(readEntryData(closingReader, "close.txt"))).toBe("关闭我");
        }
        finally {
            closingReader.close();
        }
        // leaveOpen=false：转换异常路径同样关闭双方。
        const errorSource = new AsyncOnlySource(buildZip([
            { name: "first.txt", data: "第一个条目" },
            { name: "second.txt", data: "第二个条目" }
        ]));
        const errorSink = new AsyncOnlySink();
        const error = await captureAsyncError(async () => {
            await rewriteZipStream(errorSource, errorSink, { leaveOpen: false }, (info) => {
                if (info.fullName === "second.txt")
                    throw new Error("转换回调故意失败。");
                return undefined;
            });
        });
        expectMessageContains(error, "转换回调故意失败");
        expect(errorSource.closed).toBe(true);
        expect(errorSink.closed).toBe(true);
        // leaveOpen 默认 true：目标写入异常时保留调用方流打开并传播原始错误。
        const failSource = new AsyncOnlySource(buildZip([{ name: "fail.bin", data: "触发写入失败".repeat(1000) }]));
        const failSink = new AsyncOnlySink();
        failSink.failAt = 1;
        const failError = await captureAsyncError(async () => {
            await rewriteZipStream(failSource, failSink, undefined, undefined);
        });
        expectMessageContains(failError, "目标异步写入失败");
        expect(failSource.closed).toBe(false);
        expect(failSink.closed).toBe(false);
    });

    it("小分块替换与保留应限制单次输出写入大小并读回完整数据", async () => {
        const original = new Uint8Array(96 * 1024);
        for (let i = 0; i < original.length; i++) original[i] = (i * 17 + 3) & 0xFF;
        const replacement = new Uint8Array(70 * 1024);
        for (let i = 0; i < replacement.length; i++) replacement[i] = (i * 13 + 5) & 0xFF;
        const sourceBytes = buildZip([
            { name: "keep.bin", data: original, options: { compressionMethod: 0 } },
            { name: "replace.bin", data: "旧数据", options: { compressionMethod: 0 } }
        ]);
        const source = new AsyncOnlySource(sourceBytes, 333);
        const destination = new AsyncOnlySink();
        await rewriteZipStream(source, destination, { chunkSize: 1024, leaveOpen: true }, (info) => {
            if (info.fullName === "replace.bin")
                return replacement;
            return undefined;
        });
        // 数据块应按 1024 字节切分，头部与中央目录原子记录也远小于 2KiB。
        expect(destination.maxWrite <= 2048).toBe(true);
        const reader = new ZipArchive(destination.bytes, ZipArchiveMode.read, true);
        try {
            expectBytesEqual(readEntryData(reader, "keep.bin"), original, "小分块保留");
            expectBytesEqual(readEntryData(reader, "replace.bin"), replacement, "小分块替换");
        }
        finally {
            reader.close();
        }
    });

    it("经典 DataDescriptor 夹具应可异步与同步重写并被随机/顺序读取验证", async () => {
        const expectedStore = encodeText("descriptor store data");
        const expectedDeflate = encodeText("descriptor deflate data! ".repeat(12));
        const asyncSink = new NonSeekSink();
        await rewriteZipStream(new NonSeekSource(DATA_DESCRIPTOR_ZIP), asyncSink, undefined, undefined);
        const syncSink = new NonSeekSink();
        rewriteZipStreamSync(new NonSeekSource(DATA_DESCRIPTOR_ZIP), syncSink, undefined, undefined);
        for (const bytes of [asyncSink.bytes, syncSink.bytes]) {
            const reader = new ZipArchive(bytes, ZipArchiveMode.read, true);
            try {
                expect(reader.entries.map(entry => entry.fullName).join("|")).toBe("dd-store.txt|dd-deflate.txt");
                expect(reader.entries[0].compressionMethod).toBe(0);
                expect(reader.entries[1].compressionMethod).toBe(8);
                expectBytesEqual(readEntryData(reader, "dd-store.txt"), expectedStore, "经典描述符 store");
                expectBytesEqual(readEntryData(reader, "dd-deflate.txt"), expectedDeflate, "经典描述符 deflate");
            }
            finally {
                reader.close();
            }
        }
    });

    it("空归档、AES/强加密输入解密与 forceZip64/strong 输出选项应透传生效", async () => {
        const emptyZip = buildZip([]);
        const emptySink = new NonSeekSink();
        await rewriteZipStream(new AsyncOnlySource(emptyZip), emptySink, undefined, undefined);
        const emptyReader = new ZipArchive(emptySink.bytes, ZipArchiveMode.read, true);
        try {
            expect(emptyReader.entries.length).toBe(0);
        }
        finally {
            emptyReader.close();
        }
        for (const encryption of ["aes256", "strong256"]) {
            const payload = encodeText(`${encryption} 输入内容 `.repeat(120));
            const inputBytes = buildZip([
                { name: `${encryption}-store.bin`, data: payload, options: { compressionMethod: 0 } },
                { name: `${encryption}-deflate.bin`, data: payload, options: { compressionMethod: 8 } }
            ], { password: "multi-secret", encryption });
            const sink = new NonSeekSink();
            await rewriteZipStream(new AsyncOnlySource(inputBytes), sink, {
                password: "multi-secret",
                encryption: "none",
                leaveOpen: true
            });
            const reader = new ZipArchive(sink.bytes, ZipArchiveMode.read, true);
            try {
                expect(reader.entries.length).toBe(2);
                expect(reader.entries[0].encryption).toBe("none");
                expect(reader.entries[1].encryption).toBe("none");
                expectBytesEqual(readEntryData(reader, `${encryption}-store.bin`), payload, `${encryption} 解密 store`);
                expectBytesEqual(readEntryData(reader, `${encryption}-deflate.bin`), payload, `${encryption} 解密 deflate`);
            }
            finally {
                reader.close();
            }
        }
        const plainPayload = encodeText("force zip64 中文 ".repeat(50));
        const plainBytes = buildZip([{ name: "z64.txt", data: plainPayload, options: { compressionMethod: 8 } }]);
        const z64Sink = new NonSeekSink();
        await rewriteZipStream(new NonSeekSource(plainBytes), z64Sink, { forceZip64: true, leaveOpen: true });
        const z64Reader = new ZipArchive(z64Sink.bytes, ZipArchiveMode.read, true);
        try {
            expect(z64Reader.usesZip64).toBe(true);
            expectBytesEqual(readEntryData(z64Reader, "z64.txt"), plainPayload, "forceZip64");
        }
        finally {
            z64Reader.close();
        }
        const strongSink = new NonSeekSink();
        await rewriteZipStream(new NonSeekSource(plainBytes), strongSink, {
            password: "strong-out",
            encryption: "strong128",
            leaveOpen: true
        });
        const strongReader = new ZipArchive(strongSink.bytes, ZipArchiveMode.read, true, { password: "strong-out" });
        try {
            expect(strongReader.entries[0].encryption).toBe("strong128");
            expectBytesEqual(readEntryData(strongReader, "z64.txt"), plainPayload, "strong128 输出");
        }
        finally {
            strongReader.close();
        }
    });

    it("参数校验、损坏源与中央目录加密应抛出中文错误且不输出伪完整归档", async () => {
        const validBytes = buildZip([{ name: "a.txt", data: "hello" }]);
        const same = new MemoryStream(validBytes.slice());
        const sameError = await captureAsyncError(async () => {
            await rewriteZipStream(same, same, { leaveOpen: true });
        });
        expectMessageContains(sameError, "不能是同一个流");
        const chunkError = await captureAsyncError(async () => {
            await rewriteZipStream(new NonSeekSource(validBytes), new NonSeekSink(), { chunkSize: 0 });
        });
        expectMessageContains(chunkError, "chunkSize");
        const badResultSink = new NonSeekSink();
        const badResultError = await captureAsyncError(async () => {
            await rewriteZipStream(new NonSeekSource(validBytes), badResultSink, undefined, () => 123 as never);
        });
        expectMessageContains(badResultError, "不支持");
        expect(badResultSink.length).toBe(0);
        // 截断输入应在读取阶段失败，目标不应收到有效空归档。
        const truncatedSink = new NonSeekSink();
        const truncatedError = await captureAsyncError(async () => {
            await rewriteZipStream(new NonSeekSource(validBytes.subarray(0, 12)), truncatedSink, undefined, undefined);
        });
        expect(truncatedError instanceof Error).toBe(true);
        expect(truncatedSink.length).toBe(0);
        // 将首个本地头通用标志 bit 13（0x2000）置位，模拟中央目录加密标志。
        const encryptedCentralBytes = validBytes.slice();
        encryptedCentralBytes[7] |= 0x20;
        const centralSink = new NonSeekSink();
        const centralError = await captureAsyncError(async () => {
            await rewriteZipStream(new NonSeekSource(encryptedCentralBytes), centralSink, undefined, undefined);
        });
        expectMessageContains(centralError, "中央目录");
        expectMessageContains(centralError, "加密");
        expect(centralSink.length).toBe(0);
        const centralSyncError = captureSyncError(() => {
            rewriteZipStreamSync(new NonSeekSource(encryptedCentralBytes), new NonSeekSink(), undefined, undefined);
        });
        expectMessageContains(centralSyncError, "中央目录");
        expectMessageContains(centralSyncError, "加密");
    });
});
