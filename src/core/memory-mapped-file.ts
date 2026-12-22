import { setDisposeStatus } from "../internal/utils.js";
import UnmanagedMemoryStream from "./unmanaged-memory-stream.js";
import MemoryMappedViewAccessor from "./memory-mapped-view-accessor.js";
/**
 * 创建内存映射文件时使用的选项。
 */
export interface MemoryMappedFileOptions {
    /**
     * 是否使用 `SharedArrayBuffer` 作为底层存储，以便通过 `postMessage` 在多个 Worker 之间共享同一段内存。
     * 为 `false` 或省略时使用普通 `ArrayBuffer`。共享内存本身不提供锁或原子操作，跨线程读写需由调用方自行同步。
     */
    shared?: boolean;
    /**
     * 可选的映射名称，仅用于当前 JavaScript 运行环境的进程内注册表，不能跨进程或跨 Worker 共享查找；
     * 同名映射仍存活时再次按该名称创建会抛出错误。
     */
    name?: string;
}
/**
 * 表示基于内存缓冲区或 Node.js 文件的内存映射文件。
 * 在 Web 环境中可通过 `SharedArrayBuffer` 或 `ArrayBuffer` 创建内存映射并与 Worker 共享视图；在 Node.js 环境中可通过 `open()` 把文件读入内存并修改、回写。
 * 说明：`open()` 实际读取整个文件到新建字节数组，`flush()` 写回整个缓冲区，并非操作系统级按页映射。
 * 资源释放：`close()` / `[Symbol.dispose]()` 在关闭前尝试把可写文件映射写回磁盘，随后仅解除本对象对缓冲区的引用并注销名称；
 * 已经创建出的视图流和视图访问器仍持有原缓冲区引用，其生命周期独立于映射对象，关闭映射不会分离或清空这些视图的内存。
 * 并发语义：同一映射创建的所有视图共享同一段内存，彼此立即可见；共享内存不提供内置互斥，`flush()` 同步执行整文件写入。
 */
export default class MemoryMappedFile {
    /**
     * 当前运行环境内按名称索引的存活映射表，值为弱引用，以便对象被回收后名称可重新使用而不阻止垃圾回收。
     */
    static #registry = new Map<string, WeakRef<MemoryMappedFile>>();
    /**
     * 终结器回调：对象被垃圾回收后延迟清理其名称登记；仅当登记仍指向已失效的弱引用时才删除，避免误删同名的新映射。
     */
    static #cleanup = new FinalizationRegistry<string>(
        /**
         * 清理已经回收的命名映射，保留同名的新映射。
         * @param name 被回收映射登记的名称。
         */
        name => {
            if (!MemoryMappedFile.#registry.get(name)?.deref())
                MemoryMappedFile.#registry.delete(name);
        });
    /**
     * 底层内存缓冲区；关闭后会被替换为空 `ArrayBuffer`，以解除本对象对原内存的引用。
     */
    #buffer: ArrayBuffer | SharedArrayBuffer;
    /**
     * 关联的 Node.js 文件路径或 `file:` URL，用于 `flush()` 回写；纯内存映射或直接包装缓冲区时为 `null`。
     */
    #path: string | URL | null;
    /**
     * 当前映射是否允许写入；它只限制 `open()` 路径创建的文件映射是否可回写，以及创建视图时的默认写权限。
     */
    #writable: boolean;
    /**
     * 映射在进程内注册表中登记的名称；未命名映射为 `null`。
     */
    #name: string | null;
    /**
     * 映射是否已经关闭；关闭后创建视图、刷新等操作会被拒绝，重复关闭则直接返回。
     */
    #closed = false;
    /**
     * 初始化实例，保存底层缓冲区、可选文件路径、写权限与注册名称。
     * @param buffer 承载映射内容的底层 `ArrayBuffer` 或 `SharedArrayBuffer`。
     * @param path 关联的 Node.js 文件路径或 URL；纯内存映射传入 `null`。
     * @param writable 是否允许写入及在关闭时回写文件。
     * @param name 可选的进程内映射名称；省略时不登记到注册表。
     */
    private constructor(buffer: ArrayBuffer | SharedArrayBuffer, path: string | URL | null, writable: boolean, name?: string) {
        this.#buffer = buffer;
        this.#path = path;
        this.#writable = writable;
        this.#name = name ?? null;
    }
    /**
     * 获取底层内存缓冲区，可直接用于 `postMessage` 传递给 Worker 或包装成其他视图；
     * 关闭后返回容量为 0 的空缓冲区。该引用是实时引用，修改缓冲区会影响所有共享视图。
     */
    public get buffer(): ArrayBuffer | SharedArrayBuffer {
        return this.#buffer;
    }
    /**
     * 获取当前映射缓冲区的容量（字节）；关闭后容量变为 0。
     */
    public get capacity(): number {
        return this.#buffer.byteLength;
    }
    /**
     * 获取映射的进程内注册名称；未命名映射返回 `null`。
     */
    public get name(): string | null {
        return this.#name;
    }
    /**
     * 获取该映射的写权限标记；表示映射是否以可写方式创建，视图仍可在创建时单独覆盖写权限。
     */
    public get writable(): boolean {
        return this.#writable;
    }
    /**
     * 创建一个指定容量的新内存映射文件，默认使用普通 `ArrayBuffer`，可选择共享模式并登记名称。
     * 容量必须是安全范围内的非负整数；选择共享模式时要求环境支持并能成功分配 `SharedArrayBuffer`。
     * 指定名称时会在注册表中登记弱引用，并注册终结清理；GC 回收后名称自动释放。
     * 新映射可写、无关联文件路径，多个视图将共享其内存。
     * @param capacity 映射缓冲区的字节容量，必须是非负整数。
     * @param options 可选配置，用于选择共享缓冲区与登记名称。
     * @returns 新建的内存映射文件实例。
     * @throws {RangeError} `capacity` 不是非负整数时抛出。
     * @throws {Error} 已存在同名的存活映射时抛出。
     * @throws {EvalError} 请求共享模式但环境不支持或无法分配 `SharedArrayBuffer` 时抛出。
     */
    public static createNew(capacity: number, options?: MemoryMappedFileOptions): MemoryMappedFile {
        if (!Number.isInteger(capacity) || capacity < 0) {
            throw new RangeError("“capacity”必须是非负整数。");
        }
        const name = options?.name;
        if (name && MemoryMappedFile.#registry.get(name)?.deref()) {
            throw new Error(`已存在名称为“${name}”的内存映射文件。`);
        }
        let buffer: ArrayBuffer | SharedArrayBuffer;
        if (options?.shared) {
            if (typeof SharedArrayBuffer === "undefined") {
                throw new EvalError("当前环境不支持 SharedArrayBuffer。");
            }
            try {
                buffer = new SharedArrayBuffer(capacity);
            }
            catch (error) {
                throw new EvalError(`当前环境无法创建 SharedArrayBuffer：${(error as Error).message}`);
            }
        }
        else {
            buffer = new ArrayBuffer(capacity);
        }
        const file = new MemoryMappedFile(buffer, null, true, name);
        if (name) {
            MemoryMappedFile.#registry.set(name, new WeakRef(file));
            MemoryMappedFile.#cleanup.register(file, name, file);
        }
        return file;
    }
    /**
     * 打开指定名称的存活映射；如果当前运行环境中不存在该名称的映射，则按给定容量和选项新建并登记。
     * 若命中已有映射则直接返回同一实例，忽略传入的容量与选项；名称查找仅在当前运行环境内有效。
     * @param name 要查找或创建的映射名称。
     * @param capacity 名称不存在时用于创建新映射的字节容量。
     * @param options 名称不存在时传给 `createNew` 的创建选项。
     * @returns 已存在的映射实例或新建的映射实例。
     * @throws {RangeError} 需要新建时 `capacity` 不是非负整数。
     * @throws {EvalError} 需要新建且请求共享模式但环境不支持或分配失败时抛出。
     */
    public static createOrOpen(name: string, capacity: number, options?: MemoryMappedFileOptions): MemoryMappedFile {
        const existing = MemoryMappedFile.#registry.get(name)?.deref();
        if (existing) {
            return existing;
        }
        return MemoryMappedFile.createNew(capacity, {
            /** 沿用调用方指定的共享内存设置。 */
            ...options,
            /** 将新映射注册到本次查找使用的名称下。 */
            name
        });
    }
    /**
     * 包装调用方已有的 `ArrayBuffer` 或 `SharedArrayBuffer`，不复制数据、不关联文件路径且始终可写；
     * 所有视图直接共享该缓冲区，调用方仍可在外部持有并修改它。
     * @param buffer 要包装的普通或共享内存缓冲区。
     * @returns 包装该缓冲区的新内存映射文件实例。
     * @throws {TypeError} `buffer` 不是 `ArrayBuffer` 或 `SharedArrayBuffer` 时抛出。
     */
    public static createFromBuffer(buffer: ArrayBuffer | SharedArrayBuffer): MemoryMappedFile {
        if (!(buffer instanceof ArrayBuffer) && !(typeof SharedArrayBuffer !== "undefined" && buffer instanceof SharedArrayBuffer)) {
            throw new TypeError("“buffer”必须是 ArrayBuffer 或 SharedArrayBuffer。");
        }
        return new MemoryMappedFile(buffer, null, true);
    }
    /**
     * 通过 Node.js 文件系统读取文件全部内容并复制到新的内存缓冲区，创建与之关联的映射对象；该操作同步完成且不实际建立按页映射。
     * 传入 `writable` 为 `true` 时，后续 `flush()`、`flushAsync()` 或 `close()` 会把内存中的当前内容整体写回该路径；
     * 文件不存在或读取失败时同步抛出底层错误。创建后不会自动感知外部对该文件的修改。
     * @param path 文件路径或 `file:` URL。
     * @param writable 是否允许回写文件，默认为 `true`。
     * @returns 已加载文件内容的内存映射文件实例。
     * @throws {EvalError} 当前环境不支持 Node.js 文件系统时抛出。
     * @throws {Error} 读取文件失败时抛出 Node.js 文件系统错误。
     */
    public static open(path: string | URL, writable: boolean = true): MemoryMappedFile {
        const fs = MemoryMappedFile.#nodeFs();
        const data: Uint8Array = fs.readFileSync(path);
        const copy = new Uint8Array(data.byteLength);
        copy.set(data);
        return new MemoryMappedFile(copy.buffer, path, writable);
    }
    /**
     * 在映射的指定字节区域上创建基于 `UnmanagedMemoryStream` 的视图流；多个视图共享同一底层内存，写入彼此立即可见。
     * 视图不复制数据，初始长度等于区域容量且长度固定；关闭或释放视图流不会关闭映射，反之关闭映射只解除映射自身引用，已有视图仍可继续使用原缓冲区。
     * @param offset 视图在映射缓冲区中的起始字节偏移量，默认为 0，必须是 0 到映射容量之间的整数。
     * @param size 视图的字节大小；省略时延伸到映射缓冲区末尾，否则必须是 0 到剩余容量之间的整数。
     * @param writable 视图是否允许写入，省略时继承映射的写权限。
     * @returns 覆盖该区域的固定长度非托管内存流视图。
     * @throws {Error} 映射已关闭时抛出。
     * @throws {RangeError} `offset` 或 `size` 不是整数或超出映射范围时抛出。
     */
    public createViewStream(offset: number = 0, size?: number, writable: boolean = this.#writable): UnmanagedMemoryStream {
        if (this.#closed) {
            throw new Error("内存映射文件已关闭。");
        }
        if (!Number.isInteger(offset) || offset < 0 || offset > this.#buffer.byteLength) {
            throw new RangeError("“offset”超出范围。");
        }
        const maxSize = this.#buffer.byteLength - offset;
        if (size !== undefined && (!Number.isInteger(size) || size < 0 || size > maxSize)) {
            throw new RangeError("“size”超出范围。");
        }
        const view = new Uint8Array(this.#buffer, offset, size ?? maxSize);
        return new UnmanagedMemoryStream(view, writable);
    }
    /**
     * 在映射的指定字节区域上创建带偏移的类型化读写访问器；访问器与映射及其他视图共享同一底层内存。
     * 访问器不复制数据，关闭映射后其已持有的底层缓冲区仍有效，但映射本身不再允许创建新访问器。
     * @param offset 访问器视图的起始字节偏移量，默认为 0。
     * @param size 访问器视图的字节大小；省略时延伸到映射缓冲区末尾。
     * @param writable 访问器是否允许写入，省略时继承映射的写权限。
     * @returns 绑定该区域的内存映射视图访问器。
     * @throws {Error} 映射已关闭时抛出。
     * @throws {RangeError} `offset` 或 `size` 不是整数或超出映射范围时抛出。
     */
    public createViewAccessor(offset: number = 0, size?: number, writable: boolean = this.#writable): MemoryMappedViewAccessor {
        if (this.#closed) {
            throw new Error("内存映射文件已关闭。");
        }
        const maxSize = this.#buffer.byteLength - offset;
        if (!Number.isInteger(offset) || offset < 0 || offset > this.#buffer.byteLength) {
            throw new RangeError("“offset”超出范围。");
        }
        if (size !== undefined && (!Number.isInteger(size) || size < 0 || size > maxSize)) {
            throw new RangeError("“size”超出范围。");
        }
        return new MemoryMappedViewAccessor(this.#buffer, offset, size ?? maxSize, writable);
    }
    /**
     * 将当前内存缓冲区的全部内容同步写回关联文件；仅对通过 `open()` 创建且可写的文件映射生效。
     * 纯内存映射、无路径映射或只读映射调用时直接返回。写回采用同步整文件覆盖，期间阻塞当前线程，方法本身不改变映射的打开状态。
     * @throws {Error} 映射已关闭时抛出。
     * @throws {EvalError} 当前环境不支持 Node.js 文件系统时抛出。
     * @throws {Error} 写入文件失败时抛出 Node.js 文件系统错误。
     */
    public flush(): void {
        if (this.#closed) {
            throw new Error("内存映射文件已关闭。");
        }
        if (!this.#path || !this.#writable) {
            return;
        }
        const fs = MemoryMappedFile.#nodeFs();
        fs.writeFileSync(this.#path, new Uint8Array(this.#buffer));
    }
    /**
     * 以 Promise 形式将更改写回关联文件；当前实现直接同步调用 `flush()` 并等待其完成，
     * 不会把阻塞式文件写入移交给线程池。同步写回失败会表现为返回的 Promise 被拒绝。
     * @returns 写回完成（或对无需写回的映射直接完成）时兑现的 Promise。
     */
    public async flushAsync(): Promise<void> {
        this.flush();
    }
    /**
     * 关闭内存映射文件：若关联了可写文件，会先尝试把缓冲区内容写回文件；无论写回是否成功，随后都会标记关闭、
     * 用空缓冲区替换本对象持有的缓冲区引用、清空路径并从名称注册表注销，最后把实例标记为已释放。
     * 内部已关闭标记用于避免重复清理；首次关闭完成后实例成员会被替换为抛错访问器，后续再调用方法或读取属性会抛出已释放异常（`[Symbol.dispose]()` 检测到已关闭时直接返回）。
     * 关闭不会分离或清零已创建视图仍在使用的原缓冲区，写回失败时异常会继续向外抛出，但关闭与清理仍会完成。
     */
    public close(): void {
        if (this.#closed) {
            return;
        }
        try {
            if (this.#path && this.#writable)
                this.flush();
        }
        finally {
            this.#closed = true;
            // 仅解除本对象的引用，不能分离仍有视图使用的缓冲区。
            this.#buffer = new ArrayBuffer(0);
            this.#path = null;
            if (this.#name) {
                MemoryMappedFile.#cleanup.unregister(this);
                MemoryMappedFile.#registry.delete(this.#name);
            }
            setDisposeStatus(this);
        }
    }
    /**
     * 通过 `using` 声明释放映射；未关闭时调用 `close()`，已关闭时不做任何操作。
     */
    public [Symbol.dispose](): void {
        if (this.#closed)
            return;
        this.close();
    }
    /**
     * 获取 Node.js 内置的 `fs` 模块；仅当 `globalThis.process.getBuiltinModule` 可用且能加载 `node:fs` 时成功，
     * 浏览器等非 Node.js 环境会抛出 `EvalError`。每次调用实时解析，不缓存模块引用。
     * @returns Node.js 的 `fs` 模块对象。
     * @throws {EvalError} 当前运行环境不支持 Node.js 文件系统时抛出。
     */
    static #nodeFs(): any {
        const processObject = (globalThis as any).process;
        if (!processObject || typeof processObject.getBuiltinModule !== "function") {
            throw new EvalError("当前环境不支持 Node.js 文件系统。");
        }
        const fs = processObject.getBuiltinModule("node:fs");
        if (!fs) {
            throw new EvalError("当前环境不支持 Node.js 文件系统。");
        }
        return fs;
    }
}
