/**
 * 纯 TypeScript 的 ZIP 中央目录加密（Central Directory Encryption，PKWARE APPNOTE 6.3.10 §7.3/§7.5）核心。
 *
 * 本模块只负责中央目录明文的压缩、哈希、SES（Strong Encryption Specification）加解密，
 * 以及 Zip64 End of Central Directory Version 2 记录、本地文件头掩码辅助；不读写归档容器。
 * 加解密算法复用 {@link ./zip-strong} 的密码/证书实现，压缩复用 {@link ./deflate-codec}，
 * 哈希复用 `src/crypto/hash/` 下的纯 TypeScript 实现，不依赖第三方库或 Node 内置模块。
 */
import { MD5 } from "../crypto/hash/md5.js";
import { SHA1 } from "../crypto/hash/sha1.js";
import { SHA256 } from "../crypto/hash/sha256.js";
import { SHA384, SHA512 } from "../crypto/hash/sha512.js";
import type { RSA } from "../crypto/asymmetric/rsa.js";
import { crc32, deflateRaw, inflateRaw } from "./deflate-codec.js";
import {
    StrongCertificateDecryptor,
    StrongCertificateEncryptor,
    StrongDecryptor,
    StrongEncryptor,
    parseStrongHeaderHeader,
    type StrongBits,
    type StrongRecipientInput
} from "./zip-strong.js";

/** Zip64 EOCD v2 记录的 32 位签名（小端存储为 `50 4B 06 06`）。 */
const ZIP64_EOCD_SIGNATURE = 0x06064b50;
/** Zip64 EOCD 定位器的 32 位签名（小端存储为 `50 4B 06 07`）。 */
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
/** 本地文件头（Local File Header）的 32 位签名。 */
const LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50;
/** Zip64 EOCD 签名（4）+ 记录大小字段（8）的固定前缀长度。 */
const ZIP64_EOCD_PREFIX_SIZE = 12;
/** Zip64 EOCD v1 固定正文长度（APPNOTE §4.3.14 的 11 个固定字段，去除签名与 size 字段）。 */
const ZIP64_EOCD_V1_BODY_SIZE = 44;
/** Zip64 EOCD v2 固定正文长度：v1 的 44 字节加 §7.3.4 新增的 28 字节固定字段。 */
const ZIP64_EOCD_V2_FIXED_BODY_SIZE = 72;
/** Zip64 EOCD v2 在 v1 固定字段之后新增的固定字段长度：Compression Method 到 Hash Length。 */
const ZIP64_EOCD_V2_FIXED_FIELDS_SIZE = 28;
/** Zip64 EOCD 定位器总长度：签名 4 + 磁盘号 4 + 偏移 8 + 磁盘总数 4。 */
const ZIP64_LOCATOR_SIZE = 20;
/** 本地文件头固定部分长度。 */
const LOCAL_FILE_HEADER_SIZE = 30;
/** 中央目录掩码文件名的固定长度（16 位大写十六进制）。 */
const MASKED_NAME_LENGTH = 16;
/** AES 分组与 PKCS#7 填充的块长度。 */
const BLOCK = 16;
/** 未知或无效数据时使用的通用中文错误。 */
const INVALID = "ZIP 强加密头无效或不完整。";
/** 未指定哈希算法时使用的标识：不计算哈希。 */
const HASH_NONE = 0;
/** CRC32 哈希算法标识（APPNOTE §7.3.4）。 */
const HASH_CRC32 = 0x0001;
/** MD5 哈希算法标识（APPNOTE §7.3.4）。 */
const HASH_MD5 = 0x8003;
/** SHA-1 哈希算法标识（APPNOTE §7.3.4）。 */
const HASH_SHA1 = 0x8004;
/** SHA-256 哈希算法标识（APPNOTE §7.3.4）。 */
const HASH_SHA256 = 0x800c;
/** SHA-384 哈希算法标识（APPNOTE §7.3.4）。 */
const HASH_SHA384 = 0x800d;
/** SHA-512 哈希算法标识（APPNOTE §7.3.4）。 */
const HASH_SHA512 = 0x800e;

/**
 * 归档中央目录加密时设置到本地文件头与中央目录头 General Purpose Bit Flag 的位 13。
 * 该位表示中央目录已加密，且本地文件头中指定字段已被掩码（APPNOTE §7.2.2/§7.3.2）。
 */
export const ZIP_FLAG_CENTRAL_DIRECTORY_ENCRYPTED = 0x2000;

/**
 * 启用中央目录加密的 Zip64 End of Central Directory 记录（v2）的 Version Needed to Extract 建议值。
 * APPNOTE §7.3.5 规定该记录应设为 62；本地文件头的 Version Needed to Extract 不应被强制改为 62，
 * 而应保留解压该文件实际需要的版本（APPNOTE §7.3.2）。
 */
export const ZIP64_EOCD_V2_VERSION_NEEDED = 62;

/**
 * 中央目录支持的压缩方法。
 * 0 = Store（不压缩），8 = Deflate（原始 deflate 流，无 zlib/gzip 头）。
 */
export type ZipCentralDirectoryCompression = 0 | 8 | "store" | "deflate";

/**
 * 中央目录哈希算法标识（APPNOTE §7.3.4 HashID）。
 * 0x0000 = none，0x0001 = CRC32，0x8003 = MD5，0x8004 = SHA1，
 * 0x800C = SHA256，0x800D = SHA384，0x800E = SHA512。
 */
export type ZipCentralDirectoryHashId = 0 | 1 | 0x8003 | 0x8004 | 0x800c | 0x800d | 0x800e;

/**
 * 中央目录哈希算法的小写名称，作为数字 HashID 的便捷别名。
 */
export type ZipCentralDirectoryHashName = "none" | "crc32" | "md5" | "sha1" | "sha256" | "sha384" | "sha512";

/**
 * 中央目录哈希算法输入：数字 HashID 或名称字符串。
 */
export type ZipCentralDirectoryHashInput = ZipCentralDirectoryHashId | ZipCentralDirectoryHashName;

/**
 * 压缩方法与哈希算法的固定规格。
 */
const HASH_LENGTHS: Readonly<Record<ZipCentralDirectoryHashId, number>> = {
    /** 不生成摘要，摘要字段长度为零。 */
    [HASH_NONE]: 0,
    /** CRC32 校验值的字节数。 */
    [HASH_CRC32]: 4,
    /** MD5 校验值的字节数。 */
    [HASH_MD5]: 16,
    /** SHA1 校验值的字节数。 */
    [HASH_SHA1]: 20,
    /** SHA256 校验值的字节数。 */
    [HASH_SHA256]: 32,
    /** SHA384 校验值的字节数。 */
    [HASH_SHA384]: 48,
    /** SHA512 校验值的字节数。 */
    [HASH_SHA512]: 64
};

/**
 * Zip64 EOCD v2 记录与编码结果中描述的中央目录加密信息（APPNOTE §7.3.4）。
 * 大小字段均为不含 Archive Decryption Header 的字节数。
 */
export interface ZipCentralDirectoryEncryptionInfo {
    /** 压缩中央目录使用的压缩方法（u16）：0 = Store，8 = Deflate。 */
    readonly compressionMethod: number;
    /** 压缩并加密后的中央目录数据大小（u64，按安全整数表示），不含 Archive Decryption Header，包含 PKCS#7 填充。 */
    readonly compressedSize: number;
    /** 压缩前的中央目录明文大小（u64，按安全整数表示）。 */
    readonly originalSize: number;
    /** 强加密算法标识（u16）：0x660E = AES-128，0x660F = AES-192，0x6610 = AES-256。 */
    readonly algorithmId: number;
    /** AES 主会话密钥位数：128、192 或 256。 */
    readonly bits: StrongBits;
    /** 强加密处理标志位（u16）：0x0001 密码，0x0102 仅证书，0x0103 密码或证书组合。 */
    readonly flags: number;
    /** 原始中央目录明文的哈希算法标识（u16），0 表示未计算哈希。 */
    readonly hashId: number;
    /** HashData 的字节长度（u16）；hashId 为 0 时必须为 0。 */
    readonly hashLength: number;
    /** 原始中央目录明文的哈希数据；hashId 为 0 时为空数组。 */
    readonly hashData: Uint8Array;
}

/**
 * {@link encodeCentralDirectory} 的完整结果。
 */
export interface ZipCentralDirectoryEncoded {
    /** Archive Decryption Header 字节，格式与文件解密头相同（SES 记录格式 3，显式 16 字节 IV）。 */
    readonly archiveDecryptionHeader: Uint8Array;
    /** 仅加密后的压缩中央目录数据（不含 Archive Decryption Header）。 */
    readonly encryptedData: Uint8Array;
    /** 连续存放的 Archive Decryption Header 与 encryptedData，等价于中央目录加密段完整字节。 */
    readonly bytes: Uint8Array;
    /** 与本次编码对应的中央目录加密信息，可直接用于 {@link decodeCentralDirectory} 或 Zip64 EOCD v2。 */
    readonly info: ZipCentralDirectoryEncryptionInfo;
}

/**
 * {@link encodeCentralDirectory} 的选项。
 */
export interface EncodeCentralDirectoryOptions {
    /** 可选密码；字符串按 UTF-8 编码。仅提供密码时使用单密码 SES；同时提供 recipients 时作为组合模式密码。 */
    readonly password?: Uint8Array | string;
    /** 可选 X.509 证书/RSA 公钥接收者列表；非空时优先使用证书模式，若同时提供 password 则为密码或证书组合模式。 */
    readonly recipients?: readonly StrongRecipientInput[];
    /** AES 密钥位数，默认 256；仅支持 128、192 或 256。 */
    readonly bits?: StrongBits;
    /** 压缩方法，默认 0（Store）；8 或 "deflate" 使用原始 Deflate。运行时校验 0/8 及名称别名。 */
    readonly compression?: ZipCentralDirectoryCompression | number;
    /** 按原始明文计算的哈希算法，默认 "none"（0）；支持 none/crc32/md5/sha1/sha256/sha384/sha512 或对应 HashID。 */
    readonly hash?: ZipCentralDirectoryHashInput | number;
}

/**
 * {@link decodeCentralDirectory} 的选项。
 */
export interface DecodeCentralDirectoryOptions {
    /** 密码（Uint8Array 或 UTF-8 字符串）；用于密码模式、组合模式或证书模式组合头的密码回退。 */
    readonly password?: Uint8Array | string;
    /** RSA 私钥（RSA 实例、PKCS#8/PKCS#1 PEM 或 DER）；用于证书模式或组合模式的证书优先解密。 */
    readonly privateKey?: RSA | Uint8Array | string;
}

/**
 * {@link decodeCentralDirectory} 的解码结果。
 */
export interface DecodedCentralDirectory {
    /** 解码得到的中央目录明文（已去除 PKCS#7 填充并按需解压）。 */
    readonly plain: Uint8Array;
    /** Archive Decryption Header 占用的字节数。 */
    readonly headerLength: number;
    /** 加密数据段（不含头）的字节数，即 info.compressedSize。 */
    readonly compressedDataLength: number;
}

/**
 * 解析后的 Zip64 EOCD v2 记录内容。
 * 当记录为 v1（或 v1 加短扩展数据）时 encryptedDirectory 为 undefined。
 * extensibleData 始终存在：没有尾随扩展数据时为空数组。
 */
export interface ParsedZip64EndV2 {
    /** 创建归档的程序版本与主机系统标识（高字节为主机系统，低字节为版本号）。 */
    versionMadeBy: number;
    /** 解压所需的最低版本（16 位）；启用 v2 时建议为 62。 */
    versionNeeded: number;
    /** 当前磁盘号（u32，Number of this disk）。 */
    diskNumber: number;
    /** 中央目录起始磁盘号（u32）。 */
    centralDirectoryDisk: number;
    /** 当前磁盘上的中央目录条目数（u64 安全整数）。 */
    entriesOnDisk: number;
    /** 中央目录条目总数（u64 安全整数）。 */
    totalEntries: number;
    /** 中央目录大小（u64 安全整数）。 */
    centralDirectorySize: number;
    /** 中央目录相对起始磁盘的偏移（u64 安全整数）；加密时指向 Archive Decryption Header。 */
    centralDirectoryOffset: number;
    /** v2 中央目录加密信息；仅当 recordSize >= 72 且成功解析 v2 字段时存在。 */
    encryptedDirectory?: ZipCentralDirectoryEncryptionInfo;
    /** 记录内除固定字段、v2 字段与 HashData 之外的尾随扩展数据（可能为空数组）。 */
    extensibleData: Uint8Array;
}

/**
 * 可构建为 Zip64 EOCD 记录的字段集合。
 * 使用 {@link buildZip64EndV2} 写入时，recordSize 按 44（v1）或 72 + hashLength（v2）再加 extensibleData.length 自动计算。
 */
export interface Zip64EndRecordV2 {
    /** 创建归档的程序版本与主机系统标识（16 位）。 */
    versionMadeBy: number;
    /** 解压所需的最低版本（16 位）；带 v2 时按 APPNOTE §7.3.5 建议设为 62。 */
    versionNeeded: number;
    /** 当前磁盘号（u32）。 */
    diskNumber: number;
    /** 中央目录起始磁盘号（u32）。 */
    centralDirectoryDisk: number;
    /** 当前磁盘上的中央目录条目数（u64 安全整数）；启用加密时按 APPNOTE §7.3.5 通常写 0。 */
    entriesOnDisk: number;
    /** 中央目录条目总数（u64 安全整数）。 */
    totalEntries: number;
    /** 中央目录大小（u64 安全整数）。 */
    centralDirectorySize: number;
    /** 中央目录相对偏移（u64 安全整数）。 */
    centralDirectoryOffset: number;
    /** 可选尾随扩展数据（原样放在记录末尾并计入 recordSize）。 */
    extensibleData?: Uint8Array;
    /** 可选 v2 中央目录加密信息；第二个参数 info 未提供时使用本字段。 */
    encryptedDirectory?: ZipCentralDirectoryEncryptionInfo;
}

/**
 * {@link maskLocalHeaderFields} 的选项。
 */
export interface MaskLocalHeaderOptions {
    /** 条目从 1 开始的序号（number 或 bigint）；提供后把本地头文件名替换为 16 位大写十六进制掩码名。 */
    readonly sequenceIndex?: number | bigint;
    /** 真实文件名（可选），仅用于校验本地头现有文件名与预期一致，不会写入掩码结果。 */
    readonly actualName?: string | Uint8Array;
}

/**
 * {@link maskLocalHeaderFields} 的第二个参数可接受的输入。
 * 字符串/Uint8Array 表示真实文件名；number/bigint 表示序号；对象表示选项。
 */
export type MaskLocalHeaderInput = string | Uint8Array | number | bigint | MaskLocalHeaderOptions;

/**
 * 把任意字节数组包装为仅覆盖其字节偏移与长度的 DataView。
 * @param bytes 要读取或写入的字节数组。
 * @returns 与输入字节数组覆盖范围一致的数据视图。
 */
function view(bytes: Uint8Array): DataView {
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/**
 * 顺序拼接多个字节数组为一个新的连续数组；不修改任何输入。
 * @param parts 要拼接的字节数组列表，允许为空。
 * @returns 包含各段输入内容的独立数组。
 */
function joinBytes(...parts: Uint8Array[]): Uint8Array {
    let total = 0;
    for (const part of parts)
        total += part.length;
    const out = new Uint8Array(total);
    let at = 0;
    for (const part of parts) {
        out.set(part, at);
        at += part.length;
    }
    return out;
}

/**
 * 以恒定时间逐字节比较两个字节数组是否相等。
 * @param a 第一个待比较字节数组。
 * @param b 第二个待比较字节数组。
 * @returns 长度与各字节均相同时为 true。
 */
function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length)
        return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++)
        diff |= a[i] ^ b[i];
    return diff === 0;
}

/**
 * 判断数字是否为受支持的中央目录哈希算法标识。
 * @param value 待判断的数值。
 * @returns 数值为受支持的哈希编号时为 true。
 */
function isHashId(value: number): value is ZipCentralDirectoryHashId {
    return Number.isInteger(value) && Object.prototype.hasOwnProperty.call(HASH_LENGTHS, value);
}

/**
 * 把 HashID 格式化为 4 位大写十六进制（用于中文错误信息）。
 * @param value 待格式化的哈希算法标识。
 * @returns 补齐到四位的十六进制标识文本。
 */
function formatHashId(value: number): string {
    if (Number.isInteger(value) && value >= 0)
        return `0x${value.toString(16).toUpperCase().padStart(4, "0")}`;
    return String(value);
}

/**
 * 把哈希算法名称或数字标识归一化为受支持的 HashID。
 * @param input 哈希算法输入；undefined 视为 0（none）。
 * @returns 选定哈希算法的规范编号。
 */
function normalizeHashId(input: ZipCentralDirectoryHashInput | number | undefined): ZipCentralDirectoryHashId {
    if (input === undefined)
        return HASH_NONE;
    if (typeof input === "number") {
        if (isHashId(input))
            return input;
        throw new Error(`不支持的中央目录哈希算法标识：${formatHashId(input)}。`);
    }
    if (typeof input === "string") {
        switch (input.trim().toLowerCase()) {
            case "none":
                return HASH_NONE;
            case "crc32":
            case "crc-32":
                return HASH_CRC32;
            case "md5":
                return HASH_MD5;
            case "sha1":
            case "sha-1":
                return HASH_SHA1;
            case "sha256":
            case "sha-256":
                return HASH_SHA256;
            case "sha384":
            case "sha-384":
                return HASH_SHA384;
            case "sha512":
            case "sha-512":
                return HASH_SHA512;
            default:
                throw new Error(`不支持的中央目录哈希算法：“${input}”。`);
        }
    }
    throw new TypeError("中央目录哈希算法必须是数字 HashID 或名称字符串。");
}

/**
 * 把压缩方法输入归一化为 0 或 8。
 * @param input 压缩方法输入；undefined 默认 0（Store）。
 * @returns 仅存储时为 0，使用 Deflate 时为 8。
 */
function normalizeCompressionMethod(input: ZipCentralDirectoryCompression | number | undefined): 0 | 8 {
    if (input === undefined)
        return 0;
    if (input === 0 || input === 8)
        return input;
    if (typeof input === "string") {
        switch (input.trim().toLowerCase()) {
            case "store":
            case "stored":
            case "none":
                return 0;
            case "deflate":
            case "deflated":
                return 8;
            default:
                break;
        }
    }
    throw new Error("不支持的中央目录压缩方法：仅支持 0（Store）或 8（Deflate）。");
}

/**
 * 校验并返回强加密密钥位数（128、192 或 256）。
 * @param bits 待校验的密钥位数。
 * @returns 已验证的 AES 密钥位数。
 */
function checkBits(bits: number): StrongBits {
    if (bits !== 128 && bits !== 192 && bits !== 256)
        throw new Error("不支持的 ZIP 强加密密钥长度，仅支持 128、192 或 256 位。");
    return bits;
}

/**
 * 返回与密钥位数对应的 PKWARE 强加密算法标识。
 * @param bits 已校验的 AES 密钥位数。
 * @returns 对应的 PKWARE 算法编号。
 */
function algorithmIdForBits(bits: StrongBits): number {
    if (bits === 128)
        return 0x660e;
    if (bits === 192)
        return 0x660f;
    return 0x6610;
}

/**
 * 校验中央目录加密信息中的算法标识、密钥位数与处理标志组合。
 * 规则与 `zip-strong.ts` 中解析记录头 Profile 的规则保持一致，拒绝未知标志和不支持的证书标志组合。
 * @param algorithmId 要校验的强加密算法标识。
 * @param bits 要校验的密钥位数。
 * @param flags 要校验的处理标志位。
 * @returns 与算法及标志匹配的密钥位数。
 */
function validateStrongProfile(algorithmId: number, bits: number, flags: number): StrongBits {
    const checked = checkBits(bits);
    if (algorithmId !== algorithmIdForBits(checked))
        throw new Error("不支持的 ZIP 强加密算法或标志：算法标识与密钥位数不匹配。");
    if (!Number.isInteger(flags) || flags < 0 || flags > 0xffff)
        throw new Error("ZIP 强加密标志无效。");
    if (flags & 0x4000)
        throw new Error("不支持使用 3DES-168 解密 ErdData 的 ZIP 强加密标志（0x4000）。");
    if (flags & ~0x0103)
        throw new Error("不支持的 ZIP 强加密标志位。");
    const low = flags & 0x0003;
    if (low === 0)
        throw new Error("ZIP 强加密标志未声明密码或证书解密方式。");
    const certificates = (low & 0x0002) !== 0;
    if ((flags & 0x0100) !== 0 && !certificates)
        throw new Error("ZIP 强加密非 OAEP 标志 0x0100 仅适用于证书方式。");
    if (certificates && (flags & 0x0100) === 0)
        throw new Error("仅支持非 OAEP 的 ZIP 证书加密（Flags 必须包含 0x0100）。");
    return checked;
}

/**
 * 校验中央目录加密信息对象的全部字段，包括压缩方法、大小、算法/位数/标志组合与哈希字段。
 * @param info 待校验的中央目录加密信息。
 */
function validateEncryptionInfo(info: ZipCentralDirectoryEncryptionInfo): void {
    if (info === null || typeof info !== "object")
        throw new TypeError("中央目录加密信息必须是对象。");
    if (info.compressionMethod !== 0 && info.compressionMethod !== 8)
        throw new Error("不支持的中央目录压缩方法：仅支持 0（Store）和 8（Deflate）。");
    if (!Number.isSafeInteger(info.compressedSize) || info.compressedSize < 0)
        throw new RangeError("中央目录压缩大小必须是非负安全整数。");
    if (!Number.isSafeInteger(info.originalSize) || info.originalSize < 0)
        throw new RangeError("中央目录原始大小必须是非负安全整数。");
    validateStrongProfile(info.algorithmId, info.bits, info.flags);
    if (!Number.isInteger(info.hashId) || !isHashId(info.hashId))
        throw new Error(`不支持的中央目录哈希算法标识：${formatHashId(info.hashId)}。`);
    if (!(info.hashData instanceof Uint8Array))
        throw new TypeError("中央目录哈希数据必须是 Uint8Array。");
    if (!Number.isInteger(info.hashLength) || info.hashLength < 0)
        throw new Error("中央目录哈希长度必须是非负整数。");
    if (info.hashLength !== info.hashData.length)
        throw new Error("中央目录哈希长度与哈希数据长度不一致。");
    const expected = HASH_LENGTHS[info.hashId];
    if (info.hashId === HASH_NONE) {
        if (info.hashLength !== 0 || info.hashData.length !== 0)
            throw new Error("中央目录未启用哈希时，哈希长度和哈希数据必须为空。");
    }
    else if (info.hashLength !== expected) {
        throw new Error(`中央目录哈希长度与算法不匹配：算法 ${formatHashId(info.hashId)} 需要 ${expected} 字节。`);
    }
}

/**
 * 把字符串或二进制密码统一为字节数组。
 * @param password 可选密码输入；字符串按 UTF-8 编码。
 * @returns 密码字节；未提供密码时为 undefined。
 */
function normalizePassword(password: Uint8Array | string | undefined): Uint8Array | undefined {
    if (password === undefined)
        return undefined;
    if (password instanceof Uint8Array)
        return password;
    if (typeof password === "string")
        return new TextEncoder().encode(password);
    throw new TypeError("中央目录加密密码必须是 Uint8Array 或字符串。");
}

/**
 * 计算原始中央目录明文的哈希数据（APPNOTE §7.3.4 Hash Data）。
 * `none` 返回空数组；`crc32` 返回 4 字节小端 CRC32；其余返回对应摘要字节。
 * @param plain 原始未压缩、未加密的中央目录明文。
 * @param hashId 哈希算法标识或名称，默认 "none"（0）。
 * @returns 新分配的哈希字节数组。
 */
export function hashCentralDirectory(plain: Uint8Array, hashId: ZipCentralDirectoryHashInput | number = HASH_NONE): Uint8Array {
    if (!(plain instanceof Uint8Array))
        throw new TypeError("中央目录明文必须是 Uint8Array。");
    const id = normalizeHashId(hashId);
    switch (id) {
        case HASH_NONE:
            return new Uint8Array(0);
        case HASH_CRC32: {
            const out = new Uint8Array(4);
            view(out).setUint32(0, crc32(plain) >>> 0, true);
            return out;
        }
        case HASH_MD5:
            return new MD5().computeHash(plain);
        case HASH_SHA1:
            return new SHA1().computeHash(plain);
        case HASH_SHA256:
            return new SHA256().computeHash(plain);
        case HASH_SHA384:
            return new SHA384().computeHash(plain);
        case HASH_SHA512:
            return new SHA512().computeHash(plain);
    }
}

/**
 * 按中央目录压缩方法压缩明文。
 * @param plain 原始中央目录明文。
 * @param method 压缩方法：0/"store" 返回明文的独立副本；8/"deflate" 返回原始 Deflate 流。
 * @returns 新分配的压缩结果（Store 时与明文内容相同）。
 */
export function compressCentralDirectory(plain: Uint8Array, method: ZipCentralDirectoryCompression | number): Uint8Array {
    if (!(plain instanceof Uint8Array))
        throw new TypeError("中央目录明文必须是 Uint8Array。");
    const normalized = normalizeCompressionMethod(method);
    if (normalized === 0)
        return plain.slice();
    return deflateRaw(plain);
}

/**
 * 编码并加密中央目录：
 * 1. 按原始明文计算可选哈希；
 * 2. 按 compression 压缩；
 * 3. 按 password/recipients 选择 StrongEncryptor（仅密码）或 StrongCertificateEncryptor（有接收者；两者都给时为密码或证书组合模式，密码优先作为组合密码使用）；
 * 4. 以 `enc.update(compressed)` + `enc.finish()` 流式加密，生成 `header + encryptedData`。
 *
 * 证书存在时始终走证书模式（即使提供了 password，也不会退化为单密码模式）。
 * 返回的 info 中 algorithmId/bits/flags 取自实际生成的解密头；compressedSize 为加密后数据（含 PKCS#7 填充）的长度，
 * originalSize 为原始明文长度；二者均不含 Archive Decryption Header。
 * @param plain 原始中央目录明文（不含中央目录数字签名）。
 * @param options 编码选项：密码/接收者至少提供一种。
 * @returns 完整编码结果，含 Archive Decryption Header、密文、连续字节与加密信息。
 */
export function encodeCentralDirectory(plain: Uint8Array, options: EncodeCentralDirectoryOptions = {}): ZipCentralDirectoryEncoded {
    if (!(plain instanceof Uint8Array))
        throw new TypeError("中央目录明文必须是 Uint8Array。");
    if (options === null || typeof options !== "object")
        throw new TypeError("中央目录编码选项必须是对象。");
    const bits = checkBits(options.bits ?? 256);
    const password = normalizePassword(options.password);
    let recipients: readonly StrongRecipientInput[] = [];
    if (options.recipients !== undefined) {
        if (!Array.isArray(options.recipients))
            throw new TypeError("中央目录证书接收者必须是数组。");
        recipients = options.recipients;
    }
    if (recipients.length === 0 && password === undefined)
        throw new Error("中央目录加密需要提供 password 或至少一个证书接收者。");
    const compressionMethod = normalizeCompressionMethod(options.compression);
    const hashId = normalizeHashId(options.hash);
    const hashData = hashCentralDirectory(plain, hashId);
    const compressed = compressCentralDirectory(plain, compressionMethod);
    let encryptor: StrongEncryptor | StrongCertificateEncryptor;
    if (recipients.length > 0)
        encryptor = new StrongCertificateEncryptor(recipients, bits, password !== undefined ? {
            /** 向加密处理器传递的可选口令。 */
            password
        } : undefined);
    else
        encryptor = new StrongEncryptor(password as Uint8Array, bits);
    const header = encryptor.header.slice();
    const encryptedData = joinBytes(encryptor.update(compressed), encryptor.finish());
    const bytes = joinBytes(header, encryptedData);
    const parsed = parseStrongHeaderHeader(header);
    const info: ZipCentralDirectoryEncryptionInfo = {
        /** 压缩中央目录使用的压缩方法（u16）：0 = Store，8 = Deflate。 */
        compressionMethod,
        /** 压缩并加密后的中央目录数据大小（u64，按安全整数表示），不含 Archive Decryption Header，包含 PKCS#7 填充。 */
        compressedSize: encryptedData.length,
        /** 压缩前的中央目录明文大小（u64，按安全整数表示）。 */
        originalSize: plain.length,
        /** 强加密算法标识（u16）：0x660E = AES-128，0x660F = AES-192，0x6610 = AES-256。 */
        algorithmId: parsed.algorithmId,
        /** AES 主会话密钥位数：128、192 或 256。 */
        bits: parsed.bits,
        /** 强加密处理标志位（u16）：0x0001 密码，0x0102 仅证书，0x0103 密码或证书组合。 */
        flags: parsed.flags,
        /** 原始中央目录明文的哈希算法标识（u16），0 表示未计算哈希。 */
        hashId,
        /** HashData 的字节长度（u16）；hashId 为 0 时必须为 0。 */
        hashLength: hashData.length,
        /** 原始中央目录明文的哈希数据；hashId 为 0 时为空数组。 */
        hashData
    };
    if (info.algorithmId !== algorithmIdForBits(info.bits))
        throw new Error("中央目录解密头中的算法标识与密钥位数不匹配。");
    return {
        /** Archive Decryption Header 字节，格式与文件解密头相同（SES 记录格式 3，显式 16 字节 IV）。 */
        archiveDecryptionHeader: header,
        /** 仅加密后的压缩中央目录数据（不含 Archive Decryption Header）。 */
        encryptedData,
        /** 连续存放的 Archive Decryption Header 与 encryptedData，等价于中央目录加密段完整字节。 */
        bytes,
        /** 与本次编码对应的中央目录加密信息，可直接用于 {@link decodeCentralDirectory} 或 Zip64 EOCD v2。 */
        info
    };
}

/**
 * 从“Archive Decryption Header + 加密中央目录数据”字节中计算头部长度。
 * 头部长度由 IVSize 与 Size 字段决定：`6 + ivSize + size`。
 * @param data 从 Archive Decryption Header 起始的完整字节。
 * @returns Archive Decryption Header 的字节长度。
 */
function archiveDecryptionHeaderLength(data: Uint8Array): number {
    if (data.length < 6)
        throw new Error("中央目录解密头不完整（截断）。");
    const v = view(data);
    const ivSize = v.getUint16(0, true);
    if (ivSize !== 0 && ivSize !== BLOCK)
        throw new Error(INVALID);
    if (data.length < 6 + ivSize)
        throw new Error("中央目录解密头不完整（截断）。");
    const size = v.getUint32(2 + ivSize, true);
    const headerLength = 6 + ivSize + size;
    if (size < 16 + 2 * BLOCK)
        throw new Error(INVALID);
    if (headerLength > data.length)
        throw new Error("中央目录解密头不完整（截断）。");
    return headerLength;
}

/**
 * 解码并校验加密的中央目录：
 * 1. 校验 info 的压缩/哈希/算法/标志字段；
 * 2. 定位并解析 Archive Decryption Header，核对 algorithmId/bits/flags；
 * 3. 证书模式优先使用 StrongCertificateDecryptor（私钥优先；组合模式下私钥失败可按密码回退）；
 *    纯密码模式使用 StrongDecryptor；
 * 4. 仅按 info.compressedSize 从头部之后读取密文，按块喂给流式解密器并 finish（校验/去除 PKCS#7）；
 * 5. 按 compressionMethod 解压并核对 originalSize；
 * 6. 若 hashId 非 0，按原始明文重算哈希并与 hashData 做恒定时间比较；
 * 7. 要求 data 长度恰为 headerLength + compressedSize，拒绝末尾多余或不足字节。
 *
 * `data` 必须恰好从 Archive Decryption Header 开始并包含完整的 compressedSize 字节密文；
 * 若调用方持有更大的归档尾部缓冲区，应先截取到本条目长度再传入。
 * @param data 从 Archive Decryption Header 起始、到加密中央目录数据末尾为止的字节。
 * @param info 从 Zip64 EOCD v2 解析或编码得到的中介目录加密信息。
 * @param options 解密凭据：密码、私钥或二者兼有（组合头时证书优先，私钥不匹配可回退密码）。
 * @returns 明文及头部/密文长度；校验失败时抛出中文错误。
 */
export function decodeCentralDirectory(data: Uint8Array, info: ZipCentralDirectoryEncryptionInfo, options: DecodeCentralDirectoryOptions = {}): DecodedCentralDirectory {
    if (!(data instanceof Uint8Array))
        throw new TypeError("中央目录加密数据必须是 Uint8Array。");
    if (options === null || typeof options !== "object")
        throw new TypeError("中央目录解码选项必须是对象。");
    validateEncryptionInfo(info);
    const headerLength = archiveDecryptionHeaderLength(data);
    const header = data.subarray(0, headerLength);
    const parsed = parseStrongHeaderHeader(header);
    if (parsed.headerLength !== headerLength)
        throw new Error("中央目录解密头长度不一致。");
    if (parsed.algorithmId !== info.algorithmId || parsed.bits !== info.bits || parsed.flags !== info.flags)
        throw new Error("中央目录解密头与加密信息不一致（算法、密钥位数或标志不匹配）。");
    const compressedSize = info.compressedSize;
    const totalLength = headerLength + compressedSize;
    if (data.length < totalLength)
        throw new Error("中央目录加密数据不完整（截断）。");
    if (data.length > totalLength)
        throw new Error("中央目录加密数据末尾存在多余字节。");
    if (compressedSize < BLOCK || compressedSize % BLOCK !== 0)
        throw new Error("中央目录加密数据长度无效：必须是 16 字节的倍数且不少于 16 字节。");
    const password = normalizePassword(options.password);
    const privateKey = options.privateKey ?? null;
    let decryptor: StrongDecryptor | StrongCertificateDecryptor;
    if (parsed.certificates) {
        if (privateKey === null) {
            if (!parsed.password)
                throw new Error("该中央目录仅允许证书私钥解密，请提供 privateKey。");
            if (password === undefined)
                throw new Error("证书或密码组合加密的中央目录需要提供 privateKey 或 password。");
        }
        decryptor = new StrongCertificateDecryptor(privateKey, parsed.bits, header, 0, 0, password !== undefined ? {
            /** 向加密处理器传递的可选口令。 */
            password
        } : undefined);
    }
    else {
        if (password === undefined)
            throw new Error("密码加密的中央目录需要提供 password。");
        decryptor = new StrongDecryptor(password, parsed.bits, header, 0, 0);
    }
    const chunks: Uint8Array[] = [];
    const chunkSize = 4096;
    for (let at = headerLength; at < totalLength; at += chunkSize) {
        const part = decryptor.update(data.subarray(at, Math.min(totalLength, at + chunkSize)));
        if (part.length > 0)
            chunks.push(part);
    }
    const tail = decryptor.finish();
    if (tail.length > 0)
        chunks.push(tail);
    const decrypted = joinBytes(...chunks);
    let plain: Uint8Array;
    if (info.compressionMethod === 0) {
        plain = decrypted;
    }
    else {
        try {
            plain = inflateRaw(decrypted);
        }
        catch {
            throw new Error("中央目录 Deflate 解压失败，数据可能已损坏。");
        }
    }
    if (plain.length !== info.originalSize)
        throw new Error("中央目录解压后大小与记录中的原始大小不一致。");
    if (info.hashId !== HASH_NONE) {
        const actual = hashCentralDirectory(plain, info.hashId as ZipCentralDirectoryHashId);
        if (!bytesEqual(actual, info.hashData))
            throw new Error("中央目录哈希校验失败，数据可能已被篡改。");
    }
    return {
        /** 解码得到的中央目录明文（已去除 PKCS#7 填充并按需解压）。 */
        plain,
        /** Archive Decryption Header 占用的字节数。 */
        headerLength,
        /** 加密数据段（不含头）的字节数，即 info.compressedSize。 */
        compressedDataLength: compressedSize
    };
}

/**
 * 从 DataView 读取 u64 小端值并转换为 JavaScript 安全整数。
 * @param v 待读取的 DataView。
 * @param offset u64 字段相对 DataView 起始的字节偏移。
 * @param label 字段中文名称，用于错误信息。
 * @returns 可安全表示的非负整数。
 */
function readU64(v: DataView, offset: number, label: string): number {
    const value = v.getBigUint64(offset, true);
    if (value > BigInt(Number.MAX_SAFE_INTEGER))
        throw new RangeError(`ZIP64 EOCD 的 ${label} 超出 JavaScript 安全整数范围。`);
    return Number(value);
}

/**
 * 校验非负安全整数并转换为 u64 写入值。
 * @param value 待写入的数值。
 * @param label 字段中文名称，用于错误信息。
 * @returns 适合写入 64 位字段的大整数。
 */
function toU64(value: number, label: string): bigint {
    if (!Number.isSafeInteger(value) || value < 0)
        throw new RangeError(`ZIP64 EOCD 的 ${label} 必须是非负安全整数。`);
    return BigInt(value);
}

/**
 * 校验并返回指定位数的无符号整数字段。
 * @param value 待写入的数值。
 * @param bits 位宽（16 或 32）。
 * @param label 字段中文名称，用于错误信息。
 * @returns 通过位宽检查的原始数值。
 */
function checkUnsigned(value: number, bits: 16 | 32, label: string): number {
    const max = bits === 16 ? 0xffff : 0xffffffff;
    if (!Number.isInteger(value) || value < 0 || value > max)
        throw new RangeError(`ZIP64 EOCD 的 ${label} 超出 ${bits} 位无符号整数范围。`);
    return value;
}

/**
 * 解析 Zip64 End of Central Directory 记录（v1 或 v2，APPNOTE §4.3.14/§7.3.3/§7.3.4）。
 *
 * - signature 必须为 0x06064b50；recordSize 不包含签名与 recordSize 字段本身的 12 字节。
 * - recordSize < 44 或记录越过 data 末尾时拒绝；recordSize 允许大于实际所需（后续定位器仍可在 data 中）。
 * - recordSize === 44：纯 v1，无 v2 信息，extensibleData 为空。
 * - 44 < recordSize < 72：视为 v1 加尾随扩展数据，全部保留到 extensibleData。
 * - recordSize >= 72：按 v2 解析 Compression Method、Compressed Size、Original Size、AlgId、BitLen、
 *   Flags、HashID、Hash Length 与 Hash Data；HashData 之后剩余字节保留到 extensibleData。
 *   v2 字段不合法（未知压缩方法、未知哈希、哈希长度不匹配、不支持的算法/位数/标志）时抛出中文错误，
 *   不会静默退化为 v1 扩展数据。
 * @param data 包含该记录的字节数组（可在记录后继续包含定位器等其他数据）。
 * @param offset 记录在 data 中的起始偏移，默认 0。
 * @returns 解析出的 v1 字段、可选 encryptedDirectory 与尾随 extensibleData。
 */
export function parseZip64EndV2(data: Uint8Array, offset: number = 0): ParsedZip64EndV2 {
    if (!(data instanceof Uint8Array))
        throw new TypeError("Zip64 EOCD 数据必须是 Uint8Array。");
    if (!Number.isSafeInteger(offset) || offset < 0)
        throw new RangeError("Zip64 EOCD 解析偏移必须是非负安全整数。");
    if (offset + ZIP64_EOCD_PREFIX_SIZE > data.length)
        throw new Error("ZIP64 EOCD 记录不完整（截断）。");
    const v = view(data);
    if (v.getUint32(offset, true) !== ZIP64_EOCD_SIGNATURE)
        throw new Error("ZIP64 EOCD 记录签名无效。");
    const recordSize = readU64(v, offset + 4, "记录大小");
    if (recordSize < ZIP64_EOCD_V1_BODY_SIZE)
        throw new Error("ZIP64 EOCD 记录大小无效（小于 v1 固定长度 44）。");
    const recordEnd = offset + ZIP64_EOCD_PREFIX_SIZE + recordSize;
    if (!Number.isSafeInteger(recordEnd) || recordEnd > data.length)
        throw new Error("ZIP64 EOCD 记录不完整（截断）。");
    if (offset + 56 > recordEnd)
        throw new Error("ZIP64 EOCD 记录不完整（截断）。");
    const base: Omit<ParsedZip64EndV2, "encryptedDirectory"> = {
        /** 创建归档的程序版本与主机系统标识（高字节为主机系统，低字节为版本号）。 */
        versionMadeBy: v.getUint16(offset + 12, true),
        /** 解压所需的最低版本（16 位）；启用 v2 时建议为 62。 */
        versionNeeded: v.getUint16(offset + 14, true),
        /** 当前磁盘号（u32，Number of this disk）。 */
        diskNumber: v.getUint32(offset + 16, true),
        /** 中央目录起始磁盘号（u32）。 */
        centralDirectoryDisk: v.getUint32(offset + 20, true),
        /** 当前磁盘上的中央目录条目数（u64 安全整数）。 */
        entriesOnDisk: readU64(v, offset + 24, "当前磁盘条目数"),
        /** 中央目录条目总数（u64 安全整数）。 */
        totalEntries: readU64(v, offset + 32, "条目总数"),
        /** 中央目录大小（u64 安全整数）。 */
        centralDirectorySize: readU64(v, offset + 40, "中央目录大小"),
        /** 中央目录相对起始磁盘的偏移（u64 安全整数）；加密时指向 Archive Decryption Header。 */
        centralDirectoryOffset: readU64(v, offset + 48, "中央目录偏移"),
        /** 记录内除固定字段、v2 字段与 HashData 之外的尾随扩展数据（可能为空数组）。 */
        extensibleData: new Uint8Array(0)
    };
    const trailingStart = offset + ZIP64_EOCD_PREFIX_SIZE + ZIP64_EOCD_V1_BODY_SIZE;
    if (recordSize < ZIP64_EOCD_V2_FIXED_BODY_SIZE) {
        if (trailingStart < recordEnd)
            base.extensibleData = data.slice(trailingStart, recordEnd);
        return base;
    }
    const bodyStart = trailingStart;
    if (bodyStart + ZIP64_EOCD_V2_FIXED_FIELDS_SIZE > recordEnd)
        throw new Error("ZIP64 EOCD v2 固定字段不完整（截断）。");
    const compressionMethod = v.getUint16(bodyStart, true);
    if (compressionMethod !== 0 && compressionMethod !== 8)
        throw new Error("不支持的中央目录压缩方法：仅支持 0（Store）和 8（Deflate）。");
    const compressedSize = readU64(v, bodyStart + 2, "压缩大小");
    const originalSize = readU64(v, bodyStart + 10, "原始大小");
    const algorithmId = v.getUint16(bodyStart + 18, true);
    const bitsValue = v.getUint16(bodyStart + 20, true);
    const flags = v.getUint16(bodyStart + 22, true);
    const bits = validateStrongProfile(algorithmId, bitsValue, flags);
    const hashId = v.getUint16(bodyStart + 24, true);
    if (!isHashId(hashId))
        throw new Error(`不支持的中央目录哈希算法标识：${formatHashId(hashId)}。`);
    const hashLength = v.getUint16(bodyStart + 26, true);
    const expectedHashLength = HASH_LENGTHS[hashId];
    if (hashLength !== expectedHashLength)
        throw new Error(`中央目录哈希长度与算法不匹配：算法 ${formatHashId(hashId)} 需要 ${expectedHashLength} 字节，实际为 ${hashLength} 字节。`);
    const hashDataStart = bodyStart + ZIP64_EOCD_V2_FIXED_FIELDS_SIZE;
    const hashDataEnd = hashDataStart + hashLength;
    if (hashDataEnd > recordEnd)
        throw new Error("ZIP64 EOCD v2 记录中的哈希数据超出记录范围（截断）。");
    const hashData = data.slice(hashDataStart, hashDataEnd);
    const encryptedDirectory: ZipCentralDirectoryEncryptionInfo = {
        /** 压缩中央目录使用的压缩方法（u16）：0 = Store，8 = Deflate。 */
        compressionMethod,
        /** 压缩并加密后的中央目录数据大小（u64，按安全整数表示），不含 Archive Decryption Header，包含 PKCS#7 填充。 */
        compressedSize,
        /** 压缩前的中央目录明文大小（u64，按安全整数表示）。 */
        originalSize,
        /** 强加密算法标识（u16）：0x660E = AES-128，0x660F = AES-192，0x6610 = AES-256。 */
        algorithmId,
        /** AES 主会话密钥位数：128、192 或 256。 */
        bits,
        /** 强加密处理标志位（u16）：0x0001 密码，0x0102 仅证书，0x0103 密码或证书组合。 */
        flags,
        /** 原始中央目录明文的哈希算法标识（u16），0 表示未计算哈希。 */
        hashId,
        /** HashData 的字节长度（u16）；hashId 为 0 时必须为 0。 */
        hashLength,
        /** 原始中央目录明文的哈希数据；hashId 为 0 时为空数组。 */
        hashData
    };
    validateEncryptionInfo(encryptedDirectory);
    base.extensibleData = data.slice(hashDataEnd, recordEnd);
    return {
        /** 复制基础记录的公共字段。 */
        ...base,
        /** v2 中央目录加密信息；仅当 recordSize >= 72 且成功解析 v2 字段时存在。 */
        encryptedDirectory
    };
}

/**
 * 构建 Zip64 End of Central Directory 记录（v1 或带 v2 中央目录加密信息）。
 *
 * - 未提供 info 且 record.encryptedDirectory 不存在时生成 v1：recordSize = 44（+ extensibleData.length）。
 * - 提供 info（或 record.encryptedDirectory）时生成 v2：recordSize = 72 + hashLength（+ extensibleData.length），
 *   其中固定字段后的 HashData 必须与 info.hashLength/info.hashData 一致。
 * - extensibleData 原样写入记录末尾并计入 recordSize，但不在本函数中解释其内部块结构。
 * - Version Needed to Extract 直接使用 record.versionNeeded；v2 时调用方通常应设为 62（ZIP64_EOCD_V2_VERSION_NEEDED）。
 * @param record v1 固定字段、可选扩展数据及可选 encryptedDirectory。
 * @param info 可选的 v2 中央目录加密信息；提供时优先于 record.encryptedDirectory。
 * @returns 新分配的完整 Zip64 EOCD 记录字节（从签名开始，到 extensibleData 末尾结束）。
 */
export function buildZip64EndV2(record: Zip64EndRecordV2, info?: ZipCentralDirectoryEncryptionInfo): Uint8Array {
    if (record === null || typeof record !== "object")
        throw new TypeError("ZIP64 EOCD 记录必须是对象。");
    if (info === null)
        throw new TypeError("中央目录加密信息必须是对象。");
    const encrypted = info ?? record.encryptedDirectory;
    const extensible = record.extensibleData ?? new Uint8Array(0);
    if (!(extensible instanceof Uint8Array))
        throw new TypeError("ZIP64 EOCD 扩展数据必须是 Uint8Array。");
    if (encrypted !== undefined)
        validateEncryptionInfo(encrypted);
    const hashData = encrypted !== undefined ? encrypted.hashData : new Uint8Array(0);
    const bodySize = (encrypted !== undefined ? ZIP64_EOCD_V2_FIXED_BODY_SIZE : ZIP64_EOCD_V1_BODY_SIZE) + hashData.length + extensible.length;
    const out = new Uint8Array(ZIP64_EOCD_PREFIX_SIZE + bodySize);
    const v = view(out);
    v.setUint32(0, ZIP64_EOCD_SIGNATURE, true);
    v.setBigUint64(4, toU64(bodySize, "记录大小"), true);
    v.setUint16(12, checkUnsigned(record.versionMadeBy, 16, "version made by"), true);
    v.setUint16(14, checkUnsigned(record.versionNeeded, 16, "version needed"), true);
    v.setUint32(16, checkUnsigned(record.diskNumber, 32, "当前磁盘号"), true);
    v.setUint32(20, checkUnsigned(record.centralDirectoryDisk, 32, "中央目录起始磁盘号"), true);
    v.setBigUint64(24, toU64(record.entriesOnDisk, "当前磁盘条目数"), true);
    v.setBigUint64(32, toU64(record.totalEntries, "条目总数"), true);
    v.setBigUint64(40, toU64(record.centralDirectorySize, "中央目录大小"), true);
    v.setBigUint64(48, toU64(record.centralDirectoryOffset, "中央目录偏移"), true);
    if (encrypted !== undefined) {
        const at = 56;
        v.setUint16(at, encrypted.compressionMethod, true);
        v.setBigUint64(at + 2, toU64(encrypted.compressedSize, "压缩大小"), true);
        v.setBigUint64(at + 10, toU64(encrypted.originalSize, "原始大小"), true);
        v.setUint16(at + 18, checkUnsigned(encrypted.algorithmId, 16, "算法标识"), true);
        v.setUint16(at + 20, checkUnsigned(encrypted.bits, 16, "密钥位数"), true);
        v.setUint16(at + 22, checkUnsigned(encrypted.flags, 16, "加密标志"), true);
        v.setUint16(at + 24, checkUnsigned(encrypted.hashId, 16, "哈希标识"), true);
        v.setUint16(at + 26, checkUnsigned(encrypted.hashLength, 16, "哈希长度"), true);
        out.set(hashData, at + 28);
        out.set(extensible, at + 28 + hashData.length);
    }
    else if (extensible.length > 0) {
        out.set(extensible, 56);
    }
    return out;
}

/**
 * 构建 Zip64 End of Central Directory Locator（APPNOTE §4.3.15，20 字节）。
 * 布局：签名 0x07064b50（u32）、Zip64 EOCD 所在磁盘号（u32）、Zip64 EOCD 相对偏移（u64）、磁盘总数（u32）。
 * @param disk 包含 Zip64 EOCD 起始位置的磁盘号（u32）。
 * @param offset Zip64 EOCD 记录相对起始磁盘的字节偏移（u64 安全整数）。
 * @param totalDisks 归档磁盘总数（u32）。
 * @returns 新分配的 20 字节定位器。
 */
export function buildZip64Locator(disk: number, offset: number, totalDisks: number): Uint8Array {
    const out = new Uint8Array(ZIP64_LOCATOR_SIZE);
    const v = view(out);
    v.setUint32(0, ZIP64_LOCATOR_SIGNATURE, true);
    v.setUint32(4, checkUnsigned(disk, 32, "定位器磁盘号"), true);
    v.setBigUint64(8, toU64(offset, "定位器偏移"), true);
    v.setUint32(16, checkUnsigned(totalDisks, 32, "定位器磁盘总数"), true);
    return out;
}

/**
 * 校验 DOS 时间/日期字段是否为 u16 范围内的整数。
 * @param value 待校验的字段值。
 * @param label 字段中文名称，用于错误信息。
 * @returns 可写入 DOS 时间或日期字段的整数。
 */
function checkDosWord(value: number, label: string): number {
    if (!Number.isInteger(value) || value < 0 || value > 0xffff)
        throw new RangeError(`DOS ${label} 必须是 0 到 0xFFFF 之间的整数。`);
    return value;
}

/**
 * 把 ZIP 本地头/中央目录中的 DOS 日期与时间字段解码为本地时区的 Date 对象。
 * 日期位：bit 9..15 为 1980 起始年份，bit 5..8 为月份（0 回退为 1），bit 0..4 为日（0 回退为 1）；
 * 时间位：bit 11..15 为小时，bit 5..10 为分钟，bit 0..4 为两秒单位（秒 = 值 * 2）。
 * 精度为 2 秒，不包含时区信息，与现有归档实现一致按本地时间构造 Date。
 * @param dosTime DOS 时间字段（u16）。
 * @param dosDate DOS 日期字段（u16）。
 * @returns 解码后的本地 Date。
 */
export function decodeDosDateTime(dosTime: number, dosDate: number): Date {
    checkDosWord(dosTime, "时间");
    checkDosWord(dosDate, "日期");
    const year = 1980 + ((dosDate >>> 9) & 0x7f);
    const month = ((dosDate >>> 5) & 0x0f) || 1;
    const day = (dosDate & 0x1f) || 1;
    const hours = (dosTime >>> 11) & 0x1f;
    const minutes = (dosTime >>> 5) & 0x3f;
    const seconds = (dosTime & 0x1f) * 2;
    return new Date(year, month - 1, day, hours, minutes, seconds);
}

/**
 * 生成 APPNOTE §7.3.2 规定的本地头掩码文件名：16 位大写十六进制字符串。
 * 取值范围 1 到 0xFFFFFFFFFFFFFFFF（包含端点），第一个文件从 1 开始，例如 1 → "0000000000000001"。
 * @param sequenceIndex 条目从 1 开始的序号（number 需为安全整数，或 bigint）。
 * @returns 16 个大写十六进制字符组成的 ASCII 字符串。
 */
export function maskedLocalName(sequenceIndex: number | bigint): string {
    let value: bigint;
    if (typeof sequenceIndex === "bigint") {
        value = sequenceIndex;
    }
    else if (typeof sequenceIndex === "number") {
        if (!Number.isSafeInteger(sequenceIndex))
            throw new RangeError("掩码文件名序号必须是 1 到 0xFFFFFFFFFFFFFFFF 之间的整数。");
        value = BigInt(sequenceIndex);
    }
    else {
        throw new TypeError("掩码文件名序号必须是 number 或 bigint。");
    }
    if (value < 1n || value > 0xffffffffffffffffn)
        throw new RangeError("掩码文件名序号必须是 1 到 0xFFFFFFFFFFFFFFFF 之间的整数。");
    return value.toString(16).toUpperCase().padStart(MASKED_NAME_LENGTH, "0");
}

/**
 * 把 16 位大写十六进制掩码名转换为 ASCII 字节。
 * @param index 从 1 开始的条目序号。
 * @returns 掩码文件名的 16 个 ASCII 字节。
 */
function maskedNameBytes(index: number | bigint): Uint8Array {
    const text = maskedLocalName(index);
    const out = new Uint8Array(MASKED_NAME_LENGTH);
    for (let i = 0; i < MASKED_NAME_LENGTH; i++)
        out[i] = text.charCodeAt(i);
    return out;
}

/**
 * 按 APPNOTE §7.3.2 掩码本地文件头（Local File Header）字段，供启用中央目录加密时写本地头使用。
 *
 * 掩码内容：
 * - General Purpose Bit Flag 置位 13（0x2000，CENTRAL_DIRECTORY_ENCRYPTION_FLAG），保留既有位（如 SES 的 bit0/bit6、UTF-8）；
 * - Compression Method、Last Mod File Time、Last Mod File Date、CRC-32 置 0；
 * - Compressed Size 与 Uncompressed Size 置 0，但原值为 ZIP64 占位 0xFFFFFFFF 时保持不变；
 * - 若提供序号（第二个参数为 number/bigint，或选项 sequenceIndex），把文件名替换为 16 字节大写十六进制掩码名，
 *   同时更新 File Name Length 为 16，并保留 Extra Field 与后续数据（如文件数据/数据描述符）。
 *
 * 版本处理：Version Needed to Extract（偏移 4）保持原值不变，不强制改为 62（APPNOTE §7.3.2）；
 * 62 是启用加密时 Zip64 EOCD v2 记录的建议版本（见 ZIP64_EOCD_V2_VERSION_NEEDED）。
 * 本函数不修改传入的 localHeader，返回新数组。actualName 仅用于校验现有文件名，不会写入结果。
 * 只处理本地文件头，不负责中央目录记录；导入/读取归档时信息一律以加密中央目录为准，不从本地头恢复。
 * @param localHeader 完整的本地文件头字节（至少 30 字节固定部分，且包含其声明的文件名与扩展字段）。
 * @param actualNameOrOptions 可选的真实文件名（string/UTF-8 编码或 Uint8Array）、从 1 开始的条目序号，或 MaskLocalHeaderOptions。
 * @param options 可选的掩码选项（sequenceIndex、actualName）；第二个参数为对象或序号时与此合并。
 * @returns 掩码后的新本地文件头字节。
 */
export function maskLocalHeaderFields(localHeader: Uint8Array, actualNameOrOptions?: MaskLocalHeaderInput, options?: MaskLocalHeaderOptions): Uint8Array {
    if (!(localHeader instanceof Uint8Array))
        throw new TypeError("本地文件头必须是 Uint8Array。");
    if (options !== undefined && (options === null || typeof options !== "object"))
        throw new TypeError("本地头掩码选项必须是对象。");
    let actualName: string | Uint8Array | undefined = options?.actualName;
    let sequenceIndex: number | bigint | undefined = options?.sequenceIndex;
    if (actualNameOrOptions !== undefined) {
        if (typeof actualNameOrOptions === "string" || actualNameOrOptions instanceof Uint8Array)
            actualName = actualNameOrOptions;
        else if (typeof actualNameOrOptions === "number" || typeof actualNameOrOptions === "bigint")
            sequenceIndex = actualNameOrOptions;
        else if (actualNameOrOptions !== null && typeof actualNameOrOptions === "object") {
            const objectOptions = actualNameOrOptions as MaskLocalHeaderOptions;
            if (objectOptions.sequenceIndex !== undefined)
                sequenceIndex = objectOptions.sequenceIndex;
            if (objectOptions.actualName !== undefined)
                actualName = objectOptions.actualName;
        }
        else
            throw new TypeError("本地头掩码参数必须是真实文件名、序号或选项对象。");
    }
    if (localHeader.length < LOCAL_FILE_HEADER_SIZE)
        throw new Error("本地文件头不完整，至少需要 30 字节。");
    const v = view(localHeader);
    if (v.getUint32(0, true) !== LOCAL_FILE_HEADER_SIGNATURE)
        throw new Error("本地文件头签名无效。");
    const nameLength = v.getUint16(26, true);
    const extraLength = v.getUint16(28, true);
    const nameEnd = LOCAL_FILE_HEADER_SIZE + nameLength;
    const extraEnd = nameEnd + extraLength;
    if (extraEnd > localHeader.length)
        throw new Error("本地文件头被截断，缺少文件名或扩展字段数据。");
    let actualBytes: Uint8Array | undefined;
    if (actualName !== undefined) {
        if (typeof actualName === "string")
            actualBytes = new TextEncoder().encode(actualName);
        else if (actualName instanceof Uint8Array)
            actualBytes = actualName;
        else
            throw new TypeError("本地头真实文件名必须是字符串或 Uint8Array。");
        if (actualBytes.length !== nameLength || !bytesEqual(localHeader.subarray(LOCAL_FILE_HEADER_SIZE, nameEnd), actualBytes))
            throw new Error("本地文件头中的文件名与 actualName 不一致。");
    }
    let out: Uint8Array;
    if (sequenceIndex !== undefined) {
        const masked = maskedNameBytes(sequenceIndex);
        const tailLength = localHeader.length - extraEnd;
        out = new Uint8Array(LOCAL_FILE_HEADER_SIZE + MASKED_NAME_LENGTH + extraLength + tailLength);
        out.set(localHeader.subarray(0, LOCAL_FILE_HEADER_SIZE), 0);
        out.set(masked, LOCAL_FILE_HEADER_SIZE);
        if (extraLength > 0)
            out.set(localHeader.subarray(nameEnd, extraEnd), LOCAL_FILE_HEADER_SIZE + MASKED_NAME_LENGTH);
        if (tailLength > 0)
            out.set(localHeader.subarray(extraEnd), LOCAL_FILE_HEADER_SIZE + MASKED_NAME_LENGTH + extraLength);
        view(out).setUint16(26, MASKED_NAME_LENGTH, true);
    }
    else {
        out = localHeader.slice();
    }
    const outView = view(out);
    // 置位 bit 13 表示中央目录已加密且本地头字段已掩码；保留其他标志位。
    outView.setUint16(6, v.getUint16(6, true) | ZIP_FLAG_CENTRAL_DIRECTORY_ENCRYPTED, true);
    outView.setUint16(8, 0, true);
    outView.setUint16(10, 0, true);
    outView.setUint16(12, 0, true);
    outView.setUint32(14, 0, true);
    if (v.getUint32(18, true) !== 0xffffffff)
        outView.setUint32(18, 0, true);
    if (v.getUint32(22, true) !== 0xffffffff)
        outView.setUint32(22, 0, true);
    return out;
}
