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
    #private;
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
    constructor(buffer: BufferSource | Uint8Array | WebAssembly.Memory, byteOffset?: number, length?: number, writable?: boolean);
    /**
     * 基于给定的 `Uint8Array` 视图创建固定长度流，并直接以布尔参数指定是否可写，不复制视图中的数据。
     * @param buffer 作为底层存储视图的 `Uint8Array`。
     * @param writable 是否允许写入；省略时默认为 `true`。
     */
    constructor(buffer: Uint8Array, writable?: boolean);
    /**
     * 获取底层原始缓冲区（`ArrayBuffer` 或 `SharedArrayBuffer`）；是实时引用，不复制数据。
     */
    get buffer(): BufferSource;
    /**
     * 获取流在底层缓冲区中的起始绝对字节偏移量（类似 C# 中的起始指针），与当前读写位置无关。
     */
    get pointer(): number;
    /**
     * 获取当前读写位置对应的底层缓冲区绝对字节偏移量，等于起始偏移加上流内相对位置。
     */
    get positionPointer(): number;
    /**
     * 设置当前读写位置对应的底层缓冲区绝对字节偏移量；内部换算为相对位置后交给位置设置逻辑校验。
     * @param value 期望的底层缓冲区绝对字节偏移量。
     */
    set positionPointer(value: number);
    /**
     * 获取视图的固定字节容量；该值在构造后保持不变，释放后归零。
     */
    get capacity(): number;
    /**
     * 指示当前流是否支持读取；非托管内存视图在有效生命周期内始终可读。
     */
    get canRead(): boolean;
    /**
     * 指示当前流是否支持定位；非托管内存视图始终支持在固定容量内调整位置。
     */
    get canSeek(): boolean;
    /**
     * 指示当前流是否支持写入；取决于构造时指定的写权限，固定容量并不影响写能力。
     */
    get canWrite(): boolean;
    /**
     * 获取当前逻辑数据长度（字节）；读取受此长度限制，写入超过该长度时会自动扩展，但不会超过固定容量。
     */
    get length(): number;
    /**
     * 获取当前读写位置相对流起始位置的字节下标。
     */
    get position(): number;
    /**
     * 设置当前读写位置；允许设置在逻辑长度之外、但不超过固定容量的整数位置，不改变逻辑长度。
     * @param value 新的相对读写位置（字节）。
     * @throws {RangeError} 位置不是整数、为负数或超过固定容量时抛出。
     */
    set position(value: number);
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
    read(buffer: Uint8Array, offset: number, count: number): number;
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
    write(buffer: Uint8Array, offset: number, count: number): void;
    /**
     * 将读写位置移动到相对于指定基准点偏移 `offset` 的新位置；可定位到逻辑长度之后、固定容量边界之内。
     * 同时接受 `SeekOrigin` 枚举值及对应的小写字符串形式（`begin`、`current`、`end`）。
     * @param offset 相对基准点的字节偏移量，可正可负。
     * @param origin 定位基准点：流开头、当前位置或逻辑末尾。
     * @returns 调整后的相对读写位置。
     * @throws {SyntaxError} `origin` 不是受支持的定位基准时抛出。
     * @throws {RangeError} 计算出的位置不是整数、为负数或超过固定容量时抛出。
     */
    seek(offset: number, origin: SeekOrigin): number;
    /**
     * 拒绝调整流长度；非托管内存流直接映射外部固定容量缓冲区，无法重新分配或改变容量。
     * @param value 期望的新长度；该参数仅用于匹配流接口，不被使用。
     * @throws {EvalError} 调用时始终抛出，说明容量固定。
     */
    setLength(value: number): void;
    /**
     * 刷新流；非托管内存流直接读写底层内存，没有中间缓冲区需要提交，因此为空操作。
     */
    flush(): void;
    /**
     * 释放当前流视图：丢弃对底层内存的 `Uint8Array` 引用并清零偏移、长度、容量和位置，随后把实例标记为已释放。
     * 不会分离、清零或释放底层 `ArrayBuffer`/`SharedArrayBuffer`，外部数组与共享该内存的其它视图不受影响。
     * 重复调用时因内部已标记关闭而直接返回；释放后调用其他公开成员会触发已释放异常。
     */
    [Symbol.dispose](): void;
}
export {};
//# sourceMappingURL=unmanaged-memory-stream.d.ts.map