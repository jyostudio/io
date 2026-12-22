import { describe, it, expect } from "../runner";
import { RSA } from "../../src/crypto/asymmetric/rsa";
import { ECDsa } from "../../src/crypto/asymmetric/ecdsa";
import { DerWriter, encodePem, exportPrivateKeyDer, exportPrivateKeyPem, exportPublicKeyDer } from "../../src/crypto/asymmetric/pem";
import { SHA1 } from "../../src/crypto/hash/sha1";
import {
    StrongCertificateDecryptor,
    StrongCertificateEncryptor,
    StrongDecryptor,
    StrongEncryptor,
    buildStrongCertificateExtra,
    buildStrongExtra,
    computeStrongPublicKeyHash,
    computeStrongPublicKeyHashes,
    createStrongRecipient,
    parseStrongExtra,
    parseStrongExtraInfo,
    parseStrongHeaderHeader,
    strongHeaderLength,
    unwrapStrongMasterKey,
    wrapStrongMasterKey,
    type StrongBits,
    type StrongCertificateRecipient,
    type StrongRecipientSource
} from "../../src/compression/zip-strong";

const encoder = new TextEncoder();
const bytes = (text: string) => encoder.encode(text);
const rsaA = new RSA(1024);
const rsaB = new RSA(1024);
const rsaOther = new RSA(1024);
const recipientA = createStrongRecipient(rsaA);
const recipientB = createStrongRecipient(rsaB);
const ALGORITHMS: Record<StrongBits, number> = { 128: 0x660e, 192: 0x660f, 256: 0x6610 };

function joinBytes(...parts: Uint8Array[]): Uint8Array {
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) {
        out.set(part, at);
        at += part.length;
    }
    return out;
}
function same(a: Uint8Array, b: Uint8Array): boolean {
    return a.length === b.length && a.every((value, index) => value === b[index]);
}
function hex(bytesValue: Uint8Array): string {
    return Array.from(bytesValue, value => value.toString(16).padStart(2, "0")).join("");
}
function writeU16(target: Uint8Array, offset: number, value: number): Uint8Array {
    new DataView(target.buffer, target.byteOffset, target.byteLength).setUint16(offset, value, true);
    return target;
}
function writeU32(target: Uint8Array, offset: number, value: number): Uint8Array {
    new DataView(target.buffer, target.byteOffset, target.byteLength).setUint32(offset, value, true);
    return target;
}
function expectThrow(action: () => unknown): void {
    expect(action).toThrow();
}

// 纯 TS 生成的最小自签 RSA X.509 v3 证书，仅用于测试接收者输入解析（不验证信任）。
function issueRsaCertificate(key: RSA, subject: string): Uint8Array {
    const seq = (...items: Uint8Array[]) => new DerWriter().writeSequence(...items).toBytes();
    const element = (tag: number, data: Uint8Array) => new DerWriter().writeElement(tag, data).toBytes();
    const oid = (id: string) => new DerWriter().writeObjectIdentifier(id).toBytes();
    const name = (value: string) => seq(element(49, seq(oid("2.5.4.3"), element(12, bytes(value)))));
    const algorithmIdentifier = seq(oid("1.2.840.113549.1.1.11"), element(5, new Uint8Array()));
    const tbs = seq(
        new DerWriter().writeContext(0, new DerWriter().writeInteger(2).toBytes()).writeInteger(1).toBytes(),
        algorithmIdentifier,
        name("SES Test CA"),
        seq(element(23, bytes("240101000000Z")), element(23, bytes("340101000000Z"))),
        name(subject),
        exportPublicKeyDer(key, { format: "spki" })
    );
    const signature = key.sign(tbs);
    return seq(tbs, algorithmIdentifier, new DerWriter().writeBitString(signature).toBytes());
}

// 测试侧独立按 APPNOTE/CryptoAPI 规则计算 40 字节密钥材料。
function cryptoApiMaterial(input: Uint8Array): Uint8Array {
    const digest = new SHA1().computeHash(input);
    const material = new Uint8Array(40);
    const block = new Uint8Array(64);
    for (const padByte of [0x36, 0x5c]) {
        block.fill(padByte);
        for (let i = 0; i < digest.length; i++)
            block[i] ^= digest[i];
        material.set(new SHA1().computeHash(block), padByte === 0x36 ? 0 : 20);
    }
    return material;
}
function streamEncrypt(enc: StrongCertificateEncryptor | StrongEncryptor, plain: Uint8Array, chunkSize = 7): Uint8Array {
    const parts: Uint8Array[] = [];
    for (let at = 0; at < plain.length; at += chunkSize)
        parts.push(enc.update(plain.subarray(at, at + chunkSize)));
    parts.push(enc.finish());
    return joinBytes(...parts);
}
function streamDecrypt(dec: StrongCertificateDecryptor | StrongDecryptor, body: Uint8Array, chunkSize = 3): Uint8Array {
    const parts: Uint8Array[] = [];
    for (let at = 0; at < body.length; at += chunkSize)
        parts.push(dec.update(body.subarray(at, at + chunkSize)));
    parts.push(dec.finish());
    return joinBytes(...parts);
}
function rejectFinish(dec: StrongCertificateDecryptor | StrongDecryptor, body: Uint8Array): void {
    for (let at = 0; at < body.length; at += 5)
        dec.update(body.subarray(at, at + 5));
    expectThrow(() => dec.finish());
}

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
function nodeApiMaterial(nodeCrypto: any, input: Uint8Array): Uint8Array {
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
function nodeUnpad(data: Uint8Array): Uint8Array {
    const length = data[data.length - 1];
    expect(length >= 1 && length <= 16).toBe(true);
    for (let i = data.length - length; i < data.length; i++)
        expect(data[i]).toBe(length);
    return data.subarray(0, data.length - length);
}

describe("PKWARE SES 证书接收者核心", () => {
    it("解析 X.509/SPKI/RSA 公钥输入，计算 CAPI 与 RFC 公钥哈希，并校验 SIMPLEBLOB", () => {
        const spki = exportPublicKeyDer(rsaA, { format: "spki" });
        const pkcs1 = exportPublicKeyDer(rsaA, { format: "pkcs1" });
        const bitStringTlv = new DerWriter().writeBitString(pkcs1).toBytes();
        const expectedCapi = new SHA1().computeHash(bitStringTlv);
        const expectedRfc = new SHA1().computeHash(pkcs1);
        expect(recipientA.keyHash.length).toBe(20);
        expect(hex(recipientA.keyHash)).toBe(hex(expectedCapi));
        expect(recipientA.hashes.length).toBe(2);
        expect(hex(recipientA.hashes[0])).toBe(hex(expectedCapi));
        expect(hex(recipientA.hashes[1])).toBe(hex(expectedRfc));
        expect(hex(computeStrongPublicKeyHash(rsaA))).toBe(hex(expectedCapi));
        expect(hex(computeStrongPublicKeyHash(rsaA, "capi"))).toBe(hex(expectedCapi));
        expect(hex(computeStrongPublicKeyHash(rsaA, "rfc"))).toBe(hex(expectedRfc));
        const both = computeStrongPublicKeyHashes(rsaA);
        expect(hex(both.capi)).toBe(hex(expectedCapi));
        expect(hex(both.rfc)).toBe(hex(expectedRfc));

        const certificateDer = issueRsaCertificate(rsaA, "SES Recipient A");
        const inputs: StrongRecipientSource[] = [
            rsaA,
            certificateDer,
            encodePem("CERTIFICATE", certificateDer),
            spki,
            encodePem("PUBLIC KEY", spki),
            pkcs1,
            encodePem("RSA PUBLIC KEY", pkcs1)
        ];
        for (const input of inputs) {
            const recipient = createStrongRecipient(input);
            expect(recipient.publicKey.publicKey.n).toBe(rsaA.publicKey.n);
            expect(recipient.publicKey.publicKey.e).toBe(rsaA.publicKey.e);
            expect(hex(recipient.keyHash)).toBe(hex(expectedCapi));
            expect(recipient.hashes.length).toBe(2);
            expect(hex(recipient.hashes[1])).toBe(hex(expectedRfc));
        }

        const ec = new ECDsa();
        expectThrow(() => createStrongRecipient(ec as unknown as StrongRecipientSource));
        expectThrow(() => createStrongRecipient(exportPublicKeyDer(ec)));
        expectThrow(() => createStrongRecipient(encodePem("PUBLIC KEY", exportPublicKeyDer(ec))));
        expectThrow(() => createStrongRecipient(new Uint8Array(0)));
        expectThrow(() => createStrongRecipient(new Uint8Array([0x30, 0x00])));
        expectThrow(() => createStrongRecipient("not a pem"));
        expectThrow(() => createStrongRecipient(encodePem("PRIVATE KEY", spki)));

        for (const bits of [128, 192, 256] as const) {
            const master = Uint8Array.from({ length: bits / 8 }, (_, index) => (index * 11 + bits) & 0xff);
            const blob = wrapStrongMasterKey(rsaA, master, bits);
            expect(blob.length).toBe(12 + 128);
            expect(blob[0]).toBe(0x01);
            expect(blob[1]).toBe(0x02);
            const blobView = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
            expect(blobView.getUint16(2, true)).toBe(0);
            expect(blobView.getUint32(4, true)).toBe(ALGORITHMS[bits]);
            expect(blobView.getUint32(8, true)).toBe(0x0000a400);
            expect(hex(unwrapStrongMasterKey(rsaA, blob, bits))).toBe(hex(master));
            expectThrow(() => unwrapStrongMasterKey(rsaB, blob, bits));
            expectThrow(() => unwrapStrongMasterKey(rsaOther, blob, bits));
            const wrongKeySize = master.slice(0, master.length - 1);
            expectThrow(() => wrapStrongMasterKey(rsaA, wrongKeySize, bits));
            for (const [offset, value] of [[0, 0x02], [1, 0x01], [2, 0x01], [4, 0x00], [9, 0x00]] as const) {
                const damaged = blob.slice();
                damaged[offset] = value;
                expectThrow(() => unwrapStrongMasterKey(rsaA, damaged, bits));
            }
            expectThrow(() => unwrapStrongMasterKey(rsaA, blob.slice(0, blob.length - 1), bits));
            expectThrow(() => unwrapStrongMasterKey(rsaA, blob.slice(0, 12), bits));
        }
    });

    it("仅证书模式：128/192/256 位头部、中央目录扩展、流式分块加解密与篡改拒绝", () => {
        const certificatePem = encodePem("CERTIFICATE", issueRsaCertificate(rsaA, "SES Recipient A"));
        for (const bits of [128, 192, 256] as const) {
            const enc = new StrongCertificateEncryptor([certificatePem], bits);
            expect(enc.recipientCount).toBe(1);
            expect(enc.bits).toBe(bits);
            expect(enc.algorithmId).toBe(ALGORITHMS[bits]);
            expect(enc.flags).toBe(0x0102);
            expect(enc.profile.length).toBe(8);
            expect(enc.profile[0]).toBe(2);
            expect(hex(enc.profile.subarray(2, 8))).toBe(hex(enc.header.subarray(24, 30)));

            const info = parseStrongExtraInfo(enc.extra);
            expect(info.format).toBe(2);
            expect(info.algorithmId).toBe(ALGORITHMS[bits]);
            expect(info.bits).toBe(bits);
            expect(info.flags).toBe(0x0102);
            expect(info.password).toBe(false);
            expect(info.certificates).toBe(true);
            expect(info.recipientCount).toBe(1);
            expect(info.hashAlgorithm).toBe(0x8004);
            expect(info.hashSize).toBe(20);
            expect(info.recipients!.length).toBe(1);
            expect(hex(info.recipients![0])).toBe(hex(recipientA.keyHash));
            expect(parseStrongExtraInfo(enc.extraData).recipients![0].join()).toBe(info.recipients![0].join());
            expect(hex(enc.extra.subarray(0, 2))).toBe("1700");
            expect(new DataView(enc.extra.buffer, enc.extra.byteOffset).getUint16(2, true)).toBe(enc.extra.length - 4);

            const parsed = parseStrongHeaderHeader(enc.header);
            expect(parsed.format).toBe(3);
            expect(parsed.algorithmId).toBe(ALGORITHMS[bits]);
            expect(parsed.bits).toBe(bits);
            expect(parsed.flags).toBe(0x0102);
            expect(parsed.password).toBe(false);
            expect(parsed.certificates).toBe(true);
            expect(parsed.ivSize).toBe(16);
            expect(hex(parsed.ivData)).toBe(hex(enc.header.subarray(2, 18)));
            expect(hex(parsed.iv)).toBe(hex(parsed.ivData));
            expect(hex(parsed.keyIv)).toBe(hex(parsed.ivData));
            expect(parsed.erdData.length).toBe(48);
            expect(parsed.recipientCount).toBe(1);
            expect(parsed.hashAlgorithm).toBe(0x8004);
            expect(parsed.hashSize).toBe(20);
            expect(parsed.recipients.length).toBe(1);
            expect(hex(parsed.recipients[0].hash)).toBe(hex(recipientA.keyHash));
            expect(parsed.recipients[0].keyBlob.length).toBe(12 + 128);
            expect(parsed.validationSize).toBe(16);
            expect(parsed.validationData.length).toBe(16);
            expect(parsed.headerLength).toBe(enc.header.length);
            expect(parsed.headerLength).toBe(268);

            for (const length of [0, 1, 15, 16, 17, 31, 32, 33, 1025]) {
                const plain = Uint8Array.from({ length }, (_, index) => (index * 13 + 5) & 0xff);
                const itemEnc = new StrongCertificateEncryptor([certificatePem], bits);
                const body = streamEncrypt(itemEnc, plain);
                expect(body.length % 16).toBe(0);
                const packed = joinBytes(Uint8Array.of(0xaa), itemEnc.header, body);
                expect(strongHeaderLength((position, count) => packed.subarray(position, position + count), 1, packed.length - 1)).toBe(itemEnc.header.length);
                const dec = new StrongCertificateDecryptor(rsaA, bits, itemEnc.header, 0, plain.length);
                const result = streamDecrypt(dec, body);
                expect(result.length).toBe(plain.length);
                expect(result.join()).toBe(plain.join());
                expectThrow(() => dec.finish());
                expectThrow(() => dec.update(plain));
            }
        }

        const enc = new StrongCertificateEncryptor([rsaA], 128);
        const header = enc.header;
        const plain = bytes("certificate SES stream");
        const body = streamEncrypt(enc, plain);

        // 错误私钥、位数与空私钥拒绝。
        expectThrow(() => new StrongCertificateDecryptor(rsaB, 128, header, 0, plain.length));
        expectThrow(() => new StrongCertificateDecryptor(rsaOther, 128, header, 0, plain.length));
        expectThrow(() => new StrongCertificateDecryptor(rsaA, 256, header, 0, plain.length));
        expectThrow(() => new StrongCertificateDecryptor(null, 128, header, 0, plain.length));
        expectThrow(() => new StrongCertificateDecryptor(rsaB, 128, header, 0, plain.length, { password: bytes("anything") }));

        // 等价形式：PEM 私钥、PKCS#8 DER 私钥与仅公钥对象。
        const privatePem = exportPrivateKeyPem(rsaA, "pkcs8");
        expect(streamDecrypt(new StrongCertificateDecryptor(privatePem, 128, header, 0, plain.length), body).join()).toBe(plain.join());
        const privateDer = exportPrivateKeyDer(rsaA, "pkcs8");
        expect(streamDecrypt(new StrongCertificateDecryptor(privateDer, 128, header, 0, plain.length), body).join()).toBe(plain.join());
        const privatePkcs1Der = exportPrivateKeyDer(rsaA, "pkcs1");
        expect(streamDecrypt(new StrongCertificateDecryptor(privatePkcs1Der, 128, header, 0, plain.length), body).join()).toBe(plain.join());
        const publicOnly = new RSA({ n: rsaA.publicKey.n, e: rsaA.publicKey.e }, false);
        expectThrow(() => new StrongCertificateDecryptor(publicOnly, 128, header, 0, plain.length));
        expectThrow(() => new StrongCertificateDecryptor(new ECDsa() as unknown as RSA, 128, header, 0, plain.length));

        // 头部逐字段篡改：Flags、REHData、REKData、ErdData、VData、IV、RESize、截断与多余字节。
        const cases: Array<[string, (damaged: Uint8Array) => void]> = [
            ["flags-3des", damaged => writeU16(damaged, 28, 0x4002)],
            ["flags-no-oaep-bit", damaged => writeU16(damaged, 28, 0x0002)],
            ["flags-zero", damaged => writeU16(damaged, 28, 0)],
            ["rehdata", damaged => { damaged[95] ^= 1; }],
            ["rekdata", damaged => { damaged[130] ^= 1; }],
            ["erddata", damaged => { damaged[40] ^= 1; }],
            ["vdata", damaged => { damaged[256] ^= 1; }],
            ["vsize", damaged => writeU16(damaged, 250, 0)],
            ["resize", damaged => writeU16(damaged, 88, 0xffff)],
            ["hashalg", damaged => writeU16(damaged, 84, 0x8005)],
            ["hsize", damaged => writeU16(damaged, 86, 19)],
            ["rcount", damaged => writeU32(damaged, 80, 2)],
            ["iv", damaged => { damaged[5] ^= 1; }],
            ["ivsize", damaged => writeU16(damaged, 0, 8)]
        ];
        for (const [, mutate] of cases) {
            const damaged = header.slice();
            mutate(damaged);
            expectThrow(() => new StrongCertificateDecryptor(rsaA, 128, damaged, 0, plain.length));
        }
        expectThrow(() => new StrongCertificateDecryptor(rsaA, 128, header.slice(0, header.length - 1), 0, plain.length));
        expectThrow(() => new StrongCertificateDecryptor(rsaA, 128, header.slice(0, 100), 0, plain.length));
        expectThrow(() => new StrongCertificateDecryptor(rsaA, 128, joinBytes(header, Uint8Array.of(0)), 0, plain.length));
        expectThrow(() => parseStrongHeaderHeader(header.slice(1)));

        // 密文篡改与截断。
        const damagedBody = body.slice();
        damagedBody[damagedBody.length - 1] ^= 1;
        rejectFinish(new StrongCertificateDecryptor(rsaA, 128, header, 0, plain.length), damagedBody);
        rejectFinish(new StrongCertificateDecryptor(rsaA, 128, header, 0, plain.length), body.slice(0, body.length - 1));
        rejectFinish(new StrongCertificateDecryptor(rsaA, 128, header, 0, plain.length), body.slice(0, 5));

        // strongHeaderLength 校验密文剩余长度与结构。
        expect(strongHeaderLength((position, count) => header.subarray(position, position + count), 0, header.length + 16)).toBe(header.length);
        expect(strongHeaderLength((position, count) => header.subarray(position, position + count), 0, header.length + 32)).toBe(header.length);
        expectThrow(() => strongHeaderLength((position, count) => header.subarray(position, position + count), 0, header.length));
        expectThrow(() => strongHeaderLength((position, count) => header.subarray(position, position + count), 0, header.length + 15));
        expectThrow(() => strongHeaderLength((position, count) => header.subarray(position, position + count), 0, header.length + 17));
        expectThrow(() => strongHeaderLength((position, count) => header.subarray(position, position + count), 0, 40));
        for (const offset of [28, 88, 250]) {
            const damaged = header.slice();
            if (offset === 28)
                writeU16(damaged, 28, 0x4002);
            else if (offset === 88)
                writeU16(damaged, 88, 0xffff);
            else if (offset === 250)
                writeU16(damaged, 250, 0);
            else
                damaged[offset] ^= 1;
            expectThrow(() => strongHeaderLength((position, count) => damaged.subarray(position, position + count), 0, damaged.length + 16));
        }
        expectThrow(() => strongHeaderLength((position, count) => header.slice(position, Math.min(position + count, position + count - 1)), 0, header.length + 16));
    });

    it("多个接收者与 RFC 公钥哈希兼容：任一匹配私钥可解，不匹配私钥拒绝", () => {
        const certificateA = encodePem("CERTIFICATE", issueRsaCertificate(rsaA, "SES Recipient A"));
        const spkiB = exportPublicKeyDer(rsaB, { format: "spki" });
        const recipientC = createStrongRecipient(rsaOther);
        const enc = new StrongCertificateEncryptor([certificateA, spkiB, recipientC], 192);
        expect(enc.recipientCount).toBe(3);
        expect(enc.flags).toBe(0x0102);
        const plain = Uint8Array.from({ length: 257 }, (_, index) => (index * 29 + 1) & 0xff);
        const body = streamEncrypt(enc, plain, 16);

        const parsed = parseStrongHeaderHeader(enc.header);
        expect(parsed.recipients.length).toBe(3);
        expect(hex(parsed.recipients[0].hash)).toBe(hex(recipientA.keyHash));
        expect(hex(parsed.recipients[1].hash)).toBe(hex(recipientB.keyHash));
        expect(hex(parsed.recipients[2].hash)).toBe(hex(recipientC.keyHash));
        const info = parseStrongExtraInfo(enc.extra);
        expect(info.recipientCount).toBe(3);
        expect(info.recipients!.map(hex).join(",")).toBe([recipientA.keyHash, recipientB.keyHash, recipientC.keyHash].map(hex).join(","));
        const packed = joinBytes(enc.header, body);
        expect(strongHeaderLength((position, count) => packed.subarray(position, position + count), 0, packed.length)).toBe(enc.header.length);

        for (const [key, recipient] of [[rsaA, recipientA], [rsaB, recipientB], [rsaOther, recipientC]] as const) {
            const dec = new StrongCertificateDecryptor(key, 192, enc.header, 0, plain.length);
            const result = streamDecrypt(dec, body, 11);
            expect(result.join()).toBe(plain.join());
            const blob = parsed.recipients.find(entry => same(entry.hash, recipient.keyHash))!.keyBlob;
            const master = unwrapStrongMasterKey(key, blob, 192);
            expect(master.length).toBe(24);
        }
        const fourth = new RSA(1024);
        expectThrow(() => new StrongCertificateDecryptor(fourth, 192, enc.header, 0, plain.length));
        expectThrow(() => new StrongCertificateDecryptor(rsaA, 128, enc.header, 0, plain.length));

        // 仅提供 RFC 哈希（BIT STRING 内容 SHA-1）作为 REHData 时，读取匹配仍接受。
        const rfcHash = computeStrongPublicKeyHash(rsaA, "rfc");
        expect(hex(rfcHash)).not.toBe(hex(recipientA.keyHash));
        const rfcRecipient: StrongCertificateRecipient = { publicKey: rsaA, hashes: [rfcHash.slice()], keyHash: rfcHash.slice() };
        const extra = buildStrongCertificateExtra(128, [rfcRecipient]);
        const infoRfc = parseStrongExtraInfo(extra);
        expect(hex(infoRfc.recipients![0])).toBe(hex(rfcHash));
        const encRfc = new StrongCertificateEncryptor([rfcRecipient], 128);
        const parsedRfc = parseStrongHeaderHeader(encRfc.header);
        expect(hex(parsedRfc.recipients[0].hash)).toBe(hex(rfcHash));
        const rfcPlain = bytes("RFC public key hash recipient");
        const rfcBody = streamEncrypt(encRfc, rfcPlain);
        const rfcResult = streamDecrypt(new StrongCertificateDecryptor(rsaA, 128, encRfc.header, 0, rfcPlain.length), rfcBody);
        expect(rfcResult.join()).toBe(rfcPlain.join());
        expectThrow(() => new StrongCertificateDecryptor(rsaB, 128, encRfc.header, 0, rfcPlain.length));
    });

    it("密码或证书组合模式：同一主会话密钥由密码或证书解开，支持密码回退与 StrongDecryptor", () => {
        const password = bytes("combo-secret-密码");
        const certificateB = encodePem("PUBLIC KEY", exportPublicKeyDer(rsaB, { format: "spki" }));
        const enc = new StrongCertificateEncryptor([rsaA, certificateB], 256, { password });
        expect(enc.flags).toBe(0x0103);
        expect(enc.recipientCount).toBe(2);
        expect(enc.bits).toBe(256);
        expect(enc.algorithmId).toBe(0x6610);
        const extra = buildStrongCertificateExtra(256, [rsaA, certificateB], { password });
        expect(hex(enc.extra)).toBe(hex(extra));
        const info = parseStrongExtraInfo(extra);
        expect(info.flags).toBe(0x0103);
        expect(info.password).toBe(true);
        expect(info.certificates).toBe(true);
        expect(info.recipientCount).toBe(2);
        expect(hex(info.recipients![0])).toBe(hex(recipientA.keyHash));
        expect(hex(info.recipients![1])).toBe(hex(recipientB.keyHash));

        const parsed = parseStrongHeaderHeader(enc.header);
        expect(parsed.password).toBe(true);
        expect(parsed.certificates).toBe(true);
        expect(parsed.flags).toBe(0x0103);
        const expectedMaster = cryptoApiMaterial(password).subarray(0, 32);
        for (const [key, index] of [[rsaA, 0], [rsaB, 1]] as const) {
            const unwrapped = unwrapStrongMasterKey(key, parsed.recipients[index].keyBlob, 256);
            expect(unwrapped.length).toBe(32);
            expect(hex(unwrapped)).toBe(hex(expectedMaster));
        }

        const plain = Uint8Array.from({ length: 100 }, (_, index) => (index * 17 + 9) & 0xff);
        const body = streamEncrypt(enc, plain, 9);
        const decryptWith = (privateKey: RSA | null, options?: { password?: Uint8Array | string }) =>
            streamDecrypt(new StrongCertificateDecryptor(privateKey, 256, enc.header, 0, plain.length, options), body, 7);
        expect(decryptWith(rsaA).join()).toBe(plain.join());
        expect(decryptWith(rsaB, { password: bytes("ignored-when-cert-works") }).join()).toBe(plain.join());
        expect(decryptWith(null, { password }).join()).toBe(plain.join());
        expect(decryptWith(rsaOther, { password }).join()).toBe(plain.join());
        expect(decryptWith(null, { password: "combo-secret-密码" }).join()).toBe(plain.join());
        expectThrow(() => decryptWith(rsaOther));
        expectThrow(() => decryptWith(rsaOther, { password: bytes("wrong") }));
        expectThrow(() => decryptWith(null, { password: bytes("wrong") }));
        expectThrow(() => decryptWith(null));

        const direct = new StrongDecryptor(password, 256, enc.header, 0, plain.length);
        expect(streamDecrypt(direct, body, 5).join()).toBe(plain.join());
        expectThrow(() => new StrongDecryptor(bytes("wrong"), 256, enc.header, 0, plain.length));
        expectThrow(() => new StrongDecryptor(password, 192, enc.header, 0, plain.length));

        const certOnly = new StrongCertificateEncryptor([rsaA], 128);
        expectThrow(() => new StrongDecryptor(password, 128, certOnly.header, 0, 0));
        const passwordOnly = new StrongEncryptor(password, 192);
        expectThrow(() => new StrongCertificateDecryptor(null, 192, passwordOnly.header, 0, 0));
        expectThrow(() => new StrongCertificateDecryptor(rsaA, 192, passwordOnly.header, 0, 0));
        const passwordPlain = bytes("password only via certificate decryptor");
        const passwordBody = streamEncrypt(passwordOnly, passwordPlain);
        expect(streamDecrypt(new StrongCertificateDecryptor(null, 192, passwordOnly.header, 0, passwordPlain.length, { password }), passwordBody).join()).toBe(passwordPlain.join());

        const parsedPassword = parseStrongHeaderHeader(passwordOnly.header);
        expect(parsedPassword.format).toBe(3);
        expect(parsedPassword.password).toBe(true);
        expect(parsedPassword.certificates).toBe(false);
        expect(parsedPassword.recipientCount).toBe(0);
        expect(parsedPassword.recipients.length).toBe(0);
        expectThrow(() => parseStrongExtraInfo(passwordOnly.header));
        const passwordExtraInfo = parseStrongExtraInfo(buildStrongExtra(192));
        expect(passwordExtraInfo.format).toBe(2);
        expect(passwordExtraInfo.bits).toBe(192);
        expect(passwordExtraInfo.flags).toBe(1);
        expect(passwordExtraInfo.password).toBe(true);
        expect(passwordExtraInfo.certificates).toBe(false);
        expect(passwordExtraInfo.recipientCount).toBe(0);
    });

    it("严格校验 0x0017 扩展字段、Flags 组合、截断、尾部多余字节与接收者输入", () => {
        expect(parseStrongExtra(buildStrongExtra(128).subarray(4))).toBe(128);
        expect(parseStrongExtra(buildStrongExtra(192).subarray(4))).toBe(192);
        expect(parseStrongExtra(buildStrongExtra(256).subarray(4))).toBe(256);
        expectThrow(() => parseStrongExtra(buildStrongCertificateExtra(128, [rsaA]).subarray(4)));
        expectThrow(() => parseStrongExtra(buildStrongExtra(128).subarray(4, 11)));
        expectThrow(() => parseStrongExtra(buildExtraWithFlags(128, 2)));

        const extra = buildStrongCertificateExtra(192, [rsaA, rsaB]);
        const payload = extra.subarray(4);
        expect(parseStrongExtraInfo(extra).recipientCount).toBe(2);
        expect(parseStrongExtraInfo(payload).recipientCount).toBe(2);
        expect(parseStrongExtraInfo(extra.slice()).hashAlgorithm).toBe(0x8004);

        const invalidPayloads: Uint8Array[] = [
            new Uint8Array(0),
            new Uint8Array(7),
            (() => { const copy = payload.slice(); copy[0] = 3; return copy; })(),
            (() => { const copy = payload.slice(); copy[1] ^= 1; return copy; })(),
            (() => { const copy = payload.slice(); return writeU16(copy, 2, 0x6610); })(),
            (() => { const copy = payload.slice(); return writeU16(copy, 4, 0x0080); })(),
            (() => { const copy = payload.slice(); return writeU16(copy, 6, 0x0000); })(),
            (() => { const copy = payload.slice(); return writeU16(copy, 6, 0x0002); })(),
            (() => { const copy = payload.slice(); return writeU16(copy, 6, 0x4002); })(),
            (() => { const copy = payload.slice(); return writeU16(copy, 6, 0x0106); })(),
            (() => { const copy = payload.slice(); return writeU16(copy, 6, 0x0101); })(),
            (() => { const copy = payload.slice(); return writeU32(copy, 8, 0); })(),
            (() => { const copy = payload.slice(); return writeU16(copy, 12, 0x8003); })(),
            (() => { const copy = payload.slice(); return writeU16(copy, 14, 32); })(),
            payload.slice(0, payload.length - 1),
            joinBytes(payload, Uint8Array.of(0)),
            extra.slice(0, extra.length - 2),
            (() => { const copy = extra.slice(); return writeU16(copy, 2, copy.length); })()
        ];
        for (const bad of invalidPayloads)
            expectThrow(() => parseStrongExtraInfo(bad));
        expectThrow(() => parseStrongExtraInfo(null as unknown as Uint8Array));

        expectThrow(() => buildStrongCertificateExtra(128, []));
        expectThrow(() => buildStrongCertificateExtra(128, [new ECDsa() as unknown as StrongRecipientSource]));
        expectThrow(() => buildStrongCertificateExtra(128, [rsaA], { password: "not-bytes" as unknown as Uint8Array }));
        expectThrow(() => buildStrongCertificateExtra(64 as unknown as StrongBits, [rsaA]));
        expectThrow(() => new StrongCertificateEncryptor([], 128));
        expectThrow(() => new StrongCertificateEncryptor([new ECDsa() as unknown as StrongRecipientSource], 128));
        expectThrow(() => new StrongCertificateEncryptor([rsaA], 128, { password: "bad" as unknown as Uint8Array }));
        expectThrow(() => new StrongCertificateEncryptor([rsaA], 512 as unknown as StrongBits));
        expectThrow(() => new StrongEncryptor(bytes("pw"), 64 as unknown as StrongBits));
        expectThrow(() => new StrongEncryptor("pw" as unknown as Uint8Array, 128));
        expectThrow(() => computeStrongPublicKeyHash(rsaA, "md5" as unknown as "capi"));
        expectThrow(() => computeStrongPublicKeyHash({} as unknown as RSA));
        expectThrow(() => wrapStrongMasterKey({} as unknown as RSA, new Uint8Array(16), 128));
        expectThrow(() => wrapStrongMasterKey(rsaA, new Uint8Array(15), 128));

        // 解析头时同样拒绝 0x4000 与不支持的 Flags/Reserved2 结构。
        const enc = new StrongCertificateEncryptor([rsaA], 128);
        const header = enc.header;
        const headerMutations: Array<(copy: Uint8Array) => void> = [
            copy => { writeU16(copy, 28, 0x4102); },
            copy => { writeU16(copy, 28, 0x0002); },
            copy => { writeU16(copy, 28, 0x0101); },
            copy => { writeU16(copy, 84, 0x8004 + 1); },
            copy => { writeU16(copy, 86, 21); },
            copy => { writeU16(copy, 88, 32); },
            copy => { copy[110] = 0x02; },
            copy => { copy[112] = 0x03; },
            copy => { copy[114] = 0x01; }
        ];
        for (const mutate of headerMutations) {
            const damaged = header.slice();
            mutate(damaged);
            expectThrow(() => parseStrongHeaderHeader(damaged));
        }
    });

    it("独立 Node crypto 校验 SIMPLEBLOB 的 RSA PKCS#1 加解密、公钥哈希与 AES 密钥流程", async () => {
        const nodeCrypto = await loadNodeBuiltin("crypto");
        if (!nodeCrypto)
            return;
        const nodeZlib = await loadNodeBuiltin("zlib");
        const BufferCtor = (globalThis as { Buffer?: { from(data: Uint8Array): Uint8Array } }).Buffer!;
        const buffer = (data: Uint8Array) => BufferCtor.from(data);
        const spki = exportPublicKeyDer(rsaA, { format: "spki" });
        const pkcs1 = exportPublicKeyDer(rsaA, { format: "pkcs1" });
        const publicKey = nodeCrypto.createPublicKey({ key: buffer(spki), format: "der", type: "spki" });
        const privateKey = nodeCrypto.createPrivateKey(exportPrivateKeyPem(rsaA, "pkcs8"));
        const pkcs1Padding = nodeCrypto.constants.RSA_PKCS1_PADDING;

        const bitStringTlv = new DerWriter().writeBitString(pkcs1).toBytes();
        expect(hex(new Uint8Array(nodeCrypto.createHash("sha1").update(buffer(bitStringTlv)).digest()))).toBe(hex(recipientA.keyHash));
        expect(hex(new Uint8Array(nodeCrypto.createHash("sha1").update(buffer(pkcs1)).digest()))).toBe(hex(computeStrongPublicKeyHash(rsaA, "rfc")));

        // 我方 RSA 公钥加密 + 逆序 SIMPLEBLOB → Node crypto 私钥解密；Node crypto 公钥加密 → 我方解包。
        for (const bits of [128, 192, 256] as const) {
            const master = Uint8Array.from({ length: bits / 8 }, (_, index) => (index * 37 + 11) & 0xff);
            const blob = wrapStrongMasterKey(rsaA, master, bits);
            const reversed = blob.slice(12).reverse();
            const nodeDecrypted = new Uint8Array(nodeCrypto.privateDecrypt({ key: privateKey, padding: pkcs1Padding }, buffer(reversed)));
            expect(hex(nodeDecrypted)).toBe(hex(master));

            const nodeCipher = new Uint8Array(nodeCrypto.publicEncrypt({ key: publicKey, padding: pkcs1Padding }, buffer(master)));
            expect(nodeCipher.length).toBe(128);
            const nodeBlob = new Uint8Array(12 + nodeCipher.length);
            nodeBlob[0] = 0x01;
            nodeBlob[1] = 0x02;
            writeU32(nodeBlob, 4, ALGORITHMS[bits]);
            writeU32(nodeBlob, 8, 0x0000a400);
            for (let i = 0; i < nodeCipher.length; i++)
                nodeBlob[12 + i] = nodeCipher[nodeCipher.length - 1 - i];
            expect(hex(unwrapStrongMasterKey(rsaA, nodeBlob, bits))).toBe(hex(master));
        }

        // 独立用 Node AES-256-CBC 解开证书模式与组合模式的 ErdData 与文件流。
        const verifyWithNode = (enc: StrongCertificateEncryptor, plain: Uint8Array, body: Uint8Array, expectedMaster?: Uint8Array) => {
            const parsed = parseStrongHeaderHeader(enc.header);
            const blob = parsed.recipients[0].keyBlob;
            const master = new Uint8Array(nodeCrypto.privateDecrypt({ key: privateKey, padding: pkcs1Padding }, buffer(blob.slice(12).reverse())));
            expect(master.length).toBe(enc.bits / 8);
            if (expectedMaster)
                expect(hex(master)).toBe(hex(expectedMaster));
            const masterDecipher = nodeCrypto.createDecipheriv(`aes-${enc.bits}-cbc`, buffer(master), buffer(parsed.iv)).setAutoPadding(false);
            const erdPadded = joinBytes(masterDecipher.update(buffer(parsed.erdData)), masterDecipher.final());
            const rd = nodeUnpad(erdPadded);
            expect(rd.length).toBe(32);
            const fileKey = nodeApiMaterial(nodeCrypto, joinBytes(parsed.keyIv, rd)).subarray(0, enc.bits / 8);
            const fileDecipher = nodeCrypto.createDecipheriv(`aes-${enc.bits}-cbc`, buffer(fileKey), buffer(parsed.iv)).setAutoPadding(false);
            const plainAll = joinBytes(fileDecipher.update(buffer(joinBytes(parsed.validationData, body))), fileDecipher.final());
            const validationLength = parsed.validationSize - 4;
            const vdata = plainAll.subarray(0, validationLength);
            const vcrc = new DataView(plainAll.buffer, plainAll.byteOffset + validationLength, 4).getUint32(0, true);
            if (nodeZlib?.crc32)
                expect((nodeZlib.crc32(buffer(vdata)) >>> 0)).toBe(vcrc);
            const filePlain = plainAll.subarray(parsed.validationSize, parsed.validationSize + plain.length);
            expect(hex(filePlain)).toBe(hex(plain));
            const padding = plainAll.subarray(parsed.validationSize + plain.length);
            expect(padding.length).toBe(16 - plain.length % 16);
            for (const value of padding)
                expect(value).toBe(padding.length);
        };

        const plain = bytes("Node crypto independent AES-256-CBC oracle");
        const certEnc = new StrongCertificateEncryptor([rsaA], 256);
        const certBody = streamEncrypt(certEnc, plain, 5);
        verifyWithNode(certEnc, plain, certBody);

        const comboPassword = bytes("node-combo-password");
        const comboEnc = new StrongCertificateEncryptor([rsaA, rsaB], 256, { password: comboPassword });
        const comboBody = streamEncrypt(comboEnc, plain, 6);
        const comboMaster = nodeApiMaterial(nodeCrypto, comboPassword).subarray(0, 32);
        verifyWithNode(comboEnc, plain, comboBody, comboMaster);
    });
});

function buildExtraWithFlags(bits: StrongBits, flags: number): Uint8Array {
    const profile = buildStrongExtra(bits).subarray(4).slice();
    return writeU16(profile, 6, flags);
}
