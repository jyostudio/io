/**
 * 字节数组块复制工具。
 * 支持 `Uint8Array` 与普通数字数组之间的逐字节复制，供内存流、非托管内存流等实现按偏移搬运数据。
 * 当源与目标为同一底层存储且区间重叠时，逐字节顺序写入可能覆盖尚未读取的源数据；调用方需自行避免重叠区间。
 */
export default class BufferHelper {
    /**
     * 将源字节数组（或数字数组）中从 `srcOffset` 开始的 `count` 个字节复制到目标数组的 `dstOffset` 处。
     * 两端都是 `Uint8Array` 时，偏移量相对于各自底层缓冲区的起点；否则按数组下标读取和写入。
     * 复制按索引从前往后进行，重叠区间不保证得到快照式结果。
     * @param src 源字节数组或数字数组。
     * @param srcOffset 源数组的起始下标，必须大于等于 0。
     * @param dst 目标字节数组或数字数组。
     * @param dstOffset 目标数组的起始下标，必须大于等于 0。
     * @param count 要复制的字节数，必须大于等于 0。
     * @throws {RangeError} 偏移量或数量为负数，或复制时发生异常且源或目标区间越界时抛出。
     */
    static blockCopy(src: Uint8Array | Array<number>, srcOffset: number, dst: Uint8Array | Array<number>, dstOffset: number, count: number): void;
    /** 预编译的块复制重载，支持字节数组与普通数字数组的任意组合。 */
    private static readonly bufferBlockCopyOverload;
}
//# sourceMappingURL=buffer.d.ts.map