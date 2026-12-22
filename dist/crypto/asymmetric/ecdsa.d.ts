import { type BigIntLike } from "./encoding.js";
import { type ECJwk, type ECJwkInput, type ECKeyLike, type ECKeyPair, type ECPrivateKey, type ECPublicKey, type ECCurveName } from "./ec.js";
import { type HashAlgorithm } from "./hash.js";
/**
 * ECDSA 签名输出的编码格式：固定长度 `r || s`（raw）或 DER SEQUENCE。
 */
export type ECDsaSignatureFormat = "raw" | "der";
/**
 * ECDSA 签名选项。
 */
export interface ECDsaSignOptions {
    /** 摘要算法；默认 P-224 和 P-256 使用 SHA-256，P-384 使用 SHA-384，P-521 使用 SHA-512。 */
    hash?: HashAlgorithm | string;
    /** 签名格式，默认 "raw"（固定长度 r||s / IEEE P1363）。 */
    format?: ECDsaSignatureFormat;
}
/**
 * ECDSA 验签选项。
 */
export interface ECDsaVerifyOptions {
    /**
     * 摘要算法；默认随曲线选择 SHA-256、SHA-384 或 SHA-512。
     */
    hash?: HashAlgorithm | string;
    /**
     * 待验证签名的编码格式，默认 `"raw"`（固定长度 `r || s`）。
     */
    format?: ECDsaSignatureFormat;
}
/**
 * ECDSA 类。`new ECDsa()` / `new ECDsa("P-256")` 会生成新密钥对；
 * 传入组件、JWK 或密钥对对象可导入已有密钥（仅公钥时 verify，含私钥时可 sign）。
 */
export declare class ECDsa {
    /**
     * 当前密钥对使用的 NIST 椭圆曲线规范名称。
     */
    readonly curve: ECCurveName;
    /**
     * 当前实例持有的公钥点及曲线信息。
     */
    readonly publicKey: ECPublicKey;
    /**
     * 当前实例持有的私钥标量；仅导入公钥时为 null。
     */
    readonly privateKey: ECPrivateKey | null;
    /**
     * 使用指定曲线名称生成新 ECDSA 密钥对。
     * @param curve 曲线名称，例如 `"P-256"`、`"P-384"` 或 `"P-521"`。
     */
    constructor(curve?: string);
    /**
     * 从密钥组件、JWK 或已有密钥对导入 ECDSA 密钥。
     * @param key 曲线、点坐标、私钥标量、JWK 或密钥对对象。
     */
    constructor(key: ECKeyLike);
    /**
     * 创建并返回使用指定曲线新生成密钥对的 ECDSA 实例。
     * @param curve 曲线名称，默认 `"P-256"`。
     * @returns 新的 ECDSA 实例。
     */
    static create(curve?: string): ECDsa;
    /**
     * 生成指定曲线的明文 EC 密钥对。
     * @param curve 曲线名称，默认 `"P-256"`。
     * @returns 新生成的公钥与私钥。
     */
    static generateKeyPair(curve?: string): ECKeyPair;
    /**
     * 从组件、JWK 或密钥对导入密钥，返回可用的 ECDSA 实例。
     * @param key 可导入的 EC 密钥材料。
     * @returns 导入后的 ECDSA 实例。
     */
    static importKey(key: ECKeyLike): ECDsa;
    /**
     * 从 EC JWK（公钥或含 `d` 的私钥）导入并创建 ECDSA 实例。
     * @param jwk EC JWK 对象或其输入形式。
     * @returns 导入后的 ECDSA 实例。
     */
    static fromJwk(jwk: ECJwkInput | ECJwk): ECDsa;
    /**
     * 由曲线名称与私钥标量构造 ECDSA 实例，并推导对应公钥。
     * @param curve 曲线名称。
     * @param d 私钥标量。
     * @returns 包含公私钥的 ECDSA 实例。
     */
    static fromPrivateKey(curve: string, d: BigIntLike): ECDsa;
    /**
     * 由曲线名称与公钥点坐标构造仅含公钥的 ECDSA 实例。
     * @param curve 曲线名称。
     * @param x 公钥点横坐标。
     * @param y 公钥点纵坐标。
     * @returns 用于验签的 ECDSA 实例。
     */
    static fromPublicKey(curve: string, x: BigIntLike, y: BigIntLike): ECDsa;
    /**
     * 将签名分量 `r`、`s` 编码为 DER 签名。
     * @param r 第一个正整数签名分量。
     * @param s 第二个正整数签名分量。
     * @returns DER 编码的签名。
     */
    static encodeDerSignature(r: bigint, s: bigint): Uint8Array;
    /**
     * 解码 DER 签名并返回两个正整数签名分量。
     * @param signature DER 编码的签名。
     * @returns 包含 `r` 与 `s` 的对象。
     */
    static decodeDerSignature(signature: Uint8Array): {
        /**
         * 签名的第一个正整数分量。
         */
        r: bigint;
        /**
         * 签名的第二个正整数分量。
         */
        s: bigint;
    };
    /**
     * 当前实例是否包含可用于签名的私钥。
     * @returns 持有私钥时为 `true`，只导入公钥时为 `false`。
     */
    get hasPrivateKey(): boolean;
    /**
     * 获取当前曲线对应的有限域、阶、生成元与默认哈希参数。
     * @returns 当前曲线名称对应的参数对象。
     */
    private getCurveParameters;
    /**
     * 以独立组件对象形式导出公钥副本。
     * @param format 导出格式，省略或传 `"components"`。
     * @returns 公钥组件副本。
     */
    exportPublicKey(format?: "components"): ECPublicKey;
    /**
     * 以 JWK 形式导出公钥。
     * @param format 必须为 `"jwk"`。
     * @returns 仅含公开参数的 EC JWK。
     */
    exportPublicKey(format: "jwk"): ECJwk;
    /**
     * 以独立组件对象形式导出私钥副本。
     * @param format 导出格式，省略或传 `"components"`。
     * @returns 私钥组件副本。
     */
    exportPrivateKey(format?: "components"): ECPrivateKey;
    /**
     * 以 JWK 形式导出包含公钥参数的私钥。
     * @param format 必须为 `"jwk"`。
     * @returns 含私钥标量 `d` 的 EC JWK。
     */
    exportPrivateKey(format: "jwk"): ECJwk;
    /**
     * 将当前密钥导出为 EC JWK，可选择是否包含私钥标量。
     * @param includePrivate 为 true 时导出私钥 JWK，为 false 时仅导出公钥。
     * @returns 公钥或私钥的 EC JWK。
     * @throws {Error} 要求导出私钥但实例不含私钥时抛出。
     */
    toJwk(includePrivate?: boolean): ECJwk;
    /**
     * 对 data 签名。默认输出固定长度 r||s；可用 `{ format: "der" }` 输出 DER。
     * 每次签名使用新的随机数 k（[1, n-1]）。
     * @param data 待签名的原始消息字节。
     * @param options 可选签名配置，或直接指定哈希算法/签名格式名称。
     * @returns 原始格式或 DER 格式的 ECDSA 签名。
     * @throws {Error} 当前实例不含私钥时抛出。
     * @throws {TypeError} 消息或选项类型无效时抛出。
     */
    sign(data: Uint8Array, options?: ECDsaSignOptions | ECDsaSignatureFormat | HashAlgorithm | string): Uint8Array;
    /**
     * 验证签名。签名格式、哈希算法需与签名时一致；格式非法、长度不符或数学验证失败返回 false。
     * @param data 被验证的原始消息字节。
     * @param signature 待验证的原始或 DER 格式签名。
     * @param options 可选验签配置，或直接指定哈希算法/签名格式名称。
     * @returns 签名有效时返回 true，否则返回 false。
     * @throws {TypeError} 消息、签名或选项类型无效时抛出。
     */
    verify(data: Uint8Array, signature: Uint8Array, options?: ECDsaVerifyOptions | ECDsaSignatureFormat | HashAlgorithm | string): boolean;
    /**
     * 使用 DER 格式对消息签名，等价于 `sign(data, { format: "der", hash })`。
     * @param data 待签名的原始消息字节。
     * @param hash 可选摘要算法，默认随曲线选择。
     * @returns DER 编码的 ECDSA 签名。
     */
    signDer(data: Uint8Array, hash?: HashAlgorithm | string): Uint8Array;
    /**
     * 验证 DER 编码的 ECDSA 签名。
     * @param data 被验证的原始消息字节。
     * @param signature DER 编码的签名。
     * @param hash 可选摘要算法，默认随曲线选择。
     * @returns 签名有效时返回 true，否则返回 false。
     */
    verifyDer(data: Uint8Array, signature: Uint8Array, hash?: HashAlgorithm | string): boolean;
}
export default ECDsa;
//# sourceMappingURL=ecdsa.d.ts.map