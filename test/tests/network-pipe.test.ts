import { describe, it, expect } from "../runner";
import { NetworkStream, PipeStream, SeekOrigin } from "../../src/index";

class MockWebSocket extends EventTarget {
    readyState: number = 1;
    binaryType: string = "blob";
    sent: Uint8Array[] = [];
    closed = false;

    send(data: any): void {
        this.sent.push(Uint8Array.from(data));
    }

    close(): void {
        if (this.readyState !== 3) {
            this.readyState = 3;
            this.closed = true;
            this.dispatchEvent(new Event("close"));
        }
    }

    emit(data: any): void {
        const event = new Event("message") as any;
        event.data = data;
        this.dispatchEvent(event);
    }
}

describe("NetworkStream 类测试", () => {
    it("应该支持写入、同步读取已缓冲消息与异步等待", async () => {
        const ws = new MockWebSocket();
        const stream = new NetworkStream(ws as unknown as WebSocket);
        expect(stream.canRead).toBe(true);
        expect(stream.canWrite).toBe(true);
        expect(stream.canSeek).toBe(false);

        stream.write(new Uint8Array([1, 2, 3, 4]), 1, 2);
        expect(Array.from(ws.sent[0])).toEqual([2, 3]);
        expect(stream.bytesWritten).toBe(2);

        const buf = new Uint8Array(8);
        expect(stream.read(buf, 0, 8)).toBe(0);

        ws.emit(new Uint8Array([10, 11, 12, 13, 14]).buffer);
        expect(stream.read(buf, 0, 3)).toBe(3);
        expect(Array.from(buf.subarray(0, 3))).toEqual([10, 11, 12]);
        expect(stream.read(buf, 0, 8)).toBe(2);
        expect(Array.from(buf.subarray(0, 2))).toEqual([13, 14]);
        expect(stream.read(buf, 0, 8)).toBe(0);

        const pending = stream.readAsync(buf, 0, 4);
        ws.emit(new Uint8Array([20, 21, 22, 23]).buffer);
        const result = await pending;
        expect(result.length).toBe(4);
        expect(Array.from(result)).toEqual([20, 21, 22, 23]);

        expect(() => stream.length).toThrow();
        expect(() => stream.seek(0, SeekOrigin.begin)).toThrow();
        stream.close();
        expect(ws.closed).toBe(true);
        expect(() => stream.read(buf, 0, 1)).toThrow();
    });

    it("WebSocket 关闭时 readAsync 应该返回空结果", async () => {
        const ws = new MockWebSocket();
        const stream = new NetworkStream(ws as unknown as WebSocket);
        const pending = stream.readAsync(new Uint8Array(4), 0, 4);
        ws.close();
        const result = await pending;
        expect(result.length).toBe(0);
        stream.close();
    });
});

describe("PipeStream 类测试", () => {
    it("createPair 应该创建可双向通信的流对", async () => {
        const [a, b] = PipeStream.createPair();
        const out = new Uint8Array(8);
        const readPromise = b.readAsync(out, 0, 8);
        a.write(new Uint8Array([1, 2, 3, 4]), 0, 4);
        const result = await readPromise;
        expect(result.length).toBe(4);
        expect(Array.from(result)).toEqual([1, 2, 3, 4]);

        const out2 = new Uint8Array(8);
        const readPromise2 = a.readAsync(out2, 0, 8);
        b.write(new Uint8Array([9, 8]), 0, 2);
        const r2 = await readPromise2;
        expect(Array.from(r2)).toEqual([9, 8]);
        expect(a.canSeek).toBe(false);
        expect(() => a.length).toThrow();
        a.close();
        b.close();
        expect(() => a.canRead).toThrow();
    });

    it("应该保留消息边界并支持同步读取缓冲数据", async () => {
        const [a, b] = PipeStream.createPair();
        a.write(new Uint8Array([1, 2, 3, 4, 5]), 0, 5);
        await new Promise(resolve => setTimeout(resolve, 0));
        const buf = new Uint8Array(2);
        expect(b.read(buf, 0, 2)).toBe(2);
        expect(Array.from(buf)).toEqual([1, 2]);
        const rest = await b.readAsync(new Uint8Array(8), 0, 8);
        expect(Array.from(rest)).toEqual([3, 4, 5]);
        a.close();
        b.close();
    });
});
