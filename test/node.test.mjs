import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { Readable, Writable, PassThrough } from "node:stream";
import {
    FileStream,
    FileMode,
    FileAccess,
    MemoryStream,
    SeekOrigin,
    MemoryMappedFile,
    CryptoStream,
    CryptoStreamMode,
    CipherMode,
    PaddingMode,
    Aes,
    ECDsa,
    ZipArchive,
    BrotliStream,
    Decimal,
    DES,
    TripleDES,
    RC2,
    GZipStream,
    DeflateStream,
    CompressionMode,
    PipeStream,
    Stream,
    TextWriter
} from "../dist/index.js";
import UTF8Encoding from "@jyostudio/text/dist/utf8-encoding.js";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

test("系统熵源失效时密钥生成与归档加密必须失败，不替换现有密钥", () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    const aes = new Aes(), rc2 = new RC2();
    const keys = [aes.key, rc2.key];
    try {
        for (const value of [undefined, { getRandomValues() { throw new Error("熵源故障"); } }]) {
            Object.defineProperty(globalThis, "crypto", { configurable: true, value });
            const error = /安全随机源|熵源故障/;
            assert.throws(() => new Aes(), error);
            assert.throws(() => new ECDsa("P-256"), error);
            assert.throws(() => { aes.keySize = 128; }, error);
            assert.throws(() => { rc2.keySize = 64; }, error);
            assert.deepEqual([aes.key, rc2.key], keys);
            for (const encryption of ["zipcrypto", "aes256"]) {
                assert.throws(() => {
                    const archive = new ZipArchive(new MemoryStream(), "create", true);
                    archive.addEntry("file", "test", { password: "fixture", encryption });
                    archive.close();
                }, error);
            }
        }
    } finally {
        if (original) Object.defineProperty(globalThis, "crypto", original);
        else delete globalThis.crypto;
    }
});

test("生产入口：Decimal 原始位、本地化和 Brotli 跨块互操作", () => {
    const value = new Decimal("7922816251426433759354395033.5");
    assert.deepEqual(Decimal.parse(value.toLocaleString("de-DE"), "de-DE").toBytes(), value.toBytes());
    const original = crypto.randomBytes(65536);
    const target = new MemoryStream();
    const stream = new BrotliStream(target, "compress", true, { quality: 5, lgwin: 22 });
    stream.write(original, 0, original.length);
    stream.flush();
    stream.write(original, 0, original.length);
    stream.close();
    const compressed = Buffer.from(target.toArray());
    assert.ok(compressed.length < 80000);
    assert.deepEqual(zlib.brotliDecompressSync(compressed), Buffer.concat([original, original]));
});

test("FileStream Node 路径：create/read/write/seek/setLength/append", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jyostudio-io-"));
    const file = path.join(dir, "data.bin");
    try {
        const stream = new FileStream(file, FileMode.create, FileAccess.readWrite);
        assert.equal(stream.canRead, true);
        assert.equal(stream.canWrite, true);
        assert.equal(stream.canSeek, true);
        assert.equal(stream.length, 0);
        stream.write(new Uint8Array([1, 2, 3, 4, 5]), 0, 5);
        stream.flush();
        assert.equal(stream.length, 5);
        assert.equal(stream.position, 5);

        stream.seek(1, SeekOrigin.begin);
        const buf = new Uint8Array(3);
        assert.equal(stream.read(buf, 0, 3), 3);
        assert.deepEqual(Array.from(buf), [2, 3, 4]);

        stream.setLength(2);
        assert.equal(stream.length, 2);
        assert.deepEqual(Array.from(fs.readFileSync(file)), [1, 2]);
        stream.close();
        assert.throws(() => stream.canRead);

        assert.throws(() => new FileStream(file, FileMode.createNew, FileAccess.write));

        const append = new FileStream(file, FileMode.append, FileAccess.write);
        append.write(new Uint8Array([9]), 0, 1);
        append.close();
        assert.deepEqual(Array.from(fs.readFileSync(file)), [1, 2, 9]);

        const ro = new FileStream(new URL("file://" + file), FileMode.open, FileAccess.read);
        const out = new Uint8Array(3);
        assert.equal(ro.read(out, 0, 3), 3);
        assert.deepEqual(Array.from(out), [1, 2, 9]);
        assert.throws(() => ro.write(new Uint8Array([0]), 0, 1));
        ro.close();

        const truncated = new FileStream(file, FileMode.truncate, FileAccess.readWrite);
        assert.equal(truncated.length, 0);
        truncated.close();
        assert.deepEqual(Array.from(fs.readFileSync(file)), []);

        assert.throws(() => new FileStream(path.join(dir, "missing.bin"), FileMode.open, FileAccess.readWrite), /ENOENT|no such file/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("FileStream openOrCreate 与只读模式", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jyostudio-io-"));
    const file = path.join(dir, "new.bin");
    try {
        const created = new FileStream(file, FileMode.openOrCreate, FileAccess.readWrite);
        created.write(new Uint8Array([7, 8]), 0, 2);
        created.close();

        const ro = new FileStream(file, FileMode.openOrCreate, FileAccess.read);
        const buf = new Uint8Array(2);
        assert.equal(ro.read(buf, 0, 2), 2);
        assert.deepEqual(Array.from(buf), [7, 8]);
        assert.equal(ro.canWrite, false);
        ro.close();
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("MemoryMappedFile.open 支持文件回写与共享内存", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jyostudio-io-"));
    const file = path.join(dir, "map.bin");
    try {
        fs.writeFileSync(file, new Uint8Array([10, 20, 30, 40]));
        const map = MemoryMappedFile.open(file);
        const view = map.createViewStream();
        view.seek(1, SeekOrigin.begin);
        view.write(new Uint8Array([99]), 0, 1);
        map.flush();
        assert.deepEqual(Array.from(fs.readFileSync(file)), [10, 99, 30, 40]);
        map.close();

        const shared = MemoryMappedFile.createNew(16, { shared: true });
        assert.equal(shared.buffer instanceof SharedArrayBuffer, true);
        const v = shared.createViewStream();
        v.write(new Uint8Array([1, 2, 3]), 0, 3);
        assert.deepEqual(Array.from(new Uint8Array(shared.buffer).subarray(0, 3)), [1, 2, 3]);
        shared.close();
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

function nativeRoundTrip(algorithm, key, iv, plain, mode = CipherMode.cbc, padding = PaddingMode.pkcs7) {
    const encrypted = new MemoryStream();
    const writer = CryptoStream.create(encrypted, CryptoStreamMode.write, algorithm, { key, iv, mode, padding, leaveOpen: true });
    writer.write(plain, 0, plain.length);
    writer.flushFinalBlock();
    const cipher = Uint8Array.from(encrypted.toArray());

    const reader = CryptoStream.create(new MemoryStream(cipher), CryptoStreamMode.read, algorithm, { key, iv, mode, padding, leaveOpen: true });
    const out = new Uint8Array(plain.length + 64);
    let total = 0;
    while (total < plain.length) {
        const n = reader.read(out, total, plain.length - total);
        if (n <= 0) break;
        total += n;
    }
    return { cipher, plain: out.slice(0, total) };
}

test("原生 AES 与 Node crypto 互操作（CBC/ECB/OFB/CFB8/CTR）", () => {
    const plain = encoder.encode("native aes compatibility ".repeat(30));
    for (const [keyLen, nodeName] of [[16, "aes-128-cbc"], [24, "aes-192-cbc"], [32, "aes-256-cbc"]]) {
        const key = Uint8Array.from({ length: keyLen }, (_, i) => i * 7 + 3);
        const iv = Uint8Array.from({ length: 16 }, (_, i) => i * 5 + 1);
        const { cipher, plain: back } = nativeRoundTrip("AES", key, iv, plain);
        const c = crypto.createCipheriv(nodeName, key, iv);
        const nodeCipher = Buffer.concat([c.update(plain), c.final()]);
        assert.deepEqual(Buffer.from(cipher), nodeCipher);
        assert.equal(decoder.decode(back), decoder.decode(plain));
    }

    const key = Uint8Array.from({ length: 32 }, (_, i) => i * 7 + 3);
    const iv = Uint8Array.from({ length: 16 }, (_, i) => i * 5 + 1);
    for (const [mode, nodeName] of [
        [CipherMode.cbc, "aes-256-cbc"], [CipherMode.ecb, "aes-256-ecb"],
        [CipherMode.ofb, "aes-256-ofb"], [CipherMode.cfb, "aes-256-cfb8"],
        [CipherMode.ctr, "aes-256-ctr"]
    ]) {
        const { cipher, plain: back } = nativeRoundTrip("AES", key, iv, plain, mode);
        const c = crypto.createCipheriv(nodeName, key, mode === CipherMode.ecb ? null : iv);
        const nodeCipher = Buffer.concat([c.update(plain), c.final()]);
        assert.deepEqual(Buffer.from(cipher), nodeCipher, `mode ${String(mode)}`);
        assert.equal(decoder.decode(back), decoder.decode(plain));
    }
});

test("原生 DES / TripleDES 与标准向量、Node crypto 互操作", () => {
    const plain = encoder.encode("des and triple des data ".repeat(20));
    const iv = Uint8Array.from({ length: 8 }, (_, i) => i * 3 + 1);

    // DES 已知向量（FIPS 46）
    const desKey = Uint8Array.from([0x13, 0x34, 0x57, 0x79, 0x9b, 0xbc, 0xdf, 0xf1]);
    const desPlain = Uint8Array.from([0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef]);
    const des = new DES();
    des.key = desKey;
    const desOut = Buffer.from(des.createCipher(true)(desPlain)).toString("hex");
    assert.equal(desOut, "85e813540f0ab405");
    assert.deepEqual(Buffer.from(des.createCipher(false)(Buffer.from(desOut, "hex"))), Buffer.from(desPlain));

    for (const [keyLen, nodeName] of [[16, "des-ede-cbc"], [24, "des-ede3-cbc"]]) {
        const key = Uint8Array.from({ length: keyLen }, (_, i) => i * 5 + 2);
        const { cipher, plain: back } = nativeRoundTrip("TripleDES", key, iv, plain);
        const c = crypto.createCipheriv(nodeName, key, iv);
        const nodeCipher = Buffer.concat([c.update(plain), c.final()]);
        assert.deepEqual(Buffer.from(cipher), nodeCipher);
        assert.equal(decoder.decode(back), decoder.decode(plain));
    }
});

test("原生 RC2 符合 RFC 2268 测试向量并支持往返", () => {
    const vectors = [
        { key: [0, 0, 0, 0, 0, 0, 0, 0], bits: 63, plain: [0, 0, 0, 0, 0, 0, 0, 0], cipher: "ebb773f993278eff" },
        { key: [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], bits: 64, plain: [0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff], cipher: "278b27e42e2f0d49" },
        { key: [0x30, 0, 0, 0, 0, 0, 0, 0], bits: 64, plain: [0x10, 0, 0, 0, 0, 0, 0, 0x01], cipher: "30649edf9be7d2c2" },
        { key: [0x88, 0xbc, 0xa9, 0x0e, 0x90, 0x87, 0x5a, 0x7f, 0x0f, 0x79, 0xc3, 0x84, 0x62, 0x7b, 0xaf, 0xb2], bits: 128, plain: [0, 0, 0, 0, 0, 0, 0, 0], cipher: "2269552ab0f85ca6" }
    ];
    for (const v of vectors) {
        const rc2 = new RC2();
        rc2.key = Uint8Array.from(v.key);
        rc2.effectiveKeyBits = v.bits;
        const pt = Uint8Array.from(v.plain);
        const ct = rc2.createCipher(true)(pt);
        assert.equal(Buffer.from(ct).toString("hex"), v.cipher);
        assert.deepEqual(Buffer.from(rc2.createCipher(false)(ct)), Buffer.from(pt));
    }

    const plain = encoder.encode("rc2 cbc data ".repeat(20));
    const { plain: back } = nativeRoundTrip("RC2", Uint8Array.from({ length: 16 }, (_, i) => i + 1), new Uint8Array(8), plain);
    assert.equal(decoder.decode(back), decoder.decode(plain));
});

test("CryptoStream 原生填充模式", () => {
    const key = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
    const iv = Uint8Array.from({ length: 16 }, (_, i) => i + 9);
    const plain = encoder.encode("padding modes test ".repeat(9));
    for (const padding of [PaddingMode.pkcs7, PaddingMode.zeros, PaddingMode.ansix923, PaddingMode.iso10126]) {
        const { plain: back } = nativeRoundTrip("AES", key, iv, plain, CipherMode.cbc, padding);
        assert.equal(decoder.decode(back), decoder.decode(plain));
    }
    const aligned = plain.slice(0, 32);
    const { plain: back } = nativeRoundTrip("AES", key, iv, aligned, CipherMode.cbc, PaddingMode.none);
    assert.equal(decoder.decode(back), decoder.decode(aligned));
    assert.throws(() => nativeRoundTrip("AES", key, iv, plain.slice(0, 31), CipherMode.cbc, PaddingMode.none));
});

test("GZipStream / DeflateStream 与 Node zlib 互操作", () => {
    const raw = encoder.encode("native compression compatibility ".repeat(100));
    for (const [Cls, encode, decode] of [
        [GZipStream, zlib.gunzipSync, zlib.gzipSync],
        [DeflateStream, zlib.inflateRawSync, zlib.deflateRawSync]
    ]) {
        const target = new MemoryStream();
        const stream = new Cls(target, CompressionMode.compress, true);
        stream.write(raw, 0, raw.length);
        stream.close();
        const packed = Uint8Array.from(target.toArray());
        assert.equal(Buffer.compare(encode(Buffer.from(packed)), Buffer.from(raw)), 0);

        const zpacked = new Uint8Array(decode(Buffer.from(raw)));
        const inflater = new Cls(new MemoryStream(zpacked), CompressionMode.decompress, true);
        const out = new Uint8Array(raw.length + 128);
        let total = 0;
        while (total < raw.length) {
            const n = inflater.read(out, total, raw.length - total);
            if (n <= 0) break;
            total += n;
        }
        assert.equal(decoder.decode(out.subarray(0, total)), decoder.decode(raw));
    }
});

test("Stream.from / pipeTo 自动适配 Node Readable 与 Writable", async () => {
    const readable = Readable.from([Buffer.from([1, 2]), "AB", Buffer.from([9])]);
    const stream = Stream.from(readable);
    const chunks = [];
    for await (const chunk of stream.toAsyncIterable({ bufferSize: 4 })) {
        chunks.push(...Array.from(chunk));
    }
    assert.deepEqual(chunks, [1, 2, 65, 66, 9]);

    const memory = new MemoryStream();
    memory.write(new Uint8Array([5, 6, 7]), 0, 3);
    memory.position = 0;
    const received = [];
    const writable = new Writable({
        write(chunk, _encoding, callback) {
            received.push(...Array.from(chunk));
            callback();
        }
    });
    await memory.pipeTo(writable);
    assert.deepEqual(received, [5, 6, 7]);

    const pass = new PassThrough();
    memory.position = 0;
    await memory.pipeTo(pass);
    const passChunks = [];
    for await (const chunk of pass) passChunks.push(...Array.from(chunk));
    assert.deepEqual(passChunks, [5, 6, 7]);
});

test("Stream.from 支持 Node Duplex 与 Web TransformStream 双向适配", async () => {
    const duplexSource = new PassThrough();
    const duplex = Stream.from(duplexSource);
    const reading = duplex.readAsync(new Uint8Array(4), 0, 4);
    await duplex.writeAsync(new Uint8Array([1, 2, 3, 4]), 0, 4);
    const got = await reading;
    assert.deepEqual(Array.from(got), [1, 2, 3, 4]);
    await duplex.closeAsync();

    if (typeof TransformStream !== "undefined") {
        const transform = new TransformStream();
        const ts = Stream.from(transform);
        const read = ts.readAsync(new Uint8Array(3), 0, 3);
        await ts.writeAsync(new Uint8Array([5, 6, 7]), 0, 3);
        assert.deepEqual(Array.from(await read), [5, 6, 7]);
        await ts.closeAsync();
    }
});

test("AES CFB feedbackSize=128 与 Node aes-256-cfb 互操作", () => {
    const key = Uint8Array.from({ length: 32 }, (_, i) => i * 3 + 1);
    const iv = Uint8Array.from({ length: 16 }, (_, i) => i + 2);
    const plain = encoder.encode("cfb128 compatibility ".repeat(20));
    const aes = new Aes();
    aes.key = key;
    aes.iv = iv;
    aes.mode = CipherMode.cfb;
    aes.feedbackSize = 128;
    const encrypted = aes.createEncryptor().transformFinalBlock(plain);
    const c = crypto.createCipheriv("aes-256-cfb", key, iv);
    const nodeCipher = Buffer.concat([c.update(plain), c.final()]);
    assert.deepEqual(Buffer.from(encrypted), nodeCipher);
    const decrypted = aes.createDecryptor().transformFinalBlock(encrypted);
    assert.equal(decoder.decode(decrypted), decoder.decode(plain));
});

test("FileStream.open 统一接受 Node 路径并自动适配", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jyostudio-io-"));
    const file = path.join(dir, "open.bin");
    try {
        const writer = await FileStream.open(file, { mode: FileMode.create, access: FileAccess.readWrite });
        writer.write(new Uint8Array([4, 5, 6]), 0, 3);
        await writer.closeAsync();
        const reader = await FileStream.open(file);
        const buf = new Uint8Array(3);
        assert.equal(reader.read(buf, 0, 3), 3);
        assert.deepEqual(Array.from(buf), [4, 5, 6]);
        reader.close();
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test("PipeStream 对端关闭 EOF 与高水位背压", async () => {
    const [a, b] = PipeStream.createPair({ highWaterMark: 4 });
    await a.writeAsync(new Uint8Array([1, 2, 3, 4, 5]), 0, 5);
    let resolved = false;
    const pending = a.writeAsync(new Uint8Array([6]), 0, 1).then(() => { resolved = true; });
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(resolved, false);
    const buf = new Uint8Array(8);
    const got = await b.readAsync(buf, 0, 8);
    assert.deepEqual(Array.from(got), [1, 2, 3, 4, 5]);
    await pending;
    assert.equal(resolved, true);
    a.close();
    const last = await b.readAsync(buf, 0, 8);
    assert.deepEqual(Array.from(last), [6]);
    const eof = await b.readAsync(buf, 0, 8);
    assert.equal(eof.length, 0);
    b.close();
});

test("PipeStream 在 Node MessageChannel 下工作", async () => {
    const [a, b] = PipeStream.createPair();
    a.write(new Uint8Array([1, 2, 3, 4]), 0, 4);
    const buf = new Uint8Array(4);
    const result = await b.readAsync(buf, 0, 4);
    assert.deepEqual(Array.from(result), [1, 2, 3, 4]);
    a.close();
    b.close();
});

test("Stream.from 按 bufferSize 拆分大块并保持数据完整", async () => {
    async function* source() {
        yield Uint8Array.from({ length: 100 }, (_, index) => index);
    }
    const stream = Stream.from(source(), { bufferSize: 16 });
    const buffer = new Uint8Array(64);
    const sizes = [];
    const received = [];
    for (;;) {
        const chunk = await stream.readAsync(buffer, 0, buffer.length);
        if (chunk.length === 0) break;
        sizes.push(chunk.length);
        received.push(...chunk);
    }
    assert.deepEqual(sizes, [16, 16, 16, 16, 16, 16, 4]);
    assert.equal(received.length, 100);
    assert.deepEqual(received, Array.from({ length: 100 }, (_, index) => index));
    assert.throws(() => Stream.from(source(), { bufferSize: 0 }), RangeError);
});

test("TextWriter.null.encoding 返回可用编码", () => {
    assert.equal(TextWriter.null.encoding.webName, "utf-8");
});

test("FileStream.open 只把 NotFoundError 当作不存在的文件", async () => {
    const denied = {
        async getFile() {
            throw new DOMException("permission denied", "NotAllowedError");
        }
    };
    await assert.rejects(
        FileStream.open(denied, { mode: FileMode.create, access: FileAccess.readWrite }),
        error => error?.name === "NotAllowedError"
    );
    let calls = 0;
    const missing = {
        async getFile() {
            calls++;
            throw new DOMException("missing", "NotFoundError");
        },
        async createWritable() {
            return {
                async write() { },
                async close() { },
                async abort() { }
            };
        }
    };
    const created = await FileStream.open(missing, { mode: FileMode.createNew, access: FileAccess.readWrite });
    assert.equal(calls, 1);
    await created.closeAsync();
});
