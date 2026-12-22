import overload from "@jyostudio/overload";
import { checkSetterType } from "@jyostudio/overload/decorator";
import BufferHelper from "../internal/buffer.js";
import SeekOrigin from "./seek-origin.js";
import Stream from "./stream.js";
import { hideStaticOverloads } from "../internal/utils.js";
/**
 * 基于内存字节数组的可查找、可读写流。
 * 支持两种底层存储模式：一种是可扩展模式，流自行持有 `Uint8Array` 并按需扩容（容量以 256 字节为下限翻倍增长，最终受约 2GB 的 `MAX_BYTE_ARRAY_LENGTH` 上限约束）；
 * 另一种是固定包装模式，直接读写调用方提供的 `Uint8Array` 或其中一段区域，不复制数据且长度固定。
 * 资源释放：调用 `close()` 或 `[Symbol.dispose]()` 会释放内部缓冲区的强引用并把容量、长度归零，再交给基类把实例成员替换为抛错访问器，使底层数组可被垃圾回收且实例不可继续使用；已通过 `getBuffer()` 获取的数组引用仍归调用方所有，不会被清空或置零。
 * 并发语义：实例的读写位置、长度与容量均为可变共享状态，不做锁或原子保护；多个异步流程不得并发操作同一实例，也不得在扩容后继续使用旧的 `getBuffer()` 数组引用。
 */
export default class MemoryStream extends Stream {
    /**
     * 流逻辑位置与长度允许的最大数值，取 JavaScript 可安全表示的最大整数。
     */
    static #MEM_STREAM_MAX_LENGTH = Number.MAX_SAFE_INTEGER;
    /**
     * 单个字节数组可分配的最大字节数（`0x7FFFFFC7`），用于限制扩容容量。
     */
    static #MAX_BYTE_ARRAY_LENGTH = 0x7FFFFFC7;
    /**
     * 当前持有的底层字节数组；可扩展模式扩容时会整体替换，固定模式直接引用调用方传入的数组。
     */
    #buffer: Uint8Array | null = null;
    /**
     * 流内部的绝对读取/写入游标（已包含 `#origin` 偏移）；对外暴露的 `position` 为相对起始偏移的值。
     */
    #position = 0;
    /**
     * 有效数据的绝对结束位置（已包含 `#origin` 偏移）；对外暴露的 `length` 为相对起始偏移的长度。
     */
    #length = 0;
    /**
     * 已分配缓冲区的绝对容量（已包含 `#origin` 偏移）；固定模式下等于区域结束位置，可扩展模式下可调整。
     */
    #capacity = 0;
    /**
     * 是否允许写入；构造为只读包装或释放后为 `false`。
     */
    #writable = false;
    /**
     * 容量是否允许重新分配；由 `Uint8Array` 包装创建的固定长度流为 `false`。
     */
    #expandable = false;
    /**
     * 是否允许通过 `getBuffer()` 公开返回底层数组；由公开可见缓冲区构造的流为 `true`。
     */
    #exposable = false;
    /**
     * 流在底层数组中的绝对起始下标；固定模式包装数组的一段区域时等于传入的 `index`，否则为 0。
     */
    #origin = 0;
    /**
     * 流当前是否处于打开状态；关闭或释放后为 `false`，并影响可读、可查找能力。
     */
    #isOpen = false;
    /**
     * 指示当前流是否支持读取；构造完成后到释放前始终可读。释放时该属性会被替换为抛错访问器，不再返回布尔值。
     * @returns 流处于打开状态时为 `true`。
     */
    public get canRead() {
        return this.#isOpen;
    }
    /**
     * 指示当前流是否支持定位（查找）；内存流在有效生命周期内始终支持定位，释放后访问该属性会抛出已释放异常。
     * @returns 流处于打开状态时为 `true`。
     */
    public get canSeek() {
        return this.#isOpen;
    }
    /**
     * 指示当前流是否支持写入；只有处于打开状态且以可写模式创建时为 `true`，释放后访问该属性会抛出已释放异常。
     * @returns 可写且未释放时为 `true`，否则为 `false`。
     */
    public get canWrite() {
        return this.#isOpen && this.#writable;
    }
    /**
     * 获取流中有效数据的长度（以字节为单位），不包含 `#origin` 之前的前缀区域。
     * @returns 相对流起始位置的当前逻辑长度。
     */
    public get length() {
        return this.#length - this.#origin;
    }
    /**
     * 获取分配给该流的可用缓冲区容量（以字节为单位），不包含 `#origin` 之前的前缀区域。
     * @returns 相对流起始位置的容量。
     */
    public get capacity() {
        return this.#capacity - this.#origin;
    }
    /**
     * 设置分配给该流的缓冲区容量。输入先经 32 位整数转换；缩小容量会截断超出新容量的数据，
     * 扩大容量时会新建以零填充的数组并复制原有内容，传 0 会释放数组引用。固定长度流不允许改变容量。
     * @param value 期望的新容量（字节），不能小于 0，且不能超过最大字节数组长度。
     * @throws {RangeError} 容量为负数或超过最大字节数组长度时抛出。
     * @throws {Error} 对不可扩展的固定长度流修改容量时抛出。
     */
    @checkSetterType(Number)
    public set capacity(value: number) {
        value = value | 0;
        if (value < 0) {
            throw new RangeError("容量不能小于 0。");
        }
        if (value > MemoryStream.#MAX_BYTE_ARRAY_LENGTH) {
            throw new RangeError("容量超出允许范围。");
        }
        let expandable = this.#expandable;
        if (!expandable && value !== this.capacity) {
            throw new Error("无法设置非可扩展 MemoryStream 的容量。");
        }
        if (expandable && value !== this.capacity) {
            if (value > 0) {
                let newBuffer = new Uint8Array(value);
                if (this.#length > 0) {
                    BufferHelper.blockCopy(this.#buffer as Uint8Array, 0, newBuffer, 0, this.#length);
                }
                this.#buffer = newBuffer;
            }
            else {
                this.#buffer = null;
            }
            this.#capacity = value;
        }
    }
    /**
     * 获取当前读写位置，返回相对于流起始偏移（`#origin`）的字节下标。
     * @returns 当前相对位置（字节）。
     */
    public get position() {
        return this.#position - this.#origin;
    }
    /**
     * 设置当前读写位置，输入先经 32 位整数转换后加上流起始偏移写入内部游标。
     * 设置位置本身不会改变流长度；位置可超过当前长度，后续读取会返回 0 字节，写入则会补零扩展。
     * @param value 新的相对位置（字节），不能为负数且不能超过安全整数上限。
     * @throws {RangeError} 位置为负数或超出允许范围时抛出。
     */
    @checkSetterType(Number)
    public set position(value: number) {
        value = value | 0;
        if (value < 0) {
            throw new RangeError("位置不能小于 0。");
        }
        if (value > MemoryStream.#MEM_STREAM_MAX_LENGTH) {
            throw new RangeError("位置超出范围。");
        }
        this.#position = this.#origin + value;
    }
    /**
     * 创建一个容量为 0、可扩展且可写的空内存流；后续写入会按需分配并扩容缓冲区。
     */
    public constructor();
    /**
     * 创建具有指定初始容量、可扩展且可写的内存流；起始长度为 0，容量内字节均已清零。
     * @param capacity 初始缓冲区容量（字节），不能小于 0。
     * @throws {Error} 容量小于 0 时抛出。
     */
    public constructor(capacity: number);
    /**
     * 创建包装现有字节数组的固定长度、可写但不可公开访问缓冲区的内存流；不复制数组内容，
     * 对流写入会直接修改传入的数组。
     * @param buffer 作为流后备存储的无符号字节数组。
     */
    public constructor(buffer: Uint8Array);
    /**
     * 创建包装现有字节数组的固定长度内存流，不复制数组内容，并显式指定是否允许写入。
     * @param buffer 作为流后备存储的无符号字节数组。
     * @param writable 是否允许写入；为 `false` 时流为只读。
     */
    public constructor(buffer: Uint8Array, writable: boolean);
    /**
     * 创建包装字节数组指定区域的固定长度、可写内存流，区域为 `[index, index + count)`，
     * 流内相对位置 0 对应底层数组的 `index`；不复制数据，写入直接反映到底层数组。
     * @param buffer 作为流后备存储的无符号字节数组。
     * @param index 区域内起始下标，即流位置 0 在 `buffer` 中的绝对下标，不能小于 0。
     * @param count 区域字节长度，不能小于 0，且 `index + count` 不能超过 `buffer.length`。
     * @throws {RangeError} `index` 或 `count` 为负数，或两者之和超出缓冲区长度时抛出。
     */
    public constructor(buffer: Uint8Array, index: number, count: number);
    /**
     * 创建包装字节数组指定区域的固定长度内存流，并指定是否可写；区域为 `[index, index + count)`。
     * @param buffer 作为流后备存储的无符号字节数组。
     * @param index 区域起始下标，即流位置 0 对应的绝对下标。
     * @param count 区域字节长度。
     * @param writable 是否允许写入；为 `false` 时流为只读。
     */
    public constructor(buffer: Uint8Array, index: number, count: number, writable: boolean);
    /**
     * 创建包装字节数组指定区域的固定长度内存流，并同时指定写权限与底层数组能否通过 `getBuffer()` 公开访问。
     * @param buffer 作为流后备存储的无符号字节数组。
     * @param index 区域起始下标，即流位置 0 对应的绝对下标。
     * @param count 区域字节长度。
     * @param writable 是否允许写入。
     * @param publiclyVisible 为 `true` 时允许无参 `getBuffer()` 返回底层数组；为 `false` 时默认禁止公开访问。
     */
    public constructor(buffer: Uint8Array, index: number, count: number, writable: boolean, publiclyVisible: boolean);
    /**
     * 构造内存流并按参数形态派发到对应的重载实现：无参或传入数字时创建可扩展流，传入字节数组时创建固定包装流。
     * @param params 构造参数，可为空、初始容量、字节数组，或字节数组加区域与权限选项。
     */
    public constructor(...params: any) {
        super();
        MemoryStream.memoryStreamConstructorOverload.apply(this, params);
    }
    /**
     * 构造器重载派发器：根据参数个数与类型分别初始化可扩展空流或固定长度的数组包装流，并校验区域边界。
     */
    private static readonly memoryStreamConstructorOverload = overload()
        .add([],
            /**
             * 以零初始容量创建可扩展流。
             * @param this 当前内存流实例。
             */
            function (this: MemoryStream) {
                MemoryStream.memoryStreamConstructorOverload.call(this, 0);
            })
        .add([Number],
            /**
             * 分配初始缓冲区并启用写入和扩容。
             * @param this 当前内存流实例。
             * @param capacity 初始缓冲容量，单位为字节。
             */
            function (this: MemoryStream, capacity: number) {
                if (capacity < 0) {
                    throw new Error("容量不能小于 0。");
                }
                this.#buffer = new Uint8Array(capacity);
                this.#capacity = capacity;
                this.#writable = true;
                this.#exposable = true;
                this.#expandable = true;
                this.#origin = 0;
                this.#isOpen = true;
            })
        .add([Uint8Array],
            /**
             * 使用整个数组作为可写的固定缓冲区。
             * @param this 当前内存流实例。
             * @param buffer 直接作为流存储的字节数组。
             */
            function (this: MemoryStream, buffer: Uint8Array) {
                MemoryStream.memoryStreamConstructorOverload.call(this, buffer as Uint8Array<ArrayBuffer>, true);
            })
        .add([Uint8Array, Boolean],
            /**
             * 绑定整个数组并设置写入权限，不公开底层存储。
             * @param this 当前内存流实例。
             * @param buffer 直接作为流存储的字节数组。
             * @param writable 是否允许写入底层数组。
             */
            function (this: MemoryStream, buffer: Uint8Array, writable: boolean) {
                this.#buffer = buffer;
                this.#length = this.#capacity = buffer.length;
                this.#writable = writable;
                this.#exposable = false;
                this.#expandable = false;
                this.#origin = 0;
                this.#isOpen = true;
            })
        .add([Uint8Array, Number, Number],
            /**
             * 将指定数组区间作为流的可写区域。
             * @param this 当前内存流实例。
             * @param buffer 直接作为流存储的字节数组。
             * @param index 流起点在底层数组中的字节下标。
             * @param count 流可访问的连续字节数。
             */
            function (this: MemoryStream, buffer: Uint8Array, index: number, count: number) {
                MemoryStream.memoryStreamConstructorOverload.call(this, buffer as Uint8Array<ArrayBuffer>, index, count, true, false);
            })
        .add([Uint8Array, Number, Number, Boolean],
            /**
             * 包装指定数组区间，默认不公开底层存储。
             * @param this 当前内存流实例。
             * @param buffer 直接作为流存储的字节数组。
             * @param index 流起点在底层数组中的字节下标。
             * @param count 流可访问的连续字节数。
             * @param writable 是否允许写入底层数组。
             */
            function (this: MemoryStream, buffer: Uint8Array, index: number, count: number, writable: boolean) {
                MemoryStream.memoryStreamConstructorOverload.call(this, buffer as Uint8Array<ArrayBuffer>, index, count, writable, false);
            })
        .add([Uint8Array, Number, Number, Boolean, Boolean],
            /**
             * 校验数组区间并设置流起点、长度和访问权限。
             * @param this 当前内存流实例。
             * @param buffer 直接作为流存储的字节数组。
             * @param index 流起点在底层数组中的字节下标。
             * @param count 流可访问的连续字节数。
             * @param writable 是否允许写入底层数组。
             * @param publiclyVisible 是否允许通过 getBuffer() 直接取得底层数组。
             */
            function (this: MemoryStream, buffer: Uint8Array, index: number, count: number, writable: boolean, publiclyVisible: boolean) {
                if (index < 0) {
                    throw new RangeError("“index”不能小于 0。");
                }
                if (count < 0) {
                    throw new RangeError("“count”不能小于 0。");
                }
                if (buffer.length - index < count) {
                    throw new RangeError("“index”和“count”的总和大于缓冲区长度。");
                }
                this.#buffer = buffer;
                this.#origin = this.#position = index;
                this.#length = this.#capacity = index + count;
                this.#writable = writable;
                this.#exposable = publiclyVisible;
                this.#expandable = false;
                this.#isOpen = true;
            })
        .compile();
    /**
     * 确保缓冲区容量至少能容纳指定大小；容量不足时按“至少 256 字节且容量翻倍”的规则扩容，
     * 翻倍超过最大字节数组长度时改为目标值与上限中的较大者，再交给容量设置器重新分配并复制数据。
     * 只在可扩展流上可用；仅供内部写入与调整长度路径调用。
     * @param value 需要的绝对容量（已包含起始偏移），先经 32 位整数转换。
     * @returns 容量确实发生变化时为 `true`；原容量已足够时为 `false`。
     * @throws {RangeError} 转换后的容量需求小于 0 时抛出。
     */
    #ensureCapacity(value: number): boolean {
        value = value | 0;
        if (value < 0) {
            throw new RangeError("“value”不能小于 0。");
        }
        const capacity = this.#capacity;
        if (value > capacity) {
            let newCapacity = Math.max(Math.max(value, 256), capacity * 2);
            const maxByteArrayLength = MemoryStream.#MAX_BYTE_ARRAY_LENGTH;
            if (capacity * 2 > maxByteArrayLength) {
                newCapacity = Math.max(value, maxByteArrayLength);
            }
            this.capacity = newCapacity;
            return true;
        }
        return false;
    }
    /**
     * 释放当前内存流持有的缓冲区引用并复位所有状态标志，使底层数组可被垃圾回收；随后调用父类释放钩子把实例成员替换为抛错访问器。
     * 不会清零已分配的底层数组，也不会影响先前通过 `getBuffer()`、`tryGetBuffer()` 或包装构造交给外部的数组引用。
     * 释放后任何实例成员的访问都会抛出“实例已被释放”异常。
     */
    public override [Symbol.dispose]() {
        this.#buffer = null;
        this.#capacity = 0;
        this.#exposable = false;
        this.#length = 0;
        this.#origin = 0;
        this.#position = 0;
        this.#isOpen = false;
        this.#writable = false;
        this.#expandable = false;
        super[Symbol.dispose]();
    }
    /**
     * 关闭内存流并释放其缓冲区引用与状态，效果等同于 `[Symbol.dispose]()`。
     */
    public override close(): void;
    /**
     * 关闭流的运行时重载入口，将调用派发给无参关闭实现。
     * @param params 参数列表；当前仅接受空参数。
     * @returns 无返回值。
     */
    public override close(...params: any): any {
        return MemoryStream.memoryStreamCloseOverload.apply(this, params);
    }
    /**
     * 预编译的关闭重载：无参调用，直接触发当前实例的释放逻辑。
     */
    private static readonly memoryStreamCloseOverload = overload([],
        /**
         * 释放内存流持有的资源。
         * @param this 当前内存流实例。
         */
        function (this: MemoryStream): void {
            this[Symbol.dispose]();
        }).compile();
    /**
     * 刷新流；内存流的数据直接写入托管数组，不存在待提交的中间缓冲，因此无需执行任何操作。
     */
    public override flush(): void;
    /**
     * 刷新流的运行时重载入口，将调用派发给无参刷新实现。
     * @param params 参数列表；当前仅接受空参数。
     * @returns 无返回值。
     */
    public override flush(...params: any): any {
        return MemoryStream.memoryStreamFlushOverload.apply(this, params);
    }
    /**
     * 预编译的刷新重载：无参调用，内存流无缓冲数据可写，直接返回。
     */
    private static readonly memoryStreamFlushOverload = overload([],
        /**
         * 内存写入立即生效，无需额外刷新。
         * @param this 当前内存流实例。
         */
        function (this: MemoryStream): void { }).compile();
    /**
     * 返回底层字节数组的实时引用；数组范围覆盖整个后备存储，可能包含流有效区间之前或之后的数据。
     * 无参调用要求流以公开可见缓冲区创建；修改返回数组会直接影响流内容，扩容后旧引用不再与流关联。
     * @returns 流底层的完整字节数组（与流共享存储，而非副本）。
     */
    public getBuffer(): Uint8Array;
    /**
     * 返回底层字节数组的实时引用；显式传入 `false` 时允许读取未公开的底层数组但不会改变流的公开状态，供内部提交路径使用。
     * @param publiclyVisible 省略或为 `true` 时要求流允许公开访问；为 `false` 时跳过公开性检查，但不改变流的公开标记。
     * @returns 流底层的完整字节数组（与流共享存储，而非副本）。
     * @throws {TypeError} 传入超过 1 个参数或参数不是布尔值时抛出。
     * @throws {Error} 需要公开访问而流并非以公开可见缓冲区创建时抛出。
     */
    public getBuffer(publiclyVisible?: boolean): Uint8Array;
    /**
     * 获取底层字节数组的运行时入口：校验参数个数与布尔类型后，按公开性要求决定是否允许返回未被托管包装的原始数组。
     * @param publiclyVisible 可选布尔值；为 `false` 时绕过公开可见性检查。
     * @returns 底层的完整字节数组引用。
     */
    public getBuffer(publiclyVisible?: boolean): Uint8Array {
        if (arguments.length > 1) {
            throw new TypeError("getBuffer 最多接受 1 个参数。");
        }
        if (publiclyVisible !== undefined && typeof publiclyVisible !== "boolean") {
            throw new TypeError("“publiclyVisible”必须是布尔值。");
        }
        if (publiclyVisible !== false && !this.#exposable) {
            throw new Error("MemoryStream 未使用可访问的缓冲区创建。");
        }
        return (this.#buffer as Uint8Array);
    }
    /**
     * 尝试返回底层缓冲区以及当前有效数据所在的区间，而无需复制数据。
     * 仅当流处于打开状态、允许公开访问且底层数组存在时返回结果；关闭后的流或固定包装时未公开的流返回 `null`。
     * 返回的 `buffer` 是实时引用，其有效范围由 `offset` 与 `count` 描述，扩容或修改长度后需重新获取。
     * @returns 包含底层缓冲区、有效数据起始偏移量和有效字节数的对象；无法公开时返回 `null`。
     */
    public tryGetBuffer(): {
        /**
         * 底层完整字节数组的实时引用。
         */
        buffer: Uint8Array;  
        /**
         * 有效数据在底层数组中的绝对起始下标（即流起始偏移）。
         */
        offset: number;  
        /**
         * 当前有效数据的字节长度，等于流长度。
         */
        count: number;
    } | null {
        if (!this.#isOpen || !this.#exposable || this.#buffer === null) {
            return null;
        }
        return {
            /** 供调用方直接访问的底层字节数组。 */
            buffer: this.#buffer,
            /** 流起点相对底层数组首字节的偏移量。 */
            offset: this.#origin,
            /** 从流起点开始的有效字节总数，不含未使用的容量。 */
            count: this.#length - this.#origin
        };
    }
    /**
     * 从当前位置读取最多 `count` 个字节到目标数组的指定偏移处，并前移读写位置。
     * 可读字节不足时返回实际读取数量；到达流末尾前无数据可读时返回 0。
     * @param buffer 接收读出数据的目标字节数组。
     * @param offset 目标数组中开始写入的下标，不能小于 0。
     * @param count 最多读取的字节数，不能小于 0，且 `offset + count` 不能超过目标数组长度。
     * @returns 实际读取并写入目标数组的字节数；到达流末尾时返回 0。
     * @throws {RangeError} `offset` 或 `count` 为负数，或目标数组剩余空间不足时抛出。
     */
    public override read(buffer: Uint8Array, offset: number, count: number): number;
    /**
     * 读取操作的运行时重载入口，将缓冲区、偏移和读取数量派发给已编译实现。
     * @param params 依次为目标字节数组、目标偏移量和最多读取字节数。
     * @returns 实际读取的字节数。
     */
    public override read(...params: any): any {
        return MemoryStream.memoryStreamReadOverload.apply(this, params);
    }
    /**
     * 预编译的读取重载：校验目标区间后，从内部缓冲区的当前位置复制数据（最多 8 字节走逐字节循环，否则整块复制）并推进位置。
     */
    private static readonly memoryStreamReadOverload = overload([Uint8Array, Number, Number],
        /**
         * 将可用字节复制到目标数组，按实际读取量推进位置。
         * @param this 当前内存流实例。
         * @param buffer 接收读取结果的字节数组。
         * @param offset 目标数组的起始字节下标。
         * @param count 请求读取的字节数。
         */
        function (this: MemoryStream, buffer: Uint8Array, offset: number, count: number): number {
            if (offset < 0) {
                throw new RangeError("“offset”不能小于 0。");
            }
            if (count < 0) {
                throw new RangeError("“count”不能小于 0。");
            }
            if (buffer.length - offset < count) {
                throw new RangeError("“offset”和“count”的总和大于缓冲区长度。");
            }
            let n = this.#length - this.#position;
            if (n > count) {
                n = count;
            }
            if (n <= 0) {
                return 0;
            }
            if (n <= 8) {
                let byteCount = n;
                while (--byteCount >= 0) {
                    buffer[offset + byteCount] = (this.#buffer as Uint8Array)[this.#position + byteCount];
                }
            }
            else {
                BufferHelper.blockCopy(this.#buffer as Uint8Array, this.#position, buffer, offset, n);
            }
            this.#position += n;
            return n;
        }).compile();
    /**
     * 从当前位置读取一个字节并前移一位；不分配额外对象。
     * @returns 读到的字节值（0–255）；已到达流末尾时返回 -1。
     */
    public override readByte(): number;
    /**
     * 单字节读取的运行时重载入口，将无参调用派发给已编译实现。
     * @param params 参数列表；当前仅接受空参数。
     * @returns 读到的字节值；流末尾返回 -1。
     */
    public override readByte(...params: any): any {
        return MemoryStream.memoryStreamReadByteOverload.apply(this, params);
    }
    /**
     * 预编译的单字节读取重载：位置未超过有效长度时返回当前字节并递增位置，否则返回 -1。
     */
    private static readonly memoryStreamReadByteOverload = overload([],
        /**
         * 读取并推进一个字节，到达流末尾时返回 -1。
         * @param this 当前内存流实例。
         */
        function (this: MemoryStream): number {
            if (this.#position >= this.#length)
                return -1;
            return (this.#buffer as Uint8Array)[this.#position++];
        }).compile();
    /**
     * 将读写位置调整到相对于指定起点偏移 `offset` 的新位置；新位置可以位于有效长度之外，但不允许早于流起始偏移。
     * 偏移量先经 32 位转换后参与计算。该方法返回内部绝对位置（含起始偏移），而非对外 `position` 属性的相对值。
     * @param offset 相对 `loc` 起点的字节偏移量，可正可负。
     * @param loc 定位基准点：流开头、当前位置或流末尾。
     * @returns 调整后的绝对读写位置（已包含流起始偏移）。
     * @throws {RangeError} 偏移量超出安全上限或计算出的位置早于流起始偏移时抛出。
     * @throws {SyntaxError} `loc` 不是有效的定位基准时抛出。
     */
    public override seek(offset: number, loc: SeekOrigin): number;
    /**
     * 定位操作的运行时重载入口，将偏移量与基准点派发给已编译实现。
     * @param params 依次为相对偏移量和定位基准点。
     * @returns 调整后的绝对位置。
     */
    public override seek(...params: any): any {
        return MemoryStream.memoryStreamSeekOverload.apply(this, params);
    }
    /**
     * 预编译的定位重载：按开头、当前位置或末尾计算目标绝对位置，拒绝越过流起始偏移的结果并更新内部游标。
     */
    private static readonly memoryStreamSeekOverload = overload([Number, SeekOrigin],
        /**
         * 按指定基准计算新位置，禁止移动到流起点之前。
         * @param this 当前内存流实例。
         * @param offset 相对定位基准的字节偏移量。
         * @param loc 计算新位置时采用的定位基准。
         */
        function (this: MemoryStream, offset: number, loc: SeekOrigin): number {
            if (offset > MemoryStream.#MEM_STREAM_MAX_LENGTH) {
                throw new RangeError("“offset”必须小于 2^31 - 1。");
            }
            const origin = this.#origin;
            let tempPosition;
            switch (loc) {
                case SeekOrigin.begin:
                    tempPosition = origin + (offset | 0);
                    if (offset < 0 || tempPosition < origin) {
                        throw new RangeError("查找超出起始位置。");
                    }
                    this.#position = tempPosition;
                    break;
                case SeekOrigin.current:
                    const position = this.#position;
                    tempPosition = position + (offset | 0);
                    if (position + offset < origin || tempPosition < origin) {
                        throw new RangeError("查找超出起始位置。");
                    }
                    this.#position = tempPosition;
                    break;
                case SeekOrigin.end:
                    const length = this.#length;
                    tempPosition = length + (offset | 0);
                    if (length + offset < origin || tempPosition < origin) {
                        throw new RangeError("查找超出起始位置。");
                    }
                    this.#position = tempPosition;
                    break;
                default:
                    throw new SyntaxError("无效的查找起始位置。");
            }
            return this.#position;
        }).compile();
    /**
     * 将当前流的逻辑长度设置为指定值（相对于流起始偏移）；增长时会确保容量足够并将新增区间填零，
     * 缩短时保留底层数据但不再计入长度，并把超出新长度的当前位置收拢到新长度。固定长度流无法通过该方法扩展容量。
     * @param value 新的相对长度（字节），必须为非负数，且不得超过安全整数上限减去起始偏移。
     * @throws {RangeError} `value` 为负数或超出允许上限时抛出。
     * @throws {Error} 增长需要扩容而流不可扩展时由容量设置路径抛出。
     */
    public override setLength(value: number): void;
    /**
     * 设置长度的运行时重载入口，将目标长度派发给已编译实现。
     * @param params 仅包含目标长度一个数值参数。
     * @returns 无返回值。
     */
    public override setLength(...params: any): any {
        return MemoryStream.memoryStreamSetLengthOverload.apply(this, params);
    }
    /**
     * 预编译的设置长度重载：校验长度上限、必要时扩容或补零，随后更新有效长度并钳制当前位置。
     */
    private static readonly memoryStreamSetLengthOverload = overload([Number],
        /**
         * 调整有效长度，必要时扩容并填充新增区域。
         * @param this 当前内存流实例。
         * @param value 请求设置的流长度，单位为字节。
         */
        function (this: MemoryStream, value: number): void {
            if (value < 0 || value > MemoryStream.#MEM_STREAM_MAX_LENGTH || value > (Number.MAX_SAFE_INTEGER - this.#origin)) {
                throw new RangeError("“value”必须是非负数，并且小于 2^31 - 1 - origin。");
            }
            const newLength = this.#origin + value;
            const length = this.#length;
            if (!this.#ensureCapacity(newLength) && newLength > length) {
                for (let i = 0; i < newLength - length; i++) {
                    (this.#buffer as Uint8Array)[length + i] = 0;
                }
            }
            this.#length = newLength;
            this.#position = Math.min(this.#position, newLength);
        }).compile();
    /**
     * 将流从起始偏移到有效长度末尾的全部内容复制为一个独立数字数组，不受当前读写位置影响，也不修改流状态。
     * @returns 包含流全部有效字节的新数字数组（每个元素取值 0–255）。
     */
    public toArray(): number[];
    /**
     * 转换为数组的运行时重载入口，将无参调用派发给已编译实现。
     * @param params 参数列表；当前仅接受空参数。
     * @returns 包含有效字节的新数字数组。
     */
    public toArray(...params: any): any {
        return MemoryStream.memoryStreamToArrayOverload.apply(this, params);
    }
    /**
     * 预编译的转数组重载：分配与有效长度等大的新数组并整块复制数据后转为普通数字数组返回。
     */
    private static readonly memoryStreamToArrayOverload = overload([],
        /**
         * 将流的全部有效字节复制到独立数组中。
         * @param this 当前内存流实例。
         */
        function (this: MemoryStream): number[] {
            const copy = new Uint8Array(this.#length - this.#origin);
            BufferHelper.blockCopy(this.#buffer as Uint8Array, this.#origin, copy, 0, this.#length - this.#origin);
            return Array.from(copy);
        }).compile();
    /**
     * 从源字节数组的指定位置起写入 `count` 个字节到当前流位置，并把读写位置前移到写入末尾。
     * 写入越过有效长度时会扩展长度；若原位置已超过原长度且未分配新的清零缓冲区，中间空隙会用零填充。
     * 流不可写时拒绝写入。
     * @param buffer 提供写入数据的源字节数组。
     * @param offset 源数组中的起始下标，不能小于 0。
     * @param count 要写入的字节数，不能小于 0，且 `offset + count` 不能超过源数组长度。
     * @throws {Error} 流不可写时抛出。
     * @throws {RangeError} 偏移或数量无效、目标位置为负或扩容超出允许范围时抛出。
     */
    public override write(buffer: Uint8Array, offset: number, count: number): void;
    /**
     * 写入操作的运行时重载入口，将源数组、偏移和写入数量派发给已编译实现。
     * @param params 依次为源字节数组、源偏移量和写入字节数。
     * @returns 无返回值。
     */
    public override write(...params: any): any {
        return MemoryStream.memoryStreamWriteOverload.apply(this, params);
    }
    /**
     * 预编译的写入重载：校验写权限与源区间，按需扩容并向空隙补零，然后逐字节（不超过 8 字节且非同一数组）或整块复制数据。
     */
    private static readonly memoryStreamWriteOverload = overload([Uint8Array, Number, Number],
        /**
         * 将源数组的指定区间写入当前位置，必要时扩容。
         * @param this 当前内存流实例。
         * @param buffer 提供待写内容的字节数组。
         * @param offset 源数组的起始字节下标。
         * @param count 要写入的字节数。
         */
        function (this: MemoryStream, buffer: Uint8Array, offset: number, count: number): void {
            if (!this.#writable) {
                throw new Error("当前流不支持写入操作。");
            }
            if (offset < 0) {
                throw new RangeError("“offset”不能小于 0。");
            }
            if (count < 0) {
                throw new RangeError("“count”不能小于 0。");
            }
            if (buffer.length - offset < count) {
                throw new RangeError("“offset”和“count”的总和大于缓冲区长度。");
            }
            const i = this.#position + count;
            if (i < 0) {
                throw new RangeError("流位置超出范围。");
            }
            const length = this.#length;
            if (i > length) {
                let mustZero = this.#position > length;
                if (i > this.#capacity) {
                    const allocatedNewArray = this.#ensureCapacity(i);
                    if (allocatedNewArray)
                        mustZero = false;
                }
                if (mustZero) {
                    for (let n = 0; n < i - length; n++) {
                        (this.#buffer as Uint8Array)[length + n] = 0;
                    }
                }
                this.#length = i;
            }
            const _buffer = this.#buffer as Uint8Array;
            if ((count <= 8) && (buffer != _buffer)) {
                let byteCount = count;
                while (--byteCount >= 0) {
                    _buffer[this.#position + byteCount] = buffer[offset + byteCount];
                }
            }
            else {
                BufferHelper.blockCopy(buffer, offset, _buffer, this.#position, count);
            }
            this.#position = i;
        }).compile();
    /**
     * 向当前读写位置写入单个字节并前移一位；若当前位置已到达或越过有效长度，会扩展长度并为中间空隙补零。
     * 写入值先经 32 位整数转换，仅接受 0–255，流不可写时拒绝写入。
     * @param value 要写入的字节值（0–255）。
     * @throws {Error} 流不可写时抛出。
     * @throws {RangeError} 值不在 0–255 范围内或扩容失败时抛出。
     */
    public override writeByte(value: number): void;
    /**
     * 单字节写入的运行时重载入口，将字节值派发给已编译实现。
     * @param params 仅包含待写入的字节值一个数值参数。
     * @returns 无返回值。
     */
    public override writeByte(...params: any): any {
        return MemoryStream.memoryStreamWriteByteOverload.apply(this, params);
    }
    /**
     * 预编译的单字节写入重载：校验写权限与字节范围，在末尾或空隙位置按需扩容补零后写入并推进位置。
     */
    private static readonly memoryStreamWriteByteOverload = overload([Number],
        /**
         * 写入一个字节，并按需更新位置和有效长度。
         * @param this 当前内存流实例。
         * @param value 待写入的字节值。
         */
        function (this: MemoryStream, value: number): void {
            if (!this.#writable) {
                throw new Error("当前流不支持写入操作。");
            }
            value = value | 0;
            if (value < 0 || value > 255) {
                throw new RangeError("“value”必须是非负的并且小于 256。");
            }
            const position = this.#position;
            const length = this.#length;
            if (position >= length) {
                const newLength = position + 1;
                let mustZero = position > length;
                if (newLength >= this.#capacity && this.#ensureCapacity(newLength)) {
                    mustZero = false;
                }
                if (mustZero) {
                    for (let i = 0; i < position - length; i++) {
                        (this.#buffer as Uint8Array)[length + i] = 0;
                    }
                }
                this.#length = newLength;
            }
            (this.#buffer as Uint8Array)[this.#position++] = value;
        }).compile();
    /**
     * 将当前流从起始偏移到有效长度末尾的全部内容写入另一个流，不受本流当前位置影响，也不修改本流状态；
     * 目标流从它自己的当前位置开始接收数据并自行推进位置。
     * @param stream 接收本流全部有效数据的目标流。
     * @throws {Error} 目标流不可写或其底层写入失败时由目标流抛出。
     */
    public writeTo(stream: Stream): void;
    /**
     * 写入目标流的运行时重载入口，将单个目标流参数派发给已编译实现。
     * @param params 仅包含接收数据的目标流一个参数。
     * @returns 无返回值。
     */
    public writeTo(...params: any): any {
        return MemoryStream.memoryStreamWriteToOverload.apply(this, params);
    }
    /**
     * 预编译的写入目标流重载：从内部起始偏移起把有效区间整块写入给定目标流。
     */
    private static readonly memoryStreamWriteToOverload = overload([Stream],
        /**
         * 从流起点开始向目标流写出全部有效字节。
         * @param this 当前内存流实例。
         * @param stream 接收全部有效数据的目标流。
         */
        function (this: MemoryStream, stream: Stream): void {
            stream.write(this.#buffer as Uint8Array, this.#origin, this.#length - this.#origin);
        }).compile();
}
hideStaticOverloads(MemoryStream);
