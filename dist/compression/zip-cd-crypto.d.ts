import type { RSA } from "../crypto/asymmetric/rsa.js";
import { type StrongBits, type StrongRecipientInput } from "./zip-strong.js";
/**
 * 归档中央目录加密时设置到本地文件头与中央目录头 General Purpose Bit Flag 的位 13。
 * 该位表示中央目录已加密，且本地文件头中指定字段已被掩码（APPNOTE §7.2.2/§7.3.2）。
 */
export declare const ZIP_FLAG_CENTRAL_DIRECTORY_ENCRYPTED = 8192;
/**
 * 启用中央目录加密的 Zip64 End of Central Directory 记录（v2）的 Version Needed to Extract 建议值。
 * APPNOTE §7.3.5 规定该记录应设为 62；本地文件头的 Version Needed to Extract 不应被强制改为 62，
 * 而应保留解压该文件实际需要的版本（APPNOTE §7.3.2）。
 */
export declare const ZIP64_EOCD_V2_VERSION_NEEDED = 62;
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
 * 计算原始中央目录明文的哈希数据（APPNOTE §7.3.4 Hash Data）。
 * `none` 返回空数组；`crc32` 返回 4 字节小端 CRC32；其余返回对应摘要字节。
 * @param plain 原始未压缩、未加密的中央目录明文。
 * @param hashId 哈希算法标识或名称，默认 "none"（0）。
 * @returns 新分配的哈希字节数组。
 */
export declare function hashCentralDirectory(plain: Uint8Array, hashId?: ZipCentralDirectoryHashInput | number): Uint8Array;
/**
 * 按中央目录压缩方法压缩明文。
 * @param plain 原始中央目录明文。
 * @param method 压缩方法：0/"store" 返回明文的独立副本；8/"deflate" 返回原始 Deflate 流。
 * @returns 新分配的压缩结果（Store 时与明文内容相同）。
 */
export declare function compressCentralDirectory(plain: Uint8Array, method: ZipCentralDirectoryCompression | number): Uint8Array;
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
export declare function encodeCentralDirectory(plain: Uint8Array, options?: EncodeCentralDirectoryOptions): ZipCentralDirectoryEncoded;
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
export declare function decodeCentralDirectory(data: Uint8Array, info: ZipCentralDirectoryEncryptionInfo, options?: DecodeCentralDirectoryOptions): DecodedCentralDirectory;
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
export declare function parseZip64EndV2(data: Uint8Array, offset?: number): ParsedZip64EndV2;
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
export declare function buildZip64EndV2(record: Zip64EndRecordV2, info?: ZipCentralDirectoryEncryptionInfo): Uint8Array;
/**
 * 构建 Zip64 End of Central Directory Locator（APPNOTE §4.3.15，20 字节）。
 * 布局：签名 0x07064b50（u32）、Zip64 EOCD 所在磁盘号（u32）、Zip64 EOCD 相对偏移（u64）、磁盘总数（u32）。
 * @param disk 包含 Zip64 EOCD 起始位置的磁盘号（u32）。
 * @param offset Zip64 EOCD 记录相对起始磁盘的字节偏移（u64 安全整数）。
 * @param totalDisks 归档磁盘总数（u32）。
 * @returns 新分配的 20 字节定位器。
 */
export declare function buildZip64Locator(disk: number, offset: number, totalDisks: number): Uint8Array;
/**
 * 把 ZIP 本地头/中央目录中的 DOS 日期与时间字段解码为本地时区的 Date 对象。
 * 日期位：bit 9..15 为 1980 起始年份，bit 5..8 为月份（0 回退为 1），bit 0..4 为日（0 回退为 1）；
 * 时间位：bit 11..15 为小时，bit 5..10 为分钟，bit 0..4 为两秒单位（秒 = 值 * 2）。
 * 精度为 2 秒，不包含时区信息，与现有归档实现一致按本地时间构造 Date。
 * @param dosTime DOS 时间字段（u16）。
 * @param dosDate DOS 日期字段（u16）。
 * @returns 解码后的本地 Date。
 */
export declare function decodeDosDateTime(dosTime: number, dosDate: number): Date;
/**
 * 生成 APPNOTE §7.3.2 规定的本地头掩码文件名：16 位大写十六进制字符串。
 * 取值范围 1 到 0xFFFFFFFFFFFFFFFF（包含端点），第一个文件从 1 开始，例如 1 → "0000000000000001"。
 * @param sequenceIndex 条目从 1 开始的序号（number 需为安全整数，或 bigint）。
 * @returns 16 个大写十六进制字符组成的 ASCII 字符串。
 */
export declare function maskedLocalName(sequenceIndex: number | bigint): string;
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
export declare function maskLocalHeaderFields(localHeader: Uint8Array, actualNameOrOptions?: MaskLocalHeaderInput, options?: MaskLocalHeaderOptions): Uint8Array;
//# sourceMappingURL=zip-cd-crypto.d.ts.map