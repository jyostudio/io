const DECIMAL_MAX_COEFFICIENT = (1n << 96n) - 1n;
const DECIMAL_MAX_SCALE = 28;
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
 * 将输入规范化为 32 位无符号字，允许传入等价的 32 位有符号整数。
 * @param value 原始字。
 * @param name 字名称。
 * @returns 0..0xFFFFFFFF 范围内的无符号字。
 */
function normalizeRawWord(value: number, name: string): number {
    if (typeof value !== "number" || !Number.isInteger(value) || value < -0x80000000 || value > 0xFFFFFFFF) {
        throw new RangeError(`Decimal 字“${name}”必须是有效的 32 位整数。`);
    }
    return value >>> 0;
}
/**
 * 按指定小数位数对非零十进制有效数字进行 .NET 规则的舍入（四舍六入五成双）。
 * 返回 null 表示结果系数超出 96 位无符号整数范围。
 * @param digits 无前导零的有效数字字符串。
 * @param shift 需要除以 10 的幂次（负值表示乘以 10 的幂次）。
 * @returns 舍入后的系数或 null。
 */
function roundDigitsAtScale(digits: string, shift: bigint): bigint | null {
    if (shift <= 0n) {
        const appendedZeros = -shift;
        const totalDigits = BigInt(digits.length) + appendedZeros;
        if (totalDigits > 29n) {
            return null;
        }
        const zeros = Number(appendedZeros);
        const coefficient = BigInt(digits) * (10n ** BigInt(zeros));
        return coefficient <= DECIMAL_MAX_COEFFICIENT ? coefficient : null;
    }
    const digitCount = BigInt(digits.length);
    if (shift > digitCount) {
        return 0n;
    }
    if (shift === digitCount) {
        const first = digits.charCodeAt(0);
        if (first > 53) {
            return 1n;
        }
        if (first < 53) {
            return 0n;
        }
        for (let i = 1; i < digits.length; i++) {
            if (digits.charCodeAt(i) !== 48) {
                return 1n;
            }
        }
        // 恰好 0.5：向偶数 0 舍入。
        return 0n;
    }
    const drop = Number(shift);
    const split = digits.length - drop;
    if (split > 29) {
        return null;
    }
    let quotient = BigInt(digits.slice(0, split));
    const roundDigit = digits.charCodeAt(split);
    let roundUp = false;
    if (roundDigit > 53) {
        roundUp = true;
    }
    else if (roundDigit === 53) {
        let hasNonZeroTail = false;
        for (let i = split + 1; i < digits.length; i++) {
            if (digits.charCodeAt(i) !== 48) {
                hasNonZeroTail = true;
                break;
            }
        }
        if (hasNonZeroTail || (quotient & 1n) === 1n) {
            roundUp = true;
        }
    }
    if (roundUp) {
        quotient += 1n;
    }
    return quotient <= DECIMAL_MAX_COEFFICIENT ? quotient : null;
}
/**
 * 解析十进制字符串（支持正负号、小数与科学计数法）。
 * 遵循 .NET Decimal.Parse 语义：保留输入 scale（最多 28 位），超出精度时按四舍六入五成双舍入；
 * 极小值舍入为 scale 28 的零；整数位溢出或舍入后超出 96 位系数范围时抛出 RangeError。
 * @param input 待解析字符串。
 * @returns 规范化后的系数、小数位数与符号。
 */
function parseDecimalString(input: string): {
    /**
     * 去除小数点和前导零后的 96 位无符号系数。
     */
    coefficient: bigint;  
    /**
     * 规范化后的小数位数（0 到 28）。
     */
    scale: number;  
    /**
     * 数值的符号是否为负。
     */
    negative: boolean;
} {
    const text = input.trim();
    const match = /^([+-])?(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(text);
    if (!match) {
        throw new SyntaxError(`无法解析 Decimal 字符串：“${input}”。`);
    }
    const negative = match[1] === "-";
    const integerPart = match[2] ?? "";
    const fractionPart = match[3] ?? match[4] ?? "";
    let exponent = 0n;
    if (match[5] !== undefined) {
        // 超出字符串长度 + 29 的指数只能溢出或下溢；避免构造任意长 BigInt。
        const bound = text.length + 30;
        exponent = BigInt(Math.max(-bound, Math.min(bound, Number(match[5]))));
    }
    const scaleExact = BigInt(fractionPart.length) - exponent;
    const digits = (integerPart + fractionPart).replace(/^0+/, "");
    if (digits.length === 0) {
        let zeroScale = scaleExact;
        if (zeroScale < 0n) {
            zeroScale = 0n;
        }
        if (zeroScale > BigInt(DECIMAL_MAX_SCALE)) {
            zeroScale = BigInt(DECIMAL_MAX_SCALE);
        }
        return {
            /** 所有有效数字均为零，不再执行舍入。 */
            coefficient: 0n,
            /** 保留零值的小数位数，并限制在 0 至 28 之间。 */
            scale: Number(zeroScale),
            /** 保留输入符号，以便区分正零与负零。 */
            negative
        };
    }
    let startScale: number;
    if (scaleExact < 0n) {
        startScale = 0;
    }
    else if (scaleExact > BigInt(DECIMAL_MAX_SCALE)) {
        startScale = DECIMAL_MAX_SCALE;
    }
    else {
        startScale = Number(scaleExact);
    }
    for (let scale = startScale; scale >= 0; scale--) {
        const coefficient = roundDigitsAtScale(digits, scaleExact - BigInt(scale));
        if (coefficient !== null) {
            return {
                /** 经舍入后能用 96 位存储的无符号系数。 */
                coefficient,
                /** 在不溢出的前提下保留的小数位数。 */
                scale,
                /** 原数的符号，独立于系数存储。 */
                negative
            };
        }
    }
    throw new RangeError("数值超出 Decimal 的可表示范围。");
}
/**
 * 可隐式转换为 Decimal 的输入类型。
 */
type DecimalValue = Decimal | string | bigint | number;
/**
 * 将本地化的符号、数字、分组与指数标记转换为与区域无关的十进制文本，避免浮点数转换损失精度。
 * @param input 待转换的本地化文本。
 * @param locale 用于识别数字格式的区域设置。
 * @param currency 可选的 ISO 4217 货币代码。
 * @returns 可由通用十进制解析器直接处理的规范化文本。
 * @throws {SyntaxError} 输入不符合该区域格式或包含非法重复标记时抛出。
 */
function normalizeLocalized(input: string, locale: string, currency?: string): string {
    const formatter = new Intl.NumberFormat(locale, {
        /** 指定货币代码时采用货币格式，否则采用普通十进制格式。 */
        style: currency ? "currency" : "decimal",
        /** 用于识别本地货币符号的货币代码。 */
        currency,
        /** 强制输出小数部分，以便提取小数分隔符。 */
        minimumFractionDigits: 1,
        /** 使示例值带有分组符，以便推断分组宽度。 */
        useGrouping: true
    });
    const parts = formatter.formatToParts(-1234567890.1);
    /**
     * 从 Intl 格式片段中查找指定类型的分隔符或符号。
     * @param type `formatToParts` 返回的片段类型。
     * @returns 对应片段文本；不存在时为 undefined。
     */
    const token = (type: string) => parts.find(/** 匹配所需的格式片段类型。 @param p 候选格式片段。 */ p => p.type === type)?.value;
    const decimal = token("decimal")!;
    const group = token("group");
    const digits = new Intl.NumberFormat(locale, {
        /** 单独识别各个数字时禁止插入分组符。 */
        useGrouping: false
    });
    let text = input.replace(/[\u061c\u200e\u200f]/g, "").trim();
    for (let i = 0; i < 10; i++)
        text = text.replaceAll(digits.format(i), String(i));
    text = text.replaceAll(token("minusSign") ?? "-", "-");
    const scientific = new Intl.NumberFormat(locale, {
        /** 生成科学计数法样例以提取本地化指数标记。 */
        notation: "scientific"
    }).formatToParts(10);
    const exp = scientific.find(/** 识别科学计数法的指数分隔符。 @param p 科学计数法样例中的片段。 */ p => p.type === "exponentSeparator")?.value;
    if (exp)
        text = text.replaceAll(exp, "E");
    /**
     * 构造本地化 Decimal 格式错误异常。
     * @returns 新的 SyntaxError。
     */
    const invalid = () => new SyntaxError("无效的本地化 Decimal。");
    let sign = "";
    if (text.startsWith("(") && text.endsWith(")")) {
        sign = "-";
        text = text.slice(1, -1).trim();
    }
    // 允许 -$1、$-1、1 €- 等形式；符号和货币各至多一次。
    const symbols = currency ? [token("currency")!, currency.toUpperCase()] : [];
    let hasCurrency = false;
    for (let i = 0; i < 2; i++) {
        const polarity = text.match(/^[+-]|[+-]$/)?.[0];
        const marker = polarity ?? symbols.find(
            /** 检查文本开头或末尾是否包含货币标记。 @param s 候选货币符号或代码。 */
            s => text.startsWith(s) || text.endsWith(s))
            ?? (!currency ? text.match(/^\p{Sc}|\p{Sc}$/u)?.[0] : undefined);
        if (!marker)
            break;
        if (polarity) {
            if (sign)
                throw invalid();
            sign = polarity;
        }
        else {
            if (hasCurrency)
                throw invalid();
            hasCurrency = true;
        }
        text = (text.startsWith(marker) ? text.slice(marker.length) : text.slice(0, -marker.length)).trim();
    }
    const exponent = text.match(/[eE][+-]?\d+$/)?.[0] ?? "";
    const fields = text.slice(0, text.length - exponent.length).split(decimal);
    if (fields.length > 2 || (fields.length === 2 && !/^\d*$/.test(fields[1])))
        throw invalid();
    let integer = fields[0];
    if (group) {
        if (/^\s$/.test(group))
            integer = integer.replace(/[ \u00a0\u202f]/g, group);
        const groups = integer.split(group);
        if (groups.length > 1) {
            const widths = parts.filter(
                /** 仅保留整数分组。 @param p 数字格式片段。 */
                p => p.type === "integer").map(
                /** 按码点计算分组宽度。 @param p 单个整数分组。 */
                p => [...p.value].length).reverse();
            for (let i = 0; i < groups.length; i++) {
                const width = i === groups.length - 1 ? widths[0] : widths[1];
                if (!groups[i] || (i === 0 ? groups[i].length > width : groups[i].length !== width))
                    throw invalid();
            }
            integer = groups.join("");
        }
    }
    if (!/^\d*$/.test(integer))
        throw invalid();
    return sign + integer + (fields.length === 2 ? "." + fields[1] : "") + exponent;
}
/**
 * 对非负有理数 `numerator / denominator` 执行四舍六入五成双整数舍入。
 * @param numerator 非负分子。
 * @param denominator 正分母。
 * @returns 舍入后的非负整数商。
 */
function roundRatio(numerator: bigint, denominator: bigint): bigint {
    const quotient = numerator / denominator;
    const twice = 2n * (numerator % denominator);
    return twice > denominator || (twice === denominator && quotient % 2n !== 0n) ? quotient + 1n : quotient;
}
/**
 * 精确保存 .NET Decimal 128 位格式（96 位无符号系数 + 0..28 小数位数 + 符号）。
 */
export class Decimal {
    /**
     * 96 位无符号系数的最大值（2^96 - 1）。
     */
    public static readonly MAX_COEFFICIENT = DECIMAL_MAX_COEFFICIENT;
    /**
     * 支持的最大小数位数。
     */
    public static readonly MAX_SCALE = DECIMAL_MAX_SCALE;
    /**
     * 96 位无符号系数。
     */
    #coefficient: bigint = 0n;
    /**
     * 小数位数（0..28）。
     */
    #scale: number = 0;
    /**
     * 符号位。
     */
    #negative: boolean = false;
    /**
     * 使用零值初始化 Decimal。
     */
    public constructor();
    /**
     * 从字符串、number、bigint 或另一个 Decimal 初始化。
     * string 按 .NET Decimal.Parse 语义构造：保留最多 28 位小数，超出部分按四舍六入五成双舍入，
     * 极小值舍入为 scale 28 的零，整数位或舍入结果超出 96 位系数时抛出 RangeError。
     * number 先经 String(value) 转换为最短十进制字符串后再按上述规则解析。
     * @param value 要转换的值。
     */
    public constructor(value: string | number | bigint | Decimal);
    /**
     * 从原始 4 个 32 位字对象初始化。
     * @param words 原始字对象。
     */
    public constructor(words: DecimalRawWords);
    /**
     * 从 16 字节小端表示初始化。
     * @param bytes 16 字节数据。
     */
    public constructor(bytes: Uint8Array | ArrayBufferLike | ArrayLike<number>);
    /**
     * 从原始 lo、mid、hi、flags 字初始化。
     * @param lo 低 32 位系数。
     * @param mid 中间 32 位系数。
     * @param hi 高 32 位系数。
     * @param flags 比例与符号标志。
     */
    public constructor(lo: number, mid: number, hi: number, flags: number);
    /**
     * 按参数数量与类型分派零值、单值、原始字、字节或四字构造重载。
     * @param params 无参数、单个初始化值或四个原始 32 位字。
     * @throws {TypeError} 参数数量或类型不受支持时抛出。
     * @throws {RangeError} 数值或原始字超出 Decimal 可表示范围时抛出。
     */
    public constructor(...params: any) {
        if (params.length === 0) {
            this.#coefficient = 0n;
            this.#scale = 0;
            this.#negative = false;
            return;
        }
        if (params.length === 4) {
            this.#initFromRawWords(params[0], params[1], params[2], params[3]);
            return;
        }
        if (params.length !== 1) {
            throw new TypeError("Decimal 构造函数需要 0 个、1 个值参数或 4 个原始 32 位字。");
        }
        const value = params[0];
        if (value instanceof Decimal) {
            this.#coefficient = value.#coefficient;
            this.#scale = value.#scale;
            this.#negative = value.#negative;
            return;
        }
        if (value !== null && typeof value === "object" && "lo" in value && "mid" in value && "hi" in value && "flags" in value) {
            this.#initFromRawWords(value.lo, value.mid, value.hi, value.flags);
            return;
        }
        if (value instanceof Uint8Array || value instanceof ArrayBuffer || (typeof SharedArrayBuffer !== "undefined" && value instanceof SharedArrayBuffer)) {
            const parsed = Decimal.fromBytes(value as Uint8Array | ArrayBufferLike);
            this.#coefficient = parsed.#coefficient;
            this.#scale = parsed.#scale;
            this.#negative = parsed.#negative;
            return;
        }
        if (Array.isArray(value)) {
            if (value.length === 16) {
                const parsed = Decimal.fromBytes(value);
                this.#coefficient = parsed.#coefficient;
                this.#scale = parsed.#scale;
                this.#negative = parsed.#negative;
                return;
            }
            if (value.length === 4) {
                this.#initFromRawWords(value[0], value[1], value[2], value[3]);
                return;
            }
            throw new RangeError("Decimal 数组长度必须为 4（原始字）或 16（字节）。");
        }
        if (typeof value === "bigint") {
            const negative = value < 0n;
            const coefficient = negative ? -value : value;
            Decimal.#assertRange(coefficient, 0);
            this.#coefficient = coefficient;
            this.#scale = 0;
            this.#negative = negative;
            return;
        }
        if (typeof value === "number") {
            if (!Number.isFinite(value)) {
                throw new RangeError("Decimal 值必须是有限数值。");
            }
            const parsed = parseDecimalString(String(value));
            this.#coefficient = parsed.coefficient;
            this.#scale = parsed.scale;
            this.#negative = parsed.negative;
            return;
        }
        if (typeof value === "string") {
            const parsed = parseDecimalString(value);
            this.#coefficient = parsed.coefficient;
            this.#scale = parsed.scale;
            this.#negative = parsed.negative;
            return;
        }
        throw new TypeError("Decimal 值必须是 string、number、bigint、Decimal 或原始 32 位字对象。");
    }
    /**
     * 从原始 32 位字初始化内部状态并校验范围。
     * @param lo 低 32 位系数。
     * @param mid 中间 32 位系数。
     * @param hi 高 32 位系数。
     * @param flags 小数位缩放与符号标志。
     * @throws {RangeError} 字值、保留位或小数位数非法时抛出。
     */
    #initFromRawWords(lo: number, mid: number, hi: number, flags: number): void {
        const loWord = normalizeRawWord(lo, "lo");
        const midWord = normalizeRawWord(mid, "mid");
        const hiWord = normalizeRawWord(hi, "hi");
        const flagsWord = normalizeRawWord(flags, "flags");
        if ((flagsWord & 0x7F00FFFF) !== 0) {
            throw new RangeError("无效的 Decimal flags：包含未定义的保留位。");
        }
        const scale = (flagsWord >>> 16) & 0xFF;
        if (scale > DECIMAL_MAX_SCALE) {
            throw new RangeError("Decimal 小数位数超出范围（0..28）。");
        }
        this.#coefficient = BigInt(loWord) + (BigInt(midWord) << 32n) + (BigInt(hiWord) << 64n);
        this.#scale = scale;
        this.#negative = (flagsWord & 0x80000000) !== 0;
    }
    /**
     * 校验系数与小数位数范围。
     * @param coefficient 待校验的 96 位无符号系数。
     * @param scale 待校验的小数位数。
     * @throws {RangeError} 系数或小数位数越界时抛出。
     */
    static #assertRange(coefficient: bigint, scale: number): void {
        if (coefficient < 0n || coefficient > DECIMAL_MAX_COEFFICIENT) {
            throw new RangeError("Decimal 系数超出 96 位无符号整数范围。");
        }
        if (!Number.isInteger(scale) || scale < 0 || scale > DECIMAL_MAX_SCALE) {
            throw new RangeError("Decimal 小数位数超出范围（0..28）。");
        }
    }
    /**
     * 获取 96 位无符号系数。
     */
    public get coefficient(): bigint {
        return this.#coefficient;
    }
    /**
     * 获取小数位数（0..28）。
     */
    public get scale(): number {
        return this.#scale;
    }
    /**
     * 获取符号位。
     */
    public get isNegative(): boolean {
        return this.#negative;
    }
    /**
     * 返回原始 4 个 32 位字（lo、mid、hi、flags）。
     * @returns 原始字对象。
     */
    public toRawWords(): DecimalRawWords {
        return {
            /** 96 位十进制系数的低 32 位。 */
            lo: Number(this.#coefficient & 0xffffffffn),
            /** 96 位十进制系数的中间 32 位。 */
            mid: Number((this.#coefficient >> 32n) & 0xffffffffn),
            /** 96 位十进制系数的高 32 位。 */
            hi: Number((this.#coefficient >> 64n) & 0xffffffffn),
            /** 第 16 至 23 位为小数位数，第 31 位为符号位。 */
            flags: ((this.#scale << 16) | (this.#negative ? 0x80000000 : 0)) >>> 0
        };
    }
    /**
     * 返回 .NET Decimal 的 16 字节小端表示（lo、mid、hi、flags）。
     * @returns 16 字节 Uint8Array。
     */
    public toBytes(): Uint8Array {
        const words = this.toRawWords();
        const bytes = new Uint8Array(16);
        const view = new DataView(bytes.buffer);
        view.setUint32(0, words.lo, true);
        view.setUint32(4, words.mid, true);
        view.setUint32(8, words.hi, true);
        view.setUint32(12, words.flags, true);
        return bytes;
    }
    /**
     * 从 16 字节小端表示创建 Decimal。
     * @param bytes 16 字节数据。
     * @returns 新的 Decimal。
     */
    public static fromBytes(bytes: Uint8Array | ArrayLike<number> | ArrayBufferLike): Decimal {
        let source: ArrayLike<number>;
        if (bytes instanceof ArrayBuffer) {
            source = new Uint8Array(bytes);
        }
        else if (typeof SharedArrayBuffer !== "undefined" && bytes instanceof SharedArrayBuffer) {
            source = new Uint8Array(bytes);
        }
        else if (bytes !== null && bytes !== undefined && typeof (bytes as ArrayLike<number>).length === "number") {
            source = bytes as ArrayLike<number>;
        }
        else {
            throw new TypeError("Decimal.fromBytes 需要 16 字节的 Uint8Array、ArrayBuffer 或类数组对象。");
        }
        if (source.length !== 16) {
            throw new RangeError("Decimal 字节数组长度必须为 16。");
        }
        const buffer = new Uint8Array(16);
        for (let i = 0; i < 16; i++) {
            const byte = source[i];
            if (typeof byte !== "number" || !Number.isInteger(byte) || byte < 0 || byte > 255) {
                throw new RangeError("Decimal 字节值必须是 0 到 255 之间的整数。");
            }
            buffer[i] = byte;
        }
        const view = new DataView(buffer.buffer);
        return new Decimal(view.getUint32(0, true), view.getUint32(4, true), view.getUint32(8, true), view.getUint32(12, true));
    }
    /**
     * 从原始 4 个 32 位字创建 Decimal。
     * @param words 原始字对象。
     */
    public static fromRawWords(words: DecimalRawWords): Decimal;
    /**
     * 从原始 lo、mid、hi、flags 字创建 Decimal。
     * @param lo 低 32 位系数。
     * @param mid 中间 32 位系数。
     * @param hi 高 32 位系数。
     * @param flags 比例与符号标志。
     */
    public static fromRawWords(lo: number, mid: number, hi: number, flags: number): Decimal;
    /**
     * 按原始字对象或四字参数构造 Decimal。
     * @param params 单个 `{ lo, mid, hi, flags }` 对象，或四个 32 位字参数。
     * @returns 新建的 Decimal 实例。
     * @throws {TypeError} 参数形态不符合要求时抛出。
     */
    public static fromRawWords(...params: any): Decimal {
        if (params.length === 1 && params[0] !== null && typeof params[0] === "object") {
            const words = params[0];
            return new Decimal(words.lo, words.mid, words.hi, words.flags);
        }
        if (params.length === 4) {
            return new Decimal(params[0], params[1], params[2], params[3]);
        }
        throw new TypeError("Decimal.fromRawWords 需要 { lo, mid, hi, flags } 或 4 个 32 位字。");
    }
    /**
     * 将字符串、number、bigint 或 Decimal 转换为 Decimal。
     * @param value 要转换的值。
     * @returns Decimal 实例。
     */
    public static from(value: string | number | bigint | Decimal): Decimal {
        return value instanceof Decimal ? value : new Decimal(value);
    }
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
    public static parse(text: string, locale?: string, currency?: string): Decimal {
        if (typeof text !== "string")
            throw new TypeError("Decimal.parse 需要字符串。");
        if (locale === undefined && currency === undefined)
            return new Decimal(text);
        return new Decimal(normalizeLocalized(text, locale ?? "en-US", currency));
    }
    /**
     * 按区域设置格式化 Decimal；默认保留内部小数位，显式样式选项遵循 `Intl.NumberFormat`。
     * @param locale 可选的区域设置。
     * @param options 可选的 `Intl.NumberFormatOptions` 格式选项。
     * @returns 本地化十进制字符串。
     */
    public toLocaleString(locale?: string, options: Intl.NumberFormatOptions = {}): string {
        const opts: Intl.NumberFormatOptions = {
            /** 恰好位于中点时默认舍入到偶数。 */
            roundingMode: "halfEven",
            /** 允许调用方覆盖默认舍入方式并指定其他格式选项。 */
            ...options
        };
        if ((opts.style ?? "decimal") === "decimal" && opts.minimumFractionDigits === undefined &&
            opts.maximumFractionDigits === undefined && opts.minimumSignificantDigits === undefined &&
            opts.maximumSignificantDigits === undefined && (opts.notation ?? "standard") === "standard") {
            opts.minimumFractionDigits = opts.maximumFractionDigits = this.#scale;
        }
        return new Intl.NumberFormat(locale, opts).format(this.toString() as `${number}`);
    }
    /** 向零截断小数部分，不经过浮点数。 */
    public toBigInt(): bigint {
        const integer = this.#coefficient / (10n ** BigInt(this.#scale));
        return this.#negative ? -integer : integer;
    }
    /**
     * 在已校验范围内由内部三元组直接构造 Decimal，不触发外部解析。
     * @param coefficient 非负 96 位系数。
     * @param scale 小数位数。
     * @param negative 符号位。
     * @returns 新建的 Decimal 实例。
     * @throws {RangeError} 系数或小数位数越界时抛出。
     */
    static #create(coefficient: bigint, scale: number, negative: boolean): Decimal {
        Decimal.#assertRange(coefficient, scale);
        const result = new Decimal();
        result.#coefficient = coefficient;
        result.#scale = scale;
        result.#negative = negative;
        return result;
    }
    /**
     * 将有理数按 96 位系数与最多 28 位小数范围压缩，必要时以四舍六入五成双舍入。
     * @param numerator 非负分子。
     * @param scale 期望小数位数。
     * @param negative 结果符号。
     * @param denominator 非零分母，默认 1。
     * @returns 可表示的 Decimal 实例。
     * @throws {RangeError} 所有 scale 下均无法容纳时抛出。
     */
    static #fit(numerator: bigint, scale: number, negative: boolean, denominator = 1n): Decimal {
        let divisor = denominator * (10n ** BigInt(Math.max(0, scale - DECIMAL_MAX_SCALE)));
        for (let s = Math.min(scale, DECIMAL_MAX_SCALE); s >= 0; s--, divisor *= 10n) {
            const coefficient = roundRatio(numerator, divisor);
            if (coefficient <= DECIMAL_MAX_COEFFICIENT)
                return Decimal.#create(coefficient, s, negative);
        }
        throw new RangeError("数值超出 Decimal 的可表示范围。");
    }
    /**
     * 返回符号取反的新 Decimal，保留系数与小数位数。
     */
    public negate(): Decimal {
        return Decimal.#create(this.#coefficient, this.#scale, !this.#negative);
    }
    /**
     * 返回该数值的绝对值。
     */
    public abs(): Decimal {
        return this.#negative ? this.negate() : this;
    }
    /**
     * 按四舍六入五成双规则舍入到指定小数位数。
     * @param decimals 目标小数位数（0 到 28），默认 0。
     * @returns 舍入后的 Decimal 实例。
     * @throws {RangeError} 小数位数越界时抛出。
     */
    public round(decimals = 0): Decimal {
        Decimal.#assertRange(this.#coefficient, decimals);
        if (decimals >= this.#scale)
            return this;
        const divisor = 10n ** BigInt(this.#scale - decimals);
        return Decimal.#create(roundRatio(this.#coefficient, divisor), decimals, this.#negative);
    }
    /**
     * 返回放大到指定小数位数后的带符号整数表示，供精确加减与比较使用。
     * @param scale 目标小数位数，必须不小于当前 scale。
     * @returns 带符号整数系数。
     */
    #signedAt(scale: number): bigint {
        return (this.#negative ? -this.#coefficient : this.#coefficient) * 10n ** BigInt(scale - this.#scale);
    }
    /**
     * 精确相加两个 Decimal 可接受值，并对超出精度的结果进行舍入。
     * @param other 另一个加数。
     * @returns 两数之和。
     */
    public add(other: DecimalValue): Decimal {
        const right = Decimal.from(other);
        const scale = Math.max(this.#scale, right.#scale);
        const sum = this.#signedAt(scale) + right.#signedAt(scale);
        const negative = sum < 0n || (sum === 0n && (this.#scale > right.#scale ? right : this).#negative);
        return Decimal.#fit(sum < 0n ? -sum : sum, scale, negative);
    }
    /**
     * 精确减去另一个 Decimal 可接受值。
     * @param other 减数。
     * @returns 两数之差。
     */
    public subtract(other: DecimalValue): Decimal {
        return this.add(Decimal.from(other).negate());
    }
    /**
     * 精确相乘两个 Decimal 可接受值，必要时按 Decimal 精度规则舍入。
     * @param other 乘数。
     * @returns 两数之积。
     */
    public multiply(other: DecimalValue): Decimal {
        const right = Decimal.from(other);
        return Decimal.#fit(this.#coefficient * right.#coefficient, this.#scale + right.#scale, this.#negative !== right.#negative);
    }
    /**
     * 精确相除两个 Decimal 可接受值；除不尽时扩展至 28 位小数并消除尾零。
     * @param other 除数。
     * @returns 两数之商。
     * @throws {RangeError} 除数为零时抛出。
     */
    public divide(other: DecimalValue): Decimal {
        const right = Decimal.from(other);
        if (right.#coefficient === 0n)
            throw new RangeError("Decimal 除数不能为零。");
        const negative = this.#negative !== right.#negative;
        const scale = this.#scale - right.#scale;
        // 初始商整除时保留自然 scale；有余数时扩展到 28 位，最终消去尾零。
        if (this.#coefficient % right.#coefficient === 0n) {
            const quotient = this.#coefficient / right.#coefficient;
            return Decimal.#create(quotient * 10n ** BigInt(Math.max(0, -scale)), Math.max(0, scale), negative);
        }
        const numerator = this.#coefficient * 10n ** BigInt(DECIMAL_MAX_SCALE - scale);
        const result = Decimal.#fit(numerator, DECIMAL_MAX_SCALE, negative, right.#coefficient);
        while (result.#scale > 0 && result.#coefficient % 10n === 0n) {
            result.#coefficient /= 10n;
            result.#scale--;
        }
        return result;
    }
    /**
     * 返回精确十进制字符串，按内部 scale 保留尾随零（符合 .NET decimal ToString 语义）；
     * 与 .NET 一致，系数为 0 时不输出负号（负零的符号位仍保留在原始字中）。
     * @returns 精确十进制字符串。
     */
    public toString(): string {
        const digits = this.#coefficient.toString();
        let magnitude: string;
        if (this.#scale === 0) {
            magnitude = digits;
        }
        else if (digits.length <= this.#scale) {
            magnitude = "0." + "0".repeat(this.#scale - digits.length) + digits;
        }
        else {
            const split = digits.length - this.#scale;
            magnitude = digits.slice(0, split) + "." + digits.slice(split);
        }
        return this.#negative && this.#coefficient !== 0n ? "-" + magnitude : magnitude;
    }
    /**
     * 转换为 JS number（超出 53 位精度时按 IEEE-754 double 舍入）。
     * @returns 数值。
     */
    public toNumber(): number {
        return Number(this.toString());
    }
    /**
     * 判断数值是否相等（忽略 scale/尾随零差异，零的符号忽略）。
     * @param other 另一个值。
     * @returns 数值相等时为 true。
     */
    public equals(other: Decimal | string | number | bigint): boolean {
        return this.compare(other) === 0;
    }
    /**
     * 比较两个数值，返回 -1、0 或 1。
     * @param other 另一个值。
     * @returns 小于为 -1，等于为 0，大于为 1。
     */
    public compare(other: Decimal | string | number | bigint): number {
        if (typeof other === "bigint") {
            const delta = this.#signedAt(this.#scale) - other * 10n ** BigInt(this.#scale);
            return delta === 0n ? 0 : delta < 0n ? -1 : 1;
        }
        const right = Decimal.from(other);
        const maxScale = Math.max(this.#scale, right.#scale);
        const delta = this.#signedAt(maxScale) - right.#signedAt(maxScale);
        return delta === 0n ? 0 : delta < 0n ? -1 : 1;
    }
}
export default Decimal;
