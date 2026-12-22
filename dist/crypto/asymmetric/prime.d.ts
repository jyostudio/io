/**
 * 用小素数表试除候选数，快速排除明显合数；候选本身为小素数时返回 true。
 * @param n 待检验的大整数。
 * @returns 未被小素数整除时为 true。
 */
export declare function passesTrialDivision(n: bigint): boolean;
/**
 * Miller-Rabin 概率素性检测。
 * 先使用一组小素数固定底数，再用随机底数补足 rounds 轮。
 * 对随机候选素数的误判概率不超过 4^(-rounds)。
 * @param n 待检测的大整数。
 * @param rounds 检验轮数，默认 32 轮。
 * @returns 通过全部检验时返回 true，仅表示概率素数。
 * @throws {RangeError} 轮数不是正整数时抛出。
 */
export declare function isProbablePrime(n: bigint, rounds?: number): boolean;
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
export declare function generateProbablePrime(bits: number, options?: PrimeGenerationOptions): bigint;
//# sourceMappingURL=prime.d.ts.map