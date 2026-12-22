import SeekOrigin from "./seek-origin.js";
import Stream from "./stream.js";
/**
 * 为另一流添加缓冲层，以减少对底层流的读写次数。
 * 构造时分配一块固定大小的字节数组（默认 4096 字节，不随数据量增长），同一块缓冲区在读模式和写模式之间复用：
 * 从写模式切换回读模式前会将待写数据刷新到底层流；从读模式切换到写模式或定位前，若底层流可查找则把未读的预读数据通过回退底层位置归还，不可查找时会抛出异常。
 * 缓冲写入只有在缓冲区写满、显式调用 `flush`/`flushAsync`、切换模式、定位、设置长度或关闭时才提交到底层流，因此调用方需在丢弃流前及时刷新。
 * 资源释放：`leaveOpen` 为 `false` 时关闭操作会先刷新当前流，再关闭或异步释放底层流；为 `true` 时保留底层流打开并尽量回退未读的缓冲数据。无论底层关闭是否抛错，当前流都会清空缓冲区引用并标记为已释放，释放后访问成员会抛错。
 * 并发语义：缓冲位置和模式标志为共享可变状态，不是并发安全的；不得同时发起多个未等待完成的 `readAsync`/`writeAsync`/`flushAsync`/`closeAsync` 调用。
 * 关闭会取消尚未完成的底层读取，即使 `leaveOpen` 为 `true`。已提交的写入不会因随后取消而回滚；`flushAsync` 等待底层 `flushAsync` 时不会转发取消信号。
 */
export default class BufferedStream extends Stream {
    #private;
    /**
     * 创建包装指定底层流的缓冲流，并一次性分配固定大小的内部缓冲区。
     * @param stream 要缓冲的底层流，必须是 `Stream` 实例。
     * @param bufferSize 内部缓冲区的固定字节大小，必须是大于 0 的整数，默认 4096。
     * @param leaveOpen 关闭当前流时是否保持底层流打开，默认 `false`（关闭底层流）。
     * @throws {TypeError} `stream` 不是 `Stream` 实例时抛出。
     * @throws {RangeError} `bufferSize` 不是正整数时抛出。
     */
    constructor(stream: Stream, bufferSize?: number, leaveOpen?: boolean);
    /**
     * 指示当前流是否支持读取，直接透传底层流的能力；关闭后访问该成员会由释放防护抛出异常。
     */
    get canRead(): boolean;
    /**
     * 指示当前流是否支持定位，直接透传底层流的能力。
     */
    get canSeek(): boolean;
    /**
     * 指示当前流是否支持写入，直接透传底层流的能力。
     */
    get canWrite(): boolean;
    /**
     * 获取流的逻辑总长度：写模式下取底层流长度与“底层当前位置加未提交写字节数”的较大者，
     * 其余模式直接返回底层流长度，从而把尚未刷新的缓冲写入也计入长度。
     */
    get length(): number;
    /**
     * 获取流的逻辑读写位置：读模式下按底层流当前位置减去尚未消费的预读字节数还原，
     * 写模式下为底层流当前位置加上缓冲中的待写字节数，其余模式等于底层流位置。
     */
    get position(): number;
    /**
     * 设置逻辑读写位置；等价于以流开头为基准调用 `seek`，会先刷新或回退缓冲数据并受底层流可查找性约束。
     * @param value 目标绝对位置（字节）。
     */
    set position(value: number);
    /**
     * 同步读取最多 `count` 个字节到目标数组的指定偏移处。
     * 会先提交待写缓冲；命中读缓冲时直接从缓冲复制，请求量不少于缓冲区大小时绕过缓冲直读底层流，
     * 否则从底层流预读到缓冲区后再按需交付。读取数量受底层流实际可用数据限制。
     * @param buffer 接收读出数据的目标字节数组。
     * @param offset 目标数组中的起始写入下标，不能小于 0。
     * @param count 最多读取的字节数，不能小于 0，且不能超出目标数组剩余空间。
     * @returns 实际读取的字节数；到达底层流末尾时返回 0。
     * @throws {EvalError} 底层流不支持读取时抛出。
     * @throws {RangeError} 目标数组区间无效时抛出。
     * @throws {Error} 需要切换写入模式而底层流不可查找、无法回退预读数据时抛出。
     */
    read(buffer: Uint8Array, offset: number, count: number): number;
    /**
     * 将源数组指定区间的字节同步写入当前流位置；小批量数据先累积在缓冲区，达到缓冲区容量时整块写入底层流。
     * 若当前处于读模式，会先尝试回退未读的预读数据；请求量不少于缓冲区大小且写缓冲为空时绕过缓冲直接写入底层流。
     * 写入完成后数据可能仍在缓冲区内，需通过 `flush`、`flushAsync` 或关闭来确保提交。
     * @param buffer 提供写入数据的源字节数组。
     * @param offset 源数组中的起始读取下标，不能小于 0。
     * @param count 要写入的字节数，不能小于 0，且不能超出源数组剩余空间。
     * @throws {EvalError} 底层流不支持写入时抛出。
     * @throws {RangeError} 源数组区间无效时抛出。
     * @throws {Error} 需要丢弃未读预读数据而底层流不可查找时抛出。
     */
    write(buffer: Uint8Array, offset: number, count: number): void;
    /**
     * 异步读取最多 `count` 个字节并返回实际读到的数据副本。
     * 先等待待写缓冲异步提交；读缓冲为空时会异步从底层流读到暂存区或内部缓冲，成功后才交付。
     * 若底层忽略取消，迟到的读取不会修改调用方数组，也不会在关闭后重新设置预读状态。
     * @param buffer 接收读出数据的目标字节数组。
     * @param offset 目标数组中的起始写入下标。
     * @param count 最多读取的字节数。
     * @param signal 可选的取消信号。
     * @returns 以实际读到字节（从 `offset` 开始截取）构成的新 `Uint8Array`；未读到数据时为空数组。
     * @throws {EvalError} 底层流不支持读取时抛出。
     * @throws {RangeError} 参数区间无效时抛出。
     * @throws {Error} 底层异步读取返回错误对象，或需要回退不可查找的底层流时抛出。
     * @throws {unknown} 信号已中止时按中止原因拒绝。
     */
    readAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<Uint8Array>;
    /**
     * 异步写入指定字节数，返回写入数量；小批量数据可能只进入内部缓冲区，需另行调用 `flushAsync` 或 `closeAsync` 才提交到底层流。
     * 写入前会回退未读预读数据并提交已满的写缓冲；请求量不少于缓冲区大小时直接异步透写到底层流，否则走同步缓冲写入路径。
     * 取消信号在入口、回退/刷新后、透写前后生效，已交给底层流的写入不会因取消回滚。
     * @param buffer 提供写入数据的源字节数组。
     * @param offset 源数组中的起始读取下标。
     * @param count 要写入的字节数。
     * @param signal 可选的取消信号。
     * @returns 写入的字节数（即 `count`）；`count` 为 0 时返回 0。
     * @throws {EvalError} 底层流不支持写入时抛出。
     * @throws {RangeError} 源数组区间无效时抛出。
     * @throws {Error} 需要回退不可查找的底层流，或底层写入返回错误对象时抛出。
     * @throws {unknown} 信号已中止时按中止原因拒绝。
     */
    writeAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<number>;
    /**
     * 异步刷新当前流：先等待写缓冲区中的待写数据提交到底层流，再等待底层流的 `flushAsync` 完成。
     * 取消信号在入口、写缓冲提交后检查；当前实现对底层 `flushAsync` 的调用不转发该信号。
     * @param signal 可选的取消信号。
     * @returns 刷新完成时兑现的 Promise。
     * @throws {unknown} 信号已中止或底层刷新失败时拒绝。
     */
    flushAsync(signal?: AbortSignal): Promise<void>;
    /**
     * 将读写位置移动到相对指定基准点偏移 `offset` 的新位置。
     * 定位前会同步提交待写数据并回退未读的预读数据，然后委托给底层流定位并返回结果。
     * @param offset 相对基准点的字节偏移量，可正可负。
     * @param origin 定位基准点（流开头、当前位置或流末尾）。
     * @returns 底层流定位后的新位置。
     * @throws {EvalError} 底层流不支持查找时抛出。
     * @throws {Error} 存在未读预读数据而底层流不可查找时抛出。
     */
    seek(offset: number, origin: SeekOrigin): number;
    /**
     * 设置底层流的长度；调整前会先同步提交待写数据并回退未读的预读数据，以避免缓冲状态与底层长度不一致。
     * @param value 目标流长度（字节），具体合法性校验由底层流完成。
     * @throws {EvalError} 底层流不支持写入时抛出。
     * @throws {Error} 存在未读预读数据而底层流不可查找时抛出。
     */
    setLength(value: number): void;
    /**
     * 同步刷新当前流：把写缓冲区的待写数据写入底层流，再调用底层流的 `flush`。
     */
    flush(): void;
    /**
     * 异步关闭当前流：先标记关闭以防止重复进入，按需回退未读缓冲并等待全部写数据刷新到底层流，
     * 若不保留底层流则等待其异步释放；无论成功或抛错，最终都会清理本流并标记为已释放。
     * 关闭前写入的待写数据会被提交；若刷新失败，异常继续抛出但本流仍被释放。
     * @returns 关闭与清理完成时兑现的 Promise。
     * @throws {Error} 回退缓冲、刷新写入或关闭底层流失败时拒绝。
     */
    closeAsync(): Promise<void>;
    /**
     * 同步释放当前流：标记关闭后，若保留底层流且其可查找则回退未读缓冲，随后提交待写数据并刷新底层流；
     * 若不保留底层流则调用其 `close`（忽略关闭底层流时的异常），最终总是清理内部状态并把实例标记为已释放。
     * 刷新步骤抛出的异常会在清理完成后继续向调用方传播；已释放后调用其他公开成员会触发已释放异常。
     */
    [Symbol.dispose](): void;
}
//# sourceMappingURL=buffered-stream.d.ts.map