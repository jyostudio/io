/**
 * 检查取消信号；若信号已中止，则按中止原因抛出异常。
 * 优先抛出 `signal.reason`，当调用方未提供具体原因时抛出 `AbortError` 类型的 `DOMException`。
 * 可在异步操作开始前、等待结束后等检查点重复调用，以实现协作式取消。
 * @param signal 用于取消操作的中止信号；未提供或尚未中止时直接返回。
 * @throws {unknown} 信号已中止时抛出 `signal.reason` 或默认的 `AbortError`。
 */
export declare function checkAbort(signal?: AbortSignal): void;
/**
 * 等待一个 Promise，同时允许取消信号提前拒绝；底层 Promise 仍会被监听，避免产生未处理拒绝。
 * 取消等待不会停止底层读写。若还要中止读写，调用方须将同一信号传递给底层操作。
 * @typeParam T 底层操作成功时返回的值类型。
 * @param promise 需要等待的底层 Promise。
 * @param signal 用于提前取消等待的信号。
 * @returns 与原 Promise 相同结果或按取消原因拒绝的 Promise。
 */
export declare function waitWithSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T>;
/**
 * 先进先出的异步等待队列，限制同时等待的任务数。
 * 队列按提交顺序逐个调用任务的 `tryRun` 探测函数，只有队首任务返回非 `undefined` 结果才视为完成并继续推进下一个；
 * 返回 `undefined` 表示资源尚未就绪，泵送立即停止（不越过队首任务），避免无序完成。
 * 取消、超时、正常完成和执行失败时都会移除任务、定时器和中止监听器。
 * 泵送过程有重入保护：任务完成时同步触发的再次 `pump` 会被忽略，避免在同一调用栈内递归推进。
 * 全部状态位于当前事件循环线程中，不提供跨线程同步。
 */
export declare class WaitQueue {
    #private;
    private readonly limit;
    /**
     * 创建一个有最大等待任务数限制的等待队列。
     * @param limit 允许同时处于等待状态的任务数量上限；达到上限后新提交会以 `RangeError` 拒绝。
     */
    constructor(limit: number);
    /**
     * 获取当前仍在队列中等待的任务数量（不含已经完成或失败的任务）。
     * @returns 等待中的任务数。
     */
    get size(): number;
    /**
     * 指示队列是否已达到并发等待上限；调用方可在复制大块数据前检查该值。
     * @returns 队列中等待任务数量大于等于上限时为 `true`，否则为 `false`。
     */
    get full(): boolean;
    /**
     * 提交一个任务并返回其结果 Promise。
     * 提交时先检查取消信号与队列容量；容量已满会在 Promise 执行器内抛出 `RangeError`，从而使返回的 Promise 被拒绝。
     * 登记后立即同步泵送一次：若队首任务在本次调用内就绪并成功，则不会注册中止监听器或超时定时器。
     * 若任务仍在等待：监听 `signal` 的 `abort` 事件（仅触发一次），并在 `timeout >= 0` 时启动毫秒级超时定时器。
     * 超时从任务完成本次同步泵送检查后开始计时。任一失败路径都会清理全部登记并拒绝 Promise，随后继续推进队列。
     * @typeParam T 任务就绪时返回的结果类型，不包括表示继续等待的 `undefined`。
     * @param tryRun 探测任务是否就绪的函数；返回 `undefined` 表示尚未就绪，返回其他值（包括 `null`）表示成功结果。
     * @param timeout 等待超时毫秒数；传入负数表示不设置超时。
     * @param operation 操作名称，用于拼接队列已满与操作超时的错误消息。
     * @param signal 可选的中止信号；中止时以 `signal.reason` 或默认 `AbortError` 拒绝任务。
     * @param onRemove 任务完成、失败或取消后调用的可选清理回调。
     * @returns 任务成功时以其 `tryRun` 返回值兑现的 Promise。
     */
    submit<T>(tryRun: () => T | undefined, timeout: number, operation: string, signal?: AbortSignal, onRemove?: () => void): Promise<T>;
    /**
     * 按提交顺序依次尝试推进等待队列中的任务。
     * 若已有泵送正在进行则直接返回，保证不会重入；遍历中遇到首个返回 `false`（尚未就绪）的任务即停止，
     * 已成功或失败的任务会在自身回调中从集合移除。泵送结束或异常时都会复位内部标记。
     */
    pump(): void;
}
//# sourceMappingURL=async-wait-queue.d.ts.map