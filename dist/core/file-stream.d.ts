import FileAccess from "./file-access.js";
import FileMode from "./file-mode.js";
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
 * 提供基于文件系统的字节流。
 * 在 Node.js 环境中，可用文件路径直接同步打开文件描述符并按位置读写、截断与 `fsync`；在 Web 环境中可通过 `FileStream.open(File | FileSystemFileHandle | FileSystemSyncAccessHandle)` 打开文件。
 * 内存占用与上限：Web `Blob`/`File`、`FileSystemFileHandle` 与 OPFS 同步句柄来源均通过整份内存快照工作，其中 `File/Blob` 快照只读；
 * 设置 `maxSnapshotBytes` 后会限制快照初始大小及后续写入/扩展长度，一旦超过即抛出 `RangeError`，未设置时仅受运行时可用内存和底层数组上限约束。Node.js 文件模式不在内存中缓存整文件，不适用该快照上限。
 * 资源释放：`closeAsync()` 会先提交未保存的更改（对 `FileSystemFileHandle` 以可写流方式写回）再关闭并释放底层文件描述符、同步句柄或内存快照；同步 `[Symbol.dispose]()` 在存在未提交的句柄更改时会拒绝关闭，其余情况执行同步关闭与清理。关闭时即使底层清理出错也会释放引用并标记实例已释放，之后访问成员会抛错。
 * 并发语义：流内部的位置、脏标记、文件描述符与内存快照均为可变共享状态，不支持多个异步任务并发读写同一实例，也未提供基于 `AbortSignal` 的取消；对 `FileSystemFileHandle` 的异步提交不能在并发刷新与写入之间交错依赖。
 */
export default class FileStream extends Stream {
    #private;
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
    constructor(path: string | URL, mode?: FileMode | string, access?: FileAccess | string);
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
    static open(source: string | URL | Blob | File | FileSystemFileHandle | any, options?: FileStreamOpenOptions): Promise<FileStream>;
    /**
     * 指示当前流是否支持读取：内存快照模式要求访问权限不是只写且快照本身可读，Node.js/OPFS 模式返回打开时确定的读能力。
     */
    get canRead(): boolean;
    /**
     * 指示当前流是否支持定位；`FileStream` 在未释放时始终支持按位置读写或调整位置。
     */
    get canSeek(): boolean;
    /**
     * 指示当前流是否支持写入：内存快照模式要求访问权限不是只读且快照本身可写，Node.js/OPFS 模式返回打开时确定的写能力。
     */
    get canWrite(): boolean;
    /**
     * 获取当前流的逻辑长度（字节）：内存快照模式返回快照长度，Node.js/OPFS 模式返回最近同步维护的文件长度。
     */
    get length(): number;
    /**
     * 获取当前读写位置（字节）：内存快照模式委托给快照流，其他模式返回本流维护的位置。
     */
    get position(): number;
    /**
     * 设置当前读写位置：内存快照模式校验并写入快照流；Node.js/OPFS 模式要求为非负整数，允许位置暂时超过当前文件长度。
     * @param value 新的读写位置（字节）。
     * @throws {RangeError} Node.js/OPFS 模式下位置不是非负整数，或快照模式超出其允许范围时抛出。
     */
    set position(value: number);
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
    read(buffer: Uint8Array, offset: number, count: number): number;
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
    write(buffer: Uint8Array, offset: number, count: number): void;
    /**
     * 将读写位置调整到相对指定基准点偏移 `offset` 的新位置；内存快照模式委托给快照流处理。
     * Node.js/OPFS 模式接受 `SeekOrigin` 枚举值或对应小写字符串（`begin`、`current`、`end`），新位置可超过当前文件长度。
     * @param offset 相对基准点的字节偏移量，可正可负。
     * @param origin 定位基准点：流开头、当前位置或流末尾。
     * @returns 调整后的新位置（字节）；快照模式返回快照流报告的绝对位置。
     * @throws {SyntaxError} 非快照模式收到无效定位基准时抛出。
     * @throws {RangeError} 非快照模式计算出的位置不是整数或为负数时抛出。
     */
    seek(offset: number, origin: SeekOrigin): number;
    /**
     * 将文件或内存快照的长度设为指定值；扩展部分在快照中补零，文件模式通过截断/扩展系统调用调整。
     * 内存快照模式受 `maxSnapshotBytes` 限制并标记未提交更改；Node.js/OPFS 模式调整后将超出新长度的读写位置收拢到末尾。
     * @param value 新的文件长度（字节），必须为非负整数。
     * @throws {EvalError} 当前流不允许写入时抛出。
     * @throws {RangeError} 长度不是非负整数、超出快照上限或底层拒绝时抛出。
     */
    setLength(value: number): void;
    /**
     * 同步刷新流：Node.js 模式调用 `fsync` 将文件数据同步到存储设备，OPFS 模式刷新同步句柄；
     * 内存快照模式本身无需落盘，但若通过 `FileSystemFileHandle` 打开且存在未提交更改，则拒绝同步刷新并提示改用异步提交方法。
     * @throws {Error} `FileSystemFileHandle` 快照存在未提交写入时抛出。
     */
    flush(): void;
    /**
     * 异步刷新流：对 `FileSystemFileHandle` 内存快照，会把当前有效长度内的全部数据通过可写流写回文件，
     * 写入并关闭可写流成功后清除脏标记；失败时尝试中止可写流并继续抛出原异常。其他模式直接执行同步 `flush()`。
     * @returns 刷新或写回完成时兑现的 Promise；底层失败时拒绝。
     */
    flushAsync(): Promise<void>;
    /**
     * 异步关闭流：并发关闭共享同一提交任务，关闭期间不再接受新写入。
     * 无论刷新成功与否，最终都会释放底层文件描述符、同步句柄和快照引用并把实例标记为已释放，刷新异常会继续向外抛出。
     * @returns 关闭与资源清理完成时兑现的 Promise；写回或底层关闭失败时拒绝。
     */
    closeAsync(): Promise<void>;
    /**
     * 同步释放文件流：若基于 `FileSystemFileHandle` 且存在未提交更改，会拒绝关闭并抛出异常；
     * 其余情况立即执行同步清理（关闭文件描述符或刷新并关闭 OPFS 同步句柄），释放内存快照引用并把实例标记为已释放。
     */
    [Symbol.dispose](): void;
}
//# sourceMappingURL=file-stream.d.ts.map