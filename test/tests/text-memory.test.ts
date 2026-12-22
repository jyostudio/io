import { describe, it, expect } from "../runner";
import { MemoryStream, StreamReader, StreamWriter } from "../../src/index";
import UTF8Encoding from "@jyostudio/text/dist/utf8-encoding.js";

function tinyReader(text: string): StreamReader {
    return new StreamReader(new MemoryStream(new TextEncoder().encode(text)), new UTF8Encoding(), true, 1);
}

async function rejection(task: Promise<unknown>): Promise<unknown> {
    try { await task; } catch (error) { return error; }
    throw new Error("Expected rejection");
}

function gate() {
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    return { wait, release };
}

describe("text stream memory and cancellation", () => {
    it("enforces async writer queue bound", async () => {
        const stream = new MemoryStream();
        const writer = new StreamWriter(stream);
        writer.maxPendingAsyncOperations = 1;
        const first = writer.writeAsync("a");
        let rejected = false;
        try { await writer.writeAsync("b"); } catch { rejected = true; }
        expect(rejected).toBe(true);
        await first;
        await writer.flushAsync();
        expect(stream.length).toBe(1);
        await writer.closeAsync();
    });

    it("throws on readToEnd length overflow", async () => {
        const stream = new MemoryStream(new TextEncoder().encode("abcdef"));
        const reader = new StreamReader(stream);
        let rejected = false;
        try { await reader.readToEndAsync(3); } catch (error) { rejected = error instanceof RangeError; }
        expect(rejected).toBe(true);
        reader.close();
    });

    it("counts decoded UTF-16 units, excluding split CRLF and BOM only where appropriate", async () => {
        for (const asyncMode of [false, true]) {
            const reader = tinyReader("\uFEFF😀a\r\n\nx\r尾\n");
            const line = (limit: number) => asyncMode ? reader.readLineAsync(limit) : reader.readLine(limit);
            const end = (limit: number) => asyncMode ? reader.readToEndAsync(limit) : reader.readToEnd(limit);
            expect(await line(3)).toBe("😀a");
            expect(await line(0)).toBe("");
            expect(await line(1)).toBe("x");
            expect(await end(2)).toBe("尾\n");
            expect(await line(0)).toBe(null);
            expect(await end(0)).toBe("");
            reader.close();
        }
    });

    it("rejects invalid limits without reading and stops on the first overflowing chunk", async () => {
        for (const line of [true, false]) {
            for (const asyncMode of [false, true]) {
                const reader = tinyReader("abcde\nrest");
                const read = async (max: number) => line
                    ? (asyncMode ? reader.readLineAsync(max) : reader.readLine(max))
                    : (asyncMode ? reader.readToEndAsync(max) : reader.readToEnd(max));
                for (const invalid of [-1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1])
                    expect(await rejection(read(invalid)) instanceof RangeError).toBe(true);
                expect(reader.baseStream.position).toBe(0);
                expect(await rejection(read(3)) instanceof RangeError).toBe(true);
                expect(reader.baseStream.position).toBe(4);
                reader.close();
            }
        }
    });

    it("cancels cached reads without consuming characters or touching the destination", async () => {
        const reader = tinyReader("ab");
        const chars = ["?"];
        for (const single of [true, false]) {
            expect(reader.peek()).toBe(97);
            const controller = new AbortController();
            const read = single ? reader.readAsync(controller.signal) : reader.readAsync(chars, 0, 1, controller.signal);
            controller.abort();
            expect(await rejection(read)).toBe(controller.signal.reason);
            expect(chars[0]).toBe("?");
        }
        expect(reader.read()).toBe(97);
        reader.peek();
        const pending = reader.readAsync();
        reader.close();
        expect((await rejection(pending) as Error).name).toBe("AbortError");
    });

    it("removes aborted writers before the active write completes, drains prior writes on close", async () => {
        const stream = new MemoryStream();
        const started = gate(), finish = gate();
        stream.writeAsync = async (bytes, offset, count) => {
            started.release();
            await finish.wait;
            stream.write(bytes, offset, count);
            return count;
        };
        const writer = new StreamWriter(stream, new UTF8Encoding(), 1, true);
        writer.maxPendingAsyncOperations = 2;
        const first = writer.writeAsync("a");
        await started.wait;
        const abort = new AbortController();
        const cancelled = rejection(writer.writeLineAsync("b", abort.signal));
        let formatted = false;
        const value = { toString: () => { formatted = true; return "x"; } };
        expect(await rejection(writer.writeAsync(value)) instanceof RangeError).toBe(true);
        expect(formatted).toBe(false);
        abort.abort();
        const last = writer.writeAsync("c");
        const closing = writer.closeAsync();
        expect(() => writer.write("d")).toThrow();
        await rejection(writer.writeLineAsync(value));
        expect(formatted).toBe(false);
        finish.release();
        await Promise.all([first, last, closing]);
        expect(await cancelled).toBe(abort.signal.reason);
        expect(stream.toArray()).toEqual([97, 99]);
        stream.close();
    });

    it("retries only the unwritten suffix of a partially flushed buffer", async () => {
        const stream = new MemoryStream();
        const controller = new AbortController();
        stream.writeAsync = async (bytes, offset) => {
            stream.write(bytes, offset, 1);
            controller.abort();
            return 1;
        };
        const writer = new StreamWriter(stream, new UTF8Encoding(), 8, true);
        writer.write("abc");
        expect(await rejection(writer.flushAsync(controller.signal))).toBe(controller.signal.reason);
        await writer.closeAsync();
        expect(stream.toArray()).toEqual([97, 98, 99]);
        stream.close();
    });

    it("blocks overlapping reads until ignored cancellation settles and preserves late bytes", async () => {
        const stream = new MemoryStream();
        const started = gate(), finish = gate();
        stream.readAsync = async (bytes, offset) => {
            started.release();
            await finish.wait;
            bytes[offset] = 65;
            return 1;
        };
        const reader = new StreamReader(stream, new UTF8Encoding(), false, 1, true);
        const controller = new AbortController();
        const read = reader.readLineAsync(4, controller.signal);
        await started.wait;
        await rejection(reader.readAsync());
        controller.abort();
        expect(await rejection(read)).toBe(controller.signal.reason);
        expect(() => reader.peek()).toThrow();
        finish.release();
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(await reader.readAsync()).toBe(65);
        reader.close();
        expect(stream.canRead).toBe(true);
        stream.close();
    });

    it("synchronous close cancels pending and active writes without reflushing in-flight bytes", async () => {
        const stream = new MemoryStream();
        const started = gate(), finish = gate();
        const written = gate();
        stream.writeAsync = async (bytes, offset, count) => {
            started.release();
            await finish.wait;
            stream.write(bytes, offset, count);
            written.release();
            return count;
        };
        const writer = new StreamWriter(stream, new UTF8Encoding(), 8, true);
        writer.write("abc");
        const flush = rejection(writer.flushAsync());
        await started.wait;
        const queued = rejection(writer.writeAsync("d"));
        writer.close();
        for (const error of await Promise.all([flush, queued]))
            expect((error as Error).name).toBe("AbortError");
        finish.release();
        await written.wait;
        expect(stream.toArray()).toEqual([97, 98, 99]);
        stream.close();
    });
});
