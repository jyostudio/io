import MessageStream, { type MessageStreamOptions } from "./message-stream.js";
/**
 * 管道字节流配置，在消息流有界缓冲与背压选项之上增加关闭方式和缓冲区转移策略。
 */
export interface PipeStreamOptions extends MessageStreamOptions {
    /**
     * 流关闭或释放时是否优先调用端点的 `terminate()` 立即终止端点；默认 `false`，
     * 此时调用可选的 `close()` 优雅关闭。仅当端点实际提供 `terminate` 时才生效。
     */
    terminateOnClose?: boolean;
    /**
     * 发送数据帧时是否把底层 `ArrayBuffer` 放入 `postMessage` 的转移列表进行零拷贝转移；默认 `false`。
     * 转移的是流创建的独立快照，不分离调用方的输入；转移失败会按发送失败处理。
     */
    transferBuffer?: boolean;
}
/**
 * 管道流所需的端点接口，兼容 `MessagePort`、Worker 等消息端点。端点需提供 `postMessage`
 * 以及与事件模型匹配的可移除监听接口：有 `addEventListener` 时必须能 `removeEventListener`，
 * 否则需提供 `on` 及 `off`（或 `removeListener`）。
 */
export interface PipeEndpoint {
    /**
     * 向对端发送一条消息。管道流用它发送二进制数据帧、字节消费 ACK 和关闭通知。
     * @param message 待发送的消息：`Uint8Array` 数据帧，或含 `__jyostudioIoPipeAck`/`__jyostudioIoPipeClose` 的控制对象。
     * @param transfer 可选的 `Transferable` 列表；启用 `transferBuffer` 发送数据帧时会包含该帧的底层 `ArrayBuffer`。
     */
    postMessage(message: unknown, transfer?: Transferable[]): void;
    /**
     * 可选的事件监听注册方法（DOM 风格），例如监听 `message`、`messageerror`、`error`、`close` 或 `exit`。
     * @param type 事件名称。
     * @param listener 事件触发时调用的回调，通常接收带 `data` 字段的事件对象。
     */
    addEventListener?(type: string, listener: (/** 端点派发的事件对象。 */ event: any) => void): void;
    /**
     * 移除通过 `addEventListener` 注册的监听器；提供 `addEventListener` 的端点必须同时提供本方法。
     * @param type 要移除监听的事件名称。
     * @param listener 之前注册的同一监听器引用。
     */
    removeEventListener?(type: string, listener: (/** 注册时约定的事件对象。 */ event: any) => void): void;
    /**
     * 可选的 Node EventEmitter 风格事件监听注册方法；无 `addEventListener` 时由管道流使用。
     * @param type 事件名称。
     * @param listener 事件触发时调用的回调。
     */
    on?(type: string, listener: (/** 端点发出的消息、错误或退出状态。 */ event: any) => void): void;
    /**
     * 可选的事件监听移除方法，与 `on` 配合使用；缺失时可改用 `removeListener`。
     * @param type 要移除监听的事件名称。
     * @param listener 之前注册的同一监听器引用。
     */
    off?(type: string, listener: (/** 原监听器接收的事件数据。 */ event: any) => void): void;
    /**
     * 可选的 Node EventEmitter 风格监听移除方法，在缺少 `off` 时作为回退。
     * @param type 要移除监听的事件名称。
     * @param listener 之前注册的同一监听器引用。
     */
    removeListener?(type: string, listener: (/** 原监听器接收的事件数据。 */ event: any) => void): void;
    /**
     * 可选的端点启动方法；若存在，构造器在注册全部监听之后调用它（例如启动需要显式启动的端口）。
     */
    start?(): void;
    /**
     * 可选的优雅关闭方法；未启用 `terminateOnClose` 或端点没有 `terminate` 时，断开连接会调用它。
     */
    close?(): void;
    /**
     * 可选的强制终止方法；仅当 `terminateOnClose` 为 `true` 且端点提供本方法时，断开连接优先调用它。
     */
    terminate?(): void;
}
/**
 * 基于 `MessagePort`/Worker 等消息端点的有界双工字节流。接收数据交给消息流按
 * `maxBufferSize` 缓冲并保持顺序；发送数据通过 `postMessage` 推送，待发送队列和单次写入
 * 同样受容量约束。默认会运行字节消费 ACK 流控：发送时累计 `pendingAck`，应用层读取后向
 * 对端回报 ACK 并调用 `drain()` 推进因积压等待的写入；只有显式把 `highWaterMark` 设为 0
 * 才关闭 ACK 协议。直接包装不理解 ACK 的原始端点时，应显式禁用此协议。对端可发送内部关闭控制消息，
 * 正常关闭按 EOF 处理并允许排空已收数据，异常关闭则使流失败并清空缓冲。
 */
export default class PipeStream extends MessageStream {
    /**
     * 当前绑定的消息端点；断开或本地释放后置为 `undefined`。
     */
    #endpoint?: PipeEndpoint;
    /**
     * 是否启用字节消费 ACK 流控；构造时由调用方是否显式传入 `highWaterMark === 0` 决定。
     */
    #flowControl: boolean;
    /**
     * 已通过端点发出但尚未收到对端 ACK 的字节数；作为发送背压积压，发送抛错时回滚，断开时清零。
     */
    #pendingAck = 0;
    /**
     * 关闭时是否优先强制终止端点，而不是调用其可选 `close()`。
     */
    #terminateOnClose: boolean;
    /**
     * 发送数据帧时是否转移底层 `ArrayBuffer` 所有权以避免复制。
     */
    #transferBuffer: boolean;
    /**
     * 在消息端点上建立管道字节流。与 createPair 共用默认高低水位，随后校验端点接口并注册
     * `message`、`messageerror`、`error`、`close`、`exit` 监听，最后在存在时调用 `start()`。
     * `messageerror` 视为反序列化失败，`error` 使流转为失败，`close`/`exit` 按正常结束处理。
     * 监听注册或启动抛错时先结束流再重新抛出。构造器不会校验端点以外的配置。
     * @param endpoint 实现 `postMessage` 及可移除事件监听的端点。
     * @param options 有界缓冲、背压、关闭策略及缓冲区转移配置。
     * @throws {TypeError} 端点缺少 `postMessage` 或必要的可移除事件监听接口时抛出。
     * @throws {RangeError} 传给基类的缓冲或队列配置不合法时抛出。
     * @throws {Error} 监听注册或调用 `endpoint.start()` 失败时抛出。
     */
    constructor(endpoint: PipeEndpoint, options: PipeStreamOptions = {}) {
        super(options);
        if (!endpoint || typeof endpoint.postMessage !== "function" || (endpoint.addEventListener ? !endpoint.removeEventListener : !endpoint.on || !(endpoint.off || endpoint.removeListener))) {
            throw new TypeError("端点必须提供 postMessage 和可移除的事件监听。");
        }
        this.#flowControl = options.highWaterMark !== 0;
        this.#endpoint = endpoint;
        this.#terminateOnClose = !!options.terminateOnClose;
        this.#transferBuffer = !!options.transferBuffer;
        /**
         * 消息事件适配器：若事件是带 `data` 字段的对象则取出其 `data`，否则把整个值作为载荷，
         * 再交给 `onMessage` 区分控制消息与数据消息。
         * @param event 端点回调收到的原始事件对象或已解包消息。
         */
        const message = (event: any) => this.onMessage(event && typeof event === "object" && "data" in event ? event.data : event);
        try {
            this.listen(endpoint, "message", message);
            this.listen(endpoint, "messageerror", /** 将消息反序列化失败传递给管道读写方。 */ () => this.fail(new Error("消息反序列化失败。")));
            this.listen(endpoint, "error",
                /** 记录端点故障，优先保留原始异常。 @param error 消息端点上报的错误。 */
                error => this.fail(error instanceof Error ? error : new Error("管道错误。")));
            this.listen(endpoint, "close", /** 端口关闭后停止接收新消息。 */ () => this.end());
            this.listen(endpoint, "exit", /** 工作线程退出后将管道标记为结束。 */ () => this.end());
            endpoint.start?.();
        }
        catch (error) {
            this.end();
            throw error;
        }
    }
    /**
     * 处理端点收到的单条消息。优先识别内部关闭控制消息：`failed` 为真时以“对端管道异常关闭。”
     * 使流失败，否则按正常 EOF 结束并允许排空已缓冲数据。若启用了 ACK 流控，且收到的是
     * 正整数、不超过当前未确认字节数的合法 ACK，则扣减待确认字节并立即调用 `drain()` 重试
     * 等待中的写入，不把 ACK 当作数据；非法或重复 ACK 会被忽略。其余载荷交给基类 `receive`。
     * @param value 已解包的消息载荷，或含 `__jyostudioIoPipeClose`/`__jyostudioIoPipeAck` 的控制对象。
     */
    private onMessage(value: any): void {
        if (value?.__jyostudioIoPipeClose === true) {
            if (value.failed)
                this.fail(new Error("对端管道异常关闭。"));
            else
                this.end();
            return;
        }
        const ack = value?.__jyostudioIoPipeAck;
        if (this.#flowControl && Number.isSafeInteger(ack) && ack > 0 && ack <= this.#pendingAck) {
            this.#pendingAck -= ack;
            this.drain();
            return;
        }
        this.receive(value);
    }
    /**
     * 判断管道是否还能生成新的发送数据：只要流尚未结束即可交给 `send` 尝试投递；
     * 底层端点是否已解绑由基类释放检查负责。
     * @returns 当前未结束时为 `true`。
     */
    protected writable(): boolean { return !this.ended; }
    /**
     * 报告管道已发送但尚未获得对端字节消费确认的字节数，供基类进行发送背压与统计。
     * @returns 当前未确认的字节数。
     */
    protected backlog(): number { return this.#pendingAck; }
    /**
     * 通过端点发送一份二进制数据帧。启用 ACK 流控时先把整块字节数计入未确认积压；
     * 启用 `transferBuffer` 时把数据底层 `ArrayBuffer` 加入转移列表，否则按普通消息复制传递。
     * 若 `postMessage` 抛出异常，会在启用流控时回滚本次新增的未确认字节数，再向上抛出错误。
     * @param data 已由基类复制、长度大于 0 的待发送字节块。
     * @throws {Error} 端点 `postMessage` 拒绝发送或转移列表不被支持时抛出。
     */
    protected send(data: Uint8Array): void {
        const n = data.length;
        if (this.#flowControl)
            this.#pendingAck += n;
        try {
            if (this.#transferBuffer)
                this.#endpoint!.postMessage(data, [data.buffer as ArrayBuffer]);
            else
                this.#endpoint!.postMessage(data);
        }
        catch (error) {
            if (this.#flowControl)
                this.#pendingAck -= n;
            throw error;
        }
    }
    /**
     * 应用层消费接收字节后的回调。启用 ACK 流控时向对端发送累计消费字节数，
     * 让对端扣减 `pendingAck` 并释放对应发送配额；未启用流控时不做任何事。
     * 发送 ACK 失败时调用 `fail` 使本地流失败，但本方法本身不抛出异常。
     * @param bytes 本次应用层从接收缓冲消费的字节数。
     */
    protected consumed(bytes: number): void {
        if (!this.#flowControl)
            return;
        try {
            this.#endpoint!.postMessage({
                /** 本次已消费的字节数，通知对端释放相应的发送额度。 */
                __jyostudioIoPipeAck: bytes
            });
        }
        catch (error) {
            this.fail(error);
        }
    }
    /**
     * 断开并释放端点引用。操作幂等：端点不存在时直接返回；否则先置空引用、清零未确认积压，
     * 尽力向对端发送带 `failed` 标记的关闭控制消息（忽略发送错误），最后按配置优先调用
     * `endpoint.terminate()`，或回退到可选的 `endpoint.close()`。
     * @param failed 为 `true` 表示流因错误终止，会在关闭通知中告知对端异常；为 `false` 表示正常结束或本地释放。
     */
    protected disconnect(failed: boolean): void {
        const endpoint = this.#endpoint;
        if (!endpoint)
            return;
        this.#endpoint = undefined;
        this.#pendingAck = 0;
        try {
            endpoint.postMessage({
                /** 将此消息标记为关闭通知，避免对端按数据帧解析。 */
                __jyostudioIoPipeClose: true,
                /** 区分异常断开和正常关闭。 */
                failed
            });
        }
        catch { /* 已关闭 */ }
        if (this.#terminateOnClose && endpoint.terminate)
            endpoint.terminate();
        else
            endpoint.close?.();
    }
    /**
     * 获取当前绑定的消息端点，可用于查询端点状态或能力；直接操作端点会绕过缓冲与流控。
     * @returns 当前绑定的 `PipeEndpoint`。
     * @throws {Error} 流已被本地释放时抛出。
     */
    public get endpoint(): PipeEndpoint { this.checkOpen(); return this.#endpoint!; }
    /**
     * 创建一个相互连接的双工管道对。优先使用全局 `MessageChannel`，不存在时尝试通过
     * Node 的 `node:worker_threads` 内置模块获取 `MessageChannel`。两端共享同一配置，
     * 其中未显式指定 `highWaterMark` 时默认取 `min(1 MiB, maxBufferSize ?? 4 MiB)`，
     * 使成对管道默认启用发送背压与 ACK；显式传 0 可关闭 ACK。若任一端构造失败，
     * 会关闭两个底层端口再重新抛出异常。
     * @param options 可选的共享流配置，会应用到两端。
     * @returns 由同一新建消息通道两端分别创建并连接好的 `[端口1流, 端口2流]` 二元组。
     * @throws {EvalError} 当前环境既无全局 `MessageChannel` 也无 Node `worker_threads` 实现时抛出。
     * @throws {Error} 端点创建或流初始化失败时抛出，失败前已关闭两个端口。
     */
    public static createPair(options?: PipeStreamOptions): [
        PipeStream,
        PipeStream
    ] {
        let Channel = (globalThis as any).MessageChannel;
        if (!Channel)
            Channel = (globalThis as any).process?.getBuiltinModule?.("node:worker_threads")?.MessageChannel;
        if (!Channel)
            throw new EvalError("当前环境不支持 MessageChannel。");
        const pair = new Channel();
        const config = {
            /** 保留两端共用的缓冲、转移和关闭设置。 */
            ...options,
            /** 默认以 1 MiB 与缓冲上限中的较小者触发背压；显式传 0 则禁用。 */
            highWaterMark: options?.highWaterMark ?? Math.min(1048576, options?.maxBufferSize ?? 4194304)
        };
        try {
            return [new PipeStream(pair.port1, config), new PipeStream(pair.port2, config)];
        }
        catch (error) {
            pair.port1.close();
            pair.port2.close();
            throw error;
        }
    }
}
