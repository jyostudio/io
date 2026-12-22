import { describe, it, expect } from "../runner";
import BufferedStream from "../../src/core/buffered-stream";
import FileStream from "../../src/core/file-stream";
import MemoryMappedFile from "../../src/core/memory-mapped-file";
import MemoryStream from "../../src/core/memory-stream";

async function failure(promise: Promise<unknown>): Promise<unknown> {
    try { await promise; } catch (error) { return error; }
    throw new Error("预期操作失败。");
}

describe("映射与文件的生命周期", () => {
    it("映射关闭后存活视图仍共享旧内存，同名新映射独立", () => {
        const name = "file-memory-test";
        const file = MemoryMappedFile.createNew(1024, { name });
        expect(MemoryMappedFile.createOrOpen(name, 4)).toBe(file);
        expect(() => MemoryMappedFile.createNew(4, { name })).toThrow();
        const stream = file.createViewStream(3, 4);
        const view = file.createViewAccessor(3, 4);
        file.close();
        const next = MemoryMappedFile.createOrOpen(name, 4);
        view.writeByte(0, 42);
        expect(stream.readByte()).toBe(42);
        expect(new Uint8Array(next.buffer)[0]).toBe(0);
        view.close();
        expect(() => view.readByte(0)).toThrow();
        stream.writeByte(7);
        expect(new Uint8Array(stream.buffer)[4]).toBe(7);
        stream.close();
        next.close();
    });

    it("快照限制在读取前检查，并复核实际长度", async () => {
        let reads = 0;
        const file = { size: 3, async arrayBuffer() { reads++; return new ArrayBuffer(3); } };
        const options = { maxSnapshotBytes: 2 };
        expect(await failure(FileStream.open(file, options)) instanceof RangeError).toBe(true);
        expect(await failure(FileStream.open({ getFile: () => file }, options)) instanceof RangeError).toBe(true);
        expect(reads).toBe(0);
        file.size = 2;
        expect(await failure(FileStream.open(file, options)) instanceof RangeError).toBe(true);
        expect(reads).toBe(1);
        expect(await failure(FileStream.open(file, { maxSnapshotBytes: -1 })) instanceof RangeError).toBe(true);
        const empty = await FileStream.open(new Blob(), { maxSnapshotBytes: 0 });
        empty.close();
    });

    it("写入和 setLength 不得突破限制，提交异常会回滚", async () => {
        let aborted = 0;
        const error = new Error("write");
        const stream = await FileStream.open({
            getFile: () => new Blob([new Uint8Array([1])]),
            createWritable: () => ({ write() { throw error; }, abort() { aborted++; } })
        }, { access: "readWrite", maxSnapshotBytes: 2 });
        stream.position = 1;
        stream.writeByte(2);
        expect(() => stream.writeByte(3)).toThrow();
        expect(() => stream.setLength(3)).toThrow();
        expect(stream.length).toBe(2);
        expect(await failure(stream.closeAsync())).toBe(error);
        expect(aborted).toBe(1);
        expect(() => stream.length).toThrow();
    });

    it("并发刷新和关闭共用唯一提交任务，并捕获写回期间的新修改", async () => {
        let active = 0, maximum = 0, calls = 0;
        const writes: number[][] = [];
        let release!: () => void;
        let blocked: Promise<void> | null = null;
        const stream = await FileStream.open({
            getFile: () => new Blob(),
            createWritable: () => ({
                async write(data: Uint8Array) {
                    active++; maximum = Math.max(maximum, active); calls++;
                    writes.push(Array.from(data));
                    if (!blocked) blocked = new Promise<void>(resolve => { release = resolve; });
                    if (calls === 1) await blocked;
                    active--;
                },
                async close() { },
                async abort() { }
            })
        }, { access: "readWrite", maxSnapshotBytes: 16 });
        stream.write(new Uint8Array([1, 2]), 0, 2);
        const firstFlush = stream.flushAsync();
        const secondFlush = stream.flushAsync();
        await new Promise(resolve => setTimeout(resolve, 0));
        stream.write(new Uint8Array([3, 4]), 0, 2);
        const closeA = stream.closeAsync();
        const closeB = stream.closeAsync();
        expect(firstFlush).toBe(secondFlush);
        expect(closeA).toBe(closeB);
        release();
        await Promise.all([firstFlush, secondFlush, closeA, closeB]);
        expect(maximum).toBe(1);
        expect(writes).toEqual([[1, 2], [1, 2, 3, 4]]);
        expect(() => stream.writeByte(5)).toThrow();
    });

    it("同步句柄初始化及异步关闭失败均释放句柄", async () => {
        let closed = 0;
        const error = new Error("io");
        const handle = {
            getSize() { return 10; }, read() {}, write() {}, truncate() { throw error; },
            flush() { throw error; }, close() { closed++; }
        };
        expect(await failure(FileStream.open(handle, { mode: "truncate", access: "write" }))).toBe(error);
        expect(closed).toBe(1);
        const stream = await FileStream.open(handle, { maxSnapshotBytes: 1 });
        expect(await failure(stream.closeAsync())).toBe(error);
        expect(closed).toBe(2);
    });

    it("缓冲读取透传取消，预取消不会消费预读数据或写入", async () => {
        const memory = new MemoryStream(new Uint8Array([1, 2, 3]));
        const stream = new BufferedStream(memory, 3, true);
        const controller = new AbortController();
        const output = new Uint8Array(1);
        const read = memory.readAsync.bind(memory);
        let forwarded: AbortSignal | undefined;
        memory.readAsync = (buffer, offset, count, signal) => {
            forwarded = signal;
            expect(signal?.aborted).toBe(false);
            return read(buffer, offset, count);
        };
        await stream.readAsync(output, 0, 1, controller.signal);
        expect(forwarded?.aborted).toBe(false);
        controller.abort();
        expect(await failure(stream.readAsync(output, 0, 1, controller.signal))).toBe(controller.signal.reason);
        expect(await failure(stream.writeAsync(output, 0, 1, controller.signal))).toBe(controller.signal.reason);
        expect(stream.readByte()).toBe(2);
        await stream.closeAsync();
        expect(memory.position).toBe(2);
        memory.close();
    });

    it("缓冲异步刷新被取消后保留未提交数据", async () => {
        const memory = new MemoryStream();
        const stream = new BufferedStream(memory, 4, true);
        await stream.writeAsync(new Uint8Array([3, 4]), 0, 2);
        const controller = new AbortController();
        const write = memory.writeAsync.bind(memory);
        memory.writeAsync = (buffer, offset, count, signal) => {
            if (!signal) return write(buffer, offset, count);
            return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
        };
        const pending = stream.flushAsync(controller.signal);
        controller.abort();
        expect(await failure(pending)).toBe(controller.signal.reason);
        expect(memory.length).toBe(0);
        await stream.closeAsync();
        expect(memory.toArray()).toEqual([3, 4]);
        memory.close();
    });
});
