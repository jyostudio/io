/**
 * NIST P-224 / P-256 / P-384 / P-521 椭圆曲线内部实现：曲线参数、Jacobian 点运算、标量乘、
 * 公钥合法性验证、密钥组件与 JWK 的导入导出。ECDsa 与 ECDiffieHellman 共用本模块。
 */
import { mod, modInv, modPow, randomBigIntBelow } from "./bigint.js";
import { base64UrlDecode, base64UrlEncode, bigIntToBytes, bytesToBigInt, toBigInt, type BigIntLike } from "./encoding.js";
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
const P256_P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const P256_B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
const P256_GX = 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n;
const P256_GY = 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n;
const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const P384_P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffeffffffff0000000000000000ffffffffn;
const P384_B = 0xb3312fa7e23ee7e4988e056be3f82d19181d9c6efe8141120314088f5013875ac656398d8a2ed19d2a85c8edd3ec2aefn;
const P384_GX = 0xaa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab7n;
const P384_GY = 0x3617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5fn;
const P384_N = 0xffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973n;
const P521_P = (1n << 521n) - 1n;
const P521_B = 0x0051953eb9618e1c9a1f929a21a0b68540eea2da725b99b315f3b8b489918ef109e156193951ec7e937b1652c0bd3bb1bf073573df883d2c34f1ef451fd46b503f00n;
const P521_GX = 0x00c6858e06b70404e9cd9e3ecb662395b4429c648139053fb521f828af606b4d3dbaa14b5e77efe75928fe1dc127a2ffa8de3348b3c1856a429bf97e7e31c2e5bd66n;
const P521_GY = 0x011839296a789a3bc0045c8a5fb42c7d1bd998f54449579b446817afbd17273e662c97ee72995ef42640c550b9013fad0761353c7086a272c24088be94769fd16650n;
const P521_N = 0x01fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffa51868783bf2f966b7fcc0148f709a5d03bb5c9b8899c47aebb6fb71e91386409n;
const P224_P = 0xffffffffffffffffffffffffffffffff000000000000000000000001n;
const P224_A = P224_P - 3n;
const P224_B = 0xb4050a850c04b3abf54132565044b0b7d7bfd8ba270b39432355ffb4n;
const P224_GX = 0xb70e0cbd6bb4bf7f321390b94a03c1d356c21122343280d6115c1d21n;
const P224_GY = 0xbd376388b5f723fb4c22dfe6cd4375a05a07476444d5819985007e34n;
const P224_N = 0xffffffffffffffffffffffffffff16a2e0b8f03e13dd29455c5c2a3dn;
const P224: ECCurveParameters = {
    /** 曲线的规范名称。 */
    name: "P-224",
    /** 定义有限域 GF(p) 的素数模数 p。 */
    p: P224_P,
    /** 曲线方程 `y^2 = x^3 + a*x + b` 的一次项系数 a。 */
    a: P224_A,
    /** 曲线方程的常数项 b。 */
    b: P224_B,
    /** 生成元所在基点群的素数阶 n。 */
    n: P224_N,
    /** 基点 G 的横坐标。 */
    gx: P224_GX,
    /** 基点 G 的纵坐标。 */
    gy: P224_GY,
    /** 有限域元素 p 的位长。 */
    fieldBits: 224,
    /** 有限域元素编码为定长大端字节时所需的字节数。 */
    fieldBytes: 28,
    /** 基点群阶 n 的位长。 */
    orderBits: 224,
    /** 群阶 n 编码为定长大端字节时所需的字节数，也是签名单分量的长度。 */
    orderBytes: 28,
    /** 曲线的余因子 h；本模块支持的 NIST 曲线均为 1。 */
    cofactor: 1,
    /** 公开坐标的固定字节长度（与 fieldBytes 相同）。 */
    byteLength: 28,
    /** 签名或协商未显式指定哈希时采用的默认摘要算法。 */
    defaultHash: "SHA-256"
};
const P256: ECCurveParameters = {
    /** 曲线的规范名称。 */
    name: "P-256",
    /** 定义有限域 GF(p) 的素数模数 p。 */
    p: P256_P,
    /** 曲线方程 `y^2 = x^3 + a*x + b` 的一次项系数 a。 */
    a: P256_P - 3n,
    /** 曲线方程的常数项 b。 */
    b: P256_B,
    /** 生成元所在基点群的素数阶 n。 */
    n: P256_N,
    /** 基点 G 的横坐标。 */
    gx: P256_GX,
    /** 基点 G 的纵坐标。 */
    gy: P256_GY,
    /** 有限域元素 p 的位长。 */
    fieldBits: 256,
    /** 有限域元素编码为定长大端字节时所需的字节数。 */
    fieldBytes: 32,
    /** 基点群阶 n 的位长。 */
    orderBits: 256,
    /** 群阶 n 编码为定长大端字节时所需的字节数，也是签名单分量的长度。 */
    orderBytes: 32,
    /** 曲线的余因子 h；本模块支持的 NIST 曲线均为 1。 */
    cofactor: 1,
    /** 公开坐标的固定字节长度（与 fieldBytes 相同）。 */
    byteLength: 32,
    /** 签名或协商未显式指定哈希时采用的默认摘要算法。 */
    defaultHash: "SHA-256"
};
const P384: ECCurveParameters = {
    /** 曲线的规范名称。 */
    name: "P-384",
    /** 定义有限域 GF(p) 的素数模数 p。 */
    p: P384_P,
    /** 曲线方程 `y^2 = x^3 + a*x + b` 的一次项系数 a。 */
    a: P384_P - 3n,
    /** 曲线方程的常数项 b。 */
    b: P384_B,
    /** 生成元所在基点群的素数阶 n。 */
    n: P384_N,
    /** 基点 G 的横坐标。 */
    gx: P384_GX,
    /** 基点 G 的纵坐标。 */
    gy: P384_GY,
    /** 有限域元素 p 的位长。 */
    fieldBits: 384,
    /** 有限域元素编码为定长大端字节时所需的字节数。 */
    fieldBytes: 48,
    /** 基点群阶 n 的位长。 */
    orderBits: 384,
    /** 群阶 n 编码为定长大端字节时所需的字节数，也是签名单分量的长度。 */
    orderBytes: 48,
    /** 曲线的余因子 h；本模块支持的 NIST 曲线均为 1。 */
    cofactor: 1,
    /** 公开坐标的固定字节长度（与 fieldBytes 相同）。 */
    byteLength: 48,
    /** 签名或协商未显式指定哈希时采用的默认摘要算法。 */
    defaultHash: "SHA-384"
};
const P521: ECCurveParameters = {
    /** 曲线的规范名称。 */
    name: "P-521",
    /** 定义有限域 GF(p) 的素数模数 p。 */
    p: P521_P,
    /** 曲线方程 `y^2 = x^3 + a*x + b` 的一次项系数 a。 */
    a: P521_P - 3n,
    /** 曲线方程的常数项 b。 */
    b: P521_B,
    /** 生成元所在基点群的素数阶 n。 */
    n: P521_N,
    /** 基点 G 的横坐标。 */
    gx: P521_GX,
    /** 基点 G 的纵坐标。 */
    gy: P521_GY,
    /** 有限域元素 p 的位长。 */
    fieldBits: 521,
    /** 有限域元素编码为定长大端字节时所需的字节数。 */
    fieldBytes: 66,
    /** 基点群阶 n 的位长。 */
    orderBits: 521,
    /** 群阶 n 编码为定长大端字节时所需的字节数，也是签名单分量的长度。 */
    orderBytes: 66,
    /** 曲线的余因子 h；本模块支持的 NIST 曲线均为 1。 */
    cofactor: 1,
    /** 公开坐标的固定字节长度（与 fieldBytes 相同）。 */
    byteLength: 66,
    /** 签名或协商未显式指定哈希时采用的默认摘要算法。 */
    defaultHash: "SHA-512"
};
/**
 * 将常见别名（含 SEC 名称）规范化为受支持的 NIST 曲线名称。
 * @param curve 曲线名称或别名，默认 `"P-256"`。
 * @returns 规范化曲线名称。
 * @throws {TypeError} 输入不是字符串时抛出。
 * @throws {RangeError} 曲线不受支持时抛出。
 */
export function normalizeCurveName(curve: string = "P-256"): ECCurveName {
    if (typeof curve !== "string")
        throw new TypeError("curve 必须是曲线名称字符串。");
    const key = curve.trim().toLowerCase().replace(/[\s_-]/g, "");
    if (key === "p224" || key === "nistp224" || key === "secp224r1")
        return "P-224";
    if (key === "p256" || key === "nistp256" || key === "prime256v1" || key === "secp256r1") {
        return "P-256";
    }
    if (key === "p384" || key === "nistp384" || key === "secp384r1") {
        return "P-384";
    }
    if (key === "p521" || key === "nistp521" || key === "secp521r1") {
        return "P-521";
    }
    throw new RangeError(`不支持的椭圆曲线：“${curve}”。支持 P-224、P-256、P-384、P-521。`);
}
/**
 * 获取指定名称椭圆曲线的完整参数对象。
 * @param curve 曲线名称或别名，默认 `"P-256"`。
 * @returns 对应曲线的只读参数定义。
 * @throws {TypeError} 参数不是字符串时抛出。
 * @throws {RangeError} 曲线不受支持时抛出。
 */
export function getCurve(curve: string = "P-256"): ECCurveParameters {
    switch (normalizeCurveName(curve)) {
        case "P-224": return P224;
        case "P-256": return P256;
        case "P-384": return P384;
        case "P-521": return P521;
    }
}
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
 * 雅可比射影坐标表示的椭圆曲线点 `(X/Z^2, Y/Z^3)`，Z 为 0 表示无穷远点。
 */
interface JacobianPoint {
    /**
     * 射影横坐标分量 X。
     */
    x: bigint;
    /**
     * 射影纵坐标分量 Y。
     */
    y: bigint;
    /**
     * 射影缩放分量 Z。
     */
    z: bigint;
}
const JAC_INFINITY: JacobianPoint = {
    /** 射影横坐标分量 X。 */
    x: 0n,
    /** 射影纵坐标分量 Y。 */
    y: 1n,
    /** 射影缩放分量 Z。 */
    z: 0n
};
/**
 * 使用适用于 `a = -3` 曲线的公式对雅可比坐标点执行倍点运算。
 * @param point 待倍乘的雅可比点。
 * @param p 有限域素数模数。
 * @returns 倍点后的雅可比点；原点或无穷远点保持无穷远。
 */
function jacDouble(point: JacobianPoint, p: bigint): JacobianPoint {
    const { x: x1, y: y1, z: z1 } = point;
    if (z1 === 0n || y1 === 0n)
        return JAC_INFINITY;
    // 本模块的曲线均满足 a = -3，可使用更省乘法的倍点公式。
    const z1z1 = (z1 * z1) % p;
    const m = mod(3n * (x1 - z1z1) * (x1 + z1z1), p);
    const y1y1 = (y1 * y1) % p;
    const s = (4n * x1 * y1y1) % p;
    const x3 = mod(m * m - 2n * s, p);
    const y3 = mod(m * (s - x3) - 8n * y1y1 * y1y1, p);
    const z3 = (2n * y1 * z1) % p;
    return {
        /** 射影横坐标分量 X。 */
        x: x3,
        /** 射影纵坐标分量 Y。 */
        y: y3,
        /** 射影缩放分量 Z。 */
        z: z3
    };
}
/**
 * 在雅可比坐标下计算两个曲线点之和，并处理无穷远点、倍点及互逆点情形。
 * @param left 第一个加数点。
 * @param right 第二个加数点。
 * @param p 有限域素数模数。
 * @returns 相加后的雅可比点。
 */
function jacAdd(left: JacobianPoint, right: JacobianPoint, p: bigint): JacobianPoint {
    if (left.z === 0n)
        return right;
    if (right.z === 0n)
        return left;
    const z1z1 = (left.z * left.z) % p;
    const z2z2 = (right.z * right.z) % p;
    const u1 = (left.x * z2z2) % p;
    const u2 = (right.x * z1z1) % p;
    const s1 = (((left.y * right.z) % p) * z2z2) % p;
    const s2 = (((right.y * left.z) % p) * z1z1) % p;
    if (u1 === u2) {
        if (s1 === s2)
            return jacDouble(left, p);
        return JAC_INFINITY;
    }
    const h = mod(u2 - u1, p);
    const r = mod(s2 - s1, p);
    const h2 = (h * h) % p;
    const h3 = (h2 * h) % p;
    const u1h2 = (u1 * h2) % p;
    const x3 = mod(r * r - h3 - 2n * u1h2, p);
    const y3 = mod(r * (u1h2 - x3) - s1 * h3, p);
    const z3 = (((h * left.z) % p) * right.z) % p;
    return {
        /** 射影横坐标分量 X。 */
        x: x3,
        /** 射影纵坐标分量 Y。 */
        y: y3,
        /** 射影缩放分量 Z。 */
        z: z3
    };
}
/**
 * 将雅可比坐标点转换为仿射坐标，并在为无穷远点时返回 null。
 * @param point 待转换的雅可比点。
 * @param curve 提供素域模数的曲线参数。
 * @returns 仿射坐标点或表示无穷远点的 null。
 */
function toAffine(point: JacobianPoint, curve: ECCurveParameters): AffinePoint | null {
    if (point.z === 0n)
        return null;
    const zInv = modInv(point.z, curve.p);
    const zInv2 = (zInv * zInv) % curve.p;
    const zInv3 = (zInv2 * zInv) % curve.p;
    return {
        /** 由雅可比坐标还原的仿射横坐标。 */
        x: (point.x * zInv2) % curve.p,
        /** 由雅可比坐标还原的仿射纵坐标。 */
        y: (point.y * zInv3) % curve.p
    };
}
/**
 * 用二进制倍增相加算法计算标量与仿射点的乘积，保留雅可比坐标中间结果。
 * @param curve 当前曲线参数。
 * @param scalar 非负标量。
 * @param point 参与标量乘的仿射点。
 * @returns 乘积点的雅可比坐标。
 * @throws {RangeError} 标量为负数时抛出。
 */
function jacMultiply(curve: ECCurveParameters, scalar: bigint, point: AffinePoint): JacobianPoint {
    if (scalar < 0n)
        throw new RangeError("标量必须是非负整数。");
    if (scalar === 0n)
        return JAC_INFINITY;
    let result = JAC_INFINITY;
    let addend: JacobianPoint = {
        /** 射影横坐标分量 X。 */
        x: point.x,
        /** 射影纵坐标分量 Y。 */
        y: point.y,
        /** 射影缩放分量 Z。 */
        z: 1n
    };
    let k = scalar;
    while (k > 0n) {
        if ((k & 1n) === 1n)
            result = jacAdd(result, addend, curve.p);
        k >>= 1n;
        if (k > 0n)
            addend = jacDouble(addend, curve.p);
    }
    return result;
}
/**
 * 计算曲线上的标量乘法 `scalar * point` 并返回仿射坐标结果。
 * @param curve 当前曲线参数。
 * @param scalar 非负标量。
 * @param point 参与运算的仿射点。
 * @returns 乘积点；结果为无穷远点时返回 null。
 */
export function scalarMultiply(curve: ECCurveParameters, scalar: bigint, point: AffinePoint): AffinePoint | null {
    return toAffine(jacMultiply(curve, scalar, point), curve);
}
/**
 * 计算双标量线性组合 `k1 * point1 + k2 * point2` 并返回仿射点。
 * @param curve 当前曲线参数。
 * @param k1 第一个点的标量。
 * @param point1 第一个仿射点。
 * @param k2 第二个点的标量。
 * @param point2 第二个仿射点。
 * @returns 线性组合所得的仿射点；为无穷远点时返回 null。
 */
export function linearCombination(curve: ECCurveParameters, k1: bigint, point1: AffinePoint, k2: bigint, point2: AffinePoint): AffinePoint | null {
    const first = jacMultiply(curve, k1, point1);
    const second = jacMultiply(curve, k2, point2);
    return toAffine(jacAdd(first, second, curve.p), curve);
}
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
export function validatePublicKey(curve: ECCurveParameters, x: bigint, y: bigint): ECPublicKey {
    if (typeof x !== "bigint" || typeof y !== "bigint") {
        throw new TypeError("公钥坐标必须是 bigint。");
    }
    if (x < 0n || x >= curve.p || y < 0n || y >= curve.p) {
        throw new RangeError("椭圆曲线公钥坐标超出有限域范围。");
    }
    const left = (y * y) % curve.p;
    const x2 = (x * x) % curve.p;
    const x3 = (x2 * x) % curve.p;
    const right = mod(x3 + curve.a * x + curve.b, curve.p);
    if (left !== right) {
        throw new Error("椭圆曲线公钥点不在曲线上。");
    }
    return {
        /** 公钥点所在曲线的规范名称。 */
        curve: curve.name,
        /** 仿射公钥点的横坐标。 */
        x,
        /** 仿射公钥点的纵坐标。 */
        y
    };
}
/**
 * 解码 SEC1 压缩或未压缩 EC 公钥点编码并验证其曲线合法性。
 * @param curve 当前曲线参数。
 * @param encoded SEC1 公钥点字节（0x04 未压缩，0x02/0x03 压缩）。
 * @returns 验证后的 EC 公钥。
 * @throws {TypeError} 输入不是非空字节数组时抛出。
 * @throws {RangeError} 点标签或编码长度非法时抛出。
 * @throws {Error} 点不在曲线上或压缩奇偶位无法还原时抛出。
 */
export function decodeECPoint(curve: ECCurveParameters, encoded: Uint8Array): ECPublicKey {
    if (!(encoded instanceof Uint8Array) || encoded.length < 1)
        throw new TypeError("编码点必须是 Uint8Array。");
    const tag = encoded[0];
    if (tag === 4) {
        if (encoded.length !== 1 + curve.fieldBytes * 2)
            throw new RangeError("未压缩点长度非法。");
        return validatePublicKey(curve, bytesToBigInt(encoded.slice(1, 1 + curve.fieldBytes)), bytesToBigInt(encoded.slice(1 + curve.fieldBytes)));
    }
    if (tag !== 2 && tag !== 3)
        throw new RangeError("仅支持 SEC1 压缩点或未压缩点。");
    if (encoded.length !== 1 + curve.fieldBytes)
        throw new RangeError("压缩点长度非法。");
    return decompressECPoint(curve, bytesToBigInt(encoded.slice(1)), (tag & 1) === 1);
}
/**
 * 由压缩点的横坐标和 y 奇偶标志，通过模平方根恢复完整 EC 公钥点。
 * @param curve 当前曲线参数。
 * @param x 压缩编码提供的横坐标。
 * @param odd 压缩标签指示的 y 坐标奇偶性（true 为奇数）。
 * @returns 还原并验证后的 EC 公钥。
 * @throws {RangeError} 横坐标超出有限域时抛出。
 * @throws {Error} 横坐标无平方根、奇偶性不匹配或求根失败时抛出。
 */
export function decompressECPoint(curve: ECCurveParameters, x: bigint, odd: boolean): ECPublicKey {
    if (x < 0n || x >= curve.p)
        throw new RangeError("压缩点 x 超出有限域范围。");
    const rhs = mod(x * x * x + curve.a * x + curve.b, curve.p);
    if (rhs === 0n) {
        if (odd)
            throw new Error("压缩点奇偶位不匹配。");
        return validatePublicKey(curve, x, 0n);
    }
    if ((curve.p & 3n) === 3n) {
        const y = modPow(rhs, (curve.p + 1n) / 4n, curve.p);
        return validatePublicKey(curve, x, Boolean(y & 1n) === odd ? y : curve.p - y);
    }
    if (modPow(rhs, (curve.p - 1n) / 2n, curve.p) !== 1n)
        throw new Error("压缩点不存在对应的平方根。");
    let q = curve.p - 1n, s = 0;
    while ((q & 1n) === 0n) {
        q >>= 1n;
        s++;
    }
    // P-224 的固定二次非剩余为 11。
    let c = modPow(11n, q, curve.p);
    let t = modPow(rhs, q, curve.p);
    let r = modPow(rhs, (q + 1n) / 2n, curve.p);
    let m = s;
    while (t !== 1n) {
        let i = 1;
        let t2i = (t * t) % curve.p;
        while (i < m && t2i !== 1n) {
            t2i = (t2i * t2i) % curve.p;
            i++;
        }
        if (i >= m)
            throw new Error("平方根求解失败。");
        const b = modPow(c, 1n << BigInt(m - i - 1), curve.p);
        r = (r * b) % curve.p;
        const b2 = (b * b) % curve.p;
        t = (t * b2) % curve.p;
        c = b2;
        m = i;
    }
    if (Boolean(r & 1n) !== odd)
        r = curve.p - r;
    return validatePublicKey(curve, x, r);
}
/**
 * 由 EC 私钥标量计算公钥点 `d * G`。
 * @param curve 当前曲线参数。
 * @param d 私钥标量，须满足 `1 <= d < n`。
 * @returns 对应的已验证 EC 公钥。
 * @throws {RangeError} 私钥标量不在有效范围内时抛出。
 * @throws {Error} 标量乘结果为无穷远点时抛出。
 */
export function derivePublicKey(curve: ECCurveParameters, d: bigint): ECPublicKey {
    if (typeof d !== "bigint" || d < 1n || d >= curve.n) {
        throw new RangeError("EC 私钥标量必须满足 1 <= d < n。");
    }
    const point = scalarMultiply(curve, d, {
        /** 仿射横坐标。 */
        x: curve.gx,
        /** 仿射纵坐标。 */
        y: curve.gy
    });
    if (!point)
        throw new Error("无效的 EC 私钥标量。");
    return validatePublicKey(curve, point.x, point.y);
}
/**
 * 生成指定曲线的新 EC 密钥对：随机选择 `[1, n-1]` 私钥标量并推导公钥。
 * @param curveInput 曲线名称或别名，默认 `"P-256"`。
 * @returns 新生成的公钥与私钥。
 */
export function generateECKeyPair(curveInput: string = "P-256"): ECKeyPair {
    const curve = getCurve(curveInput);
    const d = 1n + randomBigIntBelow(curve.n - 1n);
    const publicKey = derivePublicKey(curve, d);
    return {
        /** 由私钥标量推导出的公钥。 */
        publicKey,
        /** 包含公钥坐标的私钥分量。 */
        privateKey: {
            /** 公钥点所在曲线的规范名称。 */
            curve: publicKey.curve,
            /** 仿射公钥点的横坐标。 */
            x: publicKey.x,
            /** 仿射公钥点的纵坐标。 */
            y: publicKey.y,
            /** 满足 `1 <= d < n` 的私钥标量。 */
            d
        }
    };
}
/**
 * 断言输入是非空对象并返回可按键读取的记录视图。
 * @param input 待验证的对象。
 * @param label 用于错误信息的目标名称。
 * @returns 输入对象的记录视图。
 * @throws {TypeError} 输入为 null 或不是对象时抛出。
 */
function asRecord(input: unknown, label: string): Record<string, any> {
    if (input === null || typeof input !== "object") {
        throw new TypeError(`${label} 必须是对象。`);
    }
    return input as Record<string, any>;
}
/**
 * 解码 JWK 的 Base64URL 坐标或标量字段并校验字节长度上限。
 * @param value 待解码的 JWK 字段值。
 * @param name 字段名，用于错误信息。
 * @param maxBytes 字段允许的最大解码字节数。
 * @returns 解码并转换为大整数后的值。
 * @throws {TypeError} 字段值不是字符串时抛出。
 * @throws {RangeError} 解码为空、超长或 Base64URL 非法时抛出。
 */
function decodeJwkCoordinate(value: unknown, name: string, maxBytes: number): bigint {
    if (typeof value !== "string")
        throw new TypeError(`JWK 字段 ${name} 必须是 Base64URL 字符串。`);
    const bytes = base64UrlDecode(value);
    if (bytes.length === 0 || bytes.length > maxBytes) {
        throw new RangeError(`JWK 字段 ${name} 长度非法。`);
    }
    return bytesToBigInt(bytes);
}
/**
 * 将组件、JWK、密钥对或带 `publicKey` 的对象规范化为经验证的 EC 公钥。
 * @param input 待解析的 EC 密钥输入。
 * @param expectedCurve 可选期望曲线，提供时要求输入曲线与其一致。
 * @returns 已验证的 EC 公钥。
 * @throws {TypeError} 输入结构、曲线名称或坐标字段缺失或类型错误时抛出。
 * @throws {Error} 曲线不匹配、JWK 类型错误或点不在曲线上时抛出。
 */
export function normalizeECPublicKey(input: ECKeyLike | unknown, expectedCurve?: string): ECPublicKey {
    const obj = asRecord(input, "EC 公钥");
    if (obj.publicKey !== undefined && obj.publicKey !== null) {
        return normalizeECPublicKey(obj.publicKey, expectedCurve);
    }
    if (obj.kty !== undefined && obj.kty !== "EC") {
        throw new Error(`不支持的 JWK kty：“${String(obj.kty)}”，期望 “EC”。`);
    }
    let curve: ECCurveParameters;
    if (typeof obj.crv === "string") {
        curve = getCurve(obj.crv);
    }
    else if (typeof obj.curve === "string") {
        curve = getCurve(obj.curve);
    }
    else if (expectedCurve !== undefined) {
        curve = getCurve(expectedCurve);
    }
    else {
        throw new TypeError("EC 公钥缺少曲线名称（curve 或 JWK crv）。");
    }
    const expectedName = expectedCurve === undefined ? undefined : normalizeCurveName(expectedCurve);
    if (expectedName !== undefined && curve.name !== expectedName) {
        throw new Error(`EC 公钥曲线不匹配：期望 ${expectedName}，实际 ${curve.name}。`);
    }
    const isJwk = obj.kty === "EC" || typeof obj.crv === "string";
    if (isJwk) {
        const x = decodeJwkCoordinate(obj.x, "x", curve.fieldBytes);
        const y = decodeJwkCoordinate(obj.y, "y", curve.fieldBytes);
        return validatePublicKey(curve, x, y);
    }
    if (obj.x === undefined || obj.y === undefined) {
        throw new TypeError("EC 公钥缺少坐标 x / y。");
    }
    return validatePublicKey(curve, toBigInt(obj.x, "x"), toBigInt(obj.y, "y"));
}
/**
 * 比较两个 EC 公钥的曲线与仿射坐标是否完全一致。
 * @param left 第一个公钥。
 * @param right 第二个公钥。
 * @returns 曲线、x、y 全部相同时为 true。
 */
function publicKeysMatch(left: ECPublicKey, right: ECPublicKey): boolean {
    return left.curve === right.curve && left.x === right.x && left.y === right.y;
}
/**
 * 将组件、JWK、密钥对或带 `privateKey` 的对象规范化为经验证的 EC 私钥，并核对已有公钥坐标。
 * @param input 待解析的 EC 密钥输入。
 * @param expectedCurve 可选期望曲线，提供时要求输入曲线与其一致。
 * @returns 经数学验证的 EC 私钥。
 * @throws {TypeError} 输入结构、曲线名称或标量字段缺失或类型错误时抛出。
 * @throws {Error} 曲线不匹配、私钥标量无效或公钥坐标与私钥不匹配时抛出。
 */
export function normalizeECPrivateKey(input: ECKeyLike | unknown, expectedCurve?: string): ECPrivateKey {
    const obj = asRecord(input, "EC 私钥");
    if (obj.privateKey !== undefined && obj.privateKey !== null) {
        return normalizeECPrivateKey(obj.privateKey, expectedCurve);
    }
    if (obj.kty !== undefined && obj.kty !== "EC") {
        throw new Error(`不支持的 JWK kty：“${String(obj.kty)}”，期望 “EC”。`);
    }
    let curve: ECCurveParameters;
    if (typeof obj.crv === "string") {
        curve = getCurve(obj.crv);
    }
    else if (typeof obj.curve === "string") {
        curve = getCurve(obj.curve);
    }
    else if (expectedCurve !== undefined) {
        curve = getCurve(expectedCurve);
    }
    else {
        throw new TypeError("EC 私钥缺少曲线名称（curve 或 JWK crv）。");
    }
    const expectedName = expectedCurve === undefined ? undefined : normalizeCurveName(expectedCurve);
    if (expectedName !== undefined && curve.name !== expectedName) {
        throw new Error(`EC 私钥曲线不匹配：期望 ${expectedName}，实际 ${curve.name}。`);
    }
    const isJwk = obj.kty === "EC" || typeof obj.crv === "string";
    let d: bigint;
    let suppliedX: bigint | undefined;
    let suppliedY: bigint | undefined;
    if (isJwk) {
        if (obj.d === undefined)
            throw new TypeError("JWK 私钥缺少字段 d。");
        d = decodeJwkCoordinate(obj.d, "d", curve.orderBytes);
        const hasX = obj.x !== undefined;
        const hasY = obj.y !== undefined;
        if (hasX !== hasY)
            throw new TypeError("JWK 公钥坐标 x 与 y 必须同时提供。");
        if (hasX) {
            suppliedX = decodeJwkCoordinate(obj.x, "x", curve.fieldBytes);
            suppliedY = decodeJwkCoordinate(obj.y, "y", curve.fieldBytes);
        }
    }
    else {
        if (obj.d === undefined)
            throw new TypeError("EC 私钥缺少标量 d。");
        d = toBigInt(obj.d, "d");
        const hasX = obj.x !== undefined;
        const hasY = obj.y !== undefined;
        if (hasX !== hasY)
            throw new TypeError("公钥坐标 x 与 y 必须同时提供。");
        if (hasX) {
            suppliedX = toBigInt(obj.x, "x");
            suppliedY = toBigInt(obj.y, "y");
        }
    }
    const derived = derivePublicKey(curve, d);
    if (suppliedX !== undefined && suppliedY !== undefined) {
        const supplied = validatePublicKey(curve, suppliedX, suppliedY);
        if (!publicKeysMatch(derived, supplied)) {
            throw new Error("EC 私钥与提供的公钥坐标不匹配。");
        }
    }
    return {
        /** 公钥点所在曲线的规范名称。 */
        curve: derived.curve,
        /** 仿射公钥点的横坐标。 */
        x: derived.x,
        /** 仿射公钥点的纵坐标。 */
        y: derived.y,
        /** 满足 `1 <= d < n` 的私钥标量。 */
        d
    };
}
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
export function normalizeECKey(input: ECKeyLike | unknown, options: {
    /**
     * 是否强制要求输入包含私钥。
     */
    private?: boolean;  
    /**
     * 可选的期望曲线名称或别名。
     */
    curve?: string;
} = {}): NormalizedECKey {
    const obj = asRecord(input, "EC 密钥");
    if (obj.publicKey !== undefined && obj.publicKey !== null) {
        let privateKey: ECPrivateKey | null = null;
        if (obj.privateKey !== undefined && obj.privateKey !== null) {
            privateKey = normalizeECPrivateKey(obj.privateKey, options.curve);
        }
        else if (options.private === true) {
            throw new Error("缺少 EC 私钥。");
        }
        const publicKey = normalizeECPublicKey(obj.publicKey, options.curve);
        if (privateKey !== null && !publicKeysMatch(publicKey, privateKey)) {
            throw new Error("EC 公钥与私钥不匹配。");
        }
        return {
            /** 已验证的 EC 公钥。 */
            publicKey,
            /** 经验证的 EC 私钥；仅导入公钥时为 null。 */
            privateKey
        };
    }
    const hasPrivate = obj.d !== undefined;
    if (options.private === true && !hasPrivate) {
        throw new Error("缺少 EC 私钥标量 d。");
    }
    if (hasPrivate) {
        const privateKey = normalizeECPrivateKey(obj, options.curve);
        const publicKey: ECPublicKey = {
            /** 公钥点所在曲线的规范名称。 */
            curve: privateKey.curve,
            /** 仿射公钥点的横坐标。 */
            x: privateKey.x,
            /** 仿射公钥点的纵坐标。 */
            y: privateKey.y
        };
        return {
            /** 已验证的 EC 公钥。 */
            publicKey,
            /** 经验证的 EC 私钥；仅导入公钥时为 null。 */
            privateKey
        };
    }
    const publicKey = normalizeECPublicKey(obj, options.curve);
    return {
        /** 已验证的 EC 公钥。 */
        publicKey,
        /** 经验证的 EC 私钥；仅导入公钥时为 null。 */
        privateKey: null
    };
}
/**
 * 将 EC 公钥及可选私钥导出为固定长度 Base64URL 坐标的 JWK。
 * @param publicKey 要导出的 EC 公钥。
 * @param privateKey 可选私钥；提供时附加 `d` 字段。
 * @returns 仅公钥或含私钥的 EC JWK。
 */
export function exportECJwk(publicKey: ECPublicKey, privateKey?: ECPrivateKey | null): ECJwk {
    const curve = getCurve(publicKey.curve);
    const jwk: {
        /**
         * JWK 密钥类型字段。
         */
        kty: "EC";
        /**
         * JWK 曲线名称字段。
         */
        crv: ECCurveName;
        /**
         * Base64URL 编码的横坐标。
         */
        x: string;
        /**
         * Base64URL 编码的纵坐标。
         */
        y: string;
        /**
         * 可选的 Base64URL 编码私钥标量。
         */
        d?: string;
    } = {
        /** JWK 密钥类型字段。 */
        kty: "EC",
        /** JWK 曲线名称字段。 */
        crv: curve.name,
        /** Base64URL 编码的横坐标。 */
        x: base64UrlEncode(bigIntToBytes(publicKey.x, curve.fieldBytes)),
        /** Base64URL 编码的纵坐标。 */
        y: base64UrlEncode(bigIntToBytes(publicKey.y, curve.fieldBytes))
    };
    if (privateKey) {
        jwk.d = base64UrlEncode(bigIntToBytes(privateKey.d, curve.orderBytes));
    }
    return jwk;
}
/**
 * 复制 EC 公钥组件，避免调用方修改影响实例内部状态。
 * @param key 待复制的公钥。
 * @returns 包含相同曲线与坐标的新公钥对象。
 */
export function cloneECPublicKey(key: ECPublicKey): ECPublicKey {
    return {
        /** 公钥点所在曲线的规范名称。 */
        curve: key.curve,
        /** 仿射公钥点的横坐标。 */
        x: key.x,
        /** 仿射公钥点的纵坐标。 */
        y: key.y
    };
}
/**
 * 复制 EC 私钥组件的全部字段。
 * @param key 待复制的私钥。
 * @returns 包含相同曲线、坐标与私钥标量的新对象。
 */
export function cloneECPrivateKey(key: ECPrivateKey): ECPrivateKey {
    return {
        /** 公钥点所在曲线的规范名称。 */
        curve: key.curve,
        /** 仿射公钥点的横坐标。 */
        x: key.x,
        /** 仿射公钥点的纵坐标。 */
        y: key.y,
        /** 满足 `1 <= d < n` 的私钥标量。 */
        d: key.d
    };
}
