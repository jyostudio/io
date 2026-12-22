import { setDisposeStatus } from "../internal/utils.js";
import SeekOrigin from "./seek-origin.js";
import Stream from "./stream.js";
/**
 * 非托管内存流可接受的底层原始缓冲区类型：普通 `ArrayBuffer` 或可跨 Worker 共享的 `SharedArrayBuffer`。
 */
type BufferSource = ArrayBuffer | SharedArrayBuffer;
/**
 * 提供一个基于外部内存缓冲区（`ArrayBuffer`、`SharedArrayBuffer`、`Uint8Array` 或 `WebAssembly.Memory`）的流视图。
 * 与 `MemoryStream` 不同，该流不复制底层内存，容量固定且不支持调整长度，读写直接作用于传入的缓冲区或视图区间。
 * 逻辑长度可在读取时限制可见数据范围，写入超出逻辑长度但未超过固定容量时会扩展逻辑长度；读取始终不会超过逻辑长度。
 * 资源释放：`[Symbol.dispose]()` 会丢弃本流持有的视图引用、把偏移/长度/容量/位置归零并把实例标记为已释放，
 * 但不会分离、清零或释放底层缓冲区，外部数组及其他视图仍然有效；释放后不应再访问本流成员。
 * 并发语义：多个视图共享同一段底层内存，单次读写会立即对其他视图可见；若底层是 `SharedArrayBuffer`，跨线程并发访问不提供锁或原子性保证，
 * 多字节写入与其他访问的交错顺序需由调用方同步；流自身的读写位置是可变的，不应由多个异步任务无协调地共用同一实例。
 */
export default class UnmanagedMemoryStream extends Stream {
    /**
     * 流在底层缓冲区中的起始绝对字节偏移量，流内相对位置 0 对应此偏移（类似 C# 中的起始指针）。
     */
    #baseOffset: number;
    /**
     * 视图可用的固定字节容量，构造后不可调整，写入不得越过该边界。
     */
    #capacity: number;
    /**
     * 当前逻辑数据长度（相对流起始位置），读取最多只能读到该长度，写入越过时会自动扩展。
     */
    #length: number;
    /**
     * 当前读写位置（相对流起始位置），可在 0 到固定容量之间调整。
     */
    #position: number = 0;
    /**
     * 是否允许写入；只读视图拒绝所有写入与写入型单字节操作。
     */
    #writable: boolean;
    /**
     * 指向底层缓冲区的 `Uint8Array` 视图，覆盖从 `#baseOffset` 开始的固定容量区间；不复制底层内存。
     */
    #view: Uint8Array;
    /**
     * 流是否已经释放；用于避免重复释放路径重复执行。
     */
    #closed: boolean = false;
    /**
     * 基于原始缓冲区、非托管 `Uint8Array` 视图或 `WebAssembly.Memory` 创建固定长度的流视图，不复制底层数据。
     * 对原始缓冲区和 `WebAssembly.Memory`，容量为从 `byteOffset` 到缓冲区末尾的字节数，逻辑长度默认为该容量；
     * 对 `Uint8Array` 视图，容量以该视图自身的字节长度为准，默认逻辑长度等于视图长度。
     * @param buffer 底层原始缓冲区、`Uint8Array` 视图或 `WebAssembly.Memory`。
     * @param byteOffset 在原始缓冲区中的起始字节偏移量；对 `Uint8Array` 视图也可通过第二个布尔参数切换为写权限参数。
     * @param length 初始逻辑长度（字节），省略时等于固定容量。
     * @param writable 是否允许写入，默认 `true`；传入 `Uint8Array` 且第二参数为布尔值时以该布尔值覆盖此项。
     * @throws {RangeError} 偏移量或逻辑长度不是合法的整数范围时抛出。
     * @throws {TypeError} 传入的缓冲区不属于支持的类型时抛出。
     */
    public constructor(buffer: BufferSource | Uint8Array | WebAssembly.Memory, byteOffset?: number, length?: number, writable?: boolean);
    /**
     * 基于给定的 `Uint8Array` 视图创建固定长度流，并直接以布尔参数指定是否可写，不复制视图中的数据。
     * @param buffer 作为底层存储视图的 `Uint8Array`。
     * @param writable 是否允许写入；省略时默认为 `true`。
     */
    public constructor(buffer: Uint8Array, writable?: boolean);
    /**
     * 构造流视图并解析实际参数形态：`Uint8Array` 按视图范围建立固定容量，原始缓冲区及 `WebAssembly.Memory` 按偏移到末尾建立容量，
     * 随后校验偏移与逻辑长度边界并保存视图引用。
     * @param buffer 原始缓冲区、`Uint8Array` 视图或 `WebAssembly.Memory`。
     * @param byteOffsetOrWritable 原始缓冲区模式下的起始偏移量；传入 `Uint8Array` 时可为写权限布尔值或替代偏移量。
     * @param length 初始逻辑长度（字节），省略时使用可用容量。
     * @param writable 默认写权限标记，仅在未由第二参数布尔值覆盖时生效。
     */
    public constructor(buffer: any, byteOffsetOrWritable: any = 0, length?: number, writable: boolean = true) {
        super();
        let source: any = buffer;
        let offset: number;
        let logicalLength: number | undefined;
        let isWritable = writable;
        if (buffer instanceof Uint8Array) {
            source = buffer.buffer;
            offset = buffer.byteOffset;
            if (typeof byteOffsetOrWritable === "boolean") {
                isWritable = byteOffsetOrWritable;
            }
            else {
                offset = byteOffsetOrWritable | 0;
            }
            const viewCapacity = buffer.byteLength;
            logicalLength = length === undefined ? viewCapacity : length;
            if (offset < 0 || offset > source.byteLength) {
                throw new RangeError("“byteOffset”超出范围。");
            }
            // 对 Uint8Array 视图：可用容量以视图范围为准。
            const capacity = viewCapacity;
            if (!Number.isInteger(logicalLength) || logicalLength! < 0 || logicalLength! > capacity) {
                throw new RangeError("“length”超出范围。");
            }
            const view = new Uint8Array(source, offset, capacity);
            this.#baseOffset = offset;
            this.#capacity = capacity;
            this.#length = logicalLength!;
            this.#writable = isWritable;
            this.#view = view;
            return;
        }
        if (source && typeof source === "object" && "buffer" in source && !(source instanceof ArrayBuffer) && !(typeof SharedArrayBuffer !== "undefined" && source instanceof SharedArrayBuffer)) {
            // 从 WebAssembly.Memory 中取出当前的底层缓冲区。
            source = source.buffer;
        }
        if (!(source instanceof ArrayBuffer) && !(typeof SharedArrayBuffer !== "undefined" && source instanceof SharedArrayBuffer)) {
            throw new TypeError("“buffer”必须是 ArrayBuffer、SharedArrayBuffer、Uint8Array 或 WebAssembly.Memory。");
        }
        offset = typeof byteOffsetOrWritable === "number" ? byteOffsetOrWritable : 0;
        if (!Number.isInteger(offset) || offset < 0 || offset > source.byteLength) {
            throw new RangeError("“byteOffset”超出范围。");
        }
        const capacity = source.byteLength - offset;
        logicalLength = length === undefined ? capacity : length;
        if (!Number.isInteger(logicalLength) || logicalLength! < 0 || logicalLength! > capacity) {
            throw new RangeError("“length”超出范围。");
        }
        this.#baseOffset = offset;
        this.#capacity = capacity;
        this.#length = logicalLength!;
        this.#writable = !!isWritable;
        this.#view = new Uint8Array(source, offset, capacity);
    }
    /**
     * 获取底层原始缓冲区（`ArrayBuffer` 或 `SharedArrayBuffer`）；是实时引用，不复制数据。
     */
    public get buffer(): BufferSource {
        return this.#view.buffer;
    }
    /**
     * 获取流在底层缓冲区中的起始绝对字节偏移量（类似 C# 中的起始指针），与当前读写位置无关。
     */
    public get pointer(): number {
        return this.#baseOffset;
    }
    /**
     * 获取当前读写位置对应的底层缓冲区绝对字节偏移量，等于起始偏移加上流内相对位置。
     */
    public get positionPointer(): number {
        return this.#baseOffset + this.#position;
    }
    /**
     * 设置当前读写位置对应的底层缓冲区绝对字节偏移量；内部换算为相对位置后交给位置设置逻辑校验。
     * @param value 期望的底层缓冲区绝对字节偏移量。
     */
    public set positionPointer(value: number) {
        this.position = value - this.#baseOffset;
    }
    /**
     * 获取视图的固定字节容量；该值在构造后保持不变，释放后归零。
     */
    public get capacity(): number {
        return this.#capacity;
    }
    /**
     * 指示当前流是否支持读取；非托管内存视图在有效生命周期内始终可读。
     */
    public override get canRead(): boolean {
        return true;
    }
    /**
     * 指示当前流是否支持定位；非托管内存视图始终支持在固定容量内调整位置。
     */
    public override get canSeek(): boolean {
        return true;
    }
    /**
     * 指示当前流是否支持写入；取决于构造时指定的写权限，固定容量并不影响写能力。
     */
    public override get canWrite(): boolean {
        return this.#writable;
    }
    /**
     * 获取当前逻辑数据长度（字节）；读取受此长度限制，写入超过该长度时会自动扩展，但不会超过固定容量。
     */
    public override get length(): number {
        return this.#length;
    }
    /**
     * 获取当前读写位置相对流起始位置的字节下标。
     */
    public override get position(): number {
        return this.#position;
    }
    /**
     * 设置当前读写位置；允许设置在逻辑长度之外、但不超过固定容量的整数位置，不改变逻辑长度。
     * @param value 新的相对读写位置（字节）。
     * @throws {RangeError} 位置不是整数、为负数或超过固定容量时抛出。
     */
    public override set position(value: number) {
        if (!Number.isInteger(value) || value < 0 || value > this.#capacity) {
            throw new RangeError("“position”超出范围。");
        }
        this.#position = value;
    }
    /**
     * 从当前读写位置读取最多 `count` 个字节到目标数组的指定区间，并前移读写位置。
     * 可读数量不超过逻辑长度减去当前位置；目标数组无效或区间越界时拒绝操作。
     * @param buffer 接收读出数据的目标字节数组，必须是 `Uint8Array`。
     * @param offset 目标数组中的起始写入下标，不能小于 0。
     * @param count 最多读取的字节数，不能小于 0，且不能超出目标数组剩余空间。
     * @returns 实际读取的字节数；已到达逻辑末尾或 `count` 为 0 时返回 0。
     * @throws {TypeError} `buffer` 不是 `Uint8Array` 时抛出。
     * @throws {RangeError} `offset`、`count` 为负数或目标数组空间不足时抛出。
     */
    public override read(buffer: Uint8Array, offset: number, count: number): number {
        if (!(buffer instanceof Uint8Array)) {
            throw new TypeError("“buffer”必须是 Uint8Array。");
        }
        if (offset < 0 || count < 0 || buffer.length - offset < count) {
            throw new RangeError("“offset”和“count”超出范围。");
        }
        if (count === 0)
            return 0;
        const available = this.#length - this.#position;
        if (available <= 0)
            return 0;
        const n = Math.min(count, available);
        buffer.set(this.#view.subarray(this.#position, this.#position + n), offset);
        this.#position += n;
        return n;
    }
    /**
     * 从源数组指定区间读取 `count` 个字节并写入当前读写位置，随后前移位置；若新位置超过逻辑长度则同步扩展长度。
     * 写入不得越过固定容量，只读流拒绝任何写入；源数组与底层缓冲区可重叠，但重叠区域按底层 `Uint8Array.set` 的复制语义处理。
     * @param buffer 提供写入数据的源字节数组，必须是 `Uint8Array`。
     * @param offset 源数组中的起始读取下标，不能小于 0。
     * @param count 要写入的字节数，不能小于 0，且不能超出源数组剩余空间。
     * @throws {EvalError} 流以只读方式创建时抛出。
     * @throws {TypeError} `buffer` 不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 源区间无效或写入将超出固定容量时抛出。
     */
    public override write(buffer: Uint8Array, offset: number, count: number): void {
        if (!this.#writable) {
            throw new EvalError("当前流不支持写入。");
        }
        if (!(buffer instanceof Uint8Array)) {
            throw new TypeError("“buffer”必须是 Uint8Array。");
        }
        if (offset < 0 || count < 0 || buffer.length - offset < count) {
            throw new RangeError("“offset”和“count”超出范围。");
        }
        if (count === 0)
            return;
        if (this.#position + count > this.#capacity) {
            throw new RangeError("写入超出固定容量。");
        }
        this.#view.set(buffer.subarray(offset, offset + count), this.#position);
        this.#position += count;
        if (this.#position > this.#length) {
            this.#length = this.#position;
        }
    }
    /**
     * 将读写位置移动到相对于指定基准点偏移 `offset` 的新位置；可定位到逻辑长度之后、固定容量边界之内。
     * 同时接受 `SeekOrigin` 枚举值及对应的小写字符串形式（`begin`、`current`、`end`）。
     * @param offset 相对基准点的字节偏移量，可正可负。
     * @param origin 定位基准点：流开头、当前位置或逻辑末尾。
     * @returns 调整后的相对读写位置。
     * @throws {SyntaxError} `origin` 不是受支持的定位基准时抛出。
     * @throws {RangeError} 计算出的位置不是整数、为负数或超过固定容量时抛出。
     */
    public override seek(offset: number, origin: SeekOrigin): number {
        let newPosition: number;
        const originKey: any = origin;
        if (originKey === SeekOrigin.begin || originKey === "begin") {
            newPosition = offset;
        }
        else if (originKey === SeekOrigin.current || originKey === "current") {
            newPosition = this.#position + offset;
        }
        else if (originKey === SeekOrigin.end || originKey === "end") {
            newPosition = this.#length + offset;
        }
        else {
            throw new SyntaxError("无效的查找起始位置。");
        }
        if (!Number.isInteger(newPosition) || newPosition < 0 || newPosition > this.#capacity) {
            throw new RangeError("查找超出范围。");
        }
        this.#position = newPosition;
        return newPosition;
    }
    /**
     * 拒绝调整流长度；非托管内存流直接映射外部固定容量缓冲区，无法重新分配或改变容量。
     * @param value 期望的新长度；该参数仅用于匹配流接口，不被使用。
     * @throws {EvalError} 调用时始终抛出，说明容量固定。
     */
    public override setLength(value: number): void {
        throw new EvalError("UnmanagedMemoryStream 的容量固定，不支持调整长度。");
    }
    /**
     * 刷新流；非托管内存流直接读写底层内存，没有中间缓冲区需要提交，因此为空操作。
     */
    public override flush(): void {
        // 内存流无需刷新。
    }
    /**
     * 释放当前流视图：丢弃对底层内存的 `Uint8Array` 引用并清零偏移、长度、容量和位置，随后把实例标记为已释放。
     * 不会分离、清零或释放底层 `ArrayBuffer`/`SharedArrayBuffer`，外部数组与共享该内存的其它视图不受影响。
     * 重复调用时因内部已标记关闭而直接返回；释放后调用其他公开成员会触发已释放异常。
     */
    public override [Symbol.dispose](): void {
        if (this.#closed)
            return;
        this.#closed = true;
        this.#view = new Uint8Array(0);
        this.#baseOffset = 0;
        this.#length = 0;
        this.#capacity = 0;
        this.#position = 0;
        setDisposeStatus(this);
    }
}
