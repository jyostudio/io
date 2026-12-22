import { describe, it, expect } from "../runner";
import {
    parseCertificate,
    verifyCertificateChain,
    verifyCertificate,
    verifyCertificateSignature,
    verifyCertificateSignatureOrThrow,
    certificateSpkiDer,
    getCertificatePublicKeyHash,
    buildCertificatePath,
    parseDistinguishedName,
    matchDistinguishedName,
    decodeBasicConstraints,
    decodeKeyUsage,
    decodeExtendedKeyUsage,
    decodeSubjectAltName,
    ECDsa,
    RSA,
    DSA,
    DerWriter,
    DerReader,
    encodePem,
    exportPublicKeyDer,
    SHA1,
    SHA256
} from "../../src/index";

const utf8 = (s: string) => new TextEncoder().encode(s);
const ascii = (s: string) => Uint8Array.from(Array.from(s, c => c.charCodeAt(0)));
const concat = (...parts: Uint8Array[]) => {
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
};
const seq = (...items: (Uint8Array | DerWriter)[]) => new DerWriter().writeSequence(...items).toBytes();
const element = (tag: number, data: Uint8Array) => new DerWriter().writeElement(tag, data).toBytes();
const oid = (id: string) => new DerWriter().writeObjectIdentifier(id).toBytes();
const int = (value: number) => new DerWriter().writeInteger(value).toBytes();
const bitString = (bytes: Uint8Array, unused = 0) => new DerWriter().writeBitString(bytes, unused).toBytes();
const yes = element(1, Uint8Array.of(255));
const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
const equalBytes = (actual: Uint8Array, expected: Uint8Array, label: string) => {
    if (hex(actual) !== hex(expected))
        throw new Error(`${label} 字节不一致：${hex(actual)} != ${hex(expected)}`);
};
const assert = (condition: unknown, message: string) => {
    if (!condition)
        throw new Error(message);
};

const atv = (id: string, tag: number, value: Uint8Array) => seq(oid(id), element(tag, value));
const rdn = (...attrs: Uint8Array[]) => element(0x31, concat(...attrs));
const makeName = (...rdns: Uint8Array[]) => seq(...rdns);
const cnName = (s: string) => makeName(rdn(atv("2.5.4.3", 0x0c, utf8(s))));
const extension = (id: string, value: Uint8Array, critical = false) =>
    seq(oid(id), ...(critical ? [yes] : []), element(4, value));
const basicConstraints = (ca: boolean, limit?: number) => {
    const fields: Uint8Array[] = [];
    if (ca)
        fields.push(yes);
    if (limit !== undefined)
        fields.push(int(limit));
    return extension("2.5.29.19", seq(...fields));
};
const keyUsageExtension = (bytes: Uint8Array, unused: number) => extension("2.5.29.15", bitString(bytes, unused));

type Key = ECDsa | RSA | DSA;
const algFor = (signer: Key) => signer instanceof RSA
    ? seq(oid("1.2.840.113549.1.1.11"), element(5, new Uint8Array()))
    : signer instanceof DSA
        ? seq(oid("2.16.840.1.101.3.4.3.2"))
        : seq(oid("1.2.840.10045.4.3.2"));

interface IssueOptions {
    /** 证书主体名称或原始 Name DER。 */
    subject: string | Uint8Array;
    /** 证书签发者名称或原始 Name DER。 */
    issuer: string | Uint8Array;
    /** 证书携带的公钥实例。 */
    subjectKey: Key;
    /** 实际用于签名的签发者密钥实例。 */
    signer: Key;
    /** 是否声明 CA 权限，默认 false。 */
    ca?: boolean;
    /** BasicConstraints 路径长度约束，省略时不写入。 */
    limit?: number;
    /** 证书序列号，默认 1。 */
    serial?: number;
    /** 附加扩展的完整 DER TLV 列表。 */
    extensions?: Uint8Array[];
    /** 是否省略默认的 BasicConstraints 与 KeyUsage 扩展。 */
    noStandardExtensions?: boolean;
    /** 生效时间的 UTCTime 字符串，默认 240101000000Z。 */
    start?: string;
    /** 失效时间的 UTCTime 字符串，默认 350101000000Z。 */
    end?: string;
    /** 自定义签名回调，接收 tbs 并返回签名值。 */
    sign?: (tbs: Uint8Array) => Uint8Array;
}
function makeCert(options: IssueOptions): Uint8Array {
    const subject = typeof options.subject === "string" ? cnName(options.subject) : options.subject;
    const issuer = typeof options.issuer === "string" ? cnName(options.issuer) : options.issuer;
    const alg = algFor(options.signer);
    const extensions = options.noStandardExtensions
        ? options.extensions ?? []
        : [basicConstraints(options.ca ?? false, options.limit), keyUsageExtension(options.ca ? Uint8Array.of(0x04) : Uint8Array.of(0x80), options.ca ? 2 : 7), ...(options.extensions ?? [])];
    const tbs = seq(
        element(0xa0, int(2)),
        int(options.serial ?? 1),
        alg,
        issuer,
        seq(element(23, ascii(options.start ?? "240101000000Z")), element(23, ascii(options.end ?? "350101000000Z"))),
        subject,
        exportPublicKeyDer(options.subjectKey),
        ...(extensions.length > 0 ? [element(0xa3, seq(...extensions))] : [])
    );
    const signature = options.sign
        ? options.sign(tbs)
        : options.signer instanceof RSA
            ? options.signer.sign(tbs)
            : options.signer.signDer(tbs, "SHA-256");
    return seq(tbs, alg, bitString(signature));
}

describe("X.509 可组合证书 API", () => {
    it("解析全部扩展并保留未知非关键与可选未知关键", () => {
        const root = new ECDsa(), leafKey = new ECDsa();
        const unknownValue = seq(int(7));
        const unknownNonCritical = extension("1.2.3.4.5", unknownValue, false);
        const unknownCritical = extension("1.2.3.4.6", seq(), true);
        const rootCert = makeCert({ subject: "Root", issuer: "Root", subjectKey: root, signer: root, ca: true, serial: 10 });
        const leafCert = makeCert({ subject: "Leaf", issuer: "Root", subjectKey: leafKey, signer: root, serial: 11, extensions: [unknownNonCritical] });
        const info = parseCertificate(leafCert);
        expect(info.extensions.length).toBe(3);
        const found = info.extensions.find(item => item.oid === "1.2.3.4.5");
        expect(found !== undefined).toBe(true);
        expect(found!.critical).toBe(false);
        equalBytes(found!.value, unknownValue, "未知非关键扩展值");
        equalBytes(found!.raw, unknownNonCritical, "未知非关键扩展完整 TLV");
        expect(info.criticalExtensions.length).toBe(0);
        expect(info.subjectPublicKeyInfoDer instanceof Uint8Array).toBe(true);
        expect(info.rawPublicKeyBitStringDer instanceof Uint8Array).toBe(true);
        expect(parseDistinguishedName(info)[0].value).toBe("Leaf");

        const criticalCert = makeCert({ subject: "Leaf", issuer: "Root", subjectKey: leafKey, signer: root, serial: 12, extensions: [unknownCritical] });
        expect(() => parseCertificate(criticalCert)).toThrow();
        const allowed = parseCertificate(criticalCert, { allowUnknownCriticalExtensions: true });
        const foundCritical = allowed.extensions.find(item => item.oid === "1.2.3.4.6");
        expect(foundCritical !== undefined).toBe(true);
        expect(foundCritical!.critical).toBe(true);
        equalBytes(foundCritical!.raw, unknownCritical, "未知关键扩展完整 TLV");
        expect(allowed.criticalExtensions.length).toBe(1);
        expect(allowed.criticalExtensions[0]).toBe("1.2.3.4.6");

        const now = new Date("2026-01-01T00:00:00Z");
        expect(verifyCertificateChain([leafCert], rootCert, { now })).toBe(true);
        expect(() => verifyCertificateChain([criticalCert], rootCert, { now })).toThrow();
        expect(verifyCertificateChain([criticalCert], rootCert, { now, allowUnknownCriticalExtensions: true })).toBe(true);
    });

    it("提取 SPKI 与公钥哈希（RFC、CAPI 与可选哈希）", () => {
        const key = new ECDsa();
        const cert = makeCert({ subject: "Root", issuer: "Root", subjectKey: key, signer: key, ca: true });
        const info = parseCertificate(cert);
        const expectedSpki = exportPublicKeyDer(key);
        equalBytes(certificateSpkiDer(cert), expectedSpki, "certificateSpkiDer");
        equalBytes(certificateSpkiDer(info), expectedSpki, "certificateSpkiDer(info)");
        equalBytes(info.subjectPublicKeyInfoDer, expectedSpki, "subjectPublicKeyInfoDer");

        const spkiRoot = new DerReader(expectedSpki);
        const spkiElement = spkiRoot.readElement();
        const content = spkiElement.value;
        const reader = new DerReader(content);
        reader.readElement();
        const bitElement = reader.readElement();
        const expectedRawBitString = content.slice(bitElement.start, bitElement.end);
        equalBytes(info.rawPublicKeyBitStringDer, expectedRawBitString, "rawPublicKeyBitStringDer");

        const bitReader = new DerReader(content);
        bitReader.readElement();
        const bits = bitReader.readBitString();
        const expectedRfc = new SHA1().computeHash(bits.bytes);
        const expectedCapi = new SHA1().computeHash(expectedRawBitString);
        const expectedSha256 = new SHA256().computeHash(bits.bytes);
        equalBytes(getCertificatePublicKeyHash(cert), expectedRfc, "默认 RFC SHA1");
        equalBytes(getCertificatePublicKeyHash(cert, "rfc"), expectedRfc, "RFC 格式简写");
        equalBytes(getCertificatePublicKeyHash(info, { format: "rfc" }), expectedRfc, "RFC 格式选项");
        equalBytes(getCertificatePublicKeyHash(cert, "capi"), expectedCapi, "CAPI 格式简写");
        equalBytes(getCertificatePublicKeyHash(info, { format: "capi" }), expectedCapi, "CAPI 格式选项");
        equalBytes(getCertificatePublicKeyHash(cert, { format: "rfc", hash: "SHA-256" }), expectedSha256, "RFC SHA-256");
        equalBytes(getCertificatePublicKeyHash(cert, "SHA-256"), expectedSha256, "哈希名称简写");
        expect(hex(expectedRfc) === hex(expectedCapi)).toBe(false);
        expect(getCertificatePublicKeyHash(cert).length).toBe(20);
        expect(getCertificatePublicKeyHash(cert, { hash: "SHA-256" }).length).toBe(32);
        expect(() => getCertificatePublicKeyHash(cert, { format: "bad" as "rfc" })).toThrow();
    });

    it("解析 DN 并支持原始 DER 与自定义属性匹配规则", () => {
        const attrCn = atv("2.5.4.3", 0x0c, utf8("Example CA"));
        const name1 = makeName(
            rdn(attrCn),
            rdn(atv("2.5.4.10", 0x13, ascii("Acme"))),
            rdn(atv("2.5.4.6", 0x13, ascii("CN"))),
            rdn(
                atv("2.5.4.11", 0x0c, utf8("研发部")),
                atv("0.9.2342.19200300.100.1.25", 0x16, ascii("example"))
            )
        );
        const attrs = parseDistinguishedName(name1);
        expect(attrs.length).toBe(5);
        expect(attrs[0].oid).toBe("2.5.4.3");
        expect(attrs[0].type).toBe("CN");
        expect(attrs[0].value).toBe("Example CA");
        expect(attrs[0].string).toBe("Example CA");
        equalBytes(attrs[0].raw, attrCn, "CN 属性原始 TLV");
        assert(attrs[0].valueDer instanceof Uint8Array && attrs[0].valueDer.length > 0, "valueDer 应保留");
        expect(attrs[3].type).toBe("OU");
        expect(attrs[3].value).toBe("研发部");
        expect(attrs[4].type).toBe("DC");
        expect(attrs[4].value).toBe("example");

        const name2 = makeName(
            rdn(atv("2.5.4.6", 0x13, ascii("cn"))),
            rdn(atv("2.5.4.10", 0x13, ascii("ACME"))),
            rdn(
                atv("0.9.2342.19200300.100.1.25", 0x16, ascii("EXAMPLE")),
                atv("2.5.4.11", 0x0c, utf8("研发部"))
            ),
            rdn(atv("2.5.4.3", 0x0c, utf8("example ca")))
        );
        expect(matchDistinguishedName(name1, name1)).toBe(true);
        expect(matchDistinguishedName(name1, name2)).toBe(false);
        expect(matchDistinguishedName(name1, name2, { mode: "der" })).toBe(false);
        expect(matchDistinguishedName(name1, name2, { mode: "attributes" })).toBe(false);
        expect(matchDistinguishedName(name1, name2, { mode: "attributes", caseSensitive: false })).toBe(true);
        expect(matchDistinguishedName(name1, name2, { mode: "attributes", caseSensitive: false, order: "strict" })).toBe(false);
        expect(matchDistinguishedName(name1, name2, { mode: "attributes", caseSensitive: false, ordered: true })).toBe(false);

        const name3 = makeName(
            rdn(atv("2.5.4.3", 0x13, ascii("example ca"))),
            rdn(atv("2.5.4.10", 0x0c, utf8("ACME"))),
            rdn(atv("2.5.4.6", 0x13, ascii("cn"))),
            rdn(
                atv("2.5.4.11", 0x0c, utf8("研发部")),
                atv("0.9.2342.19200300.100.1.25", 0x16, ascii("EXAMPLE"))
            )
        );
        expect(matchDistinguishedName(name1, name3, { mode: "der" })).toBe(false);
        expect(matchDistinguishedName(name1, name3, { mode: "attributes", caseSensitive: false, order: "strict" })).toBe(true);
        expect(matchDistinguishedName(name1, name3, { mode: "attributes", caseSensitive: false, ordered: true })).toBe(true);

        const nameSpaced = makeName(rdn(atv("2.5.4.3", 0x0c, utf8("Example  CA"))));
        const nameSingle = makeName(rdn(atv("2.5.4.3", 0x0c, utf8("Example CA"))));
        expect(matchDistinguishedName(nameSpaced, nameSingle, { mode: "attributes" })).toBe(false);
        expect(matchDistinguishedName(nameSpaced, nameSingle, {
            mode: "attributes",
            normalizeValue: value => value.replace(/\s+/g, " ")
        })).toBe(true);
        expect(matchDistinguishedName(name1, name2, {
            mode: "attributes",
            compareAttribute: (left, right) => left.value.toLowerCase() === right.value.toLowerCase()
        })).toBe(true);
        expect(matchDistinguishedName(name1, name2, {
            mode: "attributes",
            compare: (left, right) => left.oid === right.oid && left.value === right.value && left.oid === "2.5.4.3"
        })).toBe(false);

        const parsedAttrs = parseDistinguishedName(name1);
        expect(matchDistinguishedName(parsedAttrs, name1, { mode: "der" })).toBe(false);
        expect(matchDistinguishedName(parsedAttrs, name1, { mode: "attributes" })).toBe(true);
        expect(matchDistinguishedName(parsedAttrs, name2, { mode: "attributes", caseSensitive: false })).toBe(true);
        expect(matchDistinguishedName(parseDistinguishedName(nameSingle), nameSingle, { mode: "der" })).toBe(true);
    });

    it("解码 BasicConstraints、KeyUsage、ExtendedKeyUsage 与 SubjectAltName", () => {
        const bcValue = seq(yes, int(2));
        const bc = decodeBasicConstraints(bcValue);
        expect(bc.isCA).toBe(true);
        expect(bc.pathLenConstraint).toBe(2);
        equalBytes(bc.raw, bcValue, "BasicConstraints 原始值");
        expect(decodeBasicConstraints(extension("2.5.29.19", bcValue)).isCA).toBe(true);
        const bcEmpty = decodeBasicConstraints(seq());
        expect(bcEmpty.isCA).toBe(false);
        expect(bcEmpty.pathLenConstraint).toBe(undefined);
        expect(() => decodeBasicConstraints(seq(int(1)))).toThrow();
        expect(() => decodeBasicConstraints(Uint8Array.of(0x30, 0x00, 0x00))).toThrow();

        const kuValue = bitString(Uint8Array.of(0xa6, 0x80), 7);
        const ku = decodeKeyUsage(kuValue);
        expect(ku.digitalSignature).toBe(true);
        expect(ku.nonRepudiation).toBe(false);
        expect(ku.contentCommitment).toBe(false);
        expect(ku.keyEncipherment).toBe(true);
        expect(ku.dataEncipherment).toBe(false);
        expect(ku.keyAgreement).toBe(false);
        expect(ku.keyCertSign).toBe(true);
        expect(ku.cRLSign).toBe(true);
        expect(ku.encipherOnly).toBe(false);
        expect(ku.decipherOnly).toBe(true);
        equalBytes(ku.raw, kuValue, "KeyUsage 原始值");
        const kuCommitment = decodeKeyUsage(bitString(Uint8Array.of(0x40), 6));
        expect(kuCommitment.nonRepudiation).toBe(true);
        expect(kuCommitment.contentCommitment).toBe(true);
        expect(() => decodeKeyUsage(element(5, new Uint8Array()))).toThrow();
        expect(() => decodeKeyUsage(bitString(Uint8Array.of(0x80, 0x80), 0))).toThrow();

        const ekuValue = seq(oid("1.3.6.1.5.5.7.3.1"), oid("1.3.6.1.5.5.7.3.2"));
        expect(decodeExtendedKeyUsage(ekuValue)).toEqual(["1.3.6.1.5.5.7.3.1", "1.3.6.1.5.5.7.3.2"]);
        expect(decodeExtendedKeyUsage(extension("2.5.29.37", ekuValue))).toEqual(["1.3.6.1.5.5.7.3.1", "1.3.6.1.5.5.7.3.2"]);
        expect(() => decodeExtendedKeyUsage(seq())).toThrow();
        expect(() => decodeExtendedKeyUsage(seq(oid("1.3.6.1.5.5.7.3.1"), int(1)))).toThrow();

        const otherName = seq(oid("1.3.6.1.4.1.311.20.2.3"), element(0xa0, utf8("user@example.com")));
        const otherNameTlv = element(0xa0, otherName);
        const directoryNameTlv = element(0xa4, makeName(rdn(atv("2.5.4.3", 0x0c, utf8("Directory")))));
        const registeredIdContent = new DerReader(oid("1.2.3.4")).readElement().value;
        const registeredIdTlv = element(0x88, registeredIdContent);
        const unknownTlv = element(0x89, Uint8Array.of(1, 2, 3));
        const sanValue = seq(
            element(0x82, ascii("example.com")),
            element(0x82, ascii("*.example.com")),
            element(0x81, ascii("admin@example.com")),
            element(0x86, ascii("https://example.com/a")),
            element(0x87, Uint8Array.of(192, 0, 2, 10)),
            element(0x87, new Uint8Array([0x20, 0x01, 0x0d, 0xb8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1])),
            otherNameTlv,
            directoryNameTlv,
            registeredIdTlv,
            unknownTlv
        );
        const san = decodeSubjectAltName(sanValue);
        expect(san.dns).toEqual(["example.com", "*.example.com"]);
        expect(san.email).toEqual(["admin@example.com"]);
        expect(san.uri).toEqual(["https://example.com/a"]);
        expect(san.ip).toEqual(["192.0.2.10", "2001:db8::1"]);
        expect(san.other.length).toBe(4);
        expect(san.other[0].tag).toBe(0);
        expect(san.other[0].kind).toBe("otherName");
        equalBytes(san.other[0].bytes, otherNameTlv, "otherName 原始 TLV");
        expect(san.other[1].tag).toBe(4);
        expect(san.other[1].kind).toBe("directoryName");
        equalBytes(san.other[1].bytes, directoryNameTlv, "directoryName 原始 TLV");
        expect(san.other[2].tag).toBe(8);
        expect(san.other[2].kind).toBe("registeredID");
        equalBytes(san.other[2].bytes, registeredIdTlv, "registeredID 原始 TLV");
        expect(san.other[3].tag).toBe(9);
        expect(san.other[3].kind).toBe("unknown");
        equalBytes(san.other[3].bytes, unknownTlv, "未知 GeneralName 原始 TLV");
        equalBytes(san.other[3].value, Uint8Array.of(1, 2, 3), "未知 GeneralName 内容");
        equalBytes(san.raw, sanValue, "SubjectAltName 原始值");
        expect(decodeSubjectAltName(extension("2.5.29.17", sanValue)).dns[0]).toBe("example.com");
        expect(() => decodeSubjectAltName(element(0x82, ascii("x")))).toThrow();
        expect(() => decodeSubjectAltName(seq(element(0x87, Uint8Array.of(1, 2))))).toThrow();
        expect(() => decodeSubjectAltName(seq(element(0x82, Uint8Array.of(0x80))))).toThrow();
    });

    it("单级验签支持 RSA、ECDSA、DSA 及证书、PEM、DER、密钥实例输入", () => {
        const rsaRoot = new RSA(1024), rsaWrong = new RSA(1024), leafKey = new ECDsa();
        const rsaRootCert = makeCert({ subject: "Root", issuer: "Root", subjectKey: rsaRoot, signer: rsaRoot, ca: true, serial: 20 });
        const rsaCert = makeCert({ subject: "Leaf", issuer: "Root", subjectKey: leafKey, signer: rsaRoot, serial: 21 });
        const rsaRootPem = encodePem("CERTIFICATE", rsaRootCert);
        const rsaCertPem = encodePem("CERTIFICATE", rsaCert);
        const rsaRootInfo = parseCertificate(rsaRootCert);
        expect(verifyCertificateSignature(rsaCert, rsaRoot)).toBe(true);
        expect(verifyCertificateSignature(rsaCertPem, rsaRootPem)).toBe(true);
        expect(verifyCertificateSignature(rsaCert, rsaRootInfo)).toBe(true);
        expect(verifyCertificateSignature(rsaCert, rsaRootCert)).toBe(true);
        expect(verifyCertificateSignature(rsaCert, encodePem("PUBLIC KEY", exportPublicKeyDer(rsaRoot)))).toBe(true);
        expect(verifyCertificateSignature(rsaCert, rsaWrong)).toBe(false);
        expect(verifyCertificateSignature(rsaCert, leafKey)).toBe(false);
        const tampered = rsaCert.slice();
        tampered[tampered.length - 1] ^= 1;
        expect(verifyCertificateSignature(tampered, rsaRoot)).toBe(false);
        expect(verifyCertificateSignature(rsaCert, rsaRootPem, { throwOnFailure: true })).toBe(true);
        expect(() => verifyCertificateSignature(rsaCert, rsaWrong, { throwOnFailure: true })).toThrow();
        expect(verifyCertificateSignatureOrThrow(rsaCert, rsaRoot)).toBe(true);
        expect(() => verifyCertificateSignatureOrThrow(rsaCert, rsaWrong)).toThrow();
        const nonCaRoot = makeCert({ subject: "Root", issuer: "Root", subjectKey: rsaRoot, signer: rsaRoot, ca: false, serial: 22 });
        expect(verifyCertificateSignature(rsaCert, nonCaRoot)).toBe(true);
        expect(() => verifyCertificate(rsaCert, nonCaRoot, { now: new Date("2026-01-01T00:00:00Z") })).toThrow();

        const ecRoot = new ECDsa(), ecWrong = new ECDsa();
        const ecRootCert = makeCert({ subject: "Root", issuer: "Root", subjectKey: ecRoot, signer: ecRoot, ca: true, serial: 30 });
        const ecCert = makeCert({ subject: "Leaf", issuer: "Root", subjectKey: leafKey, signer: ecRoot, serial: 31 });
        expect(verifyCertificateSignature(ecCert, ecRoot)).toBe(true);
        expect(verifyCertificateSignature(encodePem("CERTIFICATE", ecCert), ecRootCert)).toBe(true);
        expect(verifyCertificateSignature(ecCert, parseCertificate(ecRootCert))).toBe(true);
        expect(verifyCertificateSignature(ecCert, ecRootCert)).toBe(true);
        expect(verifyCertificateSignature(ecCert, ecWrong)).toBe(false);
        expect(verifyCertificateSignature(ecCert, rsaRoot)).toBe(false);
        expect(() => verifyCertificateSignatureOrThrow(ecCert, ecWrong)).toThrow();
        const ecTampered = ecCert.slice();
        ecTampered[ecTampered.length - 1] ^= 1;
        expect(verifyCertificateSignature(ecTampered, ecRoot)).toBe(false);

        const dsaRoot = new DSA();
        const dsaRootCert = makeCert({ subject: "Root", issuer: "Root", subjectKey: dsaRoot, signer: dsaRoot, ca: true, serial: 40 });
        const dsaCert = makeCert({ subject: "Leaf", issuer: "Root", subjectKey: leafKey, signer: dsaRoot, serial: 41 });
        expect(verifyCertificateSignature(dsaCert, dsaRoot)).toBe(true);
        expect(verifyCertificateSignature(dsaCert, dsaRootCert)).toBe(true);
        expect(verifyCertificateSignature(encodePem("CERTIFICATE", dsaCert), encodePem("CERTIFICATE", dsaRootCert))).toBe(true);
        expect(verifyCertificateSignature(dsaCert, ecRoot)).toBe(false);
        expect(verifyCertificateSignatureOrThrow(dsaCert, dsaRoot)).toBe(true);
        expect(() => verifyCertificateSignatureOrThrow(dsaCert, ecRoot)).toThrow();
    });

    it("构建证书路径、精确匹配名称、限制深度并支持自定义 findIssuer", () => {
        const root = new RSA(1024), intermediate = new ECDsa(), leafKey = new ECDsa(), decoyKey = new ECDsa();
        const rootCert = makeCert({ subject: "Root", issuer: "Root", subjectKey: root, signer: root, ca: true, limit: 2, serial: 100 });
        const intermediateCert = makeCert({ subject: "Intermediate", issuer: "Root", subjectKey: intermediate, signer: root, ca: true, limit: 0, serial: 101 });
        const leafCert = makeCert({ subject: "Leaf", issuer: "Intermediate", subjectKey: leafKey, signer: intermediate, serial: 102 });
        const decoyCert = makeCert({ subject: "Intermediate", issuer: "Root", subjectKey: decoyKey, signer: root, ca: true, serial: 103 });
        const otherNameCert = makeCert({ subject: "Other", issuer: "Root", subjectKey: intermediate, signer: root, ca: true, serial: 104 });
        const unrelated = makeCert({ subject: "Unrelated", issuer: "Unrelated", subjectKey: new ECDsa(), signer: new ECDsa(), ca: false, serial: 105 });

        const path = buildCertificatePath(leafCert, [decoyCert, rootCert, intermediateCert, unrelated]);
        assert(path !== null, "应能构建完整路径");
        expect(path!.length).toBe(3);
        equalBytes(path![0].der, parseCertificate(leafCert).der, "路径第 1 项为叶证书");
        equalBytes(path![1].der, parseCertificate(intermediateCert).der, "路径第 2 项为中间 CA");
        equalBytes(path![2].der, parseCertificate(rootCert).der, "路径第 3 项为根证书");

        expect(buildCertificatePath(leafCert, [rootCert])).toBe(null);
        expect(buildCertificatePath(leafCert, [otherNameCert, rootCert])).toBe(null);
        expect(buildCertificatePath(leafCert, [decoyCert, rootCert, intermediateCert], { maxDepth: 1 })).toBe(null);
        expect(buildCertificatePath(leafCert, [decoyCert, rootCert, intermediateCert], { maxDepth: 2 }) !== null).toBe(true);

        const selfPath = buildCertificatePath(rootCert, []);
        assert(selfPath !== null && selfPath.length === 1, "默认允许自签名根作为路径终点");
        expect(buildCertificatePath(rootCert, [], { allowSelfSigned: false })).toBe(null);
        expect(buildCertificatePath(rootCert, [rootCert], { allowSelfSigned: false })).toBe(null);
        expect(buildCertificatePath(rootCert, [], { maxDepth: 0 }) !== null).toBe(true);
        expect(buildCertificatePath(leafCert, [intermediateCert, rootCert], { maxDepth: 0 })).toBe(null);

        let calls = 0;
        let sawParsedCandidates = false;
        const customPath = buildCertificatePath(leafCert, [decoyCert, rootCert, intermediateCert], {
            findIssuer: (cert, candidates) => {
                calls++;
                sawParsedCandidates = sawParsedCandidates || candidates.every(item => Array.isArray(item.extensions));
                if (calls === 1) {
                    expect(candidates.length).toBe(3);
                    return candidates.find(item => item.issuer.length > 0 && matchDistinguishedName(cert.issuer, item.subject) && verifyCertificateSignature(cert, item) && item.serialNumber === 101n);
                }
                return candidates.find(item => matchDistinguishedName(cert.issuer, item.subject) && verifyCertificateSignature(cert, item));
            }
        });
        assert(customPath !== null && calls === 2 && sawParsedCandidates, "自定义 findIssuer 应按步骤被调用并收到已解析候选");
        equalBytes(customPath![2].der, parseCertificate(rootCert).der, "自定义 findIssuer 构建根");

        const rejected = buildCertificatePath(leafCert, [decoyCert, rootCert, intermediateCert], {
            findIssuer: (_cert, candidates) => candidates.find(item => item.serialNumber === 103n)
        });
        expect(rejected).toBe(null);
        const missingCustom = buildCertificatePath(leafCert, [decoyCert, rootCert, intermediateCert], {
            findIssuer: () => undefined
        });
        expect(missingCustom).toBe(null);
    });
});
