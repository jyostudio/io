import { describe, it, expect } from "../runner";
import { CompressionMode, MemoryStream, Stream } from "../../src/index";
import BrotliStreamDefault, { BrotliStream } from "../../src/compression/brotli-stream";
import { BrotliBlockMatcher, BrotliDecoder, brotliCompress, brotliDecompress } from "../../src/compression/brotli-codec";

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

function hexToBytes(hex: string): Uint8Array {
    const bytes = new Uint8Array(hex.length >> 1);
    for (let i = 0; i < bytes.length; i++) {
        bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return bytes;
}

function randomBytes(length: number, seed: number): Uint8Array {
    const output = new Uint8Array(length);
    let state = seed >>> 0;
    for (let i = 0; i < length; i++) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        output[i] = (state >>> 24) & 0xff;
    }
    return output;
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
        if (result.length === 0) break;
        chunks.push(result.slice());
    }
    return concatBytes(...chunks);
}

function expectThrows(fn: () => void): Error {
    let threw = false;
    let caught: unknown;
    try {
        fn();
    } catch (error) {
        threw = true;
        caught = error;
    }
    expect(threw).toBe(true);
    return caught instanceof Error ? caught : new Error(String(caught));
}

async function expectRejects(fn: () => Promise<unknown>): Promise<Error> {
    let threw = false;
    let caught: unknown;
    try {
        await fn();
    } catch (error) {
        threw = true;
        caught = error;
    }
    expect(threw).toBe(true);
    return caught instanceof Error ? caught : new Error(String(caught));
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
        if (chunk.length > count) throw new Error("测试输入块大于读取缓冲区。");
        buffer.set(chunk, offset);
        return buffer.slice(offset, offset + chunk.length);
    }
}

// 以下标准 Brotli 向量由 Node.js zlib.brotliCompressSync 在质量 1/6/11 下生成，
// 用于在 Web 与 Node 两种环境中验证对标准压缩器输出的解码兼容性。
const NODE_SMALL_TEXT = "hello brotli stream";
const NODE_SMALL_HEX = "0b098068656c6c6f2062726f746c692073747265616d03";

const NODE_REPEATED_TEXT = "Brotli 流式压缩测试！ The quick brown fox jumps over the lazy dog. ".repeat(60);
const NODE_REPEATED_VECTORS: Array<[number, string]> = [
    [1, "8bab080080aaaaaaeaff74e5c3c92e073d9ced70d9d4964dccd4546dbbe9d900cc4e7639d8c94e7ad3db55d5ec66700017bfd2548a396c0097c0708909924d096fb4b3a73bf6d7dedeecdf73fd56232c3806552635624173878c1654aaed47d0c40564c1d144db8a94f200ec7631028001"],
    [6, "1b5711008cd4484d733b10f094344015287041ded9fb60de0d070e39608edb4ab879f6de8522a80ed49806ae8c5cc6adcbbc57a32dfe587cf02354f208b598653c07c27851f67e5a190fbf0c320e320240a79f1b3746010d"],
    [11, "1b5711089d09760cc53411300a6f1ba1d24b880a226fa95e486a32d83e21a0c98292ad8bf18992d731b0c2de60030e1c12c8071d4827f443d62d178f69911689dc935afa7c7638f50d86838828e3569819f720230088deb0bd0100"]
];

const NODE_DICTIONARY_TEXT = "The time of the test is now. This website provides compression and search features for everyone. ".repeat(25);
const NODE_DICTIONARY_VECTORS: Array<[number, string]> = [
    [1, "0bbc040080aaaaaaeaff74e5c3c96e273d5cd4545941e5a02a0ac2626660b00117388603e28883d87003667c46f53289b445f8403a7b54c284eddf85324df878cb9238e1af750acdd7094ae61b75778835dac460cd27280c0ff065fcbe79a10cf36600809301"],
    [6, "1b78090004b26da95e48b6646832f0835bf8077572e0f01fff799886125ac018e8c6427fda2f884dc1de5708339cce510fd5387f1d85172a6c654c73f2b2ec8aff2a64964045f7a2f08ac57968000013"],
    [11, "1b7809808c93e59a579494202e548de6f676c72907ecadc2481209f0a2764f592a9824d8fdce2d2e7c495f3b760bc6c9659b98d4118b22de3f7f69000002"]
];

// 手工构造的元数据块：wbits=16，ISLAST=0，MNIBBLES=0（元数据块），
// 1 字节 MSKIPLEN=3，metadata=[1,2,3]，随后 ISLAST=1 + ISLASTEMPTY=1。
const METADATA_STREAM_HEX = "2c0101020303";

describe("Brotli 流式编解码测试", () => {
    it("空数据应该编码为合法空流并支持同步/异步解码", async () => {
        const target = new MemoryStream();
        const writer = new BrotliStream(target, CompressionMode.compress, true);
        writer.finish();
        const packed = Uint8Array.from(target.toArray());
        expect(packed.length).toBe(1);
        expect(packed[0]).toBe(0x06);
        expect(brotliDecompress(packed).length).toBe(0);

        const restored = readAll(new BrotliStream(new MemoryStream(packed), CompressionMode.decompress, true));
        expect(restored.length).toBe(0);
        const restoredAsync = await readAllAsync(new BrotliStream(new MemoryStream(packed), CompressionMode.decompress, true));
        expect(restoredAsync.length).toBe(0);

        const direct = brotliCompress(new Uint8Array(0));
        expect(direct.length).toBe(1);
        expect(direct[0]).toBe(0x06);
    });

    it("小文本应该支持写偏移、flush、roundtrip 并解码 Node 标准向量", () => {
        expect(BrotliStreamDefault).toBe(BrotliStream);
        const raw = encodeText(NODE_SMALL_TEXT);
        const source = concatBytes(encodeText("PRE"), raw, encodeText("SUFFIX"));
        const target = new MemoryStream();
        const writer = new BrotliStream(target, CompressionMode.compress, true);
        expect(writer.canWrite).toBe(true);
        expect(writer.canRead).toBe(false);
        expect(writer.canSeek).toBe(false);

        writer.write(source, 3, raw.length);
        writer.flush();
        const afterFlush = target.length;
        expect(afterFlush).toBeGreaterThan(0);
        writer.finish();
        const packed = Uint8Array.from(target.toArray());
        expect(target.length).toBe(afterFlush + 1);
        expect(packed[0]).toBe(0x6b);
        expect(packed[1]).toBe(0x00);
        expect(packed[packed.length - 1]).toBe(0x03);

        const restored = readAll(new BrotliStream(new MemoryStream(packed), CompressionMode.decompress, true), 5);
        expectBytesEqual(restored, raw, "小文本 BrotliStream 往返");
        expectBytesEqual(brotliDecompress(packed), raw, "小文本 brotliDecompress");
        expectBytesEqual(brotliCompress(raw), packed, "小文本确定性编码输出");

        const standard = hexToBytes(NODE_SMALL_HEX);
        expect(decodeText(brotliDecompress(standard))).toBe(NODE_SMALL_TEXT);
        const standardStream = readAll(new BrotliStream(new MemoryStream(standard), CompressionMode.decompress, true), 3);
        expect(decodeText(standardStream)).toBe(NODE_SMALL_TEXT);
    });

    it("应该解码质量 1/6/11 的 Node 标准压缩流（含重复数据与词典文本）", async () => {
        const cases: Array<{ text: string; vectors: Array<[number, string]> }> = [
            { text: NODE_REPEATED_TEXT, vectors: NODE_REPEATED_VECTORS },
            { text: NODE_DICTIONARY_TEXT, vectors: NODE_DICTIONARY_VECTORS }
        ];
        for (const entry of cases) {
            const expected = encodeText(entry.text);
            for (const [quality, hex] of entry.vectors) {
                const packed = hexToBytes(hex);
                const oneShot = brotliDecompress(packed);
                expectBytesEqual(oneShot, expected, `Node q${quality} 一次性解码`);

                const sync = readAll(new BrotliStream(new MemoryStream(packed), CompressionMode.decompress, true, { chunkSize: 5 }), 23);
                expectBytesEqual(sync, expected, `Node q${quality} 同步流式解码`);

                const asyncBytes = await readAllAsync(
                    new BrotliStream(new MemoryStream(packed), CompressionMode.decompress, true, { chunkSize: 7 }),
                    29
                );
                expectBytesEqual(asyncBytes, expected, `Node q${quality} 异步流式解码`);
            }
        }
    });

    it("较大重复数据应该在分块写入与 flush 后继续写入并往返", async () => {
        const part1 = encodeText("Brotli streaming part one! ".repeat(400));
        const part2 = encodeText("Brotli streaming part two with unicode 压缩测试！ ".repeat(300));
        const expected = concatBytes(part1, part2);
        const target = new MemoryStream();
        const writer = new BrotliStream(target, CompressionMode.compress, true, { chunkSize: 17, quality: 6 });
        expect(writer.canWrite).toBe(true);

        writer.write(part1, 0, part1.length);
        const firstLength = target.length;
        expect(firstLength).toBeGreaterThan(0);
        expect(firstLength).toBeLessThan(part1.length);
        writer.flush();

        const partialDecoder = new BrotliDecoder();
        partialDecoder.push(Uint8Array.from(target.toArray()));
        const partialChunks: Uint8Array[] = [];
        const partialBuffer = new Uint8Array(4096);
        while (true) {
            const read = partialDecoder.read(partialBuffer, 0, partialBuffer.length);
            if (read <= 0) break;
            partialChunks.push(partialBuffer.slice(0, read));
        }
        expectBytesEqual(concatBytes(...partialChunks), part1, "flush 后部分流可增量解码");
        expect(partialDecoder.finished).toBe(false);

        writer.write(part2, 0, part2.length);
        expect(target.length).toBeGreaterThan(firstLength);
        writer.finish();
        const finishedLength = target.length;
        writer.finish();
        expect(target.length).toBe(finishedLength);

        const packed = Uint8Array.from(target.toArray());
        expect(packed.length).toBeLessThan(expected.length * 0.2);
        expectBytesEqual(readAll(new BrotliStream(new MemoryStream(packed), CompressionMode.decompress, true), 31), expected, "较大重复数据同步往返");
        expectBytesEqual(await readAllAsync(new BrotliStream(new MemoryStream(packed), CompressionMode.decompress, true), 41), expected, "较大重复数据异步往返");
        expectBytesEqual(brotliDecompress(packed), expected, "较大重复数据一次性解码");

        const error = expectThrows(() => writer.write(part1, 0, 1));
        expect(error instanceof Error).toBe(true);
        writer.close();
    });

    it("随机数据应该支持分块读写与大小分块 roundtrip", async () => {
        const raw = randomBytes(35000, 0x12345678);
        const target = new MemoryStream();
        const writer = new BrotliStream(target, CompressionMode.compress, true, { chunkSize: 64 });
        const writeSizes = [1, 7, 31, 257, 1024, 4096];
        let offset = 0;
        let index = 0;
        while (offset < raw.length) {
            const size = Math.min(writeSizes[index % writeSizes.length], raw.length - offset);
            writer.write(raw, offset, size);
            offset += size;
            index++;
            if (index % 7 === 0) writer.flush();
        }
        writer.finish();
        const packed = Uint8Array.from(target.toArray());
        expect(packed.length).toBeGreaterThan(raw.length);

        const sync = readAll(new BrotliStream(new MemoryStream(packed), CompressionMode.decompress, true), 23);
        expectBytesEqual(sync, raw, "随机数据同步分块读取");
        const asyncBytes = await readAllAsync(new BrotliStream(new MemoryStream(packed), CompressionMode.decompress, true), 47);
        expectBytesEqual(asyncBytes, raw, "随机数据异步分块读取");
        expectBytesEqual(brotliDecompress(packed), raw, "随机数据一次性解码");
        expectBytesEqual(brotliDecompress(brotliCompress(raw, 11)), raw, "随机数据直接编解码");
    });

    it("重复文本与 JSON 默认质量应该显著压缩并支持小分块流式写入", () => {
        const repeated = encodeText("The quick brown fox jumps over the lazy dog. 0123456789 ".repeat(600));
        const packedRepeated = brotliCompress(repeated);
        expect(packedRepeated[0]).toBe(0x6b);
        expect(packedRepeated[packedRepeated.length - 1]).toBe(0x03);
        expect(packedRepeated.length).toBeLessThan(repeated.length * 0.05);
        expect(brotliCompress(repeated, 0).length).toBeGreaterThan(repeated.length);
        expectBytesEqual(brotliDecompress(packedRepeated), repeated, "重复文本默认质量压缩");

        const target = new MemoryStream();
        const writer = new BrotliStream(target, CompressionMode.compress, true);
        writer.write(repeated, 0, repeated.length);
        expect(target.length).toBeGreaterThan(0);
        writer.finish();
        const streamPacked = Uint8Array.from(target.toArray());
        expect(streamPacked.length).toBeLessThan(repeated.length * 0.05);
        expectBytesEqual(brotliDecompress(streamPacked), repeated, "BrotliStream 重复文本压缩");

        const jsonText = JSON.stringify({
            items: Array.from({ length: 150 }, (_, i) => ({
                id: i,
                name: "item " + i,
                description: "The quick brown fox jumps over the lazy dog",
                active: i % 2 === 0,
                tags: ["alpha", "beta", "gamma"]
            })),
            meta: { version: 1, created: "2026-01-01" }
        });
        const json = encodeText(jsonText);
        const packedJson = brotliCompress(json);
        expect(packedJson.length).toBeLessThan(json.length * 0.15);
        expectBytesEqual(brotliDecompress(packedJson), json, "JSON 默认质量压缩");

        // 小分块连续写入仍然压缩；缓冲聚合后不会退化为逐次写入的未压缩块。
        const chunkedTarget = new MemoryStream();
        const chunkedWriter = new BrotliStream(chunkedTarget, CompressionMode.compress, true, { quality: 5 });
        for (let offset = 0; offset < json.length; offset += 37) {
            const count = Math.min(37, json.length - offset);
            chunkedWriter.write(json, offset, count);
        }
        chunkedWriter.finish();
        const chunkedPacked = Uint8Array.from(chunkedTarget.toArray());
        expect(chunkedPacked.length).toBeLessThan(json.length * 0.2);
        expectBytesEqual(brotliDecompress(chunkedPacked), json, "JSON 小分块流式压缩");

        const largeJson = encodeText(JSON.stringify({
            records: Array.from({ length: 1200 }, (_, i) => ({
                id: i,
                name: "item " + i,
                description: "The quick brown fox jumps over the lazy dog",
                active: i % 2 === 0,
                tags: ["alpha", "beta", "gamma"],
                meta: { time: "2026-01-01", site: "website", search: "information" }
            }))
        }));
        const packedLarge = brotliCompress(largeJson);
        expect(packedLarge.length).toBeLessThan(largeJson.length * 0.05);
        expectBytesEqual(brotliDecompress(packedLarge), largeJson, "较大 JSON 默认质量压缩");
    });

    it("quality 0..11 应该体现存储与 LZ77 搜索深度差异并全部往返", () => {
        const raw = encodeText(JSON.stringify(Array.from({ length: 300 }, (_, i) => ({
            id: i,
            category: ["alpha", "beta", "gamma", "delta"][i % 4],
            value: (i * 37) % 101,
            message: "record " + ((i * 17) % 50) + " group " + ((i * 7) % 20)
        }))));
        const packedByQuality: Uint8Array[] = [];
        for (let quality = 0; quality <= 11; quality++) {
            const packed = brotliCompress(raw, quality);
            packedByQuality.push(packed);
            expectBytesEqual(brotliDecompress(packed), raw, `quality ${quality} 往返`);
        }
        expect(packedByQuality[0].length).toBeGreaterThan(raw.length);
        for (let quality = 1; quality <= 11; quality++) {
            expect(packedByQuality[quality].length).toBeLessThan(raw.length * 0.5);
            expect(packedByQuality[quality].length <= packedByQuality[quality - 1].length).toBe(true);
        }
        expect(packedByQuality[4].length).toBeLessThan(packedByQuality[1].length);
        expect(packedByQuality[11].length).toBeLessThan(packedByQuality[1].length);
        expect(brotliCompress(raw).length).toBe(packedByQuality[5].length);
    });

    it("静态字典与词变换应该提升常见英文文本的压缩率", () => {
        const words = "time down life left back code data show only site city open just like free work text year over body love form book play live line help home side more word long them view find page days full head term each area from true mark able upon high date land news even next case both post used made hand here what name blog size base held make main user website search compression information download software language country government children community important different development international business services education national research";
        const unique = encodeText(words + " ");
        const uniqueQ2 = brotliCompress(unique, 2);
        const uniqueQ3 = brotliCompress(unique, 3);
        const uniqueQ5 = brotliCompress(unique, 5);
        expectBytesEqual(brotliDecompress(uniqueQ5), unique, "字典词往返");
        expect(uniqueQ3.length).toBeLessThan(uniqueQ2.length * 0.75);
        expect(uniqueQ5.length).toBeLessThan(unique.length * 0.5);
        expect(uniqueQ5.length <= uniqueQ3.length).toBe(true);

        const wordList = words.split(" ");
        const forms = encodeText(wordList.map((word, index) => {
            if (index % 4 === 0) return word[0].toUpperCase() + word.slice(1) + " ";
            if (index % 4 === 1) return word + " the ";
            if (index % 4 === 2) return word + ", ";
            return word + ". ";
        }).join(""));
        const formsQ2 = brotliCompress(forms, 2);
        const formsQ3 = brotliCompress(forms, 3);
        expectBytesEqual(brotliDecompress(formsQ3), forms, "字典前缀/后缀/大小写变换往返");
        expect(formsQ3.length).toBeLessThan(formsQ2.length * 0.75);
        expect(formsQ3.length).toBeLessThan(forms.length * 0.5);

        const target = new MemoryStream();
        const writer = new BrotliStream(target, CompressionMode.compress, { quality: 5, lgwin: 18 });
        writer.write(forms, 0, forms.length);
        writer.finish();
        const packed = Uint8Array.from(target.toArray());
        expect(packed.length).toBeLessThan(forms.length * 0.5);
        expectBytesEqual(readAll(new BrotliStream(new MemoryStream(packed), CompressionMode.decompress, true)), forms, "自定义 lgwin 字典流往返");
    });

    it("应以原词长度 24 编码全部 18 个 RFC 7932 省略变换", () => {
        // 每个向量均为单字典命令，已用 Node zlib.brotliDecompressSync 独立验证。
        // 原词分别是长度 24 的词组中索引 0、1、2；距离为 1 + 32 * transformId + index。
        const script = '<script type="text/javas';
        const style = '" style="display:none;">';
        const doc = 'document.getElementById(';
        const vectors: Array<[number, string, string]> = [
            [3, doc.slice(1), '6b00b0000000022088894cc60003'],
            [11, doc.slice(2), '6b00a8000000022088094e660303'],
            [26, doc.slice(3), '6b00a0000000022088894f460603'],
            [34, doc.slice(4), '6b00980000000220880950460c03'],
            [39, doc.slice(5), '6b00900000000220880950e60c03'],
            [40, doc.slice(6), '6b00880000000220880950060d03'],
            [55, doc.slice(7), '6b00800000000220888950e60c03'],
            [54, script.slice(9), '6b00700000000220888950c40c03'],
            [12, script.slice(0, -1), '6b00b0000000022088894e040303'],
            [27, script.slice(0, -2), '6b00a8000000022088894f640603'],
            [23, script.slice(0, -3), '6b00a0000000022088094fe40603'],
            [42, script.slice(0, -4), '6b00980000000220880950440d03'],
            [63, style.slice(0, -5), '6b00900000000220888950e50d03'],
            [56, script.slice(0, -6), '6b00880000000220888950040d03'],
            [48, script.slice(0, -7), '6b00800000000220888950040c03'],
            [59, script.slice(0, -8), '6b00780000000220888950640d03'],
            [64, style.slice(0, -9), '6b00700000000220880951051803'],
            [49, script.slice(0, -1) + 'ing ', '6b00d00000000220888950240c03']
        ];
        for (const [id, text, hex] of vectors) {
            const raw = encodeText(text);
            const packed = hexToBytes(hex);
            expectBytesEqual(brotliCompress(raw, 3), packed, `编码变换 ${id}`);
            expectBytesEqual(brotliDecompress(packed), raw, `解码变换 ${id}`);
        }
    });

    it("跨 2/4 GiB 边界后仍可沿哈希链回溯到较早的元块", () => {
        for (const boundary of [2 ** 31, 2 ** 32]) {
            const matcher = new BrotliBlockMatcher(16);
            // 跳过已淘汰的历史；先跨过边界，再让两个相同的四字节前缀产生冲突。
            matcher.emittedTotal = matcher.insertedUntil = boundary - 4;
            const first = encodeText("----abcd12345678abcdXXXX");
            matcher.prepareBlock(first, matcher.emittedTotal);
            matcher.finishBlock(first);
            const next = encodeText("abcd12345678");
            matcher.prepareBlock(next, matcher.emittedTotal);
            const matches = matcher.precomputeMatches(next, [1, 8]);
            expect(matches.lengths[0]).toBe(4);
            expect(matches.distances[0]).toBe(8);
            expect(matches.lengths[next.length]).toBe(12);
            expect(matches.distances[next.length]).toBe(20);
            matcher.finishBlock(next);
            expect(matcher.emittedTotal).toBe(boundary + 32);
        }
    });

    it("跨 64KiB 元块的历史窗口应该生效并受 lgwin 约束", () => {
        const firstBlock = randomBytes(65536, 0x13579bdf);
        const tail = firstBlock.slice(0, 1024);
        const raw = concatBytes(firstBlock, tail);
        const encodeWithWindow = (lgwin: number): Uint8Array => {
            const target = new MemoryStream();
            const writer = new BrotliStream(target, CompressionMode.compress, true, { quality: 5, lgwin });
            writer.write(firstBlock, 0, firstBlock.length);
            writer.write(tail, 0, tail.length);
            writer.finish();
            return Uint8Array.from(target.toArray());
        };
        const window16 = encodeWithWindow(16);
        const window22 = encodeWithWindow(22);
        expectBytesEqual(brotliDecompress(window16), raw, "lgwin=16 跨块往返");
        expectBytesEqual(brotliDecompress(window22), raw, "lgwin=22 跨块往返");
        // lgwin=16 的窗口为 65520，无法引用 65536 字节前的数据；lgwin=22 可直接压缩第二块。
        expect(window22.length).toBeLessThan(window16.length - 500);
        expect(window22.length).toBeLessThan(raw.length - 500);
    });

    it("同步解码应该按需增量消费底层 OneByteStream", () => {
        const raw = randomBytes(40000, 0x9e3779b9);
        const ownPacked = brotliCompress(raw);
        const ownSource = new OneByteStream(ownPacked);
        const ownReader = new BrotliStream(ownSource, CompressionMode.decompress, true, { chunkSize: 9 });
        expect(ownReader.read(new Uint8Array(4), 0, 0)).toBe(0);
        expect(ownSource.reads).toBe(0);
        const ownHead = new Uint8Array(16);
        expect(ownReader.read(ownHead, 0, ownHead.length)).toBe(16);
        expect(ownSource.reads).toBeLessThan(300);
        expect(ownSource.reads).toBeLessThan(ownPacked.length);
        const ownRest = readAll(ownReader, 29);
        expectBytesEqual(concatBytes(ownHead, ownRest), raw, "未压缩元块增量读取");
        expect(ownReader.read(new Uint8Array(4), 0, 4)).toBe(0);

        // 标准压缩元块增量读取：只消费产生首批输出所需的压缩字节。
        const standard = hexToBytes(NODE_REPEATED_VECTORS[2][1]);
        const source = new OneByteStream(standard);
        const reader = new BrotliStream(source, CompressionMode.decompress, true, { chunkSize: 4 });
        const head = new Uint8Array(8);
        expect(reader.read(head, 0, head.length)).toBe(8);
        expect(source.reads).toBeLessThan(standard.length);
        const rest = readAll(reader, 17);
        expectBytesEqual(concatBytes(head, rest), encodeText(NODE_REPEATED_TEXT), "标准压缩元块增量读取");
    });

    it("异步读取应该等待并增量消费底层分块 readAsync", async () => {
        const packed = hexToBytes(NODE_REPEATED_VECTORS[2][1]);
        const chunks: Uint8Array[] = [];
        for (let i = 0; i < packed.length; i += 3) chunks.push(packed.slice(i, i + 3));
        const source = new AsyncChunkStream(chunks);
        const reader = new BrotliStream(source, CompressionMode.decompress, true, { chunkSize: 8 });

        const first = await reader.readAsync(new Uint8Array(5), 0, 5);
        expect(first.length).toBeGreaterThan(0);
        expect(first.length).toBeLessThan(6);
        expect(source.readAsyncCalls).toBeGreaterThan(0);
        expect(source.chunksConsumed).toBeLessThan(source.chunkCount);

        const rest = await readAllAsync(reader, 19);
        expectBytesEqual(concatBytes(first, rest), encodeText(NODE_REPEATED_TEXT), "异步分块读取");
        expect(source.readAsyncCalls).toBeGreaterThan(1);
    });

    it("元数据块应该被跳过，finish/flush 与不支持属性行为正确", async () => {
        const metadataStream = hexToBytes(METADATA_STREAM_HEX);
        expect(brotliDecompress(metadataStream).length).toBe(0);
        expect(readAll(new BrotliStream(new MemoryStream(metadataStream), CompressionMode.decompress, true)).length).toBe(0);
        expect((await readAllAsync(new BrotliStream(new MemoryStream(metadataStream), CompressionMode.decompress, true))).length).toBe(0);

        const target = new MemoryStream();
        const writer = new BrotliStream(target, CompressionMode.compress, true);
        writer.flush();
        expect(target.length).toBe(0);
        writer.finish();
        writer.flush();
        expect(target.length).toBe(1);

        const reader = new BrotliStream(new MemoryStream(hexToBytes(NODE_SMALL_HEX)), CompressionMode.decompress, true);
        expect(reader.canRead).toBe(true);
        expect(reader.canWrite).toBe(false);
        expect(reader.canSeek).toBe(false);
        expectThrows(() => reader.length);
        expectThrows(() => reader.position);
        expectThrows(() => { reader.position = 1; });
        expectThrows(() => reader.seek(0, 0));
        expectThrows(() => reader.setLength(0));
        expectThrows(() => reader.write(new Uint8Array([1]), 0, 1));
        expectThrows(() => writer.read(new Uint8Array(1), 0, 1));
        reader.finish();
        reader.flush();
        expect(decodeText(readAll(reader))).toBe(NODE_SMALL_TEXT);

        expectThrows(() => new BrotliStream(new MemoryStream(), "invalid-mode" as any));
        expectThrows(() => new BrotliStream(new MemoryStream(), null as any));
        expectThrows(() => new BrotliStream({} as any, CompressionMode.compress));
        expectThrows(() => new BrotliStream(new MemoryStream(), CompressionMode.compress, false, { chunkSize: 0 }));
        expectThrows(() => new BrotliStream(new MemoryStream(), CompressionMode.compress, false, { chunkSize: Number.NaN }));
        expectThrows(() => new BrotliStream(new MemoryStream(), CompressionMode.compress, false, { quality: 12 }));
        expectThrows(() => new BrotliStream(new MemoryStream(), CompressionMode.compress, false, { quality: -1 }));
        expectThrows(() => new BrotliStream(new MemoryStream(), CompressionMode.compress, false, { quality: 1.5 }));
        expectThrows(() => new BrotliStream(new MemoryStream(), CompressionMode.compress, false, { lgwin: 9 }));
        expectThrows(() => new BrotliStream(new MemoryStream(), CompressionMode.compress, false, { lgwin: 25 }));
        expectThrows(() => new BrotliStream(new MemoryStream(), CompressionMode.compress, false, { lgwin: 12.5 }));
        expectThrows(() => new BrotliStream(new MemoryStream(), CompressionMode.compress, false, { lgwin: Number.NaN }));

        // 第三参数直接传选项对象，以及字符串模式（大小写不敏感）。
        const target2 = new MemoryStream();
        const writer2 = new BrotliStream(target2, "compress", { chunkSize: 8, quality: 5 });
        const payload = encodeText("options object payload");
        writer2.write(payload, 0, payload.length);
        writer2.finish();
        const packed2 = Uint8Array.from(target2.toArray());
        writer2.close();
        const reader2 = new BrotliStream(new MemoryStream(packed2), "decompress", true);
        expectBytesEqual(readAll(reader2), payload, "第三参数选项与字符串模式");
    });

    it("leaveOpen、close 与 Symbol.dispose 应该正确释放或保留基础流", () => {
        const payload = encodeText("leave open payload ".repeat(20));
        const target = new MemoryStream();
        const writer = new BrotliStream(target, CompressionMode.compress, true);
        writer.write(payload, 0, payload.length);
        writer.close();
        expect(target.toArray().length).toBeGreaterThan(0);
        const packed = Uint8Array.from(target.toArray());
        expectBytesEqual(readAll(new BrotliStream(new MemoryStream(packed), CompressionMode.decompress, true)), payload, "leaveOpen 压缩后目标流仍可读取");
        expectThrows(() => writer.write(new Uint8Array([1]), 0, 1));

        const closedTarget = new MemoryStream();
        const closingWriter = new BrotliStream(closedTarget, CompressionMode.compress, false);
        closingWriter.write(payload, 0, payload.length);
        closingWriter.close();
        expectThrows(() => closedTarget.toArray());

        const disposedTarget = new MemoryStream();
        const disposedWriter = new BrotliStream(disposedTarget, CompressionMode.compress, true);
        disposedWriter.write(payload, 0, payload.length);
        disposedWriter[Symbol.dispose]();
        const disposedPacked = Uint8Array.from(disposedTarget.toArray());
        expectBytesEqual(brotliDecompress(disposedPacked), payload, "Symbol.dispose 自动 finish");

        const source = new MemoryStream(packed);
        const reader = new BrotliStream(source, CompressionMode.decompress, true);
        expectBytesEqual(readAll(reader), payload, "leaveOpen 解压");
        reader.close();
        expect(source.toArray().length).toBeGreaterThan(0);

        const closedSource = new MemoryStream(packed);
        const closingReader = new BrotliStream(closedSource, CompressionMode.decompress, false);
        expectBytesEqual(readAll(closingReader), payload, "非 leaveOpen 解压");
        closingReader.close();
        expectThrows(() => closedSource.toArray());
    });

    it("损坏、截断或填充位非零的 Brotli 数据应该抛出错误并在异步路径拒绝", async () => {
        expectThrows(() => brotliDecompress(new Uint8Array(0)));
        expectThrows(() => readAll(new BrotliStream(new MemoryStream(new Uint8Array(0)), CompressionMode.decompress, true)));
        expectThrows(() => brotliDecompress(Uint8Array.of(0xff)));

        const standard = hexToBytes(NODE_SMALL_HEX);
        const truncated = standard.slice(0, standard.length - 3);
        expectThrows(() => brotliDecompress(truncated));
        expectThrows(() => readAll(new BrotliStream(new MemoryStream(truncated), CompressionMode.decompress, true), 5));

        const badPadding = standard.slice();
        badPadding[badPadding.length - 1] ^= 0x04;
        expectThrows(() => brotliDecompress(badPadding));
        expectThrows(() => readAll(new BrotliStream(new MemoryStream(badPadding), CompressionMode.decompress, true), 7));

        const badReader = new BrotliStream(new MemoryStream(badPadding), CompressionMode.decompress, true);
        await expectRejects(() => readAllAsync(badReader, 11));
    });
});
