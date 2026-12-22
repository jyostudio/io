import { describe, expect, it } from "../runner";
import { decodeECPoint, decompressECPoint, getCurve } from "../../src/crypto/asymmetric/ec";
import { ECDsa } from "../../src/crypto/asymmetric/ecdsa";
import { ECDiffieHellman } from "../../src/crypto/asymmetric/ecdh";
import { base64UrlDecode, bigIntToBytes, bytesToHex, hexToBytes } from "../../src/crypto/asymmetric/encoding";

const message = new TextEncoder().encode("sample");

describe("P-224 / secp224r1", () => {
    it("ECDSA 密钥生成、组件和 JWK 往返、raw 与 DER", () => {
        const signer = new ECDsa("secp224r1");
        const jwk = signer.exportPrivateKey("jwk");
        expect(jwk.crv).toBe("P-224");
        for (const value of [jwk.x, jwk.y, jwk.d!]) expect(base64UrlDecode(value).length).toBe(28);
        const verifier = ECDsa.fromJwk(signer.toJwk());
        const raw = ECDsa.fromJwk(jwk).sign(message);
        expect(raw.length).toBe(56);
        expect(verifier.verify(message, raw, "SHA-256")).toBe(true);
        expect(verifier.verify(message.slice(1), raw)).toBe(false);
        expect(verifier.verifyDer(message, ECDsa.importKey(signer.exportPrivateKey()).signDer(message))).toBe(true);
        expect(() => verifier.sign(message)).toThrow();
        const curve = getCurve("nist p-224");
        expect(ECDsa.fromPrivateKey(curve.name, curve.n - 1n).publicKey.y).toBe(curve.p - curve.gy);
        expect(() => ECDsa.fromPrivateKey(curve.name, curve.n)).toThrow();
    });

    it("验证 Node.js crypto 的 secp224r1 / SHA-256 签名", () => {
        const key = ECDsa.fromPublicKey("P-224",
            0x30f018b4b3bf892e52bfedc190d3b1ff8376bce169aaf9541abc3aabn,
            0x499924eaebda1ff29f5ce8ad099be5b2834c16f8610de93cda330b80n);
        const der = hexToBytes("303e021d00ee5bb7836eabd4e62927f889e091d82a461e9803cbe0c535f3889ef4" +
            "021d00cc640c0601f2f610d1db0ff879d5e9e724de976bbd0c39877cc419fe");
        expect(key.verifyDer(message, der)).toBe(true);
    });

    it("ECDH 共享秘密与 Node.js createECDH 的 2G 向量一致", () => {
        const a = new ECDiffieHellman({ curve: "P-224", d: 1n });
        const b = new ECDiffieHellman({ curve: "P-224", d: 2n });
        expect(bytesToHex(a.deriveBits(b))).toBe("706a46dc76dcb76798e60e6d89474788d16dc18032d268fd1a704fa6");
        const peer = ECDiffieHellman.create("P-224");
        expect(peer.deriveBits(b.toJwk())).toEqual(ECDiffieHellman.fromJwk(b.toJwk(true)).deriveBits(peer, 224));
        expect(() => peer.deriveBits(b, 232)).toThrow();
    });

    it("SEC1 压缩点两种奇偶位与非法输入", () => {
        for (const name of ["P-224", "P-256", "P-384", "P-521"]) {
            const curve = getCurve(name);
            const x = bigIntToBytes(curve.gx, curve.fieldBytes);
            const odd = Boolean(curve.gy & 1n);
            expect(decodeECPoint(curve, new Uint8Array([odd ? 3 : 2, ...x])).y).toBe(curve.gy);
            expect(decompressECPoint(curve, curve.gx, !odd).y).toBe(curve.p - curve.gy);
        }
        const curve = getCurve("P-224");
        expect(() => decompressECPoint(curve, 0n, false)).toThrow();
        expect(() => decompressECPoint(curve, curve.p, true)).toThrow();
        expect(() => decodeECPoint(curve, Uint8Array.of(2))).toThrow();
    });
});
