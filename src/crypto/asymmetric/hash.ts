/**
 * 非对称算法目录内的独立纯 TypeScript 哈希实现（SHA-1 / SHA-256 / SHA-384 / SHA-512）。
 * 不依赖 Web Crypto、Node.js 或 src/crypto/hash 下的其他实现。
 */
import { concatBytes } from "./encoding.js";
/**
 * 非对称算法支持的标准哈希算法规范名称。
 */
export type HashAlgorithm = "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512";
/**
 * 将不同大小写与分隔写法的哈希名称规范化为标准名称。
 * @param name 哈希算法名称字符串。
 * @returns 规范化的哈希算法名称。
 * @throws {TypeError} 名称不是字符串时抛出。
 * @throws {RangeError} 算法不受支持时抛出。
 */
export function normalizeHashAlgorithm(name: string): HashAlgorithm {
    if (typeof name !== "string") {
        throw new TypeError("hash 必须是哈希算法名称字符串。");
    }
    const key = name.trim().toUpperCase().replace(/[-_\s]/g, "");
    if (key === "SHA1")
        return "SHA-1";
    if (key === "SHA256")
        return "SHA-256";
    if (key === "SHA384")
        return "SHA-384";
    if (key === "SHA512")
        return "SHA-512";
    throw new RangeError(`不支持的哈希算法：“${name}”。支持 SHA-1、SHA-256、SHA-384、SHA-512。`);
}
/**
 * 获取指定哈希算法输出的固定字节长度。
 * @param algorithm 哈希算法名称。
 * @returns SHA-1、SHA-256、SHA-384、SHA-512 分别对应的 20、32、48、64 字节。
 */
export function hashOutputLength(algorithm: HashAlgorithm): number {
    switch (normalizeHashAlgorithm(algorithm)) {
        case "SHA-1": return 20;
        case "SHA-256": return 32;
        case "SHA-384": return 48;
        case "SHA-512": return 64;
    }
}
/**
 * 获取指定哈希算法用于消息填充与 HMAC 的内部块大小（字节）。
 * @param algorithm 哈希算法名称。
 * @returns SHA-384/SHA-512 为 128 字节，其余为 64 字节。
 */
export function hashBlockSize(algorithm: HashAlgorithm): number {
    const hash = normalizeHashAlgorithm(algorithm);
    return hash === "SHA-384" || hash === "SHA-512" ? 128 : 64;
}
/**
 * 按 Merkle–Damgård 填充规则追加 0x80、零字节及大端消息位长度，使总长对齐分组。
 * @param data 原始消息字节。
 * @param blockSize 哈希算法的分组大小（字节）。
 * @param lengthFieldBytes 末尾长度字段占用的字节数（8 或 16）。
 * @returns 填充后的完整消息。
 */
function padMessage(data: Uint8Array, blockSize: number, lengthFieldBytes: number): Uint8Array {
    const totalLength = Math.ceil((data.length + 1 + lengthFieldBytes) / blockSize) * blockSize;
    const padded = new Uint8Array(totalLength);
    padded.set(data);
    padded[data.length] = 0x80;
    let bitLength = BigInt(data.length) * 8n;
    for (let i = 0; i < lengthFieldBytes; i++) {
        padded[totalLength - 1 - i] = Number(bitLength & 0xffn);
        bitLength >>= 8n;
    }
    return padded;
}
/**
 * 将 32 位无符号整数循环左移指定位数。
 * @param value 待移位的 32 位数值。
 * @param shift 循环左移位数。
 * @returns 循环左移后的 32 位结果。
 */
function rotl32(value: number, shift: number): number {
    return ((value << shift) | (value >>> (32 - shift))) >>> 0;
}
/**
 * 将 32 位无符号整数循环右移指定位数。
 * @param value 待移位的 32 位数值。
 * @param shift 循环右移位数。
 * @returns 循环右移后的 32 位结果。
 */
function rotr32(value: number, shift: number): number {
    return ((value >>> shift) | (value << (32 - shift))) >>> 0;
}
/**
 * 计算 SHA-1 摘要，仅用于兼容旧 DSA 或 RSA PKCS#1 v1.5 场景，新设计不应使用。
 * @param data 待哈希消息字节。
 * @returns 20 字节 SHA-1 摘要。
 * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
 */
export function sha1(data: Uint8Array): Uint8Array {
    if (!(data instanceof Uint8Array))
        throw new TypeError("data 必须是 Uint8Array。");
    const padded = padMessage(data, 64, 8);
    const state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
    const words = new Uint32Array(80);
    for (let offset = 0; offset < padded.length; offset += 64) {
        for (let i = 0; i < 16; i++) {
            const j = offset + i * 4;
            words[i] = ((padded[j] << 24) | (padded[j + 1] << 16) | (padded[j + 2] << 8) | padded[j + 3]) >>> 0;
        }
        for (let i = 16; i < 80; i++) {
            words[i] = rotl32(words[i - 3] ^ words[i - 8] ^ words[i - 14] ^ words[i - 16], 1);
        }
        let a = state[0];
        let b = state[1];
        let c = state[2];
        let d = state[3];
        let e = state[4];
        for (let i = 0; i < 80; i++) {
            let f: number;
            let k: number;
            if (i < 20) {
                f = (b & c) | (~b & d);
                k = 0x5a827999;
            }
            else if (i < 40) {
                f = b ^ c ^ d;
                k = 0x6ed9eba1;
            }
            else if (i < 60) {
                f = (b & c) | (b & d) | (c & d);
                k = 0x8f1bbcdc;
            }
            else {
                f = b ^ c ^ d;
                k = 0xca62c1d6;
            }
            const temp = (rotl32(a, 5) + f + e + k + words[i]) >>> 0;
            e = d;
            d = c;
            c = rotl32(b, 30);
            b = a;
            a = temp;
        }
        state[0] = (state[0] + a) >>> 0;
        state[1] = (state[1] + b) >>> 0;
        state[2] = (state[2] + c) >>> 0;
        state[3] = (state[3] + d) >>> 0;
        state[4] = (state[4] + e) >>> 0;
    }
    const out = new Uint8Array(20);
    for (let i = 0; i < 5; i++) {
        out[i * 4] = (state[i] >>> 24) & 0xff;
        out[i * 4 + 1] = (state[i] >>> 16) & 0xff;
        out[i * 4 + 2] = (state[i] >>> 8) & 0xff;
        out[i * 4 + 3] = state[i] & 0xff;
    }
    return out;
}
const K256: readonly number[] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];
/**
 * 按 FIPS 180-4 计算 SHA-256 摘要。
 * @param data 待哈希消息字节。
 * @returns 32 字节摘要。
 * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
 */
export function sha256(data: Uint8Array): Uint8Array {
    if (!(data instanceof Uint8Array))
        throw new TypeError("data 必须是 Uint8Array。");
    const padded = padMessage(data, 64, 8);
    const state = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ];
    const words = new Uint32Array(64);
    for (let offset = 0; offset < padded.length; offset += 64) {
        for (let i = 0; i < 16; i++) {
            const j = offset + i * 4;
            words[i] = ((padded[j] << 24) | (padded[j + 1] << 16) | (padded[j + 2] << 8) | padded[j + 3]) >>> 0;
        }
        for (let i = 16; i < 64; i++) {
            const w15 = words[i - 15];
            const w2 = words[i - 2];
            const s0 = (rotr32(w15, 7) ^ rotr32(w15, 18) ^ (w15 >>> 3)) >>> 0;
            const s1 = (rotr32(w2, 17) ^ rotr32(w2, 19) ^ (w2 >>> 10)) >>> 0;
            words[i] = (words[i - 16] + s0 + words[i - 7] + s1) >>> 0;
        }
        let a = state[0];
        let b = state[1];
        let c = state[2];
        let d = state[3];
        let e = state[4];
        let f = state[5];
        let g = state[6];
        let h = state[7];
        for (let i = 0; i < 64; i++) {
            const sigma1 = (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) >>> 0;
            const ch = ((e & f) ^ (~e & g)) >>> 0;
            const temp1 = (h + sigma1 + ch + K256[i] + words[i]) >>> 0;
            const sigma0 = (rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) >>> 0;
            const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
            const temp2 = (sigma0 + maj) >>> 0;
            h = g;
            g = f;
            f = e;
            e = (d + temp1) >>> 0;
            d = c;
            c = b;
            b = a;
            a = (temp1 + temp2) >>> 0;
        }
        state[0] = (state[0] + a) >>> 0;
        state[1] = (state[1] + b) >>> 0;
        state[2] = (state[2] + c) >>> 0;
        state[3] = (state[3] + d) >>> 0;
        state[4] = (state[4] + e) >>> 0;
        state[5] = (state[5] + f) >>> 0;
        state[6] = (state[6] + g) >>> 0;
        state[7] = (state[7] + h) >>> 0;
    }
    const out = new Uint8Array(32);
    for (let i = 0; i < 8; i++) {
        out[i * 4] = (state[i] >>> 24) & 0xff;
        out[i * 4 + 1] = (state[i] >>> 16) & 0xff;
        out[i * 4 + 2] = (state[i] >>> 8) & 0xff;
        out[i * 4 + 3] = state[i] & 0xff;
    }
    return out;
}
const MASK64 = (1n << 64n) - 1n;
/**
 * 将 64 位无符号整数循环右移指定位数。
 * @param value 待移位的 64 位整数。
 * @param shift 循环右移位数。
 * @returns 循环右移后的 64 位结果。
 */
function rotr64(value: bigint, shift: bigint): bigint {
    return ((value >> shift) | ((value << (64n - shift)) & MASK64)) & MASK64;
}
const K512: readonly bigint[] = [
    0x428a2f98d728ae22n, 0x7137449123ef65cdn, 0xb5c0fbcfec4d3b2fn, 0xe9b5dba58189dbbcn,
    0x3956c25bf348b538n, 0x59f111f1b605d019n, 0x923f82a4af194f9bn, 0xab1c5ed5da6d8118n,
    0xd807aa98a3030242n, 0x12835b0145706fben, 0x243185be4ee4b28cn, 0x550c7dc3d5ffb4e2n,
    0x72be5d74f27b896fn, 0x80deb1fe3b1696b1n, 0x9bdc06a725c71235n, 0xc19bf174cf692694n,
    0xe49b69c19ef14ad2n, 0xefbe4786384f25e3n, 0x0fc19dc68b8cd5b5n, 0x240ca1cc77ac9c65n,
    0x2de92c6f592b0275n, 0x4a7484aa6ea6e483n, 0x5cb0a9dcbd41fbd4n, 0x76f988da831153b5n,
    0x983e5152ee66dfabn, 0xa831c66d2db43210n, 0xb00327c898fb213fn, 0xbf597fc7beef0ee4n,
    0xc6e00bf33da88fc2n, 0xd5a79147930aa725n, 0x06ca6351e003826fn, 0x142929670a0e6e70n,
    0x27b70a8546d22ffcn, 0x2e1b21385c26c926n, 0x4d2c6dfc5ac42aedn, 0x53380d139d95b3dfn,
    0x650a73548baf63den, 0x766a0abb3c77b2a8n, 0x81c2c92e47edaee6n, 0x92722c851482353bn,
    0xa2bfe8a14cf10364n, 0xa81a664bbc423001n, 0xc24b8b70d0f89791n, 0xc76c51a30654be30n,
    0xd192e819d6ef5218n, 0xd69906245565a910n, 0xf40e35855771202an, 0x106aa07032bbd1b8n,
    0x19a4c116b8d2d0c8n, 0x1e376c085141ab53n, 0x2748774cdf8eeb99n, 0x34b0bcb5e19b48a8n,
    0x391c0cb3c5c95a63n, 0x4ed8aa4ae3418acbn, 0x5b9cca4f7763e373n, 0x682e6ff3d6b2b8a3n,
    0x748f82ee5defb2fcn, 0x78a5636f43172f60n, 0x84c87814a1f0ab72n, 0x8cc702081a6439ecn,
    0x90befffa23631e28n, 0xa4506cebde82bde9n, 0xbef9a3f7b2c67915n, 0xc67178f2e372532bn,
    0xca273eceea26619cn, 0xd186b8c721c0c207n, 0xeada7dd6cde0eb1en, 0xf57d4f7fee6ed178n,
    0x06f067aa72176fban, 0x0a637dc5a2c898a6n, 0x113f9804bef90daen, 0x1b710b35131c471bn,
    0x28db77f523047d84n, 0x32caab7b40c72493n, 0x3c9ebe0a15c9bebcn, 0x431d67c49c100d4cn,
    0x4cc5d4becb3e42b6n, 0x597f299cfc657e2an, 0x5fcb6fab3ad6faecn, 0x6c44198c4a475817n
];
const INITIAL_384: readonly bigint[] = [
    0xcbbb9d5dc1059ed8n, 0x629a292a367cd507n, 0x9159015a3070dd17n, 0x152fecd8f70e5939n,
    0x67332667ffc00b31n, 0x8eb44a8768581511n, 0xdb0c2e0d64f98fa7n, 0x47b5481dbefa4fa4n
];
const INITIAL_512: readonly bigint[] = [
    0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
    0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n
];
/**
 * SHA-384 与 SHA-512 共用的 64 位字压缩实现。
 * @param data 待哈希消息字节。
 * @param is384 为 true 时使用 SHA-384 初始向量并只输出前六个字。
 * @returns 48 或 64 字节的大端序摘要。
 */
function sha512Family(data: Uint8Array, is384: boolean): Uint8Array {
    if (!(data instanceof Uint8Array))
        throw new TypeError("data 必须是 Uint8Array。");
    const padded = padMessage(data, 128, 16);
    const state = (is384 ? INITIAL_384 : INITIAL_512).slice();
    const words: bigint[] = new Array<bigint>(80);
    for (let offset = 0; offset < padded.length; offset += 128) {
        for (let i = 0; i < 16; i++) {
            let word = 0n;
            const base = offset + i * 8;
            for (let j = 0; j < 8; j++) {
                word = (word << 8n) | BigInt(padded[base + j]);
            }
            words[i] = word;
        }
        for (let i = 16; i < 80; i++) {
            const w15 = words[i - 15];
            const w2 = words[i - 2];
            const s0 = rotr64(w15, 1n) ^ rotr64(w15, 8n) ^ (w15 >> 7n);
            const s1 = rotr64(w2, 19n) ^ rotr64(w2, 61n) ^ (w2 >> 6n);
            words[i] = (words[i - 16] + s0 + words[i - 7] + s1) & MASK64;
        }
        let a = state[0];
        let b = state[1];
        let c = state[2];
        let d = state[3];
        let e = state[4];
        let f = state[5];
        let g = state[6];
        let h = state[7];
        for (let i = 0; i < 80; i++) {
            const bigSigma1 = rotr64(e, 14n) ^ rotr64(e, 18n) ^ rotr64(e, 41n);
            const ch = (e & f) ^ ((e ^ MASK64) & g);
            const temp1 = (h + bigSigma1 + ch + K512[i] + words[i]) & MASK64;
            const bigSigma0 = rotr64(a, 28n) ^ rotr64(a, 34n) ^ rotr64(a, 39n);
            const maj = (a & b) ^ (a & c) ^ (b & c);
            const temp2 = (bigSigma0 + maj) & MASK64;
            h = g;
            g = f;
            f = e;
            e = (d + temp1) & MASK64;
            d = c;
            c = b;
            b = a;
            a = (temp1 + temp2) & MASK64;
        }
        state[0] = (state[0] + a) & MASK64;
        state[1] = (state[1] + b) & MASK64;
        state[2] = (state[2] + c) & MASK64;
        state[3] = (state[3] + d) & MASK64;
        state[4] = (state[4] + e) & MASK64;
        state[5] = (state[5] + f) & MASK64;
        state[6] = (state[6] + g) & MASK64;
        state[7] = (state[7] + h) & MASK64;
    }
    const outputWords = is384 ? 6 : 8;
    const out = new Uint8Array(outputWords * 8);
    for (let i = 0; i < outputWords; i++) {
        let word = state[i];
        for (let j = 7; j >= 0; j--) {
            out[i * 8 + j] = Number(word & 0xffn);
            word >>= 8n;
        }
    }
    return out;
}
/**
 * 按 FIPS 180-4 计算 SHA-384 摘要。
 * @param data 待哈希消息字节。
 * @returns 48 字节摘要。
 */
export function sha384(data: Uint8Array): Uint8Array {
    return sha512Family(data, true);
}
/**
 * 按 FIPS 180-4 计算 SHA-512 摘要。
 * @param data 待哈希消息字节。
 * @returns 64 字节摘要。
 */
export function sha512(data: Uint8Array): Uint8Array {
    return sha512Family(data, false);
}
/**
 * 按指定算法计算任意消息的一次性哈希摘要。
 * @param algorithm 哈希算法名称。
 * @param data 待哈希消息字节。
 * @returns 对应算法的摘要字节。
 * @throws {TypeError} 数据不是字节数组或算法名称不是字符串时抛出。
 * @throws {RangeError} 哈希算法不受支持时抛出。
 */
export function hashBytes(algorithm: HashAlgorithm | string, data: Uint8Array): Uint8Array {
    if (!(data instanceof Uint8Array))
        throw new TypeError("data 必须是 Uint8Array。");
    switch (normalizeHashAlgorithm(algorithm)) {
        case "SHA-1": return sha1(data);
        case "SHA-256": return sha256(data);
        case "SHA-384": return sha384(data);
        case "SHA-512": return sha512(data);
    }
}
/**
 * 按 RFC 2104 计算基于指定哈希算法的一次性 HMAC。
 * @param algorithm 底层哈希算法名称。
 * @param key HMAC 密钥字节；长于分组大小时会先被哈希压缩。
 * @param data 待认证消息字节。
 * @returns HMAC 认证码字节。
 */
export function hmacBytes(algorithm: HashAlgorithm | string, key: Uint8Array, data: Uint8Array): Uint8Array {
    const hash = normalizeHashAlgorithm(algorithm);
    const blockSize = hashBlockSize(hash);
    const rawKey = key.length > blockSize ? hashBytes(hash, key) : key;
    const keyBlock = new Uint8Array(blockSize);
    keyBlock.set(rawKey);
    const innerPad = new Uint8Array(blockSize);
    const outerPad = new Uint8Array(blockSize);
    for (let i = 0; i < blockSize; i++) {
        innerPad[i] = keyBlock[i] ^ 0x36;
        outerPad[i] = keyBlock[i] ^ 0x5c;
    }
    const inner = hashBytes(hash, concatBytes(innerPad, data));
    return hashBytes(hash, concatBytes(outerPad, inner));
}
/**
 * 按 RFC 5869 从输入密钥材料执行 HKDF 提取与扩展，派生指定长度的密钥材料。
 * @param algorithm 用于 HKDF 的底层哈希算法名称。
 * @param ikm 输入密钥材料（IKM）。
 * @param salt 可选盐值；空数组按 RFC 5869 等同 HashLen 个零字节。
 * @param info 可选上下文与绑定信息。
 * @param length 输出密钥材料长度（1 到 255 × HashLen 字节）。
 * @returns 指定长度的派生密钥字节。
 * @throws {RangeError} 输出长度不是允许范围内的整数时抛出。
 * @throws {TypeError} IKM、salt 或 info 不是字节数组时抛出。
 */
export function hkdfDerive(algorithm: HashAlgorithm | string, ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, length: number): Uint8Array {
    const hash = normalizeHashAlgorithm(algorithm);
    const hashLength = hashOutputLength(hash);
    if (!Number.isInteger(length) || length < 1 || length > 255 * hashLength) {
        throw new RangeError(`HKDF 输出长度必须是 1 到 ${255 * hashLength} 之间的整数。`);
    }
    if (!(ikm instanceof Uint8Array) || !(salt instanceof Uint8Array) || !(info instanceof Uint8Array)) {
        throw new TypeError("HKDF 的 ikm、salt、info 必须是 Uint8Array。");
    }
    const actualSalt = salt.length > 0 ? salt : new Uint8Array(hashLength);
    const prk = hmacBytes(hash, actualSalt, ikm);
    const blocks: Uint8Array[] = [];
    let previous: Uint8Array = new Uint8Array(0);
    const blockCount = Math.ceil(length / hashLength);
    for (let i = 1; i <= blockCount; i++) {
        previous = hmacBytes(hash, prk, concatBytes(previous, info, Uint8Array.of(i)));
        blocks.push(previous);
    }
    return concatBytes(...blocks).slice(0, length);
}
