import { describe, it, expect } from "../runner";
import {
    ECDiffieHellman,
    ECDsa,
    base64UrlDecode,
    bigIntToBytes,
    bytesToBigInt,
    bytesToHex,
    decodeDerSignature,
    getCurve,
    normalizeCurveName
} from "../../src/crypto/asymmetric/index";

const encoder = new TextEncoder();
const message = encoder.encode("P-521 ECDSA / ECDH test message 非对称测试");

const NODE_MESSAGE_TEXT = "P-521 Node.js interop vector 互操作测试";
const NODE_MESSAGE = encoder.encode(NODE_MESSAGE_TEXT);

// 以下 P-521 向量由 Node.js crypto（secp521r1 / SHA-512）生成，用于验证互操作性。
const NODE_PRIVATE_JWK = {
    kty: "EC",
    x: "AKH3DDKUznNpRbmXJ3UkkWLJYCuhKx-TvzPgLCJReO45q0ghY9Rmmz2i42fi3MBVugTnyG31X2RnjRMIm_OZzmeD",
    y: "AcCqE4iHx-sGQRElbvEHfhNoiZbPHjf-RJa1IsCiiw7Ek_MMjDGPaCfW-G0PBkBBd8d-xeMlPNwnvKFzDqVUdR-b",
    crv: "P-521",
    d: "AMFxpzFkHoHx9elzx2BUmFLbZp_X92hSQ_YIhyUA9nTrm7LmwQtpMQCRg6YMKcRhKkF3GeeXv3m8C8iyO6dEQIX2"
} as const;

const NODE_PUBLIC_JWK = {
    kty: "EC",
    x: "AKH3DDKUznNpRbmXJ3UkkWLJYCuhKx-TvzPgLCJReO45q0ghY9Rmmz2i42fi3MBVugTnyG31X2RnjRMIm_OZzmeD",
    y: "AcCqE4iHx-sGQRElbvEHfhNoiZbPHjf-RJa1IsCiiw7Ek_MMjDGPaCfW-G0PBkBBd8d-xeMlPNwnvKFzDqVUdR-b",
    crv: "P-521"
} as const;

const NODE_RAW_SIGNATURE =
    "AMIpoYetV7vWg3zypG71OnN6IANTWq5SGt2oAJOBA3NKR4l425cFEtwLDb4Ud4QRCWN2ULqLLz47PHMj-sS1vpY4AXTBGVl9nzE1rdiTDpr9mxowXDUGE17ky9-Tu4LZ7H4Hv2KZfbyzX5k-KEcD6xrjDzL_ZfNnP23HBMmGVCw6zrNh";
const NODE_DER_SIGNATURE =
    "MIGHAkIB-jTZtq7ztLeflVb3EfRqCJAGUNjPXcCdroLtEhJjJvWnGbnonh3o6qitcJCRsrFpiom6bwd31G1ZYZK7vfov6PsCQQm8GI0qBunrkA8LxDLMDr2ghmTrmhO-fEVimS6kZWhMl2sRcAMB_I5MJArTPe5UkVaMas-eJ81fNC2dRdqwXo1I";

const NODE_ECDH_A_PRIVATE_JWK = {
    kty: "EC",
    x: "Aeftj6ey2u8GL-CksMqgpNXje2CvgCwpwqgthdicWPkokn5su0LKZuGc452GFYQTr9UkDonHbhs7-QUtAyqC_HVa",
    y: "AAuWR5U4dhwfXBhyD5UQFqfFIPYeTTlRTwo-7Cm7NpvXjVBnCp6NPWijuCakaFmgricI8eqjpFTDDvpP2UVgnpbZ",
    crv: "P-521",
    d: "AGP0mKNmJaJAzeWyPYOidZmCngGbXvI_S51S9m9vFKuPA1NZnhQEVcKnBTDnwtldEwMAEubljG_sk-PFbS61syFo"
} as const;

const NODE_ECDH_A_PUBLIC_JWK = {
    kty: "EC",
    x: "Aeftj6ey2u8GL-CksMqgpNXje2CvgCwpwqgthdicWPkokn5su0LKZuGc452GFYQTr9UkDonHbhs7-QUtAyqC_HVa",
    y: "AAuWR5U4dhwfXBhyD5UQFqfFIPYeTTlRTwo-7Cm7NpvXjVBnCp6NPWijuCakaFmgricI8eqjpFTDDvpP2UVgnpbZ",
    crv: "P-521"
} as const;

const NODE_ECDH_B_PRIVATE_JWK = {
    kty: "EC",
    x: "AGvt5NnMFwqRtjNMaHPMa5q5FJpbEpTSt4AvVoRgjbmcDnBbNWBifn6ImuByx_3EWzBj8kbxh2D20g8WTmnfBNiq",
    y: "ABaSOhhMGhzw7g58_aAscCdDQsTbQOX8WNI2mVWtp2EyFyeGbUwGWbTI10r9rWA6clbwiQyymoSgF1HAfQchBiBt",
    crv: "P-521",
    d: "ADTMdY44iqfJIbpzawaa0D-W9yQ8TpRuh8FHWWNSkTLUz04edcExc8jB28VAXysJB_Av-F3XjBNL-QEiJai2zyGZ"
} as const;

const NODE_ECDH_B_PUBLIC_JWK = {
    kty: "EC",
    x: "AGvt5NnMFwqRtjNMaHPMa5q5FJpbEpTSt4AvVoRgjbmcDnBbNWBifn6ImuByx_3EWzBj8kbxh2D20g8WTmnfBNiq",
    y: "ABaSOhhMGhzw7g58_aAscCdDQsTbQOX8WNI2mVWtp2EyFyeGbUwGWbTI10r9rWA6clbwiQyymoSgF1HAfQchBiBt",
    crv: "P-521"
} as const;

const NODE_ECDH_SHARED_HEX =
    "0087320089be41dc0e887d1111e349511f40d7f5fcd36b0fd916df066e8422acbadfc9ff123c41c816f5f9abdb14105e362a81136d1643299d370ed5f5ae00efc9ba";

function bytesEqual(actual: Uint8Array, expected: Uint8Array): void {
    expect(bytesToHex(actual)).toBe(bytesToHex(expected));
}

function tamperByte(source: Uint8Array, index: number): Uint8Array {
    const copy = source.slice();
    copy[index] ^= 0x01;
    return copy;
}

describe("NIST P-521 曲线参数与密钥生成", () => {
    it("应提供 P-521 标准曲线参数并规范化常见别名", () => {
        const curve = getCurve("P-521");
        expect(curve.name).toBe("P-521");
        expect(curve.p).toBe((1n << 521n) - 1n);
        expect(curve.a).toBe(curve.p - 3n);
        expect(curve.b > 0n && curve.b < curve.p).toBe(true);
        expect(curve.gx > 0n && curve.gx < curve.p).toBe(true);
        expect(curve.gy > 0n && curve.gy < curve.p).toBe(true);
        expect(curve.n > 0n && curve.n < curve.p).toBe(true);
        expect(curve.fieldBits).toBe(521);
        expect(curve.fieldBytes).toBe(66);
        expect(curve.byteLength).toBe(66);
        expect(curve.orderBits).toBe(521);
        expect(curve.orderBytes).toBe(66);
        expect(curve.cofactor).toBe(1);
        expect(curve.defaultHash).toBe("SHA-512");

        expect(normalizeCurveName("P-521")).toBe("P-521");
        expect(normalizeCurveName("p521")).toBe("P-521");
        expect(normalizeCurveName("P521")).toBe("P-521");
        expect(normalizeCurveName("secp521r1")).toBe("P-521");
        expect(normalizeCurveName("nistP521")).toBe("P-521");
        expect(getCurve("secp521r1").name).toBe("P-521");
        expect(() => getCurve("P-999")).toThrow();

        // (n - 1)G = -G，间接验证基点阶为 n。
        const negG = ECDsa.fromPrivateKey("P-521", curve.n - 1n).publicKey;
        expect(negG.x).toBe(curve.gx);
        expect(negG.y).toBe(curve.p - curve.gy);
    });

    it("应生成合法 P-521 密钥对并拒绝非法标量与公钥点", () => {
        const curve = getCurve("P-521");
        const pair = ECDsa.generateKeyPair("secp521r1");
        expect(pair.publicKey.curve).toBe("P-521");
        expect(pair.privateKey.curve).toBe("P-521");
        expect(pair.privateKey.d >= 1n && pair.privateKey.d < curve.n).toBe(true);
        expect(pair.publicKey.x >= 0n && pair.publicKey.x < curve.p).toBe(true);
        expect(pair.publicKey.y >= 0n && pair.publicKey.y < curve.p).toBe(true);

        const fromScalar = ECDsa.fromPrivateKey("p521", pair.privateKey.d);
        expect(fromScalar.publicKey.x).toBe(pair.publicKey.x);
        expect(fromScalar.publicKey.y).toBe(pair.publicKey.y);

        expect(() => ECDsa.fromPrivateKey("P-521", 0n)).toThrow();
        expect(() => ECDsa.fromPrivateKey("P-521", curve.n)).toThrow();
        expect(() => ECDsa.fromPublicKey("P-521", pair.publicKey.x, pair.publicKey.y + 1n)).toThrow();
        expect(() => ECDsa.fromPublicKey("P-521", curve.p, pair.publicKey.y)).toThrow();
    });
});

describe("ECDsa P-521 签名与验签", () => {
    it("应生成 132 字节 raw 与合法 DER 签名，并支持 SHA-512 默认哈希", () => {
        const ecdsa = new ECDsa("P-521");
        const curve = getCurve("P-521");
        expect(ecdsa.curve).toBe("P-521");
        expect(ecdsa.hasPrivateKey).toBe(true);

        const raw = ecdsa.sign(message);
        expect(raw.length).toBe(132);
        expect(ecdsa.verify(message, raw)).toBe(true);
        expect(ecdsa.verify(message, raw, "raw")).toBe(true);
        expect(ecdsa.verify(message, raw, "SHA-512")).toBe(true);
        expect(ecdsa.verify(message, raw, "SHA-256")).toBe(false);

        const r = bytesToBigInt(raw.subarray(0, 66));
        const s = bytesToBigInt(raw.subarray(66));
        expect(r > 0n && r < curve.n).toBe(true);
        expect(s > 0n && s < curve.n).toBe(true);
        const derFromRaw = ECDsa.encodeDerSignature(r, s);
        expect(ecdsa.verifyDer(message, derFromRaw)).toBe(true);
        expect(decodeDerSignature(derFromRaw).r).toBe(r);
        expect(decodeDerSignature(derFromRaw).s).toBe(s);

        const der = ecdsa.signDer(message);
        expect(ecdsa.verifyDer(message, der)).toBe(true);
        expect(ecdsa.verify(message, der, "der")).toBe(true);
        expect(ecdsa.verify(message, der, { format: "der", hash: "SHA-512" })).toBe(true);
        const decoded = decodeDerSignature(der);
        expect(decoded.r > 0n && decoded.r < curve.n).toBe(true);
        expect(decoded.s > 0n && decoded.s < curve.n).toBe(true);
        expect(ecdsa.verifyDer(message, ECDsa.encodeDerSignature(decoded.r, decoded.s))).toBe(true);

        // 显式 SHA-256 与非默认哈希场景
        const sha256Raw = ecdsa.sign(message, { hash: "SHA-256" });
        expect(sha256Raw.length).toBe(132);
        expect(ecdsa.verify(message, sha256Raw, { hash: "SHA-256" })).toBe(true);
        expect(ecdsa.verify(message, sha256Raw)).toBe(false);

        // 篡改数据、签名、截断签名与非法 DER 均应拒绝
        expect(ecdsa.verify(tamperByte(message, 0), raw)).toBe(false);
        expect(ecdsa.verify(message, tamperByte(raw, 10))).toBe(false);
        expect(ecdsa.verify(message, raw.slice(0, 131))).toBe(false);
        expect(ecdsa.verify(message, new Uint8Array(132))).toBe(false);
        expect(ecdsa.verifyDer(message, tamperByte(der, der.length - 1))).toBe(false);
        expect(ecdsa.verifyDer(message, der.slice(0, der.length - 1))).toBe(false);
        expect(ecdsa.verifyDer(message, new Uint8Array([0x30, 0x00]))).toBe(false);

        // 仅公钥实例可验签但不可签名
        const publicOnly = new ECDsa(ecdsa.exportPublicKey());
        expect(publicOnly.hasPrivateKey).toBe(false);
        expect(publicOnly.verify(message, raw)).toBe(true);
        expect(publicOnly.verifyDer(message, der)).toBe(true);
        expect(() => publicOnly.sign(message)).toThrow();
        expect(() => publicOnly.exportPrivateKey()).toThrow();
    });

    it("应支持 JWK/组件往返、66 字节字段编码及别名导入", () => {
        const ecdsa = new ECDsa("secp521r1");
        const privateJwk = ecdsa.exportPrivateKey("jwk");
        const publicJwk = ecdsa.exportPublicKey("jwk");
        expect(privateJwk.kty).toBe("EC");
        expect(privateJwk.crv).toBe("P-521");
        expect(publicJwk.crv).toBe("P-521");
        expect(publicJwk.d).toBeFalsy();
        expect(base64UrlDecode(privateJwk.x!).length).toBe(66);
        expect(base64UrlDecode(privateJwk.y!).length).toBe(66);
        expect(base64UrlDecode(privateJwk.d!).length).toBe(66);

        const fromPrivateJwk = ECDsa.fromJwk(privateJwk);
        const fromPublicJwk = ECDsa.fromJwk(publicJwk);
        expect(fromPrivateJwk.hasPrivateKey).toBe(true);
        expect(fromPublicJwk.hasPrivateKey).toBe(false);
        expect(fromPrivateJwk.publicKey.x).toBe(ecdsa.publicKey.x);
        expect(fromPrivateJwk.publicKey.y).toBe(ecdsa.publicKey.y);
        expect(fromPublicJwk.publicKey.x).toBe(ecdsa.publicKey.x);

        const signature = ecdsa.sign(message);
        expect(fromPrivateJwk.verify(message, signature)).toBe(true);
        expect(fromPublicJwk.verify(message, signature)).toBe(true);
        expect(fromPrivateJwk.verify(message, fromPrivateJwk.signDer(message), "der")).toBe(true);

        const privateJwkWithAlias = { ...privateJwk, crv: "p521" };
        expect(ECDsa.fromJwk(privateJwkWithAlias).hasPrivateKey).toBe(true);

        // 组件往返（bigint 与定长字节输入）
        const privateComponents = ecdsa.exportPrivateKey("components");
        const publicComponents = ecdsa.exportPublicKey("components");
        const fromPrivateComponents = new ECDsa(privateComponents);
        const fromPublicComponents = new ECDsa(publicComponents);
        expect(fromPrivateComponents.privateKey!.d).toBe(privateComponents.d);
        expect(fromPrivateComponents.publicKey.x).toBe(ecdsa.publicKey.x);
        expect(fromPublicComponents.hasPrivateKey).toBe(false);
        expect(fromPublicComponents.verify(message, signature)).toBe(true);

        const fromBytes = ECDsa.fromPrivateKey("P-521", bigIntToBytes(privateComponents.d, 66));
        expect(fromBytes.publicKey.x).toBe(ecdsa.publicKey.x);
        expect(fromBytes.publicKey.y).toBe(ecdsa.publicKey.y);
        expect(ECDsa.fromPublicKey("P-521", bigIntToBytes(publicComponents.x, 66), bigIntToBytes(publicComponents.y, 66)).verify(message, signature)).toBe(true);

        // 不匹配的私钥/公钥应被拒绝
        expect(() => ECDsa.fromJwk({ ...privateJwk, d: "Ag" })).toThrow();
    });

    it("应验证 Node.js crypto 生成的 P-521 签名向量（raw 与 DER 互操作）", () => {
        const imported = ECDsa.fromJwk(NODE_PRIVATE_JWK);
        const publicOnly = ECDsa.fromJwk(NODE_PUBLIC_JWK);
        expect(imported.hasPrivateKey).toBe(true);
        expect(publicOnly.hasPrivateKey).toBe(false);
        expect(imported.publicKey.x).toBe(publicOnly.publicKey.x);
        expect(imported.publicKey.y).toBe(publicOnly.publicKey.y);

        const raw = base64UrlDecode(NODE_RAW_SIGNATURE);
        const der = base64UrlDecode(NODE_DER_SIGNATURE);
        expect(raw.length).toBe(132);
        expect(publicOnly.verify(NODE_MESSAGE, raw)).toBe(true);
        expect(publicOnly.verifyDer(NODE_MESSAGE, der)).toBe(true);
        expect(publicOnly.verify(NODE_MESSAGE, raw, "SHA-512")).toBe(true);
        expect(publicOnly.verify(tamperByte(NODE_MESSAGE, 0), raw)).toBe(false);

        const decoded = decodeDerSignature(der);
        const reencoded = ECDsa.encodeDerSignature(decoded.r, decoded.s);
        expect(publicOnly.verifyDer(NODE_MESSAGE, reencoded)).toBe(true);

        const ownSignature = imported.sign(NODE_MESSAGE);
        expect(ownSignature.length).toBe(132);
        expect(publicOnly.verify(NODE_MESSAGE, ownSignature)).toBe(true);
        expect(publicOnly.verifyDer(NODE_MESSAGE, imported.signDer(NODE_MESSAGE))).toBe(true);
    });
});

describe("ECDiffieHellman P-521 密钥协商", () => {
    it("双方应协商一致并支持 66 字节默认输出、HKDF 与导入导出", () => {
        const alice = new ECDiffieHellman("P-521");
        const bob = new ECDiffieHellman("secp521r1");
        expect(alice.curve).toBe("P-521");
        expect(bob.curve).toBe("P-521");

        const aliceBits = alice.deriveBits(bob.publicKey);
        const bobBits = bob.deriveBits(alice.publicKey);
        expect(aliceBits.length).toBe(66);
        expect(bobBits.length).toBe(66);
        bytesEqual(aliceBits, bobBits);
        bytesEqual(alice.deriveKeyMaterial(bob.publicKey), aliceBits);
        bytesEqual(alice.deriveBits(bob.publicKey, 520), aliceBits.slice(0, 65));
        bytesEqual(alice.deriveBits(bob.publicKey, 128), aliceBits.slice(0, 16));
        expect(() => alice.deriveBits(bob.publicKey, 0)).toThrow();
        expect(() => alice.deriveBits(bob.publicKey, 127)).toThrow();
        expect(() => alice.deriveBits(bob.publicKey, 528)).toThrow();
        expect(() => alice.deriveBits(bob.publicKey, 1042)).toThrow();

        const defaultKeyA = alice.deriveKey(bob.publicKey);
        const defaultKeyB = bob.deriveKey(alice.publicKey);
        expect(defaultKeyA.length).toBe(32);
        bytesEqual(defaultKeyA, defaultKeyB);

        const salt = encoder.encode("p521-ecdh-salt");
        const info = encoder.encode("p521-ecdh-info");
        const options = { hash: "SHA-512" as const, salt, info, length: 80 };
        const keyA = alice.deriveKey(bob.publicKey, options);
        const keyB = bob.deriveKey(alice.publicKey, options);
        expect(keyA.length).toBe(80);
        bytesEqual(keyA, keyB);
        expect(bytesToHex(keyA) === bytesToHex(aliceBits)).toBe(false);

        const privateJwk = alice.exportPrivateKey("jwk");
        const publicJwk = bob.exportPublicKey("jwk");
        expect(privateJwk.crv).toBe("P-521");
        expect(publicJwk.crv).toBe("P-521");
        expect(base64UrlDecode(privateJwk.d!).length).toBe(66);
        expect(base64UrlDecode(publicJwk.x!).length).toBe(66);
        expect(base64UrlDecode(publicJwk.y!).length).toBe(66);

        const importedAlice = new ECDiffieHellman(privateJwk);
        bytesEqual(importedAlice.deriveBits(bob.exportPublicKey("components")), aliceBits);
        bytesEqual(importedAlice.deriveBits(publicJwk), aliceBits);

        const publicOnly = new ECDiffieHellman(alice.exportPublicKey("components"));
        expect(publicOnly.hasPrivateKey).toBe(false);
        expect(() => publicOnly.deriveBits(bob.publicKey)).toThrow();
        expect(() => alice.deriveBits(new ECDiffieHellman("P-384").publicKey)).toThrow();
        expect(() => alice.deriveKey(bob.publicKey, { length: 0 })).toThrow();
    });

    it("应与 Node.js crypto 生成的 P-521 ECDH 向量互操作", () => {
        const alicePrivate = new ECDiffieHellman(NODE_ECDH_A_PRIVATE_JWK);
        const alicePublic = new ECDiffieHellman(NODE_ECDH_A_PUBLIC_JWK);
        const bobPrivate = new ECDiffieHellman(NODE_ECDH_B_PRIVATE_JWK);
        const bobPublic = new ECDiffieHellman(NODE_ECDH_B_PUBLIC_JWK);
        expect(alicePrivate.hasPrivateKey).toBe(true);
        expect(bobPrivate.hasPrivateKey).toBe(true);
        expect(alicePublic.hasPrivateKey).toBe(false);
        expect(bobPublic.hasPrivateKey).toBe(false);

        const secretAB = alicePrivate.deriveBits(bobPublic);
        const secretBA = bobPrivate.deriveBits(alicePublic);
        expect(secretAB.length).toBe(66);
        expect(bytesToHex(secretAB)).toBe(NODE_ECDH_SHARED_HEX);
        expect(bytesToHex(secretBA)).toBe(NODE_ECDH_SHARED_HEX);
        bytesEqual(secretAB, secretBA);
    });
});
