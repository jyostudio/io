import Stream from "./stream.js";
import type SeekOrigin from "./seek-origin.js";
/**
 * 消息流的缓冲区、背压、并发等待队列与分段大小配置。所有容量和队列长度均须为正安全整数。
 */
export interface MessageStreamOptions {
    /**
     * 有界内存上限（字节），同时约束接收队列（含等待异步转换的 Blob 预留字节）、
     * 待发送数据快照总量及单次写入大小；默认 4 MiB（4194304）。接收数据超出时流会失败并清空缓冲，
     * 写入超出时拒绝请求。必须为正安全整数。
     */
    maxBufferSize?: number;
    /**
     * 发送背压高水位（字节）：底层发送积压达到该值时暂停直接发送，异步写入转入等待队列；
     * 积压回落到 `lowWaterMark` 或以下时恢复。默认 `min(1 MiB, maxBufferSize)`。
     * 必须为 `0` 到 `maxBufferSize` 的安全整数；设为 0 会关闭基于高低水位的暂停，
     * 此时 `lowWaterMark` 必须也为 0，发送仅继续受 `maxBufferSize` 约束。
     */
    highWaterMark?: number;
    /**
     * 发送背压恢复低水位（字节）：底层发送积压不高于此值时解除暂停。默认 `floor(highWaterMark / 4)`。
     * 高水位为正时必须满足 `0 ≤ lowWaterMark < highWaterMark`；当 `highWaterMark` 为 0 时只能为 0。
     * 必须为非负安全整数。
     */
    lowWaterMark?: number;
    /**
     * 允许同时挂起的异步读取请求数量上限，默认 16。当接收缓冲区暂无数据或仍在转换 Blob 时，
     * 额外的 `readAsync` 会等待；达到该上限后再提交会以队列已满错误拒绝。必须为正安全整数。
     */
    maxPendingReads?: number;
    /**
     * 允许同时排队的异步写入请求数量上限，默认 16。因背压或容量暂不能发送的 `writeAsync`
     * 会占用一个名额；达到上限后再提交会以队列已满错误拒绝。必须为正安全整数。
     */
    maxPendingWrites?: number;
    /**
     * 接收字节队列单个分段的目标大小（字节），默认 16384（16 KiB）。实际值取
     * `min(segmentSize, maxBufferSize)`，仅影响按需分配粒度，不改变总容量上限。必须为正安全整数。
     */
    segmentSize?: number;
}
/**
 * 支持主动推送端点的有界消息流抽象基类。子类提供可写状态、底层发送积压、发送与断开钩子。
 * 入站数据受 `maxBufferSize` 约束，按顺序缓存（`Blob` 逐个异步转换但保持顺序）；出站写入
 * 复制独立快照，在底层发送积压达到高水位或队列容量不足时反压，异步写入排队等待并由
 * `drain()` 推进。对端正常 EOF 只结束写入并保留已接收数据供排空；流故障会清空缓冲并传播
 * 错误；本地主动释放（`[Symbol.dispose]`/`close`）会立即丢弃缓冲并通知断开。
 */
export default abstract class MessageStream extends Stream {
    #private;
    private readonly polling;
    /**
     * 初始化消息流的容量、背压、等待队列与超时配置。先校验 `maxBufferSize`，再确定高低水位：
     * 高水位默认为 `min(1 MiB, maxBufferSize)`，低水位默认为 `floor(highWaterMark / 4)`。
     * 高水位允许为 0 以关闭基于水位的暂停，但此时低水位必须为 0；一般情形要求
     * `0 ≤ lowWaterMark < highWaterMark ≤ maxBufferSize`。
     * @param options 有界缓冲、背压、待处理队列、分段大小及默认队列长度配置。
     * @param polling 是否启用定时轮询推进写入：为 `true` 时，只要仍有待写请求就每 10 毫秒调用一次 `drain()`，供不会主动通知排空的子类使用；默认 `false`。
     * @throws {RangeError} 任一容量非正安全整数，或高低水位不满足约束时抛出。
     */
    protected constructor(options?: MessageStreamOptions, polling?: boolean);
    /**
     * 由子类判断底层传输当前是否可写入；不含本地是否已结束或释放，这两项由基类另行检查。
     * @returns 底层即可接受新发送时为 `true`，否则为 `false`。
     */
    protected abstract writable(): boolean;
    /**
     * 由子类报告底层已提交但尚未确认送达或排空的字节数，用于发送背压判断和 `bufferedWriteBytes` 统计。
     * @returns 底层当前发送积压（字节），没有积压时返回 0。
     */
    protected abstract backlog(): number;
    /**
     * 由子类把一份独立复制的字节快照交给底层传输。基类仅在数据非空时调用；调用抛错时该块不计入已发送字节。
     * @param data 已复制且长度大于 0 的待发送字节块，子类可保留或转移其所有权。
     */
    protected abstract send(data: Uint8Array): void;
    /**
     * 由子类在流结束、失败或本地释放时断开底层连接。失败场景可能需要发送错误码或丢弃远端状态；
     * 正常场景应尽力优雅关闭。
     * @param failed 为 `true` 表示由故障或异常触发，为 `false` 表示正常结束或本地主动释放。
     */
    protected abstract disconnect(failed: boolean): void;
    /**
     * 应用层从接收缓冲读取数据后的可选子类钩子，用于向对端回报已消费窗口或 ACK。默认空实现；
     * 仅在本次确实读到字节且流尚未结束时由基类调用。
     * @param _bytes 本次被应用层消费的字节数。
     */
    protected consumed(_bytes: number): void;
    /**
     * 为消息端点注册事件监听并登记解绑回调。优先使用 DOM 风格 `addEventListener`/`removeEventListener`；
     * 否则使用 Node 风格 `on` 与 `off`/`removeListener`。解绑回调将在 `end()` 时统一调用。
     * @param target 支持 DOM 或 Node 事件接口的目标对象。
     * @param type 要监听的事件名称。
     * @param handler 事件触发时调用的处理函数；参数为端点事件对象或消息载荷。
     * @returns 无返回值。
     */
    protected listen(target: any, type: string, handler: (/** 端点提供的事件对象或消息载荷。 */ event: any) => void): void;
    /**
     * 指示消息流是否已经结束（收到对端 EOF、发生失败或本地释放）。
     * @returns 已结束时为 `true`，否则为 `false`。
     */
    protected get ended(): boolean;
    /**
     * 确认当前实例尚未被本地释放；已释放时抛出错误，阻止继续调用方法。
     * @throws {Error} 本地已调用 `[Symbol.dispose]` 时抛出“流已释放。”。
     */
    protected checkOpen(): void;
    /**
     * 指示当前是否还可读取。流结束后若缓冲中仍有可读或待转换字节，则仍返回 `true` 以允许排空；
     * 本地释放后或失败清空缓冲并结束后返回 `false`。
     * @returns 未结束时为 `true`；已结束时仅在 `bufferedBytes > 0` 时为 `true`。
     * @throws {Error} 本地已释放时抛出。
     */
    get canRead(): boolean;
    /**
     * 指示当前是否可写入：本地未释放、流未结束且底层传输当前可写。
     * @returns 可写入时为 `true`，否则为 `false`。
     * @throws {Error} 本地已释放时抛出。
     */
    get canWrite(): boolean;
    /**
     * 指示消息流是否支持定位；消息流是顺序字节流，始终不支持定位。
     * @returns 恒为 `false`。
     */
    get canSeek(): boolean;
    /**
     * 指示消息流支持读写等待超时配置。
     * @returns 恒为 `true`。
     */
    get canTimeout(): boolean;
    /**
     * 获取异步读取等待超时（毫秒）；-1 表示不设置超时。
     * @returns 当前读取超时毫秒数。
     */
    get readTimeout(): number;
    /**
     * 设置异步读取等待超时（毫秒），仅影响之后提交的等待读取。
     * @param n 超时毫秒数：-1 表示不设超时，或 0 到 2147483647 之间的整数。
     * @throws {RangeError} `n` 不是整数或超出允许范围时抛出。
     */
    set readTimeout(n: number);
    /**
     * 获取异步写入等待超时（毫秒）；-1 表示不设置超时。
     * @returns 当前写入超时毫秒数。
     */
    get writeTimeout(): number;
    /**
     * 设置异步写入等待超时（毫秒），仅影响之后需要排队的写入请求。
     * @param n 超时毫秒数：-1 表示不设超时，或 0 到 2147483647 之间的整数。
     * @throws {RangeError} `n` 不是整数或超出允许范围时抛出。
     */
    set writeTimeout(n: number);
    /**
     * 已由应用层读取消费的累计字节数。
     * @returns 累计读取字节数。
     */
    get bytesRead(): number;
    /**
     * 已成功交给底层发送的累计字节数，不代表对端一定已收到或处理。
     * @returns 累计提交发送字节数。
     */
    get bytesWritten(): number;
    /**
     * 当前接收侧占用的字节数：可立即读取的队列字节加上等待异步转换的 Blob/字节预留。
     * @returns 接收缓冲及待转换预留的总字节数。
     */
    get bufferedBytes(): number;
    /**
     * 当前发送侧积压字节数：本地已复制等待发送的字节数与底层尚未排空的发送积压之和；
     * 流已结束后不再计入底层积压。
     * @returns 待发送快照与（未结束时的）底层积压字节总数。
     */
    get bufferedWriteBytes(): number;
    /**
     * 当前在读取等待队列中挂起的异步读取请求数量。
     * @returns 正在等待数据或 Blob 转换的读取请求数。
     */
    get pendingReads(): number;
    /**
     * 当前在写入等待队列中等待背压缓解或容量的异步写入请求数量。
     * @returns 待执行的异步写入请求数。
     */
    get pendingWrites(): number;
    /**
     * 消息流没有可预先确定的总长度，访问时抛出错误。
     * @throws {EvalError} 访问此属性时始终抛出“消息流不支持长度。”。
     */
    get length(): number;
    /**
     * 消息流是顺序字节流，不支持查询读写位置，访问时抛出错误。
     * @throws {EvalError} 访问此属性时始终抛出“消息流不支持定位。”。
     */
    get position(): number;
    /**
     * 消息流不支持设置读写位置，赋值时抛出错误。
     * @param _value 调用方尝试设置的位置（不会被使用）。
     * @throws {EvalError} 设置此属性时始终抛出“消息流不支持定位。”。
     */
    set position(_value: number);
    /**
     * 消息流不支持随机定位，调用时抛出错误。
     * @param _offset 调用方指定的字节偏移量（不会被使用）。
     * @param _origin 调用方指定的定位参考点（不会被使用）。
     * @throws {EvalError} 调用此方法时始终抛出“消息流不支持定位。”。
     */
    seek(_offset: number, _origin: SeekOrigin): never;
    /**
     * 消息流不支持修改长度，调用时抛出错误。
     * @param _size 调用方请求的新长度（不会被使用）。
     * @throws {EvalError} 调用此方法时始终抛出“消息流不支持修改长度。”。
     */
    setLength(_size: number): never;
    /**
     * 刷新消息流。消息流本身没有额外的可刷新缓存：数据要么立即发送，要么已在异步写入队列中，
     * 因此这里只检查实例未释放，不会强制清空待发送队列或等待底层发送完成。
     * @throws {Error} 本地已释放时抛出。
     */
    flush(): void;
    /**
     * 子类在收到端点数据时调用的入站入口。支持字符串（UTF-8 编码）、`ArrayBuffer`、
     * `ArrayBufferView` 与 `Blob`；空数据或其他类型被忽略。总占用不得超过 `maxBufferSize`：
     * 若没有待转换项，字节块入队后立即唤醒等待读取者；若已有待转换 Blob 或本次为 Blob，
     * 则复制/保留到有序的延迟队列，按消息顺序逐个异步转换，并受 4096 项对象数量上限约束。
     * 任何超限或转换错误都会通过 `fail` 使流失败、清空缓冲并通知等待者。
     * @param data 端点收到的原始数据载荷。
     */
    protected receive(data: unknown): void;
    /**
     * 同步读取当前已缓冲的字节，不等待、不拉取底层数据。若流尚有错误则抛出；最多复制
     * `count` 字节并返回实际读取数，缓冲区不足时立即返回 0。
     * @param buffer 接收数据的字节数组。
     * @param offset 写入 `buffer` 的起始字节偏移量。
     * @param count 本次最多读取的字节数。
     * @returns 实际读取的字节数，范围为 0 到 `count`。
     * @throws {Error} 本地已释放、参数非法或流已记录失败时抛出。
     */
    read(buffer: Uint8Array, offset: number, count: number): number;
    /** 避免基类的 canRead 检查掩盖队列溢出等原始错误。 */
    readByte(): number;
    /**
     * 异步读取数据并返回所读字节的副本。`count` 为 0 时立即返回空数组；否则把请求提交到
     * FIFO 读取等待队列，立即尝试读取一次，若暂时无数据且流尚未结束或仍有待转换预留，
     * 则保持挂起，直到新数据入队、到达 EOF、超时（由 `readTimeout` 控制）、取消或流关闭。
     * 成功时返回当前可用的 0 到 `count` 字节（不等待填满），EOF 时返回空数组；取消等待
     * 不会撤销已经进行的底层传输。队列已满、超时或失败时拒绝。
     * @param buffer 接收数据的字节数组。
     * @param offset 写入 `buffer` 的起始字节偏移量。
     * @param count 本次最多读取的字节数。
     * @param signal 可选的取消信号；中止时以信号原因或取消错误拒绝。
     * @returns 解析为读取数据副本的 Promise；EOF 时为长度 0 的数组。
     * @throws {Error} 本地已释放、参数非法、队列已满、超时、取消或流失败时拒绝。
     */
    readAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<Uint8Array>;
    /**
     * 同步写入并立即发送。仅在没有待处理的异步写入请求且 `#ready(count)` 为真时可用：
     * 提供独立的字节快照交给底层，不排队、不等待背压缓解、不可取消；否则抛出错误提示改用
     * `writeAsync()`。`write()` 不会修改调用方未消费的原始数据。
     * @param buffer 提供待写入数据的字节数组。
     * @param offset 从 `buffer` 开始读取数据的起始字节偏移量。
     * @param count 要写入的字节数。
     * @throws {EvalError} 存在待写请求、背压暂停/容量不足、通道不可写或已结束时抛出。
     * @throws {RangeError} 区间非法或单次写入超过 `maxBufferSize` 时抛出。
     * @throws {Error} 流已释放、已有失败或底层 `send()` 抛错时抛出。
     */
    write(buffer: Uint8Array, offset: number, count: number): void;
    /**
     * 异步写入字节并返回写入数量。先检查释放状态、参数范围与取消状态，`count` 为 0 时直接
     * 返回 0。若没有待写请求且当前允许立即发送，则同步复制并发送后直接兑现 `count`（此路径
     * 无法被随后的取消撤销）；否则先检查待写快照总量是否超过 `maxBufferSize`，再复制独立
     * 字节快照提交 FIFO 写入队列，等待背压缓解或容量可用。排队期间可被取消/超时移除且不发送；
     * 底层发送抛错或流关闭会使请求拒绝。
     * @param buffer 提供待写入数据的字节数组。
     * @param offset 从 `buffer` 开始读取数据的起始字节偏移量。
     * @param count 要写入的字节数。
     * @param signal 可选的取消信号；排队等待前或等待期间中止时使写入以取消错误拒绝。
     * @returns 解析为实际交给底层发送的字节数（即 `count`）的 Promise。
     * @throws {Error} 本地已释放、参数/取消非法、等待队列已满、待写字节超限、底层发送失败或流结束时拒绝。
     */
    writeAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<number>;
    /**
     * 通知写入等待队列资源可能已可用，立即泵送并重试队首待写请求。子类应在底层积压减少
     * 或写能力恢复后调用；基类轮询模式也会定时调用。受保护方法，无返回值。
     */
    protected drain(): void;
    /**
     * 使流进入不可恢复的失败状态。重复调用或在本地已释放后调用会被忽略；首次调用保存错误
     * （非 `Error` 值转为字符串后包装），清空接收与延迟转换缓冲，结束流并解除端点监听，
     * 唤醒等待者使其看到该错误，最后以 `failed = true` 断开底层连接。
     * @param error 导致失败的原始原因；可为任意值。
     */
    protected fail(error: unknown): void;
    /**
     * 进入结束状态并清理端点资源。对端正常 EOF 时不会清空已接收缓冲，因此剩余数据仍可排空；
     * 该操作会执行并清空全部事件解绑回调（单个解绑抛错不会阻止其余清理）、停止轮询，
     * 并泵送读取和写入等待队列：等待中的读取在缓冲耗尽后得到 EOF，未发送的写入因通道
     * 不再可写而被拒绝。结束后 `receive` 会忽略新入站数据。
     */
    protected end(): void;
    /**
     * 本地主动释放消息流。重复调用直接返回；首次调用会标记已释放、立即清空接收与延迟转换
     * 缓冲（与对端正常 EOF 可排空不同）、结束并清理等待者与事件监听，最后以 `failed = false`
     * 通知子类断开底层连接。待发送快照的配额随任务出队同步归还。
     */
    [Symbol.dispose](): void;
}
//# sourceMappingURL=message-stream.d.ts.map