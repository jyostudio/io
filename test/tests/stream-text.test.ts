import { describe, it, expect } from "../runner";
import { MemoryStream, Stream, StreamReader, StreamWriter, SeekOrigin } from "../../src/index";
import UTF8Encoding from "@jyostudio/text/dist/utf8-encoding.js";
import UnicodeEncoding from "@jyostudio/text/dist/unicode-encoding.js";
import UTF32Encoding from "@jyostudio/text/dist/utf32-encoding.js";

class ChunkedReadStream extends Stream {
    #data: Uint8Array;
    #position: number = 0;
    #chunkSize: number;

    public readCalls: number = 0;
    public bytesRead: number = 0;
    public maxReadRequest: number = 0;

    public constructor(data: Uint8Array, chunkSize: number = 1) {
        super();
        this.#data = data;
        this.#chunkSize = chunkSize;
    }

    public override get canRead(): boolean {
        return true;
    }

    public override get canSeek(): boolean {
        return false;
    }

    public override get canWrite(): boolean {
        return false;
    }

    public override get length(): number {
        return this.#data.length;
    }

    public override get position(): number {
        return this.#position;
    }

    public override set position(value: number) {
        this.#position = value;
    }

    public override flush(): void {
    }

    public override seek(offset: number, origin: SeekOrigin): number {
        throw new EvalError("不支持查找。");
    }

    public override setLength(value: number): void {
        throw new EvalError("不支持设置长度。");
    }

    public override read(buffer: Uint8Array, offset: number, count: number): number {
        this.readCalls++;
        if (count > this.maxReadRequest) this.maxReadRequest = count;
        if (this.#position >= this.#data.length || count === 0) return 0;
        const n = Math.min(count, this.#chunkSize, this.#data.length - this.#position);
        buffer.set(this.#data.subarray(this.#position, this.#position + n), offset);
        this.#position += n;
        this.bytesRead += n;
        return n;
    }

    public override write(buffer: Uint8Array, offset: number, count: number): void {
        throw new EvalError("当前流不支持写入。");
    }
}

class AsyncOnlyMemoryStream extends Stream {
    #input: Uint8Array;
    #readPosition: number = 0;
    #chunkSize: number;
    #output: number[] = [];

    public syncReadCalls: number = 0;
    public asyncReadCalls: number = 0;
    public syncWriteCalls: number = 0;
    public asyncWriteCalls: number = 0;
    public syncFlushCalls: number = 0;
    public asyncFlushCalls: number = 0;
    public closeAsyncCalls: number = 0;
    public closed: boolean = false;

    public constructor(input: Uint8Array = new Uint8Array(0), chunkSize: number = 1) {
        super();
        this.#input = input;
        this.#chunkSize = chunkSize;
    }

    public get remainingInput(): number {
        return this.#input.length - this.#readPosition;
    }

    public toUint8Array(): Uint8Array {
        return Uint8Array.from(this.#output);
    }

    public override get canRead(): boolean {
        return true;
    }

    public override get canSeek(): boolean {
        return false;
    }

    public override get canWrite(): boolean {
        return true;
    }

    public override get length(): number {
        return this.#output.length;
    }

    public override get position(): number {
        return this.#output.length;
    }

    public override set position(value: number) {
    }

    public override flush(): void {
        this.syncFlushCalls++;
    }

    public async flushAsync(): Promise<void> {
        await Promise.resolve();
        this.asyncFlushCalls++;
    }

    public override seek(offset: number, origin: SeekOrigin): number {
        throw new EvalError("不支持查找。");
    }

    public override setLength(value: number): void {
        throw new EvalError("不支持设置长度。");
    }

    public override read(buffer: Uint8Array, offset: number, count: number): number {
        this.syncReadCalls++;
        return 0;
    }

    public override async readAsync(buffer: Uint8Array, offset: number, count: number): Promise<Uint8Array> {
        this.asyncReadCalls++;
        await Promise.resolve();
        if (this.#readPosition >= this.#input.length || count === 0) {
            return buffer.slice(offset, offset);
        }
        const n = Math.min(count, this.#chunkSize, this.#input.length - this.#readPosition);
        buffer.set(this.#input.subarray(this.#readPosition, this.#readPosition + n), offset);
        this.#readPosition += n;
        return buffer.slice(offset, offset + n);
    }

    public override write(buffer: Uint8Array, offset: number, count: number): void {
        this.syncWriteCalls++;
        throw new Error("该流只支持异步写入，请使用 writeAsync()。");
    }

    public override async writeAsync(buffer: Uint8Array, offset: number, count: number): Promise<number> {
        this.asyncWriteCalls++;
        await Promise.resolve();
        for (let i = 0; i < count; i++) {
            this.#output.push(buffer[offset + i]);
        }
        return count;
    }

    public async closeAsync(): Promise<void> {
        this.closeAsyncCalls++;
        this.closed = true;
    }

    public override [Symbol.dispose](): void {
        this.closed = true;
        super[Symbol.dispose]();
    }
}

function encodeBytes(encoding: any, text: string, includePreamble: boolean = false): Uint8Array {
    const content = encoding.getBytes(text);
    const preamble = includePreamble ? encoding.getPreamble?.() ?? new Uint8Array(0) : new Uint8Array(0);
    const result = new Uint8Array(preamble.length + content.length);
    result.set(preamble, 0);
    result.set(content, preamble.length);
    return result;
}

function readAllChunkedSync(data: Uint8Array, encoding: any, bufferSize: number, chunkSize: number, detect: boolean = false): string {
    const reader = new StreamReader(new ChunkedReadStream(data, chunkSize), encoding, detect, bufferSize, true);
    const chars: string[] = [];
    while (true) {
        const code = reader.read();
        if (code === -1) break;
        chars.push(String.fromCharCode(code));
    }
    reader.close();
    return chars.join("");
}

describe("StreamWriter / StreamReader 类测试", () => {
    it("应该使用 UTF-8 写入并读取文本", () => {
        const ms = new MemoryStream();
        const writer = new StreamWriter(ms, new UTF8Encoding(), 8, true);
        writer.write("Hello");
        writer.write(42);
        writer.write(true);
        writer.writeLine("!");
        writer.write(["a", "b", "c"], 1, 2);
        writer.flush();

        ms.position = 0;
        const reader = new StreamReader(ms, new UTF8Encoding(), false, 4, true);
        expect(reader.peek()).toBe("H".charCodeAt(0));
        expect(reader.read()).toBe("H".charCodeAt(0));
        const chars = new Array<string>(5);
        expect(reader.read(chars, 0, 5)).toBe(5);
        expect(chars.join("")).toBe("ello4");
        expect(reader.readLine()).toBe("2True!");
        expect(reader.readToEnd()).toBe("bc");
        expect(reader.read()).toBe(-1);
        expect(reader.peek()).toBe(-1);
        expect(reader.readLine()).toBe(null);

        reader.close();
        writer.close();
        expect(ms.canRead).toBe(true);
    });

    it("应该根据 BOM 自动检测编码并跳过 BOM", () => {
        const ms = new MemoryStream();
        const writer = new StreamWriter(ms, new UnicodeEncoding(true, true), 16, true);
        writer.write("AB");
        writer.close();

        ms.position = 0;
        const reader = new StreamReader(ms, new UTF8Encoding(), true, 16, true);
        expect(reader.readToEnd()).toBe("AB");
        expect(reader.encoding instanceof UnicodeEncoding).toBe(true);
        reader.close();

        const ms2 = new MemoryStream();
        const writer2 = new StreamWriter(ms2, new UTF32Encoding(false, true), 32, true);
        writer2.write("CD");
        writer2.close();
        ms2.position = 0;
        const reader2 = new StreamReader(ms2, new UTF8Encoding(), true, 32, true);
        expect(reader2.readToEnd()).toBe("CD");
        expect(reader2.encoding instanceof UTF32Encoding).toBe(true);
        reader2.close();
    });

    it("应该支持 autoFlush 与 leaveOpen=false 关闭底层流", () => {
        const ms = new MemoryStream();
        const writer = new StreamWriter(ms, new UTF8Encoding(), 16, false);
        writer.autoFlush = true;
        writer.write("x");
        expect(ms.length).toBe(1);
        writer.close();
        expect(() => ms.canRead).toThrow();

        const ms2 = new MemoryStream();
        const writer2 = new StreamWriter(ms2, new UTF8Encoding(), 16, false);
        writer2.writeLine("line");
        writer2.close();

        const broken = new MemoryStream();
        const writer3 = new StreamWriter(broken, new UTF8Encoding(), 16, true);
        writer3.write("abc");
        writer3.close();
        broken.position = 0;
        const reader = new StreamReader(broken, new UTF8Encoding(), false, 4, true);
        expect(reader.readLine()).toBe("abc");
        reader.close();
    });

    it("应该增量读取而不是在首次读取时消耗整个底层流", () => {
        const text = "你好世界ABC😀";
        const data = encodeBytes(new UTF8Encoding(), text);
        const stream = new ChunkedReadStream(data, 4);
        const reader = new StreamReader(stream, new UTF8Encoding(), false, 4, true);

        expect(reader.peek()).toBe("你".charCodeAt(0));
        expect(stream.readCalls).toBe(1);
        expect(stream.bytesRead).toBe(4);
        expect(stream.maxReadRequest).toBe(4);
        expect(stream.bytesRead).toBeLessThan(data.length);

        expect(reader.read()).toBe("你".charCodeAt(0));
        expect(stream.readCalls).toBe(1);
        expect(reader.readToEnd()).toBe("好世界ABC😀");
        expect(reader.read()).toBe(-1);
        reader.close();

        const emojiData = encodeBytes(new UTF8Encoding(), "A😀汉B");
        const tinyStream = new ChunkedReadStream(emojiData, 1);
        const tinyReader = new StreamReader(tinyStream, new UTF8Encoding(), false, 8, true);
        expect(String.fromCharCode(tinyReader.read())).toBe("A");
        expect(tinyStream.bytesRead).toBe(1);
        expect(tinyStream.bytesRead).toBeLessThan(emojiData.length);
        const high = tinyReader.read();
        const low = tinyReader.read();
        expect(String.fromCharCode(high, low)).toBe("😀");
        expect(tinyStream.bytesRead).toBe(5);
        expect(tinyStream.bytesRead).toBeLessThan(emojiData.length);
        expect(tinyReader.readToEnd()).toBe("汉B");
        tinyReader.close();
    });

    it("应该处理多字节字符跨读取块边界（UTF-8/UTF-16/UTF-32）", () => {
        const sample = "Aé中😀\n尾";
        const cases: Array<{ name: string; encoding: any; bufferSize: number }> = [
            { name: "UTF-8", encoding: new UTF8Encoding(), bufferSize: 1 },
            { name: "UTF-16LE", encoding: new UnicodeEncoding(false, true), bufferSize: 1 },
            { name: "UTF-16BE", encoding: new UnicodeEncoding(true, true), bufferSize: 2 },
            { name: "UTF-32LE", encoding: new UTF32Encoding(false, true), bufferSize: 3 },
            { name: "UTF-32BE", encoding: new UTF32Encoding(true, true), bufferSize: 2 }
        ];
        for (const item of cases) {
            const data = encodeBytes(item.encoding, sample);
            expect(readAllChunkedSync(data, item.encoding, item.bufferSize, 1, false)).toBe(sample);
        }
    });

    it("应该在小缓冲区下按顺序识别并跳过各类 BOM，空流语义保持不变", () => {
        const text = "A中😀";
        const cases: Array<{ encoding: any; codePage: number; ctor: Function }> = [
            { encoding: new UTF8Encoding(true), codePage: 65001, ctor: UTF8Encoding },
            { encoding: new UTF32Encoding(false, true), codePage: 12000, ctor: UTF32Encoding },
            { encoding: new UTF32Encoding(true, true), codePage: 12001, ctor: UTF32Encoding },
            { encoding: new UnicodeEncoding(false, true), codePage: 1200, ctor: UnicodeEncoding },
            { encoding: new UnicodeEncoding(true, true), codePage: 1201, ctor: UnicodeEncoding }
        ];
        for (const item of cases) {
            const data = encodeBytes(item.encoding, text, true);
            const stream = new ChunkedReadStream(data, 1);
            const reader = new StreamReader(stream, new UTF8Encoding(), true, 1, true);
            expect(reader.readToEnd()).toBe(text);
            expect(reader.encoding instanceof item.ctor).toBe(true);
            expect(reader.encoding.codePage).toBe(item.codePage);
            expect(stream.bytesRead).toBe(data.length);
            reader.close();
        }

        const bomOnly = new UnicodeEncoding(true, true).getPreamble();
        const bomOnlyReader = new StreamReader(new ChunkedReadStream(bomOnly, 1), new UTF8Encoding(), true, 1, true);
        expect(bomOnlyReader.readToEnd()).toBe("");
        expect(bomOnlyReader.encoding instanceof UnicodeEncoding).toBe(true);

        const empty = new MemoryStream();
        const emptyReader = new StreamReader(empty, new UTF8Encoding(), true, 2, true);
        expect(emptyReader.peek()).toBe(-1);
        expect(emptyReader.read()).toBe(-1);
        const untouched = ["x", "y"];
        expect(emptyReader.read(untouched, 0, 2)).toBe(0);
        expect(untouched.join("")).toBe("xy");
        expect(emptyReader.readLine()).toBe(null);
        expect(emptyReader.readToEnd()).toBe("");
        expect(emptyReader.encoding.codePage).toBe(65001);
        emptyReader.close();
    });

    it("detectEncodingFromByteOrderMarks=false 时不应识别并跳过 BOM", () => {
        const encoding = new UTF8Encoding(true);
        const data = encodeBytes(encoding, "A中", true);
        const reader = new StreamReader(new ChunkedReadStream(data, 1), encoding, false, 2, true);
        expect(reader.readToEnd()).toBe("\uFEFFA中");
        expect(reader.encoding.codePage).toBe(65001);
        reader.close();
    });

    it("同步 readLine 应处理跨块的 CR/LF，readBlock 继续基于增量 read 工作", () => {
        const text = "line1\r\nline2\nline3\rline4\r\n";
        const data = encodeBytes(new UTF8Encoding(), text);
        const lineReader = new StreamReader(new ChunkedReadStream(data, 1), new UTF8Encoding(), false, 2, true);
        expect(lineReader.peek()).toBe("l".charCodeAt(0));
        expect(lineReader.readLine()).toBe("line1");
        expect(lineReader.readLine()).toBe("line2");
        expect(lineReader.readLine()).toBe("line3");
        expect(lineReader.readLine()).toBe("line4");
        expect(lineReader.readLine()).toBe(null);
        lineReader.close();

        const blockReader = new StreamReader(new ChunkedReadStream(data, 1), new UTF8Encoding(), false, 2, true);
        const block = new Array<string>(5);
        expect(blockReader.readBlock(block, 0, 5)).toBe(5);
        expect(block.join("")).toBe("line1");
        expect(blockReader.read()).toBe("\r".charCodeAt(0));
        blockReader.close();
    });

    it("异步 StreamReader 应跨块增量解码并支持 readAsync/readLineAsync/readToEndAsync", async () => {
        const text = "你a\r\n第二行😀\n尾";
        const data = encodeBytes(new UTF8Encoding(), text);
        const stream = new AsyncOnlyMemoryStream(data, 1);
        const reader = new StreamReader(stream, new UTF8Encoding(), false, 2, true);

        expect(String.fromCharCode(await reader.readAsync())).toBe("你");
        const one = new Array<string>(1);
        expect(await reader.readAsync(one, 0, 1)).toBe(1);
        expect(one[0]).toBe("a");
        expect(await reader.readLineAsync()).toBe("");
        expect(await reader.readLineAsync()).toBe("第二行😀");
        expect(await reader.readToEndAsync()).toBe("尾");
        expect(await reader.readAsync()).toBe(-1);
        expect(await reader.readAsync(one, 0, 1)).toBe(0);
        expect(await reader.readLineAsync()).toBe(null);
        expect(await reader.readToEndAsync()).toBe("");
        expect(stream.syncReadCalls).toBe(0);
        expect(stream.asyncReadCalls).toBeGreaterThan(0);

        reader.close();
        expect(stream.closed).toBe(false);
        expect(() => reader.readAsync()).toThrow();
        expect(() => reader.readLineAsync()).toThrow();
        expect(() => reader.readToEndAsync()).toThrow();

        const closeStream = new AsyncOnlyMemoryStream(data, 1);
        const closeReader = new StreamReader(closeStream, new UTF8Encoding(), false, 2, false);
        expect(await closeReader.readToEndAsync()).toBe(text);
        closeReader.close();
        expect(closeStream.closed).toBe(true);
    });

    it("异步 StreamReader 应支持 BOM 检测，并允许 peek/read 消费已缓冲文本", async () => {
        const encoding = new UTF32Encoding(true, true);
        const text = "中😀AB";
        const data = encodeBytes(encoding, text, true);
        const stream = new AsyncOnlyMemoryStream(data, 1);
        const reader = new StreamReader(stream, new UTF8Encoding(), true, 1, true);
        expect(reader.encoding instanceof UTF8Encoding).toBe(true);
        expect(await reader.readToEndAsync()).toBe(text);
        expect(reader.encoding instanceof UTF32Encoding).toBe(true);
        expect(reader.encoding.codePage).toBe(12001);
        expect(stream.syncReadCalls).toBe(0);
        reader.close();

        const bufferedStream = new AsyncOnlyMemoryStream(encodeBytes(new UTF8Encoding(), "AB"), 4);
        const bufferedReader = new StreamReader(bufferedStream, new UTF8Encoding(), false, 8, true);
        expect(String.fromCharCode(await bufferedReader.readAsync())).toBe("A");
        expect(bufferedReader.peek()).toBe("B".charCodeAt(0));
        expect(bufferedReader.read()).toBe("B".charCodeAt(0));
        expect(bufferedStream.syncReadCalls).toBe(0);
        bufferedReader.close();

        const emptyStream = new AsyncOnlyMemoryStream(new Uint8Array(0), 1);
        const emptyReader = new StreamReader(emptyStream, new UTF8Encoding(), true, 1, true);
        expect(await emptyReader.readAsync()).toBe(-1);
        const emptyBuffer = ["x", "y"];
        expect(await emptyReader.readAsync(emptyBuffer, 0, 2)).toBe(0);
        expect(emptyBuffer.join("")).toBe("xy");
        expect(await emptyReader.readLineAsync()).toBe(null);
        expect(await emptyReader.readToEndAsync()).toBe("");
        emptyReader.close();
    });

    it("异步底层流上调用同步读取应抛出明确提示且之后仍可异步读取", async () => {
        const stream = new AsyncOnlyMemoryStream(encodeBytes(new UTF8Encoding(), "异步文本"), 1);
        const reader = new StreamReader(stream, new UTF8Encoding(), true, 2, true);
        expect(() => reader.peek()).toThrow();
        expect(() => reader.read()).toThrow();
        expect(() => reader.readLine()).toThrow();
        expect(() => reader.readToEnd()).toThrow();
        expect(await reader.readToEndAsync()).toBe("异步文本");
        reader.close();
    });

    it("StreamWriter.writeAsync 应支持全部重载，前导码只写一次且 flushAsync 使用异步底层方法", async () => {
        const stream = new AsyncOnlyMemoryStream();
        const encoding = new UTF8Encoding(true);
        const writer = new StreamWriter(stream, encoding, 4, true);

        await writer.writeAsync("A");
        await writer.writeAsync(new Uint8Array([66, 67]));
        await writer.writeAsync(["D", "E", "F"]);
        await writer.writeAsync(["G", "H"], 1, 1);
        await writer.writeAsync(7);
        await writer.writeAsync(true);
        await writer.writeAsync({ toString: () => "!" });
        await writer.writeAsync(["I"]);
        await writer.flushAsync();

        const text = "ABCDEFH7True!I";
        const expected = encodeBytes(encoding, text, true);
        expect(Array.from(stream.toUint8Array())).toEqual(Array.from(expected));
        expect(stream.syncWriteCalls).toBe(0);
        expect(stream.syncFlushCalls).toBe(0);
        expect(stream.asyncFlushCalls).toBe(1);
        expect(stream.asyncWriteCalls).toBeGreaterThan(0);
        const writeCalls = stream.asyncWriteCalls;

        await writer.flushAsync();
        expect(Array.from(stream.toUint8Array())).toEqual(Array.from(expected));
        expect(stream.asyncFlushCalls).toBe(2);
        expect(stream.asyncWriteCalls).toBe(writeCalls);

        await writer.closeAsync();
        expect(stream.closed).toBe(false);
        expect(stream.syncWriteCalls).toBe(0);
        expect(stream.syncFlushCalls).toBe(0);
        expect(() => writer.writeAsync("x")).toThrow();
        expect(() => writer.writeLineAsync("x")).toThrow();
        expect(() => writer.flushAsync()).toThrow();
        expect(() => writer.closeAsync()).toThrow();
    });

    it("writeLineAsync 的全部重载与 autoFlush 应等待异步 flush", async () => {
        const stream = new AsyncOnlyMemoryStream();
        const encoding = new UTF8Encoding(true);
        const writer = new StreamWriter(stream, encoding, 4, true);
        writer.autoFlush = true;

        await writer.writeAsync("你");
        expect(Array.from(stream.toUint8Array())).toEqual(Array.from(encodeBytes(encoding, "你", true)));
        expect(stream.asyncFlushCalls).toBe(1);

        await writer.writeLineAsync();
        await writer.writeLineAsync("行");
        await writer.writeLineAsync(["a", "b", "c"], 1, 2);
        await writer.writeLineAsync(false);
        await writer.writeLineAsync(12);
        await writer.writeLineAsync({ toString: () => "obj" });
        await writer.writeLineAsync(["x", "y"]);

        const expectedText = "你\r\n行\r\nbc\r\nFalse\r\n12\r\nobj\r\nxy\r\n";
        expect(Array.from(stream.toUint8Array())).toEqual(Array.from(encodeBytes(encoding, expectedText, true)));
        expect(stream.asyncFlushCalls).toBe(8);
        expect(stream.syncWriteCalls).toBe(0);
        expect(stream.syncFlushCalls).toBe(0);

        writer.autoFlush = false;
        const beforeFlush = Array.from(stream.toUint8Array());
        const flushCallsBefore = stream.asyncFlushCalls;
        await writer.writeAsync("z");
        expect(Array.from(stream.toUint8Array())).toEqual(beforeFlush);
        expect(stream.asyncFlushCalls).toBe(flushCallsBefore);
        await writer.flushAsync();
        expect(Array.from(stream.toUint8Array())).toEqual(Array.from(encodeBytes(encoding, expectedText + "z", true)));
        expect(stream.asyncFlushCalls).toBe(flushCallsBefore + 1);

        await writer.closeAsync();
        expect(stream.closed).toBe(false);
        expect(stream.syncWriteCalls).toBe(0);
        expect(stream.syncFlushCalls).toBe(0);
    });

    it("closeAsync 应先异步 flush 再按 leaveOpen 关闭，并在缺少异步方法时回退", async () => {
        const stream = new AsyncOnlyMemoryStream();
        const encoding = new UTF8Encoding();
        const writer = new StreamWriter(stream, encoding, 4, false);
        await writer.writeAsync("close");
        await writer.closeAsync();
        expect(Array.from(stream.toUint8Array())).toEqual(Array.from(encodeBytes(encoding, "close")));
        expect(stream.closed).toBe(true);
        expect(stream.closeAsyncCalls).toBe(1);
        expect(stream.syncWriteCalls).toBe(0);
        expect(stream.syncFlushCalls).toBe(0);
        expect(stream.asyncFlushCalls).toBe(1);
        expect(() => writer.writeAsync("x")).toThrow();

        const fallbackStream = new AsyncOnlyMemoryStream();
        (fallbackStream as any).flushAsync = undefined;
        (fallbackStream as any).closeAsync = undefined;
        const fallbackWriter = new StreamWriter(fallbackStream, encoding, 8, false);
        await fallbackWriter.writeAsync("fallback");
        await fallbackWriter.flushAsync();
        expect(Array.from(fallbackStream.toUint8Array())).toEqual(Array.from(encodeBytes(encoding, "fallback")));
        expect(fallbackStream.syncFlushCalls).toBe(1);
        expect(fallbackStream.asyncFlushCalls).toBe(0);
        await fallbackWriter.closeAsync();
        expect(fallbackStream.closed).toBe(true);
        expect(fallbackStream.syncFlushCalls).toBe(2);
    });

    it("异步读写应继续兼容 MemoryStream，且同步 autoFlush 既有行为保持", async () => {
        const ms = new MemoryStream();
        const encoding = new UTF8Encoding();
        const writer = new StreamWriter(ms, encoding, 4, true);
        await writer.writeAsync("异步😀");
        await writer.flushAsync();
        ms.position = 0;
        const reader = new StreamReader(ms, encoding, false, 2, true);
        expect(await reader.readToEndAsync()).toBe("异步😀");
        reader.close();
        await writer.closeAsync();

        const syncMs = new MemoryStream();
        const syncWriter = new StreamWriter(syncMs, new UTF8Encoding(), 16, true);
        syncWriter.write("abc");
        expect(syncMs.length).toBe(0);
        syncWriter.autoFlush = true;
        expect(syncMs.length).toBe(3);
        syncWriter.write("d");
        expect(syncMs.length).toBe(4);
        syncWriter.close();

        const bomMs = new MemoryStream();
        const bomWriter = new StreamWriter(bomMs, new UTF8Encoding(true), 16, true);
        bomWriter.autoFlush = true;
        expect(bomMs.length).toBe(3);
        bomWriter.close();
    });
});
