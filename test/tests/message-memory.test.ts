import { describe, it, expect } from "../runner";
import { NetworkStream, PipeStream } from "../../src/index";

/** 模拟 WebSocket，记录发送、缓冲量与监听器数量。 */
class TrackedSocket extends EventTarget {
    readyState = 1;
    binaryType = "blob";
    bufferedAmount = 0;
    sent: Uint8Array[] = [];
    listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();

    /** 记录监听器并委托给 EventTarget。 */
    override addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions): void {
        if (listener) {
            const set = this.listeners.get(type) ?? new Set();
            set.add(listener);
            this.listeners.set(type, set);
        }
        super.addEventListener(type, listener, options);
    }

    /** 移除监听器并更新计数。 */
    override removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions): void {
        if (listener) this.listeners.get(type)?.delete(listener);
        super.removeEventListener(type, listener, options);
    }

    /** 模拟底层发送接口。 */
    send(data: Uint8Array): void {
        this.sent.push(Uint8Array.from(data));
    }

    /** 模拟管道端点消息发送接口。 */
    postMessage(_data: unknown): void {
        // 测试只验证构造与关闭路径，不参与实际消息传递。
    }

    /** 模拟连接关闭。 */
    close(): void {
        if (this.readyState === 3) return;
        this.readyState = 3;
        this.dispatchEvent(new Event("close"));
    }

    /** 模拟收到一条消息。 */
    emit(data: ArrayBuffer | Uint8Array | Blob): void {
        const event = new Event("message") as Event & { data: unknown };
        event.data = data;
        this.dispatchEvent(event);
    }
}

describe("消息流内存与取消回归", () => {
    it("NetworkStream 排空后释放缓冲计数并移除全部监听器", () => {
        const socket = new TrackedSocket();
        const unit = new Uint8Array(1024 * 1024);
        const stream = new NetworkStream(socket as unknown as WebSocket, {
            maxBufferSize: 32 * unit.length,
            highWaterMark: 16 * unit.length,
            lowWaterMark: 4 * unit.length
        });
        for (let i = 0; i < 16; i++) socket.emit(unit.buffer.slice(0));
        expect(stream.bufferedBytes).toBeGreaterThan(0);
        const target = new Uint8Array(1024 * 1024);
        while (stream.bufferedBytes > 0) stream.read(target, 0, target.length);
        expect(stream.bufferedBytes).toBe(0);
        stream.close();
        expect(socket.listeners.get("message")?.size ?? 0).toBe(0);
        expect(socket.listeners.get("close")?.size ?? 0).toBe(0);
        expect(socket.listeners.get("error")?.size ?? 0).toBe(0);
    });

    it("NetworkStream 对超限接收拒绝而不是无限增长", () => {
        const socket = new TrackedSocket();
        const stream = new NetworkStream(socket as unknown as WebSocket, { maxBufferSize: 1024, highWaterMark: 512, lowWaterMark: 128 });
        socket.emit(new Uint8Array(2048));
        let failed = false;
        try { stream.read(new Uint8Array(16), 0, 16); } catch { failed = true; }
        expect(failed).toBe(true);
        expect(stream.bufferedBytes).toBe(0);
        stream.close();
    });

    it("取消读取不会 consume 后续数据且等待者归零", async () => {
        const socket = new TrackedSocket();
        const stream = new NetworkStream(socket as unknown as WebSocket);
        const controller = new AbortController();
        const pending = stream.readAsync(new Uint8Array(4), 0, 4, controller.signal);
        expect(stream.pendingReads).toBe(1);
        controller.abort();
        let aborted = false;
        try { await pending; } catch (error) { aborted = (error as Error).name === "AbortError"; }
        expect(aborted).toBe(true);
        expect(stream.pendingReads).toBe(0);
        socket.emit(Uint8Array.of(7, 8, 9, 10));
        const buf = new Uint8Array(4);
        expect(stream.read(buf, 0, 4)).toBe(4);
        expect(Array.from(buf)).toEqual([7, 8, 9, 10]);
        stream.close();
    });

    it("NetworkStream 发送背压可由 bufferedAmount 恢复", async () => {
        const socket = new TrackedSocket();
        const stream = new NetworkStream(socket as unknown as WebSocket, { highWaterMark: 4, lowWaterMark: 2, maxBufferSize: 64 });
        socket.bufferedAmount = 4;
        let resolved = false;
        const pending = stream.writeAsync(new Uint8Array(4), 0, 4).then(() => { resolved = true; });
        await new Promise(resolve => setTimeout(resolve, 20));
        expect(resolved).toBe(false);
        expect(stream.pendingWrites).toBe(1);
        socket.bufferedAmount = 0;
        await pending;
        expect(resolved).toBe(true);
        stream.close();
    });

    it("PipeStream 累计超过上限时关闭端点，不能残留 messageerror 等监听器", () => {
        const endpoint = new TrackedSocket();
        const stream = new PipeStream(endpoint, { maxBufferSize: 512 });
        endpoint.emit(new Uint8Array(512));
        expect(stream.bufferedBytes).toBe(512);
        endpoint.emit(Uint8Array.of(1));
        expect(stream.bufferedBytes).toBe(0);
        expect(() => stream.readByte()).toThrow();
        expect(endpoint.readyState).toBe(3);
        for (const set of endpoint.listeners.values()) expect(set.size).toBe(0);
        stream.close();
    });

    it("Blob 预留字节计入容量，远端关闭时排空有序数据，本地释放丢弃迟到转换", async () => {
        const endpoint = new TrackedSocket();
        const stream = new PipeStream(endpoint, { maxBufferSize: 8, segmentSize: 2 });
        endpoint.emit(new Blob([Uint8Array.of(1, 2, 3)]));
        endpoint.emit(Uint8Array.of(4, 5));
        expect(stream.bufferedBytes).toBe(5);
        endpoint.close();
        const out = new Uint8Array(5);
        await stream.readExactlyAsync(out);
        expect(Array.from(out)).toEqual([1, 2, 3, 4, 5]);
        expect((await stream.readAsync(out, 0, 5)).length).toBe(0);
        stream.close();
        const raw = new TrackedSocket();
        const local = new PipeStream(raw);
        raw.emit(new Blob([out]));
        local.close();
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(local.bufferedBytes).toBe(0);
    });

    it("排队写入按任务数和字节双重限流，取消立即归还配额，关闭唤醒全部等待者", async () => {
        const socket = new TrackedSocket();
        const s = new NetworkStream(socket as unknown as WebSocket, {
            maxPendingWrites: 2, maxBufferSize: 8, highWaterMark: 4, lowWaterMark: 1
        });
        socket.bufferedAmount = 4;
        const bytes = new Uint8Array(8);
        const ctl = new AbortController();
        const first = s.writeAsync(bytes, 0, 7, ctl.signal);
        const rejected = (p: Promise<unknown>) => p.then(() => false, () => true);
        expect(await rejected(s.writeAsync(bytes, 0, 2))).toBe(true);
        const second = s.writeAsync(bytes, 0, 1);
        expect(await rejected(s.writeAsync(bytes, 0, 1))).toBe(true);
        expect(() => s.write(bytes, 0, 1)).toThrow();
        ctl.abort();
        expect(s.pendingWrites).toBe(1);
        expect(s.bufferedWriteBytes).toBe(5);
        const third = s.writeAsync(bytes, 0, 7);
        const pending = s.readAsync(bytes, 0, 1);
        socket.close();
        expect(s.pendingWrites).toBe(0);
        expect(s.bufferedWriteBytes).toBe(0);
        expect(await Promise.all([first, second, third].map(rejected))).toEqual([true, true, true]);
        expect((await pending).length).toBe(0);
        expect(socket.sent.length).toBe(0);
        s.close();
    });

    it("WebSocket 背压等待超时不会在恢复后补发旧消息", async () => {
        const socket = new TrackedSocket();
        const stream = new NetworkStream(socket as unknown as WebSocket, { highWaterMark: 1 });
        socket.bufferedAmount = 1;
        stream.writeTimeout = 5;
        const fail = await stream.writeAsync(Uint8Array.of(7), 0, 1).then(() => false, () => true);
        expect(fail).toBe(true);
        expect(stream.pendingWrites).toBe(0);
        socket.bufferedAmount = 0;
        await stream.writeAsync(Uint8Array.of(8), 0, 1);
        expect(socket.sent.map(data => data[0])).toEqual([8]);
        stream.close();
    });
});
