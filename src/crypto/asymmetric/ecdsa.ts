/**
 * 纯 TypeScript / BigInt 实现的 ECDSA（NIST P-224 / P-256 / P-384 / P-521）。
 *
 * 默认哈希与曲线匹配：P-224 和 P-256 使用 SHA-256，P-384 使用 SHA-384，P-521 使用 SHA-512
 * （亦支持显式指定 SHA-1 等其他支持的哈希）。
 * 默认签名格式为 IEEE P1363 固定长度 `r || s`（P-224 为 56 字节，P-256 为 64 字节，P-384 为 96 字节，
 * P-521 为 132 字节）；可通过 `{ format: "der" }` 输出/验证
 * DER `SEQUENCE { INTEGER r, INTEGER s }`。
 */
import { decodeDerSignature, encodeDerSignature } from "./asn1.js";
import { mod, modInv, randomBigIntBelow } from "./bigint.js";
import { bytesToBigInt, bigIntToBytes, concatBytes, type BigIntLike } from "./encoding.js";
import { cloneECPrivateKey, cloneECPublicKey, exportECJwk, generateECKeyPair, getCurve, linearCombination, normalizeCurveName, normalizeECKey, scalarMultiply, type ECJwk, type ECJwkInput, type ECKeyLike, type ECKeyPair, type ECPrivateKey, type ECPublicKey, type ECCurveName, type ECCurveParameters } from "./ec.js";
import { hashBytes, normalizeHashAlgorithm, type HashAlgorithm } from "./hash.js";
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
 * 将字符串简写或配置对象规范化为 ECDSA 的哈希算法与签名格式。
 * @param options 配置对象、格式字符串、哈希名称或空值。
 * @param defaultHash 当前曲线未指定哈希时采用的默认哈希。
 * @returns 规范化后的哈希算法与签名格式。
 * @throws {TypeError} 哈希名称不是字符串时抛出。
 * @throws {RangeError} 哈希算法或签名格式不受支持时抛出。
 */
function normalizeEcdsaOptions(options: ECDsaSignOptions | ECDsaVerifyOptions | ECDsaSignatureFormat | HashAlgorithm | string | undefined, defaultHash: HashAlgorithm): {
    /**
     * 用于对消息计算摘要的哈希算法。
     */
    hash: HashAlgorithm;  
    /**
     * 签名编码或验签解码采用的格式。
     */
    format: ECDsaSignatureFormat;
} {
    let hash: HashAlgorithm = defaultHash;
    let format: ECDsaSignatureFormat = "raw";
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
    else if (options !== undefined) {
        if (options.hash !== undefined)
            hash = normalizeHashAlgorithm(options.hash);
        if (options.format !== undefined) {
            const key = String(options.format).trim().toLowerCase();
            if (key !== "raw" && key !== "der") {
                throw new RangeError(`不支持的签名格式：“${String(options.format)}”。支持 "raw" 与 "der"。`);
            }
            format = key;
        }
    }
    return {
        /** 用于对消息计算摘要的哈希算法。 */
        hash,
        /** 签名编码或验签解码采用的格式。 */
        format
    };
}
/**
 * 将摘要转换为 ECDSA 公式使用的整数：摘要长于曲线阶位数时取最左侧相应位。
 * @param digest 哈希摘要字节。
 * @param bits 椭圆曲线阶的位长。
 * @returns 截断后的非负整数表示。
 */
function hashToInteger(digest: Uint8Array, bits: number): bigint {
    const value = bytesToBigInt(digest);
    const excess = digest.length * 8 - bits;
    return excess > 0 ? value >> BigInt(excess) : value;
}
/**
 * 断言参数是字节数组并原样返回，供 ECDSA 公开方法校验输入。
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
 * ECDSA 类。`new ECDsa()` / `new ECDsa("P-256")` 会生成新密钥对；
 * 传入组件、JWK 或密钥对对象可导入已有密钥（仅公钥时 verify，含私钥时可 sign）。
 */
export class ECDsa {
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
     * 使用指定曲线名称生成新 ECDSA 密钥对。
     * @param curve 曲线名称，例如 `"P-256"`、`"P-384"` 或 `"P-521"`。
     */
    public constructor(curve?: string);
    /**
     * 从密钥组件、JWK 或已有密钥对导入 ECDSA 密钥。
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
     * 创建并返回使用指定曲线新生成密钥对的 ECDSA 实例。
     * @param curve 曲线名称，默认 `"P-256"`。
     * @returns 新的 ECDSA 实例。
     */
    public static create(curve: string = "P-256"): ECDsa {
        return new ECDsa(curve);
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
     * 从组件、JWK 或密钥对导入密钥，返回可用的 ECDSA 实例。
     * @param key 可导入的 EC 密钥材料。
     * @returns 导入后的 ECDSA 实例。
     */
    public static importKey(key: ECKeyLike): ECDsa {
        return new ECDsa(key);
    }
    /**
     * 从 EC JWK（公钥或含 `d` 的私钥）导入并创建 ECDSA 实例。
     * @param jwk EC JWK 对象或其输入形式。
     * @returns 导入后的 ECDSA 实例。
     */
    public static fromJwk(jwk: ECJwkInput | ECJwk): ECDsa {
        return new ECDsa(jwk);
    }
    /**
     * 由曲线名称与私钥标量构造 ECDSA 实例，并推导对应公钥。
     * @param curve 曲线名称。
     * @param d 私钥标量。
     * @returns 包含公私钥的 ECDSA 实例。
     */
    public static fromPrivateKey(curve: string, d: BigIntLike): ECDsa {
        return new ECDsa({
            /** 密钥所属曲线的规范名称。 */
            curve: normalizeCurveName(curve),
            /** 椭圆曲线私钥标量。 */
            d
        });
    }
    /**
     * 由曲线名称与公钥点坐标构造仅含公钥的 ECDSA 实例。
     * @param curve 曲线名称。
     * @param x 公钥点横坐标。
     * @param y 公钥点纵坐标。
     * @returns 用于验签的 ECDSA 实例。
     */
    public static fromPublicKey(curve: string, x: BigIntLike, y: BigIntLike): ECDsa {
        return new ECDsa({
            /** 密钥所属曲线的规范名称。 */
            curve: normalizeCurveName(curve),
            /** 公钥点的仿射横坐标。 */
            x,
            /** 公钥点的仿射纵坐标。 */
            y
        });
    }
    /**
     * 将签名分量 `r`、`s` 编码为 DER 签名。
     * @param r 第一个正整数签名分量。
     * @param s 第二个正整数签名分量。
     * @returns DER 编码的签名。
     */
    public static encodeDerSignature(r: bigint, s: bigint): Uint8Array {
        return encodeDerSignature(r, s);
    }
    /**
     * 解码 DER 签名并返回两个正整数签名分量。
     * @param signature DER 编码的签名。
     * @returns 包含 `r` 与 `s` 的对象。
     */
    public static decodeDerSignature(signature: Uint8Array): {
        /**
         * 签名的第一个正整数分量。
         */
        r: bigint;  
        /**
         * 签名的第二个正整数分量。
         */
        s: bigint;
    } {
        return decodeDerSignature(signature);
    }
    /**
     * 当前实例是否包含可用于签名的私钥。
     * @returns 持有私钥时为 `true`，只导入公钥时为 `false`。
     */
    public get hasPrivateKey(): boolean {
        return this.privateKey !== null;
    }
    /**
     * 获取当前曲线对应的有限域、阶、生成元与默认哈希参数。
     * @returns 当前曲线名称对应的参数对象。
     */
    private getCurveParameters(): ECCurveParameters {
        return getCurve(this.curve);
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
            throw new Error("当前 ECDsa 实例不包含私钥。");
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
                throw new Error("当前 ECDsa 实例不包含私钥。");
            return exportECJwk(this.publicKey, this.privateKey);
        }
        return exportECJwk(this.publicKey);
    }
    /**
     * 对 data 签名。默认输出固定长度 r||s；可用 `{ format: "der" }` 输出 DER。
     * 每次签名使用新的随机数 k（[1, n-1]）。
     * @param data 待签名的原始消息字节。
     * @param options 可选签名配置，或直接指定哈希算法/签名格式名称。
     * @returns 原始格式或 DER 格式的 ECDSA 签名。
     * @throws {Error} 当前实例不含私钥时抛出。
     * @throws {TypeError} 消息或选项类型无效时抛出。
     */
    public sign(data: Uint8Array, options?: ECDsaSignOptions | ECDsaSignatureFormat | HashAlgorithm | string): Uint8Array {
        const input = ensureBytes(data, "data");
        if (!this.privateKey)
            throw new Error("ECDsa 签名需要私钥。");
        const curve = this.getCurveParameters();
        const { hash, format } = normalizeEcdsaOptions(options, curve.defaultHash);
        const z = hashToInteger(hashBytes(hash, input), curve.orderBits);
        const d = this.privateKey.d;
        const generator = {
            /** 曲线基点的横坐标。 */
            x: curve.gx,
            /** 曲线基点的纵坐标。 */
            y: curve.gy
        };
        while (true) {
            const k = 1n + randomBigIntBelow(curve.n - 1n);
            const point = scalarMultiply(curve, k, generator);
            if (!point)
                continue;
            const r = point.x % curve.n;
            if (r === 0n)
                continue;
            const s = mod(modInv(k, curve.n) * mod(z + r * d, curve.n), curve.n);
            if (s === 0n)
                continue;
            if (format === "der")
                return encodeDerSignature(r, s);
            return concatBytes(bigIntToBytes(r, curve.orderBytes), bigIntToBytes(s, curve.orderBytes));
        }
    }
    /**
     * 验证签名。签名格式、哈希算法需与签名时一致；格式非法、长度不符或数学验证失败返回 false。
     * @param data 被验证的原始消息字节。
     * @param signature 待验证的原始或 DER 格式签名。
     * @param options 可选验签配置，或直接指定哈希算法/签名格式名称。
     * @returns 签名有效时返回 true，否则返回 false。
     * @throws {TypeError} 消息、签名或选项类型无效时抛出。
     */
    public verify(data: Uint8Array, signature: Uint8Array, options?: ECDsaVerifyOptions | ECDsaSignatureFormat | HashAlgorithm | string): boolean {
        const input = ensureBytes(data, "data");
        const sig = ensureBytes(signature, "signature");
        const curve = this.getCurveParameters();
        const { hash, format } = normalizeEcdsaOptions(options, curve.defaultHash);
        let r: bigint;
        let s: bigint;
        if (format === "raw") {
            if (sig.length !== curve.orderBytes * 2)
                return false;
            r = bytesToBigInt(sig.subarray(0, curve.orderBytes));
            s = bytesToBigInt(sig.subarray(curve.orderBytes));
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
        if (r <= 0n || r >= curve.n || s <= 0n || s >= curve.n)
            return false;
        const z = hashToInteger(hashBytes(hash, input), curve.orderBits);
        let w: bigint;
        try {
            w = modInv(s, curve.n);
        }
        catch {
            return false;
        }
        const u1 = mod(z * w, curve.n);
        const u2 = mod(r * w, curve.n);
        const point = linearCombination(curve, u1, {
            /** 仿射横坐标。 */
            x: curve.gx,
            /** 仿射纵坐标。 */
            y: curve.gy
        }, u2, {
            /** 仿射横坐标。 */
            x: this.publicKey.x,
            /** 仿射纵坐标。 */
            y: this.publicKey.y
        });
        if (!point)
            return false;
        return mod(point.x, curve.n) === r;
    }
    /**
     * 使用 DER 格式对消息签名，等价于 `sign(data, { format: "der", hash })`。
     * @param data 待签名的原始消息字节。
     * @param hash 可选摘要算法，默认随曲线选择。
     * @returns DER 编码的 ECDSA 签名。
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
     * 验证 DER 编码的 ECDSA 签名。
     * @param data 被验证的原始消息字节。
     * @param signature DER 编码的签名。
     * @param hash 可选摘要算法，默认随曲线选择。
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
export default ECDsa;
