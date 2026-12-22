import { describe, it, expect } from "../runner";
import MemoryStream from "../../src/core/memory-stream";
import SeekOrigin from "../../src/core/seek-origin";
import Stream from "../../src/core/stream";
import ZipArchive, { ZipArchiveMode, type ZipArchiveOptions } from "../../src/compression/zip-archive";
import { crc32 } from "../../src/compression/deflate-codec";
import { RSA } from "../../src/crypto/asymmetric/rsa";
import { createStrongRecipient, type StrongCertificateRecipient } from "../../src/compression/zip-strong";
import {
    buildZip64EndV2,
    buildZip64Locator,
    decodeCentralDirectory,
    encodeCentralDirectory,
    parseZip64EndV2,
    type ParsedZip64EndV2,
    type ZipCentralDirectoryEncryptionInfo
} from "../../src/compression/zip-cd-crypto";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const rsaMain = new RSA(1024);
const rsaOther = new RSA(1024);
const recipientMain: StrongCertificateRecipient = createStrongRecipient(rsaMain);

/** 把文本按 UTF-8 编码为字节数组。 */
function bytes(text: string): Uint8Array {
    return encoder.encode(text);
}

/** 把字节数组按 UTF-8 解码为字符串。 */
function text(data: Uint8Array): string {
    return decoder.decode(data);
}

/** 拼接多个字节数组为一个连续数组。 */
function joinBytes(...parts: Uint8Array[]): Uint8Array {
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
}

/** 判断字节数组 a 是否包含连续子序列 b。 */
function containsBytes(a: Uint8Array, b: Uint8Array): boolean {
    if (b.length === 0)
        return true;
    outer: for (let i = 0; i + b.length <= a.length; i++) {
        for (let j = 0; j < b.length; j++) {
            if (a[i + j] !== b[j])
                continue outer;
        }
        return true;
    }
    return false;
}

/** 判断两个字节数组是否逐字节相等。 */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
    return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** 创建匹配字节数组视图的 DataView。 */
function view(data: Uint8Array): DataView {
    return new DataView(data.buffer, data.byteOffset, data.byteLength);
}

/** 读取小端 16 位无符号整数。 */
function readU16(data: Uint8Array, offset: number): number {
    return view(data).getUint16(offset, true);
}

/** 读取小端 32 位无符号整数。 */
function readU32(data: Uint8Array, offset: number): number {
    return view(data).getUint32(offset, true);
}

/** 读取小端 64 位无符号整数并转换安全整数。 */
function readU64(data: Uint8Array, offset: number): number {
    return Number(view(data).getBigUint64(offset, true));
}

/** 写出小端 16 位无符号整数。 */
function writeU16(data: Uint8Array, offset: number, value: number): void {
    view(data).setUint16(offset, value, true);
}

/** 写出小端 32 位无符号整数。 */
function writeU32(data: Uint8Array, offset: number, value: number): void {
    view(data).setUint32(offset, value, true);
}

/** 检查所有字节是否均为零。 */
function allZero(data: Uint8Array): boolean {
    return data.every(value => value === 0);
}

/** 断言条件成立，否则抛出带中文说明的错误。 */
function ensure(condition: boolean, message: string): void {
    if (!condition)
        throw new Error(message);
}

/** 断言动作抛出匹配模式的中文错误。 */
function expectError(action: () => unknown, pattern: RegExp): void {
    let caught: unknown = null;
    try {
        action();
    }
    catch (error) {
        caught = error;
    }
    expect(caught instanceof Error).toBe(true);
    ensure(pattern.test((caught as Error).message), `错误信息不匹配 ${pattern}：${(caught as Error).message}`);
}

/** 读取条目流或归档流的全部剩余字节并释放流。 */
function readAll(stream: Stream): Uint8Array {
    const chunks: Uint8Array[] = [];
    let total = 0;
    const buffer = new Uint8Array(4096);
    try {
        while (true) {
            const count = stream.read(buffer, 0, buffer.length);
            if (count <= 0)
                break;
            const chunk = buffer.slice(0, count);
            chunks.push(chunk);
            total += count;
        }
    }
    finally {
        stream[Symbol.dispose]();
    }
    return joinBytes(...chunks);
}

/** 模拟不可定位且按 7 字节小块读取的前向流。 */
class ForwardOnly extends MemoryStream {
    /** 该流不支持随机定位。 */
    public override get canSeek(): boolean { return false; }
    /**
     * 每次最多读取 count 与 7 的较小值，覆盖非 seekable 创建与输入路径。
     * @param buffer 接收读取结果的缓冲区。
     * @param offset 缓冲区起始偏移。
     * @param count 请求读取的最大字节数。
     */
    public override read(buffer: Uint8Array, offset: number, count: number): number {
        return super.read(buffer, offset, Math.min(count, 7));
    }
}

/** 定位归档 EOCD、ZIP64 定位器与 v2 结束记录并解析关键字段。 */
interface EndLayout {
    /** 经典 EOCD 起始全局偏移。 */
    eocdOffset: number;
    /** ZIP64 EOCD 定位器起始全局偏移。 */
    locatorOffset: number;
    /** ZIP64 EOCD v2 记录起始全局偏移。 */
    zip64Offset: number;
    /** 解析后的 ZIP64 EOCD v2 内容。 */
    parsed: ParsedZip64EndV2;
    /** 中央目录区域全局起始偏移。 */
    centralStart: number;
    /** 中央目录区域字节长度（含 Archive Decryption Header）。 */
    centralSize: number;
    /** 中央目录加密信息。 */
    info: ZipCentralDirectoryEncryptionInfo;
}

/** 从归档末尾向前定位 EOCD 签名并确认注释长度与结尾一致。 */
function findEocdOffset(data: Uint8Array): number {
    for (let i = data.length - 22; i >= 0; i--) {
        if (readU32(data, i) !== 0x06054b50)
            continue;
        if (i + 22 + readU16(data, i + 20) === data.length)
            return i;
    }
    throw new Error("测试归档缺少有效 EOCD。");
}

/** 解析中央目录加密归档的 ZIP64 EOCD v2、定位器、经典 EOCD 与中央目录区域。 */
function readEndLayout(data: Uint8Array): EndLayout {
    const eocdOffset = findEocdOffset(data);
    const locatorOffset = eocdOffset - 20;
    ensure(locatorOffset >= 0 && readU32(data, locatorOffset) === 0x07064b50, "EOCD 前缺少 ZIP64 定位器。");
    const zip64Offset = readU64(data, locatorOffset + 8);
    const recordSize = readU64(data, zip64Offset + 4);
    const parsed = parseZip64EndV2(data.subarray(zip64Offset, zip64Offset + 12 + recordSize));
    ensure(parsed.encryptedDirectory !== undefined, "ZIP64 EOCD v2 缺少中央目录加密信息。");
    const centralSize = parsed.centralDirectorySize;
    const centralStart = parsed.centralDirectoryOffset;
    return {
        eocdOffset,
        locatorOffset,
        zip64Offset,
        parsed,
        centralStart,
        centralSize,
        info: parsed.encryptedDirectory!
    };
}

/** 中央目录明文中的单个条目布局信息。 */
interface PlainCentralEntry {
    /** 通用标志位。 */
    flags: number;
    /** 解压所需版本。 */
    versionNeeded: number;
    /** 头中压缩方法。 */
    method: number;
    /** CRC32。 */
    crc: number;
    /** 压缩大小。 */
    compressedSize: number;
    /** 未压缩大小。 */
    uncompressedSize: number;
    /** 条目真实名称。 */
    name: string;
    /** 扩展字段 ID 列表。 */
    extraIds: number[];
    /** 本地头偏移。 */
    localOffset: number;
    /** 条目注释字节。 */
    comment: Uint8Array;
}

/** 解析解密后的中央目录明文条目列表。 */
function parsePlainCentralDirectory(plain: Uint8Array): PlainCentralEntry[] {
    const entries: PlainCentralEntry[] = [];
    let position = 0;
    while (position < plain.length) {
        ensure(position + 46 <= plain.length && readU32(plain, position) === 0x02014b50, "中央目录明文签名错误。");
        const flags = readU16(plain, position + 8);
        const versionNeeded = readU16(plain, position + 6);
        const method = readU16(plain, position + 10);
        const crc = readU32(plain, position + 16);
        const compressedField = readU32(plain, position + 20);
        const uncompressedField = readU32(plain, position + 24);
        const nameLength = readU16(plain, position + 28);
        const extraLength = readU16(plain, position + 30);
        const commentLength = readU16(plain, position + 32);
        const localOffsetField = readU32(plain, position + 42);
        const diskStartField = readU16(plain, position + 34);
        const nameStart = position + 46;
        const extraStart = nameStart + nameLength;
        const commentStart = extraStart + extraLength;
        const extraIds: number[] = [];
        let zip64Data: Uint8Array | null = null;
        let extraPosition = extraStart;
        while (extraPosition < commentStart) {
            ensure(extraPosition + 4 <= commentStart, "中央目录扩展字段不完整。");
            const id = readU16(plain, extraPosition);
            const length = readU16(plain, extraPosition + 2);
            extraIds.push(id);
            if (id === 0x0001)
                zip64Data = plain.slice(extraPosition + 4, extraPosition + 4 + length);
            extraPosition += 4 + length;
        }
        let compressedSize = compressedField;
        let uncompressedSize = uncompressedField;
        let localOffset = localOffsetField;
        const needUncompressed = uncompressedField === 0xffffffff;
        const needCompressed = compressedField === 0xffffffff;
        const needOffset = localOffsetField === 0xffffffff;
        const needDisk = diskStartField === 0xffff;
        if (needUncompressed || needCompressed || needOffset || needDisk) {
            ensure(zip64Data !== null, "ZIP64 中央目录条目缺少 0x0001 扩展字段。");
            let zip64Position = 0;
            const take64 = (): number => {
                ensure(zip64Position + 8 <= zip64Data!.length, "中央目录 ZIP64 扩展数据不完整。");
                const value = readU64(zip64Data!, zip64Position);
                zip64Position += 8;
                return value;
            };
            if (needUncompressed)
                uncompressedSize = take64();
            if (needCompressed)
                compressedSize = take64();
            if (needOffset)
                localOffset = take64();
        }
        entries.push({
            flags,
            versionNeeded,
            method,
            crc,
            compressedSize,
            uncompressedSize,
            name: text(plain.subarray(nameStart, extraStart)),
            extraIds,
            localOffset,
            comment: plain.slice(commentStart, commentStart + commentLength)
        });
        position = commentStart + commentLength;
    }
    return entries;
}

/** 从加密归档中解出中央目录明文并解析条目，同时确认解密头/密文长度与记录一致。 */
function decryptPlainCentral(data: Uint8Array, password?: string | Uint8Array, privateKey?: RSA): {
    /** 中央目录明文条目。 */
    entries: PlainCentralEntry[];
    /** 完整明文。 */
    plain: Uint8Array;
    /** 结束布局。 */
    layout: EndLayout;
} {
    const layout = readEndLayout(data);
    const decoded = decodeCentralDirectory(
        data.subarray(layout.centralStart, layout.centralStart + layout.centralSize),
        layout.info,
        { password, privateKey }
    );
    ensure(decoded.headerLength + decoded.compressedDataLength === layout.centralSize, "中央目录头与密文长度之和应等于记录大小。");
    return { entries: parsePlainCentralDirectory(decoded.plain), plain: decoded.plain, layout };
}

/** 从归档中读取条目文本内容。 */
function entryText(archive: ZipArchive, name: string, password?: string): string {
    const entry = archive.getEntry(name);
    ensure(entry !== undefined, `找不到条目 ${name}。`);
    return text(readAll(entry!.open(password)));
}

describe("ZIP 中央目录加密集成：密码模式创建与读取", () => {
    it("默认 Deflate + none 哈希创建，手动校验 EOCD v2、掩码本地头、零描述符与真实文件名隐藏", () => {
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true, {
            password: "目录口令-αβ",
            encryption: "none",
            encryptCentralDirectory: true
        });
        archive.comment = "未加密的归档注释";
        expect(archive.isCentralDirectoryEncrypted).toBe(true);
        const storeData = "存储条目内容-store";
        const deflateData = "Deflate 条目需要被压缩 ".repeat(40);
        archive.addEntry("目录/存储.txt", storeData, { compressionMethod: 0 });
        archive.addEntry("目录/压缩.txt", deflateData, { compressionMethod: 8 });
        archive.close();
        const data = Uint8Array.from(target.toArray());

        // 原始归档不得泄露真实文件名；归档注释必须保持明文。
        ensure(!containsBytes(data, bytes("目录/存储.txt")), "原始归档中不应出现真实文件名（存储条目）。");
        ensure(!containsBytes(data, bytes("目录/压缩.txt")), "原始归档中不应出现真实文件名（压缩条目）。");
        ensure(containsBytes(data, bytes("未加密的归档注释")), "归档注释应保持明文。");

        // ZIP64 EOCD v2 与经典 EOCD 字段。
        const layout = readEndLayout(data);
        const parsed = layout.parsed;
        expect(parsed.versionNeeded).toBe(62);
        expect(parsed.entriesOnDisk).toBe(0);
        expect(parsed.totalEntries).toBe(2);
        expect(layout.info.compressionMethod).toBe(8);
        expect(layout.info.bits).toBe(256);
        expect(layout.info.algorithmId).toBe(0x6610);
        expect(layout.info.hashId).toBe(0);
        expect(layout.info.hashLength).toBe(0);
        expect(layout.info.flags).toBe(0x0001);
        ensure(layout.centralStart + layout.centralSize === layout.zip64Offset, "中央目录区域应紧邻 ZIP64 EOCD v2。");
        const eocd = layout.eocdOffset;
        expect(readU32(data, eocd)).toBe(0x06054b50);
        expect(readU16(data, eocd + 8)).toBe(0);
        expect(readU16(data, eocd + 10)).toBe(0xffff);
        expect(readU32(data, eocd + 12)).toBe(0xffffffff);
        expect(readU32(data, eocd + 16)).toBe(0xffffffff);
        expect(text(data.subarray(eocd + 22, eocd + 22 + readU16(data, eocd + 20)))).toBe("未加密的归档注释");
        expect(readU32(data, layout.locatorOffset)).toBe(0x07064b50);
        expect(readU32(data, layout.locatorOffset + 4)).toBe(0);
        expect(readU64(data, layout.locatorOffset + 8)).toBe(layout.zip64Offset);
        expect(readU32(data, layout.locatorOffset + 16)).toBe(1);

        // 用密码按 UTF-8 字节解密中央目录并手动核验条目元数据。
        const decrypted = decryptPlainCentral(data, bytes("目录口令-αβ"));
        expect(decrypted.entries.length).toBe(2);
        expect(decrypted.entries[0].name).toBe("目录/存储.txt");
        expect(decrypted.entries[0].method).toBe(0);
        expect(decrypted.entries[0].flags & 0x2000).toBe(0x2000);
        expect(decrypted.entries[0].versionNeeded).toBeGreaterThan(60);
        expect(decrypted.entries[1].name).toBe("目录/压缩.txt");
        expect(decrypted.entries[1].method).toBe(8);
        expect(decrypted.entries[1].flags & 0x2000).toBe(0x2000);
        ensure(decrypted.entries[0].crc === crc32(bytes(storeData)), "存储条目中央 CRC 应匹配真实内容。");

        // 逐个校验本地头：16 位大写十六进制掩码名、bit13+bit3、零值字段与清空 extra。
        for (let index = 0; index < decrypted.entries.length; index++) {
            const central = decrypted.entries[index];
            const local = central.localOffset;
            expect(readU32(data, local)).toBe(0x04034b50);
            expect(readU16(data, local + 4)).toBeGreaterThan(60);
            const localFlags = readU16(data, local + 6);
            expect(localFlags & 0x2000).toBe(0x2000);
            expect(localFlags & 0x0008).toBe(0x0008);
            expect(readU16(data, local + 8)).toBe(0);
            expect(readU16(data, local + 10)).toBe(0);
            expect(readU16(data, local + 12)).toBe(0);
            expect(readU32(data, local + 14)).toBe(0);
            expect(readU32(data, local + 18)).toBe(0);
            expect(readU32(data, local + 22)).toBe(0);
            expect(readU16(data, local + 26)).toBe(16);
            expect(readU16(data, local + 28)).toBe(0);
            const expectedName = index === 0 ? "0000000000000001" : "0000000000000002";
            expect(text(data.subarray(local + 30, local + 46))).toBe(expectedName);
            ensure(!containsBytes(data.subarray(local, local + 46), bytes(central.name)), "本地头不得包含真实文件名。");
            // bit3 之后的 16 字节全零数据描述符（非 ZIP64）。
            const descriptorStart = local + 46 + central.compressedSize;
            ensure(allZero(data.subarray(descriptorStart, descriptorStart + 16)), "本地头之后应写出 16 字节全零描述符。");
        }

        // 随机访问/流式读取与内存字节读取。
        const reader = ZipArchive.open(data, { password: "目录口令-αβ" });
        expect(reader.isCentralDirectoryEncrypted).toBe(true);
        expect(reader.usesZip64).toBe(true);
        expect(reader.entries.map(entry => entry.fullName)).toEqual(["目录/存储.txt", "目录/压缩.txt"]);
        expect(entryText(reader, "目录/存储.txt")).toBe(storeData);
        expect(entryText(reader, "目录/压缩.txt")).toBe(deflateData);
        reader.close();
        const volumeReader = ZipArchive.openVolumes([data], { password: bytes("目录口令-αβ") });
        expect(volumeReader.entries.length).toBe(2);
        expect(entryText(volumeReader, "目录/压缩.txt")).toBe(deflateData);
        volumeReader.close();

        // 缺失与错误密码中文错误；顺序读取继续明确拒绝 bit13。
        expectError(() => ZipArchive.open(data, {}), /中央目录.*需要提供 password/);
        expectError(() => ZipArchive.open(data, { password: "错误口令" }), /密码错误|数据损坏|强加密/);
        expectError(() => Array.from(ZipArchive.readSequential(new MemoryStream(data))), /中央目录已加密.*随机访问.*密码.*私钥/);
        expect(ZipArchive.open(data, { password: "目录口令-αβ" }).isCentralDirectoryEncrypted).toBe(true);
    });

    it("centralDirectoryEncryption 别名、显式 Store + SHA-256 哈希、strong128 推断位宽与空归档", () => {
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true, {
            password: "alias-pass",
            encryption: "strong128",
            centralDirectoryEncryption: true,
            centralDirectoryCompression: "store",
            centralDirectoryHash: "sha256"
        });
        expect(archive.isCentralDirectoryEncrypted).toBe(true);
        archive.addEntry("strong-store.txt", "强加密默认条目内容", { compressionMethod: 0 });
        archive.close();
        const data = Uint8Array.from(target.toArray());
        const layout = readEndLayout(data);
        expect(layout.info.compressionMethod).toBe(0);
        expect(layout.info.bits).toBe(128);
        expect(layout.info.algorithmId).toBe(0x660e);
        expect(layout.info.hashId).toBe(0x800c);
        expect(layout.info.hashLength).toBe(32);
        const decrypted = decryptPlainCentral(data, "alias-pass");
        expect(decrypted.entries[0].name).toBe("strong-store.txt");
        const reader = ZipArchive.open(data, { password: "alias-pass" });
        expect(entryText(reader, "strong-store.txt")).toBe("强加密默认条目内容");
        reader.close();

        // 空归档也必须产生合法 v2 记录且可被读取。
        const emptyTarget = new MemoryStream();
        const empty = ZipArchive.create(emptyTarget, true, {
            password: "empty-pass",
            encryption: "none",
            encryptCentralDirectory: true,
            centralDirectoryBits: 192,
            centralDirectoryHash: "crc32"
        });
        empty.close();
        const emptyData = Uint8Array.from(emptyTarget.toArray());
        const emptyLayout = readEndLayout(emptyData);
        expect(emptyLayout.parsed.totalEntries).toBe(0);
        expect(emptyLayout.info.bits).toBe(192);
        expect(emptyLayout.info.hashId).toBe(1);
        expect(emptyLayout.info.hashLength).toBe(4);
        const emptyReader = ZipArchive.open(emptyData, { password: "empty-pass" });
        expect(emptyReader.entries.length).toBe(0);
        expect(emptyReader.isCentralDirectoryEncrypted).toBe(true);
        emptyReader.close();
    });
});

describe("ZIP 中央目录加密集成：证书、组合模式与 SES 条目", () => {
    it("证书接收者（certificateRecipients 别名）加密中央目录，混合密码/证书 SES 条目可读取", () => {
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true, {
            certificateRecipients: [recipientMain],
            encryption: "strong256",
            encryptCentralDirectory: true,
            centralDirectoryCompression: "store",
            centralDirectoryHash: "sha384"
        });
        const pwEntryData = "SES 密码条目内容 ".repeat(16);
        const certEntryData = "SES 证书条目内容 ".repeat(12);
        const plainData = "普通 Deflate 条目 ".repeat(20);
        archive.addEntry("ses-password.txt", pwEntryData, {
            encryption: "strong256",
            password: "entry-secret",
            recipients: [],
            compressionMethod: 8
        });
        archive.addEntry("ses-certificate.txt", certEntryData, {
            encryption: "strong256",
            recipients: [recipientMain],
            compressionMethod: 0
        });
        archive.addEntry("plain.txt", plainData, {
            encryption: "none",
            recipients: [],
            compressionMethod: 8
        });
        archive.close();
        const data = Uint8Array.from(target.toArray());
        ensure(!containsBytes(data, bytes("ses-certificate.txt")), "原始归档不应包含证书条目真实文件名。");

        const layout = readEndLayout(data);
        expect(layout.info.compressionMethod).toBe(0);
        expect(layout.info.flags).toBe(0x0102);
        expect(layout.info.hashId).toBe(0x800d);
        expect(layout.info.hashLength).toBe(48);
        const decrypted = decryptPlainCentral(data, undefined, rsaMain);
        expect(decrypted.entries.map(entry => entry.name)).toEqual(["ses-password.txt", "ses-certificate.txt", "plain.txt"]);
        // 中央目录 0x0017 强加密 extra 必须保留证书/密码信息。
        expect(decrypted.entries[0].extraIds.includes(0x0017)).toBe(true);
        expect(decrypted.entries[1].extraIds.includes(0x0017)).toBe(true);
        expect(decrypted.entries[2].extraIds.includes(0x0017)).toBe(false);
        ensure(decrypted.entries[0].crc === crc32(bytes(pwEntryData)), "SES 密码条目中央 CRC 应正确。");

        const reader = ZipArchive.open(data, { privateKey: rsaMain });
        expect(reader.isCentralDirectoryEncrypted).toBe(true);
        expect(entryText(reader, "ses-password.txt", "entry-secret")).toBe(pwEntryData);
        expect(entryText(reader, "ses-certificate.txt")).toBe(certEntryData);
        expect(entryText(reader, "plain.txt")).toBe(plainData);
        reader.close();

        expectError(() => ZipArchive.open(data, {}), /仅允许证书私钥解密.*privateKey/);
        expectError(() => ZipArchive.open(data, { privateKey: rsaOther }), /私钥.*不匹配|不匹配/);
    });

    it("密码或证书组合中央目录加密：密码/私钥任选其一均可解密", () => {
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true, {
            password: "combo-cd-pass",
            recipients: [recipientMain],
            encryption: "strong256",
            encryptCentralDirectory: true,
            centralDirectoryHash: "sha512"
        });
        archive.addEntry("combo-a.txt", "组合模式内容 A", { encryption: "none", recipients: [] });
        archive.addEntry("combo-b.txt", "组合模式内容 B ".repeat(20), { encryption: "none", recipients: [], compressionMethod: 8 });
        archive.close();
        const data = Uint8Array.from(target.toArray());
        const layout = readEndLayout(data);
        expect(layout.info.flags).toBe(0x0103);
        expect(layout.info.hashId).toBe(0x800e);
        expect(layout.info.hashLength).toBe(64);

        const byPassword = decryptPlainCentral(data, "combo-cd-pass");
        expect(byPassword.entries.map(entry => entry.name)).toEqual(["combo-a.txt", "combo-b.txt"]);
        const byKey = decryptPlainCentral(data, undefined, rsaMain);
        ensure(sameBytes(byPassword.plain, byKey.plain), "密码与私钥解出的中央目录明文应一致。");

        const readerByPassword = ZipArchive.open(data, { password: "combo-cd-pass" });
        expect(entryText(readerByPassword, "combo-b.txt")).toBe("组合模式内容 B ".repeat(20));
        readerByPassword.close();
        const readerByKey = ZipArchive.open(data, { privateKey: rsaMain });
        expect(entryText(readerByKey, "combo-a.txt")).toBe("组合模式内容 A");
        readerByKey.close();
        expectError(() => ZipArchive.open(data, {}), /privateKey 或 password/);
        expectError(() => ZipArchive.open(data, { password: "错误组合口令" }), /密码错误|数据损坏|强加密/);
        expectError(() => ZipArchive.open(data, { privateKey: rsaOther }), /私钥.*不匹配|不匹配|密码/);
    });
});

describe("ZIP 中央目录加密集成：ZIP64、非 seekable、分卷与内存序列化", () => {
    it("forceZip64 保留本地 ZIP64 占位，写 24 字节零描述符并可读取", () => {
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true, {
            password: "zip64-pass",
            encryption: "none",
            encryptCentralDirectory: true,
            forceZip64: true,
            centralDirectoryCompression: "deflate"
        });
        const storeData = "ZIP64 Store 内容";
        const deflateData = "ZIP64 Deflate 内容 ".repeat(50);
        archive.addEntry("z64-store.txt", storeData, { compressionMethod: 0 });
        archive.addEntry("z64-deflate.txt", deflateData, { compressionMethod: 8 });
        archive.close();
        const data = Uint8Array.from(target.toArray());
        const decrypted = decryptPlainCentral(data, "zip64-pass");
        expect(decrypted.entries.length).toBe(2);
        for (let index = 0; index < decrypted.entries.length; index++) {
            const local = decrypted.entries[index].localOffset;
            expect(readU16(data, local + 6) & 0x0008).toBe(0x0008);
            expect(readU16(data, local + 26)).toBe(16);
            expect(readU16(data, local + 28)).toBe(0);
            expect(readU32(data, local + 18)).toBe(0xffffffff);
            expect(readU32(data, local + 22)).toBe(0xffffffff);
            expect(text(data.subarray(local + 30, local + 46))).toBe(index === 0 ? "0000000000000001" : "0000000000000002");
        }
        const reader = ZipArchive.open(data, { password: "zip64-pass" });
        expect(reader.usesZip64).toBe(true);
        expect(entryText(reader, "z64-store.txt")).toBe(storeData);
        expect(entryText(reader, "z64-deflate.txt")).toBe(deflateData);
        for (const entry of reader.entries) {
            const central = decrypted.entries.find(item => item.name === entry.fullName)!;
            const local = central.localOffset;
            const descriptorStart = local + 46 + entry.compressedLength;
            ensure(allZero(data.subarray(descriptorStart, descriptorStart + 24)), "ZIP64 条目应写出 24 字节全零描述符。");
        }
        reader.close();
    });

    it("非 seekable 目标流创建 Store/Deflate 条目并写全零描述符", () => {
        const target = new ForwardOnly();
        const archive = ZipArchive.create(target, true, {
            password: "forward-pass",
            encryption: "none",
            encryptCentralDirectory: true
        });
        const storeData = "非 seekable 存储";
        const deflateData = "非 seekable Deflate ".repeat(30);
        archive.addEntry("forward-store.txt", storeData, { compressionMethod: 0 });
        archive.addEntry("forward-deflate.txt", deflateData, { compressionMethod: 8 });
        archive.close();
        const data = Uint8Array.from(target.toArray());
        const decrypted = decryptPlainCentral(data, "forward-pass");
        expect(decrypted.entries.length).toBe(2);
        for (const central of decrypted.entries) {
            const local = central.localOffset;
            const localFlags = readU16(data, local + 6);
            expect(localFlags & 0x2000).toBe(0x2000);
            expect(localFlags & 0x0008).toBe(0x0008);
            expect(readU16(data, local + 8)).toBe(0);
            expect(readU16(data, local + 28)).toBe(0);
            const descriptorStart = local + 46 + central.compressedSize;
            ensure(allZero(data.subarray(descriptorStart, descriptorStart + 16)), "非 seekable 条目应写出 16 字节全零描述符。");
        }
        const reader = ZipArchive.open(data, { password: "forward-pass" });
        expect(entryText(reader, "forward-store.txt")).toBe(storeData);
        expect(entryText(reader, "forward-deflate.txt")).toBe(deflateData);
        reader.close();
    });

    it("分卷创建（中央目录数据跨卷）可正常读回", () => {
        const archive = ZipArchive.createSplit(320, {
            password: "split-pass",
            encryption: "none",
            encryptCentralDirectory: true,
            centralDirectoryHash: "sha1"
        });
        const first = "分卷内容一 ".repeat(30);
        const second = "分卷内容二 ".repeat(20);
        archive.addEntry("split-a.txt", first, { compressionMethod: 8 });
        archive.addEntry("split-b.txt", second, { compressionMethod: 0 });
        archive.addEntry("split-c.txt", "第三个条目", { compressionMethod: 8 });
        archive.close();
        const volumes = archive.volumes;
        ensure(volumes.length >= 2, "分卷创建应产生多个卷。");
        for (const volume of volumes)
            ensure(volume.length <= 320, "每个分卷长度不应超过 splitSize。");
        ensure(volumes.every(volume => volume.length > 0), "每个分卷都应包含数据。");
        const reader = ZipArchive.openVolumes(volumes, { password: "split-pass" });
        expect(reader.isCentralDirectoryEncrypted).toBe(true);
        expect(reader.entries.map(entry => entry.fullName)).toEqual(["split-a.txt", "split-b.txt", "split-c.txt"]);
        expect(entryText(reader, "split-a.txt")).toBe(first);
        expect(entryText(reader, "split-b.txt")).toBe(second);
        expect(entryText(reader, "split-c.txt")).toBe("第三个条目");
        reader.close();
    });

    it("流式创建降级到内存 serializer 后仍写出加密中央目录与掩码本地头", () => {
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true, {
            password: "demote-pass",
            encryption: "none",
            encryptCentralDirectory: true,
            centralDirectoryHash: "sha256"
        });
        const content = "降级内存序列化内容 ".repeat(40);
        archive.addEntry("demote.txt", content, { compressionMethod: 8 });
        // 已写出条目后重新加密会触发流式创建降级为内存 serializer。
        archive.encrypt("demote-pass", "aes256");
        archive.close();
        const data = Uint8Array.from(target.toArray());
        const decrypted = decryptPlainCentral(data, "demote-pass");
        expect(decrypted.entries[0].name).toBe("demote.txt");
        const central = decrypted.entries[0];
        const local = central.localOffset;
        expect(readU16(data, local + 6) & 0x2000).toBe(0x2000);
        expect(readU16(data, local + 28)).toBe(0);
        expect(text(data.subarray(local + 30, local + 46))).toBe("0000000000000001");
        const reader = ZipArchive.open(data, { password: "demote-pass" });
        expect(entryText(reader, "demote.txt")).toBe(content);
        reader.close();
    });
});

describe("ZIP 中央目录加密集成：Update 追加/修改/删除与安全限制", () => {
    /** 创建带三条记录的密码 CD 加密归档，供更新测试复用。 */
    function buildSourceArchive(): Uint8Array {
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true, {
            password: "update-pass",
            encryption: "none",
            encryptCentralDirectory: true,
            centralDirectoryHash: "sha256"
        });
        archive.addEntry("keep.txt", "保留内容", { compressionMethod: 0 });
        archive.addEntry("modify.txt", "原始修改目标 ".repeat(20), { compressionMethod: 8 });
        archive.addEntry("delete.txt", "待删除内容", { compressionMethod: 0 });
        archive.close();
        return Uint8Array.from(target.toArray());
    }

    it("流式 Update 到独立目标：追加、修改、删除后重新掩码本地头并读回", () => {
        const source = buildSourceArchive();
        const target = new MemoryStream();
        const updating = new ZipArchive([source], ZipArchiveMode.update, {
            password: "update-pass",
            volumes: [target],
            leaveOpen: true
        });
        expect(updating.isCentralDirectoryEncrypted).toBe(true);
        expect(updating.entries.map(entry => entry.fullName)).toEqual(["keep.txt", "modify.txt", "delete.txt"]);
        updating.addEntry("append.txt", "追加的 Deflate 内容 ".repeat(20), { compressionMethod: 8 });
        const modifyStream = updating.getEntry("modify.txt")!.open();
        modifyStream.setLength(0);
        const modifiedText = "修改后的内容";
        modifyStream.write(bytes(modifiedText), 0, bytes(modifiedText).length);
        modifyStream.close();
        updating.getEntry("delete.txt")!.delete();
        updating.close();
        const updated = Uint8Array.from(target.toArray());

        ensure(!containsBytes(updated, bytes("append.txt")), "更新后的归档不应泄露新增条目真实名称。");
        ensure(!containsBytes(updated, bytes("modify.txt")), "更新后的归档不应泄露修改条目真实名称。");
        const decrypted = decryptPlainCentral(updated, "update-pass");
        expect(decrypted.entries.map(entry => entry.name)).toEqual(["keep.txt", "modify.txt", "append.txt"]);
        for (let index = 0; index < decrypted.entries.length; index++) {
            const local = decrypted.entries[index].localOffset;
            expect(readU16(updated, local + 6) & 0x2000).toBe(0x2000);
            expect(readU16(updated, local + 6) & 0x0008).toBe(0x0008);
            expect(readU16(updated, local + 8)).toBe(0);
            expect(readU16(updated, local + 28)).toBe(0);
            expect(text(updated.subarray(local + 30, local + 46))).toBe(`000000000000000${index + 1}`);
        }
        const reader = ZipArchive.open(updated, { password: "update-pass" });
        expect(reader.entries.map(entry => entry.fullName)).toEqual(["keep.txt", "modify.txt", "append.txt"]);
        expect(entryText(reader, "keep.txt")).toBe("保留内容");
        expect(entryText(reader, "modify.txt")).toBe(modifiedText);
        expect(entryText(reader, "append.txt")).toBe("追加的 Deflate 内容 ".repeat(20));
        reader.close();
    });

    it("更新证书加密的 CD 源时仅凭 privateKey 保留证书模式；普通源可启用 CD 加密", () => {
        const certTarget = new MemoryStream();
        const certArchive = ZipArchive.create(certTarget, true, {
            recipients: [recipientMain],
            encryption: "strong256",
            encryptCentralDirectory: true
        });
        certArchive.addEntry("cert-keep.txt", "证书保留内容", { encryption: "none", recipients: [], compressionMethod: 0 });
        certArchive.addEntry("cert-del.txt", "证书删除内容", { encryption: "none", recipients: [], compressionMethod: 8 });
        certArchive.close();
        const certSource = Uint8Array.from(certTarget.toArray());

        const certUpdatedTarget = new MemoryStream();
        const certUpdating = new ZipArchive([certSource], ZipArchiveMode.update, {
            privateKey: rsaMain,
            volumes: [certUpdatedTarget],
            leaveOpen: true
        });
        expect(certUpdating.isCentralDirectoryEncrypted).toBe(true);
        certUpdating.addEntry("cert-new.txt", "证书新增内容", { encryption: "none", recipients: [] });
        certUpdating.getEntry("cert-del.txt")!.delete();
        certUpdating.close();
        const certUpdated = Uint8Array.from(certUpdatedTarget.toArray());
        const certLayout = readEndLayout(certUpdated);
        expect(certLayout.info.flags).toBe(0x0102);
        const certReader = ZipArchive.open(certUpdated, { privateKey: rsaMain });
        expect(certReader.entries.map(entry => entry.fullName)).toEqual(["cert-keep.txt", "cert-new.txt"]);
        expect(entryText(certReader, "cert-keep.txt")).toBe("证书保留内容");
        expect(entryText(certReader, "cert-new.txt")).toBe("证书新增内容");
        certReader.close();

        // 普通归档在 Update 时启用中央目录加密：输出到独立目标。
        const plainTarget = new MemoryStream();
        const plainArchive = ZipArchive.create(plainTarget, true, { encryption: "none" });
        plainArchive.addEntry("plain-one.txt", "普通一", { compressionMethod: 0 });
        plainArchive.addEntry("plain-two.txt", "普通二 ".repeat(20), { compressionMethod: 8 });
        plainArchive.close();
        const plainBytes = Uint8Array.from(plainTarget.toArray());
        const enabledTarget = new MemoryStream();
        const enabling = new ZipArchive([plainBytes], ZipArchiveMode.update, {
            password: "enable-cd-pass",
            encryption: "none",
            encryptCentralDirectory: true,
            volumes: [enabledTarget],
            leaveOpen: true
        });
        enabling.addEntry("plain-three.txt", "新增三", { compressionMethod: 8 });
        enabling.close();
        const enabledBytes = Uint8Array.from(enabledTarget.toArray());
        expect(readEndLayout(enabledBytes).info.compressionMethod).toBe(8);
        const enabledReader = ZipArchive.open(enabledBytes, { password: "enable-cd-pass" });
        expect(enabledReader.isCentralDirectoryEncrypted).toBe(true);
        expect(entryText(enabledReader, "plain-one.txt")).toBe("普通一");
        expect(entryText(enabledReader, "plain-two.txt")).toBe("普通二 ".repeat(20));
        expect(entryText(enabledReader, "plain-three.txt")).toBe("新增三");
        enabledReader.close();
    });

    it("单流原地、非 seekable 输入与重叠目标无法安全流式时给出明确中文错误", () => {
        const source = buildSourceArchive();
        const single = new MemoryStream(source, true);
        expectError(
            () => new ZipArchive(single, ZipArchiveMode.update, { password: "update-pass" }),
            /中央目录加密.*Update.*独立|不支持/
        );
        const forward = new ForwardOnly();
        forward.write(source, 0, source.length);
        forward.position = 0;
        expectError(
            () => new ZipArchive([forward], ZipArchiveMode.update, { password: "update-pass" }),
            /中央目录加密.*Update/
        );
        // 源与目标重叠（同一 Stream 同时作为输入与输出）且未提供独立目标。
        const sourceArrayStream = new MemoryStream(source, true);
        expectError(
            () => new ZipArchive([sourceArrayStream], ZipArchiveMode.update, {
                password: "update-pass",
                volumes: [sourceArrayStream],
                encryptCentralDirectory: true
            }),
            /中央目录加密.*Update/
        );
        // Update 显式启用 CD 时不可回退到内存整档重写。
        const nonSeekableExplicit = new ForwardOnly();
        nonSeekableExplicit.write(source, 0, source.length);
        nonSeekableExplicit.position = 0;
        expectError(
            () => new ZipArchive([nonSeekableExplicit], ZipArchiveMode.update, {
                password: "enable-pass",
                encryptCentralDirectory: true
            }),
            /中央目录加密.*Update/
        );
    });
});

describe("ZIP 中央目录加密集成：凭据错误、篡改与不支持算法拒绝", () => {
    /** 构建带哈希保护的密码 CD 加密归档。 */
    function buildProtectedArchive(): Uint8Array {
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true, {
            password: "tamper-pass",
            encryption: "none",
            encryptCentralDirectory: true,
            centralDirectoryHash: "sha256"
        });
        archive.addEntry("guard-a.txt", "受保护内容 A ".repeat(10), { compressionMethod: 8 });
        archive.addEntry("guard-b.txt", "受保护内容 B", { compressionMethod: 0 });
        archive.close();
        return Uint8Array.from(target.toArray());
    }

    it("篡改密文、HashData、加密中央头或算法标识均被拒绝并给出中文错误", () => {
        const original = buildProtectedArchive();
        const layout = readEndLayout(original);
        const { info } = layout;

        // 篡改密文（中央目录区域最后一个字节）。
        const badCipher = original.slice();
        badCipher[layout.centralStart + layout.centralSize - 1] ^= 0x01;
        expectError(() => ZipArchive.open(badCipher, { password: "tamper-pass" }), /中央目录|强加密|损坏|校验|填充/);
        expectError(() => decryptPlainCentral(badCipher, "tamper-pass"), /中央目录|强加密|损坏|校验|填充/);

        // 篡改 ZIP64 EOCD v2 中的 HashData 字节（v2 固定字段 72 字节后紧跟哈希）。
        const badHash = original.slice();
        badHash[layout.zip64Offset + 56 + 28] ^= 0x01;
        expectError(() => ZipArchive.open(badHash, { password: "tamper-pass" }), /哈希校验失败.*篡改/);
        const badHashLayout = readEndLayout(badHash);
        expectError(
            () => decodeCentralDirectory(
                badHash.subarray(badHashLayout.centralStart, badHashLayout.centralStart + badHashLayout.centralSize),
                badHashLayout.info,
                { password: "tamper-pass" }
            ),
            /哈希校验失败.*篡改/
        );

        // 篡改中央目录明文头部并重新合法加密（哈希也重新计算），读取端应在解析明文时拒绝签名。
        const decoded = decodeCentralDirectory(
            original.subarray(layout.centralStart, layout.centralStart + layout.centralSize),
            info,
            { password: "tamper-pass" }
        );
        const badPlain = decoded.plain.slice();
        badPlain[0] = 0x00;
        badPlain[1] = 0x00;
        badPlain[2] = 0x00;
        badPlain[3] = 0x00;
        const reencoded = encodeCentralDirectory(badPlain, {
            password: "tamper-pass",
            bits: 256,
            compression: 8,
            hash: "sha256"
        });
        const prefix = original.slice(0, layout.centralStart);
        const newCentralOffset = prefix.length;
        const v2Offset = newCentralOffset + reencoded.bytes.length;
        const v2 = buildZip64EndV2({
            versionMadeBy: 0x032d,
            versionNeeded: 62,
            diskNumber: 0,
            centralDirectoryDisk: 0,
            entriesOnDisk: 0,
            totalEntries: layout.parsed.totalEntries,
            centralDirectorySize: reencoded.bytes.length,
            centralDirectoryOffset: newCentralOffset
        }, reencoded.info);
        const locator = buildZip64Locator(0, v2Offset, 1);
        const classic = new Uint8Array(22);
        writeU32(classic, 0, 0x06054b50);
        writeU16(classic, 8, 0);
        writeU16(classic, 10, 0xffff);
        writeU32(classic, 12, 0xffffffff);
        writeU32(classic, 16, 0xffffffff);
        const malformedCentral = joinBytes(prefix, reencoded.bytes, v2, locator, classic);
        expectError(() => ZipArchive.open(malformedCentral, { password: "tamper-pass" }), /中央目录签名错误/);

        // 篡改 v2 算法标识为不支持的值。
        const badAlgorithm = original.slice();
        writeU16(badAlgorithm, layout.zip64Offset + 56 + 18, 0x1234);
        expectError(() => ZipArchive.open(badAlgorithm, { password: "tamper-pass" }), /不支持的 ZIP 强加密算法|不匹配/);

        // 正确凭据仍可读取原归档，确认错误来自篡改本身。
        const reader = ZipArchive.open(original, { password: "tamper-pass" });
        expect(entryText(reader, "guard-a.txt")).toBe("受保护内容 A ".repeat(10));
        expect(entryText(reader, "guard-b.txt")).toBe("受保护内容 B");
        reader.close();
    });

    it("不支持的中央目录压缩/哈希选项与缺失凭据在创建前给出中文错误", () => {
        expectError(
            () => ZipArchive.create(new MemoryStream(), true, { encryptCentralDirectory: true, encryption: "none" }),
            /启用 ZIP 中央目录加密需要提供归档密码.*证书接收者/
        );
        expectError(
            () => ZipArchive.create(new MemoryStream(), true, {
                password: "p",
                encryption: "none",
                encryptCentralDirectory: true,
                centralDirectoryCompression: "bzip2" as never
            }),
            /不支持的中央目录压缩方法/
        );
        expectError(
            () => ZipArchive.create(new MemoryStream(), true, {
                password: "p",
                encryption: "none",
                encryptCentralDirectory: true,
                centralDirectoryHash: "sha3" as never
            }),
            /不支持的中央目录哈希算法/
        );
        expectError(
            () => ZipArchive.create(new MemoryStream(), true, {
                password: "p",
                encryption: "none",
                encryptCentralDirectory: true,
                centralDirectoryBits: 64 as never
            }),
            /仅支持 128、192 或 256 位/
        );
        // 清除密码后关闭归档时也必须拒绝写出无凭据的加密中央目录。
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true, {
            password: "temp-pass",
            encryption: "none",
            encryptCentralDirectory: true
        });
        archive.addEntry("cleared.txt", "内容");
        archive.setPassword(null);
        expectError(() => archive.close(), /中央目录加密需要提供归档密码.*证书接收者/);
    });
});
