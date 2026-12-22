import overload from "@jyostudio/overload";
import { hideStaticOverloads } from "./utils.js";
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
    /**
     * 运行时重载入口，将参数派发给已编译的 `blockCopy` 重载实现。
     * @param params 依次为源数组、源偏移、目标数组、目标偏移和复制字节数。
     * @returns 无返回值；复制结果直接写入目标数组。
     */
    static blockCopy(...params: any): any {
        return BufferHelper.bufferBlockCopyOverload.apply(this, params);
    }
    /** 预编译的块复制重载，支持字节数组与普通数字数组的任意组合。 */
    private static readonly bufferBlockCopyOverload = overload(
        [[Uint8Array, Array<number>], Number, [Uint8Array, Array<number>], Number, Number],
        /**
         * 检查偏移量和复制长度，然后按顺序逐字节复制。
         * @param src 源字节数组或数字数组。
         * @param srcOffset 源数据的起始偏移量。
         * @param dst 接收数据的目标数组。
         * @param dstOffset 目标数据的起始偏移量。
         * @param count 要复制的字节数。
         * @throws {RangeError} 偏移量或数量为负数，或复制时发生异常且源或目标区间越界时抛出。
         */
        function (src: Uint8Array | Array<number>, srcOffset: number, dst: Uint8Array | Array<number>, dstOffset: number, count: number): void {
            if (srcOffset < 0) {
                throw new RangeError(`"srcOffset"必须为非负数。`);
            }
            if (dstOffset < 0) {
                throw new RangeError(`"dstOffset"必须为非负数。`);
            }
            if (count < 0) {
                throw new RangeError(`"count"必须为非负数。`);
            }
            try {
                if (src instanceof Uint8Array && dst instanceof Uint8Array) {
                    const srcView = new DataView(src.buffer);
                    const dstView = new DataView(dst.buffer);
                    for (let i = 0; i < count; i++) {
                        dstView.setUint8(dstOffset + i, srcView.getUint8(srcOffset + i));
                    }
                }
                else {
                    for (let i = 0; i < count; i++) {
                        dst[dstOffset + i] = src[srcOffset + i];
                    }
                }
            }
            catch {
                if ((srcOffset > src.length - count) || (dstOffset > dst.length - count)) {
                    throw new RangeError("源数组和目标数组重叠。");
                }
            }
        }
    ).compile();
}
hideStaticOverloads(BufferHelper);
