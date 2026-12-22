/** PKWARE APPNOTE §7.2/§7.4/§7.6/§7.7 规定的强加密（SES）：单密码 AES 与 X.509 证书接收者；不是 WinZip AES（方法 99）。 */
import { type AesKeySchedule } from "../crypto/aes.js";
import { RSA } from "../crypto/asymmetric/rsa.js";
/** PKWARE 强加密（SES）支持的 AES 密钥位数：128、192 或 256。 */
export type StrongBits = 128 | 192 | 256;
/** 接收者输入源：X.509 证书 PEM/DER、RSA 公钥对象，或 SPKI / RSA 公钥 PEM/DER。 */
export type StrongRecipientSource = RSA | Uint8Array | string;
/** 计算接收者公钥哈希的变体：`capi` 为 CryptoAPI 默认（含 BIT STRING TLV 头），`rfc` 仅对 BIT STRING 内容哈希。 */
export type StrongKeyHashVariant = "capi" | "rfc";
/** 接收者公钥的两种 SHA-1 哈希结果。 */
export interface StrongPublicKeyHashes {
    /** CryptoAPI 变体：对 subjectPublicKey BIT STRING 的完整 DER TLV（tag+len+未使用位字节+内容）做 SHA-1。 */
    readonly capi: Uint8Array;
    /** RFC 变体：仅对 BIT STRING 内容（去除未使用位字节后的 DER RSAPublicKey）做 SHA-1。 */
    readonly rfc: Uint8Array;
}
/** 已解析的 SES 证书接收者，包含 RSA 公钥、可匹配的哈希列表与写入 REHData 的默认 CAPI 哈希。 */
export interface StrongCertificateRecipient {
    /** 接收者的 RSA 公钥（保留模数与指数）。 */
    readonly publicKey: RSA;
    /** 解密匹配时接受的全部 20 字节公钥哈希（默认 CAPI 在前，RFC 在后）。 */
    readonly hashes: Uint8Array[];
    /** 写入记录头 REHData 的 20 字节 CAPI SHA-1 公钥哈希。 */
    readonly keyHash: Uint8Array;
}
/** 可传给证书加密器或扩展字段构造器的接收者：原始输入或已创建的接收者对象。 */
export type StrongRecipientInput = StrongRecipientSource | StrongCertificateRecipient;
/** 证书加密/扩展字段构造选项。 */
export interface StrongCertificateOptions {
    /** 可选密码；提供时生成“密码或证书”组合模式，密码派生出的 AES 密钥同时被各接收者包裹。 */
    readonly password?: Uint8Array;
}
/** 证书解密器选项。 */
export interface StrongCertificateDecryptOptions {
    /** 可选密码回退；仅当记录头声明支持密码（Flags 位 0）时生效。 */
    readonly password?: Uint8Array | string;
}
/** 解析后的中央目录 0x0017 强加密扩展字段信息。 */
export interface StrongExtraInfo {
    /** 记录格式，证书与单密码模式均为 2。 */
    readonly format: number;
    /** 强加密算法标识（0x660E / 0x660F / 0x6610）。 */
    readonly algorithmId: number;
    /** AES 密钥位数。 */
    readonly bits: StrongBits;
    /** 处理标志位（含 0x0100 非 OAEP、低位密码/证书组合）。 */
    readonly flags: number;
    /** 是否允许使用密码解密（Flags 位 0）。 */
    readonly password: boolean;
    /** 是否包含证书接收者列表（Flags 位 1）。 */
    readonly certificates: boolean;
    /** 证书模式下 SRList 中按顺序排列的 20 字节接收者公钥哈希；单密码模式为 undefined。 */
    readonly recipients?: Uint8Array[];
    /** 接收者数量（单密码模式为 0）。 */
    readonly recipientCount: number;
    /** 证书模式的公钥哈希算法标识，固定 0x8004；单密码模式为 undefined。 */
    readonly hashAlgorithm?: number;
    /** 证书模式的公钥哈希长度，固定 20；单密码模式为 undefined。 */
    readonly hashSize?: number;
    /** 8 字节 Profile 的副本（Format/AlgID/BitLen/Flags）。 */
    readonly profile: Uint8Array;
}
/** 解密头中单个接收者条目的 REHData 与 SIMPLEBLOB（REKData）。 */
export interface StrongHeaderRecipient {
    /** 20 字节公钥哈希（REHData）。 */
    readonly hash: Uint8Array;
    /** SIMPLEBLOB 形式的 RSA 包裹主会话密钥（REKData）。 */
    readonly keyBlob: Uint8Array;
}
/** 解析后的 SES 解密头（数据区记录头）。 */
export interface ParsedStrongHeader {
    /** 头中记录的 IV 长度（0 为隐式 IV，16 为显式 IV）。 */
    readonly ivSize: number;
    /** 头中实际存储的 IV 字节；隐式 IV 时为空数组。 */
    readonly ivData: Uint8Array;
    /** 参与 FileSessionKey 派生的 IV 字节：显式时为头中 IV，隐式时为 CRC32+未压缩大小共 12 字节。 */
    readonly keyIv: Uint8Array;
    /** AES-CBC 使用的 16 字节链接向量（隐式 IV 时右补 4 个零字节）。 */
    readonly iv: Uint8Array;
    /** Size 字段值（Format 至记录头末尾的剩余字节数）。 */
    readonly size: number;
    /** 记录格式，固定为 3。 */
    readonly format: number;
    /** 强加密算法标识。 */
    readonly algorithmId: number;
    /** AES 密钥位数。 */
    readonly bits: StrongBits;
    /** 处理标志位。 */
    readonly flags: number;
    /** 是否允许使用密码解密。 */
    readonly password: boolean;
    /** 是否包含证书接收者列表。 */
    readonly certificates: boolean;
    /** 加密后的随机数据 ErdData。 */
    readonly erdData: Uint8Array;
    /** 接收者数量（Reserved1 的 RCount）。 */
    readonly recipientCount: number;
    /** Reserved2 的公钥哈希算法标识；无接收者时为 0。 */
    readonly hashAlgorithm: number;
    /** Reserved2 的公钥哈希长度；无接收者时为 0。 */
    readonly hashSize: number;
    /** 按顺序解析出的接收者列表；单密码模式为空数组。 */
    readonly recipients: readonly StrongHeaderRecipient[];
    /** 加密后的校验数据总长度 VSize（含 VCRC32）。 */
    readonly validationSize: number;
    /** 加密后的 VData 与 VCRC32 字节，也是文件 CBC 流的最前若干分组。 */
    readonly validationData: Uint8Array;
    /** 整个解密头的字节长度。 */
    readonly headerLength: number;
}
/**
 * 构建中央目录使用的 0x0017 强加密扩展字段，描述单密码 AES 的密钥位数。
 * @param bits 要写入 Profile 的 SES 密钥位数。
 * @returns 含字段标识和长度的完整扩展字段。
 */
export declare function buildStrongExtra(bits: StrongBits): Uint8Array;
/**
 * 解析 0x0017 扩展字段负载（不含四字节字段头），返回校验通过的 SES 单密码密钥位数。
 * 仅接受单密码标志 0x0001 与 8 字节 Profile，证书扩展请使用 {@link parseStrongExtraInfo}。
 * @param data 0x0017 扩展字段的 8 字节 Profile 负载。
 * @returns 扩展字段中声明的密钥位数。
 */
export declare function parseStrongExtra(data: Uint8Array): StrongBits;
/**
 * 计算 RSA 公钥的两种 SES 接收者哈希：CryptoAPI 默认的 BIT STRING TLV SHA-1 与仅内容的 RFC SHA-1。
 * @param publicKey 用于计算哈希的 RSA 公钥实例。
 * @returns 分别按完整位串编码及公钥内容计算的两个摘要。
 */
export declare function computeStrongPublicKeyHashes(publicKey: RSA): StrongPublicKeyHashes;
/**
 * 计算 RSA 公钥的单个 SES 接收者哈希。
 * @param publicKey 用于计算哈希的 RSA 公钥实例。
 * @param variant 哈希变体，默认 `"capi"`（subjectPublicKey BIT STRING 的 DER TLV SHA-1）；`"rfc"` 仅哈希 BIT STRING 内容。
 * @returns 所选公钥表示对应的接收者摘要。
 */
export declare function computeStrongPublicKeyHash(publicKey: RSA, variant?: StrongKeyHashVariant): Uint8Array;
/**
 * 从接收者输入创建用于 SES 证书加密的接收者对象，提取 RSA 公钥并计算 CAPI/RFC 公钥哈希。
 * 仅解析公钥与结构，不验证证书信任链、有效期或吊销状态。
 * @param input X.509 证书 PEM/DER、RSA 公钥对象或 SPKI/RSA 公钥 PEM/DER。
 * @returns 含 `publicKey`、`hashes` 与 20 字节 `keyHash`（CAPI SHA-1）的接收者。
 */
export declare function createStrongRecipient(input: StrongRecipientSource): StrongCertificateRecipient;
/**
 * 使用接收者 RSA 公钥按 PKCS#1 v1.5 type 2 包裹主会话密钥并构造 SIMPLEBLOB（REKData）。
 * 头部为 `01 02 0000` + u32 LE 会话密钥算法 + u32 LE `0x0000A400`，密文按模数长度逆序（小端）存放。
 * @param publicKey 接收者 RSA 公钥。
 * @param masterKey 主会话密钥字节（长度为 bits/8）。
 * @param bits 会话密钥位数（128、192 或 256）。
 * @returns 写入接收者记录的密钥密文。
 */
export declare function wrapStrongMasterKey(publicKey: RSA, masterKey: Uint8Array, bits: StrongBits): Uint8Array;
/**
 * 校验 SIMPLEBLOB 并用接收者 RSA 私钥解包主会话密钥。
 * @param privateKey 接收者 RSA 私钥（必须包含私钥分量）。
 * @param blob SIMPLEBLOB（REKData）字节。
 * @param bits 期望的会话密钥位数。
 * @returns 长度恰为 bits/8 的主会话密钥字节。
 */
export declare function unwrapStrongMasterKey(privateKey: RSA, blob: Uint8Array, bits: StrongBits): Uint8Array;
/**
 * 构建证书模式的 0x0017 中央目录强加密扩展字段（含字段头、Profile 与 CertData），
 * 写入 RCount、HashAlg=0x8004、HSize=20 与各接收者 20 字节公钥哈希（SRList）。
 * @param bits AES 密钥位数。
 * @param recipients 一个或多个 RSA 接收者输入。
 * @param options 可选密码；提供时 Flags 为 0x0103，否则为 0x0102。
 * @returns 含字段头和接收者信息的扩展字段字节。
 */
export declare function buildStrongCertificateExtra(bits: StrongBits, recipients: readonly StrongRecipientInput[], options?: StrongCertificateOptions): Uint8Array;
/**
 * 解析中央目录 0x0017 强加密扩展字段负载（不含四字节字段头；也兼容传入完整扩展字段），
 * 返回格式、算法、位数、标志以及证书模式的 SRList 接收者哈希。
 * @param data 0x0017 字段负载或完整扩展字段。
 * @returns 解析后的加密参数和接收者信息。
 */
export declare function parseStrongExtraInfo(data: Uint8Array): StrongExtraInfo;
/**
 * 解析 SES 解密头（数据区记录头），校验 IV、Profile、ErdData、Reserved1/Reserved2 接收者列表、
 * VSize 与整体长度，并解析隐式 IV（IVSize=0 时由 CRC32 与未压缩大小构造 12 字节 keyIv 与 16 字节 CBC IV）。
 * @param header 待解析的完整解密头字节。
 * @param crc 本地文件头中的 CRC32，用于 IVSize=0 的隐式 IV。
 * @param uncompressedSize 条目未压缩大小，用于 IVSize=0 的隐式 IV。
 * @returns 完整的解密头参数、校验数据和头部长度。
 */
export declare function parseStrongHeaderHeader(header: Uint8Array, crc?: number, uncompressedSize?: number): ParsedStrongHeader;
/**
 * 读取并校验 SES 加密头（含变长证书接收者列表），返回包含 IV 与 VData 的完整头长度。
 * @param readAt 从指定绝对偏移读取指定字节数的回调。
 * @param dataStart 条目压缩负载在数据源中的起始偏移。
 * @param compressedSize 该条目压缩数据的总字节数（含加密开销）。
 * @returns 从初始化向量长度字段到校验密文末尾的总字节数。
 */
export declare function strongHeaderLength(readAt: 
/**
 * 根据归档偏移读取解密头字段。
 * @param offset 待读取区间的起始字节偏移。
 * @param length 需要读取的字节数。
 * @returns 对应区间的头部字节。
 */
(offset: number, length: number) => Uint8Array, dataStart: number, compressedSize: number): number;
/** AES-CBC 加解密器，按 16 字节块处理并维护链接向量。 */
declare class Cbc {
    #private;
    /**
     * 创建 AES-CBC 加解密器，设置轮密钥、初始链接向量与方向。
     * @param key AES-CBC 使用的轮密钥扩展表。
     * @param iv 16 字节初始链接向量（CBC 的 IV）。
     * @param decrypt true 表示解密，false 表示加密。
     */
    constructor(key: AesKeySchedule, iv: Uint8Array, decrypt: boolean);
    /**
     * 对长度为 16 倍数的一批完整分组执行 CBC 加密或解密并返回结果。
     * @param data 长度为 16 字节倍数、待进行 AES-CBC 变换的输入块。
     * @returns 与输入等长的分组处理结果。
     */
    blocks(data: Uint8Array): Uint8Array;
}
/** SES 强加密流式处理的公共基类，负责按块缓冲密文并在 finish 时完成填充处理。 */
declare abstract class StrongStream {
    #private;
    /**
     * 创建强加密流基类并绑定底层 CBC 加解密器及处理方向。
     * @param cipher 已经初始化好的 AES-CBC 加解密器。
     * @param decrypt true 表示解密，false 表示加密。
     */
    protected constructor(cipher: Cbc, decrypt: boolean);
    /**
     * 追加一段待处理字节，输出已经凑成完整块且无需等待填充校验的部分。
     * @param chunk 本次追加的密文或待加密明文字节块。
     * @returns 本次可交付的完整分组；数据不足时为空数组。
     */
    update(chunk: Uint8Array): Uint8Array;
    /**
     * 结束强加密流：加密时补齐并输出最后分组，解密时校验并移除 PKCS#7 填充。
     * @returns 加密时为含填充的尾块，解密时为移除填充后的剩余数据。
     */
    finish(): Uint8Array;
}
/** SES 单密码 AES 流式加密器；构造时生成随机 IV、ErdData 与校验数据并暴露完整记录头。 */
export declare class StrongEncryptor extends StrongStream {
    /** SES 单密码 AES 记录头，包含 IV、ErdData 与加密后的校验数据。 */
    readonly header: Uint8Array;
    /**
     * 为指定密码和密钥位数生成 SES 加密头并初始化 CBC 加密流。
     * @param password 用于派生 SES 会话密钥的密码字节。
     * @param bits SES 单密码 AES 的密钥位数。
     */
    constructor(password: Uint8Array, bits: StrongBits);
}
/**
 * SES 证书模式流式加密器（可仅证书，也可密码或证书组合）；支持一个或多个 RSA 接收者。
 * 仅证书模式使用随机 bits/8 字节主会话密钥；组合模式使用密码派生出的 AES 密钥作为主会话密钥。
 * 构造时生成 IV、ErdData、每个接收者的 SIMPLEBLOB（REKData）与校验数据，并暴露完整记录头及中央目录扩展字段。
 */
export declare class StrongCertificateEncryptor extends StrongStream {
    /** 完整 SES 解密头（IV + Profile + ErdData + Reserved1/Reserved2 + VData/VCRC32）。 */
    readonly header: Uint8Array;
    /** 接收者数量。 */
    readonly recipientCount: number;
    /** AES 密钥位数。 */
    readonly bits: StrongBits;
    /** 强加密算法标识（0x660E / 0x660F / 0x6610）。 */
    readonly algorithmId: number;
    /** 写入记录头的处理标志位（0x0102 仅证书，或 0x0103 密码或证书）。 */
    readonly flags: number;
    /** 8 字节中央目录 Profile（Format=2、AlgID、BitLen、Flags）。 */
    readonly profile: Uint8Array;
    /** 0x0017 扩展字段的完整字节（字段头 + Profile + CertData/SRList）。 */
    readonly extra: Uint8Array;
    /** 0x0017 扩展字段的数据负载（Profile + CertData，不含 4 字节字段头）。 */
    readonly extraData: Uint8Array;
    /**
     * 为指定接收者与密钥位数生成 SES 证书加密头并初始化 CBC 加密流。
     * @param recipients 一个或多个接收者：X.509 证书 PEM/DER、RSA 公钥对象、SPKI/RSA 公钥 PEM/DER 或已创建的接收者。
     * @param bits AES 密钥位数（128、192 或 256）。
     * @param options 可选密码；提供时生成密码或证书组合模式。
     */
    constructor(recipients: readonly StrongRecipientInput[], bits: StrongBits, options?: StrongCertificateOptions);
}
/** SES 单密码 AES 流式解密器；构造时验证记录头、派生会话密钥并认证明文。也支持用密码解密密码或证书组合头。 */
export declare class StrongDecryptor extends StrongStream {
    /**
     * 校验 SES 头部和 Profile，派生会话密钥，验证 VData 并建立 CBC 解密流。
     * @param password 用于派生 SES 会话密钥的密码字节。
     * @param bits SES 单密码 AES 的密钥位数。
     * @param header 待校验并解密的 SES 记录头字节。
     * @param crc 本地头中的 CRC32，用于在无显式 IV 时构造隐式 IV。
     * @param uncompressedSize 条目未压缩大小，用于在无显式 IV 时构造隐式 IV。
     */
    constructor(password: Uint8Array, bits: StrongBits, header: Uint8Array, crc: number, uncompressedSize: number);
}
/**
 * SES 证书模式流式解密器；解析记录头并匹配接收者公钥哈希（同时接受 CAPI 与 RFC SHA-1），
 * 用 RSA 私钥解包主会话密钥、解密 ErdData、验证 VData/VCRC32 并建立文件 CBC 解密流。
 * 对于密码或证书组合头，在未提供匹配私钥或私钥解包失败时可回退到提供的密码。
 */
export declare class StrongCertificateDecryptor extends StrongStream {
    /**
     * 校验证书模式 SES 头并初始化解密流。
     * @param privateKey 接收者 RSA 私钥：RSA 实例、私钥 PEM 或私钥 DER；仅用密码回退时可传 null。
     * @param bits 期望的 AES 密钥位数。
     * @param header 待校验并解密的 SES 记录头字节。
     * @param crc 本地头中的 CRC32，用于在无显式 IV 时构造隐式 IV。
     * @param uncompressedSize 条目未压缩大小，用于在无显式 IV 时构造隐式 IV。
     * @param options 可选密码回退选项。
     */
    constructor(privateKey: RSA | Uint8Array | string | null, bits: StrongBits, header: Uint8Array, crc: number, uncompressedSize: number, options?: StrongCertificateDecryptOptions);
}
export {};
//# sourceMappingURL=zip-strong.d.ts.map