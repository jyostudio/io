/**
 * 按需分配的链式字节分段。
 * 每条小消息共用一个尾段，避免为每份数据单独分配缓冲区；当头部数据被完全读空时，
 * 该段会从队列头部摘除，不再作为备用空间保留。分段仅在单线程事件循环中由所属队列访问，自身不做同步。
 */
class Segment {
    /**
     * 该分段持有的定长字节存储区，写入位置由 `end` 限定，读取位置由 `start` 限定。
     */
    readonly bytes: Uint8Array;
    /**
     * 分段内下一个待读取字节的下标；已读过的前缀不会被再次读取。
     */
    start = 0;
    /**
     * 分段内下一个可写入字节的下标，同时也是分段中有效数据的结束边界。
     */
    end = 0;
    /**
     * 链表中下一个分段；为空表示当前分段是队列尾段。
     */
    next?: Segment;
    /**
     * 创建一个拥有独立定长字节缓冲区的分段。
     * @param size 分段缓冲区的字节容量，必须为正整数。
     */
    constructor(size: number) { this.bytes = new Uint8Array(size); }
}
/**
 * 带总字节上限的链式 FIFO 字节队列。
 * 数据按推入顺序从队头读出；每个分段按需分配，读取时释放已耗尽的分段引用，避免长连接长期占用多余缓冲。
 * 队列上限针对尚未读出的总字节数，超限推入会整体拒绝且不改变现有数据。
 * 非线程安全：跨 Worker 或并发异步任务共享时须由调用方串行化访问。
 */
export class ByteQueue {
    /**
     * 队头分段，即最早推入且仍有未读数据的分段；队列为空时为空。
     */
    #head?: Segment;
    /**
     * 队尾分段，新数据追加到该分段末尾；队列为空时为空。
     */
    #tail?: Segment;
    /**
     * 当前队列中尚未读出的有效字节总数，用于长度查询和上限检查。
     */
    #size = 0;
    /**
     * 创建指定分段大小与总容量上限的字节队列。
     * @param segmentSize 每个新分配分段的字节容量，决定按需扩容的粒度。
     * @param limit 队列允许缓存的最大未读字节数。
     */
    constructor(private readonly segmentSize: number, private readonly limit: number) { }
    /**
     * 获取当前尚未读出的有效字节总数。
     * @returns 队列中缓存的字节数。
     */
    get length(): number { return this.#size; }
    /**
     * 将一段字节按顺序追加到队尾；不足一个分段的数据会写入当前尾段的剩余空间，
     * 尾段写满后按需创建新分段。若追加后将超过总上限，则抛出异常且队列保持原状。
     * @param bytes 要追加的源字节数组；不会被队列持有，数据会被复制进内部缓冲区。
     * @throws {RangeError} 追加后总字节数超过构造时设置的 `limit` 时抛出。
     */
    push(bytes: Uint8Array): void {
        if (bytes.length > this.limit - this.#size)
            throw new RangeError("接收缓冲区超过上限。");
        for (let at = 0; at < bytes.length;) {
            let tail = this.#tail;
            if (!tail || tail.end === tail.bytes.length) {
                const next = new Segment(this.segmentSize);
                if (tail)
                    tail.next = next;
                else
                    this.#head = next;
                this.#tail = tail = next;
            }
            const n = Math.min(bytes.length - at, tail.bytes.length - tail.end);
            tail.bytes.set(bytes.subarray(at, at + n), tail.end);
            tail.end += n;
            at += n;
            this.#size += n;
        }
    }
    /**
     * 从队头最多读取 `count` 个字节并写入目标数组的指定偏移处。
     * 会跨多个分段连续读取，读空的头段会被摘除并释放引用；若可读数据不足则只返回实际读到的字节数。
     * @param target 接收读出数据的目标字节数组。
     * @param offset 目标数组中开始写入的下标。
     * @param count 本次最多读取的字节数。
     * @returns 实际读取并写入的字节数。
     */
    read(target: Uint8Array, offset: number, count: number): number {
        let total = 0;
        while (this.#head && total < count) {
            const head = this.#head;
            const n = Math.min(count - total, head.end - head.start);
            target.set(head.bytes.subarray(head.start, head.start + n), offset + total);
            head.start += n;
            total += n;
            this.#size -= n;
            if (head.start === head.end) {
                this.#head = head.next;
                if (!this.#head)
                    this.#tail = undefined;
            }
        }
        return total;
    }
    /**
     * 丢弃队列中的全部未读数据并释放所有分段引用，将长度归零。
     * 不修改调用方已持有的其他缓冲区。
     */
    clear(): void {
        this.#head = this.#tail = undefined;
        this.#size = 0;
    }
}
