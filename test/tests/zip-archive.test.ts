import { describe, it, expect } from "../runner";
import MemoryStream from "../../src/core/memory-stream";
import SeekOrigin from "../../src/core/seek-origin";
import CompressionMode from "../../src/compression/compression-mode";
import CompressionLevel, { normalizeCompressionLevel } from "../../src/compression/compression-level";
import GZipStream from "../../src/compression/gzip-stream";
import DeflateStream from "../../src/compression/deflate-stream";
import ZLibStream from "../../src/compression/zlib-stream";
import ZipArchive, { ZipArchiveEntry, ZipArchiveMode, ZipFile } from "../../src/compression/zip-archive";
import {
    RawDeflateEncoder,
    RawInflater,
    crc32,
    deflateRaw,
    gunzip,
    gzip,
    inflateRaw,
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

function readAll(stream: { read(buffer: Uint8Array, offset: number, count: number): number }, chunkSize: number = 29): Uint8Array {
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

function expectThrows(fn: () => void): void {
    let threw = false;
    try {
        fn();
    } catch {
        threw = true;
    }
    expect(threw).toBe(true);
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
    return bytes[offset] | (bytes[offset + 1] << 8);
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
    return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

function findSignature(bytes: Uint8Array, signature: number, from: number = 0): number {
    for (let i = from; i + 4 <= bytes.length; i++) {
        if (readUint32LE(bytes, i) === signature) return i;
    }
    return -1;
}

// 由 Python zipfile 写入不可寻址流生成的标准 ZIP：两个条目均设置 DataDescriptor（通用标志 bit 3），
// 本地文件头中的 CRC 与大小字段为 0，真实值位于数据描述符和中央目录。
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

describe("CompressionLevel 与压缩策略", () => {
    it("CompressionLevel 应该支持枚举、字符串、数字归一化与别名", () => {
        expect(CompressionLevel.optimal.valueOf()).toBe(0);
        expect(CompressionLevel.fastest.valueOf()).toBe(1);
        expect(CompressionLevel.none.valueOf()).toBe(2);
        expect(CompressionLevel.smallestSize.valueOf()).toBe(3);
        expect(CompressionLevel.none === CompressionLevel.level0).toBe(true);

        expect(normalizeCompressionLevel() === CompressionLevel.optimal).toBe(true);
        expect(normalizeCompressionLevel(CompressionLevel.fastest) === CompressionLevel.fastest).toBe(true);
        expect(normalizeCompressionLevel("fastest") === CompressionLevel.fastest).toBe(true);
        expect(normalizeCompressionLevel(" FASTEST ") === CompressionLevel.fastest).toBe(true);
        expect(normalizeCompressionLevel("none") === CompressionLevel.none).toBe(true);
        expect(normalizeCompressionLevel("level0") === CompressionLevel.level0).toBe(true);
        expect(normalizeCompressionLevel("NoCompression") === CompressionLevel.none).toBe(true);
        expect(normalizeCompressionLevel("smallest_size") === CompressionLevel.smallestSize).toBe(true);
        expect(normalizeCompressionLevel("SmallestSize") === CompressionLevel.smallestSize).toBe(true);
        expect(normalizeCompressionLevel("default") === CompressionLevel.optimal).toBe(true);
        expect(normalizeCompressionLevel(0) === CompressionLevel.optimal).toBe(true);
        expect(normalizeCompressionLevel(1) === CompressionLevel.fastest).toBe(true);
        expect(normalizeCompressionLevel(2) === CompressionLevel.none).toBe(true);
        expect(normalizeCompressionLevel(3) === CompressionLevel.smallestSize).toBe(true);
        expect(normalizeCompressionLevel("3") === CompressionLevel.smallestSize).toBe(true);

        expectThrows(() => normalizeCompressionLevel(4));
        expectThrows(() => normalizeCompressionLevel(-1));
        expectThrows(() => normalizeCompressionLevel("unknown-level"));
        expectThrows(() => normalizeCompressionLevel(""));
        expectThrows(() => normalizeCompressionLevel(null as unknown as number));
    });

    it("原生 Deflate/GZip/ZLib 编解码应支持各压缩级别并保留 GZip 元数据", () => {
        const payload = encodeText("native compression level payload 中文数据 0123456789\n".repeat(400));
        const restoredByLevel: Record<string, Uint8Array> = {};
        const sizes: Record<string, number> = {};

        for (const [key, level] of [
            ["none", CompressionLevel.none],
            ["level0", CompressionLevel.level0],
            ["fastest", CompressionLevel.fastest],
            ["optimal", CompressionLevel.optimal],
            ["smallestSize", CompressionLevel.smallestSize],
            ["string-fastest", "fastest"],
            ["numeric-none", 2]
        ] as Array<[string, CompressionLevel | string | number]>) {
            const packed = deflateRaw(payload, { level });
            const restored = inflateRaw(packed);
            expectBytesEqual(restored, payload, `deflateRaw ${key}`);
            restoredByLevel[key] = restored;
            sizes[key] = packed.length;
            if (key === "none" || key === "level0" || key === "numeric-none") {
                // 原始 DEFLATE 首块为 stored（BTYPE=00）。
                expect((packed[0] >>> 1) & 3).toBe(0);
                expect(packed.length).toBeGreaterThan(payload.length);
            } else {
                expect(packed.length).toBeLessThan(payload.length);
            }
        }
        expect(sizes.smallestSize).toBeLessThan(sizes.none);
        expect(sizes.smallestSize <= sizes.optimal).toBe(true);

        // 直接传级别参数也兼容。
        expectBytesEqual(inflateRaw(deflateRaw(payload, CompressionLevel.fastest)), payload, "deflateRaw 直接级别");
        expectBytesEqual(inflateRaw(deflateRaw(payload, "none")), payload, "deflateRaw 字符串级别");

        // GZip 头部元数据与压缩级别共存。
        const gz = gzip(payload, {
            level: "smallestSize",
            filename: "元数据.txt",
            comment: "gzip-comment",
            mtime: 1700000000,
            extra: Uint8Array.from([1, 2, 3, 4]),
            os: 3,
            headerCrc: true
        });
        expectBytesEqual(gunzip(gz), payload, "gzip 一次性解码");
        const gzReader = new GZipStream(new MemoryStream(gz), CompressionMode.decompress, true);
        expectBytesEqual(readAll(gzReader, 23), payload, "GZipStream 解码 gzip(level)");
        expect(gzReader.metadata?.filename).toBe("元数据.txt");
        expect(gzReader.metadata?.comment).toBe("gzip-comment");
        expect(gzReader.metadata?.mtime).toBe(1700000000);
        expect(gzReader.metadata?.extra?.length).toBe(4);
        expect(gzReader.metadata?.os).toBe(3);
        expect(gzReader.metadata?.headerCrc).toBe(true);

        // GZip none 级别：头部之后的首个 DEFLATE 块应为 stored。
        const gzNone = gzip(payload, { level: "none" });
        expect((gzNone[10] >>> 1) & 3).toBe(0);
        expectBytesEqual(gunzip(gzNone), payload, "gzip none");

        const zl = zlibDeflate(payload, { level: "fastest" });
        expectBytesEqual(zlibInflate(zl), payload, "zlibDeflate");
        expectBytesEqual(zlibInflate(zlibDeflate(payload, CompressionLevel.none)), payload, "zlibDeflate none");

        // RawDeflateEncoder 增量 none 输出 stored 块，而非最终块可由流式解码器消费。
        for (const level of [CompressionLevel.none, CompressionLevel.fastest, CompressionLevel.optimal, CompressionLevel.smallestSize]) {
            const encoder = new RawDeflateEncoder({ level, blockSize: 4096 });
            const inflater = new RawInflater();
            const chunks: Uint8Array[] = [];
            const buffer = new Uint8Array(257);
            const pump = (): void => {
                for (let guard = 0; guard < 100000; guard++) {
                    const result = inflater.inflateInto(buffer, 0, buffer.length);
                    if (result.written > 0) chunks.push(buffer.slice(0, result.written));
                    if (result.done || result.needsInput || result.written === 0) break;
                }
            };
            const first = encoder.push(payload.subarray(0, 5000));
            if (level === CompressionLevel.none) expect((first[0] >>> 1) & 3).toBe(0);
            inflater.push(first);
            pump();
            const mid = encoder.flush();
            if (mid.length > 0) {
                inflater.push(mid);
                pump();
            }
            const rest = payload.subarray(5000);
            const second = encoder.push(rest);
            if (second.length > 0) {
                inflater.push(second);
                pump();
            }
            const tail = encoder.finish();
            if (tail.length > 0) {
                inflater.push(tail);
                pump();
            }
            expectBytesEqual(concatBytes(...chunks), payload, `RawDeflateEncoder ${String(level)}`);
        }
    });

    it("GZipStream/DeflateStream/ZLibStream 应兼容第三参数 bool/options 与第四参数 level 选项", () => {
        const payload = encodeText("streaming compression level compatibility 中文流式数据 ".repeat(180));
        const streamCases: Array<[string, any, "gzip" | "deflate" | "zlib"]> = [
            ["GZipStream", GZipStream, "gzip"],
            ["DeflateStream", DeflateStream, "deflate"],
            ["ZLibStream", ZLibStream, "zlib"]
        ];

        for (const [name, StreamClass, kind] of streamCases) {
            for (const level of [CompressionLevel.none, "fastest", "optimal", "smallestSize", "level0", 3]) {
                // 兼容旧的第三参数 boolean leaveOpen + 第四参数 options。
                const target = new MemoryStream();
                const writer = new StreamClass(target, CompressionMode.compress, true, {
                    level,
                    ...(kind === "gzip" ? { filename: "stream.txt", mtime: 1700000100, comment: "meta" } : {})
                });
                writer.write(payload.subarray(0, 1200), 0, 1200);
                writer.flush();
                writer.write(payload.subarray(1200), 0, payload.length - 1200);
                writer.close();

                const packed = Uint8Array.from(target.toArray());
                expect(packed.length).toBeGreaterThan(0);

                const reader = new StreamClass(new MemoryStream(packed), CompressionMode.decompress, true);
                expectBytesEqual(readAll(reader, 37), payload, `${name} ${String(level)} 往返`);
                if (kind === "gzip") {
                    expect(reader.metadata?.filename).toBe("stream.txt");
                    expect(reader.metadata?.mtime).toBe(1700000100);
                    expect(reader.metadata?.comment).toBe("meta");
                }

                // 第三参数直接传 options 对象（含 leaveOpen 与 level）。
                const target2 = new MemoryStream();
                const writer2 = new StreamClass(target2, CompressionMode.compress, { level, leaveOpen: true });
                writer2.write(payload, 0, payload.length);
                writer2.close();
                expect(target2.canWrite).toBe(true);
                const packed2 = Uint8Array.from(target2.toArray());
                const reader2 = new StreamClass(new MemoryStream(packed2), CompressionMode.decompress, true);
                expectBytesEqual(readAll(reader2, 41), payload, `${name} options 对象 ${String(level)}`);
                if (level === CompressionLevel.none || level === "level0") {
                    if (kind === "deflate") expect((packed2[0] >>> 1) & 3).toBe(0);
                    if (kind === "zlib") expect((packed2[2] >>> 1) & 3).toBe(0);
                    if (kind === "gzip") expect((packed2[10] >>> 1) & 3).toBe(0);
                }
            }
        }

        // 第四参数独立选项对象（第三参数保持 leaveOpen boolean）。
        const target = new MemoryStream();
        const writer = new DeflateStream(target, CompressionMode.compress, true, { level: "none" });
        writer.write(payload, 0, payload.length);
        writer.finish();
        const packed = Uint8Array.from(target.toArray());
        expect((packed[0] >>> 1) & 3).toBe(0);
        expect(target.canWrite).toBe(true);
        expectBytesEqual(readAll(new DeflateStream(new MemoryStream(packed), CompressionMode.decompress, true)), payload, "DeflateStream 第四参数 level");
    });
});

describe("ZipArchive 原生 ZIP 读写", () => {
    it("应该支持 Store/Deflate 创建、多文件、CRC 与静态打开", () => {
        const target = new MemoryStream();
        const archive = new ZipArchive(target, ZipArchiveMode.create, true);
        const storeData = encodeText("store payload 中文内容 ".repeat(15));
        const deflateData = encodeText("deflate payload 世界内容 ".repeat(300));
        const streamData = Uint8Array.from({ length: 512 }, (_, i) => (i * 37 + 11) & 0xFF);
        const fastData = encodeText("fast compression entry");

        const storeEntry = archive.addEntry("store.txt", storeData, CompressionLevel.none);
        const level0Entry = archive.addEntry("level0.txt", storeData, "level0");
        const deflateEntry = archive.addEntry("nested/deflate.txt", deflateData, CompressionLevel.smallestSize);
        const created = archive.createEntry("stream.bin", "fastest");
        const writeStream = created.open();
        expect(writeStream.canWrite).toBe(true);
        expect(writeStream.canRead).toBe(false);
        expectThrows(() => writeStream.read(new Uint8Array(1), 0, 1));
        writeStream.write(streamData.subarray(0, 100), 0, 100);
        writeStream.flush();
        writeStream.write(streamData, 100, streamData.length - 100);
        writeStream.close();
        expectThrows(() => writeStream.write(new Uint8Array([1]), 0, 1));
        const fastEntry = archive.addEntry("fast.txt", fastData, CompressionLevel.fastest);

        expect(archive.entries.length).toBe(5);
        expect(storeEntry.fullName).toBe("store.txt");
        expect(storeEntry.name).toBe("store.txt");
        expect(deflateEntry.fullName).toBe("nested/deflate.txt");
        expect(deflateEntry.name).toBe("deflate.txt");
        expect(archive.getEntry("stream.bin") === created).toBe(true);
        expect(archive.getEntry("missing.txt")).toBe(undefined);

        expect(storeEntry.compressionMethod).toBe(0);
        expect(level0Entry.compressionMethod).toBe(0);
        expect(storeEntry.length).toBe(storeData.length);
        expect(storeEntry.compressedLength).toBe(storeData.length);
        expect(storeEntry.crc32).toBe(crc32(storeData));
        expect(deflateEntry.compressionMethod).toBe(8);
        expect(deflateEntry.length).toBe(deflateData.length);
        expect(deflateEntry.compressedLength).toBeLessThan(deflateData.length);
        expect(created.length).toBe(streamData.length);
        expect(created.compressedLength).toBeGreaterThan(0);
        expect(created.crc32).toBe(crc32(streamData));
        expect(fastEntry.compressionMethod).toBe(8);

        archive.close();
        expect(archive.isClosed).toBe(true);
        expect(target.canWrite).toBe(true);
        const zipBytes = Uint8Array.from(target.toArray());
        expect(zipBytes.length).toBeGreaterThan(100);
        expect(readUint32LE(zipBytes, 0)).toBe(0x04034b50);
        // UTF-8 通用标志 bit 11：本地头偏移 6、中央目录偏移 8。
        expect((readUint16LE(zipBytes, 6) & 0x0800) !== 0).toBe(true);
        const centralOffset = findSignature(zipBytes, 0x02014b50);
        expect(centralOffset).toBeGreaterThan(0);
        expect((readUint16LE(zipBytes, centralOffset + 8) & 0x0800) !== 0).toBe(true);
        const eocdOffset = zipBytes.length - 22;
        expect(readUint32LE(zipBytes, eocdOffset)).toBe(0x06054b50);
        expect(readUint16LE(zipBytes, eocdOffset + 10)).toBe(5);

        // 通过 static open / ZipFile 再读。
        const reader = ZipArchive.open(new MemoryStream(zipBytes), ZipArchiveMode.read, true);
        expect(reader.entries.length).toBe(5);
        expectBytesEqual(readAll(reader.getEntry("store.txt")!.open()), storeData, "store");
        expectBytesEqual(readAll(reader.getEntry("level0.txt")!.open()), storeData, "level0");
        expectBytesEqual(readAll(reader.getEntry("nested/deflate.txt")!.open()), deflateData, "deflate");
        expectBytesEqual(readAll(reader.getEntry("stream.bin")!.open()), streamData, "stream");
        expectBytesEqual(readAll(reader.getEntry("fast.txt")!.open()), fastData, "fast");
        const storedEntry = reader.getEntry("store.txt")!;
        expect(storedEntry.compressedLength).toBe(storeData.length);
        expect(storedEntry.compressionMethod).toBe(0);
        const deflatedEntry = reader.getEntry("nested/deflate.txt")!;
        expect(deflatedEntry.compressionMethod).toBe(8);
        expect(deflatedEntry.compressedLength).toBeLessThan(deflateData.length);
        reader.close();

        const viaZipFile = ZipFile.openRead(new MemoryStream(zipBytes), true);
        expect(viaZipFile.getEntry("fast.txt") instanceof ZipArchiveEntry).toBe(true);
        expectBytesEqual(readAll(viaZipFile.getEntry("fast.txt")!.open()), fastData, "ZipFile");
        viaZipFile.close();
    });

    it("应该正确处理中文与 UTF-8 多级路径文件名并设置 bit 11", () => {
        const entries: Array<[string, string, CompressionLevel | string]> = [
            ["中文目录/说明.txt", "这是中文说明内容，重复重复重复。".repeat(40), "optimal"],
            ["中文目录/子目录/数据-😀.bin", "emoji 文件名与内容 🚀✨", "fastest"],
            ["日本語/ファイル.txt", "日本語の内容です。".repeat(50), "smallestSize"],
            ["plain/ascii.txt", "plain ascii content ".repeat(80), "none"]
        ];
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true);
        for (const [name, content, level] of entries) {
            archive.addEntry(name, encodeText(content), level);
        }
        archive.close();

        const zipBytes = Uint8Array.from(target.toArray());
        // 扫描所有中央目录文件头，确认每个条目的 UTF-8 标志位。
        let cursor = 0;
        let centralCount = 0;
        while (true) {
            const central = findSignature(zipBytes, 0x02014b50, cursor);
            if (central < 0) break;
            expect((readUint16LE(zipBytes, central + 8) & 0x0800) !== 0).toBe(true);
            centralCount++;
            cursor = central + 4;
        }
        expect(centralCount).toBe(entries.length);

        const reader = new ZipArchive(new MemoryStream(zipBytes), ZipArchiveMode.read, true);
        expect(reader.entries.length).toBe(entries.length);
        for (const [name, content] of entries) {
            const entry = reader.getEntry(name);
            expect(entry !== undefined).toBe(true);
            expectBytesEqual(readAll(entry!.open()), encodeText(content), name);
            expect(decodeText(readAll(entry!.open()))).toBe(content);
        }
        reader.close();
    });

    it("Update 模式应该支持读取修改已有条目、删除条目与新增条目", () => {
        const target = new MemoryStream();
        const initial = new ZipArchive(target, ZipArchiveMode.create, true);
        initial.addEntry("keep.txt", "unchanged keep payload ".repeat(20), "optimal");
        initial.addEntry("remove.txt", "to be removed", "none");
        initial.addEntry("modify.txt", "begin", "optimal");
        const dir = initial.createEntry("folder/", CompressionLevel.none);
        expect(dir.isDirectory).toBe(true);
        initial.close();
        const originalBytes = Uint8Array.from(target.toArray());

        // 使用可扩展 MemoryStream 以便 Update 重写后归档可以增长。
        const updateStream = new MemoryStream();
        updateStream.write(originalBytes, 0, originalBytes.length);
        updateStream.position = 0;
        const updating = ZipArchive.open(updateStream, ZipArchiveMode.update, true);
        expect(updating.entries.length).toBe(4);
        const removeEntry = updating.getEntry("remove.txt")!;
        removeEntry.delete();
        expect(updating.getEntry("remove.txt")).toBe(undefined);
        expect(updating.entries.length).toBe(3);

        const modifyStream = updating.getEntry("modify.txt")!.open();
        expect(modifyStream.canRead).toBe(true);
        expect(modifyStream.canWrite).toBe(true);
        expect(decodeText(readAll(modifyStream))).toBe("begin");
        modifyStream.seek(0, SeekOrigin.end);
        const suffix = encodeText(" + updated 中文");
        modifyStream.write(suffix, 0, suffix.length);
        modifyStream.close();

        updating.addEntry("added.txt", encodeText("new entry 新增"), CompressionLevel.none);
        updating.addEntry("folder/child.txt", encodeText("child in folder"), "fastest");
        // 同名 addEntry 应该替换旧条目。
        updating.addEntry("keep.txt", encodeText("replaced keep"), "optimal");
        updating.close();

        const updatedBytes = Uint8Array.from(updateStream.toArray());
        expect(updatedBytes.length).toBeGreaterThan(22);
        const reader = new ZipArchive(new MemoryStream(updatedBytes), ZipArchiveMode.read, true);
        expect(reader.entries.length).toBe(5);
        expect(reader.getEntry("remove.txt")).toBe(undefined);
        expect(reader.getEntry("folder/")?.isDirectory).toBe(true);
        expect(decodeText(readAll(reader.getEntry("keep.txt")!.open()))).toBe("replaced keep");
        expect(decodeText(readAll(reader.getEntry("modify.txt")!.open()))).toBe("begin + updated 中文");
        expect(decodeText(readAll(reader.getEntry("added.txt")!.open()))).toBe("new entry 新增");
        expect(decodeText(readAll(reader.getEntry("folder/child.txt")!.open()))).toBe("child in folder");
        reader.close();

        // 静态 create 创建空归档并读回。
        const emptyTarget = new MemoryStream();
        const empty = ZipArchive.create(emptyTarget, true);
        empty.close();
        const emptyBytes = Uint8Array.from(emptyTarget.toArray());
        expect(emptyBytes.length).toBe(22);
        const emptyReader = new ZipArchive(new MemoryStream(emptyBytes), ZipArchiveMode.read, true);
        expect(emptyReader.entries.length).toBe(0);
        emptyReader.close();
    });

    it("应该读取带 DataDescriptor 的标准 Store/Deflate ZIP", () => {
        // 夹具的本地文件头 bit 3 置位，CRC/大小在本地头中为 0。
        expect((readUint16LE(DATA_DESCRIPTOR_ZIP, 6) & 0x0008) !== 0).toBe(true);
        expect(readUint32LE(DATA_DESCRIPTOR_ZIP, 14)).toBe(0);
        const reader = new ZipArchive(new MemoryStream(DATA_DESCRIPTOR_ZIP.slice()), ZipArchiveMode.read, true);
        expect(reader.entries.length).toBe(2);
        const store = reader.getEntry("dd-store.txt")!;
        const deflate = reader.getEntry("dd-deflate.txt")!;
        expect(store.compressionMethod).toBe(0);
        expect(deflate.compressionMethod).toBe(8);
        expect(decodeText(readAll(store.open()))).toBe("descriptor store data");
        expect(decodeText(readAll(deflate.open()))).toBe("descriptor deflate data! ".repeat(12));
        expect(store.crc32).toBe(crc32(encodeText("descriptor store data")));
        expect(deflate.crc32).toBe(crc32(encodeText("descriptor deflate data! ".repeat(12))));
        reader.close();
    });

    it("应该遵守 leaveOpen 并在归档关闭时收尾未关闭的条目写入流", () => {
        // leaveOpen = true：归档关闭后基础流仍可用，未关闭的条目流也会被提交。
        const target = new MemoryStream();
        const archive = new ZipArchive(target, ZipArchiveMode.create, true);
        const entry = archive.createEntry("unclosed.txt", "none");
        const unclosed = entry.open();
        const data = encodeText("written without closing entry stream 中文");
        unclosed.write(data, 0, data.length);
        archive.close();
        expect(target.canWrite).toBe(true);
        expect(target.canRead).toBe(true);
        expectThrows(() => unclosed.write(new Uint8Array([1]), 0, 1));

        const bytes = Uint8Array.from(target.toArray());
        const source = new MemoryStream(bytes);
        const reader = new ZipArchive(source, ZipArchiveMode.read, true);
        expect(decodeText(readAll(reader.getEntry("unclosed.txt")!.open()))).toBe(decodeText(data));
        reader.close();
        expect(source.canRead).toBe(true);
        source.seek(0, SeekOrigin.begin);
        expect(source.read(new Uint8Array(1), 0, 1)).toBe(1);

        // leaveOpen = false：关闭归档时关闭基础流。
        const owned = new MemoryStream();
        const ownedArchive = new ZipArchive(owned, ZipArchiveMode.create, false);
        ownedArchive.addEntry("owned.txt", "owned", "fastest");
        ownedArchive.close();
        expectThrows(() => owned.write(new Uint8Array([1]), 0, 1));
        expectThrows(() => owned.read(new Uint8Array(1), 0, 1));

        const input = new MemoryStream(bytes);
        const ownedReader = new ZipArchive(input, ZipArchiveMode.read, false);
        ownedReader.close();
        expectThrows(() => input.read(new Uint8Array(1), 0, 1));

        // 重复 close 应该幂等。
        ownedReader.close();
        archive.close();
    });

    it("应该拒绝非法 ZIP、损坏 CRC/压缩数据、只读修改与非法路径", () => {
        // 空、随机、截断与破坏 EOCD 的数据。
        expectThrows(() => new ZipArchive(new MemoryStream(), ZipArchiveMode.read, true));
        expectThrows(() => new ZipArchive(new MemoryStream(encodeText("not a zip file")), ZipArchiveMode.read, true));

        const target = new MemoryStream();
        const archive = new ZipArchive(target, ZipArchiveMode.create, true);
        archive.addEntry("data.txt", encodeText("valid zip payload ".repeat(50)), "optimal");
        archive.addEntry("store.txt", encodeText("store payload"), "none");
        archive.close();
        const valid = Uint8Array.from(target.toArray());

        expectThrows(() => new ZipArchive(new MemoryStream(valid.slice(0, valid.length - 5)), ZipArchiveMode.read, true));
        expectThrows(() => new ZipArchive(new MemoryStream(valid.slice(0, 22)), ZipArchiveMode.read, true));
        const badEocd = valid.slice();
        badEocd[badEocd.length - 22] ^= 0xFF;
        expectThrows(() => new ZipArchive(new MemoryStream(badEocd), ZipArchiveMode.read, true));

        // 破坏中央目录 CRC：打开条目时应因 CRC 校验失败抛错。
        const badCrc = valid.slice();
        const central = findSignature(badCrc, 0x02014b50);
        badCrc[central + 16] ^= 0x01;
        const crcReader = new ZipArchive(new MemoryStream(badCrc), ZipArchiveMode.read, true);
        expectThrows(() => readAll(crcReader.getEntry("data.txt")!.open()));
        crcReader.close();

        // 破坏 Store 条目数据字节：读取时 CRC 校验失败。
        const badStore = valid.slice();
        const storeLocal = findSignature(badStore, 0x04034b50, 4);
        expect(storeLocal).toBeGreaterThan(0);
        expect(storeLocal < central).toBe(true);
        const storeNameLength = readUint16LE(badStore, storeLocal + 26);
        const storeExtraLength = readUint16LE(badStore, storeLocal + 28);
        badStore[storeLocal + 30 + storeNameLength + storeExtraLength] ^= 0x10;
        const storeReader = new ZipArchive(new MemoryStream(badStore), ZipArchiveMode.read, true);
        expectThrows(() => readAll(storeReader.getEntry("store.txt")!.open()));
        storeReader.close();

        // 破坏 Deflate 压缩数据：读取时解压失败。
        const badDeflate = valid.slice();
        const deflateDataOffset = 30 + readUint16LE(badDeflate, 26) + readUint16LE(badDeflate, 28);
        badDeflate[deflateDataOffset] ^= 0xFF;
        const deflateReader = new ZipArchive(new MemoryStream(badDeflate), ZipArchiveMode.read, true);
        expectThrows(() => readAll(deflateReader.getEntry("data.txt")!.open()));
        deflateReader.close();

        // 不支持的压缩方法：解析可完成，打开条目时拒绝。
        const unsupported = valid.slice();
        unsupported[central + 10] = 99;
        unsupported[8] = 99;
        const unsupportedReader = new ZipArchive(new MemoryStream(unsupported), ZipArchiveMode.read, true);
        expectThrows(() => readAll(unsupportedReader.getEntry("data.txt")!.open()));
        unsupportedReader.close();

        // 只读归档拒绝创建、添加、删除与注释修改。
        const readonly = new ZipArchive(new MemoryStream(valid), ZipArchiveMode.read, true);
        expectThrows(() => readonly.createEntry("x.txt"));
        expectThrows(() => readonly.addEntry("x.txt", "x", "none"));
        expectThrows(() => readonly.getEntry("data.txt")!.delete());
        expectThrows(() => { readonly.comment = "cannot"; });
        readonly.close();

        // 创建模式路径校验。
        const namesTarget = new MemoryStream();
        const namesArchive = ZipArchive.create(namesTarget, true);
        expectThrows(() => namesArchive.createEntry(""));
        expectThrows(() => namesArchive.createEntry("../escape.txt"));
        expectThrows(() => namesArchive.createEntry("/absolute.txt"));
        expectThrows(() => namesArchive.createEntry("C:/drive.txt"));
        expectThrows(() => namesArchive.createEntry("a\\..\\b.txt"));
        const dupEntry = namesArchive.createEntry("dup.txt");
        const dupStream = dupEntry.open();
        dupStream.close();
        expectThrows(() => namesArchive.createEntry("dup.txt"));
        // 关闭归档后不能再操作条目。
        namesArchive.close();
        expectThrows(() => namesArchive.getEntry("dup.txt")!.open());
        expectThrows(() => namesArchive.createEntry("after-close.txt"));
    });
});
