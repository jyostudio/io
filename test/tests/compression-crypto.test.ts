import { describe, it, expect } from "../runner";
import {
    Aes,
    CipherMode,
    CompressionMode,
    CryptoStream,
    CryptoStreamMode,
    DES,
    DeflateStream,
    GZipStream,
    MemoryStream,
    PaddingMode,
    RC2,
    TripleDES,
    type CryptoTransform
} from "../../src/index";

function readAll(stream: { read(buffer: Uint8Array, offset: number, count: number): number }, chunkSize = 17): Uint8Array {
    const chunks: number[] = [];
    const buf = new Uint8Array(chunkSize);
    while (true) {
        const n = stream.read(buf, 0, buf.length);
        if (n <= 0) break;
        for (let i = 0; i < n; i++) chunks.push(buf[i]);
    }
    return new Uint8Array(chunks);
}

function toHex(bytes: Uint8Array): string {
    return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

describe("GZipStream / DeflateStream 类测试", () => {
    it("GZipStream 应该支持压缩与解压往返", () => {
        const raw = textEncoder.encode("hello gzip stream! ".repeat(100));
        const target = new MemoryStream();
        const gzip = new GZipStream(target, CompressionMode.compress, true);
        gzip.write(raw.subarray(0, 50), 0, 50);
        gzip.write(raw.subarray(50), 0, raw.length - 50);
        gzip.close();

        const packed = Uint8Array.from(target.toArray());
        expect(packed[0]).toBe(0x1f);
        expect(packed[1]).toBe(0x8b);

        const source = new MemoryStream(packed);
        const gunzip = new GZipStream(source, CompressionMode.decompress, true);
        const restored = readAll(gunzip);
        expect(restored.length).toBe(raw.length);
        expect(textDecoder.decode(restored)).toBe(textDecoder.decode(raw));
        expect(() => gunzip.write(new Uint8Array([1]), 0, 1)).toThrow();
        gunzip.close();
    });

    it("DeflateStream 应该支持压缩与解压往返以及模式校验", () => {
        const raw = textEncoder.encode("deflate stream data ".repeat(80));
        const target = new MemoryStream();
        const deflate = new DeflateStream(target, CompressionMode.compress, true);
        expect(() => deflate.read(new Uint8Array(1), 0, 1)).toThrow();
        deflate.write(raw, 0, raw.length);
        deflate.close();

        const packed = Uint8Array.from(target.toArray());
        expect(packed.length).toBeGreaterThan(0);
        const inflate = new DeflateStream(new MemoryStream(packed), CompressionMode.decompress, true);
        const restored = readAll(inflate);
        expect(textDecoder.decode(restored)).toBe(textDecoder.decode(raw));
        expect(() => inflate.write(new Uint8Array([1]), 0, 1)).toThrow();
        expect(() => inflate.length).toThrow();
        inflate.close();
    });
});

function xorTransform(key: number): CryptoTransform {
    return {
        transformBlock(input: Uint8Array): Uint8Array {
            const out = new Uint8Array(input.length);
            for (let i = 0; i < input.length; i++) out[i] = input[i] ^ key;
            return out;
        },
        transformFinalBlock(): Uint8Array {
            return new Uint8Array(0);
        }
    };
}

function nativeRoundTrip(algorithm: string, key: Uint8Array, iv: Uint8Array, raw: Uint8Array, mode: CipherMode | string = CipherMode.cbc, padding: PaddingMode | string = PaddingMode.pkcs7): Uint8Array {
    const encrypted = new MemoryStream();
    const writer = CryptoStream.create(encrypted, CryptoStreamMode.write, algorithm, { key, iv, mode, padding, leaveOpen: true });
    writer.write(raw, 0, raw.length);
    writer.flushFinalBlock();
    const cipher = Uint8Array.from(encrypted.toArray());

    const reader = CryptoStream.create(new MemoryStream(cipher), CryptoStreamMode.read, algorithm, { key, iv, mode, padding, leaveOpen: true });
    return readAll(reader);
}

describe("CryptoStream 类测试", () => {
    it("应该支持同步转换器写入加密与读取解密", () => {
        const raw = textEncoder.encode("secret message for crypto stream ".repeat(50));
        const target = new MemoryStream();
        const writer = new CryptoStream(target, xorTransform(0x5a), CryptoStreamMode.write, true);
        expect(writer.canWrite).toBe(true);
        expect(writer.canRead).toBe(false);
        writer.write(raw, 0, raw.length);
        writer.flushFinalBlock();
        const cipher = Uint8Array.from(target.toArray());
        expect(cipher.length).toBe(raw.length);
        expect(cipher[0]).toBe(raw[0] ^ 0x5a);
        expect(() => writer.write(new Uint8Array([1]), 0, 1)).toThrow();
        writer.close();

        const reader = new CryptoStream(new MemoryStream(cipher), xorTransform(0x5a), CryptoStreamMode.read, true);
        expect(reader.canRead).toBe(true);
        expect(reader.canWrite).toBe(false);
        const restored = readAll(reader, 31);
        expect(textDecoder.decode(restored)).toBe(textDecoder.decode(raw));
        reader.close();
    });

    it("应该支持异步转换器", async () => {
        const raw = textEncoder.encode("async crypto ".repeat(30));
        const asyncTransform: CryptoTransform = {
            async transformBlock(input: Uint8Array): Promise<Uint8Array> {
                const out = new Uint8Array(input.length);
                for (let i = 0; i < input.length; i++) out[i] = input[i] ^ 0x33;
                return out;
            },
            async transformFinalBlock(): Promise<Uint8Array> {
                return new Uint8Array(0);
            }
        };
        const target = new MemoryStream();
        const writer = new CryptoStream(target, asyncTransform, CryptoStreamMode.write, true);
        expect(() => writer.write(new Uint8Array([1]), 0, 1)).toThrow();
        await writer.writeAsync(raw, 0, raw.length);
        await writer.flushFinalBlockAsync();
        const cipher = Uint8Array.from(target.toArray());

        const reader = new CryptoStream(new MemoryStream(cipher), asyncTransform, CryptoStreamMode.read, true);
        const restored = await reader.readAsync(new Uint8Array(raw.length), 0, raw.length);
        expect(textDecoder.decode(restored)).toBe(textDecoder.decode(raw));
    });

    it("原生 AES/DES/TripleDES/RC2 应该支持往返与算法实例", () => {
        const raw = textEncoder.encode("native algorithms data ".repeat(20));
        const aesKey = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
        const aesIv = Uint8Array.from({ length: 16 }, (_, i) => i + 11);
        expect(textDecoder.decode(nativeRoundTrip("AES", aesKey, aesIv, raw))).toBe(textDecoder.decode(raw));

        const desKey = Uint8Array.from({ length: 8 }, (_, i) => i * 9 + 3);
        const desIv = Uint8Array.from({ length: 8 }, (_, i) => i + 5);
        expect(textDecoder.decode(nativeRoundTrip("DES", desKey, desIv, raw))).toBe(textDecoder.decode(raw));

        const tripleDesKey = Uint8Array.from({ length: 24 }, (_, i) => i * 7 + 1);
        expect(textDecoder.decode(nativeRoundTrip("TripleDES", tripleDesKey, desIv, raw))).toBe(textDecoder.decode(raw));

        const rc2Key = Uint8Array.from({ length: 16 }, (_, i) => i * 3 + 1);
        expect(textDecoder.decode(nativeRoundTrip("RC2", rc2Key, desIv, raw))).toBe(textDecoder.decode(raw));

        const aes = new Aes();
        aes.key = aesKey;
        aes.iv = aesIv;
        const encrypted = new MemoryStream();
        const writer = new CryptoStream(encrypted, aes.createEncryptor(), CryptoStreamMode.write, true);
        writer.write(raw, 0, raw.length);
        writer.flushFinalBlock();
        const reader = new CryptoStream(new MemoryStream(Uint8Array.from(encrypted.toArray())), aes.createDecryptor(), CryptoStreamMode.read, true);
        expect(textDecoder.decode(readAll(reader))).toBe(textDecoder.decode(raw));
    });

    it("对称 CryptoStream 应该逐块流式输出并在最终块完成填充", () => {
        const key = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
        const iv = Uint8Array.from({ length: 16 }, (_, i) => i + 2);
        const target = new MemoryStream();
        const writer = CryptoStream.create(target, CryptoStreamMode.write, "AES", { key, iv, leaveOpen: true });
        writer.write(new Uint8Array(32), 0, 32);
        expect(target.length).toBe(32);
        writer.flushFinalBlock();
        expect(target.length).toBe(48);

        const aes = new Aes();
        aes.key = key;
        aes.iv = iv;
        aes.mode = CipherMode.cfb;
        aes.feedbackSize = 128;
        const raw = textEncoder.encode("feedback size test ".repeat(5));
        const encryptTarget = new MemoryStream();
        const encryptWriter = new CryptoStream(encryptTarget, aes.createEncryptor(), CryptoStreamMode.write, true);
        encryptWriter.write(raw, 0, raw.length);
        encryptWriter.flushFinalBlock();
        const cipher = Uint8Array.from(encryptTarget.toArray());
        const decryptReader = new CryptoStream(new MemoryStream(cipher), aes.createDecryptor(), CryptoStreamMode.read, true);
        const plain = readAll(decryptReader);
        expect(textDecoder.decode(plain)).toBe(textDecoder.decode(raw));
    });

    it("AES-256-ECB 无填充应该符合 NIST 向量", () => {
        const key = Uint8Array.from({ length: 32 }, (_, i) => i);
        const plain = Uint8Array.from([0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff]);
        const target = new MemoryStream();
        const writer = CryptoStream.create(target, CryptoStreamMode.write, "AES", {
            key,
            iv: new Uint8Array(16),
            mode: CipherMode.ecb,
            padding: PaddingMode.none,
            leaveOpen: true
        });
        writer.write(plain, 0, plain.length);
        writer.flushFinalBlock();
        expect(toHex(Uint8Array.from(target.toArray()))).toBe("8ea2b7ca516745bfeafc49904b496089");
    });

    it("应该支持 AES 的 CBC/ECB/OFB/CFB/CTR 模式与多种填充模式", () => {
        const raw = textEncoder.encode("mode and padding coverage ".repeat(7));
        const key = Uint8Array.from({ length: 16 }, (_, i) => i * 5 + 1);
        const iv = Uint8Array.from({ length: 16 }, (_, i) => i + 7);
        for (const mode of [CipherMode.cbc, CipherMode.ecb, CipherMode.ofb, CipherMode.cfb, CipherMode.ctr]) {
            expect(textDecoder.decode(nativeRoundTrip("AES", key, iv, raw, mode))).toBe(textDecoder.decode(raw));
        }
        for (const padding of [PaddingMode.pkcs7, PaddingMode.zeros, PaddingMode.ansix923, PaddingMode.iso10126]) {
            const restored = nativeRoundTrip("AES", key, iv, raw, CipherMode.cbc, padding);
            const expected = new Uint8Array(padding === PaddingMode.zeros ? Math.ceil(raw.length / 16) * 16 : raw.length);
            expected.set(raw);
            expect(restored.length).toBe(expected.length);
            expect(toHex(restored)).toBe(toHex(expected));
        }
        const aligned = raw.slice(0, 32);
        expect(textDecoder.decode(nativeRoundTrip("AES", key, iv, aligned, CipherMode.cbc, PaddingMode.none))).toBe(textDecoder.decode(aligned));

        expect(() => nativeRoundTrip("AES", key, iv, raw.slice(0, 31), CipherMode.cbc, PaddingMode.none)).toThrow();
    });

    it("RC2 应该符合 RFC 2268 测试向量", () => {
        const rc2 = new RC2();
        rc2.key = new Uint8Array(8);
        rc2.effectiveKeyBits = 63;
        expect(toHex(rc2.createCipher(true)(new Uint8Array(8)))).toBe("ebb773f993278eff");

        const rc2b = new RC2();
        rc2b.key = new Uint8Array(8).fill(0xff);
        rc2b.effectiveKeyBits = 64;
        expect(toHex(rc2b.createCipher(true)(new Uint8Array(16).fill(0xff).slice(0, 8)))).toBe("278b27e42e2f0d49");
    });
});
