import { describe, it, expect } from "../runner";
import {
    DSA,
    ECDiffieHellman,
    ECDsa,
    RSA,
    bigIntToBytes,
    bytesToHex,
    encodeDerSignature,
    getCurve
} from "../../src/crypto/asymmetric/index";

const encoder = new TextEncoder();
const message = encoder.encode("asymmetric crypto test message 非对称算法测试");

function bytesEqual(actual: Uint8Array, expected: Uint8Array): void {
    expect(bytesToHex(actual)).toBe(bytesToHex(expected));
}

let sharedRsa: RSA | undefined;
function getRsa(): RSA {
    if (!sharedRsa) sharedRsa = new RSA(1024);
    return sharedRsa;
}

let sharedDsa: DSA | undefined;
function getDsa(): DSA {
    if (!sharedDsa) sharedDsa = new DSA();
    return sharedDsa;
}

describe("RSA 非对称算法测试", () => {
    it("RSA 应支持密钥生成、组件/字节/JWK 导入导出，并区分公钥与私钥能力", () => {
        const rsa = getRsa();
        expect(rsa.keySize).toBe(1024);
        expect(rsa.hasPrivateKey).toBe(true);
        expect(rsa.publicKey.n.toString(2).length).toBe(1024);
        expect(rsa.privateKey!.p! * rsa.privateKey!.q!).toBe(rsa.publicKey.n);
        expect((rsa.privateKey!.dp! * rsa.privateKey!.e) % (rsa.privateKey!.p! - 1n)).toBe(1n);

        // bigint 组件往返
        const fromComponents = new RSA(rsa.exportPrivateKey("components"));
        expect(fromComponents.hasPrivateKey).toBe(true);
        bytesEqual(fromComponents.decrypt(fromComponents.encrypt(message)), message);

        const publicOnly = new RSA(rsa.exportPublicKey("components"));
        expect(publicOnly.hasPrivateKey).toBe(false);
        expect(publicOnly.privateKey).toBeFalsy();
        bytesEqual(rsa.decrypt(publicOnly.encrypt(message)), message);
        expect(() => publicOnly.decrypt(rsa.encrypt(message))).toThrow();
        expect(() => publicOnly.sign(message)).toThrow();
        expect(() => publicOnly.exportPrivateKey()).toThrow();

        // Uint8Array 组件往返
        const privateBytes = rsa.exportPrivateKey("bytes");
        expect(privateBytes.n instanceof Uint8Array).toBe(true);
        const fromBytes = new RSA(privateBytes);
        bytesEqual(fromBytes.decrypt(fromBytes.encrypt(message)), message);

        // JWK 往返
        const privateJwk = rsa.exportPrivateKey("jwk");
        expect(privateJwk.kty).toBe("RSA");
        expect(typeof privateJwk.d).toBe("string");
        const fromJwk = RSA.fromJwk(privateJwk);
        expect(fromJwk.hasPrivateKey).toBe(true);
        bytesEqual(fromJwk.decrypt(fromJwk.encrypt(message)), message);
        const publicJwk = rsa.exportPublicKey("jwk");
        expect(publicJwk.n).toBe(privateJwk.n);
        expect(publicJwk.e).toBe(privateJwk.e);
        expect(RSA.importKey(publicJwk).hasPrivateKey).toBe(false);
        expect(RSA.importKey(privateJwk, false).hasPrivateKey).toBe(false);

        // 仅含 n/e/d 的私钥（无 CRT 参数）也能工作
        const noCrt = new RSA({
            n: rsa.publicKey.n,
            e: rsa.publicKey.e,
            d: rsa.privateKey!.d
        });
        bytesEqual(noCrt.decrypt(noCrt.encrypt(message)), message);
        expect(noCrt.verify(message, noCrt.sign(message))).toBe(true);

        // 不一致的 CRT 参数或公私钥对会被拒绝
        expect(() => RSA.importPrivateKey({
            n: rsa.publicKey.n,
            e: rsa.publicKey.e,
            d: rsa.privateKey!.d + 2n,
            p: rsa.privateKey!.p,
            q: rsa.privateKey!.q
        })).toThrow();
        expect(() => new RSA(privateJwk, true)).not.toThrow();
        expect(() => RSA.importPrivateKey(publicJwk)).toThrow();
    });

    it("RSA 应支持 512 位测试密钥并拒绝过短密钥的 OAEP-SHA-256", () => {
        const rsa = new RSA(512);
        expect(rsa.keySize).toBe(512);
        expect(rsa.privateKey).toBeTruthy();
        const shortMessage = encoder.encode("short");
        bytesEqual(rsa.decrypt(rsa.encryptPkcs1(shortMessage), "pkcs1"), shortMessage);
        expect(() => rsa.encrypt(shortMessage)).toThrow();
    });

    it("RSA PKCS#1 v1.5 加密/解密应往返并拒绝篡改、超长明文", () => {
        const rsa = getRsa();
        const ciphertext = rsa.encrypt(message, { padding: "pkcs1" });
        expect(ciphertext.length).toBe(128);
        bytesEqual(rsa.decrypt(ciphertext, { padding: "pkcs1" }), message);
        bytesEqual(rsa.decryptPkcs1(ciphertext), message);
        expect(bytesToHex(rsa.encryptPkcs1(message)) === bytesToHex(ciphertext)).toBe(false);
        const tampered = ciphertext.slice();
        tampered[10] ^= 0x01;
        expect(() => rsa.decrypt(tampered, "pkcs1")).toThrow();
        expect(() => rsa.decrypt(ciphertext.slice(0, 127), "pkcs1")).toThrow();
        expect(() => rsa.encrypt(new Uint8Array(118), "pkcs1")).toThrow();
        bytesEqual(rsa.decrypt(rsa.encrypt(new Uint8Array(117), "pkcs1"), "pkcs1"), new Uint8Array(117));
    });

    it("RSA OAEP-SHA-256 加密/解密应往返、随机化并拒绝篡改与超长明文", () => {
        const rsa = getRsa();
        const first = rsa.encrypt(message);
        const second = rsa.encrypt(message);
        expect(first.length).toBe(128);
        expect(bytesToHex(first) === bytesToHex(second)).toBe(false);
        bytesEqual(rsa.decrypt(first), message);
        bytesEqual(rsa.decryptOaep(second), message);
        bytesEqual(rsa.decrypt(rsa.encryptOaep(message, "SHA-256")), message);

        const maxPlain = Uint8Array.from({ length: 62 }, (_, i) => i + 1);
        bytesEqual(rsa.decrypt(rsa.encrypt(maxPlain)), maxPlain);
        expect(() => rsa.encrypt(new Uint8Array(63))).toThrow();

        const tampered = first.slice();
        tampered[30] ^= 0x80;
        expect(() => rsa.decrypt(tampered)).toThrow();
        expect(() => rsa.decrypt(first.slice(1))).toThrow();

        const shortMessage = encoder.encode("oaep-sha384");
        const option = { padding: "oaep" as const, hash: "SHA-384" };
        bytesEqual(rsa.decrypt(rsa.encrypt(shortMessage, option), option), shortMessage);
    });

    it("RSA RSASSA-PKCS1-v1_5 签名/验签应往返并拒绝篡改", () => {
        const rsa = getRsa();
        const signature = rsa.sign(message);
        expect(signature.length).toBe(128);
        expect(rsa.verify(message, signature)).toBe(true);
        expect(rsa.verify(message, signature, "pkcs1")).toBe(true);
        expect(rsa.verify(dataCopy(message, 1), signature)).toBe(false);
        const tampered = signature.slice();
        tampered[5] ^= 0x01;
        expect(rsa.verify(message, tampered)).toBe(false);
        expect(rsa.verify(message, signature.slice(0, 127))).toBe(false);
        expect(rsa.verify(message, new Uint8Array(128))).toBe(false);

        const publicOnly = new RSA(rsa.exportPublicKey("jwk"));
        expect(publicOnly.verify(message, signature)).toBe(true);
        expect(() => publicOnly.sign(message)).toThrow();

        const sha1Sig = rsa.signPkcs1(message, "SHA-1");
        expect(rsa.verifyPkcs1(message, sha1Sig, "SHA-1")).toBe(true);
        expect(rsa.verifyPkcs1(message, sha1Sig, "SHA-256")).toBe(false);
    });

    it("RSA RSASSA-PSS 签名/验签应支持默认与自定义盐长度", () => {
        const rsa = getRsa();
        const pssOptions = { padding: "pss" as const, hash: "SHA-256" as const };
        const first = rsa.sign(message, pssOptions);
        const second = rsa.sign(message, pssOptions);
        expect(first.length).toBe(128);
        expect(bytesToHex(first) === bytesToHex(second)).toBe(false);
        expect(rsa.verify(message, first, pssOptions)).toBe(true);
        expect(rsa.verify(message, first, { padding: "pss" })).toBe(true);
        expect(rsa.verifyPss(message, first)).toBe(true);
        expect(rsa.verify(dataCopy(message, 0), first, pssOptions)).toBe(false);
        const tampered = first.slice();
        tampered[127] ^= 0x01;
        expect(rsa.verify(message, tampered, pssOptions)).toBe(false);

        for (const saltLength of [0, 16, 40]) {
            const sig = rsa.signPss(message, { saltLength });
            expect(rsa.verifyPss(message, sig, { saltLength })).toBe(true);
            expect(rsa.verifyPss(message, sig, { saltLength: saltLength + 1 })).toBe(false);
        }
        const shortMessage = encoder.encode("pss-sha384");
        const sha384Options = { padding: "pss" as const, hash: "SHA-384" as const, saltLength: 20 };
        const sha384Sig = rsa.sign(shortMessage, sha384Options);
        expect(rsa.verify(shortMessage, sha384Sig, sha384Options)).toBe(true);
    });
});

function dataCopy(data: Uint8Array, index: number): Uint8Array {
    const copy = data.slice();
    copy[index] ^= 0x01;
    return copy;
}

describe("DSA 非对称算法测试", () => {
    it("DSA 应支持默认 1024/160 密钥生成、组件/字节导入导出与 raw/DER 签名验签", () => {
        const dsa = getDsa();
        expect(dsa.hasPrivateKey).toBe(true);
        expect(dsa.parameters.p.toString(2).length).toBe(1024);
        expect(dsa.parameters.q.toString(2).length).toBe(160);
        expect(dsa.parameters.g.toString()).toBe(dsa.exportPublicKey().g.toString());

        for (const hash of ["SHA-1", "SHA-256"] as const) {
            const raw = dsa.sign(message, { hash });
            expect(raw.length).toBe(40);
            expect(dsa.verify(message, raw, { hash })).toBe(true);
            expect(dsa.verify(dataCopy(message, 2), raw, { hash })).toBe(false);
            expect(dsa.verify(message, raw.slice(0, 39), { hash })).toBe(false);
            const badRaw = raw.slice();
            badRaw[0] ^= 0x01;
            expect(dsa.verify(message, badRaw, { hash })).toBe(false);

            const der = dsa.signDer(message, hash);
            expect(dsa.verifyDer(message, der, hash)).toBe(true);
            expect(dsa.verify(message, der, { hash, format: "der" })).toBe(true);
            const decoded = ECDsa.decodeDerSignature(der);
            expect(decoded.r > 0n).toBe(true);
            expect(decoded.s > 0n).toBe(true);
            expect(dsa.verify(message, encodeDerSignature(decoded.r, decoded.s), { hash, format: "der" })).toBe(true);
            expect(dsa.verify(message, Uint8Array.of(0x30, 0x00), { hash, format: "der" })).toBe(false);
        }
        const first = dsa.sign(message);
        const second = dsa.sign(message);
        expect(bytesToHex(first) === bytesToHex(second)).toBe(false);

        // 公钥实例只能验签
        const publicOnly = new DSA(dsa.exportPublicKey());
        expect(publicOnly.hasPrivateKey).toBe(false);
        expect(publicOnly.verify(message, first)).toBe(true);
        expect(() => publicOnly.sign(message)).toThrow();
        expect(() => publicOnly.exportPrivateKey()).toThrow();

        // 私钥组件与 Uint8Array 分量导入
        const components = dsa.exportPrivateKey();
        const imported = new DSA(components);
        expect(imported.verify(message, imported.sign(message))).toBe(true);
        const bytesImported = new DSA({
            p: bigIntToBytes(components.p),
            q: bigIntToBytes(components.q),
            g: bigIntToBytes(components.g),
            x: bigIntToBytes(components.x),
            y: bigIntToBytes(components.y)
        });
        expect(bytesImported.verify(message, bytesImported.sign(message))).toBe(true);

        // 使用已知参数生成另一组密钥
        const other = DSA.generateKeyPair(dsa.parameters);
        expect(other.parameters.p).toBe(dsa.parameters.p);
        expect(other.parameters.q).toBe(dsa.parameters.q);
        expect(other.parameters.g).toBe(dsa.parameters.g);
        const otherInstance = new DSA(other);
        expect(otherInstance.verify(message, otherInstance.sign(message))).toBe(true);
        expect(dsa.verify(message, otherInstance.sign(message))).toBe(false);

        expect(() => new DSA({ ...dsa.parameters, g: 1n })).toThrow();
    });

    it("DSA 应支持自定义位长参数并完成签名验签往返", () => {
        const parameters = DSA.generateParameters({ pBits: 512, qBits: 160 });
        expect(parameters.p.toString(2).length).toBe(512);
        expect(parameters.q.toString(2).length).toBe(160);
        const pair = DSA.generateKeyPair(parameters);
        const dsa = new DSA(pair);
        const signature = dsa.sign(message, "SHA-256");
        expect(signature.length).toBe(40);
        expect(dsa.verify(message, signature, "SHA-256")).toBe(true);
    });
});

describe("ECDsa 非对称算法测试", () => {
    it("ECDsa P-256 应支持签名验签（raw/DER）、标量/点导入与 JWK 往返", () => {
        const ecdsa = new ECDsa("P-256");
        expect(ecdsa.curve).toBe("P-256");
        expect(ecdsa.hasPrivateKey).toBe(true);
        expect(ecdsa.publicKey.x.toString(2).length <= 256).toBe(true);

        const raw = ecdsa.sign(message);
        expect(raw.length).toBe(64);
        expect(ecdsa.verify(message, raw)).toBe(true);
        expect(ecdsa.verify(dataCopy(message, 3), raw)).toBe(false);
        expect(ecdsa.verify(message, raw.slice(0, 63))).toBe(false);
        const badRaw = raw.slice();
        badRaw[20] ^= 0x01;
        expect(ecdsa.verify(message, badRaw)).toBe(false);

        const first = ecdsa.sign(message);
        const second = ecdsa.sign(message);
        expect(bytesToHex(first) === bytesToHex(second)).toBe(false);

        const der = ecdsa.sign(message, { format: "der" });
        expect(ecdsa.verify(message, der, { format: "der" })).toBe(true);
        expect(ecdsa.verifyDer(message, der)).toBe(true);
        const derDecoded = ECDsa.decodeDerSignature(der);
        expect(derDecoded.r > 0n).toBe(true);
        expect(derDecoded.s > 0n).toBe(true);
        expect(ECDsa.encodeDerSignature(derDecoded.r, derDecoded.s).length).toBe(der.length);
        expect(ecdsa.verify(message, Uint8Array.of(0x30, 0x00), { format: "der" })).toBe(false);

        // 私钥组件 -> 公钥组件/JWK/标量/公钥点导入
        const privateKey = ecdsa.exportPrivateKey();
        const publicKey = ecdsa.exportPublicKey();
        expect(privateKey.d > 0n).toBe(true);
        const publicOnly = new ECDsa(publicKey);
        expect(publicOnly.hasPrivateKey).toBe(false);
        expect(publicOnly.verify(message, raw)).toBe(true);
        expect(() => publicOnly.sign(message)).toThrow();
        expect(() => publicOnly.exportPrivateKey()).toThrow();

        const fromScalar = ECDsa.fromPrivateKey("P-256", privateKey.d);
        expect(fromScalar.publicKey.x).toBe(publicKey.x);
        expect(fromScalar.publicKey.y).toBe(publicKey.y);
        expect(fromScalar.verify(message, raw)).toBe(true);
        const fromPoint = ECDsa.fromPublicKey("P-256", publicKey.x, publicKey.y);
        expect(fromPoint.verify(message, raw)).toBe(true);
        expect(() => ECDsa.fromPublicKey("P-256", publicKey.x, publicKey.y + 1n)).toThrow();

        const privateJwk = ecdsa.exportPrivateKey("jwk");
        expect(privateJwk.kty).toBe("EC");
        expect(privateJwk.crv).toBe("P-256");
        expect(typeof privateJwk.d).toBe("string");
        const fromJwk = ECDsa.fromJwk(privateJwk);
        expect(fromJwk.publicKey.x).toBe(publicKey.x);
        expect(fromJwk.publicKey.y).toBe(publicKey.y);
        expect(fromJwk.verify(message, fromJwk.sign(message))).toBe(true);
        const publicJwk = ecdsa.exportPublicKey("jwk");
        expect(publicJwk.d).toBeFalsy();
        expect(ECDsa.fromJwk(publicJwk).hasPrivateKey).toBe(false);
        expect(ECDsa.fromJwk(publicJwk).verify(message, raw)).toBe(true);

        expect(new ECDsa("prime256v1").curve).toBe("P-256");
        expect(() => ECDsa.fromPrivateKey("P-256", privateKey.d)).not.toThrow();
        expect(() => ECDsa.fromJwk({ ...privateJwk, d: "Ag" })).toThrow();
    });

    it("ECDsa P-384 应支持 SHA-384 签名验签、DER 与 JWK 往返", () => {
        const ecdsa = new ECDsa("P-384");
        expect(ecdsa.curve).toBe("P-384");
        const raw = ecdsa.sign(message);
        expect(raw.length).toBe(96);
        expect(ecdsa.verify(message, raw)).toBe(true);
        expect(ecdsa.verify(dataCopy(message, 0), raw)).toBe(false);

        const der = ecdsa.signDer(message);
        expect(ecdsa.verifyDer(message, der)).toBe(true);
        expect(ecdsa.verify(message, der, "der")).toBe(true);

        const privateJwk = ecdsa.exportPrivateKey("jwk");
        expect(privateJwk.crv).toBe("P-384");
        const imported = new ECDsa(privateJwk);
        expect(imported.publicKey.x).toBe(ecdsa.publicKey.x);
        expect(imported.publicKey.y).toBe(ecdsa.publicKey.y);
        expect(imported.verify(message, imported.sign(message))).toBe(true);
        expect(ecdsa.verify(message, raw, "SHA-256")).toBe(false);

        const sha256Sig = ecdsa.sign(message, { hash: "SHA-256" });
        expect(ecdsa.verify(message, sha256Sig, { hash: "SHA-256" })).toBe(true);
        expect(() => ECDsa.fromPrivateKey("P-384", 0n)).toThrow();
        expect(() => ECDsa.fromPrivateKey("P-384", getCurve("P-384").n)).toThrow();
    });
});

describe("ECDiffieHellman 密钥协商测试", () => {
    it("ECDH P-256 双方应协商一致，并支持 deriveBits/deriveKey 与密钥导入导出", () => {
        const alice = new ECDiffieHellman("P-256");
        const bob = new ECDiffieHellman("P-256");
        const aliceBits = alice.deriveBits(bob.publicKey);
        const bobBits = bob.deriveBits(alice.publicKey);
        expect(aliceBits.length).toBe(32);
        bytesEqual(aliceBits, bobBits);
        bytesEqual(alice.deriveKeyMaterial(bob.publicKey), aliceBits);

        const aliceKey = alice.deriveKey(bob.publicKey);
        const bobKey = bob.deriveKey(alice.publicKey);
        expect(aliceKey.length).toBe(32);
        bytesEqual(aliceKey, bobKey);

        const salt = encoder.encode("ecdh-test-salt");
        const info = encoder.encode("ecdh-test-info");
        const options = { salt, info, length: 48 };
        const aliceDerived = alice.deriveKey(bob.publicKey, options);
        const bobDerived = bob.deriveKey(alice.publicKey, options);
        expect(aliceDerived.length).toBe(48);
        bytesEqual(aliceDerived, bobDerived);

        const truncatedA = alice.deriveBits(bob.publicKey, 128);
        const truncatedB = bob.deriveBits(alice.publicKey, 128);
        expect(truncatedA.length).toBe(16);
        bytesEqual(truncatedA, truncatedB);
        expect(() => alice.deriveBits(bob.publicKey, 127)).toThrow();
        expect(() => alice.deriveBits(bob.publicKey, 512)).toThrow();

        // 从 JWK/组件导入的对端公钥与私钥可继续协商
        const bobPublicJwk = bob.exportPublicKey("jwk");
        expect(bobPublicJwk.crv).toBe("P-256");
        bytesEqual(alice.deriveBits(bobPublicJwk), aliceBits);
        const importedAlice = new ECDiffieHellman(alice.exportPrivateKey("jwk"));
        bytesEqual(importedAlice.deriveBits(bob.exportPublicKey("components")), aliceBits);
        const publicOnly = new ECDiffieHellman(alice.exportPublicKey("components"));
        expect(publicOnly.hasPrivateKey).toBe(false);
        expect(() => publicOnly.deriveBits(bob.publicKey)).toThrow();
        expect(() => alice.deriveBits(new ECDiffieHellman("P-384").publicKey)).toThrow();
    });

    it("ECDH P-384 双方应协商一致并支持 HKDF-SHA384 与派生长度选项", () => {
        const alice = new ECDiffieHellman("P-384");
        const bob = new ECDiffieHellman("P-384");
        const aliceBits = alice.deriveBits(bob.publicKey);
        const bobBits = bob.deriveBits(alice.publicKey);
        expect(aliceBits.length).toBe(48);
        bytesEqual(aliceBits, bobBits);
        bytesEqual(alice.deriveBits(bob.publicKey, 256), aliceBits.slice(0, 32));
        bytesEqual(alice.deriveKeyMaterial(bob.publicKey), aliceBits);

        const keyA = alice.deriveKey(bob.publicKey, { hash: "SHA-384", salt: encoder.encode("salt"), info: encoder.encode("info"), length: 64 });
        const keyB = bob.deriveKey(alice.publicKey, { hash: "SHA-384", salt: encoder.encode("salt"), info: encoder.encode("info"), length: 64 });
        expect(keyA.length).toBe(64);
        bytesEqual(keyA, keyB);
        expect(bytesToHex(keyA) === bytesToHex(aliceBits)).toBe(false);

        const privateJwk = alice.exportPrivateKey("jwk");
        expect(privateJwk.crv).toBe("P-384");
        const imported = new ECDiffieHellman(privateJwk);
        bytesEqual(imported.deriveBits(bob.publicKey), aliceBits);
        expect(() => alice.deriveKey(bob.publicKey, { length: 0 })).toThrow();
    });
});
