import { setDisposeStatus } from "../internal/utils.js";
import FileAccess from "./file-access.js";
import FileMode from "./file-mode.js";
import MemoryStream from "./memory-stream.js";
import SeekOrigin from "./seek-origin.js";
import Stream from "./stream.js";
/**
 * 打开 `FileStream` 时使用的选项。
 */
export interface FileStreamOpenOptions {
    /** 打开模式，省略时默认为 `FileMode.open`；也可传入不区分大小写的模式名称。 */
    mode?: FileMode | string;
    /** 访问权限，省略时默认为 `FileAccess.read`；也可传入不区分大小写的权限名称。 */
    access?: FileAccess | string;
    /** Web 内存快照允许占用的最大字节数（包含后续写入或扩展长度造成的数据）；省略时不额外限制，仅对基于内存快照的 Web 来源生效。 */
    maxSnapshotBytes?: number;
}
/**
 * 读取 `Blob`/`File` 的完整内容为字节数组，并在提供上限时于读取前后校验快照大小。
 * 上限校验同时覆盖声明大小未知、为负数、超过上限以及读取后的实际字节数超过上限的情况；失败时抛出 `RangeError`，不返回部分数据。
 * 每次调用独立分配结果数组，可安全地并发读取不同文件，但不会共享缓存。
 * @param file 要读取内容的 `Blob` 或 `File` 对象。
 * @param limit 可选的快照字节上限；省略时不限制大小。
 * @returns 包含文件全部字节的新 `Uint8Array`。
 * @throws {RangeError} 文件大小未知、无效或超过 `limit` 限制，或实际读取长度超过 `limit` 时抛出。
 */
async function readSnapshot(file: Blob, limit?: number): Promise<Uint8Array> {
    if (limit !== undefined && (!Number.isSafeInteger(file.size) || file.size < 0 || file.size > limit)) {
        throw new RangeError("文件大小未知或超出 maxSnapshotBytes 限制。");
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (limit !== undefined && bytes.byteLength > limit)
        throw new RangeError("快照超出 maxSnapshotBytes 限制。");
    return bytes;
}
/**
 * 规范化后的文件打开模式键，供内部逻辑以固定名称比较模式。
 */
type ModeKey = "createNew" | "create" | "open" | "openOrCreate" | "truncate" | "append";
/**
 * 规范化后的文件访问权限键，供内部逻辑判断可读、可写或读写能力。
 */
type AccessKey = "read" | "write" | "readWrite";
/**
 * 将枚举值或字符串形式的文件模式规范化为内部模式键；省略时默认为 `open`，字符串匹配不区分大小写。
 * @param mode `FileMode` 枚举值、模式名称字符串，或 `undefined` 表示默认模式。
 * @returns 规范化后的内部模式键。
 * @throws {TypeError} 传入值无法匹配任何受支持的 `FileMode` 时抛出。
 */
function resolveMode(mode: FileMode | string | undefined): ModeKey {
    if (mode === undefined)
        return "open";
    if (typeof mode === "string") {
        const lower = mode.toLowerCase();
        if (lower === "createnew")
            return "createNew";
        if (lower === "create")
            return "create";
        if (lower === "open")
            return "open";
        if (lower === "openorcreate")
            return "openOrCreate";
        if (lower === "truncate")
            return "truncate";
        if (lower === "append")
            return "append";
    }
    if (mode === FileMode.createNew)
        return "createNew";
    if (mode === FileMode.create)
        return "create";
    if (mode === FileMode.open)
        return "open";
    if (mode === FileMode.openOrCreate)
        return "openOrCreate";
    if (mode === FileMode.truncate)
        return "truncate";
    if (mode === FileMode.append)
        return "append";
    throw new TypeError("无效的 FileMode。");
}
/**
 * 将枚举值或字符串形式的访问权限规范化为内部权限键；省略时默认为 `read`，字符串匹配不区分大小写。
 * @param access `FileAccess` 枚举值、权限名称字符串，或 `undefined` 表示默认只读。
 * @returns 规范化后的内部访问权限键。
 * @throws {TypeError} 传入值无法匹配任何受支持的 `FileAccess` 时抛出。
 */
function resolveAccess(access: FileAccess | string | undefined): AccessKey {
    if (access === undefined)
        return "read";
    if (typeof access === "string") {
        const lower = access.toLowerCase();
        if (lower === "read")
            return "read";
        if (lower === "write")
            return "write";
        if (lower === "readwrite")
            return "readWrite";
    }
    if (access === FileAccess.read)
        return "read";
    if (access === FileAccess.write)
        return "write";
    if (access === FileAccess.readWrite)
        return "readWrite";
    throw new TypeError("无效的 FileAccess。");
}
/**
 * 提供基于文件系统的字节流。
 * 在 Node.js 环境中，可用文件路径直接同步打开文件描述符并按位置读写、截断与 `fsync`；在 Web 环境中可通过 `FileStream.open(File | FileSystemFileHandle | FileSystemSyncAccessHandle)` 打开文件。
 * 内存占用与上限：Web `Blob`/`File`、`FileSystemFileHandle` 与 OPFS 同步句柄来源均通过整份内存快照工作，其中 `File/Blob` 快照只读；
 * 设置 `maxSnapshotBytes` 后会限制快照初始大小及后续写入/扩展长度，一旦超过即抛出 `RangeError`，未设置时仅受运行时可用内存和底层数组上限约束。Node.js 文件模式不在内存中缓存整文件，不适用该快照上限。
 * 资源释放：`closeAsync()` 会先提交未保存的更改（对 `FileSystemFileHandle` 以可写流方式写回）再关闭并释放底层文件描述符、同步句柄或内存快照；同步 `[Symbol.dispose]()` 在存在未提交的句柄更改时会拒绝关闭，其余情况执行同步关闭与清理。关闭时即使底层清理出错也会释放引用并标记实例已释放，之后访问成员会抛错。
 * 并发语义：流内部的位置、脏标记、文件描述符与内存快照均为可变共享状态，不支持多个异步任务并发读写同一实例，也未提供基于 `AbortSignal` 的取消；对 `FileSystemFileHandle` 的异步提交不能在并发刷新与写入之间交错依赖。
 */
export default class FileStream extends Stream {
    /**
     * 仅用于静态 `open()` 在完成异步加载后向构造器传递一次性状态对象的私有令牌，避免重新解析路径或重复打开来源。
     */
    static #asyncSourceToken = Symbol("FileStreamSource");
    /**
     * 规范化后的打开模式；决定创建、截断、追加等初始化行为。
     */
    #mode: ModeKey;
    /**
     * 规范化后的访问权限；决定流的可读、可写能力以及快照写回时的脏标记处理。
     */
    #access: AccessKey;
    /**
     * Node.js 模式下缓存的 `fs` 模块引用；其他模式为 `null`。
     */
    #nodeFs: any = null;
    /**
     * Node.js 模式下打开的文件描述符；关闭后置为 `null`。
     */
    #nodeFd: number | null = null;
    /**
     * Node.js 模式下基于文件的逻辑读写位置（字节）；通过位置参数传给底层读写调用，不依赖文件描述符自身的偏移。
     */
    #position: number = 0;
    /**
     * Node.js 模式或 OPFS 同步句柄模式下记录的文件长度（字节）。
     */
    #length: number = 0;
    /**
     * Node.js 与 OPFS 同步句柄模式下当前访问权限是否允许读取。
     */
    #nodeCanRead: boolean = false;
    /**
     * Node.js 与 OPFS 同步句柄模式下当前访问权限是否允许写入。
     */
    #nodeCanWrite: boolean = false;
    /**
     * 基于 Web 来源（`File/Blob` 或 `FileSystemFileHandle`）打开时持有的内存快照流；非快照模式或关闭后为 `null`。
     */
    #memory: MemoryStream | null = null;
    /**
     * Web 内存快照允许增长的字节上限；未设置时不进行额外限制，仅用于快照模式。
     */
    #maxSnapshotBytes?: number;
    /**
     * 由 `FileSystemFileHandle` 打开时保存的句柄引用，用于在 `flushAsync()` 中创建可写流提交快照；其他来源为 `null`，关闭后清空。
     */
    #fileHandle: FileSystemFileHandle | null = null;
    /**
     * 标记内存快照自上次成功提交以来是否存在未写回 `FileSystemFileHandle` 的更改；为 `true` 时同步关闭或同步刷新会被拒绝。
     */
    #dirty: boolean = false;
    /** 当前正在进行的异步 flush Promise；用于拒绝并发 flush。 */
    #flushing?: Promise<void>;
    /** 当前正在进行的异步 close Promise；用于防止重复关闭。 */
    #closing?: Promise<void>;
    /**
     * 通过 `FileStream.open()` 打开 OPFS `FileSystemSyncAccessHandle` 时保存的同步句柄；其他模式或关闭后为 `null`。
     */
    #syncHandle: any = null;
    /**
     * 当前流是否已经完成内部关闭清理；在 `#closeInternal` 中置位，供 `closeAsync()` 与同步释放入口跳过已关闭实例。
     */
    #closed: boolean = false;
    /**
     * 以 Node.js 文件路径或 `file:` URL 同步打开文件流，并按模式与访问权限映射到具体的底层打开标志。
     * 创建/截断类模式会按需清空或新建文件，追加模式把初始位置置于文件末尾；只读权限只允许 `open` 与 `openOrCreate`。
     * 若打开后获取文件长度失败，会先关闭已打开的文件描述符再抛出原始异常。
     * @param path Node.js 文件路径或 `file:` URL。
     * @param mode 打开模式，省略时默认为 `FileMode.open`。
     * @param access 访问权限，省略时默认为 `FileAccess.read`。
     * @throws {TypeError} `path` 类型无效或模式/权限无法识别时抛出。
     * @throws {EvalError} 只读访问搭配了不支持的打开模式，或当前环境不支持 Node.js 文件系统时抛出。
     * @throws {Error} 打开、截断或查询文件状态失败时抛出底层文件系统错误。
     */
    public constructor(path: string | URL, mode?: FileMode | string, access?: FileAccess | string);
    /**
     * 构造器统一入口：识别私有异步令牌以直接装载静态 `open()` 准备好的状态，否则按 Node.js 路径模式解析参数、打开文件描述符并初始化位置与长度。
     * @param params 路径打开参数，或 `[私有令牌, 模式, 权限, 状态对象]` 形式的内部装载参数。
     */
    public constructor(...params: any) {
        super();
        if (params[0] === FileStream.#asyncSourceToken) {
            const state = params[3] as {
                /**
                 * 已加载到内存中的文件快照流；仅 OPFS 同步句柄模式为 `null`。
                 */
                memory: MemoryStream | null;  
                /**
                 * 用于异步提交的 `FileSystemFileHandle`；Node.js 或 OPFS 同步句柄模式为 `null`。
                 */
                handle: FileSystemFileHandle | null;  
                /**
                 * 快照是否存在尚未提交的更改。
                 */
                dirty: boolean;  
                /**
                 * 可选的 OPFS 同步访问句柄；提供时使用同步句柄读写路径而非内存快照。
                 */
                syncHandle?: any;  
                /**
                 * OPFS 同步句柄模式下的初始文件长度；省略时按 0 处理。
                 */
                length?: number;  
                /**
                 * OPFS 同步句柄模式下的初始读写位置；省略时按 0 处理。
                 */
                position?: number;  
                /**
                 * 快照模式允许的最大字节数；省略时不限制。
                 */
                maxSnapshotBytes?: number;
            };
            this.#mode = resolveMode(params[1]);
            this.#access = resolveAccess(params[2]);
            this.#memory = state.memory;
            this.#maxSnapshotBytes = state.maxSnapshotBytes;
            this.#fileHandle = state.handle;
            this.#dirty = state.dirty;
            if (state.syncHandle) {
                this.#syncHandle = state.syncHandle;
                this.#nodeCanRead = this.#access !== "write";
                this.#nodeCanWrite = this.#access !== "read";
                this.#length = state.length ?? 0;
                this.#position = state.position ?? 0;
            }
            return;
        }
        const [pathArg, modeArg, accessArg] = params;
        const isUrl = typeof URL !== "undefined" && pathArg instanceof URL;
        if (typeof pathArg !== "string" && !isUrl) {
            throw new TypeError("“path”必须是字符串或 URL；Web File/FileSystemFileHandle 请使用 FileStream.open()。");
        }
        const mode = resolveMode(modeArg);
        const access = resolveAccess(accessArg);
        if (access === "read" && mode !== "open" && mode !== "openOrCreate") {
            throw new EvalError("只读访问仅支持 FileMode.open 或 FileMode.openOrCreate。");
        }
        const fs = FileStream.#getNodeFs();
        let fd: number;
        /**
         * 使用给定打开标志同步打开文件路径并返回文件描述符；标志映射约定见构造器各模式分支。
         * @param flags Node.js `fs.openSync` 使用的打开标志字符串，例如 `r`、`r+`、`w`、`w+`、`wx`、`wx+`。
         * @returns 成功打开后的文件描述符。
         * @throws {Error} 文件不存在、已存在或权限不足等底层文件系统错误。
         */
        const tryOpen = (flags: string): number => fs.openSync(pathArg, flags);
        switch (mode) {
            case "createNew":
                fd = tryOpen(access === "readWrite" ? "wx+" : "wx");
                break;
            case "create":
                fd = tryOpen(access === "readWrite" ? "w+" : "w");
                break;
            case "open":
                fd = tryOpen(access === "read" ? "r" : "r+");
                break;
            case "openOrCreate": {
                try {
                    fd = tryOpen(access === "read" ? "r" : "r+");
                }
                catch (error: any) {
                    if (error?.code !== "ENOENT")
                        throw error;
                    if (access === "read") {
                        fd = tryOpen("w+");
                        fs.closeSync(fd);
                        fd = tryOpen("r");
                    }
                    else {
                        fd = tryOpen("w+");
                    }
                }
                break;
            }
            case "truncate": {
                fd = tryOpen("r+");
                break;
            }
            case "append": {
                try {
                    fd = tryOpen("r+");
                }
                catch (error: any) {
                    if (error?.code !== "ENOENT")
                        throw error;
                    fd = tryOpen("w+");
                }
                break;
            }
        }
        try {
            if (mode === "truncate")
                fs.ftruncateSync(fd, 0);
            this.#length = fs.fstatSync(fd).size;
        }
        catch (error) {
            try {
                fs.closeSync(fd);
            }
            catch { /* 保留初始化异常。 */ }
            throw error;
        }
        this.#nodeFs = fs;
        this.#nodeFd = fd;
        this.#mode = mode;
        this.#access = access;
        this.#nodeCanRead = access !== "write";
        this.#nodeCanWrite = access !== "read";
        this.#position = mode === "append" ? this.#length : 0;
    }
    /**
     * 统一异步打开 `FileStream`，自动识别来源：Node.js 文件路径或 URL、Web `Blob`/`File`、`FileSystemFileHandle`、OPFS `FileSystemSyncAccessHandle`。
     * `File/Blob` 仅提供只读内存快照；`FileSystemFileHandle` 支持可写内存快照，并需通过 `flushAsync()` 或 `closeAsync()` 把更改提交回文件；OPFS 同步句柄直接同步读写底层文件。
     * 若传入 `maxSnapshotBytes`，必须是安全范围内的非负整数，并限制内存快照的初始大小及后续增长；同步句柄与 Node.js 路径不应用该上限。
     * 打开同步句柄或句柄来源失败时，会在可能的情况下关闭已获取的同步句柄，再抛出原始异常；异步打开过程会等待 `getFile()`、读取快照等 Promise 完成，不提供取消参数。
     * @param source 文件路径、`file:` URL、`Blob`/`File`、`FileSystemFileHandle` 或 OPFS 同步访问句柄。
     * @param options 可选的打开模式、访问权限与 Web 快照字节上限。
     * @returns 解析为已打开 `FileStream` 实例的 Promise。
     * @throws {RangeError} `maxSnapshotBytes` 非法，或快照大小超过该上限时抛出。
     * @throws {TypeError} 来源类型不受支持时抛出。
     * @throws {EvalError} 只读访问搭配了不支持的模式，或试图写入只读 `File/Blob`，或权限/模式与来源能力冲突时抛出。
     * @throws {Error} 来源打开失败、文件已存在或句柄操作失败时抛出。
     */
    public static async open(source: string | URL | Blob | File | FileSystemFileHandle | any, options?: FileStreamOpenOptions): Promise<FileStream> {
        const mode = resolveMode(options?.mode);
        const access = resolveAccess(options?.access);
        const maxSnapshotBytes = options?.maxSnapshotBytes;
        if (maxSnapshotBytes !== undefined && (!Number.isSafeInteger(maxSnapshotBytes) || maxSnapshotBytes < 0)) {
            throw new RangeError("“maxSnapshotBytes”必须是非负安全整数。");
        }
        if (typeof source === "string" || (typeof URL !== "undefined" && source instanceof URL)) {
            return new FileStream(source as any, options?.mode ?? FileMode.open, options?.access ?? FileAccess.read);
        }
        const isSyncHandle = !!source && typeof (source as any).read === "function" && typeof (source as any).write === "function" && typeof (source as any).truncate === "function" && typeof (source as any).getSize === "function";
        if (isSyncHandle) {
            if (access === "read" && mode !== "open" && mode !== "openOrCreate") {
                throw new EvalError("只读访问仅支持 FileMode.open 或 FileMode.openOrCreate。");
            }
            try {
                if (mode === "createNew" && source.getSize() > 0)
                    throw new Error("文件已存在。");
                if (mode === "create" || mode === "createNew" || mode === "truncate")
                    source.truncate(0);
                const length = source.getSize();
                const position = mode === "append" ? length : 0;
                return new (FileStream as any)(FileStream.#asyncSourceToken, mode, access, {
                    /** 通过同步句柄直接读写，不创建内存快照。 */
                    memory: null,
                    /** 同步模式不需要异步文件句柄。 */
                    handle: null,
                    /** 未产生需要回写的快照修改。 */
                    dirty: false,
                    /** 执行原位读写和截断的同步访问句柄。 */
                    syncHandle: source,
                    /** 按打开模式处理后文件的字节长度。 */
                    length,
                    /** 追加时从文件末尾开始，否则从起点开始。 */
                    position
                }) as FileStream;
            }
            catch (error) {
                try {
                    source.close?.();
                }
                catch { /* 保留初始化异常。 */ }
                throw error;
            }
        }
        const isHandle = !!source && typeof (source as FileSystemFileHandle).getFile === "function";
        if (!isHandle) {
            if (!source || typeof (source as Blob).arrayBuffer !== "function") {
                throw new TypeError("“source”必须是文件路径、URL、Blob/File 或文件句柄。");
            }
            if (access !== "read") {
                throw new EvalError("File/Blob 是只读的，无法写入。");
            }
            if (mode !== "open" && mode !== "openOrCreate") {
                throw new EvalError("File/Blob 仅支持 FileMode.open 或 FileMode.openOrCreate。");
            }
            const bytes = await readSnapshot(source, maxSnapshotBytes);
            const memory = new MemoryStream(bytes, false);
            return new (FileStream as any)(FileStream.#asyncSourceToken, mode, access, {
                /** 保存 Blob 或 File 内容的只读内存流。 */
                memory,
                /** 只读数据源没有用于回写的文件句柄。 */
                handle: null,
                /** 只读快照始终无需回写。 */
                dirty: false
            }) as FileStream;
        }
        const handle = source as FileSystemFileHandle;
        if (access === "read" && mode !== "open" && mode !== "openOrCreate") {
            throw new EvalError("只读访问仅支持 FileMode.open 或 FileMode.openOrCreate。");
        }
        let file: File | null = null;
        try {
            file = await handle.getFile();
        }
        catch (error) {
            const name = (error as { name?: unknown } | null)?.name;
            if (name !== "NotFoundError" || mode === "open" || mode === "truncate") {
                throw error;
            }
        }
        if (mode === "createNew" && file) {
            throw new Error("文件已存在。");
        }
        const writable = access !== "read";
        let memory: MemoryStream;
        let dirty = false;
        if (mode === "create" || mode === "createNew" || mode === "truncate") {
            memory = writable ? new MemoryStream() : new MemoryStream(new Uint8Array(0), false);
            dirty = writable;
        }
        else if (file) {
            const bytes = await readSnapshot(file, maxSnapshotBytes);
            if (writable) {
                memory = new MemoryStream(bytes.length);
                if (bytes.length > 0) {
                    memory.write(bytes, 0, bytes.length);
                    memory.position = 0;
                }
            }
            else {
                memory = new MemoryStream(bytes, false);
            }
        }
        else {
            memory = writable ? new MemoryStream() : new MemoryStream(new Uint8Array(0), false);
            dirty = writable;
        }
        if (mode === "append") {
            memory.position = memory.length;
        }
        return new (FileStream as any)(FileStream.#asyncSourceToken, mode, access, {
            /** 承载文件快照并维护读写位置的内存流。 */
            memory,
            /** 刷新快照时使用的原始文件句柄。 */
            handle,
            /** 新建或截断文件后是否需要回写空快照。 */
            dirty,
            /** 限制后续写入和扩展长度的快照字节上限。 */
            maxSnapshotBytes
        }) as FileStream;
    }
    /**
     * 在向内存快照写入或调整长度前校验目标长度是否超过 `maxSnapshotBytes` 上限，并在必要时预先限制 `MemoryStream` 的扩容幅度。
     * 当目标大小需要扩容且 `MemoryStream` 下一次默认扩容（至少 256 字节或容量翻倍）会越过上限时，直接把容量设置为上限值；
     * 未配置上限时直接放行，不改变快照容量。
     * @param memory 即将被写入或调整长度的内存快照流。
     * @param size 写入或调整后需要容纳的字节大小。
     * @throws {RangeError} 目标大小不是非负安全整数或超过 `maxSnapshotBytes` 上限时抛出。
     */
    #reserveSnapshot(memory: MemoryStream, size: number): void {
        const limit = this.#maxSnapshotBytes;
        if (limit === undefined)
            return;
        if (!Number.isSafeInteger(size) || size < 0 || size > limit)
            throw new RangeError("快照超出 maxSnapshotBytes 限制。");
        // MemoryStream 默认至少扩展到 256 字节或容量翻倍，必要时提前限制扩容。
        if (size > memory.capacity && Math.max(256, memory.capacity * 2) > limit)
            memory.capacity = limit;
    }
    /**
     * 指示当前流是否支持读取：内存快照模式要求访问权限不是只写且快照本身可读，Node.js/OPFS 模式返回打开时确定的读能力。
     */
    public override get canRead(): boolean {
        if (this.#memory) {
            return this.#access !== "write" && this.#memory.canRead;
        }
        return this.#nodeCanRead;
    }
    /**
     * 指示当前流是否支持定位；`FileStream` 在未释放时始终支持按位置读写或调整位置。
     */
    public override get canSeek(): boolean {
        return true;
    }
    /**
     * 指示当前流是否支持写入：内存快照模式要求访问权限不是只读且快照本身可写，Node.js/OPFS 模式返回打开时确定的写能力。
     */
    public override get canWrite(): boolean {
        if (this.#memory) {
            return this.#access !== "read" && this.#memory.canWrite;
        }
        return this.#nodeCanWrite;
    }
    /**
     * 获取当前流的逻辑长度（字节）：内存快照模式返回快照长度，Node.js/OPFS 模式返回最近同步维护的文件长度。
     */
    public override get length(): number {
        if (this.#memory) {
            return this.#memory.length;
        }
        return this.#length;
    }
    /**
     * 获取当前读写位置（字节）：内存快照模式委托给快照流，其他模式返回本流维护的位置。
     */
    public override get position(): number {
        if (this.#memory) {
            return this.#memory.position;
        }
        return this.#position;
    }
    /**
     * 设置当前读写位置：内存快照模式校验并写入快照流；Node.js/OPFS 模式要求为非负整数，允许位置暂时超过当前文件长度。
     * @param value 新的读写位置（字节）。
     * @throws {RangeError} Node.js/OPFS 模式下位置不是非负整数，或快照模式超出其允许范围时抛出。
     */
    public override set position(value: number) {
        if (this.#memory) {
            this.#memory.position = value;
            return;
        }
        if (!Number.isInteger(value) || value < 0) {
            throw new RangeError("“position”必须是非负整数。");
        }
        this.#position = value;
    }
    /**
     * 从当前读写位置读取最多 `count` 个字节到目标数组指定区间，并前移读写位置。
     * 内存快照模式委托快照流读取；OPFS 同步句柄按绝对位置参数读取；Node.js 文件模式通过位置参数同步读取文件描述符。
     * @param buffer 接收读出数据的目标字节数组。
     * @param offset 目标数组中的起始写入下标，不能小于 0。
     * @param count 最多读取的字节数，不能为负数且不能超过目标数组剩余空间。
     * @returns 实际读取的字节数；到达文件或快照末尾时返回 0。
     * @throws {EvalError} 当前流不允许读取（只写权限或只读快照不匹配）时抛出。
     * @throws {TypeError} 非快照路径下 `buffer` 不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 目标数组区间越界时抛出。
     */
    public override read(buffer: Uint8Array, offset: number, count: number): number {
        if (this.#memory) {
            if (this.#access === "write")
                throw new EvalError("当前流不支持读取。");
            return this.#memory.read(buffer, offset, count);
        }
        if (!this.#nodeCanRead) {
            throw new EvalError("当前流不支持读取。");
        }
        if (!(buffer instanceof Uint8Array)) {
            throw new TypeError("“buffer”必须是 Uint8Array。");
        }
        if (offset < 0 || count < 0 || buffer.length - offset < count) {
            throw new RangeError("“offset”和“count”超出范围。");
        }
        if (count === 0)
            return 0;
        if (this.#syncHandle) {
            const bytesRead: number = this.#syncHandle.read(buffer.subarray(offset, offset + count), {
                /** 本次读取在文件中的起始字节位置。 */
                at: this.#position
            });
            this.#position += bytesRead;
            return bytesRead;
        }
        const bytesRead: number = this.#nodeFs.readSync(this.#nodeFd, buffer, offset, count, this.#position);
        this.#position += bytesRead;
        return bytesRead;
    }
    /**
     * 从源数组指定区间读取 `count` 个字节并写入当前读写位置，随后前移位置；写入越过原长度时同步更新逻辑长度。
     * 内存快照模式会先按 `maxSnapshotBytes` 预留校验，再写入快照，并在通过 `FileSystemFileHandle` 打开时标记未提交更改。
     * Node.js 与 OPFS 同步句柄模式通过循环写入直到写完请求字节数或底层返回非正写入数，期间逐字节推进位置。
     * @param buffer 提供写入数据的源字节数组。
     * @param offset 源数组中的起始读取下标，不能小于 0。
     * @param count 要写入的字节数，不能小于 0，且不能超出源数组剩余空间。
     * @throws {EvalError} 当前流不允许写入时抛出。
     * @throws {TypeError} `buffer` 不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 源数组区间无效、写入越界或超过 `maxSnapshotBytes` 上限时抛出。
     */
    public override write(buffer: Uint8Array, offset: number, count: number): void {
        if (this.#closing) throw new Error("文件流正在关闭。");
        if (this.#memory) {
            if (this.#access === "read")
                throw new EvalError("当前流不支持写入。");
            if (!(buffer instanceof Uint8Array))
                throw new TypeError("“buffer”必须是 Uint8Array。");
            if (!Number.isInteger(offset) || !Number.isInteger(count) || offset < 0 || count < 0 || offset + count > buffer.length) {
                throw new RangeError("“offset”和“count”超出范围。");
            }
            this.#reserveSnapshot(this.#memory, this.#memory.position + count);
            this.#memory.write(buffer, offset, count);
            if (this.#fileHandle)
                this.#dirty = true;
            return;
        }
        if (!this.#nodeCanWrite) {
            throw new EvalError("当前流不支持写入。");
        }
        if (!(buffer instanceof Uint8Array)) {
            throw new TypeError("“buffer”必须是 Uint8Array。");
        }
        if (offset < 0 || count < 0 || buffer.length - offset < count) {
            throw new RangeError("“offset”和“count”超出范围。");
        }
        if (count === 0)
            return;
        if (this.#syncHandle) {
            let written = 0;
            while (written < count) {
                const n: number = this.#syncHandle.write(buffer.subarray(offset + written, offset + count), {
                    /** 扣除已写部分后，下一段数据的文件写入位置。 */
                    at: this.#position
                });
                if (n <= 0)
                    break;
                written += n;
                this.#position += n;
            }
            if (this.#position > this.#length)
                this.#length = this.#position;
            return;
        }
        let written = 0;
        while (written < count) {
            const n: number = this.#nodeFs.writeSync(this.#nodeFd, buffer, offset + written, count - written, this.#position);
            if (n <= 0)
                break;
            written += n;
            this.#position += n;
        }
        if (this.#position > this.#length) {
            this.#length = this.#position;
        }
    }
    /**
     * 将读写位置调整到相对指定基准点偏移 `offset` 的新位置；内存快照模式委托给快照流处理。
     * Node.js/OPFS 模式接受 `SeekOrigin` 枚举值或对应小写字符串（`begin`、`current`、`end`），新位置可超过当前文件长度。
     * @param offset 相对基准点的字节偏移量，可正可负。
     * @param origin 定位基准点：流开头、当前位置或流末尾。
     * @returns 调整后的新位置（字节）；快照模式返回快照流报告的绝对位置。
     * @throws {SyntaxError} 非快照模式收到无效定位基准时抛出。
     * @throws {RangeError} 非快照模式计算出的位置不是整数或为负数时抛出。
     */
    public override seek(offset: number, origin: SeekOrigin): number {
        if (this.#memory) {
            return this.#memory.seek(offset, origin);
        }
        const originKey: any = origin;
        let newPosition: number;
        if (originKey === SeekOrigin.begin || originKey === "begin") {
            newPosition = offset;
        }
        else if (originKey === SeekOrigin.current || originKey === "current") {
            newPosition = this.#position + offset;
        }
        else if (originKey === SeekOrigin.end || originKey === "end") {
            newPosition = this.#length + offset;
        }
        else {
            throw new SyntaxError("无效的查找起始位置。");
        }
        if (!Number.isInteger(newPosition) || newPosition < 0) {
            throw new RangeError("查找超出范围。");
        }
        this.#position = newPosition;
        return newPosition;
    }
    /**
     * 将文件或内存快照的长度设为指定值；扩展部分在快照中补零，文件模式通过截断/扩展系统调用调整。
     * 内存快照模式受 `maxSnapshotBytes` 限制并标记未提交更改；Node.js/OPFS 模式调整后将超出新长度的读写位置收拢到末尾。
     * @param value 新的文件长度（字节），必须为非负整数。
     * @throws {EvalError} 当前流不允许写入时抛出。
     * @throws {RangeError} 长度不是非负整数、超出快照上限或底层拒绝时抛出。
     */
    public override setLength(value: number): void {
        if (this.#closing) throw new Error("文件流正在关闭。");
        if (this.#memory) {
            if (this.#access === "read")
                throw new EvalError("当前流不支持写入。");
            this.#reserveSnapshot(this.#memory, value);
            this.#memory.setLength(value);
            if (this.#fileHandle)
                this.#dirty = true;
            return;
        }
        if (!this.#nodeCanWrite) {
            throw new EvalError("当前流不支持写入。");
        }
        if (!Number.isInteger(value) || value < 0) {
            throw new RangeError("“value”必须是非负整数。");
        }
        if (this.#syncHandle) {
            this.#syncHandle.truncate(value);
        }
        else {
            this.#nodeFs.ftruncateSync(this.#nodeFd, value);
        }
        this.#length = value;
        if (this.#position > value) {
            this.#position = value;
        }
    }
    /**
     * 同步刷新流：Node.js 模式调用 `fsync` 将文件数据同步到存储设备，OPFS 模式刷新同步句柄；
     * 内存快照模式本身无需落盘，但若通过 `FileSystemFileHandle` 打开且存在未提交更改，则拒绝同步刷新并提示改用异步提交方法。
     * @throws {Error} `FileSystemFileHandle` 快照存在未提交写入时抛出。
     */
    public override flush(): void {
        if (this.#memory) {
            if (this.#fileHandle && (this.#dirty || this.#flushing)) {
                throw new Error("FileSystemFileHandle 的写入尚未提交，请使用 flushAsync() 或 closeAsync()。");
            }
            this.#memory.flush();
            return;
        }
        if (this.#syncHandle) {
            this.#syncHandle.flush();
            return;
        }
        this.#nodeFs.fsyncSync(this.#nodeFd);
    }
    /**
     * 异步刷新流：对 `FileSystemFileHandle` 内存快照，会把当前有效长度内的全部数据通过可写流写回文件，
     * 写入并关闭可写流成功后清除脏标记；失败时尝试中止可写流并继续抛出原异常。其他模式直接执行同步 `flush()`。
     * @returns 刷新或写回完成时兑现的 Promise；底层失败时拒绝。
     */
    public override flushAsync(): Promise<void> {
        if (this.#flushing) return this.#flushing;
        const memory = this.#memory, handle = this.#fileHandle;
        if (!memory || !handle || !this.#dirty) return super.flushAsync();
        // 在调用外部句柄之前登记唯一的提交任务。写回期间的新修改由同一任务继续提交。
        return this.#flushing = Promise.resolve().then(/** 逐次回写内存快照，直到写入期间没有新的修改。 */ async () => {
            try {
                while (this.#dirty) {
                    const data = memory.getBuffer(false).slice(0, memory.length);
                    this.#dirty = false;
                    const writer = await handle.createWritable();
                    try {
                        await writer.write(data);
                        await writer.close();
                    } catch (error) {
                        try { await writer.abort?.(); } catch { /* 保留原异常 */ }
                        throw error;
                    }
                }
            } catch (error) {
                this.#dirty = true;
                throw error;
            } finally {
                this.#flushing = undefined;
            }
        });
    }
    /**
     * 异步关闭流：并发关闭共享同一提交任务，关闭期间不再接受新写入。
     * 无论刷新成功与否，最终都会释放底层文件描述符、同步句柄和快照引用并把实例标记为已释放，刷新异常会继续向外抛出。
     * @returns 关闭与资源清理完成时兑现的 Promise；写回或底层关闭失败时拒绝。
     */
    public closeAsync(): Promise<void> {
        if (this.#closed) return Promise.resolve();
        return this.#closing ??= this.flushAsync().finally(/** 无论刷新成功与否都关闭句柄，不再重复刷新。 */ () => this.#closeInternal(false));
    }
    /**
     * 同步释放文件流：若基于 `FileSystemFileHandle` 且存在未提交更改，会拒绝关闭并抛出异常；
     * 其余情况立即执行同步清理（关闭文件描述符或刷新并关闭 OPFS 同步句柄），释放内存快照引用并把实例标记为已释放。
     */
    public override [Symbol.dispose](): void {
        if (this.#closed)
            return;
        if (this.#closing || this.#flushing || (this.#fileHandle && this.#dirty)) {
            throw new Error("FileSystemFileHandle 的写入尚未提交，请使用 closeAsync() 提交后再关闭。");
        }
        this.#closeInternal();
    }
    /**
     * 内部关闭实现：标记关闭后，依次处理 OPFS 同步句柄（按参数决定是否先刷新，再确保关闭句柄）与 Node.js 文件描述符（忽略关闭时的异常）；
     * 无论中间是否抛错，最终都会清空内存快照、文件句柄引用与脏标记，并把实例标记为已释放。
     * @param flushSyncHandle 关闭 OPFS 同步句柄前是否先调用其 `flush()`，默认 `true`；异步关闭路径已单独刷新过时传入 `false`。
     */
    #closeInternal(flushSyncHandle = true): void {
        this.#closed = true;
        try {
            if (this.#syncHandle) {
                const handle = this.#syncHandle;
                this.#syncHandle = null;
                try {
                    if (flushSyncHandle)
                        handle.flush();
                }
                finally {
                    handle.close();
                }
            }
            if (this.#nodeFd !== null) {
                const fd = this.#nodeFd;
                this.#nodeFd = null;
                try {
                    this.#nodeFs.closeSync(fd);
                }
                catch {
                    // 忽略关闭文件描述符时的异常。
                }
            }
        }
        finally {
            this.#memory = null;
            this.#fileHandle = null;
            this.#dirty = false;
            setDisposeStatus(this);
        }
    }
    /**
     * 获取 Node.js 内置的 `fs` 模块，供同步路径式构造与文件系统读写使用；
     * 浏览器等缺少 `process.getBuiltinModule` 或无法加载 `node:fs` 的环境会抛出 `EvalError` 并提示改用 `FileStream.open()`。
     * @returns Node.js 的 `fs` 模块对象。
     * @throws {EvalError} 当前环境不支持 Node.js 文件系统时抛出。
     */
    static #getNodeFs(): any {
        const processObject = (globalThis as any).process;
        if (!processObject || typeof processObject.getBuiltinModule !== "function") {
            throw new EvalError("当前环境不支持 Node.js 文件系统，请使用 FileStream.open(File | FileSystemFileHandle)。");
        }
        const fs = processObject.getBuiltinModule("node:fs");
        if (!fs) {
            throw new EvalError("当前环境不支持 Node.js 文件系统，请使用 FileStream.open(File | FileSystemFileHandle)。");
        }
        return fs;
    }
}
