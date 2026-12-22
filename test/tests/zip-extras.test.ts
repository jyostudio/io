import { describe, it, expect } from "../runner";
import MemoryStream from "../../src/core/memory-stream";
import SeekOrigin from "../../src/core/seek-origin";
import Stream from "../../src/core/stream";
import ZipArchive, { ZipArchiveMode } from "../../src/compression/zip-archive";
import { crc32 } from "../../src/compression/deflate-codec";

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

function readAll(stream: { read(buffer: Uint8Array, offset: number, count: number): number }, chunkSize: number = 31): Uint8Array {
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

function expectBytesEqual(actual: Uint8Array, expected: Uint8Array, message: string = ""): void {
    expect(actual.length).toBe(expected.length);
    for (let i = 0; i < actual.length; i++) {
        if (actual[i] !== expected[i]) {
            throw new Error(`${message} 字节不匹配，索引 ${i}: ${actual[i]} !== ${expected[i]}`);
        }
    }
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

function viewOf(bytes: Uint8Array): DataView {
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
    return viewOf(bytes).getUint16(offset, true);
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
    return viewOf(bytes).getUint32(offset, true);
}

function readUint64LE(bytes: Uint8Array, offset: number): number {
    return Number(viewOf(bytes).getBigUint64(offset, true));
}

function writeUint16LE(bytes: Uint8Array, offset: number, value: number): void {
    viewOf(bytes).setUint16(offset, value, true);
}

function writeUint32LE(bytes: Uint8Array, offset: number, value: number): void {
    viewOf(bytes).setUint32(offset, value, true);
}

function writeUint64LE(bytes: Uint8Array, offset: number, value: number): void {
    viewOf(bytes).setBigUint64(offset, BigInt(value), true);
}

function findSignature(bytes: Uint8Array, signature: number, from: number = 0): number {
    for (let i = from; i + 4 <= bytes.length; i++) {
        if (readUint32LE(bytes, i) === signature) return i;
    }
    return -1;
}

function findExtraField(extra: Uint8Array, id: number): Uint8Array | undefined {
    let position = 0;
    while (position + 4 <= extra.length) {
        const fieldId = readUint16LE(extra, position);
        const length = readUint16LE(extra, position + 2);
        const end = position + 4 + length;
        if (end > extra.length) return undefined;
        if (fieldId === id) return extra.slice(position + 4, end);
        position = end;
    }
    return undefined;
}

function decodeBase64(text: string): Uint8Array {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const clean = text.replace(/[^A-Za-z0-9+/=]/g, "");
    const output: number[] = [];
    for (let i = 0; i < clean.length; i += 4) {
        const a = alphabet.indexOf(clean[i]);
        const b = alphabet.indexOf(clean[i + 1]);
        const c = clean[i + 2] === "=" ? 0 : alphabet.indexOf(clean[i + 2]);
        const d = clean[i + 3] === "=" ? 0 : alphabet.indexOf(clean[i + 3]);
        output.push(((a << 2) | (b >> 4)) & 0xFF);
        if (clean[i + 2] !== "=") output.push((((b & 0x0F) << 4) | (c >> 2)) & 0xFF);
        if (clean[i + 3] !== "=") output.push((((c & 0x03) << 6) | d) & 0xFF);
    }
    return Uint8Array.from(output);
}

// Python 构造的 ZIP64 + DataDescriptor Store 夹具：
// 本地头 bit 3 置位、大小字段为 0xFFFFFFFF 并带 Zip64 extra；数据后为 64 字节数据描述符；中央目录带 Zip64 extra。
const ZIP64_DATA_DESCRIPTOR_FIXTURE = decodeBase64(
    "UEsDBC0ACAgAAAAAAAAAAAAA//////////8IABQAZGQ2NC50eHQBABAAKAAAAAAAAAAoAAAAAAAAAHppcDY0IGRhdGEgZGVzY3JpcHRvciBwYXlsb2FkIDEyMzQ1Njc4OTBQSwcIsmfc8SgAAAAAAAAAKAAAAAAAAABQSwECLQMtAAgIAAAAAAAAsmfc8f//////////CAAUAAAAAAAAAAAAAAAAAAAAZGQ2NC50eHQBABAAKAAAAAAAAAAoAAAAAAAAAFBLBQYAAAAAAQABAEoAAAB6AAAAAAA="
);

// 由独立 Node crypto 实现（PBKDF2-HMAC-SHA1 + AES-CTR little-endian + HMAC-SHA1-80）生成的 WinZip AES 夹具。
const AES128_AE2_FIXTURE = decodeBase64(
    "UEsDBDMAAQhjAAAAIQAAAAAAOwAAACcAAAAWAAsAZml4dHVyZS1hZXMxMjgtYWUyLnR4dAGZBwACAEFFAQAAAQIDBAUGBwhCA55Rew+VDcfV6eDmvGQDwJwA2VzSgHDuk3P3ZYrBMxGRNx/TG4pfmH2d0ZcscbvD6sFQSwECMwMzAAEIYwAAACEAAAAAADsAAAAnAAAAFgALAAAAAAAAAAAAAAAAAAAAZml4dHVyZS1hZXMxMjgtYWUyLnR4dAGZBwACAEFFAQAAUEsFBgAAAAABAAEATwAAAHoAAAAAAA=="
);
const AES256_AE1_FIXTURE = decodeBase64(
    "UEsDBDMAAQhjAAAAIQBCVHRESgAAAHsAAAAWAAsAZml4dHVyZS1hZXMyNTYtYWUxLnR4dAGZBwABAEFFAwgAMDEyMzQ1Njc4OWFiY2RlZvjX1WEoL6NJmXR4yNzpRQ/qmYyzHJ//A1H1tXpKklmEvYWAp/8+lepXyRRx4ca1kUOFigUptMzvNkJQSwECMwMzAAEIYwAAACEAQlR0REoAAAB7AAAAFgALAAAAAAAAAAAAAAAAAAAAZml4dHVyZS1hZXMyNTYtYWUxLnR4dAGZBwABAEFFAwgAUEsFBgAAAAABAAEATwAAAIkAAAAAAA=="
);

// Info-ZIP `zip -P secret` 生成的传统 ZipCrypto 夹具（带 bit 3 数据描述符）。
const ZIPCRYPTO_FIXTURE = decodeBase64(
    "UEsDBAoACQAAAFKoll2WP9fTKwAAAB8AAAAGABwAemMudHh0VVQJAAPsdCpr7HQqa3V4CwABBPUBAAAEAAAAADlmvw4Xjdxo5be5+mNh37+816RFrwwOvKdnV9pzrz8BgXcXdjHtYzxjmTtQSwcIlj/X0ysAAAAfAAAAUEsBAh4DCgAJAAAAUqiWXZY/19MrAAAAHwAAAAYAGAAAAAAAAQAAAKSBAAAAAHpjLnR4dFVUBQAD7HQqa3V4CwABBPUBAAAEAAAAAFBLBQYAAAAAAQABAEwAAAB7AAAAAAA="
);

// Python zipfile 生成的包含未知 extra 0xCAFE / 0xBEEF 的单条目 Store 夹具。
const UNKNOWN_EXTRA_FIXTURE = decodeBase64(
    "UEsDBBQAAAAIAAAAIQBCltBUHgAAAHYCAAAJABAAZXh0cmEudHh0/soFAGhlbGxv774DAHh5ekutKClKVEjLTM1JKVYoSKzMyU9MUUgdFRwVpKUgAFBLAQIUAxQAAAAIAAAAIQBCltBUHgAAAHYCAAAJABAAAAAAAAAAAACAAQAAAABleHRyYS50eHT+ygUAaGVsbG/vvgMAeHl6UEsFBgAAAAABAAEARwAAAFUAAAAAAA=="
);

// Info-ZIP `zip -fz -P secret` 生成的强制 ZIP64 + ZipCrypto + DataDescriptor 夹具（含 UT/ux 未知 extra）。
const ZIP64_ZIPCRYPTO_EXTRA_FIXTURE = decodeBase64(
    "UEsDBC0ACQAAAFKoll2WP9fT//////////8GADAAemMudHh0VVQJAAPsdCpr7HQqa3V4CwABBPUBAAAEAAAAAAEAEAAfAAAAAAAAACsAAAAAAAAA1Vo73Z4dq8y/NOx2fozFvCtvqydEVQLxwQu7N5OeNKJT7PwAc0POh3R8WVBLBwiWP9fTKwAAAAAAAAAfAAAAAAAAAFBLAQIeAy0ACQAAAFKoll2WP9fTKwAAAP////8GACQAAAAAAAEAAACkgQAAAAB6Yy50eHRVVAUAA+x0Kmt1eAsAAQT1AQAABAAAAAABAAgAHwAAAAAAAABQSwYGLAAAAAAAAAAeAy0AAAAAAAAAAAABAAAAAAAAAAEAAAAAAAAAWAAAAAAAAACXAAAAAAAAAFBLBgcAAAAA7wAAAAAAAAABAAAAUEsFBgAAAAABAAEAWAAAAP////8AAA=="
);

class CountingSeekStream extends Stream {
    #bytes: Uint8Array;
    #position = 0;
    public reads = 0;
    public bytesRead = 0;
    public maxRead = 0;

    public constructor(bytes: Uint8Array) {
        super();
        this.#bytes = bytes;
    }

    public override get canRead(): boolean { return true; }
    public override get canWrite(): boolean { return false; }
    public override get canSeek(): boolean { return true; }
    public override get length(): number { return this.#bytes.length; }
    public override get position(): number { return this.#position; }
    public override set position(value: number) { this.#position = value; }

    public override read(buffer: Uint8Array, offset: number, count: number): number {
        const n = Math.min(count, this.#bytes.length - this.#position);
        if (n <= 0) return 0;
        buffer.set(this.#bytes.subarray(this.#position, this.#position + n), offset);
        this.#position += n;
        this.reads++;
        this.bytesRead += n;
        if (n > this.maxRead) this.maxRead = n;
        return n;
    }

    public override write(_buffer: Uint8Array, _offset: number, _count: number): void {
        throw new EvalError("只读计数流不支持写入。");
    }

    public override flush(): void { /* noop */ }
    public override seek(offset: number, origin: SeekOrigin): number {
        const key: any = origin;
        let target: number;
        if (key === SeekOrigin.begin || key === "begin") target = offset;
        else if (key === SeekOrigin.current || key === "current") target = this.#position + offset;
        else target = this.#bytes.length + offset;
        if (target < 0 || target > this.#bytes.length) throw new RangeError("seek 超出范围。");
        this.#position = target;
        return target;
    }
    public override setLength(_value: number): void { throw new EvalError("只读计数流不支持设置长度。"); }
}

class SequentialSource extends CountingSeekStream {
    public override get canSeek(): boolean { return false; }
    public override get length(): number { throw new Error("禁止查询长度"); }
    public override get position(): number { throw new Error("禁止查询位置"); }
    public override seek(): number { throw new Error("禁止定位"); }
    public override read(buffer: Uint8Array, offset: number, count: number): number {
        return super.read(buffer, offset, Math.min(count, 37));
    }
}

class AsyncOnlySource extends SequentialSource {
    public closed = false;
    public override read(): never { throw new Error("禁止同步读取"); }
    public override async readAsync(buffer: Uint8Array, offset: number, count: number): Promise<Uint8Array | number> {
        await Promise.resolve();
        const n = super.read(buffer, offset, count);
        return this.reads % 2 ? buffer.slice(offset, offset + n) : n;
    }
    public async closeAsync(): Promise<void> { this.closed = true; }
}

class NonSeekCollectSink extends Stream {
    public chunks: Uint8Array[] = [];
    #length = 0;
    #closed = false;

    public constructor() {
        super();
    }

    public get bytes(): Uint8Array { return concatBytes(...this.chunks); }
    public override get canRead(): boolean { return false; }
    public override get canWrite(): boolean { return !this.#closed; }
    public override get canSeek(): boolean { return false; }
    public override get length(): number { return this.#length; }
    public override get position(): number { return this.#length; }
    public override set position(_value: number) { throw new EvalError("不可定位输出流不支持设置位置。"); }

    public override read(_buffer: Uint8Array, _offset: number, _count: number): number {
        throw new EvalError("只写收集流不支持读取。");
    }

    public override write(buffer: Uint8Array, offset: number, count: number): void {
        if (this.#closed) throw new Error("输出流已关闭。");
        if (count === 0) return;
        this.chunks.push(buffer.slice(offset, offset + count));
        this.#length += count;
    }

    public override flush(): void { /* noop */ }
    public override seek(_offset: number, _origin: SeekOrigin): number { throw new EvalError("不可定位输出流不支持查找。"); }
    public override setLength(_value: number): void { throw new EvalError("不可定位输出流不支持设置长度。"); }
    public override [Symbol.dispose](): void { this.#closed = true; }
}

class VirtualSparseStream extends Stream {
    #regions: Array<{ offset: number; data: Uint8Array }>;
    #size: number;
    #position = 0;
    public reads = 0;
    public bytesRead = 0;
    public maxRead = 0;

    public constructor(size: number, regions: Array<{ offset: number; data: Uint8Array }>) {
        super();
        this.#size = size;
        this.#regions = regions;
    }

    public override get canRead(): boolean { return true; }
    public override get canWrite(): boolean { return false; }
    public override get canSeek(): boolean { return true; }
    public override get length(): number { return this.#size; }
    public override get position(): number { return this.#position; }
    public override set position(value: number) { this.#position = value; }

    public override read(buffer: Uint8Array, offset: number, count: number): number {
        if (this.#position >= this.#size) return 0;
        const n = Math.min(count, this.#size - this.#position);
        if (n <= 0) return 0;
        buffer.fill(0, offset, offset + n);
        const start = this.#position;
        const end = start + n;
        for (const region of this.#regions) {
            const from = Math.max(start, region.offset);
            const to = Math.min(end, region.offset + region.data.length);
            if (to > from) {
                buffer.set(region.data.subarray(from - region.offset, to - region.offset), offset + (from - start));
            }
        }
        this.#position += n;
        this.reads++;
        this.bytesRead += n;
        if (n > this.maxRead) this.maxRead = n;
        return n;
    }

    public override write(_buffer: Uint8Array, _offset: number, _count: number): void {
        throw new EvalError("虚拟只读流不支持写入。");
    }
    public override flush(): void { /* noop */ }
    public override seek(offset: number, origin: SeekOrigin): number {
        const key: any = origin;
        let target: number;
        if (key === SeekOrigin.begin || key === "begin") target = offset;
        else if (key === SeekOrigin.current || key === "current") target = this.#position + offset;
        else target = this.#size + offset;
        if (target < 0 || target > this.#size) throw new RangeError("seek 超出范围。");
        this.#position = target;
        return target;
    }
    public override setLength(_value: number): void { throw new EvalError("虚拟只读流不支持设置长度。"); }
}

function buildVirtualLargeOffsetArchive(localOffset: number = 0x1_0000_2000): {
    stream: VirtualSparseStream;
    data: Uint8Array;
    localOffset: number;
    centralOffset: number;
    size: number;
} {
    const data = encodeText("virtual sparse ZIP64 payload located beyond 4GiB 中文");
    const name = encodeText("huge-offset.txt");
    const entryCrc = crc32(data);
    const localExtraData = new Uint8Array(16);
    writeUint64LE(localExtraData, 0, data.length);
    writeUint64LE(localExtraData, 8, data.length);
    const localExtra = concatBytes(Uint8Array.from([0x01, 0x00, 0x10, 0x00]), localExtraData);
    const local = new Uint8Array(30 + name.length + localExtra.length);
    writeUint32LE(local, 0, 0x04034b50);
    writeUint16LE(local, 4, 45);
    writeUint16LE(local, 6, 0x0800);
    writeUint16LE(local, 8, 0);
    writeUint16LE(local, 10, 0);
    writeUint16LE(local, 12, 0x21);
    writeUint32LE(local, 14, entryCrc);
    writeUint32LE(local, 18, 0xFFFFFFFF);
    writeUint32LE(local, 22, 0xFFFFFFFF);
    writeUint16LE(local, 26, name.length);
    writeUint16LE(local, 28, localExtra.length);
    local.set(name, 30);
    local.set(localExtra, 30 + name.length);

    const centralOffset = localOffset + local.length + data.length + 0x1234;
    const centralExtraData = new Uint8Array(24);
    writeUint64LE(centralExtraData, 0, data.length);
    writeUint64LE(centralExtraData, 8, data.length);
    writeUint64LE(centralExtraData, 16, localOffset);
    const centralExtra = concatBytes(Uint8Array.from([0x01, 0x00, 0x18, 0x00]), centralExtraData);
    const central = new Uint8Array(46 + name.length + centralExtra.length);
    writeUint32LE(central, 0, 0x02014b50);
    writeUint16LE(central, 4, 0x032D);
    writeUint16LE(central, 6, 45);
    writeUint16LE(central, 8, 0x0800);
    writeUint16LE(central, 10, 0);
    writeUint16LE(central, 12, 0);
    writeUint16LE(central, 14, 0x21);
    writeUint32LE(central, 16, entryCrc);
    writeUint32LE(central, 20, 0xFFFFFFFF);
    writeUint32LE(central, 24, 0xFFFFFFFF);
    writeUint16LE(central, 28, name.length);
    writeUint16LE(central, 30, centralExtra.length);
    writeUint16LE(central, 32, 0);
    writeUint16LE(central, 34, 0);
    writeUint16LE(central, 36, 0);
    writeUint32LE(central, 38, 0);
    writeUint32LE(central, 42, 0xFFFFFFFF);
    central.set(name, 46);
    central.set(centralExtra, 46 + name.length);

    const eocd64Offset = centralOffset + central.length;
    const eocd64 = new Uint8Array(56);
    writeUint32LE(eocd64, 0, 0x06064b50);
    writeUint64LE(eocd64, 4, 44);
    writeUint16LE(eocd64, 12, 0x032D);
    writeUint16LE(eocd64, 14, 45);
    writeUint32LE(eocd64, 16, 0);
    writeUint32LE(eocd64, 20, 0);
    writeUint64LE(eocd64, 24, 1);
    writeUint64LE(eocd64, 32, 1);
    writeUint64LE(eocd64, 40, central.length);
    writeUint64LE(eocd64, 48, centralOffset);
    const locator = new Uint8Array(20);
    writeUint32LE(locator, 0, 0x07064b50);
    writeUint32LE(locator, 4, 0);
    writeUint64LE(locator, 8, eocd64Offset);
    writeUint32LE(locator, 16, 1);
    const eocd = new Uint8Array(22);
    writeUint32LE(eocd, 0, 0x06054b50);
    writeUint16LE(eocd, 8, 0xFFFF);
    writeUint16LE(eocd, 10, 0xFFFF);
    writeUint32LE(eocd, 12, 0xFFFFFFFF);
    writeUint32LE(eocd, 16, 0xFFFFFFFF);
    const tail = concatBytes(eocd64, locator, eocd);
    const size = eocd64Offset + tail.length;
    const stream = new VirtualSparseStream(size, [
        { offset: localOffset, data: concatBytes(local, data) },
        { offset: centralOffset, data: concatBytes(central, tail) }
    ]);
    return { stream, data, localOffset, centralOffset, size };
}

function parseExtraList(bytes: Uint8Array, offset: number, length: number): Array<{ id: number; data: Uint8Array }> {
    const result: Array<{ id: number; data: Uint8Array }> = [];
    let position = offset;
    const end = offset + length;
    while (position + 4 <= end) {
        const id = readUint16LE(bytes, position);
        const fieldLength = readUint16LE(bytes, position + 2);
        result.push({ id, data: bytes.slice(position + 4, position + 4 + fieldLength) });
        position += 4 + fieldLength;
    }
    return result;
}

function injectUnknownExtraIntoSingleEntryZip(original: Uint8Array, tlv: Uint8Array): Uint8Array {
    const nameLength = readUint16LE(original, 26);
    const extraLength = readUint16LE(original, 28);
    const compressedSize = readUint32LE(original, 18);
    const localEnd = 30 + nameLength + extraLength + compressedSize;
    const centralOffset = localEnd;
    const centralNameLength = readUint16LE(original, centralOffset + 28);
    const centralExtraLength = readUint16LE(original, centralOffset + 30);
    const centralCommentLength = readUint16LE(original, centralOffset + 32);
    const centralEnd = centralOffset + 46 + centralNameLength + centralExtraLength + centralCommentLength;
    const eocd = original.slice(centralEnd);

    const localExtraLenBytes = new Uint8Array(2);
    writeUint16LE(localExtraLenBytes, 0, extraLength + tlv.length);
    const local = concatBytes(
        original.slice(0, 28),
        localExtraLenBytes,
        original.slice(30, 30 + nameLength),
        tlv,
        original.slice(30 + nameLength, 30 + nameLength + extraLength),
        original.slice(30 + nameLength + extraLength, localEnd)
    );

    const centralExtraLenBytes = new Uint8Array(2);
    writeUint16LE(centralExtraLenBytes, 0, centralExtraLength + tlv.length);
    const central = concatBytes(
        original.slice(centralOffset, centralOffset + 30),
        centralExtraLenBytes,
        original.slice(centralOffset + 32, centralOffset + 46),
        original.slice(centralOffset + 46, centralOffset + 46 + centralNameLength),
        tlv,
        original.slice(centralOffset + 46 + centralNameLength, centralOffset + 46 + centralNameLength + centralExtraLength),
        original.slice(centralOffset + 46 + centralNameLength + centralExtraLength, centralEnd)
    );
    const newEocd = eocd.slice();
    writeUint32LE(newEocd, 12, central.length);
    writeUint32LE(newEocd, 16, local.length);
    return concatBytes(local, central, newEocd);
}

function buildManualSpannedVolumes(): [Uint8Array, Uint8Array] {
    const name = encodeText("manual.txt");
    const data = encodeText("manual spanned payload crossing volume!");
    const entryCrc = crc32(data);
    const local = new Uint8Array(30 + name.length);
    writeUint32LE(local, 0, 0x04034b50);
    writeUint16LE(local, 4, 20);
    writeUint16LE(local, 6, 0x0800);
    writeUint16LE(local, 8, 0);
    writeUint16LE(local, 10, 0);
    writeUint16LE(local, 12, 0x21);
    writeUint32LE(local, 14, entryCrc);
    writeUint32LE(local, 18, data.length);
    writeUint32LE(local, 22, data.length);
    writeUint16LE(local, 26, name.length);
    writeUint16LE(local, 28, 0);
    local.set(name, 30);

    const marker = Uint8Array.from([0x50, 0x4B, 0x07, 0x08]);
    const splitAt = 9;
    const volume0 = concatBytes(marker, local, data.subarray(0, splitAt));
    const rest = data.subarray(splitAt);

    const central = new Uint8Array(46 + name.length);
    writeUint32LE(central, 0, 0x02014b50);
    writeUint16LE(central, 4, 0x031E);
    writeUint16LE(central, 6, 20);
    writeUint16LE(central, 8, 0x0800);
    writeUint16LE(central, 10, 0);
    writeUint16LE(central, 12, 0);
    writeUint16LE(central, 14, 0x21);
    writeUint32LE(central, 16, entryCrc);
    writeUint32LE(central, 20, data.length);
    writeUint32LE(central, 24, data.length);
    writeUint16LE(central, 28, name.length);
    writeUint16LE(central, 30, 0);
    writeUint16LE(central, 32, 0);
    writeUint16LE(central, 34, 0); // diskStart = 0
    writeUint16LE(central, 36, 0);
    writeUint32LE(central, 38, 0);
    writeUint32LE(central, 42, 4); // 相对磁盘 0 的偏移（跳过 spanning marker）
    central.set(name, 46);

    const eocd = new Uint8Array(22);
    writeUint32LE(eocd, 0, 0x06054b50);
    writeUint16LE(eocd, 4, 1); // 最后一个磁盘号
    writeUint16LE(eocd, 6, 1); // 中央目录起始磁盘号
    writeUint16LE(eocd, 8, 1);
    writeUint16LE(eocd, 10, 1);
    writeUint32LE(eocd, 12, central.length);
    writeUint32LE(eocd, 16, rest.length); // 中央目录相对磁盘 1 的偏移
    writeUint16LE(eocd, 20, 0);
    const volume1 = concatBytes(rest, central, eocd);
    return [volume0, volume1];
}

describe("ZIP64 扩展", () => {
    it("forceZip64/useZip64 应该写出 ZIP64 extra、EOCD64、定位器与版本 45", () => {
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true, { forceZip64: true });
        const storeData = encodeText("zip64 store 中文 ".repeat(20));
        const deflateData = encodeText("zip64 deflate payload ".repeat(120));
        const streamData = encodeText("stream entry in forced zip64");
        archive.addEntry("store.txt", storeData, "none");
        archive.addEntry("deflate.txt", deflateData, "optimal");
        const entry = archive.createEntry("stream.bin", "fastest");
        const stream = entry.open();
        stream.write(streamData, 0, streamData.length);
        stream.close();
        expect(archive.usesZip64).toBe(true);
        expect(archive.zip64).toBe(true);
        expect(archive.entries.every(e => e.usesZip64)).toBe(true);
        archive.close();

        const bytes = Uint8Array.from(target.toArray());
        expect(archive.usesZip64).toBe(true);
        // 本地文件头：版本 45，大小字段哨兵值，带 ZIP64 extra。
        expect(readUint16LE(bytes, 4)).toBe(45);
        expect(readUint32LE(bytes, 18)).toBe(0xFFFFFFFF);
        expect(readUint32LE(bytes, 22)).toBe(0xFFFFFFFF);
        const firstNameLength = readUint16LE(bytes, 26);
        const localExtra = bytes.slice(30 + firstNameLength, 30 + firstNameLength + readUint16LE(bytes, 28));
        const localZip64 = findExtraField(localExtra, 0x0001);
        expect(localZip64 !== undefined).toBe(true);
        expect(localZip64!.length).toBe(16);
        expect(readUint64LE(localZip64!, 0)).toBe(storeData.length);
        expect(readUint64LE(localZip64!, 8)).toBe(storeData.length);

        // 中央目录：版本 45、大小/偏移哨兵值、ZIP64 extra 中为 64 位实际值。
        const central = findSignature(bytes, 0x02014b50);
        expect(central).toBeGreaterThan(0);
        expect(readUint16LE(bytes, central + 6)).toBe(45);
        expect(readUint32LE(bytes, central + 20)).toBe(0xFFFFFFFF);
        expect(readUint32LE(bytes, central + 24)).toBe(0xFFFFFFFF);
        expect(readUint32LE(bytes, central + 42)).toBe(0xFFFFFFFF);
        const centralNameLength = readUint16LE(bytes, central + 28);
        const centralExtra = bytes.slice(central + 46 + centralNameLength, central + 46 + centralNameLength + readUint16LE(bytes, central + 30));
        const centralZip64 = findExtraField(centralExtra, 0x0001);
        expect(centralZip64 !== undefined).toBe(true);
        expect(centralZip64!.length).toBe(24);
        expect(readUint64LE(centralZip64!, 0)).toBe(storeData.length);
        expect(readUint64LE(centralZip64!, 8)).toBe(storeData.length);
        expect(readUint64LE(centralZip64!, 16)).toBe(0);

        // 经典 EOCD 使用哨兵值，并在其前包含 ZIP64 定位器与 ZIP64 EOCD。
        const eocdOffset = bytes.length - 22;
        expect(readUint32LE(bytes, eocdOffset)).toBe(0x06054b50);
        expect(readUint16LE(bytes, eocdOffset + 10)).toBe(0xFFFF);
        expect(readUint32LE(bytes, eocdOffset + 12)).toBe(0xFFFFFFFF);
        expect(readUint32LE(bytes, eocdOffset + 16)).toBe(0xFFFFFFFF);
        const locatorOffset = eocdOffset - 20;
        expect(readUint32LE(bytes, locatorOffset)).toBe(0x07064b50);
        expect(readUint32LE(bytes, locatorOffset + 4)).toBe(0);
        expect(readUint32LE(bytes, locatorOffset + 16)).toBe(1);
        const zip64EocdOffset = readUint64LE(bytes, locatorOffset + 8);
        expect(readUint32LE(bytes, zip64EocdOffset)).toBe(0x06064b50);
        expect(readUint64LE(bytes, zip64EocdOffset + 4)).toBe(44);
        expect(readUint16LE(bytes, zip64EocdOffset + 14)).toBe(45);
        expect(readUint32LE(bytes, zip64EocdOffset + 16)).toBe(0);
        expect(readUint32LE(bytes, zip64EocdOffset + 20)).toBe(0);
        expect(readUint64LE(bytes, zip64EocdOffset + 24)).toBe(3);
        expect(readUint64LE(bytes, zip64EocdOffset + 32)).toBe(3);
        expect(readUint64LE(bytes, zip64EocdOffset + 40)).toBe(bytes.length - 22 - 20 - 56 - central);
        expect(readUint64LE(bytes, zip64EocdOffset + 48)).toBe(central);

        const reader = new ZipArchive(new MemoryStream(bytes), ZipArchiveMode.read, true);
        expect(reader.usesZip64).toBe(true);
        expect(reader.entries.every(e => e.usesZip64)).toBe(true);
        expectBytesEqual(readAll(reader.getEntry("store.txt")!.open()), storeData, "ZIP64 store");
        expectBytesEqual(readAll(reader.getEntry("deflate.txt")!.open()), deflateData, "ZIP64 deflate");
        expectBytesEqual(readAll(reader.getEntry("stream.bin")!.open()), streamData, "ZIP64 stream");
        reader.close();

        // useZip64 别名。
        const aliasTarget = new MemoryStream();
        const aliasArchive = ZipArchive.create(aliasTarget, true, { useZip64: true });
        aliasArchive.addEntry("a.txt", "alias zip64", "none");
        aliasArchive.close();
        const aliasBytes = Uint8Array.from(aliasTarget.toArray());
        expect(findSignature(aliasBytes, 0x06064b50)).toBeGreaterThan(0);
        const aliasReader = new ZipArchive(new MemoryStream(aliasBytes), "read", true);
        expect(aliasReader.usesZip64).toBe(true);
        expect(decodeText(readAll(aliasReader.getEntry("a.txt")!.open()))).toBe("alias zip64");
        aliasReader.close();
    });

    it("应该读取 ZIP64 DataDescriptor 夹具并在 >65535 个条目时自动启用 ZIP64", () => {
        // 外部构造的 ZIP64 + DataDescriptor 夹具。
        const reader = new ZipArchive(new MemoryStream(ZIP64_DATA_DESCRIPTOR_FIXTURE.slice()), ZipArchiveMode.read, true);
        expect(reader.usesZip64).toBe(true);
        const fixtureEntry = reader.getEntry("dd64.txt")!;
        expect(fixtureEntry.usesZip64).toBe(true);
        expect(fixtureEntry.length).toBe(40);
        expect(fixtureEntry.crc32).toBe(crc32(encodeText("zip64 data descriptor payload 1234567890")));
        expect(decodeText(readAll(fixtureEntry.open()))).toBe("zip64 data descriptor payload 1234567890");
        reader.close();

        // 65536 个条目会超过经典 EOCD 16 位条目计数上限，自动触发 ZIP64。
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true);
        const count = 65536;
        for (let i = 0; i < count; i++) {
            archive.addEntry(`f${i}.txt`, new Uint8Array(0), { compressionMethod: 0 });
        }
        archive.close();
        expect(archive.usesZip64).toBe(true);
        const bytes = Uint8Array.from(target.toArray());
        expect(readUint16LE(bytes, 4)).toBe(45);
        expect(findSignature(bytes, 0x06064b50)).toBeGreaterThan(0);
        expect(findSignature(bytes, 0x07064b50)).toBeGreaterThan(0);
        const back = new ZipArchive(new MemoryStream(bytes), ZipArchiveMode.read, true);
        expect(back.usesZip64).toBe(true);
        expect(back.entries.length).toBe(count);
        expect(back.getEntry("f0.txt") !== undefined).toBe(true);
        expect(back.getEntry(`f${count - 1}.txt`) !== undefined).toBe(true);
        expect(back.getEntry("f0.txt")!.open().read(new Uint8Array(1), 0, 1)).toBe(0);
        back.close();
    });
});

describe("多磁盘 / 分卷 ZIP", () => {
    it("应该写读多卷 ZIP、支持多个目标流，并读取手工构造的跨卷夹具", () => {
        const dataA = encodeText("A".repeat(900));
        const dataB = encodeText("spanned multivolume 中文 ".repeat(140));
        const dataC = encodeText("third entry payload");

        // createSplit + openVolumes。
        const archive = ZipArchive.createSplit(400);
        archive.addEntry("a.txt", dataA, "none");
        archive.addEntry("目录/b.txt", dataB, "optimal");
        const streamEntry = archive.createEntry("c.bin", "fastest");
        const writer = streamEntry.open();
        writer.write(dataC, 0, dataC.length);
        writer.close();
        archive.close();
        const volumes = archive.volumes;
        expect(volumes.length).toBeGreaterThan(1);
        expect(archive.volumeCount).toBe(volumes.length);
        expect(archive.isSplit).toBe(true);
        for (const volume of volumes) expect(volume.length <= 400).toBe(true);
        expect(readUint32LE(volumes[0], 0)).toBe(0x08074b50); // spanning marker

        const reader = ZipArchive.openVolumes(volumes);
        expect(reader.isSplit).toBe(true);
        expect(reader.volumeCount).toBe(volumes.length);
        expect(reader.entries.length).toBe(3);
        expectBytesEqual(readAll(reader.getEntry("a.txt")!.open()), dataA, "split a");
        expectBytesEqual(readAll(reader.getEntry("目录/b.txt")!.open()), dataB, "split b");
        expectBytesEqual(readAll(reader.getEntry("c.bin")!.open()), dataC, "split c");
        reader.close();
        const fromAlias = ZipArchive.fromVolumes(volumes);
        expectBytesEqual(readAll(fromAlias.getEntry("a.txt")!.open()), dataA, "fromVolumes alias");
        fromAlias.close();

        // Stream[] 输入读取。
        const inputStreams = volumes.map(volume => new MemoryStream(volume));
        const streamReader = new ZipArchive(inputStreams, ZipArchiveMode.read, true);
        expect(streamReader.volumeCount).toBe(volumes.length);
        expectBytesEqual(readAll(streamReader.getEntry("目录/b.txt")!.open()), dataB, "split Stream[]");
        streamReader.close();
        expect(inputStreams[0].canRead).toBe(true);

        // 多个输出流；多余的空流保持未使用。
        const outputs = Array.from({ length: 8 }, () => new MemoryStream());
        const multi = new ZipArchive(outputs, ZipArchiveMode.create, true, { maxVolumeSize: 350 });
        multi.addEntry("x.txt", dataB, "optimal");
        multi.addEntry("y.txt", dataA, "none");
        multi.close();
        const usedVolumes = outputs.filter(stream => stream.length > 0).map(stream => Uint8Array.from(stream.toArray()));
        expect(usedVolumes.length).toBeGreaterThan(1);
        expect(usedVolumes.length < outputs.length).toBe(true);
        expect(multi.volumes.length).toBe(usedVolumes.length);
        for (const volume of usedVolumes) expect(volume.length <= 350).toBe(true);
        const multiReader = ZipArchive.openVolumes(usedVolumes);
        expectBytesEqual(readAll(multiReader.getEntry("x.txt")!.open()), dataB, "multi x");
        expectBytesEqual(readAll(multiReader.getEntry("y.txt")!.open()), dataA, "multi y");
        multiReader.close();

        // 手工构造的独立跨卷夹具：数据跨越卷 0/卷 1，中央目录与 EOCD 位于卷 1。
        const manualVolumes = buildManualSpannedVolumes();
        const manualReader = ZipArchive.openVolumes(manualVolumes);
        expect(manualReader.volumeCount).toBe(2);
        expect(manualReader.entries.length).toBe(1);
        expect(decodeText(readAll(manualReader.getEntry("manual.txt")!.open()))).toBe("manual spanned payload crossing volume!");
        manualReader.close();
        const manualStreams = [new MemoryStream(manualVolumes[0]), new MemoryStream(manualVolumes[1])];
        const manualStreamReader = new ZipArchive(manualStreams, "read", true);
        expect(decodeText(readAll(manualStreamReader.getEntry("manual.txt")!.open()))).toBe("manual spanned payload crossing volume!");
        manualStreamReader.close();

        // ZIP64 + 加密 + 分卷组合。
        const combined = ZipArchive.createSplit(420, { forceZip64: true, password: "secret", encryption: "aes256" });
        combined.addEntry("aes.txt", dataB, "optimal");
        combined.addEntry("zipcrypto.txt", dataA, { compressionLevel: "fastest", encryption: "zipcrypto" });
        combined.addEntry("plain.txt", dataC, { compressionLevel: "none", encryption: "none" });
        combined.close();
        const combinedVolumes = combined.volumes;
        expect(combinedVolumes.length).toBeGreaterThan(1);
        expect(combined.usesZip64).toBe(true);
        const combinedReader = ZipArchive.openVolumes(combinedVolumes, { password: "secret" });
        expect(combinedReader.usesZip64).toBe(true);
        expect(combinedReader.getEntry("aes.txt")!.encryption).toBe("aes256");
        expectBytesEqual(readAll(combinedReader.getEntry("aes.txt")!.open()), dataB, "combined aes");
        expectBytesEqual(readAll(combinedReader.getEntry("zipcrypto.txt")!.open()), dataA, "combined zipcrypto");
        expectBytesEqual(readAll(combinedReader.getEntry("plain.txt")!.open()), dataC, "combined plain");
        combinedReader.close();
    });
});

describe("加密条目：ZipCrypto 与 WinZip AES", () => {
    it("ZipCrypto 应该支持读写、每条目密码覆盖、DataDescriptor 外部夹具与篡改拒绝", () => {
        const dataA = encodeText("zipcrypto store 中文 secret ".repeat(30));
        const dataB = encodeText("zipcrypto deflate payload ".repeat(180));
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true, { password: "secret", encryption: "zipcrypto" });
        const storeEntry = archive.addEntry("store.txt", dataA, "none");
        const deflateEntry = archive.addEntry("deflate.txt", dataB, "optimal");
        const otherEntry = archive.addEntry("other.txt", dataB, { compressionLevel: "fastest", password: "otherpass", encryption: "zipcrypto" });
        expect(storeEntry.encryption).toBe("zipcrypto");
        expect(storeEntry.isEncrypted).toBe(true);
        expect(storeEntry.crc32).toBe(crc32(dataA));
        expect(storeEntry.compressedLength).toBe(dataA.length + 12);
        expect(deflateEntry.encryption).toBe("zipcrypto");
        expect(otherEntry.encryption).toBe("zipcrypto");
        archive.close();
        const bytes = Uint8Array.from(target.toArray());

        // 本地头 flags bit0 置位、method 为实际 Store/Deflate 方法，CRC 非零。
        expect((readUint16LE(bytes, 6) & 0x0001) !== 0).toBe(true);
        expect(readUint16LE(bytes, 8)).toBe(0);
        expect(readUint16LE(bytes, 4)).toBe(20);
        expect(readUint32LE(bytes, 14)).toBe(crc32(dataA));

        const reader = new ZipArchive(new MemoryStream(bytes), ZipArchiveMode.read, true, { password: "secret" });
        expect(reader.getEntry("store.txt")!.encryption).toBe("zipcrypto");
        expectBytesEqual(readAll(reader.getEntry("store.txt")!.open()), dataA, "zipcrypto store");
        expectBytesEqual(readAll(reader.getEntry("deflate.txt")!.open()), dataB, "zipcrypto deflate");
        expectThrows(() => readAll(reader.getEntry("other.txt")!.open()));
        expectThrows(() => readAll(reader.getEntry("other.txt")!.open("wrong")));
        expectBytesEqual(readAll(reader.getEntry("other.txt")!.open("otherpass")), dataB, "zipcrypto entry password");
        reader.close();

        // 无密码/错误密码/切换默认密码。
        const noPassword = new ZipArchive(new MemoryStream(bytes), "read", true);
        expect(noPassword.password).toBe(null);
        expectThrows(() => readAll(noPassword.getEntry("store.txt")!.open()));
        noPassword.setPassword("secret");
        expect(noPassword.password).toBe("secret");
        expectBytesEqual(readAll(noPassword.getEntry("store.txt")!.open()), dataA, "setPassword");
        noPassword.close();

        const wrong = new ZipArchive(new MemoryStream(bytes), "read", true, { password: "wrong" });
        expectThrows(() => readAll(wrong.getEntry("store.txt")!.open()));
        wrong.close();

        // 篡改加密头校验字节与密文都应失败。
        const badHeader = bytes.slice();
        const nameLength = readUint16LE(badHeader, 26);
        const dataOffset = 30 + nameLength + readUint16LE(badHeader, 28);
        badHeader[dataOffset + 11] ^= 0xFF;
        const headerReader = new ZipArchive(new MemoryStream(badHeader), "read", true, { password: "secret" });
        expectThrows(() => readAll(headerReader.getEntry("store.txt")!.open()));
        headerReader.close();
        const badCipher = bytes.slice();
        badCipher[dataOffset + 20] ^= 0x01;
        const cipherReader = new ZipArchive(new MemoryStream(badCipher), "read", true, { password: "secret" });
        expectThrows(() => readAll(cipherReader.getEntry("store.txt")!.open()));
        cipherReader.close();

        // 仅提供 password 时默认使用 ZipCrypto。
        const defaultTarget = new MemoryStream();
        const defaultArchive = ZipArchive.create(defaultTarget, true, { password: "pwd" });
        const defaultEntry = defaultArchive.addEntry("default.txt", "default zipcrypto", "optimal");
        expect(defaultEntry.encryption).toBe("zipcrypto");
        defaultArchive.close();
        const defaultReader = new ZipArchive(new MemoryStream(Uint8Array.from(defaultTarget.toArray())), "read", true, { password: "pwd" });
        expect(decodeText(readAll(defaultReader.getEntry("default.txt")!.open()))).toBe("default zipcrypto");
        defaultReader.close();

        // Info-ZIP 生成的 ZipCrypto + DataDescriptor 夹具。
        const fixtureReader = new ZipArchive(new MemoryStream(ZIPCRYPTO_FIXTURE.slice()), "read", true, { password: "secret" });
        const fixtureEntry = fixtureReader.getEntry("zc.txt")!;
        expect(fixtureEntry.encryption).toBe("zipcrypto");
        expect(decodeText(readAll(fixtureEntry.open()))).toBe("Info-ZIP ZipCrypto fixture data");
        fixtureReader.close();
        const fixtureWrong = new ZipArchive(new MemoryStream(ZIPCRYPTO_FIXTURE.slice()), "read", true, { password: "bad" });
        expectThrows(() => readAll(fixtureWrong.getEntry("zc.txt")!.open()));
        fixtureWrong.close();
    });

    it("WinZip AES 应该支持 AES-128/192/256 与 AE-1/AE-2 读写、正确字段与篡改拒绝", () => {
        const payload = encodeText("WinZip AES 加密内容 secret payload 0123456789 ".repeat(80));
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true, { password: "secret" });
        const expectedModes: Array<["aes128" | "aes192" | "aes256", 1 | 2, "none" | "optimal"]> = [
            ["aes128", 1, "none"], ["aes128", 2, "none"], ["aes128", 1, "optimal"], ["aes128", 2, "optimal"],
            ["aes192", 1, "none"], ["aes192", 2, "none"], ["aes192", 1, "optimal"], ["aes192", 2, "optimal"],
            ["aes256", 1, "none"], ["aes256", 2, "none"], ["aes256", 1, "optimal"], ["aes256", 2, "optimal"]
        ];
        for (const [mode, version, method] of expectedModes) {
            archive.addEntry(`${mode}-ae${version}-${method}.txt`, payload, {
                encryption: mode,
                aesVersion: version,
                compressionLevel: method
            });
        }
        archive.close();
        const bytes = Uint8Array.from(target.toArray());
        const reader = new ZipArchive(new MemoryStream(bytes), "read", true, { password: "secret" });
        expect(reader.usesZip64).toBe(false);
        expect(reader.entries.length).toBe(expectedModes.length);
        for (const [mode, version, method] of expectedModes) {
            const name = `${mode}-ae${version}-${method}.txt`;
            const entry = reader.getEntry(name)!;
            expect(entry.encryption).toBe(mode);
            expect(entry.aeVersion).toBe(version);
            expect(entry.compressionMethod).toBe(method === "none" ? 0 : 8);
            expectBytesEqual(readAll(entry.open()), payload, name);
            expect(entry.crc32).toBe(crc32(payload));
        }
        reader.close();

        // 无密码与错误密码。
        const missing = new ZipArchive(new MemoryStream(bytes), "read", true);
        expectThrows(() => missing.getEntry("aes256-ae2-optimal.txt")!.open());
        missing.close();
        const wrong = new ZipArchive(new MemoryStream(bytes), "read", true, { password: "wrong" });
        expectThrows(() => wrong.getEntry("aes256-ae2-optimal.txt")!.open());
        wrong.close();

        // 精确检查单个 AES-256 AE-2 条目的本地头/中央目录/AES extra。
        const rawData = encodeText("raw aes256 ae2 store payload 中文");
        const rawTarget = new MemoryStream();
        const rawArchive = ZipArchive.create(rawTarget, true, { password: "secret" });
        const rawEntry = rawArchive.addEntry("raw.bin", rawData, { compressionLevel: "none", encryption: "aes256", aesVersion: 2 });
        expect(rawEntry.compressedLength).toBe(16 + 2 + rawData.length + 10);
        rawArchive.close();
        const rawBytes = Uint8Array.from(rawTarget.toArray());
        expect(readUint16LE(rawBytes, 4)).toBe(51); // AES 版本 5.1
        expect(readUint16LE(rawBytes, 6) & 0x0001).toBe(1);
        expect(readUint16LE(rawBytes, 8)).toBe(99);
        expect(readUint32LE(rawBytes, 14)).toBe(0); // AE-2 CRC 置 0
        expect(readUint32LE(rawBytes, 18)).toBe(16 + 2 + rawData.length + 10);
        expect(readUint32LE(rawBytes, 22)).toBe(rawData.length);
        const rawNameLength = readUint16LE(rawBytes, 26);
        const rawLocalExtra = rawBytes.slice(30 + rawNameLength, 30 + rawNameLength + readUint16LE(rawBytes, 28));
        const rawAesExtra = findExtraField(rawLocalExtra, 0x9901)!;
        expect(rawAesExtra.length).toBe(7);
        expect(readUint16LE(rawAesExtra, 0)).toBe(2);
        expect(rawAesExtra[2]).toBe(0x41);
        expect(rawAesExtra[3]).toBe(0x45);
        expect(rawAesExtra[4]).toBe(3);
        expect(readUint16LE(rawAesExtra, 5)).toBe(0);
        const rawCentral = findSignature(rawBytes, 0x02014b50);
        expect(readUint16LE(rawBytes, rawCentral + 8) & 0x0001).toBe(1);
        expect(readUint16LE(rawBytes, rawCentral + 10)).toBe(99);
        expect(readUint32LE(rawBytes, rawCentral + 16)).toBe(0);
        const rawCentralName = readUint16LE(rawBytes, rawCentral + 28);
        const rawCentralExtra = rawBytes.slice(
            rawCentral + 46 + rawCentralName,
            rawCentral + 46 + rawCentralName + readUint16LE(rawBytes, rawCentral + 30)
        );
        expect(readUint16LE(findExtraField(rawCentralExtra, 0x9901)!, 0)).toBe(2);

        // AE-1 应保留真实 CRC。
        const ae1Target = new MemoryStream();
        const ae1Archive = ZipArchive.create(ae1Target, true, { password: "secret" });
        ae1Archive.addEntry("raw.bin", rawData, { compressionLevel: "none", encryption: "aes256", aesVersion: 1 });
        ae1Archive.close();
        const ae1Bytes = Uint8Array.from(ae1Target.toArray());
        expect(readUint32LE(ae1Bytes, 14)).toBe(crc32(rawData));
        expect(readUint16LE(findExtraField(
            ae1Bytes.slice(30 + readUint16LE(ae1Bytes, 26), 30 + readUint16LE(ae1Bytes, 26) + readUint16LE(ae1Bytes, 28)),
            0x9901
        )!, 0)).toBe(1);

        // 篡改 salt、verifier、密文、认证码与 AE-1 CRC 都应失败。
        const dataStart = 30 + rawNameLength + readUint16LE(rawBytes, 28);
        const compressedSize = readUint32LE(rawBytes, 18);
        for (const offset of [0, 16, 18, 20, compressedSize - 1]) {
            const bad = rawBytes.slice();
            bad[dataStart + offset] ^= 0x01;
            const badReader = new ZipArchive(new MemoryStream(bad), "read", true, { password: "secret" });
            expectThrows(() => readAll(badReader.getEntry("raw.bin")!.open()));
            badReader.close();
        }
        const badAe1 = ae1Bytes.slice();
        badAe1[14] ^= 0x01;
        const badAe1Reader = new ZipArchive(new MemoryStream(badAe1), "read", true, { password: "secret" });
        expectThrows(() => readAll(badAe1Reader.getEntry("raw.bin")!.open()));
        badAe1Reader.close();

        // 独立 Node crypto 构造的 AES-128 AE-2 与 AES-256 AE-1 夹具。
        const aes128Reader = new ZipArchive(new MemoryStream(AES128_AE2_FIXTURE.slice()), "read", true, { password: "secret" });
        const aes128Entry = aes128Reader.getEntry("fixture-aes128-ae2.txt")!;
        expect(aes128Entry.encryption).toBe("aes128");
        expect(aes128Entry.aeVersion).toBe(2);
        expect(decodeText(readAll(aes128Entry.open()))).toBe("Node crypto AES-128 AE-2 fixture 中文");
        aes128Reader.close();
        const aes128Wrong = new ZipArchive(new MemoryStream(AES128_AE2_FIXTURE.slice()), "read", true, { password: "wrong" });
        expectThrows(() => readAll(aes128Wrong.getEntry("fixture-aes128-ae2.txt")!.open()));
        aes128Wrong.close();

        const aes256Reader = new ZipArchive(new MemoryStream(AES256_AE1_FIXTURE.slice()), "read", true, { password: "secret" });
        const aes256Entry = aes256Reader.getEntry("fixture-aes256-ae1.txt")!;
        expect(aes256Entry.encryption).toBe("aes256");
        expect(aes256Entry.aeVersion).toBe(1);
        expect(aes256Entry.compressionMethod).toBe(8);
        expect(decodeText(readAll(aes256Entry.open()))).toBe("Node crypto AES-256 AE-1 deflate fixture ".repeat(3));
        aes256Reader.close();
    });

    it("加密选项、encrypt 方法与 Update 模式应保持加密状态并可修改/新增条目", () => {
        // archive 默认选项 + 条目覆盖 + 不加密覆盖。
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true, { password: "archivepass", encryption: "aes256" });
        archive.addEntry("default.txt", "default aes256 data ".repeat(20), "optimal");
        archive.addEntry("override.txt", "override aes128 ae1 data ".repeat(20), {
            compressionLevel: "fastest",
            password: "overridepass",
            encryption: "aes128-ae1"
        });
        const plainEntry = archive.addEntry("plain.txt", "plain data ".repeat(20), { compressionLevel: "none", encryption: "none" });
        expect(plainEntry.encryption).toBe("none");
        expect(plainEntry.isEncrypted).toBe(false);
        archive.close();
        const bytes = Uint8Array.from(target.toArray());
        const reader = new ZipArchive(new MemoryStream(bytes), "read", true, { password: "archivepass" });
        expect(reader.getEntry("default.txt")!.encryption).toBe("aes256");
        expect(reader.getEntry("override.txt")!.encryption).toBe("aes128");
        expect(reader.getEntry("override.txt")!.aeVersion).toBe(1);
        expect(decodeText(readAll(reader.getEntry("default.txt")!.open()))).toBe("default aes256 data ".repeat(20));
        expect(decodeText(readAll(reader.getEntry("override.txt")!.open("overridepass")))).toBe("override aes128 ae1 data ".repeat(20));
        expect(decodeText(readAll(reader.getEntry("plain.txt")!.open()))).toBe("plain data ".repeat(20));
        reader.close();

        // entry.encrypt 与 archive.encrypt。
        const encTarget = new MemoryStream();
        const encArchive = ZipArchive.create(encTarget, true);
        encArchive.addEntry("one.txt", "one data ".repeat(10), "optimal");
        encArchive.addEntry("two.txt", "two data ".repeat(10), "none");
        encArchive.getEntry("one.txt")!.encrypt("p1", "aes256");
        encArchive.getEntry("two.txt")!.encrypt("p2", "zipcrypto");
        encArchive.close();
        const encReader = new ZipArchive(new MemoryStream(Uint8Array.from(encTarget.toArray())), "read", true);
        expect(encReader.getEntry("one.txt")!.encryption).toBe("aes256");
        expect(encReader.getEntry("two.txt")!.encryption).toBe("zipcrypto");
        expect(decodeText(readAll(encReader.getEntry("one.txt")!.open("p1")))).toBe("one data ".repeat(10));
        expect(decodeText(readAll(encReader.getEntry("two.txt")!.open("p2")))).toBe("two data ".repeat(10));
        encReader.close();

        const allTarget = new MemoryStream();
        const allArchive = ZipArchive.create(allTarget, true);
        allArchive.addEntry("x.txt", "archive encrypt x ".repeat(20), "optimal");
        allArchive.addEntry("y.txt", "archive encrypt y ".repeat(20), "none");
        allArchive.encrypt("allpass", "aes192-ae1");
        allArchive.addEntry("later.txt", "added after encrypt ".repeat(20), "fastest");
        allArchive.close();
        const allReader = new ZipArchive(new MemoryStream(Uint8Array.from(allTarget.toArray())), "read", true, { password: "allpass" });
        for (const name of ["x.txt", "y.txt", "later.txt"]) {
            const entry = allReader.getEntry(name)!;
            expect(entry.encryption).toBe("aes192");
            expect(entry.aeVersion).toBe(1);
            expect(entry.isEncrypted).toBe(true);
        }
        expect(decodeText(readAll(allReader.getEntry("later.txt")!.open()))).toBe("added after encrypt ".repeat(20));
        allReader.close();

        // Update 模式：修改 AES-256 条目、保留 ZipCrypto 条目、按默认 AES-128 新增条目。
        const updateTarget = new MemoryStream();
        const updateCreate = ZipArchive.create(updateTarget, true, { password: "mixedpass" });
        updateCreate.addEntry("a.txt", "alpha ".repeat(80), { encryption: "aes256", compressionLevel: "optimal" });
        updateCreate.addEntry("z.txt", "zeta ".repeat(80), { encryption: "zipcrypto", compressionLevel: "none" });
        updateCreate.close();
        const original = Uint8Array.from(updateTarget.toArray());
        const expandable = new MemoryStream();
        expandable.write(original, 0, original.length);
        expandable.position = 0;
        const updating = new ZipArchive(expandable, ZipArchiveMode.update, true, { password: "mixedpass", encryption: "aes128" });
        const aesStream = updating.getEntry("a.txt")!.open();
        const prefix = decodeText(readAll(aesStream));
        expect(prefix).toBe("alpha ".repeat(80));
        aesStream.seek(0, SeekOrigin.end);
        const suffix = encodeText(" +updated");
        aesStream.write(suffix, 0, suffix.length);
        aesStream.close();
        updating.addEntry("new.txt", "new default aes128 ".repeat(40), "fastest");
        updating.close();
        const updatedBytes = Uint8Array.from(expandable.toArray());
        const updatedReader = new ZipArchive(new MemoryStream(updatedBytes), ZipArchiveMode.read, true, { password: "mixedpass" });
        expect(updatedReader.getEntry("a.txt")!.encryption).toBe("aes256");
        expect(updatedReader.getEntry("z.txt")!.encryption).toBe("zipcrypto");
        expect(updatedReader.getEntry("new.txt")!.encryption).toBe("aes128");
        expect(decodeText(readAll(updatedReader.getEntry("a.txt")!.open()))).toBe("alpha ".repeat(80) + " +updated");
        expect(decodeText(readAll(updatedReader.getEntry("z.txt")!.open()))).toBe("zeta ".repeat(80));
        expect(decodeText(readAll(updatedReader.getEntry("new.txt")!.open()))).toBe("new default aes128 ".repeat(40));
        updatedReader.close();

        // 非法加密参数。
        const invalidTarget = new MemoryStream();
        expectThrows(() => new ZipArchive(invalidTarget, "create", true, { encryption: "not-an-encryption" }));
        const invalid = ZipArchive.create(new MemoryStream(), true);
        expectThrows(() => invalid.addEntry("missing-pass.txt", "x", { encryption: "aes256" }));
        expectThrows(() => invalid.addEntry("bad-salt.txt", "x", { password: "p", encryption: "aes128", salt: new Uint8Array(16) }));
        expectThrows(() => invalid.addEntry("bad-salt2.txt", "x", { password: "p", encryption: "aes256", salt: new Uint8Array(8) }));
        invalid.close();
    });
});

describe("顺序 ZIP", () => {
    it("仅按需访问本地记录，增量读取、跳过、校验并保留随机读兼容性", () => {
        const sink = new NonSeekCollectSink();
        const writer = ZipArchive.create(sink, true);
        const payload = encodeText("aPK\u0007\b中文".repeat(8000));
        writer.addEntry("中文", payload, "none");
        writer.addEntry("deflate", payload, "optimal");
        writer.addEntry("tail", "ok", "none");
        writer.close();
        const bytes = sink.bytes;
        const source = new SequentialSource(bytes);
        const entries = ZipArchive.readSequential(source);
        expect(source.bytesRead).toBe(0);
        const first = entries.next().value!;
        expect(first.fullName).toBe("中文");
        expect(first.uncompressedSize).toBe(undefined);
        expect(first.data.next().value.length > 0).toBe(true);
        expect(source.bytesRead < 200).toBe(true);
        const second = entries.next().value!;
        expect(first.crc32).toBe(crc32(payload));
        expectBytesEqual(concatBytes(...second.data), payload);
        expect(second.uncompressedSize).toBe(payload.length);
        expect(entries.next().value!.fullName).toBe("tail");
        expect(entries.next().done).toBe(true);
        const legacy = ZipArchive.open(new SequentialSource(bytes));
        expect(legacy.entries.length).toBe(3);
        legacy.close();
        const pos = findSignature(bytes, 0x08074b50, payload.length);
        for (const i of [4, 8, 12]) {
            const bad = bytes.slice();
            bad[pos + i] ^= 1;
            expectThrows(() => Array.from(ZipArchive.readSequential(new SequentialSource(bad))));
        }
        expectThrows(() => Array.from(ZipArchive.readSequential(new SequentialSource(bytes.subarray(0, pos + 8)))));
    });

    it("顺序读取外部 ZIP64、无签名描述符和加密夹具", async () => {
        const pos = findSignature(ZIP64_DATA_DESCRIPTOR_FIXTURE, 0x08074b50);
        const unsigned = concatBytes(ZIP64_DATA_DESCRIPTOR_FIXTURE.slice(0, pos), ZIP64_DATA_DESCRIPTOR_FIXTURE.slice(pos + 4));
        // 去掉 4 字节描述符签名后，中央目录与 EOCD 整体前移 4 字节，需同步修正 EOCD 中记录的中央目录起始偏移。
        const unsignedEocd = findSignature(unsigned, 0x06054b50);
        writeUint32LE(unsigned, unsignedEocd + 16, readUint32LE(unsigned, unsignedEocd + 16) - 4);
        for (const bytes of [unsigned, ZIP64_DATA_DESCRIPTOR_FIXTURE, ZIP64_ZIPCRYPTO_EXTRA_FIXTURE, ZIPCRYPTO_FIXTURE, AES128_AE2_FIXTURE, AES256_AE1_FIXTURE, UNKNOWN_EXTRA_FIXTURE]) {
            let count = 0;
            for await (const entry of ZipArchive.readSequentialAsync(new AsyncOnlySource(bytes), { password: "secret" })) {
                const parts: Uint8Array[] = [];
                for await (const part of entry.data) parts.push(part);
                const actual = concatBytes(...parts);
                expect(entry.crc32).toBe(crc32(actual));
                expect(entry.uncompressedSize).toBe(actual.length);
                count++;
            }
            expect(count).toBe(1);
        }
    });

    it("异步顺序读仅使用 readAsync，按需消费、跳过并验证描述符", async () => {
        const sink = new NonSeekCollectSink();
        const writer = ZipArchive.create(sink, true);
        const payload = encodeText("stream 中文".repeat(8000));
        writer.addEntry("first", payload, "none");
        writer.addEntry("deflate", payload, "optimal");
        writer.close();
        const bytes = sink.bytes;
        const source = new AsyncOnlySource(bytes);
        const entries = ZipArchive.readSequentialAsync(source, { leaveOpen: false });
        expect(source.bytesRead).toBe(0);
        const first = (await entries.next()).value!;
        expect(first.fullName).toBe("first");
        expect((await first.data.next()).value.length > 0).toBe(true);
        expect(source.bytesRead < 200).toBe(true);
        const second = (await entries.next()).value!;
        expect(first.crc32).toBe(crc32(payload));
        const parts: Uint8Array[] = [];
        for await (const chunk of second.data) parts.push(chunk);
        expectBytesEqual(concatBytes(...parts), payload);
        expect((await entries.next()).done).toBe(true);
        expect(source.closed).toBe(true);
        bytes[findSignature(bytes, 0x08074b50) + 4] ^= 1;
        let failed = false;
        try {
            for await (const _ of ZipArchive.readSequentialAsync(new AsyncOnlySource(bytes))) { /* 自动排空 */ }
        } catch { failed = true; }
        expect(failed).toBe(true);
    });

    it("顺序读取暴露本地修改时间，校验数字签名并跳过其内容", () => {
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true);
        const stamp = new Date(2024, 4, 6, 7, 8, 10);
        archive.comment = "顺序尾部校验";
        archive.addEntry("store.txt", "store payload 中文", { compressionLevel: "none", lastWriteTime: stamp, comment: "条目注释只在中央目录" });
        archive.addEntry("deflate.txt", "deflate payload 中文 ".repeat(500), { compressionLevel: "optimal", lastWriteTime: stamp });
        archive.close();
        const bytes = Uint8Array.from(target.toArray());
        const expected = ["store payload 中文", "deflate payload 中文 ".repeat(500)];
        const names: string[] = [];
        for (const entry of ZipArchive.readSequential(new SequentialSource(bytes))) {
            names.push(entry.fullName);
            expect(entry.lastWriteTime instanceof Date).toBe(true);
            expect(entry.lastWriteTime.getFullYear()).toBe(2024);
            expect(entry.lastWriteTime.getMonth()).toBe(4);
            expect(entry.lastWriteTime.getDate()).toBe(6);
            expect(entry.lastWriteTime.getHours()).toBe(7);
            expect(entry.lastWriteTime.getMinutes()).toBe(8);
            expect(entry.lastWriteTime.getSeconds()).toBe(10);
            expect("comment" in entry).toBe(false);
            const actual = decodeText(concatBytes(...entry.data));
            expect(actual).toBe(expected.shift()!);
        }
        expect(names.join(",")).toBe("store.txt,deflate.txt");
        expect(expected.length).toBe(0);

        // 在中央目录与 EOCD 之间插入数字签名记录（0x05054b50），顺序读取应跳过其内容后继续校验 EOCD。
        const eocd = findSignature(bytes, 0x06054b50);
        const digital = new Uint8Array(11);
        writeUint32LE(digital, 0, 0x05054b50);
        writeUint16LE(digital, 4, 5);
        digital.set(encodeText("sig!!"), 6);
        const withDigital = concatBytes(bytes.slice(0, eocd), digital, bytes.slice(eocd));
        const digitalNames: string[] = [];
        for (const entry of ZipArchive.readSequential(new SequentialSource(withDigital))) {
            digitalNames.push(entry.fullName);
            concatBytes(...entry.data);
        }
        expect(digitalNames.join(",")).toBe("store.txt,deflate.txt");
        const badDigital = withDigital.slice();
        writeUint16LE(badDigital, eocd + 4, 60000);
        expectThrows(() => Array.from(ZipArchive.readSequential(new SequentialSource(badDigital))));
    });

    it("顺序尾部校验拒绝中央目录、EOCD 与注释篡改，并支持关闭校验和提前终止", () => {
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true);
        archive.comment = "尾部注释";
        archive.addEntry("store.txt", "store payload", "none");
        archive.addEntry("deflate.txt", "deflate payload ".repeat(200), "optimal");
        archive.close();
        const bytes = Uint8Array.from(target.toArray());
        const eocd = findSignature(bytes, 0x06054b50);
        expect(eocd > 0).toBe(true);
        const central = readUint32LE(bytes, eocd + 16);
        const commentLength = readUint16LE(bytes, eocd + 20);
        expect(commentLength).toBe(encodeText("尾部注释").length);
        const firstCentralLength = 46 + readUint16LE(bytes, central + 28) + readUint16LE(bytes, central + 30) + readUint16LE(bytes, central + 32);
        const secondCentral = central + firstCentralLength;
        const expectBad = (mutate: (copy: Uint8Array) => Uint8Array | void): void => {
            const copy = bytes.slice();
            const replaced = mutate(copy);
            expectThrows(() => Array.from(ZipArchive.readSequential(new SequentialSource(replaced ?? copy))));
        };
        expect(Array.from(ZipArchive.readSequential(new SequentialSource(bytes))).length).toBe(2);
        // 中央目录 CRC、压缩/未压缩大小、名称、方法、flags 与本地头偏移。
        expectBad(copy => { copy[central + 16] ^= 1; });
        expectBad(copy => { copy[central + 20] ^= 1; });
        expectBad(copy => { copy[central + 24] ^= 1; });
        expectBad(copy => { copy[central + 46] ^= 1; });
        expectBad(copy => { copy[central + 10] ^= 1; });
        expectBad(copy => { copy[central + 8] ^= 0x08; });
        expectBad(copy => { copy[central + 42] ^= 1; });
        expectBad(copy => { copy[central + 34] = 1; });
        // EOCD 本卷条目数、条目总数、中央目录大小/偏移与注释长度。
        expectBad(copy => { copy[eocd + 8] ^= 1; });
        expectBad(copy => { copy[eocd + 10] ^= 1; });
        expectBad(copy => { copy[eocd + 12] ^= 1; });
        expectBad(copy => { copy[eocd + 16] ^= 1; });
        expectBad(copy => { writeUint16LE(copy, eocd + 20, commentLength + 1); });
        expectBad(copy => { writeUint16LE(copy, eocd + 20, commentLength - 1); });
        // 多余尾随字节、缺失 EOCD、注释被截断与中央目录条目数不足。
        expectBad(copy => concatBytes(copy, Uint8Array.of(0)));
        expectBad(copy => copy.slice(0, eocd));
        expectBad(copy => copy.slice(0, copy.length - 1));
        expectBad(copy => { writeUint32LE(copy, secondCentral, 0); });

        // 关闭尾部校验后，只读到第一条非本地记录签名即返回，不检查被篡改的中央目录。
        const badCentral = bytes.slice();
        badCentral[central + 16] ^= 1;
        expect(Array.from(ZipArchive.readSequential(new SequentialSource(badCentral), { verifyCentralDirectory: false })).length).toBe(2);

        // 用户提前 return/break 时跳过全量尾部校验。
        const iterator = ZipArchive.readSequential(new SequentialSource(badCentral));
        const first = iterator.next().value!;
        expect(first.fullName).toBe("store.txt");
        expect(first.data.next().value!.length > 0).toBe(true);
        iterator.return();
        let broken = false;
        for (const entry of ZipArchive.readSequential(new SequentialSource(badCentral))) {
            expect(entry.fullName).toBe("store.txt");
            broken = true;
            break;
        }
        expect(broken).toBe(true);
    });

    it("中央目录加密标志按明确中文错误拒绝并提示随机访问", () => {
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true);
        archive.addEntry("a.txt", "hello", "none");
        archive.close();
        const bytes = Uint8Array.from(target.toArray());
        const eocd = findSignature(bytes, 0x06054b50);
        const central = readUint32LE(bytes, eocd + 16);
        // 只保留本地头签名、版本与置位 bit 13 的 flags，确认在解析掩码本地头之前立即报错。
        const localMasked = bytes.slice(0, 8);
        localMasked[7] |= 0x20;
        let localMessage = "";
        try {
            ZipArchive.readSequential(new SequentialSource(localMasked)).next();
        } catch (error) {
            localMessage = error instanceof Error ? error.message : String(error);
        }
        expect(localMessage.includes("中央目录已加密")).toBe(true);
        expect(localMessage.includes("随机访问")).toBe(true);
        expect(localMessage.includes("密码") && localMessage.includes("私钥")).toBe(true);
        const centralMasked = bytes.slice();
        centralMasked[central + 9] |= 0x20;
        let centralMessage = "";
        try {
            Array.from(ZipArchive.readSequential(new SequentialSource(centralMasked)));
        } catch (error) {
            centralMessage = error instanceof Error ? error.message : String(error);
        }
        expect(centralMessage.includes("随机访问")).toBe(true);
        expect(centralMessage.includes("密码") && centralMessage.includes("私钥")).toBe(true);
    });

    it("顺序尾部校验支持 ZIP64 v1、SES 与分卷标记，并拒绝 ZIP64 v2", () => {
        const zip64Target = new MemoryStream();
        const zip64Archive = ZipArchive.create(zip64Target, true, { forceZip64: true });
        zip64Archive.comment = "zip64 comment";
        zip64Archive.addEntry("z64-store.txt", "zip64 store payload", "none");
        zip64Archive.addEntry("z64-deflate.txt", "zip64 deflate payload ".repeat(300), "optimal");
        zip64Archive.close();
        const zip64Bytes = Uint8Array.from(zip64Target.toArray());
        let zip64Count = 0;
        for (const entry of ZipArchive.readSequential(new SequentialSource(zip64Bytes))) {
            zip64Count++;
            expect(entry.fullName.startsWith("z64-")).toBe(true);
            concatBytes(...entry.data);
        }
        expect(zip64Count).toBe(2);
        const zip64Eocd = findSignature(zip64Bytes, 0x06064b50);
        expect(zip64Eocd > 0).toBe(true);
        for (const size of [60, 72]) {
            const badZip64 = zip64Bytes.slice();
            writeUint64LE(badZip64, zip64Eocd + 4, size);
            let message = "";
            try {
                Array.from(ZipArchive.readSequential(new SequentialSource(badZip64)));
            } catch (error) {
                message = error instanceof Error ? error.message : String(error);
            }
            expect(message.includes("ZIP64 v2")).toBe(true);
            expect(message.includes("随机访问")).toBe(true);
        }

        const sesTarget = new MemoryStream();
        const sesArchive = ZipArchive.create(sesTarget, true, { password: "ses-pass", encryption: "strong192" });
        sesArchive.addEntry("ses-store.txt", "ses store payload ".repeat(200), "none");
        sesArchive.addEntry("ses-deflate.txt", "ses deflate payload ".repeat(200), "optimal");
        sesArchive.close();
        const sesBytes = Uint8Array.from(sesTarget.toArray());
        const sesNames: string[] = [];
        for (const entry of ZipArchive.readSequential(new SequentialSource(sesBytes), { password: "ses-pass" })) {
            sesNames.push(entry.fullName);
            expect(entry.encryption).toBe("strong192");
            concatBytes(...entry.data);
        }
        expect(sesNames.join(",")).toBe("ses-store.txt,ses-deflate.txt");

        const split = ZipArchive.createSplit(4096, { forceZip64: true, spanningMarker: true });
        split.addEntry("marker.txt", "spanning marker payload", "none");
        split.close();
        expect(split.volumes.length).toBe(1);
        expect(readUint32LE(split.volumes[0], 0)).toBe(0x08074b50);
        let splitCount = 0;
        for (const entry of ZipArchive.readSequential(new SequentialSource(split.volumes[0]))) {
            splitCount++;
            expect(entry.fullName).toBe("marker.txt");
            expect(decodeText(concatBytes(...entry.data))).toBe("spanning marker payload");
        }
        expect(splitCount).toBe(1);
    });

    it("异步顺序读取校验尾部并支持关闭校验与提前终止", async () => {
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true);
        archive.comment = "async tail";
        archive.addEntry("a.txt", "async payload ".repeat(300), "optimal");
        archive.addEntry("b.txt", "b payload", "none");
        archive.close();
        const bytes = Uint8Array.from(target.toArray());
        const eocd = findSignature(bytes, 0x06054b50);
        const central = readUint32LE(bytes, eocd + 16);
        const names: string[] = [];
        const expected = ["async payload ".repeat(300), "b payload"];
        for await (const entry of ZipArchive.readSequentialAsync(new AsyncOnlySource(bytes))) {
            names.push(entry.fullName);
            const parts: Uint8Array[] = [];
            for await (const part of entry.data) parts.push(part);
            expect(decodeText(concatBytes(...parts))).toBe(expected.shift()!);
        }
        expect(names.join(",")).toBe("a.txt,b.txt");
        expect(expected.length).toBe(0);
        const bad = bytes.slice();
        bad[central + 16] ^= 1;
        let failed = false;
        try {
            for await (const entry of ZipArchive.readSequentialAsync(new AsyncOnlySource(bad))) {
                for await (const _ of entry.data) { /* 排空以触发尾部校验 */ }
            }
        } catch {
            failed = true;
        }
        expect(failed).toBe(true);
        const iterator = ZipArchive.readSequentialAsync(new AsyncOnlySource(bad));
        const first = (await iterator.next()).value!;
        expect(first.fullName).toBe("a.txt");
        expect((await first.data.next()).done).toBe(false);
        await iterator.return(undefined);
        let count = 0;
        for await (const entry of ZipArchive.readSequentialAsync(new AsyncOnlySource(bad), { verifyCentralDirectory: false })) {
            count++;
            for await (const _ of entry.data) { /* 排空 */ }
        }
        expect(count).toBe(2);
    });

    it("空归档顺序读取校验 EOCD（含 ZIP64）并拒绝尾部篡改", () => {
        for (const forceZip64 of [false, true]) {
            const target = new MemoryStream();
            const archive = ZipArchive.create(target, true, { forceZip64 });
            archive.comment = "empty comment";
            archive.close();
            const bytes = Uint8Array.from(target.toArray());
            const entries = Array.from(ZipArchive.readSequential(new SequentialSource(bytes)));
            expect(entries.length).toBe(0);
            const eocd = findSignature(bytes, 0x06054b50);
            expect(eocd >= 0).toBe(true);
            const badCount = bytes.slice();
            writeUint16LE(badCount, eocd + 8, 1);
            expectThrows(() => Array.from(ZipArchive.readSequential(new SequentialSource(badCount))));
            expectThrows(() => Array.from(ZipArchive.readSequential(new SequentialSource(concatBytes(bytes, Uint8Array.of(0))))));
            const longComment = bytes.slice();
            writeUint16LE(longComment, eocd + 20, readUint16LE(longComment, eocd + 20) + 1);
            expectThrows(() => Array.from(ZipArchive.readSequential(new SequentialSource(longComment))));
            const shortComment = bytes.slice();
            writeUint16LE(shortComment, eocd + 20, readUint16LE(shortComment, eocd + 20) - 1);
            expectThrows(() => Array.from(ZipArchive.readSequential(new SequentialSource(shortComment))));
            expectThrows(() => Array.from(ZipArchive.readSequential(new SequentialSource(bytes.subarray(0, bytes.length - 1)))));
            expectThrows(() => Array.from(ZipArchive.readSequential(new SequentialSource(bytes.subarray(0, eocd)))));
        }
    });
});

describe("流式大文件与虚拟 ZIP64 尺寸", () => {
    it("非 seekable 输出流应该流式写入、自动收尾上一条目并生成可读的 DataDescriptor/ZIP64 归档", () => {
        const sink = new NonSeekCollectSink();
        const archive = new ZipArchive(sink, ZipArchiveMode.create, true, { password: "streampass" });
        const storePayload = encodeText("store streaming nonseekable data 中文 ".repeat(20));
        const storeEntry = archive.createEntry("store.bin", { compressionLevel: "none", encryption: "none" });
        const storeWriter = storeEntry.open();
        storeWriter.write(storePayload, 0, 200);
        // 写入过程中输出流已经增长（未等到 archive.close 才一次性写出）。
        expect(sink.length).toBeGreaterThan(59);
        storeWriter.write(storePayload, 200, storePayload.length - 200);
        // 故意不关闭 storeWriter；下一条目开始时应该自动收尾它。

        const addedPayload = encodeText("added known small payload");
        archive.addEntry("added.txt", addedPayload, { compressionLevel: "none", encryption: "none" });

        const deflatePayload = encodeText("streaming deflate payload 中文 abcdefghijklmnopqrstuvwxyz ".repeat(900));
        const deflateEntry = archive.createEntry("deflate.txt", { compressionLevel: "optimal", encryption: "none" });
        const beforeDeflateBytes = sink.length;
        const deflateWriter = deflateEntry.open();
        let offset = 0;
        let guard = 0;
        while (offset < deflatePayload.length) {
            const take = Math.min(deflatePayload.length - offset, 1 + ((guard * 997) % 4096));
            deflateWriter.write(deflatePayload, offset, take);
            offset += take;
            if (guard % 5 === 0) deflateWriter.flush();
            guard++;
            if (guard > 5 && sink.length <= beforeDeflateBytes + 60) {
                throw new Error("流式 Deflate 输出未在写入期间产生数据。");
            }
        }
        // 同样故意不关闭；下一条目会自动收尾。
        const aesEntry = archive.createEntry("aes.bin", { encryption: "aes256", compressionLevel: "fastest" });
        const aesWriter = aesEntry.open();
        const aesHalf = Math.floor(deflatePayload.length / 2);
        aesWriter.write(deflatePayload, 0, aesHalf);
        aesWriter.write(deflatePayload, aesHalf, deflatePayload.length - aesHalf);
        aesWriter.close();

        const zipCryptoPayload = encodeText("streaming ZipCrypto payload ".repeat(300));
        const zipCryptoEntry = archive.createEntry("zipcrypto.txt", { encryption: "zipcrypto", compressionLevel: "none" });
        const zipWriter = zipCryptoEntry.open();
        zipWriter.write(zipCryptoPayload, 0, Math.floor(zipCryptoPayload.length / 2));
        zipWriter.flush();
        zipWriter.write(zipCryptoPayload, Math.floor(zipCryptoPayload.length / 2), zipCryptoPayload.length - Math.floor(zipCryptoPayload.length / 2));
        zipWriter.close();

        const emptyEntry = archive.createEntry("empty.txt", { compressionLevel: "none", encryption: "none" });
        emptyEntry.open().close();

        archive.close();
        expect(sink.canWrite).toBe(true);
        const bytes = sink.bytes;
        const sequential = ZipArchive.readSequential(new SequentialSource(bytes), { password: "streampass" });
        const expected = [storePayload, addedPayload, deflatePayload, deflatePayload, zipCryptoPayload, new Uint8Array()];
        for (const entry of sequential) expectBytesEqual(concatBytes(...entry.data), expected.shift()!);
        expect(expected.length).toBe(0);
        // 首条目大小未知且输出不可 seek：预留 ZIP64、bit 3 DataDescriptor。
        expect(readUint16LE(bytes, 4)).toBe(45);
        expect(readUint16LE(bytes, 6) & 0x0008).toBe(0x0008);
        expect(readUint16LE(bytes, 6) & 0x0001).toBe(0);
        expect(archive.usesZip64).toBe(true);
        expect(storeEntry.length).toBe(storePayload.length);
        expect(aesEntry.encryption).toBe("aes256");
        expect(zipCryptoEntry.encryption).toBe("zipcrypto");
        expect(emptyEntry.length).toBe(0);

        const reader = new ZipArchive(bytes, ZipArchiveMode.read, true, { password: "streampass" });
        expect(reader.usesZip64).toBe(true);
        expect(reader.entries.length).toBe(6);
        expectBytesEqual(readAll(reader.getEntry("store.bin")!.open(), 13), storePayload, "nonseek store");
        expectBytesEqual(readAll(reader.getEntry("added.txt")!.open(), 17), addedPayload, "nonseek added");
        expectBytesEqual(readAll(reader.getEntry("deflate.txt")!.open(), 4096), deflatePayload, "nonseek deflate");
        expectBytesEqual(readAll(reader.getEntry("aes.bin")!.open(), 1013), deflatePayload, "nonseek aes");
        expectBytesEqual(readAll(reader.getEntry("zipcrypto.txt")!.open(), 211), zipCryptoPayload, "nonseek zipcrypto");
        expect(readAll(reader.getEntry("empty.txt")!.open(), 7).length).toBe(0);
        reader.close();

        // 错误密码应该在打开 AES / ZipCrypto 条目时或读取时报错。
        const wrongReader = new ZipArchive(bytes, "read", true, { password: "wrong" });
        expectThrows(() => wrongReader.getEntry("zipcrypto.txt")!.open());
        expectThrows(() => wrongReader.getEntry("aes.bin")!.open());
        wrongReader.close();
    });

    it("流式读取应只访问 EOCD/中央目录与条目分块，并解析虚拟 >4GiB 偏移与 ZIP64 大小字段", () => {
        const storeData = new Uint8Array(180_000);
        for (let i = 0; i < storeData.length; i++) storeData[i] = (i * 37 + (i >> 5)) & 0xFF;
        const deflateData = encodeText("streaming read chunked payload 中文 ".repeat(3000));
        const target = new MemoryStream();
        const writerArchive = ZipArchive.create(target, true);
        writerArchive.addEntry("store.bin", storeData, "none");
        writerArchive.addEntry("deflate.txt", deflateData, "optimal");
        writerArchive.close();
        expect(writerArchive.volumeCount).toBe(1);
        expect(writerArchive.volumes.length).toBe(1);
        const bytes = Uint8Array.from(target.toArray());

        const source = new CountingSeekStream(bytes);
        const reader = new ZipArchive(source, ZipArchiveMode.read, true);
        // 打开归档只读取结尾 22+ 字节、定位器/EOCD64（如有）和中央目录，不读取条目数据。
        expect(source.bytesRead).toBeLessThan(5000);
        expect(source.maxRead).toBeLessThan(5000);
        expect(reader.entries.length).toBe(2);
        const storeEntry = reader.getEntry("store.bin")!;
        const deflateEntry = reader.getEntry("deflate.txt")!;
        expect(storeEntry.length).toBe(storeData.length);
        expect(deflateEntry.length).toBe(deflateData.length);
        const storeStream = storeEntry.open();
        expect(storeStream.canSeek).toBe(false);
        expect(storeStream.canWrite).toBe(false);
        expectBytesEqual(readAll(storeStream, 4099), storeData, "counting store");
        expectBytesEqual(readAll(deflateEntry.open(), 777), deflateData, "counting deflate");
        // 整个读取过程中单次底层读取不超过 64KiB+ 头部/尾部小缓冲。
        expect(source.maxRead <= 70000).toBe(true);
        expect(source.bytesRead < bytes.length + 10000).toBe(true);
        reader.close();

        // 虚拟稀疏 >4GiB 偏移的 ZIP64 Store 条目；不实际分配 4GiB。
        const virtual = buildVirtualLargeOffsetArchive();
        expect(virtual.size).toBeGreaterThan(0x1_0000_0000);
        expect(virtual.localOffset).toBeGreaterThan(0xFFFFFFFF);
        const virtualReader = new ZipArchive(virtual.stream, ZipArchiveMode.read, true);
        expect(virtualReader.usesZip64).toBe(true);
        expect(virtual.stream.bytesRead).toBeLessThan(5000);
        const virtualEntry = virtualReader.getEntry("huge-offset.txt")!;
        expect(virtualEntry.usesZip64).toBe(true);
        expect(virtualEntry.length).toBe(virtual.data.length);
        expectBytesEqual(readAll(virtualEntry.open(), 7), virtual.data, "virtual >4GiB offset");
        expect(virtual.stream.bytesRead).toBeLessThan(5000);
        virtualReader.close();

        // 仅解析元数据：中央目录声明 >4GiB 未压缩大小（64 位 ZIP64 extra）。
        const metaName = encodeText("huge-meta.bin");
        const metaExtraData = new Uint8Array(8);
        const hugeSize = 0x1_2345_6789;
        writeUint64LE(metaExtraData, 0, hugeSize);
        const metaExtra = concatBytes(Uint8Array.from([0x01, 0x00, 0x08, 0x00]), metaExtraData);
        const metaCentral = new Uint8Array(46 + metaName.length + metaExtra.length);
        writeUint32LE(metaCentral, 0, 0x02014b50);
        writeUint16LE(metaCentral, 4, 0x032D);
        writeUint16LE(metaCentral, 6, 45);
        writeUint16LE(metaCentral, 8, 0x0800);
        writeUint16LE(metaCentral, 10, 8);
        writeUint32LE(metaCentral, 20, 100);
        writeUint32LE(metaCentral, 24, 0xFFFFFFFF);
        writeUint16LE(metaCentral, 28, metaName.length);
        writeUint16LE(metaCentral, 30, metaExtra.length);
        metaCentral.set(metaName, 46);
        metaCentral.set(metaExtra, 46 + metaName.length);
        const metaEocd = new Uint8Array(22);
        writeUint32LE(metaEocd, 0, 0x06054b50);
        writeUint16LE(metaEocd, 8, 1);
        writeUint16LE(metaEocd, 10, 1);
        writeUint32LE(metaEocd, 12, metaCentral.length);
        writeUint32LE(metaEocd, 16, 0);
        const metaStream = new VirtualSparseStream(metaCentral.length + 22, [
            { offset: 0, data: concatBytes(metaCentral, metaEocd) }
        ]);
        const metaReader = new ZipArchive(metaStream, ZipArchiveMode.read, true);
        const metaEntry = metaReader.getEntry("huge-meta.bin")!;
        expect(metaReader.usesZip64).toBe(true);
        expect(metaEntry.usesZip64).toBe(true);
        expect(metaEntry.length).toBe(hugeSize);
        expect(metaEntry.length > 0xFFFFFFFF).toBe(true);
        expect(metaEntry.compressedLength).toBe(100);
        metaReader.close();
    });
});

describe("Update 保留未知 extra 与重建受管 extra", () => {
    it("Update 应该保留本地/中央未知 extra（0xCAFE/0xBEEF），并保留 Info-ZIP 的 UT/ux 与唯一 ZIP64 extra", () => {
        // 基础未知 extra 夹具：修改原条目并新增条目。
        const original = UNKNOWN_EXTRA_FIXTURE.slice();
        const firstLocalName = readUint16LE(original, 26);
        expect(parseExtraList(original, 30 + firstLocalName, readUint16LE(original, 28)).map(field => field.id)).toEqual([0xCAFE, 0xBEEF]);

        const stream = new MemoryStream();
        stream.write(original, 0, original.length);
        stream.position = 0;
        const updating = new ZipArchive(stream, ZipArchiveMode.update, true);
        const entry = updating.getEntry("extra.txt")!;
        const entryStream = entry.open();
        const originalText = "extra fields payload ".repeat(30);
        expect(decodeText(readAll(entryStream))).toBe(originalText);
        entryStream.seek(0, SeekOrigin.end);
        const suffix = encodeText(" appended");
        entryStream.write(suffix, 0, suffix.length);
        entryStream.close();
        updating.addEntry("added.txt", "added unknown-extra test", "none");
        updating.close();
        const updated = Uint8Array.from(stream.toArray());
        const localNameLength = readUint16LE(updated, 26);
        const localExtras = parseExtraList(updated, 30 + localNameLength, readUint16LE(updated, 28));
        const central = findSignature(updated, 0x02014b50);
        const centralNameLength = readUint16LE(updated, central + 28);
        const centralExtras = parseExtraList(updated, central + 46 + centralNameLength, readUint16LE(updated, central + 30));
        for (const list of [localExtras, centralExtras]) {
            expect(list.filter(field => field.id === 0xCAFE).length).toBe(1);
            expect(list.filter(field => field.id === 0xBEEF).length).toBe(1);
            expect(decodeText(list.find(field => field.id === 0xCAFE)!.data)).toBe("hello");
            expect(decodeText(list.find(field => field.id === 0xBEEF)!.data)).toBe("xyz");
            expect(list.filter(field => field.id === 0x0001).length).toBe(0);
        }
        const updatedReader = new ZipArchive(new MemoryStream(updated), "read", true);
        expect(decodeText(readAll(updatedReader.getEntry("extra.txt")!.open()))).toBe(originalText + " appended");
        expect(decodeText(readAll(updatedReader.getEntry("added.txt")!.open()))).toBe("added unknown-extra test");
        updatedReader.close();

        // Info-ZIP 强制 ZIP64+ZipCrypto（bit 3 DataDescriptor + UT/ux 未知 extra）夹具。
        const fzOriginal = ZIP64_ZIPCRYPTO_EXTRA_FIXTURE.slice();
        const fzStream = new MemoryStream();
        fzStream.write(fzOriginal, 0, fzOriginal.length);
        fzStream.position = 0;
        const fzUpdate = new ZipArchive(fzStream, ZipArchiveMode.update, true, { password: "secret" });
        expect(fzUpdate.usesZip64).toBe(true);
        fzUpdate.addEntry("added.txt", "added to zip64 zipcrypto archive", "none");
        fzUpdate.close();
        const fzUpdated = Uint8Array.from(fzStream.toArray());
        const fzLocalName = readUint16LE(fzUpdated, 26);
        const fzLocalExtras = parseExtraList(fzUpdated, 30 + fzLocalName, readUint16LE(fzUpdated, 28));
        const fzCentral = findSignature(fzUpdated, 0x02014b50);
        const fzCentralName = readUint16LE(fzUpdated, fzCentral + 28);
        const fzCentralExtras = parseExtraList(fzUpdated, fzCentral + 46 + fzCentralName, readUint16LE(fzUpdated, fzCentral + 30));
        for (const list of [fzLocalExtras, fzCentralExtras]) {
            expect(list.filter(field => field.id === 0x5455).length).toBe(1);
            expect(list.filter(field => field.id === 0x7875).length).toBe(1);
            expect(list.filter(field => field.id === 0x0001).length).toBe(1);
            expect(list.filter(field => field.id === 0x9901).length).toBe(0);
        }
        const fzReader = new ZipArchive(fzUpdated, "read", true, { password: "secret" });
        expect(fzReader.usesZip64).toBe(true);
        expect(decodeText(readAll(fzReader.getEntry("zc.txt")!.open("secret")))).toBe("Info-ZIP ZipCrypto fixture data");
        expect(decodeText(readAll(fzReader.getEntry("added.txt")!.open("secret")))).toBe("added to zip64 zipcrypto archive");
        fzReader.close();
    });

    it("Update 应该保留未知 extra 并只重建一份 AES extra（无重复 0x9901）", () => {
        const target = new MemoryStream();
        const originalArchive = ZipArchive.create(target, true, { password: "secret", encryption: "aes256" });
        const originalData = encodeText("AES extra preserve payload 中文 ".repeat(30));
        originalArchive.addEntry("aes.txt", originalData, "optimal");
        originalArchive.close();
        const unknownTlv = Uint8Array.from([0xFE, 0xCA, 0x05, 0x00, 1, 2, 3, 4, 5]);
        const injected = injectUnknownExtraIntoSingleEntryZip(Uint8Array.from(target.toArray()), unknownTlv);

        const injectedReader = new ZipArchive(new MemoryStream(injected), "read", true, { password: "secret" });
        expectBytesEqual(readAll(injectedReader.getEntry("aes.txt")!.open()), originalData, "injected aes read");
        injectedReader.close();

        const stream = new MemoryStream();
        stream.write(injected, 0, injected.length);
        stream.position = 0;
        const updating = new ZipArchive(stream, ZipArchiveMode.update, true, { password: "secret" });
        updating.addEntry("added.txt", "added after aes extra update", "none");
        updating.close();
        const updated = Uint8Array.from(stream.toArray());
        const localNameLength = readUint16LE(updated, 26);
        const localExtras = parseExtraList(updated, 30 + localNameLength, readUint16LE(updated, 28));
        const central = findSignature(updated, 0x02014b50);
        const centralNameLength = readUint16LE(updated, central + 28);
        const centralExtras = parseExtraList(updated, central + 46 + centralNameLength, readUint16LE(updated, central + 30));
        for (const list of [localExtras, centralExtras]) {
            expect(list.filter(field => field.id === 0xCAFE).length).toBe(1);
            expect(list.filter(field => field.id === 0x9901).length).toBe(1);
            expect(list.filter(field => field.id === 0x0001).length).toBe(0);
            const aesExtra = list.find(field => field.id === 0x9901)!.data;
            expect(aesExtra.length).toBe(7);
            expect(readUint16LE(aesExtra, 0)).toBe(2); // AE-2
            expect(aesExtra[2]).toBe(0x41);
            expect(aesExtra[3]).toBe(0x45);
            expect(aesExtra[4]).toBe(3); // AES-256
            expect(readUint16LE(aesExtra, 5)).toBe(8); // 实际 Deflate 方法
            expect(decodeText(list.find(field => field.id === 0xCAFE)!.data)).toBe("\x01\x02\x03\x04\x05");
        }
        const reader = new ZipArchive(updated, "read", true, { password: "secret" });
        expectBytesEqual(readAll(reader.getEntry("aes.txt")!.open()), originalData, "updated aes extra read");
        expect(decodeText(readAll(reader.getEntry("added.txt")!.open()))).toBe("added after aes extra update");
        reader.close();
    });
});

describe("确定性随机 fuzz 自读", () => {
    it("随机分块/加密/压缩级别/非零 byteOffset 视图应可流式写入并分块读回", () => {
        let state = 0x5EED1234 >>> 0;
        const random = (): number => {
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
            return state;
        };
        const levels: Array<"none" | "fastest" | "optimal" | "smallestSize"> = ["none", "fastest", "optimal", "smallestSize"];
        const encryptions: Array<"none" | "zipcrypto" | "aes128" | "aes192" | "aes256"> = ["none", "zipcrypto", "aes128", "aes192", "aes256"];
        for (let round = 0; round < 4; round++) {
            const target = new MemoryStream();
            const archive = ZipArchive.create(target, true, { password: "fuzzpass" });
            const expected = new Map<string, Uint8Array>();
            const count = 2 + (random() % 4);
            for (let i = 0; i < count; i++) {
                const size = random() % 5000;
                const data = new Uint8Array(size);
                const compressible = (random() & 1) === 0;
                for (let j = 0; j < size; j++) {
                    data[j] = compressible ? ((j * 13 + i * 7) & 0xFF) : (random() >>> 24);
                }
                const level = levels[random() % levels.length];
                const encryption = encryptions[random() % encryptions.length];
                const name = `r${round}/f${i}-${level}-${encryption}.bin`;
                if ((random() & 1) === 0) {
                    archive.addEntry(name, data, { compressionLevel: level, encryption });
                } else {
                    const entry = archive.createEntry(name, { compressionLevel: level, encryption });
                    const writer = entry.open();
                    let offset = 0;
                    while (offset < size) {
                        const take = Math.min(size - offset, 1 + (random() % 900));
                        // 使用带非零 byteOffset 的 subarray 作为写入视图，覆盖底层 MemoryStream 的视图偏移边界。
                        const withPrefix = new Uint8Array(take + 3);
                        withPrefix.set(data.subarray(offset, offset + take), 1);
                        const view = withPrefix.subarray(1, 1 + take);
                        writer.write(view, 0, take);
                        offset += take;
                        if (random() % 3 === 0) writer.flush();
                    }
                    if ((random() & 1) === 0) writer.close();
                }
                expected.set(name, data);
            }
            archive.close();
            const bytes = Uint8Array.from(target.toArray());
            const source = new CountingSeekStream(bytes);
            const reader = new ZipArchive(source, ZipArchiveMode.read, true, { password: "fuzzpass" });
            expect(reader.entries.length).toBe(expected.size);
            for (const [name, data] of expected) {
                const entry = reader.getEntry(name)!;
                expect(entry.length).toBe(data.length);
                const chunk = 1 + (random() % 333);
                expectBytesEqual(readAll(entry.open(), chunk), data, name);
                // AE-2 中央目录 CRC 为 0，流式读取完整校验后应回填实际 CRC。
                expect(entry.crc32).toBe(crc32(data));
            }
            reader.close();
        }
    });
});
