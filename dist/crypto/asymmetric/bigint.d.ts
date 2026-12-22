/**
 * 计算欧几里得取模结果，始终返回 `[0, modulus)` 内的非负余数。
 * @param value 被除数。
 * @param modulus 模数，必须大于 0。
 * @returns 非负余数。
 * @throws {RangeError} 模数不大于 0 时抛出。
 */
export declare function mod(value: bigint, modulus: bigint): bigint;
/**
 * 计算非负大整数的二进制位长度，0 的位长度为 0。
 * @param value 待测量的大整数。
 * @returns 二进制表示所需位数。
 * @throws {RangeError} 输入为负数时抛出。
 */
export declare function bitLength(value: bigint): number;
/**
 * 用欧几里得算法计算两个整数的非负最大公约数。
 * @param left 第一个整数。
 * @param right 第二个整数。
 * @returns 两者的最大公约数。
 */
export declare function gcd(left: bigint, right: bigint): bigint;
/**
 * 计算两个整数的非负最小公倍数；任一参数为 0 时返回 0。
 * @param left 第一个整数。
 * @param right 第二个整数。
 * @returns 两者的最小公倍数。
 */
export declare function lcm(left: bigint, right: bigint): bigint;
/**
 * 通过二进制平方乘算法计算 `base^exponent mod modulus`。
 * @param base 底数，可为负数（按模数归一化）。
 * @param exponent 非负指数。
 * @param modulus 模数，必须大于 0。
 * @returns 模幂结果。
 * @throws {RangeError} 指数为负或模数不大于 0 时抛出。
 */
export declare function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint;
/**
 * 用扩展欧几里得算法求 `value` 模 `modulus` 的乘法逆元。
 * @param value 待求逆的整数。
 * @param modulus 模数，必须大于 0。
 * @returns `[0, modulus)` 范围内的逆元。
 * @throws {RangeError} 模数不大于 0 或逆元不存在时抛出。
 */
export declare function modInv(value: bigint, modulus: bigint): bigint;
/**
 * 生成密码学随机字节（长度可为 0）。
 * Web Crypto 的 getRandomValues 单次上限为 65536 字节，此处自动分块。
 * 系统随机源失败时直接传播错误。
 * @param length 要生成的随机字节数。
 * @returns 指定长度的随机字节数组。
 * @throws {RangeError} 长度不是非负整数时抛出。
 */
export declare function randomBytes(length: number): Uint8Array;
/**
 * 使用拒绝采样生成均匀分布于 `[0, maxExclusive)` 的随机大整数。
 * @param maxExclusive 不包含的上界，必须大于 0。
 * @returns 小于上界的随机大整数。
 * @throws {RangeError} 上界不大于 0 时抛出。
 */
export declare function randomBigIntBelow(maxExclusive: bigint): bigint;
/**
 * 生成半开区间 `[minInclusive, maxExclusive)` 内均匀分布的随机大整数。
 * @param minInclusive 包含的下界。
 * @param maxExclusive 不包含的上界。
 * @returns 区间内的随机大整数。
 * @throws {RangeError} 上界不大于下界时抛出。
 */
export declare function randomBigIntInRange(minInclusive: bigint, maxExclusive: bigint): bigint;
/**
 * 生成指定精确位数的随机大整数，并可按素数生成需要设置最高位或最低位。
 * @param bits 目标二进制位长度。
 * @param options 可选的最高两位与奇数约束。
 * @param options.topTwoBits 为 true 且位数至少为 2 时同时置位最高两位。
 * @param options.odd 为 true 时强制结果为奇数。
 * @returns 指定位数的随机大整数。
 * @throws {RangeError} 位数不是正整数时抛出。
 */
export declare function randomBigIntWithBits(bits: number, options?: {
    /**
     * 是否同时置位最高两位，使生成的整数在乘法中保持稳定位长。
     */
    topTwoBits?: boolean;
    /**
     * 是否将最低位置为 1，使结果成为奇数。
     */
    odd?: boolean;
}): bigint;
/**
 * 生成指定长度的随机字节，并拒绝零字节（用于 PKCS#1 v1.5 加密填充）。
 * @param length 输出字节数。
 * @returns 全部字节均非零的随机数组。
 * @throws {RangeError} 长度不是非负整数时抛出。
 */
export declare function randomNonZeroBytes(length: number): Uint8Array;
//# sourceMappingURL=bigint.d.ts.map