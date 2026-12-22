/**
 * 概率素数生成与 Miller-Rabin 素性检测（纯 BigInt）。
 * 用于 RSA / DSA 参数与密钥生成，不作为确定性素性证明使用。
 */
import { modPow, randomBigIntBelow, randomBigIntWithBits } from "./bigint.js";
const SMALL_PRIME_LIMIT = 2000;
const SMALL_PRIMES: readonly number[] = (/** 初始化试除使用的小素数表。 @returns 不大于上限的全部素数，按升序排列。 */ () => {
    const composite = new Uint8Array(SMALL_PRIME_LIMIT + 1);
    const primes: number[] = [];
    for (let i = 2; i <= SMALL_PRIME_LIMIT; i++) {
        if (composite[i])
            continue;
        primes.push(i);
        if (i * i <= SMALL_PRIME_LIMIT) {
            for (let j = i * i; j <= SMALL_PRIME_LIMIT; j += i)
                composite[j] = 1;
        }
    }
    return primes;
})();
const FIXED_MILLER_RABIN_BASES: readonly bigint[] = [
    2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n
];
/**
 * 用小素数表试除候选数，快速排除明显合数；候选本身为小素数时返回 true。
 * @param n 待检验的大整数。
 * @returns 未被小素数整除时为 true。
 */
export function passesTrialDivision(n: bigint): boolean {
    for (let i = 0; i < SMALL_PRIMES.length; i++) {
        const prime = BigInt(SMALL_PRIMES[i]);
        if (n === prime)
            return true;
        if (n % prime === 0n)
            return false;
    }
    return true;
}
/**
 * 对单个 Miller-Rabin 底数执行强伪素数检验，判断该底数是否见证通过。
 * @param n 待检验的奇数候选数。
 * @param d 将 `n-1` 写成 `d * 2^s` 时的奇数部分。
 * @param s `n-1` 中因子 2 的个数。
 * @param base 本轮用于检验的底数。
 * @returns 该底数可能通过素性检验时为 true，发现合数证据时为 false。
 */
function millerRabinWitness(n: bigint, d: bigint, s: number, base: bigint): boolean {
    let x = modPow(base, d, n);
    if (x === 1n || x === n - 1n)
        return true;
    for (let r = 1; r < s; r++) {
        x = (x * x) % n;
        if (x === n - 1n)
            return true;
        if (x === 1n)
            return false;
    }
    return false;
}
/**
 * Miller-Rabin 概率素性检测。
 * 先使用一组小素数固定底数，再用随机底数补足 rounds 轮。
 * 对随机候选素数的误判概率不超过 4^(-rounds)。
 * @param n 待检测的大整数。
 * @param rounds 检验轮数，默认 32 轮。
 * @returns 通过全部检验时返回 true，仅表示概率素数。
 * @throws {RangeError} 轮数不是正整数时抛出。
 */
export function isProbablePrime(n: bigint, rounds = 32): boolean {
    if (!Number.isInteger(rounds) || rounds < 1) {
        throw new RangeError("rounds 必须是正整数。");
    }
    if (n < 2n)
        return false;
    if (n === 2n || n === 3n)
        return true;
    if ((n & 1n) === 0n)
        return false;
    if (!passesTrialDivision(n))
        return false;
    // 若 n 小于试除上限的平方，且没有 ≤ 2000 的素因子，则必为素数。
    if (n < BigInt(SMALL_PRIME_LIMIT) * BigInt(SMALL_PRIME_LIMIT))
        return true;
    let d = n - 1n;
    let s = 0;
    while ((d & 1n) === 0n) {
        d >>= 1n;
        s++;
    }
    let checked = 0;
    for (const base of FIXED_MILLER_RABIN_BASES) {
        if (checked >= rounds)
            break;
        if (base >= n - 1n)
            break;
        checked++;
        if (!millerRabinWitness(n, d, s, base))
            return false;
    }
    for (; checked < rounds; checked++) {
        const base = 2n + randomBigIntBelow(n - 3n);
        if (!millerRabinWitness(n, d, s, base))
            return false;
    }
    return true;
}
/**
 * 生成概率素数时的约束与检验强度选项。
 */
export interface PrimeGenerationOptions {
    /** 同时置位最高两位，常用于使两个 RSA 素数的乘积位长稳定。 */
    topTwoBits?: boolean;
    /** Miller-Rabin 轮数，默认 32。 */
    rounds?: number;
}
/**
 * 生成指定二进制位长度、通过 Miller-Rabin 概率检验的随机素数。
 * @param bits 目标素数位长（至少为 2）。
 * @param options 可选的最高两位约束与检验轮数。
 * @returns 生成的奇数概率素数。
 * @throws {RangeError} 位长小于 2 或检验轮数不是正整数时抛出。
 */
export function generateProbablePrime(bits: number, options: PrimeGenerationOptions = {}): bigint {
    if (!Number.isInteger(bits) || bits < 2) {
        throw new RangeError("bits 必须是 ≥ 2 的整数。");
    }
    const rounds = options.rounds ?? 32;
    if (!Number.isInteger(rounds) || rounds < 1) {
        throw new RangeError("rounds 必须是正整数。");
    }
    while (true) {
        const candidate = randomBigIntWithBits(bits, {
            /** 是否要求候选数的最高两位均为 1。 */
            topTwoBits: options.topTwoBits === true,
            /** 是否将最低位置为 1，使结果成为奇数。 */
            odd: true
        });
        if (isProbablePrime(candidate, rounds))
            return candidate;
    }
}
