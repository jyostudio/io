import { describe, it, expect } from "../runner";
import MemoryStream from "../../src/core/memory-stream";
import ZipArchive from "../../src/compression/zip-archive";
import { buildStrongExtra, parseStrongExtra, strongHeaderLength, StrongDecryptor, StrongEncryptor } from "../../src/compression/zip-strong";

const password = new TextEncoder().encode("test");
class ForwardOnly extends MemoryStream {
    public override get canSeek(): boolean { return false; }
    public override read(buffer: Uint8Array, offset: number, count: number): number {
        return super.read(buffer, offset, Math.min(count, 7));
    }
}

function readEntry(archive: ZipArchive, name: string): Uint8Array {
    const entry = archive.getEntry(name)!;
    const stream = entry.open();
    const chunks = new MemoryStream();
    const buffer = new Uint8Array(7);
    for (let n; (n = stream.read(buffer, 0, buffer.length));) chunks.write(buffer, 0, n);
    stream.close();
    return Uint8Array.from(chunks.toArray());
}
function hex(text: string): Uint8Array {
    return Uint8Array.from(text.match(/../g)!, value => parseInt(value, 16));
}

describe("PKWARE SES 单密码 AES", () => {
    it("归档保留真实方法、版本 5.1、标志与中央目录 0x0017，拒绝证书及损坏数据", () => {
        for (const bits of [128, 192, 256] as const) {
            const target = new MemoryStream();
            const archive = ZipArchive.create(target, true, { password, encryption: `strong-${bits}` });
            archive.addEntry("x", "0123456789abcdef", "none");
            archive.close();
            const bytes = Uint8Array.from(target.toArray());
            const v = new DataView(bytes.buffer);
            const central = v.getUint32(bytes.length - 6, true);
            expect(v.getUint16(4, true)).toBe(51);
            expect(v.getUint16(central + 6, true)).toBe(51);
            expect(v.getUint16(6, true) & 65).toBe(65);
            expect(v.getUint16(central + 8, true) & 65).toBe(65);
            expect(v.getUint16(8, true)).toBe(0);
            expect(v.getUint16(28, true)).toBe(0);
            expect(v.getUint32(18, true)).toBe(102 + 32);
            expect(bytes.subarray(central + 47, central + 59).join()).toBe(buildStrongExtra(bits).join());
            const reader = new ZipArchive(bytes, "read", true, { password });
            expect(reader.entries[0].encryption).toBe(`strong${bits}`);
            expect(reader.entries[0].aesVersion).toBe(undefined);
            expect(() => reader.entries[0].open("wrong")).toThrow();
            expect(new TextDecoder().decode(readEntry(reader, "x"))).toBe("0123456789abcdef");
            reader.close();
            for (const offset of [4, 6, 31 + 28, central - 17, central + 8, central + 57]) {
                const bad = bytes.slice();
                bad[offset] ^= offset === 4 ? 16 : offset === 6 || offset === central + 8 ? 64 : 2;
                expect(() => readEntry(new ZipArchive(bad, "read", true, { password }), "x")).toThrow();
            }
        }
    });

    it("非定位输出及顺序读取支持 Store、Deflate、空条目和 ZIP64 描述符", () => {
        for (const target of [new ForwardOnly(), new MemoryStream()]) {
            const archive = ZipArchive.create(target, true, { password, encryption: "ses-aes-192" });
            const data = Uint8Array.from({ length: 16401 }, (_, i) => i);
            archive.addEntry("store", data, "none");
            const stream = archive.createEntry("deflate", "optimal").open();
            stream.write(data, 0, 5);
            stream.flush();
            stream.write(data, 5, data.length - 5);
            stream.close();
            archive.addEntry("empty", "", "none");
            archive.close();
            const bytes = Uint8Array.from(target.toArray());
            const reader = new ZipArchive(bytes, "read", true, { password });
            const names: string[] = [];
            for (const entry of ZipArchive.readSequential(new ForwardOnly(bytes), { password })) {
                names.push(entry.fullName);
                expect(entry.encryption).toBe("strong192");
                const expected = entry.fullName === "empty" ? "" : data.join();
                const out: number[] = [];
                for (const part of entry.data) out.push(...part);
                expect(out.join()).toBe(expected);
                expect(readEntry(reader, entry.fullName).join()).toBe(expected);
                expect(entry.uncompressedSize).toBe(out.length);
            }
            expect(names.join()).toBe("store,deflate,empty");
            reader.close();
        }
    });

    it("分卷及更新模式支持 SES，切换到 WinZip AES 后移除 SES 元数据", () => {
        const split = ZipArchive.createSplit(400, { forceZip64: true, password, encryption: "strong256" });
        const data = new Uint8Array(1025).fill(71);
        split.addEntry("test", data, "none");
        split.close();
        const reader = ZipArchive.openVolumes(split.volumes, { password });
        expect(readEntry(reader, "test").join()).toBe(data.join());
        reader.close();
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true, { password, encryption: "strong128" });
        archive.addEntry("a", "abc", "optimal");
        archive.addEntry("b", "xyz", "none");
        archive.close();
        target.position = 0;
        const edit = new ZipArchive(target, "update", true, { password });
        const writer = edit.getEntry("a")!.open();
        writer.write(Uint8Array.of(65), 0, 1);
        writer.close();
        edit.getEntry("b")!.encrypt(password, "aes128");
        edit.close();
        const result = new ZipArchive(Uint8Array.from(target.toArray()), "read", true, { password });
        expect(result.entries[0].encryption).toBe("strong128");
        expect(result.entries[1].encryption).toBe("aes128");
        expect(new TextDecoder().decode(readEntry(result, "a"))).toBe("Abc");
        expect(new TextDecoder().decode(readEntry(result, "b"))).toBe("xyz");
        result.close();
    });
    it("独立 OpenSSL AES-256-CBC 向量：两块校验数据，显式和隐式 IV", () => {
        // Generated separately with node:crypto SHA1 + createCipheriv and node:zlib CRC32.
        // RD = 32 x 0x0d; VData = 28 x 0x19; file = 'SES interoperability'.
        const vectors = [
            ["1000000102030405060708090a0b0c0d0e0f6000000003001066000101003000" +
                "b778d35ba33a5666a033d1f8c7e4009636ea371d21930acdaa63c19683c9201de64aa31277d66dff442ee09f6cd5d144" +
                "0000000020005237e7f05ec81626abba43ac634edb2fd6c34ad1aaa9d4a3cb966f19c0cd7d40",
            "85cf994eca6db79c455f4209ba6fd9d0c0626eee18410db921353e4b567256fa"],
            ["00006000000003001066000101003000" +
                "4d6a73d2490e49df96ac8c0d17090c8d2dbb10cd5d7a008dc4859139bcd37f8c4f0595aa4f2f3ca7a0fb941306deca52" +
                "0000000020002779bdd7d063c47b1bc6577dfc451a2d666de8924f90608480e3903c7901e8d7",
            "826da01f585349e8fe254f72f8e1ed0169dc2b561bd34a3c3fc269e98908b2bf"]
        ];
        for (const [header, body] of vectors) {
            const dec = new StrongDecryptor(password, 256, hex(header), 1351970707, 20);
            const data = Uint8Array.of(...dec.update(hex(body)), ...dec.finish());
            expect(new TextDecoder().decode(data)).toBe("SES interoperability");
        }
    });

    it("三个 AES 位宽：零长度、完整块、跨块和分段输入", () => {
        for (const bits of [128, 192, 256] as const) {
            const extra = buildStrongExtra(bits);
            expect(extra[0]).toBe(0x17);
            expect(parseStrongExtra(extra.subarray(4))).toBe(bits);
            for (const length of [0, 1, 15, 16, 17, 31, 32, 33, 1025]) {
                const plain = Uint8Array.from({ length }, (_, i) => i);
                const enc = new StrongEncryptor(password, bits);
                const body = Uint8Array.of(...enc.update(plain.subarray(0, 7)), ...enc.update(plain.subarray(7)), ...enc.finish());
                const packed = Uint8Array.of(0, ...enc.header, ...body);
                expect(strongHeaderLength((p, n) => packed.subarray(p, p + n), 1, packed.length - 1)).toBe(enc.header.length);
                const dec = new StrongDecryptor(password, bits, enc.header, 0, length);
                const result: number[] = [];
                for (let i = 0; i < body.length; i += 3) result.push(...dec.update(body.subarray(i, i + 3)));
                result.push(...dec.finish());
                expect(result.join()).toBe(plain.join());
                expect(() => dec.finish()).toThrow();
            }
        }
    });

    it("拒绝错误密码、损坏的头、证书标记、截断和错误填充", () => {
        const enc = new StrongEncryptor(password, 128);
        const h = enc.header;
        const extra = buildStrongExtra(128).subarray(4);
        extra[6] = 2;
        expect(() => parseStrongExtra(extra)).toThrow();
        expect(() => new StrongDecryptor(new Uint8Array(1), 128, h, 0, 0)).toThrow();
        expect(() => new StrongDecryptor(password, 256, h, 0, 0)).toThrow();
        for (const at of [0, 18, 22, 24, 26, 28, 30, 80, 84, 86]) {
            const damaged = h.slice();
            damaged[at] ^= 1;
            expect(() => new StrongDecryptor(password, 128, damaged, 0, 0)).toThrow();
        }
        expect(() => strongHeaderLength((p, n) => h.subarray(p, p + n), 0, h.length + 15)).toThrow();
        const body = Uint8Array.of(...enc.update(new Uint8Array(16)), ...enc.finish());
        body[15] ^= 16;
        for (const data of [body, body.subarray(1)]) {
            const dec = new StrongDecryptor(password, 128, h, 0, 16);
            dec.update(data);
            expect(() => dec.finish()).toThrow();
        }
    });
});
