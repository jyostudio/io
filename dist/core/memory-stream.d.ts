import SeekOrigin from "./seek-origin.js";
import Stream from "./stream.js";
/**
 * 基于内存字节数组的可查找、可读写流。
 * 支持两种底层存储模式：一种是可扩展模式，流自行持有 `Uint8Array` 并按需扩容（容量以 256 字节为下限翻倍增长，最终受约 2GB 的 `MAX_BYTE_ARRAY_LENGTH` 上限约束）；
 * 另一种是固定包装模式，直接读写调用方提供的 `Uint8Array` 或其中一段区域，不复制数据且长度固定。
 * 资源释放：调用 `close()` 或 `[Symbol.dispose]()` 会释放内部缓冲区的强引用并把容量、长度归零，再交给基类把实例成员替换为抛错访问器，使底层数组可被垃圾回收且实例不可继续使用；已通过 `getBuffer()` 获取的数组引用仍归调用方所有，不会被清空或置零。
 * 并发语义：实例的读写位置、长度与容量均为可变共享状态，不做锁或原子保护；多个异步流程不得并发操作同一实例，也不得在扩容后继续使用旧的 `getBuffer()` 数组引用。
 */
export default class MemoryStream extends Stream {
    #private;
    /**
     * 指示当前流是否支持读取；构造完成后到释放前始终可读。释放时该属性会被替换为抛错访问器，不再返回布尔值。
     * @returns 流处于打开状态时为 `true`。
     */
    get canRead(): boolean;
    /**
     * 指示当前流是否支持定位（查找）；内存流在有效生命周期内始终支持定位，释放后访问该属性会抛出已释放异常。
     * @returns 流处于打开状态时为 `true`。
     */
    get canSeek(): boolean;
    /**
     * 指示当前流是否支持写入；只有处于打开状态且以可写模式创建时为 `true`，释放后访问该属性会抛出已释放异常。
     * @returns 可写且未释放时为 `true`，否则为 `false`。
     */
    get canWrite(): boolean;
    /**
     * 获取流中有效数据的长度（以字节为单位），不包含 `#origin` 之前的前缀区域。
     * @returns 相对流起始位置的当前逻辑长度。
     */
    get length(): number;
    /**
     * 获取分配给该流的可用缓冲区容量（以字节为单位），不包含 `#origin` 之前的前缀区域。
     * @returns 相对流起始位置的容量。
     */
    get capacity(): number;
    /**
     * 设置分配给该流的缓冲区容量。输入先经 32 位整数转换；缩小容量会截断超出新容量的数据，
     * 扩大容量时会新建以零填充的数组并复制原有内容，传 0 会释放数组引用。固定长度流不允许改变容量。
     * @param value 期望的新容量（字节），不能小于 0，且不能超过最大字节数组长度。
     * @throws {RangeError} 容量为负数或超过最大字节数组长度时抛出。
     * @throws {Error} 对不可扩展的固定长度流修改容量时抛出。
     */
    set capacity(value: number);
    /**
     * 获取当前读写位置，返回相对于流起始偏移（`#origin`）的字节下标。
     * @returns 当前相对位置（字节）。
     */
    get position(): number;
    /**
     * 设置当前读写位置，输入先经 32 位整数转换后加上流起始偏移写入内部游标。
     * 设置位置本身不会改变流长度；位置可超过当前长度，后续读取会返回 0 字节，写入则会补零扩展。
     * @param value 新的相对位置（字节），不能为负数且不能超过安全整数上限。
     * @throws {RangeError} 位置为负数或超出允许范围时抛出。
     */
    set position(value: number);
    /**
     * 创建一个容量为 0、可扩展且可写的空内存流；后续写入会按需分配并扩容缓冲区。
     */
    constructor();
    /**
     * 创建具有指定初始容量、可扩展且可写的内存流；起始长度为 0，容量内字节均已清零。
     * @param capacity 初始缓冲区容量（字节），不能小于 0。
     * @throws {Error} 容量小于 0 时抛出。
     */
    constructor(capacity: number);
    /**
     * 创建包装现有字节数组的固定长度、可写但不可公开访问缓冲区的内存流；不复制数组内容，
     * 对流写入会直接修改传入的数组。
     * @param buffer 作为流后备存储的无符号字节数组。
     */
    constructor(buffer: Uint8Array);
    /**
     * 创建包装现有字节数组的固定长度内存流，不复制数组内容，并显式指定是否允许写入。
     * @param buffer 作为流后备存储的无符号字节数组。
     * @param writable 是否允许写入；为 `false` 时流为只读。
     */
    constructor(buffer: Uint8Array, writable: boolean);
    /**
     * 创建包装字节数组指定区域的固定长度、可写内存流，区域为 `[index, index + count)`，
     * 流内相对位置 0 对应底层数组的 `index`；不复制数据，写入直接反映到底层数组。
     * @param buffer 作为流后备存储的无符号字节数组。
     * @param index 区域内起始下标，即流位置 0 在 `buffer` 中的绝对下标，不能小于 0。
     * @param count 区域字节长度，不能小于 0，且 `index + count` 不能超过 `buffer.length`。
     * @throws {RangeError} `index` 或 `count` 为负数，或两者之和超出缓冲区长度时抛出。
     */
    constructor(buffer: Uint8Array, index: number, count: number);
    /**
     * 创建包装字节数组指定区域的固定长度内存流，并指定是否可写；区域为 `[index, index + count)`。
     * @param buffer 作为流后备存储的无符号字节数组。
     * @param index 区域起始下标，即流位置 0 对应的绝对下标。
     * @param count 区域字节长度。
     * @param writable 是否允许写入；为 `false` 时流为只读。
     */
    constructor(buffer: Uint8Array, index: number, count: number, writable: boolean);
    /**
     * 创建包装字节数组指定区域的固定长度内存流，并同时指定写权限与底层数组能否通过 `getBuffer()` 公开访问。
     * @param buffer 作为流后备存储的无符号字节数组。
     * @param index 区域起始下标，即流位置 0 对应的绝对下标。
     * @param count 区域字节长度。
     * @param writable 是否允许写入。
     * @param publiclyVisible 为 `true` 时允许无参 `getBuffer()` 返回底层数组；为 `false` 时默认禁止公开访问。
     */
    constructor(buffer: Uint8Array, index: number, count: number, writable: boolean, publiclyVisible: boolean);
    /**
     * 构造器重载派发器：根据参数个数与类型分别初始化可扩展空流或固定长度的数组包装流，并校验区域边界。
     */
    private static readonly memoryStreamConstructorOverload;
    /**
     * 释放当前内存流持有的缓冲区引用并复位所有状态标志，使底层数组可被垃圾回收；随后调用父类释放钩子把实例成员替换为抛错访问器。
     * 不会清零已分配的底层数组，也不会影响先前通过 `getBuffer()`、`tryGetBuffer()` 或包装构造交给外部的数组引用。
     * 释放后任何实例成员的访问都会抛出“实例已被释放”异常。
     */
    [Symbol.dispose](): void;
    /**
     * 关闭内存流并释放其缓冲区引用与状态，效果等同于 `[Symbol.dispose]()`。
     */
    close(): void;
    /**
     * 预编译的关闭重载：无参调用，直接触发当前实例的释放逻辑。
     */
    private static readonly memoryStreamCloseOverload;
    /**
     * 刷新流；内存流的数据直接写入托管数组，不存在待提交的中间缓冲，因此无需执行任何操作。
     */
    flush(): void;
    /**
     * 预编译的刷新重载：无参调用，内存流无缓冲数据可写，直接返回。
     */
    private static readonly memoryStreamFlushOverload;
    /**
     * 返回底层字节数组的实时引用；数组范围覆盖整个后备存储，可能包含流有效区间之前或之后的数据。
     * 无参调用要求流以公开可见缓冲区创建；修改返回数组会直接影响流内容，扩容后旧引用不再与流关联。
     * @returns 流底层的完整字节数组（与流共享存储，而非副本）。
     */
    getBuffer(): Uint8Array;
    /**
     * 返回底层字节数组的实时引用；显式传入 `false` 时允许读取未公开的底层数组但不会改变流的公开状态，供内部提交路径使用。
     * @param publiclyVisible 省略或为 `true` 时要求流允许公开访问；为 `false` 时跳过公开性检查，但不改变流的公开标记。
     * @returns 流底层的完整字节数组（与流共享存储，而非副本）。
     * @throws {TypeError} 传入超过 1 个参数或参数不是布尔值时抛出。
     * @throws {Error} 需要公开访问而流并非以公开可见缓冲区创建时抛出。
     */
    getBuffer(publiclyVisible?: boolean): Uint8Array;
    /**
     * 尝试返回底层缓冲区以及当前有效数据所在的区间，而无需复制数据。
     * 仅当流处于打开状态、允许公开访问且底层数组存在时返回结果；关闭后的流或固定包装时未公开的流返回 `null`。
     * 返回的 `buffer` 是实时引用，其有效范围由 `offset` 与 `count` 描述，扩容或修改长度后需重新获取。
     * @returns 包含底层缓冲区、有效数据起始偏移量和有效字节数的对象；无法公开时返回 `null`。
     */
    tryGetBuffer(): {
        /**
         * 底层完整字节数组的实时引用。
         */
        buffer: Uint8Array;
        /**
         * 有效数据在底层数组中的绝对起始下标（即流起始偏移）。
         */
        offset: number;
        /**
         * 当前有效数据的字节长度，等于流长度。
         */
        count: number;
    } | null;
    /**
     * 从当前位置读取最多 `count` 个字节到目标数组的指定偏移处，并前移读写位置。
     * 可读字节不足时返回实际读取数量；到达流末尾前无数据可读时返回 0。
     * @param buffer 接收读出数据的目标字节数组。
     * @param offset 目标数组中开始写入的下标，不能小于 0。
     * @param count 最多读取的字节数，不能小于 0，且 `offset + count` 不能超过目标数组长度。
     * @returns 实际读取并写入目标数组的字节数；到达流末尾时返回 0。
     * @throws {RangeError} `offset` 或 `count` 为负数，或目标数组剩余空间不足时抛出。
     */
    read(buffer: Uint8Array, offset: number, count: number): number;
    /**
     * 预编译的读取重载：校验目标区间后，从内部缓冲区的当前位置复制数据（最多 8 字节走逐字节循环，否则整块复制）并推进位置。
     */
    private static readonly memoryStreamReadOverload;
    /**
     * 从当前位置读取一个字节并前移一位；不分配额外对象。
     * @returns 读到的字节值（0–255）；已到达流末尾时返回 -1。
     */
    readByte(): number;
    /**
     * 预编译的单字节读取重载：位置未超过有效长度时返回当前字节并递增位置，否则返回 -1。
     */
    private static readonly memoryStreamReadByteOverload;
    /**
     * 将读写位置调整到相对于指定起点偏移 `offset` 的新位置；新位置可以位于有效长度之外，但不允许早于流起始偏移。
     * 偏移量先经 32 位转换后参与计算。该方法返回内部绝对位置（含起始偏移），而非对外 `position` 属性的相对值。
     * @param offset 相对 `loc` 起点的字节偏移量，可正可负。
     * @param loc 定位基准点：流开头、当前位置或流末尾。
     * @returns 调整后的绝对读写位置（已包含流起始偏移）。
     * @throws {RangeError} 偏移量超出安全上限或计算出的位置早于流起始偏移时抛出。
     * @throws {SyntaxError} `loc` 不是有效的定位基准时抛出。
     */
    seek(offset: number, loc: SeekOrigin): number;
    /**
     * 预编译的定位重载：按开头、当前位置或末尾计算目标绝对位置，拒绝越过流起始偏移的结果并更新内部游标。
     */
    private static readonly memoryStreamSeekOverload;
    /**
     * 将当前流的逻辑长度设置为指定值（相对于流起始偏移）；增长时会确保容量足够并将新增区间填零，
     * 缩短时保留底层数据但不再计入长度，并把超出新长度的当前位置收拢到新长度。固定长度流无法通过该方法扩展容量。
     * @param value 新的相对长度（字节），必须为非负数，且不得超过安全整数上限减去起始偏移。
     * @throws {RangeError} `value` 为负数或超出允许上限时抛出。
     * @throws {Error} 增长需要扩容而流不可扩展时由容量设置路径抛出。
     */
    setLength(value: number): void;
    /**
     * 预编译的设置长度重载：校验长度上限、必要时扩容或补零，随后更新有效长度并钳制当前位置。
     */
    private static readonly memoryStreamSetLengthOverload;
    /**
     * 将流从起始偏移到有效长度末尾的全部内容复制为一个独立数字数组，不受当前读写位置影响，也不修改流状态。
     * @returns 包含流全部有效字节的新数字数组（每个元素取值 0–255）。
     */
    toArray(): number[];
    /**
     * 预编译的转数组重载：分配与有效长度等大的新数组并整块复制数据后转为普通数字数组返回。
     */
    private static readonly memoryStreamToArrayOverload;
    /**
     * 从源字节数组的指定位置起写入 `count` 个字节到当前流位置，并把读写位置前移到写入末尾。
     * 写入越过有效长度时会扩展长度；若原位置已超过原长度且未分配新的清零缓冲区，中间空隙会用零填充。
     * 流不可写时拒绝写入。
     * @param buffer 提供写入数据的源字节数组。
     * @param offset 源数组中的起始下标，不能小于 0。
     * @param count 要写入的字节数，不能小于 0，且 `offset + count` 不能超过源数组长度。
     * @throws {Error} 流不可写时抛出。
     * @throws {RangeError} 偏移或数量无效、目标位置为负或扩容超出允许范围时抛出。
     */
    write(buffer: Uint8Array, offset: number, count: number): void;
    /**
     * 预编译的写入重载：校验写权限与源区间，按需扩容并向空隙补零，然后逐字节（不超过 8 字节且非同一数组）或整块复制数据。
     */
    private static readonly memoryStreamWriteOverload;
    /**
     * 向当前读写位置写入单个字节并前移一位；若当前位置已到达或越过有效长度，会扩展长度并为中间空隙补零。
     * 写入值先经 32 位整数转换，仅接受 0–255，流不可写时拒绝写入。
     * @param value 要写入的字节值（0–255）。
     * @throws {Error} 流不可写时抛出。
     * @throws {RangeError} 值不在 0–255 范围内或扩容失败时抛出。
     */
    writeByte(value: number): void;
    /**
     * 预编译的单字节写入重载：校验写权限与字节范围，在末尾或空隙位置按需扩容补零后写入并推进位置。
     */
    private static readonly memoryStreamWriteByteOverload;
    /**
     * 将当前流从起始偏移到有效长度末尾的全部内容写入另一个流，不受本流当前位置影响，也不修改本流状态；
     * 目标流从它自己的当前位置开始接收数据并自行推进位置。
     * @param stream 接收本流全部有效数据的目标流。
     * @throws {Error} 目标流不可写或其底层写入失败时由目标流抛出。
     */
    writeTo(stream: Stream): void;
    /**
     * 预编译的写入目标流重载：从内部起始偏移起把有效区间整块写入给定目标流。
     */
    private static readonly memoryStreamWriteToOverload;
}
//# sourceMappingURL=memory-stream.d.ts.map