/**
 * 纯 TypeScript 原生 ZIP（PKZIP）读写实现，不依赖第三方库或 node:zlib。
 * 支持 Store（0）与 Deflate（8）、UTF-8 文件名、DataDescriptor 读取、
 * ZIP64、多磁盘/分卷归档、传统 ZipCrypto、WinZip AES（AE-1/AE-2）与 PKWARE SES（单密码 AES / 证书接收者）。
 */
import Enum from "@jyostudio/enum";
import { RSA } from "../crypto/asymmetric/rsa.js";
import SeekOrigin from "../core/seek-origin.js";
import Stream from "../core/stream.js";
import { type StrongBits, type StrongCertificateRecipient, type StrongRecipientInput } from "./zip-strong.js";
import CompressionLevel, { type CompressionLevelInput } from "./compression-level.js";
import { type ZipDiskPosition } from "./split-output.js";
import { type ZipCentralDirectoryCompression, type ZipCentralDirectoryHashInput } from "./zip-cd-crypto.js";
/**
 * ZIP 归档打开模式（对应 .NET ZipArchiveMode）。
 * @enum
 */
export declare class ZipArchiveMode extends Enum {
    #private;
    /**
     * 只读打开现有 ZIP 归档。
     * @returns 只读模式枚举实例。
     */
    static get read(): ZipArchiveMode;
    /**
     * 创建新 ZIP 归档（覆盖基础流中的原有内容）。
     * @returns 创建模式枚举实例。
     */
    static get create(): ZipArchiveMode;
    /**
     * 打开现有 ZIP 归档，允许添加、修改与删除条目，关闭时重写归档。
     * @returns 更新模式枚举实例。
     */
    static get update(): ZipArchiveMode;
}
/** ZIP 归档模式输入：枚举成员、名称字符串或 0/1/2。 */
export type ZipArchiveModeInput = ZipArchiveMode | string | number;
/** ZIP 条目可使用的压缩方法：0 = Store，8 = Deflate。 */
export type ZipCompressionMethod = 0 | 8;
/** ZIP 条目加密方式。 */
export type ZipEncryption = "none" | "zipcrypto" | "aes128" | "aes192" | "aes256" | `strong${StrongBits}`;
/** ZIP 加密方式输入，也接受如 "aes256-ae1"、"traditional" 等别名。 */
export type ZipEncryptionInput = ZipEncryption | string;
/** 密码输入：字符串按 UTF-8 编码，也支持直接传入字节数组。 */
export type ZipPassword = string | Uint8Array;
/** ZIP 强加密（SES）证书接收者输入别名：X.509 证书 PEM/DER、RSA 公钥对象、SPKI/RSA 公钥 PEM/DER 或已解析接收者。 */
export type ZipSesRecipientInput = StrongRecipientInput;
/** ZIP 强加密（SES）证书解密私钥：RSA 实例、PKCS#8/PKCS#1 私钥 PEM 字符串或 DER 字节。 */
export type ZipPrivateKey = RSA | Uint8Array | string;
/** 创建 ZIP 条目时的可选元数据、压缩方法与加密选项。 */
export interface ZipEntryOptions {
    /** 覆盖压缩方法；未指定时由 compressionLevel 推导（none → Store，其余 → Deflate）。 */
    compressionMethod?: ZipCompressionMethod | "store" | "stored" | "deflate" | "deflated" | "none" | string | number;
    /** 压缩级别（与 createEntry 的压缩级别参数等价）。 */
    compressionLevel?: CompressionLevelInput;
    /** compressionLevel 的别名。 */
    level?: CompressionLevelInput;
    /** 最后修改时间，默认当前时间。 */
    lastWriteTime?: Date;
    /** 条目注释（UTF-8，最长 65535 字节）。 */
    comment?: string;
    /** 加密密码；提供密码但未指定 encryption 时默认使用 ZipCrypto。 */
    password?: ZipPassword;
    /** 加密方式：none、zipcrypto、aes128/192/256 或 strong128/192/256（PKWARE SES 单密码 AES）。 */
    encryption?: ZipEncryptionInput;
    /** encrypt 作为 encryption 的别名。 */
    encrypt?: ZipEncryptionInput;
    /** SES 证书接收者列表；提供时若未指定 encryption 则默认使用 strong256，与 password 同时提供时为密码或证书组合模式。 */
    recipients?: readonly ZipSesRecipientInput[];
    /** recipients 的别名。 */
    certificateRecipients?: readonly ZipSesRecipientInput[];
    /** 证书模式或组合模式的解密私钥，用于读取既有证书条目或在 Update 中重新加密（RSA 实例、PEM 或 DER）。 */
    privateKey?: ZipPrivateKey;
    /** privateKey 的别名（decryptionKey）。 */
    decryptionKey?: ZipPrivateKey;
    /** WinZip AES 版本：1 = AE-1（保留 CRC），2 = AE-2（CRC 置 0，默认）。 */
    aesVersion?: 1 | 2;
    /** aesVersion 的别名（aeVersion）。 */
    aeVersion?: 1 | 2;
    /** 可选的 AES salt（长度必须与密钥强度匹配：8/12/16 字节）。 */
    salt?: Uint8Array;
    /** 已知的未压缩大小（流式写入时用于提前决定 ZIP64/本地头布局）。 */
    size?: number;
    /** size 的别名。 */
    uncompressedSize?: number;
    /** 强制该条目使用 ZIP64 本地头/中央目录结构。 */
    zip64?: boolean;
}
/** ZipArchive 选项：密码、加密默认值、ZIP64 强制开关与分卷输出设置。 */
export interface ZipArchiveOptions {
    /** 以选项对象作为第三参数时指定 leaveOpen；缺省 false。 */
    leaveOpen?: boolean;
    /** 默认密码（读取加密条目或创建加密条目时使用）。 */
    password?: ZipPassword;
    /** 新建条目默认加密方式；提供 password 而未指定时默认为 zipcrypto。 */
    encryption?: ZipEncryptionInput;
    /** encrypt 作为 encryption 的别名。 */
    encrypt?: ZipEncryptionInput;
    /** 归档默认 SES 证书接收者列表；提供时若未指定 encryption 则默认使用 strong256，与 password 同时提供时为组合模式。 */
    recipients?: readonly ZipSesRecipientInput[];
    /** recipients 的别名。 */
    certificateRecipients?: readonly ZipSesRecipientInput[];
    /** 读取/更新既有证书条目所用的 RSA 私钥（RSA 实例、PEM 或 DER）。 */
    privateKey?: ZipPrivateKey;
    /** privateKey 的别名（decryptionKey）。 */
    decryptionKey?: ZipPrivateKey;
    /** 默认 AES 版本（1 = AE-1，2 = AE-2，默认 2）。 */
    aesVersion?: 1 | 2;
    /** aesVersion 的别名。 */
    aeVersion?: 1 | 2;
    /** 新建 AES 条目的默认 salt（主要用于测试/确定性输出）。 */
    salt?: Uint8Array;
    /** 强制写入 ZIP64 结构（即使数据很小，用于测试/兼容）。 */
    forceZip64?: boolean;
    /** forceZip64 的别名。 */
    useZip64?: boolean;
    /** 分卷最大字节数；设置后关闭时生成多个卷（卷大小不超过该值）。 */
    splitSize?: number;
    /** splitSize 的别名。 */
    maxVolumeSize?: number;
    /** splitSize 的别名。 */
    volumeSize?: number;
    /** 分卷的首卷是否写入 PK\x07\x08 spanning marker，默认 true。 */
    spanningMarker?: boolean;
    /** 分卷输出目标流（可与单个/空 source 配合使用）。 */
    volumes?: Stream[];
    /** volumes 的别名。 */
    volumeStreams?: Stream[];
    /** volumes 的别名。 */
    outputVolumes?: Stream[];
    /** 是否加密 ZIP 中央目录（PKWARE APPNOTE §7.3，读取时自动检测）。 */
    encryptCentralDirectory?: boolean;
    /** encryptCentralDirectory 的别名。 */
    centralDirectoryEncryption?: boolean;
    /** 中央目录加密前使用的压缩方法，默认 "deflate"（支持 0/"store" 与 8/"deflate"）。 */
    centralDirectoryCompression?: ZipCentralDirectoryCompression;
    /** 中央目录明文哈希算法，默认 "none"（支持 none/crc32/md5/sha1/sha256/sha384/sha512 或对应 HashID）。 */
    centralDirectoryHash?: ZipCentralDirectoryHashInput;
    /** 中央目录加密的 AES 密钥位数，默认 256；未指定时优先从默认强加密方式推断。 */
    centralDirectoryBits?: StrongBits;
}
/** addEntry 可写入的数据类型。 */
export type ZipEntryData = Uint8Array | ArrayBuffer | ArrayBufferView | string;
/** ZIP 卷输入源的单卷表示：可定位流、字节数组、ArrayBuffer 或其视图。 */
export type ZipVolumeSource = Stream | Uint8Array | ArrayBuffer | ArrayBufferView;
/**
 * ZipArchive 输入源：单个流/字节数据，或多个卷（Stream[] / Uint8Array[] / 混合数组）。
 * Create 模式下 Stream[] 表示分卷输出目标；空数组表示仅通过 `archive.volumes` 取出结果。
 */
export type ZipArchiveSource = ZipVolumeSource | ZipVolumeSource[];
/** 顺序条目只能消费一次；带描述符时，长度与 CRC 在数据读完后才可用。 */
export interface ZipSequentialEntry {
    /** 顺序条目的完整名称（使用 “/” 分隔）。 */
    readonly fullName: string;
    /** 该顺序条目是否为目录（名称以 “/” 结尾）。 */
    readonly isDirectory: boolean;
    /** 实际解压方法：0 为 Store，8 为 Deflate。 */
    readonly compressionMethod: ZipCompressionMethod;
    /** 顺序条目解析出的加密方式。 */
    readonly encryption: ZipEncryption;
    /** 由本地文件头 DOS 时间/日期字段解码得到的最后修改时间（本地时区）。 */
    readonly lastWriteTime: Date;
    /** 未压缩大小；带数据描述符时在读完数据前为 undefined。 */
    readonly uncompressedSize: number | undefined;
    /** 压缩大小；带数据描述符时在读完数据前为 undefined。 */
    readonly compressedSize: number | undefined;
    /** 未压缩数据的 CRC32；带数据描述符时在读完数据前为 undefined。 */
    readonly crc32: number | undefined;
    /** 逐块解压，迭代至结束时验证完整性。 */
    readonly data: IterableIterator<Uint8Array>;
}
/** 异步顺序读取条目的公开视图，其 data 为可异步迭代的一次性解压流。 */
export interface ZipSequentialAsyncEntry extends Omit<ZipSequentialEntry, "data"> {
    /** 逐块异步解压结果的迭代器，读完时完成完整性校验。 */
    readonly data: AsyncIterableIterator<Uint8Array>;
}
/** ZIP 头中的单个扩展字段（16 位 ID 与负载）。 */
interface ExtraField {
    /** 扩展字段的 16 位头部 ID。 */
    id: number;
    /** 扩展字段的实际负载字节。 */
    data: Uint8Array;
}
/** ZipArchive 内部维护的条目可变记录，集中保存头字段、数据缓存、加密状态与流式写入信息。 */
interface EntryRecord {
    /** 条目在归档内的完整路径名称（使用 “/” 分隔）。 */
    fullName: string;
    /** 名称是否以 “/” 结尾、代表目录条目。 */
    isDirectory: boolean;
    /** 条目实际使用的 ZIP 压缩方法：0 为 Store，8 为 Deflate。 */
    compressionMethod: number;
    /** ZIP 头中记录的原始压缩方法（AES 条目为 99）。 */
    headerCompressionMethod: number;
    /** 中央目录记录的 ZIP 通用标志位。 */
    flags: number;
    /** 修改时间的 DOS 时间字段。 */
    dosTime: number;
    /** 修改日期的 DOS 日期字段。 */
    dosDate: number;
    /** 条目的最后修改时间。 */
    lastWriteTime: Date;
    /** 未压缩数据的 CRC32 校验值。 */
    crc32: number;
    /** 压缩数据在归档中占用的字节数（加密条目含加密开销）。 */
    compressedSize: number;
    /** 条目未压缩数据的字节长度。 */
    uncompressedSize: number;
    /** 本地文件头相对起始卷的字节偏移。 */
    localHeaderOffset: number;
    /** 条目本地头所在卷号。 */
    diskStart: number;
    /** 本地文件头中的通用标志位。 */
    localFlags: number;
    /** 本地文件头中记录的 CRC32。 */
    localCrc: number;
    /** 本地文件头中记录的压缩大小（可能为 ZIP64 占位值）。 */
    localCompressedSize: number;
    /** 本地文件头中记录的未压缩大小（可能为 ZIP64 占位值）。 */
    localUncompressedSize: number;
    /** 条目已读取的原始压缩或加密负载；尚未从源加载时为 null。 */
    rawCompressed: Uint8Array | null;
    /** 已提交条目的未压缩数据内存副本；尚未准备时为 null。 */
    uncompressedData: Uint8Array | null;
    /** 条目内容或元数据是否已改动、需要在关闭时重新编码。 */
    dirty: boolean;
    /** 条目来自新建操作（new）还是已读取归档（existing）。 */
    origin: "new" | "existing";
    /** 条目用于压缩的级别配置。 */
    level: CompressionLevel;
    /** ZIP 内部属性字段。 */
    internalAttributes: number;
    /** ZIP 外部属性（含 Unix 权限位与目录标志）。 */
    externalAttributes: number;
    /** ZIP 注释的原始 UTF-8 字节内容。 */
    commentBytes: Uint8Array;
    /** 该条目是否已在归档中被标记删除。 */
    deleted: boolean;
    /** 该条目当前已打开、尚未最终提交或取消的写入流。 */
    activeWriter: EntryWriteStream | EntryUpdateStream | StreamingEntryWriteStream | null;
    /** 该结构是否使用了 ZIP64 扩展格式。 */
    zip64: boolean;
    /** 条目当前配置的加密方式。 */
    encryptionMode: ZipEncryption;
    /** 条目 AES 强度编号：0 非 AES，1/2/3 对应 128/192/256 位。 */
    aesStrength: 0 | 1 | 2 | 3;
    /** 条目 WinZip AES 版本编号。 */
    aesVersion: 0 | 1 | 2;
    /** 条目加密或解密所用密码字节；未设置时为 null。 */
    passwordBytes: Uint8Array | null;
    /** 条目选用的固定 AES salt；为 null 时随机生成。 */
    saltBytes: Uint8Array | null;
    /** SES 证书模式的已解析接收者列表；纯密码强加密或尚未解析的既有条目为 null。 */
    strongRecipients: StrongCertificateRecipient[] | null;
    /** 该条目可用于证书解密或 Update 重写的 RSA 私钥；未提供时为 null。 */
    strongPrivateKey: ZipPrivateKey | null;
    /** 该条目是否采用 SES 证书接收者模式（仅证书或密码+证书组合模式）。 */
    strongCertificate: boolean;
    /** SES 强加密是否声明允许密码解密（纯密码强加密或组合模式为 true，仅证书模式为 false）。 */
    strongPassword: boolean;
    /** 既有证书条目的原始 0x0017 扩展负载（不含四字节字段头），用于 Update 未修改时原样保留 SRList。 */
    strongExtraData: Uint8Array | null;
    /** ZipCrypto 解密时是否应使用时间校验字节（存在 bit 3 描述符时）。 */
    zipCryptoTimeCheck: boolean;
    /** 本地文件中保留的未知扩展字段。 */
    localUnknownExtras: ExtraField[];
    /** 中央目录中保留的未知扩展字段。 */
    centralUnknownExtras: ExtraField[];
    /** 调用方预先声明的未压缩大小；未知时为 null。 */
    expectedUncompressedSize: number | null;
    /** 是否因条目级选项强制对该条目使用 ZIP64。 */
    entryForceZip64: boolean;
    /** 条目是否可直接从源归档按范围读取而未完全载入内存。 */
    sourceBacked: boolean;
    /** 该条目是否已经通过流式路径写出过数据。 */
    streamWritten: boolean;
    /** 该流式条目已写出的本地头是否使用 ZIP64。 */
    streamHeaderZip64: boolean;
    /** 流式条目是否使用 DataDescriptor 延后写尺寸和 CRC。 */
    streamUseDescriptor: boolean;
    /** 流式创建时写出的本地文件头字节，便于回填或中央目录复用。 */
    streamLocalHeader: Uint8Array | null;
    /** 流式本地头中 ZIP64 大小字段的偏移。 */
    streamLocalZip64Offset: number;
    /** 流式条目实际写出的“解压所需版本”字段值。 */
    streamVersionNeeded: number;
    /** 写出该条目中央目录项时声明的解压所需版本。 */
    versionNeeded: number;
    /** 条目压缩数据在随机访问源中的绝对偏移；未定位时为 null。 */
    sourceDataOffset: number | null;
    /** 条目记录所对应的公开 ZipArchiveEntry 实例。 */
    entry: ZipArchiveEntry;
    /**
     * 归档内部为该条目创建读取或写入流的回调。
     * @param password 仅用于此次打开的条目密码。
     * @returns 由当前归档模式决定的条目流。
     */
    openStream: (/** 仅用于本次打开的可选密码。 */ password?: ZipPassword) => Stream;
    /** 归档内部用于删除该条目并同步索引的回调。 */
    deleteSelf: () => void;
    /**
     * 归档内部用于更改条目加密配置并重新准备数据的回调。
     * @param password 条目使用的密码。
     * @param encryption 目标加密方式或其别名。
     * @param aesVersion 可选的 WinZip AES 格式版本。
     * @param salt 可选的盐值字节。
     * @returns 应用所选加密配置后的条目。
     */
    encryptSelf: (/** 条目密码。 */ password: ZipPassword, /** 目标加密方式。 */ encryption: ZipEncryptionInput, /** 可选的 AES 版本。 */ aesVersion?: 1 | 2, /** 可选的固定盐。 */ salt?: Uint8Array) => ZipArchiveEntry;
    /**
     * 归档内部用于设置或清除该条目密码的回调。
     * @param password 新的条目密码；省略或传入 null 表示清除。
     * @returns 密码已更新的条目。
     */
    setPasswordSelf: (/** 新密码；省略或传 null 表示清除。 */ password?: ZipPassword | null) => ZipArchiveEntry;
}
/** ZIP 条目写入流（只写），关闭时把全部数据提交给所属条目。 */
declare class EntryWriteStream extends Stream {
    #private;
    /**
     * 创建只写条目流，绑定内部记录与关闭时提交未压缩数据的回调。
     * @param record 归档内部维护的条目可变记录。
     * @param onCommit 流关闭时提交全部未压缩数据的回调。
     */
    constructor(record: EntryRecord, onCommit: 
    /**
     * 将写入内容提交给所属条目。
     * @param data 本次写入的全部未压缩字节。
     */
    (data: Uint8Array) => void);
    /**
     * 该流为只写模式，不可读取。
     * @returns 始终为 false。
     */
    get canRead(): boolean;
    /**
     * 未提交完成的条目写入流不支持定位。
     * @returns 始终为 false。
     */
    get canSeek(): boolean;
    /**
     * 条目写入流在关闭前可继续写入。
     * @returns 流尚未关闭时为 true。
     */
    get canWrite(): boolean;
    /**
     * 返回通过该流累计写入的未压缩字节数。
     * @returns 已写入的未压缩字节数。
     */
    get length(): number;
    /**
     * 返回与 length 等价的当前未压缩写入位置。
     * @returns 已写入的未压缩字节数。
     */
    get position(): number;
    /**
     * 只写条目流不支持设置位置。
     * @param _value 未使用的新值占位参数；该流不支持修改位置或长度。
     */
    set position(_value: number);
    /**
     * 只写条目流不支持读取，总是抛出 EvalError。
     * @param _buffer 未使用的目标缓冲区占位参数；该流不支持读取。
     * @param _offset 未使用的偏移量占位参数；该流不支持查找。
     * @param _count 未使用的读取字节数占位参数；该流不支持读取。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    read(_buffer: Uint8Array, _offset: number, _count: number): number;
    /**
     * 把写入字节复制保存到内存块列表，供关闭时一次性提交。
     * @param buffer 接收读取结果或提供待写入数据的字节数组。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
     */
    write(buffer: Uint8Array, offset: number, count: number): void;
    /** 写入暂存于内存中，关闭或提交条目时统一处理，此处无需刷新。 */
    flush(): void;
    /**
     * 只写条目流不支持定位。
     * @param _offset 未使用的偏移量占位参数；该流不支持查找。
     * @param _origin 未使用的定位起点占位参数；该流不支持查找。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    seek(_offset: number, _origin: SeekOrigin): number;
    /**
     * 只写条目流不支持修改长度。
     * @param _value 未使用的新值占位参数；该流不支持修改位置或长度。
     */
    setLength(_value: number): void;
    /** 把全部已写字节提交给条目；若已关闭则不重复提交。 */
    finalize(): void;
    /** 放弃尚未提交的条目写入，清空缓存、重置计数并解除条目活动写入器引用。 */
    cancel(): void;
    /** 关闭并提交条目写入流；重复释放安全。 */
    [Symbol.dispose](): void;
}
/** Update 模式下已有条目的可读写流，关闭时把修改后的解压数据提交给条目。 */
declare class EntryUpdateStream extends Stream {
    #private;
    /**
     * 创建 Update 模式的可读写条目流，以已有解压数据初始化内存缓冲区。
     * @param record 归档内部维护的条目可变记录。
     * @param initial 条目已有的未压缩数据，用作可修改内存流的初始内容。
     * @param onCommit 流关闭时提交全部未压缩数据的回调。
     */
    constructor(record: EntryRecord, initial: Uint8Array, onCommit: 
    /**
     * 在更新完成时提交编辑后的内容。
     * @param data 内存流中最终的未压缩字节。
     */
    (data: Uint8Array) => void);
    /**
     * 未关闭的 Update 条目流支持读取。
     * @returns 流尚未关闭时为 true。
     */
    get canRead(): boolean;
    /**
     * 未关闭的 Update 条目流支持定位。
     * @returns 流尚未关闭时为 true。
     */
    get canSeek(): boolean;
    /**
     * 未关闭的 Update 条目流支持写入。
     * @returns 流尚未关闭时为 true。
     */
    get canWrite(): boolean;
    /**
     * 返回底层内存流的当前字节长度。
     * @returns 内存中条目数据的当前字节数。
     */
    get length(): number;
    /**
     * 返回底层内存流的当前读写位置。
     * @returns 相对于条目开头的字节偏移。
     */
    get position(): number;
    /**
     * 设置底层内存流的当前读写位置。
     * @param value 新的读写位置（字节偏移）。
     */
    set position(value: number);
    /**
     * 从底层内存流读取修改后的条目内容。
     * @param buffer 接收读取结果或提供待写入数据的字节数组。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
     * @returns 本次从内存流读出的字节数。
     */
    read(buffer: Uint8Array, offset: number, count: number): number;
    /**
     * 向底层内存流写入修改后的条目内容。
     * @param buffer 接收读取结果或提供待写入数据的字节数组。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
     */
    write(buffer: Uint8Array, offset: number, count: number): void;
    /** 将刷新请求传递给保存修改内容的内存流。 */
    flush(): void;
    /**
     * 定位到底层内存流的新位置。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param origin 定位起点（SeekOrigin），该流不支持查找时忽略。
     * @returns 定位后相对于条目开头的字节偏移。
     */
    seek(offset: number, origin: SeekOrigin): number;
    /**
     * 修改底层内存流保存的内容长度。
     * @param value 新的内容长度（字节）。
     */
    setLength(value: number): void;
    /** 关闭后把修改后的全部内容提交给所属条目。 */
    finalize(): void;
    /** 放弃 Update 模式的修改，关闭内存流并解除条目活动写入器引用，不提交数据。 */
    cancel(): void;
    /** 关闭并提交 Update 条目流，重复释放安全。 */
    [Symbol.dispose](): void;
}
/** 流式 ZIP 创建路径使用的输出宿主接口，统一原始写入、原子写入、回填、探测与刷新。 */
interface StreamingCreateHost {
    /** 是否要求所有结构强制使用 ZIP64 格式。 */
    readonly forceZip64: boolean;
    /** 当前输出是否启用中央目录加密（本地头需掩码并跟随全零描述符）。 */
    readonly centralDirectoryEncrypted: boolean;
    /**
     * 为下一个掩码本地头分配从 1 开始递增的条目序号。
     * @returns 递增的条目序号。
     */
    nextLocalSequence(): number;
    /**
     * 以跨卷流式方式写出负载、描述符等可切分字节。
     * @param bytes 待解析、转换或写入的字节序列。
     */
    writeRaw(bytes: Uint8Array): void;
    /**
     * 以不跨卷的原子方式写出本地头、中央目录项或尾部记录，并返回其卷位置。
     * @param bytes 待解析、转换或写入的字节序列。
     * @returns 写入记录的起始卷号和卷内字节偏移。
     */
    writeAtomic(bytes: Uint8Array): ZipDiskPosition;
    /**
     * 在指定卷内偏移回填此前写出的本地头字段。
     * @param disk 目标卷号（从 0 开始）。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param bytes 待解析、转换或写入的字节序列。
     */
    patchRaw(disk: number, offset: number, bytes: Uint8Array): void;
    /**
     * 当前输出宿主是否支持回填已写本地头。
     * @returns 允许定位并改写此前输出的字段时为 true。
     */
    canPatch(): boolean;
    /** 刷新分卷输出宿主当前使用的一个或多个目标流。 */
    flushTarget(): void;
}
/** 流式创建条目的写入流：边接收未压缩数据边压缩/加密并经分卷宿主写出。 */
declare class StreamingEntryWriteStream extends Stream {
    #private;
    /**
     * 校验预先已知的大小和 CRC，创建流式条目写入器。
     * @param record 归档内部维护的条目可变记录。
     * @param host 提供结构写入、回填和刷新能力的输出宿主。
     * @param knownUncompressedSize 调用方预先已知的未压缩大小；未知时为 null。
     * @param knownCrc 调用方预先已知的未压缩数据 CRC32；未知时为 null。
     */
    constructor(record: EntryRecord, host: StreamingCreateHost, knownUncompressedSize: number | null, knownCrc: number | null);
    /** 写出本地文件头并初始化压缩器、加密器和标志位，为接收未压缩数据做准备。 */
    start(): void;
    /**
     * 流式条目写入流为只写模式，不能读取。
     * @returns 始终为 false。
     */
    get canRead(): boolean;
    /**
     * 流式条目写入流不支持定位。
     * @returns 始终为 false。
     */
    get canSeek(): boolean;
    /**
     * 流式条目写入流在最终确定或取消前可继续写入。
     * @returns 写入流尚未提交或取消时为 true。
     */
    get canWrite(): boolean;
    /**
     * 返回通过该流写入的未压缩字节数。
     * @returns 已写入的未压缩字节数。
     */
    get length(): number;
    /**
     * 返回当前未压缩写入位置（与已写入长度相同）。
     * @returns 已写入的未压缩字节数。
     */
    get position(): number;
    /**
     * 流式条目写入流不支持设置位置。
     * @param _value 未使用的新值占位参数；该流不支持修改位置或长度。
     */
    set position(_value: number);
    /**
     * 流式条目写入流不支持读取，调用时抛出 EvalError。
     * @param _buffer 未使用的目标缓冲区占位参数；该流不支持读取。
     * @param _offset 未使用的偏移量占位参数；该流不支持查找。
     * @param _count 未使用的读取字节数占位参数；该流不支持读取。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    read(_buffer: Uint8Array, _offset: number, _count: number): number;
    /**
     * 接收未压缩输入，立即编码、加密并写入当前分卷输出。
     * @param buffer 接收读取结果或提供待写入数据的字节数组。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
     */
    write(buffer: Uint8Array, offset: number, count: number): void;
    /** 写出编码器可用的压缩字节并刷新输出目标，不结束当前条目。 */
    flush(): void;
    /**
     * 流式条目写入流不支持定位。
     * @param _offset 未使用的偏移量占位参数；该流不支持查找。
     * @param _origin 未使用的定位起点占位参数；该流不支持查找。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    seek(_offset: number, _origin: SeekOrigin): number;
    /**
     * 流式条目写入流不支持修改长度。
     * @param _value 未使用的新值占位参数；该流不支持修改位置或长度。
     */
    setLength(_value: number): void;
    /** 完成流式条目写入，写出编码器尾块、最终描述符或回填头字段。 */
    finalize(): void;
    /** 取消当前流式条目写入，关闭写入状态并解除条目活动写入器引用。 */
    cancel(): void;
    /** 关闭或释放流式条目写入流；未提交的内容会按取消处理。 */
    [Symbol.dispose](): void;
}
/** ZIP 归档中的单个条目。 */
export declare class ZipArchiveEntry {
    #private;
    /**
     * 用内部条目记录创建公开的 ZipArchiveEntry 对象。
     * @param record 归档内部维护的条目可变记录。
     */
    constructor(record: EntryRecord);
    /**
     * 条目在归档中的完整名称（使用 “/” 分隔）。
     * @returns 条目在 ZIP 内的完整相对路径。
     */
    get fullName(): string;
    /**
     * 文件名部分（不含目录路径；目录条目返回自身名称）。
     * @returns 移除末尾斜杠后路径的最后一段。
     */
    get name(): string;
    /**
     * 是否为目录条目（名称以 “/” 结尾）。
     * @returns 条目表示目录时为 true。
     */
    get isDirectory(): boolean;
    /**
     * 未压缩数据长度（字节）。
     * @returns 原始内容的字节数。
     */
    get length(): number;
    /**
     * 压缩后数据长度（字节，加密条目包含加密头/salt/认证码等实际存储开销）。
     * @returns 归档中实际存放的负载字节数。
     */
    get compressedLength(): number;
    /**
     * ZIP 实际压缩方法数值：0 = Store，8 = Deflate（AES 加密时头中 method=99，详见 encryption）。
     * @returns 存储时为 0，Deflate 压缩时为 8。
     */
    get compressionMethod(): number;
    /**
     * 未压缩数据的 CRC32（AE-2 读取后为实际 CRC32）。
     * @returns 条目当前记录的无符号校验值。
     */
    get crc32(): number;
    /**
     * 最后修改时间。
     * @returns 条目的最后修改日期与时间。
     */
    get lastWriteTime(): Date;
    /**
     * lastWriteTime 的别名。
     * @returns 与 lastWriteTime 相同的时间值。
     */
    get lastModified(): Date;
    /**
     * 条目注释（UTF-8 解码）。
     * @returns 解码后的条目注释文本。
     */
    get comment(): string;
    /**
     * 创建条目时指定的压缩级别。
     * @returns 条目记录中的压缩级别枚举成员。
     */
    get compressionLevel(): CompressionLevel;
    /**
     * 加密方式：none、zipcrypto、aes128/192/256 或 strong128/192/256。
     * @returns 条目使用的加密模式，未加密时为 none。
     */
    get encryption(): ZipEncryption;
    /**
     * encryption 的别名。
     * @returns 与 encryption 相同的加密模式。
     */
    get encryptionMode(): ZipEncryption;
    /**
     * 是否已加密。
     * @returns 加密方式不是 none 时为 true。
     */
    get isEncrypted(): boolean;
    /**
     * WinZip AES 版本（AE-1/AE-2）；非 AES 条目返回 undefined。
     * @returns WinZip AES 版本号 1 或 2；不适用时为 undefined。
     */
    get aeVersion(): 1 | 2 | undefined;
    /**
     * aeVersion 的别名。
     * @returns 与 aeVersion 相同的版本号或 undefined。
     */
    get aesVersion(): 1 | 2 | undefined;
    /**
     * 该条目是否在本地文件头/中央目录/ZIP64 extra 中使用了 ZIP64 结构。
     * @returns 条目使用 ZIP64 字段时为 true。
     */
    get usesZip64(): boolean;
    /**
     * usesZip64 的别名。
     * @returns 与 usesZip64 相同的判断结果。
     */
    get zip64(): boolean;
    /**
     * 打开条目流：
     * - Read 模式返回只读解压流；
     * - Create 模式（或 Update 模式的新条目）返回只写流；
     * - Update 模式的已有条目返回可读写流，关闭时提交修改。
     * 可通过可选参数临时指定解密/加密密码。
     * @param password 可选条目密码；省略时使用条目记录或归档默认密码。
     * @returns 与当前归档模式相符的条目读取、写入或更新流。
     */
    open(password?: ZipPassword): Stream;
    /** 从归档中删除该条目。仅 Create/Update 模式可用。 */
    delete(): void;
    /**
     * 为条目设置密码（读取时用于解密；写入/Update 时用于后续重新加密）。
     * @param password 新的条目密码；null 或 undefined 表示清除条目级密码。
     * @returns 当前条目，便于继续链式调用。
     */
    setPassword(password?: ZipPassword | null): this;
    /**
     * 加密该条目（Read 模式下仅设置解密密码）；默认使用 AES-256，需在写入负载前配置。
     * @param password 用于解密或加密条目的密码，不能为空。
     * @param encryption 目标加密方式名称，如 zipcrypto、aes256 或 strong256。
     * @param aesVersion WinZip AES 版本：1 为 AE-1，2 为 AE-2；省略时采用加密名称或默认值。
     * @param salt 可选的固定 AES salt；省略时随机生成。
     * @returns 应用加密设置后的当前条目。
     */
    encrypt(password: ZipPassword, encryption?: ZipEncryptionInput, aesVersion?: 1 | 2, salt?: Uint8Array): this;
    /**
     * 以条目在归档中的完整名称表示当前条目。
     * @returns 与 fullName 相同的条目完整名称。
     */
    toString(): string;
}
/**
 * ZIP 归档容器。支持 Read（只读）、Create（新建覆盖）与 Update（读取、增删改后关闭时重写）。
 * 支持单流或多卷输入/输出、ZIP64 自动/强制写入，以及 ZipCrypto / WinZip AES 加密。
 */
export declare class ZipArchive {
    #private;
    /**
     * 从当前位置顺序读取单卷本地记录；迭代耗尽全部条目后，默认继续解析并校验中央目录、数字签名与 EOCD。
     * 每个条目的 data 为一次性分块迭代器；推进到下一条目前自动读完并验证余下数据。
     * 若提前 return/break 未耗尽外层迭代器，将跳过全量尾部校验，不验证未读数据；当前条目在推进时自动排空校验。
     * 中央目录加密（flags bit 13）或 ZIP64 v2 结束记录会抛出明确错误，请改用 ZipArchive 随机访问模式。
     * 源可能有预读，默认由调用方关闭。
     * 未知大小的 Store 依赖描述符及下一条记录签名，刻意伪造相同布局的数据存在固有歧义。
     * @param source 从当前位置顺序读取的 ZIP 流。
     * @param options 使用 password、privateKey/decryptionKey、leaveOpen 与 verifyCentralDirectory（默认 true；关闭时读到首条非本地记录签名即返回）。
     * @returns 按本地记录顺序提供条目及一次性数据迭代器的同步生成器。
     */
    static readSequential(source: Stream, options?: Pick<ZipArchiveOptions, "password" | "leaveOpen" | "privateKey" | "decryptionKey"> & {
        /** 是否在迭代完所有条目后校验中央目录和结束记录，默认为 true。 */
        verifyCentralDirectory?: boolean;
    }): Generator<ZipSequentialEntry, void>;
    /**
     * 使用 Stream.readAsync 按需读取单卷本地记录；外层条目与内层 data 均通过 for await 消费，并在推进到下一项时自动读完并校验当前数据。
     * 迭代耗尽全部条目后默认继续解析并校验中央目录、数字签名与 EOCD；提前 return/break 时跳过全量尾部校验。
     * @param source 从当前位置顺序读取的 ZIP 流。
     * @param options 使用 password、privateKey/decryptionKey、leaveOpen 与 verifyCentralDirectory（默认 true；关闭时读到首条非本地记录签名即返回）。
     * @returns 按本地记录顺序提供条目及一次性异步数据迭代器的异步生成器。
     */
    static readSequentialAsync(source: Stream, options?: Pick<ZipArchiveOptions, "password" | "leaveOpen" | "privateKey" | "decryptionKey"> & {
        /** 是否在迭代完所有条目后校验中央目录和结束记录，默认为 true。 */
        verifyCentralDirectory?: boolean;
    }): AsyncGenerator<ZipSequentialAsyncEntry, void>;
    /**
     * 打开或创建 ZIP 归档。source 可为单个 Stream/字节数据，或多卷数组（Stream[] / Uint8Array[] / 混合）。
     * 第三参数可为 leaveOpen boolean 或 ZipArchiveOptions 对象；第四参数为可选选项对象。
     * @param source 单个输入/输出流或字节数据，或按卷排列的源/目标数组。
     * @param mode 归档打开模式：只读、创建或更新，也接受名称与 0..2 数值。
     * @param leaveOpenOrOptions 第三参数：leaveOpen 布尔值，或 ZipArchiveOptions 选项对象。
     * @param options 可选的附加归档选项，与第三参数中的选项合并。
     */
    constructor(source: ZipArchiveSource, mode?: ZipArchiveModeInput, leaveOpenOrOptions?: boolean | ZipArchiveOptions, options?: ZipArchiveOptions);
    /**
     * 以指定模式打开 ZIP 归档；省略模式时为只读。
     * 第二参数也可直接传 boolean 表示 leaveOpen；第三参数可为 leaveOpen 布尔值或 ZipArchiveOptions 选项对象，第四参数为可选附加选项。
     * @param source 单个输入/输出流或字节数据，或按卷排列的源/目标数组。
     * @param mode 归档模式、ZipArchiveOptions 选项对象，或布尔型 leaveOpen 简写。
     * @param leaveOpenOrOptions 第三参数：leaveOpen 布尔值，或 ZipArchiveOptions 选项对象。
     * @param options 可选的附加归档选项。
     * @returns 按指定模式打开的归档实例。
     */
    static open(source: ZipArchiveSource, mode?: ZipArchiveModeInput | boolean | ZipArchiveOptions, leaveOpenOrOptions?: boolean | ZipArchiveOptions, options?: ZipArchiveOptions): ZipArchive;
    /**
     * 在单个流、输出流数组或空数组上创建新 ZIP 归档；可定位流会先清空，关闭时写出全部分卷。
     * @param source 单个可写输出流，或按卷排列的可写输出流数组；空数组表示收集到内存。
     * @param leaveOpenOrOptions 第二参数：leaveOpen 布尔值，或 ZipArchiveOptions 选项对象。
     * @param options 可选的附加归档选项。
     * @returns 可向指定目标写入条目的新归档。
     */
    static create(source: ZipArchiveSource, leaveOpenOrOptions?: boolean | ZipArchiveOptions, options?: ZipArchiveOptions): ZipArchive;
    /**
     * 从多个输入卷（流或字节数组）打开只读 ZIP 归档；默认保留各卷流不关闭。
     * @param volumes 按卷顺序排列的输入流、字节数组或二进制视图。
     * @param options 只读归档的密码、分包等选项。
     * @returns 以输入卷顺序建立的只读归档。
     */
    static openVolumes(volumes: ZipVolumeSource[], options?: ZipArchiveOptions): ZipArchive;
    /**
     * 打开多卷 ZIP 归档的语义化别名，与 openVolumes 使用相同实现。
     * @param volumes 按卷顺序排列的输入流、字节数组或二进制视图。
     * @param options 只读归档的密码、分卷等选项。
     * @returns 与 openVolumes 等效的只读归档实例。
     */
    static fromVolumes(volumes: ZipVolumeSource[], options?: ZipArchiveOptions): ZipArchive;
    /**
     * 创建一个仅收集到内存的分卷 ZIP 归档，关闭后通过 volumes 取出各卷；splitSize 为单卷上限。
     * @param splitSize 每个输出卷允许的最大字节数（正整数）。
     * @param options 可选的分卷标记、密码、加密与 zip64 选项。
     * @returns 关闭后可通过 volumes 获取结果的分卷归档。
     */
    static createSplit(splitSize: number, options?: ZipArchiveOptions): ZipArchive;
    /**
     * 当前打开模式。
     * @returns 构造时解析出的归档模式枚举成员。
     */
    get mode(): ZipArchiveMode;
    /**
     * 主基础流（多卷时为第一个相关流；无流时为 Stream.null）。
     * @returns 主基础流；无关联流时为 Stream.null。
     */
    get stream(): Stream;
    /**
     * 归档是否已关闭。
     * @returns 归档已关闭时为 true。
     */
    get isClosed(): boolean;
    /**
     * 当前所有未删除条目（按归档顺序）。
     * @returns 按归档顺序排列的条目数组副本。
     */
    get entries(): ZipArchiveEntry[];
    /**
     * 最近一次输出（Create/Update 关闭后）或读取时输入的各卷数据副本。
     * @returns 按卷号排列的字节数组；没有可用卷时为空数组。
     */
    get volumes(): Uint8Array[];
    /**
     * volumes 的方法形式别名。
     * @returns 与 volumes 相同的各卷数据副本。
     */
    getVolumes(): Uint8Array[];
    /**
     * volumes 的方法形式别名。
     * @returns 按卷号排列的各卷字节副本。
     */
    toVolumes(): Uint8Array[];
    /**
     * 当前输出/输入卷数量。
     * @returns 目前可确定的逻辑卷总数。
     */
    get volumeCount(): number;
    /**
     * 是否使用了 ZIP64 结构（读取到的归档或写出结果）。
     * @returns 读取的结构或写出结果使用 ZIP64 时为 true。
     */
    get usesZip64(): boolean;
    /**
     * usesZip64 的别名。
     * @returns 与 usesZip64 相同的判断结果。
     */
    get zip64(): boolean;
    /**
     * 当前归档是否启用了中央目录加密（读取时由 ZIP64 EOCD v2 检测，写入时反映归档配置）。
     * @returns 中央目录已加密或配置为加密时为 true。
     */
    get isCentralDirectoryEncrypted(): boolean;
    /**
     * 是否为多卷/分卷归档。
     * @returns 配置了分卷大小或存在多个逻辑卷时为 true。
     */
    get isSplit(): boolean;
    /**
     * 默认密码的 UTF-8 字符串表示（未设置时返回 null）；赋值等价于 setPassword()。
     * @returns 按 UTF-8 解码的默认密码；未设置时为 null。
     */
    get password(): string | null;
    /**
     * 默认密码设置器；赋值等同于调用 setPassword，用于解密已有条目或作为后续新建条目的加密密码。
     * @param value 新密码输入；null 或 undefined 表示清除密码。
     */
    set password(value: ZipPassword | null | undefined);
    /**
     * 归档注释（UTF-8 解码）；赋值会覆盖注释字节。
     * @returns 归档级注释文本。
     */
    get comment(): string;
    /**
     * 归档注释设置器；仅 Create/Update 模式可写，UTF-8 编码不得超过 65535 字节。
     * @param value 新的归档注释文本；UTF-8 编码最长 65535 字节。
     */
    set comment(value: string);
    /**
     * 设置默认密码（读取已加密条目或为后续新建条目加密）；可用于切换密码后重试。
     * @param password 新的归档默认密码；null 或 undefined 表示清除。
     * @returns 默认密码已更新的当前归档。
     */
    setPassword(password?: ZipPassword | null): this;
    /**
     * 加密归档：Create/Update 模式下重新加密现有未删除条目，并设置后续新建条目的默认加密方式；Read 模式下仅设置解密密码。默认使用 AES-256。
     * Update 模式下若现有条目为证书/组合模式，会使用归档选项中的 privateKey 或密码先解密再按纯密码方式重新加密。
     * @param password 归档使用的密码，不能为空。
     * @param encryption 目标加密方式，默认 aes256。
     * @param aesVersion WinZip AES 版本（1 或 2）；省略时采用加密名称中的版本或默认 AE-2。
     * @returns 应用加密设置后的当前归档。
     */
    encrypt(password: ZipPassword, encryption?: ZipEncryptionInput, aesVersion?: 1 | 2): this;
    /**
     * 按完整名称精确查找未删除条目；名称不匹配时返回 undefined。
     * @param name 要精确查找的条目完整名称（使用 “/” 分隔）。
     * @returns 名称匹配的条目；不存在时为 undefined。
     */
    getEntry(name: string): ZipArchiveEntry | undefined;
    /**
     * 在 Create/Update 模式下创建新条目；可传入压缩级别快捷值或 ZipEntryOptions 对象，重名时抛出错误。
     * @param name 新条目的完整名称；目录条目以 “/” 结尾。
     * @param compressionLevelOrOptions 压缩级别快捷值，或条目元数据、压缩与加密选项对象。
     * @param options 附加条目选项；与前一选项对象或级别参数合并。
     * @returns 已加入归档、可继续写入内容的新条目。
     */
    createEntry(name: string, compressionLevelOrOptions?: CompressionLevelInput | ZipEntryOptions, options?: ZipEntryOptions): ZipArchiveEntry;
    /**
     * 便捷添加一个条目：规范化名称与数据、删除同名旧条目、创建新条目并一次写入提交，返回该条目。
     * @param name 新条目完整名称；目录条目以 “/” 结尾。
     * @param data 条目未压缩内容：字符串按 UTF-8 编码，二进制输入会被复制。
     * @param compressionLevelOrOptions 压缩级别快捷值，或条目元数据、压缩与加密选项对象。
     * @param options 附加条目选项；与前一选项对象或级别参数合并。
     * @returns 已写入指定内容的新条目。
     */
    addEntry(name: string, data: ZipEntryData, compressionLevelOrOptions?: CompressionLevelInput | ZipEntryOptions, options?: ZipEntryOptions): ZipArchiveEntry;
    /**
     * 关闭归档。Create/Update 模式会先提交所有条目并写出完整 ZIP/各分卷；
     * leaveOpen 为 false 时同时关闭所有输入/输出流。可重复调用。
     */
    close(): void;
    /**
     * 异步关闭归档；当前实现直接调用同步 close() 完成条目提交、尾部写出与流清理。
     * @returns 归档完成关闭后兑现的 Promise。
     */
    closeAsync(): Promise<void>;
    /** close() 的别名（.NET 风格）。 */
    dispose(): void;
    /** 支持显式资源管理（using）的释放入口，等价于 close()。 */
    [Symbol.dispose](): void;
}
/** 轻量级静态便捷入口（可选），与 ZipArchive 使用同一套实现。 */
export declare class ZipFile {
    /**
     * ZipFile 静态打开入口，委托 ZipArchive.open 并支持模式/选项快捷写法。
     * @param source 单个输入/输出流或字节数据，或按卷排列的源/目标数组。
     * @param mode 归档模式、选项对象，或布尔型 leaveOpen 简写。
     * @param leaveOpenOrOptions 第三参数：leaveOpen 布尔值，或选项对象。
     * @param options 可选的附加归档选项。
     * @returns 按指定模式打开的 ZIP 归档。
     */
    static open(source: ZipArchiveSource, mode?: ZipArchiveModeInput | boolean | ZipArchiveOptions, leaveOpenOrOptions?: boolean | ZipArchiveOptions, options?: ZipArchiveOptions): ZipArchive;
    /**
     * 只读打开单个流、字节数组或卷数组；可指定 leaveOpen 或选项对象。
     * @param source 只读打开的流、字节数组或卷数组。
     * @param leaveOpenOrOptions 第二参数：leaveOpen 布尔值，或只读选项对象。
     * @param options 可选的附加只读选项。
     * @returns 由给定数据源打开的只读归档。
     */
    static openRead(source: ZipArchiveSource, leaveOpenOrOptions?: boolean | ZipArchiveOptions, options?: ZipArchiveOptions): ZipArchive;
    /**
     * 创建新的 ZIP 文件到单个流或流数组，关闭时写出完整归档或分卷。
     * @param source 单个可写输出流或按卷排列的可写输出流数组。
     * @param leaveOpenOrOptions 第二参数：leaveOpen 布尔值，或归档选项对象。
     * @param options 可选的附加归档选项。
     * @returns 使用指定输出目标的新归档。
     */
    static create(source: ZipArchiveSource, leaveOpenOrOptions?: boolean | ZipArchiveOptions, options?: ZipArchiveOptions): ZipArchive;
    /**
     * 从多卷输入打开只读 ZIP 归档。
     * @param volumes 按卷顺序排列的输入流或字节数据。
     * @param options 只读归档的密码与分卷选项。
     * @returns 按输入卷顺序打开的只读归档。
     */
    static openVolumes(volumes: ZipVolumeSource[], options?: ZipArchiveOptions): ZipArchive;
    /**
     * 打开多卷 ZIP 归档的别名入口。
     * @param volumes 按卷顺序排列的输入流或字节数据。
     * @param options 只读归档的密码与分卷选项。
     * @returns 与 openVolumes 等效的多卷只读归档。
     */
    static fromVolumes(volumes: ZipVolumeSource[], options?: ZipArchiveOptions): ZipArchive;
    /**
     * 创建收集在内存中的分卷 ZIP 归档，关闭后通过 volumes 读取各卷。
     * @param splitSize 每个内存输出卷允许的最大字节数。
     * @param options 分卷标记、密码、加密与 ZIP64 选项。
     * @returns 将输出收集到内存的分卷归档。
     */
    static createSplit(splitSize: number, options?: ZipArchiveOptions): ZipArchive;
}
export default ZipArchive;
//# sourceMappingURL=zip-archive.d.ts.map