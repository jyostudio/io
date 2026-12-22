import { describe, it, expect } from "../runner";
import {
    BinaryReader,
    BinaryWriter,
    MemoryStream,
    SeekOrigin,
    Stream,
    StreamReader,
    StringReader,
    StringWriter,
    TextReader,
    TextWriter
} from "../../src/index";
import Encoding from "@jyostudio/text/dist/encoding.js";
import UTF8Encoding from "@jyostudio/text/dist/utf8-encoding.js";
import "@jyostudio/text/dist/sbcs-encodings.js";
import "@jyostudio/text/dist/shift-jis-encoding.js";
import "@jyostudio/text/dist/gbk-encoding.js";
import "@jyostudio/text/dist/utf7-encoding.js";
import Decimal from "../../src/binary/decimal";

async function expectReject(action: () => Promise<any>): Promise<void> {
    let rejected = false;
    try {
        await action();
    } catch {
        rejected = true;
    }
    expect(rejected).toBe(true);
}

class ChunkedStream extends Stream {
    #data: Uint8Array;
    #position: number = 0;
    #chunkSize: number;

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
        if (this.#position >= this.#data.length || count === 0) return 0;
        const n = Math.min(count, this.#chunkSize, this.#data.length - this.#position);
        buffer.set(this.#data.subarray(this.#position, this.#position + n), offset);
        this.#position += n;
        return n;
    }

    public override write(buffer: Uint8Array, offset: number, count: number): void {
        throw new EvalError("当前流不支持写入。");
    }
}

function encodeDecimal(value: Decimal | string | bigint | number): number[] {
    const stream = new MemoryStream();
    const writer = new BinaryWriter(stream);
    writer.writeDecimal(value);
    const bytes = stream.toArray();
    writer.close();
    return bytes;
}

function decodeDecimal(bytes: number[] | Uint8Array): Decimal {
    const reader = new BinaryReader(new MemoryStream(Uint8Array.from(bytes)));
    const value = reader.readDecimal();
    reader.close();
    return value;
}

function encode7Bit64(value: bigint | number): number[] {
    const stream = new MemoryStream();
    const writer = new BinaryWriter(stream);
    writer.write7BitEncodedInt64(value);
    const bytes = stream.toArray();
    writer.close();
    return bytes;
}

function decode7Bit64(bytes: number[]): bigint {
    const reader = new BinaryReader(new MemoryStream(Uint8Array.from(bytes)));
    const value = reader.read7BitEncodedInt64();
    reader.close();
    return value;
}

describe("TextReader / TextWriter 异步基类方法测试", () => {
    it("StringReader 应继承并正确执行 readAsync/readLineAsync/readToEndAsync", async () => {
        const reader = new StringReader("A中\r\n第二行\n尾");

        expect(String.fromCharCode(await reader.readAsync())).toBe("A");

        const one = new Array<string>(1);
        expect(await reader.readAsync(one, 0, 1)).toBe(1);
        expect(one[0]).toBe("中");

        expect(await reader.readLineAsync()).toBe("");
        expect(await reader.readLineAsync()).toBe("第二行");
        expect(await reader.readToEndAsync()).toBe("尾");
        expect(await reader.readAsync()).toBe(-1);
        expect(await reader.readAsync(one, 0, 1)).toBe(0);
        expect(await reader.readLineAsync()).toBe(null);
        expect(await reader.readToEndAsync()).toBe("");

        reader.close();
        await expectReject(() => reader.readAsync());
    });

    it("StringWriter 应通过异步基类方法写入并支持全部重载与 flushAsync", async () => {
        const writer = new StringWriter();

        await writer.writeAsync("A");
        await writer.writeAsync(new Uint8Array([66, 67]));
        await writer.writeAsync(["D", "E", "F"]);
        await writer.writeAsync(["G", "H"], 1, 1);
        await writer.writeAsync(7);
        await writer.writeAsync(true);
        await writer.writeAsync({ toString: () => "!" });
        await writer.writeLineAsync();
        await writer.writeLineAsync("行");
        await writer.writeLineAsync(["x", "y", "z"], 1, 2);
        await writer.writeLineAsync(false);
        await writer.writeLineAsync(12);
        await writer.writeLineAsync({ toString: () => "obj" });
        await writer.flushAsync();

        expect(writer.toString()).toBe("ABCDEFH7True!\r\n行\r\nyz\r\nFalse\r\n12\r\nobj\r\n");

        writer.close();
        await expectReject(() => writer.writeAsync("x"));
    });

    it("StringReader/StringWriter 的异步方法应使用子类同步实现及自定义换行符", async () => {
        const writer = new StringWriter();
        writer.newLine = "\n";
        await writer.writeLineAsync("a");
        await writer.flushAsync();
        expect(writer.toString()).toBe("a\n");
        writer.close();

        const reader = new StringReader("one\r\ntwo");
        const line = await reader.readLineAsync();
        expect(line).toBe("one");
        expect(await reader.readToEndAsync()).toBe("two");
        reader.close();
    });

    it("TextReader.null / TextWriter.null 的异步方法应保持默认行为", async () => {
        expect(await TextReader.null.readAsync()).toBe(-1);
        const buffer = ["a"];
        expect(await TextReader.null.readAsync(buffer, 0, 1)).toBe(0);
        expect(await TextReader.null.readLineAsync()).toBe("");
        expect(await TextReader.null.readToEndAsync()).toBe("");

        await TextWriter.null.writeAsync("ignored");
        await TextWriter.null.writeAsync(new Uint8Array([1, 2]));
        await TextWriter.null.writeLineAsync("ignored");
        await TextWriter.null.flushAsync();
    });

    it("基类异步方法在参数非法时应返回被拒绝的 Promise", async () => {
        const reader = new StringReader("abc");
        await expectReject(() => reader.readAsync([], 0, 1));
        await expectReject(() => reader.readAsync(["a"], -1, 1));
        await expectReject(() => reader.readAsync(["a"], 0, 2));
        await expectReject(() => (reader.readLineAsync as any).call(reader, "extra"));
        await expectReject(() => (reader.readToEndAsync as any).call(reader, "extra"));
        reader.close();
    });
});

describe("StreamReader 任意编码增量解码测试", () => {
    it("windows-1252 单字节编码应逐字节同步与异步解码", async () => {
        const encoding = Encoding.getEncoding("windows-1252");
        const bytes = new Uint8Array([0x48, 0x69, 0x80, 0xE9, 0x0D, 0x0A, 0x41]);
        const expected = "Hi€é\r\nA";

        const syncReader = new StreamReader(new ChunkedStream(bytes, 1), encoding, false, 1, true);
        expect(syncReader.readToEnd()).toBe(expected);
        syncReader.close();

        const asyncReader = new StreamReader(new ChunkedStream(bytes, 1), encoding, false, 1, true);
        expect(await asyncReader.readLineAsync()).toBe("Hi€é");
        expect(await asyncReader.readToEndAsync()).toBe("A");
        asyncReader.close();
    });

    it("shift_jis 多字节编码应跨块边界正确同步与异步解码", async () => {
        const encoding = Encoding.getEncoding("shift_jis");
        const text = "あいう漢字ABC\r\nカタカナ";
        const bytes = encoding.getBytes(text);

        const syncReader = new StreamReader(new ChunkedStream(bytes, 1), encoding, false, 1, true);
        expect(syncReader.readToEnd()).toBe(text);
        syncReader.close();

        const asyncReader = new StreamReader(new ChunkedStream(bytes, 1), encoding, false, 1, true);
        expect(await asyncReader.readLineAsync()).toBe("あいう漢字ABC");
        expect(await asyncReader.readToEndAsync()).toBe("カタカナ");
        expect(await asyncReader.readLineAsync()).toBe(null);
        asyncReader.close();
    });

    it("gbk 多字节编码也应支持增量同步与异步解码", async () => {
        const encoding = Encoding.getEncoding("gbk");
        const text = "中文测试\r\n第二行";
        const bytes = encoding.getBytes(text);

        const syncReader = new StreamReader(new ChunkedStream(bytes, 2), encoding, false, 2, true);
        expect(syncReader.readToEnd()).toBe(text);
        syncReader.close();

        const asyncReader = new StreamReader(new ChunkedStream(bytes, 2), encoding, false, 2, true);
        expect(await asyncReader.readToEndAsync()).toBe(text);
        asyncReader.close();
    });

    it("TextDecoder 无法识别的编码应保留原有整体回退", () => {
        const encoding = Encoding.getEncoding("utf-7");
        const bytes = encoding.getBytes("Hello");
        const reader = new StreamReader(new ChunkedStream(bytes, bytes.length), encoding, false, bytes.length + 4, true);
        expect(reader.readToEnd()).toBe("Hello");
        reader.close();
    });

    it("UTF-8 跨块路径行为保持不回归", () => {
        const encoding = new UTF8Encoding();
        const text = "A😀中";
        const bytes = encoding.getBytes(text);
        const reader = new StreamReader(new ChunkedStream(bytes, 1), encoding, false, 1, true);
        expect(reader.readToEnd()).toBe(text);
        reader.close();
    });
});

describe("BinaryReader / BinaryWriter 扩展 API 测试", () => {
    it("BaseStream getter 应返回底层流，BinaryWriter.seek 应委托底层流", () => {
        const stream = new MemoryStream();
        const writer = new BinaryWriter(stream);
        expect(writer.BaseStream).toBe(stream);
        expect(writer.baseStream).toBe(stream);

        expect(writer.seek(0, SeekOrigin.begin)).toBe(0);
        writer.writeInt32(0x01020304);
        expect(writer.seek(1, SeekOrigin.begin)).toBe(1);
        writer.writeByte(0xAA);
        expect(stream.toArray()).toEqual([0x04, 0xAA, 0x02, 0x01]);

        writer.seek(-1, SeekOrigin.end);
        writer.writeByte(0xBB);
        expect(stream.toArray()).toEqual([0x04, 0xAA, 0x02, 0xBB]);

        stream.position = 0;
        const reader = new BinaryReader(stream);
        expect(reader.BaseStream).toBe(stream);
        expect(reader.baseStream).toBe(stream);
        expect(Array.from(reader.readBytes(4))).toEqual([0x04, 0xAA, 0x02, 0xBB]);
        reader.close();
    });

    it("writeDecimal/readDecimal 应符合 .NET Decimal 128 位小端格式", () => {
        expect(encodeDecimal(0)).toEqual(new Array(16).fill(0));
        expect(encodeDecimal(-0)).toEqual(new Array(16).fill(0));
        expect(encodeDecimal(1.5)).toEqual([
            0x0F, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x01, 0x00
        ]);
        expect(encodeDecimal(-123.45)).toEqual([
            0x39, 0x30, 0x00, 0x00,
            0x00, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x02, 0x80
        ]);
    });

    it("writeDecimal/readDecimal 应支持正负小数与边界值往返", () => {
        const values = [
            0, 1, -1, 1.5, -1.5, 123.45, -123.45, 0.1, -0.000001,
            1e-7, 1e-28, -1e-28, 123456789.987654, 1e20, -1e20
        ];
        for (const value of values) {
            expect(decodeDecimal(encodeDecimal(value)).toNumber()).toBe(value);
        }

        expect(decodeDecimal(encodeDecimal(-123.45)).toString()).toBe("-123.45");
        expect(decodeDecimal(encodeDecimal(1e-7)).toString()).toBe("0.0000001");
        expect(decodeDecimal(encodeDecimal(1e20)).toString()).toBe("100000000000000000000");
        expect(decodeDecimal(encodeDecimal(0)).toString()).toBe("0");
    });

    it("writeDecimal/readDecimal 应拒绝非法数值与非法标志位", () => {
        const stream = new MemoryStream();
        const writer = new BinaryWriter(stream);
        expect(() => writer.writeDecimal(NaN)).toThrow();
        expect(() => writer.writeDecimal(Infinity)).toThrow();
        expect(() => writer.writeDecimal(1e29)).toThrow();
        expect(() => writer.writeDecimal(-1e29)).toThrow();
        // 负零可正常写入（保留符号位），极小值按 .NET 语义舍入为 0。
        writer.writeDecimal("-0.00");
        writer.writeDecimal(1e-29);
        expect(stream.length).toBe(32);
        writer.close();

        const badScale = new Array(16).fill(0);
        badScale[13] = 0x1D; // scale = 29
        expect(() => decodeDecimal(badScale)).toThrow();

        const badFlags = new Array(16).fill(0);
        badFlags[12] = 0x01; // 保留位非 0
        expect(() => decodeDecimal(badFlags)).toThrow();

        const rawWriter = new BinaryWriter(new MemoryStream());
        expect(() => rawWriter.writeDecimalRaw(0, 0, 0, 1)).toThrow();
        expect(() => rawWriter.writeDecimalRaw(0, 0, 0, 29 << 16)).toThrow();
        expect(() => rawWriter.writeDecimalRaw(0, 0, 0, 0x40000000)).toThrow();
        expect(() => rawWriter.writeDecimalRaw(0x100000000, 0, 0, 0)).toThrow();
        rawWriter.close();
    });

    it("readDecimalRaw/readDecimalNumber 应分别返回原始字与 number", () => {
        const stream = new MemoryStream(Uint8Array.from(encodeDecimal(-123.45)));
        const reader = new BinaryReader(stream);
        const raw = reader.readDecimalRaw();
        expect(raw).toEqual({ lo: 12345, mid: 0, hi: 0, flags: 0x80020000 });
        reader.close();

        const reader2 = new BinaryReader(new MemoryStream(Uint8Array.from(encodeDecimal("123.456"))));
        expect(reader2.readDecimalNumber()).toBe(123.456);
        reader2.close();
    });

    it("writeDecimal 应接受 Decimal/string/bigint/number 并保持精确编码", () => {
        expect(encodeDecimal(new Decimal("1.50"))).toEqual([
            0x96, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x02, 0x00
        ]);
        expect(encodeDecimal("1.50")).toEqual(encodeDecimal(new Decimal("1.50")));
        expect(encodeDecimal(150n)).toEqual([
            0x96, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x00, 0x00
        ]);
        expect(encodeDecimal(1.5)).toEqual(encodeDecimal("1.5"));

        const highPrecision = "12345678901234567890.12345678";
        expect(decodeDecimal(encodeDecimal(highPrecision)).toString()).toBe(highPrecision);
        expect(decodeDecimal(encodeDecimal(12345678901234567890123456789n)).toString()).toBe("12345678901234567890123456789");

        const stream = new MemoryStream();
        const writer = new BinaryWriter(stream);
        writer.writeDecimalRaw(12345, 0, 0, 0x80020000);
        expect(stream.toArray()).toEqual(encodeDecimal("-123.45"));
        writer.close();
    });

    it("Decimal 写入与读取应固定使用小端布局且不受 bigEndian 影响", () => {
        const samples = [
            "123.45",
            "-0.00",
            "79228162514264337593543950335",
            "-0.0000000000000000000000000001"
        ];
        for (const writerBig of [false, true]) {
            const combined = new MemoryStream();
            const writer = new BinaryWriter(combined);
            writer.bigEndian = writerBig;
            for (const sample of samples) {
                writer.writeDecimal(sample);
            }
            writer.writeDecimalRaw(12345, 0, 0, 0x80020000);
            const bytes = combined.toArray();
            writer.close();

            const expectedBytes: number[] = [];
            for (const sample of samples) {
                expectedBytes.push(...new Decimal(sample).toBytes());
            }
            expectedBytes.push(...new Decimal("-123.45").toBytes());
            expect(bytes).toEqual(expectedBytes);
            expect(bytes.length).toBe(16 * (samples.length + 1));

            for (const readerBig of [false, true]) {
                const reader = new BinaryReader(new MemoryStream(Uint8Array.from(bytes)));
                reader.bigEndian = readerBig;
                for (const sample of samples) {
                    const decimal = reader.readDecimal();
                    expect(decimal.toRawWords()).toEqual(new Decimal(sample).toRawWords());
                    expect(decimal.toString()).toBe(new Decimal(sample).toString());
                    expect(decimal.toNumber()).toBe(new Decimal(sample).toNumber());
                }
                const raw = reader.readDecimalRaw();
                expect(raw).toEqual({ lo: 12345, mid: 0, hi: 0, flags: 0x80020000 });
                reader.close();
            }
        }

        const numberReader = new BinaryReader(new MemoryStream(Uint8Array.from(new Decimal("123.456").toBytes())));
        numberReader.bigEndian = true;
        expect(numberReader.readDecimalNumber()).toBe(123.456);
        numberReader.close();
    });

    it("Decimal 应从 string/bigint/number 精确构造并支持科学计数法", () => {
        const fromString = new Decimal("+12.3400");
        expect(fromString.coefficient).toBe(123400n);
        expect(fromString.scale).toBe(4);
        expect(fromString.isNegative).toBe(false);
        expect(fromString.toString()).toBe("12.3400");

        expect(new Decimal("-123.45").toString()).toBe("-123.45");
        expect(new Decimal("1.23e2").toString()).toBe("123");
        expect(new Decimal("1.2300e2").toString()).toBe("123.00");
        expect(new Decimal("1e-7").toString()).toBe("0.0000001");
        expect(new Decimal("-.5e1").toString()).toBe("-5");
        expect(new Decimal(".5").toString()).toBe("0.5");
        expect(new Decimal("5.").toString()).toBe("5");
        expect(new Decimal("000.00").toString()).toBe("0.00");
        expect(new Decimal().toString()).toBe("0");

        const fromBigInt = new Decimal(-12345678901234567890123456789n);
        expect(fromBigInt.coefficient).toBe(12345678901234567890123456789n);
        expect(fromBigInt.scale).toBe(0);
        expect(fromBigInt.isNegative).toBe(true);
        expect(fromBigInt.toString()).toBe("-12345678901234567890123456789");

        const fromNumber = new Decimal(0.1);
        expect(fromNumber.coefficient).toBe(1n);
        expect(fromNumber.scale).toBe(1);
        expect(fromNumber.toString()).toBe("0.1");
        expect(new Decimal(0.1).toNumber()).toBe(0.1);
        expect(new Decimal(-1.5).toString()).toBe("-1.5");
        expect(new Decimal(1e21).toString()).toBe("1000000000000000000000");
        expect(new Decimal(0).toString()).toBe("0");
        expect(new Decimal(-0).toString()).toBe("0");

        for (const invalid of [
            "", " ", "abc", "1,000", "1_000", "1.2.3", ".", "+", "-", "1e", "1e+", "1e-",
            "1e 2", "1 2", "0x10", "NaN", "Infinity", "--1", "1..2"
        ]) {
            expect(() => new Decimal(invalid)).toThrow();
        }
        expect(new Decimal("  +00123.4500  ").toString()).toBe("123.4500");
        expect(() => new Decimal(NaN)).toThrow();
        expect(() => new Decimal(Infinity)).toThrow();
    });

    it("Decimal 应支持 28-29 位大数与 scale 0/28 边界", () => {
        const big29 = "12345678901234567890123456789";
        const decimal29 = new Decimal(big29);
        expect(decimal29.coefficient).toBe(12345678901234567890123456789n);
        expect(decimal29.scale).toBe(0);
        expect(decimal29.toString()).toBe(big29);
        expect(Decimal.fromBytes(decimal29.toBytes()).toString()).toBe(big29);
        expect(Decimal.fromBytes(decimal29.toBytes()).coefficient).toBe(decimal29.coefficient);

        const max = new Decimal("79228162514264337593543950335");
        expect(max.coefficient).toBe((1n << 96n) - 1n);
        expect(max.toString()).toBe("79228162514264337593543950335");
        expect(max.toRawWords()).toEqual({
            lo: 0xFFFFFFFF,
            mid: 0xFFFFFFFF,
            hi: 0xFFFFFFFF,
            flags: 0
        });
        expect(Array.from(max.toBytes())).toEqual([
            0xFF, 0xFF, 0xFF, 0xFF,
            0xFF, 0xFF, 0xFF, 0xFF,
            0xFF, 0xFF, 0xFF, 0xFF,
            0x00, 0x00, 0x00, 0x00
        ]);

        const highPrecision = "12345678901234567890.12345678";
        const hp = new Decimal(highPrecision);
        expect(hp.coefficient).toBe(1234567890123456789012345678n);
        expect(hp.scale).toBe(8);
        expect(hp.toString()).toBe(highPrecision);
        expect(hp.toNumber()).toBe(Number(highPrecision));

        const scale28Text = "0." + "0".repeat(27) + "1";
        const scale28 = new Decimal(scale28Text);
        expect(scale28.coefficient).toBe(1n);
        expect(scale28.scale).toBe(28);
        expect(scale28.toRawWords().flags).toBe(28 << 16);
        expect(scale28.toString()).toBe(scale28Text);
        expect(Decimal.fromBytes(scale28.toBytes()).toString()).toBe(scale28Text);
    });

    it("Decimal 应校验 raw words / 字节布局并支持往返", () => {
        const expected = new Decimal("-123.45");
        expect(expected.toRawWords()).toEqual({ lo: 12345, mid: 0, hi: 0, flags: 0x80020000 });
        expect(Array.from(expected.toBytes())).toEqual([
            0x39, 0x30, 0x00, 0x00,
            0x00, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x02, 0x80
        ]);

        const fromWords = Decimal.fromRawWords({ lo: 12345, mid: 0, hi: 0, flags: 0x80020000 });
        expect(fromWords.toString()).toBe("-123.45");
        expect(fromWords.toRawWords()).toEqual(expected.toRawWords());
        expect(Decimal.fromRawWords(12345, 0, 0, 0x80020000).toString()).toBe("-123.45");
        expect(new Decimal(12345, 0, 0, 0x80020000).toString()).toBe("-123.45");
        expect(new Decimal({ lo: 12345, mid: 0, hi: 0, flags: 0x80020000 }).toString()).toBe("-123.45");
        expect(new Decimal([12345, 0, 0, 0x80020000]).toString()).toBe("-123.45");
        expect(new Decimal(expected.toBytes()).toString()).toBe("-123.45");
        expect(new Decimal(Array.from(expected.toBytes())).toString()).toBe("-123.45");
        expect(new Decimal(expected).toRawWords()).toEqual(expected.toRawWords());

        const fromBytes = Decimal.fromBytes(expected.toBytes());
        expect(fromBytes.toString()).toBe("-123.45");
        expect(fromBytes.toRawWords()).toEqual(expected.toRawWords());
        expect(Decimal.fromBytes(expected.toBytes().buffer).toString()).toBe("-123.45");

        const signedFlags = Decimal.fromRawWords(12345, 0, 0, -0x7FFE0000);
        expect(signedFlags.toRawWords().flags).toBe(0x80020000);

        expect(() => Decimal.fromBytes(new Uint8Array(15))).toThrow();
        expect(() => Decimal.fromBytes(new Uint8Array(17))).toThrow();
        expect(() => Decimal.fromBytes(new Array(16).fill(256))).toThrow();
        expect(() => Decimal.fromBytes(new Array(16).fill(-1))).toThrow();
    });

    it("Decimal 应拒绝超 96 位系数、非法 flags 与非法原始字", () => {
        expect(() => new Decimal("79228162514264337593543950336")).toThrow();
        expect(() => new Decimal("1e29")).toThrow();
        expect(() => new Decimal(1n << 96n)).toThrow();
        expect(() => new Decimal(-(1n << 96n))).toThrow();
        expect(() => Decimal.fromRawWords(0, 0, 0, 1)).toThrow();
        expect(() => Decimal.fromRawWords(0, 0, 0, 29 << 16)).toThrow();
        expect(() => Decimal.fromRawWords(0, 0, 0, 0x81000000)).toThrow();
        expect(() => Decimal.fromRawWords(0x100000000, 0, 0, 0)).toThrow();
        expect(() => Decimal.fromRawWords(-0x80000001, 0, 0, 0)).toThrow();
    });

    it("Decimal flags 应拒绝所有保留位与 scale>28，并接受所有合法 scale", () => {
        const badScaleBytes = new Array(16).fill(0);
        badScaleBytes[13] = 0x1D; // scale = 29
        expect(() => Decimal.fromBytes(badScaleBytes)).toThrow();

        for (let bit = 0; bit <= 15; bit++) {
            const reserved = (1 << bit) >>> 0;
            expect(() => Decimal.fromRawWords(0, 0, 0, reserved)).toThrow();
            expect(() => Decimal.fromRawWords(0, 0, 0, (reserved | 0x80000000) >>> 0)).toThrow();
            expect(() => new Decimal(0, 0, 0, reserved)).toThrow();

            const bytes = new Array(16).fill(0);
            bytes[12] = reserved & 0xFF;
            bytes[13] = (reserved >>> 8) & 0xFF;
            expect(() => Decimal.fromBytes(bytes)).toThrow();
        }
        for (let bit = 24; bit <= 30; bit++) {
            const reserved = (1 << bit) >>> 0;
            expect(() => Decimal.fromRawWords(0, 0, 0, reserved)).toThrow();
            expect(() => Decimal.fromRawWords(0, 0, 0, (reserved | (7 << 16) | 0x80000000) >>> 0)).toThrow();

            const bytes = new Array(16).fill(0);
            bytes[15] = (reserved >>> 24) & 0xFF;
            expect(() => Decimal.fromBytes(bytes)).toThrow();
        }

        for (let scale = 0; scale <= 28; scale++) {
            const flags = (scale << 16) >>> 0;
            const value = Decimal.fromRawWords(0, 0, 0, flags);
            expect(value.scale).toBe(scale);
            expect(value.toRawWords().flags).toBe(flags);
            expect(value.isNegative).toBe(false);

            const negative = Decimal.fromRawWords(0, 0, 0, (flags | 0x80000000) >>> 0);
            expect(negative.scale).toBe(scale);
            expect(negative.isNegative).toBe(true);
            expect(negative.toRawWords().flags).toBe((flags | 0x80000000) >>> 0);
        }

        for (let scale = 29; scale <= 255; scale++) {
            const flags = (scale << 16) >>> 0;
            expect(() => Decimal.fromRawWords(0, 0, 0, flags)).toThrow();
        }
    });

    it("Decimal 字符串解析应按 .NET 规则舍入、下溢与保留 scale", () => {
        const rounded1 = new Decimal("1.234567890123456789012345678901");
        expect(rounded1.toString()).toBe("1.2345678901234567890123456789");
        expect(rounded1.coefficient).toBe(12345678901234567890123456789n);
        expect(rounded1.scale).toBe(28);

        // 29 位小数恰好 .5：前一位奇数时进位到偶数。
        const roundedOddTie = new Decimal("1.23456789012345678901234567895");
        expect(roundedOddTie.toString()).toBe("1.2345678901234567890123456790");
        expect(roundedOddTie.coefficient).toBe(12345678901234567890123456790n);
        expect(roundedOddTie.scale).toBe(28);

        // 29 位小数恰好 .5：前一位偶数时保持偶数。
        const roundedEvenTie = new Decimal("1.23456789012345678901234567885");
        expect(roundedEvenTie.toString()).toBe("1.2345678901234567890123456788");
        expect(roundedEvenTie.coefficient).toBe(12345678901234567890123456788n);
        expect(roundedEvenTie.scale).toBe(28);

        const carry = new Decimal("9.99999999999999999999999999999");
        expect(carry.toString()).toBe("10.000000000000000000000000000");
        expect(carry.coefficient).toBe(10000000000000000000000000000n);
        expect(carry.scale).toBe(27);

        // 极小值与下溢：按 .NET Parse 规则舍入到 scale 28 或 1e-28，而非抛错。
        expect(new Decimal("1e-28").toString()).toBe("0.0000000000000000000000000001");
        expect(new Decimal("1e-29").toString()).toBe("0.0000000000000000000000000000");
        expect(new Decimal("1e-29").scale).toBe(28);
        expect(new Decimal("5e-29").toString()).toBe("0.0000000000000000000000000000");
        expect(new Decimal("6e-29").toString()).toBe("0.0000000000000000000000000001");
        expect(new Decimal("2.5e-28").toString()).toBe("0.0000000000000000000000000002");
        expect(new Decimal("3.5e-28").toString()).toBe("0.0000000000000000000000000004");
        expect(new Decimal("0." + "0".repeat(28) + "1").toString()).toBe("0.0000000000000000000000000000");

        const negativeUnderflow = new Decimal("-5e-29");
        expect(negativeUnderflow.toString()).toBe("0.0000000000000000000000000000");
        expect(negativeUnderflow.coefficient).toBe(0n);
        expect(negativeUnderflow.scale).toBe(28);
        expect(negativeUnderflow.isNegative).toBe(true);
        expect(negativeUnderflow.toRawWords().flags).toBe(0x801C0000);
        expect(negativeUnderflow.toNumber()).toBe(0);

        // 指数溢出/下溢。
        expect(new Decimal("1e-30").toString()).toBe("0.0000000000000000000000000000");
        expect(new Decimal("1e-999999999").toString()).toBe("0.0000000000000000000000000000");
        expect(new Decimal("-1e-999999999").isNegative).toBe(true);
        expect(() => new Decimal("1e999999999")).toThrow();
        expect(() => new Decimal("1e30")).toThrow();

        // 科学计数法保留最终 scale / 尾随零。
        expect(new Decimal("1.2300e2").toString()).toBe("123.00");
        expect(new Decimal("1.5000e5").toString()).toBe("150000");
        expect(new Decimal("1e21").toString()).toBe("1000000000000000000000");
        expect(new Decimal("  -1.2300E+2  ").toString()).toBe("-123.00");
    });

    it("Decimal 96 位边界舍入应拒绝溢出并保留半偶舍入", () => {
        const maxText = "79228162514264337593543950335";
        expect(new Decimal(maxText).toString()).toBe(maxText);
        expect(new Decimal(maxText + ".4").toString()).toBe(maxText);
        expect(new Decimal(maxText + ".0000").toString()).toBe(maxText);
        expect(new Decimal("79228162514264337593543950334.5").toString()).toBe("79228162514264337593543950334");
        expect(() => new Decimal(maxText + ".5")).toThrow();
        expect(() => new Decimal(maxText + ".6")).toThrow();
        expect(() => new Decimal("99999999999999999999999999999")).toThrow();

        const maxScale28 = new Decimal("7.9228162514264337593543950335");
        expect(maxScale28.toString()).toBe("7.9228162514264337593543950335");
        expect(maxScale28.coefficient).toBe((1n << 96n) - 1n);
        expect(maxScale28.scale).toBe(28);

        // scale 28 进位会超过 96 位时按 .NET 规则回退到 scale 27。
        const fallback = new Decimal("7.92281625142643375935439503355");
        expect(fallback.toString()).toBe("7.922816251426433759354395034");
        expect(fallback.coefficient).toBe(7922816251426433759354395034n);
        expect(fallback.scale).toBe(27);

        const fits = new Decimal("7.922816251426433759354395033549");
        expect(fits.toString()).toBe("7.9228162514264337593543950335");
        expect(fits.scale).toBe(28);

        const hugeWithFractionZeros = new Decimal("10000000000000000000000000000." + "0".repeat(40));
        expect(hugeWithFractionZeros.toString()).toBe("10000000000000000000000000000");
        expect(hugeWithFractionZeros.scale).toBe(0);

        const maxWithFractionZeros = new Decimal(maxText + "." + "0".repeat(40));
        expect(maxWithFractionZeros.toString()).toBe(maxText);
        expect(maxWithFractionZeros.scale).toBe(0);
    });

    it("Decimal 负零、零的 scale 与尾随零应符合 .NET 语义", () => {
        const zero = new Decimal("0.00");
        expect(zero.toString()).toBe("0.00");
        expect(zero.scale).toBe(2);
        expect(zero.isNegative).toBe(false);
        expect(zero.toRawWords().flags).toBe(0x00020000);

        const negativeZero = new Decimal("-0.00");
        expect(negativeZero.toString()).toBe("0.00");
        expect(negativeZero.coefficient).toBe(0n);
        expect(negativeZero.scale).toBe(2);
        expect(negativeZero.isNegative).toBe(true);
        expect(negativeZero.toRawWords().flags).toBe(0x80020000);
        expect(Array.from(negativeZero.toBytes()).slice(12)).toEqual([0x00, 0x00, 0x02, 0x80]);
        expect(negativeZero.toNumber()).toBe(0);
        expect(negativeZero.equals(new Decimal("0"))).toBe(true);
        expect(negativeZero.compare(new Decimal("0.000"))).toBe(0);

        const rawNegativeZero = Decimal.fromRawWords(0, 0, 0, 0x80000000);
        expect(rawNegativeZero.toString()).toBe("0");
        expect(rawNegativeZero.isNegative).toBe(true);
        expect(rawNegativeZero.toRawWords().flags).toBe(0x80000000);
        expect(rawNegativeZero.equals(Decimal.fromRawWords(0, 0, 0, 0))).toBe(true);
        expect(rawNegativeZero.compare(new Decimal("0"))).toBe(0);
        expect(rawNegativeZero.compare(new Decimal("5"))).toBe(-1);
        expect(new Decimal("5").compare(rawNegativeZero)).toBe(1);
        expect(rawNegativeZero.compare(new Decimal("-5"))).toBe(1);
        expect(new Decimal("-5").compare(rawNegativeZero)).toBe(-1);

        expect(new Decimal("0e-5").toString()).toBe("0.00000");
        expect(new Decimal("0e-5").scale).toBe(5);
        expect(new Decimal("0.00e1").toString()).toBe("0.0");
        expect(new Decimal("0.00e5").toString()).toBe("0");
        expect(new Decimal("0e-999999999").toString()).toBe("0.0000000000000000000000000000");
        expect(new Decimal("0e999999999").toString()).toBe("0");

        expect(new Decimal("1.5000").toString()).toBe("1.5000");
        expect(new Decimal("1.5000").equals(new Decimal("1.5"))).toBe(true);
    });

    it("Decimal number 构造应使用 String(value) 并处理极值与次正规数", () => {
        expect(new Decimal(1e-28).toString()).toBe("0.0000000000000000000000000001");
        expect(new Decimal(1e-29).toString()).toBe("0.0000000000000000000000000000");
        expect(new Decimal(5e-29).toString()).toBe("0.0000000000000000000000000000");
        expect(new Decimal(6e-29).toString()).toBe("0.0000000000000000000000000001");
        expect(new Decimal(1.5e-28).toString()).toBe("0.0000000000000000000000000002");
        expect(new Decimal(Number.MIN_VALUE).toString()).toBe("0.0000000000000000000000000000");
        expect(new Decimal(Number.MIN_VALUE).scale).toBe(28);
        expect(new Decimal(Number.MIN_VALUE).isNegative).toBe(false);

        const negativeMin = new Decimal(-Number.MIN_VALUE);
        expect(negativeMin.toString()).toBe("0.0000000000000000000000000000");
        expect(negativeMin.isNegative).toBe(true);
        expect(negativeMin.toRawWords().flags).toBe(0x801C0000);

        expect(() => new Decimal(Number.MAX_VALUE)).toThrow();
        expect(() => new Decimal(1e29)).toThrow();
        expect(() => new Decimal(-1e29)).toThrow();
        expect(new Decimal(7.922816251426433e28).toNumber()).toBe(7.922816251426433e28);
        expect(() => new Decimal(7.922816251426434e28)).toThrow();
        expect(new Decimal(-0).toString()).toBe("0");
        expect(new Decimal(-0).isNegative).toBe(false);
        expect(new Decimal(-1.5).toString()).toBe("-1.5");
        expect(new Decimal(0.1).coefficient).toBe(1n);
        expect(new Decimal(0.1).scale).toBe(1);
    });

    it("Decimal.parse 仅在指定区域时接受本地化货币、分组、符号和指数", () => {
        expect(Decimal.parse("($1,234.50)", "en-US").toString()).toBe("-1234.50");
        expect(Decimal.parse("1.234,500e+1 €", "de-DE", "EUR").toString()).toBe("12345.00");
        expect(Decimal.parse("1\u00a0234,50-", "fr-FR").toString()).toBe("-1234.50");
        expect(Decimal.parse("₹12,34,567.00", "hi-IN").toString()).toBe("1234567.00");
        expect(Decimal.parse("-0,00", "de-DE").toRawWords().flags).toBe(0x80020000);
        expect(() => Decimal.parse("1,000")).toThrow();
        expect(() => Decimal.parse("$1.20", "en-US", "EUR")).toThrow();
        for (const invalid of ["12,34", "1,,000", "1.0,00", "1,000e1,000", "1 2", "--1", "(-1)", "1$2", "$1$", "abc12"]) {
            expect(() => Decimal.parse(invalid, "en-US")).toThrow();
        }
    });

    it("Decimal 本地化往返不丢失尾零和 96 位精度", () => {
        for (const locale of ["zh-CN", "en-US", "de-DE", "de-CH", "fr-FR", "hi-IN", "ar-EG", "fa-IR"]) {
            for (const sample of ["-12345678901234567890.123456780", "7.9228162514264337593543950335", "0.00"]) {
                const decimal = new Decimal(sample);
                expect(Decimal.parse(decimal.toLocaleString(locale), locale).toString()).toBe(sample);
            }
        }
        expect(new Decimal("1.225").toLocaleString("en-US", { style: "currency", currency: "USD" })).toBe("$1.22");
        expect(new Decimal("-0.00").toLocaleString("de-DE")).toBe("0,00");
    });

    it("Decimal 转换、极长指数和 BigInt 比较应保持精度", () => {
        expect(new Decimal("-9007199254740993.99").toBigInt()).toBe(-9007199254740993n);
        expect(new Decimal("-0.99").toBigInt()).toBe(0n);
        expect(new Decimal(Decimal.MAX_COEFFICIENT).compare(1n << 96n)).toBe(-1);
        expect(new Decimal("-1.0").compare(-(1n << 100n))).toBe(1);
        const huge = "9".repeat(10000);
        expect(new Decimal("-1e-" + huge).toRawWords().flags).toBe(0x801c0000);
        expect(new Decimal("0e" + huge).scale).toBe(0);
        expect(() => new Decimal("1e" + huge)).toThrow();
        expect(new Decimal("5." + "0".repeat(10000) + "1e-29").coefficient).toBe(1n);
    });

    it("Decimal 精确运算应保留自然 scale、执行半偶舍入并检查溢出", () => {
        const max = new Decimal(Decimal.MAX_COEFFICIENT);
        expect(new Decimal("0.10").add("0.2").toString()).toBe("0.30");
        expect(max.subtract(1n).toBigInt()).toBe(Decimal.MAX_COEFFICIENT - 1n);
        expect(max.add("0.49").equals(max)).toBe(true);
        expect(() => max.add("0.5")).toThrow();
        expect(() => max.multiply(2)).toThrow();
        expect(() => max.divide("0.1")).toThrow();
        expect(() => max.divide("-0.00")).toThrow();
        expect(new Decimal("-1.20").multiply(new Decimal("2.0")).toString()).toBe("-2.400");
        expect(new Decimal("1e-28").multiply("0.5").scale).toBe(28);
        expect(new Decimal("1.00").divide(2n).toString()).toBe("0.50");
        expect(new Decimal(2).divide(-3).toString()).toBe("-0." + "6".repeat(27) + "7");
        expect(new Decimal("5e-28").divide(2).coefficient).toBe(2n);
        expect(new Decimal("7e-28").divide(2).coefficient).toBe(4n);
        expect(new Decimal("-2.5").round().toString()).toBe("-2");
        expect(new Decimal("1.35").round(1).toString()).toBe("1.4");
        expect(new Decimal("-0.05").round(1).toRawWords().flags).toBe(0x80010000);
        expect(new Decimal("0.00").negate().isNegative).toBe(true);
        expect(new Decimal("-0.00").abs().isNegative).toBe(false);
        expect(() => max.round(29)).toThrow();
        expect(() => max.round(-1)).toThrow();
        expect(() => max.round(1.5)).toThrow();
    });

    it("Decimal 应提供 equals/compare/toNumber 辅助方法", () => {
        const a = new Decimal("1.50");
        const b = new Decimal("1.5");
        expect(a.toString()).toBe("1.50");
        expect(b.toString()).toBe("1.5");
        expect(a.equals(b)).toBe(true);
        expect(a.compare(b)).toBe(0);
        expect(new Decimal("1.0").equals(new Decimal("1.00"))).toBe(true);
        expect(new Decimal("1.0").compare(new Decimal("1.00"))).toBe(0);
        expect(new Decimal("1.00").compare(new Decimal("1.0"))).toBe(0);
        expect(new Decimal("0.00").equals(new Decimal("-0"))).toBe(true);
        expect(new Decimal("-0.00").compare(new Decimal("0.0"))).toBe(0);
        expect(new Decimal("-2").compare(new Decimal("-1.5"))).toBe(-1);
        expect(new Decimal("1.5").compare("2")).toBe(-1);
        expect(new Decimal("2").compare("1.5")).toBe(1);
        expect(new Decimal("0").compare(new Decimal("-5"))).toBe(1);

        const maxText = "79228162514264337593543950335";
        expect(new Decimal(maxText).compare(new Decimal("79228162514264337593543950334"))).toBe(1);
        expect(new Decimal("79228162514264337593543950334").compare(maxText)).toBe(-1);
        expect(new Decimal("1.2345678901234567890123456789").compare(new Decimal("1.2345678901234567890123456788"))).toBe(1);
        expect(new Decimal("1.2345678901234567890123456788").compare(new Decimal("1.2345678901234567890123456789"))).toBe(-1);
        expect(new Decimal(maxText).compare(new Decimal(maxText + ".000"))).toBe(0);
        expect(new Decimal(maxText).equals(new Decimal(maxText + ".000"))).toBe(true);
        expect(new Decimal("-" + maxText).compare(new Decimal("-79228162514264337593543950334"))).toBe(-1);
        expect(new Decimal("-79228162514264337593543950334").compare(new Decimal("-" + maxText))).toBe(1);
        expect(new Decimal("-" + maxText).compare(new Decimal("-" + maxText + ".000"))).toBe(0);
        expect(new Decimal("-" + maxText).compare(new Decimal(maxText))).toBe(-1);
        expect(new Decimal("0").compare(new Decimal("-0.00"))).toBe(0);

        expect(new Decimal("123.456").toNumber()).toBe(123.456);
        expect(new Decimal("-0.00").toNumber()).toBe(0);
        expect(new Decimal("0.0000000000000000000000000001").toNumber()).toBe(1e-28);
        expect(new Decimal(maxText).toNumber()).toBe(Number(maxText));
        expect(new Decimal("12345678901234567890123456789").toNumber()).toBe(Number("12345678901234567890123456789"));
    });

    it("write7BitEncodedInt64/read7BitEncodedInt64 应正确处理正数分组、负数补码与边界", () => {
        expect(encode7Bit64(0n)).toEqual([0x00]);
        expect(encode7Bit64(127n)).toEqual([0x7F]);
        expect(encode7Bit64(128n)).toEqual([0x80, 0x01]);
        expect(encode7Bit64(300n)).toEqual([0xAC, 0x02]);
        expect(encode7Bit64(16384n)).toEqual([0x80, 0x80, 0x01]);

        const maxInt64Bytes = encode7Bit64((1n << 63n) - 1n);
        expect(maxInt64Bytes.length).toBe(9);
        expect(maxInt64Bytes).toEqual([0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x7F]);

        const minusOne = encode7Bit64(-1n);
        expect(minusOne.length).toBe(10);
        expect(minusOne).toEqual([0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0x01]);

        const minInt64 = -(1n << 63n);
        const minBytes = encode7Bit64(minInt64);
        expect(minBytes.length).toBe(10);
        expect(minBytes).toEqual([0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x01]);

        const roundTrips: bigint[] = [
            0n, 1n, 64n, 127n, 128n, 300n, 16383n, 16384n,
            (1n << 31n) - 1n, 1n << 31n, (1n << 53n) + 1n,
            1n << 62n, (1n << 63n) - 1n,
            -1n, -2n, -127n, -128n, -129n, -300n, -(1n << 31n), -((1n << 53n) + 1n), -(1n << 63n)
        ];
        for (const value of roundTrips) {
            expect(decode7Bit64(encode7Bit64(value))).toBe(value);
        }

        expect(decode7Bit64(encode7Bit64(300))).toBe(300n);
        expect(decode7Bit64(encode7Bit64(-1000))).toBe(-1000n);
    });

    it("7BitEncodedInt64 应拒绝溢出、非法终止字节，并保持 32 位版本行为", () => {
        expect(() => encode7Bit64(1n << 63n)).toThrow();
        expect(() => encode7Bit64(-(1n << 63n) - 1n)).toThrow();
        expect(() => encode7Bit64(1.5)).toThrow();
        expect(() => decode7Bit64([0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x02])).toThrow();

        const stream = new MemoryStream();
        const writer = new BinaryWriter(stream);
        writer.write7BitEncodedInt(128);
        writer.write7BitEncodedInt(300);
        expect(stream.toArray()).toEqual([0x80, 0x01, 0xAC, 0x02]);
        writer.close();

        const reader = new BinaryReader(new MemoryStream(Uint8Array.from([0x80, 0x01, 0xAC, 0x02])));
        expect(reader.read7BitEncodedInt()).toBe(128);
        expect(reader.read7BitEncodedInt()).toBe(300);
        reader.close();
    });
});

describe("MemoryStream TryGetBuffer / GetBuffer 扩展测试", () => {
    it("默认可扩展流应支持 tryGetBuffer 并随写入更新有效范围", () => {
        const ms = new MemoryStream(2);
        const initial = ms.tryGetBuffer();
        expect(initial !== null).toBe(true);
        expect(initial!.buffer).toBe(ms.getBuffer());
        expect(initial!.offset).toBe(0);
        expect(initial!.count).toBe(0);

        ms.write(new Uint8Array([1, 2, 3, 4, 5]), 0, 5);
        const segment = ms.tryGetBuffer();
        expect(segment !== null).toBe(true);
        expect(segment!.buffer).toBe(ms.getBuffer());
        expect(ms.getBuffer(undefined)).toBe(ms.getBuffer());
        expect(segment!.offset).toBe(0);
        expect(segment!.count).toBe(5);
        expect(Array.from(segment!.buffer.slice(0, 5))).toEqual([1, 2, 3, 4, 5]);

        segment!.buffer[1] = 99;
        ms.position = 0;
        expect(ms.readByte()).toBe(1);
        expect(ms.readByte()).toBe(99);
        ms.close();
    });

    it("publiclyVisible=true 的区域流应返回正确 offset/count", () => {
        const backing = new Uint8Array([10, 20, 30, 40, 50]);
        const visible = new MemoryStream(backing, 1, 3, true, true);
        const segment = visible.tryGetBuffer();
        expect(segment !== null).toBe(true);
        expect(segment!.buffer).toBe(backing);
        expect(segment!.offset).toBe(1);
        expect(segment!.count).toBe(3);
        expect(visible.getBuffer()).toBe(backing);
        expect(visible.getBuffer(true)).toBe(backing);
        expect(visible.getBuffer(false)).toBe(backing);
        expect(visible.readByte()).toBe(20);
        visible.close();
    });

    it("未公开流 tryGetBuffer 应返回 null，getBuffer()/getBuffer(true) 应抛出", () => {
        const backing = new Uint8Array([1, 2, 3, 4]);
        const hidden = new MemoryStream(backing, 1, 2, true, false);
        expect(hidden.tryGetBuffer()).toBe(null);
        expect(() => hidden.getBuffer()).toThrow();
        expect(() => hidden.getBuffer(true)).toThrow();
        hidden.close();

        const hiddenDefault = new MemoryStream(new Uint8Array([7, 8]));
        expect(hiddenDefault.tryGetBuffer()).toBe(null);
        expect(() => hiddenDefault.getBuffer()).toThrow();
        expect(() => hiddenDefault.getBuffer(true)).toThrow();
        hiddenDefault.close();
    });

    it("getBuffer(false) 允许访问未公开底层数组但不改变公开状态", () => {
        const backing = new Uint8Array([5, 6, 7, 8]);
        const hidden = new MemoryStream(backing, 1, 2, true, false);
        expect(hidden.getBuffer(false)).toBe(backing);
        expect(hidden.tryGetBuffer()).toBe(null);
        expect(() => hidden.getBuffer()).toThrow();
        expect(hidden.readByte()).toBe(6);
        hidden.close();
    });
});
