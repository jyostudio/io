import { describe, it, expect } from "../runner";
import { parseCertificate, verifyCertificateChain, verifyCertificate, ECDsa, RSA, DSA, DerWriter, encodePem, exportPublicKeyDer } from "../../src/index";
import "./certificate-composable.test";

const bytes = (s: string) => new TextEncoder().encode(s);
const seq = (...items: Uint8Array[]) => new DerWriter().writeSequence(...items).toBytes();
const element = (tag: number, data: Uint8Array) => new DerWriter().writeElement(tag, data).toBytes();
const oid = (id: string) => new DerWriter().writeObjectIdentifier(id).toBytes();
const name = (s: string) => seq(element(49, seq(oid("2.5.4.3"), element(12, bytes(s)))));
const yes = element(1, Uint8Array.of(255));
const extension = (id: string, value: Uint8Array) => seq(oid(id), yes, element(4, value));
const now = new Date("2026-01-01T00:00:00Z");
type Key = ECDsa | RSA | DSA;
function issue(subject: string, key: Key, issuer: string, signer: Key, ca: boolean,
    options: { limit?: number; noSign?: boolean; critical?: boolean; mismatch?: boolean; start?: string } = {}) {
    const alg = signer instanceof RSA ? seq(oid("1.2.840.113549.1.1.11"), element(5, new Uint8Array())) :
        seq(oid(signer instanceof DSA ? "2.16.840.1.101.3.4.3.2" : "1.2.840.10045.4.3.2"));
    const constraints = new DerWriter();
    if (ca) constraints.writeRaw(yes);
    if (options.limit !== undefined) constraints.writeInteger(options.limit);
    const extensions = [extension("2.5.29.19", seq(constraints.toBytes())),
        extension("2.5.29.15", new DerWriter().writeBitString(Uint8Array.of(ca && !options.noSign ? 4 : 128), ca && !options.noSign ? 2 : 7).toBytes())];
    if (options.critical) extensions.push(extension("1.2.3.4", seq()));
    const tbs = seq(new DerWriter().writeContext(0, new DerWriter().writeInteger(2).toBytes()).writeInteger(1).toBytes(),
        alg, name(issuer), seq(element(23, bytes(options.start ?? "240101000000Z")), element(23, bytes("300101000000Z"))),
        name(subject), exportPublicKeyDer(key), element(163, seq(...extensions)));
    const signature = signer instanceof RSA ? signer.sign(tbs) : signer.signDer(tbs, "SHA-256");
    return seq(tbs, options.mismatch ? seq(oid("1.2.840.10045.4.3.3")) : alg, new DerWriter().writeBitString(signature).toBytes());
}

describe("X.509 显式根验证", () => {
    it("验证混合签名链、PEM 和 DER，并执行深度约束", () => {
        const root = new RSA(1024), intermediate = new ECDsa(), leaf = new ECDsa();
        const anchor = issue("Root", root, "Root", root, true, { limit: 1 });
        const issuer = issue("CA", intermediate, "Root", root, true, { limit: 0 });
        const cert = issue("Leaf", leaf, "CA", intermediate, false);
        expect(verifyCertificateChain([encodePem("CERTIFICATE", cert), issuer], anchor, { now })).toBe(true);
        expect(() => verifyCertificateChain([cert, issuer], anchor, { now, maxDepth: 1 })).toThrow();
        expect(() => verifyCertificateChain([cert, issuer], issue("Root", root, "Root", root, true, { limit: 0 }), { now })).toThrow();
        expect(() => verifyCertificateChain([cert, issuer], anchor, { now: new Date("2032-01-01") })).toThrow();
        const altered = cert.slice(); altered[altered.length - 1] ^= 1;
        expect(() => verifyCertificateChain([altered, issuer], anchor, { now })).toThrow();
        anchor[anchor.length - 1] ^= 1;
        expect(() => verifyCertificateChain([cert, issuer], anchor, { now })).toThrow();
    });
    it("拒绝无签发权限、未知关键扩展、签名算法不一致和非法日期", () => {
        const root = new ECDsa(), leaf = new ECDsa();
        const cert = issue("Leaf", leaf, "Root", root, false);
        expect(() => verifyCertificate(cert, issue("Root", root, "Root", root, false), { now })).toThrow();
        expect(() => verifyCertificate(cert, issue("Root", root, "Root", root, true, { noSign: true }), { now })).toThrow();
        for (const options of [{ critical: true }, { mismatch: true }, { start: "240230000000Z" }]) {
            expect(() => parseCertificate(issue("Leaf", leaf, "Root", root, false, options))).toThrow();
        }
        expect(() => parseCertificate(Uint8Array.of(48, 0))).toThrow();
    });
    it("验证 DSA SHA-256 签发链", () => {
        const root = new DSA();
        const cert = issue("Leaf", new ECDsa(), "Root", root, false);
        expect(verifyCertificate(cert, issue("Root", root, "Root", root, true), { now })).toBe(true);
    });
});
