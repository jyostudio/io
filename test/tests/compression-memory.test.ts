import { describe, expect, it } from "../runner";
import { BrotliStream, DeflateStream, GZipStream, MemoryStream, ZLibStream } from "../../src/index";
import { gzip } from "../../src/compression/deflate-codec";

class WaitingSource extends MemoryStream {
    public calls = 0;
    public pendingSignal?: AbortSignal;

    public override async readAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<Uint8Array> {
        if (++this.calls === 1) {
            this.pendingSignal = signal;
            if (!signal) throw new Error("未传递取消信号");
            await new Promise<void>((_, reject) => {
                signal.addEventListener("abort", () => reject(signal.reason), { once: true });
            });
        }
        return super.readAsync(buffer, offset, count);
    }
}

function assertLimit(action: () => unknown): void {
    try { action(); } catch (error) {
        if (error instanceof RangeError && error.message.includes("maxOutputBytes")) return;
        throw error;
    }
    throw new Error("未触发 maxOutputBytes 限制");
}

describe("压缩流内存与取消", () => {
    const payload = new Uint8Array(4096).fill(83);
    for (const Format of [GZipStream, DeflateStream, ZLibStream, BrotliStream]) {
        function pack(data: Uint8Array): Uint8Array {
            const target = new MemoryStream();
            const writer = new Format(target, "compress", true);
            writer.write(data, 0, data.length);
            writer.finish();
            writer.close();
            return Uint8Array.from(target.toArray());
        }

        it(`${Format.name} 校验总输出、恰好到限、空流与永久失败`, async () => {
            const packed = pack(payload);
            const buffer = new Uint8Array(payload.length + 1);
            for (const maxOutputBytes of [-1, 0.1, NaN, Infinity]) {
                assertLimit(() => new Format(new MemoryStream(), "decompress", { maxOutputBytes }));
            }
            const empty = new Format(new MemoryStream(pack(new Uint8Array())), "decompress", { maxOutputBytes: 0 });
            expect(empty.read(buffer, 0, 1)).toBe(0);
            const exact = new Format(new MemoryStream(packed), "decompress", { maxOutputBytes: payload.length, chunkSize: 1 });
            expect(exact.read(buffer, 0, payload.length)).toBe(payload.length);
            expect((await exact.readAsync(buffer, 0, 1)).length).toBe(0);
            const capped = new Format(new MemoryStream(packed), "decompress", true, { maxOutputBytes: 15 });
            buffer.fill(0);
            const failure = await capped.readAsync(buffer, 0, buffer.length).catch(error => error);
            expect(failure instanceof RangeError).toBe(true);
            expect(buffer[15]).toBe(0);
            assertLimit(() => capped.read(buffer, 0, 1));
            capped.close();
        });

        it(`${Format.name} 取消不偷读，关闭取消底层等待且保留 leaveOpen`, async () => {
            const packed = pack(payload);
            const source = new WaitingSource(packed);
            const reader = new Format(source, "decompress", true);
            const buffer = new Uint8Array(payload.length);
            const abort = new AbortController();
            const pending = reader.readAsync(buffer, 0, buffer.length, abort.signal);
            abort.abort();
            expect(source.pendingSignal?.aborted).toBe(true);
            expect(await pending.catch(error => error)).toBe(abort.signal.reason);
            expect(source.position).toBe(0);
            expect(await reader.readAsync(buffer, 0, buffer.length)).toEqual(payload);
            reader.close();

            const other = new WaitingSource(packed);
            const closing = new Format(other, "decompress", true);
            const waiting = closing.readAsync(buffer, 0, 1);
            closing.close();
            expect(other.pendingSignal?.aborted).toBe(true);
            expect(await waiting.catch(error => error)).toBe(other.pendingSignal?.reason);
            expect(other.canRead).toBe(true);
        });

        it(`${Format.name} 底层已交付但 await 尚未恢复时取消，重试不丢输入`, async () => {
            const reader = new Format(new MemoryStream(pack(payload)), "decompress");
            const abort = new AbortController();
            const buffer = new Uint8Array(payload.length);
            const pending = reader.readAsync(buffer, 0, buffer.length, abort.signal);
            abort.abort();
            expect(await pending.catch(error => error)).toBe(abort.signal.reason);
            expect(buffer[0]).toBe(0);
            expect(reader.read(buffer, 0, buffer.length)).toBe(payload.length);
            expect(buffer).toEqual(payload);
        });
    }

    it("GZip 多成员共享上限，不能通过分次读取重置", () => {
        const part = gzip(Uint8Array.of(1, 2));
        const reader = new GZipStream(new MemoryStream(Uint8Array.of(...part, ...part)), "decompress", { maxOutputBytes: 3 });
        const buffer = new Uint8Array(2);
        expect(reader.read(buffer, 0, 2)).toBe(2);
        assertLimit(() => reader.read(buffer, 0, 2));
    });
});
