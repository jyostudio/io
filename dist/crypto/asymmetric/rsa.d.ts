import { type BigIntLike } from "./encoding.js";
import { type HashAlgorithm } from "./hash.js";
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
 * RSA 非对称算法类。
 *
 * 构造方式：
 * - `new RSA()`：生成 2048 位密钥对（等价于 `new RSA(2048)`）；
 * - `new RSA(1024, { publicExponent: 65537 })`：生成指定大小密钥对；
 * - `new RSA(key)` / `new RSA(key, true)`：导入组件、JWK 或密钥对（仅公钥时只能加密与验签）。
 */
export declare class RSA {
    /**
     * 当前 RSA 模数的二进制位长。
     */
    readonly keySize: number;
    /**
     * 当前实例的 RSA 公钥分量。
     */
    readonly publicKey: RSAPublicKey;
    /**
     * 当前实例的 RSA 私钥分量；仅公钥实例时为 null。
     */
    readonly privateKey: RSAPrivateKey | null;
    /**
     * 生成默认 2048 位 RSA 密钥对并初始化实例。
     */
    constructor();
    /**
     * 生成指定长度的 RSA 密钥对并初始化实例。
     * @param keySize 模数位长（512 到 16384 且为 8 的倍数）。
     * @param options 可选的公钥指数等密钥生成选项。
     */
    constructor(keySize: number, options?: RSAKeyGenOptions);
    /**
     * 从密钥组件、JWK 或密钥对导入 RSA 密钥。
     * @param key 可导入的 RSA 公钥、私钥、密钥对、组件或 JWK。
     * @param isPrivate 为 false 时仅保留公钥，为 true 时要求私钥存在。
     */
    constructor(key: RSAKeyInput, isPrivate?: boolean);
    /**
     * 创建并返回生成新密钥对的 RSA 实例（.NET 风格工厂）。
     * @param keySize 模数位长，默认 2048 位。
     * @param options 可选的公钥指数等密钥生成选项。
     * @returns 新的 RSA 实例。
     */
    static create(keySize?: number, options?: RSAKeyGenOptions): RSA;
    /**
     * 生成指定长度的 RSA 密钥对及 CRT 加速参数。
     * @param keySize 模数位长，默认 2048 位。
     * @param options 可选的公钥指数配置。
     * @returns 匹配的公钥与包含 CRT 参数的私钥。
     * @throws {RangeError} 位长或公钥指数不合法时抛出。
     */
    static generateKeyPair(keySize?: number, options?: RSAKeyGenOptions): RSAKeyPair;
    /**
     * 从组件、JWK 或密钥对导入 RSA 密钥；`isPrivate` 为 false 时仅保留公钥，为 true 时要求存在私钥。
     * @param key 可导入的 RSA 密钥输入。
     * @param isPrivate 可选的私钥强制策略。
     * @returns 导入后的 RSA 实例。
     */
    static importKey(key: RSAKeyInput, isPrivate?: boolean): RSA;
    /**
     * 仅导入并保留 RSA 公钥，即使输入包含私钥也会丢弃私钥分量。
     * @param key 任意可导入的 RSA 密钥输入。
     * @returns 仅含公钥的 RSA 实例。
     */
    static importPublicKey(key: RSAKeyInput): RSA;
    /**
     * 导入并保留 RSA 私钥，要求输入中存在私钥指数 d。
     * @param key 任意可导入的 RSA 密钥输入。
     * @returns 含公私钥的 RSA 实例。
     * @throws {Error} 输入缺少私钥参数时抛出。
     */
    static importPrivateKey(key: RSAKeyInput): RSA;
    /**
     * 从 RSA JWK 导入公钥或私钥并创建实例。
     * @param jwk RSA 公钥或私钥 JWK。
     * @returns 导入后的 RSA 实例。
     */
    static fromJwk(jwk: RSAJwk): RSA;
    /**
     * 当前实例是否包含可用于解密和签名的私钥。
     * @returns 持有私钥时为 `true`，只导入公钥时为 `false`。
     */
    get hasPrivateKey(): boolean;
    /**
     * 计算模数 n 的最短无符号大端字节长度，即 RSA 操作使用的模数字节数 k。
     * @returns 模数位数除以 8 后向上取整的结果。
     */
    private getModulusBytes;
    /**
     * 获取当前实例的私钥，不存在时抛出错误。
     * @returns 非空的 RSA 私钥分量。
     * @throws {Error} 当前实例不含私钥时抛出。
     */
    private requirePrivateKey;
    /**
     * 使用私钥执行 RSA 模幂运算：数据完整时走 CRT，否则回退到 `value^d mod n`。
     * @param value 待变换的模 n 整数。
     * @returns 私钥变换后的整数结果。
     * @throws {Error} 当前实例不含私钥时抛出。
     */
    private privateTransform;
    /**
     * 以 bigint 组件对象形式导出 RSA 公钥。
     * @param format 导出格式，省略或传 `"components"`。
     * @returns 公钥组件对象。
     */
    exportPublicKey(format?: "components"): RSAPublicKey;
    /**
     * 以大端字节数组形式导出 RSA 公钥各分量。
     * @param format 必须为 `"bytes"`。
     * @returns 公钥分量的字节形式。
     */
    exportPublicKey(format: "bytes"): RSAPublicKeyBytes;
    /**
     * 以 RFC 7518 公钥 JWK 形式导出 RSA 公钥。
     * @param format 必须为 `"jwk"`。
     * @returns Base64URLUInt 编码的公钥 JWK。
     */
    exportPublicKey(format: "jwk"): RSAPublicKeyJwk;
    /**
     * 以 bigint 组件对象形式导出 RSA 私钥副本。
     * @param format 导出格式，省略或传 `"components"`。
     * @returns 私钥组件副本。
     */
    exportPrivateKey(format?: "components"): RSAPrivateKey;
    /**
     * 以大端字节数组形式导出 RSA 私钥各分量。
     * @param format 必须为 `"bytes"`。
     * @returns 私钥分量的字节形式。
     */
    exportPrivateKey(format: "bytes"): RSAPrivateKeyBytes;
    /**
     * 以 RFC 7518 私钥 JWK 形式导出 RSA 私钥及 CRT 参数。
     * @param format 必须为 `"jwk"`。
     * @returns Base64URLUInt 编码的私钥 JWK。
     */
    exportPrivateKey(format: "jwk"): RSAPrivateKeyJwk;
    /**
     * 将当前 RSA 密钥导出为 JWK，可选择是否包含私钥分量。
     * @param includePrivate 为 true 时导出私钥 JWK，为 false 时仅导出公钥。
     * @returns 公钥或私钥 JWK。
     */
    toJwk(includePrivate?: boolean): RSAPublicKeyJwk | RSAPrivateKeyJwk;
    /**
     * 将当前 RSA 密钥导出为 bigint 组件对象。
     * @param includePrivate 为 true 时导出私钥组件，为 false 时仅导出公钥组件。
     * @returns 公钥或私钥组件对象。
     */
    toComponents(includePrivate?: boolean): RSAPublicKey | RSAPrivateKey;
    /**
     * 加密。默认 OAEP-SHA-256；传 "pkcs1" 可用 PKCS#1 v1.5。
     * 字符串形式还支持哈希名（如 "SHA-384"）表示 OAEP + 指定哈希。
     * @param data 待加密的原始字节。
     * @param options 可选配置对象、填充名称或哈希名称。
     * @returns 长度为模数字节数的密文。
     */
    encrypt(data: Uint8Array, options?: RSAEncryptOptions | RSAEncryptionPadding | HashAlgorithm | string): Uint8Array;
    /**
     * 使用私钥解密 RSA 密文并按与加密一致的填充方案还原明文。
     * @param ciphertext 长度为模数字节数的密文。
     * @param options 可选配置对象、填充名称或哈希名称。
     * @returns 去除填充后的明文。
     * @throws {Error} 无私钥、密文长度或范围无效、填充校验失败时抛出。
     */
    decrypt(ciphertext: Uint8Array, options?: RSADecryptOptions | RSAEncryptionPadding | HashAlgorithm | string): Uint8Array;
    /**
     * 使用 PKCS#1 v1.5 填充加密数据的便捷方法。
     * @param data 待加密明文。
     * @returns 模数长度的密文。
     */
    encryptPkcs1(data: Uint8Array): Uint8Array;
    /**
     * 解密使用 PKCS#1 v1.5 填充加密的密文。
     * @param ciphertext 待解密密文。
     * @returns 还原出的明文。
     */
    decryptPkcs1(ciphertext: Uint8Array): Uint8Array;
    /**
     * 使用 OAEP 填充加密数据的便捷方法。
     * @param data 待加密明文。
     * @param hash OAEP 与 MGF1 使用的哈希算法，默认 SHA-256。
     * @returns 模数长度的密文。
     */
    encryptOaep(data: Uint8Array, hash?: HashAlgorithm | string): Uint8Array;
    /**
     * 解密使用 OAEP 填充加密的密文。
     * @param ciphertext 待解密密文。
     * @param hash 与加密时一致的 OAEP 哈希算法，默认 SHA-256。
     * @returns 还原出的明文。
     */
    decryptOaep(ciphertext: Uint8Array, hash?: HashAlgorithm | string): Uint8Array;
    /**
     * 签名。默认 RSASSA-PKCS1-v1_5 + SHA-256；
     * 使用 `{ padding: "pss", hash, saltLength }` 启用 RSASSA-PSS，saltLength 默认等于摘要长度。
     * @param data 待签名的原始消息字节。
     * @param options 可选配置对象、填充名称或哈希名称。
     * @returns 长度为模数字节数的签名。
     */
    sign(data: Uint8Array, options?: RSASignOptions | RSASignaturePadding | HashAlgorithm | string): Uint8Array;
    /**
     * 验签。签名长度/格式错误、填充错误或数据被篡改时返回 false。
     * 选项必须与签名时一致（尤其 PSS 的 hash 与 saltLength）。
     * @param data 被验证的原始消息字节。
     * @param signature 待验证的 RSA 签名。
     * @param options 可选验签配置，或直接指定填充/哈希名称。
     * @returns 签名有效时返回 true，否则返回 false。
     */
    verify(data: Uint8Array, signature: Uint8Array, options?: RSAVerifyOptions | RSASignaturePadding | HashAlgorithm | string): boolean;
    /**
     * 使用 RSASSA-PKCS1-v1_5 对消息签名的便捷方法。
     * @param data 待签名消息。
     * @param hash 摘要算法，默认 SHA-256。
     * @returns 模数长度的签名。
     */
    signPkcs1(data: Uint8Array, hash?: HashAlgorithm | string): Uint8Array;
    /**
     * 验证 RSASSA-PKCS1-v1_5 签名的便捷方法。
     * @param data 被验证的消息。
     * @param signature 待验证签名。
     * @param hash 摘要算法，默认 SHA-256。
     * @returns 签名有效时返回 true，否则返回 false。
     */
    verifyPkcs1(data: Uint8Array, signature: Uint8Array, hash?: HashAlgorithm | string): boolean;
    /**
     * 使用 RSASSA-PSS 对消息签名的便捷方法；省略 `saltLength` 时等于摘要长度。
     * @param data 待签名消息。
     * @param options PSS 选项（哈希、盐长度）或哈希算法名称。
     * @returns 模数长度的 PSS 签名。
     */
    signPss(data: Uint8Array, options?: Omit<RSASignOptions, "padding"> | HashAlgorithm | string): Uint8Array;
    /**
     * 验证 RSASSA-PSS 签名的便捷方法；省略 `saltLength` 时等于摘要长度。
     * @param data 被验证的消息。
     * @param signature 待验证的 PSS 签名。
     * @param options PSS 验签选项或哈希算法名称。
     * @returns 签名有效时返回 true，否则返回 false。
     */
    verifyPss(data: Uint8Array, signature: Uint8Array, options?: Omit<RSAVerifyOptions, "padding"> | HashAlgorithm | string): boolean;
}
export default RSA;
//# sourceMappingURL=rsa.d.ts.map