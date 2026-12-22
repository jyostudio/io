/**
 * 非对称算法共用的 BigInt 数论与随机数工具。
 * 随机字节仅使用 globalThis.crypto.getRandomValues；熵源不可用时显式失败。
 */
import { bytesToBigInt } from "./encoding.js";
import { secureBytes } from "../../internal/random.js";
/**
 * 计算欧几里得取模结果，始终返回 `[0, modulus)` 内的非负余数。
 * @param value 被除数。
 * @param modulus 模数，必须大于 0。
 * @returns 非负余数。
 * @throws {RangeError} 模数不大于 0 时抛出。
 */
export function mod(value: bigint, modulus: bigint): bigint {
    if (modulus <= 0n)
        throw new RangeError("modulus 必须大于 0。");
    const result = value % modulus;
    return result >= 0n ? result : result + modulus;
}
/**
 * 计算非负大整数的二进制位长度，0 的位长度为 0。
 * @param value 待测量的大整数。
 * @returns 二进制表示所需位数。
 * @throws {RangeError} 输入为负数时抛出。
 */
export function bitLength(value: bigint): number {
    if (value < 0n)
        throw new RangeError("bitLength 仅支持非负整数。");
    if (value === 0n)
        return 0;
    return value.toString(2).length;
}
/**
 * 用欧几里得算法计算两个整数的非负最大公约数。
 * @param left 第一个整数。
 * @param right 第二个整数。
 * @returns 两者的最大公约数。
 */
export function gcd(left: bigint, right: bigint): bigint {
    let a = left < 0n ? -left : left;
    let b = right < 0n ? -right : right;
    while (b !== 0n) {
        const t = a % b;
        a = b;
        b = t;
    }
    return a;
}
/**
 * 计算两个整数的非负最小公倍数；任一参数为 0 时返回 0。
 * @param left 第一个整数。
 * @param right 第二个整数。
 * @returns 两者的最小公倍数。
 */
export function lcm(left: bigint, right: bigint): bigint {
    if (left === 0n || right === 0n)
        return 0n;
    const a = left < 0n ? -left : left;
    const b = right < 0n ? -right : right;
    return (a / gcd(a, b)) * b;
}
/**
 * 通过二进制平方乘算法计算 `base^exponent mod modulus`。
 * @param base 底数，可为负数（按模数归一化）。
 * @param exponent 非负指数。
 * @param modulus 模数，必须大于 0。
 * @returns 模幂结果。
 * @throws {RangeError} 指数为负或模数不大于 0 时抛出。
 */
export function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
    if (exponent < 0n)
        throw new RangeError("exponent 必须是非负整数。");
    if (modulus <= 0n)
        throw new RangeError("modulus 必须大于 0。");
    if (modulus === 1n)
        return 0n;
    let result = 1n;
    let factor = mod(base, modulus);
    let power = exponent;
    while (power > 0n) {
        if ((power & 1n) === 1n) {
            result = (result * factor) % modulus;
        }
        power >>= 1n;
        if (power > 0n) {
            factor = (factor * factor) % modulus;
        }
    }
    return result;
}
/**
 * 用扩展欧几里得算法求 `value` 模 `modulus` 的乘法逆元。
 * @param value 待求逆的整数。
 * @param modulus 模数，必须大于 0。
 * @returns `[0, modulus)` 范围内的逆元。
 * @throws {RangeError} 模数不大于 0 或逆元不存在时抛出。
 */
export function modInv(value: bigint, modulus: bigint): bigint {
    if (modulus <= 0n)
        throw new RangeError("modulus 必须大于 0。");
    let oldR = mod(value, modulus);
    let r = modulus;
    if (oldR === 0n)
        throw new RangeError("模逆元不存在。");
    let oldS = 1n;
    let s = 0n;
    while (r !== 0n) {
        const quotient = oldR / r;
        const nextR = oldR - quotient * r;
        oldR = r;
        r = nextR;
        const nextS = oldS - quotient * s;
        oldS = s;
        s = nextS;
    }
    if (oldR !== 1n)
        throw new RangeError("模逆元不存在。");
    return mod(oldS, modulus);
}
/**
 * 生成密码学随机字节（长度可为 0）。
 * Web Crypto 的 getRandomValues 单次上限为 65536 字节，此处自动分块。
 * 系统随机源失败时直接传播错误。
 * @param length 要生成的随机字节数。
 * @returns 指定长度的随机字节数组。
 * @throws {RangeError} 长度不是非负整数时抛出。
 */
export function randomBytes(length: number): Uint8Array {
    if (!Number.isInteger(length) || length < 0) {
        throw new RangeError("length 必须是非负整数。");
    }
    return secureBytes(length);
}
/**
 * 使用拒绝采样生成均匀分布于 `[0, maxExclusive)` 的随机大整数。
 * @param maxExclusive 不包含的上界，必须大于 0。
 * @returns 小于上界的随机大整数。
 * @throws {RangeError} 上界不大于 0 时抛出。
 */
export function randomBigIntBelow(maxExclusive: bigint): bigint {
    if (maxExclusive <= 0n)
        throw new RangeError("maxExclusive 必须大于 0。");
    if (maxExclusive === 1n)
        return 0n;
    const bits = bitLength(maxExclusive - 1n);
    const byteLength = Math.ceil(bits / 8);
    const mask = (1n << BigInt(bits)) - 1n;
    while (true) {
        const candidate = bytesToBigInt(randomBytes(byteLength)) & mask;
        if (candidate < maxExclusive)
            return candidate;
    }
}
/**
 * 生成半开区间 `[minInclusive, maxExclusive)` 内均匀分布的随机大整数。
 * @param minInclusive 包含的下界。
 * @param maxExclusive 不包含的上界。
 * @returns 区间内的随机大整数。
 * @throws {RangeError} 上界不大于下界时抛出。
 */
export function randomBigIntInRange(minInclusive: bigint, maxExclusive: bigint): bigint {
    if (maxExclusive <= minInclusive) {
        throw new RangeError("随机数范围必须满足 minInclusive < maxExclusive。");
    }
    return minInclusive + randomBigIntBelow(maxExclusive - minInclusive);
}
/**
 * 生成指定精确位数的随机大整数，并可按素数生成需要设置最高位或最低位。
 * @param bits 目标二进制位长度。
 * @param options 可选的最高两位与奇数约束。
 * @param options.topTwoBits 为 true 且位数至少为 2 时同时置位最高两位。
 * @param options.odd 为 true 时强制结果为奇数。
 * @returns 指定位数的随机大整数。
 * @throws {RangeError} 位数不是正整数时抛出。
 */
export function randomBigIntWithBits(bits: number, options: {
    /**
     * 是否同时置位最高两位，使生成的整数在乘法中保持稳定位长。
     */
    topTwoBits?: boolean;  
    /**
     * 是否将最低位置为 1，使结果成为奇数。
     */
    odd?: boolean;
} = {}): bigint {
    if (!Number.isInteger(bits) || bits < 1) {
        throw new RangeError("bits 必须是正整数。");
    }
    const byteLength = Math.ceil(bits / 8);
    const excessBits = BigInt(byteLength * 8 - bits);
    let value = bytesToBigInt(randomBytes(byteLength)) >> excessBits;
    value |= 1n << BigInt(bits - 1);
    if (options.topTwoBits && bits >= 2) {
        value |= 1n << BigInt(bits - 2);
    }
    if (options.odd)
        value |= 1n;
    return value;
}
/**
 * 生成指定长度的随机字节，并拒绝零字节（用于 PKCS#1 v1.5 加密填充）。
 * @param length 输出字节数。
 * @returns 全部字节均非零的随机数组。
 * @throws {RangeError} 长度不是非负整数时抛出。
 */
export function randomNonZeroBytes(length: number): Uint8Array {
    if (!Number.isInteger(length) || length < 0) {
        throw new RangeError("length 必须是非负整数。");
    }
    const out = new Uint8Array(length);
    let filled = 0;
    while (filled < length) {
        const remaining = length - filled;
        const chunk = randomBytes(remaining * 2 + 16);
        for (let i = 0; i < chunk.length && filled < length; i++) {
            if (chunk[i] !== 0)
                out[filled++] = chunk[i];
        }
    }
    return out;
}
