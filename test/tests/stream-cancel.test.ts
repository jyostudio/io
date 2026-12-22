import { describe, it, expect } from "../runner";
import Stream from "../../src/core/stream";
import BufferedStream from "../../src/core/buffered-stream";

async function promptly<T>(promise: Promise<T>): Promise<T> {
    let timer!: ReturnType<typeof setTimeout>;
    try {
        return await Promise.race([promise, new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error("任务未被及时唤醒。")), 1000);
        })]);
    } finally { clearTimeout(timer); }
}

async function rejected(promise: Promise<unknown>, name?: string): Promise<void> {
    try { await promise; }
    catch (error) {
        if (name) expect((error as Error).name).toBe(name);
        return;
    }
    throw new Error("应当拒绝操作。");
}

function delayed(duplex = false) {
    let send!: (bytes: Uint8Array) => void;
    const chunk = new Promise<Uint8Array>(resolve => { send = resolve; });
    let pulls = 0;
    const stream = Stream.from({
        write: duplex ? () => true : undefined,
        [Symbol.asyncIterator]() { return this; },
        async next() {
            if (++pulls > 1) return { done: true };
            return { done: false, value: await chunk };
        }
    });
    return { stream, send, pulls: () => pulls };
}

class BlockedWriter {
    listeners = new Map<string, Set<(...args: any[]) => void>>();
    on(name: string, fn: (...args: any[]) => void) {
        if (!this.listeners.has(name)) this.listeners.set(name, new Set());
        this.listeners.get(name)!.add(fn);
    }
    off(name: string, fn: (...args: any[]) => void) { this.listeners.get(name)?.delete(fn); }
    emit(name: string, error?: Error) { for (const fn of this.listeners.get(name) ?? []) fn(error); }
    get size() { return [...this.listeners.values()].reduce((sum, set) => sum + set.size, 0); }
    write() { return false; }
    end() { }
    async *[Symbol.asyncIterator]() { yield new Uint8Array([1]); }
}

describe("Stream 取消与资源释放", () => {
    it("next 拒绝与异常块均通知全部等待者并且只归还一次迭代器", async () => {
        for (const badChunk of [true, false]) {
            let returned = 0;
            const stream = Stream.from({
                [Symbol.asyncIterator]() { return this; },
                async next() {
                    if (!badChunk) throw new RangeError("next 失败");
                    return { done: false, value: {} };
                },
                async return() { returned++; throw new Error("不得覆盖读取错误"); }
            });
            const read = () => rejected(stream.readAsync(new Uint8Array(1), 0, 1), badChunk ? "TypeError" : "RangeError");
            await promptly(Promise.all([read(), read()]));
            await read();
            expect(stream.canRead).toBe(false);
            expect(returned).toBe(1);
            stream.close();
            expect(returned).toBe(1);
        }
    });

    it("Web 异常块立即归还 reader 锁，即使取消无法完成", async () => {
        if (typeof ReadableStream === "undefined") return;
        const source = new ReadableStream({
            start(controller) { controller.enqueue({}); },
            cancel() { return new Promise<void>(() => {}); }
        });
        const stream = Stream.from(source);
        await promptly(rejected(stream.readAsync(new Uint8Array(1), 0, 1), "TypeError"));
        expect(source.locked).toBe(false);
        stream.close();
    });

    it("next 以不可字符串化的对象拒绝时也能唤醒等待者", async () => {
        const stream = Stream.from({
            [Symbol.asyncIterator]() { return this; },
            next() { return Promise.reject(Object.create(null)); }
        });
        await promptly(rejected(stream.readAsync(new Uint8Array(1), 0, 1), "Error"));
        expect(stream.canRead).toBe(false);
        stream.close();
    });

    it("挂起的 next 仅执行一次，并发等待到达上限后仍可取消和继续读取", async () => {
        const { stream, pulls, send } = delayed();
        const controllers = Array.from({ length: 1024 }, () => new AbortController());
        const reads = controllers.map(c => rejected(stream.readAsync(new Uint8Array(1), 0, 1, c.signal), "AbortError"));
        await promptly(rejected(stream.readAsync(new Uint8Array(1), 0, 1), "RangeError"));
        for (const c of controllers) c.abort();
        await Promise.all(reads);
        send(new Uint8Array([42]));
        expect((await stream.readAsync(new Uint8Array(1), 0, 1))[0]).toBe(42);
        expect(pulls()).toBe(1);
        stream.close();
    });

    it("异步大块尾部与小视图均脱离原始大缓冲区", async () => {
        for (const small of [true, false]) {
            const { stream, send } = delayed();
            const bytes = new Uint8Array(1024 * 1024);
            bytes[bytes.length - 1] = 42;
            const chunk = small ? bytes.subarray(bytes.length - 2) : bytes;
            send(chunk);
            await stream.readAsync(new Uint8Array(chunk.length - 1), 0, chunk.length - 1);
            bytes.fill(0);
            expect(stream.readByte()).toBe(42);
            stream.close();
        }
    });

    it("Web 双向阻塞写入取消后仍施加背压，迟到完成后再放行", async () => {
        let resume!: () => void;
        let released = false;
        const sent: number[] = [];
        const writer = {
            write(bytes: Uint8Array) {
                sent.push(bytes[0]);
                if (sent.length === 1) return new Promise<void>(resolve => { resume = resolve; });
            },
            releaseLock() { released = true; }
        };
        const stream = Stream.from({ readable: new BlockedWriter(), writable: { getWriter: () => writer } });
        for (let i = 0; i < 64; i++) {
            const c = new AbortController();
            const pending = stream.writeAsync(new Uint8Array([i]), 0, 1, c.signal);
            await Promise.resolve();
            c.abort();
            await promptly(rejected(pending, "AbortError"));
        }
        const next = stream.writeAsync(new Uint8Array([88]), 0, 1);
        expect(sent).toEqual([0]);
        resume();
        expect(await promptly(next)).toBe(1);
        expect(sent).toEqual([0, 88]);
        stream.close();
        expect(released).toBe(true);
    });

    it("Web 双向构造失败及同步关闭归还锁，关闭时拒绝活动与排队写入", async () => {
        if (typeof ReadableStream === "undefined" || typeof WritableStream === "undefined") return;
        const readable = new ReadableStream<Uint8Array>();
        const writable = new WritableStream<Uint8Array>({ write() { return new Promise<void>(() => {}); } });
        const locked = writable.getWriter();
        expect(() => Stream.from({ readable, writable })).toThrow();
        expect(readable.locked).toBe(false);
        locked.releaseLock();
        const source = new ReadableStream<Uint8Array>();
        const stream = Stream.from({ readable: source, writable });
        const write = () => rejected(stream.writeAsync(new Uint8Array([1]), 0, 1));
        const pending = Promise.all([write(), write()]);
        await Promise.resolve();
        stream.close();
        await promptly(pending);
        expect(source.locked).toBe(false);
        expect(writable.locked).toBe(false);
    });

    it("串行流关闭唤醒活动和排队中的非协作任务，迟到读写不影响用户数组", async () => {
        for (const op of ["read", "write", "flush"]) {
            const source = Stream.from("a");
            let finish!: () => void;
            let passed!: Uint8Array;
            const block = (bytes?: Uint8Array) => new Promise<void>(resolve => {
                if (bytes) passed = bytes;
                finish = resolve;
            });
            source.readAsync = source.writeAsync = block;
            source.flushAsync = block;
            const stream = Stream.synchronized(source);
            const buf = new Uint8Array([10]);
            const pending = op === "read" ? stream.readAsync(buf, 0, 1) : op === "write" ? stream.writeAsync(buf, 0, 1) : stream.flushAsync();
            const results = Promise.all([rejected(pending), rejected(stream.flushAsync())]);
            await Promise.resolve();
            if (op === "flush") await stream[Symbol.asyncDispose]();
            else stream.close();
            await promptly(results);
            if (op === "read") passed[0] = 33;
            if (op === "write") { buf[0] = 11; expect(passed[0]).toBe(10); }
            finish();
            await Promise.resolve();
            if (op === "read") expect(buf[0]).toBe(10);
        }
    });

    it("leaveOpen 关闭后撤回预读和直读，后续数据仍可从原流读出", async () => {
        for (const count of [1, 8]) {
            const { stream, send, pulls } = delayed();
            const buffered = new BufferedStream(stream, 4, true);
            const old = new Uint8Array(count);
            const pending = rejected(buffered.readAsync(old, 0, count));
            if (count === 1) buffered.close();
            else await buffered.closeAsync();
            await promptly(pending);
            send(new Uint8Array([42, 43]));
            expect(Array.from(await stream.readAsync(new Uint8Array(2), 0, 2))).toEqual([42, 43]);
            expect(old[0]).toBe(0);
            expect(pulls()).toBe(1);
            stream.close();
        }
    });

    it("忽略取消的迟到预读不能覆盖后续预读缓冲", async () => {
        const stream = Stream.from(new Uint8Array([1, 2, 3]));
        const read = stream.readAsync.bind(stream);
        let finish!: () => void;
        stream.readAsync = target => new Promise(resolve => {
            finish = () => { target.fill(99); resolve(3); };
        });
        const buffered = new BufferedStream(stream, 3, true);
        const controller = new AbortController();
        const pending = buffered.readAsync(new Uint8Array(1), 0, 1, controller.signal);
        controller.abort();
        await promptly(rejected(pending, "AbortError"));
        stream.readAsync = read;
        expect((await buffered.readAsync(new Uint8Array(1), 0, 1))[0]).toBe(1);
        finish();
        expect(buffered.readByte()).toBe(2);
        buffered.close();
        expect(stream.readByte()).toBe(3);
        stream.close();
    });

    for (const duplex of [false, true]) {
        it(`${duplex ? "双向" : "只读"}适配器的组合读取取消后复用一次 next`, async () => {
            const { stream, send, pulls } = delayed(duplex);
            const old = new Uint8Array(2);
            const operations = [
                (signal: AbortSignal) => stream.readAsync(old, 0, 2, signal),
                (signal: AbortSignal) => stream.readAtLeastAsync(old, 0, 2, 1, signal),
                (signal: AbortSignal) => stream.readExactlyAsync(old, 0, 2, signal),
                (signal: AbortSignal) => stream.toAsyncIterable({ signal }).next(),
                (signal: AbortSignal) => stream.copyToAsync(Stream.null, 2, signal),
                (signal: AbortSignal) => stream.pipeTo(Stream.null, { signal })
            ];
            for (const op of operations) {
                const c = new AbortController();
                const read = op(c.signal);
                c.abort();
                await rejected(read, "AbortError");
            }
            const first = stream.readAsync(new Uint8Array(1), 0, 1);
            const second = stream.readAsync(new Uint8Array(1), 0, 1);
            expect(pulls()).toBe(1);
            send(new Uint8Array([7, 8]));
            expect((await first)[0]).toBe(7);
            expect((await second)[0]).toBe(8);
            expect(pulls()).toBe(1);
            expect(Array.from(old)).toEqual([0, 0]);
            stream.close();
        });
    }

    it("预取消不拉取数据，关闭唤醒阻塞中的读取", async () => {
        const { stream, pulls } = delayed();
        const c = new AbortController();
        c.abort();
        await rejected(stream.readAsync(new Uint8Array(1), 0, 1, c.signal), "AbortError");
        expect(pulls()).toBe(0);
        const pending = stream.readAsync(new Uint8Array(1), 0, 1);
        stream.close();
        await rejected(pending);
    });

    it("串行队列取消立即腾出名额，不消耗后续数据", async () => {
        const source = delayed();
        const stream = Stream.synchronized(source.stream, { maxPending: 1 });
        const c = new AbortController();
        const read = (signal?: AbortSignal) => stream.readAsync(new Uint8Array(1), 0, 1, signal);
        const first = read();
        const pending = read(c.signal);
        await rejected(read(), "RangeError");
        c.abort();
        await rejected(pending, "AbortError");
        const last = read();
        source.send(new Uint8Array([1, 2]));
        expect((await first)[0]).toBe(1);
        expect((await last)[0]).toBe(2);
        stream.close();
    });

    it("copyToAsync 取消底层双向写入，移除全部背压监听器", async () => {
        const writer = new BlockedWriter();
        const stream = Stream.from(writer);
        const c = new AbortController();
        const copy = Stream.from("a").copyToAsync(stream, 1, c.signal);
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(writer.size > 0).toBe(true);
        c.abort();
        await rejected(copy, "AbortError");
        expect(writer.size).toBe(0);
        stream.close();
    });

    it("pipeTo 等待 drain/finish 时取消、出错、提前关闭均释放所有监听器", async () => {
        for (const event of ["drain", "finish"]) {
            for (const failure of ["abort", "close", "error"]) {
                const writer = new BlockedWriter();
                const c = new AbortController();
                const copy = Stream.from(event === "drain" ? "a" : "").pipeTo(writer, { signal: c.signal });
                await new Promise(resolve => setTimeout(resolve, 0));
                expect(writer.listeners.get(event)?.size).toBe(1);
                if (failure === "abort") c.abort();
                else writer.emit(failure, new Error("失败"));
                await rejected(copy, failure === "abort" ? "AbortError" : "Error");
                expect(writer.size).toBe(0);
            }
        }
    });

    it("Web 写入、关闭和 abort 卡住时仍释放锁", async () => {
        for (const data of ["a", ""]) {
            const c = new AbortController();
            let released = false;
            const block = () => new Promise<void>(() => {});
            const writer = { write: block, close: block, abort: block, releaseLock() { released = true; } };
            const copy = Stream.from(data).pipeTo({ getWriter: () => writer }, { signal: c.signal });
            await new Promise(resolve => setTimeout(resolve, 0));
            c.abort();
            await rejected(copy, "AbortError");
            expect(released).toBe(true);
        }
    });

    it("迭代器 return 以及目标流异步失败均撤回未完成的读取", async () => {
        const { stream, send, pulls } = delayed();
        const iterator = stream.toAsyncIterable();
        const pending = iterator.next();
        await iterator.return!();
        expect((await pending).done).toBe(true);
        const node = new BlockedWriter();
        const pipe = stream.pipeTo(node);
        node.emit("error", new Error("目标故障"));
        await rejected(pipe, "Error");
        expect(node.size).toBe(0);
        await rejected(stream.pipeTo({ getWriter: () => ({ closed: Promise.reject(new Error("故障")) }) }), "Error");
        send(new Uint8Array([42]));
        expect((await stream.readAsync(new Uint8Array(1), 0, 1))[0]).toBe(42);
        expect(pulls()).toBe(1);
        stream.close();
    });

    it("已启动的非协作读取取消后，迟到的结果不触碰用户缓冲区", async () => {
        const source = Stream.from("a");
        let finish!: () => void;
        source.readAsync = buffer => new Promise(resolve => {
            finish = () => { buffer[0] = 99; resolve(1); };
        });
        const stream = Stream.synchronized(source);
        const old = new Uint8Array(1);
        const c = new AbortController();
        const pending = stream.readAsync(old, 0, 1, c.signal);
        await Promise.resolve();
        c.abort();
        await rejected(pending, "AbortError");
        finish();
        await stream.flushAsync();
        expect(old[0]).toBe(0);
        stream.close();
    });
});
