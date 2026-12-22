import { describe, it, expect } from "../runner";
import { FileAccess, FileMode, FileStream, MemoryStream, PipeStream, SeekOrigin, Stream } from "../../src/index";

describe("Stream 异步与适配 API 测试", () => {
    it("copyToAsync / flushAsync / readExactly / readAtLeast 应该工作", async () => {
        const source = new MemoryStream();
        source.write(new Uint8Array([1, 2, 3, 4, 5, 6]), 0, 6);
        source.position = 0;
        const target = new MemoryStream();
        await source.copyToAsync(target);
        expect(Array.from(target.toArray())).toEqual([1, 2, 3, 4, 5, 6]);
        await target.flushAsync();

        source.position = 0;
        const exact = new Uint8Array(4);
        source.readExactly(exact);
        expect(Array.from(exact)).toEqual([1, 2, 3, 4]);
        expect(source.position).toBe(4);

        const rest = new Uint8Array(4);
        expect(source.readAtLeast(rest, 0, 4, 2)).toBe(2);
        expect(Array.from(rest.subarray(0, 2))).toEqual([5, 6]);

        source.position = 0;
        const exactAsync = new Uint8Array(3);
        await source.readExactlyAsync(exactAsync);
        expect(Array.from(exactAsync)).toEqual([1, 2, 3]);
        const rest2 = new Uint8Array(4);
        expect(await source.readAtLeastAsync(rest2, 0, 4, 2)).toBe(3);
        expect(Array.from(rest2.subarray(0, 3))).toEqual([4, 5, 6]);

        let threw = false;
        try {
            source.readExactly(new Uint8Array(1));
        } catch {
            threw = true;
        }
        expect(threw).toBe(true);
    });

    it("Stream.from 应该支持内存数据、异步迭代器与 toAsyncIterable", async () => {
        const memory = Stream.from(new Uint8Array([10, 20, 30]));
        expect(memory.canRead).toBe(true);
        expect(memory.canSeek).toBe(true);
        expect(memory.length).toBe(3);
        const buf = new Uint8Array(2);
        expect(memory.read(buf, 0, 2)).toBe(2);
        expect(Array.from(buf)).toEqual([10, 20]);
        memory.seek(0, SeekOrigin.begin);
        const all = new Uint8Array(3);
        memory.readExactly(all);
        expect(Array.from(all)).toEqual([10, 20, 30]);

        async function* generator() {
            yield new Uint8Array([1, 2]);
            yield "abc";
            yield new Uint8Array([9]).buffer;
        }
        const stream = Stream.from(generator());
        expect(stream.canSeek).toBe(false);
        const out = new Uint8Array(10);
        let total = 0;
        for await (const chunk of stream.toAsyncIterable({ bufferSize: 3 })) {
            out.set(chunk, total);
            total += chunk.length;
        }
        expect(Array.from(out.subarray(0, total))).toEqual([1, 2, 97, 98, 99, 9]);

        const repeat = Stream.from((async function* () { yield new Uint8Array([7, 8, 9]); })());
        const got = await repeat.readAsync(new Uint8Array(2), 0, 2);
        expect(Array.from(got)).toEqual([7, 8]);
        const got2 = await repeat.readAsync(new Uint8Array(4), 0, 4);
        expect(Array.from(got2)).toEqual([9]);
        const got3 = await repeat.readAsync(new Uint8Array(4), 0, 4);
        expect(got3.length).toBe(0);
    });

    it("Web ReadableStream / WritableStream 应该可通过统一 API 自动适配", async () => {
        if (typeof ReadableStream === "undefined" || typeof WritableStream === "undefined") return;
        const readable = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(new Uint8Array([1, 2, 3]));
                controller.enqueue(new Uint8Array([4, 5]));
                controller.close();
            }
        });
        const stream = Stream.from(readable);
        const chunks: number[] = [];
        for await (const chunk of stream.toAsyncIterable()) {
            chunks.push(...Array.from(chunk));
        }
        expect(chunks).toEqual([1, 2, 3, 4, 5]);

        const collected: Uint8Array[] = [];
        const writable = new WritableStream<Uint8Array>({
            write(chunk) { collected.push(Uint8Array.from(chunk)); }
        });
        const source = new MemoryStream();
        source.write(new Uint8Array([9, 8, 7]), 0, 3);
        source.position = 0;
        await source.pipeTo(writable);
        const flat = collected.flatMap(c => Array.from(c));
        expect(flat).toEqual([9, 8, 7]);
    });

    it("应该支持 AbortSignal 取消与 Symbol.asyncDispose", async () => {
        const stream = Stream.from((async function* () {
            yield new Uint8Array([1]);
            await new Promise(resolve => setTimeout(resolve, 1000));
            yield new Uint8Array([2]);
        })());
        const controller = new AbortController();
        const read = stream.readAsync(new Uint8Array(4), 0, 4, controller.signal);
        controller.abort();
        let name = "";
        try {
            await read;
        } catch (error: any) {
            name = error?.name ?? "";
        }
        expect(name).toBe("AbortError");

        let disposed = false;
        class AsyncDisposableStream extends Stream {
            constructor() { super(); }
            canRead = true;
            canWrite = false;
            canSeek = false;
            get length(): number { throw new Error("no"); }
            get position(): number { throw new Error("no"); }
            set position(value: number) { }
            read() { return 0; }
            write() { }
            flush() { }
            seek() { return 0; }
            setLength() { }
            async closeAsync() { disposed = true; }
        }
        const instance = new AsyncDisposableStream();
        await (instance as any)[Symbol.asyncDispose]();
        expect(disposed).toBe(true);
    });

    it("Stream.synchronized 应该串行化异步操作并支持 TransformStream 双向适配", async () => {
        class DelayedStream extends Stream {
            #value = new Uint8Array([1, 2, 3]);
            #pos = 0;
            #active = 0;
            maxActive = 0;
            constructor() { super(); }
            get canRead() { return true; }
            get canWrite() { return false; }
            get canSeek() { return true; }
            get length() { return this.#value.length; }
            get position() { return this.#pos; }
            set position(v: number) { this.#pos = v; }
            read(buffer: Uint8Array, offset: number, count: number) {
                const n = Math.min(count, this.#value.length - this.#pos);
                buffer.set(this.#value.subarray(this.#pos, this.#pos + n), offset);
                this.#pos += n;
                return n;
            }
            async readAsync(buffer: Uint8Array, offset: number, count: number) {
                this.#active++;
                this.maxActive = Math.max(this.maxActive, this.#active);
                await new Promise(resolve => setTimeout(resolve, 5));
                const n = this.read(buffer, offset, count);
                this.#active--;
                return buffer.slice(offset, offset + n);
            }
            write() { }
            async writeAsync() { return 0; }
            flush() { }
            seek(offset: number) { this.#pos = offset; return offset; }
            setLength() { }
        }
        const inner = new DelayedStream();
        const locked = Stream.synchronized(inner);
        await Promise.all([
            locked.readAsync(new Uint8Array(1), 0, 1),
            locked.readAsync(new Uint8Array(1), 0, 1),
            locked.readAsync(new Uint8Array(1), 0, 1)
        ]);
        expect(inner.maxActive).toBe(1);

        if (typeof TransformStream !== "undefined") {
            const transform = new TransformStream();
            const duplex = Stream.from(transform);
            const buf = new Uint8Array(4);
            const pendingRead = duplex.readAsync(buf, 0, 3);
            await duplex.writeAsync(new Uint8Array([9, 8, 7]), 0, 3);
            const got = await pendingRead;
            expect(Array.from(got)).toEqual([9, 8, 7]);
            await (duplex as any).closeAsync();
        }
    });

    it("FileStream.open 应该统一支持 OPFS 同步访问句柄", async () => {
        let bytes = new Uint8Array([1, 2, 3]);
        let closed = false;
        let flushed = 0;
        const handle = {
            getSize() { return bytes.length; },
            read(buffer: Uint8Array, options?: { at?: number }) {
                const at = options?.at ?? 0;
                const n = Math.min(buffer.length, bytes.length - at);
                if (n <= 0) return 0;
                buffer.set(bytes.subarray(at, at + n));
                return n;
            },
            write(buffer: Uint8Array, options?: { at?: number }) {
                const at = options?.at ?? 0;
                if (at + buffer.length > bytes.length) {
                    const next = new Uint8Array(Math.max(bytes.length, at + buffer.length));
                    next.set(bytes, 0);
                    bytes = next;
                }
                bytes.set(buffer, at);
                return buffer.length;
            },
            truncate(size: number) {
                if (size < bytes.length) bytes = bytes.slice(0, size);
                else if (size > bytes.length) {
                    const next = new Uint8Array(size);
                    next.set(bytes, 0);
                    bytes = next;
                }
            },
            flush() { flushed++; },
            close() { closed = true; }
        };
        const stream = await FileStream.open(handle, { access: FileAccess.readWrite });
        expect(stream.length).toBe(3);
        stream.seek(0, SeekOrigin.end);
        stream.write(new Uint8Array([4, 5]), 0, 2);
        stream.setLength(1);
        await stream.flushAsync();
        expect(Array.from(bytes)).toEqual([1]);
        expect(flushed).toBeGreaterThan(0);
        await stream.closeAsync();
        expect(closed).toBe(true);
    });
});

describe("PipeStream EOF、取消与背压测试", () => {
    it("对端关闭后 readAsync 应该返回 EOF", async () => {
        const [a, b] = PipeStream.createPair();
        a.write(new Uint8Array([1, 2]), 0, 2);
        a.close();
        const buf = new Uint8Array(8);
        const first = await b.readAsync(buf, 0, 8);
        expect(Array.from(first)).toEqual([1, 2]);
        const eof = await b.readAsync(buf, 0, 8);
        expect(eof.length).toBe(0);
        b.close();
    });

    it("readAsync 应该支持 AbortSignal 取消", async () => {
        const [a, b] = PipeStream.createPair();
        const controller = new AbortController();
        const pending = b.readAsync(new Uint8Array(4), 0, 4, controller.signal);
        controller.abort();
        let name = "";
        try { await pending; } catch (error: any) { name = error?.name ?? ""; }
        expect(name).toBe("AbortError");
        a.close();
        b.close();
    });

    it("应该支持读写超时与 transferBuffer", async () => {
        const [a, b] = PipeStream.createPair({ transferBuffer: true });
        b.readTimeout = 20;
        let timedOut = false;
        try { await b.readAsync(new Uint8Array(4), 0, 4); } catch { timedOut = true; }
        expect(timedOut).toBe(true);
        a.write(new Uint8Array([1, 2, 3]), 0, 3);
        const got = await b.readAsync(new Uint8Array(4), 0, 4);
        expect(Array.from(got)).toEqual([1, 2, 3]);
        a.close();
        b.close();

        const [x, y] = PipeStream.createPair({ highWaterMark: 1 });
        x.writeTimeout = 20;
        await x.writeAsync(new Uint8Array([1, 2]), 0, 2);
        let writeTimedOut = false;
        try { await x.writeAsync(new Uint8Array([3]), 0, 1); } catch { writeTimedOut = true; }
        expect(writeTimedOut).toBe(true);
        x.close();
        y.close();
    });

    it("highWaterMark 应该让 writeAsync 等待对端读取确认", async () => {
        const [a, b] = PipeStream.createPair({ highWaterMark: 4 });
        await a.writeAsync(new Uint8Array([1, 2, 3, 4, 5]), 0, 5);
        let resolved = false;
        const pending = a.writeAsync(new Uint8Array([6]), 0, 1).then(() => { resolved = true; });
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(resolved).toBe(false);
        const buf = new Uint8Array(8);
        const got = await b.readAsync(buf, 0, 8);
        expect(Array.from(got)).toEqual([1, 2, 3, 4, 5]);
        await pending;
        expect(resolved).toBe(true);
        a.close();
        b.close();
    });
});
