import MessageStream, { type MessageStreamOptions } from "./message-stream.js";
/**
 * WebSocket 字节流配置，在消息流有界缓冲与背压选项之上增加二进制帧接收类型。
 */
export interface NetworkStreamOptions extends MessageStreamOptions {
    /**
     * 请求 WebSocket 接收二进制帧时交付的数据类型：`"arraybuffer"`（默认）或 `"blob"`。
     * 若底层套接字的 `binaryType` 只读导致设置失败，适配器会忽略该错误并继续接收现有类型。
     */
    binaryType?: "arraybuffer" | "blob";
}
/**
 * 把 WebSocket 适配为有界消息字节流的双工流。入站 `message` 数据进入消息流的接收缓冲，
 * 受 `maxBufferSize`、`highWaterMark`、待处理队列等配置约束；`read` 仅消费已缓冲字节，
 * `readAsync` 等待新数据或 EOF。发送由 `bufferedAmount` 作为底层积压参与背压判断，
 * 轮询模式会定时重试被暂停的写入。套接字 `close` 产生正常 EOF（允许排空缓冲），
 * `error` 使流出错清空缓冲；本地释放或失败会关闭套接字（正常关闭码 1000，失败码 4001）。
 */
export default class NetworkStream extends MessageStream {
    /**
     * 当前绑定的 WebSocket；初始化时若套接字已经关闭仍会保留至释放，断开或本地释放后置为 `undefined`。
     */
    #socket?: WebSocket;
    /**
     * 在已创建或已连接的 WebSocket 上建立字节流适配。构造器会校验套接字接口、请求设置
     * `binaryType`，并监听 `message`、`close`、`error` 事件；若套接字初始 `readyState` 已为
     * `CLOSED`（3），立即以正常结束状态初始化而不注册监听。监听注册失败时会先结束流再抛出错误。
     * @param socket 要适配的 WebSocket；须提供 `send`、`addEventListener` 与 `removeEventListener`。
     * @param options 接收缓冲、背压、待处理队列、分段与 `binaryType` 配置。
     * @throws {TypeError} `socket` 为空或缺少必要接口时抛出。
     * @throws {Error} 监听注册过程中抛出的错误会在结束流后重新抛出。
     */
    constructor(socket: WebSocket, options: NetworkStreamOptions = {}) {
        super(options, true);
        if (!socket || typeof socket.send !== "function" || typeof socket.addEventListener !== "function" || typeof socket.removeEventListener !== "function") {
            throw new TypeError("需要可移除事件监听器的 WebSocket。");
        }
        this.#socket = socket;
        if (socket.readyState === 3) {
            this.end();
            return;
        }
        try {
            socket.binaryType = options.binaryType ?? "arraybuffer";
        }
        catch { /* 只读实现仍可接收 Blob */ }
        try {
            this.listen(socket, "message", /** 将消息载荷送入接收队列。 @param event 携带二进制数据的消息事件。 */ event => this.receive(event.data));
            this.listen(socket, "close", /** 将对端关闭视为正常结束，允许排空已收到的数据。 */ () => this.end());
            this.listen(socket, "error",
                /** 记录连接故障并终止等待中的操作。 @param event 套接字报告的错误事件。 */
                event => this.fail(event.error ?? new Error("WebSocket 连接错误。")));
        }
        catch (error) {
            this.end();
            throw error;
        }
    }
    /**
     * 创建 WebSocket 并等待其打开，返回已建立监听的 `NetworkStream`。若套接字已经处于
     * `OPEN`（1）则无需等待；若仍在 `CONNECTING`（0），临时监听 `open`、`error`、`close`
     * 直到成功或失败，并确保移除这些临时监听。连接未成功打开、或打开前后状态不再是 `OPEN` 时，
     * 会先释放流再抛出错误；顶层异常路径还会尽力关闭尚未进入关闭流程的套接字。
     * @param url 要连接的 WebSocket 地址。
     * @param protocols 可选的子协议名称或名称数组。
     * @param options 传给 `NetworkStream` 的流配置。
     * @returns 在套接字打开且适配流可用后兑现的 Promise。
     * @throws {EvalError} 当前运行环境不提供全局 `WebSocket` 时抛出。
     * @throws {Error} 连接报错、提前关闭、最终状态不是 `OPEN` 或构造适配器失败时抛出。
     */
    public static async connect(url: string | URL, protocols?: string | string[], options?: NetworkStreamOptions): Promise<NetworkStream> {
        if (!globalThis.WebSocket)
            throw new EvalError("当前环境不支持 WebSocket。");
        const socket = new WebSocket(url, protocols);
        try {
            const stream = new NetworkStream(socket, options);
            if (socket.readyState === 0)
                await new Promise<void>(
                    /**
                     * 等待套接字打开，连接失败时清除临时监听。
                     * @param resolve 连接成功后结束等待。
                     * @param reject 连接报错或提前关闭时报告失败。
                     */
                    (resolve, reject) => {
                        /**
                         * 移除等待连接期间注册的三个临时监听器，避免成功或失败后继续占用套接字。
                         */
                        const cleanup = () => {
                            socket.removeEventListener("open", opened);
                            socket.removeEventListener("error", failed);
                            socket.removeEventListener("close", failed);
                        };
                        /**
                         * 套接字打开事件的回调：清理临时监听并兑现连接等待。
                         */
                        const opened = () => { cleanup(); resolve(); };
                        /**
                         * 套接字错误或关闭事件的回调：清理临时监听并以统一连接失败错误拒绝等待。
                         */
                        const failed = () => { cleanup(); reject(new Error("WebSocket 连接失败。")); };
                        socket.addEventListener("open", opened);
                        socket.addEventListener("error", failed);
                        socket.addEventListener("close", failed);
                    });
            if (socket.readyState !== 1) {
                stream.close();
                throw new Error("WebSocket 连接已关闭。");
            }
            return stream;
        }
        catch (error) {
            if (socket.readyState < 2)
                socket.close();
            throw error;
        }
    }
    /**
     * 获取当前绑定的 WebSocket，可用于查询 `readyState`、协议或扩展等信息；直接绕过流接口
     * 操作套接字会破坏缓冲与背压状态。
     * @returns 当前绑定的 WebSocket 实例。
     * @throws {Error} 流已被本地释放时抛出。
     */
    public get socket(): WebSocket { this.checkOpen(); return this.#socket!; }
    /**
     * 判断底层套接字是否可写入；仅在已绑定且 `readyState` 为 `OPEN`（1，缺失时按 1 处理）时为真。
     * @returns 底层套接字可接受发送时为 `true`。
     */
    protected writable(): boolean { return !!this.#socket && (this.#socket.readyState ?? 1) === 1; }
    /**
     * 报告 WebSocket 已排入发送队列但尚未发送到网络的字节数，即 `bufferedAmount`，用于发送背压。
     * @returns 底层发送积压字节数；尚未绑定套接字时为 0。
     */
    protected backlog(): number { return this.#socket?.bufferedAmount ?? 0; }
    /**
     * 通过 WebSocket 发送一份二进制字节快照。消息流已保证数据是独立的 `Uint8Array` 副本，
     * 发送是否立即完成由套接字决定，可通过 `bufferedAmount` 观察积压。
     * @param data 已复制、长度大于 0 的待发送二进制数据块。
     */
    protected send(data: Uint8Array): void { this.#socket!.send(data as Uint8Array<ArrayBuffer>); }
    /**
     * 解绑并关闭底层 WebSocket。先清空引用避免重复关闭，再仅在套接字尚未进入关闭/已关闭
     * 状态（`readyState < 2`）时调用 `close()`：失败路径使用关闭码 4001 与原因“流发生错误”，
     * 正常路径使用关闭码 1000 与空原因。
     * @param failed 为 `true` 表示流因故障终止，使用错误关闭码；为 `false` 表示正常结束或释放。
     */
    protected disconnect(failed: boolean): void {
        const socket = this.#socket;
        this.#socket = undefined;
        if (socket && (socket.readyState ?? 1) < 2)
            socket.close(failed ? 4001 : 1000, failed ? "流发生错误" : "");
    }
}
