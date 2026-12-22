/**
 * 纯 TypeScript / BigInt 实现的 DSA（Digital Signature Algorithm）。
 *
 * - 默认参数：1024 位素数 p、160 位素数 q；可用 `{ pBits, qBits }` 配置，或导入已有参数/密钥。
 * - 支持 SHA-1 / SHA-256（以及目录内哈希辅助支持的 SHA-384 / SHA-512），摘要按 FIPS 186 规则截取左侧 min(N, outlen) 位。
 * - 签名格式：默认 "raw" 为 IEEE P1363 固定长度 `r || s`（每分量 ceil(bitLength(q)/8) 字节，
 *   默认 1024/160 参数下为 40 字节）；`{ format: "der" }` 为 DER `SEQUENCE { INTEGER r, INTEGER s }`。
 * - 密钥导入/导出使用 `{ p, q, g, y }`（公钥）/ `{ p, q, g, x, y }`（私钥）组件对象，
 *   输入分量支持 bigint、非负安全整数或大端 Uint8Array；导出分量为 bigint。
 *   本实现不提供 DSA 的 JWK 或 PEM 编解码。
 */
import { decodeDerSignature, encodeDerSignature } from "./asn1.js";
import { bitLength, mod, modInv, modPow, randomBigIntBelow } from "./bigint.js";
import { bigIntToBytes, bytesToBigInt, concatBytes, toBigInt, type BigIntLike } from "./encoding.js";
import { hashBytes, normalizeHashAlgorithm, type HashAlgorithm } from "./hash.js";
import { generateProbablePrime, isProbablePrime, passesTrialDivision } from "./prime.js";
/**
 * DSA 公共域参数三元组 `(p, q, g)`。
 */
export interface DSAParameters {
    /**
     * 大素数模数 p，定义了有限域乘法群。
     */
    readonly p: bigint;
    /**
     * 整除 `p-1` 的素数 q，定义签名所在的 q 阶子群。
     */
    readonly q: bigint;
    /**
     * q 阶子群的生成元，满足 `1 < g < p` 且 `g^q mod p = 1`。
     */
    readonly g: bigint;
}
/**
 * DSA 公钥分量，由域参数与公钥值 `y = g^x mod p` 组成。
 */
export interface DSAPublicKey extends DSAParameters {
    /**
     * 公钥值，位于 q 阶子群中。
     */
    readonly y: bigint;
}
/**
 * DSA 私钥分量，包含域参数、私钥标量及推导出的公钥。
 */
export interface DSAPrivateKey extends DSAParameters {
    /**
     * 私钥标量，满足 `1 <= x < q`。
     */
    readonly x: bigint;
    /**
     * 由私钥标量计算出的公钥值 `g^x mod p`。
     */
    readonly y: bigint;
}
/**
 * 一组相互匹配的 DSA 域参数、公钥与私钥。
 */
export interface DSAKeyPair {
    /**
     * 可公开分发的 DSA 公钥。
     */
    readonly publicKey: DSAPublicKey;
    /**
     * 用于签名的 DSA 私钥。
     */
    readonly privateKey: DSAPrivateKey;
    /**
     * 公私钥共用的 DSA 域参数。
     */
    readonly parameters: DSAParameters;
}
/** DSA 密钥/参数组件输入（p/q/g 可同时作为纯参数导入）。 */
export interface DSAKeyComponents {
    /**
     * 大素数模数 p，可为大整数、安全整数或大端字节数组。
     */
    readonly p: BigIntLike;
    /**
     * 子群素数 q，可为大整数、安全整数或大端字节数组。
     */
    readonly q: BigIntLike;
    /**
     * 子群生成元 g，可为大整数、安全整数或大端字节数组。
     */
    readonly g: BigIntLike;
    /**
     * 可选的公钥值 y。
     */
    readonly y?: BigIntLike;
    /**
     * 可选的私钥标量 x。
     */
    readonly x?: BigIntLike;
}
/**
 * 可导入为 DSA 实例的密钥、密钥对或组件输入。
 */
export type DSAKeyLike = DSAPublicKey | DSAPrivateKey | DSAKeyPair | DSAKeyComponents;
/**
 * 生成 DSA 域参数时指定的素数位长选项。
 */
export interface DSAParameterOptions {
    /** 素数 p 的位长，默认 1024；要求 8 的倍数，512..4096。 */
    pBits?: number;
    /** 素数 q 的位长，默认 160（pBits=1024 时）或 256；要求 8 的倍数，160..512。 */
    qBits?: number;
}
/**
 * DSA 签名格式：固定长度 `r || s`（raw）或 DER SEQUENCE。
 */
export type DSASignatureFormat = "raw" | "der";
/**
 * DSA 签名与验签共用选项。
 */
export interface DSASignOptions {
    /** 摘要算法，默认 "SHA-256"。 */
    hash?: HashAlgorithm | string;
    /** 签名格式，默认 "raw"（固定长度 r||s / IEEE P1363）。 */
    format?: DSASignatureFormat;
}
/**
 * DSA 验签选项，与签名选项字段一致。
 */
export type DSAVerifyOptions = DSASignOptions;
/**
 * DSA 密钥材料解析后的内部结构。
 */
interface ParsedDSAKey {
    /**
     * 已验证的 DSA 域参数。
     */
    parameters: DSAParameters;
    /**
     * 解析或推导出的 DSA 公钥。
     */
    publicKey: DSAPublicKey;
    /**
     * 解析出的 DSA 私钥；仅导入公钥或域参数时为 null。
     */
    privateKey: DSAPrivateKey | null;
}
/**
 * 校验 DSA 参数 p、q 的位长范围、对齐与相对大小关系。
 * @param pBits 素数 p 的位长。
 * @param qBits 子群素数 q 的位长。
 * @throws {RangeError} 位长越界、不是 8 的倍数或 qBits 过大时抛出。
 */
function validateParameterBits(pBits: number, qBits: number): void {
    if (!Number.isInteger(pBits) || pBits < 512 || pBits > 4096 || pBits % 8 !== 0) {
        throw new RangeError("DSA pBits 必须是 512 到 4096 之间且为 8 的倍数的整数。");
    }
    if (!Number.isInteger(qBits) || qBits < 160 || qBits > 512 || qBits % 8 !== 0) {
        throw new RangeError("DSA qBits 必须是 160 到 512 之间且为 8 的倍数的整数。");
    }
    if (qBits > pBits - 64) {
        throw new RangeError("DSA 参数要求 qBits 至少比 pBits 小 64 位。");
    }
}
/**
 * 规范化 DSA 参数生成选项，并按 pBits 补齐 qBits 默认值。
 * @param options 可选的 pBits、qBits 配置。
 * @returns 通过校验的 pBits 与 qBits。
 */
function normalizeParameterOptions(options?: DSAParameterOptions): {
    /**
     * 规范化后的模数 p 位长。
     */
    pBits: number;  
    /**
     * 规范化后的子群素数 q 位长。
     */
    qBits: number;
} {
    const pBits = options?.pBits ?? 1024;
    const defaultQBits = pBits === 1024 ? 160 : 256;
    const qBits = options?.qBits ?? defaultQBits;
    validateParameterBits(pBits, qBits);
    return {
        /** 规范化后的模数 p 位长。 */
        pBits,
        /** 规范化后的子群素数 q 位长。 */
        qBits
    };
}
/**
 * 校验 DSA 域参数的类型、范围、素数性、整除关系与生成元阶。
 * @param parameters 待校验的 `(p, q, g)` 域参数。
 * @param rounds Miller-Rabin 素性检验轮数，默认 24。
 * @returns 输入域参数的新对象。
 * @throws {TypeError} p、q、g 不是 `bigint` 时抛出。
 * @throws {RangeError} 数值范围、奇偶关系或生成元范围无效时抛出。
 * @throws {Error} 整除关系、素数性或生成元阶不满足 DSA 要求时抛出。
 */
export function validateDSAParameters(parameters: DSAParameters, rounds = 24): DSAParameters {
    const { p, q, g } = parameters;
    if (typeof p !== "bigint" || typeof q !== "bigint" || typeof g !== "bigint") {
        throw new TypeError("DSA 参数 p/q/g 必须是 bigint。");
    }
    if (p <= 2n || q <= 2n || p <= q) {
        throw new RangeError("DSA 参数必须满足 p > q > 2。");
    }
    if ((p & 1n) === 0n || (q & 1n) === 0n) {
        throw new RangeError("DSA 参数 p、q 必须是奇素数。");
    }
    if (g <= 1n || g >= p) {
        throw new RangeError("DSA 生成元 g 必须满足 1 < g < p。");
    }
    if ((p - 1n) % q !== 0n) {
        throw new Error("DSA 参数不满足 q 整除 p-1。");
    }
    if (modPow(g, q, p) !== 1n) {
        throw new Error("DSA 生成元 g 不满足 g^q mod p = 1。");
    }
    if (!isProbablePrime(q, rounds)) {
        throw new Error("DSA 参数 q 未通过素性检测。");
    }
    if (!isProbablePrime(p, rounds)) {
        throw new Error("DSA 参数 p 未通过素性检测。");
    }
    return {
        /** 大素数模数 p，定义了有限域乘法群。 */
        p,
        /** 整除 `p-1` 的素数 q，定义签名所在的 q 阶子群。 */
        q,
        /** q 阶子群的生成元，满足 `1 < g < p` 且 `g^q mod p = 1`。 */
        g
    };
}
/**
 * 生成 DSA 域参数（概率素数；q 为 qBits 位素数，p = k*q + 1 为 pBits 位素数，
 * g = h^((p-1)/q) mod p != 1）。默认 1024/160。
 * @param options 可选的 pBits、qBits 位长配置。
 * @returns 新生成的 DSA 域参数。
 * @throws {RangeError} 位长配置无效时抛出。
 * @throws {Error} 参数范围或生成元生成失败时抛出。
 */
export function generateDSAParameters(options?: DSAParameterOptions): DSAParameters {
    const { pBits, qBits } = normalizeParameterOptions(options);
    const q = generateProbablePrime(qBits, {
        /** 候选素数的概率检验轮数。 */
        rounds: 32
    });
    const lower = 1n << BigInt(pBits - 1);
    const upper = (1n << BigInt(pBits)) - 1n;
    let kMin = (lower + q - 1n) / q;
    if ((kMin & 1n) !== 0n)
        kMin += 1n;
    let kMax = (upper - 1n) / q;
    if ((kMax & 1n) !== 0n)
        kMax -= 1n;
    if (kMin > kMax)
        throw new Error("DSA 参数范围无效。");
    const evenCount = (kMax - kMin) / 2n + 1n;
    let p = 0n;
    while (true) {
        const k = kMin + 2n * randomBigIntBelow(evenCount);
        const candidate = k * q + 1n;
        if (!passesTrialDivision(candidate))
            continue;
        if (isProbablePrime(candidate, 32)) {
            p = candidate;
            break;
        }
    }
    const exponent = (p - 1n) / q;
    let g = 1n;
    for (let h = 2n; h < 1024n && g === 1n; h++) {
        g = modPow(h, exponent, p);
    }
    while (g === 1n) {
        const h = 2n + randomBigIntBelow(p - 3n);
        g = modPow(h, exponent, p);
    }
    if (g <= 1n || g >= p || modPow(g, q, p) !== 1n) {
        throw new Error("DSA 生成元生成失败。");
    }
    return {
        /** 大素数模数 p，定义了有限域乘法群。 */
        p,
        /** 整除 `p-1` 的素数 q，定义签名所在的 q 阶子群。 */
        q,
        /** q 阶子群的生成元，满足 `1 < g < p` 且 `g^q mod p = 1`。 */
        g
    };
}
/**
 * 从任意对象读取 p、q、g 并规范化为已验证的 DSA 域参数。
 * @param obj 含 p、q、g 字段的对象。
 * @returns 已验证的 DSA 域参数。
 * @throws {TypeError} 缺少必要字段或分量类型无效时抛出。
 */
function parseParametersFromObject(obj: Record<string, any>): DSAParameters {
    if (obj.p === undefined || obj.q === undefined || obj.g === undefined) {
        throw new TypeError("DSA 参数缺少 p、q 或 g。");
    }
    const p = toBigInt(obj.p, "p");
    const q = toBigInt(obj.q, "q");
    const g = toBigInt(obj.g, "g");
    return validateDSAParameters({
        /** 大素数模数 p，定义了有限域乘法群。 */
        p,
        /** 整除 `p-1` 的素数 q，定义签名所在的 q 阶子群。 */
        q,
        /** q 阶子群的生成元，满足 `1 < g < p` 且 `g^q mod p = 1`。 */
        g
    });
}
/**
 * 基于已有 DSA 域参数生成新的私钥标量与对应公钥。
 * @param parameters 已验证的 DSA 域参数。
 * @returns 相互匹配的公钥与私钥对象。
 */
function generateKeyPairFromParameters(parameters: DSAParameters): {
    /**
     * 由随机私钥标量推导出的公钥。
     */
    publicKey: DSAPublicKey;
    /**
     * 新生成的 DSA 私钥。
     */
    privateKey: DSAPrivateKey;
} {
    const { p, q, g } = parameters;
    const x = 1n + randomBigIntBelow(q - 1n);
    const y = modPow(g, x, p);
    const publicKey: DSAPublicKey = {
        /** 大素数模数 p，定义了有限域乘法群。 */
        p,
        /** 整除 `p-1` 的素数 q，定义签名所在的 q 阶子群。 */
        q,
        /** q 阶子群的生成元，满足 `1 < g < p` 且 `g^q mod p = 1`。 */
        g,
        /** 公钥值，位于 q 阶子群中。 */
        y
    };
    const privateKey: DSAPrivateKey = {
        /** 大素数模数 p，定义了有限域乘法群。 */
        p,
        /** 整除 `p-1` 的素数 q，定义签名所在的 q 阶子群。 */
        q,
        /** q 阶子群的生成元，满足 `1 < g < p` 且 `g^q mod p = 1`。 */
        g,
        /** 私钥标量，满足 `1 <= x < q`。 */
        x,
        /** 由私钥标量计算出的公钥值 `g^x mod p`。 */
        y
    };
    return {
        /** 由随机私钥标量推导出的公钥。 */
        publicKey,
        /** 新生成的 DSA 私钥。 */
        privateKey
    };
}
/**
 * 校验 DSA 组件对象中的域参数与密钥分量，并推导缺失的公钥或私钥关系。
 * @param obj 含 DSA 域参数及可选 x、y 的对象。
 * @param allowGenerateFromParameters 仅提供域参数时是否允许生成新密钥对。
 * @param label 用于错误信息标识的密钥名称。
 * @returns 规范化后的域参数、公钥与可选的私钥。
 */
function normalizeDSAKeyObject(obj: Record<string, any>, allowGenerateFromParameters: boolean, label = "DSA 密钥"): ParsedDSAKey {
    const parameters = parseParametersFromObject(obj);
    const hasX = obj.x !== undefined && obj.x !== null;
    const hasY = obj.y !== undefined && obj.y !== null;
    if (hasX) {
        const x = toBigInt(obj.x, "x");
        if (x < 1n || x >= parameters.q) {
            throw new RangeError("DSA 私钥 x 必须满足 1 <= x < q。");
        }
        const y = modPow(parameters.g, x, parameters.p);
        if (hasY) {
            const suppliedY = toBigInt(obj.y, "y");
            if (suppliedY !== y) {
                throw new Error(`${label}的公钥 y 与私钥 x 不匹配。`);
            }
        }
        const publicKey: DSAPublicKey = {
            /** 复用公私钥共用的域参数。 */
            ...parameters,
            /** 公钥值，位于 q 阶子群中。 */
            y
        };
        const privateKey: DSAPrivateKey = {
            /** 复用公私钥共用的域参数。 */
            ...parameters,
            /** 私钥标量，满足 `1 <= x < q`。 */
            x,
            /** 由私钥标量计算出的公钥值 `g^x mod p`。 */
            y
        };
        return {
            /** 已验证的 DSA 域参数。 */
            parameters,
            /** 解析或推导出的 DSA 公钥。 */
            publicKey,
            /** 解析出的 DSA 私钥；仅导入公钥或域参数时为 null。 */
            privateKey
        };
    }
    if (hasY) {
        const y = toBigInt(obj.y, "y");
        if (y <= 1n || y >= parameters.p) {
            throw new RangeError("DSA 公钥 y 必须满足 1 < y < p。");
        }
        if (modPow(y, parameters.q, parameters.p) !== 1n) {
            throw new Error("DSA 公钥 y 不在 q 阶子群内。");
        }
        const publicKey: DSAPublicKey = {
            /** 复用公私钥共用的域参数。 */
            ...parameters,
            /** 公钥值，位于 q 阶子群中。 */
            y
        };
        return {
            /** 已验证的 DSA 域参数。 */
            parameters,
            /** 解析或推导出的 DSA 公钥。 */
            publicKey,
            /** 解析出的 DSA 私钥；仅导入公钥或域参数时为 null。 */
            privateKey: null
        };
    }
    if (allowGenerateFromParameters) {
        const generated = generateKeyPairFromParameters(parameters);
        return {
            /** 已验证的 DSA 域参数。 */
            parameters,
            /** 解析或推导出的 DSA 公钥。 */
            publicKey: generated.publicKey,
            /** 解析出的 DSA 私钥；仅导入公钥或域参数时为 null。 */
            privateKey: generated.privateKey
        };
    }
    throw new Error("DSA 密钥缺少私钥 x 或公钥 y。");
}
/**
 * 解析 DSA 公钥、私钥、密钥对或组件对象输入。
 * @param obj 待解析的密钥对象。
 * @param allowGenerateFromParameters 仅提供域参数时是否生成新密钥对。
 * @returns 解析并验证后的 DSA 密钥结构。
 */
function parseDSAKeyLike(obj: Record<string, any>, allowGenerateFromParameters: boolean): ParsedDSAKey {
    if (obj.publicKey !== undefined && obj.publicKey !== null) {
        const publicObject = obj.publicKey;
        const privateObject = obj.privateKey;
        if (privateObject !== undefined && privateObject !== null) {
            const privateParsed = normalizeDSAKeyObject(privateObject, false);
            if (!privateParsed.privateKey)
                throw new Error("DSA 密钥对缺少私钥。");
            const publicParsed = normalizeDSAKeyObject(publicObject, false);
            if (publicParsed.parameters.p !== privateParsed.parameters.p ||
                publicParsed.parameters.q !== privateParsed.parameters.q ||
                publicParsed.parameters.g !== privateParsed.parameters.g ||
                publicParsed.publicKey.y !== privateParsed.privateKey.y) {
                throw new Error("DSA 密钥对中的公钥与私钥不匹配。");
            }
            return {
                /** 已验证的 DSA 域参数。 */
                parameters: privateParsed.parameters,
                /** 解析或推导出的 DSA 公钥。 */
                publicKey: publicParsed.publicKey,
                /** 解析出的 DSA 私钥；仅导入公钥或域参数时为 null。 */
                privateKey: privateParsed.privateKey
            };
        }
        return normalizeDSAKeyObject(publicObject, false);
    }
    return normalizeDSAKeyObject(obj, allowGenerateFromParameters);
}
/**
 * 将字符串简写或配置对象规范化为 DSA 签名使用的哈希算法与格式。
 * @param options 配置对象、格式字符串、哈希名称或空值。
 * @returns 规范化后的哈希算法与签名格式。
 */
function normalizeDsaSignOptions(options: DSASignOptions | DSAVerifyOptions | DSASignatureFormat | HashAlgorithm | string | undefined): {
    /**
     * 用于计算消息摘要的哈希算法。
     */
    hash: HashAlgorithm;  
    /**
     * 签名输出或验签输入采用的编码格式。
     */
    format: DSASignatureFormat;
} {
    let hash: HashAlgorithm = "SHA-256";
    let format: DSASignatureFormat = "raw";
    if (typeof options === "string") {
        const key = options.trim().toLowerCase().replace(/[\s_]/g, "");
        if (key === "raw" || key === "ieeep1363" || key === "ieee-p1363" || key === "p1363") {
            format = "raw";
        }
        else if (key === "der" || key === "rfc3279") {
            format = "der";
        }
        else {
            hash = normalizeHashAlgorithm(options);
        }
    }
    else if (options !== undefined && options !== null) {
        if (options.hash !== undefined)
            hash = normalizeHashAlgorithm(options.hash);
        if (options.format !== undefined) {
            const key = String(options.format).trim().toLowerCase();
            if (key !== "raw" && key !== "der") {
                throw new RangeError(`不支持的 DSA 签名格式：“${String(options.format)}”。支持 "raw" 与 "der"。`);
            }
            format = key;
        }
    }
    return {
        /** 用于计算消息摘要的哈希算法。 */
        hash,
        /** 签名输出或验签输入采用的编码格式。 */
        format
    };
}
/**
 * 将消息摘要转换为 DSA 公式使用的整数，并按 q 的位长截取最左侧位。
 * @param digest 哈希摘要字节。
 * @param qBits 子群素数 q 的位长。
 * @returns 截断后的非负大整数。
 */
function hashToInteger(digest: Uint8Array, qBits: number): bigint {
    const value = bytesToBigInt(digest);
    const excess = digest.length * 8 - qBits;
    return excess > 0 ? value >> BigInt(excess) : value;
}
/**
 * 断言参数是字节数组并原样返回，供 DSA 公开方法校验消息与签名。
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
 * DSA 类。`new DSA()` 生成默认 1024/160 参数与密钥；`new DSA({ pBits, qBits })` 生成自定义参数；
 * 传入 `{ p, q, g, x?, y? }` 导入密钥（仅参数时基于该参数生成新密钥）。
 */
export class DSA {
    /**
     * 当前实例使用的 DSA 域参数 `(p, q, g)`。
     */
    public readonly parameters: DSAParameters;
    /**
     * 当前实例持有的 DSA 公钥组件。
     */
    public readonly publicKey: DSAPublicKey;
    /**
     * 当前实例持有的 DSA 私钥；仅公钥实例时为 null。
     */
    public readonly privateKey: DSAPrivateKey | null;
    /** 使用默认 1024/160 参数生成新密钥对。 */
    public constructor();
    /**
     * 按指定位长生成新 DSA 域参数与密钥对。
     * @param options p、q 的位长配置。
     */
    public constructor(options: DSAParameterOptions);
    /**
     * 导入 DSA 密钥、密钥对或域参数组件。
     * @param keyOrParameters 可导入的 DSA 密钥或域参数对象。
     */
    public constructor(keyOrParameters: DSAKeyLike);
    /**
     * 按传入参数类型选择生成默认密钥、生成自定义参数密钥或导入密钥。
     * @param arg 可选的位长选项或 DSA 密钥材料。
     * @throws {TypeError} 构造参数无效时抛出。
     */
    public constructor(arg?: DSAParameterOptions | DSAKeyLike) {
        if (arg === undefined) {
            const pair = DSA.generateKeyPair();
            this.parameters = pair.parameters;
            this.publicKey = pair.publicKey;
            this.privateKey = pair.privateKey;
        }
        else if (typeof arg === "object" && arg !== null) {
            const obj = arg as Record<string, any>;
            if (obj.publicKey !== undefined || (obj.p !== undefined && obj.q !== undefined && obj.g !== undefined)) {
                const parsed = parseDSAKeyLike(obj, true);
                this.parameters = parsed.parameters;
                this.publicKey = parsed.publicKey;
                this.privateKey = parsed.privateKey;
            }
            else if (obj.pBits !== undefined || obj.qBits !== undefined) {
                const pair = DSA.generateKeyPair(arg as DSAParameterOptions);
                this.parameters = pair.parameters;
                this.publicKey = pair.publicKey;
                this.privateKey = pair.privateKey;
            }
            else {
                throw new TypeError("无效的 DSA 构造参数：需要 DSS 参数/密钥对象或 { pBits, qBits }。");
            }
        }
        else {
            throw new TypeError("无效的 DSA 构造参数。");
        }
    }
    /**
     * .NET 风格工厂：创建新的 DSA 实例，省略选项时生成默认 1024/160 密钥。
     * @param options 可选的域参数位长配置。
     * @returns 新的 DSA 实例。
     */
    public static create(options?: DSAParameterOptions): DSA {
        return options === undefined ? new DSA() : new DSA(options);
    }
    /**
     * 生成新的 DSA 域参数。
     * @param options 可选的域参数位长配置。
     * @returns 新生成的 `(p, q, g)` 域参数。
     */
    public static generateParameters(options?: DSAParameterOptions): DSAParameters {
        return generateDSAParameters(options);
    }
    /**
     * 从域参数对象导入并校验 DSA 域参数。
     * @param parameters 域参数或含 BigInteger 类字段的参数对象。
     * @returns 校验后的 DSA 域参数。
     */
    public static importParameters(parameters: DSAParameters | DSAKeyComponents): DSAParameters {
        if (parameters === null || typeof parameters !== "object") {
            throw new TypeError("DSA 参数必须是对象。");
        }
        return parseParametersFromObject(parameters as Record<string, any>);
    }
    /**
     * 生成 DSA 密钥对。无参数时生成 1024/160 域参数与密钥；
     * 传 { pBits, qBits } 生成自定义域参数与密钥；传已有 { p, q, g } 则直接基于该参数生成密钥。
     * @param parametersOrOptions 可选的位长选项或已有域参数。
     * @returns 包含域参数、公钥与私钥的 DSA 密钥对。
     */
    public static generateKeyPair(parametersOrOptions?: DSAParameters | DSAParameterOptions): DSAKeyPair {
        let parameters: DSAParameters;
        if (parametersOrOptions !== undefined && parametersOrOptions !== null &&
            typeof parametersOrOptions === "object" &&
            "p" in parametersOrOptions && "q" in parametersOrOptions && "g" in parametersOrOptions) {
            parameters = parseParametersFromObject(parametersOrOptions as unknown as Record<string, any>);
        }
        else {
            parameters = generateDSAParameters(parametersOrOptions as DSAParameterOptions | undefined);
        }
        const generated = generateKeyPairFromParameters(parameters);
        return {
            /** 公私钥共用的 DSA 域参数。 */
            parameters,
            /** 可公开分发的 DSA 公钥。 */
            publicKey: generated.publicKey,
            /** 用于签名的 DSA 私钥。 */
            privateKey: generated.privateKey
        };
    }
    /**
     * 导入 DSA 密钥组件或密钥对；仅提供域参数时基于该参数生成新密钥。
     * @param key 可导入的 DSA 密钥材料。
     * @returns 导入后的 DSA 实例。
     */
    public static importKey(key: DSAKeyLike): DSA {
        return new DSA(key);
    }
    /**
     * 当前实例是否包含可用于签名的私钥。
     * @returns 持有私钥时为 `true`，只导入公钥时为 `false`。
     */
    public get hasPrivateKey(): boolean {
        return this.privateKey !== null;
    }
    /**
     * 获取当前实例的私钥，不存在时抛出错误。
     * @returns 非空的 DSA 私钥对象。
     * @throws {Error} 当前实例不含私钥时抛出。
     */
    private requirePrivateKey(): DSAPrivateKey {
        if (!this.privateKey) {
            throw new Error("当前 DSA 实例不包含私钥，无法执行该操作。");
        }
        return this.privateKey;
    }
    /**
     * 导出公钥组件（bigint）。
     * @returns 包含域参数 `p`、`q`、`g` 和公钥 `y` 的新对象。
     */
    public exportPublicKey(): DSAPublicKey {
        const { p, q, g, y } = this.publicKey;
        return {
            /** 大素数模数 p，定义了有限域乘法群。 */
            p,
            /** 整除 `p-1` 的素数 q，定义签名所在的 q 阶子群。 */
            q,
            /** q 阶子群的生成元，满足 `1 < g < p` 且 `g^q mod p = 1`。 */
            g,
            /** 公钥值，位于 q 阶子群中。 */
            y
        };
    }
    /**
     * 导出私钥组件（bigint）；仅公钥实例会抛出 Error。
     * @returns 包含域参数、公钥 `y` 和私钥 `x` 的新对象。
     */
    public exportPrivateKey(): DSAPrivateKey {
        const key = this.requirePrivateKey();
        return {
            /** 大素数模数 p，定义了有限域乘法群。 */
            p: key.p,
            /** 整除 `p-1` 的素数 q，定义签名所在的 q 阶子群。 */
            q: key.q,
            /** q 阶子群的生成元，满足 `1 < g < p` 且 `g^q mod p = 1`。 */
            g: key.g,
            /** 私钥标量，满足 `1 <= x < q`。 */
            x: key.x,
            /** 由私钥标量计算出的公钥值 `g^x mod p`。 */
            y: key.y
        };
    }
    /**
     * 将当前密钥导出为组件对象，可选择导出公钥或含私钥的完整分量。
     * @param includePrivate 为 true 时导出私钥分量，默认 false 仅导出公钥。
     * @returns 对应的 DSA 公钥或私钥组件对象。
     */
    public toComponents(includePrivate = false): DSAPublicKey | DSAPrivateKey {
        return includePrivate ? this.exportPrivateKey() : this.exportPublicKey();
    }
    /**
     * 签名。默认输出 IEEE P1363 固定长度 r||s（每分量 ceil(bitLength(q)/8) 字节）；
     * `{ format: "der" }` 输出 DER SEQUENCE。
     * @param data 待签名的原始消息字节。
     * @param options 可选签名配置，或直接指定哈希算法/签名格式名称。
     * @returns 原始格式或 DER 格式的 DSA 签名。
     * @throws {Error} 当前实例不含私钥时抛出。
     * @throws {TypeError} 消息或配置类型无效时抛出。
     */
    public sign(data: Uint8Array, options?: DSASignOptions | DSASignatureFormat | HashAlgorithm | string): Uint8Array {
        const input = ensureBytes(data, "data");
        const privateKey = this.requirePrivateKey();
        const { hash, format } = normalizeDsaSignOptions(options);
        const { p, q, g, x } = privateKey;
        const qBits = bitLength(q);
        const qBytes = Math.ceil(qBits / 8);
        const z = hashToInteger(hashBytes(hash, input), qBits);
        while (true) {
            const k = 1n + randomBigIntBelow(q - 1n);
            const r = modPow(g, k, p) % q;
            if (r === 0n)
                continue;
            const s = mod(modInv(k, q) * mod(z + x * r, q), q);
            if (s === 0n)
                continue;
            if (format === "der")
                return encodeDerSignature(r, s);
            return concatBytes(bigIntToBytes(r, qBytes), bigIntToBytes(s, qBytes));
        }
    }
    /**
     * 验签。签名格式、哈希需与签名一致；格式非法、长度不符或数学验证失败返回 false。
     * @param data 被验证的原始消息字节。
     * @param signature 待验证的原始或 DER 格式签名。
     * @param options 可选验签配置，或直接指定哈希算法/签名格式名称。
     * @returns 签名有效时返回 true，否则返回 false。
     * @throws {TypeError} 消息、签名或配置类型无效时抛出。
     */
    public verify(data: Uint8Array, signature: Uint8Array, options?: DSAVerifyOptions | DSASignatureFormat | HashAlgorithm | string): boolean {
        const input = ensureBytes(data, "data");
        const sig = ensureBytes(signature, "signature");
        const { hash, format } = normalizeDsaSignOptions(options);
        const { p, q, g, y } = this.publicKey;
        const qBits = bitLength(q);
        const qBytes = Math.ceil(qBits / 8);
        let r: bigint;
        let s: bigint;
        if (format === "raw") {
            if (sig.length !== qBytes * 2)
                return false;
            r = bytesToBigInt(sig.subarray(0, qBytes));
            s = bytesToBigInt(sig.subarray(qBytes));
        }
        else {
            try {
                const decoded = decodeDerSignature(sig);
                r = decoded.r;
                s = decoded.s;
            }
            catch {
                return false;
            }
        }
        if (r <= 0n || r >= q || s <= 0n || s >= q)
            return false;
        const z = hashToInteger(hashBytes(hash, input), qBits);
        let w: bigint;
        try {
            w = modInv(s, q);
        }
        catch {
            return false;
        }
        const u1 = mod(z * w, q);
        const u2 = mod(r * w, q);
        const v = mod(mod(modPow(g, u1, p) * modPow(y, u2, p), p), q);
        return v === r;
    }
    /**
     * 使用 DER 格式对消息签名，等价于 `sign(data, { format: "der", hash })`。
     * @param data 待签名的原始消息字节。
     * @param hash 可选摘要算法，默认 SHA-256。
     * @returns DER 编码的 DSA 签名。
     */
    public signDer(data: Uint8Array, hash?: HashAlgorithm | string): Uint8Array {
        return this.sign(data, {
            /** 签名值的编码格式。 */
            format: "der",
            /** 计算消息摘要使用的哈希算法。 */
            hash
        });
    }
    /**
     * 验证 DER 编码的 DSA 签名。
     * @param data 被验证的原始消息字节。
     * @param signature DER 编码的签名。
     * @param hash 可选摘要算法，默认 SHA-256。
     * @returns 签名有效时返回 true，否则返回 false。
     */
    public verifyDer(data: Uint8Array, signature: Uint8Array, hash?: HashAlgorithm | string): boolean {
        return this.verify(data, signature, {
            /** 签名值的编码格式。 */
            format: "der",
            /** 计算消息摘要使用的哈希算法。 */
            hash
        });
    }
}
export default DSA;
