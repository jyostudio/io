import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { setImmediate as tick } from 'node:timers/promises';
import { NetworkStream, PipeStream, Stream, MemoryStream, StreamReader, StreamWriter, ZipArchive } from '../dist/index.js';
import UTF8Encoding from '@jyostudio/text/dist/utf8-encoding.js';

const MiB = 1024 ** 2;
class Endpoint extends EventTarget {
    readyState = 1;
    bufferedAmount = 0;
    send() {}
    postMessage() {}
    close() { this.readyState = 3; this.dispatchEvent(new Event('close')); }
    emit(data) { this.dispatchEvent(Object.assign(new Event('message'), { data })); }
    assertDetached() {
        for (const type of ['message', 'close', 'error', 'messageerror', 'exit']) {
            assert.equal(getEventListeners(this, type).length, 0, type);
        }
    }
}

// Only compare live ArrayBuffers after an event loop turn and collection. RSS
// includes allocator arenas; it is not a measure of retained message payloads.
async function retained() {
    assert.equal(typeof global.gc, 'function', 'run npm run test:memory');
    for (let i = 0; i < 3; ++i) { await tick(); global.gc(); }
    return process.memoryUsage().arrayBuffers;
}
for (const [name, Type] of [['NetworkStream', NetworkStream], ['PipeStream', PipeStream]]) {
    test(`${name}: 2 GiB 流量、16 MiB 大消息的尾部和排空`, async t => {
        const ep = new Endpoint();
        const stream = new Type(ep, { maxBufferSize: 32 * MiB });
        const scratch = new Uint8Array(MiB), payload = new Uint8Array(MiB);
        const baseline = await retained();
        for (let i = 0; i < 2048; i++) {
            payload[0] = i & 255;
            ep.emit(payload);
            assert.equal(stream.read(scratch, 0, MiB), MiB);
            assert.equal(scratch[0], i & 255);
            assert.equal(stream.bufferedBytes, 0);
            if ((i + 1) % 512 === 0) assert.ok(await retained() - baseline < MiB);
        }
        assert.equal(stream.bytesRead, 2048 * MiB);
        ep.emit(new ArrayBuffer(16 * MiB));
        assert.equal(stream.bufferedBytes, 16 * MiB);
        for (let i = 0; i < 15; ++i) stream.readExactly(scratch);
        stream.readExactly(scratch, 0, MiB - 1);
        assert.equal(stream.bufferedBytes, 1);
        const tail = await retained() - baseline;
        assert.ok(tail < MiB, `retained ${tail} bytes`);
        assert.equal(stream.readByte(), 0);
        const drained = await retained() - baseline;
        assert.ok(drained < MiB);
        t.diagnostic(`ArrayBuffer 增量：剩一字节 ${tail} B，排空 ${drained} B`);
        // Keep the test-owned buffers alive through the last measurement.
        assert.equal(payload.byteLength + scratch.byteLength, 2 * MiB);
        ep.close(); ep.assertDetached(); stream.close();
    });

    test(`${name}: 取消组合读取不滞留 1 MiB 缓冲区，也不偷读下一条消息`, async t => {
        const ep = new Endpoint(), s = new Type(ep);
        const baseline = await retained();
        async function cancelBatch() {
            const tasks = Array.from({ length: 16 }, () => {
                const c = new AbortController();
                const result = s.readExactlyAsync(new Uint8Array(MiB), 0, MiB, c.signal);
                return { c, result };
            });
            assert.equal(s.pendingReads, 16);
            await assert.rejects(s.readAsync(new Uint8Array(1), 0, 1), RangeError);
            for (const { c } of tasks) c.abort();
            assert.equal(s.pendingReads, 0);
            await Promise.all(tasks.map(({ c, result }) => {
                assert.equal(getEventListeners(c.signal, 'abort').length, 0);
                return assert.rejects(result, { name: 'AbortError' });
            }));
        }
        for (let i = 0; i < 16; i++) await cancelBatch();
        const delta = await retained() - baseline;
        t.diagnostic(`256 次取消后 ArrayBuffer 增量 ${delta} B`);
        assert.ok(delta < MiB);
        ep.emit(Uint8Array.of(42)); await tick();
        assert.equal(s.bytesRead, 0); assert.equal(s.readByte(), 42);
        s.close(); ep.assertDetached();
    });

    test(`${name}: 同一端点反复连接关闭 10000 次`, () => {
        const ep = new Endpoint();
        for (let i = 0; i < 10000; ++i) {
            ep.readyState = 1;
            const s = new Type(ep);
            if (i % 2) ep.close();
            s.close(); ep.assertDetached();
        }
    });
}

test('异步迭代及文本流水线释放', async () => {
    const baseline = await retained();
    const source = Stream.from((async function* () {
        for (let i = 0; i < 128; i++) yield new Uint8Array(8192).fill(i);
    })());
    let received = 0;
    for await (const chunk of source.toAsyncIterable({ bufferSize: 8192 })) received += chunk.length;
    assert.equal(received, MiB);
    assert.ok(await retained() - baseline < MiB);
    source.close();
    const memory = new MemoryStream();
    const writer = new StreamWriter(memory, new UTF8Encoding(), 8192, true);
    for (let i = 0; i < 1000; i++) await writer.writeLineAsync('line ' + i);
    await writer.closeAsync();
    memory.position = 0;
    const reader = new StreamReader(memory);
    assert.match(await reader.readToEndAsync(), /line 999/);
    reader.close();
});

test('单独保留 ZIP 条目元数据不会保留整份归档', async () => {
    const baseline = await retained();
    function makeEntry() {
        const target = new MemoryStream();
        const archive = new ZipArchive(target, 'create', true);
        const entry = archive.addEntry('retained.bin', new Uint8Array(8 * MiB), { compressionMethod: 0 });
        archive.close();
        return entry;
    }
    const entry = makeEntry();
    assert.ok(await retained() - baseline < MiB);
    assert.equal(entry.length, 8 * MiB);
    assert.throws(() => entry.open());
});
