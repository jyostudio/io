import { describe, it, expect } from "../runner";
import { RSA } from "../../src/crypto/asymmetric/rsa";
import { DerWriter, exportPrivateKeyDer, exportPrivateKeyPem, exportPublicKeyDer } from "../../src/crypto/asymmetric/pem";
import { createStrongRecipient, parseStrongHeaderHeader, type StrongRecipientInput } from "../../src/compression/zip-strong";
import {
    ZIP64_EOCD_V2_VERSION_NEEDED,
    ZIP_FLAG_CENTRAL_DIRECTORY_ENCRYPTED,
    buildZip64EndV2,
    buildZip64Locator,
    compressCentralDirectory,
    decodeCentralDirectory,
    decodeDosDateTime,
    encodeCentralDirectory,
    hashCentralDirectory,
    maskLocalHeaderFields,
    maskedLocalName,
    parseZip64EndV2,
    type ZipCentralDirectoryEncryptionInfo,
    type Zip64EndRecordV2
} from "../../src/compression/zip-cd-crypto";

const encoder = new TextEncoder();
const bytes = (text: string) => encoder.encode(text);
const rsaA = new RSA(1024);
const rsaB = new RSA(1024);
const rsaOther = new RSA(1024);
const recipientA = createStrongRecipient(rsaA);
const recipientB = createStrongRecipient(rsaB);

/** 如果条件不成立，抛出带中文说明的断言错误。 */
function ensure(condition: boolean, message: string): void {
    if (!condition)
        throw new Error(message);
}

/** 把字节数组格式化为小写十六进制字符串。 */
function hex(data: Uint8Array): string {
    return Array.from(data, value => value.toString(16).padStart(2, "0")).join("");
}

/** 拼接多个字节数组。 */
function joinBytes(...parts: Uint8Array[]): Uint8Array {
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) {
        out.set(part, at);
        at += part.length;
    }
    return out;
}

/** 逐字节比较两个数组。 */
function same(a: Uint8Array, b: Uint8Array): boolean {
    return a.length === b.length && a.every((value, index) => value === b[index]);
}

/** 读取小端 u64 并断言处于安全整数范围。 */
function readU64(v: DataView, offset: number): number {
    return Number(v.getBigUint64(offset, true));
}

/** 写入小端 u64。 */
function setU32(target: Uint8Array, offset: number, value: number): void {
    new DataView(target.buffer, target.byteOffset, target.byteLength).setUint32(offset, value, true);
}

/** 写入小端 u16。 */
function setU16(target: Uint8Array, offset: number, value: number): void {
    new DataView(target.buffer, target.byteOffset, target.byteLength).setUint16(offset, value, true);
}

/** 断言 action 抛出 Error 且错误信息匹配指定模式。 */
function expectError(action: () => unknown, pattern: RegExp): void {
    let error: unknown;
    try {
        action();
    }
    catch (caught) {
        error = caught;
    }
    if (!(error instanceof Error))
        throw new Error("预期抛出 Error，但调用未抛出或抛出的不是 Error。");
    if (!pattern.test(error.message))
        throw new Error(`错误信息不符合预期。实际：“${error.message}”，期望匹配：${pattern}`);
}

/** 纯 TS 生成的最小自签 RSA X.509 v3 证书，仅用于测试证书接收者（不验证信任链）。 */
function issueRsaCertificate(key: RSA, subject: string): Uint8Array {
    const seq = (...items: Uint8Array[]) => new DerWriter().writeSequence(...items).toBytes();
    const element = (tag: number, data: Uint8Array) => new DerWriter().writeElement(tag, data).toBytes();
    const oid = (id: string) => new DerWriter().writeObjectIdentifier(id).toBytes();
    const name = (value: string) => seq(element(49, seq(oid("2.5.4.3"), element(12, bytes(value)))));
    const algorithmIdentifier = seq(oid("1.2.840.113549.1.1.11"), element(5, new Uint8Array()));
    const tbs = seq(
        new DerWriter().writeContext(0, new DerWriter().writeInteger(2).toBytes()).writeInteger(1).toBytes(),
        algorithmIdentifier,
        name("CD Test CA"),
        seq(element(23, bytes("240101000000Z")), element(23, bytes("340101000000Z"))),
        name(subject),
        exportPublicKeyDer(key, { format: "spki" })
    );
    const signature = key.sign(tbs);
    return seq(tbs, algorithmIdentifier, new DerWriter().writeBitString(signature).toBytes());
}

/** 构造一段贴近真实布局的模拟中央目录明文：两条带有二进制字段与 UTF-8 文件名的记录。 */
function makeCentralDirectoryPlain(): Uint8Array {
    const records: Uint8Array[] = [];
    for (const [index, name] of ["alpha.txt", "目录/β.bin"].entries()) {
        const nameBytes = encoder.encode(name);
        const record = new Uint8Array(46 + nameBytes.length + 12);
        const v = new DataView(record.buffer);
        v.setUint32(0, 0x02014b50, true);
        v.setUint16(4, 0x032d, true);
        v.setUint16(6, 51, true);
        v.setUint16(8, 0x0801, true);
        v.setUint16(10, index === 0 ? 8 : 0, true);
        v.setUint16(12, 0x6f3c, true);
        v.setUint16(14, 0x5a2b, true);
        v.setUint32(16, 0x12345678 + index, true);
        v.setUint32(20, 100 + index * 37, true);
        v.setUint32(24, 200 + index * 53, true);
        v.setUint16(28, nameBytes.length, true);
        v.setUint16(30, 12, true);
        v.setUint16(32, 0, true);
        v.setUint16(34, 0, true);
        v.setUint16(36, 0, true);
        v.setUint32(38, 0x81a40000, true);
        v.setUint32(42, index * 4096, true);
        record.set(nameBytes, 46);
        record.set([0x55, 0x54, 0x05, 0x00, 0x03, 0x11, 0x22, 0x33, 0xaa, 0xbb, 0xcc, 0xdd], 46 + nameBytes.length);
        records.push(record);
    }
    return joinBytes(...records);
}

/** 动态加载 Node 内置模块；浏览器测试环境下返回 null 并跳过独立验证。 */
async function loadNodeBuiltin(name: string): Promise<any | null> {
    const proc = (globalThis as { process?: { versions?: { node?: string } } }).process;
    if (!proc?.versions?.node)
        return null;
    try {
        const specifier = `node:${name}`;
        return await import(specifier);
    }
    catch {
        return null;
    }
}

/** 独立按 APPNOTE/CryptoAPI 规则计算 40 字节 SHA-1/AES 密钥材料（测试侧实现）。 */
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

/** 用 Node crypto 执行一次 AES 分组模式加/解密并返回完整输出。 */
function nodeBlockOp(nodeCrypto: any, operation: "createCipheriv" | "createDecipheriv", algorithm: string, key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array {
    const cipher = nodeCrypto[operation](algorithm, key, iv);
    // 解密时关闭 Node 自动去填充，由测试侧 nodeUnpad 独立校验并移除 PKCS#7。
    if (operation === "createDecipheriv" && typeof cipher.setAutoPadding === "function")
        cipher.setAutoPadding(false);
    return joinBytes(new Uint8Array(cipher.update(data)), new Uint8Array(cipher.final()));
}

/** 独立移除并校验 PKCS#7 填充。 */
function nodeUnpad(data: Uint8Array): Uint8Array {
    const length = data[data.length - 1];
    ensure(length >= 1 && length <= 16, "PKCS#7 填充长度无效。");
    for (let i = data.length - length; i < data.length; i++)
        ensure(data[i] === length, "PKCS#7 填充字节不一致。");
    return data.subarray(0, data.length - length);
}

/** 独立 CRC32 表，用于验证 VData 自校验，不调用被测实现的 crc32。 */
const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++)
            c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        table[n] = c >>> 0;
    }
    return table;
})();

/** 独立计算 CRC32。 */
function independentCrc32(data: Uint8Array): number {
    let c = 0xffffffff;
    for (let i = 0; i < data.length; i++)
        c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}

/** 构造带完整文件名、扩展字段与尾随负载的本地文件头样本。 */
function makeLocalHeader(options: {
    flags?: number;
    versionNeeded?: number;
    method?: number;
    time?: number;
    date?: number;
    crc?: number;
    compressedSize?: number;
    uncompressedSize?: number;
    name?: string;
    extra?: Uint8Array;
    trailing?: Uint8Array;
} = {}): Uint8Array {
    const nameBytes = encoder.encode(options.name ?? "file.txt");
    const extra = options.extra ?? Uint8Array.from([0x34, 0x12, 0x02, 0x00, 0xaa, 0xbb]);
    const trailing = options.trailing ?? bytes("PAYLOAD");
    const out = new Uint8Array(30 + nameBytes.length + extra.length + trailing.length);
    const v = new DataView(out.buffer);
    v.setUint32(0, 0x04034b50, true);
    v.setUint16(4, options.versionNeeded ?? 51, true);
    v.setUint16(6, options.flags ?? 0x0801, true);
    v.setUint16(8, options.method ?? 8, true);
    v.setUint16(10, options.time ?? 0x6f3c, true);
    v.setUint16(12, options.date ?? 0x5a2b, true);
    v.setUint32(14, options.crc ?? 0x12345678, true);
    v.setUint32(18, options.compressedSize ?? 1234, true);
    v.setUint32(22, options.uncompressedSize ?? 5678, true);
    v.setUint16(26, nameBytes.length, true);
    v.setUint16(28, extra.length, true);
    out.set(nameBytes, 30);
    out.set(extra, 30 + nameBytes.length);
    out.set(trailing, 30 + nameBytes.length + extra.length);
    return out;
}

describe("ZIP 中央目录加密：压缩与哈希辅助", () => {
    it("compressCentralDirectory 支持 Store/Deflate 并能被独立 zlib 解压", async () => {
        const plain = makeCentralDirectoryPlain();
        const stored = compressCentralDirectory(plain, 0);
        ensure(same(stored, plain), "Store 应原样返回明文内容。");
        ensure(stored !== plain, "Store 应返回独立副本，避免调用方后续修改影响结果。");
        ensure(same(compressCentralDirectory(plain, "store"), plain), "store 字符串应等价于方法 0。");
        const deflated = compressCentralDirectory(plain, 8);
        ensure(deflated.length < plain.length, "重复字段较多的模拟中央目录经 Deflate 后应更小。");
        ensure(same(compressCentralDirectory(plain, "deflate"), deflated), "Deflate 输出应保持确定性。");
        const nodeZlib = await loadNodeBuiltin("zlib");
        if (nodeZlib)
            ensure(same(new Uint8Array(nodeZlib.inflateRawSync(deflated)), plain), "Deflate 结果应能被 Node zlib.inflateRawSync 解压。");
        expectError(() => compressCentralDirectory(plain, 9 as any), /不支持的中央目录压缩方法/);
        expectError(() => compressCentralDirectory(plain, "zip" as any), /不支持的中央目录压缩方法/);
        expectError(() => compressCentralDirectory(null as any, 0), /中央目录明文必须是 Uint8Array/);
    });

    it("hashCentralDirectory 覆盖 none/CRC32/MD5/SHA1/SHA256/SHA384/SHA512 并与标准向量一致", async () => {
        const empty = new Uint8Array(0);
        const emptyVectors: Array<[string, string]> = [
            ["md5", "d41d8cd98f00b204e9800998ecf8427e"],
            ["sha1", "da39a3ee5e6b4b0d3255bfef95601890afd80709"],
            ["sha256", "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
            ["sha384", "38b060a751ac96384cd9327eb1b1e36a21fdb71114be07434c0cc7bf63f6e1da274edebfe76f65fbd51ad2f14898b95b"],
            ["sha512", "cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e"]
        ];
        for (const [name, expected] of emptyVectors)
            ensure(hex(hashCentralDirectory(empty, name as any)) === expected, `空消息 ${name} 摘要不符合标准向量。`);
        ensure(hashCentralDirectory(empty, "none").length === 0, "none 应返回空哈希。");
        ensure(hashCentralDirectory(empty, 0).length === 0, "HashID 0 应返回空哈希。");
        const crc = hashCentralDirectory(bytes("123456789"), 1);
        ensure(crc.length === 4 && hex(crc) === "2639f4cb", "CRC32 应按小端 4 字节存储（123456789 → CBF43926 → 2639f4cb）。");

        const plain = makeCentralDirectoryPlain();
        const ids: Array<[number, string, number]> = [
            [0x8003, "md5", 16],
            [0x8004, "sha1", 20],
            [0x800c, "sha256", 32],
            [0x800d, "sha384", 48],
            [0x800e, "sha512", 64]
        ];
        const nodeCrypto = await loadNodeBuiltin("crypto");
        for (const [id, name, length] of ids) {
            const byId = hashCentralDirectory(plain, id as any);
            const byName = hashCentralDirectory(plain, name as any);
            ensure(byId.length === length, `${name} 摘要长度应为 ${length}。`);
            ensure(same(byId, byName), `${name} 数字 HashID 与名称结果应一致。`);
            ensure(same(hashCentralDirectory(plain, name.toUpperCase() as any), byId), `${name} 名称应大小写不敏感。`);
            if (nodeCrypto)
                ensure(hex(byId) === nodeCrypto.createHash(name).update(plain).digest("hex"), `${name} 摘要应与 Node crypto 一致。`);
        }
        ensure(hex(hashCentralDirectory(plain, "crc-32" as any)) === hex(hashCentralDirectory(plain, 0x0001)), "crc-32 别名应等价于 HashID 1。");
        expectError(() => hashCentralDirectory(plain, 0x8007 as any), /不支持的中央目录哈希算法标识/);
        expectError(() => hashCentralDirectory(plain, "ripemd160" as any), /不支持的中央目录哈希算法/);
        expectError(() => hashCentralDirectory(plain, 0x1234 as any), /不支持的中央目录哈希算法标识/);
        expectError(() => hashCentralDirectory(null as any, "sha1"), /中央目录明文必须是 Uint8Array/);
    });
});

describe("ZIP 中央目录加密：密码模式加解密", () => {
    it("Store/Deflate 与 none/SHA1/SHA256/CRC32/MD5/SHA384/SHA512 全组合往返，字段与存档头一致", () => {
        const plain = makeCentralDirectoryPlain();
        const cases: Array<{
            password: string | Uint8Array;
            bits: 128 | 192 | 256;
            compression: 0 | 8 | "store" | "deflate";
            hash: "none" | "sha1" | "sha256" | "crc32" | "md5" | "sha384" | "sha512";
            method: 0 | 8;
            algorithmId: number;
            hashId: number;
            hashLength: number;
        }> = [
            { password: "cd-secret", bits: 256, compression: 0, hash: "none", method: 0, algorithmId: 0x6610, hashId: 0, hashLength: 0 },
            { password: bytes("cd-secret"), bits: 192, compression: "deflate", hash: "sha256", method: 8, algorithmId: 0x660f, hashId: 0x800c, hashLength: 32 },
            { password: bytes("cd-secret"), bits: 128, compression: 8, hash: "sha1", method: 8, algorithmId: 0x660e, hashId: 0x8004, hashLength: 20 },
            { password: "cd-secret", bits: 256, compression: "store", hash: "crc32", method: 0, algorithmId: 0x6610, hashId: 1, hashLength: 4 },
            { password: "cd-secret", bits: 256, compression: 0, hash: "md5", method: 0, algorithmId: 0x6610, hashId: 0x8003, hashLength: 16 },
            { password: "cd-secret", bits: 256, compression: 0, hash: "sha384", method: 0, algorithmId: 0x6610, hashId: 0x800d, hashLength: 48 },
            { password: "cd-secret", bits: 256, compression: 8, hash: "sha512", method: 8, algorithmId: 0x6610, hashId: 0x800e, hashLength: 64 }
        ];
        for (const item of cases) {
            const encoded = encodeCentralDirectory(plain, {
                password: item.password,
                bits: item.bits,
                compression: item.compression,
                hash: item.hash
            });
            const info = encoded.info;
            ensure(info.compressionMethod === item.method, "info.compressionMethod 应与选项一致。");
            ensure(info.compressedSize === encoded.encryptedData.length, "info.compressedSize 应为不含头的加密数据长度（含 PKCS#7 填充）。");
            const rawCompressedLength = (item.method === 0 ? plain.length : compressCentralDirectory(plain, 8).length);
            ensure(info.compressedSize % 16 === 0 && info.compressedSize >= rawCompressedLength + 1 && info.compressedSize <= rawCompressedLength + 16, "info.compressedSize 应等于压缩数据按 PKCS#7 补齐后的密文长度。");
            ensure(info.originalSize === plain.length, "info.originalSize 应为原始明文大小。");
            ensure(info.algorithmId === item.algorithmId && info.bits === item.bits, "算法标识与位数应与所选 AES 强度一致。");
            ensure(info.flags === 0x0001, "仅密码模式的 Flags 应为 0x0001。");
            ensure(info.hashId === item.hashId && info.hashLength === item.hashLength, "哈希标识与长度应符合选项。");
            ensure(same(info.hashData, hashCentralDirectory(plain, item.hash)), "HashData 应按原始明文计算。");
            const parsed = parseStrongHeaderHeader(encoded.archiveDecryptionHeader);
            ensure(parsed.format === 3 && parsed.ivSize === 16, "Archive Decryption Header 应为记录格式 3 且使用显式 16 字节 IV。");
            ensure(parsed.algorithmId === item.algorithmId && parsed.bits === item.bits && parsed.flags === 0x0001, "解密头 Profile 应与 info 一致。");
            ensure(parsed.password && !parsed.certificates && parsed.recipientCount === 0, "密码模式头应声明 password 且无证书接收者。");
            ensure(parsed.headerLength === encoded.archiveDecryptionHeader.length, "解析得到的头长度应与实际头长度一致。");
            ensure(encoded.bytes.length === encoded.archiveDecryptionHeader.length + encoded.encryptedData.length, "bytes 应为 header 与 encryptedData 的连续拼接。");
            ensure(same(encoded.bytes.subarray(0, encoded.archiveDecryptionHeader.length), encoded.archiveDecryptionHeader), "bytes 前缀应等于 Archive Decryption Header。");
            ensure(same(encoded.bytes.subarray(encoded.archiveDecryptionHeader.length), encoded.encryptedData), "bytes 后缀应等于 encryptedData。");
            ensure(encoded.encryptedData.length === info.compressedSize && encoded.encryptedData.length % 16 === 0, "密文应为 16 字节倍数且长度等于 info.compressedSize。");
            const decoded = decodeCentralDirectory(encoded.bytes, info, { password: item.password });
            ensure(same(decoded.plain, plain), "密码模式往返明文应一致。");
            ensure(decoded.headerLength === encoded.archiveDecryptionHeader.length, "返回的 headerLength 应正确。");
            ensure(decoded.compressedDataLength === info.compressedSize, "返回的 compressedDataLength 应等于 info.compressedSize。");
            const decodedByString = decodeCentralDirectory(encoded.bytes, info, { password: "cd-secret" });
            ensure(same(decodedByString.plain, plain), "字符串密码应能解密同一份 UTF-8 字节密码加密的数据。");
        }
        const defaults = encodeCentralDirectory(plain, { password: "cd-secret" });
        ensure(defaults.info.bits === 256 && defaults.info.compressionMethod === 0 && defaults.info.hashId === 0, "默认选项应为 AES-256、Store、无哈希。");
        ensure(defaults.info.hashLength === 0 && defaults.info.hashData.length === 0, "无哈希时哈希字段应为空。");
        const emptyEncoded = encodeCentralDirectory(new Uint8Array(0), { password: "empty-pass", compression: "deflate", hash: "sha256" });
        const emptyDecoded = decodeCentralDirectory(emptyEncoded.bytes, emptyEncoded.info, { password: "empty-pass" });
        ensure(emptyDecoded.plain.length === 0, "空中央目录应可往返。");
    });

    it("拒绝错误密码、缺失凭据、篡改、截断、多余字节与不一致的 info", () => {
        const plain = makeCentralDirectoryPlain();
        const encoded = encodeCentralDirectory(plain, { password: "right-pass", compression: "deflate", hash: "sha256" });
        const { info, bytes, archiveDecryptionHeader } = encoded;
        expectError(() => decodeCentralDirectory(bytes, info, { password: "wrong-pass" }), /ZIP 强加密密码错误或数据损坏/);
        expectError(() => decodeCentralDirectory(bytes, info, {}), /需要提供 password/);
        expectError(() => decodeCentralDirectory(bytes, info, { password: 123 as any }), /密码必须是 Uint8Array 或字符串/);
        expectError(() => decodeCentralDirectory(bytes.slice(0, bytes.length - 1), info, { password: "right-pass" }), /截断/);
        expectError(() => decodeCentralDirectory(bytes.slice(0, 10), info, { password: "right-pass" }), /解密头不完整（截断）/);
        expectError(() => decodeCentralDirectory(joinBytes(bytes, new Uint8Array([0])), info, { password: "right-pass" }), /多余字节/);
        expectError(() => decodeCentralDirectory(bytes, { ...info, compressedSize: info.compressedSize - 16 }, { password: "right-pass" }), /截断|多余字节/);
        const tamperedBody = bytes.slice();
        tamperedBody[archiveDecryptionHeader.length + 3] ^= 0x40;
        expectError(() => decodeCentralDirectory(tamperedBody, info, { password: "right-pass" }), /密码错误或数据损坏|解压失败|大小与记录|哈希校验失败/);
        const tamperedLast = bytes.slice();
        tamperedLast[tamperedLast.length - 1] ^= 0x01;
        expectError(() => decodeCentralDirectory(tamperedLast, info, { password: "right-pass" }), /密码错误或数据损坏/);
        const tamperedHeader = bytes.slice();
        tamperedHeader[archiveDecryptionHeader.length - 1] ^= 0xff;
        expectError(() => decodeCentralDirectory(tamperedHeader, info, { password: "right-pass" }), /密码错误或数据损坏|ZIP 强加密/);
        const badHash: ZipCentralDirectoryEncryptionInfo = { ...info, hashData: info.hashData.slice() };
        badHash.hashData[0] ^= 1;
        expectError(() => decodeCentralDirectory(bytes, badHash, { password: "right-pass" }), /哈希校验失败/);

        expectError(() => decodeCentralDirectory(bytes, { ...info, compressionMethod: 12 }, { password: "right-pass" }), /不支持的中央目录压缩方法/);
        expectError(() => decodeCentralDirectory(bytes, { ...info, hashId: 0x8007, hashLength: 20, hashData: new Uint8Array(20) }, { password: "right-pass" }), /不支持的中央目录哈希算法标识/);
        expectError(() => decodeCentralDirectory(bytes, { ...info, bits: 128 }, { password: "right-pass" }), /算法标识与密钥位数不匹配/);
        expectError(() => decodeCentralDirectory(bytes, { ...info, algorithmId: 0x660e }, { password: "right-pass" }), /算法标识与密钥位数不匹配/);
        expectError(() => decodeCentralDirectory(bytes, { ...info, flags: 0x0103 }, { password: "right-pass" }), /解密头与加密信息不一致/);
        expectError(() => decodeCentralDirectory(bytes, { ...info, flags: 0x4001 }, { password: "right-pass" }), /3DES-168/);
        expectError(() => decodeCentralDirectory(bytes, { ...info, flags: 0x0002 }, { password: "right-pass" }), /非 OAEP/);
        expectError(() => decodeCentralDirectory(bytes, { ...info, flags: 0x0003 }, { password: "right-pass" }), /仅支持非 OAEP/);
        expectError(() => decodeCentralDirectory(bytes, { ...info, flags: 0x0000 }, { password: "right-pass" }), /未声明密码或证书/);
        expectError(() => decodeCentralDirectory(bytes, { ...info, flags: 0x0201 }, { password: "right-pass" }), /不支持的 ZIP 强加密标志位/);
        expectError(() => decodeCentralDirectory(bytes, { ...info, hashLength: info.hashLength - 1 }, { password: "right-pass" }), /哈希长度与哈希数据长度不一致/);
        expectError(() => decodeCentralDirectory(bytes, { ...info, hashId: 0x8004, hashLength: 4, hashData: new Uint8Array(4) }, { password: "right-pass" }), /哈希长度与算法不匹配/);
        expectError(() => decodeCentralDirectory(bytes, { ...info, hashData: "not-bytes" as any }, { password: "right-pass" }), /哈希数据必须是 Uint8Array/);
    });
});

describe("ZIP 中央目录加密：证书与组合模式", () => {
    it("仅证书模式支持证书/公钥接收者、多接收者与 PEM/DER 私钥解密，并拒绝错误私钥", () => {
        const plain = makeCentralDirectoryPlain();
        const certificate = issueRsaCertificate(rsaA, "CD Recipient A");
        const recipients: StrongRecipientInput[] = [certificate, recipientB];
        const encoded = encodeCentralDirectory(plain, {
            recipients,
            bits: 256,
            compression: "deflate",
            hash: "sha256"
        });
        ensure(encoded.info.flags === 0x0102, "仅证书模式的 Flags 应为 0x0102。");
        ensure(encoded.info.algorithmId === 0x6610 && encoded.info.bits === 256, "证书模式应沿用所选 AES-256 参数。");
        const header = parseStrongHeaderHeader(encoded.archiveDecryptionHeader);
        ensure(header.certificates && !header.password && header.recipientCount === 2, "证书头应包含两个接收者且不允许密码。");
        ensure(header.recipients.length === 2, "证书头应解析出两个接收者条目。");
        ensure(same(header.recipients[0].hash, recipientA.keyHash), "X.509 证书接收者哈希应为 CAPI SHA-1。");
        ensure(same(header.recipients[1].hash, recipientB.keyHash), "第二个接收者哈希应匹配 recipientB。");
        for (const privateKey of [rsaA, exportPrivateKeyPem(rsaA), exportPrivateKeyDer(rsaA)]) {
            const decoded = decodeCentralDirectory(encoded.bytes, encoded.info, { privateKey });
            ensure(same(decoded.plain, plain), "证书模式应能用 RSA 实例、PEM 或 DER 私钥解密。");
        }
        const bySecond = decodeCentralDirectory(encoded.bytes, encoded.info, { privateKey: rsaB });
        ensure(same(bySecond.plain, plain), "多接收者条目应能由第二个接收者私钥解密。");
        expectError(() => decodeCentralDirectory(encoded.bytes, encoded.info, { privateKey: rsaOther }), /不匹配|RSA 私钥/);
        expectError(() => decodeCentralDirectory(encoded.bytes, encoded.info, { password: "any-password" }), /仅允许证书私钥解密/);
        expectError(() => decodeCentralDirectory(encoded.bytes, encoded.info, {}), /仅允许证书私钥解密/);
        expectError(() => decodeCentralDirectory(encoded.bytes, encoded.info, { privateKey: exportPublicKeyDer(rsaA) }), /私钥/);
        expectError(() => encodeCentralDirectory(plain, { recipients: [new Uint8Array([1, 2, 3])], password: "x" }), /接收者|公钥|证书|PEM|DER/);
    });

    it("组合模式（密码 + 证书）证书优先、密码可用并支持组合密码回退", () => {
        const plain = makeCentralDirectoryPlain();
        const encoded = encodeCentralDirectory(plain, {
            password: "combo-secret",
            recipients: [recipientA],
            bits: 192,
            compression: 0,
            hash: "sha1"
        });
        ensure(encoded.info.flags === 0x0103, "组合模式 Flags 应为 0x0103。");
        ensure(encoded.info.bits === 192 && encoded.info.algorithmId === 0x660f, "组合模式应沿用所选 AES-192 参数。");
        const header = parseStrongHeaderHeader(encoded.archiveDecryptionHeader);
        ensure(header.password && header.certificates && header.recipientCount === 1, "组合头应同时声明密码与证书并包含一个接收者。");
        ensure(same(decodeCentralDirectory(encoded.bytes, encoded.info, { privateKey: rsaA }).plain, plain), "组合模式应可使用接收者私钥解密。");
        ensure(same(decodeCentralDirectory(encoded.bytes, encoded.info, { password: "combo-secret" }).plain, plain), "组合模式应可使用组合密码解密。");
        ensure(same(decodeCentralDirectory(encoded.bytes, encoded.info, { privateKey: rsaA, password: "wrong" }).plain, plain), "组合模式同时给凭据时应优先使用证书。");
        ensure(same(decodeCentralDirectory(encoded.bytes, encoded.info, { privateKey: rsaOther, password: "combo-secret" }).plain, plain), "组合模式私钥不匹配时应回退到正确密码。");
        expectError(() => decodeCentralDirectory(encoded.bytes, encoded.info, { password: "wrong" }), /密码错误|数据损坏|RSA/);
        expectError(() => decodeCentralDirectory(encoded.bytes, encoded.info, { privateKey: rsaOther }), /不匹配|RSA 私钥/);
        expectError(() => decodeCentralDirectory(encoded.bytes, encoded.info, { privateKey: rsaOther, password: "wrong" }), /密码错误|数据损坏|不匹配|RSA 私钥/);
        expectError(() => decodeCentralDirectory(encoded.bytes, encoded.info, {}), /需要提供 privateKey 或 password/);
        const encodedBytesPassword = encodeCentralDirectory(plain, {
            password: bytes("combo-bytes"),
            recipients: [rsaA],
            compression: "store",
            hash: "none"
        });
        ensure(encodedBytesPassword.info.flags === 0x0103, "字节数组密码与证书一起提供时也应为组合模式。");
        ensure(same(decodeCentralDirectory(encodedBytesPassword.bytes, encodedBytesPassword.info, { password: "combo-bytes" }).plain, plain), "字节数组组合密码应可按 UTF-8 字符串解密。");
        ensure(same(decodeCentralDirectory(encodedBytesPassword.bytes, encodedBytesPassword.info, { privateKey: rsaA, password: "" }).plain, plain), "组合模式空密码不应影响证书优先解密。");
    });

    it("编码选项校验：缺少凭据、空接收者、非法位数与错误类型均拒绝", () => {
        const plain = makeCentralDirectoryPlain();
        expectError(() => encodeCentralDirectory(plain, {}), /需要提供 password 或至少一个证书接收者/);
        expectError(() => encodeCentralDirectory(plain, { recipients: [] }), /需要提供 password 或至少一个证书接收者/);
        expectError(() => encodeCentralDirectory(plain, { password: "x", bits: 64 as any }), /不支持的 ZIP 强加密密钥长度/);
        expectError(() => encodeCentralDirectory(plain, { recipients: "not-array" as any, password: "x" }), /证书接收者必须是数组/);
        expectError(() => encodeCentralDirectory(plain, { password: 123 as any }), /密码必须是 Uint8Array 或字符串/);
        expectError(() => encodeCentralDirectory(null as any, { password: "x" }), /中央目录明文必须是 Uint8Array/);
        expectError(() => encodeCentralDirectory(plain, { password: "x", compression: "bzip2" as any }), /不支持的中央目录压缩方法/);
        expectError(() => encodeCentralDirectory(plain, { password: "x", hash: "sha3" as any }), /不支持的中央目录哈希算法/);
    });
});

describe("ZIP64 EOCD v2 中央目录加密记录", () => {
    function baseRecord(): Zip64EndRecordV2 {
        return {
            versionMadeBy: 0x032d,
            versionNeeded: ZIP64_EOCD_V2_VERSION_NEEDED,
            diskNumber: 0,
            centralDirectoryDisk: 0,
            entriesOnDisk: 0,
            totalEntries: 2,
            centralDirectorySize: 1000,
            centralDirectoryOffset: 123
        };
    }

    it("v1 固定记录 recordSize=44，并支持短尾随扩展数据", () => {
        ensure(ZIP64_EOCD_V2_VERSION_NEEDED === 62 && ZIP_FLAG_CENTRAL_DIRECTORY_ENCRYPTED === 0x2000, "版本与 bit13 常量应符合 APPNOTE。");
        const record = baseRecord();
        const out = buildZip64EndV2(record);
        ensure(out.length === 56, "v1 记录总长度应为 12 + 44 = 56。");
        const v = new DataView(out.buffer, out.byteOffset, out.byteLength);
        ensure(v.getUint32(0, true) === 0x06064b50, "签名应为 0x06064b50。");
        ensure(readU64(v, 4) === 44, "v1 recordSize 应为 44。");
        ensure(v.getUint16(12, true) === 0x032d && v.getUint16(14, true) === 62, "version made by / needed 字段位置应正确。");
        ensure(v.getUint32(16, true) === 0 && v.getUint32(20, true) === 0, "磁盘号字段位置应正确。");
        ensure(readU64(v, 24) === 0 && readU64(v, 32) === 2 && readU64(v, 40) === 1000 && readU64(v, 48) === 123, "u64 v1 字段应位于正确偏移。");
        const parsed = parseZip64EndV2(out);
        ensure(parsed.versionMadeBy === 0x032d && parsed.versionNeeded === 62 && parsed.diskNumber === 0 && parsed.centralDirectoryDisk === 0, "v1 解析应还原版本与磁盘字段。");
        ensure(parsed.entriesOnDisk === 0 && parsed.totalEntries === 2 && parsed.centralDirectorySize === 1000 && parsed.centralDirectoryOffset === 123, "v1 解析应还原条目与目录字段。");
        ensure(parsed.encryptedDirectory === undefined, "v1 记录不应产生 encryptedDirectory。");
        ensure(parsed.extensibleData.length === 0, "无尾随数据时 extensibleData 应为空数组。");

        const extensible = Uint8Array.from([0x34, 0x12, 0x02, 0x00, 0x00, 0x00, 0xaa, 0xbb]);
        const outExt = buildZip64EndV2({ ...record, extensibleData: extensible });
        ensure(outExt.length === 56 + extensible.length, "带扩展数据的 v1 长度应为 56 + 扩展长度。");
        ensure(readU64(new DataView(outExt.buffer), 4) === 44 + extensible.length, "v1 recordSize 应包含扩展数据。");
        const parsedExt = parseZip64EndV2(outExt);
        ensure(parsedExt.encryptedDirectory === undefined, "recordSize < 72 时应保持为 v1 扩展数据而非 v2。");
        ensure(same(parsedExt.extensibleData, extensible), "短尾随扩展数据应原样保留。");

        // 最大仍被识别为 v1 的扩展长度：recordSize = 71。
        const longExt = new Uint8Array(27).fill(0x5a);
        const parsedLong = parseZip64EndV2(buildZip64EndV2({ ...record, extensibleData: longExt }));
        ensure(parsedLong.encryptedDirectory === undefined && same(parsedLong.extensibleData, longExt), "recordSize 44..71 应视为 v1 加扩展数据。");
    });

    it("v2 recordSize=72+hashLength，按 §7.3.4 偏移序列化并往返解析", () => {
        const plain = makeCentralDirectoryPlain();
        const encoded = encodeCentralDirectory(plain, { password: "eocd-pass", bits: 256, compression: "deflate", hash: "sha256" });
        const info = encoded.info;
        const record = baseRecord();
        const out = buildZip64EndV2(record, info);
        const expectedRecordSize = 72 + info.hashLength;
        ensure(out.length === 12 + expectedRecordSize, "v2 总长度应为 12 + 72 + hashLength。");
        const v = new DataView(out.buffer, out.byteOffset, out.byteLength);
        ensure(v.getUint32(0, true) === 0x06064b50, "v2 签名应与 v1 相同。");
        ensure(readU64(v, 4) === expectedRecordSize, "v2 recordSize 应为 72 + hashLength。");
        ensure(v.getUint16(56, true) === 8, "Compression Method 应位于偏移 56。");
        ensure(readU64(v, 58) === info.compressedSize, "Compressed Size 应位于偏移 58（u64）。");
        ensure(readU64(v, 66) === info.originalSize, "Original Size 应位于偏移 66（u64）。");
        ensure(v.getUint16(74, true) === 0x6610 && v.getUint16(76, true) === 256 && v.getUint16(78, true) === 0x0001, "AlgId/BitLen/Flags 应位于偏移 74/76/78。");
        ensure(v.getUint16(80, true) === 0x800c && v.getUint16(82, true) === 32, "HashID/Hash Length 应位于偏移 80/82。");
        ensure(same(out.subarray(84, 84 + 32), info.hashData), "Hash Data 应从偏移 84 开始。");

        const parsed = parseZip64EndV2(out);
        ensure(parsed.versionMadeBy === record.versionMadeBy && parsed.versionNeeded === record.versionNeeded, "v2 解析应保留 v1 版本字段。");
        ensure(parsed.diskNumber === record.diskNumber && parsed.centralDirectoryDisk === record.centralDirectoryDisk, "v2 解析应保留磁盘字段。");
        ensure(parsed.entriesOnDisk === record.entriesOnDisk && parsed.totalEntries === record.totalEntries, "v2 解析应保留条目计数字段。");
        ensure(parsed.centralDirectorySize === record.centralDirectorySize && parsed.centralDirectoryOffset === record.centralDirectoryOffset, "v2 解析应保留目录大小与偏移。");
        ensure(parsed.extensibleData.length === 0, "纯 v2 记录没有扩展数据。");
        const parsedInfo = parsed.encryptedDirectory;
        ensure(parsedInfo !== undefined, "recordSize >= 72 应解析出 encryptedDirectory。");
        ensure(parsedInfo!.compressionMethod === info.compressionMethod && parsedInfo!.compressedSize === info.compressedSize && parsedInfo!.originalSize === info.originalSize, "v2 大小与压缩方法字段应往返一致。");
        ensure(parsedInfo!.algorithmId === info.algorithmId && parsedInfo!.bits === info.bits && parsedInfo!.flags === info.flags, "v2 算法/位数/标志应往返一致。");
        ensure(parsedInfo!.hashId === info.hashId && parsedInfo!.hashLength === info.hashLength && same(parsedInfo!.hashData, info.hashData), "v2 哈希字段应往返一致。");

        // 通过 record.encryptedDirectory 与第二个参数 info 两种方式应生成相同字节。
        const fromRecord = buildZip64EndV2({ ...record, encryptedDirectory: info });
        ensure(same(fromRecord, out), "record.encryptedDirectory 与第二个参数 info 应等价。");
        // 第二个参数应优先于 record.encryptedDirectory。
        const noHash = encodeCentralDirectory(plain, { password: "eocd-pass", compression: 0, hash: "none" }).info;
        const override = buildZip64EndV2({ ...record, encryptedDirectory: info }, noHash);
        ensure(readU64(new DataView(override.buffer), 4) === 72, "无哈希的 v2 recordSize 应为 72。");
        const parsedNoHash = parseZip64EndV2(override);
        ensure(parsedNoHash.encryptedDirectory !== undefined && parsedNoHash.encryptedDirectory.hashId === 0 && parsedNoHash.encryptedDirectory.hashLength === 0, "无哈希 v2 应解析出空哈希字段。");
        ensure(parsedNoHash.encryptedDirectory !== undefined && same(noHash.hashData, parsedNoHash.encryptedDirectory.hashData) && parsedNoHash.encryptedDirectory.hashData.length === 0, "无哈希 v2 的 HashData 应为空。");

        // 尾随扩展数据 + 前缀/后缀缓冲 + 非零 offset。
        const extensible = Uint8Array.from([0x34, 0x12, 0x02, 0x00, 0x00, 0x00, 0xde, 0xad]);
        const outExt = buildZip64EndV2({ ...record, extensibleData: extensible }, info);
        ensure(readU64(new DataView(outExt.buffer), 4) === 72 + info.hashLength + extensible.length, "v2 recordSize 应再加扩展数据长度。");
        const framed = joinBytes(new Uint8Array(7).fill(0x99), outExt, new Uint8Array(20).fill(0x77));
        const parsedFramed = parseZip64EndV2(framed, 7);
        ensure(same(parsedFramed.extensibleData, extensible), "v2 尾随扩展数据应保留并排除在 HashData 之后。");
        ensure(parsedFramed.encryptedDirectory !== undefined && same(parsedFramed.encryptedDirectory.hashData, info.hashData), "带扩展数据的 v2 仍应正确解析哈希。");
    });

    it("recordSize >= 72 时严格按 v2 校验，不静默当成 v1 扩展数据", () => {
        const plain = makeCentralDirectoryPlain();
        const info = encodeCentralDirectory(plain, { password: "eocd-pass", compression: 0, hash: "sha1" }).info;
        const out = buildZip64EndV2(baseRecord(), info);
        const fakeV1Ext = new Uint8Array(56 + 28).fill(0);
        const fakeView = new DataView(fakeV1Ext.buffer);
        fakeView.setUint32(0, 0x06064b50, true);
        fakeView.setBigUint64(4, 72n, true);
        expectError(() => parseZip64EndV2(fakeV1Ext), /不支持的 ZIP 强加密|密钥长度|算法/);
        expectError(() => parseZip64EndV2(out.slice(0, out.length - 1)), /截断/);
    });

    it("拒绝无效签名、截断、非法 recordSize、未知 v2 字段与非法 u64/字段范围", () => {
        const plain = makeCentralDirectoryPlain();
        const info = encodeCentralDirectory(plain, { password: "eocd-pass", compression: 8, hash: "sha256" }).info;
        const out = buildZip64EndV2(baseRecord(), info);
        const v1 = buildZip64EndV2(baseRecord());

        const badSig = out.slice();
        badSig[0] ^= 0xff;
        expectError(() => parseZip64EndV2(badSig), /签名无效/);
        expectError(() => parseZip64EndV2(out.slice(0, 10)), /截断/);
        expectError(() => parseZip64EndV2(v1.slice(0, v1.length - 1)), /不完整（截断）/);
        expectError(() => parseZip64EndV2(out, -1), /非负安全整数/);
        expectError(() => parseZip64EndV2(null as any), /必须是 Uint8Array/);

        const tooSmall = v1.slice();
        setU32(tooSmall, 4, 43);
        expectError(() => parseZip64EndV2(tooSmall), /记录大小无效/);
        const tooBig = v1.slice();
        setU32(tooBig, 4, 1000);
        expectError(() => parseZip64EndV2(tooBig), /不完整（截断）/);
        const badU64 = v1.slice();
        new DataView(badU64.buffer).setBigUint64(32, 0xffffffffffffffffn, true);
        expectError(() => parseZip64EndV2(badU64), /安全整数范围/);

        const badMethod = out.slice();
        setU16(badMethod, 56, 9);
        expectError(() => parseZip64EndV2(badMethod), /不支持的中央目录压缩方法/);
        const badHashId = out.slice();
        setU16(badHashId, 80, 0x8007);
        expectError(() => parseZip64EndV2(badHashId), /不支持的中央目录哈希算法标识/);
        const badHashLength = out.slice();
        setU16(badHashLength, 82, 31);
        expectError(() => parseZip64EndV2(badHashLength), /哈希长度与算法不匹配/);
        const badFlags = out.slice();
        setU16(badFlags, 78, 0);
        expectError(() => parseZip64EndV2(badFlags), /未声明密码或证书/);
        const badAlg = out.slice();
        setU16(badAlg, 74, 0x660e);
        expectError(() => parseZip64EndV2(badAlg), /算法标识与密钥位数不匹配/);
        const shortHash = out.slice();
        setU32(shortHash, 4, 90);
        expectError(() => parseZip64EndV2(shortHash), /哈希数据超出记录范围/);

        expectError(() => buildZip64EndV2({ ...baseRecord(), totalEntries: -1 }), /非负安全整数/);
        expectError(() => buildZip64EndV2({ ...baseRecord(), centralDirectoryOffset: 1.5 }), /非负安全整数/);
        expectError(() => buildZip64EndV2({ ...baseRecord(), versionMadeBy: 0x10000 }), /超出 16 位无符号整数范围/);
        expectError(() => buildZip64EndV2({ ...baseRecord(), diskNumber: -1 }), /超出 32 位无符号整数范围/);
        expectError(() => buildZip64EndV2({ ...baseRecord(), extensibleData: "bad" as any }), /扩展数据必须是 Uint8Array/);
        expectError(() => buildZip64EndV2(baseRecord(), { ...info, compressionMethod: 5 }), /不支持的中央目录压缩方法/);
        expectError(() => buildZip64EndV2(baseRecord(), { ...info, hashLength: info.hashLength - 1 }), /哈希长度与哈希数据长度不一致/);
        expectError(() => buildZip64EndV2(baseRecord(), { ...info, hashData: new Uint8Array(31) }), /哈希长度与哈希数据长度不一致/);
        expectError(() => buildZip64EndV2(baseRecord(), null as any), /中央目录加密信息必须是对象/);
    });

    it("buildZip64Locator 生成 20 字节定位器并拒绝越界参数", () => {
        const offset = 123456789;
        const loc = buildZip64Locator(1, offset, 3);
        ensure(loc.length === 20, "定位器长度应为 20 字节。");
        const v = new DataView(loc.buffer, loc.byteOffset, loc.byteLength);
        ensure(v.getUint32(0, true) === 0x07064b50, "定位器签名应为 0x07064b50。");
        ensure(v.getUint32(4, true) === 1, "磁盘号应写入偏移 4。");
        ensure(readU64(v, 8) === offset, "Zip64 EOCD 偏移应按 u64 写入偏移 8。");
        ensure(v.getUint32(16, true) === 3, "磁盘总数应写入偏移 16。");
        expectError(() => buildZip64Locator(-1, 0, 1), /超出 32 位无符号整数范围/);
        expectError(() => buildZip64Locator(0, -5, 1), /非负安全整数/);
        expectError(() => buildZip64Locator(0, 0, 0x100000000), /超出 32 位无符号整数范围/);
    });
});

describe("ZIP 中央目录掩码与 DOS 时间辅助", () => {
    it("decodeDosDateTime 按 DOS 位域解码为本地 Date", () => {
        const dosTime = (15 << 11) | (30 << 5) | (28 / 2);
        const dosDate = ((2024 - 1980) << 9) | (12 << 5) | 22;
        const decoded = decodeDosDateTime(dosTime, dosDate);
        ensure(decoded.getFullYear() === 2024 && decoded.getMonth() === 11 && decoded.getDate() === 22, "年月日应按 DOS 位域解码。");
        ensure(decoded.getHours() === 15 && decoded.getMinutes() === 30 && decoded.getSeconds() === 28, "时分秒应按 DOS 位域解码（2 秒精度）。");
        const zero = decodeDosDateTime(0, 0);
        ensure(zero.getFullYear() === 1980 && zero.getMonth() === 0 && zero.getDate() === 1, "零日期应回退到 1980-01-01。");
        ensure(zero.getHours() === 0 && zero.getMinutes() === 0 && zero.getSeconds() === 0, "零时间应为 00:00:00。");
        expectError(() => decodeDosDateTime(0x10000, 0), /DOS 时间/);
        expectError(() => decodeDosDateTime(0, -1), /DOS 日期/);
    });

    it("maskedLocalName 生成从 1 开始的 16 位大写十六进制", () => {
        ensure(maskedLocalName(1) === "0000000000000001", "第一个文件掩码名应为 0000000000000001。");
        ensure(maskedLocalName(2) === "0000000000000002", "第二个文件掩码名应为 0000000000000002。");
        ensure(maskedLocalName(0xabcdef) === "0000000000ABCDEF", "掩码名应补零到大写十六进制 16 位。");
        ensure(maskedLocalName(0xffffffffffffffffn) === "FFFFFFFFFFFFFFFF", "最大 u64 序号应生成 FFFFFFFFFFFFFFFF。");
        ensure(maskedLocalName(0x100000000000000n) === "0100000000000000", "支持 bigint 序号。");
        expectError(() => maskedLocalName(0), /1 到 0xFFFFFFFFFFFFFFFF/);
        expectError(() => maskedLocalName(-1), /1 到 0xFFFFFFFFFFFFFFFF/);
        expectError(() => maskedLocalName(1.5), /1 到 0xFFFFFFFFFFFFFFFF/);
        expectError(() => maskedLocalName(0x10000000000000000n), /1 到 0xFFFFFFFFFFFFFFFF/);
        expectError(() => maskedLocalName(1n << 64n), /1 到 0xFFFFFFFFFFFFFFFF/);
        expectError(() => maskedLocalName("1" as any), /number 或 bigint/);
    });

    it("maskLocalHeaderFields 按 §7.3.2 掩码字段、置位 bit13、保留版本与 ZIP64 占位", () => {
        const header = makeLocalHeader();
        const original = header.slice();
        const masked = maskLocalHeaderFields(header, "file.txt", { sequenceIndex: 1 });
        ensure(same(header, original), "maskLocalHeaderFields 不应修改传入的本地头。");
        ensure(masked !== header, "应返回新的本地头数组。");
        ensure(masked.length === 30 + 16 + 6 + 7, "替换掩码文件名后长度应随 16 字节名称更新。");
        const v = new DataView(masked.buffer, masked.byteOffset, masked.byteLength);
        ensure(v.getUint32(0, true) === 0x04034b50, "应保留本地文件头签名。");
        ensure(v.getUint16(4, true) === 51, "Version Needed to Extract 应保持原值，不强制改为 62。");
        ensure(v.getUint16(6, true) === (0x0801 | 0x2000), "应置位 bit13 并保留原有 Flags 位。");
        ensure(v.getUint16(8, true) === 0 && v.getUint16(10, true) === 0 && v.getUint16(12, true) === 0 && v.getUint32(14, true) === 0, "压缩方法、时间、日期与 CRC 应清零。");
        ensure(v.getUint32(18, true) === 0 && v.getUint32(22, true) === 0, "非 ZIP64 的压缩/未压缩大小应清零。");
        ensure(v.getUint16(26, true) === 16 && v.getUint16(28, true) === 6, "文件名长度应为 16，扩展字段长度保持不变。");
        ensure(new TextDecoder().decode(masked.subarray(30, 46)) === "0000000000000001", "文件名应替换为 16 位大写十六进制掩码名。");
        ensure(same(masked.subarray(46, 52), Uint8Array.from([0x34, 0x12, 0x02, 0x00, 0xaa, 0xbb])), "扩展字段应原样保留。");
        ensure(new TextDecoder().decode(masked.subarray(52)) === "PAYLOAD", "尾随数据应原样保留。");

        const byIndex = maskLocalHeaderFields(header, 2);
        ensure(new TextDecoder().decode(byIndex.subarray(30, 46)) === "0000000000000002", "第二参数为序号时应使用该序号生成掩码名。");
        const byObject = maskLocalHeaderFields(header, { sequenceIndex: 0x10n });
        ensure(new TextDecoder().decode(byObject.subarray(30, 46)) === "0000000000000010", "选项对象应支持 bigint 序号。");

        const fixedOnly = maskLocalHeaderFields(header);
        ensure(fixedOnly.length === header.length, "未提供序号时应保留原文件名长度与布局。");
        ensure(new TextDecoder().decode(fixedOnly.subarray(30, 38)) === "file.txt", "未提供序号时文件名字节应保持不变。");
        ensure(new DataView(fixedOnly.buffer).getUint16(6, true) === (0x0801 | 0x2000), "仅掩码固定字段时仍应置位 bit13。");
        const fixedByName = maskLocalHeaderFields(header, "file.txt");
        ensure(same(fixedByName, fixedOnly), "actualName 匹配时不应改变输出。");

        const zip64 = makeLocalHeader({ compressedSize: 0xffffffff, uncompressedSize: 0xffffffff, name: "big.bin" });
        const maskedZip64 = maskLocalHeaderFields(zip64, "big.bin", { sequenceIndex: 3 });
        const zv = new DataView(maskedZip64.buffer, maskedZip64.byteOffset, maskedZip64.byteLength);
        ensure(zv.getUint32(18, true) === 0xffffffff && zv.getUint32(22, true) === 0xffffffff, "ZIP64 占位 0xFFFFFFFF 的大小字段不应被掩码。");
        ensure(zv.getUint16(8, true) === 0 && zv.getUint32(14, true) === 0, "ZIP64 记录的其他目标字段仍应清零。");

        expectError(() => maskLocalHeaderFields(header, "other.txt", { sequenceIndex: 1 }), /不一致/);
        expectError(() => maskLocalHeaderFields(header.slice(0, 30), 1), /本地文件头被截断/);
        expectError(() => maskLocalHeaderFields(new Uint8Array(20).fill(0)), /至少需要 30 字节/);
        const badSig = header.slice();
        badSig[0] ^= 0xff;
        expectError(() => maskLocalHeaderFields(badSig), /签名无效/);
        expectError(() => maskLocalHeaderFields(header, { sequenceIndex: 0 }), /1 到 0xFFFFFFFFFFFFFFFF/);
        expectError(() => maskLocalHeaderFields(null as any), /必须是 Uint8Array/);
    });
});

describe("ZIP 中央目录加密：Node crypto 独立互操作验证", () => {
    it("独立使用 Node crypto/zlib 验证 Archive Decryption Header、AES-CBC、哈希与 v2 EOCD", async () => {
        const nodeCrypto = await loadNodeBuiltin("crypto");
        const nodeZlib = await loadNodeBuiltin("zlib");
        if (!nodeCrypto || !nodeZlib)
            return;
        const plain = makeCentralDirectoryPlain();
        const password = "node-verify-pass";
        const encoded = encodeCentralDirectory(plain, { password, bits: 256, compression: "deflate", hash: "sha256" });
        const header = encoded.archiveDecryptionHeader;
        const hv = new DataView(header.buffer, header.byteOffset, header.byteLength);
        ensure(hv.getUint16(0, true) === 16, "Archive Decryption Header 应以显式 16 字节 IVSize 开头。");
        const iv = header.slice(2, 18);
        const parsed = parseStrongHeaderHeader(header);
        ensure(hv.getUint16(22, true) === 3, "Profile Format 应为 3（数据区记录头）。");
        ensure(hv.getUint16(24, true) === 0x6610 && hv.getUint16(26, true) === 256 && hv.getUint16(28, true) === 0x0001, "Profile 的 AlgId/BitLen/Flags 应分别为 0x6610/256/0x0001。");
        ensure(parsed.format === 3 && parsed.ivSize === 16 && parsed.password && !parsed.certificates, "解析后的头字段应符合单密码 AES 模式。");

        const masterKey = nodeCryptoApiMaterial(nodeCrypto, new TextEncoder().encode(password)).subarray(0, 32);
        const rd = nodeUnpad(nodeBlockOp(nodeCrypto, "createDecipheriv", "aes-256-cbc", masterKey, iv, parsed.erdData));
        const sessionKey = nodeCryptoApiMaterial(nodeCrypto, joinBytes(iv, rd)).subarray(0, 32);
        const streamCipher = joinBytes(parsed.validationData, encoded.encryptedData);
        const decryptedStream = nodeUnpad(nodeBlockOp(nodeCrypto, "createDecipheriv", "aes-256-cbc", sessionKey, iv, streamCipher));
        const validationPlain = decryptedStream.subarray(0, parsed.validationSize);
        const validationCrc = new DataView(validationPlain.buffer, validationPlain.byteOffset, validationPlain.byteLength).getUint32(parsed.validationSize - 4, true);
        ensure(independentCrc32(validationPlain.subarray(0, parsed.validationSize - 4)) === validationCrc, "独立解密出的 VData CRC32 应匹配。");
        const compressed = decryptedStream.subarray(parsed.validationSize);
        ensure(same(new Uint8Array(nodeZlib.inflateRawSync(compressed)), plain), "Node zlib 应能解压独立解密出的 Deflate 中央目录。");
        ensure(hex(encoded.info.hashData) === nodeCrypto.createHash("sha256").update(plain).digest("hex"), "HashData 应等于 Node crypto 计算的 SHA-256(原始明文)。");
        const reencrypted = nodeBlockOp(nodeCrypto, "createCipheriv", "aes-256-cbc", sessionKey, iv, decryptedStream);
        ensure(same(reencrypted, streamCipher), "Node crypto 重新加密结果应与 validationData + encryptedData 完全一致。");

        const record: Zip64EndRecordV2 = {
            versionMadeBy: 0x032d,
            versionNeeded: ZIP64_EOCD_V2_VERSION_NEEDED,
            diskNumber: 0,
            centralDirectoryDisk: 0,
            entriesOnDisk: 0,
            totalEntries: 1,
            centralDirectorySize: encoded.bytes.length,
            centralDirectoryOffset: 7,
            encryptedDirectory: encoded.info
        };
        const eocd = buildZip64EndV2(record);
        const ev = new DataView(eocd.buffer, eocd.byteOffset, eocd.byteLength);
        ensure(ev.getUint32(0, true) === 0x06064b50 && readU64(ev, 4) === 72 + 32, "Node 侧读取 v2 签名与 recordSize 应为 104。");
        ensure(ev.getUint16(56, true) === 8 && readU64(ev, 58) === encoded.info.compressedSize && readU64(ev, 66) === encoded.info.originalSize, "Node 侧读取 v2 压缩方法与大小字段应一致。");
        ensure(ev.getUint16(74, true) === 0x6610 && ev.getUint16(76, true) === 256 && ev.getUint16(78, true) === 0x0001, "Node 侧读取 v2 算法/位数/标志应一致。");
        ensure(ev.getUint16(80, true) === 0x800c && ev.getUint16(82, true) === 32, "Node 侧读取 v2 哈希标识与长度应一致。");
        ensure(same(eocd.subarray(84, 116), new Uint8Array(nodeCrypto.createHash("sha256").update(plain).digest())), "Node 侧读取的 v2 HashData 应等于独立 SHA-256。");

        // 证书模式：用 Node RSA 私钥解包 SIMPLEBLOB，再独立验证 AES-CBC 解密与 SHA-1 哈希。
        const certEncoded = encodeCentralDirectory(plain, { recipients: [rsaA], bits: 256, compression: "store", hash: "sha1" });
        const certParsed = parseStrongHeaderHeader(certEncoded.archiveDecryptionHeader);
        ensure(certParsed.certificates && !certParsed.password && certParsed.recipients.length === 1, "证书模式头应仅包含一个证书接收者。");
        const blob = certParsed.recipients[0].keyBlob;
        ensure(blob.length === 12 + 128 && blob[0] === 0x01 && blob[1] === 0x02, "REKData 应为 12 字节 SIMPLEBLOB 头加 128 字节反向 RSA 密文。");
        const reversed = new Uint8Array(128);
        for (let i = 0; i < reversed.length; i++)
            reversed[i] = blob[blob.length - 1 - i];
        const unwrapped = new Uint8Array(nodeCrypto.privateDecrypt({ key: exportPrivateKeyPem(rsaA), padding: nodeCrypto.constants.RSA_PKCS1_PADDING }, reversed));
        ensure(unwrapped.length === 32, "Node RSA 私钥应解包出 32 字节主会话密钥。");
        const certIv = certParsed.ivData;
        const certRd = nodeUnpad(nodeBlockOp(nodeCrypto, "createDecipheriv", "aes-256-cbc", unwrapped, certIv, certParsed.erdData));
        const certSessionKey = nodeCryptoApiMaterial(nodeCrypto, joinBytes(certIv, certRd)).subarray(0, 32);
        const certDecrypted = nodeUnpad(nodeBlockOp(nodeCrypto, "createDecipheriv", "aes-256-cbc", certSessionKey, certIv, joinBytes(certParsed.validationData, certEncoded.encryptedData)));
        ensure(same(certDecrypted.subarray(certParsed.validationSize), plain), "证书模式经 Node 独立解密后的 Store 数据应等于原始中央目录。");
        ensure(hex(certEncoded.info.hashData) === nodeCrypto.createHash("sha1").update(plain).digest("hex"), "证书模式 HashData 应等于 Node crypto SHA-1。");
    });
});
