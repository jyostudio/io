import Stream from "../core/stream.js";
/** 一个 ZIP 卷内的绝对位置。disk 为 0 起始卷号，offset 为卷内字节偏移。 */
export interface ZipDiskPosition {
    /** 卷号（从 0 开始）。 */
    readonly disk: number;
    /** 卷内已写入的字节偏移。 */
    readonly offset: number;
}
/** 分卷/多目标输出器的构造选项，描述卷上限、分卷标记、目标流、扁平单流与原地更新位置。 */
export interface SplitVolumeOutputOptions {
    /** 单个卷允许的最大字节数；null 表示不切分卷。 */
    splitSize: number | null;
    /** splitSize 非 null 时是否在 disk 0 开头写 4 字节分卷标记。 */
    spanningMarker: boolean;
    /** 输出目标流；省略或为空表示收集到内存卷数组。 */
    targets?: readonly Stream[];
    /** 单流 + splitSize 时，把逻辑多卷顺序写入同一个目标流。 */
    flatSingleTarget?: boolean;
    /** 原地 Update：从已有卷的某个位置继续写，不重置此前内容。 */
    initialPosition?: ZipDiskPosition;
    /** 原地 Update 时各原始卷的字节数（含要保留的前缀卷）。 */
    initialVolumeSizes?: readonly number[];
}
/**
 * 通用分卷/多目标输出器。
 * - 不依赖 ZIP 编码与加密，只按既有 ZIP 分卷规则路由字节。
 * - 本地头/中央头/尾部使用 writeAtomic()（不跨卷）；负载/描述符使用 writeStream()（可跨卷）。
 * - 目标模式不缓存归档，只记录卷大小与位置；collect 模式保留唯一的最终卷数组。
 * - 仅支持同步 Stream 读写；所有位置均为卷内位置，避免混淆全局物理偏移。
 */
export declare class SplitVolumeOutput {
    #private;
    /**
     * 校验分卷、目标流与原地更新参数，初始化输出位置和分卷状态。
     * @param options 分卷大小、分卷标记、目标流、扁平单流与原地更新位置等配置。
     */
    constructor(options: SplitVolumeOutputOptions);
    /**
     * 是否收集到内存卷数组（没有提供目标流）。
     * @returns 未指定输出流、由内存收集各卷时为 true。
     */
    get collecting(): boolean;
    /**
     * 当前写入位置（卷内坐标）。
     * @returns 当前卷号与下一次写入的卷内字节偏移。
     */
    get currentPosition(): ZipDiskPosition;
    /**
     * 目前已建立的逻辑卷数量（包含原地更新保留的前缀卷）。
     * @returns 当前卷号加一。
     */
    get usedVolumeCount(): number;
    /**
     * 各逻辑卷当前字节数（副本）。
     * @returns 按卷号排列的长度快照，单位为字节。
     */
    get volumeSizes(): readonly number[];
    /**
     * 检查是否能回填已经写出的本地文件头。
     * @returns 使用内存卷或所有目标流均可定位时为 true。
     */
    get canPatch(): boolean;
    /**
     * 预测一个原子写入将落到的卷位置而不产生任何输出；若当前卷剩余空间不足则返回下一卷起点。
     * @param length 计划以原子方式写入的字节数。
     * @returns 满足完整写入要求的起始卷号与卷内偏移。
     */
    nextAtomicPosition(length: number): ZipDiskPosition;
    /**
     * 写出可跨卷切分的流式字节（条目负载、加密前缀或数据描述符），逐卷填充直至写完。
     * @param bytes 可跨卷切分的负载、加密前缀或数据描述符字节。
     */
    writeStream(bytes: Uint8Array): void;
    /**
     * 写出不可跨卷的原子块（本地头、中央目录项或结束记录）；必要时先切到新卷并返回其卷内位置。
     * @param bytes 不可跨卷的本地头、中央目录项或结束记录字节。
     * @returns 实际写入的首字节所在的卷号与卷内偏移。
     */
    writeAtomic(bytes: Uint8Array): ZipDiskPosition;
    /**
     * 在卷内指定偏移回填此前写出的字段，校验目标可回填并恢复原写入位置。
     * @param disk 要回填的卷号（从 0 开始）。
     * @param offset 回填位置在该卷内的字节偏移。
     * @param bytes 要写入的新字段字节。
     */
    patch(disk: number, offset: number, bytes: Uint8Array): void;
    /** 刷新当前已使用的目标流。 */
    flush(): void;
    /**
     * 完成输出：
     * - collect 模式返回最终卷数组（唯一的整档表示），并释放内部 chunk 列表；
     * - 目标模式刷新并截断已使用卷（原地更新还会清空旧尾部卷），返回 null。
     * @returns 收集模式下的最终卷数组；写入目标流时为 null。
     */
    finish(): Uint8Array[] | null;
    /**
     * 返回当前已写内容的卷数组快照，供显式 encrypt 降级等场景使用。
     * 正常流式路径不应调用本方法；目标不可 seek/read 时返回 null。
     * @returns 当前各卷的内容快照；无法读取时为 null。
     */
    snapshotVolumes(): Uint8Array[] | null;
    /**
     * 读取已完成的输出卷（目标模式）；不可读时返回 null。
     * @returns 按卷号排列的输出内容；不能回读时为 null。
     */
    readBackVolumes(): Uint8Array[] | null;
}
//# sourceMappingURL=split-output.d.ts.map