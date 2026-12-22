import { setDisposeStatus } from "../internal/utils.js";
import { checkAbort, waitWithSignal } from "../internal/async-wait-queue.js";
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
    /**
     * 被包装的底层流；释放后替换为 `Stream.null`，以解除对原流的引用。
     */
    #stream: Stream;
    /**
     * 读写共用的定长字节缓冲区，容量由构造参数决定且不会扩展；释放后替换为空数组。
     */
    #buffer: Uint8Array;
    /**
     * 读模式下 `#buffer` 中下一个尚未交付给调用方的字节下标。
     */
    #readPos: number = 0;
    /**
     * 读模式下 `#buffer` 中当前有效预读数据的字节数。
     */
    #readLen: number = 0;
    /**
     * 写模式下 `#buffer` 中已累积但尚未写入底层流的字节数。
     */
    #writePos: number = 0;
    /**
     * 当前是否持有从底层流预读的数据；与 `#isWriting` 互斥，切换前会清理对应缓冲。
     */
    #isReading: boolean = false;
    /**
     * 当前是否处于写入缓冲模式，即缓冲区中可能有尚未提交的写入数据。
     */
    #isWriting: boolean = false;
    /**
     * 关闭或释放时是否保留底层流打开；为 `false` 时由当前流负责关闭底层流。
     */
    #leaveOpen: boolean;
    /**
     * 当前流是否已经进入关闭流程或已完成释放；用于避免重复执行关闭时的刷新与清理路径。
     */
    #closed: boolean = false;
    /** 独立于底层流的生命周期，关闭本包装器时撤回挂起的读取。 */
    #stopReading = new AbortController();
    /**
     * 创建包装指定底层流的缓冲流，并一次性分配固定大小的内部缓冲区。
     * @param stream 要缓冲的底层流，必须是 `Stream` 实例。
     * @param bufferSize 内部缓冲区的固定字节大小，必须是大于 0 的整数，默认 4096。
     * @param leaveOpen 关闭当前流时是否保持底层流打开，默认 `false`（关闭底层流）。
     * @throws {TypeError} `stream` 不是 `Stream` 实例时抛出。
     * @throws {RangeError} `bufferSize` 不是正整数时抛出。
     */
    public constructor(stream: Stream, bufferSize: number = 4096, leaveOpen: boolean = false) {
        super();
        if (!(stream instanceof Stream)) {
            throw new TypeError("“stream”必须是 Stream 实例。");
        }
        if (!Number.isInteger(bufferSize) || bufferSize <= 0) {
            throw new RangeError("“bufferSize”必须是大于 0 的整数。");
        }
        this.#stream = stream;
        this.#buffer = new Uint8Array(bufferSize);
        this.#leaveOpen = !!leaveOpen;
    }
    /**
     * 指示当前流是否支持读取，直接透传底层流的能力；关闭后访问该成员会由释放防护抛出异常。
     */
    public override get canRead(): boolean {
        return this.#stream.canRead;
    }
    /**
     * 指示当前流是否支持定位，直接透传底层流的能力。
     */
    public override get canSeek(): boolean {
        return this.#stream.canSeek;
    }
    /**
     * 指示当前流是否支持写入，直接透传底层流的能力。
     */
    public override get canWrite(): boolean {
        return this.#stream.canWrite;
    }
    /**
     * 获取流的逻辑总长度：写模式下取底层流长度与“底层当前位置加未提交写字节数”的较大者，
     * 其余模式直接返回底层流长度，从而把尚未刷新的缓冲写入也计入长度。
     */
    public override get length(): number {
        if (this.#isWriting) {
            return Math.max(this.#stream.length, this.#stream.position + this.#writePos);
        }
        return this.#stream.length;
    }
    /**
     * 获取流的逻辑读写位置：读模式下按底层流当前位置减去尚未消费的预读字节数还原，
     * 写模式下为底层流当前位置加上缓冲中的待写字节数，其余模式等于底层流位置。
     */
    public override get position(): number {
        if (this.#isReading) {
            return this.#stream.position - (this.#readLen - this.#readPos);
        }
        if (this.#isWriting) {
            return this.#stream.position + this.#writePos;
        }
        return this.#stream.position;
    }
    /**
     * 设置逻辑读写位置；等价于以流开头为基准调用 `seek`，会先刷新或回退缓冲数据并受底层流可查找性约束。
     * @param value 目标绝对位置（字节）。
     */
    public override set position(value: number) {
        this.seek(value, SeekOrigin.begin);
    }
    /**
     * 同步把写缓冲区中已累积的数据写入底层流，并清除写模式标记与计数；没有待写数据时也会复位写状态。
     * 仅由同步写入、定位、长度调整、刷新和关闭路径调用。
     */
    #flushWrite(): void {
        if (this.#isWriting && this.#writePos > 0) {
            this.#stream.write(this.#buffer, 0, this.#writePos);
        }
        this.#writePos = 0;
        this.#isWriting = false;
    }
    /**
     * 丢弃读缓冲区中尚未交付的预读数据，并把底层流位置回退相应字节数，使缓冲流与底层流位置重新对齐。
     * 若存在未读数据且底层流不支持查找，则抛出错误以表明无法无损丢弃预读内容。
     * @throws {Error} 存在未读缓冲数据而底层流不支持查找时抛出。
     */
    #discardRead(): void {
        if (!this.#isReading)
            return;
        const unread = this.#readLen - this.#readPos;
        if (unread > 0) {
            if (!this.#stream.canSeek) {
                throw new Error("底层流不支持查找，无法回退已缓冲的读取数据。");
            }
            this.#stream.position = this.#stream.position - unread;
        }
        this.#readPos = 0;
        this.#readLen = 0;
        this.#isReading = false;
    }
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
    public override read(buffer: Uint8Array, offset: number, count: number): number {
        if (!this.canRead) {
            throw new EvalError("当前流不支持读取。");
        }
        if (offset < 0 || count < 0 || buffer.length - offset < count) {
            throw new RangeError("“offset”和“count”超出范围。");
        }
        if (count === 0)
            return 0;
        this.#flushWrite();
        if (this.#isReading && this.#readPos < this.#readLen) {
            const n = Math.min(count, this.#readLen - this.#readPos);
            buffer.set(this.#buffer.subarray(this.#readPos, this.#readPos + n), offset);
            this.#readPos += n;
            if (this.#readPos === this.#readLen) {
                this.#readPos = 0;
                this.#readLen = 0;
                this.#isReading = false;
            }
            return n;
        }
        if (this.#isReading) {
            this.#readPos = 0;
            this.#readLen = 0;
            this.#isReading = false;
        }
        if (count >= this.#buffer.length) {
            return this.#stream.read(buffer, offset, count);
        }
        const read = this.#stream.read(this.#buffer, 0, this.#buffer.length);
        if (read <= 0)
            return read;
        this.#readPos = 0;
        this.#readLen = read;
        this.#isReading = true;
        const n = Math.min(count, read);
        buffer.set(this.#buffer.subarray(0, n), offset);
        this.#readPos = n;
        if (this.#readPos === this.#readLen) {
            this.#readPos = 0;
            this.#readLen = 0;
            this.#isReading = false;
        }
        return n;
    }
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
    public override write(buffer: Uint8Array, offset: number, count: number): void {
        if (!this.canWrite) {
            throw new EvalError("当前流不支持写入。");
        }
        if (offset < 0 || count < 0 || buffer.length - offset < count) {
            throw new RangeError("“offset”和“count”超出范围。");
        }
        if (count === 0)
            return;
        if (this.#isReading) {
            this.#discardRead();
        }
        if (!this.#isWriting) {
            this.#isWriting = true;
            this.#writePos = 0;
        }
        if (count >= this.#buffer.length && this.#writePos === 0) {
            this.#stream.write(buffer, offset, count);
            return;
        }
        let remaining = count;
        let sourceOffset = offset;
        while (remaining > 0) {
            if (this.#writePos === this.#buffer.length) {
                this.#flushWrite();
                this.#isWriting = true;
                this.#writePos = 0;
            }
            const n = Math.min(remaining, this.#buffer.length - this.#writePos);
            this.#buffer.set(buffer.subarray(sourceOffset, sourceOffset + n), this.#writePos);
            this.#writePos += n;
            sourceOffset += n;
            remaining -= n;
        }
    }
    /**
     * 通过底层流的异步写入接口提交一段数据；未提供取消信号时不向底层写入传递信号。
     * 若底层流以 `Error` 对象作为结果显示失败，则抛出该错误。
     * @param buffer 要写入底层流的数据源字节数组。
     * @param offset 源数组中的起始读取下标。
     * @param count 要写入的字节数。
     * @param signal 可选的取消信号，在写入前与支持取消的底层异步写入中生效。
     * @throws {unknown} 信号已中止或底层异步写入失败时抛出。
     */
    async #writeThrough(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<void> {
        checkAbort(signal);
        const result = await (signal ? this.#stream.writeAsync(buffer, offset, count, signal) : this.#stream.writeAsync(buffer, offset, count));
        if (result instanceof Error)
            throw result;
    }
    /**
     * 异步提交写缓冲区中的待写数据：有待写字节时经 `#writeThrough` 等待底层流完成写入，随后清空写计数与模式标记。
     * 若写入过程中被取消或失败，不会执行清零语句，调用方可依据状态判断数据是否仍待处理。
     * @param signal 可选的取消信号，用于在提交前及底层异步写入过程中取消操作。
     * @throws {unknown} 信号已中止或底层异步写入失败时抛出。
     */
    async #flushWriteAsync(signal?: AbortSignal): Promise<void> {
        if (this.#writePos > 0)
            await this.#writeThrough(this.#buffer, 0, this.#writePos, signal);
        this.#writePos = 0;
        this.#isWriting = false;
    }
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
    public override async readAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<Uint8Array> {
        const active = signal ? AbortSignal.any([signal, this.#stopReading.signal]) : this.#stopReading.signal;
        checkAbort(active);
        if (!this.canRead)
            throw new EvalError("当前流不支持读取。");
        if (offset < 0 || count < 0 || buffer.length - offset < count)
            throw new RangeError("“offset”和“count”超出范围。");
        if (!count)
            return new Uint8Array(0);
        if (this.#isWriting)
            await this.#flushWriteAsync(active);
        checkAbort(active);
        if (!this.#isReading) {
            const direct = count >= this.#buffer.length;
            const target = direct ? new Uint8Array(count) : this.#buffer;
            let result;
            try {
                result = await waitWithSignal(this.#stream.readAsync(target, 0, target.length, active), active);
                checkAbort(active);
            }
            catch (error) {
                // 仅在取消后隔离可能迟到的预读，避免覆盖后续读写缓冲。
                if (!direct && !this.#closed && active.aborted)
                    this.#buffer = new Uint8Array(target.length);
                throw error;
            }
            if (result instanceof Error)
                throw result;
            const n = typeof result === "number" ? result : result.length;
            if (!n) return new Uint8Array(0);
            if (direct) {
                buffer.set(target.subarray(0, n), offset);
                return n === target.length ? target : target.slice(0, n);
            }
            this.#readLen = n;
            this.#readPos = 0;
            this.#isReading = true;
        }
        const n = this.read(buffer, offset, count);
        return buffer.slice(offset, offset + n);
    }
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
    public override async writeAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<number> {
        checkAbort(signal);
        if (!this.canWrite)
            throw new EvalError("当前流不支持写入。");
        if (offset < 0 || count < 0 || buffer.length - offset < count)
            throw new RangeError("“offset”和“count”超出范围。");
        if (!count)
            return 0;
        this.#discardRead();
        if (this.#writePos + count > this.#buffer.length)
            await this.#flushWriteAsync(signal);
        checkAbort(signal);
        if (count >= this.#buffer.length)
            await this.#writeThrough(buffer, offset, count, signal);
        else
            this.write(buffer, offset, count);
        return count;
    }
    /**
     * 异步刷新当前流：先等待写缓冲区中的待写数据提交到底层流，再等待底层流的 `flushAsync` 完成。
     * 取消信号在入口、写缓冲提交后检查；当前实现对底层 `flushAsync` 的调用不转发该信号。
     * @param signal 可选的取消信号。
     * @returns 刷新完成时兑现的 Promise。
     * @throws {unknown} 信号已中止或底层刷新失败时拒绝。
     */
    public override async flushAsync(signal?: AbortSignal): Promise<void> {
        checkAbort(signal);
        await this.#flushWriteAsync(signal);
        checkAbort(signal);
        await this.#stream.flushAsync();
    }
    /**
     * 将读写位置移动到相对指定基准点偏移 `offset` 的新位置。
     * 定位前会同步提交待写数据并回退未读的预读数据，然后委托给底层流定位并返回结果。
     * @param offset 相对基准点的字节偏移量，可正可负。
     * @param origin 定位基准点（流开头、当前位置或流末尾）。
     * @returns 底层流定位后的新位置。
     * @throws {EvalError} 底层流不支持查找时抛出。
     * @throws {Error} 存在未读预读数据而底层流不可查找时抛出。
     */
    public override seek(offset: number, origin: SeekOrigin): number {
        if (!this.canSeek) {
            throw new EvalError("当前流不支持查找。");
        }
        this.#flushWrite();
        this.#discardRead();
        return this.#stream.seek(offset, origin);
    }
    /**
     * 设置底层流的长度；调整前会先同步提交待写数据并回退未读的预读数据，以避免缓冲状态与底层长度不一致。
     * @param value 目标流长度（字节），具体合法性校验由底层流完成。
     * @throws {EvalError} 底层流不支持写入时抛出。
     * @throws {Error} 存在未读预读数据而底层流不可查找时抛出。
     */
    public override setLength(value: number): void {
        if (!this.canWrite) {
            throw new EvalError("当前流不支持写入。");
        }
        this.#flushWrite();
        this.#discardRead();
        this.#stream.setLength(value);
    }
    /**
     * 同步刷新当前流：把写缓冲区的待写数据写入底层流，再调用底层流的 `flush`。
     */
    public override flush(): void {
        this.#flushWrite();
        this.#stream.flush();
    }
    /**
     * 清理当前流的全部内部状态：把缓冲区替换为空数组、解除对底层流的引用、归零读写计数与模式标志，
     * 最后将实例标记为已释放。不会关闭底层流，也不清零已经交给外部的数据。
     */
    #release(): void {
        this.#buffer = new Uint8Array(0);
        this.#stream = Stream.null;
        this.#readPos = this.#readLen = this.#writePos = 0;
        this.#isReading = this.#isWriting = false;
        setDisposeStatus(this);
    }
    /**
     * 异步关闭当前流：先标记关闭以防止重复进入，按需回退未读缓冲并等待全部写数据刷新到底层流，
     * 若不保留底层流则等待其异步释放；无论成功或抛错，最终都会清理本流并标记为已释放。
     * 关闭前写入的待写数据会被提交；若刷新失败，异常继续抛出但本流仍被释放。
     * @returns 关闭与清理完成时兑现的 Promise。
     * @throws {Error} 回退缓冲、刷新写入或关闭底层流失败时拒绝。
     */
    public async closeAsync(): Promise<void> {
        if (this.#closed)
            return;
        this.#closed = true;
        this.#stopReading.abort(new Error("流已关闭。"));
        try {
            if (this.#leaveOpen && this.#stream.canSeek)
                this.#discardRead();
            await this.flushAsync();
        }
        finally {
            try {
                if (!this.#leaveOpen)
                    await this.#stream[Symbol.asyncDispose]();
            }
            finally {
                this.#release();
            }
        }
    }
    /**
     * 同步释放当前流：标记关闭后，若保留底层流且其可查找则回退未读缓冲，随后提交待写数据并刷新底层流；
     * 若不保留底层流则调用其 `close`（忽略关闭底层流时的异常），最终总是清理内部状态并把实例标记为已释放。
     * 刷新步骤抛出的异常会在清理完成后继续向调用方传播；已释放后调用其他公开成员会触发已释放异常。
     */
    public override [Symbol.dispose](): void {
        if (this.#closed)
            return;
        this.#closed = true;
        this.#stopReading.abort(new Error("流已关闭。"));
        try {
            if (this.#leaveOpen && this.#stream.canSeek)
                this.#discardRead();
            this.#flushWrite();
            this.#stream.flush();
        }
        finally {
            if (!this.#leaveOpen) {
                try {
                    this.#stream.close();
                }
                catch {
                    // 忽略关闭底层流时的异常，仍标记当前流已释放。
                }
            }
            this.#release();
        }
    }
}
