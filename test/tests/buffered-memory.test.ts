import { describe, it, expect } from "../runner";
import { BufferedStream, MemoryMappedFile, MemoryStream, SeekOrigin, UnmanagedMemoryStream } from "../../src/index";

describe("BufferedStream 类测试", () => {
    it("应该缓冲写入并在刷新后写入底层流", () => {
        const target = new MemoryStream();
        const buffered = new BufferedStream(target, 4, true);
        buffered.write(new Uint8Array([1, 2]), 0, 2);
        buffered.write(new Uint8Array([3, 4]), 0, 2);
        expect(target.length).toBe(0);
        expect(buffered.position).toBe(4);
        expect(buffered.length).toBe(4);

        buffered.write(new Uint8Array([5, 6]), 0, 2);
        expect(target.length).toBe(4);
        expect(buffered.position).toBe(6);
        buffered.flush();
        expect(target.length).toBe(6);
        expect(target.toArray()).toEqual([1, 2, 3, 4, 5, 6]);
        buffered.close();
        expect(target.canRead).toBe(true);
    });

    it("应该支持读取缓冲、回退未读数据并切换写入", () => {
        const target = new MemoryStream();
        target.write(new Uint8Array([1, 2, 3, 4, 5, 6]), 0, 6);
        target.position = 0;

        const buffered = new BufferedStream(target, 4, true);
        const first = new Uint8Array(2);
        expect(buffered.read(first, 0, 2)).toBe(2);
        expect(Array.from(first)).toEqual([1, 2]);
        expect(buffered.position).toBe(2);

        buffered.write(new Uint8Array([9]), 0, 1);
        buffered.flush();
        expect(target.toArray()).toEqual([1, 2, 9, 4, 5, 6]);
        expect(buffered.position).toBe(3);

        buffered.seek(0, SeekOrigin.begin);
        const all = new Uint8Array(6);
        expect(buffered.read(all, 0, 6)).toBe(6);
        expect(Array.from(all)).toEqual([1, 2, 9, 4, 5, 6]);
        buffered.setLength(3);
        expect(buffered.length).toBe(3);
        buffered.close();
    });
});

describe("UnmanagedMemoryStream 类测试", () => {
    it("应该直接映射 ArrayBuffer 并共享内存", () => {
        const buffer = new ArrayBuffer(16);
        const stream = new UnmanagedMemoryStream(buffer, 4, 8, true);
        expect(stream.capacity).toBe(12);
        expect(stream.length).toBe(8);
        expect(stream.pointer).toBe(4);
        expect(stream.positionPointer).toBe(4);
        expect(stream.canSeek).toBe(true);
        expect(stream.canWrite).toBe(true);

        stream.write(new Uint8Array([1, 2, 3]), 0, 3);
        expect(stream.position).toBe(3);
        expect(stream.positionPointer).toBe(7);
        expect(Array.from(new Uint8Array(buffer))).toEqual([0, 0, 0, 0, 1, 2, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

        stream.seek(0, SeekOrigin.begin);
        const out = new Uint8Array(3);
        expect(stream.read(out, 0, 3)).toBe(3);
        expect(Array.from(out)).toEqual([1, 2, 3]);

        stream.position = 8;
        stream.write(new Uint8Array([7, 8]), 0, 2);
        expect(stream.length).toBe(10);
        expect(stream.position).toBe(10);
        expect(() => stream.setLength(2)).toThrow();
        expect(() => stream.seek(3, SeekOrigin.end)).toThrow();

        stream.close();
        expect(() => stream.canRead).toThrow();
    });

    it("应该支持 Uint8Array 视图与只读模式", () => {
        const array = new Uint8Array(12);
        array.set([5, 6, 7, 8, 9], 3);
        const stream = new UnmanagedMemoryStream(array, false);
        expect(stream.pointer).toBe(0);
        expect(stream.length).toBe(12);
        const out = new Uint8Array(3);
        stream.position = 3;
        expect(stream.read(out, 0, 3)).toBe(3);
        expect(Array.from(out)).toEqual([5, 6, 7]);
        expect(() => stream.write(new Uint8Array([1]), 0, 1)).toThrow();

        const sub = stream.buffer;
        expect(sub instanceof ArrayBuffer).toBe(true);
        stream.close();
    });
});

describe("MemoryMappedFile 类测试", () => {
    it("多个视图应该共享同一底层内存", () => {
        const map = MemoryMappedFile.createNew(16);
        expect(map.capacity).toBe(16);
        expect(map.writable).toBe(true);
        const view1 = map.createViewStream();
        const view2 = map.createViewStream(4, 4, false);
        expect(view2.capacity).toBe(4);
        view1.seek(4, SeekOrigin.begin);
        view1.write(new Uint8Array([7, 8, 9, 10]), 0, 4);
        view2.seek(0, SeekOrigin.begin);
        const out = new Uint8Array(4);
        expect(view2.read(out, 0, 4)).toBe(4);
        expect(Array.from(out)).toEqual([7, 8, 9, 10]);
        expect(() => view2.write(new Uint8Array([1]), 0, 1)).toThrow();

        view1.close();
        view2.close();
        map.close();
        expect(() => map.createViewStream()).toThrow();
    });

    it("createViewAccessor 应该支持带偏移的类型化读写", () => {
        const map = MemoryMappedFile.createNew(24);
        const accessor = map.createViewAccessor(4, 16);
        accessor.writeInt32(0, 0x12345678);
        accessor.writeDouble(4, Math.PI);
        expect(accessor.readInt32(0)).toBe(0x12345678);
        expect(accessor.readDouble(4)).toBe(Math.PI);
        accessor.writeBytes(12, new Uint8Array([1, 2, 3]), 0, 3);
        expect(Array.from(new Uint8Array(map.buffer).subarray(16, 19))).toEqual([1, 2, 3]);
        const ro = map.createViewAccessor(0, 4, false);
        expect(() => ro.writeByte(0, 1)).toThrow();
        accessor.close();
        ro.close();
        map.close();
    });

    it("应该支持 createFromBuffer 与命名映射", () => {
        const buffer = new ArrayBuffer(8);
        const map = MemoryMappedFile.createFromBuffer(buffer);
        const view = map.createViewStream();
        view.write(new Uint8Array([1, 2, 3]), 0, 3);
        expect(Array.from(new Uint8Array(buffer).subarray(0, 3))).toEqual([1, 2, 3]);

        const named = MemoryMappedFile.createOrOpen("test-map", 8);
        expect(MemoryMappedFile.createOrOpen("test-map", 8)).toBe(named);
        let failed = false;
        try {
            MemoryMappedFile.createNew(8, { name: "test-map" });
        } catch {
            failed = true;
        }
        expect(failed).toBe(true);
        named.close();
        const reopened = MemoryMappedFile.createOrOpen("test-map", 8);
        expect(reopened === named).toBe(false);
        reopened.close();
        map.close();
    });
});
