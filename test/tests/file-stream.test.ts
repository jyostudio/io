import { describe, it, expect } from "../runner";
import { FileStream, FileMode, FileAccess, SeekOrigin } from "../../src/index";

function createMockHandle(initial: Uint8Array) {
    let bytes: Uint8Array = Uint8Array.from(initial);
    return {
        get bytes(): Uint8Array { return bytes; },
        async getFile(): Promise<File> {
            return new File([bytes as any], "mock.bin");
        },
        async createWritable() {
            let pending: Uint8Array | null = null;
            return {
                async write(data: any) {
                    pending = data instanceof Uint8Array ? Uint8Array.from(data) : new Uint8Array(data);
                },
                async close() {
                    if (pending) bytes = pending;
                },
                async abort() {
                    pending = null;
                }
            };
        }
    };
}

describe("FileStream 类测试", () => {
    it("File/Blob 应该可只读打开并支持随机读取", async () => {
        const bytes = new Uint8Array([10, 20, 30, 40, 50]);
        const fs = await FileStream.open(new File([bytes], "read.bin"));
        expect(fs.canRead).toBe(true);
        expect(fs.canSeek).toBe(true);
        expect(fs.canWrite).toBe(false);
        expect(fs.length).toBe(5);
        expect(fs.position).toBe(0);

        const buf = new Uint8Array(3);
        expect(fs.read(buf, 0, 3)).toBe(3);
        expect(Array.from(buf)).toEqual([10, 20, 30]);
        expect(fs.seek(1, SeekOrigin.begin)).toBe(1);
        expect(fs.read(buf, 0, 2)).toBe(2);
        expect(Array.from(buf.subarray(0, 2))).toEqual([20, 30]);
        expect(() => fs.write(new Uint8Array([1]), 0, 1)).toThrow();

        fs.close();
        expect(() => fs.canRead).toThrow();
    });

    it("File/Blob 不应该允许写入访问", async () => {
        let failed = false;
        try {
            await FileStream.open(new File([new Uint8Array([1])], "ro.bin"), { access: FileAccess.readWrite });
        } catch {
            failed = true;
        }
        expect(failed).toBe(true);
    });

    it("FileSystemFileHandle 应该支持读写并在 flushAsync 后提交", async () => {
        const handle = createMockHandle(new Uint8Array([1, 2, 3]));
        const fs = await FileStream.open(handle as unknown as FileSystemFileHandle, { access: FileAccess.readWrite });
        expect(fs.canWrite).toBe(true);
        expect(fs.length).toBe(3);

        fs.seek(0, SeekOrigin.end);
        fs.write(new Uint8Array([4, 5]), 0, 2);
        expect(fs.length).toBe(5);
        expect(Array.from(handle.bytes)).toEqual([1, 2, 3]);

        let flushThrew = false;
        try {
            fs.flush();
        } catch {
            flushThrew = true;
        }
        expect(flushThrew).toBe(true);

        await fs.flushAsync();
        expect(Array.from(handle.bytes)).toEqual([1, 2, 3, 4, 5]);

        fs.setLength(2);
        await fs.closeAsync();
        expect(Array.from(handle.bytes)).toEqual([1, 2]);
        expect(() => fs.canRead).toThrow();
    });

    it("FileSystemFileHandle 应该支持只读模式与 createNew/create 校验", async () => {
        const handle = createMockHandle(new Uint8Array([7, 8]));
        const ro = await FileStream.open(handle as unknown as FileSystemFileHandle);
        expect(ro.canRead).toBe(true);
        expect(ro.canWrite).toBe(false);
        expect(() => ro.write(new Uint8Array([1]), 0, 1)).toThrow();
        ro.close();

        let failed = false;
        try {
            await FileStream.open(handle as unknown as FileSystemFileHandle, { mode: FileMode.createNew, access: FileAccess.readWrite });
        } catch {
            failed = true;
        }
        expect(failed).toBe(true);

        const created = await FileStream.open(handle as unknown as FileSystemFileHandle, { mode: FileMode.create, access: FileAccess.readWrite });
        expect(created.length).toBe(0);
        created.write(new Uint8Array([9]), 0, 1);
        await created.closeAsync();
        expect(Array.from(handle.bytes)).toEqual([9]);
    });

    it("浏览器环境不支持 Node.js 路径构造", () => {
        expect(() => new FileStream("/tmp/file.bin")).toThrow();
    });
});
