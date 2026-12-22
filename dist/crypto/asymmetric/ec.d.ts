import { type BigIntLike } from "./encoding.js";
import type { HashAlgorithm } from "./hash.js";
/**
 * 本模块支持的 NIST 素数域椭圆曲线规范名称。
 */
export type ECCurveName = "P-224" | "P-256" | "P-384" | "P-521";
/**
 * 椭圆曲线的域、方程、生成元、阶及序列化参数。
 */
export interface ECCurveParameters {
    /**
     * 曲线的规范名称。
     */
    readonly name: ECCurveName;
    /**
     * 定义有限域 GF(p) 的素数模数 p。
     */
    readonly p: bigint;
    /**
     * 曲线方程 `y^2 = x^3 + a*x + b` 的一次项系数 a。
     */
    readonly a: bigint;
    /**
     * 曲线方程的常数项 b。
     */
    readonly b: bigint;
    /**
     * 生成元所在基点群的素数阶 n。
     */
    readonly n: bigint;
    /**
     * 基点 G 的横坐标。
     */
    readonly gx: bigint;
    /**
     * 基点 G 的纵坐标。
     */
    readonly gy: bigint;
    /**
     * 有限域元素 p 的位长。
     */
    readonly fieldBits: number;
    /**
     * 有限域元素编码为定长大端字节时所需的字节数。
     */
    readonly fieldBytes: number;
    /**
     * 基点群阶 n 的位长。
     */
    readonly orderBits: number;
    /**
     * 群阶 n 编码为定长大端字节时所需的字节数，也是签名单分量的长度。
     */
    readonly orderBytes: number;
    /**
     * 曲线的余因子 h；本模块支持的 NIST 曲线均为 1。
     */
    readonly cofactor: number;
    /** 公开坐标的固定字节长度（与 fieldBytes 相同）。 */
    readonly byteLength: number;
    /**
     * 签名或协商未显式指定哈希时采用的默认摘要算法。
     */
    readonly defaultHash: HashAlgorithm;
}
/**
 * 将常见别名（含 SEC 名称）规范化为受支持的 NIST 曲线名称。
 * @param curve 曲线名称或别名，默认 `"P-256"`。
 * @returns 规范化曲线名称。
 * @throws {TypeError} 输入不是字符串时抛出。
 * @throws {RangeError} 曲线不受支持时抛出。
 */
export declare function normalizeCurveName(curve?: string): ECCurveName;
/**
 * 获取指定名称椭圆曲线的完整参数对象。
 * @param curve 曲线名称或别名，默认 `"P-256"`。
 * @returns 对应曲线的只读参数定义。
 * @throws {TypeError} 参数不是字符串时抛出。
 * @throws {RangeError} 曲线不受支持时抛出。
 */
export declare function getCurve(curve?: string): ECCurveParameters;
/**
 * 已验证的 EC 公钥点。
 */
export interface ECPublicKey {
    /**
     * 公钥点所在曲线的规范名称。
     */
    readonly curve: ECCurveName;
    /**
     * 仿射公钥点的横坐标。
     */
    readonly x: bigint;
    /**
     * 仿射公钥点的纵坐标。
     */
    readonly y: bigint;
}
/**
 * 包含私钥标量及对应公钥坐标的 EC 私钥。
 */
export interface ECPrivateKey extends ECPublicKey {
    /**
     * 满足 `1 <= d < n` 的私钥标量。
     */
    readonly d: bigint;
}
/**
 * 一组 EC 公钥与私钥。
 */
export interface ECKeyPair {
    /**
     * 由私钥标量推导出的公钥。
     */
    readonly publicKey: ECPublicKey;
    /**
     * 包含公钥坐标的私钥分量。
     */
    readonly privateKey: ECPrivateKey;
}
/** 导出的 EC JWK（公开或私有；x/y/d 均为固定长度无符号大端 Base64URL）。 */
export interface ECJwk {
    /**
     * JWK 密钥类型，EC 密钥固定为 `"EC"`。
     */
    readonly kty: "EC";
    /**
     * JWK 曲线标识。
     */
    readonly crv: ECCurveName;
    /**
     * Base64URL 编码的定长大端公钥横坐标。
     */
    readonly x: string;
    /**
     * Base64URL 编码的定长大端公钥纵坐标。
     */
    readonly y: string;
    /**
     * 可选私钥 JWK 中的 Base64URL 编码定长大端私钥标量。
     */
    readonly d?: string;
}
/** EC JWK 输入；允许额外 JWK 字段（alg、key_ops、ext 等）并被忽略。 */
export interface ECJwkInput {
    /**
     * 可选的 JWK 密钥类型字段，提供时必须为 `"EC"`。
     */
    readonly kty?: string;
    /**
     * 可选的 JWK 曲线名称字段。
     */
    readonly crv?: string;
    /**
     * 可选的 Base64URL 公钥横坐标。
     */
    readonly x?: string;
    /**
     * 可选的 Base64URL 公钥纵坐标。
     */
    readonly y?: string;
    /**
     * 可选的 Base64URL 私钥标量。
     */
    readonly d?: string;
    /**
     * 允许携带的其他 JWK 字段（如 `alg`、`kid`、`key_ops`），导入时忽略。
     * @param key JWK 扩展字段的名称。
     * @returns 该扩展字段的原始值，类型由调用方判断。
     */
    readonly [key: string]: unknown;
}
/** EC 密钥组件输入：curve/crv 必填其一；x/y 为公开点坐标，d 为私钥标量。 */
export interface ECKeyComponentsInput {
    /**
     * 可选的曲线名称或别名。
     */
    readonly curve?: string;
    /**
     * 可选的 JWK 风格曲线名称。
     */
    readonly crv?: string;
    /**
     * 可选的公钥点横坐标。
     */
    readonly x?: BigIntLike;
    /**
     * 可选的公钥点纵坐标。
     */
    readonly y?: BigIntLike;
    /**
     * 可选的私钥标量。
     */
    readonly d?: BigIntLike;
}
/**
 * 可导入为 EC 公钥、私钥或密钥对的输入联合类型。
 */
export type ECKeyLike = ECPublicKey | ECPrivateKey | ECKeyPair | ECJwk | ECJwkInput | ECKeyComponentsInput;
/**
 * 仿射坐标表示的椭圆曲线点。
 */
interface AffinePoint {
    /**
     * 仿射横坐标。
     */
    x: bigint;
    /**
     * 仿射纵坐标。
     */
    y: bigint;
}
/**
 * 计算曲线上的标量乘法 `scalar * point` 并返回仿射坐标结果。
 * @param curve 当前曲线参数。
 * @param scalar 非负标量。
 * @param point 参与运算的仿射点。
 * @returns 乘积点；结果为无穷远点时返回 null。
 */
export declare function scalarMultiply(curve: ECCurveParameters, scalar: bigint, point: AffinePoint): AffinePoint | null;
/**
 * 计算双标量线性组合 `k1 * point1 + k2 * point2` 并返回仿射点。
 * @param curve 当前曲线参数。
 * @param k1 第一个点的标量。
 * @param point1 第一个仿射点。
 * @param k2 第二个点的标量。
 * @param point2 第二个仿射点。
 * @returns 线性组合所得的仿射点；为无穷远点时返回 null。
 */
export declare function linearCombination(curve: ECCurveParameters, k1: bigint, point1: AffinePoint, k2: bigint, point2: AffinePoint): AffinePoint | null;
/**
 * 校验公钥坐标位于有限域内且满足当前椭圆曲线方程，并构造公钥对象。
 * @param curve 当前曲线参数。
 * @param x 待验证的公钥横坐标。
 * @param y 待验证的公钥纵坐标。
 * @returns 已验证的 EC 公钥对象。
 * @throws {TypeError} 坐标不是 `bigint` 时抛出。
 * @throws {RangeError} 坐标超出 `[0, p)` 时抛出。
 * @throws {Error} 点不在曲线上时抛出。
 */
export declare function validatePublicKey(curve: ECCurveParameters, x: bigint, y: bigint): ECPublicKey;
/**
 * 解码 SEC1 压缩或未压缩 EC 公钥点编码并验证其曲线合法性。
 * @param curve 当前曲线参数。
 * @param encoded SEC1 公钥点字节（0x04 未压缩，0x02/0x03 压缩）。
 * @returns 验证后的 EC 公钥。
 * @throws {TypeError} 输入不是非空字节数组时抛出。
 * @throws {RangeError} 点标签或编码长度非法时抛出。
 * @throws {Error} 点不在曲线上或压缩奇偶位无法还原时抛出。
 */
export declare function decodeECPoint(curve: ECCurveParameters, encoded: Uint8Array): ECPublicKey;
/**
 * 由压缩点的横坐标和 y 奇偶标志，通过模平方根恢复完整 EC 公钥点。
 * @param curve 当前曲线参数。
 * @param x 压缩编码提供的横坐标。
 * @param odd 压缩标签指示的 y 坐标奇偶性（true 为奇数）。
 * @returns 还原并验证后的 EC 公钥。
 * @throws {RangeError} 横坐标超出有限域时抛出。
 * @throws {Error} 横坐标无平方根、奇偶性不匹配或求根失败时抛出。
 */
export declare function decompressECPoint(curve: ECCurveParameters, x: bigint, odd: boolean): ECPublicKey;
/**
 * 由 EC 私钥标量计算公钥点 `d * G`。
 * @param curve 当前曲线参数。
 * @param d 私钥标量，须满足 `1 <= d < n`。
 * @returns 对应的已验证 EC 公钥。
 * @throws {RangeError} 私钥标量不在有效范围内时抛出。
 * @throws {Error} 标量乘结果为无穷远点时抛出。
 */
export declare function derivePublicKey(curve: ECCurveParameters, d: bigint): ECPublicKey;
/**
 * 生成指定曲线的新 EC 密钥对：随机选择 `[1, n-1]` 私钥标量并推导公钥。
 * @param curveInput 曲线名称或别名，默认 `"P-256"`。
 * @returns 新生成的公钥与私钥。
 */
export declare function generateECKeyPair(curveInput?: string): ECKeyPair;
/**
 * 将组件、JWK、密钥对或带 `publicKey` 的对象规范化为经验证的 EC 公钥。
 * @param input 待解析的 EC 密钥输入。
 * @param expectedCurve 可选期望曲线，提供时要求输入曲线与其一致。
 * @returns 已验证的 EC 公钥。
 * @throws {TypeError} 输入结构、曲线名称或坐标字段缺失或类型错误时抛出。
 * @throws {Error} 曲线不匹配、JWK 类型错误或点不在曲线上时抛出。
 */
export declare function normalizeECPublicKey(input: ECKeyLike | unknown, expectedCurve?: string): ECPublicKey;
/**
 * 将组件、JWK、密钥对或带 `privateKey` 的对象规范化为经验证的 EC 私钥，并核对已有公钥坐标。
 * @param input 待解析的 EC 密钥输入。
 * @param expectedCurve 可选期望曲线，提供时要求输入曲线与其一致。
 * @returns 经数学验证的 EC 私钥。
 * @throws {TypeError} 输入结构、曲线名称或标量字段缺失或类型错误时抛出。
 * @throws {Error} 曲线不匹配、私钥标量无效或公钥坐标与私钥不匹配时抛出。
 */
export declare function normalizeECPrivateKey(input: ECKeyLike | unknown, expectedCurve?: string): ECPrivateKey;
/**
 * 规范化后的 EC 密钥材料。
 */
export interface NormalizedECKey {
    /**
     * 已验证的 EC 公钥。
     */
    publicKey: ECPublicKey;
    /**
     * 经验证的 EC 私钥；仅导入公钥时为 null。
     */
    privateKey: ECPrivateKey | null;
}
/**
 * 规范化任意 EC 密钥输入；包含私钥标量 `d` 时同时返回私钥，并校验公私钥是否匹配。
 * @param input 待解析的 EC 密钥输入。
 * @param options 可选的曲线约束与是否强制要求私钥。
 * @param options.private 为 true 时缺少私钥会抛出错误。
 * @param options.curve 期望的曲线名称或别名。
 * @returns 规范化后的公钥与可选私钥。
 */
export declare function normalizeECKey(input: ECKeyLike | unknown, options?: {
    /**
     * 是否强制要求输入包含私钥。
     */
    private?: boolean;
    /**
     * 可选的期望曲线名称或别名。
     */
    curve?: string;
}): NormalizedECKey;
/**
 * 将 EC 公钥及可选私钥导出为固定长度 Base64URL 坐标的 JWK。
 * @param publicKey 要导出的 EC 公钥。
 * @param privateKey 可选私钥；提供时附加 `d` 字段。
 * @returns 仅公钥或含私钥的 EC JWK。
 */
export declare function exportECJwk(publicKey: ECPublicKey, privateKey?: ECPrivateKey | null): ECJwk;
/**
 * 复制 EC 公钥组件，避免调用方修改影响实例内部状态。
 * @param key 待复制的公钥。
 * @returns 包含相同曲线与坐标的新公钥对象。
 */
export declare function cloneECPublicKey(key: ECPublicKey): ECPublicKey;
/**
 * 复制 EC 私钥组件的全部字段。
 * @param key 待复制的私钥。
 * @returns 包含相同曲线、坐标与私钥标量的新对象。
 */
export declare function cloneECPrivateKey(key: ECPrivateKey): ECPrivateKey;
export {};
//# sourceMappingURL=ec.d.ts.map