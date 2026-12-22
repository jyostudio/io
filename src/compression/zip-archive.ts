/**
 * 纯 TypeScript 原生 ZIP（PKZIP）读写实现，不依赖第三方库或 node:zlib。
 * 支持 Store（0）与 Deflate（8）、UTF-8 文件名、DataDescriptor 读取、
 * ZIP64、多磁盘/分卷归档、传统 ZipCrypto、WinZip AES（AE-1/AE-2）与 PKWARE SES（单密码 AES / 证书接收者）。
 */
import Enum from "@jyostudio/enum";
import { createAesKeySchedule, encryptAesBlock, type AesKeySchedule } from "../crypto/aes.js";
import { RSA } from "../crypto/asymmetric/rsa.js";
import { importKeyDer, importKeyPem } from "../crypto/asymmetric/pem.js";
import { HMACSHA1 } from "../crypto/hash/hmac.js";
import { pbkdf2 } from "../crypto/hash/pbkdf2.js";
import MemoryStream from "../core/memory-stream.js";
import SeekOrigin from "../core/seek-origin.js";
import Stream from "../core/stream.js";
import { setDisposeStatus } from "../internal/utils.js";
import { secureBytes } from "../internal/random.js";
import {
    StrongEncryptor,
    StrongDecryptor,
    StrongCertificateEncryptor,
    StrongCertificateDecryptor,
    createStrongRecipient,
    buildStrongExtra,
    buildStrongCertificateExtra,
    parseStrongExtraInfo,
    parseStrongHeaderHeader,
    type StrongBits,
    type StrongCertificateRecipient,
    type StrongRecipientInput,
    type StrongRecipientSource,
    type StrongExtraInfo,
    strongHeaderLength
} from "./zip-strong.js";
import CompressionLevel, { normalizeCompressionLevel, type CompressionLevelInput } from "./compression-level.js";
import { RawDeflateEncoder, RawInflater, crc32, crc32Update, deflateRaw, inflateRaw } from "./deflate-codec.js";
import { SplitVolumeOutput, type ZipDiskPosition } from "./split-output.js";
import {
    buildZip64EndV2,
    buildZip64Locator,
    compressCentralDirectory,
    decodeCentralDirectory,
    encodeCentralDirectory,
    hashCentralDirectory,
    maskLocalHeaderFields,
    parseZip64EndV2,
    type EncodeCentralDirectoryOptions,
    type ZipCentralDirectoryCompression,
    type ZipCentralDirectoryEncryptionInfo,
    type ZipCentralDirectoryHashInput
} from "./zip-cd-crypto.js";
const SIG_LOCAL_FILE = 0x04034b50;
const SIG_CENTRAL_DIRECTORY = 0x02014b50;
const SIG_END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const SIG_ZIP64_EOCD = 0x06064b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const SIG_SPANNING_MARKER = 0x08074b50;
const FLAG_ENCRYPTED = 0x0001;
const FLAG_DATA_DESCRIPTOR = 0x0008;
const FLAG_STRONG_ENCRYPTION = 0x0040;
const FLAG_UTF8 = 0x0800;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
const METHOD_AES = 99;
const EXTRA_ZIP64 = 0x0001;
const EXTRA_AES = 0x9901;
const EXTRA_STRONG = 0x0017;
const UINT16_MAX = 0xFFFF;
const UINT32_MAX = 0xFFFFFFFF;
const UTF8_ENCODER = new TextEncoder();
const UTF8_DECODER = new TextDecoder("utf-8");
const UTF8_STRICT_DECODER = new TextDecoder("utf-8", {
    /** 遇到无效编码时抛错，不替换为占位字符。 */
    fatal: true
});
// CP437 高位 0x80..0xFF 对应的 Unicode 字符，用于读取未设置 UTF-8 标志的标准 ZIP 文件名。
const CP437_HIGH = "\u00c7\u00fc\u00e9\u00e2\u00e4\u00e0\u00e5\u00e7\u00ea\u00eb\u00e8\u00ef\u00ee\u00ec\u00c4\u00c5\u00c9\u00e6\u00c6\u00f4\u00f6\u00f2\u00fb\u00f9\u00ff\u00d6\u00dc\u00a2\u00a3\u00a5\u20a7\u0192" +
    "\u00e1\u00ed\u00f3\u00fa\u00f1\u00d1\u00aa\u00ba\u00bf\u2310\u00ac\u00bd\u00bc\u00a1\u00ab\u00bb\u2591\u2592\u2593\u2502\u2524\u2561\u2562\u2556\u2555\u2563\u2551\u2557\u255d\u255c\u255b\u2510" +
    "\u2514\u2534\u252c\u251c\u2500\u253c\u255e\u255f\u255a\u2554\u2569\u2566\u2560\u2550\u256c\u2567\u2568\u2564\u2565\u2559\u2558\u2552\u2553\u256b\u256a\u2518\u250c\u2588\u2584\u258c\u2590\u2580" +
    "\u03b1\u00df\u0393\u03c0\u03a3\u03c3\u00b5\u03c4\u03a6\u0398\u03a9\u03b4\u221e\u03c6\u03b5\u2229\u2261\u00b1\u2265\u2264\u2320\u2321\u00f7\u2248\u00b0\u2219\u00b7\u221a\u207f\u00b2\u25a0\u00a0";
/**
 * ZIP 归档打开模式（对应 .NET ZipArchiveMode）。
 * @enum
 */
export class ZipArchiveMode extends Enum {
    /** 只读模式的枚举实例。 */
    static #read = new ZipArchiveMode(0, "read");
    /** 新建模式的枚举实例。 */
    static #create = new ZipArchiveMode(1, "create");
    /** 更新模式的枚举实例。 */
    static #update = new ZipArchiveMode(2, "update");
    /**
     * 只读打开现有 ZIP 归档。
     * @returns 只读模式枚举实例。
     */
    static get read(): ZipArchiveMode { return ZipArchiveMode.#read; }
    /**
     * 创建新 ZIP 归档（覆盖基础流中的原有内容）。
     * @returns 创建模式枚举实例。
     */
    static get create(): ZipArchiveMode { return ZipArchiveMode.#create; }
    /**
     * 打开现有 ZIP 归档，允许添加、修改与删除条目，关闭时重写归档。
     * @returns 更新模式枚举实例。
     */
    static get update(): ZipArchiveMode { return ZipArchiveMode.#update; }
    static {
        Object.freeze(ZipArchiveMode);
    }
}
/** ZIP 归档模式输入：枚举成员、名称字符串或 0/1/2。 */
export type ZipArchiveModeInput = ZipArchiveMode | string | number;
/**
 * 把只读/创建/更新模式输入（枚举、名称或 0..2）归一化为 ZipArchiveMode。
 * @param mode 归档模式枚举、名称字符串或数值 0/1/2；undefined 表示只读。
 * @returns 规范化的归档模式，未指定时为只读模式。
 */
function normalizeArchiveMode(mode: ZipArchiveModeInput | undefined): ZipArchiveMode {
    if (mode === undefined)
        return ZipArchiveMode.read;
    if (mode instanceof ZipArchiveMode) {
        switch (mode.valNumber) {
            case 0: return ZipArchiveMode.read;
            case 1: return ZipArchiveMode.create;
            case 2: return ZipArchiveMode.update;
            default: break;
        }
    }
    if (typeof mode === "number") {
        if (mode === 0)
            return ZipArchiveMode.read;
        if (mode === 1)
            return ZipArchiveMode.create;
        if (mode === 2)
            return ZipArchiveMode.update;
    }
    else if (typeof mode === "string") {
        switch (mode.trim().toLowerCase()) {
            case "read":
            case "0":
                return ZipArchiveMode.read;
            case "create":
            case "1":
                return ZipArchiveMode.create;
            case "update":
            case "2":
                return ZipArchiveMode.update;
            default:
                break;
        }
    }
    throw new RangeError("“mode”必须是 read、create 或 update。");
}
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
/** ZIP 通用标志位 bit 13：中央目录已加密（顺序本地流无法解析掩码目录）。 */
const FLAG_CENTRAL_DIRECTORY_ENCRYPTED = 0x2000;
/**
 * 校验并归一化中央目录加密使用的压缩方法输入。
 * @param value 压缩方法输入：0/8、"store"/"deflate" 或别名；undefined 默认 "deflate"。
 * @returns 中央目录压缩方式，未指定时为 deflate。
 */
function normalizeCentralDirectoryCompressionOption(value: ZipCentralDirectoryCompression | undefined): ZipCentralDirectoryCompression {
    if (value === undefined)
        return "deflate";
    if (value === 0 || value === 8)
        return value;
    if (typeof value === "string") {
        const normalized = value.trim().toLowerCase();
        if (normalized === "store" || normalized === "stored" || normalized === "none")
            return "store";
        if (normalized === "deflate" || normalized === "deflated")
            return "deflate";
    }
    throw new Error("不支持的中央目录压缩方法：仅支持 0（Store）或 8（Deflate）。");
}
/**
 * 校验中央目录加密使用的哈希算法输入。
 * @param value 哈希算法输入；undefined 默认 "none"。
 * @returns 合法的哈希算法选项，未指定时为 none。
 */
function validateCentralDirectoryHashOption(value: ZipCentralDirectoryHashInput | undefined): ZipCentralDirectoryHashInput {
    if (value === undefined)
        return "none";
    // 复用核心模块的归一化与中文错误信息，传入空明文仅做参数校验。
    hashCentralDirectory(new Uint8Array(0), value);
    return value;
}
/**
 * 校验中央目录加密使用的 AES 密钥位数。
 * @param bits 待校验的密钥位数。
 * @returns 已通过校验的 AES 密钥位数。
 */
function validateCentralDirectoryBits(bits: number): StrongBits {
    if (bits !== 128 && bits !== 192 && bits !== 256)
        throw new Error("不支持的 ZIP 强加密密钥长度，仅支持 128、192 或 256 位。");
    return bits;
}
/**
 * 按 APPNOTE §7.3.2 生成中央目录加密时写出的掩码本地文件头。
 * 该方法在真实本地头基础上置位 bit13、清除压缩方法/时间/日期/CRC 与普通尺寸字段、
 * 为文件名写入 16 位大写十六进制序号并清空本地 extra 字段；ZIP64 占位 0xFFFFFFFF 保持不变。
 * @param realHeader 已按真实元数据构建的本地文件头字节。
 * @param sequenceIndex 从 1 开始递增的条目序号。
 * @returns 隐藏真实条目信息后的本地文件头字节。
 */
function buildMaskedLocalHeaderForCentralDirectory(realHeader: Uint8Array, sequenceIndex: number): Uint8Array {
    const masked = maskLocalHeaderFields(realHeader, {
        /** 条目从 1 开始的序号（number 或 bigint）；提供后把本地头文件名替换为 16 位大写十六进制掩码名。 */
        sequenceIndex
    });
    // maskLocalHeaderFields 会保留原 extra 字段；中央目录加密要求本地头不泄露任何扩展元数据。
    const output = masked.slice(0, 46);
    writeUint16LE(output, 28, 0);
    // 本地头始终置位 bit3，用于指示随后写出的全零数据描述符。
    writeUint16LE(output, 6, readUint16LE(output, 6) | FLAG_DATA_DESCRIPTOR);
    return output;
}
/**
 * 生成指定长度的全零数据描述符字节（APPNOTE §7.3.2/§4.3.9.6，中央目录加密时所有字段为 0）。
 * @param zip64 是否使用 ZIP64 的 24 字节布局（否则为 16 字节）。
 * @returns 与描述符等长的全零数组。
 */
function zeroDataDescriptor(zip64: boolean): Uint8Array {
    return new Uint8Array(zip64 ? 24 : 16);
}
/** 中央目录后的数字签名记录签名（0x05054b50）。 */
const SIG_DIGITAL_SIGNATURE = 0x05054b50;
/** 中央目录与本地文件头必须一致的关键通用标志位：加密、数据描述符、强加密。 */
const FLAG_SEQUENTIAL_COMPARE = FLAG_ENCRYPTED | FLAG_DATA_DESCRIPTOR | FLAG_STRONG_ENCRYPTION;
const SEQUENTIAL_BLOCK = 16384;
/**
 * 构造中央目录加密时顺序读取的统一中文错误，提示改用随机访问模式。
 * @returns 带随机访问指引的错误对象。
 */
function centralDirectoryEncryptedError(): Error {
    return new Error("ZIP 中央目录已加密（flags bit 13 置位），顺序读取无法解析掩码目录；请使用 ZipArchive 随机访问模式并提供密码或私钥。");
}
// 解析器仅请求填充视图，驱动器决定用 read 或 readAsync。输出块与读请求显式区分。
/** 顺序解析器向驱动器发出的“填充该缓冲区视图”请求。 */
interface SequentialRequest {
    /** 解析器请求驱动器填充的缓冲区视图。 */
    target: Uint8Array;
}
/** 顺序解析生成器：要么产出条目头或数据块，要么请求驱动器填充目标缓冲区。 */
type SequentialParser<T> = Generator<SequentialRequest | T, void, number>;
/**
 * 用同步 Stream.read 驱动顺序 ZIP 解析生成器，交替处理输入请求与产出值。
 * @param source 用于同步读取 ZIP 的底层可读流。
 * @param parser 由驱动器按需填充缓冲区并推进的解析生成器。
 * @returns 处理底层读取请求并逐项交付解析结果的同步生成器。
 */
function* driveSequential<T>(source: Stream, parser: SequentialParser<T>): Generator<T, void> {
    let step = parser.next();
    while (!step.done) {
        if (isSequentialRequest(step.value)) {
            const { target } = step.value;
            step = parser.next(source.read(target, 0, target.length));
        }
        else {
            yield step.value;
            step = parser.next();
        }
    }
}
/**
 * 判断生成器产出值是缓冲区填充请求而不是条目头或数据块。
 * @param value 顺序解析生成器产出的待判断值。
 * @returns 值包含待填充缓冲区时为 true。
 */
function isSequentialRequest(value: unknown): value is SequentialRequest {
    return typeof value === "object" && value !== null && "target" in value;
}
/**
 * 用 Stream.readAsync 驱动顺序 ZIP 解析生成器，并通过异步迭代产出条目头与数据块。
 * @param source 用于异步读取 ZIP 的底层可读流。
 * @param parser 由驱动器按需填充缓冲区并推进的解析生成器。
 * @returns 处理异步读取请求并逐项交付解析结果的异步生成器。
 */
async function* driveSequentialAsync<T>(source: Stream, parser: SequentialParser<T>): AsyncGenerator<T, void> {
    let step = parser.next();
    while (!step.done) {
        if (isSequentialRequest(step.value)) {
            const { target } = step.value;
            const result = await source.readAsync(target, 0, target.length);
            if (result instanceof Error)
                throw result;
            if (result instanceof Uint8Array)
                target.set(result);
            step = parser.next(result instanceof Uint8Array ? result.length : result);
        }
        else {
            yield step.value;
            step = parser.next();
        }
    }
}
/** 只保留当前输入块及描述符前瞻；不访问源的 length、position 或 seek。 */
class SequentialReader {
    /** 内部字节缓冲区，按需扩容。 */
    readonly #buffer = new Uint8Array(SEQUENTIAL_BLOCK + 40);
    /** 该距离码可表示的最小字节距离，或内部缓冲区起点。 */
    #start = 0;
    /** 该距离码可表示的最大字节距离。 */
    #end = 0;
    /** 已从底层输入流消费并交付给解析器的总字节数（不含尚未消费的预读字节）。 */
    #position = 0;
    /**
     * 当前已顺序消费的总字节数，从顺序读取起始位置起算。
     * @returns 自起始位置以来实际消费的字节数，不含预读部分。
     */
    public get position(): number { return this.#position; }
    /**
     * 确保缓冲区至少有 min 字节并返回当前未消费视图；可按块预读，不依赖源的 length/position/seek。
     * @param min 返回视图前至少需要缓冲的字节数。
     * @param prefetch 是否尽量预读一整块输入，而不只满足最小字节数。
     * @returns 完成时提供当前未消费字节视图的生成器。
     */
    *peek(min: number, prefetch = false): Generator<SequentialRequest, Uint8Array, number> {
        if (this.#end - this.#start < min) {
            this.#buffer.copyWithin(0, this.#start, this.#end);
            this.#end -= this.#start;
            this.#start = 0;
            while (this.#end < min) {
                const want = prefetch ? Math.min(SEQUENTIAL_BLOCK, this.#buffer.length - this.#end) : min - this.#end;
                const n = yield {
                    /** 解析器请求驱动器填充的缓冲区视图。 */
                    target: this.#buffer.subarray(this.#end, this.#end + want)
                };
                if (!Number.isInteger(n) || n <= 0 || n > want)
                    throw new Error("ZIP 顺序输入流被截断或读取长度无效。");
                this.#end += n;
            }
        }
        return this.#buffer.subarray(this.#start, this.#end);
    }
    /**
     * 把顺序读取视图中前 count 字节标记为已消费。
     * @param count 要读取、写入或处理的最大字节数。
     */
    advance(count: number): void {
        this.#start += count;
        this.#position += count;
    }
    /**
     * 读取并返回顺序输入中的 count 字节副本，可跨多个底层输入块。
     * @param count 要读取、写入或处理的最大字节数。
     * @returns 完成时提供指定长度字节副本的生成器。
     */
    *bytes(count: number): Generator<SequentialRequest, Uint8Array, number> {
        const result = new Uint8Array(count);
        for (let offset = 0; offset < count;) {
            const n = Math.min(SEQUENTIAL_BLOCK, count - offset);
            result.set((yield* this.peek(n)).subarray(0, n), offset);
            this.advance(n);
            offset += n;
        }
        return result;
    }
    /**
     * 跳过并消费顺序输入中的 count 字节，不保留内容副本。
     * @param count 要跳过的字节数。
     * @returns 消费指定数量的输入字节后结束的生成器。
     */
    *skip(count: number): Generator<SequentialRequest, void, number> {
        for (let remaining = count; remaining > 0;) {
            const n = Math.min(SEQUENTIAL_BLOCK, remaining);
            yield* this.peek(n);
            this.advance(n);
            remaining -= n;
        }
    }
    /**
     * 确认顺序输入已经到达精确结尾；若仍有预读未消费字节或流中还有多余字节则抛出指定错误。
     * @param message 存在多余尾随字节时抛出的中文错误消息。
     * @returns 确认不存在多余字节后结束的生成器。
     */
    *expectEnd(message: string): Generator<SequentialRequest, void, number> {
        if (this.#end > this.#start)
            throw new Error(message);
        this.#start = 0;
        this.#end = 0;
        const n = yield {
            /** 解析器请求驱动器填充的缓冲区视图。 */
            target: this.#buffer.subarray(0, 1)
        };
        if (!Number.isInteger(n) || n < 0 || n > 1)
            throw new Error("ZIP 顺序输入流被截断或读取长度无效。");
        if (n !== 0)
            throw new Error(message);
    }
}
/**
 * 判断 32 位值是否可能是一条新的 ZIP 记录签名（本地头、中央目录、EOCD 或 ZIP64 EOCD）。
 * @param signature 待判断的 32 位小端值。
 * @returns 该值属于可识别的记录起始签名时为 true。
 */
function isZipBoundary(signature: number): boolean {
    return signature === SIG_LOCAL_FILE || signature === SIG_CENTRAL_DIRECTORY ||
        signature === SIG_END_OF_CENTRAL_DIRECTORY || signature === SIG_ZIP64_EOCD;
}
/**
 * 在 Store 密文/明文中定位未知大小条目的数据描述符，校验两种标记布局、压缩/未压缩长度以及后续 ZIP 签名。
 * @param input 待扫描的连续输入视图。
 * @param size 当前已经解码输出的 Store 明文字节数。
 * @param overhead 加密头、salt 与认证码等固定开销字节数。
 * @param zip64 数据描述符是否采用 64 位大小字段。
 * @returns 描述符在当前输入中的起始偏移，包括可选签名；未找到时为 -1。
 */
function storedBoundary(input: Uint8Array, size: number, overhead: number, zip64: boolean): number {
    const width = zip64 ? 8 : 4;
    const length = 4 + width * 2;
    for (let i = 0; i + length + 4 <= input.length; i++) {
        if (input[i + length] !== 0x50 || !isZipBoundary(readUint32LE(input, i + length)))
            continue;
        const n = size + i;
        for (const marker of [4, 0]) {
            if (marker && (i < 4 || readUint32LE(input, i - 4) !== SIG_SPANNING_MARKER))
                continue;
            const plain = n - marker;
            const compressed = plain + overhead;
            if (readUint32LE(input, i + 4) !== (compressed >>> 0) || readUint32LE(input, i + 4 + width) !== (plain >>> 0))
                continue;
            if (zip64 && (readUint32LE(input, i + 8) !== Math.floor(compressed / 2 ** 32) ||
                readUint32LE(input, i + 16) !== Math.floor(plain / 2 ** 32)))
                continue;
            return i - marker;
        }
    }
    return -1;
}
// SES 使用真实的压缩方法，其本地 Profile 位于负载开头；
// 因此顺序读取器必须先读取该头部，才能报告条目采用的加密方式。
/**
 * 顺序读取完整的 SES 单密码强加密头，使后续解析器能根据真实 Profile 报告加密方式。
 * @param reader 顺序输入读取器。
 * @param compressed 头中声明的压缩大小；未知时由调用方置零。
 * @param unknown 压缩大小是否未知并依赖数据描述符。
 * @returns 完成时返回含长度字段的完整强加密头的生成器。
 */
function* sequentialStrongHeader(reader: SequentialReader, compressed: number, unknown: boolean): Generator<SequentialRequest, Uint8Array, number> {
    const length = yield* reader.bytes(2);
    const ivSize = readUint16LE(length, 0);
    if (!unknown && ivSize + 6 > compressed)
        throw new Error("ZIP 强加密头被截断。");
    const prefix = yield* reader.bytes(ivSize + 4);
    const size = readUint32LE(prefix, ivSize);
    if (size < 48 || size > 16 + 2 * UINT16_MAX || (!unknown && size + ivSize + 22 > compressed)) {
        throw new Error("ZIP 强加密头长度无效。");
    }
    return concatChunks([length, prefix, yield* reader.bytes(size)]);
}
// 未知大小的 CBC 条目必须在去除填充前于密文中定位数据描述符，
// 并核对压缩长度计数以及紧随其后的 ZIP 记录签名。
/**
 * 在未知大小的 CBC 密文中按 16 字节块边界定位数据描述符，核对压缩长度和后续 ZIP 签名。
 * @param input 待扫描的 CBC 密文视图。
 * @param compressed 已经处理的密文字节数（保持 16 字节块对齐）。
 * @param zip64 数据描述符是否采用 64 位大小字段。
 * @returns 与分组边界一致的候选偏移；未找到时为 -1。
 */
function strongBoundary(input: Uint8Array, compressed: number, zip64: boolean): number {
    const length = zip64 ? 20 : 12;
    for (let i = 0; i + length + 4 <= input.length; i += 16) {
        for (const marker of [0, 4]) {
            const start = i + marker;
            if (start + length + 4 > input.length || (marker && readUint32LE(input, i) !== SIG_SPANNING_MARKER))
                continue;
            const expected = compressed + i;
            if (readUint32LE(input, start + 4) === (expected >>> 0) &&
                (!zip64 || readUint32LE(input, start + 8) === Math.floor(expected / 2 ** 32)) &&
                isZipBoundary(readUint32LE(input, start + length)))
                return i;
        }
    }
    return -1;
}
/** 顺序读取期间保存的单条本地文件头摘要，用于迭代结束后与中央目录逐项核对。 */
interface SequentialEntrySummary {
    /** 本地文件头在输入流中的起始字节偏移。 */
    offset: number;
    /** 本地文件头中的原始文件名字节。 */
    nameBytes: Uint8Array;
    /** 本地文件头解码后的完整条目名称。 */
    fullName: string;
    /** 本地文件头通用标志位。 */
    flags: number;
    /** 本地文件头记录的原始压缩方法（WinZip AES 为 99）。 */
    method: number;
    /** 实际解压方法（Store 或 Deflate）。 */
    compressionMethod: number;
    /** 压缩大小；本地头声明值在负载读完后更新为实际值。 */
    compressedSize: number;
    /** 未压缩大小；本地头声明值在负载读完后更新为实际值。 */
    uncompressedSize: number;
    /** CRC32；带数据描述符时在读完后更新为实际计算值。 */
    crc32: number;
    /** 解析出的加密方式。 */
    encryption: ZipEncryption;
    /** 本地 SES 数据头是否声明证书接收者模式（不支持的 0x4000 等标志已在解析时拒绝）。 */
    strongCertificates: boolean;
    /** 本地 SES 数据头是否声明允许密码解密（纯密码或密码+证书组合模式）。 */
    strongPassword: boolean;
    /** WinZip AES 版本：0 非 AES，1 为 AE-1，2 为 AE-2。 */
    aesVersion: 0 | 1 | 2;
    /** WinZip AES 强度编号：0 非 AES，1/2/3 分别对应 128/192/256 位。 */
    aesStrength: 0 | 1 | 2 | 3;
    /** 是否使用 ZIP64 扩展字段解析本地头大小。 */
    zip64: boolean;
}
/** 顺序读取解析出的 ZIP64 结束记录字段。 */
interface SequentialZip64End {
    /** 本卷磁盘编号。 */
    diskNumber: number;
    /** 中央目录起始磁盘编号。 */
    centralDisk: number;
    /** 本卷中央目录条目数。 */
    entriesOnDisk: number;
    /** 归档中央目录条目总数。 */
    totalEntries: number;
    /** 中央目录字节长度。 */
    centralSize: number;
    /** 中央目录起始偏移。 */
    centralOffset: number;
}
/**
 * 比较 ZIP 记录中声明的偏移与实际流偏移，容忍分卷标记位于归档开头时偏移是否计入该 4 字节标记。
 * @param recorded 记录中声明的偏移。
 * @param actual 顺序读取器记录的实际流偏移。
 * @param markerOffset 归档开头已消费的分卷标记字节数（无标记时为 0）。
 * @returns 偏移直接匹配或扣除分卷标记后匹配时为 true。
 */
function sequentialOffsetMatches(recorded: number, actual: number, markerOffset: number): boolean {
    return recorded === actual || (markerOffset > 0 && recorded === actual - markerOffset);
}
/**
 * 在尾部验证阶段读取指定字节数，并把输入截断错误转换为带上下文的明确中文错误。
 * @param reader 顺序输入读取器。
 * @param count 要读取的字节数。
 * @param label 出错消息中标识当前记录位置的中文名称。
 * @returns 完成时提供指定长度尾部数据的生成器。
 */
function* sequentialTailBytes(reader: SequentialReader, count: number, label: string): Generator<SequentialRequest, Uint8Array, number> {
    try {
        return yield* reader.bytes(count);
    }
    catch (error) {
        if (error instanceof Error && error.message === "ZIP 顺序输入流被截断或读取长度无效。")
            throw new Error(`ZIP ${label}缺失或不完整。`);
        throw error;
    }
}
/**
 * 在尾部验证阶段跳过指定字节数，并把输入截断错误转换为带上下文的明确中文错误。
 * @param reader 顺序输入读取器。
 * @param count 要跳过的字节数。
 * @param label 出错消息中标识当前记录位置的中文名称。
 * @returns 跳过指定长度的尾部字段后结束的生成器。
 */
function* sequentialTailSkip(reader: SequentialReader, count: number, label: string): Generator<SequentialRequest, void, number> {
    try {
        yield* reader.skip(count);
    }
    catch (error) {
        if (error instanceof Error && error.message === "ZIP 顺序输入流被截断或读取长度无效。")
            throw new Error(`ZIP ${label}缺失或不完整。`);
        throw error;
    }
}
/**
 * 解析并校验单个中央目录条目，与对应本地文件头摘要逐项比对名称、标志、方法、加密参数、CRC、大小、偏移与分卷号。
 * @param reader 顺序输入读取器（已消费该条目的 4 字节签名）。
 * @param summary 对应的本地文件头摘要。
 * @param markerOffset 归档开头已消费的分卷标记字节数。
 * @returns 校验当前中央目录项后结束的生成器。
 */
function* sequentialCentralEntry(reader: SequentialReader, summary: SequentialEntrySummary, markerOffset: number): Generator<SequentialRequest, void, number> {
    const fixed = yield* sequentialTailBytes(reader, 42, "中央目录记录");
    const flags = readUint16LE(fixed, 4);
    if ((flags & FLAG_CENTRAL_DIRECTORY_ENCRYPTED) !== 0)
        throw centralDirectoryEncryptedError();
    const method = readUint16LE(fixed, 6);
    const centralCrc = readUint32LE(fixed, 12);
    const compressedField = readUint32LE(fixed, 16);
    const uncompressedField = readUint32LE(fixed, 20);
    const nameLength = readUint16LE(fixed, 24);
    const extraLength = readUint16LE(fixed, 26);
    const commentLength = readUint16LE(fixed, 28);
    const diskStartField = readUint16LE(fixed, 30);
    const offsetField = readUint32LE(fixed, 38);
    if (nameLength === 0)
        throw new Error("ZIP 中央目录条目名称为空。");
    const nameBytes = yield* sequentialTailBytes(reader, nameLength, "中央目录条目名称");
    if (nameBytes.length !== summary.nameBytes.length || !constantTimeEqual(nameBytes, summary.nameBytes))
        throw new Error(`ZIP 中央目录条目名称与本地文件头不一致（${summary.fullName}）。`);
    let extraBytes: Uint8Array = new Uint8Array(0);
    if (extraLength > 0)
        extraBytes = yield* sequentialTailBytes(reader, extraLength, "中央目录条目 extra 字段");
    if (commentLength > 0)
        yield* sequentialTailSkip(reader, commentLength, "中央目录条目注释");
    const extraList = parseExtraFieldList(extraBytes, "中央目录");
    const extraFields = extraFieldMap(extraList);
    const zip64 = resolveZip64Central(extraFields.get(EXTRA_ZIP64), uncompressedField, compressedField, offsetField, diskStartField);
    if (method !== summary.method)
        throw new Error(`ZIP 中央目录压缩方法与本地文件头不一致（${summary.fullName}）。`);
    if ((flags & FLAG_SEQUENTIAL_COMPARE) !== (summary.flags & FLAG_SEQUENTIAL_COMPARE))
        throw new Error(`ZIP 中央目录标志位（加密/描述符）与本地文件头不一致（${summary.fullName}）。`);
    const aesRaw = extraFields.get(EXTRA_AES);
    const aes = method === METHOD_AES && aesRaw ? parseAesExtra(aesRaw) : null;
    if (method === METHOD_AES && !aes)
        throw new Error(`ZIP 中央目录 AES 扩展字段缺失或无效（${summary.fullName}）。`);
    let centralEncryption: ZipEncryption = "none";
    if ((flags & FLAG_STRONG_ENCRYPTION) !== 0 || extraList.some(
        /**
         * 检查条目是否声明强加密扩展。
         * @param field 待检查的扩展字段。
         * @returns 字段标识为强加密标识时为真。
         */
        field => field.id === EXTRA_STRONG
    )) {
        const strong = centralStrongMode(flags, readUint16LE(fixed, 2), method, extraList);
        if (strong) {
            centralEncryption = strong.mode;
            if (strong.info.certificates !== summary.strongCertificates || strong.info.password !== summary.strongPassword) {
                throw new Error(`ZIP 中央目录强加密模式与本地文件头不一致（${summary.fullName}）。`);
            }
        }
    }
    else if (method === METHOD_AES && aes) {
        centralEncryption = strengthToMode(aes.strength);
    }
    else if ((flags & FLAG_ENCRYPTED) !== 0) {
        centralEncryption = "zipcrypto";
    }
    if (aes && (aes.version !== summary.aesVersion || aes.strength !== summary.aesStrength || aes.compressionMethod !== summary.compressionMethod))
        throw new Error(`ZIP 中央目录 AES 参数与本地文件头不一致（${summary.fullName}）。`);
    if (centralEncryption !== summary.encryption)
        throw new Error(`ZIP 中央目录加密方式与本地文件头不一致（${summary.fullName}）。`);
    if (centralCrc !== summary.crc32 && !(summary.aesVersion === 2 && centralCrc === 0))
        throw new Error(`ZIP 中央目录 CRC32 与本地条目不一致（${summary.fullName}）。`);
    if (zip64.compressedSize !== summary.compressedSize)
        throw new Error(`ZIP 中央目录压缩大小与本地条目不一致（${summary.fullName}）。`);
    if (zip64.uncompressedSize !== summary.uncompressedSize)
        throw new Error(`ZIP 中央目录未压缩大小与本地条目不一致（${summary.fullName}）。`);
    if (zip64.diskStart !== 0)
        throw new Error(`ZIP 中央目录起始分卷号无效（${summary.fullName}）：顺序读取仅支持单卷归档。`);
    if (!sequentialOffsetMatches(zip64.localHeaderOffset, summary.offset, markerOffset))
        throw new Error(`ZIP 中央目录本地文件头偏移与本地条目不一致（${summary.fullName}）。`);
}
/**
 * 解析 ZIP64 结束记录并校验其长度与单卷可接受性；ZIP64 v2 或中央目录加密会提示改用随机访问模式。
 * @param reader 顺序输入读取器（已消费 0x06064b50 签名）。
 * @returns 完成时返回卷号、条目计数及中央目录位置与长度的生成器。
 */
function* sequentialZip64Eocd(reader: SequentialReader): Generator<SequentialRequest, SequentialZip64End, number> {
    const sizeBytes = yield* sequentialTailBytes(reader, 8, "ZIP64 结束记录长度");
    const recordSize = readUint64LE(sizeBytes, 0);
    if (recordSize < 44)
        throw new Error("ZIP64 结束记录长度无效：固定字段不足 44 字节。");
    if (recordSize >= 60)
        throw new Error("ZIP64 v2 结束记录（记录长度至少 72 字节）或中央目录加密不受顺序读取支持；请使用 ZipArchive 随机访问模式并提供密码或私钥。");
    const fixed = yield* sequentialTailBytes(reader, 44, "ZIP64 结束记录");
    const diskNumber = readUint32LE(fixed, 4);
    const centralDisk = readUint32LE(fixed, 8);
    const entriesOnDisk = readUint64LE(fixed, 12);
    const totalEntries = readUint64LE(fixed, 20);
    const centralSize = readUint64LE(fixed, 28);
    const centralOffset = readUint64LE(fixed, 36);
    if (recordSize > 44)
        yield* sequentialTailSkip(reader, recordSize - 44, "ZIP64 结束记录扩展数据");
    return {
        /** 本卷磁盘编号。 */
        diskNumber,
        /** 中央目录起始磁盘编号。 */
        centralDisk,
        /** 本卷中央目录条目数。 */
        entriesOnDisk,
        /** 归档中央目录条目总数。 */
        totalEntries,
        /** 中央目录字节长度。 */
        centralSize,
        /** 中央目录起始偏移。 */
        centralOffset
    };
}
/**
 * 解析 ZIP64 定位器，校验其指向当前单卷归档中的 ZIP64 结束记录。
 * @param reader 顺序输入读取器（已消费 0x07064b50 签名）。
 * @param zip64Start 已解析 ZIP64 结束记录在输入流中的起始偏移。
 * @param markerOffset 归档开头已消费的分卷标记字节数。
 * @returns 验证定位器指向正确结束记录后结束的生成器。
 */
function* sequentialZip64Locator(reader: SequentialReader, zip64Start: number, markerOffset: number): Generator<SequentialRequest, void, number> {
    const fixed = yield* sequentialTailBytes(reader, 16, "ZIP64 定位器");
    const diskWithEocd = readUint32LE(fixed, 0);
    const zip64Offset = readUint64LE(fixed, 4);
    const totalDisks = readUint32LE(fixed, 12);
    if (diskWithEocd !== 0 || totalDisks !== 1)
        throw new Error("ZIP64 定位器声明的分卷信息无效：顺序读取仅支持单卷归档。");
    if (!sequentialOffsetMatches(zip64Offset, zip64Start, markerOffset))
        throw new Error("ZIP64 定位器记录的结束记录偏移与 ZIP64 结束记录不一致。");
}
/**
 * 解析 EOCD，结合可选 ZIP64 结束记录验证条目数量、中央目录大小/偏移、单卷信息及注释，并拒绝多余尾随字节。
 * @param reader 顺序输入读取器（已消费 0x06054b50 签名）。
 * @param expectedEntries 本地文件头数量（即中央目录条目数）。
 * @param centralStart 中央目录起始偏移。
 * @param centralSize 中央目录条目实际字节长度。
 * @param digitalSignatureSize 中央目录后数字签名记录的总字节数（无签名时为 0）。
 * @param zip64 已解析的 ZIP64 结束记录；非 ZIP64 归档为 null。
 * @param markerOffset 归档开头已消费的分卷标记字节数。
 * @returns 核对结束记录并消费归档注释后结束的生成器。
 */
function* sequentialEocd(reader: SequentialReader, expectedEntries: number, centralStart: number, centralSize: number, digitalSignatureSize: number, zip64: SequentialZip64End | null, markerOffset: number): Generator<SequentialRequest, void, number> {
    const fixed = yield* sequentialTailBytes(reader, 18, "ZIP 结束记录（EOCD）");
    const diskField = readUint16LE(fixed, 0);
    const centralDiskField = readUint16LE(fixed, 2);
    const entriesOnDiskField = readUint16LE(fixed, 4);
    const totalEntriesField = readUint16LE(fixed, 6);
    const centralSizeField = readUint32LE(fixed, 8);
    const centralOffsetField = readUint32LE(fixed, 12);
    const commentLength = readUint16LE(fixed, 16);
    if (zip64) {
        if (zip64.diskNumber !== 0 || zip64.centralDisk !== 0)
            throw new Error("ZIP64 结束记录声明的分卷信息无效：顺序读取仅支持单卷归档。");
        if (zip64.totalEntries !== expectedEntries || zip64.entriesOnDisk !== expectedEntries)
            throw new Error(`ZIP64 结束记录的条目数量（本卷 ${zip64.entriesOnDisk}，总计 ${zip64.totalEntries}）与本地文件头数量（${expectedEntries}）不一致。`);
        if (zip64.centralSize !== centralSize && zip64.centralSize !== centralSize + digitalSignatureSize)
            throw new Error("ZIP64 结束记录的中央目录大小与中央目录实际长度不一致。");
        if (!sequentialOffsetMatches(zip64.centralOffset, centralStart, markerOffset))
            throw new Error("ZIP64 结束记录的中央目录起始偏移与实际位置不一致。");
        if (diskField !== UINT16_MAX && diskField !== zip64.diskNumber)
            throw new Error("ZIP 结束记录的本卷编号与 ZIP64 结束记录不一致。");
        if (centralDiskField !== UINT16_MAX && centralDiskField !== zip64.centralDisk)
            throw new Error("ZIP 结束记录的中央目录起始卷号与 ZIP64 结束记录不一致。");
        if (entriesOnDiskField !== UINT16_MAX && entriesOnDiskField !== zip64.entriesOnDisk)
            throw new Error("ZIP 结束记录的本卷条目数与 ZIP64 结束记录不一致。");
        if (totalEntriesField !== UINT16_MAX && totalEntriesField !== zip64.totalEntries)
            throw new Error("ZIP 结束记录的条目总数与 ZIP64 结束记录不一致。");
        if (centralSizeField !== UINT32_MAX && centralSizeField !== zip64.centralSize)
            throw new Error("ZIP 结束记录的中央目录大小与 ZIP64 结束记录不一致。");
        if (centralOffsetField !== UINT32_MAX && centralOffsetField !== zip64.centralOffset)
            throw new Error("ZIP 结束记录的中央目录起始偏移与 ZIP64 结束记录不一致。");
    }
    else {
        if (diskField !== 0 || centralDiskField !== 0)
            throw new Error("ZIP 结束记录声明的分卷信息无效：顺序读取仅支持单卷归档。");
        if (totalEntriesField !== expectedEntries || entriesOnDiskField !== expectedEntries)
            throw new Error(`ZIP 结束记录的条目数量（本卷 ${entriesOnDiskField}，总计 ${totalEntriesField}）与本地文件头数量（${expectedEntries}）不一致。`);
        if (centralSizeField !== centralSize && centralSizeField !== centralSize + digitalSignatureSize)
            throw new Error("ZIP 结束记录的中央目录大小与中央目录实际长度不一致。");
        if (!sequentialOffsetMatches(centralOffsetField, centralStart, markerOffset))
            throw new Error("ZIP 结束记录的中央目录起始偏移与实际位置不一致。");
    }
    if (commentLength > 0)
        yield* sequentialTailSkip(reader, commentLength, "ZIP 归档注释");
    yield* reader.expectEnd("ZIP 结束记录（EOCD）之后存在多余尾随字节。");
}
/**
 * 顺序迭代耗尽全部本地条目后解析并校验中央目录、可选数字签名、ZIP64 EOCD/定位器与 EOCD。
 * @param reader 顺序输入读取器。
 * @param summaries 按本地头顺序记录的条目摘要。
 * @param firstSig 已读取的第一条非本地记录签名。
 * @param firstSigStart 该签名在输入流中的起始偏移。
 * @param markerOffset 归档开头已消费的分卷标记字节数。
 * @returns 完成归档尾部一致性检查后结束的生成器。
 */
function* sequentialVerifyTail(reader: SequentialReader, summaries: SequentialEntrySummary[], firstSig: number, firstSigStart: number, markerOffset: number): Generator<SequentialRequest, void, number> {
    const centralStart = firstSigStart;
    let centralEnd = centralStart;
    let sig = firstSig;
    let sigStart = firstSigStart;
    let centralEntries = 0;
    if (sig === SIG_CENTRAL_DIRECTORY) {
        while (sig === SIG_CENTRAL_DIRECTORY) {
            if (centralEntries >= summaries.length)
                throw new Error(`ZIP 中央目录条目数量超过本地文件头数量（${summaries.length}）。`);
            yield* sequentialCentralEntry(reader, summaries[centralEntries], markerOffset);
            centralEntries++;
            centralEnd = reader.position;
            sigStart = reader.position;
            sig = readUint32LE(yield* sequentialTailBytes(reader, 4, "中央目录后续记录"), 0);
        }
    }
    if (centralEntries !== summaries.length)
        throw new Error(`ZIP 中央目录条目数量（${centralEntries}）与本地文件头数量（${summaries.length}）不一致。`);
    const centralSize = centralEnd - centralStart;
    let digitalSignatureSize = 0;
    while (sig === SIG_DIGITAL_SIGNATURE) {
        const length = readUint16LE(yield* sequentialTailBytes(reader, 2, "数字签名记录长度"), 0);
        if (length > 0)
            yield* sequentialTailSkip(reader, length, "数字签名记录内容");
        digitalSignatureSize += 6 + length;
        sigStart = reader.position;
        sig = readUint32LE(yield* sequentialTailBytes(reader, 4, "数字签名后的尾记录"), 0);
    }
    let zip64: SequentialZip64End | null = null;
    if (sig === SIG_ZIP64_EOCD) {
        const zip64Start = sigStart;
        zip64 = yield* sequentialZip64Eocd(reader);
        sig = readUint32LE(yield* sequentialTailBytes(reader, 4, "ZIP64 定位器"), 0);
        if (sig !== SIG_ZIP64_LOCATOR)
            throw new Error("ZIP64 定位器签名错误或缺失。");
        yield* sequentialZip64Locator(reader, zip64Start, markerOffset);
        sig = readUint32LE(yield* sequentialTailBytes(reader, 4, "ZIP 结束记录（EOCD）"), 0);
    }
    if (sig !== SIG_END_OF_CENTRAL_DIRECTORY)
        throw new Error("ZIP 结束记录（EOCD）签名错误或缺失。");
    yield* sequentialEocd(reader, summaries.length, centralStart, centralSize, digitalSignatureSize, zip64, markerOffset);
}
/**
 * 从当前顺序输入位置解析连续本地文件头，产出条目头信息与对应负载迭代器；迭代耗尽并遇到尾记录时按需执行全量尾部校验。
 * @param source 顺序 ZIP 输入流。
 * @param password 默认解密密码字节；未提供时为 null。
 * @param privateKey 证书解密使用的 RSA 私钥输入；未提供时为 null。
 * @param verifyCentralDirectory 是否在全部条目耗尽后解析并校验中央目录、数字签名与 EOCD。
 * @returns 交替发出读取请求并交付条目及其负载解析器的生成器。
 */
function* sequentialHeaders(source: Stream, password: Uint8Array | null, privateKey: ZipPrivateKey | null, verifyCentralDirectory: boolean): SequentialParser<{
    /** 已解析但尚未读取负载的顺序条目头信息。 */
    entry: Omit<ZipSequentialEntry, "data">;
    /** 该条目负载的一次性解压分块迭代器。 */
    chunks: SequentialParser<Uint8Array>;
}> {
    if (!(source instanceof Stream) || !source.canRead)
        throw new TypeError("顺序 ZIP 输入必须是可读 Stream。");
    const reader = new SequentialReader();
    const summaries: SequentialEntrySummary[] = [];
    let markerOffset = 0;
    let pendingSig: number | null = null;
    let pendingSigStart = 0;
    {
        const start = reader.position;
        const first = readUint32LE(yield* reader.bytes(4), 0);
        if (first === SIG_SPANNING_MARKER) {
            markerOffset = 4;
        }
        else {
            pendingSig = first;
            pendingSigStart = start;
        }
    }
    while (true) {
        let sig: number;
        let sigStart: number;
        if (pendingSig !== null) {
            sig = pendingSig;
            sigStart = pendingSigStart;
            pendingSig = null;
        }
        else {
            sigStart = reader.position;
            sig = readUint32LE(yield* reader.bytes(4), 0);
        }
        if (!isZipBoundary(sig))
            throw new Error("顺序 ZIP 本地文件头签名错误。");
        if (sig !== SIG_LOCAL_FILE) {
            if (verifyCentralDirectory)
                yield* sequentialVerifyTail(reader, summaries, sig, sigStart, markerOffset);
            return;
        }
        const prefix = yield* reader.bytes(4);
        const flags = readUint16LE(prefix, 2);
        if ((flags & FLAG_CENTRAL_DIRECTORY_ENCRYPTED) !== 0)
            throw centralDirectoryEncryptedError();
        const fixed = new Uint8Array(26);
        fixed.set(prefix, 0);
        fixed.set(yield* reader.bytes(22), 4);
        const method = readUint16LE(fixed, 4);
        const nameBytes = yield* reader.bytes(readUint16LE(fixed, 22));
        const fullName = decodeFileName(nameBytes, flags);
        const extra = parseExtraFields(yield* reader.bytes(readUint16LE(fixed, 24)), "本地文件头");
        const sizes = resolveZip64Central(extra.get(EXTRA_ZIP64), readUint32LE(fixed, 18), readUint32LE(fixed, 14), 0, 0);
        const encrypted = (flags & FLAG_ENCRYPTED) !== 0;
        const aes = method === METHOD_AES ? parseAesExtra(extra.get(EXTRA_AES) ?? new Uint8Array()) : null;
        checkStrongFlags(flags, readUint16LE(fixed, 0), method);
        if (method === METHOD_AES && (!aes || !encrypted))
            throw new Error("无效或不支持的 ZIP 加密方式。");
        const compressionMethod = aes?.compressionMethod ?? method;
        if (compressionMethod !== METHOD_STORE && compressionMethod !== METHOD_DEFLATE)
            throw new Error("顺序 ZIP 不支持该压缩方法。");
        const descriptor = (flags & FLAG_DATA_DESCRIPTOR) !== 0;
        let strongHeader: Uint8Array | null = null;
        let encryption: ZipEncryption = aes ? strengthToMode(aes.strength) : encrypted ? "zipcrypto" : "none";
        let strongCertificates = false;
        let strongPassword = false;
        if (flags & FLAG_STRONG_ENCRYPTION) {
            strongHeader = yield* sequentialStrongHeader(reader, sizes.compressedSize, descriptor && !sizes.compressedSize);
            const start = 6 + readUint16LE(strongHeader, 0);
            const bits = readUint16LE(strongHeader, start + 4);
            if (bits !== 128 && bits !== 192 && bits !== 256)
                throw new Error("不支持的 ZIP 强加密位宽。");
            // 解析完整解密头以支持 SES 证书接收者，同时拒绝 0x4000 等未知或非法 Flags。
            const parsedStrong = parseStrongHeaderHeader(strongHeader, 0, 0);
            strongCertificates = parsedStrong.certificates;
            strongPassword = parsedStrong.password;
            encryption = `strong${parsedStrong.bits}`;
        }
        const localCrc = readUint32LE(fixed, 10);
        const summary: SequentialEntrySummary = {
            /** 本地文件头在输入流中的起始字节偏移。 */
            offset: sigStart,
            /** 本地文件头中的原始文件名字节。 */
            nameBytes,
            /** 本地文件头解码后的完整条目名称。 */
            fullName,
            /** 本地文件头通用标志位。 */
            flags,
            /** 本地文件头记录的原始压缩方法（WinZip AES 为 99）。 */
            method,
            /** 实际解压方法（Store 或 Deflate）。 */
            compressionMethod,
            /** 压缩大小；本地头声明值在负载读完后更新为实际值。 */
            compressedSize: sizes.compressedSize,
            /** 未压缩大小；本地头声明值在负载读完后更新为实际值。 */
            uncompressedSize: sizes.uncompressedSize,
            /** CRC32；带数据描述符时在读完后更新为实际计算值。 */
            crc32: localCrc,
            /** 解析出的加密方式。 */
            encryption,
            /** 本地 SES 数据头是否声明证书接收者模式（不支持的 0x4000 等标志已在解析时拒绝）。 */
            strongCertificates,
            /** 本地 SES 数据头是否声明允许密码解密（纯密码或密码+证书组合模式）。 */
            strongPassword,
            /** WinZip AES 版本：0 非 AES，1 为 AE-1，2 为 AE-2。 */
            aesVersion: aes ? aes.version : 0,
            /** WinZip AES 强度编号：0 非 AES，1/2/3 分别对应 128/192/256 位。 */
            aesStrength: aes ? aes.strength : 0,
            /** 是否使用 ZIP64 扩展字段解析本地头大小。 */
            zip64: sizes.used
        };
        summaries.push(summary);
        let verified = false;
        let size = descriptor ? undefined : sizes.uncompressedSize;
        let compressed = descriptor ? undefined : sizes.compressedSize;
        let crc = descriptor ? undefined : localCrc;
        const entry: Omit<ZipSequentialEntry, "data"> = {
            /** 顺序条目的完整名称（使用 “/” 分隔）。 */
            fullName,
            /** 该顺序条目是否为目录（名称以 “/” 结尾）。 */
            isDirectory: fullName.endsWith("/"),
            /** 实际解压方法：0 为 Store，8 为 Deflate。 */
            compressionMethod,
            /** 顺序条目解析出的加密方式。 */
            encryption,
            /** 由本地文件头 DOS 时间/日期字段解码得到的最后修改时间（本地时区）。 */
            lastWriteTime: dosToDate(readUint16LE(fixed, 6), readUint16LE(fixed, 8)),
            /**
             * 读取到实际数据后给出的未压缩大小；带数据描述符时，在读完前为 undefined。
             * @returns 未压缩字节数；尚未读到数据描述符时为 undefined。
             */
            get uncompressedSize() { return size; },
            /**
             * 读取到实际数据后给出的压缩大小；带数据描述符时，在读完前为 undefined。
             * @returns 压缩负载字节数；尚未读到数据描述符时为 undefined。
             */
            get compressedSize() { return compressed; },
            /**
             * 读取到实际数据后给出的 CRC32；带数据描述符时，在读完前为 undefined。
             * @returns 未压缩内容的 CRC32；尚未读到数据描述符时为 undefined。
             */
            get crc32() { return crc; }
        };
        const chunks = sequentialPayload(reader, fixed, sizes, strongHeader, aes, password, privateKey, entry,
            /**
             * 验证通过后同步更新条目视图和中央目录校验摘要。
             * @param n 实际未压缩长度。
             * @param c 实际压缩长度。
             * @param checksum 实际 CRC32 校验值。
             */
            (n, c, checksum) => {
                size = n;
                compressed = c;
                crc = checksum;
                verified = true;
                summary.uncompressedSize = n;
                summary.compressedSize = c;
                summary.crc32 = checksum;
            }
        );
        yield {
            /** 本地文件头对应的顺序条目元数据。 */
            entry,
            /** 按需产出当前条目明文字节的解析器。 */
            chunks
        };
        if (!verified)
            throw new Error("顺序 ZIP 条目迭代已取消，无法定位下一条目。");
    }
}
/**
 * 解析顺序条目的加密、压缩负载与可选 DataDescriptor，逐块产出解压数据并核对大小、CRC 与认证码。
 * @param reader 顺序输入读取器。
 * @param fixed 本地文件头固定 26 字节部分。
 * @param sizes 解析得到的压缩/未压缩大小信息。
 * @param strongHeader 已读取的 SES 加密头；非 SES 条目为 null。
 * @param aes WinZip AES 扩展信息；非 WinZip AES 时为 null。
 * @param password 密码字节；未加密或仅证书解密时为 null。
 * @param privateKey 证书解密使用的 RSA 私钥输入；未提供时为 null。
 * @param entry 已经创建、用于回填实际结果的顺序条目对象。
 * @param resolve 读完并通过校验后回填大小与 CRC 的回调。
 * @returns 交替发出读取请求和未压缩数据块的生成器。
 */
function* sequentialPayload(reader: SequentialReader, fixed: Uint8Array, sizes: ResolvedZip64Central, strongHeader: Uint8Array | null, aes: AesExtraInfo | null, password: Uint8Array | null, privateKey: ZipPrivateKey | null, entry: Omit<ZipSequentialEntry, "data">, resolve:
    /**
     * 在读取并校验负载后报告实际条目信息。
     * @param size 未压缩字节数。
     * @param compressed 压缩字节数。
     * @param crc 未压缩数据的 CRC32。
     */
    (size: number, compressed: number, crc: number) => void
): SequentialParser<Uint8Array> {
    const descriptor = (readUint16LE(fixed, 2) & FLAG_DATA_DESCRIPTOR) !== 0;
    const headerCrc = readUint32LE(fixed, 10);
    const unknown = descriptor && sizes.compressedSize === 0;
    let ctr: AesCtrStream | undefined;
    let mac: HMACSHA1 | undefined;
    let traditional: ZipCryptoState | undefined;
    let strong: StrongDecryptor | StrongCertificateDecryptor | undefined;
    const overhead = strongHeader ? strongHeader.length : aes ? saltLengthForStrength(aes.strength) + 12 : entry.encryption === "zipcrypto" ? 12 : 0;
    if (!unknown && sizes.compressedSize < overhead)
        throw new Error("ZIP 加密数据不完整。");
    /**
     * 解密一个已读入的密文块；CTR 流会原地推进，传统流逐字节生成密钥流。
     * @param bytes 待解密的原始密文字节块。
     * @returns 供后续解压或直接交付的明文字节。
     */
    function decrypt(bytes: Uint8Array): Uint8Array {
        if (ctr)
            return ctr.transform(bytes);
        const result = bytes.slice();
        if (traditional) {
            for (let i = 0; i < result.length; i++) {
                result[i] ^= traditional.streamByte();
                traditional.updateKeys(result[i]);
            }
        }
        return result;
    }
    if (entry.encryption !== "none") {
        if (strongHeader) {
            if (unknown && !readUint16LE(strongHeader, 0))
                throw new Error("顺序 ZIP 强加密隐式 IV 需要已知的 CRC 与大小。");
            const parsedStrong = parseStrongHeaderHeader(strongHeader, headerCrc, sizes.uncompressedSize);
            const bits = strongBits(entry.encryption)!;
            if (parsedStrong.certificates) {
                if (privateKey === null) {
                    if (!parsedStrong.password)
                        throw new Error("该 ZIP 条目仅允许证书私钥解密，请提供 privateKey。");
                    if (!password)
                        throw new Error("密码或证书组合加密的 ZIP 条目需要提供 privateKey 或 password。");
                }
                strong = new StrongCertificateDecryptor(
                    privateKey,
                    bits,
                    strongHeader,
                    headerCrc,
                    sizes.uncompressedSize,
                    password ? {
                        /** 向加密处理器传递的可选口令。 */
                        password
                    } : undefined
                );
            }
            else {
                if (!password)
                    throw new Error("ZIP 条目已加密，需要提供密码。");
                strong = new StrongDecryptor(password, bits, strongHeader, headerCrc, sizes.uncompressedSize);
            }
        }
        else {
            if (!password)
                throw new Error("ZIP 条目已加密，需要提供密码。");
            if (aes) {
                const salt = yield* reader.bytes(saltLengthForStrength(aes.strength));
                const keys = deriveAesMaterial(password, salt, keyLengthForStrength(aes.strength));
                if (!constantTimeEqual(keys.verifier, yield* reader.bytes(2)))
                    throw new Error("ZIP AES 密码验证失败。");
                ctr = new AesCtrStream(keys.encryptionKey);
                mac = new HMACSHA1(keys.authenticationKey);
            }
            else {
                traditional = new ZipCryptoState(password);
                const check = descriptor ? fixed[7] : headerCrc >>> 24;
                if (decrypt(yield* reader.bytes(12))[11] !== check)
                    throw new Error("ZIP ZipCrypto 密码验证失败。");
            }
        }
    }
    let compressed = overhead, size = 0, crc = 0;
    const inflater = entry.compressionMethod === METHOD_DEFLATE ? new RawInflater() : null;
    while (unknown || compressed < sizes.compressedSize) {
        const scan = (!inflater || strong) && unknown;
        const auth = mac ? 10 : 0;
        const lookahead = scan ? (sizes.used ? 28 : 20) + auth : 1;
        const input = yield* reader.peek(strong && unknown ? lookahead + 15 : lookahead, true);
        let take = Math.min(input.length, SEQUENTIAL_BLOCK, unknown ? Infinity : sizes.compressedSize - compressed);
        let lastBlock = false;
        if (strong && unknown) {
            const boundary = strongBoundary(input, compressed, sizes.used);
            lastBlock = boundary >= 0;
            take = lastBlock ? boundary : Math.floor((input.length - lookahead + 1) / 16) * 16;
        }
        else if (scan) {
            const boundary = storedBoundary(input.subarray(auth), size, overhead, sizes.used);
            if (boundary === 0)
                break;
            take = Math.min(take, boundary < 0 ? input.length - lookahead + 1 : boundary);
        }
        let chunk: Uint8Array;
        if (strong) {
            lastBlock ||= !unknown && compressed + take === sizes.compressedSize;
            chunk = strong.update(input.subarray(0, take));
            if (lastBlock)
                chunk = concatChunks([chunk, strong.finish()]);
        }
        else
            chunk = decrypt(input.subarray(0, take));
        if (inflater) {
            if (inflater.finished && chunk.length)
                throw new Error("ZIP Deflate 数据包含多余字节。");
            if (chunk.length)
                inflater.push(chunk);
            while (!inflater.finished) {
                const out = new Uint8Array(SEQUENTIAL_BLOCK);
                const result = inflater.inflateInto(out, 0, out.length);
                if (result.written) {
                    size += result.written;
                    if ((!descriptor || sizes.uncompressedSize) && size > sizes.uncompressedSize)
                        throw new Error("ZIP 条目大小超出声明值。");
                    crc = crc32Update(crc, out, 0, result.written);
                    yield out.subarray(0, result.written);
                }
                if (result.done) {
                    // 预读可能包含认证码或下一条记录，只消耗并认证 EOB 之前的原始密文。
                    const trailing = inflater.takeRemainingInput().length;
                    if (strong && trailing)
                        throw new Error("ZIP Deflate 数据包含多余字节。");
                    take -= trailing;
                    break;
                }
                if (result.needsInput)
                    break;
            }
        }
        else {
            size += chunk.length;
            crc = crc32Update(crc, chunk);
            if (chunk.length)
                yield chunk;
        }
        mac?.append(input.subarray(0, take));
        reader.advance(take);
        compressed += take;
        if (strong ? lastBlock : inflater?.finished)
            break;
    }
    if (inflater && !inflater.finished)
        throw new Error("ZIP Deflate 压缩数据不完整。");
    if (mac && !constantTimeEqual(mac.digest().subarray(0, 10), yield* reader.bytes(10)))
        throw new Error("ZIP AES 认证失败。");
    if ((!unknown && compressed !== sizes.compressedSize) || ((!descriptor || sizes.uncompressedSize) && size !== sizes.uncompressedSize)) {
        throw new Error("ZIP 条目大小校验失败。");
    }
    /**
     * 判断头部或描述符中的 CRC 是否合法；AE-2 条目允许记录值为 0 而使用实际计算 CRC。
     * @param value 头部或数据描述符中记录的 CRC32 候选值。
     * @returns 校验值匹配或符合 AE-2 零值约定时为 true。
     */
    const validCrc = (value: number) => value === crc || (aes?.version === 2 && value === 0);
    if ((!descriptor || headerCrc) && !validCrc(headerCrc))
        throw new Error("ZIP 条目 CRC32 校验失败。");
    if (descriptor) {
        const length = sizes.used ? 20 : 12;
        const data = yield* reader.peek(length + 4);
        const readSize = sizes.used ? readUint64LE : readUint32LE;
        // 无签名描述符的 CRC 也可能恰好等于签名。
        const marker = readUint32LE(data, 0) === SIG_SPANNING_MARKER && !isZipBoundary(readUint32LE(data, length)) ? 4 : 0;
        if (!validCrc(readUint32LE(data, marker)) || readSize(data, marker + 4) !== compressed ||
            readSize(data, marker + (sizes.used ? 12 : 8)) !== size)
            throw new Error("ZIP DataDescriptor 大小或 CRC32 校验失败。");
        reader.advance(length + marker);
    }
    resolve(size, compressed, crc);
}
/** 规范化后的 ZIP 加密配置：方式名称、AES 强度编号与 WinZip AES 版本。 */
interface ResolvedEncryption {
    /** 解析后的加密方式名称。 */
    mode: ZipEncryption;
    /** AES 密钥强度编号：0 非 AES，1/2/3 对应 128/192/256 位。 */
    strength: 0 | 1 | 2 | 3;
    /** WinZip AES 版本：0 非 AES，1 为 AE-1，2 为 AE-2。 */
    aesVersion: 0 | 1 | 2;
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
const entryRecords = new WeakMap<ZipArchiveEntry, EntryRecord>();

/**
 * 表示条目已被删除或归档已关闭时调用其操作回调所抛出的错误。
 * @returns 永不返回，始终抛出中文错误。
 */
function inactiveEntry(): never { throw new Error("ZIP 条目已删除或归档已关闭。"); }

/**
 * 调用方可能长期保存条目元数据，不能由其操作回调反向持有整个归档。
 * @param record 需要脱敏并释放内部引用的条目记录。
 */
function detachEntry(record: EntryRecord): void {
    record.activeWriter?.cancel();
    record.activeWriter = null;
    record.openStream = record.deleteSelf = record.encryptSelf = record.setPasswordSelf = inactiveEntry;
    record.rawCompressed = record.uncompressedData = record.streamLocalHeader = null;
    record.passwordBytes = record.saltBytes = null;
    record.strongRecipients = null;
    record.strongPrivateKey = null;
    record.strongExtraData = null;
    record.localUnknownExtras = [];
    record.centralUnknownExtras = [];
    if (record.commentBytes.buffer.byteLength > record.commentBytes.length)
        record.commentBytes = new Uint8Array(record.commentBytes);
}
/**
 * 把字符串按 UTF-8 编码为字节数组。
 * @param text 待编码的文本字符串。
 * @returns 文本的 UTF-8 字节序列。
 */
function utf8Encode(text: string): Uint8Array {
    return UTF8_ENCODER.encode(text);
}
/**
 * 按通用标志位 bit 11 及 UTF-8/CP437 兼容规则解码 ZIP 条目名称。
 * @param bytes 待解析、转换或写入的字节序列。
 * @param flags ZIP 通用标志位组合。
 * @returns 按文件名标志及兼容规则解码的名称。
 */
function decodeFileName(bytes: Uint8Array, flags: number): string {
    if ((flags & FLAG_UTF8) !== 0) {
        return UTF8_DECODER.decode(bytes);
    }
    // 兼容部分系统工具（例如 macOS zip）写入 UTF-8 字节但未设置 bit 11 的归档：
    // 非 ASCII 字节若是严格合法的 UTF-8 则按 UTF-8 解码，否则回退 CP437。
    let hasHighByte = false;
    for (let i = 0; i < bytes.length; i++) {
        if (bytes[i] >= 0x80) {
            hasHighByte = true;
            break;
        }
    }
    if (hasHighByte) {
        try {
            return UTF8_STRICT_DECODER.decode(bytes);
        }
        catch {
            // 不是合法 UTF-8，按标准 ZIP 默认 CP437 解码。
        }
    }
    let result = "";
    for (let i = 0; i < bytes.length; i++) {
        const b = bytes[i];
        result += b < 0x80 ? String.fromCharCode(b) : CP437_HIGH[b - 0x80];
    }
    return result;
}
/**
 * 读取小端 16 位无符号整数。
 * @param buffer 接收读取结果或提供待写入数据的字节数组。
 * @param offset 字节数组或数据视图中的起始字节偏移。
 * @returns 按小端序解读的 16 位无符号值。
 */
function readUint16LE(buffer: Uint8Array, offset: number): number {
    return (buffer[offset] | (buffer[offset + 1] << 8)) >>> 0;
}
/**
 * 读取小端 32 位无符号整数。
 * @param buffer 接收读取结果或提供待写入数据的字节数组。
 * @param offset 字节数组或数据视图中的起始字节偏移。
 * @returns 按小端序解读的 32 位无符号值。
 */
function readUint32LE(buffer: Uint8Array, offset: number): number {
    return (buffer[offset] | (buffer[offset + 1] << 8) | (buffer[offset + 2] << 16) | (buffer[offset + 3] << 24)) >>> 0;
}
/**
 * 读取小端 64 位无符号整数并校验不超过 JavaScript 安全整数范围。
 * @param buffer 接收读取结果或提供待写入数据的字节数组。
 * @param offset 字节数组或数据视图中的起始字节偏移。
 * @returns 可以安全表示为 JavaScript 数字的 64 位无符号值。
 */
function readUint64LE(buffer: Uint8Array, offset: number): number {
    let value = 0n;
    for (let i = 7; i >= 0; i--) {
        value = (value << 8n) | BigInt(buffer[offset + i]);
    }
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new RangeError("ZIP64 数值超过 JavaScript 安全整数范围。");
    }
    return Number(value);
}
/**
 * 写入小端 16 位无符号整数。
 * @param buffer 接收读取结果或提供待写入数据的字节数组。
 * @param offset 字节数组或数据视图中的起始字节偏移。
 * @param value 要写入缓冲区的 16 位无符号整数值。
 */
function writeUint16LE(buffer: Uint8Array, offset: number, value: number): void {
    buffer[offset] = value & 0xFF;
    buffer[offset + 1] = (value >>> 8) & 0xFF;
}
/**
 * 写入小端 32 位无符号整数。
 * @param buffer 接收读取结果或提供待写入数据的字节数组。
 * @param offset 字节数组或数据视图中的起始字节偏移。
 * @param value 要写入缓冲区的 32 位无符号整数值。
 */
function writeUint32LE(buffer: Uint8Array, offset: number, value: number): void {
    buffer[offset] = value & 0xFF;
    buffer[offset + 1] = (value >>> 8) & 0xFF;
    buffer[offset + 2] = (value >>> 16) & 0xFF;
    buffer[offset + 3] = (value >>> 24) & 0xFF;
}
/**
 * 写入必须为非负安全整数的小端 64 位值。
 * @param buffer 接收读取结果或提供待写入数据的字节数组。
 * @param offset 字节数组或数据视图中的起始字节偏移。
 * @param value 要写入缓冲区的非负安全整数（64 位小端）。
 */
function writeUint64LE(buffer: Uint8Array, offset: number, value: number): void {
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new RangeError("ZIP64 数值必须是非负安全整数。");
    }
    let temp = BigInt(value);
    for (let i = 0; i < 8; i++) {
        buffer[offset + i] = Number(temp & 0xffn);
        temp >>= 8n;
    }
}
/**
 * 把多个字节块拼接为连续数组，可用已知总长度避免重复求和。
 * @param chunks 按顺序待拼接或输出的字节块列表。
 * @param total 所有块拼接后的已知总字节数。
 * @returns 按块顺序拼接的字节数组。
 */
function concatChunks(chunks: Uint8Array[], total?: number): Uint8Array {
    if (chunks.length === 0)
        return new Uint8Array(0);
    if (chunks.length === 1)
        return chunks[0].slice();
    let length = total;
    if (length === undefined) {
        length = 0;
        for (const chunk of chunks)
            length += chunk.length;
    }
    const output = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
        output.set(chunk, offset);
        offset += chunk.length;
    }
    return output;
}
/**
 * 规范化 ZIP 条目名称：分隔符统一为“/”，拒绝空名、绝对路径、路径穿越、NUL 和超长 UTF-8 名称。
 * @param name 待校验或查找的条目完整名称。
 * @returns 以正斜杠分隔的归档内相对路径。
 */
function normalizeEntryName(name: string): string {
    if (typeof name !== "string")
        throw new TypeError("ZIP 条目名称必须是字符串。");
    const normalized = name.replace(/\\/g, "/");
    if (normalized.length === 0)
        throw new Error("ZIP 条目名称不能为空。");
    if (normalized.includes("\0"))
        throw new Error("ZIP 条目名称不能包含 NUL 字符。");
    if (normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized)) {
        throw new Error("ZIP 条目名称必须是相对路径。");
    }
    for (const segment of normalized.split("/")) {
        if (segment === "." || segment === "..") {
            throw new Error("ZIP 条目名称不能包含 “.” 或 “..” 路径段。");
        }
    }
    const encoded = utf8Encode(normalized);
    if (encoded.length > UINT16_MAX)
        throw new RangeError("ZIP 条目名称（UTF-8）不能超过 65535 字节。");
    return normalized;
}
/**
 * 把 Store/Deflate 名称、数值或别名归一化为 ZIP 方法编号 0 或 8。
 * @param value 压缩方法编号、名称或别名（如 store、deflate、none）。
 * @returns 存储方法编号 0 或 Deflate 方法编号 8。
 */
function normalizeCompressionMethod(value: ZipEntryOptions["compressionMethod"]): ZipCompressionMethod {
    if (value === 0 || value === "0")
        return METHOD_STORE;
    if (value === 8 || value === "8")
        return METHOD_DEFLATE;
    if (typeof value === "string") {
        const key = value.trim().toLowerCase();
        if (key === "store" || key === "stored" || key === "none" || key === "nocompression")
            return METHOD_STORE;
        if (key === "deflate" || key === "deflated")
            return METHOD_DEFLATE;
    }
    throw new RangeError("“compressionMethod”必须是 Store（0）或 Deflate（8）。");
}
/**
 * 把 Date 转换为 ZIP 使用的 DOS 打包时间与日期字段并钳制到合法范围。
 * @param date 待转换的日期，或 DOS 日期字段。
 * @returns 分别占 16 位的 DOS 时间与日期字段。
 */
function dateToDos(date: Date): {
    /** 按 DOS 格式打包的时间字段。 */
    time: number;  
    /** 按 DOS 格式打包的日期字段。 */
    date: number;
} {
    let year = date.getFullYear();
    if (year < 1980)
        year = 1980;
    if (year > 2107)
        year = 2107;
    const month = Math.min(12, Math.max(1, date.getMonth() + 1));
    const day = Math.min(31, Math.max(1, date.getDate()));
    const hours = Math.min(23, Math.max(0, date.getHours()));
    const minutes = Math.min(59, Math.max(0, date.getMinutes()));
    const seconds = Math.min(59, Math.max(0, date.getSeconds()));
    return {
        /** 按 DOS 格式打包的时间字段。 */
        time: ((hours << 11) | (minutes << 5) | (seconds >>> 1)) & 0xFFFF,
        /** 按 DOS 格式打包的日期字段。 */
        date: (((year - 1980) << 9) | (month << 5) | day) & 0xFFFF
    };
}
/**
 * 把 DOS 时间与日期字段还原为本地时区的 Date。
 * @param time DOS 格式的时间字段。
 * @param date 待转换的日期，或 DOS 日期字段。
 * @returns 以本地时区表示的修改时间。
 */
function dosToDate(time: number, date: number): Date {
    const year = 1980 + ((date >>> 9) & 0x7F);
    const month = ((date >>> 5) & 0x0F) || 1;
    const day = (date & 0x1F) || 1;
    const hours = (time >>> 11) & 0x1F;
    const minutes = (time >>> 5) & 0x3F;
    const seconds = (time & 0x1F) * 2;
    return new Date(year, month - 1, day, hours, minutes, seconds);
}
/**
 * 返回默认外部属性：目录为 040755 并带目录位，普通文件为 100644。
 * @param isDirectory 是否按目录条目处理（分配目录权限位并采用 Store）。
 * @returns 对应目录或普通文件的 32 位外部属性。
 */
function defaultExternalAttributes(isDirectory: boolean): number {
    if (isDirectory)
        return (((0o040755 << 16) | 0x10) >>> 0);
    return ((0o100644 << 16) >>> 0);
}
/**
 * 把字符串或二进制输入复制为独立的 Uint8Array，避免后续修改影响调用方数据。
 * @param data 待处理或写入的原始字节数据。
 * @returns 独立于原始输入的条目字节副本。
 */
function normalizeEntryData(data: ZipEntryData): Uint8Array {
    if (data instanceof Uint8Array)
        return data.slice();
    if (data instanceof ArrayBuffer)
        return new Uint8Array(data.slice(0));
    if (ArrayBuffer.isView(data)) {
        const view = data as ArrayBufferView;
        return new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
    }
    if (typeof data === "string")
        return utf8Encode(data);
    throw new TypeError("“data”必须是 Uint8Array、ArrayBuffer、ArrayBufferView 或字符串。");
}
/**
 * 把二进制视图统一为不复制底层数据的 Uint8Array，并用 label 生成类型错误。
 * @param source 输入流、字节数据或已归一化的随机访问源。
 * @param label 出错消息中标识字段来源的中文位置名称，例如“本地文件头”。
 * @returns 覆盖原始输入对应区间的无符号字节视图。
 */
function normalizeBytesView(source: Uint8Array | ArrayBuffer | ArrayBufferView, label: string): Uint8Array {
    if (source instanceof Uint8Array)
        return source;
    if (source instanceof ArrayBuffer)
        return new Uint8Array(source);
    if (ArrayBuffer.isView(source)) {
        const view = source as ArrayBufferView;
        return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    }
    throw new TypeError(`${label} 必须是 Stream、Uint8Array、ArrayBuffer 或 ArrayBufferView。`);
}
// ======================== 密码与加密工具 ========================
const ZIPCRYPTO_CRC_TABLE = (
    /**
     * 预计算每个字节的 CRC 状态更新值。
     * @returns 按字节值索引的 256 项更新表。
     */
    () => {
        const table = new Uint32Array(256);
        for (let i = 0; i < 256; i++) {
            let c = i;
            for (let k = 0; k < 8; k++) {
                c = (c & 1) !== 0 ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
            }
            table[i] = c >>> 0;
        }
        return table;
    }
)();
/**
 * 用一个原始明文字节更新 ZipCrypto 内部 CRC 表状态。
 * @param crc 上一次计算的 CRC32 值（初始值为 0）或待校验的 CRC32。
 * @param byte 待处理或写入的单字节值（0 到 255）。
 * @returns 计入该字节后的内部 CRC 状态。
 */
function crc32RawByte(crc: number, byte: number): number {
    return (ZIPCRYPTO_CRC_TABLE[(crc ^ byte) & 0xFF] ^ (crc >>> 8)) >>> 0;
}
/**
 * 把密码字符串按 UTF-8 编码或复制密码字节；空值返回 null。
 * @param password 密码输入：字符串按 UTF-8 编码，字节数组会被复制；空值表示清除。
 * @returns 密码的 UTF-8 字节或二进制副本；未设置时为 null。
 */
function normalizePassword(password: ZipPassword | null | undefined): Uint8Array | null {
    if (password === null || password === undefined)
        return null;
    if (password instanceof Uint8Array)
        return password.slice();
    if (typeof password === "string")
        return utf8Encode(password);
    throw new TypeError("“password”必须是字符串或 Uint8Array。");
}
/**
 * 解析加密方式别名并校验 AES 版本，返回规范化的加密模式、强度与版本。
 * @param value 加密方式名称或别名；undefined 表示不加密。
 * @param aesVersionInput 显式覆盖的 WinZip AES 版本（1 或 2）。
 * @returns 加密方式及其对应的 AES 版本和强度信息。
 */
function normalizeEncryption(value: ZipEncryptionInput | undefined, aesVersionInput?: number): ResolvedEncryption {
    if (value === undefined || value === null) {
        return {
            /** 解析后的加密方式名称。 */
            mode: "none",
            /** AES 密钥强度编号：0 非 AES，1/2/3 对应 128/192/256 位。 */
            strength: 0,
            /** WinZip AES 版本：0 非 AES，1 为 AE-1，2 为 AE-2。 */
            aesVersion: 0
        };
    }
    if (typeof value !== "string")
        throw new TypeError("“encryption”必须是字符串。");
    const key = value.trim().toLowerCase().replace(/[\s_-]+/g, "");
    if (key === "" || key === "none" || key === "off" || key === "false" || key === "plain" || key === "unencrypted") {
        return {
            /** 解析后的加密方式名称。 */
            mode: "none",
            /** AES 密钥强度编号：0 非 AES，1/2/3 对应 128/192/256 位。 */
            strength: 0,
            /** WinZip AES 版本：0 非 AES，1 为 AE-1，2 为 AE-2。 */
            aesVersion: 0
        };
    }
    if (key === "zipcrypto" || key === "traditional" || key === "pkware" || key === "zipcrypto2") {
        return {
            /** 解析后的加密方式名称。 */
            mode: "zipcrypto",
            /** AES 密钥强度编号：0 非 AES，1/2/3 对应 128/192/256 位。 */
            strength: 0,
            /** WinZip AES 版本：0 非 AES，1 为 AE-1，2 为 AE-2。 */
            aesVersion: 0
        };
    }
    const strong = /^(?:pkware)?(?:strong|ses)(?:aes)?(128|192|256)$/.exec(key);
    if (strong)
        return {
            /** 解析后的加密方式名称。 */
            mode: `strong${strong[1]}` as ZipEncryption,
            /** AES 密钥强度编号：0 非 AES，1/2/3 对应 128/192/256 位。 */
            strength: 0,
            /** WinZip AES 版本：0 非 AES，1 为 AE-1，2 为 AE-2。 */
            aesVersion: 0
        };
    const match = /^aes(128|192|256)(ae([12]))?$/.exec(key);
    if (!match) {
        throw new RangeError(`不支持的 ZIP 加密方式：${value}。`);
    }
    const bits = Number(match[1]);
    const strength = (bits === 128 ? 1 : bits === 192 ? 2 : 3) as 1 | 2 | 3;
    let aesVersion: 1 | 2 = match[3] ? (Number(match[3]) as 1 | 2) : 2;
    if (aesVersionInput !== undefined) {
        if (aesVersionInput !== 1 && aesVersionInput !== 2) {
            throw new RangeError("“aesVersion”/“aeVersion”必须是 1 或 2。");
        }
        aesVersion = aesVersionInput;
    }
    return {
        /** 解析后的加密方式名称。 */
        mode: `aes${bits}` as ZipEncryption,
        /** AES 密钥强度编号：0 非 AES，1/2/3 对应 128/192/256 位。 */
        strength,
        /** WinZip AES 版本：0 非 AES，1 为 AE-1，2 为 AE-2。 */
        aesVersion
    };
}
/**
 * 把 AES 强度编号 1/2/3 转换为 aes128/aes192/aes256 模式名称。
 * @param strength AES 强度编号：1/2/3 分别表示 128/192/256 位。
 * @returns 与强度编号对应的 WinZip AES 加密模式。
 */
function strengthToMode(strength: number): ZipEncryption {
    if (strength === 1)
        return "aes128";
    if (strength === 2)
        return "aes192";
    return "aes256";
}
/**
 * 返回 AES 强度对应的密钥字节长度（16/24/32）。
 * @param strength AES 强度编号：1/2/3 分别表示 128/192/256 位。
 * @returns 指定强度要求的密钥字节数。
 */
function keyLengthForStrength(strength: number): number {
    if (strength === 1)
        return 16;
    if (strength === 2)
        return 24;
    return 32;
}
/**
 * 返回 WinZip AES 强度对应的 salt 字节长度（8/12/16）。
 * @param strength AES 强度编号：1/2/3 分别表示 128/192/256 位。
 * @returns 指定强度要求的盐值字节数。
 */
function saltLengthForStrength(strength: number): number {
    if (strength === 1)
        return 8;
    if (strength === 2)
        return 12;
    return 16;
}
/**
 * 从 strong 加密模式中提取 128/192/256 位密钥长度，非 strong 模式返回 null。
 * @param mode 工作模式：压缩写入或解压读取（或归档只读/创建/更新）。
 * @returns 强加密模式的密钥位数；其他模式为 null。
 */
function strongBits(mode: ZipEncryption): StrongBits | null {
    return mode === "strong128" ? 128 : mode === "strong192" ? 192 : mode === "strong256" ? 256 : null;
}
/**
 * 校验强加密相关通用标志位、版本和方法组合，拒绝中央目录加密（bit 13）与非法组合。
 * SES 证书接收者标志位于数据头/扩展 Profile 中，由 parseStrongExtraInfo 与强加密头解析器进一步校验（仅拒绝 0x4000 等未知标志）。
 * @param flags ZIP 通用标志位组合。
 * @param version AES 扩展记录的版本号：1 为 AE-1，2 为 AE-2。
 * @param method 条目压缩方法编号（0 为 Store，8 为 Deflate）。
 */
function checkStrongFlags(flags: number, version: number, method: number): void {
    if ((flags & FLAG_STRONG_ENCRYPTION) && (!(flags & FLAG_ENCRYPTED) || version < 51 || method === METHOD_AES)) {
        throw new Error("ZIP 强加密标志、版本或压缩方法无效。");
    }
}
/** 解析后的中央目录 SES 强加密信息：加密模式名称与完整的 0x0017 扩展字段内容。 */
interface ResolvedStrongCentral {
    /** 对应的 ZIP 加密模式名称（strong128/strong192/strong256）。 */
    mode: ZipEncryption;
    /** 0x0017 强加密扩展字段的解析结果，含密码/证书标志与证书接收者哈希列表。 */
    info: StrongExtraInfo;
}
/**
 * 根据中央目录标志位与 0x0017 扩展字段判断是否为 SES 强加密（单密码或证书接收者），并返回模式名称与扩展信息。
 * @param flags ZIP 通用标志位组合。
 * @param version 解压所需版本号（version needed to extract）。
 * @param method 条目压缩方法编号（0 为 Store，8 为 Deflate）。
 * @param extras 中央目录解析出的 ZIP 扩展字段列表。
 * @returns 强加密模式与已解析的扩展信息；普通条目为 null。
 */
function centralStrongMode(flags: number, version: number, method: number, extras: ExtraField[]): ResolvedStrongCentral | null {
    checkStrongFlags(flags, version, method);
    const fields = extras.filter(
        /**
         * 筛选强加密字段。
         * @param e 当前中央目录扩展字段。
         * @returns 字段标识为强加密标识时为真。
         */
        e => e.id === EXTRA_STRONG
    );
    if (!(flags & FLAG_STRONG_ENCRYPTION) && !fields.length)
        return null;
    if (!(flags & FLAG_STRONG_ENCRYPTION) || fields.length !== 1 || extras.some(
        /**
         * 检查强加密字段是否与 WinZip AES 字段冲突。
         * @param e 当前扩展字段。
         * @returns 存在 WinZip AES 标识时为真。
         */
        e => e.id === EXTRA_AES
    )) {
        throw new Error("ZIP 强加密中央目录字段无效。");
    }
    const info = parseStrongExtraInfo(fields[0].data);
    return {
        /** 从强加密头解析出的加密模式。 */
        mode: `strong${info.bits}` as ZipEncryption,
        /** 中央目录中解析出的强加密参数。 */
        info
    };
}
/**
 * 判断输入对象是否已是解析后的 SES 证书接收者结构。
 * @param value 待判断的接收者输入值。
 * @returns 值符合已解析接收者结构时为 true。
 */
function isStrongCertificateRecipient(value: unknown): value is StrongCertificateRecipient {
    if (value === null || typeof value !== "object")
        return false;
    const candidate = value as Partial<StrongCertificateRecipient>;
    return candidate.publicKey instanceof RSA
        && Array.isArray(candidate.hashes)
        && candidate.hashes.every(
            /**
             * 判断接收者哈希的存储类型。
             * @param hash 待检查的哈希值。
             * @returns 哈希为字节数组时为真。
             */
            hash => hash instanceof Uint8Array
        )
        && candidate.keyHash instanceof Uint8Array
        && candidate.keyHash.length === 20;
}
/**
 * 复制一个已解析的 SES 证书接收者，避免跨条目共享可变的哈希数组。
 * @param recipient 待复制的证书接收者。
 * @returns 含独立哈希副本的接收者对象。
 */
function cloneStrongRecipient(recipient: StrongCertificateRecipient): StrongCertificateRecipient {
    return {
        /** 接收者的 RSA 公钥（保留模数与指数）。 */
        publicKey: recipient.publicKey,
        /** 解密匹配时接受的全部 20 字节公钥哈希（默认 CAPI 在前，RFC 在后）。 */
        hashes: recipient.hashes.map(
            /**
             * 为接收者复制独立的哈希数据。
             * @param hash 原始哈希字节。
             * @returns 与原数组不共享存储的哈希副本。
             */
            hash => hash.slice()
        ),
        /** 写入记录头 REHData 的 20 字节 CAPI SHA-1 公钥哈希。 */
        keyHash: recipient.keyHash.slice()
    };
}
/**
 * 复制证书接收者列表；null 原样返回，避免不同条目共享同一数组实例。
 * @param recipients 待复制的证书接收者列表或 null。
 * @returns 复制后的接收者列表；输入为 null 时仍为 null。
 */
function cloneStrongRecipients(recipients: readonly StrongCertificateRecipient[] | null): StrongCertificateRecipient[] | null {
    return recipients === null ? null : recipients.map(cloneStrongRecipient);
}
/**
 * 校验并把公共选项中的接收者输入规范化为已解析的 SES 证书接收者列表。
 * @param input 接收者输入数组：X.509 证书、RSA 公钥、SPKI/RSA 公钥 PEM/DER 或已解析接收者。
 * @returns 按输入顺序排列的已解析接收者列表。
 */
function normalizeSesRecipients(input: readonly StrongRecipientInput[]): StrongCertificateRecipient[] {
    if (!Array.isArray(input))
        throw new TypeError("“recipients”/“certificateRecipients”必须是证书接收者数组。");
    return input.map(
        /**
         * 规范化一个证书接收者。
         * @param item 证书、公钥或已解析的接收者。
         * @returns 可独立使用的接收者记录。
         */
        item => isStrongCertificateRecipient(item)
            ? cloneStrongRecipient(item)
            : createStrongRecipient(item as StrongRecipientSource)
    );
}
/**
 * 校验并规范化证书解密私钥输入；null 或 undefined 返回 null。
 * @param input 私钥输入：RSA 实例、PKCS#8/PKCS#1 私钥 PEM 字符串或 DER 字节。
 * @returns 可用于加载的私钥材料；未指定时为 null。
 */
function normalizePrivateKey(input: ZipPrivateKey | null | undefined): ZipPrivateKey | null {
    if (input === null || input === undefined)
        return null;
    if (input instanceof RSA || typeof input === "string")
        return input;
    if (input instanceof Uint8Array)
        return input.slice();
    throw new TypeError("“privateKey”/“decryptionKey”必须是 RSA 实例、私钥 PEM 字符串或 DER 字节。");
}
/**
 * 把 PEM/DER/RSA 私钥输入解析为包含私钥分量的 RSA 实例。
 * @param privateKey 待解析的 RSA 私钥输入。
 * @returns 已确认含私钥分量的 RSA 对象。
 */
function loadZipPrivateKey(privateKey: ZipPrivateKey): RSA {
    if (privateKey instanceof RSA) {
        if (!privateKey.hasPrivateKey)
            throw new Error("ZIP 强加密证书解密需要包含私钥分量的 RSA 私钥。");
        return privateKey;
    }
    let imported;
    if (typeof privateKey === "string")
        imported = importKeyPem(privateKey);
    else if (privateKey instanceof Uint8Array)
        imported = importKeyDer(privateKey);
    else
        throw new TypeError("“privateKey”/“decryptionKey”必须是 RSA 实例、私钥 PEM 字符串或 DER 字节。");
    if (imported.type !== "rsa")
        throw new Error("仅支持 RSA 私钥解密 ZIP 强加密证书条目。");
    if (!imported.key.hasPrivateKey)
        throw new Error("ZIP 强加密证书解密需要包含私钥分量的 RSA 私钥。");
    return imported.key;
}
/**
 * 从调用方提供的 RSA 私钥派生其公钥接收者，用于 Update 修改既有证书条目时保留证书加密。
 * @param privateKey 用于派生接收者的 RSA 私钥输入。
 * @returns 与该私钥配对的公钥接收者信息。
 */
function recipientFromPrivateKey(privateKey: ZipPrivateKey): StrongCertificateRecipient {
    const privateRsa = loadZipPrivateKey(privateKey);
    const publicOnly = new RSA({
        /** RSA 公钥模数。 */
        n: privateRsa.publicKey.n,
        /** RSA 公钥指数。 */
        e: privateRsa.publicKey.e
    }, false);
    return createStrongRecipient(publicOnly);
}
/**
 * 为条目的 0x0017 扩展字段构造完整字节（含四字节字段头）。
 * 纯密码 SES 写出单密码 Profile；证书模式优先按已解析接收者构造完整 CertData/SRList，
 * Update 未修改的既有证书条目则在缺少接收者公钥时原样复用中央目录保存的负载。
 * @param record 归档内部维护的条目可变记录。
 * @param bits 当前条目的 SES AES 密钥位数。
 * @returns 可直接写入中央目录项的强加密扩展字段。
 */
function strongFieldForRecord(record: EntryRecord, bits: StrongBits): Uint8Array {
    if (!record.strongCertificate)
        return buildStrongExtra(bits);
    if (record.strongRecipients !== null && record.strongRecipients.length > 0) {
        const password = record.strongPassword ? (record.passwordBytes ?? new Uint8Array(0)) : undefined;
        return buildStrongCertificateExtra(bits, record.strongRecipients, password !== undefined ? {
            /** 向加密处理器传递的可选口令。 */
            password
        } : undefined);
    }
    if (record.strongExtraData !== null && record.strongExtraData.length >= 8)
        return buildExtraField(EXTRA_STRONG, record.strongExtraData);
    throw new Error("证书加密 ZIP 条目缺少接收者列表，无法写入 0x0017 强加密扩展字段。");
}
/**
 * 校验本地文件头与中央目录的强加密标志是否一致，并核对相关标志合法性。
 * @param flags ZIP 通用标志位组合。
 * @param localFlags 本地文件头中记录的 ZIP 通用标志位。
 * @param version AES 扩展记录的版本号：1 为 AE-1，2 为 AE-2。
 * @param method 条目压缩方法编号（0 为 Store，8 为 Deflate）。
 */
function checkLocalStrong(flags: number, localFlags: number, version: number, method: number): void {
    checkStrongFlags(localFlags, version, method);
    if ((flags ^ localFlags) & FLAG_STRONG_ENCRYPTION)
        throw new Error("ZIP 本地与中央目录强加密标志不一致。");
}
/**
 * 判断加密模式是否为 WinZip AES（aes128/aes192/aes256）。
 * @param mode 工作模式：压缩写入或解压读取（或归档只读/创建/更新）。
 * @returns 所选方式属于 WinZip AES 系列时为 true。
 */
function isAesEncryption(mode: ZipEncryption): boolean {
    return mode === "aes128" || mode === "aes192" || mode === "aes256";
}
/**
 * 先比较长度；若等长，则逐字节累积差异并判断内容是否一致。
 * @param a 参与比较或拼接的第一个字节数组。
 * @param b 参与比较或拼接的第二个字节数组。
 * @returns 长度和每个字节都一致时为 true。
 */
function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length)
        return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++)
        diff |= a[i] ^ b[i];
    return diff === 0;
}
/** 传统 ZipCrypto 的滚动密钥状态机，支持密码初始化、迭代更新与密钥流字节生成。 */
class ZipCryptoState {
    /** ZipCrypto 状态字 0，由密码与明文字节迭代更新。 */
    #key0 = 0x12345678;
    /** ZipCrypto 状态字 1，参与密钥流字节计算。 */
    #key1 = 0x23456789;
    /** ZipCrypto 状态字 2，由 key1 高位参与更新。 */
    #key2 = 0x34567890;
    /**
     * 用密码字节初始化 ZipCrypto 的三个滚动密钥。
     * @param password 用于初始化 ZipCrypto 三个滚动状态字的密码字节。
     */
    public constructor(password: Uint8Array) {
        for (let i = 0; i < password.length; i++)
            this.updateKeys(password[i]);
    }
    /**
     * 用单个明文字节更新 ZipCrypto 的三个滚动密钥状态字。
     * @param byte 参与 ZipCrypto 状态迭代的明文字节。
     */
    public updateKeys(byte: number): void {
        this.#key0 = crc32RawByte(this.#key0, byte);
        this.#key1 = (Math.imul((this.#key1 + (this.#key0 & 0xFF)) >>> 0, 134775813) + 1) >>> 0;
        this.#key2 = crc32RawByte(this.#key2, (this.#key1 >>> 24) & 0xFF);
    }
    /**
     * 根据当前 key2 生成下一个 ZipCrypto 密钥流字节。
     * @returns 当前状态对应的一个密钥流字节。
     */
    public streamByte(): number {
        const temp = (this.#key2 | 2) & 0xFFFF;
        return (Math.imul(temp, temp ^ 1) >>> 8) & 0xFF;
    }
}
/**
 * 用 ZipCrypto 加密压缩负载，前置 12 字节随机头部与 CRC 校验字节。
 * @param compressed 已经压缩或待加密的负载字节序列。
 * @param password 用于生成 ZipCrypto 加密密钥流的密码字节。
 * @param crc 上一次计算的 CRC32 值（初始值为 0）或待校验的 CRC32。
 * @returns 包含 12 字节加密头的密文负载。
 */
function zipCryptoEncrypt(compressed: Uint8Array, password: Uint8Array, crc: number): Uint8Array {
    const header = new Uint8Array(12);
    header.set(secureBytes(11), 0);
    header[11] = (crc >>> 24) & 0xFF;
    const state = new ZipCryptoState(password);
    const output = new Uint8Array(12 + compressed.length);
    for (let i = 0; i < 12; i++) {
        const plain = header[i];
        output[i] = plain ^ state.streamByte();
        state.updateKeys(plain);
    }
    for (let i = 0; i < compressed.length; i++) {
        const plain = compressed[i];
        output[12 + i] = plain ^ state.streamByte();
        state.updateKeys(plain);
    }
    return output;
}
/**
 * 校验并解密 ZipCrypto 负载：检查 12 字节加密头后返回纯压缩数据。
 * @param payload 待解密或解压的原始负载字节。
 * @param password 用于验证 ZipCrypto 加密头并生成解密密钥流的密码字节。
 * @param checkByte ZipCrypto 期望的校验字节（CRC 高位或修改时间高位）。
 * @returns 移除加密头后的压缩数据。
 */
function zipCryptoDecrypt(payload: Uint8Array, password: Uint8Array, checkByte: number): Uint8Array {
    if (payload.length < 12)
        throw new Error("ZIP ZipCrypto 加密头不完整。");
    const state = new ZipCryptoState(password);
    const header = new Uint8Array(12);
    for (let i = 0; i < 12; i++) {
        const plain = payload[i] ^ state.streamByte();
        header[i] = plain;
        state.updateKeys(plain);
    }
    if (header[11] !== (checkByte & 0xFF)) {
        throw new Error("ZIP 密码错误或 ZipCrypto 校验字节不匹配。");
    }
    const output = new Uint8Array(payload.length - 12);
    for (let i = 0; i < output.length; i++) {
        const plain = payload[12 + i] ^ state.streamByte();
        output[i] = plain;
        state.updateKeys(plain);
    }
    return output;
}
/**
 * 使用给定密钥计算数据的 HMAC-SHA1 认证标签。
 * @param key AES-CTR 使用的密钥字节。
 * @param data 待处理或写入的原始字节数据。
 * @returns 完整的 20 字节认证标签。
 */
function hmacSha1(key: Uint8Array, data: Uint8Array): Uint8Array {
    const hmac = new HMACSHA1(key);
    hmac.append(data);
    return hmac.digest();
}
/**
 * 使用 128 位小端计数器从 1 开始的 AES-CTR 变换数据。
 * @param data 待处理或写入的原始字节数据。
 * @param key AES-CTR 使用的密钥字节。
 * @returns 与原数据等长的变换结果。
 */
function aesCtrTransform(data: Uint8Array, key: Uint8Array): Uint8Array {
    const schedule = createAesKeySchedule(key);
    const counter = new Uint8Array(16);
    counter[0] = 1;
    const output = new Uint8Array(data.length);
    for (let offset = 0; offset < data.length; offset += 16) {
        const keyStream = encryptAesBlock(counter, schedule);
        const blockLength = Math.min(16, data.length - offset);
        for (let i = 0; i < blockLength; i++) {
            output[offset + i] = data[offset + i] ^ keyStream[i];
        }
        // WinZip AES 使用 128 位小端计数器，从 1 开始逐块递增。
        let carry = 1;
        for (let i = 0; i < 16 && carry !== 0; i++) {
            const sum = counter[i] + carry;
            counter[i] = sum & 0xFF;
            carry = sum >>> 8;
        }
    }
    return output;
}
/** WinZip AES 由 PBKDF2 派生出的加密密钥、认证密钥与密码校验值。 */
interface AesDerivedMaterial {
    /** WinZip AES 派生出的 AES-CTR 加密密钥。 */
    encryptionKey: Uint8Array;
    /** WinZip AES 派生出的 HMAC-SHA1 认证密钥。 */
    authenticationKey: Uint8Array;
    /** WinZip AES 密码校验值（派生字节的末 2 字节）。 */
    verifier: Uint8Array;
}
/**
 * 使用 PBKDF2-HMAC-SHA1（1000 次迭代）派生 WinZip AES 的加密密钥、认证密钥和 2 字节校验值。
 * @param password 用于 PBKDF2-HMAC-SHA1 派生 AES 材料的密码字节。
 * @param salt 可选的固定 AES salt；省略时随机生成。
 * @param keyLength AES 密钥长度（字节）。
 * @returns 加密密钥、认证密钥和密码校验字节。
 */
function deriveAesMaterial(password: Uint8Array, salt: Uint8Array, keyLength: number): AesDerivedMaterial {
    const derived = pbkdf2(password, salt, 1000, keyLength * 2 + 2, "SHA1");
    return {
        /** WinZip AES 派生出的 AES-CTR 加密密钥。 */
        encryptionKey: derived.slice(0, keyLength),
        /** WinZip AES 派生出的 HMAC-SHA1 认证密钥。 */
        authenticationKey: derived.slice(keyLength, keyLength * 2),
        /** WinZip AES 密码校验值（派生字节的末 2 字节）。 */
        verifier: derived.slice(keyLength * 2, keyLength * 2 + 2)
    };
}
/**
 * 按 WinZip AES 格式加密负载：前置 salt 与密码校验值，用 AES-CTR 加密并附加 10 字节 HMAC-SHA1 认证码。
 * @param compressed 已经压缩或待加密的负载字节序列。
 * @param password 用于派生 WinZip AES 加密及认证材料的密码字节。
 * @param strength AES 强度编号：1/2/3 分别表示 128/192/256 位。
 * @param saltOption 调用方提供的固定 AES salt；未提供时随机生成。
 * @returns 按顺序包含盐值、密码校验字节、密文和认证码的负载。
 */
function aesEncryptPayload(compressed: Uint8Array, password: Uint8Array, strength: 1 | 2 | 3, saltOption: Uint8Array | null): Uint8Array {
    const keyLength = keyLengthForStrength(strength);
    const saltLength = saltLengthForStrength(strength);
    let salt: Uint8Array;
    if (saltOption) {
        if (saltOption.length !== saltLength) {
            throw new RangeError(`AES-${keyLength * 8} 的 salt 长度必须是 ${saltLength} 字节。`);
        }
        salt = saltOption.slice();
    }
    else {
        salt = secureBytes(saltLength);
    }
    const material = deriveAesMaterial(password, salt, keyLength);
    const ciphertext = aesCtrTransform(compressed, material.encryptionKey);
    const authCode = hmacSha1(material.authenticationKey, ciphertext).slice(0, 10);
    return concatChunks([salt, material.verifier, ciphertext, authCode]);
}
/**
 * 校验 salt 与密码校验值后解密 WinZip AES 负载，并核对末尾 10 字节认证码。
 * @param payload 待解密或解压的原始负载字节。
 * @param password 用于校验密码验证值并派生 WinZip AES 解密材料的密码字节。
 * @param strength AES 强度编号：1/2/3 分别表示 128/192/256 位。
 * @returns 通过认证并解密的压缩数据。
 */
function aesDecryptPayload(payload: Uint8Array, password: Uint8Array, strength: 1 | 2 | 3): Uint8Array {
    const keyLength = keyLengthForStrength(strength);
    const saltLength = saltLengthForStrength(strength);
    if (payload.length < saltLength + 2 + 10)
        throw new Error("ZIP AES 加密数据不完整。");
    const salt = payload.slice(0, saltLength);
    const verifier = payload.slice(saltLength, saltLength + 2);
    const ciphertext = payload.slice(saltLength + 2, payload.length - 10);
    const authCode = payload.slice(payload.length - 10);
    const material = deriveAesMaterial(password, salt, keyLength);
    if (!constantTimeEqual(verifier, material.verifier)) {
        throw new Error("ZIP AES 密码验证失败（密码错误）。");
    }
    const expectedAuth = hmacSha1(material.authenticationKey, ciphertext).slice(0, 10);
    if (!constantTimeEqual(authCode, expectedAuth)) {
        throw new Error("ZIP AES 认证失败：密码错误或数据被篡改。");
    }
    return aesCtrTransform(ciphertext, material.encryptionKey);
}
// ======================== Extra Field 工具 ========================
/**
 * 把 extra 字段逐项解析为 ID、长度与负载列表，截断或越界时抛出带位置标签的错误。
 * @param extra 需要额外预留的字节容量，或扩展字段字节。
 * @param label 出错消息中标识字段来源的中文位置名称，例如“本地文件头”。
 * @returns 按原始顺序排列、保留重复标识的扩展字段列表。
 */
function parseExtraFieldList(extra: Uint8Array, label: string): ExtraField[] {
    const fields: ExtraField[] = [];
    let position = 0;
    while (position < extra.length) {
        if (position + 4 > extra.length)
            throw new Error(`${label} 的 extra 字段不完整。`);
        const id = readUint16LE(extra, position);
        const length = readUint16LE(extra, position + 2);
        const end = position + 4 + length;
        if (end > extra.length)
            throw new Error(`${label} 的 extra 子字段长度超出范围。`);
        fields.push({
            /** 扩展字段的 16 位头部 ID。 */
            id,
            /** 扩展字段的实际负载字节。 */
            data: extra.slice(position + 4, end)
        });
        position = end;
    }
    return fields;
}
/**
 * 把扩展字段列表转换为按字段 ID 索引的 Map；重复 ID 时只保留首次出现的字段。
 * @param list 已解析出的扩展字段列表。
 * @returns 将每个字段标识映射到其首次出现的负载的映射表。
 */
function extraFieldMap(list: ExtraField[]): Map<number, Uint8Array> {
    const fields = new Map<number, Uint8Array>();
    for (const field of list) {
        if (!fields.has(field.id))
            fields.set(field.id, field.data);
    }
    return fields;
}
/**
 * 解析 extra 字节并直接返回按 ID 索引的扩展字段 Map。
 * @param extra 需要额外预留的字节容量，或扩展字段字节。
 * @param label 出错消息中标识字段来源的中文位置名称，例如“本地文件头”。
 * @returns 按字段标识索引的负载映射表。
 */
function parseExtraFields(extra: Uint8Array, label: string): Map<number, Uint8Array> {
    return extraFieldMap(parseExtraFieldList(extra, label));
}
/**
 * 过滤并保留重写中央目录/本地头时仍需保留的未知扩展字段，可按需剔除 AES 字段。
 * @param list 已解析出的扩展字段列表。
 * @param stripAes 是否从保留列表中剔除 AES 扩展字段（重新加密时由新字段替代）。
 * @returns 过滤掉需要重建的字段后保留的字段副本。
 */
function preserveUnknownExtras(list: ExtraField[], stripAes: boolean): ExtraField[] {
    return list
        .filter(
            /**
             * 筛选重写时无需重新生成的扩展字段。
             * @param field 原始扩展字段。
             * @returns 需要原样保留此字段时为真。
             */
            field => field.id !== EXTRA_ZIP64 && field.id !== EXTRA_STRONG && !(stripAes && field.id === EXTRA_AES)
        )
        .map(
            /**
             * 保留字段编号并复制原始负载。
             * @param field 通过筛选的扩展字段。
             * @returns 具有独立负载副本的扩展字段。
             */
            field => ({
                /** 扩展字段的 16 位头部 ID。 */
                id: field.id,
                /** 未识别扩展字段的原始负载副本。 */
                data: field.data.slice()
            })
        );
}
/**
 * 把扩展字段列表按“ID、16 位长度、负载”格式编码为连续字节。
 * @param list 已解析出的扩展字段列表。
 * @returns 可直接写入 ZIP 记录的扩展区字节。
 */
function encodeExtraFields(list: ExtraField[]): Uint8Array {
    if (list.length === 0)
        return new Uint8Array(0);
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (const field of list) {
        const encoded = buildExtraField(field.id, field.data);
        chunks.push(encoded);
        total += encoded.length;
    }
    return concatChunks(chunks, total);
}
/**
 * 构建一个带四字节头部（ID 与长度）的单个 ZIP 扩展字段。
 * @param id 扩展字段的 16 位 ID。
 * @param data 待处理或写入的原始字节数据。
 * @returns 由字段头和原始负载组成的完整字段。
 */
function buildExtraField(id: number, data: Uint8Array): Uint8Array {
    const output = new Uint8Array(4 + data.length);
    writeUint16LE(output, 0, id);
    writeUint16LE(output, 2, data.length);
    output.set(data, 4);
    return output;
}
/** WinZip AES 扩展字段（0x9901）的解析结果：版本、强度与实际压缩方法。 */
interface AesExtraInfo {
    /** AES 扩展版本号：1 为 AE-1，2 为 AE-2。 */
    version: 1 | 2;
    /** AES 扩展中的密钥强度编号（1/2/3）。 */
    strength: 1 | 2 | 3;
    /** AES 扩展记录的实际压缩方法（0 或 8）。 */
    compressionMethod: number;
}
/**
 * 解析 0x9901 AES 扩展字段负载，长度或版本非法时返回 null。
 * @param data 待处理或写入的原始字节数据。
 * @returns 版本、加密强度和实际压缩方法；字段无效时为 null。
 */
function parseAesExtra(data: Uint8Array): AesExtraInfo | null {
    if (data.length < 7)
        return null;
    const version = readUint16LE(data, 0);
    if (version !== 1 && version !== 2)
        return null;
    if (data[2] !== 0x41 || data[3] !== 0x45)
        return null;
    const strength = data[4];
    if (strength !== 1 && strength !== 2 && strength !== 3)
        return null;
    const compressionMethod = readUint16LE(data, 5);
    return {
        /** WinZip AES 规范版本编号。 */
        version,
        /** WinZip AES 密钥强度编号。 */
        strength,
        /** 条目数据实际采用的压缩方法编号。 */
        compressionMethod
    };
}
/**
 * 按版本、AES 强度和实际压缩方法构建 0x9901 扩展字段。
 * @param version AES 扩展记录的版本号：1 为 AE-1，2 为 AE-2。
 * @param strength AES 强度编号：1/2/3 分别表示 128/192/256 位。
 * @param compressionMethod AES 扩展中记录的实际压缩方法（0 或 8）。
 * @returns 含字段头的 WinZip AES 扩展字段。
 */
function buildAesExtra(version: 1 | 2, strength: 1 | 2 | 3, compressionMethod: number): Uint8Array {
    const data = new Uint8Array(7);
    writeUint16LE(data, 0, version);
    data[2] = 0x41;
    data[3] = 0x45;
    data[4] = strength;
    writeUint16LE(data, 5, compressionMethod);
    return buildExtraField(EXTRA_AES, data);
}
/** ZIP64 中央目录字段解析结果：还原后的 64 位大小、偏移、起始卷号及是否使用标志。 */
interface ResolvedZip64Central {
    /** 解析后的未压缩大小。 */
    uncompressedSize: number;
    /** 解析后的压缩大小。 */
    compressedSize: number;
    /** 解析后的本地文件头偏移。 */
    localHeaderOffset: number;
    /** 解析后的起始卷号。 */
    diskStart: number;
    /** 是否实际使用了 ZIP64 扩展字段。 */
    used: boolean;
}
/**
 * 用 ZIP64 扩展字段替换中央目录中的 0xFFFFFFFF 占位值并返回完整尺寸/偏移信息。
 * @param zip64Data ZIP64 扩展字段的负载；不存在时为 undefined。
 * @param uncompressedField 中央目录头中 32 位未压缩大小字段的原始值。
 * @param compressedField 中央目录头中 32 位压缩大小字段的原始值。
 * @param offsetField 中央目录头中本地文件头偏移字段的原始值。
 * @param diskField 中央目录头中起始磁盘号字段的原始值。
 * @returns 恢复后的条目大小、本地头偏移、起始卷号和 ZIP64 使用标志。
 */
function resolveZip64Central(zip64Data: Uint8Array | undefined, uncompressedField: number, compressedField: number, offsetField: number, diskField: number): ResolvedZip64Central {
    const needUncompressed = uncompressedField === UINT32_MAX;
    const needCompressed = compressedField === UINT32_MAX;
    const needOffset = offsetField === UINT32_MAX;
    const needDisk = diskField === UINT16_MAX;
    const used = needUncompressed || needCompressed || needOffset || needDisk;
    if (!used) {
        return {
            /** 解析后的未压缩大小。 */
            uncompressedSize: uncompressedField,
            /** 解析后的压缩大小。 */
            compressedSize: compressedField,
            /** 解析后的本地文件头偏移。 */
            localHeaderOffset: offsetField,
            /** 解析后的起始卷号。 */
            diskStart: diskField,
            /** 是否实际使用了 ZIP64 扩展字段。 */
            used: false
        };
    }
    if (!zip64Data)
        throw new Error("ZIP64 条目缺少 0x0001 ZIP64 extra 字段。");
    let position = 0;
    /**
     * 从 ZIP64 扩展字段当前位置读取一个 64 位小端值并推进游标。
     * @returns 当前游标处的无符号 64 位字段值。
     */
    const take64 = (): number => {
        if (position + 8 > zip64Data.length)
            throw new Error("ZIP64 extra 字段数据不完整。");
        const value = readUint64LE(zip64Data, position);
        position += 8;
        return value;
    };
    const uncompressedSize = needUncompressed ? take64() : uncompressedField;
    const compressedSize = needCompressed ? take64() : compressedField;
    const localHeaderOffset = needOffset ? take64() : offsetField;
    let diskStart = diskField;
    if (needDisk) {
        if (position + 4 > zip64Data.length)
            throw new Error("ZIP64 extra 字段缺少起始磁盘号。");
        diskStart = readUint32LE(zip64Data, position);
        position += 4;
    }
    return {
        /** 解析后的未压缩大小。 */
        uncompressedSize,
        /** 解析后的压缩大小。 */
        compressedSize,
        /** 解析后的本地文件头偏移。 */
        localHeaderOffset,
        /** 解析后的起始卷号。 */
        diskStart,
        /** 是否实际使用了 ZIP64 扩展字段。 */
        used: true
    };
}
/** 解析 ZIP 结束记录得到的磁盘编号、中央目录位置/大小/数量及 ZIP64 标志。 */
interface ParsedZipEnd {
    /** EOCD 记录在数据中的字节偏移。 */
    eocdOffset: number;
    /** EOCD 中记录的本卷编号。 */
    diskNumber: number;
    /** 中央目录起始卷号。 */
    centralDirectoryDisk: number;
    /** EOCD 中记录的本卷条目数。 */
    entriesOnDisk: number;
    /** 归档条目总数。 */
    totalEntries: number;
    /** 中央目录的字节长度。 */
    centralDirectorySize: number;
    /** 中央目录在起始卷内的字节偏移。 */
    centralDirectoryOffset: number;
    /** 归档是否使用 ZIP64 结束记录。 */
    zip64: boolean;
    /** ZIP64 EOCD v2 中记录的中央目录加密信息；未加密或仅 v1 记录时为 undefined。 */
    encryptedDirectory?: ZipCentralDirectoryEncryptionInfo;
}
/**
 * 从可读流读取全部剩余字节，必要时按块循环直至 EOF。
 * @param stream 目标基础流。
 * @returns 从流中取得的完整字节序列。
 */
function readAllBytes(stream: Stream): Uint8Array {
    if (stream.canSeek) {
        const length = stream.length;
        if (!Number.isFinite(length) || length < 0)
            throw new Error("无法确定 ZIP 基础流长度。");
        stream.seek(0, SeekOrigin.begin);
        const output = new Uint8Array(length);
        let offset = 0;
        while (offset < length) {
            const n = stream.read(output, offset, length - offset);
            if (n <= 0)
                break;
            offset += n;
        }
        return offset === length ? output : output.slice(0, offset);
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    const buffer = new Uint8Array(16384);
    while (true) {
        const n = stream.read(buffer, 0, buffer.length);
        if (n <= 0)
            break;
        const chunk = buffer.slice(0, n);
        chunks.push(chunk);
        total += n;
    }
    return concatChunks(chunks, total);
}
/**
 * 在末尾数据中从后向前查找 EOCD 签名并校验其注释长度与数据末尾一致。
 * @param data 待处理或写入的原始字节数据。
 * @returns 有效的中央目录结束记录在输入中的起始偏移。
 */
function findEocdOffset(data: Uint8Array): number {
    if (data.length < 22)
        throw new Error("无效的 ZIP 数据：文件过短。");
    const minOffset = Math.max(0, data.length - 22 - UINT16_MAX);
    for (let i = data.length - 22; i >= minOffset; i--) {
        if (readUint32LE(data, i) !== SIG_END_OF_CENTRAL_DIRECTORY)
            continue;
        const commentLength = readUint16LE(data, i + 20);
        if (i + 22 + commentLength === data.length)
            return i;
    }
    throw new Error("无效的 ZIP 数据：找不到中央目录结束记录（EOCD）。");
}
/**
 * 解析 EOCD 以及可选的 ZIP64 定位器/EOCD64，合并得到完整归档结束记录信息。
 * @param data 待处理或写入的原始字节数据。
 * @param volumeOffsets 各输入卷在逻辑拼接数据中的全局起始偏移。
 * @returns 归档尾部声明的卷信息、目录位置、条目计数和注释等元数据。
 */
function parseZipEndRecords(data: Uint8Array, volumeOffsets: number[]): ParsedZipEnd {
    const eocdOffset = findEocdOffset(data);
    const classicDisk = readUint16LE(data, eocdOffset + 4);
    const classicCentralDisk = readUint16LE(data, eocdOffset + 6);
    const classicEntriesOnDisk = readUint16LE(data, eocdOffset + 8);
    const classicTotalEntries = readUint16LE(data, eocdOffset + 10);
    const classicCentralSize = readUint32LE(data, eocdOffset + 12);
    const classicCentralOffset = readUint32LE(data, eocdOffset + 16);
    let zip64 = false;
    let encryptedDirectory: ZipCentralDirectoryEncryptionInfo | undefined;
    let diskNumber = classicDisk;
    let centralDirectoryDisk = classicCentralDisk;
    let entriesOnDisk = classicEntriesOnDisk;
    let totalEntries = classicTotalEntries;
    let centralDirectorySize = classicCentralSize;
    let centralDirectoryOffset = classicCentralOffset;
    const locatorOffset = eocdOffset - 20;
    if (locatorOffset >= 0 && readUint32LE(data, locatorOffset) === SIG_ZIP64_LOCATOR) {
        const locatorDisk = readUint32LE(data, locatorOffset + 4);
        const locatorEocdOffset = readUint64LE(data, locatorOffset + 8);
        const totalDisks = readUint32LE(data, locatorOffset + 16);
        if (locatorDisk >= volumeOffsets.length) {
            throw new Error("无效的 ZIP64 EOCD 定位器：磁盘号超出范围。");
        }
        if (totalDisks !== 0 && totalDisks !== volumeOffsets.length) {
            throw new Error(`ZIP 分卷数量不匹配：定位器声明 ${totalDisks} 卷，实际提供 ${volumeOffsets.length} 卷。`);
        }
        const zip64Offset = volumeOffsets[locatorDisk] + locatorEocdOffset;
        if (zip64Offset + 56 > data.length || readUint32LE(data, zip64Offset) !== SIG_ZIP64_EOCD) {
            throw new Error("无效的 ZIP64 结束记录（EOCD64）。");
        }
        const recordSize = readUint64LE(data, zip64Offset + 4);
        if (recordSize < 44 || !Number.isSafeInteger(zip64Offset + 12 + recordSize) || zip64Offset + 12 + recordSize > data.length) {
            throw new Error("无效的 ZIP64 EOCD 记录长度。");
        }
        // 使用核心解析器同时支持 v1 与 v2（recordSize >= 72 或 versionNeeded >= 62 时解析中央目录加密字段）。
        const parsedZip64 = parseZip64EndV2(data.subarray(zip64Offset, zip64Offset + 12 + recordSize), 0);
        diskNumber = parsedZip64.diskNumber;
        centralDirectoryDisk = parsedZip64.centralDirectoryDisk;
        entriesOnDisk = parsedZip64.entriesOnDisk;
        totalEntries = parsedZip64.totalEntries;
        centralDirectorySize = parsedZip64.centralDirectorySize;
        centralDirectoryOffset = parsedZip64.centralDirectoryOffset;
        encryptedDirectory = parsedZip64.encryptedDirectory;
        zip64 = true;
    }
    else if (classicDisk === UINT16_MAX ||
        classicCentralDisk === UINT16_MAX ||
        classicEntriesOnDisk === UINT16_MAX ||
        classicTotalEntries === UINT16_MAX ||
        classicCentralSize === UINT32_MAX ||
        classicCentralOffset === UINT32_MAX) {
        throw new Error("ZIP64 结束记录定位器（EOCD Locator）缺失。");
    }
    if (diskNumber >= volumeOffsets.length)
        throw new Error("无效的 ZIP：结束记录所在磁盘号超出范围。");
    if (centralDirectoryDisk >= volumeOffsets.length)
        throw new Error("无效的 ZIP：中央目录起始磁盘号超出范围。");
    if (entriesOnDisk > totalEntries)
        throw new Error("无效的 ZIP：本磁盘条目数大于总条目数。");
    if (volumeOffsets.length === 1 && encryptedDirectory === undefined && entriesOnDisk !== totalEntries) {
        throw new Error("无效的 ZIP：单卷归档的本磁盘条目数与总条目数不一致。");
    }
    const result: ParsedZipEnd = {
        /** EOCD 记录在数据中的字节偏移。 */
        eocdOffset,
        /** EOCD 中记录的本卷编号。 */
        diskNumber,
        /** 中央目录起始卷号。 */
        centralDirectoryDisk,
        /** EOCD 中记录的本卷条目数。 */
        entriesOnDisk,
        /** 归档条目总数。 */
        totalEntries,
        /** 中央目录的字节长度。 */
        centralDirectorySize,
        /** 中央目录在起始卷内的字节偏移。 */
        centralDirectoryOffset,
        /** 归档是否使用 ZIP64 结束记录。 */
        zip64
    };
    if (encryptedDirectory !== undefined)
        result.encryptedDirectory = encryptedDirectory;
    return result;
}
/**
 * 解析归档构造参数中的 leaveOpen 与选项对象，并合并第四参数选项。
 * @param leaveOpenOrOptions 第三参数：leaveOpen 布尔值，或条目/流/归档的选项对象。
 * @param maybeOptions 可选的第四参数（选项对象），与第三参数的选项合并。
 * @returns 保留基础流的标志和合并后的归档配置。
 */
function resolveArchiveArgs(leaveOpenOrOptions: boolean | ZipArchiveOptions | undefined, maybeOptions: ZipArchiveOptions | undefined): {
    /** 选项对象中解析出的 leaveOpen 布尔值。 */
    leaveOpen: boolean;  
    /** 合并得到的归档选项对象（已剥离 leaveOpen 字段）。 */
    options: ZipArchiveOptions;
} {
    if (typeof leaveOpenOrOptions === "object" && leaveOpenOrOptions !== null) {
        const { leaveOpen, ...rest } = leaveOpenOrOptions;
        return {
            /** 选项对象中解析出的 leaveOpen 布尔值。 */
            leaveOpen: typeof leaveOpen === "boolean" ? leaveOpen : false,
            /** 合并得到的归档选项对象（已剥离 leaveOpen 字段）。 */
            options: {
                /** 复制剔除独立参数后的其余设置。 */
                ...rest,
                /** 合并显式传入的附加设置，同名字段以后者为准。 */
                ...(maybeOptions ?? {})
            }
        };
    }
    return {
        /** 选项对象中解析出的 leaveOpen 布尔值。 */
        leaveOpen: !!leaveOpenOrOptions,
        /** 合并得到的归档选项对象（已剥离 leaveOpen 字段）。 */
        options: {
            /** 合并显式传入的附加设置，同名字段以后者为准。 */
            ...(maybeOptions ?? {})
        }
    };
}
/**
 * 解析归档级默认密码、salt、加密方式、证书接收者与解密私钥，并相互补充默认值。
 * @param options 归档级密码、加密方式、AES 版本、salt、接收者与私钥默认值。
 * @returns 可供各条目继承的归档级加密配置。
 */
function resolveArchiveEncryptionOptions(options: ZipArchiveOptions): {
    /** 归档级默认加密配置。 */
    encryption: ResolvedEncryption;  
    /** 归档级默认密码字节；未设置时为 null。 */
    passwordBytes: Uint8Array | null;  
    /** 归档级默认 AES salt；未设置时为 null。 */
    saltBytes: Uint8Array | null;
    /** 归档级默认 SES 证书接收者列表；未设置或为空时为 null。 */
    recipients: StrongCertificateRecipient[] | null;
    /** 归档级默认 RSA 私钥；未设置时为 null。 */
    privateKey: ZipPrivateKey | null;
} {
    const aesVersion = options.aeVersion ?? options.aesVersion;
    const encInput = options.encryption ?? options.encrypt;
    const passwordBytes = normalizePassword(options.password);
    const recipientInput = options.recipients ?? options.certificateRecipients;
    const parsedRecipients = recipientInput !== undefined ? normalizeSesRecipients(recipientInput) : null;
    const recipients = parsedRecipients && parsedRecipients.length > 0 ? parsedRecipients : null;
    const privateKey = normalizePrivateKey(options.privateKey ?? options.decryptionKey);
    let encryption: ResolvedEncryption;
    if (encInput !== undefined) {
        encryption = normalizeEncryption(encInput, aesVersion);
        if (recipients !== null && !strongBits(encryption.mode)) {
            throw new Error("非强加密方式（strong128/strong192/strong256）不能指定证书接收者 recipients/certificateRecipients。");
        }
    }
    else if (recipients !== null) {
        encryption = normalizeEncryption("strong256", aesVersion);
    }
    else if (passwordBytes !== null) {
        encryption = normalizeEncryption("zipcrypto", aesVersion);
    }
    else {
        encryption = {
            /** 解析后的加密方式名称。 */
            mode: "none",
            /** AES 密钥强度编号：0 非 AES，1/2/3 对应 128/192/256 位。 */
            strength: 0,
            /** WinZip AES 版本：0 非 AES，1 为 AE-1，2 为 AE-2。 */
            aesVersion: 0
        };
    }
    if (strongBits(encryption.mode) !== null && passwordBytes === null && recipients === null) {
        throw new Error("ZIP 强加密需要提供 password 或至少一个证书接收者。");
    }
    const saltBytes = options.salt ? options.salt.slice() : null;
    return {
        /** 归档级默认加密配置。 */
        encryption,
        /** 归档级默认密码字节；未设置时为 null。 */
        passwordBytes,
        /** 归档级默认 AES salt；未设置时为 null。 */
        saltBytes,
        /** 归档级默认 SES 证书接收者列表；未设置或为空时为 null。 */
        recipients,
        /** 归档级默认 RSA 私钥；未设置时为 null。 */
        privateKey
    };
}
/**
 * 解析并校验新建条目的压缩级别、方法、时间、注释、加密、salt、已知大小和 ZIP64 选项。
 * @param isDirectory 是否按目录条目处理（分配目录权限位并采用 Store）。
 * @param compressionLevelOrOptions 压缩级别快捷参数，或条目选项对象。
 * @param maybeOptions 可选的第四参数（选项对象），与第三参数的选项合并。
 * @param defaultEncryption 归档级默认加密配置，用于未显式指定加密方式的条目。
 * @param defaultPassword 归档级默认密码字节；未设置时为 null。
 * @param defaultSalt 归档级默认固定 AES salt；未设置时为 null。
 * @param defaultRecipients 归档级默认 SES 证书接收者列表；未设置时为 null。
 * @param defaultPrivateKey 归档级默认证书解密私钥；未设置时为 null。
 * @returns 创建条目所需的压缩参数、元数据、加密配置和预期长度等信息。
 */
function resolveCreateOptions(isDirectory: boolean, compressionLevelOrOptions: CompressionLevelInput | ZipEntryOptions | undefined, maybeOptions: ZipEntryOptions | undefined, defaultEncryption: ResolvedEncryption, defaultPassword: Uint8Array | null, defaultSalt: Uint8Array | null, defaultRecipients: readonly StrongCertificateRecipient[] | null, defaultPrivateKey: ZipPrivateKey | null): {
    /** 解析后的条目压缩级别。 */
    level: CompressionLevel;
    /** 解析后的条目压缩方法：0 为 Store，8 为 Deflate。 */
    method: ZipCompressionMethod;
    /** 解析后的条目修改时间。 */
    lastWriteTime: Date;
    /** 解析后的条目注释 UTF-8 字节。 */
    commentBytes: Uint8Array;
    /** 解析后的条目加密配置。 */
    encryption: ResolvedEncryption;
    /** 解析后的条目密码字节；未设置时为 null。 */
    passwordBytes: Uint8Array | null;
    /** 解析后的条目固定 AES salt；未设置时为 null。 */
    saltBytes: Uint8Array | null;
    /** 解析后的条目 SES 证书接收者列表；非证书模式或未提供时为 null。 */
    strongRecipients: StrongCertificateRecipient[] | null;
    /** 解析后的条目证书解密私钥；未提供时为 null。 */
    strongPrivateKey: ZipPrivateKey | null;
    /** 该条目是否启用 SES 证书接收者模式（仅证书或组合模式）。 */
    strongCertificate: boolean;
    /** 该条目的 SES 强加密是否允许密码解密（纯密码或组合模式）。 */
    strongPassword: boolean;
    /** 调用方声明的未压缩大小；未声明时为 null。 */
    expectedUncompressedSize: number | null;
    /** 条目级 ZIP64 强制开关。 */
    entryForceZip64: boolean;
} {
    let levelInput: CompressionLevelInput | undefined;
    let options: ZipEntryOptions;
    if (compressionLevelOrOptions !== undefined &&
        typeof compressionLevelOrOptions === "object" &&
        compressionLevelOrOptions !== null &&
        !(compressionLevelOrOptions instanceof CompressionLevel)) {
        options = {
            /** 读取条目级选项中的压缩及加密配置。 */
            ...(compressionLevelOrOptions as ZipEntryOptions),
            /** 合并显式传入的附加设置，同名字段以后者为准。 */
            ...(maybeOptions ?? {})
        };
        levelInput = options.compressionLevel ?? options.level;
    }
    else {
        levelInput = compressionLevelOrOptions as CompressionLevelInput | undefined;
        options = {
            /** 合并显式传入的附加设置，同名字段以后者为准。 */
            ...(maybeOptions ?? {})
        };
        if (options.compressionLevel !== undefined)
            levelInput = options.compressionLevel;
        else if (options.level !== undefined)
            levelInput = options.level;
    }
    const level = normalizeCompressionLevel(levelInput);
    let method: ZipCompressionMethod = isDirectory || level === CompressionLevel.none ? METHOD_STORE : METHOD_DEFLATE;
    if (options.compressionMethod !== undefined) {
        method = normalizeCompressionMethod(options.compressionMethod);
    }
    const lastWriteTime = options.lastWriteTime ?? new Date();
    if (!(lastWriteTime instanceof Date) || !Number.isFinite(lastWriteTime.getTime())) {
        throw new TypeError("“lastWriteTime”必须是有效的 Date。");
    }
    const commentBytes = utf8Encode(options.comment ?? "");
    if (commentBytes.length > UINT16_MAX)
        throw new RangeError("ZIP 条目注释（UTF-8）不能超过 65535 字节。");
    const explicitAesVersion = options.aeVersion ?? options.aesVersion;
    const encInput = options.encryption ?? options.encrypt;
    const recipientInput = options.recipients ?? options.certificateRecipients;
    let strongRecipients: StrongCertificateRecipient[] | null;
    if (recipientInput !== undefined)
        strongRecipients = normalizeSesRecipients(recipientInput);
    else
        strongRecipients = cloneStrongRecipients(defaultRecipients);
    const hasRecipients = strongRecipients !== null && strongRecipients.length > 0;
    let encryption: ResolvedEncryption;
    if (encInput !== undefined) {
        encryption = normalizeEncryption(encInput, explicitAesVersion);
        if (hasRecipients && !strongBits(encryption.mode)) {
            throw new Error("非强加密方式（strong128/strong192/strong256）不能指定证书接收者 recipients/certificateRecipients。");
        }
    }
    else if (hasRecipients) {
        // 条目提供接收者但未指定 encryption 时默认 strong256；若归档默认加密已是 strong 位宽则沿用归档位宽。
        encryption = strongBits(defaultEncryption.mode) !== null
            ? (explicitAesVersion !== undefined ? normalizeEncryption(defaultEncryption.mode, explicitAesVersion) : {
                /** 复制归档默认的加密配置。 */
                ...defaultEncryption
            })
            : normalizeEncryption("strong256", explicitAesVersion);
    }
    else if (defaultEncryption.mode !== "none") {
        encryption = explicitAesVersion !== undefined
            ? normalizeEncryption(defaultEncryption.mode, explicitAesVersion)
            : {
                /** 复制归档默认的加密配置。 */
                ...defaultEncryption
            };
    }
    else if (options.password !== undefined) {
        encryption = normalizeEncryption("zipcrypto", explicitAesVersion);
    }
    else {
        encryption = {
            /** 解析后的加密方式名称。 */
            mode: "none",
            /** AES 密钥强度编号：0 非 AES，1/2/3 对应 128/192/256 位。 */
            strength: 0,
            /** WinZip AES 版本：0 非 AES，1 为 AE-1，2 为 AE-2。 */
            aesVersion: 0
        };
    }
    if (encryption.mode !== "none" && explicitAesVersion !== undefined) {
        if (explicitAesVersion !== 1 && explicitAesVersion !== 2) {
            throw new RangeError("“aesVersion”/“aeVersion”必须是 1 或 2。");
        }
        if (isAesEncryption(encryption.mode))
            encryption = {
                /** 复制已解析的加密选项。 */
                ...encryption,
                /** WinZip AES 版本：0 非 AES，1 为 AE-1，2 为 AE-2。 */
                aesVersion: explicitAesVersion
            };
    }
    const passwordBytes = options.password !== undefined ? normalizePassword(options.password) : (defaultPassword ? defaultPassword.slice() : null);
    const strong = strongBits(encryption.mode) !== null;
    if (strong) {
        if (passwordBytes === null && !hasRecipients) {
            throw new Error("ZIP 强加密条目需要提供 password 或至少一个证书接收者。");
        }
    }
    else if (encryption.mode !== "none" && passwordBytes === null) {
        throw new Error("加密 ZIP 条目需要提供 password。");
    }
    if (!hasRecipients) {
        strongRecipients = null;
    }
    const strongPrivateKey = normalizePrivateKey(options.privateKey ?? options.decryptionKey) ?? normalizePrivateKey(defaultPrivateKey);
    const strongCertificate = strong && hasRecipients;
    const strongPassword = strong && passwordBytes !== null;
    let saltBytes: Uint8Array | null = null;
    if (isAesEncryption(encryption.mode)) {
        const saltInput = options.salt ?? defaultSalt;
        if (saltInput) {
            const keyLength = keyLengthForStrength(encryption.strength);
            const saltLength = saltLengthForStrength(encryption.strength);
            if (saltInput.length !== saltLength) {
                throw new RangeError(`AES-${keyLength * 8} 的 salt 长度必须是 ${saltLength} 字节。`);
            }
            saltBytes = saltInput.slice();
        }
    }
    const sizeInput = options.uncompressedSize ?? options.size;
    let expectedUncompressedSize: number | null = null;
    if (sizeInput !== undefined) {
        if (typeof sizeInput !== "number" || !Number.isSafeInteger(sizeInput) || sizeInput < 0) {
            throw new RangeError("“size”/“uncompressedSize”必须是非负安全整数。");
        }
        expectedUncompressedSize = sizeInput;
    }
    return {
        /** 解析后的条目压缩级别。 */
        level,
        /** 解析后的条目压缩方法：0 为 Store，8 为 Deflate。 */
        method,
        /** 解析后的条目修改时间。 */
        lastWriteTime,
        /** 解析后的条目注释 UTF-8 字节。 */
        commentBytes,
        /** 解析后的条目加密配置。 */
        encryption,
        /** 解析后的条目密码字节；未设置时为 null。 */
        passwordBytes,
        /** 解析后的条目固定 AES salt；未设置时为 null。 */
        saltBytes,
        /** 解析后的条目 SES 证书接收者列表；非证书模式或未提供时为 null。 */
        strongRecipients,
        /** 解析后的条目证书解密私钥；未提供时为 null。 */
        strongPrivateKey,
        /** 该条目是否启用 SES 证书接收者模式（仅证书或组合模式）。 */
        strongCertificate,
        /** 该条目的 SES 强加密是否允许密码解密（纯密码或组合模式）。 */
        strongPassword,
        /** 调用方声明的未压缩大小；未声明时为 null。 */
        expectedUncompressedSize,
        /** 条目级 ZIP64 强制开关。 */
        entryForceZip64: options.zip64 === true
    };
}
/** ZIP 条目写入流（只写），关闭时把全部数据提交给所属条目。 */
class EntryWriteStream extends Stream {
    /** 该流或写入器关联的内部条目记录。 */
    #record: EntryRecord;
    /**
     * 流关闭并把全部内容提交给所属条目时调用的回调。
     * @param data 提交给归档的完整未压缩内容。
     */
    #onCommit: (data: Uint8Array) => void;
    /** 已收集或已入队的字节块列表。 */
    #chunks: Uint8Array[] = [];
    /** 写入流中已累计的字节数。 */
    #total = 0;
    /** 流或归档是否已经关闭并释放资源。 */
    #closed = false;
    /**
     * 创建只写条目流，绑定内部记录与关闭时提交未压缩数据的回调。
     * @param record 归档内部维护的条目可变记录。
     * @param onCommit 流关闭时提交全部未压缩数据的回调。
     */
    public constructor(record: EntryRecord, onCommit:
        /**
         * 将写入内容提交给所属条目。
         * @param data 本次写入的全部未压缩字节。
         */
        (data: Uint8Array) => void
    ) {
        super();
        this.#record = record;
        this.#onCommit = onCommit;
    }
    /**
     * 该流为只写模式，不可读取。
     * @returns 始终为 false。
     */
    public override get canRead(): boolean { return false; }
    /**
     * 未提交完成的条目写入流不支持定位。
     * @returns 始终为 false。
     */
    public override get canSeek(): boolean { return false; }
    /**
     * 条目写入流在关闭前可继续写入。
     * @returns 流尚未关闭时为 true。
     */
    public override get canWrite(): boolean { return !this.#closed; }
    /**
     * 返回通过该流累计写入的未压缩字节数。
     * @returns 已写入的未压缩字节数。
     */
    public override get length(): number { return this.#total; }
    /**
     * 返回与 length 等价的当前未压缩写入位置。
     * @returns 已写入的未压缩字节数。
     */
    public override get position(): number { return this.#total; }
    /**
     * 只写条目流不支持设置位置。
     * @param _value 未使用的新值占位参数；该流不支持修改位置或长度。
     */
    public override set position(_value: number) { throw new EvalError("ZIP 条目写入流不支持设置位置。"); }
    /**
     * 只写条目流不支持读取，总是抛出 EvalError。
     * @param _buffer 未使用的目标缓冲区占位参数；该流不支持读取。
     * @param _offset 未使用的偏移量占位参数；该流不支持查找。
     * @param _count 未使用的读取字节数占位参数；该流不支持读取。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    public override read(_buffer: Uint8Array, _offset: number, _count: number): number {
        throw new EvalError("当前 ZIP 条目流为只写流，不支持读取。");
    }
    /**
     * 把写入字节复制保存到内存块列表，供关闭时一次性提交。
     * @param buffer 接收读取结果或提供待写入数据的字节数组。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
     */
    public override write(buffer: Uint8Array, offset: number, count: number): void {
        if (!(buffer instanceof Uint8Array))
            throw new TypeError("“buffer”必须是 Uint8Array。");
        if (!Number.isInteger(offset) || !Number.isInteger(count) || offset < 0 || count < 0 || offset + count > buffer.length) {
            throw new RangeError("“offset”和“count”超出范围。");
        }
        if (this.#closed)
            throw new Error("ZIP 条目写入流已关闭。");
        if (count === 0)
            return;
        this.#chunks.push(buffer.slice(offset, offset + count));
        this.#total += count;
    }
    /** 写入暂存于内存中，关闭或提交条目时统一处理，此处无需刷新。 */
    public override flush(): void { }
    /**
     * 只写条目流不支持定位。
     * @param _offset 未使用的偏移量占位参数；该流不支持查找。
     * @param _origin 未使用的定位起点占位参数；该流不支持查找。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    public override seek(_offset: number, _origin: SeekOrigin): number {
        throw new EvalError("ZIP 条目写入流不支持查找。");
    }
    /**
     * 只写条目流不支持修改长度。
     * @param _value 未使用的新值占位参数；该流不支持修改位置或长度。
     */
    public override setLength(_value: number): void {
        throw new EvalError("ZIP 条目写入流不支持设置长度。");
    }
    /** 把全部已写字节提交给条目；若已关闭则不重复提交。 */
    public finalize(): void {
        this[Symbol.dispose]();
    }
    /** 放弃尚未提交的条目写入，清空缓存、重置计数并解除条目活动写入器引用。 */
    public cancel(): void {
        this.#closed = true;
        this.#chunks = [];
        this.#total = 0;
        this.#record.activeWriter = null;
        this.#onCommit = inactiveEntry;
    }
    /** 关闭并提交条目写入流；重复释放安全。 */
    public override [Symbol.dispose](): void {
        if (this.#closed)
            return;
        this.#closed = true;
        try { this.#onCommit(concatChunks(this.#chunks, this.#total)); }
        finally { this.cancel(); }
    }
}
/** Update 模式下已有条目的可读写流，关闭时把修改后的解压数据提交给条目。 */
class EntryUpdateStream extends Stream {
    /** 该流或写入器关联的内部条目记录。 */
    #record: EntryRecord;
    /** 承载条目修改内容的内存可读写流。 */
    #inner: MemoryStream;
    /**
     * 流关闭并把全部内容提交给所属条目时调用的回调。
     * @param data 更新后的完整未压缩内容。
     */
    #onCommit: (data: Uint8Array) => void;
    /** 流或归档是否已经关闭并释放资源。 */
    #closed = false;
    /**
     * 创建 Update 模式的可读写条目流，以已有解压数据初始化内存缓冲区。
     * @param record 归档内部维护的条目可变记录。
     * @param initial 条目已有的未压缩数据，用作可修改内存流的初始内容。
     * @param onCommit 流关闭时提交全部未压缩数据的回调。
     */
    public constructor(record: EntryRecord, initial: Uint8Array, onCommit:
        /**
         * 在更新完成时提交编辑后的内容。
         * @param data 内存流中最终的未压缩字节。
         */
        (data: Uint8Array) => void
    ) {
        super();
        this.#record = record;
        this.#onCommit = onCommit;
        this.#inner = new MemoryStream(Math.max(256, initial.length));
        if (initial.length > 0) {
            const normalized = initial.byteOffset === 0 && initial.buffer.byteLength === initial.byteLength ? initial : initial.slice();
            this.#inner.write(normalized, 0, normalized.length);
        }
        this.#inner.position = 0;
    }
    /**
     * 未关闭的 Update 条目流支持读取。
     * @returns 流尚未关闭时为 true。
     */
    public override get canRead(): boolean { return !this.#closed; }
    /**
     * 未关闭的 Update 条目流支持定位。
     * @returns 流尚未关闭时为 true。
     */
    public override get canSeek(): boolean { return !this.#closed; }
    /**
     * 未关闭的 Update 条目流支持写入。
     * @returns 流尚未关闭时为 true。
     */
    public override get canWrite(): boolean { return !this.#closed; }
    /**
     * 返回底层内存流的当前字节长度。
     * @returns 内存中条目数据的当前字节数。
     */
    public override get length(): number { return this.#inner.length; }
    /**
     * 返回底层内存流的当前读写位置。
     * @returns 相对于条目开头的字节偏移。
     */
    public override get position(): number { return this.#inner.position; }
    /**
     * 设置底层内存流的当前读写位置。
     * @param value 新的读写位置（字节偏移）。
     */
    public override set position(value: number) { this.#inner.position = value; }
    /**
     * 从底层内存流读取修改后的条目内容。
     * @param buffer 接收读取结果或提供待写入数据的字节数组。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
     * @returns 本次从内存流读出的字节数。
     */
    public override read(buffer: Uint8Array, offset: number, count: number): number {
        if (this.#closed)
            throw new Error("ZIP 条目更新流已关闭。");
        return this.#inner.read(buffer, offset, count);
    }
    /**
     * 向底层内存流写入修改后的条目内容。
     * @param buffer 接收读取结果或提供待写入数据的字节数组。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
     */
    public override write(buffer: Uint8Array, offset: number, count: number): void {
        if (this.#closed)
            throw new Error("ZIP 条目更新流已关闭。");
        if (buffer.byteOffset !== 0 || buffer.buffer.byteLength !== buffer.byteLength) {
            const copy = buffer.slice(offset, offset + count);
            this.#inner.write(copy, 0, count);
        }
        else {
            this.#inner.write(buffer, offset, count);
        }
    }
    /** 将刷新请求传递给保存修改内容的内存流。 */
    public override flush(): void { this.#inner.flush(); }
    /**
     * 定位到底层内存流的新位置。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param origin 定位起点（SeekOrigin），该流不支持查找时忽略。
     * @returns 定位后相对于条目开头的字节偏移。
     */
    public override seek(offset: number, origin: SeekOrigin): number {
        if (this.#closed)
            throw new Error("ZIP 条目更新流已关闭。");
        return this.#inner.seek(offset, origin);
    }
    /**
     * 修改底层内存流保存的内容长度。
     * @param value 新的内容长度（字节）。
     */
    public override setLength(value: number): void {
        if (this.#closed)
            throw new Error("ZIP 条目更新流已关闭。");
        this.#inner.setLength(value);
    }
    /** 关闭后把修改后的全部内容提交给所属条目。 */
    public finalize(): void {
        this[Symbol.dispose]();
    }
    /** 放弃 Update 模式的修改，关闭内存流并解除条目活动写入器引用，不提交数据。 */
    public cancel(): void {
        if (this.#closed)
            return;
        this.#closed = true;
        this.#inner.close();
        this.#record.activeWriter = null;
        this.#onCommit = inactiveEntry;
    }
    /** 关闭并提交 Update 条目流，重复释放安全。 */
    public override [Symbol.dispose](): void {
        if (this.#closed)
            return;
        this.#closed = true;
        try { this.#onCommit(this.#inner.getBuffer().slice(0, this.#inner.length)); }
        finally {
            this.#onCommit = inactiveEntry;
            this.#record.activeWriter = null;
            this.#inner.close();
        }
    }
}
// ======================== 流式随机访问与条目流 ========================
/** 随机访问源中单个卷的信息：逻辑偏移、长度、流或内存字节二选一。 */
interface SourceVolumeInfo {
    /** 该源卷在逻辑拼接源中的全局起始偏移。 */
    offset: number;
    /** 该源卷的字节长度。 */
    length: number;
    /** 该卷对应的源流；内存卷时为 null。 */
    stream: Stream | null;
    /** 内存卷的字节内容；流式卷为 null。 */
    bytes: Uint8Array | null;
}
/** 多卷数据源的统一随机访问抽象，把逻辑偏移映射到对应卷的流或内存字节。 */
class RandomAccessSource {
    /** 随机访问源包含的各卷信息。 */
    readonly volumes: SourceVolumeInfo[];
    /** 各卷长度求和得到的总字节数。 */
    readonly size: number;
    /**
     * 校验各卷信息、计算总长度与卷边界，创建随机访问源。
     * @param volumes 按卷顺序提供的输入卷或输出目标流。
     */
    public constructor(volumes: SourceVolumeInfo[]) {
        if (volumes.length === 0)
            throw new Error("ZIP 输入卷不能为空。");
        let offset = 0;
        for (const volume of volumes) {
            volume.offset = offset;
            offset += volume.length;
            if (!Number.isSafeInteger(offset))
                throw new RangeError("ZIP 输入总大小超出安全整数范围。");
        }
        this.volumes = volumes;
        this.size = offset;
    }
    /**
     * 从逻辑偏移读取 length 字节，必要时跨卷拼接并检查范围。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param length 待处理数据的长度（字节数，或对应位移操作所需的位数）。
     * @returns 按逻辑卷顺序读取的指定长度字节。
     */
    public readAt(offset: number, length: number): Uint8Array {
        if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > this.size) {
            throw new Error("ZIP 数据范围超出归档边界。");
        }
        if (length === 0)
            return new Uint8Array(0);
        const output = new Uint8Array(length);
        let outputOffset = 0;
        let absolute = offset;
        let remaining = length;
        let index = 0;
        while (index + 1 < this.volumes.length && absolute >= this.volumes[index + 1].offset)
            index++;
        while (remaining > 0) {
            const volume = this.volumes[index];
            if (!volume)
                throw new Error("ZIP 数据范围超出归档边界。");
            const relative = absolute - volume.offset;
            const take = Math.min(remaining, volume.length - relative);
            if (take <= 0) {
                index++;
                continue;
            }
            if (volume.bytes !== null) {
                output.set(volume.bytes.subarray(relative, relative + take), outputOffset);
            }
            else if (volume.stream !== null) {
                const stream = volume.stream;
                stream.seek(relative, SeekOrigin.begin);
                let got = 0;
                while (got < take) {
                    const n = stream.read(output, outputOffset + got, take - got);
                    if (n <= 0)
                        throw new Error("ZIP 源流被截断。");
                    got += n;
                }
            }
            else {
                throw new Error("无效的 ZIP 输入卷。");
            }
            outputOffset += take;
            absolute += take;
            remaining -= take;
            index++;
        }
        return output;
    }
    /**
     * 按固定块大小回调读取指定范围，避免为大型负载分配连续缓冲区。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param length 待处理数据的长度（字节数，或对应位移操作所需的位数）。
     * @param onChunk 每读到一个非空数据块时调用的回调。
     * @param chunkSize 回调每次最多读取的块大小。
     */
    public copyRange(offset: number, length: number, onChunk:
        /**
         * 接收从源卷读取的连续字节块。
         * @param chunk 当前读取的原始数据片段。
         */
        (chunk: Uint8Array) => void, chunkSize: number = 65536): void {
        if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || offset + length > this.size) {
            throw new Error("ZIP 数据范围超出归档边界。");
        }
        if (length === 0)
            return;
        let position = 0;
        while (position < length) {
            const take = Math.min(chunkSize, length - position);
            onChunk(this.readAt(offset + position, take));
            position += take;
        }
    }
}
/**
 * 从随机访问源尾部向前解析 EOCD 与可选 ZIP64 记录，不依赖连续整档缓冲。
 * @param source 输入流、字节数据或已归一化的随机访问源。
 * @returns 由源尾部解析出的目录位置、条目计数、卷信息和注释等元数据。
 */
function parseZipEndFromSource(source: RandomAccessSource): ParsedZipEnd {
    if (source.size < 22)
        throw new Error("无效的 ZIP 数据：文件过短。");
    let tailStart = source.size - 22;
    let tailLength = 22;
    let tail = source.readAt(tailStart, 22);
    let eocdInTail = readUint32LE(tail, 0) === SIG_END_OF_CENTRAL_DIRECTORY && readUint16LE(tail, 20) === 0 ? 0 : -1;
    if (eocdInTail < 0) {
        tailLength = Math.min(source.size, 22 + UINT16_MAX);
        tailStart = source.size - tailLength;
        tail = source.readAt(tailStart, tailLength);
        for (let i = tail.length - 22; i >= 0; i--) {
            if (readUint32LE(tail, i) !== SIG_END_OF_CENTRAL_DIRECTORY)
                continue;
            const commentLength = readUint16LE(tail, i + 20);
            if (i + 22 + commentLength === tail.length) {
                eocdInTail = i;
                break;
            }
        }
    }
    if (eocdInTail < 0)
        throw new Error("无效的 ZIP 数据：找不到中央目录结束记录（EOCD）。");
    const eocdOffset = tailStart + eocdInTail;
    const classicDisk = readUint16LE(tail, eocdInTail + 4);
    const classicCentralDisk = readUint16LE(tail, eocdInTail + 6);
    const classicEntriesOnDisk = readUint16LE(tail, eocdInTail + 8);
    const classicTotalEntries = readUint16LE(tail, eocdInTail + 10);
    const classicCentralSize = readUint32LE(tail, eocdInTail + 12);
    const classicCentralOffset = readUint32LE(tail, eocdInTail + 16);
    let zip64 = false;
    let encryptedDirectory: ZipCentralDirectoryEncryptionInfo | undefined;
    let diskNumber = classicDisk;
    let centralDirectoryDisk = classicCentralDisk;
    let entriesOnDisk = classicEntriesOnDisk;
    let totalEntries = classicTotalEntries;
    let centralDirectorySize = classicCentralSize;
    let centralDirectoryOffset = classicCentralOffset;
    if (eocdOffset >= 20) {
        const locator = source.readAt(eocdOffset - 20, 20);
        if (readUint32LE(locator, 0) === SIG_ZIP64_LOCATOR) {
            const locatorDisk = readUint32LE(locator, 4);
            const locatorEocdOffset = readUint64LE(locator, 8);
            const totalDisks = readUint32LE(locator, 16);
            if (locatorDisk >= source.volumes.length)
                throw new Error("无效的 ZIP64 EOCD 定位器：磁盘号超出范围。");
            if (totalDisks !== 0 && totalDisks !== source.volumes.length) {
                throw new Error(`ZIP 分卷数量不匹配：定位器声明 ${totalDisks} 卷，实际提供 ${source.volumes.length} 卷。`);
            }
            const zip64Offset = source.volumes[locatorDisk].offset + locatorEocdOffset;
            if (zip64Offset + 56 > source.size)
                throw new Error("无效的 ZIP64 结束记录（EOCD64）。");
            const header = source.readAt(zip64Offset, 56);
            if (readUint32LE(header, 0) !== SIG_ZIP64_EOCD)
                throw new Error("无效的 ZIP64 结束记录（EOCD64）。");
            const recordSize = readUint64LE(header, 4);
            if (recordSize < 44 || !Number.isSafeInteger(zip64Offset + 12 + recordSize) || zip64Offset + 12 + recordSize > source.size)
                throw new Error("无效的 ZIP64 EOCD 记录长度。");
            // 读取完整记录并交给核心解析器，保留 v2 中央目录加密信息并支持变长 HashData。
            const fullRecord = source.readAt(zip64Offset, 12 + recordSize);
            const parsedZip64 = parseZip64EndV2(fullRecord, 0);
            diskNumber = parsedZip64.diskNumber;
            centralDirectoryDisk = parsedZip64.centralDirectoryDisk;
            entriesOnDisk = parsedZip64.entriesOnDisk;
            totalEntries = parsedZip64.totalEntries;
            centralDirectorySize = parsedZip64.centralDirectorySize;
            centralDirectoryOffset = parsedZip64.centralDirectoryOffset;
            encryptedDirectory = parsedZip64.encryptedDirectory;
            zip64 = true;
        }
    }
    if (!zip64 && (classicDisk === UINT16_MAX ||
        classicCentralDisk === UINT16_MAX ||
        classicEntriesOnDisk === UINT16_MAX ||
        classicTotalEntries === UINT16_MAX ||
        classicCentralSize === UINT32_MAX ||
        classicCentralOffset === UINT32_MAX)) {
        throw new Error("ZIP64 结束记录定位器（EOCD Locator）缺失。");
    }
    if (diskNumber >= source.volumes.length)
        throw new Error("无效的 ZIP：结束记录所在磁盘号超出范围。");
    if (centralDirectoryDisk >= source.volumes.length)
        throw new Error("无效的 ZIP：中央目录起始磁盘号超出范围。");
    if (entriesOnDisk > totalEntries)
        throw new Error("无效的 ZIP：本磁盘条目数大于总条目数。");
    if (source.volumes.length === 1 && encryptedDirectory === undefined && entriesOnDisk !== totalEntries) {
        throw new Error("无效的 ZIP：单卷归档的本磁盘条目数与总条目数不一致。");
    }
    const result: ParsedZipEnd = {
        /** EOCD 记录在数据中的字节偏移。 */
        eocdOffset,
        /** EOCD 中记录的本卷编号。 */
        diskNumber,
        /** 中央目录起始卷号。 */
        centralDirectoryDisk,
        /** EOCD 中记录的本卷条目数。 */
        entriesOnDisk,
        /** 归档条目总数。 */
        totalEntries,
        /** 中央目录的字节长度。 */
        centralDirectorySize,
        /** 中央目录在起始卷内的字节偏移。 */
        centralDirectoryOffset,
        /** 归档是否使用 ZIP64 结束记录。 */
        zip64
    };
    if (encryptedDirectory !== undefined)
        result.encryptedDirectory = encryptedDirectory;
    return result;
}
/** WinZip AES 使用的 AES-CTR 流式变换器，按小端计数递增生成密钥流块。 */
class AesCtrStream {
    /** AES-CTR 使用的轮密钥扩展表。 */
    #schedule: AesKeySchedule;
    /** WinZip AES CTR 的 128 位小端计数值。 */
    #counter = new Uint8Array(16);
    /** AES-CTR 当前生成的密钥流块。 */
    #block: Uint8Array = new Uint8Array(16);
    /** 当前密钥流块中已消费的字节数。 */
    #blockUsed = 16;
    /**
     * 用 AES 密钥创建计数器初始为 1 的 AES-CTR 变换器。
     * @param key AES-CTR 使用的密钥字节。
     */
    public constructor(key: Uint8Array) {
        this.#schedule = createAesKeySchedule(key);
        this.#counter[0] = 1;
    }
    /**
     * 对输入数据执行 AES-CTR 变换并返回同长度新数组。
     * @param data 待处理或写入的原始字节数据。
     * @returns 与输入等长的变换结果副本。
     */
    public transform(data: Uint8Array): Uint8Array {
        const output = new Uint8Array(data.length);
        let inputOffset = 0;
        while (inputOffset < data.length) {
            if (this.#blockUsed >= 16) {
                this.#block = encryptAesBlock(this.#counter, this.#schedule);
                this.#blockUsed = 0;
                let carry = 1;
                for (let i = 0; i < 16 && carry !== 0; i++) {
                    const sum = this.#counter[i] + carry;
                    this.#counter[i] = sum & 0xFF;
                    carry = sum >>> 8;
                }
            }
            const take = Math.min(16 - this.#blockUsed, data.length - inputOffset);
            for (let i = 0; i < take; i++) {
                output[inputOffset + i] = data[inputOffset + i] ^ this.#block[this.#blockUsed + i];
            }
            this.#blockUsed += take;
            inputOffset += take;
        }
        return output;
    }
}
/** 创建源条目解压流所需的全部参数与回调。 */
interface EntryReadStreamOptions {
    /** 条目压缩负载所在的随机访问源。 */
    source: RandomAccessSource;
    /** 条目压缩负载在源中的起始绝对偏移。 */
    dataStart: number;
    /** 条目压缩数据占用的字节数（含加密头与认证码）。 */
    compressedSize: number;
    /** 实际压缩方法编号：0 为 Store，8 为 Deflate。 */
    method: number;
    /** 条目声明的未压缩字节数。 */
    uncompressedSize: number;
    /** 归档头中声明的预期 CRC32。 */
    expectedCrc: number;
    /** 条目采用的加密方式。 */
    encryptionMode: ZipEncryption;
    /** 解密所用密码字节；未加密或未提供时为 null。 */
    password: Uint8Array | null;
    /** 证书模式/组合模式的 RSA 私钥输入；未提供时为 null。 */
    privateKey: ZipPrivateKey | null;
    /** WinZip AES 密钥强度编号（1/2/3）。 */
    aesStrength: number;
    /** WinZip AES 版本（1 为 AE-1，2 为 AE-2）。 */
    aesVersion: number;
    /** 中央目录中的 ZIP 通用标志位。 */
    flags: number;
    /** 本地文件头中的 ZIP 通用标志位。 */
    localFlags: number;
    /** 修改时间的 DOS 时间字段，供 ZipCrypto 时间校验使用。 */
    dosTime: number;
    /** WinZip AES 认证码在源中的绝对偏移。 */
    authOffset: number;
    /**
     * 从数据描述符解析出实际 CRC32 后调用的通知回调。
     * @param crc 读取并校验内容后得到的 CRC32。
     */
    onCrcResolved: (/** 读取内容后计算出的 CRC32。 */ crc: number) => void;
}
/** 从随机访问源按需读取并解压/解密单个条目，负责校验 CRC、认证码与大小。 */
class EntryReadStream extends Stream {
    /** 条目读取所依赖的随机访问源。 */
    #source: Pick<RandomAccessSource, "readAt">;
    /** 源中下一个待读取的密文字节偏移。 */
    #cursor: number;
    /** 条目剩余未解码的原始负载字节数。 */
    #payloadRemaining: number;
    /** 实际压缩方法编号：0 为 Store，8 为 Deflate。 */
    #method: number;
    /** 条目声明的未压缩字节数。 */
    #uncompressedSize: number;
    /** 归档头中声明的预期 CRC32。 */
    #expectedCrc: number;
    /** 条目采用的加密方式。 */
    #encryptionMode: ZipEncryption;
    /** 解密所用密码字节；未加密时为 null。 */
    #password: Uint8Array | null;
    /** 证书解密所用 RSA 私钥输入；未提供时为 null。 */
    #privateKey: ZipPrivateKey | null;
    /** WinZip AES 密钥强度编号。 */
    #aesStrength: number;
    /** WinZip AES 版本（1 为 AE-1，2 为 AE-2）。 */
    #aesVersion: number;
    /** 本地头是否使用 bit 3 数据描述符，决定 ZipCrypto 的校验字节来源。 */
    #bit3: boolean;
    /** 修改时间的 DOS 时间字段。 */
    #dosTime: number;
    /** WinZip AES 认证码在源中的绝对偏移。 */
    #authOffset: number;
    /**
     * 解析出实际 CRC32 后的通知回调。
     * @param crc 读取并校验内容后得到的 CRC32。
     */
    #onCrcResolved: (crc: number) => void;
    /** ZipCrypto 解密状态机；非 ZipCrypto 时为 null。 */
    #zipCryptoState: ZipCryptoState | null = null;
    /** WinZip AES 计数器解密器；非 WinZip AES 时为 null。 */
    #aesCtr: AesCtrStream | null = null;
    /** WinZip AES HMAC-SHA1 认证器；非 WinZip AES 时为 null。 */
    #aesMac: HMACSHA1 | null = null;
    /** 当前分片仍需读取的密文字节数。 */
    #cipherRemaining = 0;
    /** SES 解密器；非 SES 条目时为 null。 */
    #strong: StrongDecryptor | StrongCertificateDecryptor | null = null;
    /** SES 解密器已经解出但尚未送入解压器的明文。 */
    #strongPending: Uint8Array = new Uint8Array();
    /** WinZip AES 认证码是否已成功校验。 */
    #authVerified = false;
    /** Deflate 条目的增量解压器；Store 条目为 null。 */
    #inflater: RawInflater | null = null;
    /** 已解压数据的 CRC32 累计值。 */
    #crc = 0;
    /** 已经向调用方输出的未压缩字节数。 */
    #produced = 0;
    /** 条目是否已经读至结束并通过完整性校验。 */
    #finished = false;
    /** 读取流是否已关闭。 */
    #closed = false;
    /**
     * 校验条目读取选项并初始化源、范围、加密方式、解压器及 CRC 状态。
     * @param options 源、偏移、大小、加密参数与 CRC 解析回调等条目读取配置。
     */
    public constructor(options: EntryReadStreamOptions) {
        super();
        this.#source = options.source;
        this.#cursor = options.dataStart;
        this.#payloadRemaining = options.compressedSize;
        this.#method = options.method;
        this.#uncompressedSize = options.uncompressedSize;
        this.#expectedCrc = options.expectedCrc;
        this.#encryptionMode = options.encryptionMode;
        this.#password = options.password;
        this.#privateKey = options.privateKey;
        this.#aesStrength = options.aesStrength;
        this.#aesVersion = options.aesVersion;
        this.#bit3 = ((options.flags | options.localFlags) & FLAG_DATA_DESCRIPTOR) !== 0;
        this.#dosTime = options.dosTime;
        this.#authOffset = options.authOffset;
        this.#onCrcResolved = options.onCrcResolved;
        this.#initializeEncryption(options);
        if (this.#method === METHOD_DEFLATE)
            this.#inflater = new RawInflater();
    }
    /**
     * 按加密方式初始化密码校验、解密状态机和认证累加器。
     * @param options 包含压缩大小、起始偏移、密码与加密配置的条目读取选项。
     */
    #initializeEncryption(options: EntryReadStreamOptions): void {
        if (this.#encryptionMode === "none")
            return;
        if (this.#encryptionMode === "zipcrypto") {
            if (!this.#password)
                throw new Error("ZIP 条目已加密，需要提供密码。");
            if (options.compressedSize < 12)
                throw new Error("ZIP ZipCrypto 加密头不完整。");
            const encryptedHeader = this.#source.readAt(options.dataStart, 12);
            const state = new ZipCryptoState(this.#password);
            const header = new Uint8Array(12);
            for (let i = 0; i < 12; i++) {
                const plain = encryptedHeader[i] ^ state.streamByte();
                header[i] = plain;
                state.updateKeys(plain);
            }
            const checkByte = this.#bit3 ? ((options.dosTime >>> 8) & 0xFF) : ((this.#expectedCrc >>> 24) & 0xFF);
            if (header[11] !== checkByte) {
                throw new Error("ZIP 密码错误或 ZipCrypto 校验字节不匹配。");
            }
            this.#zipCryptoState = state;
            this.#cursor = options.dataStart + 12;
            this.#payloadRemaining = options.compressedSize - 12;
            return;
        }
        const bits = strongBits(this.#encryptionMode);
        if (bits) {
            const length = strongHeaderLength(
                /**
                 * 从随机访问源读取强加密头字段。
                 * @param p 源中起始字节偏移。
                 * @param n 请求的字节数。
                 * @returns 指定区间内的原始字节。
                 */
                (p, n) => this.#source.readAt(p, n), this.#cursor, this.#payloadRemaining);
            const header = this.#source.readAt(this.#cursor, length);
            const parsed = parseStrongHeaderHeader(header, this.#expectedCrc, this.#uncompressedSize);
            if (parsed.certificates) {
                if (this.#privateKey === null) {
                    if (!parsed.password)
                        throw new Error("该 ZIP 条目仅允许证书私钥解密，请提供 privateKey。");
                    if (this.#password === null)
                        throw new Error("密码或证书组合加密的 ZIP 条目需要提供 privateKey 或 password。");
                }
                this.#strong = new StrongCertificateDecryptor(
                    this.#privateKey,
                    bits,
                    header,
                    this.#expectedCrc,
                    this.#uncompressedSize,
                    this.#password ? {
                        /** 向加密处理器传递的可选口令。 */
                        password: this.#password
                    } : undefined
                );
            }
            else {
                if (!this.#password)
                    throw new Error("ZIP 条目已加密，需要提供密码。");
                this.#strong = new StrongDecryptor(this.#password, bits, header, this.#expectedCrc, this.#uncompressedSize);
            }
            this.#cursor += length;
            this.#payloadRemaining -= length;
            return;
        }
        if (!isAesEncryption(this.#encryptionMode))
            throw new Error("不支持的 ZIP 加密方式。");
        if (!this.#password)
            throw new Error("ZIP 条目已加密，需要提供密码。");
        if (this.#aesStrength !== 1 && this.#aesStrength !== 2 && this.#aesStrength !== 3) {
            throw new Error("ZIP AES 条目缺少有效的强度信息。");
        }
        const strength = this.#aesStrength as 1 | 2 | 3;
        const keyLength = keyLengthForStrength(strength);
        const saltLength = saltLengthForStrength(strength);
        if (options.compressedSize < saltLength + 2 + 10)
            throw new Error("ZIP AES 加密数据不完整。");
        const prefix = this.#source.readAt(options.dataStart, saltLength + 2);
        const salt = prefix.slice(0, saltLength);
        const verifier = prefix.slice(saltLength, saltLength + 2);
        const material = deriveAesMaterial(this.#password, salt, keyLength);
        if (!constantTimeEqual(verifier, material.verifier)) {
            throw new Error("ZIP AES 密码验证失败（密码错误）。");
        }
        this.#aesCtr = new AesCtrStream(material.encryptionKey);
        this.#aesMac = new HMACSHA1(material.authenticationKey);
        this.#cipherRemaining = options.compressedSize - saltLength - 2 - 10;
        this.#cursor = options.dataStart + saltLength + 2;
        this.#payloadRemaining = this.#cipherRemaining;
        this.#authOffset = options.dataStart + saltLength + 2 + this.#cipherRemaining;
        if (this.#cipherRemaining === 0)
            this.#verifyAesAuth();
    }
    /** 校验 WinZip AES 的 10 字节 HMAC-SHA1 认证码，失败时抛出认证错误并清空认证器。 */
    #verifyAesAuth(): void {
        if (this.#authVerified)
            return;
        if (!this.#aesMac)
            throw new Error("ZIP AES 认证状态无效。");
        const digest = this.#aesMac.digest().slice(0, 10);
        const auth = this.#source.readAt(this.#authOffset, 10);
        if (!constantTimeEqual(auth, digest)) {
            throw new Error("ZIP AES 认证失败：密码错误或数据被篡改。");
        }
        this.#authVerified = true;
        this.#aesMac = null;
    }
    /**
     * 当前是否仍有未处理的原始负载或解密缓冲数据。
     * @returns 仍有负载或待消费的解密结果时为 true。
     */
    #hasPayloadRemaining(): boolean {
        return isAesEncryption(this.#encryptionMode) ? this.#cipherRemaining > 0 : this.#payloadRemaining > 0;
    }
    /**
     * 从随机访问源读取下一段密文并解密，最多返回 maxBytes 字节。
     * @param maxBytes 本次最多返回的明文字节数。
     * @returns 下一段明文；负载已耗尽时为 null。
     */
    #readNextDecrypted(maxBytes: number): Uint8Array | null {
        if (this.#strong) {
            if (!this.#strongPending.length && this.#payloadRemaining) {
                const take = Math.min(16384, this.#payloadRemaining);
                this.#strongPending = this.#strong.update(this.#source.readAt(this.#cursor, take));
                this.#cursor += take;
                this.#payloadRemaining -= take;
                if (!this.#payloadRemaining)
                    this.#strongPending = concatChunks([this.#strongPending, this.#strong.finish()]);
            }
            if (!this.#strongPending.length)
                return null;
            const result = this.#strongPending.subarray(0, maxBytes);
            this.#strongPending = this.#strongPending.subarray(result.length);
            return result;
        }
        if (isAesEncryption(this.#encryptionMode)) {
            if (this.#cipherRemaining <= 0) {
                this.#verifyAesAuth();
                return null;
            }
            const take = Math.min(maxBytes, this.#cipherRemaining);
            const cipher = this.#source.readAt(this.#cursor, take);
            this.#cursor += take;
            this.#cipherRemaining -= take;
            this.#aesMac!.append(cipher);
            const plain = this.#aesCtr!.transform(cipher);
            if (this.#cipherRemaining === 0)
                this.#verifyAesAuth();
            return plain;
        }
        if (this.#payloadRemaining <= 0)
            return null;
        const take = Math.min(maxBytes, this.#payloadRemaining);
        const chunk = this.#source.readAt(this.#cursor, take);
        this.#cursor += take;
        this.#payloadRemaining -= take;
        if (this.#encryptionMode === "zipcrypto") {
            const state = this.#zipCryptoState!;
            for (let i = 0; i < chunk.length; i++) {
                const plain = chunk[i] ^ state.streamByte();
                chunk[i] = plain;
                state.updateKeys(plain);
            }
        }
        return chunk;
    }
    /** 核对解压输出大小与 CRC32；AE-2 记录 CRC 为 0 时回填实际 CRC，并标记读取完成。 */
    /** 完成流式条目写入并提交最终记录状态。 */
    /** 写出编码器/加密器尾块、描述符并回填本地头，完成条目写入。 */
    #finishEntry(): void {
        if (this.#finished)
            return;
        if (this.#produced !== this.#uncompressedSize) {
            throw new Error("ZIP 条目解压后大小校验失败。");
        }
        const actualCrc = this.#crc >>> 0;
        if (isAesEncryption(this.#encryptionMode) && this.#aesVersion === 2 && this.#expectedCrc === 0) {
            this.#onCrcResolved(actualCrc);
        }
        else if (actualCrc !== this.#expectedCrc) {
            throw new Error("ZIP 条目 CRC32 校验失败。");
        }
        this.#finished = true;
    }
    /** 确认 Deflate 流结束后没有多余压缩或加密负载，再执行条目大小与 CRC 校验。 */
    #finishDeflate(): void {
        const trailingFed = this.#inflater!.takeRemainingInput();
        let trailingPayload = 0;
        let chunk: Uint8Array | null;
        while ((chunk = this.#readNextDecrypted(16384)) !== null) {
            trailingPayload += chunk.length;
        }
        if (trailingFed.length > 0 || trailingPayload > 0) {
            throw new Error("ZIP Deflate 数据包含多余字节。");
        }
        this.#finishEntry();
    }
    /**
     * 从 Store 负载读取到目标缓冲区并累计 CRC；必要时处理解密输出。
     * @param target 接收输出字节的目标缓冲区。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
     * @returns 本次复制到目标缓冲区的字节数。
     */
    #readStored(target: Uint8Array, offset: number, count: number): number {
        let written = 0;
        while (written < count && !this.#finished) {
            if (this.#produced >= this.#uncompressedSize) {
                let extra = 0;
                let chunk: Uint8Array | null;
                while ((chunk = this.#readNextDecrypted(16384)) !== null)
                    extra += chunk.length;
                if (extra > 0)
                    throw new Error("ZIP Store 条目大小与声明不一致。");
                this.#finishEntry();
                break;
            }
            const want = Math.min(count - written, this.#uncompressedSize - this.#produced, 65536);
            const chunk = this.#readNextDecrypted(want);
            if (!chunk || chunk.length === 0)
                throw new Error("ZIP 条目数据意外结束。");
            target.set(chunk, offset + written);
            this.#crc = crc32Update(this.#crc, chunk);
            this.#produced += chunk.length;
            written += chunk.length;
            if (this.#produced === this.#uncompressedSize) {
                let extra = 0;
                let rest: Uint8Array | null;
                while ((rest = this.#readNextDecrypted(16384)) !== null)
                    extra += rest.length;
                if (extra > 0)
                    throw new Error("ZIP Store 条目大小与声明不一致。");
                this.#finishEntry();
                break;
            }
        }
        return written;
    }
    /**
     * 未关闭的条目读取流支持读取。
     * @returns 流尚未关闭时为 true。
     */
    public override get canRead(): boolean { return !this.#closed; }
    /**
     * 条目读取流不支持随机定位。
     * @returns 始终为 false。
     */
    public override get canSeek(): boolean { return false; }
    /**
     * 条目读取流为只读模式，不支持写入。
     * @returns 始终为 false。
     */
    public override get canWrite(): boolean { return false; }
    /**
     * 返回条目声明的未压缩长度。
     * @returns 条目声明的未压缩字节总数。
     */
    public override get length(): number { return this.#uncompressedSize; }
    /**
     * 返回已经解压输出的当前字节位置。
     * @returns 已输出的未压缩字节数。
     */
    public override get position(): number { return this.#produced; }
    /**
     * 条目读取流不支持设置位置。
     * @param _value 未使用的新值占位参数；该流不支持修改位置或长度。
     */
    public override set position(_value: number) { throw new EvalError("ZIP 条目读取流不支持设置位置。"); }
    /**
     * 从源增量读取并解压条目，读到声明末尾时继续校验 CRC、认证码与 zip 尾部。
     * @param buffer 接收读取结果或提供待写入数据的字节数组。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
     * @returns 本次读取的未压缩字节数；到达条目末尾时为 0。
     */
    public override read(buffer: Uint8Array, offset: number, count: number): number {
        if (!(buffer instanceof Uint8Array))
            throw new TypeError("“buffer”必须是 Uint8Array。");
        if (!Number.isInteger(offset) || !Number.isInteger(count) || offset < 0 || count < 0 || offset + count > buffer.length) {
            throw new RangeError("“offset”和“count”超出范围。");
        }
        if (count === 0)
            return 0;
        if (this.#closed)
            throw new Error("ZIP 条目读取流已关闭。");
        if (this.#finished)
            return 0;
        try {
            if (this.#method === METHOD_STORE)
                return this.#readStored(buffer, offset, count);
            let written = 0;
            while (written < count) {
                const result = this.#inflater!.inflateInto(buffer, offset + written, count - written);
                if (result.written > 0) {
                    this.#crc = crc32Update(this.#crc, buffer, offset + written, result.written);
                    this.#produced += result.written;
                    if (this.#produced > this.#uncompressedSize)
                        throw new Error("ZIP 条目解压后大小超出声明值。");
                    written += result.written;
                }
                if (result.done) {
                    this.#finishDeflate();
                    break;
                }
                if (result.needsInput || result.written === 0) {
                    const next = this.#readNextDecrypted(16384);
                    if (!next || next.length === 0)
                        throw new Error("ZIP Deflate 压缩数据不完整。");
                    this.#inflater!.push(next);
                }
            }
            if (!this.#finished && this.#produced === this.#uncompressedSize) {
                // 调用方恰好读到声明长度时，也推进到 EOB 以完成 CRC/认证/尾字节校验。
                while (!this.#finished) {
                    const scratch = new Uint8Array(1);
                    const tailResult = this.#inflater!.inflateInto(scratch, 0, 1);
                    if (tailResult.written > 0)
                        throw new Error("ZIP 条目解压后大小超出声明值。");
                    if (tailResult.done) {
                        this.#finishDeflate();
                        break;
                    }
                    if (tailResult.needsInput || tailResult.written === 0) {
                        const next = this.#readNextDecrypted(16384);
                        if (!next || next.length === 0)
                            throw new Error("ZIP Deflate 压缩数据不完整。");
                        this.#inflater!.push(next);
                    }
                }
            }
            return written;
        }
        catch (error) {
            this[Symbol.dispose]();
            throw error;
        }
    }
    /** 只读条目流没有待写入的数据，刷新操作不产生效果。 */
    public override flush(): void { }
    /**
     * 条目读取流不支持写入，调用时抛出 EvalError。
     * @param _buffer 待写入的源缓冲区；此流只读，故不使用。
     * @param _offset 源缓冲区的起始字节偏移；此流只读，故不使用。
     * @param _count 待写入的字节数；此流只读，故不使用。
     */
    public override write(_buffer: Uint8Array, _offset: number, _count: number): void {
        throw new EvalError("当前 ZIP 条目流为只读流，不支持写入。");
    }
    /**
     * 条目读取流不支持定位，调用时抛出 EvalError。
     * @param _offset 未使用的偏移量占位参数；该流不支持查找。
     * @param _origin 未使用的定位起点占位参数；该流不支持查找。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    public override seek(_offset: number, _origin: SeekOrigin): number { throw new EvalError("ZIP 条目读取流不支持查找。"); }
    /**
     * 条目读取流不支持修改长度，调用时抛出 EvalError。
     * @param _value 未使用的新值占位参数；该流不支持修改位置或长度。
     */
    public override setLength(_value: number): void { throw new EvalError("ZIP 条目读取流不支持设置长度。"); }
    /** 关闭条目读取流并释放内部解压、加密与随机访问关联，重复释放安全。 */
    public override [Symbol.dispose](): void {
        if (this.#closed)
            return;
        this.#closed = true;
        this.#inflater = null;
        this.#source = {
            /** 从逻辑偏移读取 length 字节，必要时跨卷拼接并检查范围。 */
            readAt: inactiveEntry
        };
        this.#onCrcResolved = inactiveEntry;
        this.#password = null;
        this.#privateKey = null;
        this.#strong = null;
        this.#strongPending = new Uint8Array();
        this.#aesCtr = null;
        this.#aesMac = null;
        this.#zipCryptoState = null;
        setDisposeStatus(this);
    }
}
/**
 * 为随机访问源中的已有条目创建只读解压流，绑定条目密码、头信息与中央目录边界。
 * @param record 归档内部维护的条目可变记录。
 * @param source 提供条目压缩负载的随机访问源。
 * @param centralDirectoryStart 本次读取时中央目录的起始全局偏移。
 * @param password 解码后得到的密码字节；null 表示未提供密码。
 * @param privateKey 证书解密使用的 RSA 私钥输入；未提供时为 null。
 * @param centralDirectoryEncrypted 源归档中央目录是否加密（本地头已掩码，仅从本地头读取名称/扩展长度定位数据）。
 * @returns 从该条目数据起点开始读取的解压流。
 */
function createSourceEntryReadStream(record: EntryRecord, source: RandomAccessSource, centralDirectoryStart: number, password: Uint8Array | null, privateKey: ZipPrivateKey | null, centralDirectoryEncrypted: boolean = false): EntryReadStream {
    if (record.diskStart >= source.volumes.length)
        throw new Error("无效的 ZIP 数据：条目起始磁盘号超出范围。");
    const localGlobalOffset = source.volumes[record.diskStart].offset + record.localHeaderOffset;
    if (record.localHeaderOffset > source.volumes[record.diskStart].length || localGlobalOffset + 30 > source.size) {
        throw new Error("无效的 ZIP 数据：本地文件头超出范围。");
    }
    const localFixed = source.readAt(localGlobalOffset, 30);
    if (readUint32LE(localFixed, 0) !== SIG_LOCAL_FILE)
        throw new Error("无效的 ZIP 数据：本地文件头签名错误。");
    const localFlags = readUint16LE(localFixed, 6);
    const localMethod = readUint16LE(localFixed, 8);
    const nameLength = readUint16LE(localFixed, 26);
    const extraLength = readUint16LE(localFixed, 28);
    // 中央目录加密（archive 标志）或本地头 bit13 任一置位时，本地头字段均视为已掩码。
    const localMasked = centralDirectoryEncrypted || (localFlags & FLAG_CENTRAL_DIRECTORY_ENCRYPTED) !== 0;
    if (!localMasked && localMethod !== record.headerCompressionMethod) {
        throw new Error("无效的 ZIP 数据：本地文件头与中央目录压缩方法不一致。");
    }
    let localCrc = record.crc32;
    let localCompressedSize = record.compressedSize;
    let localUncompressedSize = record.uncompressedSize;
    let localZip64Used = false;
    if (!localMasked) {
        const localCrcValue = readUint32LE(localFixed, 14);
        localCrc = localCrcValue;
        localCompressedSize = readUint32LE(localFixed, 18);
        localUncompressedSize = readUint32LE(localFixed, 22);
        const variable = source.readAt(localGlobalOffset + 30, nameLength + extraLength);
        const localExtra = variable.subarray(nameLength);
        const localExtraList = parseExtraFieldList(localExtra, "本地文件头");
        const localExtraMap = extraFieldMap(localExtraList);
        if (localCompressedSize === UINT32_MAX || localUncompressedSize === UINT32_MAX) {
            const zip64 = localExtraMap.get(EXTRA_ZIP64);
            if (!zip64)
                throw new Error("ZIP64 条目本地文件头缺少 0x0001 extra 字段。");
            let position = 0;
            if (localUncompressedSize === UINT32_MAX) {
                if (position + 8 > zip64.length)
                    throw new Error("本地 ZIP64 extra 字段不完整。");
                localUncompressedSize = readUint64LE(zip64, position);
                position += 8;
            }
            if (localCompressedSize === UINT32_MAX) {
                if (position + 8 > zip64.length)
                    throw new Error("本地 ZIP64 extra 字段不完整。");
                localCompressedSize = readUint64LE(zip64, position);
                position += 8;
            }
            localZip64Used = true;
        }
    }
    if (localZip64Used)
        record.zip64 = true;
    // 中央目录加密时本地头强制置位 bit3 仅用于全零描述符，不应改变 ZipCrypto 的校验字节语义。
    const bit3 = localMasked
        ? ((record.flags & FLAG_DATA_DESCRIPTOR) !== 0)
        : (((record.flags | localFlags) & FLAG_DATA_DESCRIPTOR) !== 0);
    if (!localMasked && !bit3) {
        if (localCompressedSize !== record.compressedSize || localUncompressedSize !== record.uncompressedSize) {
            throw new Error("ZIP 本地文件头与中央目录的大小不一致。");
        }
        const isAes = isAesEncryption(record.encryptionMode);
        if (!(isAes && record.aesVersion === 2) && localCrc !== record.crc32) {
            throw new Error("ZIP 本地文件头与中央目录的 CRC 不一致。");
        }
    }
    if (record.compressionMethod !== METHOD_STORE && record.compressionMethod !== METHOD_DEFLATE) {
        throw new Error(`不支持的 ZIP 压缩方法：${record.compressionMethod}。`);
    }
    if (record.encryptionMode !== "none") {
        if (strongBits(record.encryptionMode) !== null) {
            if (record.strongCertificate) {
                if (privateKey === null) {
                    if (!record.strongPassword)
                        throw new Error("该 ZIP 条目仅允许证书私钥解密，请提供 privateKey。");
                    if (!password)
                        throw new Error("密码或证书组合加密的 ZIP 条目需要提供 privateKey 或 password。");
                }
            }
            else if (!password) {
                throw new Error("ZIP 条目已加密，需要提供密码。");
            }
        }
        else if (!password) {
            throw new Error("ZIP 条目已加密，需要提供密码。");
        }
    }
    checkLocalStrong(record.flags, localFlags, readUint16LE(localFixed, 4), localMethod);
    const dataStart = localGlobalOffset + 30 + nameLength + extraLength;
    const dataEnd = dataStart + record.compressedSize;
    if (dataStart > source.size || dataEnd > source.size || dataEnd > centralDirectoryStart) {
        throw new Error("无效的 ZIP 数据：条目压缩数据超出范围。");
    }
    return new EntryReadStream({
        /** 条目压缩负载所在的随机访问源。 */
        source,
        /** 条目压缩负载在源中的起始绝对偏移。 */
        dataStart,
        /** 条目压缩数据占用的字节数（含加密头与认证码）。 */
        compressedSize: record.compressedSize,
        /** 实际压缩方法编号：0 为 Store，8 为 Deflate。 */
        method: record.compressionMethod,
        /** 条目声明的未压缩字节数。 */
        uncompressedSize: record.uncompressedSize,
        /** 归档头中声明的预期 CRC32。 */
        expectedCrc: record.crc32,
        /** 条目采用的加密方式。 */
        encryptionMode: record.encryptionMode,
        /** 解密所用密码字节；未加密或未提供时为 null。 */
        password,
        /** 证书模式/组合模式的 RSA 私钥输入；未提供时为 null。 */
        privateKey,
        /** WinZip AES 密钥强度编号（1/2/3）。 */
        aesStrength: record.aesStrength,
        /** WinZip AES 版本（1 为 AE-1，2 为 AE-2）。 */
        aesVersion: record.aesVersion,
        /** 中央目录中的 ZIP 通用标志位。 */
        flags: record.flags,
        /** 本地文件头中的 ZIP 通用标志位。 */
        localFlags: localMasked ? 0 : localFlags,
        /** 修改时间的 DOS 时间字段，供 ZipCrypto 时间校验使用。 */
        dosTime: record.dosTime,
        /** WinZip AES 认证码在源中的绝对偏移。 */
        authOffset: dataEnd - 10,
        /**
         * 将读取时计算的校验值回填至条目记录。
         * @param crc 未压缩内容的 CRC32。
         */
        onCrcResolved: crc => { record.crc32 = crc; }
    });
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
const detachedHost: StreamingCreateHost = {
    /** 是否要求所有结构强制使用 ZIP64 格式。 */
    forceZip64: false,
    /** 当前输出是否启用中央目录加密（本地头需掩码并跟随全零描述符）。 */
    centralDirectoryEncrypted: false,
    /** 为下一个掩码本地头分配从 1 开始递增的条目序号。 */
    nextLocalSequence: inactiveEntry,
    /** 以跨卷流式方式写出负载、描述符等可切分字节。 */
    writeRaw: inactiveEntry,
    /** 以不跨卷的原子方式写出本地头、中央目录项或尾部记录，并返回其卷位置。 */
    writeAtomic: inactiveEntry,
    /** 在指定卷内偏移回填此前写出的本地头字段。 */
    patchRaw: inactiveEntry,
    /** 当前输出宿主是否支持回填已写本地头。 */
    canPatch: inactiveEntry,
    /** 刷新分卷输出宿主当前使用的一个或多个目标流。 */
    flushTarget: inactiveEntry
};
/** 流式创建条目的写入流：边接收未压缩数据边压缩/加密并经分卷宿主写出。 */
class StreamingEntryWriteStream extends Stream {
    /** 该写入流正在写入的条目记录。 */
    #record: EntryRecord;
    /** 提供原子头写入、回填和刷新能力的输出宿主。 */
    #host: StreamingCreateHost;
    /** 调用方预先提供的未压缩大小；未知时为 null。 */
    #knownUncompressedSize: number | null;
    /** 调用方预先提供的未压缩数据 CRC32；未知时为 null。 */
    #knownCrc: number | null;
    /** 写入流是否已关闭或取消。 */
    #closed = false;
    /** 是否已经写出本地头并创建编码器与加密器。 */
    #started = false;
    /** 即将写入的 ZIP 通用标志位组合。 */
    #flags = 0;
    /** 写入本地头时声明的解压所需版本。 */
    #versionNeeded = 20;
    /** 本地头是否使用 ZIP64 扩展字段。 */
    #headerZip64 = false;
    /** 是否通过数据描述符延后写出实际大小与 CRC。 */
    #useDescriptor = false;
    /** 该流式条目是否采用 WinZip AES（方法 99）。 */
    #isAes = false;
    /** SES 流式加密器（单密码或证书接收者）；非 SES 时为 null。 */
    #strong: StrongEncryptor | StrongCertificateEncryptor | null = null;
    /** 本地头写出的方法编号（AES 条目为 99）。 */
    #headerMethod = 0;
    /** 已写出的本地文件头字节，供后续生成中央目录项复用。 */
    #localHeader: Uint8Array | null = null;
    /** 本地头中可回填 ZIP64 大小的偏移；-1 表示无需回填。 */
    #localZip64Offset = -1;
    /** ZipCrypto 加密状态机；非 ZipCrypto 时为 null。 */
    #zipCryptoState: ZipCryptoState | null = null;
    /** WinZip AES 计数器加密器；非 WinZip AES 时为 null。 */
    #aesCtr: AesCtrStream | null = null;
    /** WinZip AES HMAC-SHA1 认证器。 */
    #aesMac: HMACSHA1 | null = null;
    /** 该写入流使用的 DEFLATE 增量编码器。 */
    #encoder: RawDeflateEncoder | null = null;
    /** 正在累积的未压缩数据 CRC32。 */
    #crc = 0;
    /** 已写入的未压缩字节数。 */
    #uncompressed = 0;
    /** 已交给输出宿主的压缩负载字节数。 */
    #payloadBytes = 0;
    /**
     * 校验预先已知的大小和 CRC，创建流式条目写入器。
     * @param record 归档内部维护的条目可变记录。
     * @param host 提供结构写入、回填和刷新能力的输出宿主。
     * @param knownUncompressedSize 调用方预先已知的未压缩大小；未知时为 null。
     * @param knownCrc 调用方预先已知的未压缩数据 CRC32；未知时为 null。
     */
    public constructor(record: EntryRecord, host: StreamingCreateHost, knownUncompressedSize: number | null, knownCrc: number | null) {
        super();
        this.#record = record;
        this.#host = host;
        this.#knownUncompressedSize = knownUncompressedSize ?? record.expectedUncompressedSize;
        this.#knownCrc = knownCrc;
    }
    /** 写出本地文件头并初始化压缩器、加密器和标志位，为接收未压缩数据做准备。 */
    public start(): void {
        if (this.#started)
            return;
        this.#started = true;
        const record = this.#record;
        const canPatch = this.#host.canPatch();
        const knownSize = this.#knownUncompressedSize;
        const knownCrc = this.#knownCrc;
        const isAes = isAesEncryption(record.encryptionMode);
        const encrypted = record.encryptionMode !== "none";
        this.#isAes = isAes;
        const force64 = this.#host.forceZip64
            || record.entryForceZip64
            || (knownSize !== null && knownSize > UINT32_MAX - 0x100000);
        // 不可 seek 且大小未知的流默认预留 ZIP64，保证任意大小（含 >4GiB）均可安全写出。
        const headerZip64 = force64 || (!canPatch && knownSize === null);
        let useDescriptor = !canPatch || (record.encryptionMode === "zipcrypto" && knownCrc === null);
        if (!(headerZip64 || !useDescriptor || canPatch))
            useDescriptor = true;
        this.#headerZip64 = headerZip64;
        this.#useDescriptor = useDescriptor;
        const headerMethod = isAes ? METHOD_AES : record.compressionMethod;
        this.#headerMethod = headerMethod;
        const bits = strongBits(record.encryptionMode);
        const strongVersion = bits ? (record.strongCertificate ? 61 : 51) : 0;
        const centralEncrypted = this.#host.centralDirectoryEncrypted;
        const headerVersion = Math.max(20, isAes ? 51 : 0, strongVersion, headerZip64 ? 45 : 0, centralEncrypted ? 61 : 0);
        this.#versionNeeded = headerVersion;
        let flags = ((record.flags & 0x0006) | FLAG_UTF8) & ~(FLAG_DATA_DESCRIPTOR | FLAG_STRONG_ENCRYPTION | FLAG_ENCRYPTED);
        if (encrypted)
            flags |= FLAG_ENCRYPTED;
        if (bits)
            flags |= FLAG_STRONG_ENCRYPTION;
        if (useDescriptor)
            flags |= FLAG_DATA_DESCRIPTOR;
        this.#flags = flags;
        // 先创建 SES 加密器，以便证书模式在写出本地头前取得完整 0x0017 扩展并校验凭据。
        let strongCipher: StrongEncryptor | StrongCertificateEncryptor | null = null;
        if (bits) {
            if (record.strongCertificate) {
                if (!record.strongRecipients || record.strongRecipients.length === 0)
                    throw new Error("证书加密 ZIP 条目缺少证书接收者，无法使用 StrongCertificateEncryptor。");
                let password: Uint8Array | undefined;
                if (record.strongPassword) {
                    if (!record.passwordBytes)
                        throw new Error("密码或证书组合加密 ZIP 条目需要提供 password。");
                    password = record.passwordBytes;
                }
                const certificateCipher = new StrongCertificateEncryptor(record.strongRecipients, bits, password !== undefined ? {
                    /** 向加密处理器传递的可选口令。 */
                    password
                } : undefined);
                strongCipher = certificateCipher;
                record.strongExtraData = certificateCipher.extraData.slice();
            }
            else {
                if (!record.passwordBytes)
                    throw new Error("加密 ZIP 条目需要提供 password。");
                strongCipher = new StrongEncryptor(record.passwordBytes, bits);
            }
        }
        const nameBytes = utf8Encode(record.fullName);
        if (nameBytes.length > UINT16_MAX)
            throw new RangeError("ZIP 条目名称过长。");
        const unknownExtras = encodeExtraFields(record.localUnknownExtras);
        const extraParts: Uint8Array[] = [];
        if (unknownExtras.length > 0)
            extraParts.push(unknownExtras);
        let zip64ExtraStart = -1;
        if (headerZip64) {
            zip64ExtraStart = 30 + nameBytes.length + unknownExtras.length + 4;
            extraParts.push(buildExtraField(EXTRA_ZIP64, new Uint8Array(16)));
        }
        if (bits && record.strongCertificate && strongCipher instanceof StrongCertificateEncryptor)
            extraParts.push(strongCipher.extra);
        if (isAes) {
            if (record.aesStrength !== 1 && record.aesStrength !== 2 && record.aesStrength !== 3) {
                throw new Error("无效的 AES 加密强度。");
            }
            extraParts.push(buildAesExtra(record.aesVersion === 1 ? 1 : 2, record.aesStrength, record.compressionMethod));
        }
        const localExtra = concatChunks(extraParts);
        let localHeader: Uint8Array = new Uint8Array(30 + nameBytes.length + localExtra.length);
        const headerCrc = useDescriptor
            ? 0
            : (isAes && record.aesVersion === 2)
                ? 0
                : (knownCrc !== null ? knownCrc : 0);
        writeUint32LE(localHeader, 0, SIG_LOCAL_FILE);
        writeUint16LE(localHeader, 4, headerVersion);
        writeUint16LE(localHeader, 6, flags);
        writeUint16LE(localHeader, 8, headerMethod);
        writeUint16LE(localHeader, 10, record.dosTime);
        writeUint16LE(localHeader, 12, record.dosDate);
        writeUint32LE(localHeader, 14, headerCrc);
        writeUint32LE(localHeader, 18, headerZip64 ? UINT32_MAX : 0);
        writeUint32LE(localHeader, 22, headerZip64 ? UINT32_MAX : 0);
        writeUint16LE(localHeader, 26, nameBytes.length);
        writeUint16LE(localHeader, 28, localExtra.length);
        localHeader.set(nameBytes, 30);
        if (localExtra.length > 0)
            localHeader.set(localExtra, 30 + nameBytes.length);
        if (centralEncrypted) {
            // 中央目录加密：本地头写掩码名称与零值字段，清空本地 extra，并始终置位 bit3。
            localHeader = buildMaskedLocalHeaderForCentralDirectory(localHeader, this.#host.nextLocalSequence());
        }
        this.#localHeader = localHeader;
        this.#localZip64Offset = zip64ExtraStart;
        const headerPosition = this.#host.writeAtomic(localHeader);
        record.localHeaderOffset = headerPosition.offset;
        record.diskStart = headerPosition.disk;
        record.headerCompressionMethod = headerMethod;
        record.flags = flags;
        record.zip64 = headerZip64;
        record.streamHeaderZip64 = headerZip64;
        record.streamUseDescriptor = useDescriptor;
        record.streamLocalHeader = localHeader;
        record.streamLocalZip64Offset = zip64ExtraStart;
        record.streamVersionNeeded = headerVersion;
        if (record.encryptionMode === "zipcrypto") {
            const password = record.passwordBytes ?? null;
            if (!password)
                throw new Error("加密 ZIP 条目需要提供 password。");
            if (!useDescriptor && knownCrc === null)
                throw new Error("流式 ZipCrypto 写入需要数据描述符或已知 CRC。");
            const checkByte = useDescriptor
                ? ((record.dosTime >>> 8) & 0xFF)
                : ((knownCrc! >>> 24) & 0xFF);
            const header = new Uint8Array(12);
            header.set(secureBytes(11), 0);
            header[11] = checkByte;
            const state = new ZipCryptoState(password);
            const encryptedHeader = new Uint8Array(12);
            for (let i = 0; i < 12; i++) {
                const plain = header[i];
                encryptedHeader[i] = plain ^ state.streamByte();
                state.updateKeys(plain);
            }
            this.#zipCryptoState = state;
            this.#host.writeRaw(encryptedHeader);
            this.#payloadBytes = 12;
        }
        else if (bits && strongCipher) {
            this.#strong = strongCipher;
            this.#host.writeRaw(this.#strong.header);
            this.#payloadBytes = this.#strong.header.length;
        }
        else if (isAes) {
            const password = record.passwordBytes ?? null;
            if (!password)
                throw new Error("加密 ZIP 条目需要提供 password。");
            const strength = record.aesStrength as 1 | 2 | 3;
            const keyLength = keyLengthForStrength(strength);
            const saltLength = saltLengthForStrength(strength);
            let salt: Uint8Array;
            if (record.saltBytes) {
                if (record.saltBytes.length !== saltLength) {
                    throw new RangeError(`AES-${keyLength * 8} 的 salt 长度必须是 ${saltLength} 字节。`);
                }
                salt = record.saltBytes.slice();
            }
            else {
                salt = secureBytes(saltLength);
                record.saltBytes = salt.slice();
            }
            const material = deriveAesMaterial(password, salt, keyLength);
            this.#host.writeRaw(salt);
            this.#host.writeRaw(material.verifier);
            this.#payloadBytes = saltLength + 2;
            this.#aesCtr = new AesCtrStream(material.encryptionKey);
            this.#aesMac = new HMACSHA1(material.authenticationKey);
        }
        if (record.compressionMethod === METHOD_DEFLATE) {
            this.#encoder = new RawDeflateEncoder({
                /** 本次编码使用的压缩级别。 */
                level: record.level
            });
        }
        if (knownCrc !== null)
            this.#crc = knownCrc;
    }
    /**
     * 接收编码器/加密器新产生的压缩或密文字节，写入分卷输出宿主并累计计数。
     * @param chunk 待追加或处理的输入数据块。
     */
    #processCompressed(chunk: Uint8Array): void {
        if (chunk.length === 0)
            return;
        if (this.#strong) {
            chunk = this.#strong.update(chunk);
            if (chunk.length)
                this.#host.writeRaw(chunk);
        }
        else if (this.#record.encryptionMode === "none") {
            this.#host.writeRaw(chunk);
        }
        else if (this.#record.encryptionMode === "zipcrypto") {
            const state = this.#zipCryptoState!;
            const encrypted = new Uint8Array(chunk.length);
            for (let i = 0; i < chunk.length; i++) {
                const plain = chunk[i];
                encrypted[i] = plain ^ state.streamByte();
                state.updateKeys(plain);
            }
            this.#host.writeRaw(encrypted);
        }
        else {
            const cipher = this.#aesCtr!.transform(chunk);
            this.#aesMac!.append(cipher);
            this.#host.writeRaw(cipher);
        }
        this.#payloadBytes += chunk.length;
    }
    /**
     * 流式条目写入流为只写模式，不能读取。
     * @returns 始终为 false。
     */
    public override get canRead(): boolean { return false; }
    /**
     * 流式条目写入流不支持定位。
     * @returns 始终为 false。
     */
    public override get canSeek(): boolean { return false; }
    /**
     * 流式条目写入流在最终确定或取消前可继续写入。
     * @returns 写入流尚未提交或取消时为 true。
     */
    public override get canWrite(): boolean { return !this.#closed; }
    /**
     * 返回通过该流写入的未压缩字节数。
     * @returns 已写入的未压缩字节数。
     */
    public override get length(): number { return this.#uncompressed; }
    /**
     * 返回当前未压缩写入位置（与已写入长度相同）。
     * @returns 已写入的未压缩字节数。
     */
    public override get position(): number { return this.#uncompressed; }
    /**
     * 流式条目写入流不支持设置位置。
     * @param _value 未使用的新值占位参数；该流不支持修改位置或长度。
     */
    public override set position(_value: number) { throw new EvalError("ZIP 条目写入流不支持设置位置。"); }
    /**
     * 流式条目写入流不支持读取，调用时抛出 EvalError。
     * @param _buffer 未使用的目标缓冲区占位参数；该流不支持读取。
     * @param _offset 未使用的偏移量占位参数；该流不支持查找。
     * @param _count 未使用的读取字节数占位参数；该流不支持读取。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    public override read(_buffer: Uint8Array, _offset: number, _count: number): number {
        throw new EvalError("当前 ZIP 条目流为只写流，不支持读取。");
    }
    /**
     * 接收未压缩输入，立即编码、加密并写入当前分卷输出。
     * @param buffer 接收读取结果或提供待写入数据的字节数组。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
     */
    public override write(buffer: Uint8Array, offset: number, count: number): void {
        if (!(buffer instanceof Uint8Array))
            throw new TypeError("“buffer”必须是 Uint8Array。");
        if (!Number.isInteger(offset) || !Number.isInteger(count) || offset < 0 || count < 0 || offset + count > buffer.length) {
            throw new RangeError("“offset”和“count”超出范围。");
        }
        if (this.#closed)
            throw new Error("ZIP 条目写入流已关闭。");
        if (!this.#started)
            this.start();
        if (count === 0)
            return;
        const data = buffer.subarray(offset, offset + count);
        if (this.#knownCrc === null)
            this.#crc = crc32Update(this.#crc, data);
        this.#uncompressed += count;
        if (!Number.isSafeInteger(this.#uncompressed))
            throw new RangeError("ZIP 条目大小超出安全整数范围。");
        if (this.#encoder) {
            this.#processCompressed(this.#encoder.push(data));
        }
        else {
            this.#processCompressed(data);
        }
    }
    /** 写出编码器可用的压缩字节并刷新输出目标，不结束当前条目。 */
    public override flush(): void {
        if (this.#closed)
            throw new Error("ZIP 条目写入流已关闭。");
        if (!this.#started)
            this.start();
        if (this.#encoder)
            this.#processCompressed(this.#encoder.flush());
        this.#host.flushTarget();
    }
    /**
     * 流式条目写入流不支持定位。
     * @param _offset 未使用的偏移量占位参数；该流不支持查找。
     * @param _origin 未使用的定位起点占位参数；该流不支持查找。
     * @returns 不会正常返回，始终抛出 EvalError。
     */
    public override seek(_offset: number, _origin: SeekOrigin): number {
        throw new EvalError("ZIP 条目写入流不支持查找。");
    }
    /**
     * 流式条目写入流不支持修改长度。
     * @param _value 未使用的新值占位参数；该流不支持修改位置或长度。
     */
    public override setLength(_value: number): void {
        throw new EvalError("ZIP 条目写入流不支持设置长度。");
    }
    /** 完成流式条目写入，写出编码器尾块、最终描述符或回填头字段。 */
    public finalize(): void {
        this[Symbol.dispose]();
    }
    /** 取消当前流式条目写入，关闭写入状态并解除条目活动写入器引用。 */
    public cancel(): void {
        this.#closed = true;
        this.#record.activeWriter = null;
        this.#host = detachedHost;
        this.#localHeader = null;
        this.#encoder = this.#strong = this.#aesCtr = this.#aesMac = this.#zipCryptoState = null;
    }
    /** 关闭或释放流式条目写入流；未提交的内容会按取消处理。 */
    public override [Symbol.dispose](): void {
        if (this.#closed)
            return;
        try { this.#finishEntry(); }
        finally { this.cancel(); }
    }
    /** 写出编码器/加密器尾块、描述符并回填本地头，完成流式条目提交。 */
    #finishEntry(): void {
        if (!this.#started) this.start();
        this.#closed = true;
        const record = this.#record;
        if (this.#encoder)
            this.#processCompressed(this.#encoder.finish());
        if (this.#strong) {
            const last = this.#strong.finish();
            this.#host.writeRaw(last);
            this.#payloadBytes += last.length;
            this.#strong = null;
        }
        if (this.#isAes) {
            const auth = this.#aesMac!.digest().slice(0, 10);
            this.#host.writeRaw(auth);
            this.#payloadBytes += 10;
            this.#aesMac = null;
        }
        const actualCrc = this.#knownCrc !== null ? this.#knownCrc : (this.#crc >>> 0);
        const uncompressedSize = this.#uncompressed;
        const compressedSize = this.#payloadBytes;
        const overflow = uncompressedSize > UINT32_MAX || compressedSize > UINT32_MAX;
        let headerZip64 = this.#headerZip64;
        let useDescriptor = this.#useDescriptor;
        if (overflow && !headerZip64) {
            if (!this.#host.canPatch()) {
                throw new RangeError("当前输出流不可定位且条目可能超过 4GiB，请使用 forceZip64 或提供 size/zip64 选项。");
            }
            if (record.encryptionMode === "zipcrypto" && !useDescriptor) {
                throw new RangeError("ZipCrypto 流式条目超过 4GiB 时需要预留 ZIP64 头（请指定 size 或 zip64）。");
            }
            useDescriptor = true;
        }
        const finalZip64 = headerZip64 || overflow;
        const finalHeaderCrc = (this.#isAes && record.aesVersion === 2) ? 0 : actualCrc;
        let versionNeeded = this.#versionNeeded;
        if (finalZip64)
            versionNeeded = Math.max(versionNeeded, 45);
        let flags = this.#flags;
        if (useDescriptor)
            flags |= FLAG_DATA_DESCRIPTOR;
        else
            flags &= ~FLAG_DATA_DESCRIPTOR;
        const centralEncrypted = this.#host.centralDirectoryEncrypted;
        if (centralEncrypted) {
            // 掩码本地头禁止回填真实元数据；真实 CRC/大小仅保存在记录和中央目录。
        }
        else if (this.#host.canPatch() && this.#localHeader) {
            const patched = this.#localHeader.slice();
            writeUint16LE(patched, 4, versionNeeded);
            writeUint16LE(patched, 6, flags);
            if (finalZip64 && headerZip64) {
                writeUint32LE(patched, 14, useDescriptor ? 0 : finalHeaderCrc);
                writeUint32LE(patched, 18, UINT32_MAX);
                writeUint32LE(patched, 22, UINT32_MAX);
                if (this.#localZip64Offset >= 0) {
                    writeUint64LE(patched, this.#localZip64Offset, uncompressedSize);
                    writeUint64LE(patched, this.#localZip64Offset + 8, compressedSize);
                }
            }
            else if (finalZip64) {
                // 回退方案：本地头没有预留 ZIP64 extra，改用 bit 3 + 64 位描述符，中央目录带 ZIP64 extra。
                flags |= FLAG_DATA_DESCRIPTOR;
                useDescriptor = true;
                writeUint16LE(patched, 6, flags);
                writeUint32LE(patched, 14, 0);
                writeUint32LE(patched, 18, 0);
                writeUint32LE(patched, 22, 0);
            }
            else if (useDescriptor) {
                writeUint32LE(patched, 14, 0);
                writeUint32LE(patched, 18, 0);
                writeUint32LE(patched, 22, 0);
            }
            else {
                writeUint32LE(patched, 14, finalHeaderCrc);
                writeUint32LE(patched, 18, compressedSize);
                writeUint32LE(patched, 22, uncompressedSize);
            }
            this.#host.patchRaw(record.diskStart, record.localHeaderOffset, patched);
            this.#localHeader = patched;
        }
        if (centralEncrypted) {
            // APPNOTE §7.3.2/§4.3.9.6：bit3 指示的数据描述符所有字段写零。
            this.#host.writeRaw(zeroDataDescriptor(finalZip64));
        }
        else if (useDescriptor) {
            const descriptor = new Uint8Array(finalZip64 ? 24 : 16);
            writeUint32LE(descriptor, 0, 0x08074b50);
            writeUint32LE(descriptor, 4, finalHeaderCrc);
            if (finalZip64) {
                writeUint64LE(descriptor, 8, compressedSize);
                writeUint64LE(descriptor, 16, uncompressedSize);
            }
            else {
                writeUint32LE(descriptor, 8, compressedSize);
                writeUint32LE(descriptor, 12, uncompressedSize);
            }
            this.#host.writeRaw(descriptor);
        }
        record.crc32 = actualCrc;
        record.uncompressedSize = uncompressedSize;
        record.compressedSize = compressedSize;
        record.flags = flags;
        record.headerCompressionMethod = this.#headerMethod;
        record.versionNeeded = versionNeeded;
        record.zip64 = finalZip64;
        record.streamWritten = true;
        record.streamUseDescriptor = useDescriptor;
        record.zipCryptoTimeCheck = record.encryptionMode === "zipcrypto" && useDescriptor;
        record.streamHeaderZip64 = headerZip64;
        record.streamVersionNeeded = versionNeeded;
        record.streamLocalHeader = this.#localHeader;
        record.dirty = false;
        record.rawCompressed = null;
        record.activeWriter = null;
    }
}
/**
 * 写出已经完成压缩/加密的原始负载（不改动负载内容）。
 * 用于 Update 中未修改源条目的流式复制，以及已提交修改/新增条目的流式输出。
 */
class StreamingRawEntryWriter {
    /** 流式写出已完成的原始压缩/加密负载，不改动负载内容，供 Update 复制与已提交条目复用。 */
    #record: EntryRecord;
    /** 用于写出 ZIP 结构并刷新目标的输出宿主。 */
    #host: StreamingCreateHost;
    /** 是否已经写出本地文件头。 */
    #headerWritten = false;
    /** 无签名描述符是否使用时间校验字节而不是 CRC 作为校验。 */
    #useTimeCheckDescriptor = false;
    /** 本次数据描述符是否使用 ZIP64 的 64 位大小字段。 */
    #descriptorZip64 = false;
    /** 写入本地文件头的 CRC32 值。 */
    #headerCrc = 0;
    /**
     * 创建原始负载写入器，绑定条目记录与输出宿主。
     * @param record 归档内部维护的条目可变记录。
     * @param host 提供结构写入、回填和刷新能力的输出宿主。
     */
    public constructor(record: EntryRecord, host: StreamingCreateHost) {
        this.#record = record;
        this.#host = host;
    }
    /** 写出条目的本地文件头并初始化描述符/回填布局。 */
    public writeHeader(): void {
        if (this.#headerWritten)
            return;
        const record = this.#record;
        const isAes = isAesEncryption(record.encryptionMode);
        const bits = strongBits(record.encryptionMode);
        const encrypted = record.encryptionMode !== "none";
        const headerMethod = isAes ? METHOD_AES : record.compressionMethod;
        const headerCrc = isAes && record.aesVersion === 2 ? 0 : record.crc32;
        const useTimeCheck = record.encryptionMode === "zipcrypto" && record.zipCryptoTimeCheck;
        let flags = ((record.flags & 0x0006) | FLAG_UTF8) & ~(FLAG_DATA_DESCRIPTOR | FLAG_STRONG_ENCRYPTION | FLAG_ENCRYPTED);
        if (encrypted)
            flags |= FLAG_ENCRYPTED;
        if (bits)
            flags |= FLAG_STRONG_ENCRYPTION;
        if (useTimeCheck)
            flags |= FLAG_DATA_DESCRIPTOR;
        const compressedSize = record.compressedSize;
        const uncompressedSize = record.uncompressedSize;
        const zip64Local = this.#host.forceZip64 || compressedSize > UINT32_MAX || uncompressedSize > UINT32_MAX;
        const nameBytes = utf8Encode(record.fullName);
        if (nameBytes.length > UINT16_MAX)
            throw new RangeError("ZIP 条目名称过长。");
        const localExtraParts: Uint8Array[] = [];
        const localUnknown = encodeExtraFields(record.localUnknownExtras);
        if (localUnknown.length > 0)
            localExtraParts.push(localUnknown);
        if (zip64Local) {
            const data64 = new Uint8Array(16);
            writeUint64LE(data64, 0, uncompressedSize);
            writeUint64LE(data64, 8, compressedSize);
            localExtraParts.push(buildExtraField(EXTRA_ZIP64, data64));
        }
        if (bits && record.strongCertificate)
            localExtraParts.push(strongFieldForRecord(record, bits));
        if (isAes) {
            if (record.aesStrength !== 1 && record.aesStrength !== 2 && record.aesStrength !== 3) {
                throw new Error("无效的 AES 加密强度。");
            }
            localExtraParts.push(buildAesExtra(record.aesVersion === 1 ? 1 : 2, record.aesStrength, record.compressionMethod));
        }
        const localExtra = concatChunks(localExtraParts);
        const strongVersion = bits ? (record.strongCertificate ? 61 : 51) : 0;
        const centralEncrypted = this.#host.centralDirectoryEncrypted;
        const versionNeeded = Math.max(20, isAes ? 51 : 0, strongVersion, zip64Local ? 45 : 0, centralEncrypted ? 61 : 0);
        let localHeader: Uint8Array = new Uint8Array(30 + nameBytes.length + localExtra.length);
        writeUint32LE(localHeader, 0, SIG_LOCAL_FILE);
        writeUint16LE(localHeader, 4, versionNeeded);
        writeUint16LE(localHeader, 6, flags);
        writeUint16LE(localHeader, 8, headerMethod);
        writeUint16LE(localHeader, 10, record.dosTime);
        writeUint16LE(localHeader, 12, record.dosDate);
        writeUint32LE(localHeader, 14, headerCrc);
        writeUint32LE(localHeader, 18, zip64Local ? UINT32_MAX : compressedSize);
        writeUint32LE(localHeader, 22, zip64Local ? UINT32_MAX : uncompressedSize);
        writeUint16LE(localHeader, 26, nameBytes.length);
        writeUint16LE(localHeader, 28, localExtra.length);
        localHeader.set(nameBytes, 30);
        if (localExtra.length > 0)
            localHeader.set(localExtra, 30 + nameBytes.length);
        if (centralEncrypted) {
            // 中央目录加密：重新生成掩码本地头，不复用源归档中的掩码旧头。
            localHeader = buildMaskedLocalHeaderForCentralDirectory(localHeader, this.#host.nextLocalSequence());
        }
        record.headerCompressionMethod = headerMethod;
        record.flags = flags;
        record.versionNeeded = versionNeeded;
        record.zip64 = zip64Local;
        record.streamUseDescriptor = useTimeCheck;
        record.streamHeaderZip64 = zip64Local;
        record.streamVersionNeeded = versionNeeded;
        record.streamLocalHeader = localHeader;
        this.#useTimeCheckDescriptor = useTimeCheck;
        this.#descriptorZip64 = zip64Local;
        this.#headerCrc = headerCrc;
        const position = this.#host.writeAtomic(localHeader);
        record.diskStart = position.disk;
        record.localHeaderOffset = position.offset;
        this.#headerWritten = true;
    }
    /**
     * 把内存中的原始压缩负载作为流式区间写出并完成条目。
     * @param bytes 待解析、转换或写入的字节序列。
     */
    public writeMemory(bytes: Uint8Array): void {
        this.writeHeader();
        let offset = 0;
        while (offset < bytes.length) {
            const chunk = bytes.subarray(offset, Math.min(bytes.length, offset + 65536));
            this.#host.writeRaw(chunk);
            offset += chunk.length;
        }
    }
    /**
     * 把随机访问源中的原始压缩负载按指定区间流式写出并完成条目。
     * @param source 提供待复制原始压缩负载的随机访问源。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param length 待处理数据的长度（字节数，或对应位移操作所需的位数）。
     */
    public writeSource(source: RandomAccessSource, offset: number, length: number): void {
        this.writeHeader();
        source.copyRange(offset, length,
            /**
             * 将原始负载块直接转交给输出宿主。
             * @param chunk 从源卷读取的负载片段。
             */
            chunk => this.#host.writeRaw(chunk)
        );
    }
    /** 补写缺失的本地头与最终数据描述符，并完成原始负载条目输出。 */
    public finish(): void {
        this.writeHeader();
        if (this.#host.centralDirectoryEncrypted) {
            // APPNOTE §7.3.2：本地头 bit3 置位时写出全零数据描述符。
            this.#host.writeRaw(zeroDataDescriptor(this.#descriptorZip64));
        }
        else if (this.#useTimeCheckDescriptor) {
            const record = this.#record;
            const descriptor = new Uint8Array(this.#descriptorZip64 ? 24 : 16);
            writeUint32LE(descriptor, 0, 0x08074b50);
            writeUint32LE(descriptor, 4, this.#headerCrc);
            if (this.#descriptorZip64) {
                writeUint64LE(descriptor, 8, record.compressedSize);
                writeUint64LE(descriptor, 16, record.uncompressedSize);
            }
            else {
                writeUint32LE(descriptor, 8, record.compressedSize);
                writeUint32LE(descriptor, 12, record.uncompressedSize);
            }
            this.#host.writeRaw(descriptor);
        }
        this.#record.dirty = false;
        this.#record.activeWriter = null;
    }
}
/** ZIP 归档中的单个条目。 */
export class ZipArchiveEntry {
    /** 条目对应的内部可变记录。 */
    #record: EntryRecord;
    /**
     * 用内部条目记录创建公开的 ZipArchiveEntry 对象。
     * @param record 归档内部维护的条目可变记录。
     */
    public constructor(record: EntryRecord) {
        this.#record = record;
    }
    /**
     * 条目在归档中的完整名称（使用 “/” 分隔）。
     * @returns 条目在 ZIP 内的完整相对路径。
     */
    public get fullName(): string { return this.#record.fullName; }
    /**
     * 文件名部分（不含目录路径；目录条目返回自身名称）。
     * @returns 移除末尾斜杠后路径的最后一段。
     */
    public get name(): string {
        const full = this.#record.fullName.endsWith("/") ? this.#record.fullName.slice(0, -1) : this.#record.fullName;
        const slash = full.lastIndexOf("/");
        return slash >= 0 ? full.slice(slash + 1) : full;
    }
    /**
     * 是否为目录条目（名称以 “/” 结尾）。
     * @returns 条目表示目录时为 true。
     */
    public get isDirectory(): boolean { return this.#record.isDirectory; }
    /**
     * 未压缩数据长度（字节）。
     * @returns 原始内容的字节数。
     */
    public get length(): number { return this.#record.uncompressedSize; }
    /**
     * 压缩后数据长度（字节，加密条目包含加密头/salt/认证码等实际存储开销）。
     * @returns 归档中实际存放的负载字节数。
     */
    public get compressedLength(): number { return this.#record.compressedSize; }
    /**
     * ZIP 实际压缩方法数值：0 = Store，8 = Deflate（AES 加密时头中 method=99，详见 encryption）。
     * @returns 存储时为 0，Deflate 压缩时为 8。
     */
    public get compressionMethod(): number { return this.#record.compressionMethod; }
    /**
     * 未压缩数据的 CRC32（AE-2 读取后为实际 CRC32）。
     * @returns 条目当前记录的无符号校验值。
     */
    public get crc32(): number { return this.#record.crc32; }
    /**
     * 最后修改时间。
     * @returns 条目的最后修改日期与时间。
     */
    public get lastWriteTime(): Date { return new Date(this.#record.lastWriteTime.getTime()); }
    /**
     * lastWriteTime 的别名。
     * @returns 与 lastWriteTime 相同的时间值。
     */
    public get lastModified(): Date { return this.lastWriteTime; }
    /**
     * 条目注释（UTF-8 解码）。
     * @returns 解码后的条目注释文本。
     */
    public get comment(): string { return UTF8_DECODER.decode(this.#record.commentBytes); }
    /**
     * 创建条目时指定的压缩级别。
     * @returns 条目记录中的压缩级别枚举成员。
     */
    public get compressionLevel(): CompressionLevel { return this.#record.level; }
    /**
     * 加密方式：none、zipcrypto、aes128/192/256 或 strong128/192/256。
     * @returns 条目使用的加密模式，未加密时为 none。
     */
    public get encryption(): ZipEncryption { return this.#record.encryptionMode; }
    /**
     * encryption 的别名。
     * @returns 与 encryption 相同的加密模式。
     */
    public get encryptionMode(): ZipEncryption { return this.#record.encryptionMode; }
    /**
     * 是否已加密。
     * @returns 加密方式不是 none 时为 true。
     */
    public get isEncrypted(): boolean { return this.#record.encryptionMode !== "none"; }
    /**
     * WinZip AES 版本（AE-1/AE-2）；非 AES 条目返回 undefined。
     * @returns WinZip AES 版本号 1 或 2；不适用时为 undefined。
     */
    public get aeVersion(): 1 | 2 | undefined {
        return isAesEncryption(this.#record.encryptionMode) && (this.#record.aesVersion === 1 || this.#record.aesVersion === 2)
            ? this.#record.aesVersion
            : undefined;
    }
    /**
     * aeVersion 的别名。
     * @returns 与 aeVersion 相同的版本号或 undefined。
     */
    public get aesVersion(): 1 | 2 | undefined { return this.aeVersion; }
    /**
     * 该条目是否在本地文件头/中央目录/ZIP64 extra 中使用了 ZIP64 结构。
     * @returns 条目使用 ZIP64 字段时为 true。
     */
    public get usesZip64(): boolean { return this.#record.zip64; }
    /**
     * usesZip64 的别名。
     * @returns 与 usesZip64 相同的判断结果。
     */
    public get zip64(): boolean { return this.#record.zip64; }
    /**
     * 打开条目流：
     * - Read 模式返回只读解压流；
     * - Create 模式（或 Update 模式的新条目）返回只写流；
     * - Update 模式的已有条目返回可读写流，关闭时提交修改。
     * 可通过可选参数临时指定解密/加密密码。
     * @param password 可选条目密码；省略时使用条目记录或归档默认密码。
     * @returns 与当前归档模式相符的条目读取、写入或更新流。
     */
    public open(password?: ZipPassword): Stream {
        return this.#record.openStream(password);
    }
    /** 从归档中删除该条目。仅 Create/Update 模式可用。 */
    public delete(): void {
        this.#record.deleteSelf();
    }
    /**
     * 为条目设置密码（读取时用于解密；写入/Update 时用于后续重新加密）。
     * @param password 新的条目密码；null 或 undefined 表示清除条目级密码。
     * @returns 当前条目，便于继续链式调用。
     */
    public setPassword(password?: ZipPassword | null): this {
        this.#record.setPasswordSelf(password);
        return this;
    }
    /**
     * 加密该条目（Read 模式下仅设置解密密码）；默认使用 AES-256，需在写入负载前配置。
     * @param password 用于解密或加密条目的密码，不能为空。
     * @param encryption 目标加密方式名称，如 zipcrypto、aes256 或 strong256。
     * @param aesVersion WinZip AES 版本：1 为 AE-1，2 为 AE-2；省略时采用加密名称或默认值。
     * @param salt 可选的固定 AES salt；省略时随机生成。
     * @returns 应用加密设置后的当前条目。
     */
    public encrypt(password: ZipPassword, encryption: ZipEncryptionInput = "aes256", aesVersion?: 1 | 2, salt?: Uint8Array): this {
        this.#record.encryptSelf(password, encryption, aesVersion, salt);
        return this;
    }
    /**
     * 以条目在归档中的完整名称表示当前条目。
     * @returns 与 fullName 相同的条目完整名称。
     */
    public toString(): string {
        return this.#record.fullName;
    }
}
/**
 * ZIP 归档容器。支持 Read（只读）、Create（新建覆盖）与 Update（读取、增删改后关闭时重写）。
 * 支持单流或多卷输入/输出、ZIP64 自动/强制写入，以及 ZipCrypto / WinZip AES 加密。
 */
export class ZipArchive {
    /** 归档的主基础流（多卷时为第一个流；内存模式为 null）。 */
    #primaryStream: Stream | null = null;
    /** 单流输入或输出模式下使用的基础流。 */
    #singleStream: Stream | null = null;
    /** 读取归档时使用的全部输入流。 */
    #sourceStreams: Stream[] = [];
    /** 调用方显式提供的分卷输出流。 */
    #targetStreams: Stream[] = [];
    /** Update 模式下可原地复用的源流列表。 */
    #autoTargetStreams: Stream[] = [];
    /** 归档当前打开模式（只读、创建或更新）。 */
    #mode: ZipArchiveMode;
    /** 关闭归档时是否保留基础流打开。 */
    #leaveOpen: boolean;
    /** 归档是否已经关闭。 */
    #closed = false;
    /** 按归档顺序保存的全部条目对象。 */
    #entries: ZipArchiveEntry[] = [];
    /** 按完整名称索引未删除条目的查找表。 */
    #entriesByName = new Map<string, ZipArchiveEntry>();
    /** 归档级注释的 UTF-8 字节。 */
    #commentBytes: Uint8Array = new Uint8Array(0);
    /** 读取归档时保留的输入卷字节数组。 */
    #inputVolumes: Uint8Array[] = [];
    /** Create/Update 关闭后保留的输出卷字节数组。 */
    #outputVolumes: Uint8Array[] = [];
    /** 是否强制所有 ZIP 结构使用 ZIP64 格式。 */
    #forceZip64 = false;
    /** 本次归档读写是否实际使用了 ZIP64。 */
    #zip64Used = false;
    /** 单卷大小上限；null 表示不分卷。 */
    #splitSize: number | null = null;
    /** 分卷时是否在首卷写入 PK\x07\x08 分卷标记。 */
    #spanningMarker = true;
    /** 归档级默认密码字节；未设置时为 null。 */
    #passwordBytes: Uint8Array | null = null;
    /** 归档级默认加密方式、强度与 AES 版本。 */
    #defaultEncryption: ResolvedEncryption = {
        /** 解析后的加密方式名称。 */
        mode: "none",
        /** AES 密钥强度编号：0 非 AES，1/2/3 对应 128/192/256 位。 */
        strength: 0,
        /** WinZip AES 版本：0 非 AES，1 为 AE-1，2 为 AE-2。 */
        aesVersion: 0
    };
    /** 归档级默认固定 AES salt；未设置时为 null。 */
    #defaultSalt: Uint8Array | null = null;
    /** 归档级默认 SES 证书接收者列表；未设置时为 null。 */
    #defaultRecipients: StrongCertificateRecipient[] | null = null;
    /** 归档级证书解密私钥；未设置时为 null。 */
    #privateKey: ZipPrivateKey | null = null;
    /** 当前归档是否启用/检测到中央目录加密（写入配置或读取检测结果）。 */
    #centralDirectoryEncrypted = false;
    /** 已读取源归档的中央目录是否实际加密（用于解析掩码本地头与安全更新判定）。 */
    #sourceCentralDirectoryEncrypted = false;
    /** 写入中央目录时使用的压缩方法。 */
    #centralDirectoryCompression: ZipCentralDirectoryCompression = "deflate";
    /** 写入中央目录时使用的哈希算法。 */
    #centralDirectoryHash: ZipCentralDirectoryHashInput = "none";
    /** 写入中央目录加密使用的 AES 密钥位数。 */
    #centralDirectoryBits: StrongBits = 256;
    /** 真实中央目录区域（加密时为 Archive Decryption Header 起）的全局起始偏移。 */
    #centralDirectoryStart = 0;
    /** 中央目录区域大小（加密时含 Archive Decryption Header 与密文）。 */
    #centralDirectorySize = 0;
    /** 中央目录区域（加密段）的全局结束偏移，用作条目数据边界。 */
    #centralDirectoryEnd = 0;
    /** 流式写出掩码本地头时使用的下一个条目序号（从 1 开始递增）。 */
    #nextLocalSequence = 1;
    /** 流式读取或原地更新使用的随机访问源；内存模式为 null。 */
    #source: RandomAccessSource | null = null;
    /** 流式随机访问源内中央目录的全局起始偏移。 */
    #sourceCentralStart = 0;
    /** 流式随机访问源内中央目录所在卷号。 */
    #sourceCentralDisk = 0;
    /** 流式随机访问源内中央目录的卷内偏移。 */
    #sourceCentralOffset = 0;
    /** 源归档的卷数量。 */
    #sourceVolumeCount = 0;
    /** 源归档各卷的原始字节长度，原地更新时用于截断。 */
    #sourceOriginalVolumeSizes: number[] = [];
    /** 是否处于流式 Create 输出路径。 */
    #streamingCreate = false;
    /** 是否处于流式 Update 路径。 */
    #streamingUpdate = false;
    /** 流式 Update 是否复用已有卷位置而非整体重排。 */
    #streamUpdateInPlace = false;
    /** 流式写出使用的分卷路由器。 */
    #streamOutput: SplitVolumeOutput | null = null;
    /** 流式 Create 中当前活动的条目写入器。 */
    #activeStreamingWriter: StreamingEntryWriteStream | null = null;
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
    public static *readSequential(source: Stream, options: Pick<ZipArchiveOptions, "password" | "leaveOpen" | "privateKey" | "decryptionKey"> & {
        /** 是否在迭代完所有条目后校验中央目录和结束记录，默认为 true。 */
        verifyCentralDirectory?: boolean
    } = {}): Generator<ZipSequentialEntry, void> {
        const headers = sequentialHeaders(
            source,
            normalizePassword(options.password),
            normalizePrivateKey(options.privateKey ?? options.decryptionKey),
            options.verifyCentralDirectory !== false
        );
        try {
            for (const { entry, chunks } of driveSequential(source, headers)) {
                const data = driveSequential(source, chunks);
                try {
                    yield Object.assign(entry, {
                        /** 按顺序逐块读取条目数据的迭代器。 */
                        data
                    });
                    while (!data.next().done) { /* 排空跳过的条目 */ }
                }
                finally {
                    data.return();
                }
            }
        }
        finally {
            if (options.leaveOpen === false)
                source.close();
        }
    }
    /**
     * 使用 Stream.readAsync 按需读取单卷本地记录；外层条目与内层 data 均通过 for await 消费，并在推进到下一项时自动读完并校验当前数据。
     * 迭代耗尽全部条目后默认继续解析并校验中央目录、数字签名与 EOCD；提前 return/break 时跳过全量尾部校验。
     * @param source 从当前位置顺序读取的 ZIP 流。
     * @param options 使用 password、privateKey/decryptionKey、leaveOpen 与 verifyCentralDirectory（默认 true；关闭时读到首条非本地记录签名即返回）。
     * @returns 按本地记录顺序提供条目及一次性异步数据迭代器的异步生成器。
     */
    public static async *readSequentialAsync(source: Stream, options: Pick<ZipArchiveOptions, "password" | "leaveOpen" | "privateKey" | "decryptionKey"> & {
        /** 是否在迭代完所有条目后校验中央目录和结束记录，默认为 true。 */
        verifyCentralDirectory?: boolean
    } = {}): AsyncGenerator<ZipSequentialAsyncEntry, void> {
        const headers = sequentialHeaders(
            source,
            normalizePassword(options.password),
            normalizePrivateKey(options.privateKey ?? options.decryptionKey),
            options.verifyCentralDirectory !== false
        );
        try {
            for await (const { entry, chunks } of driveSequentialAsync(source, headers)) {
                const data = driveSequentialAsync(source, chunks);
                try {
                    yield Object.assign(entry, {
                        /** 按顺序逐块读取条目数据的迭代器。 */
                        data
                    });
                    while (!(await data.next()).done) { /* 排空跳过的条目 */ }
                }
                finally {
                    await data.return();
                }
            }
        }
        finally {
            if (options.leaveOpen === false)
                await source[Symbol.asyncDispose]();
        }
    }
    /**
     * 打开或创建 ZIP 归档。source 可为单个 Stream/字节数据，或多卷数组（Stream[] / Uint8Array[] / 混合）。
     * 第三参数可为 leaveOpen boolean 或 ZipArchiveOptions 对象；第四参数为可选选项对象。
     * @param source 单个输入/输出流或字节数据，或按卷排列的源/目标数组。
     * @param mode 归档打开模式：只读、创建或更新，也接受名称与 0..2 数值。
     * @param leaveOpenOrOptions 第三参数：leaveOpen 布尔值，或 ZipArchiveOptions 选项对象。
     * @param options 可选的附加归档选项，与第三参数中的选项合并。
     */
    public constructor(source: ZipArchiveSource, mode: ZipArchiveModeInput = ZipArchiveMode.read, leaveOpenOrOptions: boolean | ZipArchiveOptions = false, options?: ZipArchiveOptions) {
        this.#mode = normalizeArchiveMode(mode);
        const parsedArgs = resolveArchiveArgs(leaveOpenOrOptions, options);
        this.#leaveOpen = parsedArgs.leaveOpen;
        const opts = parsedArgs.options;
        this.#forceZip64 = !!(opts.forceZip64 ?? opts.useZip64);
        this.#zip64Used = this.#forceZip64;
        this.#spanningMarker = opts.spanningMarker !== false;
        const splitRaw = opts.splitSize ?? opts.maxVolumeSize ?? opts.volumeSize;
        if (splitRaw !== undefined) {
            if (typeof splitRaw !== "number" || !Number.isInteger(splitRaw) || splitRaw <= 0) {
                throw new RangeError("“splitSize”/“maxVolumeSize”必须是正整数。");
            }
            this.#splitSize = splitRaw;
        }
        const archiveEncryption = resolveArchiveEncryptionOptions(opts);
        this.#defaultEncryption = archiveEncryption.encryption;
        this.#passwordBytes = archiveEncryption.passwordBytes;
        this.#defaultSalt = archiveEncryption.saltBytes;
        this.#defaultRecipients = archiveEncryption.recipients;
        this.#privateKey = archiveEncryption.privateKey;
        const centralDirectoryRaw = opts.encryptCentralDirectory ?? opts.centralDirectoryEncryption;
        if (centralDirectoryRaw !== undefined && typeof centralDirectoryRaw !== "boolean")
            throw new TypeError("“encryptCentralDirectory”/“centralDirectoryEncryption”必须是布尔值。");
        const centralDirectoryEnabled = centralDirectoryRaw === true;
        this.#centralDirectoryCompression = normalizeCentralDirectoryCompressionOption(opts.centralDirectoryCompression);
        this.#centralDirectoryHash = validateCentralDirectoryHashOption(opts.centralDirectoryHash);
        const inferredCentralBits = strongBits(archiveEncryption.encryption.mode);
        this.#centralDirectoryBits = validateCentralDirectoryBits(opts.centralDirectoryBits ?? inferredCentralBits ?? 256);
        if (this.#mode !== ZipArchiveMode.read) {
            this.#centralDirectoryEncrypted = centralDirectoryEnabled;
            if (centralDirectoryEnabled && this.#passwordBytes === null && this.#defaultRecipients === null) {
                throw new Error("启用 ZIP 中央目录加密需要提供归档密码（password）或至少一个证书接收者（recipients/certificateRecipients）。");
            }
        }
        const optionVolumes = opts.volumes ?? opts.volumeStreams ?? opts.outputVolumes;
        if (optionVolumes !== undefined) {
            if (!Array.isArray(optionVolumes) || optionVolumes.some(
                /**
                 * 检查分卷输出目标是否合法。
                 * @param item 候选输出目标。
                 * @returns 目标不是流实例时为真。
                 */
                item => !(item instanceof Stream)
            )) {
                throw new TypeError("“volumes”必须是 Stream 数组。");
            }
        }
        const isArraySource = Array.isArray(source);
        let items: ZipVolumeSource[] = isArraySource ? (source as ZipVolumeSource[]) : [source as ZipVolumeSource];
        if (this.#mode !== ZipArchiveMode.create && items.length === 0 && optionVolumes && optionVolumes.length > 0) {
            items = optionVolumes.slice();
        }
        if (this.#mode === ZipArchiveMode.read || this.#mode === ZipArchiveMode.update) {
            if (items.length === 0)
                throw new Error("读取 ZIP 归档至少需要一个输入卷或流。");
            for (const item of items) {
                if (item instanceof Stream) {
                    if (!item.canRead)
                        throw new EvalError("ZIP 输入流不支持读取。");
                    this.#sourceStreams.push(item);
                }
            }
            if (!isArraySource && items[0] instanceof Stream) {
                const input = items[0];
                this.#singleStream = input;
                this.#primaryStream = input;
                if (this.#mode === ZipArchiveMode.update && (!input.canWrite || !input.canSeek)) {
                    throw new EvalError(this.#centralDirectoryEncrypted
                        ? "启用或保留 ZIP 中央目录加密的 Update 需要可定位且可读写的输入卷与独立可写目标；当前单流基础流不可定位或不支持写入。"
                        : "Update 模式的 ZIP 基础流必须支持读取、写入和查找。");
                }
            }
            else {
                this.#primaryStream = this.#sourceStreams[0] ?? null;
                if (this.#mode === ZipArchiveMode.update) {
                    if (optionVolumes) {
                        this.#targetStreams = optionVolumes.slice();
                    }
                    else if (this.#sourceStreams.length === items.length &&
                        this.#sourceStreams.every(
                            /**
                             * 判断源流能否用于原地更新。
                             * @param stream 当前源卷流。
                             * @returns 流可写且可定位时为真。
                             */
                            stream => stream.canWrite && stream.canSeek
                        )) {
                        this.#autoTargetStreams = this.#sourceStreams.slice();
                    }
                }
            }
            if (this.#mode === ZipArchiveMode.update) {
                const centralDirectoryUpdateError = "启用或保留 ZIP 中央目录加密的 Update 需要可定位且可随机访问的输入卷，以及不与源重叠的独立可写目标；单流原地更新、不可定位输入或目标重叠均不支持。";
                const allSeekable = items.every(
                    /**
                     * 检查源卷能否随机读取。
                     * @param item 输入字节数组或源卷流。
                     * @returns 输入是字节数组或可读且可定位的流时为真。
                     */
                    item => !(item instanceof Stream) || (item.canRead && item.canSeek)
                );
                if (!allSeekable) {
                    throw new EvalError(this.#centralDirectoryEncrypted
                        ? centralDirectoryUpdateError
                        : "ZIP 中央目录加密或非 seekable 输入的 Update 需要可定位的随机访问源与独立目标；请使用 ZipArchive.rewriteZipStream()/rewriteZipStreamSync() 顺序重写到新目标。");
                }
                let streamable: boolean = allSeekable;
                let inPlace: boolean = false;
                if (streamable) {
                    if (this.#singleStream !== null) {
                        if (this.#splitSize !== null)
                            streamable = false;
                        else
                            inPlace = true;
                    }
                    else {
                        const targets = this.#targetStreams.length > 0 ? this.#targetStreams : this.#autoTargetStreams;
                        if (targets.length > 0) {
                            const overlapsSource = targets.some(
                                /**
                                 * 检测输出目标是否复用源流。
                                 * @param target 目标卷流。
                                 * @returns 该目标与某个源流为同一对象时为真。
                                 */
                                target => this.#sourceStreams.includes(target)
                            );
                            if (overlapsSource) {
                                const allMatch = items.length === this.#sourceStreams.length
                                    && this.#sourceStreams.length > 0
                                    && targets.length >= this.#sourceStreams.length
                                    && this.#sourceStreams.every(
                                        /**
                                         * 按卷号确认源流与目标流逐一对应。
                                         * @param stream 源卷流。
                                         * @param index 从零开始的卷序号。
                                         * @returns 对应的目标卷使用同一流实例时为真。
                                         */
                                        (stream, index) => targets[index] === stream
                                    )
                                    && this.#splitSize !== null;
                                if (allMatch)
                                    inPlace = true;
                                else
                                    streamable = false;
                            }
                        }
                    }
                }
                if (streamable) {
                    const sourceVolumes: SourceVolumeInfo[] = [];
                    for (const item of items) {
                        if (item instanceof Stream) {
                            const length = item.length;
                            if (!Number.isFinite(length) || length < 0)
                                throw new Error("无法确定 ZIP 输入流长度。");
                            sourceVolumes.push({
                                /** 该源卷在逻辑拼接源中的全局起始偏移。 */
                                offset: 0,
                                /** 该源卷的字节长度。 */
                                length,
                                /** 该卷对应的源流；内存卷时为 null。 */
                                stream: item,
                                /** 内存卷的字节内容；流式卷为 null。 */
                                bytes: null
                            });
                        }
                        else {
                            const bytes = normalizeBytesView(item, "ZIP 输入卷");
                            sourceVolumes.push({
                                /** 该源卷在逻辑拼接源中的全局起始偏移。 */
                                offset: 0,
                                /** 该源卷的字节长度。 */
                                length: bytes.length,
                                /** 该卷对应的源流；内存卷时为 null。 */
                                stream: null,
                                /** 内存卷的字节内容；流式卷为 null。 */
                                bytes
                            });
                        }
                    }
                    if (inPlace && this.#splitSize !== null && sourceVolumes.some(
                        /**
                         * 检验现有卷是否超出新的分卷上限。
                         * @param volume 现有源卷。
                         * @returns 卷长度超出配置的上限时为真。
                         */
                        volume => volume.length > this.#splitSize!
                    )) {
                        throw new EvalError("新的分卷上限小于既有卷大小，无法原地保持卷边界；请提供不与源重叠的独立目标流，或使用 rewriteZipStream()/rewriteZipStreamSync()。");
                    }
                    if (streamable) {
                        const source = new RandomAccessSource(sourceVolumes);
                        this.#source = source;
                        this.#loadStreamingSource(source);
                        if (this.#centralDirectoryEncrypted && inPlace) {
                            throw new Error(centralDirectoryUpdateError);
                        }
                        this.#hydrateUpdateRecordsFromSource(source);
                        if (this.#zip64Used)
                            this.#forceZip64 = true;
                        this.#streamingUpdate = true;
                        this.#streamUpdateInPlace = inPlace;
                        return;
                    }
                }
                throw new EvalError(this.#centralDirectoryEncrypted
                    ? centralDirectoryUpdateError
                    : "Update 无法使用当前目标布局流式重写；请提供不与源重叠的独立可写目标流，或使用 rewriteZipStream()/rewriteZipStreamSync() 顺序重写到新目标。");
            }
            const allSeekable = items.every(
                /**
                 * 判断输入是否支持随机定位。
                 * @param item 输入字节数组或源卷流。
                 * @returns 输入为字节数组或可定位流时为真。
                 */
                item => !(item instanceof Stream) || item.canSeek
            );
            const sourceVolumes: SourceVolumeInfo[] = [];
            for (const item of items) {
                if (item instanceof Stream) {
                    if (allSeekable) {
                        const length = item.length;
                        if (!Number.isFinite(length) || length < 0)
                            throw new Error("无法确定 ZIP 输入流长度。");
                        sourceVolumes.push({
                            /** 该源卷在逻辑拼接源中的全局起始偏移。 */
                            offset: 0,
                            /** 该源卷的字节长度。 */
                            length,
                            /** 该卷对应的源流；内存卷时为 null。 */
                            stream: item,
                            /** 内存卷的字节内容；流式卷为 null。 */
                            bytes: null
                        });
                    }
                    else {
                        const bytes = readAllBytes(item);
                        sourceVolumes.push({
                            /** 该源卷在逻辑拼接源中的全局起始偏移。 */
                            offset: 0,
                            /** 该源卷的字节长度。 */
                            length: bytes.length,
                            /** 该卷对应的源流；内存卷时为 null。 */
                            stream: null,
                            /** 内存卷的字节内容；流式卷为 null。 */
                            bytes
                        });
                    }
                }
                else {
                    const bytes = normalizeBytesView(item, "ZIP 输入卷").slice();
                    sourceVolumes.push({
                        /** 该源卷在逻辑拼接源中的全局起始偏移。 */
                        offset: 0,
                        /** 该源卷的字节长度。 */
                        length: bytes.length,
                        /** 该卷对应的源流；内存卷时为 null。 */
                        stream: null,
                        /** 内存卷的字节内容；流式卷为 null。 */
                        bytes
                    });
                }
            }
            const source = new RandomAccessSource(sourceVolumes);
            this.#source = source;
            this.#loadStreamingSource(source);
            return;
        }
        // Create 模式：输入为输出目标。
        if (optionVolumes) {
            if (isArraySource && items.length > 0) {
                throw new Error("Create 模式不能同时通过 source 数组与 options.volumes 指定输出流。");
            }
            if (!isArraySource) {
                throw new Error("Create 模式使用 options.volumes 时，source 必须为空数组。");
            }
            this.#targetStreams = optionVolumes.slice();
            this.#primaryStream = this.#targetStreams[0] ?? null;
        }
        else if (isArraySource) {
            if (items.length === 0) {
                this.#targetStreams = [];
            }
            else {
                const streams: Stream[] = [];
                for (const item of items) {
                    if (!(item instanceof Stream))
                        throw new TypeError("Create 模式的多卷输出目标必须是 Stream[]。");
                    if (!item.canWrite)
                        throw new EvalError("ZIP 输出流不支持写入。");
                    streams.push(item);
                }
                this.#targetStreams = streams;
                this.#primaryStream = streams[0] ?? null;
            }
        }
        else {
            const target = items[0];
            if (!(target instanceof Stream))
                throw new TypeError("Create 模式需要可写的 Stream 或 Stream[] 输出目标。");
            if (!target.canWrite)
                throw new EvalError("ZIP 基础流不支持写入。");
            if (target.canSeek) {
                target.seek(0, SeekOrigin.begin);
                target.setLength(0);
            }
            this.#singleStream = target;
            this.#primaryStream = target;
        }
        this.#streamingCreate = true;
        this.#streamOutput = new SplitVolumeOutput({
            /** 单个卷允许的最大字节数；null 表示不切分卷。 */
            splitSize: this.#splitSize,
            /** splitSize 非 null 时是否在 disk 0 开头写 4 字节分卷标记。 */
            spanningMarker: this.#spanningMarker,
            /** 输出目标流；省略或为空表示收集到内存卷数组。 */
            targets: this.#singleStream !== null ? [this.#singleStream] : this.#targetStreams,
            /** 单流 + splitSize 时，把逻辑多卷顺序写入同一个目标流。 */
            flatSingleTarget: this.#singleStream !== null && this.#splitSize !== null
        });
        this.#sourceVolumeCount = 1;
    }
    /**
     * 以指定模式打开 ZIP 归档；省略模式时为只读。
     * 第二参数也可直接传 boolean 表示 leaveOpen；第三参数可为 leaveOpen 布尔值或 ZipArchiveOptions 选项对象，第四参数为可选附加选项。
     * @param source 单个输入/输出流或字节数据，或按卷排列的源/目标数组。
     * @param mode 归档模式、ZipArchiveOptions 选项对象，或布尔型 leaveOpen 简写。
     * @param leaveOpenOrOptions 第三参数：leaveOpen 布尔值，或 ZipArchiveOptions 选项对象。
     * @param options 可选的附加归档选项。
     * @returns 按指定模式打开的归档实例。
     */
    public static open(source: ZipArchiveSource, mode: ZipArchiveModeInput | boolean | ZipArchiveOptions = ZipArchiveMode.read, leaveOpenOrOptions: boolean | ZipArchiveOptions = false, options?: ZipArchiveOptions): ZipArchive {
        if (typeof mode === "object" && mode !== null && !(mode instanceof ZipArchiveMode)) {
            return new ZipArchive(source, ZipArchiveMode.read, mode as ZipArchiveOptions);
        }
        if (typeof mode === "boolean") {
            const opts: ZipArchiveOptions = typeof leaveOpenOrOptions === "object" && leaveOpenOrOptions !== null
                ? {
                    /** 合并调用方以对象传入的归档选项。 */
                    ...leaveOpenOrOptions
                }
                : {
                    /** 合并调用方提供的选项。 */
                    ...(options ?? {})
                };
            return new ZipArchive(source, ZipArchiveMode.read, mode, opts);
        }
        return new ZipArchive(source, mode, leaveOpenOrOptions, options);
    }
    /**
     * 在单个流、输出流数组或空数组上创建新 ZIP 归档；可定位流会先清空，关闭时写出全部分卷。
     * @param source 单个可写输出流，或按卷排列的可写输出流数组；空数组表示收集到内存。
     * @param leaveOpenOrOptions 第二参数：leaveOpen 布尔值，或 ZipArchiveOptions 选项对象。
     * @param options 可选的附加归档选项。
     * @returns 可向指定目标写入条目的新归档。
     */
    public static create(source: ZipArchiveSource, leaveOpenOrOptions: boolean | ZipArchiveOptions = false, options?: ZipArchiveOptions): ZipArchive {
        return new ZipArchive(source, ZipArchiveMode.create, leaveOpenOrOptions, options);
    }
    /**
     * 从多个输入卷（流或字节数组）打开只读 ZIP 归档；默认保留各卷流不关闭。
     * @param volumes 按卷顺序排列的输入流、字节数组或二进制视图。
     * @param options 只读归档的密码、分包等选项。
     * @returns 以输入卷顺序建立的只读归档。
     */
    public static openVolumes(volumes: ZipVolumeSource[], options: ZipArchiveOptions = {}): ZipArchive {
        return new ZipArchive(volumes, ZipArchiveMode.read, true, options);
    }
    /**
     * 打开多卷 ZIP 归档的语义化别名，与 openVolumes 使用相同实现。
     * @param volumes 按卷顺序排列的输入流、字节数组或二进制视图。
     * @param options 只读归档的密码、分卷等选项。
     * @returns 与 openVolumes 等效的只读归档实例。
     */
    public static fromVolumes(volumes: ZipVolumeSource[], options: ZipArchiveOptions = {}): ZipArchive {
        return ZipArchive.openVolumes(volumes, options);
    }
    /**
     * 创建一个仅收集到内存的分卷 ZIP 归档，关闭后通过 volumes 取出各卷；splitSize 为单卷上限。
     * @param splitSize 每个输出卷允许的最大字节数（正整数）。
     * @param options 可选的分卷标记、密码、加密与 zip64 选项。
     * @returns 关闭后可通过 volumes 获取结果的分卷归档。
     */
    public static createSplit(splitSize: number, options: ZipArchiveOptions = {}): ZipArchive {
        return new ZipArchive([], ZipArchiveMode.create, true, {
            /** 合并调用方提供的选项。 */
            ...options,
            /** 每个输出分卷的最大字节数。 */
            splitSize
        });
    }
    /**
     * 当前打开模式。
     * @returns 构造时解析出的归档模式枚举成员。
     */
    public get mode(): ZipArchiveMode { return this.#mode; }
    /**
     * 主基础流（多卷时为第一个相关流；无流时为 Stream.null）。
     * @returns 主基础流；无关联流时为 Stream.null。
     */
    public get stream(): Stream { return this.#primaryStream ?? Stream.null; }
    /**
     * 归档是否已关闭。
     * @returns 归档已关闭时为 true。
     */
    public get isClosed(): boolean { return this.#closed; }
    /**
     * 当前所有未删除条目（按归档顺序）。
     * @returns 按归档顺序排列的条目数组副本。
     */
    public get entries(): ZipArchiveEntry[] {
        return this.#entries.slice();
    }
    /**
     * 最近一次输出（Create/Update 关闭后）或读取时输入的各卷数据副本。
     * @returns 按卷号排列的字节数组；没有可用卷时为空数组。
     */
    public get volumes(): Uint8Array[] {
        const list = this.#outputVolumes.length > 0 ? this.#outputVolumes : this.#inputVolumes;
        if (list.length > 0)
            return list.map(
                /**
                 * 为调用方复制单卷数据。
                 * @param volume 归档持有的卷字节。
                 * @returns 与内部卷数据隔离的副本。
                 */
                volume => volume.slice()
            );
        if (this.#streamOutput && (this.#streamingCreate || this.#streamingUpdate) && this.#closed) {
            return this.#streamOutput.readBackVolumes() ?? [];
        }
        if (this.#source) {
            return this.#source.volumes.map(
                /**
                 * 取出单个源卷内容，必要时从源流回读。
                 * @param volume 卷位置及其可选内存数据。
                 * @returns 整卷的独立字节数组。
                 */
                volume => volume.bytes !== null ? volume.bytes.slice() : this.#source!.readAt(volume.offset, volume.length)
            );
        }
        return [];
    }
    /**
     * volumes 的方法形式别名。
     * @returns 与 volumes 相同的各卷数据副本。
     */
    public getVolumes(): Uint8Array[] {
        return this.volumes;
    }
    /**
     * volumes 的方法形式别名。
     * @returns 按卷号排列的各卷字节副本。
     */
    public toVolumes(): Uint8Array[] {
        return this.volumes;
    }
    /**
     * 当前输出/输入卷数量。
     * @returns 目前可确定的逻辑卷总数。
     */
    public get volumeCount(): number {
        if (this.#outputVolumes.length > 0)
            return this.#outputVolumes.length;
        if (this.#streamOutput)
            return this.#streamOutput.usedVolumeCount;
        if (this.#inputVolumes.length > 0)
            return this.#inputVolumes.length;
        return this.#sourceVolumeCount;
    }
    /**
     * 是否使用了 ZIP64 结构（读取到的归档或写出结果）。
     * @returns 读取的结构或写出结果使用 ZIP64 时为 true。
     */
    public get usesZip64(): boolean { return this.#zip64Used; }
    /**
     * usesZip64 的别名。
     * @returns 与 usesZip64 相同的判断结果。
     */
    public get zip64(): boolean { return this.#zip64Used; }
    /**
     * 当前归档是否启用了中央目录加密（读取时由 ZIP64 EOCD v2 检测，写入时反映归档配置）。
     * @returns 中央目录已加密或配置为加密时为 true。
     */
    public get isCentralDirectoryEncrypted(): boolean { return this.#centralDirectoryEncrypted; }
    /**
     * 是否为多卷/分卷归档。
     * @returns 配置了分卷大小或存在多个逻辑卷时为 true。
     */
    public get isSplit(): boolean { return this.#splitSize !== null || this.volumeCount > 1; }
    /**
     * 默认密码的 UTF-8 字符串表示（未设置时返回 null）；赋值等价于 setPassword()。
     * @returns 按 UTF-8 解码的默认密码；未设置时为 null。
     */
    public get password(): string | null {
        return this.#passwordBytes ? UTF8_DECODER.decode(this.#passwordBytes) : null;
    }
    /**
     * 默认密码设置器；赋值等同于调用 setPassword，用于解密已有条目或作为后续新建条目的加密密码。
     * @param value 新密码输入；null 或 undefined 表示清除密码。
     */
    public set password(value: ZipPassword | null | undefined) {
        this.#passwordBytes = normalizePassword(value);
    }
    /**
     * 归档注释（UTF-8 解码）；赋值会覆盖注释字节。
     * @returns 归档级注释文本。
     */
    public get comment(): string {
        return UTF8_DECODER.decode(this.#commentBytes);
    }
    /**
     * 归档注释设置器；仅 Create/Update 模式可写，UTF-8 编码不得超过 65535 字节。
     * @param value 新的归档注释文本；UTF-8 编码最长 65535 字节。
     */
    public set comment(value: string) {
        if (this.#closed)
            throw new Error("ZIP 归档已关闭。");
        if (this.#mode === ZipArchiveMode.read)
            throw new EvalError("只读 ZIP 归档不支持修改注释。");
        if (typeof value !== "string")
            throw new TypeError("“value”必须是字符串。");
        const bytes = utf8Encode(value);
        if (bytes.length > UINT16_MAX)
            throw new RangeError("ZIP 归档注释（UTF-8）不能超过 65535 字节。");
        this.#commentBytes = bytes;
    }
    /**
     * 设置默认密码（读取已加密条目或为后续新建条目加密）；可用于切换密码后重试。
     * @param password 新的归档默认密码；null 或 undefined 表示清除。
     * @returns 默认密码已更新的当前归档。
     */
    public setPassword(password?: ZipPassword | null): this {
        this.#passwordBytes = normalizePassword(password);
        return this;
    }
    /**
     * 加密归档：Create/Update 模式下重新加密现有未删除条目，并设置后续新建条目的默认加密方式；Read 模式下仅设置解密密码。默认使用 AES-256。
     * Update 模式下若现有条目为证书/组合模式，会使用归档选项中的 privateKey 或密码先解密再按纯密码方式重新加密。
     * @param password 归档使用的密码，不能为空。
     * @param encryption 目标加密方式，默认 aes256。
     * @param aesVersion WinZip AES 版本（1 或 2）；省略时采用加密名称中的版本或默认 AE-2。
     * @returns 应用加密设置后的当前归档。
     */
    public encrypt(password: ZipPassword, encryption: ZipEncryptionInput = "aes256", aesVersion?: 1 | 2): this {
        const passwordBytes = normalizePassword(password);
        if (!passwordBytes)
            throw new Error("encrypt() 需要提供 password。");
        const resolved = normalizeEncryption(encryption, aesVersion);
        if (resolved.mode === "none")
            throw new RangeError("archive.encrypt() 的 encryption 不能为 none。");
        if (this.#mode === ZipArchiveMode.read) {
            this.#passwordBytes = passwordBytes;
            this.#defaultEncryption = resolved;
            return this;
        }
        this.#ensureOpenForWrite();
        if (this.#streamingCreate) {
            this.#finalizeActiveWriters();
            const hasWritten = this.#entries.some(
                /**
                 * 判断条目是否已经流式写出。
                 * @param entry 待检查的公开条目。
                 * @returns 条目已有流式输出时为真。
                 */
                entry => entryRecords.get(entry)!.streamWritten
            );
            if (hasWritten) {
                this.#demoteStreamingCreateToMemory();
            }
            else {
                this.#passwordBytes = passwordBytes;
                this.#defaultEncryption = resolved;
                for (const entry of this.#entries) {
                    const record = entryRecords.get(entry)!;
                    record.encryptionMode = resolved.mode;
                    record.aesStrength = resolved.strength;
                    record.aesVersion = resolved.aesVersion;
                    record.passwordBytes = passwordBytes.slice();
                    record.saltBytes = null;
                    record.strongRecipients = null;
                    record.strongCertificate = false;
                    record.strongPassword = strongBits(resolved.mode) !== null;
                    record.strongExtraData = null;
                    record.dirty = true;
                }
                return this;
            }
        }
        this.#finalizeActiveWriters();
        const datas: Uint8Array[] = [];
        for (const entry of this.#entries) {
            const record = entryRecords.get(entry)!;
            datas.push(record.origin === "new" ? (record.uncompressedData ?? new Uint8Array(0)) : this.#getEntryData(record));
        }
        this.#passwordBytes = passwordBytes;
        this.#defaultEncryption = resolved;
        for (let i = 0; i < this.#entries.length; i++) {
            const record = entryRecords.get(this.#entries[i])!;
            record.encryptionMode = resolved.mode;
            record.aesStrength = resolved.strength;
            record.aesVersion = resolved.aesVersion;
            record.passwordBytes = passwordBytes.slice();
            record.saltBytes = null;
            record.strongRecipients = null;
            record.strongCertificate = false;
            record.strongPassword = strongBits(resolved.mode) !== null;
            record.strongExtraData = null;
            this.#prepareEntryData(record, datas[i]);
        }
        return this;
    }
    /**
     * 按完整名称精确查找未删除条目；名称不匹配时返回 undefined。
     * @param name 要精确查找的条目完整名称（使用 “/” 分隔）。
     * @returns 名称匹配的条目；不存在时为 undefined。
     */
    public getEntry(name: string): ZipArchiveEntry | undefined {
        return this.#entriesByName.get(name);
    }
    /**
     * 在 Create/Update 模式下创建新条目；可传入压缩级别快捷值或 ZipEntryOptions 对象，重名时抛出错误。
     * @param name 新条目的完整名称；目录条目以 “/” 结尾。
     * @param compressionLevelOrOptions 压缩级别快捷值，或条目元数据、压缩与加密选项对象。
     * @param options 附加条目选项；与前一选项对象或级别参数合并。
     * @returns 已加入归档、可继续写入内容的新条目。
     */
    public createEntry(name: string, compressionLevelOrOptions?: CompressionLevelInput | ZipEntryOptions, options?: ZipEntryOptions): ZipArchiveEntry {
        this.#ensureOpenForWrite();
        const fullName = normalizeEntryName(name);
        if (this.#entriesByName.has(fullName)) {
            throw new Error(`ZIP 条目已存在：${fullName}`);
        }
        const isDirectory = fullName.endsWith("/");
        const resolved = resolveCreateOptions(
            isDirectory,
            compressionLevelOrOptions,
            options,
            this.#defaultEncryption,
            this.#passwordBytes,
            this.#defaultSalt,
            this.#defaultRecipients,
            this.#privateKey
        );
        const dos = dateToDos(resolved.lastWriteTime);
        const record: EntryRecord = {
            /** 条目在归档内的完整路径名称（使用 “/” 分隔）。 */
            fullName,
            /** 名称是否以 “/” 结尾、代表目录条目。 */
            isDirectory,
            /** 条目实际使用的 ZIP 压缩方法：0 为 Store，8 为 Deflate。 */
            compressionMethod: resolved.method,
            /** ZIP 头中记录的原始压缩方法（AES 条目为 99）。 */
            headerCompressionMethod: resolved.method,
            /** 中央目录记录的 ZIP 通用标志位。 */
            flags: FLAG_UTF8,
            /** 修改时间的 DOS 时间字段。 */
            dosTime: dos.time,
            /** 修改日期的 DOS 日期字段。 */
            dosDate: dos.date,
            /** 条目的最后修改时间。 */
            lastWriteTime: resolved.lastWriteTime,
            /** 未压缩数据的 CRC32 校验值。 */
            crc32: 0,
            /** 压缩数据在归档中占用的字节数（加密条目含加密开销）。 */
            compressedSize: 0,
            /** 条目未压缩数据的字节长度。 */
            uncompressedSize: 0,
            /** 本地文件头相对起始卷的字节偏移。 */
            localHeaderOffset: 0,
            /** 条目本地头所在卷号。 */
            diskStart: 0,
            /** 本地文件头中的通用标志位。 */
            localFlags: FLAG_UTF8,
            /** 本地文件头中记录的 CRC32。 */
            localCrc: 0,
            /** 本地文件头中记录的压缩大小（可能为 ZIP64 占位值）。 */
            localCompressedSize: 0,
            /** 本地文件头中记录的未压缩大小（可能为 ZIP64 占位值）。 */
            localUncompressedSize: 0,
            /** 条目已读取的原始压缩或加密负载；尚未从源加载时为 null。 */
            rawCompressed: null,
            /** 已提交条目的未压缩数据内存副本；尚未准备时为 null。 */
            uncompressedData: null,
            /** 条目内容或元数据是否已改动、需要在关闭时重新编码。 */
            dirty: true,
            /** 条目来自新建操作（new）还是已读取归档（existing）。 */
            origin: "new",
            /** 条目用于压缩的级别配置。 */
            level: resolved.level,
            /** ZIP 内部属性字段。 */
            internalAttributes: 0,
            /** ZIP 外部属性（含 Unix 权限位与目录标志）。 */
            externalAttributes: defaultExternalAttributes(isDirectory),
            /** ZIP 注释的原始 UTF-8 字节内容。 */
            commentBytes: resolved.commentBytes,
            /** 该条目是否已在归档中被标记删除。 */
            deleted: false,
            /** 该条目当前已打开、尚未最终提交或取消的写入流。 */
            activeWriter: null,
            /** 该结构是否使用了 ZIP64 扩展格式。 */
            zip64: this.#forceZip64,
            /** 条目当前配置的加密方式。 */
            encryptionMode: resolved.encryption.mode,
            /** 条目 AES 强度编号：0 非 AES，1/2/3 对应 128/192/256 位。 */
            aesStrength: resolved.encryption.strength,
            /** 条目 WinZip AES 版本编号。 */
            aesVersion: resolved.encryption.aesVersion,
            /** 条目加密或解密所用密码字节；未设置时为 null。 */
            passwordBytes: resolved.passwordBytes,
            /** 条目选用的固定 AES salt；为 null 时随机生成。 */
            saltBytes: resolved.saltBytes,
            /** SES 证书模式的已解析接收者列表；纯密码强加密或尚未解析的既有条目为 null。 */
            strongRecipients: resolved.strongRecipients,
            /** 该条目可用于证书解密或 Update 重写的 RSA 私钥；未提供时为 null。 */
            strongPrivateKey: resolved.strongPrivateKey,
            /** 该条目是否采用 SES 证书接收者模式（仅证书或密码+证书组合模式）。 */
            strongCertificate: resolved.strongCertificate,
            /** SES 强加密是否声明允许密码解密（纯密码强加密或组合模式为 true，仅证书模式为 false）。 */
            strongPassword: resolved.strongPassword,
            /** 既有证书条目的原始 0x0017 扩展负载（不含四字节字段头），用于 Update 未修改时原样保留 SRList。 */
            strongExtraData: null,
            /** ZipCrypto 解密时是否应使用时间校验字节（存在 bit 3 描述符时）。 */
            zipCryptoTimeCheck: false,
            /** 本地文件中保留的未知扩展字段。 */
            localUnknownExtras: [],
            /** 中央目录中保留的未知扩展字段。 */
            centralUnknownExtras: [],
            /** 调用方预先声明的未压缩大小；未知时为 null。 */
            expectedUncompressedSize: resolved.expectedUncompressedSize,
            /** 是否因条目级选项强制对该条目使用 ZIP64。 */
            entryForceZip64: resolved.entryForceZip64,
            /** 条目是否可直接从源归档按范围读取而未完全载入内存。 */
            sourceBacked: false,
            /** 该条目是否已经通过流式路径写出过数据。 */
            streamWritten: false,
            /** 该流式条目已写出的本地头是否使用 ZIP64。 */
            streamHeaderZip64: false,
            /** 流式条目是否使用 DataDescriptor 延后写尺寸和 CRC。 */
            streamUseDescriptor: false,
            /** 流式创建时写出的本地文件头字节，便于回填或中央目录复用。 */
            streamLocalHeader: null,
            /** 流式本地头中 ZIP64 大小字段的偏移。 */
            streamLocalZip64Offset: -1,
            /** 流式条目实际写出的“解压所需版本”字段值。 */
            streamVersionNeeded: 0,
            /** 写出该条目中央目录项时声明的解压所需版本。 */
            versionNeeded: 20,
            /** 条目压缩数据在随机访问源中的绝对偏移；未定位时为 null。 */
            sourceDataOffset: null,
            /** 条目记录所对应的公开 ZipArchiveEntry 实例。 */
            entry: undefined as unknown as ZipArchiveEntry,
            /**
             * 条目初始化前禁止打开内容流。
             * @returns 不会正常返回，始终抛出条目未初始化错误。
             */
            openStream: () => { throw new Error("ZIP 条目尚未初始化。"); },
            /**
             * 条目初始化前禁止删除条目。
             * @returns 不会正常返回，始终抛出条目未初始化错误。
             */
            deleteSelf: () => { throw new Error("ZIP 条目尚未初始化。"); },
            /**
             * 条目初始化前禁止更改加密方式。
             * @returns 不会正常返回，始终抛出条目未初始化错误。
             */
            encryptSelf: () => { throw new Error("ZIP 条目尚未初始化。"); },
            /**
             * 条目初始化前禁止设置密码。
             * @returns 不会正常返回，始终抛出条目未初始化错误。
             */
            setPasswordSelf: () => { throw new Error("ZIP 条目尚未初始化。"); }
        };
        const entry = new ZipArchiveEntry(record);
        record.entry = entry;
        entryRecords.set(entry, record);
        /**
         * 按归档模式打开当前条目。
         * @param password 本次解密使用的可选密码。
         * @returns 该条目的内容流。
         */
        record.openStream = (password?: ZipPassword) => this.#openEntry(record, password);
        /**
         * 删除当前条目并同步归档索引。
         */
        record.deleteSelf = () => this.#deleteEntry(record);
        /**
         * 将条目加密配置交给归档处理。
         * @param password 条目密码。
         * @param encryption 目标加密方式。
         * @param aesVersion 可选的 WinZip AES 版本。
         * @param salt 可选的盐值字节。
         * @returns 更新配置后的条目。
         */
        record.encryptSelf = (password, encryption, aesVersion, salt) => this.#encryptEntry(record, password, encryption, aesVersion, salt);
        /**
         * 设置或清除当前条目的密码。
         * @param password 新密码，省略或传入 null 表示清除。
         * @returns 密码更新后的条目。
         */
        record.setPasswordSelf = (password) => this.#setEntryPassword(record, password);
        this.#entries.push(entry);
        this.#entriesByName.set(fullName, entry);
        return entry;
    }
    /**
     * 便捷添加一个条目：规范化名称与数据、删除同名旧条目、创建新条目并一次写入提交，返回该条目。
     * @param name 新条目完整名称；目录条目以 “/” 结尾。
     * @param data 条目未压缩内容：字符串按 UTF-8 编码，二进制输入会被复制。
     * @param compressionLevelOrOptions 压缩级别快捷值，或条目元数据、压缩与加密选项对象。
     * @param options 附加条目选项；与前一选项对象或级别参数合并。
     * @returns 已写入指定内容的新条目。
     */
    public addEntry(name: string, data: ZipEntryData, compressionLevelOrOptions?: CompressionLevelInput | ZipEntryOptions, options?: ZipEntryOptions): ZipArchiveEntry {
        this.#ensureOpenForWrite();
        const fullName = normalizeEntryName(name);
        const bytes = normalizeEntryData(data);
        const existing = this.getEntry(fullName);
        if (existing)
            this.#deleteEntry(entryRecords.get(existing)!);
        const entry = this.createEntry(fullName, compressionLevelOrOptions, options);
        const record = entryRecords.get(entry)!;
        if (this.#streamingCreate) {
            const dataCrc = crc32(bytes);
            this.#finalizeStreamingWriter();
            const writer = this.#newStreamingWriter(record, bytes.length, dataCrc);
            record.activeWriter = writer;
            this.#activeStreamingWriter = writer;
            try {
                writer.start();
                writer.write(bytes, 0, bytes.length);
                writer.finalize();
            }
            catch (error) {
                if (record.activeWriter === writer)
                    record.activeWriter = null;
                if (this.#activeStreamingWriter === writer)
                    this.#activeStreamingWriter = null;
                writer.cancel();
                throw error;
            }
            return entry;
        }
        this.#prepareEntryData(record, bytes);
        return entry;
    }
    /**
     * 关闭归档。Create/Update 模式会先提交所有条目并写出完整 ZIP/各分卷；
     * leaveOpen 为 false 时同时关闭所有输入/输出流。可重复调用。
     */
    public close(): void {
        if (this.#closed)
            return;
        let failure: unknown = null;
        try {
            if (this.#mode === ZipArchiveMode.create && this.#streamingCreate) {
                this.#closeStreamingCreate();
            }
            else if (this.#mode === ZipArchiveMode.update && this.#streamingUpdate) {
                this.#closeStreamingUpdate();
            }
            else if (this.#mode === ZipArchiveMode.create || this.#mode === ZipArchiveMode.update) {
                this.#finalizeActiveWriters();
                const volumes = this.#serializeVolumes();
                this.#outputVolumes = volumes;
                if (this.#singleStream) {
                    const flat = volumes.length === 1 ? volumes[0] : concatChunks(volumes);
                    this.#writeToStream(this.#singleStream, flat);
                }
                else {
                    const targets = this.#targetStreams.length > 0 ? this.#targetStreams : this.#autoTargetStreams;
                    if (targets.length > 0) {
                        if (targets.length < volumes.length) {
                            throw new Error(`分卷输出需要 ${volumes.length} 个目标流，但仅提供了 ${targets.length} 个。`);
                        }
                        for (let i = 0; i < volumes.length; i++) {
                            this.#writeToStream(targets[i], volumes[i]);
                        }
                    }
                }
            }
        }
        catch (error) {
            failure = error;
        }
        finally {
            this.#closed = true;
            if (!this.#leaveOpen) {
                const streams = this.#collectAllStreams();
                for (const stream of streams) {
                    try {
                        stream.close();
                    }
                    catch (error) {
                        if (failure === null)
                            failure = error;
                    }
                }
            }
        }
        for (const entry of this.#entries) detachEntry(entryRecords.get(entry)!);
        this.#activeStreamingWriter = null;
        this.#passwordBytes = this.#defaultSalt = null;
        this.#privateKey = this.#defaultRecipients = null;
        this.#sourceStreams = this.#autoTargetStreams = this.#targetStreams = [];
        this.#singleStream = null;
        // 仅保留 volumes 和 stream 公共接口仍需要的可读结果，不保留更新用的输入副本。
        if (this.#mode !== ZipArchiveMode.read) {
            this.#source = null;
            this.#inputVolumes = [];
            if (this.#outputVolumes.length || failure !== null) this.#streamOutput = null;
        }
        if (failure !== null) throw failure;
    }
    /**
     * 异步关闭归档；当前实现直接调用同步 close() 完成条目提交、尾部写出与流清理。
     * @returns 归档完成关闭后兑现的 Promise。
     */
    public async closeAsync(): Promise<void> {
        this.close();
    }
    /** close() 的别名（.NET 风格）。 */
    public dispose(): void {
        this.close();
    }
    /** 支持显式资源管理（using）的释放入口，等价于 close()。 */
    public [Symbol.dispose](): void {
        this.close();
    }
    /**
     * 收集归档持有的全部不重复基础流，供 leaveOpen 为 false 时统一关闭。
     * @returns 移除重复引用后的基础流列表。
     */
    #collectAllStreams(): Stream[] {
        const result: Stream[] = [];
        /**
         * 把非空且未加入结果的流去重后追加到收集列表。
         * @param stream 目标基础流。
         */
        const add = (stream: Stream | null | undefined): void => {
            if (stream && !result.includes(stream))
                result.push(stream);
        };
        for (const stream of this.#sourceStreams)
            add(stream);
        add(this.#singleStream);
        for (const stream of this.#targetStreams)
            add(stream);
        for (const stream of this.#autoTargetStreams)
            add(stream);
        return result;
    }
    /**
     * 把完整字节写入选定输出流；可定位时从开头覆盖并截断到新长度，最后刷新。
     * @param stream 目标基础流。
     * @param bytes 待解析、转换或写入的字节序列。
     */
    #writeToStream(stream: Stream, bytes: Uint8Array): void {
        if (!stream.canWrite)
            throw new EvalError("ZIP 输出流不支持写入。");
        if (stream.canSeek)
            stream.seek(0, SeekOrigin.begin);
        stream.write(bytes, 0, bytes.length);
        if (stream.canSeek)
            stream.setLength(bytes.length);
        stream.flush();
    }
    /**
     * 为指定条目记录创建流式写入器，绑定当前分卷输出宿主及可选已知大小/CRC。
     * @param record 归档内部维护的条目可变记录。
     * @param knownUncompressedSize 调用方预先已知的未压缩大小；未知时为 null。
     * @param knownCrc 调用方预先已知的未压缩数据 CRC32；未知时为 null。
     * @returns 绑定当前分卷输出的新条目写入器。
     */
    #newStreamingWriter(record: EntryRecord, knownUncompressedSize: number | null, knownCrc: number | null): StreamingEntryWriteStream {
        const output = this.#streamOutput;
        if (!output)
            throw new Error("ZIP 流式输出尚未初始化。");
        return new StreamingEntryWriteStream(record, this.#makeOutputHost(output), knownUncompressedSize, knownCrc);
    }
    /**
     * 把分卷输出器包装为流式 ZIP 创建宿主，暴露原始写入、原子写入、回填、支持探测与刷新。
     * @param output 分卷输出路由器。
     * @returns 向条目写入器提供写入、回填和刷新能力的宿主对象。
     */
    #makeOutputHost(output: SplitVolumeOutput): StreamingCreateHost {
        return {
            /** 是否要求所有结构强制使用 ZIP64 格式。 */
            forceZip64: this.#forceZip64,
            /** 当前输出是否启用中央目录加密（本地头需掩码并跟随全零描述符）。 */
            centralDirectoryEncrypted: this.#centralDirectoryEncrypted,
            /**
             * 为本次本地头分配序号并递增计数。
             * @returns 当前掩码文件名使用的序号。
             */
            nextLocalSequence: () => this.#nextLocalSequence++,
            /**
             * 写出允许跨卷拆分的字节。
             * @param bytes 待写入的负载片段。
             */
            writeRaw: bytes => output.writeStream(bytes),
            /**
             * 保证整条 ZIP 记录位于同一卷。
             * @param bytes 不可跨卷拆分的记录字节。
             * @returns 记录所在卷号和起始偏移。
             */
            writeAtomic: bytes => output.writeAtomic(bytes),
            /**
             * 按卷内坐标回填已输出的字段。
             * @param disk 从零开始的卷号。
             * @param offset 卷内起始字节偏移。
             * @param bytes 用于覆盖原内容的新字节。
             */
            patchRaw: (disk, offset, bytes) => output.patch(disk, offset, bytes),
            /**
             * 查询当前输出是否支持回填。
             * @returns 可回填已写记录时为真。
             */
            canPatch: () => output.canPatch,
            /**
             * 刷新已使用的分卷目标流。
             */
            flushTarget: () => output.flush()
        };
    }
    /** 把已开始流式写出的归档降级为内存重写路径，以便调整加密配置并重新编码已写条目。 */
    #demoteStreamingCreateToMemory(): void {
        if (!this.#streamingCreate)
            return;
        const output = this.#streamOutput;
        if (!output) {
            this.#streamingCreate = false;
            return;
        }
        const snapshot = output.snapshotVolumes();
        if (snapshot === null) {
            throw new Error("当前不可定位的输出流无法在写入后重新加密条目；请在写入前设置加密选项。");
        }
        const hasWritten = this.#entries.some(
            /**
             * 判断条目是否已经流式写出。
             * @param entry 待检查的公开条目。
             * @returns 条目已有流式输出时为真。
             */
            entry => entryRecords.get(entry)!.streamWritten
        );
        if (hasWritten) {
            const source = new RandomAccessSource(snapshot.map(
                /**
                 * 将内存卷包装为随机访问源描述。
                 * @param bytes 单卷快照字节。
                 * @returns 包含该卷长度和原始字节的源描述。
                 */
                bytes => ({
                    /** 在当前分卷内的字节偏移量。 */
                    offset: 0,
                    /** 输入卷快照的字节长度。 */
                    length: bytes.length,
                    /** 该卷对应的源流；内存卷时为 null。 */
                    stream: null,
                    /** 当前输入卷对应的内存字节。 */
                    bytes
                })
            ));
            for (const entry of this.#entries) {
                const record = entryRecords.get(entry)!;
                if (!record.streamWritten)
                    continue;
                const password = this.#resolvePassword(record);
                const stream = createSourceEntryReadStream(record, source, source.size, password, this.#resolvePrivateKey(record), this.#centralDirectoryEncrypted);
                const chunks: Uint8Array[] = [];
                const buffer = new Uint8Array(65536);
                try {
                    while (true) {
                        const n = stream.read(buffer, 0, buffer.length);
                        if (n <= 0)
                            break;
                        chunks.push(buffer.slice(0, n));
                    }
                }
                finally {
                    stream[Symbol.dispose]();
                }
                const data = concatChunks(chunks);
                record.uncompressedData = data;
                record.expectedUncompressedSize = data.length;
                record.origin = "new";
                record.streamWritten = false;
                record.rawCompressed = null;
                record.dirty = true;
                record.activeWriter = null;
                record.localUnknownExtras = [];
                record.centralUnknownExtras = [];
                record.localHeaderOffset = 0;
                record.streamLocalHeader = null;
                record.streamUseDescriptor = false;
                record.streamHeaderZip64 = false;
            }
        }
        if (this.#singleStream !== null) {
            if (this.#singleStream.canSeek) {
                this.#singleStream.seek(0, SeekOrigin.begin);
                this.#singleStream.setLength(0);
            }
        }
        else {
            const used = output.usedVolumeCount;
            for (let disk = 0; disk < used && disk < this.#targetStreams.length; disk++) {
                const target = this.#targetStreams[disk];
                if (target.canSeek) {
                    target.seek(0, SeekOrigin.begin);
                    target.setLength(0);
                }
            }
        }
        this.#streamingCreate = false;
        this.#streamOutput = null;
        this.#activeStreamingWriter = null;
    }
    /** 完成当前活动流式写入器，确保块数据、最终尾块与描述符全部写出。 */
    #finalizeStreamingWriter(): void {
        const writer = this.#activeStreamingWriter;
        this.#activeStreamingWriter = null;
        if (writer)
            writer.finalize();
    }
    /** 确认归档未关闭且处于可写模式（Create/Update），否则抛出错误。 */
    #ensureOpenForWrite(): void {
        if (this.#closed)
            throw new Error("ZIP 归档已关闭。");
        if (this.#mode === ZipArchiveMode.read)
            throw new EvalError("只读 ZIP 归档不支持修改。");
    }
    /**
     * 设置或清除指定条目的密码字节并返回公开条目对象。
     * @param record 归档内部维护的条目可变记录。
     * @param password 条目级新密码；null 或 undefined 表示清除。
     * @returns 更新密码后的公开条目对象。
     */
    #setEntryPassword(record: EntryRecord, password?: ZipPassword | null): ZipArchiveEntry {
        record.passwordBytes = normalizePassword(password);
        return record.entry;
    }
    /**
     * 更改单个条目的加密配置：只读模式仅更新密码；可写模式按需降级或重新准备条目数据。
     * @param record 要修改加密配置的条目记录。
     * @param password 加密或解密密码，不能为空。
     * @param encryption 目标加密方式，默认 aes256。
     * @param aesVersion WinZip AES 版本（1 或 2）；省略时由加密名称或默认值决定。
     * @param salt 可选的固定 AES salt；仅 WinZip AES 使用。
     * @returns 更改加密设置后的公开条目对象。
     */
    #encryptEntry(record: EntryRecord, password: ZipPassword, encryption: ZipEncryptionInput = "aes256", aesVersion?: 1 | 2, salt?: Uint8Array): ZipArchiveEntry {
        if (this.#closed)
            throw new Error("ZIP 归档已关闭。");
        if (record.deleted)
            throw new Error("ZIP 条目已删除。");
        const passwordBytes = normalizePassword(password);
        if (!passwordBytes)
            throw new Error("encrypt() 需要提供 password。");
        const resolved = normalizeEncryption(encryption, aesVersion);
        if (resolved.mode === "none")
            throw new RangeError("entry.encrypt() 的 encryption 不能为 none。");
        if (this.#mode === ZipArchiveMode.read) {
            record.passwordBytes = passwordBytes;
            return record.entry;
        }
        this.#ensureOpenForWrite();
        if (record.activeWriter)
            record.activeWriter.finalize();
        if (this.#streamingCreate && !record.streamWritten) {
            let saltBytes: Uint8Array | null = null;
            if (isAesEncryption(resolved.mode) && salt) {
                const keyLength = keyLengthForStrength(resolved.strength);
                const saltLength = saltLengthForStrength(resolved.strength);
                if (salt.length !== saltLength)
                    throw new RangeError(`AES-${keyLength * 8} 的 salt 长度必须是 ${saltLength} 字节。`);
                saltBytes = salt.slice();
            }
            record.encryptionMode = resolved.mode;
            record.aesStrength = resolved.strength;
            record.aesVersion = resolved.aesVersion;
            record.passwordBytes = passwordBytes;
            record.saltBytes = saltBytes;
            record.strongRecipients = null;
            record.strongCertificate = false;
            record.strongPassword = strongBits(resolved.mode) !== null;
            record.strongExtraData = null;
            record.dirty = true;
            return record.entry;
        }
        if (this.#streamingCreate) {
            this.#demoteStreamingCreateToMemory();
        }
        const data = record.origin === "new"
            ? (record.uncompressedData ?? new Uint8Array(0))
            : this.#getEntryData(record);
        let saltBytes: Uint8Array | null = null;
        if (isAesEncryption(resolved.mode) && salt) {
            const keyLength = keyLengthForStrength(resolved.strength);
            const saltLength = saltLengthForStrength(resolved.strength);
            if (salt.length !== saltLength)
                throw new RangeError(`AES-${keyLength * 8} 的 salt 长度必须是 ${saltLength} 字节。`);
            saltBytes = salt.slice();
        }
        record.encryptionMode = resolved.mode;
        record.aesStrength = resolved.strength;
        record.aesVersion = resolved.aesVersion;
        record.passwordBytes = passwordBytes;
        record.saltBytes = saltBytes;
        record.strongRecipients = null;
        record.strongCertificate = false;
        record.strongPassword = strongBits(resolved.mode) !== null;
        record.strongExtraData = null;
        this.#prepareEntryData(record, data);
        return record.entry;
    }
    /**
     * 从完整内存输入卷解析 EOCD、中央目录、各本地文件头及扩展字段，载入条目与归档注释。
     * @param volumes 按卷顺序提供的内存字节数组。
     */
    #loadVolumes(volumes: Uint8Array[]): void {
        if (volumes.length === 0)
            throw new Error("ZIP 输入卷不能为空。");
        const volumeOffsets: number[] = [];
        let totalLength = 0;
        for (const volume of volumes) {
            volumeOffsets.push(totalLength);
            totalLength += volume.length;
            if (!Number.isSafeInteger(totalLength))
                throw new RangeError("ZIP 分卷总大小超出安全整数范围。");
        }
        const data = concatChunks(volumes, totalLength);
        const end = parseZipEndRecords(data, volumeOffsets);
        this.#inputVolumes = volumes.map(
            /**
             * 保存原卷的独立快照。
             * @param volume 输入卷字节。
             * @returns 可在归档内保留的卷副本。
             */
            volume => volume.slice()
        );
        this.#zip64Used = end.zip64;
        const cdGlobalStart = volumeOffsets[end.centralDirectoryDisk] + end.centralDirectoryOffset;
        const cdGlobalEnd = cdGlobalStart + end.centralDirectorySize;
        if (cdGlobalEnd > data.length || cdGlobalEnd > end.eocdOffset) {
            throw new Error("无效的 ZIP 数据：中央目录超出范围。");
        }
        this.#centralDirectoryStart = cdGlobalStart;
        this.#centralDirectorySize = end.centralDirectorySize;
        this.#centralDirectoryEnd = cdGlobalEnd;
        const sourceEncrypted = end.encryptedDirectory !== undefined;
        let centralBytes: Uint8Array = data;
        let centralPosition = cdGlobalStart;
        let centralLimit = cdGlobalEnd;
        if (sourceEncrypted) {
            this.#sourceCentralDirectoryEncrypted = true;
            this.#centralDirectoryEncrypted = true;
            const encrypted = data.slice(cdGlobalStart, cdGlobalEnd);
            const decoded = decodeCentralDirectory(encrypted, end.encryptedDirectory!, {
                /** 向加密处理器传递的可选口令。 */
                password: this.#passwordBytes ?? undefined,
                /** 用于解密证书接收者数据的私钥。 */
                privateKey: this.#privateKey ?? undefined
            });
            centralBytes = decoded.plain;
            centralPosition = 0;
            centralLimit = centralBytes.length;
        }
        if (end.totalEntries > Math.floor((sourceEncrypted ? centralBytes.length : end.centralDirectorySize) / 46)) {
            throw new Error("无效的 ZIP 数据：中央目录条目数超过其容量。");
        }
        const commentStart = end.eocdOffset + 22;
        const commentLength = readUint16LE(data, end.eocdOffset + 20);
        this.#commentBytes = data.slice(commentStart, commentStart + commentLength);
        let position = centralPosition;
        for (let index = 0; index < end.totalEntries; index++) {
            if (position + 46 > centralLimit)
                throw new Error("无效的 ZIP 数据：中央目录不完整。");
            if (readUint32LE(centralBytes, position) !== SIG_CENTRAL_DIRECTORY) {
                throw new Error("无效的 ZIP 数据：中央目录签名错误。");
            }
            const flags = readUint16LE(centralBytes, position + 8);
            const headerMethod = readUint16LE(centralBytes, position + 10);
            const dosTime = readUint16LE(centralBytes, position + 12);
            const dosDate = readUint16LE(centralBytes, position + 14);
            const entryCrc = readUint32LE(centralBytes, position + 16);
            const compressedField = readUint32LE(centralBytes, position + 20);
            const uncompressedField = readUint32LE(centralBytes, position + 24);
            const nameLength = readUint16LE(centralBytes, position + 28);
            const extraLength = readUint16LE(centralBytes, position + 30);
            const entryCommentLength = readUint16LE(centralBytes, position + 32);
            const diskStartField = readUint16LE(centralBytes, position + 34);
            const internalAttributes = readUint16LE(centralBytes, position + 36);
            const externalAttributes = readUint32LE(centralBytes, position + 38);
            const localOffsetField = readUint32LE(centralBytes, position + 42);
            const nameStart = position + 46;
            const nameEnd = nameStart + nameLength;
            const extraEnd = nameEnd + extraLength;
            const commentEnd = extraEnd + entryCommentLength;
            if (commentEnd > centralLimit)
                throw new Error("无效的 ZIP 数据：中央目录条目超出范围。");
            if (nameLength === 0)
                throw new Error("无效的 ZIP 数据：条目名称为空。");
            const centralExtraList = parseExtraFieldList(centralBytes.slice(nameEnd, extraEnd), "中央目录");
            const centralExtraFields = extraFieldMap(centralExtraList);
            const zip64 = resolveZip64Central(centralExtraFields.get(EXTRA_ZIP64), uncompressedField, compressedField, localOffsetField, diskStartField);
            if (zip64.used) {
                this.#zip64Used = true;
            }
            const compressedSize = zip64.compressedSize;
            const uncompressedSize = zip64.uncompressedSize;
            const localHeaderOffset = zip64.localHeaderOffset;
            const diskStart = zip64.diskStart;
            const aesExtraRaw = centralExtraFields.get(EXTRA_AES);
            const aesExtra = headerMethod === METHOD_AES && aesExtraRaw ? parseAesExtra(aesExtraRaw) : null;
            let actualMethod = headerMethod;
            let encryptionMode: ZipEncryption = "none";
            let aesStrength: 0 | 1 | 2 | 3 = 0;
            let aesVersion: 0 | 1 | 2 = 0;
            const strong = centralStrongMode(flags, readUint16LE(centralBytes, position + 6), headerMethod, centralExtraList);
            if (strong)
                encryptionMode = strong.mode;
            else if (headerMethod === METHOD_AES && aesExtra) {
                actualMethod = aesExtra.compressionMethod;
                aesStrength = aesExtra.strength;
                aesVersion = aesExtra.version;
                encryptionMode = strengthToMode(aesExtra.strength);
            }
            else if (headerMethod !== METHOD_AES && (flags & FLAG_ENCRYPTED) !== 0) {
                encryptionMode = "zipcrypto";
            }
            const centralUnknownExtras = preserveUnknownExtras(centralExtraList, encryptionMode !== "none" && isAesEncryption(encryptionMode));
            if (diskStart >= volumeOffsets.length) {
                throw new Error("无效的 ZIP 数据：条目起始磁盘号超出范围。");
            }
            const localGlobalOffset = volumeOffsets[diskStart] + localHeaderOffset;
            if (localGlobalOffset + 30 > data.length)
                throw new Error("无效的 ZIP 数据：本地文件头超出范围。");
            if (readUint32LE(data, localGlobalOffset) !== SIG_LOCAL_FILE) {
                throw new Error("无效的 ZIP 数据：本地文件头签名错误。");
            }
            const localFlags = readUint16LE(data, localGlobalOffset + 6);
            checkLocalStrong(flags, localFlags, readUint16LE(data, localGlobalOffset + 4), readUint16LE(data, localGlobalOffset + 8));
            const localMethod = readUint16LE(data, localGlobalOffset + 8);
            // 中央目录加密（archive 标志）或本地头 bit13 任一置位时，本地 method/CRC/大小字段均视为掩码。
            const localMasked = sourceEncrypted || (localFlags & FLAG_CENTRAL_DIRECTORY_ENCRYPTED) !== 0;
            if (!localMasked && localMethod !== headerMethod) {
                throw new Error("无效的 ZIP 数据：本地文件头与中央目录压缩方法不一致。");
            }
            const localNameLength = readUint16LE(data, localGlobalOffset + 26);
            const localExtraLength = readUint16LE(data, localGlobalOffset + 28);
            const localNameStart = localGlobalOffset + 30;
            const localExtraStart = localNameStart + localNameLength;
            const dataStart = localExtraStart + localExtraLength;
            let localCrc = entryCrc;
            let localCompressedSize = compressedSize;
            let localUncompressedSize = uncompressedSize;
            let localUnknownExtras: ExtraField[] = [];
            let localZip64Used = false;
            if (!localMasked) {
                localCrc = readUint32LE(data, localGlobalOffset + 14);
                localCompressedSize = readUint32LE(data, localGlobalOffset + 18);
                localUncompressedSize = readUint32LE(data, localGlobalOffset + 22);
                const localExtraList = parseExtraFieldList(data.slice(localExtraStart, dataStart), "本地文件头");
                const localExtraFields = extraFieldMap(localExtraList);
                localUnknownExtras = preserveUnknownExtras(localExtraList, encryptionMode !== "none" && isAesEncryption(encryptionMode));
                if (localCompressedSize === UINT32_MAX || localUncompressedSize === UINT32_MAX) {
                    const localZip64 = localExtraFields.get(EXTRA_ZIP64);
                    if (!localZip64)
                        throw new Error("ZIP64 条目本地文件头缺少 0x0001 extra 字段。");
                    let zpos = 0;
                    if (localUncompressedSize === UINT32_MAX) {
                        if (zpos + 8 > localZip64.length)
                            throw new Error("本地 ZIP64 extra 字段不完整。");
                        localUncompressedSize = readUint64LE(localZip64, zpos);
                        zpos += 8;
                    }
                    if (localCompressedSize === UINT32_MAX) {
                        if (zpos + 8 > localZip64.length)
                            throw new Error("本地 ZIP64 extra 字段不完整。");
                        localCompressedSize = readUint64LE(localZip64, zpos);
                        zpos += 8;
                    }
                    localZip64Used = true;
                }
            }
            const dataEnd = dataStart + compressedSize;
            if (dataStart > data.length || dataEnd > data.length || dataEnd > cdGlobalStart) {
                throw new Error("无效的 ZIP 数据：条目压缩数据超出范围。");
            }
            const nameBytes = centralBytes.slice(nameStart, nameEnd);
            const fullName = decodeFileName(nameBytes, flags);
            const commentBytes = centralBytes.slice(extraEnd, commentEnd);
            const lastWriteTime = dosToDate(dosTime, dosDate);
            const rawCompressed = compressedSize > 0 ? data.slice(dataStart, dataEnd) : new Uint8Array(0);
            const isDirectory = fullName.endsWith("/");
            const record: EntryRecord = {
                /** 条目在归档内的完整路径名称（使用 “/” 分隔）。 */
                fullName,
                /** 名称是否以 “/” 结尾、代表目录条目。 */
                isDirectory,
                /** 条目实际使用的 ZIP 压缩方法：0 为 Store，8 为 Deflate。 */
                compressionMethod: actualMethod,
                /** ZIP 头中记录的原始压缩方法（AES 条目为 99）。 */
                headerCompressionMethod: headerMethod,
                /** 中央目录记录的 ZIP 通用标志位。 */
                flags,
                /** 修改时间的 DOS 时间字段。 */
                dosTime,
                /** 修改日期的 DOS 日期字段。 */
                dosDate,
                /** 条目的最后修改时间。 */
                lastWriteTime,
                /** 未压缩数据的 CRC32 校验值。 */
                crc32: entryCrc,
                /** 压缩数据在归档中占用的字节数（加密条目含加密开销）。 */
                compressedSize,
                /** 条目未压缩数据的字节长度。 */
                uncompressedSize,
                /** 本地文件头相对起始卷的字节偏移。 */
                localHeaderOffset,
                /** 条目本地头所在卷号。 */
                diskStart,
                /** 本地文件头中的通用标志位。 */
                localFlags,
                /** 本地文件头中记录的 CRC32。 */
                localCrc,
                /** 本地文件头中记录的压缩大小（可能为 ZIP64 占位值）。 */
                localCompressedSize,
                /** 本地文件头中记录的未压缩大小（可能为 ZIP64 占位值）。 */
                localUncompressedSize,
                /** 条目已读取的原始压缩或加密负载；尚未从源加载时为 null。 */
                rawCompressed,
                /** 已提交条目的未压缩数据内存副本；尚未准备时为 null。 */
                uncompressedData: null,
                /** 条目内容或元数据是否已改动、需要在关闭时重新编码。 */
                dirty: false,
                /** 条目来自新建操作（new）还是已读取归档（existing）。 */
                origin: "existing",
                /** 条目用于压缩的级别配置。 */
                level: CompressionLevel.optimal,
                /** ZIP 内部属性字段。 */
                internalAttributes,
                /** ZIP 外部属性（含 Unix 权限位与目录标志）。 */
                externalAttributes: externalAttributes !== 0 ? externalAttributes : defaultExternalAttributes(isDirectory),
                /** ZIP 注释的原始 UTF-8 字节内容。 */
                commentBytes,
                /** 该条目是否已在归档中被标记删除。 */
                deleted: false,
                /** 该条目当前已打开、尚未最终提交或取消的写入流。 */
                activeWriter: null,
                /** 该结构是否使用了 ZIP64 扩展格式。 */
                zip64: zip64.used || localZip64Used,
                /** 条目当前配置的加密方式。 */
                encryptionMode,
                /** 条目 AES 强度编号：0 非 AES，1/2/3 对应 128/192/256 位。 */
                aesStrength,
                /** 条目 WinZip AES 版本编号。 */
                aesVersion,
                /** 条目加密或解密所用密码字节；未设置时为 null。 */
                passwordBytes: null,
                /** 条目选用的固定 AES salt；为 null 时随机生成。 */
                saltBytes: null,
                /** SES 证书模式的已解析接收者列表；纯密码强加密或尚未解析的既有条目为 null。 */
                strongRecipients: null,
                /** 该条目可用于证书解密或 Update 重写的 RSA 私钥；未提供时为 null。 */
                strongPrivateKey: this.#privateKey,
                /** 该条目是否采用 SES 证书接收者模式（仅证书或密码+证书组合模式）。 */
                strongCertificate: strong !== null && strong.info.certificates,
                /** SES 强加密是否声明允许密码解密（纯密码强加密或组合模式为 true，仅证书模式为 false）。 */
                strongPassword: strong !== null && strong.info.password,
                /** 既有证书条目的原始 0x0017 扩展负载（不含四字节字段头），用于 Update 未修改时原样保留 SRList。 */
                strongExtraData: strong !== null ? (centralExtraFields.get(EXTRA_STRONG)?.slice() ?? null) : null,
                /** ZipCrypto 解密时是否应使用时间校验字节（存在 bit 3 描述符时）。 */
                zipCryptoTimeCheck: encryptionMode === "zipcrypto" && ((((localMasked ? flags : (flags | localFlags))) & FLAG_DATA_DESCRIPTOR) !== 0),
                /** 本地文件中保留的未知扩展字段。 */
                localUnknownExtras,
                /** 中央目录中保留的未知扩展字段。 */
                centralUnknownExtras,
                /** 调用方预先声明的未压缩大小；未知时为 null。 */
                expectedUncompressedSize: null,
                /** 是否因条目级选项强制对该条目使用 ZIP64。 */
                entryForceZip64: false,
                /** 条目是否可直接从源归档按范围读取而未完全载入内存。 */
                sourceBacked: false,
                /** 该条目是否已经通过流式路径写出过数据。 */
                streamWritten: false,
                /** 该流式条目已写出的本地头是否使用 ZIP64。 */
                streamHeaderZip64: false,
                /** 流式条目是否使用 DataDescriptor 延后写尺寸和 CRC。 */
                streamUseDescriptor: false,
                /** 流式创建时写出的本地文件头字节，便于回填或中央目录复用。 */
                streamLocalHeader: null,
                /** 流式本地头中 ZIP64 大小字段的偏移。 */
                streamLocalZip64Offset: -1,
                /** 流式条目实际写出的“解压所需版本”字段值。 */
                streamVersionNeeded: 20,
                /** 写出该条目中央目录项时声明的解压所需版本。 */
                versionNeeded: 20,
                /** 条目压缩数据在随机访问源中的绝对偏移；未定位时为 null。 */
                sourceDataOffset: null,
                /** 条目记录所对应的公开 ZipArchiveEntry 实例。 */
                entry: undefined as unknown as ZipArchiveEntry,
                /**
                 * 条目初始化前禁止打开内容流。
                 * @returns 不会正常返回，始终抛出条目未初始化错误。
                 */
                openStream: () => { throw new Error("ZIP 条目尚未初始化。"); },
                /**
                 * 条目初始化前禁止删除条目。
                 * @returns 不会正常返回，始终抛出条目未初始化错误。
                 */
                deleteSelf: () => { throw new Error("ZIP 条目尚未初始化。"); },
                /**
                 * 条目初始化前禁止更改加密方式。
                 * @returns 不会正常返回，始终抛出条目未初始化错误。
                 */
                encryptSelf: () => { throw new Error("ZIP 条目尚未初始化。"); },
                /**
                 * 条目初始化前禁止设置密码。
                 * @returns 不会正常返回，始终抛出条目未初始化错误。
                 */
                setPasswordSelf: () => { throw new Error("ZIP 条目尚未初始化。"); }
            };
            if (record.zip64)
                this.#zip64Used = true;
            const entry = new ZipArchiveEntry(record);
            record.entry = entry;
            entryRecords.set(entry, record);
            /**
             * 按归档模式打开当前条目。
             * @param password 本次解密使用的可选密码。
             * @returns 该条目的内容流。
             */
            record.openStream = (password?: ZipPassword) => this.#openEntry(record, password);
            /**
             * 删除当前条目并同步归档索引。
             */
            record.deleteSelf = () => this.#deleteEntry(record);
            /**
             * 将条目加密配置交给归档处理。
             * @param password 条目密码。
             * @param encryption 目标加密方式。
             * @param aesVersionValue 可选的 WinZip AES 版本。
             * @param salt 可选的盐值字节。
             * @returns 更新配置后的条目。
             */
            record.encryptSelf = (password, encryption, aesVersionValue, salt) => this.#encryptEntry(record, password, encryption, aesVersionValue, salt);
            /**
             * 设置或清除当前条目的密码。
             * @param password 新密码，省略或传入 null 表示清除。
             * @returns 密码更新后的条目。
             */
            record.setPasswordSelf = (password) => this.#setEntryPassword(record, password);
            this.#entries.push(entry);
            if (!this.#entriesByName.has(fullName))
                this.#entriesByName.set(fullName, entry);
            position = commentEnd;
        }
        if (position > centralLimit)
            throw new Error("无效的 ZIP 数据：中央目录长度不匹配。");
    }
    /**
     * 从随机访问源解析 EOCD 与中央目录，建立不加载全部负载的只读条目记录。
     * @param source 供流式解析使用的随机访问源。
     */
    #loadStreamingSource(source: RandomAccessSource): void {
        const end = parseZipEndFromSource(source);
        this.#sourceVolumeCount = source.volumes.length;
        this.#zip64Used = end.zip64;
        const cdStart = source.volumes[end.centralDirectoryDisk].offset + end.centralDirectoryOffset;
        const cdEnd = cdStart + end.centralDirectorySize;
        if (cdEnd > source.size || cdEnd > end.eocdOffset) {
            throw new Error("无效的 ZIP 数据：中央目录超出范围。");
        }
        this.#centralDirectoryStart = cdStart;
        this.#centralDirectorySize = end.centralDirectorySize;
        this.#centralDirectoryEnd = cdEnd;
        const commentStart = end.eocdOffset + 22;
        const commentLength = readUint16LE(source.readAt(end.eocdOffset + 20, 2), 0);
        if (commentStart + commentLength > source.size)
            throw new Error("无效的 ZIP 数据：归档注释超出范围。");
        this.#commentBytes = source.readAt(commentStart, commentLength);
        this.#sourceCentralStart = cdStart;
        this.#sourceCentralDisk = end.centralDirectoryDisk;
        this.#sourceCentralOffset = end.centralDirectoryOffset;
        this.#sourceOriginalVolumeSizes = source.volumes.map(
            /**
             * 记录原地更新前各卷的长度。
             * @param volume 源卷描述。
             * @returns 该卷的原始字节长度。
             */
            volume => volume.length
        );
        const sourceEncrypted = end.encryptedDirectory !== undefined;
        if (sourceEncrypted) {
            this.#sourceCentralDirectoryEncrypted = true;
            this.#centralDirectoryEncrypted = true;
        }
        let centralData: Uint8Array;
        if (sourceEncrypted) {
            const encrypted = source.readAt(cdStart, end.centralDirectorySize);
            centralData = decodeCentralDirectory(encrypted, end.encryptedDirectory!, {
                /** 向加密处理器传递的可选口令。 */
                password: this.#passwordBytes ?? undefined,
                /** 用于解密证书接收者数据的私钥。 */
                privateKey: this.#privateKey ?? undefined
            }).plain;
        }
        else {
            centralData = source.readAt(cdStart, end.centralDirectorySize);
        }
        if (end.totalEntries > Math.floor(centralData.length / 46)) {
            throw new Error("无效的 ZIP 数据：中央目录条目数超过其容量。");
        }
        let position = 0;
        for (let index = 0; index < end.totalEntries; index++) {
            if (position + 46 > centralData.length)
                throw new Error("无效的 ZIP 数据：中央目录不完整。");
            if (readUint32LE(centralData, position) !== SIG_CENTRAL_DIRECTORY) {
                throw new Error("无效的 ZIP 数据：中央目录签名错误。");
            }
            const flags = readUint16LE(centralData, position + 8);
            const headerMethod = readUint16LE(centralData, position + 10);
            const dosTime = readUint16LE(centralData, position + 12);
            const dosDate = readUint16LE(centralData, position + 14);
            const entryCrc = readUint32LE(centralData, position + 16);
            const compressedField = readUint32LE(centralData, position + 20);
            const uncompressedField = readUint32LE(centralData, position + 24);
            const nameLength = readUint16LE(centralData, position + 28);
            const extraLength = readUint16LE(centralData, position + 30);
            const entryCommentLength = readUint16LE(centralData, position + 32);
            const diskStartField = readUint16LE(centralData, position + 34);
            const internalAttributes = readUint16LE(centralData, position + 36);
            const externalAttributes = readUint32LE(centralData, position + 38);
            const localOffsetField = readUint32LE(centralData, position + 42);
            const nameStart = position + 46;
            const nameEnd = nameStart + nameLength;
            const extraEnd = nameEnd + extraLength;
            const commentEnd = extraEnd + entryCommentLength;
            if (commentEnd > centralData.length)
                throw new Error("无效的 ZIP 数据：中央目录条目超出范围。");
            if (nameLength === 0)
                throw new Error("无效的 ZIP 数据：条目名称为空。");
            const centralExtraList = parseExtraFieldList(centralData.slice(nameEnd, extraEnd), "中央目录");
            const centralExtraFields = extraFieldMap(centralExtraList);
            const zip64 = resolveZip64Central(centralExtraFields.get(EXTRA_ZIP64), uncompressedField, compressedField, localOffsetField, diskStartField);
            if (zip64.used)
                this.#zip64Used = true;
            const compressedSize = zip64.compressedSize;
            const uncompressedSize = zip64.uncompressedSize;
            const localHeaderOffset = zip64.localHeaderOffset;
            const diskStart = zip64.diskStart;
            const aesExtraRaw = centralExtraFields.get(EXTRA_AES);
            const aesExtra = headerMethod === METHOD_AES && aesExtraRaw ? parseAesExtra(aesExtraRaw) : null;
            let actualMethod = headerMethod;
            let encryptionMode: ZipEncryption = "none";
            let aesStrength: 0 | 1 | 2 | 3 = 0;
            let aesVersion: 0 | 1 | 2 = 0;
            const strong = centralStrongMode(flags, readUint16LE(centralData, position + 6), headerMethod, centralExtraList);
            if (strong)
                encryptionMode = strong.mode;
            else if (headerMethod === METHOD_AES && aesExtra) {
                actualMethod = aesExtra.compressionMethod;
                aesStrength = aesExtra.strength;
                aesVersion = aesExtra.version;
                encryptionMode = strengthToMode(aesExtra.strength);
            }
            else if (headerMethod !== METHOD_AES && (flags & FLAG_ENCRYPTED) !== 0) {
                encryptionMode = "zipcrypto";
            }
            if (diskStart >= source.volumes.length) {
                throw new Error("无效的 ZIP 数据：条目起始磁盘号超出范围。");
            }
            if (localHeaderOffset > source.volumes[diskStart].length) {
                throw new Error("无效的 ZIP 数据：条目本地头偏移超出所在卷范围。");
            }
            const centralUnknownExtras = preserveUnknownExtras(centralExtraList, encryptionMode !== "none" && isAesEncryption(encryptionMode));
            const fullName = decodeFileName(centralData.slice(nameStart, nameEnd), flags);
            const commentBytes = centralData.slice(extraEnd, commentEnd);
            const lastWriteTime = dosToDate(dosTime, dosDate);
            const isDirectory = fullName.endsWith("/");
            const record: EntryRecord = {
                /** 条目在归档内的完整路径名称（使用 “/” 分隔）。 */
                fullName,
                /** 名称是否以 “/” 结尾、代表目录条目。 */
                isDirectory,
                /** 条目实际使用的 ZIP 压缩方法：0 为 Store，8 为 Deflate。 */
                compressionMethod: actualMethod,
                /** ZIP 头中记录的原始压缩方法（AES 条目为 99）。 */
                headerCompressionMethod: headerMethod,
                /** 中央目录记录的 ZIP 通用标志位。 */
                flags,
                /** 修改时间的 DOS 时间字段。 */
                dosTime,
                /** 修改日期的 DOS 日期字段。 */
                dosDate,
                /** 条目的最后修改时间。 */
                lastWriteTime,
                /** 未压缩数据的 CRC32 校验值。 */
                crc32: entryCrc,
                /** 压缩数据在归档中占用的字节数（加密条目含加密开销）。 */
                compressedSize,
                /** 条目未压缩数据的字节长度。 */
                uncompressedSize,
                /** 本地文件头相对起始卷的字节偏移。 */
                localHeaderOffset,
                /** 条目本地头所在卷号。 */
                diskStart,
                /** 本地文件头中的通用标志位。 */
                localFlags: flags,
                /** 本地文件头中记录的 CRC32。 */
                localCrc: entryCrc,
                /** 本地文件头中记录的压缩大小（可能为 ZIP64 占位值）。 */
                localCompressedSize: compressedSize,
                /** 本地文件头中记录的未压缩大小（可能为 ZIP64 占位值）。 */
                localUncompressedSize: uncompressedSize,
                /** 条目已读取的原始压缩或加密负载；尚未从源加载时为 null。 */
                rawCompressed: null,
                /** 已提交条目的未压缩数据内存副本；尚未准备时为 null。 */
                uncompressedData: null,
                /** 条目内容或元数据是否已改动、需要在关闭时重新编码。 */
                dirty: false,
                /** 条目来自新建操作（new）还是已读取归档（existing）。 */
                origin: "existing",
                /** 条目用于压缩的级别配置。 */
                level: CompressionLevel.optimal,
                /** ZIP 内部属性字段。 */
                internalAttributes,
                /** ZIP 外部属性（含 Unix 权限位与目录标志）。 */
                externalAttributes: externalAttributes !== 0 ? externalAttributes : defaultExternalAttributes(isDirectory),
                /** ZIP 注释的原始 UTF-8 字节内容。 */
                commentBytes,
                /** 该条目是否已在归档中被标记删除。 */
                deleted: false,
                /** 该条目当前已打开、尚未最终提交或取消的写入流。 */
                activeWriter: null,
                /** 该结构是否使用了 ZIP64 扩展格式。 */
                zip64: zip64.used,
                /** 条目当前配置的加密方式。 */
                encryptionMode,
                /** 条目 AES 强度编号：0 非 AES，1/2/3 对应 128/192/256 位。 */
                aesStrength,
                /** 条目 WinZip AES 版本编号。 */
                aesVersion,
                /** 条目加密或解密所用密码字节；未设置时为 null。 */
                passwordBytes: null,
                /** 条目选用的固定 AES salt；为 null 时随机生成。 */
                saltBytes: null,
                /** SES 证书模式的已解析接收者列表；纯密码强加密或尚未解析的既有条目为 null。 */
                strongRecipients: null,
                /** 该条目可用于证书解密或 Update 重写的 RSA 私钥；未提供时为 null。 */
                strongPrivateKey: this.#privateKey,
                /** 该条目是否采用 SES 证书接收者模式（仅证书或密码+证书组合模式）。 */
                strongCertificate: strong !== null && strong.info.certificates,
                /** SES 强加密是否声明允许密码解密（纯密码强加密或组合模式为 true，仅证书模式为 false）。 */
                strongPassword: strong !== null && strong.info.password,
                /** 既有证书条目的原始 0x0017 扩展负载（不含四字节字段头），用于 Update 未修改时原样保留 SRList。 */
                strongExtraData: strong !== null ? (centralExtraFields.get(EXTRA_STRONG)?.slice() ?? null) : null,
                /** ZipCrypto 解密时是否应使用时间校验字节（存在 bit 3 描述符时）。 */
                zipCryptoTimeCheck: encryptionMode === "zipcrypto" && ((flags & FLAG_DATA_DESCRIPTOR) !== 0),
                /** 本地文件中保留的未知扩展字段。 */
                localUnknownExtras: [],
                /** 中央目录中保留的未知扩展字段。 */
                centralUnknownExtras,
                /** 调用方预先声明的未压缩大小；未知时为 null。 */
                expectedUncompressedSize: null,
                /** 是否因条目级选项强制对该条目使用 ZIP64。 */
                entryForceZip64: false,
                /** 条目是否可直接从源归档按范围读取而未完全载入内存。 */
                sourceBacked: true,
                /** 该条目是否已经通过流式路径写出过数据。 */
                streamWritten: false,
                /** 该流式条目已写出的本地头是否使用 ZIP64。 */
                streamHeaderZip64: false,
                /** 流式条目是否使用 DataDescriptor 延后写尺寸和 CRC。 */
                streamUseDescriptor: false,
                /** 流式创建时写出的本地文件头字节，便于回填或中央目录复用。 */
                streamLocalHeader: null,
                /** 流式本地头中 ZIP64 大小字段的偏移。 */
                streamLocalZip64Offset: -1,
                /** 流式条目实际写出的“解压所需版本”字段值。 */
                streamVersionNeeded: 20,
                /** 写出该条目中央目录项时声明的解压所需版本。 */
                versionNeeded: 20,
                /** 条目压缩数据在随机访问源中的绝对偏移；未定位时为 null。 */
                sourceDataOffset: null,
                /** 条目记录所对应的公开 ZipArchiveEntry 实例。 */
                entry: undefined as unknown as ZipArchiveEntry,
                /**
                 * 条目初始化前禁止打开内容流。
                 * @returns 不会正常返回，始终抛出条目未初始化错误。
                 */
                openStream: () => { throw new Error("ZIP 条目尚未初始化。"); },
                /**
                 * 条目初始化前禁止删除条目。
                 * @returns 不会正常返回，始终抛出条目未初始化错误。
                 */
                deleteSelf: () => { throw new Error("ZIP 条目尚未初始化。"); },
                /**
                 * 条目初始化前禁止更改加密方式。
                 * @returns 不会正常返回，始终抛出条目未初始化错误。
                 */
                encryptSelf: () => { throw new Error("ZIP 条目尚未初始化。"); },
                /**
                 * 条目初始化前禁止设置密码。
                 * @returns 不会正常返回，始终抛出条目未初始化错误。
                 */
                setPasswordSelf: () => { throw new Error("ZIP 条目尚未初始化。"); }
            };
            const entry = new ZipArchiveEntry(record);
            record.entry = entry;
            entryRecords.set(entry, record);
            /**
             * 按归档模式打开当前条目。
             * @param password 本次解密使用的可选密码。
             * @returns 该条目的内容流。
             */
            record.openStream = (password?: ZipPassword) => this.#openEntry(record, password);
            /**
             * 删除当前条目并同步归档索引。
             */
            record.deleteSelf = () => this.#deleteEntry(record);
            /**
             * 将条目加密配置交给归档处理。
             * @param password 条目密码。
             * @param encryption 目标加密方式。
             * @param aesVersionValue 可选的 WinZip AES 版本。
             * @param salt 可选的盐值字节。
             * @returns 更新配置后的条目。
             */
            record.encryptSelf = (password, encryption, aesVersionValue, salt) => this.#encryptEntry(record, password, encryption, aesVersionValue, salt);
            /**
             * 设置或清除当前条目的密码。
             * @param password 新密码，省略或传入 null 表示清除。
             * @returns 密码更新后的条目。
             */
            record.setPasswordSelf = (password) => this.#setEntryPassword(record, password);
            this.#entries.push(entry);
            if (!this.#entriesByName.has(fullName))
                this.#entriesByName.set(fullName, entry);
            position = commentEnd;
        }
        if (position > centralData.length)
            throw new Error("无效的 ZIP 数据：中央目录长度不匹配。");
    }
    /**
     * 把流式源中已读取的条目记录补充为可修改的 Update 记录，保留源偏移与可原位复用信息。
     * @param source 供 Update 记录补充可修改信息的随机访问源。
     */
    #hydrateUpdateRecordsFromSource(source: RandomAccessSource): void {
        const centralGlobalStart = this.#sourceCentralStart;
        const sourceEncrypted = this.#sourceCentralDirectoryEncrypted;
        for (const entry of this.#entries) {
            const record = entryRecords.get(entry)!;
            if (record.diskStart >= source.volumes.length) {
                throw new Error("无效的 ZIP 数据：条目起始磁盘号超出范围。");
            }
            const localGlobalOffset = source.volumes[record.diskStart].offset + record.localHeaderOffset;
            if (localGlobalOffset + 30 > source.size) {
                throw new Error("无效的 ZIP 数据：本地文件头超出范围。");
            }
            const localFixed = source.readAt(localGlobalOffset, 30);
            if (readUint32LE(localFixed, 0) !== SIG_LOCAL_FILE) {
                throw new Error("无效的 ZIP 数据：本地文件头签名错误。");
            }
            const localVersionNeeded = readUint16LE(localFixed, 4);
            const localFlags = readUint16LE(localFixed, 6);
            const localMethod = readUint16LE(localFixed, 8);
            checkLocalStrong(record.flags, localFlags, localVersionNeeded, localMethod);
            const localMasked = sourceEncrypted || (localFlags & FLAG_CENTRAL_DIRECTORY_ENCRYPTED) !== 0;
            if (!localMasked && localMethod !== record.headerCompressionMethod) {
                throw new Error("无效的 ZIP 数据：本地文件头与中央目录压缩方法不一致。");
            }
            const localNameLength = readUint16LE(localFixed, 26);
            const localExtraLength = readUint16LE(localFixed, 28);
            let localCompressedSize = record.compressedSize;
            let localUncompressedSize = record.uncompressedSize;
            let localCrc = record.crc32;
            let localUnknownExtras: ExtraField[] = [];
            let localZip64Used = false;
            if (!localMasked) {
                const variable = source.readAt(localGlobalOffset + 30, localNameLength + localExtraLength);
                const localExtraList = parseExtraFieldList(variable.subarray(localNameLength), "本地文件头");
                const localExtraFields = extraFieldMap(localExtraList);
                const stripAes = record.encryptionMode !== "none" && isAesEncryption(record.encryptionMode);
                localUnknownExtras = preserveUnknownExtras(localExtraList, stripAes);
                localCompressedSize = readUint32LE(localFixed, 18);
                localUncompressedSize = readUint32LE(localFixed, 22);
                localCrc = readUint32LE(localFixed, 14);
                if (localCompressedSize === UINT32_MAX || localUncompressedSize === UINT32_MAX) {
                    const localZip64 = localExtraFields.get(EXTRA_ZIP64);
                    if (!localZip64)
                        throw new Error("ZIP64 条目本地文件头缺少 0x0001 extra 字段。");
                    let position = 0;
                    if (localUncompressedSize === UINT32_MAX) {
                        if (position + 8 > localZip64.length)
                            throw new Error("本地 ZIP64 extra 字段不完整。");
                        localUncompressedSize = readUint64LE(localZip64, position);
                        position += 8;
                    }
                    if (localCompressedSize === UINT32_MAX) {
                        if (position + 8 > localZip64.length)
                            throw new Error("本地 ZIP64 extra 字段不完整。");
                        localCompressedSize = readUint64LE(localZip64, position);
                        position += 8;
                    }
                    localZip64Used = true;
                }
            }
            const dataStartGlobal = localGlobalOffset + 30 + localNameLength + localExtraLength;
            const dataEndGlobal = dataStartGlobal + record.compressedSize;
            if (dataStartGlobal > source.size || dataEndGlobal > source.size || dataEndGlobal > centralGlobalStart) {
                throw new Error("无效的 ZIP 数据：条目压缩数据超出范围。");
            }
            record.localFlags = localFlags;
            record.localCrc = localCrc;
            record.localCompressedSize = localCompressedSize;
            record.localUncompressedSize = localUncompressedSize;
            record.localUnknownExtras = localUnknownExtras;
            record.zipCryptoTimeCheck = record.encryptionMode === "zipcrypto" && ((((localMasked ? record.flags : (record.flags | localFlags))) & FLAG_DATA_DESCRIPTOR) !== 0);
            record.streamUseDescriptor = (record.flags & FLAG_DATA_DESCRIPTOR) !== 0;
            record.zip64 = record.zip64 || localZip64Used;
            record.sourceDataOffset = dataStartGlobal;
        }
    }
    /**
     * 解析条目实际使用的密码字节：优先临时覆盖，其次条目记录，最后使用归档默认密码。
     * @param record 归档内部维护的条目可变记录。
     * @param override 本次操作临时覆盖的密码；未提供时使用归档默认密码。
     * @returns 本次使用的密码字节；没有可用密码时为 null。
     */
    #resolvePassword(record: EntryRecord, override?: ZipPassword): Uint8Array | null {
        if (override !== undefined)
            return normalizePassword(override);
        if (record.passwordBytes !== null)
            return record.passwordBytes;
        return this.#passwordBytes;
    }
    /**
     * 解析条目证书解密/重写使用的私钥：优先条目记录，其次归档级默认私钥。
     * @param record 归档内部维护的条目可变记录。
     * @returns 条目私钥或归档默认私钥；未配置时为 null。
     */
    #resolvePrivateKey(record: EntryRecord): ZipPrivateKey | null {
        if (record.strongPrivateKey !== null)
            return record.strongPrivateKey;
        return this.#privateKey;
    }
    /**
     * 解析 Update 重写证书条目时可用的接收者列表：优先条目已解析接收者，其次归档默认接收者，
     * 最后从可用的 RSA 私钥公钥分量派生，以保留证书加密模式。
     * @param record 归档内部维护的条目可变记录。
     * @returns 重写使用的接收者列表；没有可用列表时为 null。
     */
    #resolveStrongRecipientsForRewrite(record: EntryRecord): StrongCertificateRecipient[] | null {
        if (record.strongRecipients !== null && record.strongRecipients.length > 0)
            return record.strongRecipients;
        if (this.#defaultRecipients !== null && this.#defaultRecipients.length > 0) {
            record.strongRecipients = cloneStrongRecipients(this.#defaultRecipients);
            return record.strongRecipients;
        }
        const privateKey = this.#resolvePrivateKey(record);
        if (privateKey !== null) {
            record.strongRecipients = [recipientFromPrivateKey(privateKey)];
            return record.strongRecipients;
        }
        return null;
    }
    /**
     * 读取并解压指定条目的完整未压缩数据，按需使用临时密码或归档/条目密码。
     * @param record 归档内部维护的条目可变记录。
     * @param passwordOverride 临时覆盖归档默认密码的密码输入。
     * @returns 解密并解压得到的完整条目内容。
     */
    #getEntryData(record: EntryRecord, passwordOverride?: ZipPassword): Uint8Array {
        if (record.uncompressedData !== null)
            return record.uncompressedData;
        const isAes = isAesEncryption(record.encryptionMode);
        const bits = strongBits(record.encryptionMode);
        if (!this.#sourceCentralDirectoryEncrypted && (record.flags & FLAG_DATA_DESCRIPTOR) === 0 && (record.localFlags & FLAG_DATA_DESCRIPTOR) === 0) {
            if (record.localCompressedSize !== record.compressedSize ||
                record.localUncompressedSize !== record.uncompressedSize) {
                throw new Error("ZIP 本地文件头与中央目录的大小不一致。");
            }
            if (!(isAes && record.aesVersion === 2) && record.localCrc !== record.crc32) {
                throw new Error("ZIP 本地文件头与中央目录的 CRC 不一致。");
            }
        }
        let payload: Uint8Array;
        if (record.rawCompressed !== null) {
            payload = record.rawCompressed;
        }
        else if (record.sourceDataOffset !== null && this.#source !== null) {
            payload = this.#source.readAt(record.sourceDataOffset, record.compressedSize);
        }
        else {
            throw new Error("ZIP 条目没有可读取的数据。");
        }
        let compressed: Uint8Array;
        let passwordUsed: Uint8Array | null = null;
        if (record.encryptionMode === "none") {
            compressed = payload;
        }
        else if (record.encryptionMode === "zipcrypto") {
            const password = this.#resolvePassword(record, passwordOverride);
            if (!password)
                throw new Error("ZIP 条目已加密，需要提供密码。");
            const useTimeCheck = record.zipCryptoTimeCheck;
            const checkByte = useTimeCheck ? ((record.dosTime >>> 8) & 0xFF) : ((record.crc32 >>> 24) & 0xFF);
            try {
                compressed = zipCryptoDecrypt(payload, password, checkByte);
            }
            catch (error) {
                throw error instanceof Error ? error : new Error("ZIP ZipCrypto 解密失败。");
            }
            passwordUsed = password;
        }
        else if (bits) {
            const password = this.#resolvePassword(record, passwordOverride);
            const privateKey = this.#resolvePrivateKey(record);
            const length = strongHeaderLength(
                /**
                 * 从内存负载提取强加密头字段。
                 * @param p 相对于负载开头的字节偏移。
                 * @param n 所需字节数。
                 * @returns 对应头部区间的字节视图。
                 */
                (p, n) => payload.subarray(p, p + n), 0, payload.length);
            const header = payload.subarray(0, length);
            const parsedStrong = parseStrongHeaderHeader(header, record.crc32, record.uncompressedSize);
            let cipher: StrongDecryptor | StrongCertificateDecryptor;
            if (parsedStrong.certificates) {
                if (privateKey === null) {
                    if (!parsedStrong.password)
                        throw new Error("该 ZIP 条目仅允许证书私钥解密，请提供 privateKey。");
                    if (!password)
                        throw new Error("密码或证书组合加密的 ZIP 条目需要提供 privateKey 或 password。");
                }
                cipher = new StrongCertificateDecryptor(
                    privateKey,
                    bits,
                    header,
                    record.crc32,
                    record.uncompressedSize,
                    password ? {
                        /** 向加密处理器传递的可选口令。 */
                        password
                    } : undefined
                );
                if (parsedStrong.password && password)
                    passwordUsed = password;
                record.strongCertificate = true;
                record.strongPassword = parsedStrong.password;
            }
            else {
                if (!password)
                    throw new Error("ZIP 条目已加密，需要提供密码。");
                cipher = new StrongDecryptor(password, bits, header, record.crc32, record.uncompressedSize);
                passwordUsed = password;
                record.strongCertificate = false;
                record.strongPassword = true;
            }
            compressed = concatChunks([cipher.update(payload.subarray(length)), cipher.finish()]);
        }
        else if (isAes) {
            const password = this.#resolvePassword(record, passwordOverride);
            if (!password)
                throw new Error("ZIP AES 条目已加密，需要提供密码。");
            if (record.aesStrength !== 1 && record.aesStrength !== 2 && record.aesStrength !== 3) {
                throw new Error("ZIP AES 条目缺少有效的强度信息。");
            }
            compressed = aesDecryptPayload(payload, password, record.aesStrength);
            passwordUsed = password;
        }
        else {
            throw new Error(`不支持的 ZIP 加密方式：${String(record.encryptionMode)}。`);
        }
        let data: Uint8Array;
        if (record.compressionMethod === METHOD_STORE) {
            if (compressed.length !== record.uncompressedSize) {
                throw new Error("ZIP Store 条目大小校验失败。");
            }
            data = compressed;
        }
        else if (record.compressionMethod === METHOD_DEFLATE) {
            try {
                data = inflateRaw(compressed);
            }
            catch {
                throw new Error("无效的 ZIP Deflate 压缩数据。");
            }
        }
        else {
            throw new Error(`不支持的 ZIP 压缩方法：${record.compressionMethod}。`);
        }
        if (data.length !== record.uncompressedSize) {
            throw new Error("ZIP 条目解压后大小校验失败。");
        }
        const actualCrc = crc32(data);
        if (isAes && record.aesVersion === 2 && record.crc32 === 0) {
            record.crc32 = actualCrc;
        }
        else if (actualCrc !== record.crc32) {
            throw new Error("ZIP 条目 CRC32 校验失败。");
        }
        if (passwordUsed)
            record.passwordBytes = passwordUsed.slice();
        record.uncompressedData = data;
        return data;
    }
    /**
     * 按归档模式与条目状态打开条目流：只读解压流、只写条目流或 Update 可读写流。
     * @param record 归档内部维护的条目可变记录。
     * @param password 临时密码输入；省略时采用条目或归档默认密码。
     * @returns 按归档模式和条目状态创建的内容流。
     */
    #openEntry(record: EntryRecord, password?: ZipPassword): Stream {
        if (this.#closed)
            throw new Error("ZIP 归档已关闭。");
        if (record.deleted)
            throw new Error("ZIP 条目已删除。");
        if (this.#mode === ZipArchiveMode.read && this.#source && record.sourceBacked) {
            const passwordBytes = this.#resolvePassword(record, password);
            return createSourceEntryReadStream(record, this.#source, this.#sourceCentralStart, passwordBytes, this.#resolvePrivateKey(record), this.#sourceCentralDirectoryEncrypted);
        }
        if (this.#mode === ZipArchiveMode.create && this.#streamingCreate && record.origin === "new") {
            if (record.streamWritten)
                throw new Error("流式创建模式下已写入的条目不能重新打开。");
            if (record.activeWriter)
                throw new Error("ZIP 条目正由另一个写入流打开。");
            this.#finalizeStreamingWriter();
            if (password !== undefined && record.encryptionMode !== "none") {
                record.passwordBytes = normalizePassword(password);
            }
            const writer = this.#newStreamingWriter(record, record.expectedUncompressedSize, null);
            record.activeWriter = writer;
            this.#activeStreamingWriter = writer;
            try {
                writer.start();
            }
            catch (error) {
                record.activeWriter = null;
                if (this.#activeStreamingWriter === writer)
                    this.#activeStreamingWriter = null;
                writer.cancel();
                throw error;
            }
            return writer;
        }
        if (record.origin === "new") {
            if (record.activeWriter)
                throw new Error("ZIP 条目正由另一个写入流打开。");
            if (password !== undefined) {
                const passwordBytes = normalizePassword(password);
                if (record.encryptionMode !== "none")
                    record.passwordBytes = passwordBytes;
            }
            const writer = new EntryWriteStream(record,
                /**
                 * 向归档提交新条目内容。
                 * @param data 新条目的未压缩字节。
                 */
                data => this.#commitEntry(record, data)
            );
            record.activeWriter = writer;
            return writer;
        }
        const data = this.#getEntryData(record, password);
        if (this.#mode === ZipArchiveMode.update) {
            if (record.activeWriter)
                throw new Error("ZIP 条目正由另一个更新流打开。");
            const updater = new EntryUpdateStream(record, data,
                /**
                 * 向归档提交更新后的条目内容。
                 * @param updated 修改后的未压缩字节。
                 */
                updated => this.#commitEntry(record, updated)
            );
            record.activeWriter = updater;
            return updater;
        }
        return new MemoryStream(data, false);
    }
    /**
     * 接收条目写入流关闭时提交的数据，准备压缩与加密状态并标记条目待写出。
     * @param record 归档内部维护的条目可变记录。
     * @param data 条目写入流关闭时提交的完整未压缩字节。
     */
    #commitEntry(record: EntryRecord, data: Uint8Array): void {
        if (record.deleted) {
            if (record.activeWriter)
                record.activeWriter = null;
            return;
        }
        this.#prepareEntryData(record, data);
    }
    /**
     * 根据当前压缩级别、加密方式与 ZIP64 设置重新准备条目负载及大小、CRC 元数据。
     * @param record 归档内部维护的条目可变记录。
     * @param data 待处理或写入的原始字节数据。
     */
    #prepareEntryData(record: EntryRecord, data: Uint8Array): void {
        record.uncompressedData = data;
        const actualCrc = crc32(data);
        record.crc32 = actualCrc;
        record.uncompressedSize = data.length;
        const compressed = record.compressionMethod === METHOD_DEFLATE
            ? deflateRaw(data, {
                /** 本次编码使用的压缩级别。 */
                level: record.level
            })
            : data;
        let payload: Uint8Array = compressed;
        const bits = strongBits(record.encryptionMode);
        if (bits) {
            if (record.strongCertificate) {
                const recipients = this.#resolveStrongRecipientsForRewrite(record);
                if (recipients === null || recipients.length === 0)
                    throw new Error("证书加密 ZIP 条目需要提供 recipients 或可用于重写的 privateKey。");
                const password = this.#resolvePassword(record);
                // 仅组合模式使用密码；仅证书模式忽略归档默认密码，避免静默改变 Flags。
                const certificatePassword = record.strongPassword && password ? password : undefined;
                const cipher = new StrongCertificateEncryptor(
                    recipients,
                    bits,
                    certificatePassword !== undefined ? {
                        /** 向加密处理器传递的可选口令。 */
                        password: certificatePassword
                    } : undefined
                );
                payload = concatChunks([cipher.header, cipher.update(compressed), cipher.finish()]);
                record.strongRecipients = recipients;
                record.strongCertificate = true;
                record.strongPassword = certificatePassword !== undefined;
                record.strongExtraData = cipher.extraData.slice();
                if (certificatePassword !== undefined)
                    record.passwordBytes = certificatePassword.slice();
                else if (record.origin === "existing")
                    record.passwordBytes = null;
            }
            else {
                const password = this.#resolvePassword(record);
                if (!password)
                    throw new Error("加密 ZIP 条目需要提供 password。");
                const cipher = new StrongEncryptor(password, bits);
                payload = concatChunks([cipher.header, cipher.update(compressed), cipher.finish()]);
                record.passwordBytes = password.slice();
                record.strongRecipients = null;
                record.strongCertificate = false;
                record.strongPassword = true;
                record.strongExtraData = buildStrongExtra(bits).subarray(4).slice();
            }
        }
        else if (record.encryptionMode === "zipcrypto") {
            const password = record.passwordBytes ?? this.#passwordBytes;
            if (!password)
                throw new Error("加密 ZIP 条目需要提供 password。");
            record.passwordBytes = password.slice();
            record.strongRecipients = null;
            record.strongCertificate = false;
            record.strongPassword = false;
            record.strongExtraData = null;
            record.zipCryptoTimeCheck = false;
            payload = zipCryptoEncrypt(compressed, password, actualCrc);
        }
        else if (isAesEncryption(record.encryptionMode)) {
            const password = record.passwordBytes ?? this.#passwordBytes;
            if (!password)
                throw new Error("加密 ZIP 条目需要提供 password。");
            if (record.aesStrength !== 1 && record.aesStrength !== 2 && record.aesStrength !== 3) {
                throw new Error("无效的 AES 加密强度。");
            }
            record.passwordBytes = password.slice();
            record.strongRecipients = null;
            record.strongCertificate = false;
            record.strongPassword = false;
            record.strongExtraData = null;
            payload = aesEncryptPayload(compressed, password, record.aesStrength, record.saltBytes);
        }
        else {
            record.strongRecipients = null;
            record.strongCertificate = false;
            record.strongPassword = false;
            record.strongExtraData = null;
        }
        record.rawCompressed = payload;
        record.compressedSize = payload.length;
        record.dirty = false;
        record.activeWriter = null;
    }
    /**
     * 把条目标记删除，关闭活动写入器并从归档顺序列表和名称索引中移除。
     * @param record 归档内部维护的条目可变记录。
     */
    #deleteEntry(record: EntryRecord): void {
        this.#ensureOpenForWrite();
        if (record.deleted)
            return;
        record.deleted = true;
        if (record.activeWriter) {
            const active = record.activeWriter;
            record.activeWriter = null;
            active.cancel();
        }
        const index = this.#entries.indexOf(record.entry);
        if (index >= 0)
            this.#entries.splice(index, 1);
        if (this.#entriesByName.get(record.fullName) === record.entry) {
            this.#entriesByName.delete(record.fullName);
            for (const remaining of this.#entries) {
                if (remaining.fullName === record.fullName) {
                    this.#entriesByName.set(record.fullName, remaining);
                    break;
                }
            }
        }
        detachEntry(record);
    }
    /** 完成当前活动的条目写入器，处理尚未结束的写入流。 */
    #finalizeActiveWriters(): void {
        for (const entry of this.#entries) {
            const record = entryRecords.get(entry);
            if (!record)
                continue;
            const active = record.activeWriter;
            if (active)
                active.finalize();
        }
    }
    /**
     * 根据流式写入后的实际大小、CRC、压缩与加密状态构建中央目录项字节。
     * @param record 已完成流式写出的条目记录。
     * @returns 中央目录项字节以及是否使用 ZIP64 的标志。
     */
    #buildStreamingCentralHeader(record: EntryRecord): {
        /** 生成的中央目录项字节。 */
        bytes: Uint8Array;  
        /** 该中央目录项是否需要使用 ZIP64 格式。 */
        zip64: boolean;
    } {
        const isAes = isAesEncryption(record.encryptionMode);
        const headerMethod = isAes ? METHOD_AES : record.compressionMethod;
        const headerCrc = isAes && record.aesVersion === 2 ? 0 : record.crc32;
        let flags = record.flags & ~(FLAG_STRONG_ENCRYPTION | FLAG_DATA_DESCRIPTOR | FLAG_ENCRYPTED);
        const bits = strongBits(record.encryptionMode);
        flags |= FLAG_UTF8;
        if (record.encryptionMode !== "none")
            flags |= FLAG_ENCRYPTED;
        if (bits)
            flags |= FLAG_STRONG_ENCRYPTION;
        if (record.streamUseDescriptor)
            flags |= FLAG_DATA_DESCRIPTOR;
        const centralEncrypted = this.#centralDirectoryEncrypted;
        if (centralEncrypted)
            flags |= FLAG_CENTRAL_DIRECTORY_ENCRYPTED;
        const force64 = this.#forceZip64;
        const needUncompressed = force64 || record.uncompressedSize > UINT32_MAX || record.streamHeaderZip64;
        const needCompressed = force64 || record.compressedSize > UINT32_MAX || record.streamHeaderZip64;
        const needOffset = force64 || record.localHeaderOffset > UINT32_MAX;
        const needDisk = record.diskStart > UINT16_MAX;
        const zip64 = needUncompressed || needCompressed || needOffset || needDisk;
        const strongVersion = bits ? (record.strongCertificate ? 61 : 51) : 0;
        const versionNeeded = Math.max(20, isAes ? 51 : 0, strongVersion, zip64 ? 45 : 0, centralEncrypted ? 61 : 0, record.streamVersionNeeded || record.versionNeeded || 0);
        const nameBytes = utf8Encode(record.fullName);
        if (nameBytes.length > UINT16_MAX)
            throw new RangeError("ZIP 条目名称过长。");
        const extraParts: Uint8Array[] = [];
        const unknown = encodeExtraFields(record.centralUnknownExtras);
        if (unknown.length > 0)
            extraParts.push(unknown);
        if (zip64) {
            const parts: Uint8Array[] = [];
            let dataLength = 0;
            /**
             * 在中央目录项中按小端写入一个 64 位字段并推进写入位置。
             * @param value 要写入中央目录项的无符号整数值。
             */
            const push64 = (value: number): void => {
                const part = new Uint8Array(8);
                writeUint64LE(part, 0, value);
                parts.push(part);
                dataLength += 8;
            };
            if (needUncompressed)
                push64(record.uncompressedSize);
            if (needCompressed)
                push64(record.compressedSize);
            if (needOffset)
                push64(record.localHeaderOffset);
            if (needDisk) {
                const part = new Uint8Array(4);
                writeUint32LE(part, 0, record.diskStart);
                parts.push(part);
                dataLength += 4;
            }
            extraParts.push(buildExtraField(EXTRA_ZIP64, concatChunks(parts, dataLength)));
        }
        if (isAes) {
            if (record.aesStrength !== 1 && record.aesStrength !== 2 && record.aesStrength !== 3) {
                throw new Error("无效的 AES 加密强度。");
            }
            extraParts.push(buildAesExtra(record.aesVersion === 1 ? 1 : 2, record.aesStrength, record.compressionMethod));
        }
        if (bits)
            extraParts.push(strongFieldForRecord(record, bits));
        const centralExtra = concatChunks(extraParts);
        const commentBytes = record.commentBytes;
        if (commentBytes.length > UINT16_MAX)
            throw new RangeError("ZIP 条目注释过长。");
        const central = new Uint8Array(46 + nameBytes.length + centralExtra.length + commentBytes.length);
        writeUint32LE(central, 0, SIG_CENTRAL_DIRECTORY);
        writeUint16LE(central, 4, ((3 << 8) | Math.max(30, versionNeeded)) & 0xFFFF);
        writeUint16LE(central, 6, versionNeeded);
        writeUint16LE(central, 8, flags);
        writeUint16LE(central, 10, headerMethod);
        writeUint16LE(central, 12, record.dosTime);
        writeUint16LE(central, 14, record.dosDate);
        writeUint32LE(central, 16, headerCrc);
        writeUint32LE(central, 20, needCompressed ? UINT32_MAX : record.compressedSize);
        writeUint32LE(central, 24, needUncompressed ? UINT32_MAX : record.uncompressedSize);
        writeUint16LE(central, 28, nameBytes.length);
        writeUint16LE(central, 30, centralExtra.length);
        writeUint16LE(central, 32, commentBytes.length);
        writeUint16LE(central, 34, needDisk ? UINT16_MAX : record.diskStart);
        writeUint16LE(central, 36, record.internalAttributes);
        writeUint32LE(central, 38, record.externalAttributes);
        writeUint32LE(central, 42, needOffset ? UINT32_MAX : record.localHeaderOffset);
        central.set(nameBytes, 46);
        if (centralExtra.length > 0)
            central.set(centralExtra, 46 + nameBytes.length);
        if (commentBytes.length > 0)
            central.set(commentBytes, 46 + nameBytes.length + centralExtra.length);
        record.flags = flags;
        record.versionNeeded = versionNeeded;
        record.zip64 = zip64;
        return {
            /** 生成的中央目录项字节。 */
            bytes: central,
            /** 该中央目录项是否需要使用 ZIP64 格式。 */
            zip64
        };
    }
    /**
     * 构建当前归档中央目录加密的编码选项，并在凭据缺失时抛出明确中文错误。
     * 更新加密源归档且仅提供 privateKey 时，以私钥对应公钥派生证书接收者。
     * @returns 匹配当前归档配置的中央目录加密选项。
     */
    #centralDirectoryEncodeOptions(): EncodeCentralDirectoryOptions {
        const password = this.#passwordBytes ?? undefined;
        let recipients: StrongRecipientInput[] = this.#defaultRecipients ?? [];
        if (recipients.length === 0 && password === undefined && this.#sourceCentralDirectoryEncrypted && this.#privateKey !== null) {
            recipients = [recipientFromPrivateKey(this.#privateKey)];
        }
        if (recipients.length === 0 && password === undefined) {
            throw new Error("ZIP 中央目录加密需要提供归档密码（password）或至少一个证书接收者（recipients/certificateRecipients）。");
        }
        return {
            /** 可选密码；字符串按 UTF-8 编码。仅提供密码时使用单密码 SES；同时提供 recipients 时作为组合模式密码。 */
            password,
            /** 可选 X.509 证书/RSA 公钥接收者列表；非空时优先使用证书模式，若同时提供 password 则为密码或证书组合模式。 */
            recipients,
            /** AES 密钥位数，默认 256；仅支持 128、192 或 256。 */
            bits: this.#centralDirectoryBits,
            /** 压缩方法，默认 0（Store）；8 或 "deflate" 使用原始 Deflate。运行时校验 0/8 及名称别名。 */
            compression: this.#centralDirectoryCompression,
            /** 按原始明文计算的哈希算法，默认 "none"（0）；支持 none/crc32/md5/sha1/sha256/sha384/sha512 或对应 HashID。 */
            hash: this.#centralDirectoryHash
        };
    }
    /**
     * 向分卷输出器写出全部中央目录项、ZIP64 EOCD/定位器和 EOCD，并根据记录更新归档 ZIP64 标志。
     * @param output 接收中央目录与结束记录的分卷输出器。
     * @param records 按归档顺序全部未删除条目记录。
     */
    #writeCentralDirectoryAndTail(output: SplitVolumeOutput, records: EntryRecord[]): void {
        const centralEncrypted = this.#centralDirectoryEncrypted;
        if (records.length > UINT16_MAX) {
            for (const record of records) {
                const strongBitsValue = strongBits(record.encryptionMode);
                const strongVersion = strongBitsValue ? (record.strongCertificate ? 61 : 51) : 0;
                const newVersion = Math.max(record.streamVersionNeeded || 20, record.versionNeeded || 20, strongVersion, 45, centralEncrypted ? 61 : 0);
                if (newVersion === record.streamVersionNeeded)
                    continue;
                record.streamVersionNeeded = newVersion;
                record.versionNeeded = newVersion;
                // 中央目录加密时本地头已掩码，不得回填或改写其版本字段之外的真实元数据。
                if (!centralEncrypted && output.canPatch) {
                    const versionBytes = new Uint8Array(2);
                    writeUint16LE(versionBytes, 0, newVersion);
                    output.patch(record.diskStart, record.localHeaderOffset + 4, versionBytes);
                }
            }
        }
        const firstCentralPosition = output.currentPosition;
        let centralStartDisk = firstCentralPosition.disk;
        let centralStartOffset = firstCentralPosition.offset;
        let centralDirectorySize = 0;
        const entriesByDisk = new Map<number, number>();
        let anyZip64 = this.#forceZip64;
        const centralHeaders: Uint8Array[] = [];
        for (let index = 0; index < records.length; index++) {
            const info = this.#buildStreamingCentralHeader(records[index]);
            if (info.zip64)
                anyZip64 = true;
            if (centralEncrypted) {
                centralHeaders.push(info.bytes);
                continue;
            }
            const position = output.writeAtomic(info.bytes);
            if (index === 0) {
                centralStartDisk = position.disk;
                centralStartOffset = position.offset;
            }
            entriesByDisk.set(position.disk, (entriesByDisk.get(position.disk) ?? 0) + 1);
            centralDirectorySize += info.bytes.length;
        }
        const archiveCommentForEncrypted = this.#commentBytes;
        if (archiveCommentForEncrypted.length > UINT16_MAX)
            throw new RangeError("ZIP 归档注释过长。");
        if (centralEncrypted) {
            const plain = concatChunks(centralHeaders);
            const encoded = encodeCentralDirectory(plain, this.#centralDirectoryEncodeOptions());
            // 在中央目录当前位置写出 Archive Decryption Header + 加密数据（允许分卷边界切分）。
            const startPosition = output.nextAtomicPosition(1);
            centralStartDisk = startPosition.disk;
            centralStartOffset = startPosition.offset;
            output.writeStream(encoded.bytes);
            centralDirectorySize = encoded.bytes.length;
            const v2Length = 12 + 72 + encoded.info.hashLength;
            const tailLength = v2Length + 20 + 22 + archiveCommentForEncrypted.length;
            const tailPosition = output.nextAtomicPosition(tailLength);
            const lastDisk = tailPosition.disk;
            const v2 = buildZip64EndV2({
                /** 创建归档的程序版本与主机系统标识（16 位）。 */
                versionMadeBy: 0x032D,
                /** 解压所需的最低版本（16 位）；带 v2 时按 APPNOTE §7.3.5 建议设为 62。 */
                versionNeeded: 62,
                /** 当前磁盘号（u32）。 */
                diskNumber: lastDisk,
                /** 中央目录起始磁盘号（u32）。 */
                centralDirectoryDisk: centralStartDisk,
                /** 当前磁盘上的中央目录条目数（u64 安全整数）；启用加密时按 APPNOTE §7.3.5 通常写 0。 */
                entriesOnDisk: 0,
                /** 中央目录条目总数（u64 安全整数）。 */
                totalEntries: records.length,
                /** 中央目录大小（u64 安全整数）。 */
                centralDirectorySize: encoded.bytes.length,
                /** 中央目录相对偏移（u64 安全整数）。 */
                centralDirectoryOffset: centralStartOffset
            }, encoded.info);
            const locator = buildZip64Locator(lastDisk, tailPosition.offset, lastDisk + 1);
            const tail = new Uint8Array(tailLength);
            tail.set(v2, 0);
            tail.set(locator, v2Length);
            const eocdOffsetInTail = v2Length + 20;
            writeUint32LE(tail, eocdOffsetInTail, SIG_END_OF_CENTRAL_DIRECTORY);
            writeUint16LE(tail, eocdOffsetInTail + 4, lastDisk > UINT16_MAX ? UINT16_MAX : lastDisk);
            writeUint16LE(tail, eocdOffsetInTail + 6, centralStartDisk > UINT16_MAX ? UINT16_MAX : centralStartDisk);
            // APPNOTE §7.3.6：经典 EOCD 使用 totalEntries=0xFFFF、entriesOnDisk=0、size/offset=0xFFFFFFFF。
            writeUint16LE(tail, eocdOffsetInTail + 8, 0);
            writeUint16LE(tail, eocdOffsetInTail + 10, UINT16_MAX);
            writeUint32LE(tail, eocdOffsetInTail + 12, UINT32_MAX);
            writeUint32LE(tail, eocdOffsetInTail + 16, UINT32_MAX);
            writeUint16LE(tail, eocdOffsetInTail + 20, archiveCommentForEncrypted.length);
            if (archiveCommentForEncrypted.length > 0)
                tail.set(archiveCommentForEncrypted, eocdOffsetInTail + 22);
            const actualTailPosition = output.writeAtomic(tail);
            if (actualTailPosition.disk !== tailPosition.disk || actualTailPosition.offset !== tailPosition.offset)
                throw new Error("ZIP 尾部实际写入位置与预测不一致。");
            this.#zip64Used = true;
            return;
        }
        let needZip64 = this.#forceZip64
            || anyZip64
            || records.length > UINT16_MAX
            || centralDirectorySize > UINT32_MAX
            || centralStartOffset > UINT32_MAX
            || centralStartDisk > UINT16_MAX;
        const archiveComment = this.#commentBytes;
        if (archiveComment.length > UINT16_MAX)
            throw new RangeError("ZIP 归档注释过长。");
        const beforeTailDisk = output.currentPosition.disk;
        let tailLength = 0;
        let tailPosition: ZipDiskPosition = output.currentPosition;
        let lastDisk = beforeTailDisk;
        let entriesOnLastDisk = 0;
        for (let iteration = 0; iteration < 4; iteration++) {
            tailLength = (needZip64 ? 56 + 20 : 0) + 22 + archiveComment.length;
            tailPosition = output.nextAtomicPosition(tailLength);
            lastDisk = tailPosition.disk;
            const tailMovedToNewDisk = tailPosition.disk > beforeTailDisk;
            entriesOnLastDisk = tailMovedToNewDisk ? 0 : (entriesByDisk.get(lastDisk) ?? 0);
            if (!needZip64 && (lastDisk > UINT16_MAX ||
                entriesOnLastDisk > UINT16_MAX ||
                beforeTailDisk + 1 > UINT16_MAX)) {
                needZip64 = true;
                continue;
            }
            break;
        }
        const tail = new Uint8Array(tailLength);
        let eocdOffsetInTail = 0;
        if (needZip64) {
            writeUint32LE(tail, 0, SIG_ZIP64_EOCD);
            writeUint64LE(tail, 4, 44);
            writeUint16LE(tail, 12, 0x032D);
            writeUint16LE(tail, 14, 45);
            writeUint32LE(tail, 16, lastDisk);
            writeUint32LE(tail, 20, centralStartDisk);
            writeUint64LE(tail, 24, entriesOnLastDisk);
            writeUint64LE(tail, 32, records.length);
            writeUint64LE(tail, 40, centralDirectorySize);
            writeUint64LE(tail, 48, centralStartOffset);
            writeUint32LE(tail, 56, SIG_ZIP64_LOCATOR);
            writeUint32LE(tail, 60, lastDisk);
            writeUint64LE(tail, 64, tailPosition.offset);
            writeUint32LE(tail, 72, lastDisk + 1);
            eocdOffsetInTail = 76;
        }
        writeUint32LE(tail, eocdOffsetInTail, SIG_END_OF_CENTRAL_DIRECTORY);
        writeUint16LE(tail, eocdOffsetInTail + 4, needZip64 && lastDisk > UINT16_MAX ? UINT16_MAX : lastDisk);
        writeUint16LE(tail, eocdOffsetInTail + 6, needZip64 && centralStartDisk > UINT16_MAX ? UINT16_MAX : centralStartDisk);
        if (needZip64) {
            writeUint16LE(tail, eocdOffsetInTail + 8, UINT16_MAX);
            writeUint16LE(tail, eocdOffsetInTail + 10, UINT16_MAX);
            writeUint32LE(tail, eocdOffsetInTail + 12, UINT32_MAX);
            writeUint32LE(tail, eocdOffsetInTail + 16, UINT32_MAX);
        }
        else {
            writeUint16LE(tail, eocdOffsetInTail + 8, entriesOnLastDisk);
            writeUint16LE(tail, eocdOffsetInTail + 10, records.length);
            writeUint32LE(tail, eocdOffsetInTail + 12, centralDirectorySize);
            writeUint32LE(tail, eocdOffsetInTail + 16, centralStartOffset);
        }
        writeUint16LE(tail, eocdOffsetInTail + 20, archiveComment.length);
        if (archiveComment.length > 0)
            tail.set(archiveComment, eocdOffsetInTail + 22);
        const actualTailPosition = output.writeAtomic(tail);
        if (actualTailPosition.disk !== tailPosition.disk || actualTailPosition.offset !== tailPosition.offset) {
            throw new Error("ZIP 尾部实际写入位置与预测不一致。");
        }
        this.#zip64Used = needZip64;
    }
    /** 提交新条目，补写尚未打开的空条目，再写中央目录和结束记录并收集输出卷。 */
    #closeStreamingCreate(): void {
        this.#finalizeActiveWriters();
        for (const entry of this.#entries) {
            const record = entryRecords.get(entry)!;
            if (record.deleted || record.origin !== "new" || record.streamWritten)
                continue;
            const writer = this.#newStreamingWriter(record, record.expectedUncompressedSize ?? 0, null);
            record.activeWriter = writer;
            writer.start();
            writer.finalize();
        }
        const records: EntryRecord[] = [];
        for (const entry of this.#entries) {
            const record = entryRecords.get(entry)!;
            if (!record.deleted && record.streamWritten)
                records.push(record);
        }
        const output = this.#streamOutput;
        if (!output)
            throw new Error("ZIP 流式输出尚未初始化。");
        this.#writeCentralDirectoryAndTail(output, records);
        const collected = output.finish();
        if (collected)
            this.#outputVolumes = collected;
        this.#sourceVolumeCount = output.usedVolumeCount;
    }
    /** 完成流式更新：根据是否原地写入选择起始位置，重写必要的条目和中央目录。 */
    #closeStreamingUpdate(): void {
        this.#finalizeActiveWriters();
        const source = this.#source;
        if (!source)
            throw new Error("ZIP 流式更新缺少输入源。");
        const singleStream = this.#singleStream !== null;
        const targets: Stream[] = singleStream
            ? [this.#singleStream!]
            : (this.#targetStreams.length > 0 ? this.#targetStreams : this.#autoTargetStreams);
        const inPlace = this.#streamUpdateInPlace;
        const initialPosition: ZipDiskPosition | undefined = inPlace
            ? (singleStream
                ? {
                    /** 从零开始的分卷编号。 */
                    disk: 0,
                    /** 在当前分卷内的字节偏移量。 */
                    offset: this.#sourceCentralStart
                }
                : {
                    /** 从零开始的分卷编号。 */
                    disk: this.#sourceCentralDisk,
                    /** 在当前分卷内的字节偏移量。 */
                    offset: this.#sourceCentralOffset
                })
            : undefined;
        const output = new SplitVolumeOutput({
            /** 单个卷允许的最大字节数；null 表示不切分卷。 */
            splitSize: this.#splitSize,
            /** splitSize 非 null 时是否在 disk 0 开头写 4 字节分卷标记。 */
            spanningMarker: this.#spanningMarker,
            /** 输出目标流；省略或为空表示收集到内存卷数组。 */
            targets,
            /** 单流 + splitSize 时，把逻辑多卷顺序写入同一个目标流。 */
            flatSingleTarget: singleStream && this.#splitSize !== null,
            /** 原地更新时保留起始位置及原卷长度。 */
            ...(initialPosition
                ? {
                    /** 原地 Update：从已有卷的某个位置继续写，不重置此前内容。 */
                    initialPosition,
                    /** 原地 Update 时各原始卷的字节数（含要保留的前缀卷）。 */
                    initialVolumeSizes: this.#sourceOriginalVolumeSizes
                }
                : {})
        });
        const host = this.#makeOutputHost(output);
        // 独立目标重写时本地头序号从 1 重新开始；掩码本地头按新输出顺序递增。
        this.#nextLocalSequence = 1;
        for (const entry of this.#entries) {
            const record = entryRecords.get(entry)!;
            if (record.deleted)
                continue;
            const reusableSourceEntry = inPlace
                && record.origin === "existing"
                && record.sourceBacked
                && record.rawCompressed === null;
            if (reusableSourceEntry) {
                // 原地复用：保留原本地头与数据位置，只重建中央目录项。
                continue;
            }
            if (record.rawCompressed === null && !(record.sourceBacked && record.sourceDataOffset !== null)) {
                this.#prepareEntryData(record, record.uncompressedData ?? new Uint8Array(0));
            }
            const writer = new StreamingRawEntryWriter(record, host);
            if (record.rawCompressed !== null) {
                writer.writeMemory(record.rawCompressed);
            }
            else if (record.sourceBacked && record.sourceDataOffset !== null) {
                writer.writeSource(source, record.sourceDataOffset, record.compressedSize);
            }
            else {
                throw new Error("ZIP 条目没有可写出的数据。");
            }
            writer.finish();
            if (record.origin === "existing")
                record.sourceDataOffset = null;
        }
        const records: EntryRecord[] = [];
        for (const entry of this.#entries) {
            const record = entryRecords.get(entry)!;
            if (!record.deleted)
                records.push(record);
        }
        this.#writeCentralDirectoryAndTail(output, records);
        this.#streamOutput = output;
        const collected = output.finish();
        if (collected)
            this.#outputVolumes = collected;
        this.#sourceVolumeCount = output.usedVolumeCount;
    }
    /**
     * 把当前条目列表完整序列化为一个或多个内存卷，处理 ZIP64、分卷与描述符布局。
     * @returns 按卷号排列的完整归档字节数组。
     */
    #serializeVolumes(): Uint8Array[] {
        const entries = this.#entries;
        const forceZip64 = this.#forceZip64;
        const centralEncrypted = this.#centralDirectoryEncrypted;
        const splitSize = this.#splitSize;
        const marker = splitSize !== null && this.#spanningMarker;
        if (marker && splitSize !== null && splitSize < 4) {
            throw new RangeError("“splitSize”至少需要 4 字节以容纳分卷标记。");
        }
        const volumeChunks: Uint8Array[][] = [[]];
        const volumeSizes: number[] = [0];
        let disk = 0;
        /** 在内存卷序列化过程中追加一个新的空逻辑卷并初始化其大小。 */
        const newVolume = (): void => {
            volumeChunks.push([]);
            volumeSizes.push(0);
            disk++;
        };
        /**
         * 在内存序列化的当前卷写入不跨卷的原子块，返回其卷位置；空间不足时自动切卷。
         * @param chunk 待追加或处理的输入数据块。
         * @returns 原子块首字节所在的卷号与卷内偏移。
         */
        const appendAtomic = (chunk: Uint8Array): {
            /** 原子块所在的卷号。 */
            disk: number;  
            /** 原子块在卷内的字节偏移。 */
            offset: number;
        } => {
            if (splitSize !== null) {
                if (chunk.length > splitSize) {
                    throw new RangeError(`“splitSize”(${splitSize}) 太小，无法容纳 ${chunk.length} 字节的 ZIP 头部/目录记录。`);
                }
                if (volumeSizes[disk] > 0 && volumeSizes[disk] + chunk.length > splitSize) {
                    newVolume();
                }
            }
            const start = {
                /** 从零开始的分卷编号。 */
                disk,
                /** 在当前分卷内的字节偏移量。 */
                offset: volumeSizes[disk]
            };
            volumeChunks[disk].push(chunk);
            volumeSizes[disk] += chunk.length;
            return start;
        };
        /**
         * 在内存序列化的当前卷写入可跨卷拆分的流式字节，按 splitSize 逐卷填充。
         * @param chunk 待追加或处理的输入数据块。
         */
        const appendStream = (chunk: Uint8Array): void => {
            if (chunk.length === 0)
                return;
            if (splitSize === null) {
                volumeChunks[0].push(chunk);
                volumeSizes[0] += chunk.length;
                return;
            }
            let offset = 0;
            while (offset < chunk.length) {
                let remaining = splitSize - volumeSizes[disk];
                if (remaining <= 0) {
                    newVolume();
                    remaining = splitSize;
                }
                const take = Math.min(remaining, chunk.length - offset);
                volumeChunks[disk].push(chunk.subarray(offset, offset + take));
                volumeSizes[disk] += take;
                offset += take;
                if (volumeSizes[disk] >= splitSize && offset < chunk.length)
                    newVolume();
            }
        };
        if (marker) {
            volumeChunks[0].push(Uint8Array.from([0x50, 0x4B, 0x07, 0x08]));
            volumeSizes[0] = 4;
        }
        /** 内存序列化阶段预先计算出的单个条目写入信息（头、负载与中央目录字段）。 */
        interface BuildEntry {
            /** 待序列化的条目记录。 */
            record: EntryRecord;
            /** 条目名称的 UTF-8 字节。 */
            nameBytes: Uint8Array;
            /** 条目压缩或加密后的最终负载字节。 */
            payload: Uint8Array;
            /** 写入中央目录项的压缩大小（含加密开销）。 */
            compressedSize: number;
            /** 写入中央目录项的未压缩大小。 */
            uncompressedSize: number;
            /** 本地文件头中记录的 CRC32（AES AE-2 可为 0）。 */
            headerCrc: number;
            /** 头中写出的压缩方法编号（AES 为 99）。 */
            headerMethod: number;
            /** 条目使用的 ZIP 通用标志位组合。 */
            flags: number;
            /** 条目是否采用 WinZip AES（方法 99）。 */
            isAes: boolean;
            /** 本地文件头是否使用 ZIP64 扩展字段。 */
            zip64Local: boolean;
            /** 条目声明的解压所需版本。 */
            versionNeeded: number;
            /** 条目本地文件头字节。 */
            localHeader: Uint8Array;
            /** 条目起始卷号。 */
            diskStart: number;
            /** 本地文件头在起始卷内的偏移。 */
            localHeaderOffset: number;
        }
        const builds: BuildEntry[] = [];
        for (let buildIndex = 0; buildIndex < entries.length; buildIndex++) {
            const entry = entries[buildIndex];
            const record = entryRecords.get(entry)!;
            if (record.dirty || record.rawCompressed === null) {
                this.#prepareEntryData(record, record.uncompressedData ?? new Uint8Array(0));
            }
            const payload = record.rawCompressed ?? new Uint8Array(0);
            const nameBytes = utf8Encode(record.fullName);
            if (nameBytes.length > UINT16_MAX)
                throw new RangeError("ZIP 条目名称过长。");
            const isAes = isAesEncryption(record.encryptionMode);
            const encrypted = record.encryptionMode !== "none";
            const headerMethod = isAes ? METHOD_AES : record.compressionMethod;
            const headerCrc = isAes && record.aesVersion === 2 ? 0 : record.crc32;
            let flags = ((record.flags & 0x0006) | FLAG_UTF8) & ~(FLAG_DATA_DESCRIPTOR | FLAG_STRONG_ENCRYPTION | FLAG_ENCRYPTED);
            if (encrypted)
                flags |= FLAG_ENCRYPTED;
            const bits = strongBits(record.encryptionMode);
            if (bits)
                flags |= FLAG_STRONG_ENCRYPTION;
            if (record.encryptionMode === "zipcrypto" && record.zipCryptoTimeCheck)
                flags |= FLAG_DATA_DESCRIPTOR;
            const zip64Local = forceZip64 || payload.length > UINT32_MAX || record.uncompressedSize > UINT32_MAX;
            if (zip64Local && record.uncompressedSize > UINT32_MAX) {
                throw new RangeError("ZIP 条目未压缩大小超出安全范围。");
            }
            const localExtraParts: Uint8Array[] = [];
            const localUnknown = encodeExtraFields(record.localUnknownExtras);
            if (localUnknown.length > 0)
                localExtraParts.push(localUnknown);
            if (zip64Local) {
                const data64 = new Uint8Array(16);
                writeUint64LE(data64, 0, record.uncompressedSize);
                writeUint64LE(data64, 8, payload.length);
                localExtraParts.push(buildExtraField(EXTRA_ZIP64, data64));
            }
            if (bits && record.strongCertificate)
                localExtraParts.push(strongFieldForRecord(record, bits));
            if (isAes) {
                if (record.aesStrength !== 1 && record.aesStrength !== 2 && record.aesStrength !== 3) {
                    throw new Error("无效的 AES 加密强度。");
                }
                localExtraParts.push(buildAesExtra(record.aesVersion === 1 ? 1 : 2, record.aesStrength, record.compressionMethod));
            }
            const localExtra = concatChunks(localExtraParts);
            const strongVersion = bits ? (record.strongCertificate ? 61 : 51) : 0;
            const versionNeeded = Math.max(20, isAes ? 51 : 0, strongVersion, zip64Local ? 45 : 0, centralEncrypted ? 61 : 0);
            let localHeader: Uint8Array = new Uint8Array(30 + nameBytes.length + localExtra.length);
            writeUint32LE(localHeader, 0, SIG_LOCAL_FILE);
            writeUint16LE(localHeader, 4, versionNeeded);
            writeUint16LE(localHeader, 6, flags);
            writeUint16LE(localHeader, 8, headerMethod);
            writeUint16LE(localHeader, 10, record.dosTime);
            writeUint16LE(localHeader, 12, record.dosDate);
            writeUint32LE(localHeader, 14, headerCrc);
            writeUint32LE(localHeader, 18, zip64Local ? UINT32_MAX : payload.length);
            writeUint32LE(localHeader, 22, zip64Local ? UINT32_MAX : record.uncompressedSize);
            writeUint16LE(localHeader, 26, nameBytes.length);
            writeUint16LE(localHeader, 28, localExtra.length);
            localHeader.set(nameBytes, 30);
            if (localExtra.length > 0)
                localHeader.set(localExtra, 30 + nameBytes.length);
            if (centralEncrypted) {
                // 中央目录加密：本地头使用 16 位十六进制掩码名、零值字段且不含本地 extra。
                localHeader = buildMaskedLocalHeaderForCentralDirectory(localHeader, buildIndex + 1);
            }
            builds.push({
                /** 待序列化的条目记录。 */
                record,
                /** 条目名称的 UTF-8 字节。 */
                nameBytes,
                /** 条目压缩或加密后的最终负载字节。 */
                payload,
                /** 写入中央目录项的压缩大小（含加密开销）。 */
                compressedSize: payload.length,
                /** 写入中央目录项的未压缩大小。 */
                uncompressedSize: record.uncompressedSize,
                /** 本地文件头中记录的 CRC32（AES AE-2 可为 0）。 */
                headerCrc,
                /** 头中写出的压缩方法编号（AES 为 99）。 */
                headerMethod,
                /** 条目使用的 ZIP 通用标志位组合。 */
                flags,
                /** 条目是否采用 WinZip AES（方法 99）。 */
                isAes,
                /** 本地文件头是否使用 ZIP64 扩展字段。 */
                zip64Local,
                /** 条目声明的解压所需版本。 */
                versionNeeded,
                /** 条目本地文件头字节。 */
                localHeader,
                /** 条目起始卷号。 */
                diskStart: 0,
                /** 本地文件头在起始卷内的偏移。 */
                localHeaderOffset: 0
            });
        }
        for (const build of builds) {
            const localPosition = appendAtomic(build.localHeader);
            build.diskStart = localPosition.disk;
            build.localHeaderOffset = localPosition.offset;
            appendStream(build.payload);
            if (centralEncrypted) {
                // APPNOTE §7.3.2：bit3 之后的零数据描述符（所有字段为 0）。
                appendStream(zeroDataDescriptor(build.zip64Local));
            }
            else if ((build.flags & FLAG_DATA_DESCRIPTOR) !== 0) {
                const descriptor = new Uint8Array(build.zip64Local ? 24 : 16);
                writeUint32LE(descriptor, 0, 0x08074b50);
                writeUint32LE(descriptor, 4, build.headerCrc);
                if (build.zip64Local) {
                    writeUint64LE(descriptor, 8, build.compressedSize);
                    writeUint64LE(descriptor, 16, build.uncompressedSize);
                }
                else {
                    writeUint32LE(descriptor, 8, build.compressedSize);
                    writeUint32LE(descriptor, 12, build.uncompressedSize);
                }
                appendStream(descriptor);
            }
        }
        if (builds.length > UINT16_MAX) {
            for (const build of builds) {
                if (build.versionNeeded < 45) {
                    build.versionNeeded = 45;
                    writeUint16LE(build.localHeader, 4, 45);
                }
            }
        }
        let anyZip64 = forceZip64 || builds.some(
            /**
             * 检查本地头是否已使用 ZIP64 字段。
             * @param build 条目序列化结果。
             * @returns 本地头采用 ZIP64 时为真。
             */
            build => build.zip64Local
        );
        const centralRecords: Uint8Array[] = [];
        for (const build of builds) {
            const record = build.record;
            const needUncompressed = forceZip64 || build.uncompressedSize > UINT32_MAX;
            const needCompressed = forceZip64 || build.compressedSize > UINT32_MAX;
            const needOffset = forceZip64 || build.localHeaderOffset > UINT32_MAX;
            const needDisk = build.diskStart > UINT16_MAX;
            const entryZip64 = needUncompressed || needCompressed || needOffset || needDisk || build.zip64Local;
            const centralVersionNeeded = Math.max(build.versionNeeded, entryZip64 ? 45 : 0, centralEncrypted ? 61 : 0);
            const centralFlags = centralEncrypted ? (build.flags | FLAG_CENTRAL_DIRECTORY_ENCRYPTED) : build.flags;
            const zip64DataParts: Uint8Array[] = [];
            let zip64DataLength = 0;
            /**
             * 向中央目录项追加一个小端 64 位字段并推进写入偏移。
             * @param value 要写入中央目录项的无符号整数值。
             */
            const push64 = (value: number): void => {
                const part = new Uint8Array(8);
                writeUint64LE(part, 0, value);
                zip64DataParts.push(part);
                zip64DataLength += 8;
            };
            if (needUncompressed)
                push64(build.uncompressedSize);
            if (needCompressed)
                push64(build.compressedSize);
            if (needOffset)
                push64(build.localHeaderOffset);
            let diskField = build.diskStart;
            if (needDisk) {
                if (build.diskStart > UINT32_MAX)
                    throw new RangeError("ZIP64 起始磁盘号超出范围。");
                const part = new Uint8Array(4);
                writeUint32LE(part, 0, build.diskStart);
                zip64DataParts.push(part);
                zip64DataLength += 4;
                diskField = UINT16_MAX;
            }
            const extraParts: Uint8Array[] = [];
            const centralUnknown = encodeExtraFields(record.centralUnknownExtras);
            if (centralUnknown.length > 0)
                extraParts.push(centralUnknown);
            if (zip64DataLength > 0) {
                extraParts.push(buildExtraField(EXTRA_ZIP64, concatChunks(zip64DataParts, zip64DataLength)));
            }
            const bits = strongBits(record.encryptionMode);
            if (bits)
                extraParts.push(strongFieldForRecord(record, bits));
            if (build.isAes) {
                extraParts.push(buildAesExtra(record.aesVersion === 1 ? 1 : 2, record.aesStrength as 1 | 2 | 3, record.compressionMethod));
            }
            const centralExtra = concatChunks(extraParts);
            const commentBytes = record.commentBytes;
            if (commentBytes.length > UINT16_MAX)
                throw new RangeError("ZIP 条目注释过长。");
            const centralHeader = new Uint8Array(46 + build.nameBytes.length + centralExtra.length + commentBytes.length);
            writeUint32LE(centralHeader, 0, SIG_CENTRAL_DIRECTORY);
            writeUint16LE(centralHeader, 4, ((3 << 8) | Math.max(30, centralVersionNeeded)) & 0xFFFF);
            writeUint16LE(centralHeader, 6, centralVersionNeeded);
            writeUint16LE(centralHeader, 8, centralFlags);
            writeUint16LE(centralHeader, 10, build.headerMethod);
            writeUint16LE(centralHeader, 12, record.dosTime);
            writeUint16LE(centralHeader, 14, record.dosDate);
            writeUint32LE(centralHeader, 16, build.headerCrc);
            writeUint32LE(centralHeader, 20, needCompressed ? UINT32_MAX : build.compressedSize);
            writeUint32LE(centralHeader, 24, needUncompressed ? UINT32_MAX : build.uncompressedSize);
            writeUint16LE(centralHeader, 28, build.nameBytes.length);
            writeUint16LE(centralHeader, 30, centralExtra.length);
            writeUint16LE(centralHeader, 32, commentBytes.length);
            writeUint16LE(centralHeader, 34, diskField);
            writeUint16LE(centralHeader, 36, record.internalAttributes);
            writeUint32LE(centralHeader, 38, record.externalAttributes);
            writeUint32LE(centralHeader, 42, needOffset ? UINT32_MAX : build.localHeaderOffset);
            centralHeader.set(build.nameBytes, 46);
            if (centralExtra.length > 0)
                centralHeader.set(centralExtra, 46 + build.nameBytes.length);
            if (commentBytes.length > 0)
                centralHeader.set(commentBytes, 46 + build.nameBytes.length + centralExtra.length);
            centralRecords.push(centralHeader);
            record.zip64 = entryZip64;
            if (entryZip64)
                anyZip64 = true;
        }
        const entriesByDisk = new Map<number, number>();
        let centralStartDisk = disk;
        let centralStartOffset = volumeSizes[disk];
        let centralDirectorySize = 0;
        if (centralEncrypted) {
            const archiveComment = this.#commentBytes;
            if (archiveComment.length > UINT16_MAX)
                throw new RangeError("ZIP 归档注释过长。");
            // 中央目录明文按原顺序拼接后整体压缩/加密，再写入当前位置。
            const plain = concatChunks(centralRecords);
            const encoded = encodeCentralDirectory(plain, this.#centralDirectoryEncodeOptions());
            if (splitSize !== null && volumeSizes[disk] >= splitSize)
                newVolume();
            centralStartDisk = disk;
            centralStartOffset = volumeSizes[disk];
            appendStream(encoded.bytes);
            centralDirectorySize = encoded.bytes.length;
            const v2Length = 12 + 72 + encoded.info.hashLength;
            const tailLength = v2Length + 20 + 22 + archiveComment.length;
            if (splitSize !== null && tailLength > splitSize) {
                throw new RangeError(`“splitSize”(${splitSize}) 太小，无法容纳 ${tailLength} 字节的 ZIP 结束记录。`);
            }
            const tailOnNewDisk = splitSize !== null && volumeSizes[disk] > 0 && volumeSizes[disk] + tailLength > splitSize;
            const lastDisk = tailOnNewDisk ? disk + 1 : disk;
            const tailOffsetOnDisk = tailOnNewDisk ? 0 : volumeSizes[disk];
            const v2 = buildZip64EndV2({
                /** 创建归档的程序版本与主机系统标识（16 位）。 */
                versionMadeBy: 0x032D,
                /** 解压所需的最低版本（16 位）；带 v2 时按 APPNOTE §7.3.5 建议设为 62。 */
                versionNeeded: 62,
                /** 当前磁盘号（u32）。 */
                diskNumber: lastDisk,
                /** 中央目录起始磁盘号（u32）。 */
                centralDirectoryDisk: centralStartDisk,
                /** 当前磁盘上的中央目录条目数（u64 安全整数）；启用加密时按 APPNOTE §7.3.5 通常写 0。 */
                entriesOnDisk: 0,
                /** 中央目录条目总数（u64 安全整数）。 */
                totalEntries: builds.length,
                /** 中央目录大小（u64 安全整数）。 */
                centralDirectorySize: encoded.bytes.length,
                /** 中央目录相对偏移（u64 安全整数）。 */
                centralDirectoryOffset: centralStartOffset
            }, encoded.info);
            const locator = buildZip64Locator(lastDisk, tailOffsetOnDisk, lastDisk + 1);
            const tail = new Uint8Array(tailLength);
            tail.set(v2, 0);
            tail.set(locator, v2Length);
            const eocdOffsetInTail = v2Length + 20;
            writeUint32LE(tail, eocdOffsetInTail, SIG_END_OF_CENTRAL_DIRECTORY);
            writeUint16LE(tail, eocdOffsetInTail + 4, lastDisk > UINT16_MAX ? UINT16_MAX : lastDisk);
            writeUint16LE(tail, eocdOffsetInTail + 6, centralStartDisk > UINT16_MAX ? UINT16_MAX : centralStartDisk);
            // APPNOTE §7.3.6：经典 EOCD 的 totalEntries/entriesOnDisk 与 size/offset 使用占位值，注释不加密。
            writeUint16LE(tail, eocdOffsetInTail + 8, 0);
            writeUint16LE(tail, eocdOffsetInTail + 10, UINT16_MAX);
            writeUint32LE(tail, eocdOffsetInTail + 12, UINT32_MAX);
            writeUint32LE(tail, eocdOffsetInTail + 16, UINT32_MAX);
            writeUint16LE(tail, eocdOffsetInTail + 20, archiveComment.length);
            if (archiveComment.length > 0)
                tail.set(archiveComment, eocdOffsetInTail + 22);
            const actualTailPosition = appendAtomic(tail);
            if (actualTailPosition.disk !== lastDisk || actualTailPosition.offset !== tailOffsetOnDisk) {
                throw new Error("ZIP 尾部实际写入位置与预测不一致。");
            }
            this.#zip64Used = true;
            return volumeChunks.map(
                /**
                 * 合并同一逻辑卷内的数据块。
                 * @param chunks 按写入顺序排列的卷内块列表。
                 * @returns 完整的单卷字节数组。
                 */
                chunks => concatChunks(chunks)
            );
        }
        for (let i = 0; i < centralRecords.length; i++) {
            const header = centralRecords[i];
            const position = appendAtomic(header);
            if (i === 0) {
                centralStartDisk = position.disk;
                centralStartOffset = position.offset;
            }
            entriesByDisk.set(position.disk, (entriesByDisk.get(position.disk) ?? 0) + 1);
            centralDirectorySize += header.length;
        }
        if (centralRecords.length === 0) {
            centralStartDisk = disk;
            centralStartOffset = volumeSizes[disk];
            centralDirectorySize = 0;
        }
        let needZip64 = forceZip64
            || anyZip64
            || builds.length > UINT16_MAX
            || centralDirectorySize > UINT32_MAX
            || centralStartOffset > UINT32_MAX
            || centralStartDisk > UINT16_MAX;
        const archiveComment = this.#commentBytes;
        if (archiveComment.length > UINT16_MAX)
            throw new RangeError("ZIP 归档注释过长。");
        let needZip64Tail = needZip64;
        let tailLength = 0;
        let tailOnNewDisk = false;
        let lastDisk = disk;
        let entriesOnLastDisk = 0;
        for (let iteration = 0; iteration < 4; iteration++) {
            tailLength = (needZip64Tail ? 56 + 20 : 0) + 22 + archiveComment.length;
            if (splitSize !== null && tailLength > splitSize) {
                throw new RangeError(`“splitSize”(${splitSize}) 太小，无法容纳 ${tailLength} 字节的 ZIP 结束记录。`);
            }
            tailOnNewDisk = splitSize !== null && volumeSizes[disk] > 0 && volumeSizes[disk] + tailLength > splitSize;
            lastDisk = tailOnNewDisk ? disk + 1 : disk;
            entriesOnLastDisk = tailOnNewDisk ? 0 : (entriesByDisk.get(lastDisk) ?? 0);
            if (!needZip64Tail && (lastDisk > UINT16_MAX || entriesOnLastDisk > UINT16_MAX || disk + 1 > UINT16_MAX)) {
                needZip64Tail = true;
                continue;
            }
            break;
        }
        needZip64 = needZip64Tail;
        const tailOffsetOnDisk = tailOnNewDisk ? 0 : volumeSizes[lastDisk];
        const tail = new Uint8Array(tailLength);
        let eocdOffsetInTail = 0;
        if (needZip64) {
            writeUint32LE(tail, 0, SIG_ZIP64_EOCD);
            writeUint64LE(tail, 4, 44);
            writeUint16LE(tail, 12, 0x032D); // Unix 系统，版本 4.5
            writeUint16LE(tail, 14, 45);
            writeUint32LE(tail, 16, lastDisk);
            writeUint32LE(tail, 20, centralStartDisk);
            writeUint64LE(tail, 24, entriesOnLastDisk);
            writeUint64LE(tail, 32, builds.length);
            writeUint64LE(tail, 40, centralDirectorySize);
            writeUint64LE(tail, 48, centralStartOffset);
            writeUint32LE(tail, 56, SIG_ZIP64_LOCATOR);
            writeUint32LE(tail, 60, lastDisk);
            writeUint64LE(tail, 64, tailOffsetOnDisk);
            writeUint32LE(tail, 72, lastDisk + 1);
            eocdOffsetInTail = 76;
        }
        writeUint32LE(tail, eocdOffsetInTail, SIG_END_OF_CENTRAL_DIRECTORY);
        writeUint16LE(tail, eocdOffsetInTail + 4, needZip64 && lastDisk > UINT16_MAX ? UINT16_MAX : lastDisk);
        writeUint16LE(tail, eocdOffsetInTail + 6, needZip64 && centralStartDisk > UINT16_MAX ? UINT16_MAX : centralStartDisk);
        if (needZip64) {
            writeUint16LE(tail, eocdOffsetInTail + 8, UINT16_MAX);
            writeUint16LE(tail, eocdOffsetInTail + 10, UINT16_MAX);
            writeUint32LE(tail, eocdOffsetInTail + 12, UINT32_MAX);
            writeUint32LE(tail, eocdOffsetInTail + 16, UINT32_MAX);
        }
        else {
            writeUint16LE(tail, eocdOffsetInTail + 8, entriesOnLastDisk);
            writeUint16LE(tail, eocdOffsetInTail + 10, builds.length);
            writeUint32LE(tail, eocdOffsetInTail + 12, centralDirectorySize);
            writeUint32LE(tail, eocdOffsetInTail + 16, centralStartOffset);
        }
        writeUint16LE(tail, eocdOffsetInTail + 20, archiveComment.length);
        if (archiveComment.length > 0)
            tail.set(archiveComment, eocdOffsetInTail + 22);
        appendAtomic(tail);
        this.#zip64Used = needZip64;
        return volumeChunks.map(
            /**
             * 合并同一逻辑卷内的数据块。
             * @param chunks 按写入顺序排列的卷内块列表。
             * @returns 完整的单卷字节数组。
             */
            chunks => concatChunks(chunks)
        );
    }
}
/** 轻量级静态便捷入口（可选），与 ZipArchive 使用同一套实现。 */
export class ZipFile {
    /**
     * ZipFile 静态打开入口，委托 ZipArchive.open 并支持模式/选项快捷写法。
     * @param source 单个输入/输出流或字节数据，或按卷排列的源/目标数组。
     * @param mode 归档模式、选项对象，或布尔型 leaveOpen 简写。
     * @param leaveOpenOrOptions 第三参数：leaveOpen 布尔值，或选项对象。
     * @param options 可选的附加归档选项。
     * @returns 按指定模式打开的 ZIP 归档。
     */
    public static open(source: ZipArchiveSource, mode: ZipArchiveModeInput | boolean | ZipArchiveOptions = ZipArchiveMode.read, leaveOpenOrOptions: boolean | ZipArchiveOptions = false, options?: ZipArchiveOptions): ZipArchive {
        return ZipArchive.open(source, mode, leaveOpenOrOptions, options);
    }
    /**
     * 只读打开单个流、字节数组或卷数组；可指定 leaveOpen 或选项对象。
     * @param source 只读打开的流、字节数组或卷数组。
     * @param leaveOpenOrOptions 第二参数：leaveOpen 布尔值，或只读选项对象。
     * @param options 可选的附加只读选项。
     * @returns 由给定数据源打开的只读归档。
     */
    public static openRead(source: ZipArchiveSource, leaveOpenOrOptions: boolean | ZipArchiveOptions = false, options?: ZipArchiveOptions): ZipArchive {
        return new ZipArchive(source, ZipArchiveMode.read, leaveOpenOrOptions, options);
    }
    /**
     * 创建新的 ZIP 文件到单个流或流数组，关闭时写出完整归档或分卷。
     * @param source 单个可写输出流或按卷排列的可写输出流数组。
     * @param leaveOpenOrOptions 第二参数：leaveOpen 布尔值，或归档选项对象。
     * @param options 可选的附加归档选项。
     * @returns 使用指定输出目标的新归档。
     */
    public static create(source: ZipArchiveSource, leaveOpenOrOptions: boolean | ZipArchiveOptions = false, options?: ZipArchiveOptions): ZipArchive {
        return ZipArchive.create(source, leaveOpenOrOptions, options);
    }
    /**
     * 从多卷输入打开只读 ZIP 归档。
     * @param volumes 按卷顺序排列的输入流或字节数据。
     * @param options 只读归档的密码与分卷选项。
     * @returns 按输入卷顺序打开的只读归档。
     */
    public static openVolumes(volumes: ZipVolumeSource[], options: ZipArchiveOptions = {}): ZipArchive {
        return ZipArchive.openVolumes(volumes, options);
    }
    /**
     * 打开多卷 ZIP 归档的别名入口。
     * @param volumes 按卷顺序排列的输入流或字节数据。
     * @param options 只读归档的密码与分卷选项。
     * @returns 与 openVolumes 等效的多卷只读归档。
     */
    public static fromVolumes(volumes: ZipVolumeSource[], options: ZipArchiveOptions = {}): ZipArchive {
        return ZipArchive.fromVolumes(volumes, options);
    }
    /**
     * 创建收集在内存中的分卷 ZIP 归档，关闭后通过 volumes 读取各卷。
     * @param splitSize 每个内存输出卷允许的最大字节数。
     * @param options 分卷标记、密码、加密与 ZIP64 选项。
     * @returns 将输出收集到内存的分卷归档。
     */
    public static createSplit(splitSize: number, options: ZipArchiveOptions = {}): ZipArchive {
        return ZipArchive.createSplit(splitSize, options);
    }
}
export default ZipArchive;
