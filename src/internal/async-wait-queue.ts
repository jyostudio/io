/**
 * 检查取消信号；若信号已中止，则按中止原因抛出异常。
 * 优先抛出 `signal.reason`，当调用方未提供具体原因时抛出 `AbortError` 类型的 `DOMException`。
 * 可在异步操作开始前、等待结束后等检查点重复调用，以实现协作式取消。
 * @param signal 用于取消操作的中止信号；未提供或尚未中止时直接返回。
 * @throws {unknown} 信号已中止时抛出 `signal.reason` 或默认的 `AbortError`。
 */
export function checkAbort(signal?: AbortSignal): void {
    if (signal?.aborted)
        throw signal.reason ?? new DOMException("操作已取消。", "AbortError");
}

/**
 * 等待一个 Promise，同时允许取消信号提前拒绝；底层 Promise 仍会被监听，避免产生未处理拒绝。
 * 取消等待不会停止底层读写。若还要中止读写，调用方须将同一信号传递给底层操作。
 * @typeParam T 底层操作成功时返回的值类型。
 * @param promise 需要等待的底层 Promise。
 * @param signal 用于提前取消等待的信号。
 * @returns 与原 Promise 相同结果或按取消原因拒绝的 Promise。
 */
export function waitWithSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
    return new Promise<T>(
        /**
         * 同时监听底层操作和中止信号，以先到达的结果结束等待。
         * @param resolve 将底层操作的结果交给等待者。
         * @param reject 将底层错误或取消原因交给等待者。
         */
        (resolve, reject) => {
            /** 移除中止监听器并按信号提供的原因取消等待。 */
            const abort = () => {
                signal.removeEventListener("abort", abort);
                reject(signal.reason ?? new DOMException("操作已取消。", "AbortError"));
            };
            promise.then(
                /**
                 * 操作成功后解除中止监听并传递结果。
                 * @param value 底层操作的返回值。
                 */
                value => {
                    signal.removeEventListener("abort", abort);
                    resolve(value);
                },
                /**
                 * 即使等待已取消，也接收底层操作稍后报告的错误。
                 * @param error 底层操作失败的原因。
                 */
                error => {
                    signal.removeEventListener("abort", abort);
                    reject(error);
                }
            );
            if (signal.aborted) abort();
            else signal.addEventListener("abort", abort, {
                /** 触发一次后自动移除监听器。 */
                once: true
            });
        }
    );
}
/**
 * 等待队列中单个待执行任务的状态与回调集合。
 * `run` 在队列泵送时尝试推进任务，`fail` 负责以错误结束任务并触发队列继续泵送。
 */
interface Job {
    /**
     * 尝试完成一次该任务；返回 `true` 表示任务已结束（成功或失败），返回 `false` 表示条件未就绪，
     * 泵送应停在当前任务处，待后续再次触发泵送时从该任务继续。
     * @returns 任务是否已结束或失败，不再需要停留在队列头部等待。
     */
    run(): boolean;
    /**
     * 以指定错误结束任务：清理队列登记、定时器与中止监听器，拒绝对应的 Promise，并继续泵送后续任务。
     * @param error 导致任务失败的原因，例如取消原因、超时错误或执行时捕到的异常。
     */
    fail(error: unknown): void;
}
/**
 * 先进先出的异步等待队列，限制同时等待的任务数。
 * 队列按提交顺序逐个调用任务的 `tryRun` 探测函数，只有队首任务返回非 `undefined` 结果才视为完成并继续推进下一个；
 * 返回 `undefined` 表示资源尚未就绪，泵送立即停止（不越过队首任务），避免无序完成。
 * 取消、超时、正常完成和执行失败时都会移除任务、定时器和中止监听器。
 * 泵送过程有重入保护：任务完成时同步触发的再次 `pump` 会被忽略，避免在同一调用栈内递归推进。
 * 全部状态位于当前事件循环线程中，不提供跨线程同步。
 */
export class WaitQueue {
    /**
     * 按提交顺序保存仍在等待的任务集合；任务完成或失败后会立即移除。
     */
    #jobs = new Set<Job>();
    /**
     * 是否正在执行泵送循环；用于阻止任务完成回调中同步重入 `pump`。
     */
    #pumping = false;
    /**
     * 创建一个有最大等待任务数限制的等待队列。
     * @param limit 允许同时处于等待状态的任务数量上限；达到上限后新提交会以 `RangeError` 拒绝。
     */
    constructor(private readonly limit: number) { }
    /**
     * 获取当前仍在队列中等待的任务数量（不含已经完成或失败的任务）。
     * @returns 等待中的任务数。
     */
    get size(): number { return this.#jobs.size; }
    /**
     * 指示队列是否已达到并发等待上限；调用方可在复制大块数据前检查该值。
     * @returns 队列中等待任务数量大于等于上限时为 `true`，否则为 `false`。
     */
    get full(): boolean { return this.size >= this.limit; }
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
    submit<T>(
        tryRun: () => T | undefined,
        timeout: number,
        operation: string,
        signal?: AbortSignal,
        onRemove?: () => void
    ): Promise<T> {
        return new Promise(
            /**
             * 登记任务并立即尝试执行，仅为仍需等待的任务设置取消与超时处理。
             * @param resolve 在任务就绪时传递探测结果。
             * @param reject 在任务失败、超时或取消时传递原因。
             */
            (resolve, reject) => {
                checkAbort(signal);
                if (this.size >= this.limit)
                    throw new RangeError(`${operation}等待队列已满。`);
                let timer: ReturnType<typeof setTimeout> | undefined;
                /**
                 * 响应中止信号的取消回调：以信号提供的原因或默认 `AbortError` 让任务失败。
                 */
                const cancel = () => job.fail(signal?.reason ?? new DOMException("操作已取消。", "AbortError"));
                /**
                 * 清理任务在队列、超时定时器和中止信号上的全部登记；重复调用也是幂等的。
                 */
                const cleanup = () => {
                    if (!this.#jobs.delete(job)) return;
                    if (timer !== undefined)
                        clearTimeout(timer);
                    signal?.removeEventListener("abort", cancel);
                    onRemove?.();
                };
                const job: Job = {
                    /**
                     * 检查中止信号并尝试执行任务；发生异常时按失败处理。
                     * @returns 任务已结束时为 `true`，仍需留在队首等待时为 `false`。
                     */
                    run: () => {
                        try {
                            checkAbort(signal);
                            const value = tryRun();
                            if (value === undefined)
                                return false;
                            cleanup();
                            resolve(value);
                        }
                        catch (error) {
                            job.fail(error);
                        }
                        return true;
                    },
                    /**
                     * 清理失败任务并尝试推进后续任务。
                     * @param error 传递给等待者的失败原因。
                     */
                    fail: error => { cleanup(); reject(error); this.pump(); }
                };
                this.#jobs.add(job);
                this.pump();
                if (!this.#jobs.has(job))
                    return;
                if (signal?.aborted) { cancel(); return; }
                signal?.addEventListener("abort", cancel, {
                    /** 触发一次后自动移除监听器。 */
                    once: true
                });
                if (timeout >= 0)
                    timer = setTimeout(
                        /** 以操作名称标识超时的任务，并将其移出队列。 */
                        () => job.fail(new Error(`${operation}操作超时。`)), timeout);
            }
        );
    }
    /**
     * 按提交顺序依次尝试推进等待队列中的任务。
     * 若已有泵送正在进行则直接返回，保证不会重入；遍历中遇到首个返回 `false`（尚未就绪）的任务即停止，
     * 已成功或失败的任务会在自身回调中从集合移除。泵送结束或异常时都会复位内部标记。
     */
    pump(): void {
        if (this.#pumping)
            return;
        this.#pumping = true;
        try {
            for (const job of this.#jobs)
                if (!job.run())
                    break;
        }
        finally {
            this.#pumping = false;
        }
    }
}
