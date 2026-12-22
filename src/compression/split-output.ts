import SeekOrigin from "../core/seek-origin.js";
import Stream from "../core/stream.js";
/** 一个 ZIP 卷内的绝对位置。disk 为 0 起始卷号，offset 为卷内字节偏移。 */
export interface ZipDiskPosition {
    /** 卷号（从 0 开始）。 */
    readonly disk: number;
    /** 卷内已写入的字节偏移。 */
    readonly offset: number;
}
/** 分卷/多目标输出器的构造选项，描述卷上限、分卷标记、目标流、扁平单流与原地更新位置。 */
export interface SplitVolumeOutputOptions {
    /** 单个卷允许的最大字节数；null 表示不切分卷。 */
    splitSize: number | null;
    /** splitSize 非 null 时是否在 disk 0 开头写 4 字节分卷标记。 */
    spanningMarker: boolean;
    /** 输出目标流；省略或为空表示收集到内存卷数组。 */
    targets?: readonly Stream[];
    /** 单流 + splitSize 时，把逻辑多卷顺序写入同一个目标流。 */
    flatSingleTarget?: boolean;
    /** 原地 Update：从已有卷的某个位置继续写，不重置此前内容。 */
    initialPosition?: ZipDiskPosition;
    /** 原地 Update 时各原始卷的字节数（含要保留的前缀卷）。 */
    initialVolumeSizes?: readonly number[];
}
/**
 * 构造并返回带指定消息的普通 Error，统一错误工厂入口。
 * @param message 用于构造 Error 的错误消息文本。
 * @returns 携带所给消息的异常对象。
 */
function normalizeError(message: string): Error {
    return new Error(message);
}
/**
 * 把逻辑卷内的字节块拼接到一个精确长度的连续数组中，并校验总长度一致性。
 * @param chunks 按顺序待拼接或输出的字节块列表。
 * @param expectedLength 所有块拼接后应达到的逻辑卷字节数。
 * @returns 包含该卷全部字节的连续数组。
 */
function concatVolumeChunks(chunks: readonly Uint8Array[], expectedLength: number): Uint8Array {
    const output = new Uint8Array(expectedLength);
    let offset = 0;
    for (const chunk of chunks) {
        if (offset + chunk.length > expectedLength) {
            throw new Error("分卷内部块总长度与记录的卷大小不一致。");
        }
        output.set(chunk, offset);
        offset += chunk.length;
    }
    if (offset !== expectedLength) {
        throw new Error("分卷内部块总长度与记录的卷大小不一致。");
    }
    return output;
}
/**
 * 通用分卷/多目标输出器。
 * - 不依赖 ZIP 编码与加密，只按既有 ZIP 分卷规则路由字节。
 * - 本地头/中央头/尾部使用 writeAtomic()（不跨卷）；负载/描述符使用 writeStream()（可跨卷）。
 * - 目标模式不缓存归档，只记录卷大小与位置；collect 模式保留唯一的最终卷数组。
 * - 仅支持同步 Stream 读写；所有位置均为卷内位置，避免混淆全局物理偏移。
 */
export class SplitVolumeOutput {
    /** 单卷允许的最大字节数；null 表示不按大小切卷。 */
    #splitSize: number | null;
    /** 分卷归档是否在首卷写入 4 字节 PK\x07\x08 分卷标记。 */
    #spanningMarker: boolean;
    /** 外部提供的各卷输出目标流；为空时收集到内存卷数组。 */
    #targets: Stream[];
    /** 未提供目标流时是否把输出收集到内存卷数组。 */
    #collect: boolean;
    /** 逻辑多卷是否顺序写入同一个可定位目标流。 */
    #flatSingleTarget: boolean;
    /** 原地更新时的起始卷内坐标。 */
    #initialPosition: ZipDiskPosition | null;
    /** 原地更新时各原始卷的大小，用于保留前缀卷并截断旧尾部。 */
    #initialVolumeSizes: number[] | null;
    /** 当前正在写入的卷号。 */
    #currentDisk = 0;
    /** 当前卷内已写入的字节偏移。 */
    #currentOffset = 0;
    /** 各逻辑卷当前的字节长度。 */
    #volumeSizes: number[] = [];
    /** flatSingleTarget 模式下各逻辑卷在物理流中的全局起始偏移。 */
    #diskGlobalStarts: number[] = [];
    /** flatSingleTarget 模式下唯一物理流的当前写入偏移。 */
    #flatPhysicalOffset = 0;
    /** 各逻辑卷对应的目标流是否已定位或清空、可供写入。 */
    #targetPrepared: boolean[] = [];
    /** collect 模式下各逻辑卷的字节块列表；目标模式为 null。 */
    #chunks: Uint8Array[][] | null = null;
    /** collect 模式下记录的原子写入块及其起点，用于按原位置回填本地头。 */
    #atomicChunks = new Map<string, {
        /** 单个原子写入的独立字节副本。 */
        chunk: Uint8Array;  
        /** 该原子块内下一次允许回填的偏移。 */
        innerOffset: number;
    }>();
    /** finish 后缓存的最终卷数组；仅 collect 模式使用。 */
    #collectedVolumes: Uint8Array[] | null = null;
    /** 编码或解码是否已经进入结束状态。 */
    #finished = false;
    /**
     * 校验分卷、目标流与原地更新参数，初始化输出位置和分卷状态。
     * @param options 分卷大小、分卷标记、目标流、扁平单流与原地更新位置等配置。
     */
    public constructor(options: SplitVolumeOutputOptions) {
        const { splitSize, spanningMarker, targets = [], flatSingleTarget = false, initialPosition, initialVolumeSizes } = options;
        if (splitSize !== null) {
            if (typeof splitSize !== "number" || !Number.isSafeInteger(splitSize) || splitSize <= 0) {
                throw new RangeError("“splitSize”必须是正整数。");
            }
        }
        if (splitSize !== null && spanningMarker && splitSize < 4) {
            throw new RangeError("“splitSize”至少需要 4 字节以容纳分卷标记。");
        }
        const targetList = targets.slice();
        for (const target of targetList) {
            if (!(target instanceof Stream))
                throw new TypeError("“targets”必须是 Stream 数组。");
            if (!target.canWrite)
                throw new EvalError("ZIP 输出流不支持写入。");
        }
        this.#splitSize = splitSize;
        this.#spanningMarker = !!spanningMarker;
        this.#targets = targetList;
        this.#collect = targetList.length === 0;
        this.#flatSingleTarget = !!flatSingleTarget;
        if (this.#flatSingleTarget && targetList.length !== 1) {
            throw new RangeError("flatSingleTarget 需要且只能提供一个目标流。");
        }
        if (this.#collect && flatSingleTarget) {
            throw new RangeError("collect 模式不能同时使用 flatSingleTarget。");
        }
        if (initialPosition !== undefined) {
            if (this.#collect)
                throw new RangeError("collect 模式不支持 initialPosition。");
            if (!Number.isSafeInteger(initialPosition.disk) || initialPosition.disk < 0 || !Number.isSafeInteger(initialPosition.offset) || initialPosition.offset < 0) {
                throw new RangeError("“initialPosition”的 disk/offset 必须为非负安全整数。");
            }
            if (this.#flatSingleTarget && initialPosition.disk !== 0) {
                throw new RangeError("flatSingleTarget 只支持从 disk 0 的 initialPosition 继续写。");
            }
            if (!this.#flatSingleTarget && initialPosition.disk >= targetList.length) {
                throw new RangeError(`“initialPosition.disk”(${initialPosition.disk}) 超出了提供的目标流数量(${targetList.length})。`);
            }
            if (splitSize !== null && initialPosition.offset > splitSize) {
                throw new RangeError("“initialPosition.offset”不能超过 splitSize。");
            }
            this.#initialPosition = {
                /** 从零开始的分卷编号。 */
                disk: initialPosition.disk,
                /** 在当前分卷内的字节偏移量。 */
                offset: initialPosition.offset
            };
            if (initialVolumeSizes !== undefined) {
                if (!Array.isArray(initialVolumeSizes) && !(initialVolumeSizes instanceof Array)) {
                    throw new TypeError("“initialVolumeSizes”必须是数字数组。");
                }
                for (const size of initialVolumeSizes) {
                    if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) {
                        throw new RangeError("“initialVolumeSizes”必须全部是非负安全整数。");
                    }
                }
                if (initialVolumeSizes.length <= initialPosition.disk) {
                    throw new RangeError("“initialVolumeSizes”必须包含 initialPosition.disk 对应的原始卷大小。");
                }
                this.#initialVolumeSizes = Array.from(initialVolumeSizes);
            }
            else if (initialPosition.disk > 0) {
                throw new RangeError("initialPosition.disk 大于 0 时需提供 initialVolumeSizes，以保留前缀卷大小。");
            }
            else {
                this.#initialVolumeSizes = null;
            }
        }
        else {
            this.#initialPosition = null;
            this.#initialVolumeSizes = null;
        }
        this.#currentDisk = initialPosition?.disk ?? 0;
        this.#currentOffset = initialPosition?.offset ?? 0;
        const prefixCount = this.#currentDisk;
        this.#volumeSizes = new Array<number>(this.#currentDisk + 1).fill(0);
        if (initialVolumeSizes) {
            for (let i = 0; i < initialPosition!.disk; i++) {
                this.#volumeSizes[i] = initialVolumeSizes[i];
            }
        }
        this.#volumeSizes[this.#currentDisk] = this.#currentOffset;
        this.#diskGlobalStarts = new Array<number>(this.#currentDisk + 1).fill(0);
        this.#targetPrepared = new Array<boolean>(Math.max(targetList.length, this.#currentDisk + 1)).fill(false);
        if (this.#collect) {
            this.#chunks = Array.from({
                /** 保留的前缀卷数加上当前写入卷。 */
                length: prefixCount + 1
            },
                /**
                 * 给每个逻辑卷单独分配块列表。
                 * @returns 空的卷内字节块列表。
                 */
                () => []
            );
        }
        if (this.#flatSingleTarget) {
            this.#flatPhysicalOffset = this.#currentOffset;
        }
        if (this.#splitSize !== null && this.#spanningMarker && this.#initialPosition === null) {
            this.writeStream(Uint8Array.from([0x50, 0x4B, 0x07, 0x08]));
        }
    }
    /**
     * 是否收集到内存卷数组（没有提供目标流）。
     * @returns 未指定输出流、由内存收集各卷时为 true。
     */
    public get collecting(): boolean { return this.#collect; }
    /**
     * 当前写入位置（卷内坐标）。
     * @returns 当前卷号与下一次写入的卷内字节偏移。
     */
    public get currentPosition(): ZipDiskPosition {
        return {
            /** 卷号（从 0 开始）。 */
            disk: this.#currentDisk,
            /** 卷内已写入的字节偏移。 */
            offset: this.#currentOffset
        };
    }
    /**
     * 目前已建立的逻辑卷数量（包含原地更新保留的前缀卷）。
     * @returns 当前卷号加一。
     */
    public get usedVolumeCount(): number {
        return this.#currentDisk + 1;
    }
    /**
     * 各逻辑卷当前字节数（副本）。
     * @returns 按卷号排列的长度快照，单位为字节。
     */
    public get volumeSizes(): readonly number[] {
        return this.#volumeSizes.slice();
    }
    /**
     * 检查是否能回填已经写出的本地文件头。
     * @returns 使用内存卷或所有目标流均可定位时为 true。
     */
    public get canPatch(): boolean {
        if (this.#collect)
            return true;
        if (this.#flatSingleTarget)
            return this.#targets[0]?.canSeek === true;
        return this.#targets.length > 0 && this.#targets.every(
            /**
             * 检查目标流能否回填卷内数据。
             * @param target 当前目标流。
             * @returns 该流可定位时为真。
             */
            target => target.canSeek
        );
    }
    /**
     * 预测一个原子写入将落到的卷位置而不产生任何输出；若当前卷剩余空间不足则返回下一卷起点。
     * @param length 计划以原子方式写入的字节数。
     * @returns 满足完整写入要求的起始卷号与卷内偏移。
     */
    public nextAtomicPosition(length: number): ZipDiskPosition {
        if (!Number.isSafeInteger(length) || length < 0) {
            throw new RangeError("原子块长度必须为非负安全整数。");
        }
        if (this.#splitSize !== null) {
            if (length > this.#splitSize) {
                throw new RangeError(`“splitSize”(${this.#splitSize}) 太小，无法容纳 ${length} 字节的 ZIP 头部/目录记录。`);
            }
            if (this.#currentOffset > 0 && this.#currentOffset + length > this.#splitSize) {
                return {
                    /** 卷号（从 0 开始）。 */
                    disk: this.#currentDisk + 1,
                    /** 卷内已写入的字节偏移。 */
                    offset: 0
                };
            }
        }
        return {
            /** 卷号（从 0 开始）。 */
            disk: this.#currentDisk,
            /** 卷内已写入的字节偏移。 */
            offset: this.#currentOffset
        };
    }
    /**
     * 写出可跨卷切分的流式字节（条目负载、加密前缀或数据描述符），逐卷填充直至写完。
     * @param bytes 可跨卷切分的负载、加密前缀或数据描述符字节。
     */
    public writeStream(bytes: Uint8Array): void {
        if (!(bytes instanceof Uint8Array))
            throw new TypeError("待写入数据必须是 Uint8Array。");
        if (bytes.length === 0)
            return;
        let position = 0;
        while (position < bytes.length) {
            if (this.#splitSize !== null && this.#currentOffset >= this.#splitSize) {
                this.#rotate();
            }
            const take = this.#splitSize === null
                ? bytes.length - position
                : Math.min(this.#splitSize - this.#currentOffset, bytes.length - position);
            if (take <= 0) {
                this.#rotate();
                continue;
            }
            this.#emit(this.#currentDisk, bytes, position, position + take);
            position += take;
            this.#currentOffset += take;
            this.#volumeSizes[this.#currentDisk] = this.#currentOffset;
        }
    }
    /**
     * 写出不可跨卷的原子块（本地头、中央目录项或结束记录）；必要时先切到新卷并返回其卷内位置。
     * @param bytes 不可跨卷的本地头、中央目录项或结束记录字节。
     * @returns 实际写入的首字节所在的卷号与卷内偏移。
     */
    public writeAtomic(bytes: Uint8Array): ZipDiskPosition {
        if (!(bytes instanceof Uint8Array))
            throw new TypeError("待写入数据必须是 Uint8Array。");
        if (bytes.length === 0)
            return this.currentPosition;
        const predicted = this.nextAtomicPosition(bytes.length);
        if (predicted.disk !== this.#currentDisk)
            this.#rotate();
        const position: ZipDiskPosition = {
            /** 卷号（从 0 开始）。 */
            disk: this.#currentDisk,
            /** 卷内已写入的字节偏移。 */
            offset: this.#currentOffset
        };
        this.#emit(this.#currentDisk, bytes, 0, bytes.length, true);
        this.#currentOffset += bytes.length;
        this.#volumeSizes[this.#currentDisk] = this.#currentOffset;
        return position;
    }
    /**
     * 在卷内指定偏移回填此前写出的字段，校验目标可回填并恢复原写入位置。
     * @param disk 要回填的卷号（从 0 开始）。
     * @param offset 回填位置在该卷内的字节偏移。
     * @param bytes 要写入的新字段字节。
     */
    public patch(disk: number, offset: number, bytes: Uint8Array): void {
        if (!(bytes instanceof Uint8Array))
            throw new TypeError("回填数据必须是 Uint8Array。");
        if (!Number.isSafeInteger(disk) || disk < 0 || !Number.isSafeInteger(offset) || offset < 0) {
            throw new RangeError("回填位置必须为非负安全整数。");
        }
        if (!this.canPatch)
            throw new EvalError("当前输出目标不支持回填。");
        const key = `${disk}:${offset}`;
        if (this.#collect) {
            const entry = this.#atomicChunks.get(key);
            if (!entry)
                throw new RangeError("回填目标不是此前写入的原子块起点。");
            if (entry.innerOffset + bytes.length > entry.chunk.length) {
                throw new RangeError("回填数据超出原原子块长度。");
            }
            entry.chunk.set(bytes, entry.innerOffset);
            return;
        }
        if (this.#flatSingleTarget) {
            if (disk >= this.#diskGlobalStarts.length)
                throw new RangeError("回填卷号超出范围。");
            const target = this.#targets[0];
            const physical = this.#diskGlobalStarts[disk] + offset;
            const data = readableBytes(bytes, 0, bytes.length);
            target.seek(physical, SeekOrigin.begin);
            target.write(data, 0, data.length);
            target.seek(this.#flatPhysicalOffset, SeekOrigin.begin);
            return;
        }
        const target = this.#targets[disk];
        if (!target)
            throw new RangeError("回填卷号超出目标流数量。");
        if (!this.#targetPrepared[disk])
            throw new RangeError("回填目标卷尚未写入。");
        const data = readableBytes(bytes, 0, bytes.length);
        const restore = this.#volumeSizes[disk] ?? 0;
        target.seek(offset, SeekOrigin.begin);
        target.write(data, 0, data.length);
        target.seek(restore, SeekOrigin.begin);
    }
    /** 刷新当前已使用的目标流。 */
    public flush(): void {
        if (this.#collect)
            return;
        if (this.#flatSingleTarget) {
            const target = this.#targets[0];
            if (target && this.#targetPrepared[0])
                target.flush();
            return;
        }
        for (let disk = 0; disk < this.#targets.length; disk++) {
            if (!this.#targetPrepared[disk])
                continue;
            this.#targets[disk].flush();
        }
    }
    /**
     * 完成输出：
     * - collect 模式返回最终卷数组（唯一的整档表示），并释放内部 chunk 列表；
     * - 目标模式刷新并截断已使用卷（原地更新还会清空旧尾部卷），返回 null。
     * @returns 收集模式下的最终卷数组；写入目标流时为 null。
     */
    public finish(): Uint8Array[] | null {
        if (this.#finished)
            return this.#collectedVolumes;
        this.#finished = true;
        if (this.#collect) {
            const chunks = this.#chunks!;
            const volumes: Uint8Array[] = [];
            for (let disk = 0; disk < chunks.length; disk++) {
                const volume = concatVolumeChunks(chunks[disk], this.#volumeSizes[disk] ?? 0);
                volumes.push(volume);
                chunks[disk] = [];
            }
            this.#chunks = null;
            this.#atomicChunks.clear();
            this.#collectedVolumes = volumes;
            return volumes;
        }
        if (this.#flatSingleTarget) {
            const target = this.#targets[0];
            if (this.#targetPrepared[0]) {
                if (target.canSeek) {
                    target.seek(this.#flatPhysicalOffset, SeekOrigin.begin);
                    target.setLength(this.#flatPhysicalOffset);
                }
                target.flush();
            }
            return null;
        }
        const initialDisk = this.#initialPosition?.disk ?? 0;
        if (this.#initialPosition !== null && this.#initialVolumeSizes !== null) {
            const oldLastDisk = this.#initialVolumeSizes.length - 1;
            for (let disk = initialDisk; disk <= Math.max(this.#currentDisk, oldLastDisk); disk++) {
                const target = this.#targets[disk];
                if (!target)
                    continue;
                if (disk <= this.#currentDisk) {
                    const shouldTouch = disk === initialDisk || this.#targetPrepared[disk];
                    if (!shouldTouch)
                        continue;
                    const length = this.#volumeSizes[disk] ?? 0;
                    if (target.canSeek) {
                        target.seek(length, SeekOrigin.begin);
                        target.setLength(length);
                    }
                    if (this.#targetPrepared[disk]) {
                        target.flush();
                    }
                }
                else {
                    // 原档案中位于新输出尾部之后的旧中央目录/尾部卷，清空避免残留。
                    if (target.canSeek) {
                        target.seek(0, SeekOrigin.begin);
                        target.setLength(0);
                    }
                    this.#volumeSizes[disk] = 0;
                    target.flush();
                }
            }
            this.#volumeSizes.length = this.#currentDisk + 1;
            return null;
        }
        for (let disk = 0; disk <= this.#currentDisk; disk++) {
            if (!this.#targetPrepared[disk])
                continue;
            const target = this.#targets[disk];
            const length = this.#volumeSizes[disk] ?? 0;
            if (target.canSeek) {
                target.seek(length, SeekOrigin.begin);
                target.setLength(length);
            }
            target.flush();
        }
        return null;
    }
    /**
     * 返回当前已写内容的卷数组快照，供显式 encrypt 降级等场景使用。
     * 正常流式路径不应调用本方法；目标不可 seek/read 时返回 null。
     * @returns 当前各卷的内容快照；无法读取时为 null。
     */
    public snapshotVolumes(): Uint8Array[] | null {
        if (this.#collect) {
            if (this.#collectedVolumes !== null)
                return this.#collectedVolumes.slice();
            const chunks = this.#chunks;
            if (!chunks)
                return null;
            const volumes: Uint8Array[] = [];
            for (let disk = 0; disk < chunks.length; disk++) {
                volumes.push(concatVolumeChunks(chunks[disk], this.#volumeSizes[disk] ?? 0));
            }
            return volumes;
        }
        return this.#readTargetVolumes();
    }
    /**
     * 读取已完成的输出卷（目标模式）；不可读时返回 null。
     * @returns 按卷号排列的输出内容；不能回读时为 null。
     */
    public readBackVolumes(): Uint8Array[] | null {
        if (this.#collect) {
            return this.#collectedVolumes ?? null;
        }
        return this.#readTargetVolumes();
    }
    /**
     * 读取目标流中已写出的各逻辑卷字节；目标不可定位或不可读时返回 null。
     * @returns 拆分出的逻辑卷数据；目标不可读或不可定位时为 null。
     */
    #readTargetVolumes(): Uint8Array[] | null {
        if (this.#flatSingleTarget) {
            const target = this.#targets[0];
            if (!target || !target.canSeek || !target.canRead)
                return null;
            let savedPosition: number;
            try {
                savedPosition = target.position;
            }
            catch {
                return null;
            }
            try {
                const volumes: Uint8Array[] = [];
                for (let disk = 0; disk <= this.#currentDisk; disk++) {
                    const length = this.#volumeSizes[disk] ?? 0;
                    const bytes = new Uint8Array(length);
                    target.seek(this.#diskGlobalStarts[disk] ?? 0, SeekOrigin.begin);
                    let got = 0;
                    while (got < length) {
                        const n = target.read(bytes, got, length - got);
                        if (n <= 0)
                            return null;
                        got += n;
                    }
                    volumes.push(bytes);
                }
                return volumes;
            }
            catch {
                return null;
            }
            finally {
                try {
                    target.seek(savedPosition, SeekOrigin.begin);
                }
                catch { /* 流可能已关闭。 */ }
            }
        }
        const volumes: Uint8Array[] = [];
        const savedPositions: number[] = [];
        for (let disk = 0; disk <= this.#currentDisk; disk++) {
            const target = this.#targets[disk];
            if (!target || !target.canSeek || !target.canRead)
                return null;
            try {
                savedPositions.push(target.position);
            }
            catch {
                return null;
            }
        }
        try {
            for (let disk = 0; disk <= this.#currentDisk; disk++) {
                const target = this.#targets[disk];
                const length = this.#volumeSizes[disk] ?? 0;
                const bytes = new Uint8Array(length);
                target.seek(0, SeekOrigin.begin);
                let got = 0;
                while (got < length) {
                    const n = target.read(bytes, got, length - got);
                    if (n <= 0)
                        return null;
                    got += n;
                }
                volumes.push(bytes);
            }
            return volumes;
        }
        catch {
            return null;
        }
        finally {
            for (let disk = 0; disk < savedPositions.length; disk++) {
                try {
                    this.#targets[disk].seek(savedPositions[disk], SeekOrigin.begin);
                }
                catch { /* 流可能已关闭。 */ }
            }
        }
    }
    /** 切换到下一个逻辑卷，重置卷内偏移并推进卷大小、收集块或扁平物理偏移状态。 */
    #rotate(): void {
        this.#currentDisk++;
        this.#currentOffset = 0;
        this.#volumeSizes.push(0);
        if (this.#collect) {
            this.#chunks!.push([]);
        }
        else if (this.#flatSingleTarget) {
            this.#diskGlobalStarts.push(this.#flatPhysicalOffset);
        }
        else {
            // 新目标流延迟到首次写入时重置，未使用的额外目标流保持原样。
        }
        if (this.#targetPrepared.length <= this.#currentDisk) {
            this.#targetPrepared.push(false);
        }
    }
    /**
     * 在首次写入某卷前准备目标流：清空新建目标或定位到原地更新起点。
     * @param disk 即将首次写入的卷号。
     */
    #prepareTarget(disk: number): void {
        if (this.#targetPrepared[disk])
            return;
        if (this.#collect) {
            this.#targetPrepared[disk] = true;
            return;
        }
        if (this.#flatSingleTarget) {
            if (disk !== 0) {
                // 逻辑新卷仍复用同一物理流：位置已在前一卷末尾，不能重置/截断。
                this.#targetPrepared[disk] = true;
                return;
            }
            const target = this.#targets[0];
            if (!target)
                throw normalizeError("分卷输出缺少目标流。");
            if (this.#initialPosition !== null) {
                if (!target.canSeek)
                    throw new EvalError("原地更新目标流必须支持查找。");
                target.seek(this.#initialPosition.offset, SeekOrigin.begin);
            }
            else if (target.canSeek) {
                target.seek(0, SeekOrigin.begin);
                target.setLength(0);
            }
            this.#targetPrepared[disk] = true;
            return;
        }
        const target = this.#targets[disk];
        if (!target) {
            throw normalizeError(`分卷输出需要 ${disk + 1} 个目标流，但仅提供了 ${this.#targets.length} 个。`);
        }
        const isInitialDisk = this.#initialPosition !== null && disk === this.#initialPosition.disk;
        if (isInitialDisk) {
            if (!target.canSeek)
                throw new EvalError("原地更新目标流必须支持查找。");
            target.seek(this.#initialPosition!.offset, SeekOrigin.begin);
        }
        else if (target.canSeek) {
            target.seek(0, SeekOrigin.begin);
            target.setLength(0);
        }
        this.#targetPrepared[disk] = true;
    }
    /**
     * 把指定字节区间写到目标卷，或追加到 collect 模式的内存块列表；原子块额外记录回填起点。
     * @param disk 目标逻辑卷号。
     * @param bytes 原始字节数组。
     * @param start 本次写出区间的起始偏移（含）。
     * @param end 本次写出区间的结束偏移（不含）。
     * @param atomic 是否作为不可跨卷的原子块记录。
     */
    #emit(disk: number, bytes: Uint8Array, start: number, end: number, atomic: boolean = false): void {
        const length = end - start;
        if (length === 0)
            return;
        if (this.#collect) {
            const copy = bytes.slice(start, end);
            this.#chunks![disk].push(copy);
            if (atomic) {
                this.#atomicChunks.set(`${disk}:${this.#currentOffset}`, {
                    /** 单个原子写入的独立字节副本。 */
                    chunk: copy,
                    /** 该原子块内下一次允许回填的偏移。 */
                    innerOffset: 0
                });
            }
            return;
        }
        this.#prepareTarget(disk);
        const target = this.#targets[this.#flatSingleTarget ? 0 : disk];
        if (!target)
            throw normalizeError("分卷输出缺少目标流。");
        const data = readableBytes(bytes, start, end);
        target.write(data, 0, data.length);
        if (this.#flatSingleTarget)
            this.#flatPhysicalOffset += length;
    }
}
/**
 * 把字节区间整理为可独立读取的视图，规避部分 MemoryStream 对非零 byteOffset 视图的复制差异。
 * @param bytes 原始字节数组。
 * @param start 视图起始偏移（含）。
 * @param end 视图结束偏移（不含）。
 * @returns 覆盖完整缓冲区时为原数组，否则为指定区间的独立副本。
 */
function readableBytes(bytes: Uint8Array, start: number, end: number): Uint8Array {
    if (start === 0 && end === bytes.length && bytes.byteOffset === 0 && bytes.buffer.byteLength === bytes.byteLength) {
        return bytes;
    }
    // 该库部分 MemoryStream 实现对带非零 byteOffset 的视图按底层 buffer 偏移复制，这里统一给独立视图。
    return bytes.slice(start, end);
}
