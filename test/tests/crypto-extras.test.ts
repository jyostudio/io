import { describe, it, expect } from "../runner";
import {
    Aes,
    CipherMode,
    CryptoStream,
    CryptoStreamMode,
    HMACSHA256,
    MemoryStream,
    PaddingMode,
    SHA1,
    SHA256,
    SHA384,
    SymmetricAlgorithm,
    type HashAlgorithm
} from "../../src/index";
import {
    HMACMD5,
    SHA3_256,
    SHA3_384,
    SHA3_512,
    SHAKE128,
    SHAKE256
} from "../../src/crypto/hash";
import Rijndael from "../../src/crypto/rijndael";
import MACTripleDES from "../../src/crypto/mac-triple-des";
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

function pattern(length: number): Uint8Array {
    return Uint8Array.from({ length }, (_, i) => (i * 31 + 7) & 0xff);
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

function readAll(stream: { read(buffer: Uint8Array, offset: number, count: number): number }, chunkSize = 19): Uint8Array {
    const chunks: number[] = [];
    const buffer = new Uint8Array(chunkSize);
    while (true) {
        const n = stream.read(buffer, 0, buffer.length);
        if (n <= 0) break;
        for (let i = 0; i < n; i++) chunks.push(buffer[i]);
    }
    return new Uint8Array(chunks);
}

function writeThroughCryptoStream(transform: CryptoTransform, chunks: Uint8Array[]): Uint8Array {
    const target = new MemoryStream();
    const writer = new CryptoStream(target, transform, CryptoStreamMode.write, true);
    for (const chunk of chunks) {
        if (chunk.length > 0) writer.write(chunk, 0, chunk.length);
    }
    writer.flushFinalBlock();
    const result = Uint8Array.from(target.toArray());
    writer.close();
    return result;
}

// ---------------------------------------------------------------------------
// 1. HashAlgorithm / HMAC 作为 CryptoTransform
// ---------------------------------------------------------------------------

describe("HashAlgorithm / HMAC CryptoTransform 兼容", () => {
    it("transformBlock 应更新状态并返回输入副本，transformFinalBlock 重复调用语义应与自动重置兼容", () => {
        const hash = new SHA256();
        const input = utf8("abc");
        const copy = hash.transformBlock(input);
        expect(copy === input).toBe(false);
        expect(toHex(copy)).toBe("616263");
        // 修改返回副本和原始输入都不应影响已吸收的状态
        copy[0] = 0;
        input[0] = 0;
        expect(toHex(hash.transformFinalBlock(utf8("def")))).toBe(toHex(new SHA256().computeHash(utf8("abcdef"))));

        const emptyDigest = toHex(new SHA256().computeHash(new Uint8Array(0)));
        // digest() 已自动重置：连续最终块调用都是独立的新消息（空消息）
        expect(toHex(hash.transformFinalBlock(new Uint8Array(0)))).toBe(emptyDigest);
        expect(toHex(hash.transformFinalBlock(new Uint8Array(0)))).toBe(emptyDigest);
        expect(toHex(hash.transformFinalBlock(utf8("xyz")))).toBe(toHex(new SHA256().computeHash(utf8("xyz"))));

        // 未完成的 transformBlock 数据会被 computeHash 的初始 reset 丢弃，随后仍保持 reset 状态
        hash.transformBlock(utf8("pending"));
        expect(toHex(hash.computeHash(utf8("abc")))).toBe(toHex(new SHA256().computeHash(utf8("abc"))));
        expect(toHex(hash.digest())).toBe(emptyDigest);

        expect(() => hash.transformBlock("abc" as unknown as Uint8Array)).toThrow();
        expect(() => hash.transformFinalBlock(null as unknown as Uint8Array)).toThrow();
    });

    it("SHA-1 / SHA-256 / SHA-384 应可通过 CryptoStream 写模式输出数据与摘要", () => {
        const raw = utf8("CryptoStream hash payload ".repeat(37));
        const cases: Array<[new () => HashAlgorithm, string]> = [
            [SHA1, toHex(new SHA1().computeHash(raw))],
            [SHA256, toHex(new SHA256().computeHash(raw))],
            [SHA384, toHex(new SHA384().computeHash(raw))]
        ];
        for (const [HashClass, expected] of cases) {
            const hash = new HashClass();
            const target = new MemoryStream();
            const writer = new CryptoStream(target, hash, CryptoStreamMode.write, true);
            writer.write(raw, 0, 5);
            writer.write(raw, 5, 71);
            // transformBlock 返回输入副本，因此编码数据在最终块之前就已写入底层流
            expect(target.length).toBe(76);
            writer.write(raw, 76, raw.length - 76);
            writer.flushFinalBlock();
            const combined = Uint8Array.from(target.toArray());
            writer.close();

            expect(combined.length).toBe(raw.length + hash.hashSize / 8);
            expect(toHex(combined.subarray(0, raw.length))).toBe(toHex(raw));
            expect(toHex(combined.subarray(raw.length))).toBe(expected);
            // 写出摘要后哈希实例已自动重置
            expect(toHex(hash.digest())).toBe(toHex(new HashClass().computeHash(new Uint8Array(0))));
        }
    });

    it("HMAC 应可通过 CryptoStream 写模式计算正确 HMAC，并支持重复最终块", () => {
        const key = utf8("Jefe");
        const message = utf8("what do ya want for nothing?");
        const expected = "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843";
        const hmac = new HMACSHA256(key);
        const combined = writeThroughCryptoStream(hmac, [
            message.subarray(0, 4),
            message.subarray(4, 17),
            message.subarray(17)
        ]);
        expect(combined.length).toBe(message.length + 32);
        expect(toHex(combined.subarray(0, message.length))).toBe(toHex(message));
        expect(toHex(combined.subarray(message.length))).toBe(expected);

        const emptyMac = toHex(new HMACSHA256(key).computeHash(new Uint8Array(0)));
        expect(toHex(hmac.transformFinalBlock(new Uint8Array(0)))).toBe(emptyMac);
        expect(toHex(hmac.transformFinalBlock(new Uint8Array(0)))).toBe(emptyMac);

        // 通过 CryptoStream 使用 HMAC 基类（MD5）也应未破坏 transform 语义
        const hmacMd5 = new HMACMD5(utf8("key"));
        const direct = hmacMd5.computeHash(message);
        const streamed = writeThroughCryptoStream(new HMACMD5(utf8("key")), [message.subarray(0, 10), message.subarray(10)]);
        expect(toHex(streamed.subarray(message.length))).toBe(toHex(direct));
        expect(streamed.subarray(message.length).length).toBe(16);
    });

    it("SHA3 继承 HashAlgorithm 后也应可直接用于 CryptoStream", () => {
        const combined = writeThroughCryptoStream(new SHA3_256(), [utf8("a"), utf8("bc")]);
        expect(toHex(combined.subarray(0, 3))).toBe("616263");
        expect(toHex(combined.subarray(3))).toBe("3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532");
    });
});

// ---------------------------------------------------------------------------
// 2. SHA-3 / SHAKE
// ---------------------------------------------------------------------------

describe("SHA-3 / SHAKE（FIPS 202，纯 TS Keccak-f[1600]）", () => {
    it("SHA3-256 / SHA3-384 / SHA3-512 应匹配空消息、abc 和多块固定向量", () => {
        const long = pattern(300);
        const vectors: Array<{
            HashClass: new () => HashAlgorithm;
            rate: number;
            bits: number;
            empty: string;
            abc: string;
            long: string;
        }> = [
            {
                HashClass: SHA3_256, rate: 136, bits: 256,
                empty: "a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a",
                abc: "3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532",
                long: "8d57366bec794c029941c74012219bf5536d97caf6a71d0b262f203df96165a6"
            },
            {
                HashClass: SHA3_384, rate: 104, bits: 384,
                empty: "0c63a75b845e4f7d01107d852e4c2485c51a50aaaa94fc61995e71bbee983a2ac3713831264adb47fb6bd1e058d5f004",
                abc: "ec01498288516fc926459f58e2c6ad8df9b473cb0fc08c2596da7cf0e49be4b298d88cea927ac7f539f1edf228376d25",
                long: "530cd8b6a36238ecba21c4ea6a0b31ad094af68e19cbf0b0b50febe768753b633bcd1e716615d23e8cadbe1bc35524eb"
            },
            {
                HashClass: SHA3_512, rate: 72, bits: 512,
                empty: "a69f73cca23a9ac5c8b567dc185a756e97c982164fe25859e0d1dcc1475c80a615b2123af1f5f94c11e3e9402c3ac558f500199d95b6d3e301758586281dcd26",
                abc: "b751850b1a57168a5693cd924b6b096e08f621827444f70d884f5d0240d2712e10e116e9192af3c91a7ec57647e3934057340b4cf408d5a56592f8274eec53f0",
                long: "2a9a848b79960e78e2fdb11a4b8f1a222b094fb8fcb0a3f0732d6ce0de7056898d6dbbaaeb03731f7fd53b3dec4afd51b445a1e2a290b520ab78ef5628858fa0"
            }
        ];

        for (const v of vectors) {
            const fresh = new v.HashClass();
            expect(fresh.blockSize).toBe(v.rate);
            expect(fresh.hashSize).toBe(v.bits);

            expect(toHex(new v.HashClass().computeHash(new Uint8Array(0)))).toBe(v.empty);
            expect(toHex(new v.HashClass().computeHash(utf8("abc")))).toBe(v.abc);
            expect(toHex(new v.HashClass().computeHash(long))).toBe(v.long);

            // 任意分块跨越 rate 边界（包含两次吸收填充边界 72/104/136）
            const incremental = new v.HashClass();
            incremental.append(long.subarray(0, 13)).update(long.subarray(13, 137)).append(long.subarray(137));
            expect(toHex(incremental.digest())).toBe(v.long);
            // digest 自动重置，下一次 diget 为空消息摘要
            expect(toHex(incremental.digest())).toBe(v.empty);
            expect(toHex(incremental.append(utf8("abc")).digest())).toBe(v.abc);
        }
    });

    it("SHAKE128 / SHAKE256 应匹配 NIST 固定输出并支持连续 squeeze", () => {
        const long = pattern(300);
        const vectors: Array<{
            ShakeClass: new () => SHAKE128 | SHAKE256;
            rate: number;
            empty200: string;
            abc64: string;
            long100: string;
        }> = [
            {
                ShakeClass: SHAKE128, rate: 168,
                empty200: "7f9c2ba4e88f827d616045507605853ed73b8093f6efbc88eb1a6eacfa66ef263cb1eea988004b93103cfb0aeefd2a686e01fa4a58e8a3639ca8a1e3f9ae57e235b8cc873c23dc62b8d260169afa2f75ab916a58d974918835d25e6a435085b2badfd6dfaac359a5efbb7bcc4b59d538df9a04302e10c8bc1cbf1a0b3a5120ea17cda7cfad765f5623474d368ccca8af0007cd9f5e4c849f167a580b14aabdefaee7eef47cb0fca9767be1fda69419dfb927e9df07348b196691abaeb580b32def58538b8d23f877",
                abc64: "5881092dd818bf5cf8a3ddb793fbcba74097d5c526a6d35f97b83351940f2cc844c50af32acd3f2cdd066568706f509bc1bdde58295dae3f891a9a0fca578378",
                long100: "4ce3d6a19515198a14cebf5618ec3ea99410d7f48c8ef70406df0248699d5a9b5ccf25182c255013c2b0669e327206681276564d44e3e0a3c792d8ab9dbc95c08733c53545f212094deca807cdb2896cefb57ff1af437f04603a0524e220beef0696ae59"
            },
            {
                ShakeClass: SHAKE256, rate: 136,
                empty200: "46b9dd2b0ba88d13233b3feb743eeb243fcd52ea62b81b82b50c27646ed5762fd75dc4ddd8c0f200cb05019d67b592f6fc821c49479ab48640292eacb3b7c4be141e96616fb13957692cc7edd0b45ae3dc07223c8e92937bef84bc0eab862853349ec75546f58fb7c2775c38462c5010d846c185c15111e595522a6bcd16cf86f3d122109e3b1fdd943b6aec468a2d621a7c06c6a957c62b54dafc3be87567d677231395f6147293b68ceab7a9e0c58d864e8efde4e1b9a46cbe854713672f5caaae314ed9083dab",
                abc64: "483366601360a8771c6863080cc4114d8db44530f8f1e1ee4f94ea37e78b5739d5a15bef186a5386c75744c0527e1faa9f8726e462a12a4feb06bd8801e751e4",
                long100: "1faf633de62fbaf965398b8994bea7dc09cfc708445dbc3cce82735108e5f07d21b93942f6a4255a0bc4d9a3d31c418d2d6a98e6b9aeaafabe0b090eb9a53208fbc587b418f4151de22bb8ee8e9929facce937d6e9c98f968a0f45a836aaad282ba1b3f9"
            }
        ];

        for (const v of vectors) {
            const shake = new v.ShakeClass();
            expect(shake.rate).toBe(v.rate);
            expect(shake.blockSize).toBe(v.rate);
            expect(toHex(shake.computeHash(new Uint8Array(0), 200))).toBe(v.empty200);
            expect(shake.computeHash(new Uint8Array(0), 0).length).toBe(0);
            expect(toHex(shake.computeHash(utf8("abc"), 64))).toBe(v.abc64);
            expect(toHex(shake.computeHash(long, 100))).toBe(v.long100);

            // computeHash 结束后实例已重置，可直接用于增量吸收
            shake.append(utf8("abc"));
            expect(toHex(shake.squeeze(64))).toBe(v.abc64);

            // 多次 squeeze 从同一 XOF 流继续取字节；0 长度调用也会进入输出阶段
            const streamed = new v.ShakeClass();
            expect(streamed.append(new Uint8Array(0)).squeeze(0).length).toBe(0);
            const part1 = streamed.squeeze(150);
            const part2 = streamed.squeeze(50);
            expect(toHex(concatBytes(part1, part2))).toBe(v.empty200);
            expect(() => streamed.append(utf8("x"))).toThrow();
            streamed.reset();
            expect(toHex(streamed.update(utf8("abc")).squeeze(64))).toBe(v.abc64);

            // 任意分块吸收 + 分次输出
            const incremental = new v.ShakeClass();
            incremental.append(long.subarray(0, 100)).update(long.subarray(100));
            const out = concatBytes(incremental.squeeze(17), incremental.squeeze(33), incremental.squeeze(50));
            expect(toHex(out)).toBe(v.long100);
        }
    });

    it("SHAKE 参数校验失败后仍应保持可重置使用", () => {
        const shake = new SHAKE128();
        expect(() => shake.squeeze(-1)).toThrow();
        expect(() => shake.squeeze(1.5)).toThrow();
        expect(() => shake.computeHash(utf8("abc"), -3)).toThrow();
        expect(() => shake.computeHash("abc" as unknown as Uint8Array, 32)).toThrow();
        expect(toHex(shake.computeHash(utf8("abc"), 64))).toBe("5881092dd818bf5cf8a3ddb793fbcba74097d5c526a6d35f97b83351940f2cc844c50af32acd3f2cdd066568706f509bc1bdde58295dae3f891a9a0fca578378");
    });
});

// ---------------------------------------------------------------------------
// 3. Rijndael 128/192/256 块
// ---------------------------------------------------------------------------

function runRijndael(
    blockBits: number,
    keyBits: number,
    mode: CipherMode | string,
    padding: PaddingMode | string,
    raw: Uint8Array
): { cipher: Uint8Array; restored: Uint8Array } {
    const algorithm = new Rijndael();
    algorithm.blockSize = blockBits;
    algorithm.keySize = keyBits;
    algorithm.key = Uint8Array.from({ length: keyBits / 8 }, (_, i) => (i * 7 + blockBits / 32 + keyBits / 64) & 0xff);
    algorithm.iv = Uint8Array.from({ length: blockBits / 8 }, (_, i) => (i * 11 + 3) & 0xff);
    algorithm.mode = mode;
    algorithm.padding = padding;

    const target = new MemoryStream();
    const writer = new CryptoStream(target, algorithm.createEncryptor(), CryptoStreamMode.write, true);
    const cut1 = Math.min(37, raw.length);
    const cut2 = Math.min(113, raw.length);
    if (cut1 > 0) writer.write(raw, 0, cut1);
    if (cut2 > cut1) writer.write(raw, cut1, cut2 - cut1);
    if (raw.length > cut2) writer.write(raw, cut2, raw.length - cut2);
    writer.flushFinalBlock();
    const cipher = Uint8Array.from(target.toArray());
    writer.close();

    const reader = new CryptoStream(new MemoryStream(cipher), algorithm.createDecryptor(), CryptoStreamMode.read, true);
    const restored = readAll(reader);
    reader.close();
    return { cipher, restored };
}

describe("Rijndael 128/192/256 位块（通用 Nb=4/6/8）", () => {
    it("默认参数、blockSize/keySize/iv 校验与属性长度应正确", () => {
        const rijndael = new Rijndael();
        expect(rijndael instanceof SymmetricAlgorithm).toBe(true);
        expect(rijndael instanceof Aes).toBe(false);
        expect(rijndael.blockSize).toBe(128);
        expect(rijndael.keySize).toBe(256);
        expect(rijndael.iv.length).toBe(16);
        expect(rijndael.key.length).toBe(32);

        rijndael.blockSize = 192;
        expect(rijndael.blockSize).toBe(192);
        expect(rijndael.iv.length).toBe(24);
        rijndael.keySize = 128;
        expect(rijndael.keySize).toBe(128);
        expect(rijndael.key.length).toBe(16);
        const iv = new Uint8Array(24).fill(0x5a);
        rijndael.iv = iv;
        iv[0] = 0;
        expect(toHex(rijndael.iv)).toBe("5a".repeat(24));

        rijndael.blockSize = 256;
        expect(rijndael.iv.length).toBe(32);
        expect(() => { rijndael.iv = new Uint8Array(16); }).toThrow();
        rijndael.iv = new Uint8Array(32).fill(1);
        expect(rijndael.iv.length).toBe(32);
        rijndael.generateIV();
        expect(rijndael.iv.length).toBe(32);

        for (const bad of [64, 160, 224, 512, 0, -128]) {
            expect(() => { rijndael.blockSize = bad; }).toThrow();
            expect(() => { rijndael.keySize = bad; }).toThrow();
        }
        for (const badLength of [0, 8, 15, 20, 31, 33]) {
            expect(() => { rijndael.key = new Uint8Array(badLength); }).toThrow();
        }
        const cipher = rijndael.createCipher(true);
        expect(() => cipher(new Uint8Array(16))).toThrow();
        expect(() => cipher(new Uint8Array(24))).toThrow();
        expect(cipher(new Uint8Array(32)).length).toBe(32);
    });

    it("官方 Rijndael 参考向量：9 种块/密钥组合、迭代向量及非零 256/256 向量", () => {
        // 说明：128 位块与 AES 等价，可用 Node crypto 的 aes-128/192/256-ecb 对照；
        // 192/256 位块不是 AES，Node 的 aes-256-ecb 不能验证，以下宽块向量取自
        // Daemen & Rijmen《The Design of Rijndael》附录/官方参考实现 testvec.txt。
        const zeroVectors: Array<[number, number, string, string?]> = [
            [128, 128, "66e94bd4ef8a2c3b884cfa59ca342b2e"],
            [192, 128, "a92732eb488d8bb98ecd8d95dc9c02e052f250ad369b3849"],
            [256, 128, "a693b288df7dae5b1757640276439230db77c4cd7a871e24d6162e54af434891",
                "5f05857c80b68ea42ccbc759d42c28d5cd490f1d180c7a9397ee585bea770391"],
            [128, 192, "aae06992acbf52a3e8f4a96ec9300bd7"],
            [192, 192, "c6348be20007bac4a8bd62890c8147a2432e760e9a9f9ab8"],
            [256, 192, "f927363ef5b3b4984a9eb9109844152ec167f08102644e3f9028070433df9f2a"],
            [128, 256, "dc95c078a2408989ad48a21492842087"],
            [192, 256, "17004e806faef168fc9cd56f98f070982075c70c8132b945"],
            [256, 256, "c6227e7740b7e53b5cb77865278eab0726f62366d9aabad908936123a1fc8af3",
                "9843e807319c32ad1ea3935ef56a2ba96e4bf19c30e47d88a2b97cbbf2e159e7"]
        ];

        for (const [blockBits, keyBits, expectedHex, secondHex] of zeroVectors) {
            const algorithm = new Rijndael();
            algorithm.blockSize = blockBits;
            algorithm.keySize = keyBits;
            algorithm.key = new Uint8Array(keyBits / 8);
            const blockBytes = blockBits / 8;
            const encrypt = algorithm.createCipher(true);
            const decrypt = algorithm.createCipher(false);
            const plain = new Uint8Array(blockBytes);
            const ciphertext = encrypt(plain);
            expect(toHex(ciphertext)).toBe(expectedHex);
            expect(toHex(decrypt(ciphertext))).toBe("00".repeat(blockBytes));
            expect(toHex(plain)).toBe("00".repeat(blockBytes));
            if (secondHex !== undefined) {
                const second = encrypt(ciphertext);
                expect(toHex(second)).toBe(secondHex);
                expect(toHex(decrypt(second))).toBe(expectedHex);
            }
        }

        // 非零密钥/明文的 Rijndael-(256,256) 双块向量（参考实现/书籍附录）
        const wide = new Rijndael();
        wide.blockSize = 256;
        wide.keySize = 256;
        wide.key = fromHex("603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4");
        const wideEncrypt = wide.createCipher(true);
        const wideDecrypt = wide.createCipher(false);
        const widePlain = fromHex(
            "6bc1bee22e409f96e93d7e117393172a" +
            "ae2d8a571e03ac9c9eb76fac45af8e51" +
            "30c81c46a35ce411e5fbc1191a0a52ef" +
            "f69f2445df4f9b17ad2b417be66c3710"
        );
        const wideExpected = fromHex(
            "66a8c19a07243a7cced7aded37e6651f" +
            "485e9f79d293c439977d90d45a7dc029" +
            "4b5fa2f3c2ca20aaecb912eb116c09bf" +
            "9b7d109ce69ea39a67be9bb1a3b0d415"
        );
        const wideCipher = concatBytes(wideEncrypt(widePlain.subarray(0, 32)), wideEncrypt(widePlain.subarray(32, 64)));
        expect(toHex(wideCipher)).toBe(toHex(wideExpected));
        expect(toHex(wideDecrypt(wideCipher.subarray(0, 32)))).toBe(toHex(widePlain.subarray(0, 32)));
        expect(toHex(wideDecrypt(wideCipher.subarray(32, 64)))).toBe(toHex(widePlain.subarray(32, 64)));

        // 128 位块的所有密钥长度应与 FIPS-197/AES 非零向量一致（对应 Node aes-*-ecb）
        const fips: Array<[number, string, string]> = [
            [128, "000102030405060708090a0b0c0d0e0f", "69c4e0d86a7b0430d8cdb78070b4c55a"],
            [192, "000102030405060708090a0b0c0d0e0f1011121314151617", "dda97ca4864cdfe06eaf70a0ec0d7191"],
            [256, "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f", "8ea2b7ca516745bfeafc49904b496089"]
        ];
        for (const [keyBits, keyHex, expectedHex] of fips) {
            const algorithm = new Rijndael();
            algorithm.blockSize = 128;
            algorithm.keySize = keyBits;
            algorithm.key = fromHex(keyHex);
            const plain = fromHex("00112233445566778899aabbccddeeff");
            const encrypt = algorithm.createCipher(true);
            const decrypt = algorithm.createCipher(false);
            expect(toHex(encrypt(plain))).toBe(expectedHex);
            expect(toHex(decrypt(fromHex(expectedHex)))).toBe("00112233445566778899aabbccddeeff");
        }
    });

    it("128/192/256 位块所有密钥组合应支持 CBC/ECB/OFB/CFB/CTR/CTS 往返", () => {
        const raw = pattern(137);
        const modes: Array<CipherMode> = [
            CipherMode.cbc, CipherMode.ecb, CipherMode.ofb,
            CipherMode.cfb, CipherMode.ctr, CipherMode.cts
        ];
        for (const blockBits of [128, 192, 256]) {
            for (const keyBits of [128, 192, 256]) {
                for (const mode of modes) {
                    const { restored } = runRijndael(blockBits, keyBits, mode, PaddingMode.pkcs7, raw);
                    expect(toHex(restored)).toBe(toHex(raw));
                }
            }
        }
    });

    it("Rijndael 应支持 PKCS7/Zeros/None/ANSIX923/ISO10126 填充及对应密文长度", () => {
        const raw = pattern(137);
        let nonAlignedRaw = pattern(137);
        if (nonAlignedRaw[nonAlignedRaw.length - 1] === 0) nonAlignedRaw[nonAlignedRaw.length - 1] = 1;

        for (const blockBits of [128, 192, 256]) {
            const blockBytes = blockBits / 8;
            const keyBits = blockBits === 128 ? 256 : blockBits === 192 ? 128 : 192;
            const paddedLength = nonAlignedRaw.length + (blockBytes - (nonAlignedRaw.length % blockBytes));

            for (const padding of [PaddingMode.pkcs7, PaddingMode.zeros, PaddingMode.ansix923, PaddingMode.iso10126]) {
                const { cipher, restored } = runRijndael(blockBits, keyBits, CipherMode.cbc, padding, nonAlignedRaw);
                expect(cipher.length).toBe(paddedLength);
                const expected = new Uint8Array(padding === PaddingMode.zeros ? paddedLength : nonAlignedRaw.length);
                expected.set(nonAlignedRaw);
                expect(restored.length).toBe(expected.length);
                expect(toHex(restored)).toBe(toHex(expected));
            }

            const aligned = pattern(blockBytes * 3);
            // 对齐输入不追加零填充，合法尾零必须完整保留。
            aligned[aligned.length - 1] = 0;
            const none = runRijndael(blockBits, keyBits, CipherMode.cbc, PaddingMode.none, aligned);
            expect(none.cipher.length).toBe(aligned.length);
            expect(toHex(none.restored)).toBe(toHex(aligned));

            const zeros = runRijndael(blockBits, keyBits, CipherMode.cbc, PaddingMode.zeros, aligned);
            expect(zeros.cipher.length).toBe(aligned.length);
            expect(zeros.restored.length).toBe(aligned.length);
            expect(toHex(zeros.restored)).toBe(toHex(aligned));

            const empty = runRijndael(blockBits, keyBits, CipherMode.cbc, PaddingMode.pkcs7, new Uint8Array(0));
            expect(empty.cipher.length).toBe(blockBytes);
            expect(empty.restored.length).toBe(0);
        }
    });
});

// ---------------------------------------------------------------------------
// 4. MACTripleDES
// ---------------------------------------------------------------------------

describe("MACTripleDES（.NET 兼容的 CBC-MAC / ISO 9797-1 零填充）", () => {
    const MAC_KEY = fromHex("0123456789abcdef23456789abcdef010123456789abcdef");

    it("默认零 IV、零填充应匹配 .NET 参考测试向量，16/24 字节密钥应等价", () => {
        const mac = new MACTripleDES(MAC_KEY);
        expect(mac.blockSize).toBe(8);
        expect(mac.hashSize).toBe(64);
        expect(mac.keySize).toBe(192);
        expect(mac.padding).toBe(PaddingMode.zeros);

        const cases: Array<[number, string]> = [
            [7, "86e965bd1ec44461"],
            [8, "86e965bd1ec44461"],
            [14, "23d692a0806ec930"],
            [48, "a30e34268b49ef49"]
        ];
        for (const [length, expected] of cases) {
            const data = new Uint8Array(length);
            expect(toHex(new MACTripleDES(MAC_KEY).computeHash(data))).toBe(expected);
            // 2-key TripleDES：K1/K2/K1，与前 16 字节密钥展开一致
            expect(toHex(new MACTripleDES(MAC_KEY.subarray(0, 16)).computeHash(data))).toBe(expected);
        }

        // .NET 参考实现内部以 TailStream 捕获最后 8 字节；无数据块时缓冲保持全零
        expect(toHex(new MACTripleDES(MAC_KEY).computeHash(new Uint8Array(0)))).toBe("0000000000000000");

        // key 读写应返回副本，设置后更新 keySize 并重置状态
        const keyCopy = mac.key;
        keyCopy[0] ^= 0xff;
        expect(toHex(mac.key)).toBe(toHex(MAC_KEY));
        mac.key = MAC_KEY.subarray(0, 16);
        expect(mac.keySize).toBe(128);
        expect(toHex(mac.key)).toBe(toHex(MAC_KEY.subarray(0, 16)));
        expect(toHex(mac.computeHash(new Uint8Array(7)))).toBe("86e965bd1ec44461");
        expect(() => { mac.key = new Uint8Array(15); }).toThrow();
        expect(() => { mac.key = new Uint8Array(23); }).toThrow();

        const randomKeyMac = new MACTripleDES();
        expect(randomKeyMac.key.length).toBe(24);
        expect(randomKeyMac.computeHash(utf8("abc")).length).toBe(8);
    });

    it("增量输入、digest 自动重置及 CryptoStream 写模式应输出数据 + MAC", () => {
        const mac = new MACTripleDES(MAC_KEY);
        expect(toHex(mac.append(new Uint8Array(3)).update(new Uint8Array(6)).append(new Uint8Array(5)).digest()))
            .toBe("23d692a0806ec930");
        // digest 自动重置后再 digest 等价于空消息的 .NET MAC（全零）
        expect(toHex(mac.digest())).toBe("0000000000000000");
        expect(toHex(mac.computeHash(new Uint8Array(14)))).toBe("23d692a0806ec930");
        expect(toHex(mac.digest())).toBe("0000000000000000");

        // transformBlock 返回输入副本；CryptoStream 写模式输出原始数据后追加 8 字节 MAC
        const transformMac = new MACTripleDES(MAC_KEY);
        const chunk = new Uint8Array([0, 0, 0, 0, 0, 0, 0]);
        const copy = transformMac.transformBlock(chunk);
        expect(copy === chunk).toBe(false);
        expect(toHex(copy)).toBe("00000000000000");
        expect(toHex(transformMac.transformFinalBlock(new Uint8Array(0)))).toBe("86e965bd1ec44461");

        const raw = new Uint8Array(48);
        const combined = writeThroughCryptoStream(new MACTripleDES(MAC_KEY), [
            raw.subarray(0, 7),
            raw.subarray(7, 15),
            raw.subarray(15)
        ]);
        expect(combined.length).toBe(56);
        expect(toHex(combined.subarray(0, 48))).toBe("00".repeat(48));
        expect(toHex(combined.subarray(48))).toBe("a30e34268b49ef49");
    });

    it("padding 选项应支持 none/zeros/pkcs7/ansix923/iso10126，并拒绝无效值", () => {
        const mac = new MACTripleDES(MAC_KEY);
        mac.padding = PaddingMode.none;
        expect(mac.padding).toBe(PaddingMode.none);
        expect(toHex(mac.computeHash(new Uint8Array(8)))).toBe("86e965bd1ec44461");
        mac.append(new Uint8Array(7));
        expect(() => mac.digest()).toThrow();

        mac.padding = "pkcs7";
        expect(mac.padding).toBe(PaddingMode.pkcs7);
        expect(toHex(mac.computeHash(new Uint8Array(7)))).toBe("e50c3fe1d8262694");
        expect(toHex(mac.computeHash(new Uint8Array(8)))).toBe("cf6b5fa0da46fc49");

        mac.padding = "ansix923";
        expect(mac.padding).toBe(PaddingMode.ansix923);
        expect(toHex(mac.computeHash(new Uint8Array(7)))).toBe("e50c3fe1d8262694");
        expect(toHex(mac.computeHash(new Uint8Array(8)))).toBe("ede0c9806dd90a3a");

        mac.padding = "iso10126";
        expect(mac.padding).toBe(PaddingMode.iso10126);
        expect(mac.computeHash(new Uint8Array(8)).length).toBe(8);

        expect(() => { mac.padding = "invalid"; }).toThrow();
        mac.padding = PaddingMode.zeros;
        expect(mac.padding).toBe(PaddingMode.zeros);
        expect(toHex(mac.computeHash(new Uint8Array(8)))).toBe("86e965bd1ec44461");

        // 非零数据在零填充下应随分块方式保持一致
        const data = pattern(29);
        const oneShot = new MACTripleDES(MAC_KEY).computeHash(data);
        const incremental = new MACTripleDES(MAC_KEY);
        incremental.append(data.subarray(0, 1)).update(data.subarray(1, 8)).append(data.subarray(8, 17)).append(data.subarray(17));
        expect(toHex(incremental.digest())).toBe(toHex(oneShot));
    });
});
