import { type BigIntLike } from "./encoding.js";
import { type HashAlgorithm } from "./hash.js";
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
 * 校验 DSA 域参数的类型、范围、素数性、整除关系与生成元阶。
 * @param parameters 待校验的 `(p, q, g)` 域参数。
 * @param rounds Miller-Rabin 素性检验轮数，默认 24。
 * @returns 输入域参数的新对象。
 * @throws {TypeError} p、q、g 不是 `bigint` 时抛出。
 * @throws {RangeError} 数值范围、奇偶关系或生成元范围无效时抛出。
 * @throws {Error} 整除关系、素数性或生成元阶不满足 DSA 要求时抛出。
 */
export declare function validateDSAParameters(parameters: DSAParameters, rounds?: number): DSAParameters;
/**
 * 生成 DSA 域参数（概率素数；q 为 qBits 位素数，p = k*q + 1 为 pBits 位素数，
 * g = h^((p-1)/q) mod p != 1）。默认 1024/160。
 * @param options 可选的 pBits、qBits 位长配置。
 * @returns 新生成的 DSA 域参数。
 * @throws {RangeError} 位长配置无效时抛出。
 * @throws {Error} 参数范围或生成元生成失败时抛出。
 */
export declare function generateDSAParameters(options?: DSAParameterOptions): DSAParameters;
/**
 * DSA 类。`new DSA()` 生成默认 1024/160 参数与密钥；`new DSA({ pBits, qBits })` 生成自定义参数；
 * 传入 `{ p, q, g, x?, y? }` 导入密钥（仅参数时基于该参数生成新密钥）。
 */
export declare class DSA {
    /**
     * 当前实例使用的 DSA 域参数 `(p, q, g)`。
     */
    readonly parameters: DSAParameters;
    /**
     * 当前实例持有的 DSA 公钥组件。
     */
    readonly publicKey: DSAPublicKey;
    /**
     * 当前实例持有的 DSA 私钥；仅公钥实例时为 null。
     */
    readonly privateKey: DSAPrivateKey | null;
    /** 使用默认 1024/160 参数生成新密钥对。 */
    constructor();
    /**
     * 按指定位长生成新 DSA 域参数与密钥对。
     * @param options p、q 的位长配置。
     */
    constructor(options: DSAParameterOptions);
    /**
     * 导入 DSA 密钥、密钥对或域参数组件。
     * @param keyOrParameters 可导入的 DSA 密钥或域参数对象。
     */
    constructor(keyOrParameters: DSAKeyLike);
    /**
     * .NET 风格工厂：创建新的 DSA 实例，省略选项时生成默认 1024/160 密钥。
     * @param options 可选的域参数位长配置。
     * @returns 新的 DSA 实例。
     */
    static create(options?: DSAParameterOptions): DSA;
    /**
     * 生成新的 DSA 域参数。
     * @param options 可选的域参数位长配置。
     * @returns 新生成的 `(p, q, g)` 域参数。
     */
    static generateParameters(options?: DSAParameterOptions): DSAParameters;
    /**
     * 从域参数对象导入并校验 DSA 域参数。
     * @param parameters 域参数或含 BigInteger 类字段的参数对象。
     * @returns 校验后的 DSA 域参数。
     */
    static importParameters(parameters: DSAParameters | DSAKeyComponents): DSAParameters;
    /**
     * 生成 DSA 密钥对。无参数时生成 1024/160 域参数与密钥；
     * 传 { pBits, qBits } 生成自定义域参数与密钥；传已有 { p, q, g } 则直接基于该参数生成密钥。
     * @param parametersOrOptions 可选的位长选项或已有域参数。
     * @returns 包含域参数、公钥与私钥的 DSA 密钥对。
     */
    static generateKeyPair(parametersOrOptions?: DSAParameters | DSAParameterOptions): DSAKeyPair;
    /**
     * 导入 DSA 密钥组件或密钥对；仅提供域参数时基于该参数生成新密钥。
     * @param key 可导入的 DSA 密钥材料。
     * @returns 导入后的 DSA 实例。
     */
    static importKey(key: DSAKeyLike): DSA;
    /**
     * 当前实例是否包含可用于签名的私钥。
     * @returns 持有私钥时为 `true`，只导入公钥时为 `false`。
     */
    get hasPrivateKey(): boolean;
    /**
     * 获取当前实例的私钥，不存在时抛出错误。
     * @returns 非空的 DSA 私钥对象。
     * @throws {Error} 当前实例不含私钥时抛出。
     */
    private requirePrivateKey;
    /**
     * 导出公钥组件（bigint）。
     * @returns 包含域参数 `p`、`q`、`g` 和公钥 `y` 的新对象。
     */
    exportPublicKey(): DSAPublicKey;
    /**
     * 导出私钥组件（bigint）；仅公钥实例会抛出 Error。
     * @returns 包含域参数、公钥 `y` 和私钥 `x` 的新对象。
     */
    exportPrivateKey(): DSAPrivateKey;
    /**
     * 将当前密钥导出为组件对象，可选择导出公钥或含私钥的完整分量。
     * @param includePrivate 为 true 时导出私钥分量，默认 false 仅导出公钥。
     * @returns 对应的 DSA 公钥或私钥组件对象。
     */
    toComponents(includePrivate?: boolean): DSAPublicKey | DSAPrivateKey;
    /**
     * 签名。默认输出 IEEE P1363 固定长度 r||s（每分量 ceil(bitLength(q)/8) 字节）；
     * `{ format: "der" }` 输出 DER SEQUENCE。
     * @param data 待签名的原始消息字节。
     * @param options 可选签名配置，或直接指定哈希算法/签名格式名称。
     * @returns 原始格式或 DER 格式的 DSA 签名。
     * @throws {Error} 当前实例不含私钥时抛出。
     * @throws {TypeError} 消息或配置类型无效时抛出。
     */
    sign(data: Uint8Array, options?: DSASignOptions | DSASignatureFormat | HashAlgorithm | string): Uint8Array;
    /**
     * 验签。签名格式、哈希需与签名一致；格式非法、长度不符或数学验证失败返回 false。
     * @param data 被验证的原始消息字节。
     * @param signature 待验证的原始或 DER 格式签名。
     * @param options 可选验签配置，或直接指定哈希算法/签名格式名称。
     * @returns 签名有效时返回 true，否则返回 false。
     * @throws {TypeError} 消息、签名或配置类型无效时抛出。
     */
    verify(data: Uint8Array, signature: Uint8Array, options?: DSAVerifyOptions | DSASignatureFormat | HashAlgorithm | string): boolean;
    /**
     * 使用 DER 格式对消息签名，等价于 `sign(data, { format: "der", hash })`。
     * @param data 待签名的原始消息字节。
     * @param hash 可选摘要算法，默认 SHA-256。
     * @returns DER 编码的 DSA 签名。
     */
    signDer(data: Uint8Array, hash?: HashAlgorithm | string): Uint8Array;
    /**
     * 验证 DER 编码的 DSA 签名。
     * @param data 被验证的原始消息字节。
     * @param signature DER 编码的签名。
     * @param hash 可选摘要算法，默认 SHA-256。
     * @returns 签名有效时返回 true，否则返回 false。
     */
    verifyDer(data: Uint8Array, signature: Uint8Array, hash?: HashAlgorithm | string): boolean;
}
export default DSA;
//# sourceMappingURL=dsa.d.ts.map