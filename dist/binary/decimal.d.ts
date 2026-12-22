/**
 * .NET Decimal 的原始 4 个 32 位字。
 */
export interface DecimalRawWords {
    /**
     * 96 位系数的低 32 位字。
     */
    lo: number;
    /**
     * 96 位系数的中间 32 位字。
     */
    mid: number;
    /**
     * 96 位系数的高 32 位字。
     */
    hi: number;
    /**
     * 包含小数位缩放（bit 16-23）与符号位（bit 31）的标志字。
     */
    flags: number;
}
/**
 * 可隐式转换为 Decimal 的输入类型。
 */
type DecimalValue = Decimal | string | bigint | number;
/**
 * 精确保存 .NET Decimal 128 位格式（96 位无符号系数 + 0..28 小数位数 + 符号）。
 */
export declare class Decimal {
    #private;
    /**
     * 96 位无符号系数的最大值（2^96 - 1）。
     */
    static readonly MAX_COEFFICIENT: bigint;
    /**
     * 支持的最大小数位数。
     */
    static readonly MAX_SCALE = 28;
    /**
     * 使用零值初始化 Decimal。
     */
    constructor();
    /**
     * 从字符串、number、bigint 或另一个 Decimal 初始化。
     * string 按 .NET Decimal.Parse 语义构造：保留最多 28 位小数，超出部分按四舍六入五成双舍入，
     * 极小值舍入为 scale 28 的零，整数位或舍入结果超出 96 位系数时抛出 RangeError。
     * number 先经 String(value) 转换为最短十进制字符串后再按上述规则解析。
     * @param value 要转换的值。
     */
    constructor(value: string | number | bigint | Decimal);
    /**
     * 从原始 4 个 32 位字对象初始化。
     * @param words 原始字对象。
     */
    constructor(words: DecimalRawWords);
    /**
     * 从 16 字节小端表示初始化。
     * @param bytes 16 字节数据。
     */
    constructor(bytes: Uint8Array | ArrayBufferLike | ArrayLike<number>);
    /**
     * 从原始 lo、mid、hi、flags 字初始化。
     * @param lo 低 32 位系数。
     * @param mid 中间 32 位系数。
     * @param hi 高 32 位系数。
     * @param flags 比例与符号标志。
     */
    constructor(lo: number, mid: number, hi: number, flags: number);
    /**
     * 获取 96 位无符号系数。
     */
    get coefficient(): bigint;
    /**
     * 获取小数位数（0..28）。
     */
    get scale(): number;
    /**
     * 获取符号位。
     */
    get isNegative(): boolean;
    /**
     * 返回原始 4 个 32 位字（lo、mid、hi、flags）。
     * @returns 原始字对象。
     */
    toRawWords(): DecimalRawWords;
    /**
     * 返回 .NET Decimal 的 16 字节小端表示（lo、mid、hi、flags）。
     * @returns 16 字节 Uint8Array。
     */
    toBytes(): Uint8Array;
    /**
     * 从 16 字节小端表示创建 Decimal。
     * @param bytes 16 字节数据。
     * @returns 新的 Decimal。
     */
    static fromBytes(bytes: Uint8Array | ArrayLike<number> | ArrayBufferLike): Decimal;
    /**
     * 从原始 4 个 32 位字创建 Decimal。
     * @param words 原始字对象。
     */
    static fromRawWords(words: DecimalRawWords): Decimal;
    /**
     * 从原始 lo、mid、hi、flags 字创建 Decimal。
     * @param lo 低 32 位系数。
     * @param mid 中间 32 位系数。
     * @param hi 高 32 位系数。
     * @param flags 比例与符号标志。
     */
    static fromRawWords(lo: number, mid: number, hi: number, flags: number): Decimal;
    /**
     * 将字符串、number、bigint 或 Decimal 转换为 Decimal。
     * @param value 要转换的值。
     * @returns Decimal 实例。
     */
    static from(value: string | number | bigint | Decimal): Decimal;
    /**
     * 解析十进制文本；默认使用与区域无关的严格格式，指定 locale 时支持本地分组、货币符号、括号负数和指数。
     * @param text 待解析文本。
     * @param locale 可选的区域设置。
     * @param currency 可选的 ISO 4217 货币代码；提供后仅接受对应货币符号或代码。
     * @returns 解析得到的 Decimal 实例。
     * @throws {TypeError} 输入不是字符串时抛出。
     * @throws {SyntaxError} 文本无法解析时抛出。
     * @throws {RangeError} 数值超出 Decimal 表示范围时抛出。
     */
    static parse(text: string, locale?: string, currency?: string): Decimal;
    /**
     * 按区域设置格式化 Decimal；默认保留内部小数位，显式样式选项遵循 `Intl.NumberFormat`。
     * @param locale 可选的区域设置。
     * @param options 可选的 `Intl.NumberFormatOptions` 格式选项。
     * @returns 本地化十进制字符串。
     */
    toLocaleString(locale?: string, options?: Intl.NumberFormatOptions): string;
    /** 向零截断小数部分，不经过浮点数。 */
    toBigInt(): bigint;
    /**
     * 返回符号取反的新 Decimal，保留系数与小数位数。
     */
    negate(): Decimal;
    /**
     * 返回该数值的绝对值。
     */
    abs(): Decimal;
    /**
     * 按四舍六入五成双规则舍入到指定小数位数。
     * @param decimals 目标小数位数（0 到 28），默认 0。
     * @returns 舍入后的 Decimal 实例。
     * @throws {RangeError} 小数位数越界时抛出。
     */
    round(decimals?: number): Decimal;
    /**
     * 精确相加两个 Decimal 可接受值，并对超出精度的结果进行舍入。
     * @param other 另一个加数。
     * @returns 两数之和。
     */
    add(other: DecimalValue): Decimal;
    /**
     * 精确减去另一个 Decimal 可接受值。
     * @param other 减数。
     * @returns 两数之差。
     */
    subtract(other: DecimalValue): Decimal;
    /**
     * 精确相乘两个 Decimal 可接受值，必要时按 Decimal 精度规则舍入。
     * @param other 乘数。
     * @returns 两数之积。
     */
    multiply(other: DecimalValue): Decimal;
    /**
     * 精确相除两个 Decimal 可接受值；除不尽时扩展至 28 位小数并消除尾零。
     * @param other 除数。
     * @returns 两数之商。
     * @throws {RangeError} 除数为零时抛出。
     */
    divide(other: DecimalValue): Decimal;
    /**
     * 返回精确十进制字符串，按内部 scale 保留尾随零（符合 .NET decimal ToString 语义）；
     * 与 .NET 一致，系数为 0 时不输出负号（负零的符号位仍保留在原始字中）。
     * @returns 精确十进制字符串。
     */
    toString(): string;
    /**
     * 转换为 JS number（超出 53 位精度时按 IEEE-754 double 舍入）。
     * @returns 数值。
     */
    toNumber(): number;
    /**
     * 判断数值是否相等（忽略 scale/尾随零差异，零的符号忽略）。
     * @param other 另一个值。
     * @returns 数值相等时为 true。
     */
    equals(other: Decimal | string | number | bigint): boolean;
    /**
     * 比较两个数值，返回 -1、0 或 1。
     * @param other 另一个值。
     * @returns 小于为 -1，等于为 0，大于为 1。
     */
    compare(other: Decimal | string | number | bigint): number;
}
export default Decimal;
//# sourceMappingURL=decimal.d.ts.map