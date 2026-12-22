/**
 * 带总字节上限的链式 FIFO 字节队列。
 * 数据按推入顺序从队头读出；每个分段按需分配，读取时释放已耗尽的分段引用，避免长连接长期占用多余缓冲。
 * 队列上限针对尚未读出的总字节数，超限推入会整体拒绝且不改变现有数据。
 * 非线程安全：跨 Worker 或并发异步任务共享时须由调用方串行化访问。
 */
export declare class ByteQueue {
    #private;
    private readonly segmentSize;
    private readonly limit;
    /**
     * 创建指定分段大小与总容量上限的字节队列。
     * @param segmentSize 每个新分配分段的字节容量，决定按需扩容的粒度。
     * @param limit 队列允许缓存的最大未读字节数。
     */
    constructor(segmentSize: number, limit: number);
    /**
     * 获取当前尚未读出的有效字节总数。
     * @returns 队列中缓存的字节数。
     */
    get length(): number;
    /**
     * 将一段字节按顺序追加到队尾；不足一个分段的数据会写入当前尾段的剩余空间，
     * 尾段写满后按需创建新分段。若追加后将超过总上限，则抛出异常且队列保持原状。
     * @param bytes 要追加的源字节数组；不会被队列持有，数据会被复制进内部缓冲区。
     * @throws {RangeError} 追加后总字节数超过构造时设置的 `limit` 时抛出。
     */
    push(bytes: Uint8Array): void;
    /**
     * 从队头最多读取 `count` 个字节并写入目标数组的指定偏移处。
     * 会跨多个分段连续读取，读空的头段会被摘除并释放引用；若可读数据不足则只返回实际读到的字节数。
     * @param target 接收读出数据的目标字节数组。
     * @param offset 目标数组中开始写入的下标。
     * @param count 本次最多读取的字节数。
     * @returns 实际读取并写入的字节数。
     */
    read(target: Uint8Array, offset: number, count: number): number;
    /**
     * 丢弃队列中的全部未读数据并释放所有分段引用，将长度归零。
     * 不修改调用方已持有的其他缓冲区。
     */
    clear(): void;
}
//# sourceMappingURL=byte-queue.d.ts.map