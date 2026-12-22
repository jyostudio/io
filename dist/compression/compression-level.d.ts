import Enum from "@jyostudio/enum";
/**
 * 压缩级别与策略，数值沿用 .NET CompressionLevel 的常见定义：
 * Optimal = 0、Fastest = 1、NoCompression = 2、SmallestSize = 3。
 * `none` 与 `level0` 是同一成员（NoCompression）的别名，表示不压缩数据。
 * @enum
 */
export default class CompressionLevel extends Enum {
    #private;
    /**
     * 在保持合法压缩数据的前提下尽可能平衡速度与压缩率（默认）。
     * @returns 默认的 optimal 成员。
     */
    static get optimal(): CompressionLevel;
    /**
     * 偏向速度的快速压缩策略。
     * @returns 优先考虑速度的 fastest 成员。
     */
    static get fastest(): CompressionLevel;
    /**
     * 不压缩数据，写出存储块（Store / Stored blocks）。
     * @returns 表示仅存储的 none 成员。
     */
    static get none(): CompressionLevel;
    /**
     * `none` 的别名，表示零级压缩（仅存储）。
     * @returns 与 none 完全相同的枚举实例。
     */
    static get level0(): CompressionLevel;
    /**
     * 偏向压缩率的策略，使用更深的匹配搜索。
     * @returns 优先考虑体积的 smallestSize 成员。
     */
    static get smallestSize(): CompressionLevel;
}
/** 可接受的压缩级别输入：枚举成员、名称字符串或对应的数值。 */
export type CompressionLevelInput = CompressionLevel | string | number;
/**
 * 将字符串、数字或 CompressionLevel 成员归一化为 CompressionLevel 成员。
 * 字符串匹配忽略大小写、空白以及 `-`、`_` 分隔符；也接受常见别名与数值字符串。
 * 数值 0..3 对应 Optimal、Fastest、NoCompression、SmallestSize（.NET 枚举值）。
 * 未提供值（undefined）时返回 Optimal；非法值抛出 RangeError。
 * @param level 待归一化的压缩级别；缺省为 optimal。
 * @returns 对应的 CompressionLevel 枚举成员。
 */
export declare function normalizeCompressionLevel(level?: CompressionLevelInput): CompressionLevel;
export { CompressionLevel };
//# sourceMappingURL=compression-level.d.ts.map