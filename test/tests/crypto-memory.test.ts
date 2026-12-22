import { describe, it, expect } from "../runner";
import {
    Aes,
    CipherMode,
    CryptoStream,
    CryptoStreamMode,
    MemoryStream,
    PaddingMode,
    Stream
} from "../../src/index";

const key = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
const iv = Uint8Array.from({ length: 16 }, (_, i) => i + 17);

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
    return a.length === b.length && a.every((v, i) => v === b[i]);
}

function makeAlgorithm(): Aes {
    const aes = new Aes();
    aes.key = key;
    aes.iv = iv;
    aes.mode = CipherMode.cts;
    aes.padding = PaddingMode.none;
    return aes;
}

function transformFinal(chunks: Uint8Array[]): Uint8Array {
    const transform = makeAlgorithm().createEncryptor();
    const outputs: Uint8Array[] = [];
    for (const chunk of chunks) outputs.push(transform.transformBlock(chunk) as Uint8Array);
    outputs.push(transform.transformFinalBlock!(new Uint8Array(0)) as Uint8Array);
    const total = outputs.reduce((n, x) => n + x.length, 0);
    const result = new Uint8Array(total);
    let offset = 0;
    for (const output of outputs) { result.set(output, offset); offset += output.length; }
    return result;
}

describe("Crypto memory bounded buffering", () => {
    it("CTS 分块结果应与一次性输入完全一致，并可解密还原", () => {
        for (let length = 16; length <= 97; length++) {
            const plain = Uint8Array.from({ length }, (_, i) => (i * 37 + 9) & 0xff);
            const oneShot = transformFinal([plain]);
            for (const cuts of [[1, 2, 7], [5, 19, 41], [16, 32, 64], [length - 1]]) {
                const chunks: Uint8Array[] = [];
                let offset = 0;
                for (const cut of cuts) {
                    const end = Math.min(length, offset + cut);
                    if (end > offset) chunks.push(plain.subarray(offset, end));
                    offset = end;
                    if (offset === length) break;
                }
                if (offset < length) chunks.push(plain.subarray(offset));
                const streamed = transformFinal(chunks);
                expect(equalBytes(streamed, oneShot)).toBe(true);
                const aes = makeAlgorithm();
                const decrypt = aes.createDecryptor();
                const restored = decrypt.transformFinalBlock!(streamed) as Uint8Array;
                expect(equalBytes(restored, plain)).toBe(true);
            }
        }
    });

    it("Zeros 逐块解密保留合法尾零及无法区分的补齐零；CTS 只留尾块与残片", () => {
        for (const cts of [false, true]) {
            const aes = makeAlgorithm();
            if (!cts) {
                aes.mode = CipherMode.cbc;
                aes.padding = PaddingMode.zeros;
            }
            for (const length of [4096, 4101]) {
                const plain = new Uint8Array(length);
                plain.set([1, 2, 3]);
                const cipher = aes.createEncryptor().transformFinalBlock!(plain) as Uint8Array;
                const expected = new Uint8Array(cts ? length : Math.ceil(length / 16) * 16);
                expected.set(plain);
                const restored = new Uint8Array(expected.length);
                const decrypt = aes.createDecryptor();
                let written = 0;
                for (let i = 0; i < cipher.length; i += 37) {
                    const chunk = cipher.subarray(i, i + 37);
                    const output = decrypt.transformBlock(chunk) as Uint8Array;
                    restored.set(output, written);
                    written += output.length;
                    expect(i + chunk.length - written).toBeLessThan(cts ? 32 : 16);
                }
                const final = decrypt.transformFinalBlock!(new Uint8Array()) as Uint8Array;
                restored.set(final, written);
                expect(written + final.length).toBe(expected.length);
                expect(equalBytes(restored, expected)).toBe(true);
            }
        }
    });

    it("异步写入应透传取消信号且不写出取消后的转换结果", async () => {
        let resolve!: (value: Uint8Array) => void;
        const transform = {
            transformBlock: () => new Promise<Uint8Array>(r => { resolve = r; }),
            transformFinalBlock: () => new Uint8Array(0)
        };
        const target = new MemoryStream();
        const stream = new CryptoStream(target, transform, CryptoStreamMode.write, true);
        const controller = new AbortController();
        const pending = stream.writeAsync(new Uint8Array([1]), 0, 1, controller.signal);
        controller.abort();
        let aborted = false;
        try { await pending; } catch (error) { aborted = (error as Error).name === "AbortError"; }
        expect(aborted).toBe(true);
        resolve(new Uint8Array([9]));
        await Promise.resolve();
        expect(target.toArray().length).toBe(0);
        stream.close();
    });

    it("异步读取消后底层迟到交付的数据应可重试，关闭应取消等待", async () => {
        let resolveRead!: (value: Uint8Array) => void;
        class LateReadStream extends Stream {
            /** 初始化一个不限制构造参数的基础流，供取消测试继承。 */
            public constructor() { super(); }
            public override get canRead(): boolean { return true; }
            public override get canSeek(): boolean { return false; }
            public override get canWrite(): boolean { return false; }
            public override get length(): number { throw new Error(); }
            public override get position(): number { throw new Error(); }
            public override set position(_value: number) { throw new Error(); }
            public override read(_buffer: Uint8Array, _offset: number, _count: number): number { return 0; }
            public override readAsync(_buffer: Uint8Array, _offset: number, _count: number): Promise<Uint8Array> {
                return new Promise(resolve => { resolveRead = resolve; });
            }
            public override write(_buffer: Uint8Array, _offset: number, _count: number): void { throw new Error(); }
            public override flush(): void { }
            public override seek(_offset: number, _origin: any): number { throw new Error(); }
            public override setLength(_value: number): void { throw new Error(); }
        }
        const source = new LateReadStream();
        const reader = new CryptoStream(source, {
            transformBlock: input => input.slice(),
            transformFinalBlock: () => new Uint8Array(0)
        }, CryptoStreamMode.read, true);
        const abort = new AbortController();
        const first = reader.readAsync(new Uint8Array(4), 0, 4, abort.signal);
        abort.abort();
        expect((await first.catch(error => error) as Error).name).toBe("AbortError");
        resolveRead(new Uint8Array([4, 3, 2, 1]));
        await Promise.resolve();
        const restored = await reader.readAsync(new Uint8Array(4), 0, 4);
        expect(restored).toEqual(new Uint8Array([4, 3, 2, 1]));

        const closingSource = new LateReadStream();
        const closingReader = new CryptoStream(closingSource, { transformBlock: input => input }, CryptoStreamMode.read, true);
        const waiting = closingReader.readAsync(new Uint8Array(1), 0, 1);
        await closingReader.closeAsync();
        expect((await waiting.catch(error => error) as Error).name).toBe("AbortError");
    });

    it("取消异步转换时不重读、不重复转换，重试等待同一结果", async () => {
        let finish!: (output: Uint8Array) => void;
        let started!: () => void;
        const ready = new Promise<void>(resolve => { started = resolve; });
        let calls = 0;
        const stream = new CryptoStream(new MemoryStream(Uint8Array.of(1)), {
            transformBlock: () => new Promise(resolve => { calls++; finish = resolve; started(); })
        }, "read");
        const abort = new AbortController();
        const buffer = new Uint8Array(2);
        const first = stream.readAsync(buffer, 0, 2, abort.signal);
        await ready;
        abort.abort();
        expect(await first.catch(error => error)).toBe(abort.signal.reason);
        const retry = stream.readAsync(buffer, 0, 2);
        finish(Uint8Array.of(3));
        expect(await retry).toEqual(Uint8Array.of(3));
        expect(calls).toBe(1);
        stream.close();
    });

    it("异步收尾仅执行一次，closeAsync 透传异步写入、刷新和关闭", async () => {
        const log: string[] = [];
        class Target extends MemoryStream {
            public override async writeAsync(data: Uint8Array): Promise<number> { log.push(`write:${data[0]}`); return data.length; }
            public override async flushAsync(): Promise<void> { log.push("flush"); }
            public override async [Symbol.asyncDispose](): Promise<void> { log.push("close"); }
        }
        const writer = new CryptoStream(new Target(), {
            transformBlock: data => data,
            transformFinalBlock: async () => { log.push("final"); return Uint8Array.of(7); }
        }, "write");
        const abort = new AbortController();
        abort.abort();
        expect(await writer.flushFinalBlockAsync(abort.signal).catch(error => error)).toBe(abort.signal.reason);
        expect(log).toEqual([]);
        expect(() => writer.close()).toThrow();
        await writer.closeAsync();
        expect(log).toEqual(["final", "write:7", "flush", "close"]);
    });
});
