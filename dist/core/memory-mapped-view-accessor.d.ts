/**
 * 提供对内存映射视图的带偏移类型化读写访问（类似 .NET 的 `MemoryMappedViewAccessor`）。
 * 访问器不复制数据，而是通过 `DataView` 直接读写底层 `ArrayBuffer` 或 `SharedArrayBuffer` 的指定区间；
 * 所有读写方法的 `position` 都是相对于视图起始位置（`#offset`）的字节下标，且在访问前校验整数边界。
 * 资源释放：`close()` 仅释放本访问器持有的 `DataView` 引用并把容量归零，不改动底层缓冲区或其它共享视图的数据；
 * 关闭后实例被标记为已释放，继续访问其成员会抛出异常，底层内存由其它仍持有引用的视图或缓冲区决定生命周期。
 * 并发语义：若底层为 `SharedArrayBuffer`，多个访问器可跨线程同时读写同一内存，但不提供锁或原子性保证，
 * 大于单字节的读写可能与其他线程的写入交错，需由调用方自行同步；单线程内的多次调用按顺序立即生效。
 */
export default class MemoryMappedViewAccessor {
    #private;
    /**
     * 在指定缓冲区的字节区域上创建类型化视图访问器。
     * @param buffer 底层普通或共享内存缓冲区。
     * @param offset 视图在缓冲区中的起始字节偏移量，默认 0，必须是范围内的整数。
     * @param size 视图的字节大小；省略时从 `offset` 延伸到缓冲区末尾。
     * @param writable 是否允许写入，默认 `true`。
     * @throws {TypeError} `buffer` 既不是 `ArrayBuffer` 也不是 `SharedArrayBuffer` 时抛出。
     * @throws {RangeError} `offset` 或 `size` 不是整数、为负数或超出缓冲区范围时抛出。
     */
    constructor(buffer: ArrayBuffer | SharedArrayBuffer, offset?: number, size?: number, writable?: boolean);
    /**
     * 获取视图可访问的字节容量；关闭后容量归零。
     */
    get capacity(): number;
    /**
     * 获取视图相对底层缓冲区的起始字节偏移量；关闭后归零。
     */
    get pointerOffset(): number;
    /**
     * 指示当前视图是否允许写入；只有创建时允许写入且尚未关闭时为 `true`。
     */
    get canWrite(): boolean;
    /**
     * 从视图指定相对位置读取一个无符号 8 位整数。
     * @param position 相对视图起始位置的字节下标。
     * @returns 读到的 0–255 字节值。
     */
    readByte(position: number): number;
    /**
     * 从视图指定相对位置读取一个有符号 8 位整数。
     * @param position 相对视图起始位置的字节下标。
     * @returns 读到的 -128–127 有符号字节值。
     */
    readSByte(position: number): number;
    /**
     * 从视图指定相对位置读取有符号 16 位整数。
     * @param position 相对视图起始位置的字节下标。
     * @param littleEndian 是否按小端序解释字节，默认 `true`。
     * @returns 读到的有符号 16 位整数。
     */
    readInt16(position: number, littleEndian?: boolean): number;
    /**
     * 从视图指定相对位置读取无符号 16 位整数。
     * @param position 相对视图起始位置的字节下标。
     * @param littleEndian 是否按小端序解释字节，默认 `true`。
     * @returns 读到的无符号 16 位整数。
     */
    readUInt16(position: number, littleEndian?: boolean): number;
    /**
     * 从视图指定相对位置读取有符号 32 位整数。
     * @param position 相对视图起始位置的字节下标。
     * @param littleEndian 是否按小端序解释字节，默认 `true`。
     * @returns 读到的有符号 32 位整数。
     */
    readInt32(position: number, littleEndian?: boolean): number;
    /**
     * 从视图指定相对位置读取无符号 32 位整数。
     * @param position 相对视图起始位置的字节下标。
     * @param littleEndian 是否按小端序解释字节，默认 `true`。
     * @returns 读到的无符号 32 位整数。
     */
    readUInt32(position: number, littleEndian?: boolean): number;
    /**
     * 从视图指定相对位置读取 32 位 IEEE 754 单精度浮点数。
     * @param position 相对视图起始位置的字节下标。
     * @param littleEndian 是否按小端序解释字节，默认 `true`。
     * @returns 读到的单精度浮点数值。
     */
    readSingle(position: number, littleEndian?: boolean): number;
    /**
     * 从视图指定相对位置读取 64 位 IEEE 754 双精度浮点数。
     * @param position 相对视图起始位置的字节下标。
     * @param littleEndian 是否按小端序解释字节，默认 `true`。
     * @returns 读到的双精度浮点数值。
     */
    readDouble(position: number, littleEndian?: boolean): number;
    /**
     * 从视图指定相对位置读取有符号 64 位整数。
     * @param position 相对视图起始位置的字节下标。
     * @param littleEndian 是否按小端序解释字节，默认 `true`。
     * @returns 以 `bigint` 表示的有符号 64 位整数。
     */
    readInt64(position: number, littleEndian?: boolean): bigint;
    /**
     * 从视图指定相对位置读取无符号 64 位整数。
     * @param position 相对视图起始位置的字节下标。
     * @param littleEndian 是否按小端序解释字节，默认 `true`。
     * @returns 以 `bigint` 表示的无符号 64 位整数。
     */
    readUInt64(position: number, littleEndian?: boolean): bigint;
    /**
     * 向视图指定相对位置写入一个无符号 8 位字节；只读视图会拒绝写入。
     * @param position 相对视图起始位置的字节下标。
     * @param value 要写入的数值，由 `DataView` 按无符号 8 位规则转换。
     */
    writeByte(position: number, value: number): void;
    /**
     * 向视图指定相对位置写入一个有符号 8 位整数；只读视图会拒绝写入。
     * @param position 相对视图起始位置的字节下标。
     * @param value 要写入的数值，由 `DataView` 按有符号 8 位规则转换。
     */
    writeSByte(position: number, value: number): void;
    /**
     * 向视图指定相对位置写入有符号 16 位整数；只读视图会拒绝写入。
     * @param position 相对视图起始位置的字节下标。
     * @param value 要写入的整数，由 `DataView` 截断为 16 位。
     * @param littleEndian 是否按小端序编码，默认 `true`。
     */
    writeInt16(position: number, value: number, littleEndian?: boolean): void;
    /**
     * 向视图指定相对位置写入无符号 16 位整数；只读视图会拒绝写入。
     * @param position 相对视图起始位置的字节下标。
     * @param value 要写入的整数，由 `DataView` 截断为 16 位。
     * @param littleEndian 是否按小端序编码，默认 `true`。
     */
    writeUInt16(position: number, value: number, littleEndian?: boolean): void;
    /**
     * 向视图指定相对位置写入有符号 32 位整数；只读视图会拒绝写入。
     * @param position 相对视图起始位置的字节下标。
     * @param value 要写入的整数，由 `DataView` 截断为 32 位。
     * @param littleEndian 是否按小端序编码，默认 `true`。
     */
    writeInt32(position: number, value: number, littleEndian?: boolean): void;
    /**
     * 向视图指定相对位置写入无符号 32 位整数；只读视图会拒绝写入。
     * @param position 相对视图起始位置的字节下标。
     * @param value 要写入的整数，由 `DataView` 截断为 32 位。
     * @param littleEndian 是否按小端序编码，默认 `true`。
     */
    writeUInt32(position: number, value: number, littleEndian?: boolean): void;
    /**
     * 向视图指定相对位置写入 32 位 IEEE 754 单精度浮点数；只读视图会拒绝写入。
     * @param position 相对视图起始位置的字节下标。
     * @param value 要写入的浮点数值，按单精度格式舍入。
     * @param littleEndian 是否按小端序编码，默认 `true`。
     */
    writeSingle(position: number, value: number, littleEndian?: boolean): void;
    /**
     * 向视图指定相对位置写入 64 位 IEEE 754 双精度浮点数；只读视图会拒绝写入。
     * @param position 相对视图起始位置的字节下标。
     * @param value 要写入的双精度浮点数值。
     * @param littleEndian 是否按小端序编码，默认 `true`。
     */
    writeDouble(position: number, value: number, littleEndian?: boolean): void;
    /**
     * 向视图指定相对位置写入有符号 64 位整数；只读视图会拒绝写入。
     * @param position 相对视图起始位置的字节下标。
     * @param value 要写入的 `bigint` 数值，由 `DataView` 截断为 64 位。
     * @param littleEndian 是否按小端序编码，默认 `true`。
     */
    writeInt64(position: number, value: bigint, littleEndian?: boolean): void;
    /**
     * 向视图指定相对位置写入无符号 64 位整数；只读视图会拒绝写入。
     * @param position 相对视图起始位置的字节下标。
     * @param value 要写入的 `bigint` 数值，由 `DataView` 截断为 64 位。
     * @param littleEndian 是否按小端序编码，默认 `true`。
     */
    writeUInt64(position: number, value: bigint, littleEndian?: boolean): void;
    /**
     * 从视图指定相对位置读取一段连续字节并复制到目标字节数组的指定区间。
     * @param position 视图内起始相对字节位置，读取 `count` 个字节。
     * @param buffer 接收数据的目标字节数组。
     * @param offset 目标数组中开始写入的下标，默认 0。
     * @param count 要读取的字节数，默认从 `offset` 到目标数组末尾。
     * @returns 实际复制的字节数，即请求的 `count`。
     * @throws {RangeError} 视图区间或目标数组区间越界时抛出。
     */
    readBytes(position: number, buffer: Uint8Array, offset?: number, count?: number): number;
    /**
     * 将源字节数组的指定区间复制到视图指定相对位置开始的连续区域；只读视图会拒绝写入。
     * 源数据通过 `subarray` 读取，若源数组与视图底层缓冲区重叠则由浏览器 `set` 的复制语义处理。
     * @param position 视图内起始相对字节位置，从此处开始写入。
     * @param buffer 提供写入数据的源字节数组。
     * @param offset 源数组中开始读取的下标，默认 0。
     * @param count 要写入的字节数，默认从 `offset` 到源数组末尾。
     * @throws {EvalError} 视图为只读时抛出。
     * @throws {RangeError} 视图区间或源数组区间越界时抛出。
     */
    writeBytes(position: number, buffer: Uint8Array, offset?: number, count?: number): void;
    /**
     * 刷新视图；访问器直接写入共享内存，写入对所有共享视图立即可见，没有独立缓存层，因此该操作为空操作。
     */
    flush(): void;
    /**
     * 关闭访问器：释放本访问器对底层 `DataView` 的引用并把偏移与容量归零，随后将实例标记为已释放。
     * 不会修改底层缓冲区中的数据，也不影响其它共享同一缓冲区的访问器或视图流；已关闭状态下再次访问成员会抛出异常。
     */
    close(): void;
    /**
     * 通过 `using` 声明释放访问器；未关闭时调用 `close()`，已关闭时直接返回。
     */
    [Symbol.dispose](): void;
}
//# sourceMappingURL=memory-mapped-view-accessor.d.ts.map