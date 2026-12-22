import Enum from "@jyostudio/enum";
/**
 * 压缩级别与策略，数值沿用 .NET CompressionLevel 的常见定义：
 * Optimal = 0、Fastest = 1、NoCompression = 2、SmallestSize = 3。
 * `none` 与 `level0` 是同一成员（NoCompression）的别名，表示不压缩数据。
 * @enum
 */
export default class CompressionLevel extends Enum {
    /** 默认平衡档位，使用中等匹配深度。 */
    static #optimal = new CompressionLevel(0, "optimal");
    /** 快速档位，缩短哈希链搜索并关闭惰性匹配。 */
    static #fastest = new CompressionLevel(1, "fastest");
    /** 仅存储档位，不进行压缩匹配。 */
    static #none = new CompressionLevel(2, "none");
    /** 最小体积档位，使用更深的匹配链与惰性匹配。 */
    static #smallestSize = new CompressionLevel(3, "smallestSize");
    /**
     * 在保持合法压缩数据的前提下尽可能平衡速度与压缩率（默认）。
     * @returns 默认的 optimal 成员。
     */
    static get optimal(): CompressionLevel { return CompressionLevel.#optimal; }
    /**
     * 偏向速度的快速压缩策略。
     * @returns 优先考虑速度的 fastest 成员。
     */
    static get fastest(): CompressionLevel { return CompressionLevel.#fastest; }
    /**
     * 不压缩数据，写出存储块（Store / Stored blocks）。
     * @returns 表示仅存储的 none 成员。
     */
    static get none(): CompressionLevel { return CompressionLevel.#none; }
    /**
     * `none` 的别名，表示零级压缩（仅存储）。
     * @returns 与 none 完全相同的枚举实例。
     */
    static get level0(): CompressionLevel { return CompressionLevel.#none; }
    /**
     * 偏向压缩率的策略，使用更深的匹配搜索。
     * @returns 优先考虑体积的 smallestSize 成员。
     */
    static get smallestSize(): CompressionLevel { return CompressionLevel.#smallestSize; }
    static {
        Object.freeze(CompressionLevel);
    }
}
/** 可接受的压缩级别输入：枚举成员、名称字符串或对应的数值。 */
export type CompressionLevelInput = CompressionLevel | string | number;
/**
 * 把 0..3 的数值编号映射为对应压缩级别枚举成员，未知编号返回 null。
 * @param value 待映射的数值编号（0..3）。
 * @returns 与编号对应的压缩级别；编号越界时为 null。
 */
function fromOrdinal(value: number): CompressionLevel | null {
    switch (value) {
        case 0:
            return CompressionLevel.optimal;
        case 1:
            return CompressionLevel.fastest;
        case 2:
            return CompressionLevel.none;
        case 3:
            return CompressionLevel.smallestSize;
        default:
            return null;
    }
}
/**
 * 将字符串、数字或 CompressionLevel 成员归一化为 CompressionLevel 成员。
 * 字符串匹配忽略大小写、空白以及 `-`、`_` 分隔符；也接受常见别名与数值字符串。
 * 数值 0..3 对应 Optimal、Fastest、NoCompression、SmallestSize（.NET 枚举值）。
 * 未提供值（undefined）时返回 Optimal；非法值抛出 RangeError。
 * @param level 待归一化的压缩级别；缺省为 optimal。
 * @returns 对应的 CompressionLevel 枚举成员。
 */
export function normalizeCompressionLevel(level?: CompressionLevelInput): CompressionLevel {
    if (level === undefined)
        return CompressionLevel.optimal;
    if (level instanceof CompressionLevel) {
        return fromOrdinal(level.valNumber) ?? CompressionLevel.optimal;
    }
    if (typeof level === "number") {
        const resolved = fromOrdinal(level);
        if (resolved)
            return resolved;
        throw new RangeError("“level”必须是 CompressionLevel、有效名称或 0 到 3 的数值。");
    }
    if (typeof level === "string") {
        const key = level.trim().toLowerCase().replace(/[\s_-]+/g, "");
        switch (key) {
            case "none":
            case "no":
            case "nocompression":
            case "store":
            case "stored":
            case "level0":
                return CompressionLevel.none;
            case "fastest":
            case "fast":
            case "level1":
                return CompressionLevel.fastest;
            case "optimal":
            case "default":
            case "normal":
            case "auto":
            case "level2":
            case "level6":
                return CompressionLevel.optimal;
            case "smallestsize":
            case "smallest":
            case "best":
            case "maximum":
            case "max":
            case "level9":
                return CompressionLevel.smallestSize;
            case "0":
                return CompressionLevel.optimal;
            case "1":
                return CompressionLevel.fastest;
            case "2":
                return CompressionLevel.none;
            case "3":
                return CompressionLevel.smallestSize;
            default:
                break;
        }
    }
    throw new RangeError("“level”必须是 CompressionLevel、有效名称或 0 到 3 的数值。");
}
export { CompressionLevel };
