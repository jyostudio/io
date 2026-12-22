import { describe, it, expect } from "../runner";
import MemoryStream from "../../src/core/memory-stream";
import SeekOrigin from "../../src/core/seek-origin";
import Stream from "../../src/core/stream";
import { SplitVolumeOutput } from "../../src/compression/split-output";
import ZipArchive, { ZipArchiveMode } from "../../src/compression/zip-archive";

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
    let length = 0;
    for (const chunk of chunks) length += chunk.length;
    const output = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
        output.set(chunk, offset);
        offset += chunk.length;
    }
    return output;
}

function bytesEqual(actual: Uint8Array, expected: Uint8Array): void {
    expect(actual.length).toBe(expected.length);
    for (let i = 0; i < actual.length; i++) {
        if (actual[i] !== expected[i]) {
            throw new Error(`字节不匹配，索引 ${i}: ${actual[i]} !== ${expected[i]}`);
        }
    }
}

function streamBytes(stream: MemoryStream): Uint8Array {
    return Uint8Array.from(stream.toArray());
}

function makeMemory(initial: Uint8Array = new Uint8Array(0)): MemoryStream {
    if (initial.length === 0) return new MemoryStream();
    const stream = new MemoryStream();
    stream.write(initial, 0, initial.length);
    stream.position = 0;
    return stream;
}

class NonSeekSink extends Stream {
    public chunks: Uint8Array[] = [];
    #length = 0;
    #closed = false;

    public constructor() {
        super();
    }

    public get bytes(): Uint8Array { return concatBytes(...this.chunks); }
    public override get canRead(): boolean { return false; }
    public override get canWrite(): boolean { return !this.#closed; }
    public override get canSeek(): boolean { return false; }
    public override get length(): number { return this.#length; }
    public override get position(): number { return this.#length; }
    public override set position(_value: number) { throw new EvalError("不可定位流不支持设置位置。"); }

    public override read(_buffer: Uint8Array, _offset: number, _count: number): number {
        throw new EvalError("只写流不支持读取。");
    }

    public override write(buffer: Uint8Array, offset: number, count: number): void {
        if (this.#closed) throw new Error("流已关闭。");
        if (count === 0) return;
        this.chunks.push(buffer.slice(offset, offset + count));
        this.#length += count;
    }

    public override flush(): void { /* noop */ }
    public override seek(_offset: number, _origin: SeekOrigin): number { throw new EvalError("不可定位流不支持查找。"); }
    public override setLength(_value: number): void { throw new EvalError("不可定位流不支持设置长度。"); }
    public override [Symbol.dispose](): void { this.#closed = true; }
}

class CountingStream extends Stream {
    #inner: MemoryStream;
    public reads = 0;
    public bytesRead = 0;
    public maxRead = 0;
    public writes = 0;

    public constructor(initial: Uint8Array = new Uint8Array(0)) {
        super();
        this.#inner = new MemoryStream();
        if (initial.length > 0) this.#inner.write(initial, 0, initial.length);
        this.#inner.position = 0;
    }

    public resetCounters(): void {
        this.reads = 0;
        this.bytesRead = 0;
        this.maxRead = 0;
        this.writes = 0;
    }

    public toBytes(): Uint8Array {
        return Uint8Array.from(this.#inner.toArray());
    }

    public override get canRead(): boolean { return this.#inner.canRead; }
    public override get canWrite(): boolean { return this.#inner.canWrite; }
    public override get canSeek(): boolean { return this.#inner.canSeek; }
    public override get length(): number { return this.#inner.length; }
    public override get position(): number { return this.#inner.position; }
    public override set position(value: number) { this.#inner.position = value; }

    public override read(buffer: Uint8Array, offset: number, count: number): number {
        const n = this.#inner.read(buffer, offset, count);
        if (n > 0) {
            this.reads++;
            this.bytesRead += n;
            if (n > this.maxRead) this.maxRead = n;
        }
        return n;
    }

    public override write(buffer: Uint8Array, offset: number, count: number): void {
        this.#inner.write(buffer, offset, count);
        this.writes++;
    }

    public override flush(): void { this.#inner.flush(); }
    public override seek(offset: number, origin: SeekOrigin): number { return this.#inner.seek(offset, origin); }
    public override setLength(value: number): void { this.#inner.setLength(value); }
}

function decodeText(bytes: Uint8Array): string {
    return new TextDecoder().decode(bytes);
}

function readAllFrom(stream: { read(buffer: Uint8Array, offset: number, count: number): number }, chunkSize: number = 73): Uint8Array {
    const chunks: Uint8Array[] = [];
    const buffer = new Uint8Array(chunkSize);
    for (let guard = 0; guard < 1000000; guard++) {
        const n = stream.read(buffer, 0, buffer.length);
        if (n <= 0) break;
        chunks.push(buffer.slice(0, n));
    }
    return concatBytes(...chunks);
}

function parseCentralPositions(volumes: Uint8Array[]): Map<string, { disk: number; offset: number }> {
    const offsets: number[] = [];
    let total = 0;
    for (const volume of volumes) {
        offsets.push(total);
        total += volume.length;
    }
    const combined = new Uint8Array(total);
    let p = 0;
    for (const volume of volumes) {
        combined.set(volume, p);
        p += volume.length;
    }
    const view = new DataView(combined.buffer);
    let eocd = -1;
    for (let i = combined.length - 22; i >= 0; i--) {
        if (combined[i] === 0x50 && combined[i + 1] === 0x4B && combined[i + 2] === 5 && combined[i + 3] === 6) {
            eocd = i;
            break;
        }
    }
    if (eocd < 0) throw new Error("找不到 EOCD。");
    let cdDisk = view.getUint16(eocd + 6, true);
    let cdOffset = view.getUint32(eocd + 16, true);
    let count = view.getUint16(eocd + 10, true);
    if (count === 0xFFFF || cdOffset === 0xFFFFFFFF || cdDisk === 0xFFFF) {
        const locator = eocd - 20;
        const eocd64Disk = view.getUint32(locator + 4, true);
        const eocd64Offset = Number(view.getBigUint64(locator + 8, true));
        const eocd64 = offsets[eocd64Disk] + eocd64Offset;
        cdDisk = view.getUint32(eocd64 + 20, true);
        cdOffset = Number(view.getBigUint64(eocd64 + 48, true));
        count = Number(view.getBigUint64(eocd64 + 32, true));
    }
    let cd = offsets[cdDisk] + cdOffset;
    const result = new Map<string, { disk: number; offset: number }>();
    for (let i = 0; i < count; i++) {
        const nameLength = view.getUint16(cd + 28, true);
        const extraLength = view.getUint16(cd + 30, true);
        const commentLength = view.getUint16(cd + 32, true);
        const disk = view.getUint16(cd + 34, true);
        const offset = view.getUint32(cd + 42, true);
        const name = decodeText(combined.slice(cd + 46, cd + 46 + nameLength));
        result.set(name, { disk, offset });
        cd += 46 + nameLength + extraLength + commentLength;
    }
    return result;
}

describe("SplitVolumeOutput 分卷输出工具", () => {
    it("应该区分原子头和流式负载、预测换卷位置、回填头并延迟重置目标", () => {
        const targets = Array.from({ length: 6 }, () => new MemoryStream());
        const out = new SplitVolumeOutput({ splitSize: 10, spanningMarker: true, targets });
        expect(out.collecting).toBe(false);
        expect(out.canPatch).toBe(true);
        expect(out.usedVolumeCount).toBe(1);
        expect(out.currentPosition).toEqual({ disk: 0, offset: 4 });
        const markerBytes = out.snapshotVolumes()![0];
        bytesEqual(markerBytes, Uint8Array.from([0x50, 0x4B, 0x07, 0x08]));

        const headerA = Uint8Array.from([1, 2, 3, 4, 5]);
        const posA = out.writeAtomic(headerA);
        expect(posA).toEqual({ disk: 0, offset: 4 });
        expect(out.currentPosition).toEqual({ disk: 0, offset: 9 });
        expect(out.volumeSizes).toEqual([9]);

        const headerB = Uint8Array.from([6, 7, 8, 9]);
        const posB = out.writeAtomic(headerB);
        expect(posB).toEqual({ disk: 1, offset: 0 });
        expect(targets[1].length).toBe(4);
        expect(out.currentPosition).toEqual({ disk: 1, offset: 4 });

        const predicted = out.nextAtomicPosition(7);
        expect(predicted).toEqual({ disk: 2, offset: 0 });
        // 预测不应触达或重置目标流，也不改变当前位置。
        expect(targets[2].length).toBe(0);
        expect(out.currentPosition).toEqual({ disk: 1, offset: 4 });

        const headerB2 = Uint8Array.from([10, 11, 12, 13, 14, 15]);
        expect(out.writeAtomic(headerB2)).toEqual({ disk: 1, offset: 4 });
        expect(out.currentPosition).toEqual({ disk: 1, offset: 10 });
        expect(out.volumeSizes).toEqual([9, 10]);

        // 流式字节在卷边界处切分，并自动建立后续卷。
        const payload = Uint8Array.from({ length: 14 }, (_, i) => 20 + i);
        out.writeStream(payload);
        expect(out.currentPosition).toEqual({ disk: 3, offset: 4 });
        expect(out.volumeSizes).toEqual([9, 10, 10, 4]);
        expect(targets[4].length).toBe(0);

        // 非零 byteOffset 的补丁视图应正确写入目标流。
        const paddedPatchA = new Uint8Array(3 + headerA.length + 2);
        paddedPatchA.fill(0xEE);
        const patchViewA = paddedPatchA.subarray(3, 3 + headerA.length);
        patchViewA.set([91, 92, 93, 94, 95]);
        out.patch(posA.disk, posA.offset, patchViewA);
        expect(Array.from(streamBytes(targets[0]))).toEqual([0x50, 0x4B, 0x07, 0x08, 91, 92, 93, 94, 95]);
        out.patch(posB.disk, posB.offset, Uint8Array.from([81, 82, 83, 84, 85, 86]));
        bytesEqual(streamBytes(targets[1]), Uint8Array.from([81, 82, 83, 84, 85, 86, 12, 13, 14, 15]));

        out.writeStream(Uint8Array.from([70, 71, 72]));
        expect(out.currentPosition).toEqual({ disk: 3, offset: 7 });
        expect(out.volumeSizes).toEqual([9, 10, 10, 7]);

        // 尾部预测跨卷后实际写到下一个目标；其余目标保持未使用。
        expect(out.nextAtomicPosition(4)).toEqual({ disk: 4, offset: 0 });
        expect(out.writeAtomic(Uint8Array.from([200, 201, 202, 203]))).toEqual({ disk: 4, offset: 0 });
        expect(out.usedVolumeCount).toBe(5);
        expect(out.volumeSizes).toEqual([9, 10, 10, 7, 4]);
        expect(targets[5].length).toBe(0);

        out.flush();
        expect(out.finish()).toBe(null);
        expect(out.finish()).toBe(null);
        for (let i = 0; i < 5; i++) targets[i].position = 2;
        const volumes = out.readBackVolumes()!;
        expect(volumes.length).toBe(5);
        expect(volumes.map(volume => volume.length)).toEqual([9, 10, 10, 7, 4]);
        bytesEqual(volumes[1], streamBytes(targets[1]));
        bytesEqual(volumes[2], payload.subarray(0, 10));
        bytesEqual(volumes[3], concatBytes(payload.subarray(10, 14), Uint8Array.from([70, 71, 72])));
        for (let i = 0; i < 5; i++) expect(targets[i].position).toBe(2);
        expect(targets[5].length).toBe(0);
    });

    it("collect 模式应支持快照、原子回填、唯一最终卷数组与幂等 finish", () => {
        const out = new SplitVolumeOutput({ splitSize: 8, spanningMarker: true, targets: [] });
        expect(out.collecting).toBe(true);
        expect(out.canPatch).toBe(true);
        out.writeStream(Uint8Array.from({ length: 12 }, (_, i) => 65 + i));
        expect(out.currentPosition).toEqual({ disk: 1, offset: 8 });
        expect(out.volumeSizes).toEqual([8, 8]);

        const snapshot = out.snapshotVolumes()!;
        expect(snapshot.map(volume => volume.length)).toEqual([8, 8]);
        bytesEqual(snapshot[0], Uint8Array.from([0x50, 0x4B, 0x07, 0x08, 65, 66, 67, 68]));
        bytesEqual(snapshot[1], Uint8Array.from([69, 70, 71, 72, 73, 74, 75, 76]));

        // 卷已满，原子头自动换卷。
        const headerPos = out.writeAtomic(Uint8Array.from([1, 2, 3]));
        expect(headerPos).toEqual({ disk: 2, offset: 0 });
        expect(out.currentPosition).toEqual({ disk: 2, offset: 3 });
        const patchPadded = Uint8Array.from([99, 99, 31, 32, 33, 99]);
        out.patch(headerPos.disk, headerPos.offset, patchPadded.subarray(2, 5));
        expect(out.snapshotVolumes()![2]).toEqual(Uint8Array.from([31, 32, 33]));

        // 非原子起点不应可回填。
        let failed = false;
        try { out.patch(1, 0, Uint8Array.from([1])); } catch (error) { failed = true; }
        expect(failed).toBe(true);

        const tailPos = out.writeAtomic(Uint8Array.from([40, 41, 42, 43, 44, 45]));
        expect(tailPos).toEqual({ disk: 3, offset: 0 }); // 3 + 4 > 8，换新卷
        const volumes = out.finish()!;
        expect(volumes.length).toBe(4);
        expect(volumes.map(volume => volume.length)).toEqual([8, 8, 3, 6]);
        expect(out.finish()).toBe(volumes);
        expect(out.usedVolumeCount).toBe(4);
        expect(out.volumeSizes).toEqual([8, 8, 3, 6]);
        expect(volumes[2]).toEqual(Uint8Array.from([31, 32, 33]));
        expect(volumes[3]).toEqual(Uint8Array.from([40, 41, 42, 43, 44, 45]));
        expect(out.snapshotVolumes()!.length).toBe(4);
    });

    it("flatSingleTarget 应在同一物理流内按逻辑卷顺序写、回填与快照", () => {
        const target = new MemoryStream();
        const out = new SplitVolumeOutput({
            splitSize: 8,
            spanningMarker: true,
            targets: [target],
            flatSingleTarget: true
        });
        expect(out.currentPosition).toEqual({ disk: 0, offset: 4 });
        const headPos = out.writeAtomic(Uint8Array.from([1, 2, 3, 4]));
        expect(headPos).toEqual({ disk: 0, offset: 4 });
        expect(out.currentPosition).toEqual({ disk: 0, offset: 8 });
        out.writeStream(Uint8Array.from({ length: 10 }, (_, i) => 20 + i));
        expect(out.currentPosition).toEqual({ disk: 2, offset: 2 });
        expect(out.volumeSizes).toEqual([8, 8, 2]);
        // disk 0 回填物理偏移仍是卷内 offset。
        out.patch(0, 4, Uint8Array.from([11, 12, 13, 14]));
        expect(out.currentPosition).toEqual({ disk: 2, offset: 2 });

        out.finish();
        const flat = streamBytes(target);
        expect(flat.length).toBe(18);
        expect(Array.from(flat)).toEqual([
            0x50, 0x4B, 0x07, 0x08, 11, 12, 13, 14,
            20, 21, 22, 23, 24, 25, 26, 27,
            28, 29
        ]);
        const volumes = out.readBackVolumes()!;
        expect(volumes.map(volume => volume.length)).toEqual([8, 8, 2]);
        bytesEqual(volumes[0], flat.subarray(0, 8));
        bytesEqual(volumes[1], flat.subarray(8, 16));
        bytesEqual(volumes[2], flat.subarray(16, 18));
        expect(target.position).toBe(18);
    });

    it("非 seekable 多目标流应正常工作且拒绝回填", () => {
        const sinks = Array.from({ length: 4 }, () => new NonSeekSink());
        const out = new SplitVolumeOutput({ splitSize: 6, spanningMarker: true, targets: sinks });
        expect(out.canPatch).toBe(false);
        // marker 占 4 字节，4 字节头放不下 -> 换到 disk 1。
        const pos = out.writeAtomic(Uint8Array.from([1, 2, 3, 4]));
        expect(pos).toEqual({ disk: 1, offset: 0 });
        // 带非零 byteOffset 的流式数据。
        const padded = new Uint8Array(3 + 5 + 1);
        padded.fill(0xEE);
        const view = padded.subarray(3, 8);
        view.set([10, 11, 12, 13, 14]);
        out.writeStream(view);
        expect(out.currentPosition).toEqual({ disk: 2, offset: 3 });
        expect(out.volumeSizes).toEqual([4, 6, 3]);

        let patchFailed = false;
        try { out.patch(1, 0, Uint8Array.from([9])); } catch (error) { patchFailed = true; }
        expect(patchFailed).toBe(true);
        out.finish();
        expect(out.readBackVolumes()).toBe(null);
        bytesEqual(sinks[0].bytes, Uint8Array.from([0x50, 0x4B, 0x07, 0x08]));
        bytesEqual(sinks[1].bytes, Uint8Array.from([1, 2, 3, 4, 10, 11]));
        bytesEqual(sinks[2].bytes, Uint8Array.from([12, 13, 14]));
        expect(sinks[3].length).toBe(0);
        expect(out.snapshotVolumes()).toBe(null);
    });

    it("initialPosition 原地复用应保留前缀、裁掉旧尾部、清理未用旧卷并支持跨卷后回填", () => {
        const m0 = makeMemory(Uint8Array.from({ length: 10 }, (_, i) => 100 + i));
        const m1 = makeMemory(Uint8Array.from({ length: 12 }, (_, i) => 200 + i));
        const m2 = makeMemory(Uint8Array.from([1, 2, 3, 4, 5]));
        const m3 = makeMemory(Uint8Array.from([6, 7, 8, 9, 10, 11]));
        const extra = makeMemory();
        const targets = [m0, m1, m2, m3, extra];
        const out = new SplitVolumeOutput({
            splitSize: 16,
            spanningMarker: true,
            targets,
            initialPosition: { disk: 1, offset: 4 },
            initialVolumeSizes: [10, 12, 5, 6]
        });
        // 原地复用不写 spanning marker；保留 disk 0 和 disk 1 的 [0,4) 前缀。
        bytesEqual(streamBytes(m0), Uint8Array.from({ length: 10 }, (_, i) => 100 + i));
        expect(Array.from(streamBytes(m1).subarray(0, 4))).toEqual([200, 201, 202, 203]);
        expect(out.currentPosition).toEqual({ disk: 1, offset: 4 });
        expect(out.usedVolumeCount).toBe(2);
        expect(out.volumeSizes).toEqual([10, 4]);

        const headPos = out.writeAtomic(Uint8Array.from([1, 2, 3, 4]));
        expect(headPos).toEqual({ disk: 1, offset: 4 });
        out.writeStream(Uint8Array.from([50, 51]));
        const tailPos = out.writeAtomic(Uint8Array.from([60, 61, 62, 63]));
        expect(tailPos).toEqual({ disk: 1, offset: 10 });
        expect(out.currentPosition).toEqual({ disk: 1, offset: 14 });

        out.finish();
        expect(out.volumeSizes).toEqual([10, 14]);
        expect(m0.length).toBe(10);
        expect(m1.length).toBe(14);
        expect(Array.from(streamBytes(m1))).toEqual([200, 201, 202, 203, 1, 2, 3, 4, 50, 51, 60, 61, 62, 63]);
        expect(m2.length).toBe(0);
        expect(m3.length).toBe(0);
        expect(extra.length).toBe(0);
        const volumes = out.readBackVolumes()!;
        expect(volumes.map(volume => volume.length)).toEqual([10, 14]);
        bytesEqual(volumes[0], streamBytes(m0));
        bytesEqual(volumes[1], streamBytes(m1));

        // 跨卷写负载后回填更早卷上的本地头。
        const n0 = makeMemory(Uint8Array.from([90, 91, 92, 93]));
        const n1 = makeMemory(Uint8Array.from({ length: 8 }, (_, i) => 30 + i));
        const n2 = makeMemory(Uint8Array.from([1, 2]));
        const n3 = makeMemory();
        const crossed = new SplitVolumeOutput({
            splitSize: 16,
            spanningMarker: true,
            targets: [n0, n1, n2, n3],
            initialPosition: { disk: 1, offset: 4 },
            initialVolumeSizes: [4, 8, 2]
        });
        const headerPos = crossed.writeAtomic(Uint8Array.from({ length: 8 }, (_, i) => 10 + i));
        expect(headerPos).toEqual({ disk: 1, offset: 4 });
        // 填满 disk 1 后剩余写进重置后的 disk 2。
        crossed.writeStream(Uint8Array.from({ length: 10 }, (_, i) => 40 + i));
        expect(crossed.currentPosition).toEqual({ disk: 2, offset: 6 });
        expect(Array.from(streamBytes(n2))).toEqual([44, 45, 46, 47, 48, 49]);
        crossed.patch(headerPos.disk, headerPos.offset, Uint8Array.from([71, 72, 73, 74, 75, 76, 77, 78]));
        expect(Array.from(streamBytes(n1))).toEqual([30, 31, 32, 33, 71, 72, 73, 74, 75, 76, 77, 78, 40, 41, 42, 43]);
        expect(Array.from(streamBytes(n2))).toEqual([44, 45, 46, 47, 48, 49]);
        expect(Array.from(streamBytes(n0))).toEqual([90, 91, 92, 93]);
        expect(n3.length).toBe(0);
        crossed.finish();
        expect(crossed.volumeSizes).toEqual([4, 16, 6]);
        expect(n1.length).toBe(16);
        expect(n2.length).toBe(6);
        expect(n3.length).toBe(0);
    });

    it("flatSingleTarget 的 initialPosition 应从旧中央起点覆盖写并正确回填物理偏移", () => {
        const oldPrefix = Uint8Array.from({ length: 10 }, (_, i) => 150 + i);
        const target = makeMemory(oldPrefix);
        const out = new SplitVolumeOutput({
            splitSize: 16,
            spanningMarker: true,
            targets: [target],
            flatSingleTarget: true,
            initialPosition: { disk: 0, offset: 10 },
            initialVolumeSizes: [10]
        });
        // 不写 marker，保留旧前缀。
        expect(target.length).toBe(10);
        const pos = out.writeAtomic(Uint8Array.from([1, 2, 3]));
        expect(pos).toEqual({ disk: 0, offset: 10 });
        out.writeStream(Uint8Array.from({ length: 10 }, (_, i) => 50 + i));
        // 6 字节填满 disk 0，剩余 4 字节到 disk 1。
        expect(out.currentPosition).toEqual({ disk: 1, offset: 7 });
        expect(out.volumeSizes).toEqual([16, 7]);
        out.patch(0, 10, Uint8Array.from([11, 12, 13]));
        out.writeAtomic(Uint8Array.from([60, 61]));
        out.finish();
        const flat = streamBytes(target);
        expect(flat.length).toBe(25);
        expect(Array.from(flat.subarray(0, 10))).toEqual(Array.from(oldPrefix));
        expect(Array.from(flat.subarray(10, 25))).toEqual([11, 12, 13, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61]);
        const volumes = out.readBackVolumes()!;
        expect(volumes.map(volume => volume.length)).toEqual([16, 9]);
        bytesEqual(volumes[0], flat.subarray(0, 16));
        bytesEqual(volumes[1], flat.subarray(16, 25));
    });

    it("参数校验、原子块过大、目标不足与无效回填应明确报错且不破坏状态", () => {
        const invalidSplit = (): void => { new SplitVolumeOutput({ splitSize: 0, spanningMarker: false }); };
        expect(() => { try { invalidSplit(); } catch (error) { throw error; } }).toThrow();
        let failed = false;
        try { new SplitVolumeOutput({ splitSize: 1.5, spanningMarker: false }); } catch (error) { failed = true; }
        expect(failed).toBe(true);
        failed = false;
        try { new SplitVolumeOutput({ splitSize: 3, spanningMarker: true }); } catch (error) { failed = true; }
        expect(failed).toBe(true);
        failed = false;
        try { new SplitVolumeOutput({ splitSize: 8, spanningMarker: false, targets: [], flatSingleTarget: true }); } catch (error) { failed = true; }
        expect(failed).toBe(true);
        failed = false;
        try { new SplitVolumeOutput({ splitSize: 8, spanningMarker: false, targets: [new MemoryStream()], initialPosition: { disk: 1, offset: 0 } }); } catch (error) { failed = true; }
        expect(failed).toBe(true);

        const out = new SplitVolumeOutput({ splitSize: 8, spanningMarker: false });
        failed = false;
        try { out.writeAtomic(new Uint8Array(9)); } catch (error) {
            failed = true;
            expect((error as Error).message).toBe("“splitSize”(8) 太小，无法容纳 9 字节的 ZIP 头部/目录记录。");
        }
        expect(failed).toBe(true);
        expect(out.currentPosition).toEqual({ disk: 0, offset: 0 });
        failed = false;
        try { out.nextAtomicPosition(9); } catch (error) { failed = true; }
        expect(failed).toBe(true);
        expect(out.currentPosition).toEqual({ disk: 0, offset: 0 });

        const only = new MemoryStream();
        const shortage = new SplitVolumeOutput({ splitSize: 8, spanningMarker: true, targets: [only] });
        failed = false;
        try {
            shortage.writeAtomic(new Uint8Array(4));
            shortage.writeStream(new Uint8Array(5)); // 4 字节填满，剩余触发第 2 卷
        } catch (error) {
            failed = true;
            expect((error as Error).message).toBe("分卷输出需要 2 个目标流，但仅提供了 1 个。");
        }
        expect(failed).toBe(true);

        const collect = new SplitVolumeOutput({ splitSize: 8, spanningMarker: false });
        collect.writeStream(Uint8Array.from([1, 2, 3]));
        failed = false;
        try { collect.patch(0, 1, Uint8Array.from([9])); } catch (error) { failed = true; }
        expect(failed).toBe(true);
        const pos = collect.writeAtomic(Uint8Array.from([4, 5]));
        failed = false;
        try { collect.patch(pos.disk, pos.offset, new Uint8Array(3)); } catch (error) { failed = true; }
        expect(failed).toBe(true);
    });

    it("确定性随机操作应与参考分卷模型一致（含非零 byteOffset 输入）", () => {
        let state = 0xC0FFEE42 >>> 0;
        const random = (): number => {
            state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
            return state;
        };
        const splitSize = 7;
        const out = new SplitVolumeOutput({ splitSize, spanningMarker: true, targets: [] });
        const modelVolumes: number[][] = [[0x50, 0x4B, 0x07, 0x08]];
        let disk = 0;
        let offset = 4;
        interface AtomicRef { disk: number; offset: number; length: number; }
        const atomics: AtomicRef[] = [];

        const viewWithOffset = (bytes: Uint8Array): Uint8Array => {
            const pad = random() % 4;
            const storage = new Uint8Array(pad + bytes.length + (random() % 3));
            storage.fill(0xAA);
            storage.set(bytes, pad);
            return storage.subarray(pad, pad + bytes.length);
        };

        for (let step = 0; step < 80; step++) {
            const kind = random() % 10;
            if (kind < 4) {
                // atomic
                const length = 1 + (random() % splitSize);
                const bytes = new Uint8Array(length);
                for (let i = 0; i < length; i++) bytes[i] = random() & 0xFF;
                if (offset > 0 && offset + length > splitSize) {
                    disk++;
                    offset = 0;
                    modelVolumes.push([]);
                }
                const view = viewWithOffset(bytes);
                const pos = out.writeAtomic(view);
                expect(pos).toEqual({ disk, offset });
                modelVolumes[disk].push(...bytes);
                offset += length;
                atomics.push({ disk, offset: pos.offset, length });
            } else if (kind < 8) {
                // stream
                const length = random() % 25;
                const bytes = new Uint8Array(length);
                for (let i = 0; i < length; i++) bytes[i] = random() & 0xFF;
                const view = viewWithOffset(bytes);
                out.writeStream(view);
                let p = 0;
                while (p < length) {
                    if (offset >= splitSize) {
                        disk++;
                        offset = 0;
                        modelVolumes.push([]);
                    }
                    const take = Math.min(splitSize - offset, length - p);
                    modelVolumes[disk].push(...bytes.subarray(p, p + take));
                    p += take;
                    offset += take;
                }
            } else if (kind === 8) {
                // predict
                const length = 1 + (random() % splitSize);
                const shouldRotate = offset > 0 && offset + length > splitSize;
                expect(out.nextAtomicPosition(length)).toEqual({ disk: shouldRotate ? disk + 1 : disk, offset: shouldRotate ? 0 : offset });
            } else if (atomics.length > 0) {
                // patch an existing atomic header
                const target = atomics[random() % atomics.length];
                const replacement = new Uint8Array(target.length);
                for (let i = 0; i < target.length; i++) replacement[i] = random() & 0xFF;
                out.patch(target.disk, target.offset, viewWithOffset(replacement));
                for (let i = 0; i < target.length; i++) {
                    modelVolumes[target.disk][target.offset + i] = replacement[i];
                }
            }
        }
        const volumes = out.finish()!;
        expect(volumes.length).toBe(modelVolumes.length);
        for (let i = 0; i < volumes.length; i++) {
            bytesEqual(volumes[i], Uint8Array.from(modelVolumes[i]));
        }
        expect(out.volumeSizes).toEqual(modelVolumes.map(volume => volume.length));
    });
});

describe("ZIP 多目标/分卷流式 Create 与 Update", () => {
    it("多目标 Create 应该增量写卷、支持非 seekable 目标、collect 与写后加密降级", () => {
        const outputs = Array.from({ length: 10 }, () => new MemoryStream());
        const archive = ZipArchive.create(outputs, true, { splitSize: 350, password: "p" });
        const keep = "keep me ".repeat(20);
        archive.addEntry("keep.txt", keep, "optimal");
        const payload = new TextEncoder().encode("multi target streaming 中文 payload ".repeat(200));
        const streamEntry = archive.createEntry("modify.txt", { compressionLevel: "optimal", encryption: "none" });
        const writer = streamEntry.open();
        const half = Math.floor(payload.length / 2);
        writer.write(payload, 0, half);
        // 条目未关闭前目标流已经收到数据：证明不是等 close 一次性序列化。
        expect(outputs[0].length).toBeGreaterThan(0);
        // 使用带非零 byteOffset 的视图写入后一段。
        const padded = new Uint8Array(3 + (payload.length - half));
        padded.set(payload.subarray(half), 3);
        writer.write(padded.subarray(3), 0, payload.length - half);
        writer.close();
        archive.addEntry("big.bin", new Uint8Array(1200).fill(77), { compressionLevel: "none", encryption: "none" });
        archive.addEntry("aes.txt", "AES split ".repeat(50), { encryption: "aes256", compressionLevel: "optimal" });
        archive.close();

        const usedOutputs = outputs.filter(output => output.length > 0);
        expect(usedOutputs.length).toBeGreaterThan(1);
        expect(usedOutputs.length < outputs.length).toBe(true);
        for (const output of usedOutputs) expect(output.length <= 350).toBe(true);
        expect(archive.volumeCount).toBe(usedOutputs.length);
        const readBack = archive.volumes;
        expect(readBack.length).toBe(usedOutputs.length);
        for (let i = 0; i < usedOutputs.length; i++) {
            bytesEqual(readBack[i], streamBytes(usedOutputs[i]));
            bytesEqual(readBack[i], streamBytes(outputs[i]));
        }
        expect(outputs[usedOutputs.length].length).toBe(0);

        const reader = ZipArchive.openVolumes(readBack, { password: "p" });
        expect(decodeText(readAllFrom(reader.getEntry("keep.txt")!.open()))).toBe(keep);
        expectBytesEqualLocal(readAllFrom(reader.getEntry("modify.txt")!.open()), payload);
        expect(readAllFrom(reader.getEntry("big.bin")!.open()).length).toBe(1200);
        expect(reader.getEntry("aes.txt")!.encryption).toBe("aes256");
        expect(decodeText(readAllFrom(reader.getEntry("aes.txt")!.open()))).toBe("AES split ".repeat(50));
        reader.close();

        // 非 seekable 多目标：未知大小条目走 ZIP64 + DataDescriptor，不能回填头。
        const sinks = Array.from({ length: 8 }, () => new NonSeekSink());
        const nonSeekArchive = ZipArchive.create(sinks, true, { splitSize: 180 });
        const nonSeekData = new TextEncoder().encode("nonseek split streaming payload 中文 ".repeat(120));
        const nonSeekEntry = nonSeekArchive.createEntry("stream.bin", { compressionLevel: "optimal", encryption: "none" });
        const nonSeekWriter = nonSeekEntry.open();
        nonSeekWriter.write(nonSeekData, 0, 333);
        nonSeekWriter.write(nonSeekData, 333, nonSeekData.length - 333);
        nonSeekWriter.close();
        nonSeekArchive.addEntry("known.txt", "known", { compressionLevel: "none", encryption: "none" });
        nonSeekArchive.close();
        const nonSeekVolumes = sinks.filter(sink => sink.length > 0).map(sink => sink.bytes);
        expect(nonSeekVolumes.length).toBeGreaterThan(1);
        for (const volume of nonSeekVolumes) expect(volume.length <= 180).toBe(true);
        expect(sinks.filter(sink => sink.length > 0).length).toBe(nonSeekVolumes.length);
        expect(nonSeekArchive.volumeCount).toBe(nonSeekVolumes.length);
        expect(nonSeekArchive.volumes.length).toBe(0); // 非可读目标流不缓存整档。
        const nonSeekReader = ZipArchive.openVolumes(nonSeekVolumes);
        expectBytesEqualLocal(readAllFrom(nonSeekReader.getEntry("stream.bin")!.open(), 37), nonSeekData);
        expect(decodeText(readAllFrom(nonSeekReader.getEntry("known.txt")!.open()))).toBe("known");
        nonSeekReader.close();

        // 写入后 archive.encrypt()：显式降级路径仍应保持多目标/collect 分卷有效。
        const demoteTargets = Array.from({ length: 12 }, () => new MemoryStream());
        const demoteArchive = new ZipArchive(demoteTargets, "create", true, { splitSize: 400 });
        demoteArchive.addEntry("one.txt", "one ".repeat(100), "optimal");
        demoteArchive.addEntry("pad.bin", new Uint8Array(900).fill(9), { compressionLevel: "none", encryption: "none" });
        const demoteEmpty = demoteArchive.createEntry("two.txt", "none");
        demoteEmpty.open().close();
        demoteArchive.encrypt("demote", "aes256");
        demoteArchive.close();
        const demoteVolumes = demoteTargets.filter(target => target.length > 0).map(streamBytes);
        expect(demoteVolumes.length).toBeGreaterThan(1);
        const demoteReader = ZipArchive.openVolumes(demoteVolumes, { password: "demote" });
        expect(decodeText(readAllFrom(demoteReader.getEntry("one.txt")!.open()))).toBe("one ".repeat(100));
        expect(demoteReader.getEntry("two.txt")!.length).toBe(0);
        demoteReader.close();

        const collectArchive = ZipArchive.createSplit(400);
        collectArchive.addEntry("x.txt", "x payload ".repeat(60), "optimal");
        collectArchive.encrypt("cpw", "zipcrypto");
        collectArchive.close();
        const collectReader = ZipArchive.openVolumes(collectArchive.volumes, { password: "cpw" });
        expect(decodeText(readAllFrom(collectReader.getEntry("x.txt")!.open()))).toBe("x payload ".repeat(60));
        collectReader.close();
    });

    it("多流分卷 Update 原地复用应保留未修改条目位置、按块不读源负载并保持卷上限", () => {
        const created = ZipArchive.createSplit(360, { password: "p" });
        const keep = "keep ".repeat(160);
        const modify = "modify ".repeat(160);
        const bit3Payload = "bit3 descriptor untouched ".repeat(80);
        const big = new Uint8Array(1500);
        for (let i = 0; i < big.length; i++) big[i] = (i * 29 + 7) & 0xFF;
        created.addEntry("keep.txt", keep, "optimal");
        created.addEntry("modify.txt", modify, "optimal");
        const bit3Entry = created.createEntry("bit3.txt", { compressionLevel: "optimal", encryption: "zipcrypto" });
        const bit3Writer = bit3Entry.open();
        bit3Writer.write(new TextEncoder().encode(bit3Payload), 0, new TextEncoder().encode(bit3Payload).length);
        bit3Writer.close();
        created.addEntry("remove.txt", "remove ".repeat(40), "none");
        created.addEntry("big.bin", big, { compressionLevel: "none", encryption: "none" });
        created.close();
        const originalVolumes = created.volumes;
        expect(originalVolumes.length).toBeGreaterThan(2);
        const originalPositions = parseCentralPositions(originalVolumes);
        const keepPosition = originalPositions.get("keep.txt")!;
        const bit3Position = originalPositions.get("bit3.txt")!;

        const sourceStreams = originalVolumes.map(bytes => new CountingStream(bytes));
        const spares = Array.from({ length: 8 }, () => new CountingStream());
        const allTargets: Stream[] = [...sourceStreams, ...spares];
        const updating = new ZipArchive(sourceStreams, ZipArchiveMode.update, true, {
            splitSize: 360,
            password: "p",
            volumes: allTargets
        });
        updating.getEntry("remove.txt")!.delete();
        const modifyStream = updating.getEntry("modify.txt")!.open();
        modifyStream.seek(0, SeekOrigin.end);
        const suffix = new TextEncoder().encode(" + appended");
        modifyStream.write(suffix, 0, suffix.length);
        modifyStream.close();
        updating.addEntry("added.txt", "added split ".repeat(80), "optimal");
        updating.createEntry("empty.txt", { compressionLevel: "none", encryption: "none" });
        for (const source of sourceStreams) source.resetCounters();
        updating.close();

        // 原地复用：未修改条目的负载不应在 close 期间重新读取。
        expect(sourceStreams.reduce((sum, source) => sum + source.bytesRead, 0)).toBe(0);
        const updatedVolumes = updating.volumes;
        expect(updatedVolumes.length).toBe(updating.volumeCount);
        expect(updatedVolumes.length).toBeGreaterThan(2);
        for (const volume of updatedVolumes) expect(volume.length <= 360).toBe(true);
        const updatedPositions = parseCentralPositions(updatedVolumes);
        expect(updatedPositions.get("keep.txt")).toEqual(keepPosition);
        expect(updatedPositions.get("bit3.txt")).toEqual(bit3Position);
        // 未使用的旧卷/备用卷应被清空，不残留旧尾部。
        for (let i = updatedVolumes.length; i < allTargets.length; i++) {
            expect((allTargets[i] as CountingStream).length).toBe(0);
        }

        const reader = ZipArchive.openVolumes(updatedVolumes, { password: "p" });
        expect(reader.getEntry("remove.txt")).toBe(undefined);
        expect(decodeText(readAllFrom(reader.getEntry("keep.txt")!.open()))).toBe(keep);
        expect(decodeText(readAllFrom(reader.getEntry("modify.txt")!.open()))).toBe(modify + " + appended");
        expect(decodeText(readAllFrom(reader.getEntry("bit3.txt")!.open()))).toBe(bit3Payload);
        expectBytesEqualLocal(readAllFrom(reader.getEntry("big.bin")!.open()), big);
        expect(decodeText(readAllFrom(reader.getEntry("added.txt")!.open()))).toBe("added split ".repeat(80));
        expect(reader.getEntry("empty.txt")!.length).toBe(0);
        reader.close();
    });

    it("异地 Update 应按有界块复制未修改负载，并支持字节卷 collect 与非 seekable 目标", () => {
        const sourceArchive = ZipArchive.createSplit(300);
        const untouchedA = new Uint8Array(1800);
        const untouchedB = new Uint8Array(2400);
        for (let i = 0; i < untouchedA.length; i++) untouchedA[i] = (i * 41 + 3) & 0xFF;
        for (let i = 0; i < untouchedB.length; i++) untouchedB[i] = (i * 17 + 11) & 0xFF;
        sourceArchive.addEntry("keep-a.bin", untouchedA, "none");
        sourceArchive.addEntry("keep-b.bin", untouchedB, "none");
        sourceArchive.addEntry("modify.txt", "before ".repeat(100), "optimal");
        sourceArchive.addEntry("remove.txt", "removed ".repeat(80), "optimal");
        sourceArchive.close();
        const originalVolumes = sourceArchive.volumes;

        let expectedCopiedBytes = 0;
        const inspectReader = ZipArchive.openVolumes(originalVolumes);
        for (const name of ["keep-a.bin", "keep-b.bin"]) {
            expectedCopiedBytes += inspectReader.getEntry(name)!.compressedLength;
        }
        inspectReader.close();

        const sourceStreams = originalVolumes.map(bytes => new CountingStream(bytes));
        const targetStreams = Array.from({ length: 30 }, () => new MemoryStream());
        const updating = new ZipArchive(sourceStreams, ZipArchiveMode.update, true, {
            splitSize: 300,
            volumes: targetStreams
        });
        expect(updating.isSplit).toBe(true);
        updating.getEntry("remove.txt")!.delete();
        const mod = updating.getEntry("modify.txt")!.open();
        mod.seek(0, SeekOrigin.end);
        mod.write(new TextEncoder().encode(" after"), 0, 6);
        mod.close();
        updating.addEntry("added.txt", "added out of place ".repeat(60), "optimal");
        for (const source of sourceStreams) source.resetCounters();
        updating.close();

        const totalSourceRead = sourceStreams.reduce((sum, source) => sum + source.bytesRead, 0);
        expect(totalSourceRead).toBe(expectedCopiedBytes);
        for (const source of sourceStreams) expect(source.maxRead <= 65536).toBe(true);
        // 源卷不应被修改。
        for (let i = 0; i < originalVolumes.length; i++) {
            bytesEqual(sourceStreams[i].toBytes(), originalVolumes[i]);
        }
        const outputVolumes = targetStreams.filter(target => target.length > 0).map(streamBytes);
        expect(outputVolumes.length).toBeGreaterThan(1);
        for (const volume of outputVolumes) expect(volume.length <= 300).toBe(true);
        expect(updating.volumeCount).toBe(outputVolumes.length);
        const reader = ZipArchive.openVolumes(outputVolumes);
        expectBytesEqualLocal(readAllFrom(reader.getEntry("keep-a.bin")!.open()), untouchedA);
        expectBytesEqualLocal(readAllFrom(reader.getEntry("keep-b.bin")!.open()), untouchedB);
        expect(decodeText(readAllFrom(reader.getEntry("modify.txt")!.open()))).toBe("before ".repeat(100) + " after");
        expect(reader.getEntry("remove.txt")).toBe(undefined);
        expect(decodeText(readAllFrom(reader.getEntry("added.txt")!.open()))).toBe("added out of place ".repeat(60));
        reader.close();

        // 字节卷 collect 输出：无需目标流，结果通过 archive.volumes 返回。
        const collectUpdating = new ZipArchive(originalVolumes, ZipArchiveMode.update, true, { splitSize: 300 });
        collectUpdating.addEntry("collected.txt", "collected ".repeat(50), "optimal");
        collectUpdating.close();
        const collected = collectUpdating.volumes;
        expect(collected.length).toBeGreaterThan(1);
        for (const volume of collected) expect(volume.length <= 300).toBe(true);
        const collectReader = ZipArchive.openVolumes(collected);
        expect(decodeText(readAllFrom(collectReader.getEntry("collected.txt")!.open()))).toBe("collected ".repeat(50));
        expectBytesEqualLocal(readAllFrom(collectReader.getEntry("keep-a.bin")!.open()), untouchedA);
        collectReader.close();

        // 非 seekable 独立目标流（异地复制路径无需回填头）。
        const nonSeekTargets = Array.from({ length: 30 }, () => new NonSeekSink());
        const nonSeekUpdate = new ZipArchive(originalVolumes, ZipArchiveMode.update, true, {
            splitSize: 300,
            volumes: nonSeekTargets
        });
        nonSeekUpdate.addEntry("nonseek-added.txt", "nonseek update ".repeat(50), "optimal");
        nonSeekUpdate.close();
        const nonSeekVolumes = nonSeekTargets.filter(sink => sink.length > 0).map(sink => sink.bytes);
        const nonSeekReader = ZipArchive.openVolumes(nonSeekVolumes);
        expect(decodeText(readAllFrom(nonSeekReader.getEntry("nonseek-added.txt")!.open()))).toBe("nonseek update ".repeat(50));
        expectBytesEqualLocal(readAllFrom(nonSeekReader.getEntry("keep-a.bin")!.open()), untouchedA);
        nonSeekReader.close();
    });

    it("原地多流 Update 删除大量条目后应清理旧尾部卷并保留未修改前缀", () => {
        const created = ZipArchive.createSplit(180);
        for (let i = 0; i < 30; i++) {
            created.addEntry(`entry-${String(i).padStart(2, "0")}.txt`, `payload-${i} `.repeat(3), "none");
        }
        created.close();
        const original = created.volumes;
        expect(original.length).toBeGreaterThan(12);
        const sources = original.map(bytes => new CountingStream(bytes));
        const updating = new ZipArchive(sources, ZipArchiveMode.update, true, { splitSize: 180 });
        for (let i = 2; i < 30; i++) {
            updating.getEntry(`entry-${String(i).padStart(2, "0")}.txt`)!.delete();
        }
        for (const source of sources) source.resetCounters();
        updating.close();
        expect(sources.reduce((sum, source) => sum + source.bytesRead, 0)).toBe(0);
        expect(updating.volumeCount).toBeLessThan(original.length);
        const updated = updating.volumes;
        expect(updated.length).toBe(updating.volumeCount);
        for (const volume of updated) expect(volume.length <= 180).toBe(true);
        // 新尾部之后的旧卷全部清空。
        for (let i = updated.length; i < sources.length; i++) {
            expect(sources[i].length).toBe(0);
        }
        // 旧中央目录起点之前的卷字节保持不变。
        for (let i = 0; i < updated.length - 2; i++) {
            bytesEqual(updated[i], original[i]);
        }
        const reader = ZipArchive.openVolumes(updated);
        expect(reader.entries.length).toBe(2);
        expect(decodeText(readAllFrom(reader.getEntry("entry-00.txt")!.open()))).toBe("payload-0 ".repeat(3));
        expect(decodeText(readAllFrom(reader.getEntry("entry-01.txt")!.open()))).toBe("payload-1 ".repeat(3));
        expect(reader.getEntry("entry-02.txt")).toBe(undefined);
        reader.close();
    });
});

function expectBytesEqualLocal(actual: Uint8Array, expected: Uint8Array): void {
    bytesEqual(actual, expected);
}
