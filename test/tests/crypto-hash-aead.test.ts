import { describe, it, expect } from "../runner";
import {
    HMACMD5,
    HMACSHA1,
    HMACSHA256,
    HMACSHA384,
    HMACSHA512,
    MD5,
    Rfc2898DeriveBytes,
    SHA1,
    SHA256,
    SHA384,
    SHA512,
    pbkdf2
} from "../../src/crypto/hash";
import {
    AesCcm,
    AesGcm,
    ChaCha20Poly1305,
    chacha20Block,
    poly1305
} from "../../src/crypto/aead";
import Aes, { createAesKeySchedule, decryptAesBlock, encryptAesBlock } from "../../src/crypto/aes";
import CipherMode from "../../src/crypto/cipher-mode";
import PaddingMode from "../../src/crypto/padding-mode";
import DES from "../../src/crypto/des";
import TripleDES from "../../src/crypto/triple-des";
import RC2 from "../../src/crypto/rc2";
import type { CryptoTransform } from "../../src/crypto/transform";

function toHex(bytes: Uint8Array): string {
    return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

function fromHex(hex: string): Uint8Array {
    const clean = hex.replace(/\s+/g, "");
    const out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(2 * i, 2 * i + 2), 16);
    return out;
}

function utf8(text: string): Uint8Array {
    return new TextEncoder().encode(text);
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
    let total = 0;
    for (const chunk of chunks) total += chunk.length;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.length;
    }
    return out;
}

function flipByte(bytes: Uint8Array, index: number = 0): Uint8Array {
    const copy = bytes.slice();
    copy[index] ^= 0x01;
    return copy;
}

function runTransformBlock(transform: CryptoTransform, input: Uint8Array): Uint8Array {
    const result = transform.transformBlock(input);
    if (result instanceof Promise) throw new Error("测试期望同步转换器。");
    return result;
}

function runFinalBlock(transform: CryptoTransform, input: Uint8Array): Uint8Array {
    if (typeof transform.transformFinalBlock !== "function") throw new Error("转换器缺少 transformFinalBlock。");
    const result = transform.transformFinalBlock(input);
    if (result instanceof Promise) throw new Error("测试期望同步转换器。");
    return result;
}

describe("哈希算法（MD5 / SHA-1 / SHA-256 / SHA-384 / SHA-512）", () => {
    it("应该匹配标准测试向量", () => {
        expect(toHex(new MD5().computeHash(new Uint8Array(0)))).toBe("d41d8cd98f00b204e9800998ecf8427e");
        expect(toHex(new MD5().computeHash(utf8("abc")))).toBe("900150983cd24fb0d6963f7d28e17f72");
        expect(toHex(new MD5().computeHash(utf8("message digest")))).toBe("f96b697d7cb7938d525a2f31aaf161d0");
        expect(toHex(new MD5().computeHash(utf8("abcdefghijklmnopqrstuvwxyz")))).toBe("c3fcd3d76192e4007dfb496cca67e13b");

        expect(toHex(new SHA1().computeHash(new Uint8Array(0)))).toBe("da39a3ee5e6b4b0d3255bfef95601890afd80709");
        expect(toHex(new SHA1().computeHash(utf8("abc")))).toBe("a9993e364706816aba3e25717850c26c9cd0d89d");
        expect(toHex(new SHA1().computeHash(utf8("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"))))
            .toBe("84983e441c3bd26ebaae4aa1f95129e5e54670f1");
        expect(toHex(new SHA1().computeHash(utf8("a".repeat(1_000_000))))).toBe("34aa973cd4c4daa4f61eeb2bdbad27316534016f");

        expect(toHex(new SHA256().computeHash(new Uint8Array(0)))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
        expect(toHex(new SHA256().computeHash(utf8("abc")))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        expect(toHex(new SHA256().computeHash(utf8("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"))))
            .toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");

        expect(toHex(new SHA384().computeHash(new Uint8Array(0))))
            .toBe("38b060a751ac96384cd9327eb1b1e36a21fdb71114be07434c0cc7bf63f6e1da274edebfe76f65fbd51ad2f14898b95b");
        expect(toHex(new SHA384().computeHash(utf8("abc"))))
            .toBe("cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7");
        expect(toHex(new SHA384().computeHash(utf8("abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu"))))
            .toBe("09330c33f71147e83d192fc782cd1b4753111b173b3b05d22fa08086e3b0f712fcc7c71a557e2db966c3e9fa91746039");

        expect(toHex(new SHA512().computeHash(new Uint8Array(0))))
            .toBe("cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e");
        expect(toHex(new SHA512().computeHash(utf8("abc"))))
            .toBe("ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f");
        expect(toHex(new SHA512().computeHash(utf8("abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu"))))
            .toBe("8e959b75dae313da8cf4f72814fc143f8f7779c6eb9f7fa17299aeadb6889018501d289e4900f7e4331b99dec4b5433ac7d329eeb6dd26545e96e55b874be909");

        expect(new MD5().hashSize).toBe(128);
        expect(new SHA1().hashSize).toBe(160);
        expect(new SHA256().hashSize).toBe(256);
        expect(new SHA384().hashSize).toBe(384);
        expect(new SHA512().hashSize).toBe(512);
        expect(new MD5().blockSize).toBe(64);
        expect(new SHA512().blockSize).toBe(128);
    });

    it("应该支持增量 append/update、digest 自动重置和任意分块", () => {
        const cases = [
            [MD5, "03dd8807a93175fb062dfb55dc7d359c"],
            [SHA1, "a49b2446a02c645bf419f995b67091253a04a259"],
            [SHA256, "cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1"],
            [SHA384, "09330c33f71147e83d192fc782cd1b4753111b173b3b05d22fa08086e3b0f712fcc7c71a557e2db966c3e9fa91746039"],
            [SHA512, "8e959b75dae313da8cf4f72814fc143f8f7779c6eb9f7fa17299aeadb6889018501d289e4900f7e4331b99dec4b5433ac7d329eeb6dd26545e96e55b874be909"]
        ] as const;
        const reference = utf8("abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu");

        for (const [HashClass, expected] of cases) {
            const hash = new HashClass();
            expect(toHex(hash.append(reference.subarray(0, 17)).update(reference.subarray(17, 65)).append(reference.subarray(65)).digest())).toBe(expected);
            // digest() 已重置，下一轮从空状态开始
            expect(hash.append(utf8("a")).update(utf8("bc")).digest()).toEqual(new HashClass().computeHash(utf8("abc")));
            expect(toHex(hash.computeHash(utf8("abc")))).toBe(toHex(new HashClass().computeHash(utf8("abc"))));
            expect(toHex(hash.digest())).toBe(toHex(new HashClass().computeHash(new Uint8Array(0))));

            for (const length of [0, 1, 55, 56, 57, 63, 64, 65, 111, 112, 113, 127, 128, 129, 257, 513]) {
                const data = new Uint8Array(length);
                for (let i = 0; i < length; i++) data[i] = (i * 31 + 7) & 0xff;
                const oneShot = new HashClass().computeHash(data);
                const incremental = new HashClass();
                const parts = [0, Math.min(1, length), Math.min(13, length), Math.floor(length / 2), length - 1, length];
                let previous = 0;
                for (const cut of parts) {
                    if (cut > previous) {
                        incremental.append(data.subarray(previous, cut));
                        previous = cut;
                    }
                }
                expect(toHex(incremental.digest())).toBe(toHex(oneShot));
            }
        }
    });
});

describe("HMAC（MD5 / SHA-1 / SHA-256 / SHA-384 / SHA-512）", () => {
    it("应该匹配 RFC 2202 / RFC 4231 测试向量", () => {
        const hiThere = utf8("Hi There");
        expect(toHex(new HMACMD5(new Uint8Array(16).fill(0x0b)).computeHash(hiThere))).toBe("9294727a3638bb1c13f48ef8158bfc9d");
        expect(toHex(new HMACSHA1(new Uint8Array(20).fill(0x0b)).computeHash(hiThere))).toBe("b617318655057264e28bc0b6fb378c8ef146be00");
        expect(toHex(new HMACSHA256(new Uint8Array(20).fill(0x0b)).computeHash(hiThere))).toBe("b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7");
        expect(toHex(new HMACSHA384(new Uint8Array(20).fill(0x0b)).computeHash(hiThere))).toBe("afd03944d84895626b0825f4ab46907f15f9dadbe4101ec682aa034c7cebc59cfaea9ea9076ede7f4af152e8b2fa9cb6");
        expect(toHex(new HMACSHA512(new Uint8Array(20).fill(0x0b)).computeHash(hiThere))).toBe("87aa7cdea5ef619d4ff0b4241a1d6cb02379f4e2ce4ec2787ad0b30545e17cdedaa833b7d6b8a702038b274eaea3f4e4be9d914eeb61f1702e696c203a126854");

        const fox = utf8("The quick brown fox jumps over the lazy dog");
        expect(toHex(new HMACMD5(utf8("key")).computeHash(fox))).toBe("80070713463e7749b90c2dc24911e275");
        expect(toHex(new HMACSHA1(utf8("key")).computeHash(fox))).toBe("de7c9b85b8b78aa6bc8a7a36f70a90701c9db4d9");

        const key = utf8("Jefe");
        const message = utf8("what do ya want for nothing?");
        expect(toHex(new HMACSHA256(key).computeHash(message))).toBe("5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
        expect(toHex(new HMACSHA384(key).computeHash(message))).toBe("af45d2e376484031617f78d2b58a6b1b9c7ef464f5a01b47e42ec3736322445e8e2240ca5e69e2c78b3239ecfab21649");
        expect(toHex(new HMACSHA512(key).computeHash(message))).toBe("164b7a7bfcf819e2e395fbe73b56e0a387bd64222e831fd610270cd7ea2505549758bf75c05a994a6d034f65f8f0e6fdcaeab1a34d4a6b4b636e070a38bce737");
    });

    it("应该支持增量计算、超长密钥和 key 更新", () => {
        const longKey = new Uint8Array(131).fill(0xaa);
        const data = new Uint8Array(256);
        for (let i = 0; i < data.length; i++) data[i] = i;

        for (const HmacClass of [HMACMD5, HMACSHA1, HMACSHA256, HMACSHA384, HMACSHA512]) {
            const direct = new HmacClass(longKey).computeHash(data);
            const incremental = new HmacClass(longKey);
            incremental.append(data.subarray(0, 63)).update(data.subarray(63, 200)).append(data.subarray(200));
            expect(toHex(incremental.digest())).toBe(toHex(direct));
            // digest() 自动重置后可重新计算空消息
            expect(toHex(incremental.digest())).toBe(toHex(new HmacClass(longKey).computeHash(new Uint8Array(0))));

            const otherKey = new Uint8Array([1, 2, 3, 4, 5]);
            incremental.key = otherKey;
            expect(toHex(incremental.key)).toBe("0102030405");
            expect(toHex(incremental.computeHash(data))).toBe(toHex(new HmacClass(otherKey).computeHash(data)));
        }
    });
});

describe("PBKDF2 / Rfc2898DeriveBytes", () => {
    it("应该匹配 RFC 6070 和常见哈希向量", () => {
        const password = utf8("password");
        const salt = utf8("salt");
        expect(toHex(pbkdf2(password, salt, 1, 20, "SHA1"))).toBe("0c60c80f961f0e71f3a9b524af6012062fe037a6");
        expect(toHex(pbkdf2(password, salt, 2, 20, "SHA1"))).toBe("ea6c014dc72d6f8ccd1ed92ace1d41f0d8de8957");
        expect(toHex(pbkdf2(password, salt, 4096, 20, "SHA1"))).toBe("4b007901b765489abead49d926f721d065a429c1");
        expect(toHex(pbkdf2("passwordPASSWORDpassword", "saltSALTsaltSALTsaltSALTsaltSALTsalt", 4096, 40, "SHA1")))
            .toBe("3d2eec4fe41c849b80c8d83662c0e44a8b291a964cf2f07038b6b89a48612c5a25284e6605e12329");
        expect(toHex(pbkdf2(utf8("pass\0word"), utf8("sa\0lt"), 4096, 16, "SHA1"))).toBe("56fa6aa75548099dcc37d7f03425e0c3");

        expect(toHex(pbkdf2(password, salt, 1, 32, "SHA-256"))).toBe("120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b");
        expect(toHex(pbkdf2(password, salt, 2, 32, "SHA256"))).toBe("ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43");
        expect(toHex(pbkdf2(password, salt, 1, 48, "SHA384"))).toBe("c0e14f06e49e32d73f9f52ddf1d0c5c7191609233631dadd76a567db42b78676b38fc800cc53ddb642f5c74442e62be4");
        expect(toHex(pbkdf2(password, salt, 1, 64, "SHA512"))).toBe("867f70cf1ade02cff3752599a3a53dc4af34c7a669815ae5d513554e1c8cf252c02d470a285a0501bad999bfe943c08f050235d7d68b1da55e63f73b60a57fce");
        expect(toHex(pbkdf2(password, salt, 1, 32, "MD5"))).toBe("f31afb6d931392daa5e3130f47f9a9b6e8e72029d8350b9fb27a9e0e00b9d991");
    });

    it("应该支持字符串/类/实例参数、连续 getBytes 与 reset", () => {
        const expected = "ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43";
        const direct = new Rfc2898DeriveBytes(utf8("password"), utf8("salt"), 2, "hmac-sha-256");
        expect(direct.iterations).toBe(2);
        expect(direct.hashAlgorithm).toBe("SHA256");
        expect(toHex(direct.salt)).toBe("73616c74");
        expect(toHex(direct.getBytes(0))).toBe("");
        const streamed = concatBytes(direct.getBytes(7), direct.getBytes(1), direct.getBytes(24));
        expect(toHex(streamed)).toBe(expected);
        direct.reset();
        expect(toHex(direct.getBytes(32))).toBe(expected);

        expect(toHex(new Rfc2898DeriveBytes("password", "salt", 2, SHA256).getBytes(32))).toBe(expected);
        expect(toHex(new Rfc2898DeriveBytes(utf8("password"), utf8("salt"), 2, new SHA256()).getBytes(32))).toBe(expected);
        expect(toHex(new Rfc2898DeriveBytes(utf8("password"), utf8("salt"), 2, HMACSHA256).getBytes(32))).toBe(expected);
        expect(toHex(pbkdf2("pässwörd🔑", "sält🧂", 3, 32, "SHA256"))).toBe("8723b79271eee4f1cf9b29c605fe3de7772ba2f07c6dc29226f4964aea256b1e");

        expect(() => new Rfc2898DeriveBytes("p", "s", 0)).toThrow();
        expect(() => new Rfc2898DeriveBytes("p", "s", 1, "SHA-3")).toThrow();
        expect(() => new Rfc2898DeriveBytes("p", "s", 1).getBytes(-1)).toThrow();
    });
});

describe("AES 块辅助导出与 AES-GCM", () => {
    it("AES 块辅助函数应该匹配 FIPS-197 向量", () => {
        const key = fromHex("000102030405060708090a0b0c0d0e0f");
        const plain = fromHex("00112233445566778899aabbccddeeff");
        const schedule = createAesKeySchedule(key);
        const encrypted = encryptAesBlock(plain, schedule);
        expect(toHex(encrypted)).toBe("69c4e0d86a7b0430d8cdb78070b4c55a");
        expect(toHex(decryptAesBlock(encrypted, schedule))).toBe("00112233445566778899aabbccddeeff");
        expect(toHex(encryptAesBlock(plain, key))).toBe("69c4e0d86a7b0430d8cdb78070b4c55a");
        expect(toHex(plain)).toBe("00112233445566778899aabbccddeeff");
        expect(() => createAesKeySchedule(new Uint8Array(15))).toThrow();
    });

    it("AES-GCM 应该匹配 NIST SP 800-38D 测试向量（含 AAD 与非 96 位 IV）", () => {
        const vectors = [
            {
                key: "00000000000000000000000000000000", nonce: "000000000000000000000000", plain: "", aad: "",
                cipher: "", tag: "58e2fccefa7e3061367f1d57a4e7455a"
            },
            {
                key: "00000000000000000000000000000000", nonce: "000000000000000000000000",
                plain: "00000000000000000000000000000000", aad: "",
                cipher: "0388dace60b6a392f328c2b971b2fe78", tag: "ab6e47d42cec13bdf53a67b21257bddf"
            },
            {
                key: "feffe9928665731c6d6a8f9467308308", nonce: "cafebabefacedbaddecaf888",
                plain: "d9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a721c3c0c95956809532fcf0e2449a6b525b16aedf5aa0de657ba637b39",
                aad: "feedfacedeadbeeffeedfacedeadbeefabaddad2",
                cipher: "42831ec2217774244b7221b784d0d49ce3aa212f2c02a4e035c17e2329aca12e21d514b25466931c7d8f6a5aac84aa051ba30b396a0aac973d58e091",
                tag: "5bc94fbc3221a5db94fae95ae7121a47"
            },
            {
                key: "feffe9928665731c6d6a8f9467308308", nonce: "cafebabefacedbad",
                plain: "d9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a721c3c0c95956809532fcf0e2449a6b525b16aedf5aa0de657ba637b39",
                aad: "feedfacedeadbeeffeedfacedeadbeefabaddad2",
                cipher: "61353b4c2806934a777ff51fa22a4755699b2a714fcdc6f83766e5f97b6c742373806900e49f24b22b097544d4896b424989b5e1ebac0f07c23f4598",
                tag: "3612d2e79e3b0785561be14aaca2fccb"
            }
        ];
        for (const vector of vectors) {
            const key = fromHex(vector.key);
            const nonce = fromHex(vector.nonce);
            const plain = fromHex(vector.plain);
            const aad = fromHex(vector.aad);
            const encrypted = AesGcm.encrypt(key, nonce, plain, aad);
            expect(toHex(encrypted.ciphertext)).toBe(vector.cipher);
            expect(toHex(encrypted.tag)).toBe(vector.tag);
            expect(toHex(AesGcm.decrypt(key, nonce, encrypted.ciphertext, encrypted.tag, aad))).toBe(toHex(plain));
        }
    });

    it("AES-GCM 应该支持便捷/绑定密钥/.NET 风格调用并校验标签", () => {
        const key = fromHex("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f");
        const nonce = fromHex("101112131415161718191a1b");
        const plain = utf8("AES-GCM API 兼容性测试");
        const aad = utf8("associated-data");

        const staticResult = AesGcm.encrypt(key, nonce, plain, aad);
        const keyless = new AesGcm();
        const keylessResult = keyless.encrypt(key, nonce, plain, aad);
        expect(toHex(keylessResult.ciphertext)).toBe(toHex(staticResult.ciphertext));
        expect(toHex(keylessResult.tag)).toBe(toHex(staticResult.tag));
        expect(toHex(keyless.decrypt(key, nonce, keylessResult.ciphertext, keylessResult.tag, aad))).toBe(toHex(plain));

        const bound = new AesGcm(key);
        const convenience = bound.encrypt(nonce, plain);
        expect(toHex(convenience.ciphertext)).toBe(toHex(AesGcm.encrypt(key, nonce, plain).ciphertext));
        expect(toHex(bound.decrypt(nonce, convenience.ciphertext, convenience.tag))).toBe(toHex(plain));

        const withAad = bound.encrypt(nonce, plain, aad);
        expect(toHex(withAad.tag)).toBe(toHex(staticResult.tag));
        expect(toHex(bound.decrypt(nonce, withAad.ciphertext, withAad.tag, aad))).toBe(toHex(plain));

        const cipherOut = new Uint8Array(plain.length);
        const tagOut = new Uint8Array(16);
        bound.encrypt(nonce, plain, cipherOut, tagOut);
        expect(toHex(cipherOut)).toBe(toHex(AesGcm.encrypt(key, nonce, plain).ciphertext));
        expect(toHex(tagOut)).toBe(toHex(AesGcm.encrypt(key, nonce, plain).tag));
        const plainOut = new Uint8Array(plain.length);
        bound.decrypt(nonce, cipherOut, tagOut, plainOut);
        expect(toHex(plainOut)).toBe(toHex(plain));

        const plainOutAad = new Uint8Array(plain.length);
        bound.decrypt(nonce, withAad.ciphertext, withAad.tag, plainOutAad, aad);
        expect(toHex(plainOutAad)).toBe(toHex(plain));

        expect(() => AesGcm.decrypt(key, nonce, withAad.ciphertext, flipByte(withAad.tag), aad)).toThrow();
        expect(() => AesGcm.decrypt(key, nonce, flipByte(withAad.ciphertext), withAad.tag, aad)).toThrow();
        expect(() => AesGcm.decrypt(key, nonce, withAad.ciphertext, withAad.tag, flipByte(aad))).toThrow();

        const output = new Uint8Array(plain.length).fill(0xaa);
        expect(() => bound.decrypt(nonce, convenience.ciphertext, flipByte(convenience.tag), output)).toThrow();
        expect(toHex(output)).toBe(toHex(new Uint8Array(plain.length).fill(0xaa)));

        const shortTag = AesGcm.encrypt(key, nonce, plain, aad, 12);
        expect(shortTag.tag.length).toBe(12);
        expect(toHex(AesGcm.decrypt(key, nonce, shortTag.ciphertext, shortTag.tag, aad))).toBe(toHex(plain));
        expect(() => AesGcm.decrypt(key, nonce, shortTag.ciphertext, flipByte(shortTag.tag), aad)).toThrow();
        expect(() => AesGcm.encrypt(key.slice(0, 15), nonce, plain)).toThrow();
        expect(() => AesGcm.encrypt(key, new Uint8Array(0), plain)).toThrow();
    });
});

describe("AES-CCM 认证加密", () => {
    it("应该匹配 RFC 3610 测试向量（8/10 字节标签）", () => {
        const vectors = [
            {
                key: "c0c1c2c3c4c5c6c7c8c9cacbcccdcecf", nonce: "00000003020100a0a1a2a3a4a5",
                aad: "0001020304050607", plain: "08090a0b0c0d0e0f101112131415161718191a1b1c1d1e", tagLength: 8,
                cipher: "588c979a61c663d2f066d0c2c0f989806d5f6b61dac384", tag: "17e8d12cfdf926e0"
            },
            {
                key: "c0c1c2c3c4c5c6c7c8c9cacbcccdcecf", nonce: "00000004030201a0a1a2a3a4a5",
                aad: "0001020304050607", plain: "08090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f", tagLength: 8,
                cipher: "72c91a36e135f8cf291ca894085c87e3cc15c439c9e43a3b", tag: "a091d56e10400916"
            },
            {
                key: "c0c1c2c3c4c5c6c7c8c9cacbcccdcecf", nonce: "0000000b0a0908a0a1a2a3a4a5",
                aad: "0001020304050607", plain: "08090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20", tagLength: 10,
                cipher: "82531a60cc24945a4b8279181ab5c84df21ce7f9b73f42e197", tag: "ea9c07e56b5eb17e5f4e"
            },
            {
                key: "c0c1c2c3c4c5c6c7c8c9cacbcccdcecf", nonce: "0000000c0b0a09a0a1a2a3a4a5",
                aad: "000102030405060708090a0b", plain: "0c0d0e0f101112131415161718191a1b1c1d1e", tagLength: 10,
                cipher: "07342594157785152b074098330abb141b947b", tag: "566aa9406b4d999988dd"
            }
        ];
        for (const vector of vectors) {
            const key = fromHex(vector.key);
            const nonce = fromHex(vector.nonce);
            const plain = fromHex(vector.plain);
            const aad = fromHex(vector.aad);
            const encrypted = AesCcm.encrypt(key, nonce, plain, aad, vector.tagLength);
            expect(toHex(encrypted.ciphertext)).toBe(vector.cipher);
            expect(toHex(encrypted.tag)).toBe(vector.tag);
            expect(toHex(AesCcm.decrypt(key, nonce, encrypted.ciphertext, encrypted.tag, aad))).toBe(toHex(plain));
        }
    });

    it("应该支持 7-13 字节 nonce、全部合法标签长度及篡改校验", () => {
        const key = fromHex("101112131415161718191a1b1c1d1e1f");
        const aad = utf8("ccm-header");
        for (let nonceLength = 7; nonceLength <= 13; nonceLength++) {
            const nonce = new Uint8Array(nonceLength);
            for (let i = 0; i < nonceLength; i++) nonce[i] = 0x20 + nonceLength * 3 + i;
            for (const tagLength of [4, 6, 8, 10, 12, 14, 16]) {
                const plain = new Uint8Array(nonceLength + 5);
                for (let i = 0; i < plain.length; i++) plain[i] = (i * 19 + nonceLength) & 0xff;
                const encrypted = AesCcm.encrypt(key, nonce, plain, aad, tagLength);
                expect(encrypted.ciphertext.length).toBe(plain.length);
                expect(encrypted.tag.length).toBe(tagLength);
                expect(toHex(AesCcm.decrypt(key, nonce, encrypted.ciphertext, encrypted.tag, aad))).toBe(toHex(plain));
            }
        }

        const nonce = fromHex("000102030405060708090a0b");
        const plain = utf8("AES-CCM API");
        const staticResult = AesCcm.encrypt(key, nonce, plain, aad, 8);
        const keyless = new AesCcm();
        expect(toHex(keyless.encrypt(key, nonce, plain, aad, 8).tag)).toBe(toHex(staticResult.tag));
        expect(toHex(keyless.decrypt(key, nonce, staticResult.ciphertext, staticResult.tag, aad))).toBe(toHex(plain));

        const bound = new AesCcm(key);
        const convenience = bound.encrypt(nonce, plain, aad, 8);
        expect(toHex(convenience.ciphertext)).toBe(toHex(staticResult.ciphertext));
        expect(toHex(convenience.tag)).toBe(toHex(staticResult.tag));
        expect(toHex(bound.decrypt(nonce, convenience.ciphertext, convenience.tag, aad))).toBe(toHex(plain));

        const cipherOut = new Uint8Array(plain.length);
        const tagOut = new Uint8Array(8);
        bound.encrypt(nonce, plain, cipherOut, tagOut, aad);
        expect(toHex(cipherOut)).toBe(toHex(staticResult.ciphertext));
        expect(toHex(tagOut)).toBe(toHex(staticResult.tag));
        const plainOut = new Uint8Array(plain.length);
        bound.decrypt(nonce, cipherOut, tagOut, plainOut, aad);
        expect(toHex(plainOut)).toBe(toHex(plain));

        expect(() => AesCcm.decrypt(key, nonce, staticResult.ciphertext, flipByte(staticResult.tag), aad)).toThrow();
        expect(() => AesCcm.decrypt(key, nonce, flipByte(staticResult.ciphertext), staticResult.tag, aad)).toThrow();
        expect(() => AesCcm.decrypt(key, nonce, staticResult.ciphertext, staticResult.tag, flipByte(aad))).toThrow();

        const output = new Uint8Array(plain.length).fill(0x55);
        expect(() => bound.decrypt(nonce, staticResult.ciphertext, flipByte(staticResult.tag), output, aad)).toThrow();
        expect(toHex(output)).toBe(toHex(new Uint8Array(plain.length).fill(0x55)));

        expect(() => AesCcm.encrypt(key, nonce, plain, aad, 5)).toThrow();
        expect(() => AesCcm.encrypt(key, nonce, plain, aad, 0)).toThrow();
        expect(() => AesCcm.encrypt(key, new Uint8Array(6), plain)).toThrow();
        expect(() => AesCcm.encrypt(key, new Uint8Array(14), plain)).toThrow();
    });
});

describe("ChaCha20-Poly1305（RFC 8439）", () => {
    it("ChaCha20 块函数、Poly1305 与 AEAD 应该匹配 RFC 8439 向量", () => {
        const key = Uint8Array.from({ length: 32 }, (_, i) => i);
        const block = chacha20Block(key, 1, fromHex("000000090000004a00000000"));
        expect(toHex(block)).toBe("10f1e7e4d13b5915500fdd1fa32071c4c7d1f4c733c068030422aa9ac3d46c4ed2826446079faa0914c2d705d98b02a2b5129cd1de164eb9cbd083e8a2503c4e");

        const polyKey = fromHex("85d6be7857556d337f4452fe42d506a80103808afb0db2fd4abff6af4149f51b");
        expect(toHex(poly1305(utf8("Cryptographic Forum Research Group"), polyKey))).toBe("a8061dc1305136c6c22b8baf0c0127a9");

        const aeadKey = fromHex("808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f");
        const nonce = fromHex("070000004041424344454647");
        const aad = fromHex("50515253c0c1c2c3c4c5c6c7");
        const plain = utf8("Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.");
        const expectedCipher = "d31a8d34648e60db7b86afbc53ef7ec2a4aded51296e08fea9e2b5a736ee62d63dbea45e8ca9671282fafb69da92728b1a71de0a9e060b2905d6a5b67ecd3b3692ddbd7f2d778b8c9803aee328091b58fab324e4fad675945585808b4831d7bc3ff4def08e4b7a9de576d26586cec64b6116";
        const expectedTag = "1ae10b594f09e26a7e902ecbd0600691";
        const encrypted = ChaCha20Poly1305.encrypt(aeadKey, nonce, plain, aad);
        expect(toHex(encrypted.ciphertext)).toBe(expectedCipher);
        expect(toHex(encrypted.tag)).toBe(expectedTag);
        expect(toHex(ChaCha20Poly1305.decrypt(aeadKey, nonce, encrypted.ciphertext, encrypted.tag, aad))).toBe(toHex(plain));
    });

    it("应该支持便捷/绑定密钥/.NET 风格调用、AAD 与标签校验", () => {
        const key = fromHex("1c9240a5eb55d38af333888604f6b5f0473917c1402b80099dca5cbc207075c0");
        const nonce = fromHex("000000000102030405060708");
        const plain = utf8("ChaCha20-Poly1305 API 测试消息");
        const aad = fromHex("f33388860000000000004e91");

        const staticResult = ChaCha20Poly1305.encrypt(key, nonce, plain, aad);
        const keyless = new ChaCha20Poly1305();
        const keylessResult = keyless.encrypt(key, nonce, plain, aad);
        expect(toHex(keylessResult.ciphertext)).toBe(toHex(staticResult.ciphertext));
        expect(toHex(keylessResult.tag)).toBe(toHex(staticResult.tag));
        expect(toHex(keyless.decrypt(key, nonce, keylessResult.ciphertext, keylessResult.tag, aad))).toBe(toHex(plain));

        const bound = new ChaCha20Poly1305(key);
        const convenience = bound.encrypt(nonce, plain);
        expect(toHex(convenience.ciphertext)).toBe(toHex(ChaCha20Poly1305.encrypt(key, nonce, plain).ciphertext));
        expect(toHex(bound.decrypt(nonce, convenience.ciphertext, convenience.tag))).toBe(toHex(plain));

        const withAad = bound.encrypt(nonce, plain, aad);
        expect(toHex(withAad.tag)).toBe(toHex(staticResult.tag));
        expect(toHex(bound.decrypt(nonce, withAad.ciphertext, withAad.tag, aad))).toBe(toHex(plain));

        const cipherOut = new Uint8Array(plain.length);
        const tagOut = new Uint8Array(16);
        bound.encrypt(nonce, plain, cipherOut, tagOut);
        expect(toHex(cipherOut)).toBe(toHex(ChaCha20Poly1305.encrypt(key, nonce, plain).ciphertext));
        expect(toHex(tagOut)).toBe(toHex(ChaCha20Poly1305.encrypt(key, nonce, plain).tag));
        const plainOut = new Uint8Array(plain.length);
        bound.decrypt(nonce, cipherOut, tagOut, plainOut);
        expect(toHex(plainOut)).toBe(toHex(plain));

        const plainOutAad = new Uint8Array(plain.length);
        bound.decrypt(nonce, withAad.ciphertext, withAad.tag, plainOutAad, aad);
        expect(toHex(plainOutAad)).toBe(toHex(plain));

        expect(() => ChaCha20Poly1305.decrypt(key, nonce, withAad.ciphertext, flipByte(withAad.tag), aad)).toThrow();
        expect(() => ChaCha20Poly1305.decrypt(key, nonce, flipByte(withAad.ciphertext), withAad.tag, aad)).toThrow();
        expect(() => ChaCha20Poly1305.decrypt(key, nonce, withAad.ciphertext, withAad.tag, flipByte(aad))).toThrow();
        const output = new Uint8Array(plain.length).fill(0x77);
        expect(() => bound.decrypt(nonce, convenience.ciphertext, flipByte(convenience.tag), output)).toThrow();
        expect(toHex(output)).toBe(toHex(new Uint8Array(plain.length).fill(0x77)));

        expect(() => ChaCha20Poly1305.encrypt(key.slice(0, 31), nonce, plain)).toThrow();
        expect(() => ChaCha20Poly1305.encrypt(key, new Uint8Array(11), plain)).toThrow();
        expect(() => ChaCha20Poly1305.decrypt(key, nonce, withAad.ciphertext, new Uint8Array(15), aad)).toThrow();
    });
});

describe("CTS（Cipher Text Stealing，CBC-CS3）", () => {
    it("CipherMode.cts 和模式读写应该生效", () => {
        const aes = new Aes();
        aes.mode = CipherMode.cts;
        expect(aes.mode).toBe(CipherMode.cts);
        aes.mode = "cts";
        expect(aes.mode).toBe(CipherMode.cts);
        expect(CipherMode.cts !== CipherMode.ctr).toBe(true);
        expect(CipherMode.cts !== CipherMode.cbc).toBe(true);
    });

    it("AES-CTS 应该匹配 CBC-CS3 参考向量并支持任意长度往返", () => {
        const key = fromHex("000102030405060708090a0b0c0d0e0f");
        const iv = fromHex("101112131415161718191a1b1c1d1e1f");
        const makePlain = (length: number): Uint8Array => Uint8Array.from({ length }, (_, i) => (i * 3) & 0xff);
        const expected = [
            [16, "4394ceb47e3df6b2065615d5cbbeca2e"],
            [17, "cd48fb51e3b712c9cea6bbad6f79765743"],
            [31, "5ac838d109f9665cc06c5595f36a685e4394ceb47e3df6b2065615d5cbbeca"],
            [32, "4394ceb47e3df6b2065615d5cbbeca2ecf9005bd6e20989502d45803d03ec9da"],
            [33, "4394ceb47e3df6b2065615d5cbbeca2eaebb61ec5ea2380f0f491bcd4fbbcffacf"],
            [47, "4394ceb47e3df6b2065615d5cbbeca2e60b482d3f74a9c81e4d4c8adad51149acf9005bd6e20989502d45803d03ec9"],
            [48, "4394ceb47e3df6b2065615d5cbbeca2ecf9005bd6e20989502d45803d03ec9dab979cbce64de325669272d831ff795bc"],
            [49, "4394ceb47e3df6b2065615d5cbbeca2ecf9005bd6e20989502d45803d03ec9da9e865d25f0819e9f72ce8737361ed509b9"]
        ] as const;
        for (const [length, cipherHex] of expected) {
            const plain = makePlain(length);
            const aes = new Aes();
            aes.key = key;
            aes.iv = iv;
            aes.mode = CipherMode.cts;
            aes.padding = PaddingMode.none;
            const cipher = runFinalBlock(aes.createEncryptor(), plain);
            expect(cipher.length).toBe(length);
            expect(toHex(cipher)).toBe(cipherHex);
            expect(toHex(runFinalBlock(aes.createDecryptor(), cipher))).toBe(toHex(plain));
        }

        for (let length = 16; length <= 65; length++) {
            const plain = makePlain(length);
            const aes = new Aes();
            aes.key = key;
            aes.iv = iv;
            aes.mode = CipherMode.cts;
            const cipher = runFinalBlock(aes.createEncryptor(), plain);
            expect(cipher.length).toBe(length);
            expect(toHex(runFinalBlock(aes.createDecryptor(), cipher))).toBe(toHex(plain));

            // 分片 transformBlock + transformFinalBlock 与一次性结果一致
            const enc = aes.createEncryptor();
            const parts: Uint8Array[] = [];
            parts.push(runTransformBlock(enc, plain.subarray(0, 5)));
            parts.push(runTransformBlock(enc, plain.subarray(5, 19)));
            parts.push(runTransformBlock(enc, plain.subarray(19)));
            parts.push(runFinalBlock(enc, new Uint8Array(0)));
            expect(toHex(concatBytes(...parts))).toBe(toHex(cipher));
        }
    });

    it("CTS 应该忽略填充、支持 8 字节块算法并拒绝短于块的非空输入", () => {
        for (const padding of [PaddingMode.none, PaddingMode.pkcs7]) {
            const aes = new Aes();
            aes.key = fromHex("000102030405060708090a0b0c0d0e0f");
            aes.iv = fromHex("101112131415161718191a1b1c1d1e1f");
            aes.mode = CipherMode.cts;
            aes.padding = padding;
            const plain = fromHex("000306090c0f1215181b1e2124272a2d303336393c3f4245484b4e5154575a5d60");
            const expected = "4394ceb47e3df6b2065615d5cbbeca2eaebb61ec5ea2380f0f491bcd4fbbcffacf";
            expect(toHex(runFinalBlock(aes.createEncryptor(), plain))).toBe(expected);
            expect(toHex(runFinalBlock(aes.createDecryptor(), fromHex(expected)))).toBe(toHex(plain));
        }

        const eightByteAlgorithms: Array<[string, () => Aes | DES | TripleDES | RC2]> = [
            ["DES", () => {
                const algorithm = new DES();
                algorithm.key = Uint8Array.from({ length: 8 }, (_, i) => i * 13 + 1);
                return algorithm;
            }],
            ["TripleDES", () => {
                const algorithm = new TripleDES();
                algorithm.key = Uint8Array.from({ length: 24 }, (_, i) => i * 7 + 3);
                return algorithm;
            }],
            ["RC2", () => {
                const algorithm = new RC2();
                algorithm.key = Uint8Array.from({ length: 16 }, (_, i) => i * 5 + 9);
                return algorithm;
            }]
        ];
        for (const [, create] of eightByteAlgorithms) {
            for (let length = 8; length <= 45; length++) {
                const plain = Uint8Array.from({ length }, (_, i) => (i * 29 + 7) & 0xff);
                const algorithm = create();
                algorithm.iv = Uint8Array.from({ length: 8 }, (_, i) => i + 4);
                algorithm.mode = CipherMode.cts;
                algorithm.padding = PaddingMode.none;
                const cipher = runFinalBlock(algorithm.createEncryptor(), plain);
                expect(cipher.length).toBe(length);
                expect(toHex(runFinalBlock(algorithm.createDecryptor(), cipher))).toBe(toHex(plain));
            }
            const algorithm = create();
            algorithm.mode = "cts";
            expect(runFinalBlock(algorithm.createEncryptor(), new Uint8Array(0)).length).toBe(0);
            expect(runFinalBlock(algorithm.createDecryptor(), new Uint8Array(0)).length).toBe(0);
            expect(() => runFinalBlock(algorithm.createEncryptor(), new Uint8Array(algorithm.blockSize / 8 - 1))).toThrow();
            expect(() => runFinalBlock(algorithm.createDecryptor(), new Uint8Array(algorithm.blockSize / 8 - 1))).toThrow();
        }
    });
});
