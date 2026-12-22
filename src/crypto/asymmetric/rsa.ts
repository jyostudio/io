/**
 * 纯 TypeScript / BigInt 实现的 RSA（PKCS#1 v1.5 与 OAEP 加密、RSASSA-PKCS1-v1_5 与 PSS 签名）。
 *
 * 功能概览：
 * - 密钥生成：默认 2048 位，可用 `new RSA(keySize)` / `RSA.create(keySize)` / `RSA.generateKeyPair(keySize, options)`；
 * - 密钥导入：组件对象（n/e/d/p/q/dp/dq/qi 与多素数 otherPrimeInfos 支持 bigint、number 或大端 Uint8Array）、JWK（含 RFC 7518 `oth`）、密钥对；
 * - 密钥导出：`exportPublicKey(format)` / `exportPrivateKey(format)`，format 为 "components"（bigint）、
 *   "bytes"（最短无符号大端 Uint8Array）或 "jwk"（Base64URLUInt，`includePrivate` 时多素数含 `oth`）；`toJwk(includePrivate?)`；
 * - 加密默认 `{ padding: "oaep", hash: "SHA-256" }`；可用 `encrypt(data, "pkcs1")` 选择 PKCS#1 v1.5，或传选项对象指定哈希；
 * - 签名默认 `{ padding: "pkcs1", hash: "SHA-256" }`；可用 `{ padding: "pss", hash: "SHA-256", saltLength }`；
 *   PSS 的 saltLength 默认等于摘要长度（SHA-256 为 32 字节）；签名与验签需使用相同的 padding / hash / saltLength。
 *
 * 密钥长度：支持 512..16384 位（8 的倍数）；512/1024 位仅用于测试与互操作验证，实际部署应至少使用 2048 位。
 * 不提供 PEM/DER 密钥编解码；密钥导入导出使用 bigint/Uint8Array 组件或 JWK。
 * 安全说明：所有运算基于 JS BigInt，不提供常数时间保证；生产环境请结合上层协议避免填充预言等侧信道。
 */
import { bitLength, gcd, lcm, mod, modInv, modPow, randomBytes, randomNonZeroBytes } from "./bigint.js";
import { base64UrlDecode, base64UrlEncode, bigIntToBytes, bytesToBigInt, concatBytes, equalBytes, hexToBytes, toBigInt, type BigIntLike } from "./encoding.js";
import { hashBytes, hashOutputLength, normalizeHashAlgorithm, type HashAlgorithm } from "./hash.js";
import { generateProbablePrime } from "./prime.js";
/**
 * RSA 公钥的大整数分量。
 */
export interface RSAPublicKey {
    /**
     * RSA 模数，为两个或多个大素数的乘积。
     */
    readonly n: bigint;
    /**
     * RSA 公钥指数，通常为 65537。
     */
    readonly e: bigint;
}
/** 多素数 RSA 的额外素因子 CRT 参数（对应 PKCS#1 OtherPrimeInfo）。 */
export interface RSAOtherPrimeInfo {
    /** 第 i 个素因子 r_i。 */
    readonly prime: bigint;
    /** 私钥指数 d 对 r_i - 1 取模所得的 CRT 指数。 */
    readonly exponent: bigint;
    /** 前序素因子乘积对 r_i 取模后的乘法逆元系数。 */
    readonly coefficient: bigint;
}
/** 多素数 RSA 额外因子的输入形式（支持 bigint / number / 大端 Uint8Array）。 */
export interface RSAOtherPrimeInfoInput {
    /**
     * 额外素因子 r_i。
     */
    readonly prime: BigIntLike;
    /**
     * 模 r_i-1 的私钥指数 d mod (r_i - 1)。
     */
    readonly exponent: BigIntLike;
    /**
     * 之前所有素因子乘积模 r_i 的逆元。
     */
    readonly coefficient: BigIntLike;
}
/** 多素数 RSA 额外因子的字节形式导出。 */
export interface RSAOtherPrimeInfoBytes {
    /**
     * 以最短无符号大端字节表示的额外素因子 r_i。
     */
    readonly prime: Uint8Array;
    /**
     * 以最短无符号大端字节表示的指数 d mod (r_i - 1)。
     */
    readonly exponent: Uint8Array;
    /**
     * 以最短无符号大端字节表示的 CRT 系数。
     */
    readonly coefficient: Uint8Array;
}
/** RFC 7518 多素数 RSA JWK 的 `oth` 条目。 */
export interface RSAOtherPrimeInfoJwk {
    /**
     * Base64URLUInt 编码的额外素因子。
     */
    readonly r: string;
    /**
     * Base64URLUInt 编码的因子指数 d mod (r-1)。
     */
    readonly d: string;
    /**
     * Base64URLUInt 编码的 CRT 系数。
     */
    readonly t: string;
}
/**
 * RSA 私钥的大整数分量，可包含双素数或多素数 CRT 参数。
 */
export interface RSAPrivateKey extends RSAPublicKey {
    /**
     * RSA 私钥指数，满足 `e * d ≡ 1 (mod λ(n))`。
     */
    readonly d: bigint;
    /**
     * 可选的第一个素因子 p。
     */
    readonly p?: bigint;
    /**
     * 可选的第二个素因子 q。
     */
    readonly q?: bigint;
    /**
     * 可选的 CRT 指数 `d mod (p - 1)`。
     */
    readonly dp?: bigint;
    /**
     * 可选的 CRT 指数 `d mod (q - 1)`。
     */
    readonly dq?: bigint;
    /**
     * 可选的 CRT 系数 `q^-1 mod p`。
     */
    readonly qi?: bigint;
    /** 多素数（version 1）私钥的额外因子；双素数密钥省略该字段。 */
    readonly otherPrimeInfos?: readonly RSAOtherPrimeInfo[];
}
/**
 * RSA 公钥与私钥组成的密钥对。
 */
export interface RSAKeyPair {
    /**
     * 可公开分发的 RSA 公钥。
     */
    readonly publicKey: RSAPublicKey;
    /**
     * 包含解密与签名所需参数的 RSA 私钥。
     */
    readonly privateKey: RSAPrivateKey;
}
/**
 * RSA 密钥组件导入形式，各分量为大整数、安全整数或大端字节数组。
 */
export interface RSAKeyComponents {
    /**
     * RSA 模数 n。
     */
    readonly n: BigIntLike;
    /**
     * RSA 公钥指数 e。
     */
    readonly e: BigIntLike;
    /**
     * 可选的 RSA 私钥指数 d；存在时按私钥导入。
     */
    readonly d?: BigIntLike;
    /**
     * 可选的素因子 p。
     */
    readonly p?: BigIntLike;
    /**
     * 可选的素因子 q。
     */
    readonly q?: BigIntLike;
    /**
     * 可选的 CRT 指数 d mod (p - 1)。
     */
    readonly dp?: BigIntLike;
    /**
     * 可选的 CRT 指数 d mod (q - 1)。
     */
    readonly dq?: BigIntLike;
    /**
     * 可选的 CRT 系数 q^-1 mod p。
     */
    readonly qi?: BigIntLike;
    /**
     * 可选的多素数 RSA 额外 CRT 参数列表。
     */
    readonly otherPrimeInfos?: readonly RSAOtherPrimeInfoInput[];
}
/**
 * 以最短无符号大端字节数组表示的 RSA 公钥分量。
 */
export interface RSAPublicKeyBytes {
    /**
     * 大端字节表示的模数 n。
     */
    readonly n: Uint8Array;
    /**
     * 大端字节表示的公钥指数 e。
     */
    readonly e: Uint8Array;
}
/**
 * 以最短无符号大端字节数组表示的 RSA 私钥分量。
 */
export interface RSAPrivateKeyBytes extends RSAPublicKeyBytes {
    /**
     * 大端字节表示的私钥指数 d。
     */
    readonly d: Uint8Array;
    /**
     * 可选的大端字节表示素因子 p。
     */
    readonly p?: Uint8Array;
    /**
     * 可选的大端字节表示素因子 q。
     */
    readonly q?: Uint8Array;
    /**
     * 可选的大端字节表示 CRT 指数 dp。
     */
    readonly dp?: Uint8Array;
    /**
     * 可选的大端字节表示 CRT 指数 dq。
     */
    readonly dq?: Uint8Array;
    /**
     * 可选的大端字节表示 CRT 系数 qi。
     */
    readonly qi?: Uint8Array;
    /**
     * 可选的多素数 RSA 额外 CRT 参数的字节形式。
     */
    readonly otherPrimeInfos?: readonly RSAOtherPrimeInfoBytes[];
}
/**
 * RFC 7517/7518 表示的 RSA 公钥 JWK。
 */
export interface RSAPublicKeyJwk {
    /**
     * JWK 密钥类型，RSA 密钥固定为 `"RSA"`。
     */
    readonly kty: "RSA";
    /**
     * Base64URLUInt 编码的 RSA 模数。
     */
    readonly n: string;
    /**
     * Base64URLUInt 编码的公钥指数。
     */
    readonly e: string;
    /**
     * 可选的预期签名或加密算法标识。
     */
    readonly alg?: string;
    /**
     * 可选的密钥允许用途列表。
     */
    readonly key_ops?: readonly string[];
    /**
     * 可选的 JWK 扩展性标记。
     */
    readonly ext?: boolean;
}
/**
 * RFC 7517/7518 表示的 RSA 私钥 JWK，可含 CRT 参数及多素数 `oth` 列表。
 */
export interface RSAPrivateKeyJwk extends RSAPublicKeyJwk {
    /**
     * Base64URLUInt 编码的 RSA 私钥指数。
     */
    readonly d: string;
    /**
     * 可选的 Base64URLUInt 编码第一素因子 p。
     */
    readonly p?: string;
    /**
     * 可选的 Base64URLUInt 编码第二素因子 q。
     */
    readonly q?: string;
    /**
     * 可选的 Base64URLUInt 编码 CRT 指数 dp。
     */
    readonly dp?: string;
    /**
     * 可选的 Base64URLUInt 编码 CRT 指数 dq。
     */
    readonly dq?: string;
    /**
     * 可选的 Base64URLUInt 编码 CRT 系数 qi。
     */
    readonly qi?: string;
    /**
     * 可选的多素数 RSA 额外因子 JWK 数组。
     */
    readonly oth?: readonly RSAOtherPrimeInfoJwk[];
}
/**
 * RSA 公钥或私钥 JWK 的联合类型。
 */
export type RSAJwk = RSAPublicKeyJwk | RSAPrivateKeyJwk;
/**
 * RSA 实例可接受的密钥、密钥对、组件或 JWK 输入。
 */
export type RSAKeyInput = RSAPublicKey | RSAPrivateKey | RSAKeyPair | RSAKeyComponents | RSAJwk;
/**
 * RSA 密钥对生成选项。
 */
export interface RSAKeyGenOptions {
    /** 公钥指数，默认 65537；必须是不小于 3 的奇数。 */
    publicExponent?: bigint | number;
}
/**
 * RSA 加密与解密可用的填充方案。
 */
export type RSAEncryptionPadding = "pkcs1" | "oaep";
/**
 * RSA 签名与验签可用的填充方案。
 */
export type RSASignaturePadding = "pkcs1" | "pss";
/**
 * RSA 加密与解密选项。
 */
export interface RSAEncryptOptions {
    /** 默认 "oaep"。 */
    padding?: RSAEncryptionPadding;
    /** OAEP 摘要算法，默认 "SHA-256"（MGF1 使用同一哈希）。PKCS#1 v1.5 时忽略。 */
    hash?: HashAlgorithm | string;
}
/**
 * RSA 解密选项，字段与加密选项相同。
 */
export type RSADecryptOptions = RSAEncryptOptions;
/**
 * RSA 签名与验签选项。
 */
export interface RSASignOptions {
    /** 默认 "pkcs1"。 */
    padding?: RSASignaturePadding;
    /** 摘要算法，默认 "SHA-256"。 */
    hash?: HashAlgorithm | string;
    /** 仅 PSS 使用：盐长度（字节），默认等于摘要长度（SHA-256 为 32）。 */
    saltLength?: number;
}
/**
 * RSA 验签选项，字段与签名选项相同。
 */
export type RSAVerifyOptions = RSASignOptions;
/**
 * 经过解析与校验的内部 RSA 密钥结构。
 */
interface ParsedRSAKey {
    /**
     * 解析出的 RSA 公钥分量。
     */
    publicKey: RSAPublicKey;
    /**
     * 解析出的 RSA 私钥；仅含公钥时为 null。
     */
    privateKey: RSAPrivateKey | null;
}
/**
 * 可选的 RSA CRT 参数集合。
 */
interface CRTParts {
    /**
     * 可选的第一素因子 p。
     */
    p?: bigint;
    /**
     * 可选的第二素因子 q。
     */
    q?: bigint;
    /**
     * 可选的 CRT 指数 d mod (p-1)。
     */
    dp?: bigint;
    /**
     * 可选的 CRT 指数 d mod (q-1)。
     */
    dq?: bigint;
    /**
     * 可选的 CRT 系数 q^-1 mod p。
     */
    qi?: bigint;
}
/**
 * 补齐默认值后的规范化加密/解密选项。
 */
interface NormalizedEncryptOptions {
    /**
     * 规范化后的加密填充方案。
     */
    padding: RSAEncryptionPadding;
    /**
     * 规范化后的 OAEP 摘要算法。
     */
    hash: HashAlgorithm;
}
/**
 * 补齐默认值后的规范化签名/验签选项。
 */
interface NormalizedSignOptions {
    /**
     * 规范化后的签名填充方案。
     */
    padding: RSASignaturePadding;
    /**
     * 规范化后的消息摘要算法。
     */
    hash: HashAlgorithm;
    /**
     * 可选的 PSS 盐值长度（字节）。
     */
    saltLength?: number;
}
const DEFAULT_PUBLIC_EXPONENT = 65537n;
const MIN_KEY_SIZE = 512;
const MAX_KEY_SIZE = 16384;
const PKCS1_DIGEST_INFO_PREFIX: Record<HashAlgorithm, Uint8Array> = {
    /** SHA-1 摘要对应的 DigestInfo 编码前缀。 */
    "SHA-1": hexToBytes("3021300906052b0e03021a05000414"),
    /** SHA-256 摘要对应的 DigestInfo 编码前缀。 */
    "SHA-256": hexToBytes("3031300d060960864801650304020105000420"),
    /** SHA-384 摘要对应的 DigestInfo 编码前缀。 */
    "SHA-384": hexToBytes("3041300d060960864801650304020205000430"),
    /** SHA-512 摘要对应的 DigestInfo 编码前缀。 */
    "SHA-512": hexToBytes("3051300d060960864801650304020305000440")
};
/**
 * 校验 RSA 公开参数：模数与公钥指数均为大于 1 的奇数，且 `e < n`。
 * @param n RSA 模数。
 * @param e RSA 公钥指数。
 * @throws {RangeError} 模数或指数不满足范围与奇偶要求时抛出。
 */
function validatePublicNumbers(n: bigint, e: bigint): void {
    if (n <= 1n || (n & 1n) === 0n) {
        throw new RangeError("RSA 模数 n 必须是大于 1 的奇数。");
    }
    if (e <= 1n || (e & 1n) === 0n) {
        throw new RangeError("RSA 公钥指数 e 必须是大于 1 的奇数。");
    }
    if (e >= n) {
        throw new RangeError("RSA 公钥指数 e 必须小于模数 n。");
    }
}
/**
 * 规范化生成密钥时使用的公钥指数，省略时取 65537。
 * @param value 可选公钥指数。
 * @returns 不小于 3 的奇数公钥指数。
 * @throws {RangeError} 输入不是不小于 3 的奇数时抛出。
 */
function normalizePublicExponent(value: bigint | number | undefined): bigint {
    const e = value === undefined ? DEFAULT_PUBLIC_EXPONENT : toBigInt(value, "publicExponent");
    if (e < 3n || (e & 1n) === 0n) {
            throw new RangeError("RSA 公钥指数必须是不小于 3 的奇数。");
    }
    return e;
}
/**
 * 校验 RSA 密钥位数是否为 512 到 16384 之间且为 8 的倍数。
 * @param keySize 待校验的密钥位数。
 * @throws {RangeError} 密钥位数不合法时抛出。
 */
function validateKeySize(keySize: number): void {
    if (!Number.isInteger(keySize) || keySize < MIN_KEY_SIZE || keySize > MAX_KEY_SIZE || keySize % 8 !== 0) {
        throw new RangeError(`RSA keySize 必须是 ${MIN_KEY_SIZE} 到 ${MAX_KEY_SIZE} 之间且为 8 的倍数的整数。`);
    }
}
/**
 * 解码 JWK 的 Base64URLUInt 字段为无符号大整数。
 * @param value 待解码的字段值。
 * @param name 字段名，用于错误信息。
 * @returns 解码得到的大整数。
 * @throws {TypeError} 字段值不是字符串时抛出。
 * @throws {RangeError} 解码结果为空或编码非法时抛出。
 */
function decodeJwkUInt(value: unknown, name: string): bigint {
    if (typeof value !== "string") {
        throw new TypeError(`RSA JWK 字段 ${name} 必须是 Base64URL 字符串。`);
    }
    const bytes = base64UrlDecode(value);
    if (bytes.length === 0)
        throw new RangeError(`RSA JWK 字段 ${name} 不能为空。`);
    return bytesToBigInt(bytes);
}
/**
 * 校验私钥指数及 CRT/多素数参数的一致性，并构造规范化 RSA 私钥对象。
 * @param n RSA 模数。
 * @param e RSA 公钥指数。
 * @param d RSA 私钥指数。
 * @param crt 可选的 p、q、dp、dq、qi 参数。
 * @param otherPrimeInfos 可选的多素数额外 CRT 参数。
 * @returns 经过数学关系校验的 RSA 私钥。
 * @throws {RangeError} 某个分量范围无效时抛出。
 * @throws {Error} CRT、素因子乘积或指数关系不一致时抛出。
 */
function buildPrivateKey(n: bigint, e: bigint, d: bigint, crt: CRTParts, otherPrimeInfos?: readonly RSAOtherPrimeInfo[]): RSAPrivateKey {
    if (d <= 0n || d >= n) {
        throw new RangeError("RSA 私钥指数 d 必须满足 0 < d < n。");
    }
    const extras = otherPrimeInfos === undefined ? [] : otherPrimeInfos.map(
        /**
         * 复制额外素因子参数。
         * @param info 一组额外 CRT 参数。
         * @returns 与原记录独立的新对象。
         */
        (info) => ({
            /** 复制当前额外素因子的 CRT 分量。 */
            ...info
        })
    );
    const hasAnyCrt = crt.p !== undefined || crt.q !== undefined || crt.dp !== undefined ||
        crt.dq !== undefined || crt.qi !== undefined;
    if (!hasAnyCrt) {
        if (extras.length > 0) {
            throw new Error("多素数 RSA 私钥需要同时提供 p、q 及完整 CRT 参数。");
        }
        return {
            /** RSA 模数，为两个或多个大素数的乘积。 */
            n,
            /** RSA 公钥指数，通常为 65537。 */
            e,
            /** RSA 私钥指数，满足 `e * d ≡ 1 (mod λ(n))`。 */
            d
        };
    }
    if (crt.p === undefined || crt.q === undefined) {
        throw new Error("RSA 的 CRT 参数 p 与 q 必须同时提供。");
    }
    const p = crt.p;
    const q = crt.q;
    if (p <= 1n || q <= 1n || (p & 1n) === 0n || (q & 1n) === 0n) {
        throw new RangeError("RSA 的 p、q 必须是大于 1 的奇数。");
    }
    if (p === q) {
        throw new Error("RSA 的 p、q 与模数 n 不一致。");
    }
    let lambda: bigint;
    if (extras.length > 0) {
        const seen = new Set<string>([p.toString(16), q.toString(16)]);
        let product = p * q;
        let cumulative = p * q;
        lambda = lcm(p - 1n, q - 1n);
        for (const info of extras) {
            if (info.prime <= 1n || (info.prime & 1n) === 0n) {
                throw new RangeError("RSA otherPrimeInfos.prime 必须是大于 1 的奇数。");
            }
            const key = info.prime.toString(16);
            if (seen.has(key)) {
                throw new Error("RSA 其他素因子列表包含重复素因子。");
            }
            seen.add(key);
            if (info.exponent <= 0n || info.coefficient <= 0n) {
                throw new RangeError("RSA otherPrimeInfos 的 exponent 与 coefficient 必须大于 0。");
            }
            if (info.exponent !== mod(d, info.prime - 1n)) {
                throw new Error("RSA otherPrimeInfos.exponent 与 d mod (prime-1) 不一致。");
            }
            if (mod(info.coefficient * cumulative, info.prime) !== 1n) {
                throw new Error("RSA otherPrimeInfos.coefficient 与之前素因子乘积的逆不一致。");
            }
            product *= info.prime;
            cumulative *= info.prime;
            lambda = lcm(lambda, info.prime - 1n);
        }
        if (product !== n) {
            throw new Error("RSA 的素因子乘积与模数 n 不一致。");
        }
        if (mod(e * d, lambda) !== 1n) {
            throw new Error("RSA 私钥指数 d 与公钥指数 e、p、q 及多素数因子不一致。");
        }
    }
    else {
        if (p * q !== n) {
            throw new Error("RSA 的 p、q 与模数 n 不一致。");
        }
        lambda = lcm(p - 1n, q - 1n);
        if (mod(e * d, lambda) !== 1n) {
            throw new Error("RSA 私钥指数 d 与公钥指数 e、p、q 不一致。");
        }
    }
    const dp = mod(d, p - 1n);
    const dq = mod(d, q - 1n);
    const qi = modInv(q, p);
    if (crt.dp !== undefined && crt.dp !== dp) {
        throw new Error("RSA CRT 参数 dp 与 d mod (p-1) 不一致。");
    }
    if (crt.dq !== undefined && crt.dq !== dq) {
        throw new Error("RSA CRT 参数 dq 与 d mod (q-1) 不一致。");
    }
    if (crt.qi !== undefined && crt.qi !== qi) {
        throw new Error("RSA CRT 参数 qi 与 q^-1 mod p 不一致。");
    }
    if (extras.length > 0) {
        return {
            /** RSA 模数，为两个或多个大素数的乘积。 */
            n,
            /** RSA 公钥指数，通常为 65537。 */
            e,
            /** RSA 私钥指数，满足 `e * d ≡ 1 (mod λ(n))`。 */
            d,
            /** 可选的第一个素因子 p。 */
            p,
            /** 可选的第二个素因子 q。 */
            q,
            /** 可选的 CRT 指数 `d mod (p - 1)`。 */
            dp,
            /** 可选的 CRT 指数 `d mod (q - 1)`。 */
            dq,
            /** 可选的 CRT 系数 `q^-1 mod p`。 */
            qi,
            /** 多素数（version 1）私钥的额外因子；双素数密钥省略该字段。 */
            otherPrimeInfos: extras
        };
    }
    return {
        /** RSA 模数，为两个或多个大素数的乘积。 */
        n,
        /** RSA 公钥指数，通常为 65537。 */
        e,
        /** RSA 私钥指数，满足 `e * d ≡ 1 (mod λ(n))`。 */
        d,
        /** 可选的第一个素因子 p。 */
        p,
        /** 可选的第二个素因子 q。 */
        q,
        /** 可选的 CRT 指数 `d mod (p - 1)`。 */
        dp,
        /** 可选的 CRT 指数 `d mod (q - 1)`。 */
        dq,
        /** 可选的 CRT 系数 `q^-1 mod p`。 */
        qi
    };
}
/**
 * 从组件对象读取并验证 RSA 公钥或私钥分量。
 * @param obj 含 n、e 及可选私钥参数的对象。
 * @param isPrivate 为 true 时强制要求私钥，为 false 时仅保留公钥，省略时按是否存在 d 判断。
 * @returns 解析出的公钥与可选私钥。
 */
function parseComponentsObject(obj: Record<string, any>, isPrivate?: boolean): ParsedRSAKey {
    if (obj.n === undefined || obj.e === undefined) {
        throw new TypeError("RSA 密钥缺少模数 n 或公钥指数 e。");
    }
    const n = toBigInt(obj.n, "n");
    const e = toBigInt(obj.e, "e");
    validatePublicNumbers(n, e);
    const hasD = obj.d !== undefined && obj.d !== null;
    if (isPrivate === true && !hasD) {
        throw new Error("RSA 私钥缺少参数 d。");
    }
    const wantPrivate = isPrivate === true || (isPrivate === undefined && hasD);
    const publicKey: RSAPublicKey = {
        /** RSA 模数，为两个或多个大素数的乘积。 */
        n,
        /** RSA 公钥指数，通常为 65537。 */
        e
    };
    if (!wantPrivate)
        return {
            /** 解析出的 RSA 公钥分量。 */
            publicKey,
            /** 解析出的 RSA 私钥；仅含公钥时为 null。 */
            privateKey: null
        };
    const d = toBigInt(obj.d, "d");
    /**
     * 读取可选的 CRT 分量并转换为大整数；字段缺失或为 null 时返回 undefined。
     * @param name 要读取的 CRT 字段名。
     * @returns 对应的大整数分量或 undefined。
     */
    const optional = (name: keyof CRTParts): bigint | undefined => {
        const value = obj[name];
        return value === undefined || value === null ? undefined : toBigInt(value, name);
    };
    let otherPrimeInfos: RSAOtherPrimeInfo[] | undefined;
    if (obj.otherPrimeInfos !== undefined && obj.otherPrimeInfos !== null) {
        if (!Array.isArray(obj.otherPrimeInfos)) {
            throw new TypeError("RSA otherPrimeInfos 必须是数组。");
        }
        if (obj.otherPrimeInfos.length > 0) {
            otherPrimeInfos = obj.otherPrimeInfos.map(
                /**
                 * 验证并转换额外素因子组件。
                 * @param entry 待导入的组件对象。
                 * @param index 组件下标，用于定位错误。
                 * @returns 各分量均为大整数的 CRT 记录。
                 */
                (entry: unknown, index: number) => {
                    if (entry === null || typeof entry !== "object") {
                        throw new TypeError(`RSA otherPrimeInfos[${index}] 必须是对象。`);
                    }
                    const record = entry as Record<string, unknown>;
                    if (record.prime === undefined || record.exponent === undefined || record.coefficient === undefined) {
                        throw new TypeError(`RSA otherPrimeInfos[${index}] 缺少 prime / exponent / coefficient。`);
                    }
                    return {
                        /** 额外的 RSA 素因子。 */
                        prime: toBigInt(record.prime as BigIntLike, `otherPrimeInfos[${index}].prime`),
                        /** 该素因子对应的 CRT 指数。 */
                        exponent: toBigInt(record.exponent as BigIntLike, `otherPrimeInfos[${index}].exponent`),
                        /** 合并该素因子分量时使用的 CRT 系数。 */
                        coefficient: toBigInt(record.coefficient as BigIntLike, `otherPrimeInfos[${index}].coefficient`)
                    };
                }
            );
        }
    }
    const privateKey = buildPrivateKey(n, e, d, {
        /** 可选的第一素因子 p。 */
        p: optional("p"),
        /** 可选的第二素因子 q。 */
        q: optional("q"),
        /** 可选的 CRT 指数 d mod (p-1)。 */
        dp: optional("dp"),
        /** 可选的 CRT 指数 d mod (q-1)。 */
        dq: optional("dq"),
        /** 可选的 CRT 系数 q^-1 mod p。 */
        qi: optional("qi")
    }, otherPrimeInfos);
    return {
        /** 解析出的 RSA 公钥分量。 */
        publicKey,
        /** 解析出的 RSA 私钥；仅含公钥时为 null。 */
        privateKey
    };
}
/**
 * 从 RSA JWK 对象解码并验证公钥或私钥分量，包括可选 CRT 字段与 `oth` 多素数列表。
 * @param obj 待解析的 RSA JWK 对象。
 * @param isPrivate 为 true 时强制要求私钥，为 false 时仅保留公钥，省略时按是否存在 d 判断。
 * @returns 解析出的公钥与可选私钥。
 */
function parseJwkObject(obj: Record<string, any>, isPrivate?: boolean): ParsedRSAKey {
    if (obj.kty !== "RSA") {
        throw new Error(`不支持的 JWK kty：“${String(obj.kty)}”，期望 “RSA”。`);
    }
    const n = decodeJwkUInt(obj.n, "n");
    const e = decodeJwkUInt(obj.e, "e");
    validatePublicNumbers(n, e);
    const hasD = obj.d !== undefined && obj.d !== null;
    if (isPrivate === true && !hasD) {
        throw new Error("RSA 私钥 JWK 缺少字段 d。");
    }
    const wantPrivate = isPrivate === true || (isPrivate === undefined && hasD);
    const publicKey: RSAPublicKey = {
        /** RSA 模数，为两个或多个大素数的乘积。 */
        n,
        /** RSA 公钥指数，通常为 65537。 */
        e
    };
    if (!wantPrivate)
        return {
            /** 解析出的 RSA 公钥分量。 */
            publicKey,
            /** 解析出的 RSA 私钥；仅含公钥时为 null。 */
            privateKey: null
        };
    const d = decodeJwkUInt(obj.d, "d");
    /**
     * 解码可选的 Base64URLUInt CRT 字段；缺失或为 null 时返回 undefined。
     * @param name 要读取的 JWK CRT 字段名。
     * @returns 对应的大整数分量或 undefined。
     */
    const optional = (name: keyof CRTParts): bigint | undefined => {
        const value = obj[name];
        return value === undefined || value === null ? undefined : decodeJwkUInt(value, name);
    };
    let otherPrimeInfos: RSAOtherPrimeInfo[] | undefined;
    if (obj.oth !== undefined && obj.oth !== null) {
        if (!Array.isArray(obj.oth)) {
            throw new TypeError("RSA JWK 的 oth 必须是数组。");
        }
        if (obj.oth.length > 0) {
            otherPrimeInfos = obj.oth.map(
                /**
                 * 解码 JWK 的额外素因子条目。
                 * @param entry 待检查的 oth 条目。
                 * @param index 条目下标，用于定位错误。
                 * @returns 由 r、d、t 解码的 CRT 参数。
                 */
                (entry: unknown, index: number) => {
                    if (entry === null || typeof entry !== "object") {
                        throw new TypeError(`RSA JWK oth[${index}] 必须是对象。`);
                    }
                    const record = entry as Record<string, unknown>;
                    return {
                        /** 额外的 RSA 素因子。 */
                        prime: decodeJwkUInt(record.r, `oth[${index}].r`),
                        /** 该素因子对应的 CRT 指数。 */
                        exponent: decodeJwkUInt(record.d, `oth[${index}].d`),
                        /** 合并该素因子分量时使用的 CRT 系数。 */
                        coefficient: decodeJwkUInt(record.t, `oth[${index}].t`)
                    };
                }
            );
        }
    }
    const privateKey = buildPrivateKey(n, e, d, {
        /** 可选的第一素因子 p。 */
        p: optional("p"),
        /** 可选的第二素因子 q。 */
        q: optional("q"),
        /** 可选的 CRT 指数 d mod (p-1)。 */
        dp: optional("dp"),
        /** 可选的 CRT 指数 d mod (q-1)。 */
        dq: optional("dq"),
        /** 可选的 CRT 系数 q^-1 mod p。 */
        qi: optional("qi")
    }, otherPrimeInfos);
    return {
        /** 解析出的 RSA 公钥分量。 */
        publicKey,
        /** 解析出的 RSA 私钥；仅含公钥时为 null。 */
        privateKey
    };
}
/**
 * 根据是否存在 `kty` 字段区分 JWK 与组件对象并解析 RSA 密钥。
 * @param obj 待解析的密钥对象。
 * @param isPrivate 可选的私钥强制策略。
 * @returns 解析出的公钥与可选私钥。
 */
function parseKeyObject(obj: Record<string, any>, isPrivate?: boolean): ParsedRSAKey {
    if (obj.kty !== undefined) {
        if (typeof obj.kty !== "string")
            throw new TypeError("RSA JWK 的 kty 必须是字符串。");
        return parseJwkObject(obj, isPrivate);
    }
    return parseComponentsObject(obj, isPrivate);
}
/**
 * 解析 RSA 密钥、JWK、密钥对或组件输入，并核对密钥对中公钥与私钥是否匹配。
 * @param input 待解析的 RSA 密钥输入。
 * @param isPrivate 可选的私钥强制策略。
 * @returns 规范化后的公钥与可选私钥。
 * @throws {TypeError} 输入不是对象或结构非法时抛出。
 * @throws {Error} 密钥对不一致或缺少所需私钥时抛出。
 */
function parseKeyInput(input: RSAKeyInput, isPrivate?: boolean): ParsedRSAKey {
    if (input === null || typeof input !== "object") {
        throw new TypeError("RSA 密钥必须是对象。");
    }
    const obj = input as Record<string, any>;
    if (obj.publicKey !== undefined && obj.publicKey !== null) {
        const publicParsed = parseKeyObject(obj.publicKey, false);
        const hasPrivateObject = obj.privateKey !== undefined && obj.privateKey !== null;
        if (isPrivate === true && !hasPrivateObject) {
            throw new Error("RSA 密钥对缺少私钥。");
        }
        if (hasPrivateObject && isPrivate !== false) {
            const privateParsed = parseKeyObject(obj.privateKey, true);
            if (!privateParsed.privateKey)
                throw new Error("RSA 密钥对缺少私钥。");
            if (privateParsed.publicKey.n !== publicParsed.publicKey.n ||
                privateParsed.publicKey.e !== publicParsed.publicKey.e) {
                throw new Error("RSA 密钥对中的公钥与私钥不一致。");
            }
            return {
                /** 解析出的 RSA 公钥分量。 */
                publicKey: publicParsed.publicKey,
                /** 解析出的 RSA 私钥；仅含公钥时为 null。 */
                privateKey: privateParsed.privateKey
            };
        }
        return {
            /** 解析出的 RSA 公钥分量。 */
            publicKey: publicParsed.publicKey,
            /** 解析出的 RSA 私钥；仅含公钥时为 null。 */
            privateKey: null
        };
    }
    return parseKeyObject(obj, isPrivate);
}
/**
 * 尝试识别 RSA 加密填充方案的各种名称与别名，不识别时返回 null。
 * @param value 用户提供的填充名称。
 * @returns 规范化填充方案或 null。
 */
function tryEncryptionPadding(value: string): RSAEncryptionPadding | null {
    const key = value.trim().toLowerCase().replace(/[\s_#.\-]/g, "");
    if (key === "pkcs1" || key === "pkcs1v15" || key === "rsapkcs1v15" || key === "rsaespkcs1v15")
        return "pkcs1";
    if (key === "oaep" || key === "rsaoaep" || key === "rsaesoaep")
        return "oaep";
    return null;
}
/**
 * 尝试识别 `RSAES-OAEP` 与哈希组合的别名，例如 `RSA-OAEP-SHA256`。
 * @param value 待识别的选项字符串。
 * @returns 对应的摘要算法或 null。
 */
function tryOaepHashAlias(value: string): HashAlgorithm | null {
    const key = value.trim().toUpperCase().replace(/[-_\s]/g, "");
    const match = /^(?:RSA)?OAEP(?:SHA)?(1|160|256|384|512)$/.exec(key);
    if (!match)
        return null;
    if (match[1] === "1" || match[1] === "160")
        return "SHA-1";
    return `SHA-${match[1]}` as HashAlgorithm;
}
/**
 * 校验并规范化 RSA 加密填充名称。
 * @param value 待识别填充名称。
 * @returns 规范化填充方案。
 * @throws {RangeError} 填充方案不受支持时抛出。
 */
function normalizeEncryptionPadding(value: string): RSAEncryptionPadding {
    const padding = tryEncryptionPadding(value);
    if (padding === null) {
        throw new RangeError(`不支持的 RSA 加密填充：“${String(value)}”。支持 "pkcs1" 与 "oaep"。`);
    }
    return padding;
}
/**
 * 将字符串简写或配置对象规范化为 RSA 加密/解密选项，默认 OAEP-SHA-256。
 * @param options 可选的配置对象、填充名称、哈希名称或组合别名。
 * @returns 规范化后的填充方案与哈希算法。
 */
function normalizeEncryptOptions(options?: RSAEncryptOptions | RSAEncryptionPadding | HashAlgorithm | string): NormalizedEncryptOptions {
    let padding: RSAEncryptionPadding = "oaep";
    let hash: HashAlgorithm = "SHA-256";
    if (typeof options === "string") {
        const paddingName = tryEncryptionPadding(options);
        if (paddingName !== null) {
            padding = paddingName;
        }
        else {
            const oaepHash = tryOaepHashAlias(options);
            hash = oaepHash ?? normalizeHashAlgorithm(options);
            padding = "oaep";
        }
    }
    else if (options !== undefined && options !== null) {
        if (typeof options !== "object") {
            throw new TypeError("RSA 加密选项必须是字符串或选项对象。");
        }
        if (options.padding !== undefined)
            padding = normalizeEncryptionPadding(options.padding);
        if (options.hash !== undefined)
            hash = normalizeHashAlgorithm(options.hash);
    }
    return {
        /** 规范化后的加密填充方案。 */
        padding,
        /** 规范化后的 OAEP 摘要算法。 */
        hash
    };
}
/**
 * 尝试识别 RSA 签名填充方案的各种名称与别名，不识别时返回 null。
 * @param value 用户提供的签名填充名称。
 * @returns 规范化签名填充方案或 null。
 */
function trySignaturePadding(value: string): RSASignaturePadding | null {
    const key = value.trim().toLowerCase().replace(/[\s_#.\-]/g, "");
    if (key === "pkcs1" || key === "pkcs1v15" || key === "rsapkcs1v15" ||
        key === "rsassapkcs1v15" || key === "pkcs1v15sign") {
        return "pkcs1";
    }
    if (key === "pss" || key === "rsapss" || key === "rsassapss" || key === "pkcs1pss")
        return "pss";
    return null;
}
/**
 * 校验并规范化 RSA 签名填充名称。
 * @param value 待识别签名填充名称。
 * @returns 规范化签名填充方案。
 * @throws {RangeError} 签名填充方案不受支持时抛出。
 */
function normalizeSignaturePadding(value: string): RSASignaturePadding {
    const padding = trySignaturePadding(value);
    if (padding === null) {
        throw new RangeError(`不支持的 RSA 签名填充：“${String(value)}”。支持 "pkcs1" 与 "pss"。`);
    }
    return padding;
}
/**
 * 将字符串简写或配置对象规范化为 RSA 签名/验签选项，默认 PKCS#1 v1.5 与 SHA-256。
 * @param options 可选的配置对象、填充名称或哈希名称。
 * @returns 规范化后的填充方案、哈希算法与可选盐长度。
 * @throws {RangeError} PSS 盐长度不是非负整数时抛出。
 */
function normalizeSignOptions(options?: RSASignOptions | RSASignaturePadding | HashAlgorithm | string): NormalizedSignOptions {
    let padding: RSASignaturePadding = "pkcs1";
    let hash: HashAlgorithm = "SHA-256";
    let saltLength: number | undefined;
    if (typeof options === "string") {
        const paddingName = trySignaturePadding(options);
        if (paddingName !== null) {
            padding = paddingName;
        }
        else {
            hash = normalizeHashAlgorithm(options);
            padding = "pkcs1";
        }
    }
    else if (options !== undefined && options !== null) {
        if (typeof options !== "object") {
            throw new TypeError("RSA 签名选项必须是字符串或选项对象。");
        }
        if (options.padding !== undefined)
            padding = normalizeSignaturePadding(options.padding);
        if (options.hash !== undefined)
            hash = normalizeHashAlgorithm(options.hash);
        saltLength = options.saltLength;
    }
    if (saltLength !== undefined && (!Number.isInteger(saltLength) || saltLength < 0)) {
        throw new RangeError("RSA PSS 的 saltLength 必须是非负整数。");
    }
    return {
        /** 规范化后的签名填充方案。 */
        padding,
        /** 规范化后的消息摘要算法。 */
        hash,
        /** 可选的 PSS 盐值长度（字节）。 */
        saltLength
    };
}
/**
 * 按 PKCS#1 MGF1 使用指定哈希生成所需长度的掩码。
 * @param hash MGF1 使用的哈希算法。
 * @param seed 掩码生成种子。
 * @param length 输出掩码字节长度。
 * @returns 指定长度的掩码字节。
 * @throws {RangeError} 计数器超过 32 位上限时抛出。
 */
function mgf1(hash: HashAlgorithm, seed: Uint8Array, length: number): Uint8Array {
    const hashLength = hashOutputLength(hash);
    const output = new Uint8Array(length);
    let offset = 0;
    let counter = 0;
    while (offset < length) {
        if (counter > 0xffffffff)
            throw new RangeError("MGF1 输出过长。");
        const counterBytes = Uint8Array.of((counter >>> 24) & 0xff, (counter >>> 16) & 0xff, (counter >>> 8) & 0xff, counter & 0xff);
        const block = hashBytes(hash, concatBytes(seed, counterBytes));
        const chunkLength = Math.min(hashLength, length - offset);
        output.set(block.subarray(0, chunkLength), offset);
        offset += chunkLength;
        counter++;
    }
    return output;
}
/**
 * 按 PKCS#1 OAEP 使用空标签将明文编码为与模数等长的加密块 EM。
 * @param message 待加密明文。
 * @param k RSA 模数字节长度。
 * @param hash OAEP 与 MGF1 使用的哈希算法。
 * @returns 长度为 k 的 OAEP 编码块 EM。
 * @throws {RangeError} 模数长度不足或明文超出 OAEP 容量时抛出。
 */
function oaepEncode(message: Uint8Array, k: number, hash: HashAlgorithm): Uint8Array {
    const hashLength = hashOutputLength(hash);
    if (k < 2 * hashLength + 2) {
        throw new RangeError(`RSA 模数长度 ${k} 字节不足以使用 OAEP-${hash}（至少需要 ${2 * hashLength + 2} 字节）。`);
    }
    const maxMessageLength = k - 2 * hashLength - 2;
    if (message.length > maxMessageLength) {
        throw new RangeError(`OAEP-${hash} 明文过长：最多 ${maxMessageLength} 字节，实际 ${message.length} 字节。`);
    }
    const labelHash = hashBytes(hash, new Uint8Array(0));
    const dbLength = k - hashLength - 1;
    const db = new Uint8Array(dbLength);
    db.set(labelHash, 0);
    db[dbLength - message.length - 1] = 0x01;
    db.set(message, dbLength - message.length);
    const seed = randomBytes(hashLength);
    const dbMask = mgf1(hash, seed, dbLength);
    const maskedDB = new Uint8Array(dbLength);
    for (let i = 0; i < dbLength; i++)
        maskedDB[i] = db[i] ^ dbMask[i];
    const seedMask = mgf1(hash, maskedDB, hashLength);
    const maskedSeed = new Uint8Array(hashLength);
    for (let i = 0; i < hashLength; i++)
        maskedSeed[i] = seed[i] ^ seedMask[i];
    return concatBytes(Uint8Array.of(0), maskedSeed, maskedDB);
}
/**
 * 校验并解码 PKCS#1 OAEP 编码块，提取原始明文。
 * @param em 解密还原得到的编码块 EM。
 * @param k RSA 模数字节长度。
 * @param hash OAEP 与 MGF1 使用的哈希算法。
 * @returns 解码还原的明文。
 * @throws {Error} 块长度、标签哈希、分隔符或填充无效时抛出。
 */
function oaepDecode(em: Uint8Array, k: number, hash: HashAlgorithm): Uint8Array {
    const hashLength = hashOutputLength(hash);
    /**
     * 以统一错误信息拒绝无效 OAEP 填充。
     * @returns 不会正常返回。
     * @throws {Error} 调用时始终抛出。
     */
    const fail = (): never => {
        throw new Error("RSA OAEP 解密失败：密文无效或填充错误。");
    };
    if (k < 2 * hashLength + 2 || em.length !== k || em[0] !== 0x00)
        return fail();
    const maskedSeed = em.subarray(1, 1 + hashLength);
    const maskedDB = em.subarray(1 + hashLength);
    const dbLength = k - hashLength - 1;
    const seedMask = mgf1(hash, maskedDB, hashLength);
    const seed = new Uint8Array(hashLength);
    for (let i = 0; i < hashLength; i++)
        seed[i] = maskedSeed[i] ^ seedMask[i];
    const dbMask = mgf1(hash, seed, dbLength);
    const db = new Uint8Array(dbLength);
    for (let i = 0; i < dbLength; i++)
        db[i] = maskedDB[i] ^ dbMask[i];
    const labelHash = hashBytes(hash, new Uint8Array(0));
    if (!equalBytes(db.subarray(0, hashLength), labelHash))
        return fail();
    let index = hashLength;
    while (index < dbLength && db[index] === 0x00)
        index++;
    if (index >= dbLength || db[index] !== 0x01)
        return fail();
    return db.slice(index + 1);
}
/**
 * 按 PKCS#1 v1.5 类型 2 填充将明文编码为模数长度的加密块 EM。
 * @param message 待加密明文。
 * @param k RSA 模数字节长度。
 * @returns 以 `00 02 || 非零随机填充 || 00 || 明文` 组织的编码块。
 * @throws {RangeError} 模数过短或明文超过最大长度时抛出。
 */
function pkcs1EncryptEncode(message: Uint8Array, k: number): Uint8Array {
    if (k < 11 || message.length > k - 11) {
        throw new RangeError(`PKCS#1 v1.5 明文过长：最多 ${Math.max(0, k - 11)} 字节，实际 ${message.length} 字节。`);
    }
    const psLength = k - message.length - 3;
    const em = new Uint8Array(k);
    em[1] = 0x02;
    em.set(randomNonZeroBytes(psLength), 2);
    em[2 + psLength] = 0x00;
    em.set(message, 3 + psLength);
    return em;
}
/**
 * 校验 PKCS#1 v1.5 类型 2 编码块并取出明文。
 * @param em 解密还原得到的编码块 EM。
 * @returns 去除填充后的明文。
 * @throws {Error} 块类型、长度或分隔符无效时抛出。
 */
function pkcs1DecryptDecode(em: Uint8Array): Uint8Array {
    if (em.length < 11 || em[0] !== 0x00 || em[1] !== 0x02) {
        throw new Error("RSA PKCS#1 v1.5 解密失败：密文无效或填充错误。");
    }
    let separator = -1;
    for (let i = 2; i < em.length; i++) {
        if (em[i] === 0x00) {
            separator = i;
            break;
        }
    }
    if (separator < 10) {
        throw new Error("RSA PKCS#1 v1.5 解密失败：密文无效或填充错误。");
    }
    return em.slice(separator + 1);
}
/**
 * 按 RSASSA-PKCS1-v1_5 构造包含 DigestInfo 的签名编码块 EM。
 * @param message 待签名消息。
 * @param hash 消息摘要算法。
 * @param emLength 模数对应的编码块字节长度。
 * @returns 长度为 `emLength` 的签名编码块。
 * @throws {RangeError} 模数过短无法容纳 DigestInfo 时抛出。
 */
function emsaPkcs1Encode(message: Uint8Array, hash: HashAlgorithm, emLength: number): Uint8Array {
    const digest = hashBytes(hash, message);
    const prefix = PKCS1_DIGEST_INFO_PREFIX[hash];
    const tLength = prefix.length + digest.length;
    if (emLength < tLength + 11) {
        throw new RangeError(`RSA 模数过短，无法生成 ${hash} 的 PKCS#1 v1.5 签名。`);
    }
    const em = new Uint8Array(emLength);
    em[0] = 0x00;
    em[1] = 0x01;
    em.fill(0xff, 2, emLength - tLength - 1);
    em[emLength - tLength - 1] = 0x00;
    em.set(prefix, emLength - tLength);
    em.set(digest, emLength - digest.length);
    return em;
}
/**
 * 按 RSASSA-PSS 使用随机盐将消息哈希编码为规定的编码块 EM。
 * @param message 待签名消息。
 * @param hash PSS 使用的哈希算法。
 * @param emBits 模数位数减一后的编码位数上限。
 * @param saltLength 随机盐的字节长度。
 * @returns 以 0xbc 结尾的 PSS 编码块。
 * @throws {RangeError} 模数过短无法容纳指定盐长度时抛出。
 */
function pssEncode(message: Uint8Array, hash: HashAlgorithm, emBits: number, saltLength: number): Uint8Array {
    const hashLength = hashOutputLength(hash);
    const emLength = Math.ceil(emBits / 8);
    if (emLength < hashLength + saltLength + 2) {
        throw new RangeError(`RSA 模数过短，无法生成 PSS-${hash}（saltLength=${saltLength}）签名。`);
    }
    const messageHash = hashBytes(hash, message);
    const salt = randomBytes(saltLength);
    const h = hashBytes(hash, concatBytes(new Uint8Array(8), messageHash, salt));
    const dbLength = emLength - hashLength - 1;
    const db = new Uint8Array(dbLength);
    db[dbLength - saltLength - 1] = 0x01;
    db.set(salt, dbLength - saltLength);
    const dbMask = mgf1(hash, h, dbLength);
    const maskedDB = new Uint8Array(dbLength);
    for (let i = 0; i < dbLength; i++)
        maskedDB[i] = db[i] ^ dbMask[i];
    const unusedBits = 8 * emLength - emBits;
    if (unusedBits > 0) {
        maskedDB[0] &= 0xff >>> unusedBits;
    }
    return concatBytes(maskedDB, h, Uint8Array.of(0xbc));
}
/**
 * 校验 RSASSA-PSS 编码块的尾字节、屏蔽位、盐长度及消息哈希是否一致。
 * @param message 被验证的消息。
 * @param hash PSS 使用的哈希算法。
 * @param em 从签名还原得到的编码块 EM。
 * @param emBits 模数位数减一后的编码位数上限。
 * @param saltLength 期望的盐值字节长度。
 * @returns 编码结构合法且哈希匹配时为 true。
 */
function pssVerify(message: Uint8Array, hash: HashAlgorithm, em: Uint8Array, emBits: number, saltLength: number): boolean {
    const hashLength = hashOutputLength(hash);
    const emLength = Math.ceil(emBits / 8);
    if (em.length !== emLength || emLength < hashLength + saltLength + 2)
        return false;
    if (em[em.length - 1] !== 0xbc)
        return false;
    const dbLength = emLength - hashLength - 1;
    const maskedDB = em.slice(0, dbLength);
    const h = em.subarray(dbLength, dbLength + hashLength);
    const unusedBits = 8 * emLength - emBits;
    if (unusedBits > 0) {
        const topMask = (0xff << (8 - unusedBits)) & 0xff;
        if ((maskedDB[0] & topMask) !== 0)
            return false;
    }
    const dbMask = mgf1(hash, h, dbLength);
    const db = new Uint8Array(dbLength);
    for (let i = 0; i < dbLength; i++)
        db[i] = maskedDB[i] ^ dbMask[i];
    if (unusedBits > 0) {
        db[0] &= 0xff >>> unusedBits;
    }
    let index = 0;
    while (index < dbLength && db[index] === 0x00)
        index++;
    if (index >= dbLength || db[index] !== 0x01)
        return false;
    const actualSaltLength = dbLength - index - 1;
    if (actualSaltLength !== saltLength)
        return false;
    const salt = db.subarray(index + 1);
    const messageHash = hashBytes(hash, message);
    const hPrime = hashBytes(hash, concatBytes(new Uint8Array(8), messageHash, salt));
    return equalBytes(h, hPrime);
}
/**
 * 断言参数是字节数组并原样返回，供 RSA 公开方法校验输入。
 * @param value 待校验值。
 * @param name 用于错误信息的参数名称。
 * @returns 已确认类型的字节数组。
 * @throws {TypeError} 值不是 `Uint8Array` 时抛出。
 */
function ensureBytes(value: unknown, name: string): Uint8Array {
    if (!(value instanceof Uint8Array)) {
        throw new TypeError(`${name} 必须是 Uint8Array。`);
    }
    return value;
}
/**
 * 将 RSA 公私钥分量编码为 Base64URLUInt 形式的私钥 JWK，包含可选 CRT 与 `oth` 参数。
 * @param publicKey 用于提供 n、e 的公钥分量。
 * @param privateKey 要导出的私钥分量。
 * @returns 包含私钥参数的 RSA JWK。
 */
function encodePrivateJwk(publicKey: RSAPublicKey, privateKey: RSAPrivateKey): RSAPrivateKeyJwk {
    const jwk: {
        /**
         * JWK 密钥类型，固定为 `"RSA"`。
         */
        kty: "RSA";
        /**
         * Base64URLUInt 编码的模数。
         */
        n: string;
        /**
         * Base64URLUInt 编码的公钥指数。
         */
        e: string;
        /**
         * Base64URLUInt 编码的私钥指数。
         */
        d: string;
        /**
         * 可选的 Base64URLUInt 编码第一素因子。
         */
        p?: string;
        /**
         * 可选的 Base64URLUInt 编码第二素因子。
         */
        q?: string;
        /**
         * 可选的 Base64URLUInt 编码 CRT 指数 dp。
         */
        dp?: string;
        /**
         * 可选的 Base64URLUInt 编码 CRT 指数 dq。
         */
        dq?: string;
        /**
         * 可选的 Base64URLUInt 编码 CRT 系数 qi。
         */
        qi?: string;
        /**
         * 可选的多素数额外因子 JWK 数组。
         */
        oth?: RSAOtherPrimeInfoJwk[];
    } = {
        /** JWK 密钥类型，固定为 `"RSA"`。 */
        kty: "RSA",
        /** Base64URLUInt 编码的模数。 */
        n: base64UrlEncode(bigIntToBytes(publicKey.n)),
        /** Base64URLUInt 编码的公钥指数。 */
        e: base64UrlEncode(bigIntToBytes(publicKey.e)),
        /** Base64URLUInt 编码的私钥指数。 */
        d: base64UrlEncode(bigIntToBytes(privateKey.d))
    };
    if (privateKey.p !== undefined)
        jwk.p = base64UrlEncode(bigIntToBytes(privateKey.p));
    if (privateKey.q !== undefined)
        jwk.q = base64UrlEncode(bigIntToBytes(privateKey.q));
    if (privateKey.dp !== undefined)
        jwk.dp = base64UrlEncode(bigIntToBytes(privateKey.dp));
    if (privateKey.dq !== undefined)
        jwk.dq = base64UrlEncode(bigIntToBytes(privateKey.dq));
    if (privateKey.qi !== undefined)
        jwk.qi = base64UrlEncode(bigIntToBytes(privateKey.qi));
    if (privateKey.otherPrimeInfos !== undefined && privateKey.otherPrimeInfos.length > 0) {
        jwk.oth = privateKey.otherPrimeInfos.map(
            /**
             * 编码 JWK 额外素因子条目。
             * @param info 一组额外 CRT 参数。
             * @returns 以 Base64URL 表示各分量的 oth 条目。
             */
            (info) => ({
                /** 以 Base64URL 编码的额外素因子。 */
                r: base64UrlEncode(bigIntToBytes(info.prime)),
                /** 以 Base64URL 编码的额外素因子 CRT 指数。 */
                d: base64UrlEncode(bigIntToBytes(info.exponent)),
                /** Base64URLUInt 编码的 CRT 系数。 */
                t: base64UrlEncode(bigIntToBytes(info.coefficient))
            })
        );
    }
    return jwk;
}
/**
 * 深复制 RSA 私钥分量及其额外素因子数组，防止外部修改内部状态。
 * @param privateKey 待复制的 RSA 私钥。
 * @returns 独立的新私钥对象。
 */
function clonePrivateKey(privateKey: RSAPrivateKey): RSAPrivateKey {
    const clone: {
        /**
         * RSA 模数。
         */
        n: bigint;
        /**
         * RSA 公钥指数。
         */
        e: bigint;
        /**
         * RSA 私钥指数。
         */
        d: bigint;
        /**
         * 可选的第一素因子。
         */
        p?: bigint;
        /**
         * 可选的第二素因子。
         */
        q?: bigint;
        /**
         * 可选的 CRT 指数 dp。
         */
        dp?: bigint;
        /**
         * 可选的 CRT 指数 dq。
         */
        dq?: bigint;
        /**
         * 可选的 CRT 系数 qi。
         */
        qi?: bigint;
        /**
         * 可选的多素数扩展 CRT 参数副本。
         */
        otherPrimeInfos?: RSAOtherPrimeInfo[];
    } = {
        /** RSA 模数。 */
        n: privateKey.n,
        /** RSA 公钥指数。 */
        e: privateKey.e,
        /** RSA 私钥指数。 */
        d: privateKey.d
    };
    if (privateKey.p !== undefined)
        clone.p = privateKey.p;
    if (privateKey.q !== undefined)
        clone.q = privateKey.q;
    if (privateKey.dp !== undefined)
        clone.dp = privateKey.dp;
    if (privateKey.dq !== undefined)
        clone.dq = privateKey.dq;
    if (privateKey.qi !== undefined)
        clone.qi = privateKey.qi;
    if (privateKey.otherPrimeInfos !== undefined && privateKey.otherPrimeInfos.length > 0) {
        clone.otherPrimeInfos = privateKey.otherPrimeInfos.map(
            /**
             * 复制额外素因子参数。
             * @param info 一组额外 CRT 参数。
             * @returns 与原记录独立的新对象。
             */
            (info) => ({
                /** 复制当前额外素因子的 CRT 分量。 */
                ...info
            })
        );
    }
    return clone;
}
/**
 * RSA 非对称算法类。
 *
 * 构造方式：
 * - `new RSA()`：生成 2048 位密钥对（等价于 `new RSA(2048)`）；
 * - `new RSA(1024, { publicExponent: 65537 })`：生成指定大小密钥对；
 * - `new RSA(key)` / `new RSA(key, true)`：导入组件、JWK 或密钥对（仅公钥时只能加密与验签）。
 */
export class RSA {
    /**
     * 当前 RSA 模数的二进制位长。
     */
    public readonly keySize: number;
    /**
     * 当前实例的 RSA 公钥分量。
     */
    public readonly publicKey: RSAPublicKey;
    /**
     * 当前实例的 RSA 私钥分量；仅公钥实例时为 null。
     */
    public readonly privateKey: RSAPrivateKey | null;
    /**
     * 生成默认 2048 位 RSA 密钥对并初始化实例。
     */
    public constructor();
    /**
     * 生成指定长度的 RSA 密钥对并初始化实例。
     * @param keySize 模数位长（512 到 16384 且为 8 的倍数）。
     * @param options 可选的公钥指数等密钥生成选项。
     */
    public constructor(keySize: number, options?: RSAKeyGenOptions);
    /**
     * 从密钥组件、JWK 或密钥对导入 RSA 密钥。
     * @param key 可导入的 RSA 公钥、私钥、密钥对、组件或 JWK。
     * @param isPrivate 为 false 时仅保留公钥，为 true 时要求私钥存在。
     */
    public constructor(key: RSAKeyInput, isPrivate?: boolean);
    /**
     * 按传入参数类型选择生成默认密钥、生成指定位长密钥或导入已有密钥。
     * @param arg 可选的模数位长或 RSA 密钥输入。
     * @param optionsOrIsPrivate 可选的生成选项，或导入时的私钥策略标志。
     */
    public constructor(arg?: number | RSAKeyInput, optionsOrIsPrivate?: RSAKeyGenOptions | boolean) {
        if (arg === undefined) {
            const pair = RSA.generateKeyPair(2048);
            this.publicKey = {
                /** RSA 模数，为两个或多个大素数的乘积。 */
                n: pair.publicKey.n,
                /** RSA 公钥指数，通常为 65537。 */
                e: pair.publicKey.e
            };
            this.privateKey = clonePrivateKey(pair.privateKey);
            this.keySize = bitLength(pair.publicKey.n);
        }
        else if (typeof arg === "number") {
            const options = typeof optionsOrIsPrivate === "object" && optionsOrIsPrivate !== null
                ? optionsOrIsPrivate
                : {};
            const pair = RSA.generateKeyPair(arg, options);
            this.publicKey = {
                /** RSA 模数，为两个或多个大素数的乘积。 */
                n: pair.publicKey.n,
                /** RSA 公钥指数，通常为 65537。 */
                e: pair.publicKey.e
            };
            this.privateKey = clonePrivateKey(pair.privateKey);
            this.keySize = bitLength(pair.publicKey.n);
        }
        else {
            const isPrivate = typeof optionsOrIsPrivate === "boolean" ? optionsOrIsPrivate : undefined;
            const parsed = parseKeyInput(arg, isPrivate);
            this.publicKey = {
                /** RSA 模数，为两个或多个大素数的乘积。 */
                n: parsed.publicKey.n,
                /** RSA 公钥指数，通常为 65537。 */
                e: parsed.publicKey.e
            };
            this.privateKey = parsed.privateKey ? clonePrivateKey(parsed.privateKey) : null;
            this.keySize = bitLength(parsed.publicKey.n);
        }
    }
    /**
     * 创建并返回生成新密钥对的 RSA 实例（.NET 风格工厂）。
     * @param keySize 模数位长，默认 2048 位。
     * @param options 可选的公钥指数等密钥生成选项。
     * @returns 新的 RSA 实例。
     */
    public static create(keySize: number = 2048, options: RSAKeyGenOptions = {}): RSA {
        return new RSA(keySize, options);
    }
    /**
     * 生成指定长度的 RSA 密钥对及 CRT 加速参数。
     * @param keySize 模数位长，默认 2048 位。
     * @param options 可选的公钥指数配置。
     * @returns 匹配的公钥与包含 CRT 参数的私钥。
     * @throws {RangeError} 位长或公钥指数不合法时抛出。
     */
    public static generateKeyPair(keySize: number = 2048, options: RSAKeyGenOptions = {}): RSAKeyPair {
        validateKeySize(keySize);
        const e = normalizePublicExponent(options.publicExponent);
        if (bitLength(e) > keySize - 2) {
            throw new RangeError("RSA publicExponent 相对于 keySize 过大。");
        }
        if (keySize % 2 !== 0) {
            throw new RangeError("RSA keySize 必须是偶数。");
        }
        const halfBits = keySize / 2;
        while (true) {
            let p = generateProbablePrime(halfBits, {
                /** 是否要求候选数的最高两位均为 1。 */
                topTwoBits: true,
                /** 候选素数的概率检验轮数。 */
                rounds: 40
            });
            if (gcd(e, p - 1n) !== 1n)
                continue;
            let q = generateProbablePrime(halfBits, {
                /** 是否要求候选数的最高两位均为 1。 */
                topTwoBits: true,
                /** 候选素数的概率检验轮数。 */
                rounds: 40
            });
            if (p === q || gcd(e, q - 1n) !== 1n)
                continue;
            if (p < q) {
                const temp = p;
                p = q;
                q = temp;
            }
            const n = p * q;
            if (bitLength(n) !== keySize)
                continue;
            const lambda = lcm(p - 1n, q - 1n);
            const d = modInv(e, lambda);
            const dp = mod(d, p - 1n);
            const dq = mod(d, q - 1n);
            const qi = modInv(q, p);
            const publicKey: RSAPublicKey = {
                /** RSA 模数，为两个或多个大素数的乘积。 */
                n,
                /** RSA 公钥指数，通常为 65537。 */
                e
            };
            const privateKey: RSAPrivateKey = {
                /** RSA 模数，为两个或多个大素数的乘积。 */
                n,
                /** RSA 公钥指数，通常为 65537。 */
                e,
                /** RSA 私钥指数，满足 `e * d ≡ 1 (mod λ(n))`。 */
                d,
                /** 可选的第一个素因子 p。 */
                p,
                /** 可选的第二个素因子 q。 */
                q,
                /** 可选的 CRT 指数 `d mod (p - 1)`。 */
                dp,
                /** 可选的 CRT 指数 `d mod (q - 1)`。 */
                dq,
                /** 可选的 CRT 系数 `q^-1 mod p`。 */
                qi
            };
            return {
                /** 可公开分发的 RSA 公钥。 */
                publicKey,
                /** 包含解密与签名所需参数的 RSA 私钥。 */
                privateKey
            };
        }
    }
    /**
     * 从组件、JWK 或密钥对导入 RSA 密钥；`isPrivate` 为 false 时仅保留公钥，为 true 时要求存在私钥。
     * @param key 可导入的 RSA 密钥输入。
     * @param isPrivate 可选的私钥强制策略。
     * @returns 导入后的 RSA 实例。
     */
    public static importKey(key: RSAKeyInput, isPrivate?: boolean): RSA {
        return new RSA(key, isPrivate);
    }
    /**
     * 仅导入并保留 RSA 公钥，即使输入包含私钥也会丢弃私钥分量。
     * @param key 任意可导入的 RSA 密钥输入。
     * @returns 仅含公钥的 RSA 实例。
     */
    public static importPublicKey(key: RSAKeyInput): RSA {
        return new RSA(key, false);
    }
    /**
     * 导入并保留 RSA 私钥，要求输入中存在私钥指数 d。
     * @param key 任意可导入的 RSA 密钥输入。
     * @returns 含公私钥的 RSA 实例。
     * @throws {Error} 输入缺少私钥参数时抛出。
     */
    public static importPrivateKey(key: RSAKeyInput): RSA {
        return new RSA(key, true);
    }
    /**
     * 从 RSA JWK 导入公钥或私钥并创建实例。
     * @param jwk RSA 公钥或私钥 JWK。
     * @returns 导入后的 RSA 实例。
     */
    public static fromJwk(jwk: RSAJwk): RSA {
        return new RSA(jwk);
    }
    /**
     * 当前实例是否包含可用于解密和签名的私钥。
     * @returns 持有私钥时为 `true`，只导入公钥时为 `false`。
     */
    public get hasPrivateKey(): boolean {
        return this.privateKey !== null;
    }
    /**
     * 计算模数 n 的最短无符号大端字节长度，即 RSA 操作使用的模数字节数 k。
     * @returns 模数位数除以 8 后向上取整的结果。
     */
    private getModulusBytes(): number {
        return Math.ceil(bitLength(this.publicKey.n) / 8);
    }
    /**
     * 获取当前实例的私钥，不存在时抛出错误。
     * @returns 非空的 RSA 私钥分量。
     * @throws {Error} 当前实例不含私钥时抛出。
     */
    private requirePrivateKey(): RSAPrivateKey {
        if (!this.privateKey) {
            throw new Error("当前 RSA 实例不包含私钥，无法执行该操作。");
        }
        return this.privateKey;
    }
    /**
     * 使用私钥执行 RSA 模幂运算：数据完整时走 CRT，否则回退到 `value^d mod n`。
     * @param value 待变换的模 n 整数。
     * @returns 私钥变换后的整数结果。
     * @throws {Error} 当前实例不含私钥时抛出。
     */
    private privateTransform(value: bigint): bigint {
        const key = this.requirePrivateKey();
        const reduced = mod(value, key.n);
        const hasOtherPrimes = key.otherPrimeInfos !== undefined && key.otherPrimeInfos.length > 0;
        if (!hasOtherPrimes && key.p !== undefined && key.q !== undefined && key.dp !== undefined &&
            key.dq !== undefined && key.qi !== undefined) {
            const m1 = modPow(reduced, key.dp, key.p);
            const m2 = modPow(reduced, key.dq, key.q);
            const h = mod(key.qi * (m1 - m2), key.p);
            return m2 + h * key.q;
        }
        return modPow(reduced, key.d, key.n);
    }
    /**
     * 以 bigint 组件对象形式导出 RSA 公钥。
     * @param format 导出格式，省略或传 `"components"`。
     * @returns 公钥组件对象。
     */
    public exportPublicKey(format?: "components"): RSAPublicKey;
    /**
     * 以大端字节数组形式导出 RSA 公钥各分量。
     * @param format 必须为 `"bytes"`。
     * @returns 公钥分量的字节形式。
     */
    public exportPublicKey(format: "bytes"): RSAPublicKeyBytes;
    /**
     * 以 RFC 7518 公钥 JWK 形式导出 RSA 公钥。
     * @param format 必须为 `"jwk"`。
     * @returns Base64URLUInt 编码的公钥 JWK。
     */
    public exportPublicKey(format: "jwk"): RSAPublicKeyJwk;
    /**
     * 按指定格式导出 RSA 公钥。
     * @param format 导出格式，默认 `"components"`。
     * @returns 组件对象、字节形式或 JWK。
     * @throws {RangeError} 导出格式不受支持时抛出。
     */
    public exportPublicKey(format: "components" | "bytes" | "jwk" = "components"): RSAPublicKey | RSAPublicKeyBytes | RSAPublicKeyJwk {
        const { n, e } = this.publicKey;
        if (format === "components")
            return {
                /** RSA 模数，为两个或多个大素数的乘积。 */
                n,
                /** RSA 公钥指数，通常为 65537。 */
                e
            };
        if (format === "bytes")
            return {
                /** 以无符号大端字节表示的模数。 */
                n: bigIntToBytes(n),
                /** 以无符号大端字节表示的公钥指数。 */
                e: bigIntToBytes(e)
            };
        if (format === "jwk") {
            return {
                /** JWK 的密钥类型标识。 */
                kty: "RSA",
                /** 按 JWK 规范编码为 Base64URLUInt 的模数。 */
                n: base64UrlEncode(bigIntToBytes(n)),
                /** 按 JWK 规范编码为 Base64URLUInt 的公钥指数。 */
                e: base64UrlEncode(bigIntToBytes(e))
            };
        }
        throw new RangeError(`不支持的导出格式：“${String(format)}”。支持 "components"、"bytes" 与 "jwk"。`);
    }
    /**
     * 以 bigint 组件对象形式导出 RSA 私钥副本。
     * @param format 导出格式，省略或传 `"components"`。
     * @returns 私钥组件副本。
     */
    public exportPrivateKey(format?: "components"): RSAPrivateKey;
    /**
     * 以大端字节数组形式导出 RSA 私钥各分量。
     * @param format 必须为 `"bytes"`。
     * @returns 私钥分量的字节形式。
     */
    public exportPrivateKey(format: "bytes"): RSAPrivateKeyBytes;
    /**
     * 以 RFC 7518 私钥 JWK 形式导出 RSA 私钥及 CRT 参数。
     * @param format 必须为 `"jwk"`。
     * @returns Base64URLUInt 编码的私钥 JWK。
     */
    public exportPrivateKey(format: "jwk"): RSAPrivateKeyJwk;
    /**
     * 按指定格式导出 RSA 私钥。
     * @param format 导出格式，默认 `"components"`。
     * @returns 组件副本、字节形式或 JWK。
     * @throws {Error} 当前实例不含私钥时抛出。
     * @throws {RangeError} 导出格式不受支持时抛出。
     */
    public exportPrivateKey(format: "components" | "bytes" | "jwk" = "components"): RSAPrivateKey | RSAPrivateKeyBytes | RSAPrivateKeyJwk {
        const key = this.requirePrivateKey();
        if (format === "components")
            return clonePrivateKey(key);
        if (format === "bytes") {
            const result: {
                /**
                 * 大端字节表示的模数 n。
                 */
                n: Uint8Array;
                /**
                 * 大端字节表示的公钥指数 e。
                 */
                e: Uint8Array;
                /**
                 * 大端字节表示的私钥指数 d。
                 */
                d: Uint8Array;
                /**
                 * 可选的大端字节表示素因子 p。
                 */
                p?: Uint8Array;
                /**
                 * 可选的大端字节表示素因子 q。
                 */
                q?: Uint8Array;
                /**
                 * 可选的大端字节表示 CRT 指数 dp。
                 */
                dp?: Uint8Array;
                /**
                 * 可选的大端字节表示 CRT 指数 dq。
                 */
                dq?: Uint8Array;
                /**
                 * 可选的大端字节表示 CRT 系数 qi。
                 */
                qi?: Uint8Array;
                /**
                 * 可选的多素数扩展 CRT 参数字节形式。
                 */
                otherPrimeInfos?: RSAOtherPrimeInfoBytes[];
            } = {
                /** 大端字节表示的模数 n。 */
                n: bigIntToBytes(key.n),
                /** 大端字节表示的公钥指数 e。 */
                e: bigIntToBytes(key.e),
                /** 大端字节表示的私钥指数 d。 */
                d: bigIntToBytes(key.d)
            };
            if (key.p !== undefined)
                result.p = bigIntToBytes(key.p);
            if (key.q !== undefined)
                result.q = bigIntToBytes(key.q);
            if (key.dp !== undefined)
                result.dp = bigIntToBytes(key.dp);
            if (key.dq !== undefined)
                result.dq = bigIntToBytes(key.dq);
            if (key.qi !== undefined)
                result.qi = bigIntToBytes(key.qi);
            if (key.otherPrimeInfos !== undefined && key.otherPrimeInfos.length > 0) {
                result.otherPrimeInfos = key.otherPrimeInfos.map(
                    /**
                     * 按无符号大端序导出各分量。
                     * @param info 一组额外 CRT 参数。
                     * @returns 用字节数组表示的素因子、指数与系数。
                     */
                    (info) => ({
                        /** 额外的 RSA 素因子。 */
                        prime: bigIntToBytes(info.prime),
                        /** 该素因子对应的 CRT 指数。 */
                        exponent: bigIntToBytes(info.exponent),
                        /** 合并该素因子分量时使用的 CRT 系数。 */
                        coefficient: bigIntToBytes(info.coefficient)
                    })
                );
            }
            return result;
        }
        if (format === "jwk")
            return encodePrivateJwk(this.publicKey, key);
        throw new RangeError(`不支持的导出格式：“${String(format)}”。支持 "components"、"bytes" 与 "jwk"。`);
    }
    /**
     * 将当前 RSA 密钥导出为 JWK，可选择是否包含私钥分量。
     * @param includePrivate 为 true 时导出私钥 JWK，为 false 时仅导出公钥。
     * @returns 公钥或私钥 JWK。
     */
    public toJwk(includePrivate = false): RSAPublicKeyJwk | RSAPrivateKeyJwk {
        if (includePrivate)
            return this.exportPrivateKey("jwk");
        return this.exportPublicKey("jwk");
    }
    /**
     * 将当前 RSA 密钥导出为 bigint 组件对象。
     * @param includePrivate 为 true 时导出私钥组件，为 false 时仅导出公钥组件。
     * @returns 公钥或私钥组件对象。
     */
    public toComponents(includePrivate = false): RSAPublicKey | RSAPrivateKey {
        if (includePrivate)
            return this.exportPrivateKey("components");
        return this.exportPublicKey("components");
    }
    /**
     * 加密。默认 OAEP-SHA-256；传 "pkcs1" 可用 PKCS#1 v1.5。
     * 字符串形式还支持哈希名（如 "SHA-384"）表示 OAEP + 指定哈希。
     * @param data 待加密的原始字节。
     * @param options 可选配置对象、填充名称或哈希名称。
     * @returns 长度为模数字节数的密文。
     */
    public encrypt(data: Uint8Array, options?: RSAEncryptOptions | RSAEncryptionPadding | HashAlgorithm | string): Uint8Array {
        const message = ensureBytes(data, "data");
        const { padding, hash } = normalizeEncryptOptions(options);
        const k = this.getModulusBytes();
        let em: Uint8Array;
        if (padding === "oaep") {
            em = oaepEncode(message, k, hash);
        }
        else {
            em = pkcs1EncryptEncode(message, k);
        }
        const m = bytesToBigInt(em);
        const c = modPow(m, this.publicKey.e, this.publicKey.n);
        return bigIntToBytes(c, k);
    }
    /**
     * 使用私钥解密 RSA 密文并按与加密一致的填充方案还原明文。
     * @param ciphertext 长度为模数字节数的密文。
     * @param options 可选配置对象、填充名称或哈希名称。
     * @returns 去除填充后的明文。
     * @throws {Error} 无私钥、密文长度或范围无效、填充校验失败时抛出。
     */
    public decrypt(ciphertext: Uint8Array, options?: RSADecryptOptions | RSAEncryptionPadding | HashAlgorithm | string): Uint8Array {
        this.requirePrivateKey();
        const input = ensureBytes(ciphertext, "ciphertext");
        const { padding, hash } = normalizeEncryptOptions(options);
        const k = this.getModulusBytes();
        if (input.length !== k) {
            throw new Error("RSA 解密失败：密文长度与模数不匹配。");
        }
        const c = bytesToBigInt(input);
        if (c >= this.publicKey.n) {
            throw new Error("RSA 解密失败：密文代表值超出模数范围。");
        }
        const m = this.privateTransform(c);
        const em = bigIntToBytes(m, k);
        if (padding === "oaep")
            return oaepDecode(em, k, hash);
        return pkcs1DecryptDecode(em);
    }
    /**
     * 使用 PKCS#1 v1.5 填充加密数据的便捷方法。
     * @param data 待加密明文。
     * @returns 模数长度的密文。
     */
    public encryptPkcs1(data: Uint8Array): Uint8Array {
        return this.encrypt(data, {
            /** 本次操作使用的填充方案。 */
            padding: "pkcs1"
        });
    }
    /**
     * 解密使用 PKCS#1 v1.5 填充加密的密文。
     * @param ciphertext 待解密密文。
     * @returns 还原出的明文。
     */
    public decryptPkcs1(ciphertext: Uint8Array): Uint8Array {
        return this.decrypt(ciphertext, {
            /** 本次操作使用的填充方案。 */
            padding: "pkcs1"
        });
    }
    /**
     * 使用 OAEP 填充加密数据的便捷方法。
     * @param data 待加密明文。
     * @param hash OAEP 与 MGF1 使用的哈希算法，默认 SHA-256。
     * @returns 模数长度的密文。
     */
    public encryptOaep(data: Uint8Array, hash: HashAlgorithm | string = "SHA-256"): Uint8Array {
        return this.encrypt(data, {
            /** 本次操作使用的填充方案。 */
            padding: "oaep",
            /** 计算消息摘要使用的哈希算法。 */
            hash
        });
    }
    /**
     * 解密使用 OAEP 填充加密的密文。
     * @param ciphertext 待解密密文。
     * @param hash 与加密时一致的 OAEP 哈希算法，默认 SHA-256。
     * @returns 还原出的明文。
     */
    public decryptOaep(ciphertext: Uint8Array, hash: HashAlgorithm | string = "SHA-256"): Uint8Array {
        return this.decrypt(ciphertext, {
            /** 本次操作使用的填充方案。 */
            padding: "oaep",
            /** 计算消息摘要使用的哈希算法。 */
            hash
        });
    }
    /**
     * 签名。默认 RSASSA-PKCS1-v1_5 + SHA-256；
     * 使用 `{ padding: "pss", hash, saltLength }` 启用 RSASSA-PSS，saltLength 默认等于摘要长度。
     * @param data 待签名的原始消息字节。
     * @param options 可选配置对象、填充名称或哈希名称。
     * @returns 长度为模数字节数的签名。
     */
    public sign(data: Uint8Array, options?: RSASignOptions | RSASignaturePadding | HashAlgorithm | string): Uint8Array {
        const message = ensureBytes(data, "data");
        this.requirePrivateKey();
        const { padding, hash, saltLength } = normalizeSignOptions(options);
        const k = this.getModulusBytes();
        let em: Uint8Array;
        if (padding === "pkcs1") {
            em = emsaPkcs1Encode(message, hash, k);
        }
        else {
            const emBits = bitLength(this.publicKey.n) - 1;
            const actualSaltLength = saltLength ?? hashOutputLength(hash);
            em = pssEncode(message, hash, emBits, actualSaltLength);
        }
        const s = this.privateTransform(bytesToBigInt(em));
        return bigIntToBytes(s, k);
    }
    /**
     * 验签。签名长度/格式错误、填充错误或数据被篡改时返回 false。
     * 选项必须与签名时一致（尤其 PSS 的 hash 与 saltLength）。
     * @param data 被验证的原始消息字节。
     * @param signature 待验证的 RSA 签名。
     * @param options 可选验签配置，或直接指定填充/哈希名称。
     * @returns 签名有效时返回 true，否则返回 false。
     */
    public verify(data: Uint8Array, signature: Uint8Array, options?: RSAVerifyOptions | RSASignaturePadding | HashAlgorithm | string): boolean {
        const message = ensureBytes(data, "data");
        const sig = ensureBytes(signature, "signature");
        const { padding, hash, saltLength } = normalizeSignOptions(options);
        const k = this.getModulusBytes();
        if (sig.length !== k)
            return false;
        const s = bytesToBigInt(sig);
        if (s >= this.publicKey.n)
            return false;
        const m = modPow(s, this.publicKey.e, this.publicKey.n);
        if (padding === "pkcs1") {
            let em: Uint8Array;
            try {
                em = bigIntToBytes(m, k);
            }
            catch {
                return false;
            }
            let expected: Uint8Array;
            try {
                expected = emsaPkcs1Encode(message, hash, k);
            }
            catch {
                return false;
            }
            return equalBytes(em, expected);
        }
        const emBits = bitLength(this.publicKey.n) - 1;
        const emLength = Math.ceil(emBits / 8);
        if (m >= (1n << BigInt(emLength * 8)))
            return false;
        const em = bigIntToBytes(m, emLength);
        const actualSaltLength = saltLength ?? hashOutputLength(hash);
        return pssVerify(message, hash, em, emBits, actualSaltLength);
    }
    /**
     * 使用 RSASSA-PKCS1-v1_5 对消息签名的便捷方法。
     * @param data 待签名消息。
     * @param hash 摘要算法，默认 SHA-256。
     * @returns 模数长度的签名。
     */
    public signPkcs1(data: Uint8Array, hash: HashAlgorithm | string = "SHA-256"): Uint8Array {
        return this.sign(data, {
            /** 本次操作使用的填充方案。 */
            padding: "pkcs1",
            /** 计算消息摘要使用的哈希算法。 */
            hash
        });
    }
    /**
     * 验证 RSASSA-PKCS1-v1_5 签名的便捷方法。
     * @param data 被验证的消息。
     * @param signature 待验证签名。
     * @param hash 摘要算法，默认 SHA-256。
     * @returns 签名有效时返回 true，否则返回 false。
     */
    public verifyPkcs1(data: Uint8Array, signature: Uint8Array, hash: HashAlgorithm | string = "SHA-256"): boolean {
        return this.verify(data, signature, {
            /** 本次操作使用的填充方案。 */
            padding: "pkcs1",
            /** 计算消息摘要使用的哈希算法。 */
            hash
        });
    }
    /**
     * 使用 RSASSA-PSS 对消息签名的便捷方法；省略 `saltLength` 时等于摘要长度。
     * @param data 待签名消息。
     * @param options PSS 选项（哈希、盐长度）或哈希算法名称。
     * @returns 模数长度的 PSS 签名。
     */
    public signPss(data: Uint8Array, options: Omit<RSASignOptions, "padding"> | HashAlgorithm | string = {}): Uint8Array {
        if (typeof options === "string") {
            return this.sign(data, {
                /** 本次操作使用的填充方案。 */
                padding: "pss",
                /** 计算消息摘要使用的哈希算法。 */
                hash: normalizeHashAlgorithm(options)
            });
        }
        return this.sign(data, {
            /** 合并调用方提供的选项。 */
            ...options,
            /** 本次操作使用的填充方案。 */
            padding: "pss"
        });
    }
    /**
     * 验证 RSASSA-PSS 签名的便捷方法；省略 `saltLength` 时等于摘要长度。
     * @param data 被验证的消息。
     * @param signature 待验证的 PSS 签名。
     * @param options PSS 验签选项或哈希算法名称。
     * @returns 签名有效时返回 true，否则返回 false。
     */
    public verifyPss(data: Uint8Array, signature: Uint8Array, options: Omit<RSAVerifyOptions, "padding"> | HashAlgorithm | string = {}): boolean {
        if (typeof options === "string") {
            return this.verify(data, signature, {
                /** 本次操作使用的填充方案。 */
                padding: "pss",
                /** 计算消息摘要使用的哈希算法。 */
                hash: normalizeHashAlgorithm(options)
            });
        }
        return this.verify(data, signature, {
            /** 合并调用方提供的选项。 */
            ...options,
            /** 本次操作使用的填充方案。 */
            padding: "pss"
        });
    }
}
export default RSA;
