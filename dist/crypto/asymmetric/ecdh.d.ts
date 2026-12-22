/**
 * 纯 TypeScript / BigInt 实现的 ECDH（NIST P-224 / P-256 / P-384 / P-521）。
 *
 * - `deriveBits(peer, length?)`：返回 ECDH 原始共享秘密（对端公钥点标量乘后的 x 坐标，
 *   定长大端字节；省略 length 时返回完整坐标，P-224/P-256/P-384/P-521 分别为 28/32/48/66 字节；
 *   指定 length 时按 8 位的倍数截取左侧字节，上限为 fieldBits）。
 * - `deriveKey(peer, options?)`：对原始共享秘密执行 HKDF（默认 HKDF-SHA256、32 字节输出）。
 */
import { type ECCurveName, type ECJwk, type ECJwkInput, type ECKeyLike, type ECKeyPair, type ECPrivateKey, type ECPublicKey } from "./ec.js";
import { type HashAlgorithm } from "./hash.js";
/**
 * 使用 ECDH 原始共享秘密执行 HKDF 密钥派生的选项。
 */
export interface ECDHKeyDerivationOptions {
    /** HKDF 哈希算法，默认 SHA-256。 */
    hash?: HashAlgorithm | string;
    /** 输出密钥字节长度，默认 32。 */
    length?: number;
    /** HKDF 可选盐值，默认空字节串（按 RFC 5869 等同于 HashLen 个零字节）。 */
    salt?: Uint8Array;
    /** HKDF 可选上下文信息，默认空字节串。 */
    info?: Uint8Array;
}
/**
 * ECDiffieHellman 类。`new ECDiffieHellman()` / `new ECDiffieHellman("P-256")` 生成新密钥对；
 * 传入组件、JWK 或密钥对对象导入已有密钥。
 */
export declare class ECDiffieHellman {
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
     * 使用指定曲线名称生成新 ECDH 密钥对。
     * @param curve 曲线名称，例如 `"P-256"`、`"P-384"` 或 `"P-521"`。
     */
    constructor(curve?: string);
    /**
     * 从密钥组件、JWK 或已有密钥对导入 ECDH 密钥。
     * @param key 曲线、点坐标、私钥标量、JWK 或密钥对对象。
     */
    constructor(key: ECKeyLike);
    /**
     * 创建并返回使用指定曲线新生成密钥对的 ECDH 实例。
     * @param curve 曲线名称，默认 `"P-256"`。
     * @returns 新的 ECDH 密钥协商实例。
     */
    static create(curve?: string): ECDiffieHellman;
    /**
     * 生成指定曲线的明文 EC 密钥对。
     * @param curve 曲线名称，默认 `"P-256"`。
     * @returns 新生成的公钥与私钥。
     */
    static generateKeyPair(curve?: string): ECKeyPair;
    /**
     * 从密钥组件、JWK 或密钥对导入密钥并创建 ECDH 实例。
     * @param key 可导入的 EC 密钥材料。
     * @returns 导入后的 ECDH 实例。
     */
    static importKey(key: ECKeyLike): ECDiffieHellman;
    /**
     * 从 EC JWK（公钥或含 `d` 的私钥）导入并创建 ECDH 实例。
     * @param jwk EC JWK 对象或其输入形式。
     * @returns 导入后的 ECDH 实例。
     */
    static fromJwk(jwk: ECJwkInput | ECJwk): ECDiffieHellman;
    /**
     * 当前实例是否包含可用于密钥协商的私钥。
     * @returns 持有私钥时为 `true`，只导入公钥时为 `false`。
     */
    get hasPrivateKey(): boolean;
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
     * 从对端实例、密钥对或公钥材料中提取并校验可用于协商的公钥。
     * @param peer 对端 ECDH 实例、公钥或密钥对对象。
     * @returns 已确认位于当前曲线上的对端公钥。
     */
    private resolvePeerPublicKey;
    /**
     * 计算与对端公钥的 ECDH 原始共享秘密。
     * peer 可为对端 ECDiffieHellman 实例、密钥对、公钥组件或 JWK。
     * length 为所需位数（8 的倍数，8..fieldBits）；省略时返回完整 x 坐标
     * （P-224/P-256/P-384/P-521 分别为 28/32/48/66 字节）。
     * @param peer 对端公钥、ECDH 实例或密钥对。
     * @param length 可选输出位数（8 到曲线字段位数且为 8 的倍数）。
     * @returns 原始共享秘密字节；指定长度时截取 x 坐标左侧对应字节。
     * @throws {Error} 当前实例无私钥或协商结果为无穷远点时抛出。
     * @throws {RangeError} 指定位数无效时抛出。
     */
    deriveBits(peer: ECKeyLike | ECDiffieHellman, length?: number): Uint8Array;
    /**
     * 使用 HKDF 从 ECDH 共享秘密派生密钥材料。
     * 默认：HKDF-SHA256、无盐、无 info、输出 32 字节。
     * @param peer 对端公钥、ECDH 实例或密钥对。
     * @param options 可选 HKDF 配置对象，或直接指定哈希算法名称。
     * @returns 经 HKDF 派生后的密钥字节。
     */
    deriveKey(peer: ECKeyLike | ECDiffieHellman, options?: ECDHKeyDerivationOptions | HashAlgorithm | string): Uint8Array;
    /**
     * 获取 ECDH 原始共享秘密的别名方法，不经过 HKDF 处理。
     * @param peer 对端公钥、ECDH 实例或密钥对。
     * @param length 可选输出位数。
     * @returns 原始共享秘密字节。
     */
    deriveKeyMaterial(peer: ECKeyLike | ECDiffieHellman, length?: number): Uint8Array;
}
export default ECDiffieHellman;
//# sourceMappingURL=ecdh.d.ts.map