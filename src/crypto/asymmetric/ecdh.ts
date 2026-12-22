/**
 * 纯 TypeScript / BigInt 实现的 ECDH（NIST P-224 / P-256 / P-384 / P-521）。
 *
 * - `deriveBits(peer, length?)`：返回 ECDH 原始共享秘密（对端公钥点标量乘后的 x 坐标，
 *   定长大端字节；省略 length 时返回完整坐标，P-224/P-256/P-384/P-521 分别为 28/32/48/66 字节；
 *   指定 length 时按 8 位的倍数截取左侧字节，上限为 fieldBits）。
 * - `deriveKey(peer, options?)`：对原始共享秘密执行 HKDF（默认 HKDF-SHA256、32 字节输出）。
 */
import { cloneECPrivateKey, cloneECPublicKey, exportECJwk, generateECKeyPair, getCurve, normalizeECKey, normalizeECPublicKey, scalarMultiply, type ECCurveName, type ECJwk, type ECJwkInput, type ECKeyLike, type ECKeyPair, type ECPrivateKey, type ECPublicKey } from "./ec.js";
import { bigIntToBytes } from "./encoding.js";
import { hkdfDerive, normalizeHashAlgorithm, type HashAlgorithm } from "./hash.js";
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
 * 将字符串简写或配置对象规范化为完整的 HKDF 派生参数。
 * @param options 哈希算法名称或可选的派生配置对象。
 * @returns 补齐默认值后的哈希、输出长度、盐值与上下文信息。
 * @throws {RangeError} 输出长度不是正整数时抛出。
 * @throws {TypeError} 盐值或上下文信息不是字节数组时抛出。
 */
function normalizeDeriveKeyOptions(options: ECDHKeyDerivationOptions | HashAlgorithm | string | undefined): {
    /**
     * 规范化后的 HKDF 底层哈希算法。
     */
    hash: HashAlgorithm;  
    /**
     * 派生输出密钥的字节长度。
     */
    length: number;  
    /**
     * 传递给 HKDF 提取阶段的盐值。
     */
    salt: Uint8Array;  
    /**
     * 传递给 HKDF 扩展阶段的上下文信息。
     */
    info: Uint8Array;
} {
    let normalized: ECDHKeyDerivationOptions;
    if (typeof options === "string") {
        normalized = {
            /** HKDF 哈希算法，默认 SHA-256。 */
            hash: options
        };
    }
    else if (options === undefined) {
        normalized = {};
    }
    else {
        normalized = options;
    }
    const hash = normalizeHashAlgorithm(normalized.hash ?? "SHA-256");
    const length = normalized.length ?? 32;
    if (!Number.isInteger(length) || length < 1) {
        throw new RangeError("deriveKey 的 length 必须是正整数。");
    }
    const salt = normalized.salt ?? new Uint8Array(0);
    const info = normalized.info ?? new Uint8Array(0);
    if (!(salt instanceof Uint8Array) || !(info instanceof Uint8Array)) {
        throw new TypeError("deriveKey 的 salt 与 info 必须是 Uint8Array。");
    }
    return {
        /** 规范化后的 HKDF 底层哈希算法。 */
        hash,
        /** 派生输出密钥的字节长度。 */
        length,
        /** 传递给 HKDF 提取阶段的盐值。 */
        salt,
        /** 传递给 HKDF 扩展阶段的上下文信息。 */
        info
    };
}
/**
 * ECDiffieHellman 类。`new ECDiffieHellman()` / `new ECDiffieHellman("P-256")` 生成新密钥对；
 * 传入组件、JWK 或密钥对对象导入已有密钥。
 */
export class ECDiffieHellman {
    /**
     * 当前密钥对使用的 NIST 椭圆曲线规范名称。
     */
    public readonly curve: ECCurveName;
    /**
     * 当前实例持有的公钥点及曲线信息。
     */
    public readonly publicKey: ECPublicKey;
    /**
     * 当前实例持有的私钥标量；仅导入公钥时为 null。
     */
    public readonly privateKey: ECPrivateKey | null;
    /**
     * 使用指定曲线名称生成新 ECDH 密钥对。
     * @param curve 曲线名称，例如 `"P-256"`、`"P-384"` 或 `"P-521"`。
     */
    public constructor(curve?: string);
    /**
     * 从密钥组件、JWK 或已有密钥对导入 ECDH 密钥。
     * @param key 曲线、点坐标、私钥标量、JWK 或密钥对对象。
     */
    public constructor(key: ECKeyLike);
    /**
     * 根据传入的是曲线名称还是密钥材料，生成新密钥对或导入已有密钥。
     * @param curveOrKey 曲线名称或可导入的密钥材料，默认生成 `"P-256"` 密钥对。
     */
    public constructor(curveOrKey: string | ECKeyLike = "P-256") {
        if (typeof curveOrKey === "string") {
            const curve = getCurve(curveOrKey);
            const pair = generateECKeyPair(curve.name);
            this.curve = curve.name;
            this.publicKey = cloneECPublicKey(pair.publicKey);
            this.privateKey = cloneECPrivateKey(pair.privateKey);
        }
        else {
            const normalized = normalizeECKey(curveOrKey);
            this.curve = normalized.publicKey.curve;
            this.publicKey = cloneECPublicKey(normalized.publicKey);
            this.privateKey = normalized.privateKey ? cloneECPrivateKey(normalized.privateKey) : null;
        }
    }
    /**
     * 创建并返回使用指定曲线新生成密钥对的 ECDH 实例。
     * @param curve 曲线名称，默认 `"P-256"`。
     * @returns 新的 ECDH 密钥协商实例。
     */
    public static create(curve: string = "P-256"): ECDiffieHellman {
        return new ECDiffieHellman(curve);
    }
    /**
     * 生成指定曲线的明文 EC 密钥对。
     * @param curve 曲线名称，默认 `"P-256"`。
     * @returns 新生成的公钥与私钥。
     */
    public static generateKeyPair(curve: string = "P-256"): ECKeyPair {
        return generateECKeyPair(curve);
    }
    /**
     * 从密钥组件、JWK 或密钥对导入密钥并创建 ECDH 实例。
     * @param key 可导入的 EC 密钥材料。
     * @returns 导入后的 ECDH 实例。
     */
    public static importKey(key: ECKeyLike): ECDiffieHellman {
        return new ECDiffieHellman(key);
    }
    /**
     * 从 EC JWK（公钥或含 `d` 的私钥）导入并创建 ECDH 实例。
     * @param jwk EC JWK 对象或其输入形式。
     * @returns 导入后的 ECDH 实例。
     */
    public static fromJwk(jwk: ECJwkInput | ECJwk): ECDiffieHellman {
        return new ECDiffieHellman(jwk);
    }
    /**
     * 当前实例是否包含可用于密钥协商的私钥。
     * @returns 持有私钥时为 `true`，只导入公钥时为 `false`。
     */
    public get hasPrivateKey(): boolean {
        return this.privateKey !== null;
    }
    /**
     * 以独立组件对象形式导出公钥副本。
     * @param format 导出格式，省略或传 `"components"`。
     * @returns 公钥组件副本。
     */
    public exportPublicKey(format?: "components"): ECPublicKey;
    /**
     * 以 JWK 形式导出公钥。
     * @param format 必须为 `"jwk"`。
     * @returns 仅含公开参数的 EC JWK。
     */
    public exportPublicKey(format: "jwk"): ECJwk;
    /**
     * 按指定格式导出当前公钥，返回组件副本或 JWK。
     * @param format 导出格式，默认 `"components"`。
     * @returns 公钥组件副本或 JWK。
     * @throws {RangeError} 导出格式不受支持时抛出。
     */
    public exportPublicKey(format: "components" | "jwk" = "components"): ECPublicKey | ECJwk {
        if (format === "jwk")
            return exportECJwk(this.publicKey);
        if (format === "components")
            return cloneECPublicKey(this.publicKey);
        throw new RangeError(`不支持的导出格式：“${String(format)}”。支持 "components" 与 "jwk"。`);
    }
    /**
     * 以独立组件对象形式导出私钥副本。
     * @param format 导出格式，省略或传 `"components"`。
     * @returns 私钥组件副本。
     */
    public exportPrivateKey(format?: "components"): ECPrivateKey;
    /**
     * 以 JWK 形式导出包含公钥参数的私钥。
     * @param format 必须为 `"jwk"`。
     * @returns 含私钥标量 `d` 的 EC JWK。
     */
    public exportPrivateKey(format: "jwk"): ECJwk;
    /**
     * 按指定格式导出当前私钥，返回组件副本或 JWK。
     * @param format 导出格式，默认 `"components"`。
     * @returns 私钥组件副本或 JWK。
     * @throws {Error} 当前实例不含私钥时抛出。
     * @throws {RangeError} 导出格式不受支持时抛出。
     */
    public exportPrivateKey(format: "components" | "jwk" = "components"): ECPrivateKey | ECJwk {
        if (!this.privateKey)
            throw new Error("当前 ECDiffieHellman 实例不包含私钥。");
        if (format === "jwk")
            return exportECJwk(this.publicKey, this.privateKey);
        if (format === "components")
            return cloneECPrivateKey(this.privateKey);
        throw new RangeError(`不支持的导出格式：“${String(format)}”。支持 "components" 与 "jwk"。`);
    }
    /**
     * 将当前密钥导出为 EC JWK，可选择是否包含私钥标量。
     * @param includePrivate 为 true 时导出私钥 JWK，为 false 时仅导出公钥。
     * @returns 公钥或私钥的 EC JWK。
     * @throws {Error} 要求导出私钥但实例不含私钥时抛出。
     */
    public toJwk(includePrivate = false): ECJwk {
        if (includePrivate) {
            if (!this.privateKey)
                throw new Error("当前 ECDiffieHellman 实例不包含私钥。");
            return exportECJwk(this.publicKey, this.privateKey);
        }
        return exportECJwk(this.publicKey);
    }
    /**
     * 从对端实例、密钥对或公钥材料中提取并校验可用于协商的公钥。
     * @param peer 对端 ECDH 实例、公钥或密钥对对象。
     * @returns 已确认位于当前曲线上的对端公钥。
     */
    private resolvePeerPublicKey(peer: ECKeyLike | ECDiffieHellman): ECPublicKey {
        let candidate: unknown = peer;
        if (peer !== null && typeof peer === "object" && "publicKey" in peer) {
            const publicKey = (peer as {
                /**
                 * 对端对象上可选的公钥字段。
                 */
                publicKey?: unknown;
            }).publicKey;
            if (publicKey !== undefined && publicKey !== null)
                candidate = publicKey;
        }
        return normalizeECPublicKey(candidate, this.curve);
    }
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
    public deriveBits(peer: ECKeyLike | ECDiffieHellman, length?: number): Uint8Array {
        if (!this.privateKey)
            throw new Error("ECDH 派生共享秘密需要私钥。");
        const curve = getCurve(this.curve);
        const peerPublicKey = this.resolvePeerPublicKey(peer);
        const shared = scalarMultiply(curve, this.privateKey.d, {
            /** 仿射横坐标。 */
            x: peerPublicKey.x,
            /** 仿射纵坐标。 */
            y: peerPublicKey.y
        });
        if (!shared)
            throw new Error("ECDH 共享点为无穷远点。");
        const fullSecret = bigIntToBytes(shared.x, curve.fieldBytes);
        if (length === undefined)
            return fullSecret;
        if (!Number.isInteger(length) || length < 8 || length > curve.fieldBits || length % 8 !== 0) {
            throw new RangeError(`ECDH 派生位数必须是 8 的倍数且在 8..${curve.fieldBits} 之间。`);
        }
        return fullSecret.slice(0, length / 8);
    }
    /**
     * 使用 HKDF 从 ECDH 共享秘密派生密钥材料。
     * 默认：HKDF-SHA256、无盐、无 info、输出 32 字节。
     * @param peer 对端公钥、ECDH 实例或密钥对。
     * @param options 可选 HKDF 配置对象，或直接指定哈希算法名称。
     * @returns 经 HKDF 派生后的密钥字节。
     */
    public deriveKey(peer: ECKeyLike | ECDiffieHellman, options?: ECDHKeyDerivationOptions | HashAlgorithm | string): Uint8Array {
        const { hash, length, salt, info } = normalizeDeriveKeyOptions(options);
        const ikm = this.deriveBits(peer);
        return hkdfDerive(hash, ikm, salt, info, length);
    }
    /**
     * 获取 ECDH 原始共享秘密的别名方法，不经过 HKDF 处理。
     * @param peer 对端公钥、ECDH 实例或密钥对。
     * @param length 可选输出位数。
     * @returns 原始共享秘密字节。
     */
    public deriveKeyMaterial(peer: ECKeyLike | ECDiffieHellman, length?: number): Uint8Array {
        return this.deriveBits(peer, length);
    }
}
export default ECDiffieHellman;
