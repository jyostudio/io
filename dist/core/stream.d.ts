import SeekOrigin from "./seek-origin.js";
/**
 * 字节序列的抽象基类。定义同步/异步读取、写入、复制、定位、超时与释放等统一接口；
 * 派生类负责实现具体存储与传输机制。基类不维护读写缓冲区：同步读写由派生类决定
 * 是否阻塞或背压，默认异步适配把同步能力包装为结果 Promise，并以 `Error` 值兑现失败。
 */
export default abstract class Stream {
    #private;
    /**
     * 获取无后备存储的空流单例。写入会被丢弃，读取立即到达流末尾，位置与长度恒为 0。
     * @returns 共享的只读/可写空流实例。
     */
    static get null(): Stream;
    /**
     * 指示当前流是否支持读写超时。基类默认不支持，派生流可重写为 `true` 并实现对应超时逻辑。
     * @returns 支持超时时为 `true`，否则为 `false`。
     */
    get canTimeout(): boolean;
    /**
     * 指示当前流是否可读取。派生类需在重写中反映其打开、结束和缓冲状态。
     * @returns 可读取时为 `true`，否则为 `false`。
     */
    abstract get canRead(): boolean;
    /**
     * 指示当前流是否支持随机定位（`seek` 与改写位置）。
     * @returns 支持定位时为 `true`，否则为 `false`。
     */
    abstract get canSeek(): boolean;
    /**
     * 指示当前流当前是否可写入。派生类需结合打开状态、缓存上限或背压状态作出判断。
     * @returns 可写入时为 `true`，否则为 `false`。
     */
    abstract get canWrite(): boolean;
    /**
     * 获取当前流的总长度（字节）。不可获取长度的派生流应抛出异常。
     * @returns 以字节为单位的流长度。
     */
    abstract get length(): number;
    /**
     * 获取当前读写游标在流中的字节位置。
     * @returns 当前字节位置。
     */
    abstract get position(): number;
    /**
     * 设置当前读写游标在流中的字节位置；派生类负责校验位置有效性。
     * @param value 新的字节位置。
     */
    abstract set position(value: number);
    /**
     * 获取异步读取等待超时（毫秒）；具体含义由支持超时的派生流定义。
     * 基类不支持读取超时，访问时抛出 `EvalError`。
     * @returns 读取超时毫秒数。
     * @throws {EvalError} 当前流不支持读取超时时抛出。
     */
    get readTimeout(): number;
    /**
     * 设置异步读取等待超时（毫秒）。基类在参数非负时仍以“不支持”错误拒绝，参数为负数时
     * 优先抛出范围错误。
     * @param value 读取超时毫秒数，不能为负数。
     * @throws {RangeError} `value` 小于 0 时抛出。
     * @throws {EvalError} 当前流不支持读取超时时抛出。
     */
    set readTimeout(value: number);
    /**
     * 获取异步写入等待超时（毫秒）；具体含义由支持超时的派生流定义。
     * 基类不支持写入超时，访问时抛出 `EvalError`。
     * @returns 写入超时毫秒数。
     * @throws {EvalError} 当前流不支持写入超时时抛出。
     */
    get writeTimeout(): number;
    /**
     * 设置异步写入等待超时（毫秒）。基类在参数非负时仍以“不支持”错误拒绝，参数为负数时
     * 优先抛出范围错误。
     * @param value 写入超时毫秒数，不能为负数。
     * @throws {RangeError} `value` 小于 0 时抛出。
     * @throws {EvalError} 当前流不支持写入超时时抛出。
     */
    set writeTimeout(value: number);
    /**
     * 派生类构造器无参重载的声明签名；供类型系统匹配 `super()` 调用，
     * 不包含运行时实现。
     */
    protected constructor();
    /**
     * 基类构造器的空参数重载表，用于在派生类调用 `super()` 时统一校验参数列表。
     */
    private static readonly streamConstructorOverload;
    /**
     * 异步读取当前流中的字节，并返回包含所读数据的副本。派生流可重写以提供真正的非阻塞
     * 读取、背压等待和取消；基类默认实现只是把同步 `read` 包装为已兑现的 Promise：
     * 能力不足、区间越界、到达流末尾或读取抛错时以 `Error` 值兑现而非拒绝；已取消的
     * `signal` 也以 `AbortError` 值兑现。调用方应将兑现的 `Error` 视为失败。
     * @param buffer 用于接收读取数据的字节数组；默认实现不会直接写入此缓冲区，而是返回所读片段的副本。
     * @param offset 从 `buffer` 开始存储读取数据的零基字节偏移量。
     * @param count 本次最多读取的字节数。
     * @param signal 可选的取消信号；默认实现仅在开始前检查其是否已中止，不会中途打断同步读取。
     * @returns 解析为读取到的 `Uint8Array` 副本、空结果或错误对象的 Promise；具体派生实现也可能直接拒绝。
     */
    readAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<any>;
    /**
     * `readAsync` 的重载表：三参数签名把同步 `read` 适配为结果 Promise；
     * 四参数签名先检查取消状态，已取消时以 `AbortError` 值兑现，否则委托三参数路径。
     */
    private static readonly streamReadAsyncOverload;
    /**
     * 异步将字节写入当前流。派生流可重写以等待背压或网络发送；基类默认实现把同步 `write`
     * 包装为已兑现的 Promise：成功时以写入字节数（`count`）兑现，能力不足、区间越界、
     * 写入异常或已取消的 `signal` 则以 `Error` 值兑现而非拒绝。调用方应检查兑现值是否为错误。
     * @param buffer 提供待写入数据的字节数组。
     * @param offset 从 `buffer` 读取待写入数据的零基字节偏移量。
     * @param count 要写入的字节数。
     * @param signal 可选的取消信号；默认实现仅在开始前检查其是否已中止，不会中途打断同步写入。
     * @returns 解析为成功写入字节数或错误对象的 Promise；具体派生实现也可能直接拒绝。
     */
    writeAsync(buffer: Uint8Array, offset: number, count: number, signal?: AbortSignal): Promise<any>;
    /**
     * `writeAsync` 的重载表：三参数签名执行同步写入并产出字节数或错误对象；
     * 四参数签名先检查取消状态，已取消时以 `AbortError` 值兑现，否则委托三参数路径。
     */
    private static readonly streamWriteAsyncOverload;
    /**
     * 同步从当前流读取全部剩余字节并写入目标流，直到 `read` 返回 0。内部使用默认的
     * 81920 字节缓冲区循环执行“读取一块、写入一块”，因此目标流的同步写入必须自行处理
     * 或接受其背压语义；复制过程不可取消。
     * @param destination 接收复制内容的目标流。
     * @throws {Error} 当前流或目标流已关闭、当前流不可读或目标流不可写时抛出。
     */
    copyTo(destination: Stream): void;
    /**
     * 使用指定大小的临时缓冲区同步复制剩余字节到目标流。每轮最多读取 `bufferSize` 字节
     * 并立即同步写入，直到源流返回 0 或少于请求的字节数后下一轮返回 0；过程不可取消。
     * @param destination 接收复制内容的目标流。
     * @param bufferSize 临时缓冲区大小（字节），必须大于 0。
     * @throws {RangeError} `bufferSize` 小于等于 0 时抛出。
     * @throws {Error} 当前流或目标流已关闭、当前流不可读或目标流不可写时抛出。
     */
    copyTo(destination: Stream, bufferSize: number): void;
    /**
     * `copyTo` 的重载表：单参数调用采用默认 80 KiB 缓冲区；双参数调用先校验缓冲大小及
     * 源/目标流的可读写状态，再分配缓冲区循环执行同步读取和写入，直到源流没有更多字节。
     */
    private static readonly streamCopyToOverload;
    /**
     * 异步将当前流中的字节逐块复制到目标流。每轮先等待源流读取至多 `bufferSize` 字节，
     * 再等待目标流写完这一块后才读取下一块，形成顺序反压；若读取或写入结果为 `Error`
     * 值则将其作为异常抛出。取消信号同时传递给读、写操作，并在每块开始前检查；
     * 第三方流若忽略取消信号，底层 I/O 仍可能迟到完成。
     * @param destination 接收字节的目标流，必须可写。
     * @param bufferSize 每轮使用的临时 `Uint8Array` 大小（字节），默认为 81920。
     * @param signal 可选的取消信号；在读写前及等待读写期间中止时以取消错误拒绝。
     * @returns 所有字节复制完成后兑现的 Promise。
     * @throws {TypeError} `destination` 不是 `Stream` 时抛出。
     * @throws {RangeError} `bufferSize` 不是正整数时抛出。
     * @throws {EvalError} 当前流不可读或目标流不可写时抛出。
     * @throws {Error} 读写返回错误值、底层操作失败或被取消时抛出。
     */
    copyToAsync(destination: Stream, bufferSize?: number, signal?: AbortSignal): Promise<void>;
    /**
     * 异步刷新流：调用同步 `flush()` 并把同步返回或抛错统一转换为已兑现或已拒绝的 Promise，
     * 便于与异步 API 组合。是否等待真正落盘或发送完成由派生流的 `flush()` 决定。
     * @returns `flush()` 成功返回后兑现；若 `flush()` 抛出异常，则以该异常拒绝。
     */
    flushAsync(): Promise<void>;
    /**
     * 同步循环读取，直到恰好填满指定区间。某次 `read` 返回 0 即表示提前到达流末尾，
     * 此时抛出错误，但已读取的字节会保留在 `buffer` 中；`count` 为 0 时不做任何读取。
     * @param buffer 接收数据的字节数组。
     * @param offset 开始写入的字节偏移量，默认为 0。
     * @param count 必须读取的字节数，默认为从 `offset` 到缓冲区末尾的长度。
     * @throws {TypeError} `buffer` 不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 区间非法或越界时抛出。
     * @throws {Error} 流在读取满 `count` 字节前结束（`read` 返回 0）时抛出。
     */
    readExactly(buffer: Uint8Array, offset?: number, count?: number): void;
    /**
     * 异步循环读取，直到恰好读取指定字节数。内部调用 `readAtLeastAsync` 并要求达到
     * `count` 字节；若流提前结束导致实际读取数不足，则抛出异常。取消时可能留下部分数据。
     * @param buffer 接收数据的字节数组。
     * @param offset 开始写入的字节偏移量，默认为 0。
     * @param count 必须读取的字节数，默认为从 `offset` 到缓冲区末尾的长度。
     * @param signal 可选的取消信号；在开始前或等待读取期间中止时以取消错误拒绝。
     * @returns 恰好读取 `count` 字节后兑现的 Promise。
     * @throws {Error} 流提前结束、底层读取失败或被取消时拒绝。
     */
    readExactlyAsync(buffer: Uint8Array, offset?: number, count?: number, signal?: AbortSignal): Promise<void>;
    /**
     * 同步尝试读取至少 `minBytes` 字节、至多 `count` 字节，并返回实际读取数。持续读取直到
     * 达到 `minBytes` 或 `read` 返回 0（流末尾）为止；到达末尾时返回值可能小于 `minBytes`，
     * 因此本方法不把提前 EOF 当作异常。`minBytes` 为 0 时不执行读取。
     * @param buffer 接收数据的字节数组。
     * @param offset 开始写入的字节偏移量。
     * @param count 本次最多读取的字节数，必须与 `offset` 一同位于缓冲区范围内。
     * @param minBytes 目标最少读取字节数，必须为 0 到 `count` 之间的整数。
     * @returns 实际读取到 `buffer` 的字节数，范围为 0 到 `count`。
     * @throws {TypeError} `buffer` 不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 区间越界或 `minBytes` 不合法时抛出。
     */
    readAtLeast(buffer: Uint8Array, offset: number, count: number, minBytes: number): number;
    /**
     * 异步尝试读取至少 `minBytes` 字节、至多 `count` 字节，并返回实际读取数；到达 EOF
     * 时允许返回小于 `minBytes` 的值。提供取消信号时，内部先读入独立的暂存区，只有读取
     * 成功后才复制进调用方缓冲区，避免不响应取消的流在取消后迟到写入调用方内存；
     * 暂存区每次最多使用默认的 80 KiB，因此循环可能需要多次读取。
     * @param buffer 接收数据的字节数组。
     * @param offset 开始写入的字节偏移量。
     * @param count 本次最多读取的字节数。
     * @param minBytes 目标最少读取字节数，必须为 0 到 `count` 之间的整数。
     * @param signal 可选的取消信号；在开始前或任意等待期间中止时以取消错误拒绝。
     * @returns 实际读取到 `buffer` 的字节数，范围为 0 到 `count`，提前结束时可能小于 `minBytes`。
     * @throws {TypeError} `buffer` 不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 区间越界或 `minBytes` 不合法时抛出。
     * @throws {Error} 底层读取返回错误值、失败或被取消时拒绝。
     */
    readAtLeastAsync(buffer: Uint8Array, offset: number, count: number, minBytes: number, signal?: AbortSignal): Promise<number>;
    /**
     * 将当前流包装为标准 `AsyncIterable<Uint8Array>` 异步迭代器，可直接用于 `for await...of`
     * 或交给 `Stream.from`。每次 `next()` 尝试读取一块非空字节；到达 EOF 后永久结束。
     * 迭代器的 `return()` 会触发内部取消以打断正在等待的读取，但不会关闭底层流；
     * 若底层流忽略取消信号，挂起的底层读取仍可能迟到完成。
     * @param options 可选配置，包括单次读取缓冲区大小与取消信号。
     * @param options.bufferSize 每次 `next()` 分配的读缓冲区字节数，默认 81920，必须为正整数。
     * @param options.signal 可选的调用方取消信号；中止时 `next()` 以取消错误拒绝（已调用 `return()` 后则转为正常结束）。
     * @returns 支持异步迭代协议的迭代器，每次产出非空 `Uint8Array` 块，结束后 `done` 为 `true`。
     * @throws {RangeError} `options.bufferSize` 不是正整数时抛出。
     */
    toAsyncIterable(options?: {
        /**
         * 每次拉取数据时临时分配的 `Uint8Array` 长度（字节），默认 81920。
         */
        bufferSize?: number;
        /**
         * 取消整个异步迭代的外部信号；同时控制正在等待的读取和后续 `next()` 调用。
         */
        signal?: AbortSignal;
    }): AsyncIterableIterator<Uint8Array>;
    /**
     * 将当前流的全部剩余字节异步管道到目标，自动识别三类目标：`Stream`、带 `getWriter` 的
     * Web `WritableStream`、带 `write` 的 Node 风格可写流。复制按块顺序进行并尊重目标背压：
     * Web 目标会等待每次 `writer.write()`；Node 目标在 `write` 返回 `false` 时等待 `drain`。
     * 目标提前关闭/报错或取消信号触发时中止复制，并尽力中止/销毁目标、清理事件监听；
     * 对 `Stream` 目标直接委托 `copyToAsync`，不会调用“结束”操作。
     * @param destination 接收字节的目标流：`Stream`、Web `WritableStream` 或 Node 风格可写流。
     * @param options 可选管道配置。
     * @param options.bufferSize 每次从源流读取的块大小（字节），默认 81920，必须为正整数。
     * @param options.signal 可选的取消信号；在开始前、读取/写入期间或等待排空期间中止时停止复制。
     * @param options.end 复制完成后是否结束目标：默认 `true`，Web 目标调用 `close()`，Node 目标在存在 `end()` 时调用并等待 `finish`；设为 `false` 时写完即释放锁/清理且不关闭目标。对 `Stream` 目标不生效。
     * @returns 全部数据写入（并按需结束目标）后兑现的 Promise。
     * @throws {RangeError} `bufferSize` 不是正整数时抛出。
     * @throws {TypeError} 目标为空、类型无效，或 Node 目标不支持事件监听时拒绝。
     * @throws {Error} 源或目标失败、目标提前关闭或取消时拒绝。
     */
    pipeTo(destination: any, options?: {
        /**
         * 每次读取并写入的块大小（字节），默认 81920。
         */
        bufferSize?: number;
        /**
         * 取消整次管道复制的可选信号。
         */
        signal?: AbortSignal;
        /**
         * 复制完成时是否结束目标流，默认 `true`；为 `false` 时只复制数据。
         */
        end?: boolean;
    }): Promise<void>;
    /**
     * 从数据源创建适配流。传入 `Stream` 时原样返回；传入二进制内存数据、字符串或异步可读
     * 对象时创建只读的 `SourceStream`；传入同时具备读写能力的 Node Duplex 或 Web 双向流时
     * 创建可读写的 `DuplexStreamAdapter`。异步源按需拉取，不在创建时预读；每次只拉取一块，
     * 同时等待读取的请求最多 1024 个。Web 写入最多等待 1024 个请求，超限以 `RangeError` 拒绝。
     * @param source 输入数据源：`Stream`、`Uint8Array`、`ArrayBuffer`、`SharedArrayBuffer`、
     * 其他 `ArrayBufferView`、字符串、异步可迭代对象、Web `ReadableStream`、Node 流、
     * `Blob`/`Response` 或双向流。
     * @param options 可选包装选项。
     * @param options.bufferSize 异步源单次内部缓存的最大字节数，默认 81920，必须为正整数；
     * 超过该大小的底层数据块会被拆分，多余部分留待后续读取。内存源直接引用原视图，不受此项影响。
     * @returns 包装后的流；`source` 本身已是 `Stream` 时返回同一实例。
     * @throws {TypeError} 数据源为空或不受支持时抛出。
     * @throws {RangeError} `bufferSize` 不是正整数时抛出。
     */
    static from(source: any, options?: {
        /**
         * 异步源单次内部缓存的最大字节数，默认 81920，必须为正整数。
         */
        bufferSize?: number;
    }): Stream;
    /**
     * 返回底层流的串行化包装视图，为通过队列提交的异步操作（`readAsync`、`writeAsync`、
     * `flushAsync`）提供 FIFO 互斥：同一时刻至多一个操作执行，其余请求排队等待，避免并发
     * 操作破坏流状态。正在执行的操作不计入排队上限，默认最多再排队 1024 项；队列满时新请求
     * 立即被拒绝。同步 `read`/`write`/`flush`/`seek` 等方法直接委托底层，不经过该队列。
     * @param stream 要串行化的底层流。
     * @param options 可选的队列容量配置。
     * @param options.maxPending 已有操作执行时允许排队等待的异步请求数量上限，默认 1024；不含正在执行的一个，必须为非负安全整数。
     * @returns 支持取消、排队上限与异步释放的串行化包装流。
     * @throws {TypeError} `stream` 不是 `Stream` 时抛出。
     * @throws {RangeError} `maxPending` 不是非负安全整数时抛出。
     */
    static synchronized(stream: Stream, options?: {
        /**
         * 活动操作之外允许同时排队的请求数量上限，默认 1024。
         */
        maxPending?: number;
    }): Stream;
    /**
     * 同步释放此流实例。基类通过 `setDisposeStatus` 把当前实例的方法与属性访问器替换为
     * 抛出“已释放”错误的实现，从而阻止后续调用；派生流若重写，应在调用基类实现前释放
     * 自身持有的缓冲区、文件句柄、套接字或迭代器等资源。基类方法本身不负责回收这些底层资源。
     */
    [Symbol.dispose](): void;
    /**
     * 异步释放流资源。若实例提供可调用的 `closeAsync()`，优先等待它完成优雅关闭；
     * 否则回退到同步的 `[Symbol.dispose]()`。适合 `await using` 语法。
     * @returns 释放完成后兑现的 Promise；底层异步关闭失败时拒绝。
     */
    [Symbol.asyncDispose](): Promise<void>;
    /**
     * 关闭当前流并释放关联资源，等价于调用 `[Symbol.dispose]()`。具体资源回收由派生流的
     * 释放实现负责；调用后该实例上的后续方法调用会被“已释放”错误拦截。
     */
    close(): void;
    /**
     * `close` 的空参数重载表：校验无参数后调用当前实例的同步释放方法。
     */
    private static readonly streamCloseOverload;
    /**
     * 刷新当前流：清除所有中间缓冲区，并尽可能把缓冲数据写入底层设备或传输层。
     * 是否需要等待完成、是否可能阻塞以及背压行为均由派生流决定。
     */
    abstract flush(): void;
    /**
     * 设置当前流的读写位置并返回新位置。仅支持定位的派生流应实现此方法。
     * @param offset 相对于 `origin` 的字节偏移量，允许为负但最终位置必须有效。
     * @param origin 定位参考点，指示从开头、当前位置还是末尾计算新位置。
     * @returns 移动后的新字节位置。
     */
    abstract seek(offset: number, origin: SeekOrigin): number;
    /**
     * 调整当前流的长度（字节）。支持截断或扩展的派生流负责实现具体语义。
     * @param value 期望的新长度（字节）。
     */
    abstract setLength(value: number): void;
    /**
     * 同步从当前流读取至多 `count` 字节到目标缓冲区，并把流位置前移实际读取的字节数。
     * 派生流可实现非阻塞读取（暂时无数据时返回 0）、阻塞读取或反压等待。
     * @param buffer 接收读取数据的字节数组。
     * @param offset 写入 `buffer` 的零基字节偏移量。
     * @param count 本次最多读取的字节数。
     * @returns 实际读入的字节数；暂无数据或到达流末尾时可小于 `count` 或为 0。
     */
    abstract read(buffer: Uint8Array, offset: number, count: number): number;
    /**
     * 同步读取一个字节并把流位置前移 1 字节；到达流末尾时返回 -1。
     * @returns 读到的字节值（0 到 255），或流已结束时的 -1。
     */
    readByte(): number;
    /**
     * `readByte` 的空参数重载表：先确认流可读，再通过一字节临时缓冲区调用同步 `read`，
     * 未读到字节时返回 -1，否则返回该字节的无符号值。
     */
    private static readonly streamReadByteOverload;
    /**
     * 同步向当前流写入 `buffer` 指定区间的字节，并把流位置前移写入的字节数。
     * 写入是否立即完成、是否复制数据或如何处理背压由派生流决定。
     * @param buffer 提供待写入数据的字节数组。
     * @param offset 从 `buffer` 开始读取写入数据的零基字节偏移量。
     * @param count 要写入的字节数。
     */
    abstract write(buffer: Uint8Array, offset: number, count: number): void;
    /**
     * 同步写入一个字节并把流位置前移 1 字节。
     * @param value 要写入的字节值，范围为 0 到 255。
     * @throws {EvalError} 当前流不可写时抛出。
     * @throws {RangeError} `value` 不在 0 到 255 之间时抛出。
     */
    writeByte(value: number): void;
    /**
     * `writeByte` 的单数字参数重载表：确认流可写并校验 0..255 范围后，
     * 通过一字节临时缓冲区调用同步 `write`。
     */
    private static readonly streamWriteByteOverload;
}
//# sourceMappingURL=stream.d.ts.map