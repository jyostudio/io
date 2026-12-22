import { describe, it, expect } from "../runner";
import MemoryStream from "../../src/core/memory-stream";
import SeekOrigin from "../../src/core/seek-origin";
import Stream from "../../src/core/stream";
import ZipArchive, { ZipArchiveMode, type ZipSesRecipientInput } from "../../src/compression/zip-archive";
import { RSA } from "../../src/crypto/asymmetric/rsa";
import {
    DerWriter,
    encodePem,
    exportPrivateKeyDer,
    exportPrivateKeyPem,
    exportPublicKeyDer
} from "../../src/crypto/asymmetric/pem";
import { SHA1 } from "../../src/crypto/hash/sha1";
import {
    buildStrongCertificateExtra,
    buildStrongExtra,
    createStrongRecipient,
    parseStrongExtraInfo,
    parseStrongHeaderHeader,
    strongHeaderLength
} from "../../src/compression/zip-strong";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
/**
 * 把文本按 UTF-8 编码为字节数组。
 * @param text 待编码文本。
 */
function bytes(text: string): Uint8Array {
    return encoder.encode(text);
}
/**
 * 把 UTF-8 字节解码为字符串。
 * @param data 待解码字节。
 */
function text(data: Uint8Array): string {
    return decoder.decode(data);
}
/**
 * 拼接多个字节数组为连续数组。
 * @param parts 待拼接的字节块。
 */
function joinBytes(...parts: Uint8Array[]): Uint8Array {
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
}
/**
 * 把字节数组格式化为小写十六进制字符串。
 * @param data 待格式化字节。
 */
function hex(data: Uint8Array): string {
    return Array.from(data, value => value.toString(16).padStart(2, "0")).join("");
}
/**
 * 比较两个字节数组是否逐字节相等。
 * @param a 第一个字节数组。
 * @param b 第二个字节数组。
 */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
    return a.length === b.length && a.every((value, index) => value === b[index]);
}
/**
 * 读取小端 16 位无符号整数。
 * @param data 源字节数组。
 * @param offset 起始字节偏移。
 */
function readU16(data: Uint8Array, offset: number): number {
    return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint16(offset, true);
}
/**
 * 读取小端 32 位无符号整数。
 * @param data 源字节数组。
 * @param offset 起始字节偏移。
 */
function readU32(data: Uint8Array, offset: number): number {
    return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(offset, true);
}
/**
 * 读取小端 64 位无符号整数并转换为安全整数。
 * @param data 源字节数组。
 * @param offset 起始字节偏移。
 */
function readU64(data: Uint8Array, offset: number): number {
    return Number(new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(offset, true));
}
/**
 * 在内存中写入小端 16 位无符号整数。
 * @param data 目标字节数组。
 * @param offset 起始字节偏移。
 * @param value 要写入的值。
 */
function writeU16(data: Uint8Array, offset: number, value: number): void {
    new DataView(data.buffer, data.byteOffset, data.byteLength).setUint16(offset, value, true);
}
/**
 * 在内存中写入小端 32 位无符号整数。
 * @param data 目标字节数组。
 * @param offset 起始字节偏移。
 * @param value 要写入的值。
 */
function writeU32(data: Uint8Array, offset: number, value: number): void {
    new DataView(data.buffer, data.byteOffset, data.byteLength).setUint32(offset, value, true);
}
/**
 * 断言动作抛出匹配指定中文错误模式的一次性错误。
 * @param action 要执行的动作。
 * @param pattern 期望匹配的错误消息正则。
 */
function expectError(action: () => unknown, pattern: RegExp): void {
    let caught: unknown = null;
    try {
        action();
    }
    catch (error) {
        caught = error;
    }
    expect(caught instanceof Error).toBe(true);
    expect(pattern.test((caught as Error).message)).toBe(true);
}
/** 模拟不可定位且按小块读取的前向流，用于覆盖流式写入与顺序读取路径。 */
class ForwardOnly extends MemoryStream {
    /** 该流不支持随机定位。 */
    public override get canSeek(): boolean { return false; }
    /**
     * 每次最多读取 count 与 7 的较小值，覆盖分块边界。
     * @param buffer 接收读取结果的缓冲区。
     * @param offset 缓冲区起始偏移。
     * @param count 请求读取的最大字节数。
     */
    public override read(buffer: Uint8Array, offset: number, count: number): number {
        return super.read(buffer, offset, Math.min(count, 7));
    }
}
/** 归档中的单个条目头布局信息。 */
interface EntryLayout {
    /** 本地文件头起始绝对偏移。 */
    localOffset: number;
    /** 本地文件头解压所需版本。 */
    localVersion: number;
    /** 本地文件头通用标志位。 */
    localFlags: number;
    /** 本地文件头压缩方法。 */
    localMethod: number;
    /** 本地文件头 CRC32。 */
    crc32: number;
    /** 本地文件头扩展字段（含字段头偏移与完整字节）。 */
    localExtras: ExtraFieldLayout[];
    /** 数据区起始绝对偏移。 */
    dataStart: number;
    /** 中央目录项起始绝对偏移。 */
    centralOffset: number;
    /** 中央目录项解压所需版本。 */
    centralVersion: number;
    /** 中央目录项通用标志位。 */
    centralFlags: number;
    /** 中央目录项压缩方法。 */
    centralMethod: number;
    /** 中央目录项压缩大小。 */
    compressedSize: number;
    /** 中央目录项未压缩大小。 */
    uncompressedSize: number;
    /** 中央目录项扩展字段（含字段头偏移与完整字节）。 */
    centralExtras: ExtraFieldLayout[];
}
/** 单个 ZIP 扩展字段的布局定位信息。 */
interface ExtraFieldLayout {
    /** 扩展字段 16 位 ID。 */
    id: number;
    /** 字段头（ID+长度）起始绝对偏移。 */
    fieldOffset: number;
    /** 字段负载起始绝对偏移。 */
    dataOffset: number;
    /** 字段负载字节。 */
    data: Uint8Array;
}
/**
 * 解析从 extra 起点开始的扩展字段列表及绝对偏移。
 * @param source 完整归档字节。
 * @param offset 扩展字段起始绝对偏移。
 * @param length 扩展字段总字节长度。
 */
function parseExtraLayout(source: Uint8Array, offset: number, length: number): ExtraFieldLayout[] {
    const list: ExtraFieldLayout[] = [];
    let position = offset;
    const end = offset + length;
    while (position < end) {
        const id = readU16(source, position);
        const size = readU16(source, position + 2);
        const dataOffset = position + 4;
        list.push({ id, fieldOffset: position, dataOffset, data: source.slice(dataOffset, dataOffset + size) });
        position = dataOffset + size;
    }
    return list;
}
/**
 * 在归档字节中查找指定名称的本地头与中央目录项布局。
 * @param source 完整归档字节。
 * @param name 目标条目完整名称。
 */
function findEntryLayout(source: Uint8Array, name: string): EntryLayout {
    let eocd = -1;
    for (let i = source.length - 22; i >= 0; i--) {
        if (readU32(source, i) === 0x06054b50) {
            eocd = i;
            break;
        }
    }
    if (eocd < 0)
        throw new Error("测试归档缺少 EOCD。");
    let total = readU16(source, eocd + 10);
    let centralStart = readU32(source, eocd + 16);
    if (total === 0xffff || centralStart === 0xffffffff) {
        const locator = eocd - 20;
        if (locator >= 0 && readU32(source, locator) === 0x07064b50) {
            const zip64Offset = readU64(source, locator + 8);
            if (readU32(source, zip64Offset) === 0x06064b50) {
                total = readU64(source, zip64Offset + 32);
                centralStart = readU64(source, zip64Offset + 48);
            }
        }
    }
    let position = centralStart;
    for (let index = 0; index < total; index++) {
        if (readU32(source, position) !== 0x02014b50)
            throw new Error("测试归档中央目录签名错误。");
        const centralVersion = readU16(source, position + 6);
        const centralFlags = readU16(source, position + 8);
        const centralMethod = readU16(source, position + 10);
        const crc = readU32(source, position + 16);
        let compressedSize = readU32(source, position + 20);
        let uncompressedSize = readU32(source, position + 24);
        let localOffset = readU32(source, position + 42);
        const nameLength = readU16(source, position + 28);
        const extraLength = readU16(source, position + 30);
        const commentLength = readU16(source, position + 32);
        const entryName = text(source.slice(position + 46, position + 46 + nameLength));
        const centralExtraStart = position + 46 + nameLength;
        const centralExtras = parseExtraLayout(source, centralExtraStart, extraLength);
        if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
            const zip64 = centralExtras.find(field => field.id === 0x0001);
            if (!zip64)
                throw new Error("测试归档 ZIP64 中央目录条目缺少 0x0001 extra。");
            let zip64Pos = 0;
            if (uncompressedSize === 0xffffffff) {
                uncompressedSize = readU64(zip64.data, zip64Pos);
                zip64Pos += 8;
            }
            if (compressedSize === 0xffffffff) {
                compressedSize = readU64(zip64.data, zip64Pos);
                zip64Pos += 8;
            }
            if (localOffset === 0xffffffff)
                localOffset = readU64(zip64.data, zip64Pos);
        }
        if (entryName === name) {
            if (readU32(source, localOffset) !== 0x04034b50)
                throw new Error("测试归档本地头签名错误。");
            const localVersion = readU16(source, localOffset + 4);
            const localFlags = readU16(source, localOffset + 6);
            const localMethod = readU16(source, localOffset + 8);
            const localCrc = readU32(source, localOffset + 14);
            const localNameLength = readU16(source, localOffset + 26);
            const localExtraLength = readU16(source, localOffset + 28);
            const localExtraStart = localOffset + 30 + localNameLength;
            const localExtras = parseExtraLayout(source, localExtraStart, localExtraLength);
            return {
                localOffset,
                localVersion,
                localFlags,
                localMethod,
                crc32: localCrc,
                localExtras,
                dataStart: localExtraStart + localExtraLength,
                centralOffset: position,
                centralVersion,
                centralFlags,
                centralMethod,
                compressedSize,
                uncompressedSize,
                centralExtras
            };
        }
        position = centralExtraStart + extraLength + commentLength;
    }
    throw new Error(`测试归档中找不到条目：${name}`);
}
/**
 * 读取扩展字段列表中指定 ID 的负载。
 * @param list 扩展字段布局列表。
 * @param id 目标扩展字段 ID。
 */
function extraData(list: ExtraFieldLayout[], id: number): Uint8Array | null {
    return list.find(field => field.id === id)?.data ?? null;
}
/**
 * 读取条目流的全部解压数据并关闭流。
 * @param stream 条目解压流。
 */
function readAll(stream: Stream): Uint8Array {
    const chunks: Uint8Array[] = [];
    const buffer = new Uint8Array(257);
    try {
        while (true) {
            const n = stream.read(buffer, 0, buffer.length);
            if (n <= 0)
                break;
            chunks.push(buffer.slice(0, n));
        }
    }
    finally {
        stream.close();
    }
    return joinBytes(...chunks);
}
/**
 * 从归档中读取指定条目的未压缩文本。
 * @param archive 已打开的归档。
 * @param name 条目完整名称。
 */
function readEntryText(archive: ZipArchive, name: string): string {
    return text(readAll(archive.getEntry(name)!.open()));
}

const rsaA = new RSA(1024);
const rsaB = new RSA(1024);
const rsaOther = new RSA(1024);
const recipientA = createStrongRecipient(rsaA);
const recipientB = createStrongRecipient(rsaB);
const privatePemA = exportPrivateKeyPem(rsaA, "pkcs8");
const privateDerA = exportPrivateKeyDer(rsaA, "pkcs8");
const spkiB = exportPublicKeyDer(rsaB, { format: "spki" });
/**
 * 生成纯 TS 自签 RSA X.509 v3 证书（仅用于测试接收者证书输入，不验证信任链）。
 * @param key 证书公钥对应的 RSA 密钥。
 * @param subject 证书主题通用名。
 */
function issueRsaCertificate(key: RSA, subject: string): Uint8Array {
    const seq = (...items: Uint8Array[]) => new DerWriter().writeSequence(...items).toBytes();
    const element = (tag: number, data: Uint8Array) => new DerWriter().writeElement(tag, data).toBytes();
    const oid = (id: string) => new DerWriter().writeObjectIdentifier(id).toBytes();
    const name = (value: string) => seq(element(49, seq(oid("2.5.4.3"), element(12, bytes(value)))));
    const algorithmIdentifier = seq(oid("1.2.840.113549.1.1.11"), element(5, new Uint8Array()));
    const tbs = seq(
        new DerWriter().writeContext(0, new DerWriter().writeInteger(2).toBytes()).writeInteger(1).toBytes(),
        algorithmIdentifier,
        name("SES Integration CA"),
        seq(element(23, bytes("240101000000Z")), element(23, bytes("340101000000Z"))),
        name(subject),
        exportPublicKeyDer(key, { format: "spki" })
    );
    const signature = key.sign(tbs);
    return seq(tbs, algorithmIdentifier, new DerWriter().writeBitString(signature).toBytes());
}
const certPemA = encodePem("CERTIFICATE", issueRsaCertificate(rsaA, "SES Recipient A"));
const certPemB = encodePem("CERTIFICATE", issueRsaCertificate(rsaB, "SES Recipient B"));
const ALGORITHMS = { 128: 0x660e, 192: 0x660f, 256: 0x6610 } as const;
/**
 * 加载 Node 内建模块；浏览器环境下返回 null，使独立校验用例可安全跳过。
 * @param name 内建模块名（不含 node: 前缀）。
 */
async function loadNodeBuiltin(name: string): Promise<any | null> {
    const proc = (globalThis as { process?: { versions?: { node?: string } } }).process;
    if (!proc?.versions?.node)
        return null;
    try {
        return await import(`node:${name}`);
    }
    catch {
        return null;
    }
}
/**
 * 独立按 CryptoAPI SHA-1/AES 规则计算 40 字节密钥材料。
 * @param nodeCrypto Node crypto 模块。
 * @param input 参与派生的字节串。
 */
function nodeCryptoApiMaterial(nodeCrypto: any, input: Uint8Array): Uint8Array {
    const digest = new Uint8Array(nodeCrypto.createHash("sha1").update(input).digest());
    const a = new Uint8Array(64).fill(0x36);
    const b = new Uint8Array(64).fill(0x5c);
    for (let i = 0; i < 20; i++) {
        a[i] ^= digest[i];
        b[i] ^= digest[i];
    }
    return joinBytes(
        new Uint8Array(nodeCrypto.createHash("sha1").update(a).digest()),
        new Uint8Array(nodeCrypto.createHash("sha1").update(b).digest())
    );
}
/**
 * 校验并移除 Node AES-CBC 解密结果的 PKCS#7 填充。
 * @param data 带填充的明文。
 */
function nodeUnpad(data: Uint8Array): Uint8Array {
    const length = data[data.length - 1];
    expect(length >= 1 && length <= 16).toBe(true);
    for (let i = data.length - length; i < data.length; i++)
        expect(data[i]).toBe(length);
    return data.subarray(0, data.length - length);
}

describe("ZIP SES 证书条目集成", () => {
    it("默认 strong256、strong128/192/256 证书与组合模式、多接收者及中央 extra/版本/Flags", () => {
        const defaultTarget = new MemoryStream();
        const defaultArchive = ZipArchive.create(defaultTarget, true, { recipients: [certPemA] });
        defaultArchive.addEntry("default.txt", "default-strong256", "optimal");
        defaultArchive.close();
        const defaultBytes = Uint8Array.from(defaultTarget.toArray());
        const defaultLayout = findEntryLayout(defaultBytes, "default.txt");
        expect(defaultLayout.localVersion).toBe(61);
        expect(defaultLayout.centralVersion).toBe(61);
        expect(defaultLayout.localFlags & 0x41).toBe(0x41);
        expect(defaultLayout.centralFlags & 0x41).toBe(0x41);
        expect(defaultLayout.localMethod).toBe(8);
        expect(defaultLayout.centralMethod).toBe(8);
        const defaultCentralStrong = extraData(defaultLayout.centralExtras, 0x0017);
        expect(defaultCentralStrong !== null).toBe(true);
        expect(hex(defaultCentralStrong!)).toBe(hex(buildStrongCertificateExtra(256, [recipientA]).subarray(4)));
        const defaultLocalStrong = extraData(defaultLayout.localExtras, 0x0017);
        expect(defaultLocalStrong !== null).toBe(true);
        expect(hex(defaultLocalStrong!)).toBe(hex(defaultCentralStrong!));
        const defaultInfo = parseStrongExtraInfo(defaultCentralStrong!);
        expect(defaultInfo.bits).toBe(256);
        expect(defaultInfo.algorithmId).toBe(ALGORITHMS[256]);
        expect(defaultInfo.flags).toBe(0x0102);
        expect(defaultInfo.password).toBe(false);
        expect(defaultInfo.certificates).toBe(true);
        expect(defaultInfo.recipientCount).toBe(1);
        expect(defaultInfo.hashAlgorithm).toBe(0x8004);
        expect(defaultInfo.hashSize).toBe(20);
        expect(hex(defaultInfo.recipients![0])).toBe(hex(recipientA.keyHash));
        const defaultHeaderLength = strongHeaderLength((position, count) => defaultBytes.subarray(position, position + count), defaultLayout.dataStart, defaultLayout.compressedSize);
        const defaultHeader = parseStrongHeaderHeader(
            defaultBytes.slice(defaultLayout.dataStart, defaultLayout.dataStart + defaultHeaderLength),
            defaultLayout.crc32,
            defaultLayout.uncompressedSize
        );
        expect(defaultHeader.certificates).toBe(true);
        expect(defaultHeader.password).toBe(false);
        expect(defaultHeader.flags).toBe(0x0102);
        expect(defaultHeader.bits).toBe(256);
        expect(defaultHeader.recipientCount).toBe(1);
        expect(hex(defaultHeader.recipients[0].hash)).toBe(hex(recipientA.keyHash));
        for (const options of [
            { privateKey: rsaA },
            { privateKey: privatePemA },
            { privateKey: privateDerA },
            { decryptionKey: rsaA }
        ] as const) {
            const reader = new ZipArchive(defaultBytes, "read", true, options);
            expect(reader.getEntry("default.txt")!.encryption).toBe("strong256");
            expect(readEntryText(reader, "default.txt")).toBe("default-strong256");
            reader.close();
        }

        for (const bits of [128, 192, 256] as const) {
            const target = new MemoryStream();
            const archive = ZipArchive.create(target, true, {
                recipients: [certPemA, spkiB] as ZipSesRecipientInput[],
                encryption: `strong${bits}`
            });
            archive.addEntry("add.txt", "added-cert-data", "none");
            const stream = archive.createEntry("stream.txt", "optimal").open();
            const streamData = bytes(`stream-cert-${bits}-数据`);
            stream.write(streamData, 0, 5);
            stream.flush();
            stream.write(streamData, 5, streamData.length - 5);
            stream.close();
            archive.close();
            const data = Uint8Array.from(target.toArray());
            const addLayout = findEntryLayout(data, "add.txt");
            expect(addLayout.localVersion).toBe(61);
            expect(addLayout.centralVersion).toBe(61);
            expect(addLayout.centralMethod).toBe(0);
            expect(addLayout.localMethod).toBe(0);
            expect(addLayout.centralFlags & 0x41).toBe(0x41);
            const centralStrong = extraData(addLayout.centralExtras, 0x0017)!;
            const info = parseStrongExtraInfo(centralStrong);
            expect(info.bits).toBe(bits);
            expect(info.algorithmId).toBe(ALGORITHMS[bits]);
            expect(info.flags).toBe(0x0102);
            expect(info.certificates).toBe(true);
            expect(info.password).toBe(false);
            expect(info.recipientCount).toBe(2);
            expect(info.hashAlgorithm).toBe(0x8004);
            expect(info.hashSize).toBe(20);
            expect(hex(info.recipients![0])).toBe(hex(recipientA.keyHash));
            expect(hex(info.recipients![1])).toBe(hex(recipientB.keyHash));
            expect(hex(centralStrong)).toBe(hex(buildStrongCertificateExtra(bits, [recipientA, recipientB]).subarray(4)));
            for (const [key, label] of [[rsaA, "A"], [rsaB, "B"]] as const) {
                const reader = new ZipArchive(data, "read", true, { privateKey: key });
                expect(reader.getEntry("add.txt")!.encryption).toBe(`strong${bits}`);
                expect(reader.getEntry("stream.txt")!.encryption).toBe(`strong${bits}`);
                expect(text(readAll(reader.getEntry("add.txt")!.open()))).toBe("added-cert-data");
                expect(text(readAll(reader.getEntry("stream.txt")!.open()))).toBe(`stream-cert-${bits}-数据`);
                reader.close();
                expect(label.length).toBe(1);
            }
            const wrongReader = new ZipArchive(data, "read", true, { privateKey: rsaOther });
            expectError(() => wrongReader.getEntry("add.txt")!.open(), /私钥|接收者|不匹配/);
            wrongReader.close();

            const comboPassword = `combo-${bits}-密码`;
            const comboTarget = new MemoryStream();
            const comboArchive = ZipArchive.create(comboTarget, true, {
                recipients: [certPemA, rsaB],
                password: comboPassword,
                encryption: `strong${bits}`
            });
            comboArchive.addEntry("combo.txt", `combo-data-${bits}`, "optimal");
            comboArchive.close();
            const comboBytes = Uint8Array.from(comboTarget.toArray());
            const comboLayout = findEntryLayout(comboBytes, "combo.txt");
            expect(comboLayout.localVersion).toBe(61);
            expect(comboLayout.centralVersion).toBe(61);
            const comboInfo = parseStrongExtraInfo(extraData(comboLayout.centralExtras, 0x0017)!);
            expect(comboInfo.flags).toBe(0x0103);
            expect(comboInfo.password).toBe(true);
            expect(comboInfo.certificates).toBe(true);
            expect(comboInfo.bits).toBe(bits);
            expect(comboInfo.recipientCount).toBe(2);
            expect(hex(comboInfo.recipients![1])).toBe(hex(recipientB.keyHash));
            for (const readerOptions of [
                { privateKey: rsaA },
                { privateKey: rsaB },
                { password: comboPassword },
                { privateKey: rsaOther, password: comboPassword }
            ] as const) {
                const reader = new ZipArchive(comboBytes, "read", true, readerOptions);
                expect(reader.getEntry("combo.txt")!.encryption).toBe(`strong${bits}`);
                expect(readEntryText(reader, "combo.txt")).toBe(`combo-data-${bits}`);
                reader.close();
            }
            const wrongPasswordReader = new ZipArchive(comboBytes, "read", true, { password: "wrong-password" });
            expectError(() => wrongPasswordReader.getEntry("combo.txt")!.open(), /密码错误|数据损坏|强加密/);
            wrongPasswordReader.close();
            const noCredentialReader = new ZipArchive(comboBytes, "read", true, {});
            expectError(() => noCredentialReader.getEntry("combo.txt")!.open(), /privateKey|password|私钥/);
            noCredentialReader.close();
        }
    });

    it("条目级选项、certificateRecipients/decryptionKey 别名与非法组合报错", () => {
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true);
        archive.addEntry("entry-cert.txt", "entry-cert", {
            certificateRecipients: [certPemB],
            compressionLevel: "none"
        });
        archive.addEntry("entry-combo.txt", "entry-combo", {
            recipients: [certPemA],
            password: "entry-password",
            encryption: "strong128",
            compressionLevel: "optimal"
        });
        archive.close();
        const data = Uint8Array.from(target.toArray());
        const certLayout = findEntryLayout(data, "entry-cert.txt");
        const certInfo = parseStrongExtraInfo(extraData(certLayout.centralExtras, 0x0017)!);
        expect(certInfo.bits).toBe(256);
        expect(certInfo.flags).toBe(0x0102);
        expect(hex(certInfo.recipients![0])).toBe(hex(recipientB.keyHash));
        const comboLayout = findEntryLayout(data, "entry-combo.txt");
        const comboInfo = parseStrongExtraInfo(extraData(comboLayout.centralExtras, 0x0017)!);
        expect(comboInfo.bits).toBe(128);
        expect(comboInfo.flags).toBe(0x0103);
        const certReader = new ZipArchive(data, "read", true, { decryptionKey: exportPrivateKeyPem(rsaB, "pkcs8") });
        expect(readEntryText(certReader, "entry-cert.txt")).toBe("entry-cert");
        certReader.close();
        const comboReader = new ZipArchive(data, "read", true, { decryptionKey: privatePemA, password: "entry-password" });
        expect(readEntryText(comboReader, "entry-combo.txt")).toBe("entry-combo");
        comboReader.close();
        const comboTarget = new MemoryStream();
        const aliasArchive = ZipArchive.create(comboTarget, true, {
            certificateRecipients: [certPemA],
            decryptionKey: privatePemA,
            password: "alias-password",
            encryption: "strong192"
        });
        aliasArchive.addEntry("alias.txt", "alias-data", "none");
        aliasArchive.close();
        const aliasReader = new ZipArchive(Uint8Array.from(comboTarget.toArray()), "read", true, { decryptionKey: privatePemA });
        expect(readEntryText(aliasReader, "alias.txt")).toBe("alias-data");
        aliasReader.close();

        const sink = new MemoryStream();
        expectError(() => ZipArchive.create(sink, true, { recipients: [certPemA], encryption: "aes256" }), /强加密|证书接收者|非强加密/);
        expectError(() => ZipArchive.create(sink, true, { encryption: "strong256" }), /password|证书接收者|强加密/);
        expectError(() => ZipArchive.create(sink, true, { recipients: [], encryption: "strong192" }), /password|证书接收者|强加密/);
        expectError(() => ZipArchive.create(sink, true, { recipients: ["not-a-certificate"] }), /接收者|公钥|证书|PEM|DER|未找到/);
        const emptyTarget = new MemoryStream();
        const emptyArchive = ZipArchive.create(emptyTarget, true);
        expectError(() => emptyArchive.addEntry("bad.txt", "bad", { recipients: [certPemA], encryption: "zipcrypto" }), /强加密|非强加密|证书/);
        expectError(() => emptyArchive.addEntry("bad2.txt", "bad", { encryption: "strong192" }), /password|证书接收者|强加密/);
        expectError(() => emptyArchive.addEntry("bad3.txt", "bad", { recipients: [], encryption: "strong256" }), /password|证书接收者|强加密/);
        emptyArchive.close();
    });

    it("Update 修改保留证书加密、新增条目、组合模式保留与切换", () => {
        // 场景 A：仅证书正文修改 + 新增另一接收者条目。
        const created = new MemoryStream();
        const creator = ZipArchive.create(created, true, { recipients: [certPemA], encryption: "strong128" });
        creator.addEntry("modify.txt", "before", "none");
        creator.addEntry("keep.txt", "keep-cert", "optimal");
        creator.close();
        const original = Uint8Array.from(created.toArray());
        const updateStream = new MemoryStream();
        updateStream.write(original, 0, original.length);
        updateStream.position = 0;
        const updating = new ZipArchive(updateStream, ZipArchiveMode.update, true, { privateKey: rsaA });
        const editStream = updating.getEntry("modify.txt")!.open();
        expect(text(readAllPrefix(editStream))).toBe("before");
        editStream.seek(0, SeekOrigin.end);
        const suffix = bytes(" +updated");
        editStream.write(suffix, 0, suffix.length);
        editStream.close();
        updating.addEntry("new.txt", "new-for-B", {
            recipients: [certPemB],
            encryption: "strong256",
            compressionLevel: "optimal"
        });
        updating.close();
        const updated = Uint8Array.from(updateStream.toArray());
        const readerA = new ZipArchive(updated, "read", true, { privateKey: rsaA });
        expect(readerA.getEntry("modify.txt")!.encryption).toBe("strong128");
        expect(readEntryText(readerA, "modify.txt")).toBe("before +updated");
        expect(text(readAll(readerA.getEntry("keep.txt")!.open()))).toBe("keep-cert");
        const modifyLayout = findEntryLayout(updated, "modify.txt");
        expect(modifyLayout.localVersion).toBe(61);
        expect(modifyLayout.centralVersion).toBe(61);
        const modifyInfo = parseStrongExtraInfo(extraData(modifyLayout.centralExtras, 0x0017)!);
        expect(modifyInfo.flags).toBe(0x0102);
        expect(modifyInfo.certificates).toBe(true);
        expect(modifyInfo.recipientCount).toBe(1);
        expect(hex(modifyInfo.recipients![0])).toBe(hex(recipientA.keyHash));
        expect(hex(extraData(modifyLayout.centralExtras, 0x0017)!)).toBe(hex(buildStrongCertificateExtra(128, [recipientA]).subarray(4)));
        const keepInfo = parseStrongExtraInfo(extraData(findEntryLayout(updated, "keep.txt").centralExtras, 0x0017)!);
        expect(keepInfo.bits).toBe(128);
        expect(hex(keepInfo.recipients![0])).toBe(hex(recipientA.keyHash));
        expectError(() => readerA.getEntry("new.txt")!.open(), /私钥|接收者|不匹配/);
        readerA.close();
        const readerB = new ZipArchive(updated, "read", true, { privateKey: rsaB });
        expect(readEntryText(readerB, "new.txt")).toBe("new-for-B");
        expect(readerB.getEntry("new.txt")!.encryption).toBe("strong256");
        readerB.close();

        // 场景 B：组合模式修改保留 Flags 0x0103，并可切到纯密码 strong 或 WinZip AES。
        const comboCreated = new MemoryStream();
        const comboCreator = ZipArchive.create(comboCreated, true, {
            recipients: [certPemA],
            password: "combo-update-pw",
            encryption: "strong192"
        });
        comboCreator.addEntry("combo.txt", "combo-before", "optimal");
        comboCreator.addEntry("switch.txt", "switch-me", "none");
        comboCreator.close();
        const comboOriginal = Uint8Array.from(comboCreated.toArray());
        const comboUpdateStream = new MemoryStream();
        comboUpdateStream.write(comboOriginal, 0, comboOriginal.length);
        comboUpdateStream.position = 0;
        const comboUpdating = new ZipArchive(comboUpdateStream, ZipArchiveMode.update, true, {
            privateKey: rsaA,
            password: "combo-update-pw"
        });
        const comboEdit = comboUpdating.getEntry("combo.txt")!.open();
        expect(text(readAllPrefix(comboEdit))).toBe("combo-before");
        comboEdit.seek(0, SeekOrigin.end);
        comboEdit.write(bytes("!"), 0, 1);
        comboEdit.close();
        comboUpdating.getEntry("switch.txt")!.encrypt("entry-switch-pass", "aes256");
        comboUpdating.close();
        const comboUpdated = Uint8Array.from(comboUpdateStream.toArray());
        const comboReader = new ZipArchive(comboUpdated, "read", true, { privateKey: rsaA });
        expect(readEntryText(comboReader, "combo.txt")).toBe("combo-before!");
        expect(comboReader.getEntry("combo.txt")!.encryption).toBe("strong192");
        const comboLayout = findEntryLayout(comboUpdated, "combo.txt");
        const comboInfo = parseStrongExtraInfo(extraData(comboLayout.centralExtras, 0x0017)!);
        expect(comboInfo.flags).toBe(0x0103);
        expect(comboInfo.password).toBe(true);
        expect(comboInfo.certificates).toBe(true);
        expect(hex(comboInfo.recipients![0])).toBe(hex(recipientA.keyHash));
        comboReader.close();
        const passwordReader = new ZipArchive(comboUpdated, "read", true, { password: "combo-update-pw" });
        expect(readEntryText(passwordReader, "combo.txt")).toBe("combo-before!");
        passwordReader.close();
        const switchedReader = new ZipArchive(comboUpdated, "read", true, { password: "entry-switch-pass" });
        expect(switchedReader.getEntry("switch.txt")!.encryption).toBe("aes256");
        expect(readEntryText(switchedReader, "switch.txt")).toBe("switch-me");
        expect(extraData(findEntryLayout(comboUpdated, "switch.txt").centralExtras, 0x0017)).toBe(null);
        switchedReader.close();

        // 场景 C：archive.encrypt 将证书条目整体切换为纯密码 strong（移除证书 extra SRList）。
        const switchStream = new MemoryStream();
        const switchCreator = ZipArchive.create(switchStream, true, { recipients: [certPemA], encryption: "strong256" });
        switchCreator.addEntry("a.txt", "alpha", "optimal");
        switchCreator.addEntry("b.txt", "beta", "none");
        switchCreator.close();
        const switchBytes = Uint8Array.from(switchStream.toArray());
        const switchUpdate = new MemoryStream();
        switchUpdate.write(switchBytes, 0, switchBytes.length);
        switchUpdate.position = 0;
        const switching = new ZipArchive(switchUpdate, ZipArchiveMode.update, true, { privateKey: rsaA });
        switching.encrypt("all-password", "strong256");
        switching.close();
        const switchedBytes = Uint8Array.from(switchUpdate.toArray());
        const switchedArchive = new ZipArchive(switchedBytes, "read", true, { password: "all-password" });
        expect(switchedArchive.getEntry("a.txt")!.encryption).toBe("strong256");
        expect(readEntryText(switchedArchive, "a.txt")).toBe("alpha");
        expect(readEntryText(switchedArchive, "b.txt")).toBe("beta");
        switchedArchive.close();
        for (const name of ["a.txt", "b.txt"]) {
            const layout = findEntryLayout(switchedBytes, name);
            expect(layout.localVersion).toBe(51);
            expect(layout.centralVersion).toBe(51);
            const payload = extraData(layout.centralExtras, 0x0017)!;
            expect(hex(payload)).toBe(hex(buildStrongExtra(256).subarray(4)));
            const info = parseStrongExtraInfo(payload);
            expect(info.flags).toBe(0x0001);
            expect(info.password).toBe(true);
            expect(info.certificates).toBe(false);
            expect(info.recipientCount).toBe(0);
            expect(extraData(layout.localExtras, 0x0017)).toBe(null);
        }
    });

    it("错误私钥/密码/凭据缺失、篡改拒绝与顺序读取支持证书私钥及密码回退", async () => {
        const target = new MemoryStream();
        const archive = ZipArchive.create(target, true, { recipients: [certPemA, rsaB], encryption: "strong128" });
        archive.addEntry("store.txt", "store-cert-payload", "none");
        archive.addEntry("deflate.txt", "deflate-cert-payload ".repeat(20), "optimal");
        archive.close();
        const original = Uint8Array.from(target.toArray());

        const missingKey = new ZipArchive(original, "read", true, {});
        expectError(() => missingKey.getEntry("store.txt")!.open(), /仅允许证书私钥解密.*privateKey|需要.*私钥/);
        expectError(() => missingKey.getEntry("store.txt")!.open("any-password"), /仅允许证书私钥解密.*privateKey|需要.*私钥/);
        missingKey.close();
        const wrongKey = new ZipArchive(original, "read", true, { privateKey: rsaOther });
        expectError(() => wrongKey.getEntry("store.txt")!.open(), /私钥|不匹配|接收者/);
        wrongKey.close();

        const layout = findEntryLayout(original, "store.txt");
        const headerLength = strongHeaderLength((p, n) => original.subarray(p, p + n), layout.dataStart, layout.compressedSize);
        const headerStart = layout.dataStart;
        const ivSize = readU16(original, headerStart);
        const profileStart = headerStart + 6 + ivSize;
        const erdSize = readU16(original, profileStart + 8);
        const firstHashOffset = profileStart + 10 + erdSize + 4 + 4 + 2;

        const tamperedHeader = original.slice();
        tamperedHeader[firstHashOffset] ^= 1;
        const tamperedHeaderReader = new ZipArchive(tamperedHeader, "read", true, { privateKey: rsaA });
        expectError(() => tamperedHeaderReader.getEntry("store.txt")!.open(), /私钥|接收者|不匹配/);
        tamperedHeaderReader.close();

        const tamperedData = original.slice();
        tamperedData[layout.dataStart + headerLength + layout.compressedSize - headerLength - 1] ^= 1;
        const tamperedDataReader = new ZipArchive(tamperedData, "read", true, { privateKey: rsaA });
        expectError(() => readAll(tamperedDataReader.getEntry("store.txt")!.open()), /强加密|CRC|填充|大小|损坏|错误/);
        tamperedDataReader.close();

        const tamperedCentral = original.slice();
        const strongField = layout.centralExtras.find(field => field.id === 0x0017)!;
        writeU16(tamperedCentral, strongField.dataOffset + 6, 0x4102);
        expectError(() => new ZipArchive(tamperedCentral, "read", true, { privateKey: rsaA }), /强加密|3DES|标志/);

        for (const privateKey of [rsaA, privatePemA, privateDerA]) {
            const names: string[] = [];
            for (const entry of ZipArchive.readSequential(new ForwardOnly(original), { privateKey })) {
                names.push(entry.fullName);
                expect(entry.encryption).toBe("strong128");
                const out: number[] = [];
                for (const chunk of entry.data)
                    out.push(...chunk);
                expect(text(Uint8Array.from(out))).toBe(entry.fullName === "store.txt" ? "store-cert-payload" : "deflate-cert-payload ".repeat(20));
            }
            expect(names.join(",")).toBe("store.txt,deflate.txt");
        }
        const asyncNames: string[] = [];
        for await (const entry of ZipArchive.readSequentialAsync(new ForwardOnly(original), { decryptionKey: privatePemA })) {
            asyncNames.push(entry.fullName);
            const chunks: Uint8Array[] = [];
            for await (const chunk of entry.data)
                chunks.push(chunk);
            expect(text(joinBytes(...chunks))).toBe(entry.fullName === "store.txt" ? "store-cert-payload" : "deflate-cert-payload ".repeat(20));
        }
        expect(asyncNames.join(",")).toBe("store.txt,deflate.txt");

        expectError(() => {
            for (const entry of ZipArchive.readSequential(new ForwardOnly(original), {})) {
                for (const _chunk of entry.data) { /* 触发仅证书解密错误 */ }
            }
        }, /仅允许证书私钥解密.*privateKey|需要.*私钥/);
        expectError(() => {
            for (const entry of ZipArchive.readSequential(new ForwardOnly(original), { privateKey: rsaOther })) {
                for (const _chunk of entry.data) { /* 触发错误私钥错误 */ }
            }
        }, /私钥|不匹配|接收者/);

        const comboCreated = new MemoryStream();
        const combo = ZipArchive.create(comboCreated, true, {
            recipients: [certPemA],
            password: "seq-combo-pw",
            encryption: "strong256"
        });
        combo.addEntry("combo.txt", "sequential-combo-data", "optimal");
        combo.close();
        const comboBytes = Uint8Array.from(comboCreated.toArray());
        const sequentialPasswordNames: string[] = [];
        for (const entry of ZipArchive.readSequential(new ForwardOnly(comboBytes), { password: "seq-combo-pw" })) {
            sequentialPasswordNames.push(entry.fullName);
            for (const _chunk of entry.data) { /* 读取并校验 */ }
        }
        expect(sequentialPasswordNames.join(",")).toBe("combo.txt");
        expectError(() => {
            for (const entry of ZipArchive.readSequential(new ForwardOnly(comboBytes), { password: "wrong" })) {
                for (const _chunk of entry.data) { /* 触发错误密码错误 */ }
            }
        }, /密码错误|数据损坏|强加密/);
        expectError(() => {
            for (const entry of ZipArchive.readSequential(new ForwardOnly(comboBytes), { privateKey: rsaOther })) {
                for (const _chunk of entry.data) { /* 触发错误私钥错误 */ }
            }
        }, /私钥|不匹配|接收者/);
        const sequentialComboNames: string[] = [];
        for (const entry of ZipArchive.readSequential(new ForwardOnly(comboBytes), { privateKey: rsaA })) {
            sequentialComboNames.push(entry.fullName);
            for (const _chunk of entry.data) { /* 读取并校验 */ }
        }
        expect(sequentialComboNames.join(",")).toBe("combo.txt");
    });

    it("非 seekable 流式写入/读取、空条目与 Node crypto 独立校验 SIMPLEBLOB", async () => {
        const target = new ForwardOnly();
        const archive = ZipArchive.create(target, true, { recipients: [certPemA], encryption: "strong256" });
        const data = Uint8Array.from({ length: 16401 }, (_, index) => (index * 17 + 3) & 0xff);
        archive.addEntry("store.bin", data, "none");
        const deflateStream = archive.createEntry("deflate.txt", "optimal").open();
        deflateStream.write(data, 0, 4096);
        deflateStream.flush();
        deflateStream.write(data, 4096, data.length - 4096);
        deflateStream.close();
        archive.addEntry("empty.txt", "", "none");
        archive.close();
        const bytesOut = Uint8Array.from(target.toArray());
        for (const name of ["store.bin", "deflate.txt", "empty.txt"]) {
            const layout = findEntryLayout(bytesOut, name);
            expect(layout.localVersion).toBe(61);
            expect(layout.centralVersion).toBe(61);
            expect(parseStrongExtraInfo(extraData(layout.centralExtras, 0x0017)!).flags).toBe(0x0102);
        }
        const reader = new ZipArchive(bytesOut, "read", true, { privateKey: rsaA });
        expect(sameBytes(readAll(reader.getEntry("store.bin")!.open()), data)).toBe(true);
        expect(sameBytes(readAll(reader.getEntry("deflate.txt")!.open()), data)).toBe(true);
        expect(readAll(reader.getEntry("empty.txt")!.open()).length).toBe(0);
        reader.close();
        const sequentialNames: string[] = [];
        for (const entry of ZipArchive.readSequential(new ForwardOnly(bytesOut), { privateKey: rsaA })) {
            sequentialNames.push(entry.fullName);
            for (const _chunk of entry.data) { /* 读取并校验 */ }
        }
        expect(sequentialNames.join(",")).toBe("store.bin,deflate.txt,empty.txt");

        const nodeCrypto = await loadNodeBuiltin("crypto");
        if (!nodeCrypto)
            return;
        const nodeZlib = await loadNodeBuiltin("zlib");
        const BufferCtor = (globalThis as { Buffer?: { from(data: Uint8Array): Uint8Array } }).Buffer!;
        const buffer = (value: Uint8Array) => BufferCtor.from(value);
        const layout = findEntryLayout(bytesOut, "store.bin");
        const headerLength = strongHeaderLength((p, n) => bytesOut.subarray(p, p + n), layout.dataStart, layout.compressedSize);
        const header = bytesOut.subarray(layout.dataStart, layout.dataStart + headerLength);
        const parsed = parseStrongHeaderHeader(header, layout.crc32, layout.uncompressedSize);
        const entryRecipient = parsed.recipients.find(recipient => sameBytes(recipient.hash, recipientA.keyHash))!;
        expect(entryRecipient !== undefined).toBe(true);
        const nodePrivateKey = nodeCrypto.createPrivateKey(privatePemA);
        const pkcs1Padding = nodeCrypto.constants.RSA_PKCS1_PADDING;
        const reversedCipher = entryRecipient.keyBlob.slice(12).reverse();
        const masterKey = new Uint8Array(nodeCrypto.privateDecrypt({ key: nodePrivateKey, padding: pkcs1Padding }, buffer(reversedCipher)));
        expect(masterKey.length).toBe(32);
        expect(sameBytes(masterKey, new Uint8Array(nodeCrypto.privateDecrypt({ key: nodePrivateKey, padding: pkcs1Padding }, buffer(entryRecipient.keyBlob.slice(12).reverse()))))).toBe(true);
        expect(entryRecipient.keyBlob[0]).toBe(0x01);
        expect(entryRecipient.keyBlob[1]).toBe(0x02);
        expect(readU32(entryRecipient.keyBlob, 4)).toBe(ALGORITHMS[256]);
        expect(readU32(entryRecipient.keyBlob, 8)).toBe(0x0000a400);
        const masterDecipher = nodeCrypto.createDecipheriv("aes-256-cbc", buffer(masterKey), buffer(parsed.iv)).setAutoPadding(false);
        const rd = nodeUnpad(joinBytes(
            new Uint8Array(masterDecipher.update(buffer(parsed.erdData))),
            new Uint8Array(masterDecipher.final())
        ));
        expect(rd.length).toBe(32);
        const fileKey = nodeCryptoApiMaterial(nodeCrypto, joinBytes(parsed.keyIv, rd)).subarray(0, 32);
        const fileDecipher = nodeCrypto.createDecipheriv("aes-256-cbc", buffer(fileKey), buffer(parsed.iv)).setAutoPadding(false);
        const body = bytesOut.subarray(layout.dataStart + headerLength, layout.dataStart + layout.compressedSize);
        const plainAll = joinBytes(
            new Uint8Array(fileDecipher.update(buffer(joinBytes(parsed.validationData, body)))),
            new Uint8Array(fileDecipher.final())
        );
        const validationLength = parsed.validationSize - 4;
        const vdata = plainAll.subarray(0, validationLength);
        const vcrc = new DataView(plainAll.buffer, plainAll.byteOffset + validationLength, 4).getUint32(0, true);
        if (nodeZlib?.crc32)
            expect((nodeZlib.crc32(buffer(vdata)) >>> 0)).toBe(vcrc);
        const plain = plainAll.subarray(parsed.validationSize, parsed.validationSize + layout.uncompressedSize);
        expect(hex(plain)).toBe(hex(data));
        const padding = plainAll.subarray(parsed.validationSize + layout.uncompressedSize);
        expect(padding.length).toBe(16 - layout.uncompressedSize % 16);
        for (const value of padding)
            expect(value).toBe(padding.length);
    });
});

/**
 * 读取 Update 可读写流当前位置之后的全部内容但不关闭流，便于随后继续写入。
 * @param stream Update 模式条目流。
 */
function readAllPrefix(stream: Stream): Uint8Array {
    const chunks: Uint8Array[] = [];
    const buffer = new Uint8Array(257);
    while (true) {
        const n = stream.read(buffer, 0, buffer.length);
        if (n <= 0)
            break;
        chunks.push(buffer.slice(0, n));
    }
    return joinBytes(...chunks);
}
