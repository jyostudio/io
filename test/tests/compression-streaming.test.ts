import { describe, it, expect } from "../runner";
import {
    CompressionMode,
    DeflateStream,
    GZipStream,
    MemoryStream,
    NetworkStream,
    PipeStream,
    Stream
} from "../../src/index";
import ZLibStream from "../../src/compression/zlib-stream";
import {
    RawDeflateEncoder,
    RawInflater,
    gzip,
    zlibDeflate,
    zlibInflate
} from "../../src/compression/deflate-codec";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function encodeText(text: string): Uint8Array {
    return textEncoder.encode(text);
}

function decodeText(bytes: Uint8Array): string {
    return textDecoder.decode(bytes);
}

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

function expectBytesEqual(actual: Uint8Array, expected: Uint8Array, message: string = ""): void {
    expect(actual.length).toBe(expected.length);
    for (let i = 0; i < actual.length; i++) {
        if (actual[i] !== expected[i]) {
            throw new Error(`${message} 字节不匹配，索引 ${i}: ${actual[i]} !== ${expected[i]}`);
        }
    }
}

function readAll(stream: { read(buffer: Uint8Array, offset: number, count: number): number }, chunkSize: number = 13): Uint8Array {
    const chunks: Uint8Array[] = [];
    const buffer = new Uint8Array(chunkSize);
    let guard = 0;
    while (guard++ < 1000000) {
        const n = stream.read(buffer, 0, buffer.length);
        if (n <= 0) break;
        chunks.push(buffer.slice(0, n));
    }
    return concatBytes(...chunks);
}

async function readAllAsync(
    stream: { readAsync(buffer: Uint8Array, offset: number, count: number): Promise<Uint8Array | Error> },
    chunkSize: number = 37
): Promise<Uint8Array> {
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < 1000000; i++) {
        const result = await stream.readAsync(new Uint8Array(chunkSize), 0, chunkSize);
        if (result instanceof Error) throw result;
        const chunk = result as Uint8Array;
        if (chunk.length === 0) break;
        chunks.push(chunk);
    }
    return concatBytes(...chunks);
}

function expectThrows(fn: () => void): void {
    let threw = false;
    try {
        fn();
    } catch {
        threw = true;
    }
    expect(threw).toBe(true);
}

async function expectRejects(fn: () => Promise<unknown>): Promise<void> {
    let threw = false;
    try {
        await fn();
    } catch {
        threw = true;
    }
    expect(threw).toBe(true);
}

class OneByteStream extends Stream {
    #data: Uint8Array;
    #pos = 0;
    public reads = 0;

    public constructor(data: Uint8Array) {
        super();
        this.#data = data;
    }

    public override get canRead(): boolean { return true; }
    public override get canWrite(): boolean { return false; }
    public override get canSeek(): boolean { return false; }
    public override get length(): number { return this.#data.length; }
    public override get position(): number { return this.#pos; }
    public override set position(_value: number) { /* 不支持设置位置 */ }

    public override flush(): void { /* noop */ }
    public override seek(_offset: number, _origin: any): number { return this.#pos; }
    public override setLength(_value: number): void { /* noop */ }

    public override read(buffer: Uint8Array, offset: number, count: number): number {
        if (count <= 0 || this.#pos >= this.#data.length) return 0;
        this.reads++;
        buffer[offset] = this.#data[this.#pos++];
        return 1;
    }

    public override write(_buffer: Uint8Array, _offset: number, _count: number): void {
        throw new Error("OneByteStream 不支持写入。");
    }
}

class AsyncChunkStream extends Stream {
    #chunks: Uint8Array[];
    #index = 0;
    public readAsyncCalls = 0;
    public syncReadCalls = 0;

    public constructor(chunks: Uint8Array[]) {
        super();
        this.#chunks = chunks;
    }

    public get chunksConsumed(): number { return this.#index; }
    public get chunkCount(): number { return this.#chunks.length; }

    public override get canRead(): boolean { return true; }
    public override get canWrite(): boolean { return false; }
    public override get canSeek(): boolean { return false; }
    public override get length(): number { return -1; }
    public override get position(): number { return 0; }
    public override set position(_value: number) { /* noop */ }

    public override flush(): void { /* noop */ }
    public override seek(_offset: number, _origin: any): number { return 0; }
    public override setLength(_value: number): void { /* noop */ }

    public override read(_buffer: Uint8Array, _offset: number, _count: number): number {
        this.syncReadCalls++;
        return 0;
    }

    public override write(_buffer: Uint8Array, _offset: number, _count: number): void {
        throw new Error("AsyncChunkStream 不支持写入。");
    }

    public override async readAsync(buffer: Uint8Array, offset: number, count: number): Promise<Uint8Array> {
        this.readAsyncCalls++;
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        if (this.#index >= this.#chunks.length) return buffer.slice(offset, offset);
        const chunk = this.#chunks[this.#index++];
        const n = Math.min(count, chunk.length);
        buffer.set(chunk.subarray(0, n), offset);
        if (n < chunk.length) {
            // 简化实现：测试中保证 chunk 不大于读取缓冲。
            throw new Error("测试输入块大于缓冲区。");
        }
        return buffer.slice(offset, offset + n);
    }
}

class MockWebSocket extends EventTarget {
    public readyState = 1;
    public binaryType = "arraybuffer";

    public send(_data: any): void { /* 丢弃发送数据 */ }

    public close(): void {
        if (this.readyState !== 3) {
            this.readyState = 3;
            this.dispatchEvent(new Event("close"));
        }
    }

    public emit(data: Uint8Array): void {
        const event = new Event("message") as any;
        event.data = data;
        this.dispatchEvent(event);
    }
}

// 由 Node zlib (level 6, dynamic Huffman 块) 生成的测试数据。
const DYNAMIC_TEXT = "dynamic huffman streaming payload! ".repeat(120) + "0123456789".repeat(40);
const DYNAMIC_GZIP = Uint8Array.from([
    31, 139, 8, 0, 0, 0, 0, 0, 0, 19, 237, 202, 185, 13, 128, 48, 16, 0, 193, 86, 142, 14, 248, 159,
    114, 78, 216, 6, 75, 248, 64, 60, 129, 187, 167, 5, 66, 130, 205, 38, 24, 151, 77, 83, 156, 101,
    125, 66, 72, 106, 114, 221, 167, 215, 20, 109, 145, 67, 243, 182, 171, 43, 196, 81, 40, 20, 10,
    133, 66, 161, 80, 40, 20, 10, 133, 66, 161, 124, 41, 101, 85, 55, 109, 215, 15, 227, 132, 254,
    160, 23, 188, 15, 88, 140, 248, 17, 0, 0
]);

describe("压缩流式处理测试", () => {
    it("GZipStream 压缩应该在 write 时增量输出并支持 flush 后继续写入", () => {
        const raw1 = encodeText("hello streaming gzip! ".repeat(30));
        const raw2 = encodeText("second chunk after flush ".repeat(20));
        const raw3 = encodeText("tail");
        const target = new MemoryStream();
        const gzipStream = new GZipStream(target, CompressionMode.compress, true);

        expect(gzipStream.canWrite).toBe(true);
        expect(gzipStream.canRead).toBe(false);

        gzipStream.write(raw1, 0, raw1.length);
        const afterWrite1 = target.length;
        expect(afterWrite1).toBeGreaterThan(10);

        gzipStream.flush();
        expect(target.length).toBeGreaterThan(10);

        gzipStream.write(raw2, 0, raw2.length);
        const afterWrite2 = target.length;
        expect(afterWrite2).toBeGreaterThan(afterWrite1);

        gzipStream.write(raw3, 0, raw3.length);
        gzipStream.finish();
        gzipStream.close();

        const packed = Uint8Array.from(target.toArray());
        expect(packed[0]).toBe(0x1f);
        expect(packed[1]).toBe(0x8b);
        expect(packed[2]).toBe(8);

        const expected = concatBytes(raw1, raw2, raw3);
        const restored = readAll(new GZipStream(new MemoryStream(packed), CompressionMode.decompress, true), 7);
        expectBytesEqual(restored, expected, "GZipStream 流式压缩往返");

        expectThrows(() => gzipStream.write(new Uint8Array([1]), 0, 1));
    });

    it("DeflateStream 压缩应该流式输出并支持 flush、write 偏移及继续写入", () => {
        const raw1 = encodeText("deflate streaming block one ".repeat(40));
        const raw2 = encodeText("block two ".repeat(25));
        const source = concatBytes(encodeText("PREFIX"), raw1, raw2, encodeText("SUFFIX"));
        const start = 6;
        const length = raw1.length + raw2.length;

        const target = new MemoryStream();
        const deflateStream = new DeflateStream(target, CompressionMode.compress, true);
        expectThrows(() => deflateStream.read(new Uint8Array(1), 0, 1));

        deflateStream.write(source, start, raw1.length);
        const len1 = target.length;
        expect(len1).toBeGreaterThan(0);
        deflateStream.flush();
        deflateStream.write(source, start + raw1.length, raw2.length);
        expect(target.length).toBeGreaterThan(len1);
        deflateStream.close();

        const packed = Uint8Array.from(target.toArray());
        const restored = readAll(new DeflateStream(new MemoryStream(packed), CompressionMode.decompress, true), 17);
        expect(decodeText(restored)).toBe(decodeText(raw1) + decodeText(raw2));

        const reader = new DeflateStream(new MemoryStream(packed), CompressionMode.decompress, true);
        expectThrows(() => reader.write(new Uint8Array([1]), 0, 1));
        expectThrows(() => reader.length);
        reader.close();
    });

    it("GZipStream 的 flush 输出应可被增量解码，且之后仍可写入并由 finish 收尾", () => {
        const raw1 = encodeText("flush-visible payload ".repeat(80));
        const raw2 = encodeText("continuing after flush ".repeat(40));
        const target = new MemoryStream();
        const gzipStream = new GZipStream(target, CompressionMode.compress, true);

        gzipStream.write(raw1, 0, raw1.length);
        gzipStream.flush();

        const partial = Uint8Array.from(target.toArray());
        expect(partial.length).toBeGreaterThan(10);
        // 默认头部为 10 字节，剩余部分应形成可增量解码的 DEFLATE 数据（含 sync flush 的空存储块）。
        const inflater = new RawInflater();
        inflater.push(partial.subarray(10));
        const chunks: Uint8Array[] = [];
        const buf = new Uint8Array(64);
        while (true) {
            const result = inflater.inflateInto(buf, 0, buf.length);
            if (result.written > 0) chunks.push(buf.slice(0, result.written));
            if (result.done || result.needsInput || result.written === 0) break;
        }
        expectBytesEqual(concatBytes(...chunks), raw1, "flush 后增量可解码");

        gzipStream.write(raw2, 0, raw2.length);
        gzipStream.finish();
        gzipStream.close();
        const packed = Uint8Array.from(target.toArray());
        const restored = readAll(new GZipStream(new MemoryStream(packed), CompressionMode.decompress, true), 11);
        expectBytesEqual(restored, concatBytes(raw1, raw2), "flush 后继续写入往返");
    });

    it("RawDeflateEncoder / RawInflater 应该支持增量编码、分块输出与 sync flush", () => {
        const encoder = new RawDeflateEncoder({ blockSize: 64 });
        const inflater = new RawInflater();
        const raw = encodeText("raw incremental encoder payload ".repeat(50));
        const outputs: Uint8Array[] = [];
        const buf = new Uint8Array(37);
        const pump = (): void => {
            while (true) {
                const result = inflater.inflateInto(buf, 0, buf.length);
                if (result.written > 0) outputs.push(buf.slice(0, result.written));
                if (result.done || result.needsInput || result.written === 0) break;
            }
        };

        const p1 = encoder.push(raw.subarray(0, 50));
        expect(p1.length).toBeGreaterThan(0);
        inflater.push(p1);
        pump();
        // 第一个块已可解出前 50 字节。
        expect(concatBytes(...outputs).length).toBeGreaterThan(0);

        const p2 = encoder.flush();
        expect(p2.length).toBeGreaterThan(0);
        inflater.push(p2);
        pump();
        expectBytesEqual(concatBytes(...outputs), raw.subarray(0, 50), "首块增量输出");

        const p3 = encoder.push(raw.subarray(50));
        inflater.push(p3);
        pump();
        const tail = encoder.finish();
        inflater.push(tail);
        pump();
        expect(concatBytes(...outputs).length).toBe(raw.length);
        expectBytesEqual(concatBytes(...outputs).slice(0, raw.length), raw, "RawDeflateEncoder 整体往返");
        expectThrows(() => encoder.push(new Uint8Array([1])));
    });

    it("动态 Huffman 块应该支持任意字节拆分（含跨块动态头部）", () => {
        expect((DYNAMIC_GZIP[10] >> 1) & 3).toBe(2);
        const dynamicDeflate = DYNAMIC_GZIP.slice(10, DYNAMIC_GZIP.length - 8);

        const gzSource = new OneByteStream(DYNAMIC_GZIP);
        const gzReader = new GZipStream(gzSource, CompressionMode.decompress, true, { chunkSize: 3 });
        const restored = readAll(gzReader, 5);
        expect(decodeText(restored)).toBe(DYNAMIC_TEXT);
        expect(gzSource.reads).toBe(DYNAMIC_GZIP.length);

        const dfSource = new OneByteStream(dynamicDeflate);
        const dfReader = new DeflateStream(dfSource, CompressionMode.decompress, true);
        const restoredDf = readAll(dfReader, 9);
        expect(decodeText(restoredDf)).toBe(DYNAMIC_TEXT);

        // 多成员拼接，且每个成员都按单字节拆给底层流。
        const member2 = gzip(encodeText(" second gzip member"));
        const joined = concatBytes(DYNAMIC_GZIP, member2);
        const multiReader = new GZipStream(new OneByteStream(joined), CompressionMode.decompress, true);
        const restoredMulti = readAll(multiReader, 23);
        expect(decodeText(restoredMulti)).toBe(DYNAMIC_TEXT + " second gzip member");
        expect(multiReader.membersRead).toBe(2);
    });

    it("GZipStream 应该读写元数据、校验 FHCRC 并支持多成员", () => {
        const part1 = encodeText("first gzip member ".repeat(30));
        const part2 = encodeText("second gzip member ".repeat(20));
        const member1 = gzip(part1, {
            mtime: 1700000000,
            filename: "hello.txt",
            comment: "first member",
            extra: Uint8Array.from([1, 2, 3, 4]),
            headerCrc: true,
            os: 3
        });
        const member2 = gzip(part2, {
            mtime: new Date(1700001000000),
            filename: "世界.txt",
            comment: "second"
        });
        const joined = concatBytes(member1, member2);

        const decoder = new GZipStream(new MemoryStream(joined), CompressionMode.decompress, true);
        const restored = readAll(decoder, 7);
        expect(decodeText(restored)).toBe(decodeText(part1) + decodeText(part2));
        expect(decoder.membersRead).toBe(2);
        expect(decoder.metadata?.filename).toBe("世界.txt");
        expect(decoder.header?.mtime).toBe(1700001000);
        expect(decoder.metadata?.comment).toBe("second");

        const single = new GZipStream(new MemoryStream(member1), CompressionMode.decompress, true);
        expectBytesEqual(readAll(single, 5), part1);
        expect(single.metadata?.filename).toBe("hello.txt");
        expect(single.metadata?.comment).toBe("first member");
        expect(single.metadata?.mtime).toBe(1700000000);
        expect(single.metadata?.os).toBe(3);
        expect(single.metadata?.headerCrc).toBe(true);
        expect(single.metadata?.extra?.length).toBe(4);

        // FHCRC 损坏应该报错（翻转文件名字节，使头部 CRC 不匹配）。
        const badHeaderCrc = member1.slice();
        badHeaderCrc[15] ^= 0x40;
        expectThrows(() => readAll(new GZipStream(new MemoryStream(badHeaderCrc), CompressionMode.decompress, true)));

        // 第四参数选项与第三参数选项对象两种形式。
        const target = new MemoryStream();
        const writer = new GZipStream(target, CompressionMode.compress, true, {
            mtime: 123456,
            filename: "opt.txt",
            comment: "written by options",
            extra: Uint8Array.from([9, 8, 7]),
            headerCrc: true
        });
        const payload = encodeText("options payload ".repeat(10));
        writer.write(payload, 0, payload.length);
        writer.close();
        const written = new GZipStream(new MemoryStream(Uint8Array.from(target.toArray())), CompressionMode.decompress, true);
        expectBytesEqual(readAll(written), payload);
        expect(written.metadata?.mtime).toBe(123456);
        expect(written.metadata?.filename).toBe("opt.txt");
        expect(written.metadata?.comment).toBe("written by options");
        expect(written.metadata?.extra?.length).toBe(3);
        expect(written.metadata?.headerCrc).toBe(true);

        const target2 = new MemoryStream();
        const writer2 = new GZipStream(target2, CompressionMode.compress, { filename: "third-arg.txt", mtime: 99 });
        writer2.write(payload, 0, payload.length);
        writer2.finish();
        const written2 = new GZipStream(new MemoryStream(Uint8Array.from(target2.toArray())), CompressionMode.decompress, true);
        expectBytesEqual(readAll(written2), payload);
        expect(written2.metadata?.filename).toBe("third-arg.txt");
        expect(written2.metadata?.mtime).toBe(99);
    });

    it("GZipStream 应该异步等待并消费底层分块 readAsync，保持有界读取", async () => {
        const raw = encodeText("async gzip streaming payload ".repeat(120));
        const packed = gzip(raw, { filename: "async.txt", mtime: 1700002000 });
        expect(packed.length).toBeGreaterThan(40);

        const chunks: Uint8Array[] = [];
        for (let i = 0; i < packed.length; i += 3) chunks.push(packed.slice(i, i + 3));
        const source = new AsyncChunkStream(chunks);
        const reader = new GZipStream(source, CompressionMode.decompress, true, { chunkSize: 8 });

        const first = await reader.readAsync(new Uint8Array(5), 0, 5);
        expect(first.length).toBeGreaterThan(0);
        expect(first.length).toBeLessThan(6);
        expect(source.chunksConsumed < source.chunkCount).toBe(true);

        const rest = await readAllAsync(reader, 19);
        const restored = concatBytes(first, rest);
        expect(decodeText(restored)).toBe(decodeText(raw));
        expect(reader.metadata?.filename).toBe("async.txt");
        expect(reader.metadata?.mtime).toBe(1700002000);
        expect(source.readAsyncCalls).toBeGreaterThan(1);
    });

    it("NetworkStream 与 PipeStream 上的异步增量解压应该可用", async () => {
        const raw = encodeText("network and pipe gzip streaming ".repeat(80));
        const packed = gzip(raw, { filename: "net.txt", mtime: 1700003000 });

        // NetworkStream（WebSocket 事件驱动）并验证等待与 EOF。
        const ws = new MockWebSocket();
        const network = new NetworkStream(ws as unknown as WebSocket);
        const netReader = new GZipStream(network, CompressionMode.decompress, true, { chunkSize: 16 });
        const received: Uint8Array[] = [];
        const readLoop = (async () => {
            for (let i = 0; i < 100000; i++) {
                const result = await netReader.readAsync(new Uint8Array(23), 0, 23);
                if (result.length === 0) break;
                received.push(result);
            }
        })();

        const sender = (async () => {
            for (let i = 0; i < packed.length; i += 7) {
                ws.emit(packed.slice(i, i + 7));
                await new Promise<void>(resolve => setTimeout(resolve, 0));
            }
            ws.close();
        })();
        await Promise.all([readLoop, sender]);
        const netRestored = concatBytes(...received);
        expect(decodeText(netRestored)).toBe(decodeText(raw));
        expect(netReader.metadata?.filename).toBe("net.txt");
        network.close();

        // PipeStream（MessageChannel）
        const [a, b] = PipeStream.createPair();
        const pipeReader = new GZipStream(b, CompressionMode.decompress, true, { chunkSize: 11 });
        for (let i = 0; i < packed.length; i += 5) {
            const slice = packed.slice(i, i + 5);
            a.write(slice, 0, slice.length);
        }
        const pipeChunks: Uint8Array[] = [];
        for (let i = 0; i < 100000; i++) {
            const result = await pipeReader.readAsync(new Uint8Array(41), 0, 41);
            if (result.length === 0) break;
            pipeChunks.push(result);
            if (concatBytes(...pipeChunks).length >= raw.length) break;
        }
        expect(decodeText(concatBytes(...pipeChunks))).toBe(decodeText(raw));
        a.close();
        pipeReader.close();
        b.close();
    });

    it("ZLibStream 应该支持流式压缩解压、头部校验、拒绝预设字典与 Adler32 校验", () => {
        const raw = encodeText("zlib stream data ".repeat(150));
        const target = new MemoryStream();
        const writer = new ZLibStream(target, CompressionMode.compress, true);
        writer.write(raw.subarray(0, 100), 0, 100);
        const afterFirst = target.length;
        expect(afterFirst).toBeGreaterThan(2);
        writer.flush();
        writer.write(raw.subarray(100), 0, raw.length - 100);
        expect(target.length).toBeGreaterThan(afterFirst);
        writer.close();

        const packed = Uint8Array.from(target.toArray());
        expect(packed[0]).toBe(0x78);
        expect((packed[0] * 256 + packed[1]) % 31).toBe(0);
        expect((packed[0] & 0x0f)).toBe(8);

        const restored = readAll(new ZLibStream(new MemoryStream(packed), CompressionMode.decompress, true), 9);
        expectBytesEqual(restored, raw, "ZLibStream 往返");
        expectBytesEqual(zlibInflate(packed), raw, "zlibInflate 解码 ZLibStream 输出");

        const oneShot = zlibDeflate(raw);
        const restoredOneShot = readAll(new ZLibStream(new MemoryStream(oneShot), CompressionMode.decompress, true, { chunkSize: 5 }), 13);
        expectBytesEqual(restoredOneShot, raw, "ZLibStream 解码一次性 zlibDeflate 输出");

        // 预设字典 FDICT 置位（0x78 0x20 仍满足 mod 31 校验）应该被拒绝。
        const fdict = packed.slice();
        fdict[1] = 0x20;
        expectThrows(() => readAll(new ZLibStream(new MemoryStream(fdict), CompressionMode.decompress, true)));
        expectThrows(() => zlibInflate(fdict));

        // 头部 FCHECK 错误。
        const badHeader = packed.slice();
        badHeader[1] ^= 0x01;
        expectThrows(() => readAll(new ZLibStream(new MemoryStream(badHeader), CompressionMode.decompress, true)));

        // Adler32 损坏。
        const badAdler = packed.slice();
        badAdler[badAdler.length - 1] ^= 0x01;
        expectThrows(() => readAll(new ZLibStream(new MemoryStream(badAdler), CompressionMode.decompress, true)));

        // 空流。
        const emptyTarget = new MemoryStream();
        const emptyWriter = new ZLibStream(emptyTarget, CompressionMode.compress, true);
        emptyWriter.finish();
        const emptyPacked = Uint8Array.from(emptyTarget.toArray());
        expect(zlibInflate(emptyPacked).length).toBe(0);
        expect(readAll(new ZLibStream(new MemoryStream(emptyPacked), CompressionMode.decompress, true)).length).toBe(0);
    });

    it("同步解压应该增量读取底层流并正确处理最终块与 EOF", () => {
        // 生成较大且不可压缩的数据，使压缩流足够长以区分是否一次读完。
        const raw = new Uint8Array(40000);
        let seed = 0x12345678;
        for (let i = 0; i < raw.length; i++) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            raw[i] = (seed >>> 24) & 0xff;
        }
        const packed = gzip(raw);

        const zeroSource = new OneByteStream(packed);
        const zeroReader = new GZipStream(zeroSource, CompressionMode.decompress, true);
        expect(zeroReader.read(new Uint8Array(4), 0, 0)).toBe(0);
        expect(zeroSource.reads).toBe(0);

        const source = new OneByteStream(packed);
        const reader = new GZipStream(source, CompressionMode.decompress, true);
        const head = new Uint8Array(16);
        const n = reader.read(head, 0, head.length);
        expect(n).toBe(16);
        expect(source.reads).toBeLessThan(300);
        expect(source.reads).toBeLessThan(packed.length);

        const tail = readAll(reader, 23);
        const restored = concatBytes(head, tail);
        expectBytesEqual(restored, raw, "增量同步读取");
        // 继续读到 EOF 之后仍可重复返回 0。
        expect(reader.read(new Uint8Array(4), 0, 4)).toBe(0);
    });

    it("压缩流应该检测损坏校验和与截断数据", () => {
        const raw = encodeText("integrity check ".repeat(100));
        const gz = gzip(raw);
        const deflated = gzip(raw); // 取 gzip 中的 raw deflate 部分测试 DeflateStream
        const rawDeflate = deflated.slice(10, deflated.length - 8);

        const badCrc = gz.slice();
        badCrc[badCrc.length - 8] ^= 0x01;
        expectThrows(() => readAll(new GZipStream(new MemoryStream(badCrc), CompressionMode.decompress, true)));

        const badSize = gz.slice();
        badSize[badSize.length - 1] ^= 0x01;
        expectThrows(() => readAll(new GZipStream(new MemoryStream(badSize), CompressionMode.decompress, true)));

        expectThrows(() => readAll(new GZipStream(new MemoryStream(gz.slice(0, gz.length - 4)), CompressionMode.decompress, true)));
        expectThrows(() => readAll(new GZipStream(new MemoryStream(Uint8Array.from([0x1f, 0x8b, 0x09])), CompressionMode.decompress, true)));
        expectThrows(() => readAll(new GZipStream(new MemoryStream(new Uint8Array(0)), CompressionMode.decompress, true)));
        expectThrows(() => readAll(new DeflateStream(new MemoryStream(rawDeflate.slice(0, Math.max(1, rawDeflate.length - 4))), CompressionMode.decompress, true)));

        const target = new MemoryStream();
        const writer = new GZipStream(target, CompressionMode.compress, true);
        writer.write(raw, 0, raw.length);
        writer.close();
        expectThrows(() => writer.write(raw, 0, 1));
    });

    it("异步读取应该在损坏的 GZip 数据上拒绝", async () => {
        const raw = encodeText("async corruption ".repeat(50));
        const packed = gzip(raw);
        const bad = packed.slice();
        bad[bad.length - 8] ^= 0x01;
        const reader = new GZipStream(new MemoryStream(bad), CompressionMode.decompress, true);
        await expectRejects(async () => {
            await readAllAsync(reader, 17);
        });
    });
});
