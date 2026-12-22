/**
 * 增量 Brotli 解码器：可逐块 push 压缩数据，再通过 read 取出解压结果。
 * 典型用法：push(chunk) → markEof() → 循环 read(...)，或在流式读取中反复 push/read。
 */
export declare class BrotliDecoder {
    #private;
    private readonly maxOutputBytes;
    /**
     * 创建增量 Brotli 解码器，并设定累计解压输出的字节上限。
     * @param maxOutputBytes 累计解压输出字节数上限；Infinity 表示不限制。
     */
    constructor(maxOutputBytes?: number);
    /**
     * 是否已完整解码且所有已产生的输出都被调用方取走。
     * @returns 解码已结束且没有待取输出时为真。
     */
    get drained(): boolean;
    /**
     * 是否已经到达 Brotli 流末端并成功完成解码。
     * @returns 已完整读到流尾时为真。
     */
    get finished(): boolean;
    /**
     * 是否正因缺少压缩输入而暂停、等待继续 push。
     * @returns 解码器正在请求下一块输入时为真。
     */
    get needsInput(): boolean;
    /**
     * 追加一块压缩输入；流已结束则忽略，出错后继续抛出原错误。
     * @param chunk 待追加或处理的输入数据块。
     */
    push(chunk: Uint8Array): void;
    /** 通知解码器输入已经结束，后续不足的数据将按截断错误处理。 */
    markEof(): void;
    /**
     * 取出已解码输出到目标缓冲区，返回写入字节数；输出暂不可得时返回 0。
     * @param buffer 接收读取结果或提供待写入数据的字节数组。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
     * @returns 本次交付的字节数；没有就绪数据时为零。
     */
    read(buffer: Uint8Array, offset: number, count: number): number;
}
/** 跨元块维护 lgwin 滑动窗口历史的 LZ77 哈希链匹配器。 */
export declare class BrotliBlockMatcher {
    #private;
    /** 滑动窗口允许引用的最大历史字节数。 */
    readonly windowSize: number;
    /** 已经完成编码并写入历史环的累计字节数。 */
    emittedTotal: number;
    /** 哈希链已插入到的全局字节位置（开区间）。 */
    insertedUntil: number;
    /**
     * 创建指定窗口位数的匹配器，初始化按需增长的循环历史缓冲区。
     * @param lgwin Brotli 滑动窗口位数，范围 10..24，默认 22。
     */
    constructor(lgwin: number);
    /**
     * 为新输入块设置当前块视图，并补插上一块末尾可供四字节哈希的桥接位置。
     * @param block 待编码、解码或匹配的单个输入块。
     * @param blockStartAbsolute 输入块首字节在完整流中的全局位置。
     */
    prepareBlock(block: Uint8Array, blockStartAbsolute: number): void;
    /**
     * 完成一个输入块的哈希插入与历史写入，并清理超出滑动窗口的前驱分块。
     * @param block 待编码、解码或匹配的单个输入块。
     */
    finishBlock(block: Uint8Array): void;
    /**
     * 对块内每个位置只插入一次哈希链，并按给定深度阈值快照最长 LZ77 匹配。
     * 这样多个 quality 候选解析可共享同一匹配结果而不改变历史状态。
     * @param block 待编码、解码或匹配的单个输入块。
     * @param thresholds 各质量候选要快照的哈希链深度阈值。
     * @returns 按搜索深度和块内位置排列的匹配长度表与距离表。
     */
    precomputeMatches(block: Uint8Array, thresholds: readonly number[]): {
        /** 各搜索深度下每个块内位置的最佳匹配长度，单位为字节。 */
        lengths: Int32Array;
        /** 各位置最佳匹配的字节距离表。 */
        distances: Int32Array;
    };
}
/**
 * 增量 Brotli 编码器。
 * 将输入按 64 KiB 分块，跨块维护 lgwin 滑动窗口历史，结合哈希链 LZ77、
 * 惰性匹配、静态字典（含前后缀、大小写和首尾省略变换）和长度受限 Huffman 编码。
 * quality 0 强制存储；quality 1..11 依次评估 1..q 个策略并选择最小结果，
 * 因此输出大小随 quality 单调不增，且默认 quality 已启用字典与惰性匹配。
 * 当压缩块不优于未压缩元块时自动退回存储，保证极小/随机数据不会膨胀过多。
 */
export declare class BrotliEncoder {
    #private;
    /**
     * 校验质量与窗口参数，创建增量 Brotli 编码器。
     * @param quality Brotli 编码质量档位，整数 0..11。
     * @param lgwin Brotli 滑动窗口位数，范围 10..24，默认 22。
     */
    constructor(quality?: number, lgwin?: number);
    /**
     * 编码器是否已经调用 finish 并结束输出。
     * @returns 已经完成编码时为真。
     */
    get finished(): boolean;
    /**
     * 写入一段未压缩数据，按聚合阈值或大块立即返回新产生的 Brotli 字节。
     * @param data 待处理或写入的原始字节数据。
     * @returns 本次产生的压缩字节；尚需聚合输入时为空数组。
     */
    write(data: Uint8Array): Uint8Array;
    /**
     * 编码所有暂存输入，不写入流结束标记。
     * @returns 本次刷出的元块；流已结束或无待处理输入时为空数组。
     */
    flush(): Uint8Array;
    /**
     * 完成 Brotli 编码：排空待处理块并写出单字节结束标记；空流直接返回预置的空流字节。
     * @returns 剩余的编码结果及流尾；重复调用时为空数组。
     */
    finish(): Uint8Array;
}
/**
 * 将数据编码为 Brotli 流。
 * @param data 原始数据。
 * @param quality 质量 0..11，默认 5；0 为仅存储，数值越大搜索/解析越充分。
 * @param lgwin 滑动窗口位数 10..24，默认 22。
 * @returns 含流头与结束标记的完整压缩数据。
 */
export declare function brotliCompress(data: Uint8Array, quality?: number, lgwin?: number): Uint8Array;
/**
 * 一次性解压完整的 Brotli 流，输入截断时抛出错误。
 * @param data 包含结束标记的 Brotli 压缩字节。
 * @returns 按解码顺序拼接的全部未压缩字节。
 */
export declare function brotliDecompress(data: Uint8Array): Uint8Array;
/**
 * 校验 Brotli 编码质量参数，非法时抛出 RangeError。
 * @param quality Brotli 编码质量档位，整数 0..11。
 */
export declare function validateBrotliQuality(quality: number | undefined): void;
/**
 * 校验 Brotli 滑动窗口位数，非法时抛出 RangeError。
 * @param lgwin Brotli 滑动窗口位数，范围 10..24，默认 22。
 */
export declare function validateBrotliLgwin(lgwin: number | undefined): void;
//# sourceMappingURL=brotli-codec.d.ts.map