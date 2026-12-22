import { setDisposeStatus } from "../internal/utils.js";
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
    /**
     * 绑定到目标缓冲区指定区间的数据视图，用于执行按数据类型解释的读写；关闭后替换为空视图。
     */
    #view: DataView;
    /**
     * 视图在底层缓冲区中的起始字节偏移量，即相对位置 0 对应的绝对位置。
     */
    #offset: number;
    /**
     * 视图区间可访问的字节容量，所有相对位置都必须落在 `[0, #size)` 范围内。
     */
    #size: number;
    /**
     * 创建时指定的写权限标记；为 `false` 时所有写入方法都会抛出只读异常。
     */
    #writable: boolean;
    /**
     * 访问器是否已经关闭；关闭时用于避免重复清理并配合释放状态防护。
     */
    #closed: boolean = false;
    /**
     * 在指定缓冲区的字节区域上创建类型化视图访问器。
     * @param buffer 底层普通或共享内存缓冲区。
     * @param offset 视图在缓冲区中的起始字节偏移量，默认 0，必须是范围内的整数。
     * @param size 视图的字节大小；省略时从 `offset` 延伸到缓冲区末尾。
     * @param writable 是否允许写入，默认 `true`。
     * @throws {TypeError} `buffer` 既不是 `ArrayBuffer` 也不是 `SharedArrayBuffer` 时抛出。
     * @throws {RangeError} `offset` 或 `size` 不是整数、为负数或超出缓冲区范围时抛出。
     */
    public constructor(buffer: ArrayBuffer | SharedArrayBuffer, offset: number = 0, size?: number, writable: boolean = true) {
        if (!(buffer instanceof ArrayBuffer) && (typeof SharedArrayBuffer === "undefined" || !(buffer instanceof SharedArrayBuffer))) {
            throw new TypeError("“buffer”必须是 ArrayBuffer 或 SharedArrayBuffer。");
        }
        if (!Number.isInteger(offset) || offset < 0 || offset > buffer.byteLength)
            throw new RangeError("“offset”超出范围。");
        const viewSize = size ?? (buffer.byteLength - offset);
        if (!Number.isInteger(viewSize) || viewSize < 0 || offset + viewSize > buffer.byteLength)
            throw new RangeError("“size”超出范围。");
        this.#offset = offset;
        this.#size = viewSize;
        this.#writable = !!writable;
        this.#view = new DataView(buffer, offset, viewSize);
    }
    /**
     * 获取视图可访问的字节容量；关闭后容量归零。
     */
    public get capacity(): number { return this.#size; }
    /**
     * 获取视图相对底层缓冲区的起始字节偏移量；关闭后归零。
     */
    public get pointerOffset(): number { return this.#offset; }
    /**
     * 指示当前视图是否允许写入；只有创建时允许写入且尚未关闭时为 `true`。
     */
    public get canWrite(): boolean { return this.#writable && !this.#closed; }
    /**
     * 校验相对视图起始位置的访问区间是否完全落在视图容量内。
     * @param position 相对视图起始位置的字节下标，必须为非负整数。
     * @param size 本次访问占用的字节数，要求 `position + size` 不超过视图容量。
     * @throws {RangeError} 位置不是非负整数或访问区间超出视图范围时抛出。
     */
    #check(position: number, size: number): void {
        if (!Number.isInteger(position) || position < 0 || position + size > this.#size)
            throw new RangeError("位置超出视图范围。");
    }
    /**
     * 在写入前确认视图具有写权限；只读视图会抛出异常。
     * @throws {EvalError} 视图以只读方式创建时抛出。
     */
    #ensureWritable(): void {
        if (!this.#writable)
            throw new EvalError("该视图为只读。");
    }
    /**
     * 从视图指定相对位置读取一个无符号 8 位整数。
     * @param position 相对视图起始位置的字节下标。
     * @returns 读到的 0–255 字节值。
     */
    public readByte(position: number): number { this.#check(position, 1); return this.#view.getUint8(position); }
    /**
     * 从视图指定相对位置读取一个有符号 8 位整数。
     * @param position 相对视图起始位置的字节下标。
     * @returns 读到的 -128–127 有符号字节值。
     */
    public readSByte(position: number): number { this.#check(position, 1); return this.#view.getInt8(position); }
    /**
     * 从视图指定相对位置读取有符号 16 位整数。
     * @param position 相对视图起始位置的字节下标。
     * @param littleEndian 是否按小端序解释字节，默认 `true`。
     * @returns 读到的有符号 16 位整数。
     */
    public readInt16(position: number, littleEndian: boolean = true): number { this.#check(position, 2); return this.#view.getInt16(position, littleEndian); }
    /**
     * 从视图指定相对位置读取无符号 16 位整数。
     * @param position 相对视图起始位置的字节下标。
     * @param littleEndian 是否按小端序解释字节，默认 `true`。
     * @returns 读到的无符号 16 位整数。
     */
    public readUInt16(position: number, littleEndian: boolean = true): number { this.#check(position, 2); return this.#view.getUint16(position, littleEndian); }
    /**
     * 从视图指定相对位置读取有符号 32 位整数。
     * @param position 相对视图起始位置的字节下标。
     * @param littleEndian 是否按小端序解释字节，默认 `true`。
     * @returns 读到的有符号 32 位整数。
     */
    public readInt32(position: number, littleEndian: boolean = true): number { this.#check(position, 4); return this.#view.getInt32(position, littleEndian); }
    /**
     * 从视图指定相对位置读取无符号 32 位整数。
     * @param position 相对视图起始位置的字节下标。
     * @param littleEndian 是否按小端序解释字节，默认 `true`。
     * @returns 读到的无符号 32 位整数。
     */
    public readUInt32(position: number, littleEndian: boolean = true): number { this.#check(position, 4); return this.#view.getUint32(position, littleEndian); }
    /**
     * 从视图指定相对位置读取 32 位 IEEE 754 单精度浮点数。
     * @param position 相对视图起始位置的字节下标。
     * @param littleEndian 是否按小端序解释字节，默认 `true`。
     * @returns 读到的单精度浮点数值。
     */
    public readSingle(position: number, littleEndian: boolean = true): number { this.#check(position, 4); return this.#view.getFloat32(position, littleEndian); }
    /**
     * 从视图指定相对位置读取 64 位 IEEE 754 双精度浮点数。
     * @param position 相对视图起始位置的字节下标。
     * @param littleEndian 是否按小端序解释字节，默认 `true`。
     * @returns 读到的双精度浮点数值。
     */
    public readDouble(position: number, littleEndian: boolean = true): number { this.#check(position, 8); return this.#view.getFloat64(position, littleEndian); }
    /**
     * 从视图指定相对位置读取有符号 64 位整数。
     * @param position 相对视图起始位置的字节下标。
     * @param littleEndian 是否按小端序解释字节，默认 `true`。
     * @returns 以 `bigint` 表示的有符号 64 位整数。
     */
    public readInt64(position: number, littleEndian: boolean = true): bigint { this.#check(position, 8); return this.#view.getBigInt64(position, littleEndian); }
    /**
     * 从视图指定相对位置读取无符号 64 位整数。
     * @param position 相对视图起始位置的字节下标。
     * @param littleEndian 是否按小端序解释字节，默认 `true`。
     * @returns 以 `bigint` 表示的无符号 64 位整数。
     */
    public readUInt64(position: number, littleEndian: boolean = true): bigint { this.#check(position, 8); return this.#view.getBigUint64(position, littleEndian); }
    /**
     * 向视图指定相对位置写入一个无符号 8 位字节；只读视图会拒绝写入。
     * @param position 相对视图起始位置的字节下标。
     * @param value 要写入的数值，由 `DataView` 按无符号 8 位规则转换。
     */
    public writeByte(position: number, value: number): void { this.#ensureWritable(); this.#check(position, 1); this.#view.setUint8(position, value); }
    /**
     * 向视图指定相对位置写入一个有符号 8 位整数；只读视图会拒绝写入。
     * @param position 相对视图起始位置的字节下标。
     * @param value 要写入的数值，由 `DataView` 按有符号 8 位规则转换。
     */
    public writeSByte(position: number, value: number): void { this.#ensureWritable(); this.#check(position, 1); this.#view.setInt8(position, value); }
    /**
     * 向视图指定相对位置写入有符号 16 位整数；只读视图会拒绝写入。
     * @param position 相对视图起始位置的字节下标。
     * @param value 要写入的整数，由 `DataView` 截断为 16 位。
     * @param littleEndian 是否按小端序编码，默认 `true`。
     */
    public writeInt16(position: number, value: number, littleEndian: boolean = true): void { this.#ensureWritable(); this.#check(position, 2); this.#view.setInt16(position, value, littleEndian); }
    /**
     * 向视图指定相对位置写入无符号 16 位整数；只读视图会拒绝写入。
     * @param position 相对视图起始位置的字节下标。
     * @param value 要写入的整数，由 `DataView` 截断为 16 位。
     * @param littleEndian 是否按小端序编码，默认 `true`。
     */
    public writeUInt16(position: number, value: number, littleEndian: boolean = true): void { this.#ensureWritable(); this.#check(position, 2); this.#view.setUint16(position, value, littleEndian); }
    /**
     * 向视图指定相对位置写入有符号 32 位整数；只读视图会拒绝写入。
     * @param position 相对视图起始位置的字节下标。
     * @param value 要写入的整数，由 `DataView` 截断为 32 位。
     * @param littleEndian 是否按小端序编码，默认 `true`。
     */
    public writeInt32(position: number, value: number, littleEndian: boolean = true): void { this.#ensureWritable(); this.#check(position, 4); this.#view.setInt32(position, value, littleEndian); }
    /**
     * 向视图指定相对位置写入无符号 32 位整数；只读视图会拒绝写入。
     * @param position 相对视图起始位置的字节下标。
     * @param value 要写入的整数，由 `DataView` 截断为 32 位。
     * @param littleEndian 是否按小端序编码，默认 `true`。
     */
    public writeUInt32(position: number, value: number, littleEndian: boolean = true): void { this.#ensureWritable(); this.#check(position, 4); this.#view.setUint32(position, value, littleEndian); }
    /**
     * 向视图指定相对位置写入 32 位 IEEE 754 单精度浮点数；只读视图会拒绝写入。
     * @param position 相对视图起始位置的字节下标。
     * @param value 要写入的浮点数值，按单精度格式舍入。
     * @param littleEndian 是否按小端序编码，默认 `true`。
     */
    public writeSingle(position: number, value: number, littleEndian: boolean = true): void { this.#ensureWritable(); this.#check(position, 4); this.#view.setFloat32(position, value, littleEndian); }
    /**
     * 向视图指定相对位置写入 64 位 IEEE 754 双精度浮点数；只读视图会拒绝写入。
     * @param position 相对视图起始位置的字节下标。
     * @param value 要写入的双精度浮点数值。
     * @param littleEndian 是否按小端序编码，默认 `true`。
     */
    public writeDouble(position: number, value: number, littleEndian: boolean = true): void { this.#ensureWritable(); this.#check(position, 8); this.#view.setFloat64(position, value, littleEndian); }
    /**
     * 向视图指定相对位置写入有符号 64 位整数；只读视图会拒绝写入。
     * @param position 相对视图起始位置的字节下标。
     * @param value 要写入的 `bigint` 数值，由 `DataView` 截断为 64 位。
     * @param littleEndian 是否按小端序编码，默认 `true`。
     */
    public writeInt64(position: number, value: bigint, littleEndian: boolean = true): void { this.#ensureWritable(); this.#check(position, 8); this.#view.setBigInt64(position, value, littleEndian); }
    /**
     * 向视图指定相对位置写入无符号 64 位整数；只读视图会拒绝写入。
     * @param position 相对视图起始位置的字节下标。
     * @param value 要写入的 `bigint` 数值，由 `DataView` 截断为 64 位。
     * @param littleEndian 是否按小端序编码，默认 `true`。
     */
    public writeUInt64(position: number, value: bigint, littleEndian: boolean = true): void { this.#ensureWritable(); this.#check(position, 8); this.#view.setBigUint64(position, value, littleEndian); }
    /**
     * 从视图指定相对位置读取一段连续字节并复制到目标字节数组的指定区间。
     * @param position 视图内起始相对字节位置，读取 `count` 个字节。
     * @param buffer 接收数据的目标字节数组。
     * @param offset 目标数组中开始写入的下标，默认 0。
     * @param count 要读取的字节数，默认从 `offset` 到目标数组末尾。
     * @returns 实际复制的字节数，即请求的 `count`。
     * @throws {RangeError} 视图区间或目标数组区间越界时抛出。
     */
    public readBytes(position: number, buffer: Uint8Array, offset: number = 0, count: number = buffer.length - offset): number {
        this.#check(position, count);
        if (offset < 0 || count < 0 || offset + count > buffer.length)
            throw new RangeError("“offset”和“count”超出范围。");
        const bytes = new Uint8Array(this.#view.buffer, this.#offset + position, count);
        buffer.set(bytes, offset);
        return count;
    }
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
    public writeBytes(position: number, buffer: Uint8Array, offset: number = 0, count: number = buffer.length - offset): void {
        this.#ensureWritable();
        this.#check(position, count);
        if (offset < 0 || count < 0 || offset + count > buffer.length)
            throw new RangeError("“offset”和“count”超出范围。");
        const target = new Uint8Array(this.#view.buffer, this.#offset + position, count);
        target.set(buffer.subarray(offset, offset + count));
    }
    /**
     * 刷新视图；访问器直接写入共享内存，写入对所有共享视图立即可见，没有独立缓存层，因此该操作为空操作。
     */
    public flush(): void { }
    /**
     * 关闭访问器：释放本访问器对底层 `DataView` 的引用并把偏移与容量归零，随后将实例标记为已释放。
     * 不会修改底层缓冲区中的数据，也不影响其它共享同一缓冲区的访问器或视图流；已关闭状态下再次访问成员会抛出异常。
     */
    public close(): void {
        if (this.#closed)
            return;
        this.#closed = true;
        this.#view = new DataView(new ArrayBuffer(0));
        this.#offset = this.#size = 0;
        setDisposeStatus(this);
    }
    /**
     * 通过 `using` 声明释放访问器；未关闭时调用 `close()`，已关闭时直接返回。
     */
    public [Symbol.dispose](): void {
        if (this.#closed)
            return;
        this.close();
    }
}
