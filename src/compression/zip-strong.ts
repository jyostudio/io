/** PKWARE APPNOTE §7.2/§7.4/§7.6/§7.7 规定的强加密（SES）：单密码 AES 与 X.509 证书接收者；不是 WinZip AES（方法 99）。 */
import { createAesKeySchedule, decryptAesBlock, encryptAesBlock, type AesKeySchedule } from "../crypto/aes.js";
import { SHA1 } from "../crypto/hash/sha1.js";
import { RSA } from "../crypto/asymmetric/rsa.js";
import { DerReader, decodePemBlocks, exportPublicKeyDer, extractPublicKeyFromCertificateDer, importKeyDer, importKeyPem, type ImportedKey } from "../crypto/asymmetric/pem.js";
import { secureBytes } from "../internal/random.js";
import { crc32 } from "./deflate-codec.js";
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
const BLOCK = 16;
const EMPTY = new Uint8Array(0);
const INVALID = "ZIP 强加密头无效或不完整。";
const BAD_DATA = "ZIP 强加密密码错误或数据损坏。";
const SIMPLE_BLOB_TYPE = 0x01;
const SIMPLE_BLOB_VERSION = 0x02;
const CALG_RSA_KEYX = 0x0000a400;
const SIMPLE_BLOB_HEADER = 12;
const HASH_ALGORITHM_SHA1 = 0x8004;
const HASH_SIZE_SHA1 = 20;
const FLAG_PASSWORD = 0x0001;
const FLAG_CERTIFICATES = 0x0002;
const FLAG_NON_OAEP = 0x0100;
const FLAG_3DES_ERD = 0x4000;
const SUPPORTED_FLAGS = FLAG_PASSWORD | FLAG_CERTIFICATES | FLAG_NON_OAEP;
/**
 * 把字节数组包装为使用其精确字节偏移与长度的 DataView。
 * @param bytes 待包装为 DataView 的原始字节序列。
 * @returns 仅覆盖输入字节区间的数据视图。
 */
function view(bytes: Uint8Array): DataView {
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
}
/**
 * 把两个字节数组合并为一个新的连续数组。
 * @param a 参与拼接的第一个字节数组。
 * @param b 参与拼接的第二个字节数组。
 * @returns 先后包含两段输入的连续字节数组。
 */
function join(a: Uint8Array, b: Uint8Array): Uint8Array {
    const out = new Uint8Array(a.length + b.length);
    out.set(a);
    out.set(b, a.length);
    return out;
}
/**
 * 比较两个字节数组是否逐字节相等。
 * @param a 待比较的第一个字节数组。
 * @param b 待比较的第二个字节数组。
 * @returns 长度和各位置的字节均相同时为 true。
 */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
    if (a.length !== b.length)
        return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++)
        diff |= a[i] ^ b[i];
    return diff === 0;
}
/**
 * 返回 PKWARE 强加密算法标识：128 位为 0x660e，192 位为 0x660f，256 位为 0x6610。
 * @param bits 强加密密钥位数（128、192 或 256）。
 * @returns 密钥位数对应的算法编号。
 */
function algorithm(bits: StrongBits): number {
    if (bits === 128)
        return 0x660e;
    if (bits === 192)
        return 0x660f;
    if (bits === 256)
        return 0x6610;
    throw new Error("不支持的 ZIP 强加密密钥长度，仅支持 128、192 或 256 位。");
}
/**
 * 校验并返回强加密密钥位数。
 * @param bits 待校验的密钥位数。
 * @returns 已确认受支持的密钥位数。
 */
function checkBits(bits: number): StrongBits {
    if (bits !== 128 && bits !== 192 && bits !== 256)
        throw new Error("不支持的 ZIP 强加密密钥长度，仅支持 128、192 或 256 位。");
    return bits;
}
/**
 * 校验 Profile/记录头中的算法标识与密钥位数是否匹配。
 * @param algId 记录中读取到的算法标识。
 * @param bits 记录中读取到的密钥位数。
 * @returns 与算法标识一致的密钥位数。
 */
function checkAlgorithmId(algId: number, bits: number): StrongBits {
    const checked = checkBits(bits);
    if (algId !== algorithm(checked))
        throw new Error("不支持的 ZIP 强加密算法或标志：算法标识与密钥位数不匹配。");
    return checked;
}
/**
 * 解析并校验强加密 Flags 中的密码、证书与非 OAEP 标志。
 * @param flags 记录中的 16 位 Flags 字段。
 * @returns 是否支持密码和证书解密的两个标志。
 */
function parseStrongFlags(flags: number): {
    /** 是否允许使用密码解密。 */
    password: boolean;
    /** 是否包含证书接收者。 */
    certificates: boolean
} {
    if (flags & FLAG_3DES_ERD)
        throw new Error("不支持使用 3DES-168 解密 ErdData 的 ZIP 强加密标志（0x4000）。");
    if (flags & ~SUPPORTED_FLAGS)
        throw new Error("不支持的 ZIP 强加密标志位。");
    const low = flags & 0x0003;
    if (low === 0)
        throw new Error("ZIP 强加密标志未声明密码或证书解密方式。");
    const password = (low & FLAG_PASSWORD) !== 0;
    const certificates = (low & FLAG_CERTIFICATES) !== 0;
    if ((flags & FLAG_NON_OAEP) && !certificates)
        throw new Error("ZIP 强加密非 OAEP 标志 0x0100 仅适用于证书方式。");
    if (certificates && !(flags & FLAG_NON_OAEP))
        throw new Error("仅支持非 OAEP 的 ZIP 证书加密（Flags 必须包含 0x0100）。");
    return {
        /** 是否允许使用密码解密。 */
        password,
        /** 是否包含证书接收者。 */
        certificates
    };
}
// 两类记录均以格式、算法标识、密钥位数和标志位开头。
/**
 * 校验强加密 Profile 的格式、算法标识与密钥位数，并返回标志位信息。
 * @param v 待读取强加密 Profile 的 DataView。
 * @param at DataView 中该记录的起始字节偏移。
 * @param format 强加密记录应使用的格式值（2 为中央目录 extra，3 为数据区头）。
 * @returns 密钥位数、原始标志及允许的解密方式。
 */
function readProfile(v: DataView, at: number, format: number): {
    /** 与算法标识匹配的 AES 密钥位数。 */
    bits: StrongBits;
    /** 从记录中读取的原始处理标志。 */
    flags: number;
    /** 是否允许使用密码解密。 */
    password: boolean;
    /** 是否包含证书接收者。 */
    certificates: boolean
} {
    if (v.getUint16(at, true) !== format)
        throw new Error(INVALID);
    const bits = checkAlgorithmId(v.getUint16(at + 2, true), v.getUint16(at + 4, true));
    const flags = v.getUint16(at + 6, true);
    const mode = parseStrongFlags(flags);
    return {
        /** 与算法标识匹配的 AES 密钥位数。 */
        bits,
        /** 从记录中读取的原始处理标志。 */
        flags,
        /** 附加口令与证书两种接收方式的允许标志。 */
        ...mode
    };
}
/**
 * 把强加密 Profile 的格式、算法标识、密钥位数与标志位写入 DataView。
 * @param v 待写入强加密 Profile 的 DataView。
 * @param at DataView 中该记录的起始字节偏移。
 * @param format 强加密记录应使用的格式值（2 为中央目录 extra，3 为数据区头）。
 * @param bits 要写入 Profile 的强加密密钥位数。
 * @param flags 要写入的处理标志位。
 */
function writeProfile(v: DataView, at: number, format: number, bits: StrongBits, flags: number): void {
    v.setUint16(at, format, true);
    v.setUint16(at + 2, algorithm(bits), true);
    v.setUint16(at + 4, bits, true);
    v.setUint16(at + 6, flags, true);
}
/**
 * 构建中央目录使用的 0x0017 强加密扩展字段，描述单密码 AES 的密钥位数。
 * @param bits 要写入 Profile 的 SES 密钥位数。
 * @returns 含字段标识和长度的完整扩展字段。
 */
export function buildStrongExtra(bits: StrongBits): Uint8Array {
    const extra = new Uint8Array(12);
    const v = view(extra);
    v.setUint16(0, 0x0017, true);
    v.setUint16(2, 8, true);
    writeProfile(v, 4, 2, checkBits(bits), FLAG_PASSWORD);
    return extra;
}
/**
 * 解析 0x0017 扩展字段负载（不含四字节字段头），返回校验通过的 SES 单密码密钥位数。
 * 仅接受单密码标志 0x0001 与 8 字节 Profile，证书扩展请使用 {@link parseStrongExtraInfo}。
 * @param data 0x0017 扩展字段的 8 字节 Profile 负载。
 * @returns 扩展字段中声明的密钥位数。
 */
export function parseStrongExtra(data: Uint8Array): StrongBits {
    if (!(data instanceof Uint8Array) || data.length !== 8)
        throw new Error(INVALID);
    const info = readProfile(view(data), 0, 2);
    if (info.flags !== 1)
        throw new Error("不支持的 ZIP 强加密算法或标志，仅支持单密码 AES。");
    return info.bits;
}
/**
 * 把任意受支持的接收者输入规范化为已解析的 RSA 接收者。
 * @param input RSA 公钥/私钥对象、X.509 证书或 RSA 公钥的 PEM/DER 字节。
 * @returns 从接收者材料中解析出的 RSA 密钥。
 */
function loadRecipientKey(input: StrongRecipientSource): RSA {
    if (input instanceof RSA)
        return input;
    let imported: ImportedKey;
    if (typeof input === "string") {
        const blocks = decodePemBlocks(input);
        const block = blocks.find(
            /**
             * 识别包含证书的 PEM 数据块。
             * @param b 待检查的 PEM 数据块。
             * @returns 标签表示受支持的证书类型时为真。
             */
            b => b.label === "CERTIFICATE" || b.label === "X509 CERTIFICATE" || b.label === "TRUSTED CERTIFICATE"
        )
            ?? blocks.find(
                /**
                 * 未找到证书时继续查找公钥块。
                 * @param b 待检查的 PEM 数据块。
                 * @returns 数据块包含通用或 RSA 公钥时为真。
                 */
                b => b.label === "PUBLIC KEY" || b.label === "RSA PUBLIC KEY"
            );
        if (!block)
            throw new Error("接收者 PEM 未包含 X.509 证书或 RSA 公钥块。");
        if (block.headers !== undefined && Object.keys(block.headers).length > 0)
            throw new Error("不支持带 PEM 头部的接收者证书或公钥块。");
        imported = block.label === "PUBLIC KEY"
            ? importKeyDer(block.der, {
                /** 导入接收者公钥时指定的编码格式。 */
                format: "spki"
            })
            : block.label === "RSA PUBLIC KEY"
                ? importKeyDer(block.der, {
                    /** 导入接收者公钥时指定的编码格式。 */
                    format: "pkcs1"
                })
                : extractPublicKeyFromCertificateDer(block.der);
    }
    else if (input instanceof Uint8Array) {
        if (input.length === 0)
            throw new Error("接收者公钥数据为空。");
        const tags: number[] = [];
        try {
            const outer = new DerReader(input).readElement();
            if (outer.tag === 0x30) {
                const inner = new DerReader(outer.value);
                while (inner.hasMore() && tags.length < 4)
                    tags.push(inner.readElement().tag);
            }
        }
        catch {
            // 分类失败时统一在下方给出中文格式错误。
        }
        if (tags.length === 3 && tags[0] === 0x30 && tags[1] === 0x30 && tags[2] === 0x03)
            imported = extractPublicKeyFromCertificateDer(input);
        else if (tags.length === 2 && tags[0] === 0x30 && tags[1] === 0x03)
            imported = importKeyDer(input, {
                /** 导入接收者公钥时指定的编码格式。 */
                format: "spki"
            });
        else if (tags.length === 2 && tags[0] === 0x02 && tags[1] === 0x02)
            imported = importKeyDer(input, {
                /** 导入接收者公钥时指定的编码格式。 */
                format: "pkcs1"
            });
        else
            throw new Error("无法识别的接收者公钥 DER：仅支持 X.509 证书、SPKI 或 RSA 公钥。");
    }
    else {
        throw new TypeError("接收者输入必须是 RSA 实例、X.509 证书 PEM/DER 或 RSA 公钥 PEM/DER。");
    }
    if (imported.type !== "rsa")
        throw new Error(`仅支持 RSA 接收者，不支持 ${imported.type.toUpperCase()} 公钥。`);
    if (imported.key.hasPrivateKey)
        throw new Error("接收者公钥输入不能包含私钥；请提供 X.509 证书或 RSA 公钥。");
    return imported.key;
}
/**
 * 判断对象是否已经是强加密证书接收者结构。
 * @param value 待判断的值。
 * @returns 输入符合已解析接收者结构时为 true。
 */
function isStrongRecipient(value: unknown): value is StrongCertificateRecipient {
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
        && candidate.keyHash.length === HASH_SIZE_SHA1;
}
/**
 * 复制并校验已创建的接收者对象。
 * @param recipient 已创建的证书接收者。
 * @returns 包含独立哈希字节副本的接收者对象。
 */
function copyRecipient(recipient: StrongCertificateRecipient): StrongCertificateRecipient {
    if (!(recipient.publicKey instanceof RSA))
        throw new TypeError("证书接收者的 publicKey 必须是 RSA 实例。");
    if (!Array.isArray(recipient.hashes) || recipient.hashes.length === 0
        || recipient.hashes.some(
            /**
             * 识别格式无效的接收者哈希。
             * @param hash 待检查的哈希值。
             * @returns 哈希不是字节数组时为真。
             */
            hash => !(hash instanceof Uint8Array)
        ))
        throw new TypeError("证书接收者的 hashes 必须是 Uint8Array 数组。");
    if (!(recipient.keyHash instanceof Uint8Array) || recipient.keyHash.length !== HASH_SIZE_SHA1)
        throw new Error("证书接收者的 keyHash 必须是 20 字节公钥哈希。");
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
 * 把接收者输入列表规范化为已解析的 RSA 接收者列表。
 * @param recipients 接收者输入数组。
 * @returns 按输入顺序排列的接收者列表。
 */
function normalizeRecipients(recipients: readonly StrongRecipientInput[]): StrongCertificateRecipient[] {
    if (!Array.isArray(recipients) || recipients.length === 0)
        throw new Error("ZIP 强加密证书模式至少需要一个 RSA 接收者。");
    if (recipients.length > 0xffffffff)
        throw new RangeError("ZIP 强加密证书接收者数量过多。");
    return recipients.map(
        /**
         * 将每个接收者转换为独立的规范记录。
         * @param input 已解析的接收者或待解析的证书、公钥材料。
         * @returns 可用于写入接收者列表的记录。
         */
        input => isStrongRecipient(input) ? copyRecipient(input) : createStrongRecipient(input as StrongRecipientSource)
    );
}
/**
 * 从 SPKI DER 中提取 subjectPublicKey BIT STRING 的完整 TLV 与内容字节。
 * @param publicKey RSA 公钥实例。
 * @returns 完整位串编码和去掉未使用位计数后的公钥内容。
 */
function subjectPublicKeyBytes(publicKey: RSA): {
    /** 包含标签、长度和值的完整公钥位串编码。 */
    tlv: Uint8Array;
    /** 不含位串头和未使用位计数的公钥内容。 */
    content: Uint8Array
} {
    if (!(publicKey instanceof RSA))
        throw new TypeError("仅支持 RSA 公钥计算接收者哈希。");
    const spki = exportPublicKeyDer(publicKey, {
        /** 导入接收者公钥时指定的编码格式。 */
        format: "spki"
    });
    const outer = new DerReader(spki).readElement();
    if (outer.tag !== 0x30)
        throw new Error("RSA SPKI 编码无效。");
    const contentStart = outer.value.byteOffset - spki.byteOffset;
    const reader = new DerReader(spki, contentStart, outer.end);
    const algorithmIdentifier = reader.readElement();
    if (algorithmIdentifier.tag !== 0x30)
        throw new Error("RSA SPKI 缺少算法标识。");
    const bitString = reader.readElement();
    if (bitString.tag !== 0x03 || bitString.value.length <= 1 || bitString.value[0] !== 0)
        throw new Error("RSA SPKI 缺少有效的 subjectPublicKey BIT STRING。");
    return {
        /** 包含标签、长度和值的完整公钥位串编码。 */
        tlv: spki.slice(bitString.start, bitString.end),
        /** 不含位串头和未使用位计数的公钥内容。 */
        content: bitString.value.slice(1)
    };
}
/**
 * 计算 RSA 公钥的两种 SES 接收者哈希：CryptoAPI 默认的 BIT STRING TLV SHA-1 与仅内容的 RFC SHA-1。
 * @param publicKey 用于计算哈希的 RSA 公钥实例。
 * @returns 分别按完整位串编码及公钥内容计算的两个摘要。
 */
export function computeStrongPublicKeyHashes(publicKey: RSA): StrongPublicKeyHashes {
    const { tlv, content } = subjectPublicKeyBytes(publicKey);
    return {
        /** CryptoAPI 变体：对 subjectPublicKey BIT STRING 的完整 DER TLV（tag+len+未使用位字节+内容）做 SHA-1。 */
        capi: new SHA1().computeHash(tlv),
        /** RFC 变体：仅对 BIT STRING 内容（去除未使用位字节后的 DER RSAPublicKey）做 SHA-1。 */
        rfc: new SHA1().computeHash(content)
    };
}
/**
 * 计算 RSA 公钥的单个 SES 接收者哈希。
 * @param publicKey 用于计算哈希的 RSA 公钥实例。
 * @param variant 哈希变体，默认 `"capi"`（subjectPublicKey BIT STRING 的 DER TLV SHA-1）；`"rfc"` 仅哈希 BIT STRING 内容。
 * @returns 所选公钥表示对应的接收者摘要。
 */
export function computeStrongPublicKeyHash(publicKey: RSA, variant: StrongKeyHashVariant = "capi"): Uint8Array {
    if (variant !== "capi" && variant !== "rfc")
        throw new Error("不支持的接收者公钥哈希变体，仅支持 \"capi\" 或 \"rfc\"。");
    const hashes = computeStrongPublicKeyHashes(publicKey);
    return variant === "capi" ? hashes.capi : hashes.rfc;
}
/**
 * 从接收者输入创建用于 SES 证书加密的接收者对象，提取 RSA 公钥并计算 CAPI/RFC 公钥哈希。
 * 仅解析公钥与结构，不验证证书信任链、有效期或吊销状态。
 * @param input X.509 证书 PEM/DER、RSA 公钥对象或 SPKI/RSA 公钥 PEM/DER。
 * @returns 含 `publicKey`、`hashes` 与 20 字节 `keyHash`（CAPI SHA-1）的接收者。
 */
export function createStrongRecipient(input: StrongRecipientSource): StrongCertificateRecipient {
    if (input === null || input === undefined)
        throw new TypeError("接收者输入不能为空。");
    const publicKey = loadRecipientKey(input);
    const hashes = computeStrongPublicKeyHashes(publicKey);
    const capi = hashes.capi.slice();
    const rfc = hashes.rfc.slice();
    return {
        /** 接收者的 RSA 公钥（保留模数与指数）。 */
        publicKey,
        /** 解密匹配时接受的全部 20 字节公钥哈希（默认 CAPI 在前，RFC 在后）。 */
        hashes: [capi, rfc],
        /** 写入记录头 REHData 的 20 字节 CAPI SHA-1 公钥哈希。 */
        keyHash: capi.slice()
    };
}
/**
 * 校验 SIMPLEBLOB 的 12 字节头（类型、版本、保留字、会话密钥算法与 RSA 密钥交换标识）。
 * @param blob SIMPLEBLOB 字节。
 * @param bits 期望的会话密钥位数。
 */
function checkSimpleBlobHeader(blob: Uint8Array, bits: StrongBits): void {
    if (blob.length <= SIMPLE_BLOB_HEADER)
        throw new Error("ZIP 强加密 SIMPLEBLOB 缺少 RSA 密文。");
    const v = view(blob);
    if (blob[0] !== SIMPLE_BLOB_TYPE || blob[1] !== SIMPLE_BLOB_VERSION || v.getUint16(2, true) !== 0)
        throw new Error("ZIP 强加密 SIMPLEBLOB 的类型、版本或保留字段无效。");
    if (v.getUint32(4, true) !== algorithm(bits))
        throw new Error("ZIP 强加密 SIMPLEBLOB 的会话密钥算法与条目算法不一致。");
    if (v.getUint32(8, true) !== CALG_RSA_KEYX)
        throw new Error("ZIP 强加密 SIMPLEBLOB 缺少 RSA 密钥交换算法标识 0x0000A400。");
}
/**
 * 使用接收者 RSA 公钥按 PKCS#1 v1.5 type 2 包裹主会话密钥并构造 SIMPLEBLOB（REKData）。
 * 头部为 `01 02 0000` + u32 LE 会话密钥算法 + u32 LE `0x0000A400`，密文按模数长度逆序（小端）存放。
 * @param publicKey 接收者 RSA 公钥。
 * @param masterKey 主会话密钥字节（长度为 bits/8）。
 * @param bits 会话密钥位数（128、192 或 256）。
 * @returns 写入接收者记录的密钥密文。
 */
export function wrapStrongMasterKey(publicKey: RSA, masterKey: Uint8Array, bits: StrongBits): Uint8Array {
    if (!(publicKey instanceof RSA))
        throw new TypeError("包裹主会话密钥需要 RSA 公钥。");
    const checked = checkBits(bits);
    if (!(masterKey instanceof Uint8Array) || masterKey.length !== checked / 8)
        throw new Error(`主会话密钥长度必须为 ${checked / 8} 字节。`);
    const keyBytes = Math.ceil(publicKey.keySize / 8);
    if (masterKey.length > keyBytes - 11)
        throw new RangeError("接收者 RSA 公钥过短，无法包裹主会话密钥。");
    const ciphertext = publicKey.encryptPkcs1(masterKey);
    if (ciphertext.length !== keyBytes)
        throw new Error("RSA 包裹得到的密文长度与模数不一致。");
    const blob = new Uint8Array(SIMPLE_BLOB_HEADER + ciphertext.length);
    const v = view(blob);
    blob[0] = SIMPLE_BLOB_TYPE;
    blob[1] = SIMPLE_BLOB_VERSION;
    v.setUint16(2, 0, true);
    v.setUint32(4, algorithm(checked), true);
    v.setUint32(8, CALG_RSA_KEYX, true);
    // CryptoAPI 以 little-endian 存放 RSA 密文：逐字节逆序保存大端 PKCS#1 密文。
    for (let i = 0; i < ciphertext.length; i++)
        blob[SIMPLE_BLOB_HEADER + i] = ciphertext[ciphertext.length - 1 - i];
    return blob;
}
/**
 * 校验 SIMPLEBLOB 并用接收者 RSA 私钥解包主会话密钥。
 * @param privateKey 接收者 RSA 私钥（必须包含私钥分量）。
 * @param blob SIMPLEBLOB（REKData）字节。
 * @param bits 期望的会话密钥位数。
 * @returns 长度恰为 bits/8 的主会话密钥字节。
 */
export function unwrapStrongMasterKey(privateKey: RSA, blob: Uint8Array, bits: StrongBits): Uint8Array {
    if (!(privateKey instanceof RSA) || !privateKey.hasPrivateKey)
        throw new Error("解包主会话密钥需要包含私钥分量的 RSA 私钥。");
    const checked = checkBits(bits);
    if (!(blob instanceof Uint8Array))
        throw new TypeError("SIMPLEBLOB 必须是 Uint8Array。");
    checkSimpleBlobHeader(blob, checked);
    const keyBytes = Math.ceil(privateKey.keySize / 8);
    const cipherLength = blob.length - SIMPLE_BLOB_HEADER;
    if (cipherLength !== keyBytes)
        throw new Error("ZIP 强加密 SIMPLEBLOB 的 RSA 密文长度与接收者模数不匹配。");
    const ciphertext = new Uint8Array(cipherLength);
    for (let i = 0; i < cipherLength; i++)
        ciphertext[i] = blob[blob.length - 1 - i];
    let masterKey: Uint8Array;
    try {
        masterKey = privateKey.decryptPkcs1(ciphertext);
    }
    catch {
        throw new Error("ZIP 强加密 RSA 私钥解包主会话密钥失败。");
    }
    if (masterKey.length !== checked / 8) {
        masterKey.fill(0);
        throw new Error("ZIP 强加密 SIMPLEBLOB 解包出的主会话密钥长度无效。");
    }
    return masterKey;
}
/**
 * 构建证书模式的 0x0017 中央目录强加密扩展字段（含字段头、Profile 与 CertData），
 * 写入 RCount、HashAlg=0x8004、HSize=20 与各接收者 20 字节公钥哈希（SRList）。
 * @param bits AES 密钥位数。
 * @param recipients 一个或多个 RSA 接收者输入。
 * @param options 可选密码；提供时 Flags 为 0x0103，否则为 0x0102。
 * @returns 含字段头和接收者信息的扩展字段字节。
 */
export function buildStrongCertificateExtra(bits: StrongBits, recipients: readonly StrongRecipientInput[], options?: StrongCertificateOptions): Uint8Array {
    const list = normalizeRecipients(recipients);
    const password = options?.password;
    if (password !== undefined && !(password instanceof Uint8Array))
        throw new TypeError("ZIP 强加密密码必须是 Uint8Array。");
    return buildCertificateExtraFromRecipients(checkBits(bits), list, password !== undefined);
}
/**
 * 使用已规范化的接收者列表构建 0x0017 证书扩展字段。
 * @param bits 已校验的密钥位数。
 * @param recipients 已规范化的接收者列表。
 * @param hasPassword 是否启用密码或证书组合模式。
 * @returns 可直接附加到中央目录项的证书扩展字段。
 */
function buildCertificateExtraFromRecipients(bits: StrongBits, recipients: readonly StrongCertificateRecipient[], hasPassword: boolean): Uint8Array {
    const flags = FLAG_NON_OAEP | FLAG_CERTIFICATES | (hasPassword ? FLAG_PASSWORD : 0);
    const dataSize = 8 + 8 + recipients.length * HASH_SIZE_SHA1;
    if (dataSize > 0xffff)
        throw new RangeError("ZIP 强加密证书 0x0017 扩展字段超过 65535 字节。");
    const extra = new Uint8Array(4 + dataSize);
    const v = view(extra);
    v.setUint16(0, 0x0017, true);
    v.setUint16(2, dataSize, true);
    writeProfile(v, 4, 2, bits, flags);
    v.setUint32(12, recipients.length, true);
    v.setUint16(16, HASH_ALGORITHM_SHA1, true);
    v.setUint16(18, HASH_SIZE_SHA1, true);
    for (let i = 0; i < recipients.length; i++)
        extra.set(recipients[i].keyHash, 20 + i * HASH_SIZE_SHA1);
    return extra;
}
/**
 * 解析中央目录 0x0017 强加密扩展字段负载（不含四字节字段头；也兼容传入完整扩展字段），
 * 返回格式、算法、位数、标志以及证书模式的 SRList 接收者哈希。
 * @param data 0x0017 字段负载或完整扩展字段。
 * @returns 解析后的加密参数和接收者信息。
 */
export function parseStrongExtraInfo(data: Uint8Array): StrongExtraInfo {
    if (!(data instanceof Uint8Array))
        throw new TypeError("ZIP 强加密扩展字段必须是 Uint8Array。");
    let payload = data;
    if (data.length >= 4 && view(data).getUint16(0, true) === 0x0017) {
        const declared = view(data).getUint16(2, true);
        if (declared !== data.length - 4)
            throw new Error(INVALID);
        payload = data.subarray(4);
    }
    if (payload.length < 8)
        throw new Error(INVALID);
    const v = view(payload);
    const info = readProfile(v, 0, 2);
    const format = 2;
    const algorithmId = v.getUint16(2, true);
    const profile = payload.slice(0, 8);
    if (!info.certificates) {
        if (payload.length !== 8)
            throw new Error(INVALID);
        return {
            /** 记录格式，证书与单密码模式均为 2。 */
            format,
            /** 强加密算法标识（0x660E / 0x660F / 0x6610）。 */
            algorithmId,
            /** AES 密钥位数。 */
            bits: info.bits,
            /** 处理标志位（含 0x0100 非 OAEP、低位密码/证书组合）。 */
            flags: info.flags,
            /** 是否允许使用密码解密（Flags 位 0）。 */
            password: info.password,
            /** 是否包含证书接收者列表（Flags 位 1）。 */
            certificates: false,
            /** 接收者数量（单密码模式为 0）。 */
            recipientCount: 0,
            /** 8 字节 Profile 的副本（Format/AlgID/BitLen/Flags）。 */
            profile
        };
    }
    if (payload.length < 16)
        throw new Error(INVALID);
    const recipientCount = v.getUint32(8, true);
    const hashAlgorithm = v.getUint16(12, true);
    const hashSize = v.getUint16(14, true);
    if (recipientCount === 0)
        throw new Error("ZIP 强加密证书扩展字段缺少接收者哈希列表。");
    if (hashAlgorithm !== HASH_ALGORITHM_SHA1 || hashSize !== HASH_SIZE_SHA1)
        throw new Error("不支持的 ZIP 强加密证书公钥哈希算法或哈希长度。");
    if (payload.length !== 16 + recipientCount * hashSize)
        throw new Error(INVALID);
    const recipients: Uint8Array[] = [];
    for (let i = 0; i < recipientCount; i++)
        recipients.push(payload.slice(16 + i * hashSize, 16 + (i + 1) * hashSize));
    return {
        /** 记录格式，证书与单密码模式均为 2。 */
        format,
        /** 强加密算法标识（0x660E / 0x660F / 0x6610）。 */
        algorithmId,
        /** AES 密钥位数。 */
        bits: info.bits,
        /** 处理标志位（含 0x0100 非 OAEP、低位密码/证书组合）。 */
        flags: info.flags,
        /** 是否允许使用密码解密（Flags 位 0）。 */
        password: info.password,
        /** 是否包含证书接收者列表（Flags 位 1）。 */
        certificates: true,
        /** 证书模式下 SRList 中按顺序排列的 20 字节接收者公钥哈希；单密码模式为 undefined。 */
        recipients,
        /** 接收者数量（单密码模式为 0）。 */
        recipientCount,
        /** 证书模式的公钥哈希算法标识，固定 0x8004；单密码模式为 undefined。 */
        hashAlgorithm,
        /** 证书模式的公钥哈希长度，固定 20；单密码模式为 undefined。 */
        hashSize,
        /** 8 字节 Profile 的副本（Format/AlgID/BitLen/Flags）。 */
        profile
    };
}
/**
 * 解析 SES 解密头（数据区记录头），校验 IV、Profile、ErdData、Reserved1/Reserved2 接收者列表、
 * VSize 与整体长度，并解析隐式 IV（IVSize=0 时由 CRC32 与未压缩大小构造 12 字节 keyIv 与 16 字节 CBC IV）。
 * @param header 待解析的完整解密头字节。
 * @param crc 本地文件头中的 CRC32，用于 IVSize=0 的隐式 IV。
 * @param uncompressedSize 条目未压缩大小，用于 IVSize=0 的隐式 IV。
 * @returns 完整的解密头参数、校验数据和头部长度。
 */
export function parseStrongHeaderHeader(header: Uint8Array, crc = 0, uncompressedSize = 0): ParsedStrongHeader {
    if (!(header instanceof Uint8Array) || header.length < 6)
        throw new Error(INVALID);
    const v = view(header);
    const ivSize = v.getUint16(0, true);
    if (ivSize !== 0 && ivSize !== BLOCK)
        throw new Error(INVALID);
    const start = 6 + ivSize;
    if (start > header.length)
        throw new Error(INVALID);
    const size = v.getUint32(start - 4, true);
    if (size !== header.length - start || size < 16 + 2 * BLOCK)
        throw new Error(INVALID);
    const info = readProfile(v, start, 3);
    const algorithmId = v.getUint16(start + 2, true);
    const erdSize = v.getUint16(start + 8, true);
    if (!erdSize || erdSize % BLOCK || start + 10 + erdSize + 4 + 2 > header.length)
        throw new Error(INVALID);
    const erdData = header.slice(start + 10, start + 10 + erdSize);
    let pos = start + 10 + erdSize;
    const recipientCount = v.getUint32(pos, true);
    pos += 4;
    let hashAlgorithm = 0;
    let hashSize = 0;
    const recipients: StrongHeaderRecipient[] = [];
    if (info.certificates) {
        if (recipientCount === 0)
            throw new Error("ZIP 强加密证书头缺少接收者列表（RCount 为 0）。");
        if (pos + 4 > header.length)
            throw new Error(INVALID);
        hashAlgorithm = v.getUint16(pos, true);
        hashSize = v.getUint16(pos + 2, true);
        pos += 4;
        if (hashAlgorithm !== HASH_ALGORITHM_SHA1 || hashSize !== HASH_SIZE_SHA1)
            throw new Error("不支持的 ZIP 强加密证书公钥哈希算法或哈希长度。");
        // 每个接收者条目至少包含 2 字节 RESize、20 字节 REHData 与 13 字节 SIMPLEBLOB。
        if (recipientCount > Math.floor((header.length - pos - 2) / (2 + hashSize + SIMPLE_BLOB_HEADER + 1)))
            throw new Error(INVALID);
        for (let i = 0; i < recipientCount; i++) {
            if (pos + 2 > header.length)
                throw new Error(INVALID);
            const reSize = v.getUint16(pos, true);
            pos += 2;
            if (reSize < hashSize + SIMPLE_BLOB_HEADER + 1 || pos + reSize > header.length)
                throw new Error(INVALID);
            const hash = header.slice(pos, pos + hashSize);
            const keyBlob = header.slice(pos + hashSize, pos + reSize);
            checkSimpleBlobHeader(keyBlob, info.bits);
            recipients.push({
                /** 20 字节公钥哈希（REHData）。 */
                hash,
                /** SIMPLEBLOB 形式的 RSA 包裹主会话密钥（REKData）。 */
                keyBlob
            });
            pos += reSize;
        }
    }
    else if (recipientCount !== 0) {
        throw new Error(INVALID);
    }
    if (pos + 2 > header.length)
        throw new Error(INVALID);
    const validationSize = v.getUint16(pos, true);
    pos += 2;
    if (validationSize < BLOCK || validationSize % BLOCK || pos + validationSize !== header.length)
        throw new Error(INVALID);
    const validationData = header.slice(pos, pos + validationSize);
    const ivData = header.slice(2, 2 + ivSize);
    let keyIv: Uint8Array;
    let iv: Uint8Array;
    if (ivSize === BLOCK) {
        keyIv = ivData.slice();
        iv = ivData.slice();
    }
    else {
        if (!Number.isSafeInteger(uncompressedSize) || uncompressedSize < 0 || !Number.isSafeInteger(crc))
            throw new RangeError("ZIP 强加密隐式 IV 需要有效的 CRC32 与未压缩大小。");
        keyIv = new Uint8Array(12);
        const kv = view(keyIv);
        kv.setUint32(0, crc >>> 0, true);
        kv.setBigUint64(4, BigInt(uncompressedSize), true);
        iv = new Uint8Array(BLOCK);
        iv.set(keyIv);
    }
    return {
        /** 头中记录的 IV 长度（0 为隐式 IV，16 为显式 IV）。 */
        ivSize,
        /** 头中实际存储的 IV 字节；隐式 IV 时为空数组。 */
        ivData,
        /** 参与 FileSessionKey 派生的 IV 字节：显式时为头中 IV，隐式时为 CRC32+未压缩大小共 12 字节。 */
        keyIv,
        /** AES-CBC 使用的 16 字节链接向量（隐式 IV 时右补 4 个零字节）。 */
        iv,
        /** Size 字段值（Format 至记录头末尾的剩余字节数）。 */
        size,
        /** 记录格式，固定为 3。 */
        format: 3,
        /** 强加密算法标识。 */
        algorithmId,
        /** AES 密钥位数。 */
        bits: info.bits,
        /** 处理标志位。 */
        flags: info.flags,
        /** 是否允许使用密码解密。 */
        password: info.password,
        /** 是否包含证书接收者列表。 */
        certificates: info.certificates,
        /** 加密后的随机数据 ErdData。 */
        erdData,
        /** 接收者数量（Reserved1 的 RCount）。 */
        recipientCount,
        /** Reserved2 的公钥哈希算法标识；无接收者时为 0。 */
        hashAlgorithm,
        /** Reserved2 的公钥哈希长度；无接收者时为 0。 */
        hashSize,
        /** 按顺序解析出的接收者列表；单密码模式为空数组。 */
        recipients,
        /** 加密后的校验数据总长度 VSize（含 VCRC32）。 */
        validationSize,
        /** 加密后的 VData 与 VCRC32 字节，也是文件 CBC 流的最前若干分组。 */
        validationData,
        /** 整个解密头的字节长度。 */
        headerLength: header.length
    };
}
/**
 * 读取并校验 SES 加密头（含变长证书接收者列表），返回包含 IV 与 VData 的完整头长度。
 * @param readAt 从指定绝对偏移读取指定字节数的回调。
 * @param dataStart 条目压缩负载在数据源中的起始偏移。
 * @param compressedSize 该条目压缩数据的总字节数（含加密开销）。
 * @returns 从初始化向量长度字段到校验密文末尾的总字节数。
 */
export function strongHeaderLength(readAt:
    /**
     * 根据归档偏移读取解密头字段。
     * @param offset 待读取区间的起始字节偏移。
     * @param length 需要读取的字节数。
     * @returns 对应区间的头部字节。
     */
    (offset: number, length: number) => Uint8Array, dataStart: number, compressedSize: number): number {
    if (!Number.isSafeInteger(compressedSize) || compressedSize < 6)
        throw new Error(INVALID);
    const prefix = readAt(dataStart, 2);
    if (prefix.length !== 2)
        throw new Error(INVALID);
    const ivSize = view(prefix).getUint16(0, true);
    if (6 + ivSize > compressedSize)
        throw new Error(INVALID);
    const field = readAt(dataStart + 2 + ivSize, 4);
    if (field.length !== 4)
        throw new Error(INVALID);
    const size = view(field).getUint32(0, true);
    // 16 个固定字节加上 ErdData、可选 Reserved2 与 VData，各长度均由 16 位无符号字段或 RESize 描述。
    const length = 6 + ivSize + size;
    const remaining = compressedSize - length;
    if (size < 16 + 2 * BLOCK || length > compressedSize || remaining < BLOCK || remaining % BLOCK)
        throw new Error(INVALID);
    const header = readAt(dataStart, length);
    if (header.length !== length)
        throw new Error(INVALID);
    // 解析完整头以校验 Reserved1 的 RCount 与 Reserved2 中每个 RESize 的变长结构。
    parseStrongHeaderHeader(header, 0, 0);
    return length;
}
// CryptoAPI 的 SHA-1/AES 密钥扩展，AES-128 也同样扩展到 40 字节；
// 两个哈希彼此独立，不使用 HMAC 或 WinZip AES 的 PBKDF2 构造。
/**
 * 计算 CryptoAPI SHA-1/AES 密钥扩展的 40 字节密钥材料（SHA1 摘要分别与 0x36/0x5c 填充块异或后再经 SHA1）。
 * @param input 参与 SHA-1 密钥扩展的密码或“IV 与随机数据”拼接字节串。
 * @returns 供后续按密钥位数截取的 40 字节材料。
 */
function keyMaterial(input: Uint8Array): Uint8Array {
    const digest = new SHA1().computeHash(input);
    const material = new Uint8Array(40);
    const block = new Uint8Array(64);
    for (const pad of [0x36, 0x5c]) {
        block.fill(pad);
        for (let i = 0; i < digest.length; i++)
            block[i] ^= digest[i];
        material.set(new SHA1().computeHash(block), pad === 0x36 ? 0 : 20);
    }
    block.fill(0);
    digest.fill(0);
    return material;
}
/**
 * 用 SHA-1 的两路独立密钥扩展生成 AES 轮密钥表（不使用 HMAC 或 PBKDF2）。
 * @param input 参与 SHA-1 密钥扩展的密码或“IV 与随机数据”拼接字节串。
 * @param bits AES 密钥位数。
 * @returns 可供分组变换使用的 AES 轮密钥表。
 */
function schedule(input: Uint8Array, bits: StrongBits): AesKeySchedule {
    const material = keyMaterial(input);
    const key = createAesKeySchedule(material.subarray(0, bits / 8));
    material.fill(0);
    return key;
}
/**
 * 由密码派生主会话密钥字节（CryptoAPI SHA-1 扩展后的前 bits/8 字节 AES 密钥）。
 * @param password 用户密码字节。
 * @param bits 主会话密钥位数。
 * @returns 长度与指定 AES 位数相符的主会话密钥。
 */
function passwordMasterKey(password: Uint8Array, bits: StrongBits): Uint8Array {
    if (!(password instanceof Uint8Array))
        throw new TypeError("ZIP 强加密密码必须是 Uint8Array。");
    const material = keyMaterial(password);
    const key = material.slice(0, bits / 8);
    material.fill(0);
    return key;
}
/**
 * 把可选密码选项统一为字节数组。
 * @param password 字符串或字节数组密码。
 * @returns 密码字节；未提供密码时为 undefined。
 */
function normalizePassword(password: Uint8Array | string | undefined): Uint8Array | undefined {
    if (password === undefined)
        return undefined;
    if (password instanceof Uint8Array)
        return password;
    if (typeof password === "string")
        return new TextEncoder().encode(password);
    throw new TypeError("ZIP 强加密密码必须是 Uint8Array 或字符串。");
}
/**
 * 按 PKCS#7 规则补位到 16 字节块边界，每个填充字节都等于填充长度。
 * @param data 待按 PKCS#7 补齐到 16 字节块边界的原始字节。
 * @returns 长度为 16 的整数倍的填充结果。
 */
function pad(data: Uint8Array): Uint8Array {
    const length = BLOCK - data.length % BLOCK;
    return join(data, new Uint8Array(length).fill(length));
}
/**
 * 校验并移除 PKCS#7 填充，填充非法时抛出数据损坏错误。
 * @param data 待校验并移除 PKCS#7 填充的完整明文块。
 * @returns 去掉末尾填充后的有效数据。
 */
function unpad(data: Uint8Array): Uint8Array {
    const length = data[data.length - 1];
    let invalid = length < 1 || length > BLOCK ? 1 : 0;
    for (let i = 1; i <= BLOCK; i++)
        invalid |= (data[data.length - i] ^ length) & (i <= length ? 255 : 0);
    if (invalid)
        throw new Error(BAD_DATA);
    return data.subarray(0, data.length - length);
}
/** AES-CBC 加解密器，按 16 字节块处理并维护链接向量。 */
class Cbc {
    /** AES-CBC 使用的轮密钥扩展表。 */
    readonly #key: AesKeySchedule;
    /** CBC 链接使用的前一块（加密为密文，解密为上一密文块）。 */
    readonly #previous = new Uint8Array(BLOCK);
    /** true 表示解密，false 表示加密。 */
    readonly #decrypt: boolean;
    /**
     * 创建 AES-CBC 加解密器，设置轮密钥、初始链接向量与方向。
     * @param key AES-CBC 使用的轮密钥扩展表。
     * @param iv 16 字节初始链接向量（CBC 的 IV）。
     * @param decrypt true 表示解密，false 表示加密。
     */
    constructor(key: AesKeySchedule, iv: Uint8Array, decrypt: boolean) {
        this.#key = key;
        this.#previous.set(iv.subarray(0, BLOCK));
        this.#decrypt = decrypt;
    }
    /**
     * 对长度为 16 倍数的一批完整分组执行 CBC 加密或解密并返回结果。
     * @param data 长度为 16 字节倍数、待进行 AES-CBC 变换的输入块。
     * @returns 与输入等长的分组处理结果。
     */
    blocks(data: Uint8Array): Uint8Array {
        if (data.length % BLOCK)
            throw new Error(BAD_DATA);
        const out = new Uint8Array(data.length);
        for (let at = 0; at < data.length; at += BLOCK) {
            const block = data.subarray(at, at + BLOCK);
            if (this.#decrypt) {
                const plain = decryptAesBlock(block, this.#key);
                for (let i = 0; i < BLOCK; i++)
                    out[at + i] = plain[i] ^ this.#previous[i];
                this.#previous.set(block);
            }
            else {
                for (let i = 0; i < BLOCK; i++)
                    this.#previous[i] ^= block[i];
                this.#previous.set(encryptAesBlock(this.#previous, this.#key));
                out.set(this.#previous, at);
            }
        }
        return out;
    }
}
/** SES 强加密流式处理的公共基类，负责按块缓冲密文并在 finish 时完成填充处理。 */
abstract class StrongStream {
    /** 当前 AES-CBC 加解密器；流结束后置空。 */
    #cipher: Cbc | null;
    /** true 表示解密，false 表示加密。 */
    readonly #decrypt: boolean;
    /** 尚不足以处理为完整块的尾部字节。 */
    #tail: Uint8Array = EMPTY;
    /**
     * 创建强加密流基类并绑定底层 CBC 加解密器及处理方向。
     * @param cipher 已经初始化好的 AES-CBC 加解密器。
     * @param decrypt true 表示解密，false 表示加密。
     */
    protected constructor(cipher: Cbc, decrypt: boolean) {
        this.#cipher = cipher;
        this.#decrypt = decrypt;
    }
    /**
     * 追加一段待处理字节，输出已经凑成完整块且无需等待填充校验的部分。
     * @param chunk 本次追加的密文或待加密明文字节块。
     * @returns 本次可交付的完整分组；数据不足时为空数组。
     */
    public update(chunk: Uint8Array): Uint8Array {
        if (!this.#cipher)
            throw new Error("ZIP 强加密流已结束。");
        const data = this.#tail.length ? join(this.#tail, chunk) : chunk;
        // 保留最后一个完整密文块，直到完成填充校验。
        const n = Math.max(0, Math.floor((data.length - (this.#decrypt ? 1 : 0)) / BLOCK)) * BLOCK;
        this.#tail = new Uint8Array(data.subarray(n));
        return this.#cipher.blocks(data.subarray(0, n));
    }
    /**
     * 结束强加密流：加密时补齐并输出最后分组，解密时校验并移除 PKCS#7 填充。
     * @returns 加密时为含填充的尾块，解密时为移除填充后的剩余数据。
     */
    public finish(): Uint8Array {
        const cipher = this.#cipher;
        if (!cipher)
            throw new Error("ZIP 强加密流已结束。");
        this.#cipher = null;
        const tail = this.#tail;
        this.#tail = EMPTY;
        if (!this.#decrypt)
            return cipher.blocks(pad(tail));
        if (tail.length !== BLOCK)
            throw new Error(BAD_DATA);
        return unpad(cipher.blocks(tail));
    }
}
/**
 * 生成并写入解密头，同时建立文件会话密钥的 CBC 加密流（VData/VCRC32 作为流首部先加密）。
 * @param bits 已校验的密钥位数。
 * @param iv 16 字节随机 IV。
 * @param rd 32 字节随机数据 RD。
 * @param masterKey bits/8 字节主会话密钥（密码派生或随机生成）。
 * @param flags 已确定的 Flags。
 * @param recipients 证书接收者条目（单密码模式为空）。
 * @returns 待写出的解密头与可继续处理文件内容的密码器。
 */
function sealStrongHeader(bits: StrongBits, iv: Uint8Array, rd: Uint8Array, masterKey: Uint8Array, flags: number, recipients: readonly StrongCertificateRecipient[]): {
    /** 包含加密校验数据的完整解密头。 */
    header: Uint8Array;
    /** 已处理校验分组、可继续加密文件数据的 CBC 实例。 */
    cipher: Cbc
} {
    const erd = new Cbc(createAesKeySchedule(masterKey), iv, false).blocks(pad(rd));
    const cipher = new Cbc(schedule(join(iv, rd), bits), iv, false);
    const validation = secureBytes(BLOCK);
    view(validation).setUint32(BLOCK - 4, crc32(validation.subarray(0, BLOCK - 4)), true);
    const encryptedValidation = cipher.blocks(validation);
    const certificates = (flags & FLAG_CERTIFICATES) !== 0;
    const entries = certificates
        ? recipients.map(
            /**
             * 组织一个接收者的密钥记录。
             * @param recipient 已解析的证书接收者。
             * @returns 接收者公钥哈希和封装的密钥字节。
             */
            recipient => {
                const keyBlob = wrapStrongMasterKey(recipient.publicKey, masterKey, bits);
                return {
                    /** 写入接收者记录的公钥摘要。 */
                    hash: recipient.keyHash,
                    /** SIMPLEBLOB 形式的 RSA 包裹主会话密钥（REKData）。 */
                    keyBlob
                };
            }
        )
        : [];
    const reserved2Size = certificates
        ? 4 + entries.reduce(
            /**
             * 累计各接收者记录占用的空间。
             * @param sum 此前记录占用的总字节数。
             * @param entry 当前接收者的哈希与密钥记录。
             * @returns 计入长度字段及当前记录后的总字节数。
             */
            (sum, entry) => sum + 2 + entry.hash.length + entry.keyBlob.length, 0)
        : 0;
    const size = 8 + 2 + erd.length + 4 + reserved2Size + 2 + encryptedValidation.length;
    const header = new Uint8Array(6 + iv.length + size);
    const v = view(header);
    v.setUint16(0, iv.length, true);
    header.set(iv, 2);
    v.setUint32(2 + iv.length, size, true);
    const start = 6 + iv.length;
    writeProfile(v, start, 3, bits, flags);
    v.setUint16(start + 8, erd.length, true);
    header.set(erd, start + 10);
    let pos = start + 10 + erd.length;
    // Reserved1 为 RCount（单密码模式写 0，此时 Reserved2 不存在）。
    v.setUint32(pos, entries.length, true);
    pos += 4;
    if (certificates) {
        v.setUint16(pos, HASH_ALGORITHM_SHA1, true);
        v.setUint16(pos + 2, HASH_SIZE_SHA1, true);
        pos += 4;
        for (const entry of entries) {
            const reSize = entry.hash.length + entry.keyBlob.length;
            v.setUint16(pos, reSize, true);
            pos += 2;
            header.set(entry.hash, pos);
            pos += entry.hash.length;
            header.set(entry.keyBlob, pos);
            pos += entry.keyBlob.length;
        }
    }
    v.setUint16(pos, encryptedValidation.length, true);
    pos += 2;
    header.set(encryptedValidation, pos);
    pos += encryptedValidation.length;
    if (pos !== header.length)
        throw new Error("ZIP 强加密头长度计算不一致。");
    return {
        /** 包含加密校验数据的完整解密头。 */
        header,
        /** 已处理校验分组、可继续加密文件数据的 CBC 实例。 */
        cipher
    };
}
/** SES 单密码 AES 流式加密器；构造时生成随机 IV、ErdData 与校验数据并暴露完整记录头。 */
export class StrongEncryptor extends StrongStream {
    /** SES 单密码 AES 记录头，包含 IV、ErdData 与加密后的校验数据。 */
    public readonly header: Uint8Array;
    /**
     * 为指定密码和密钥位数生成 SES 加密头并初始化 CBC 加密流。
     * @param password 用于派生 SES 会话密钥的密码字节。
     * @param bits SES 单密码 AES 的密钥位数。
     */
    public constructor(password: Uint8Array, bits: StrongBits) {
        const checked = checkBits(bits);
        if (!(password instanceof Uint8Array))
            throw new TypeError("ZIP 强加密密码必须是 Uint8Array。");
        const iv = secureBytes(BLOCK);
        const rd = secureBytes(32);
        const masterKey = passwordMasterKey(password, checked);
        const { header, cipher } = sealStrongHeader(checked, iv, rd, masterKey, FLAG_PASSWORD, []);
        masterKey.fill(0);
        rd.fill(0);
        super(cipher, false);
        this.header = header;
    }
}
/**
 * SES 证书模式流式加密器（可仅证书，也可密码或证书组合）；支持一个或多个 RSA 接收者。
 * 仅证书模式使用随机 bits/8 字节主会话密钥；组合模式使用密码派生出的 AES 密钥作为主会话密钥。
 * 构造时生成 IV、ErdData、每个接收者的 SIMPLEBLOB（REKData）与校验数据，并暴露完整记录头及中央目录扩展字段。
 */
export class StrongCertificateEncryptor extends StrongStream {
    /** 完整 SES 解密头（IV + Profile + ErdData + Reserved1/Reserved2 + VData/VCRC32）。 */
    public readonly header: Uint8Array;
    /** 接收者数量。 */
    public readonly recipientCount: number;
    /** AES 密钥位数。 */
    public readonly bits: StrongBits;
    /** 强加密算法标识（0x660E / 0x660F / 0x6610）。 */
    public readonly algorithmId: number;
    /** 写入记录头的处理标志位（0x0102 仅证书，或 0x0103 密码或证书）。 */
    public readonly flags: number;
    /** 8 字节中央目录 Profile（Format=2、AlgID、BitLen、Flags）。 */
    public readonly profile: Uint8Array;
    /** 0x0017 扩展字段的完整字节（字段头 + Profile + CertData/SRList）。 */
    public readonly extra: Uint8Array;
    /** 0x0017 扩展字段的数据负载（Profile + CertData，不含 4 字节字段头）。 */
    public readonly extraData: Uint8Array;
    /**
     * 为指定接收者与密钥位数生成 SES 证书加密头并初始化 CBC 加密流。
     * @param recipients 一个或多个接收者：X.509 证书 PEM/DER、RSA 公钥对象、SPKI/RSA 公钥 PEM/DER 或已创建的接收者。
     * @param bits AES 密钥位数（128、192 或 256）。
     * @param options 可选密码；提供时生成密码或证书组合模式。
     */
    public constructor(recipients: readonly StrongRecipientInput[], bits: StrongBits, options?: StrongCertificateOptions) {
        const checked = checkBits(bits);
        const list = normalizeRecipients(recipients);
        const password = options?.password;
        if (password !== undefined && !(password instanceof Uint8Array))
            throw new TypeError("ZIP 强加密密码必须是 Uint8Array。");
        const hasPassword = password !== undefined;
        const flags = FLAG_NON_OAEP | FLAG_CERTIFICATES | (hasPassword ? FLAG_PASSWORD : 0);
        const iv = secureBytes(BLOCK);
        const rd = secureBytes(32);
        const masterKey = hasPassword ? passwordMasterKey(password, checked) : secureBytes(checked / 8);
        const { header, cipher } = sealStrongHeader(checked, iv, rd, masterKey, flags, list);
        masterKey.fill(0);
        rd.fill(0);
        super(cipher, false);
        this.header = header;
        this.recipientCount = list.length;
        this.bits = checked;
        this.algorithmId = algorithm(checked);
        this.flags = flags;
        this.extra = buildCertificateExtraFromRecipients(checked, list, hasPassword);
        this.profile = this.extra.slice(4, 12);
        this.extraData = this.extra.slice(4);
    }
}
/**
 * 使用给定的主会话密钥解密 ErdData 得到 RD；密码错误或数据损坏时抛出。
 * @param masterKey 已解包或派生的 AES 主会话密钥字节。
 * @param parsed 已解析的 SES 解密头。
 * @returns 校验并去除填充后的随机数据。
 */
function decryptErdWithMasterKey(masterKey: Uint8Array, parsed: ParsedStrongHeader): Uint8Array {
    const cipher = new Cbc(createAesKeySchedule(masterKey), parsed.iv, true);
    const rd = unpad(cipher.blocks(parsed.erdData));
    if (!rd.length)
        throw new Error(BAD_DATA);
    return rd;
}
/**
 * 使用 RSA 私钥匹配接收者公钥哈希并解包主会话密钥。
 * @param privateKey 接收者 RSA 私钥。
 * @param parsed 已解析的 SES 解密头。
 * @returns 匹配接收者记录中封装的主会话密钥。
 */
function unwrapMasterKeyFromHeader(privateKey: RSA, parsed: ParsedStrongHeader): Uint8Array {
    const hashes = computeStrongPublicKeyHashes(privateKey);
    const candidates = [hashes.capi, hashes.rfc];
    let matched = false;
    let lastError: unknown = null;
    for (const recipient of parsed.recipients) {
        if (!candidates.some(
            /**
             * 将私钥对应的候选哈希与接收者记录比对。
             * @param hash 候选公钥哈希。
             * @returns 哈希与当前接收者匹配时为真。
             */
            hash => sameBytes(hash, recipient.hash)
        ))
            continue;
        matched = true;
        try {
            return unwrapStrongMasterKey(privateKey, recipient.keyBlob, parsed.bits);
        }
        catch (error) {
            lastError = error;
        }
    }
    if (matched)
        throw lastError instanceof Error ? lastError : new Error(BAD_DATA);
    throw new Error("当前 RSA 私钥与 ZIP 强加密接收者列表不匹配。");
}
/**
 * 加载并校验证书解密所需的 RSA 私钥。
 * @param input RSA 实例、PKCS#8/PKCS#1 PEM 字符串或私钥 DER 字节。
 * @returns 已确认包含私钥信息的 RSA 对象。
 */
function loadPrivateKey(input: RSA | Uint8Array | string): RSA {
    let key: RSA;
    if (input instanceof RSA) {
        if (!input.hasPrivateKey)
            throw new Error("ZIP 强加密证书解密需要包含私钥分量的 RSA 私钥。");
        return input;
    }
    let imported: ImportedKey;
    if (typeof input === "string")
        imported = importKeyPem(input);
    else if (input instanceof Uint8Array)
        imported = importKeyDer(input);
    else
        throw new TypeError("ZIP 强加密私钥必须是 RSA 实例、PEM 字符串或 DER 字节。");
    if (imported.type !== "rsa")
        throw new Error("仅支持 RSA 私钥解密 ZIP 强加密证书条目。");
    key = imported.key;
    if (!key.hasPrivateKey)
        throw new Error("ZIP 强加密证书解密需要包含私钥分量的 RSA 私钥。");
    return key;
}
/** SES 单密码 AES 流式解密器；构造时验证记录头、派生会话密钥并认证明文。也支持用密码解密密码或证书组合头。 */
export class StrongDecryptor extends StrongStream {
    /**
     * 校验 SES 头部和 Profile，派生会话密钥，验证 VData 并建立 CBC 解密流。
     * @param password 用于派生 SES 会话密钥的密码字节。
     * @param bits SES 单密码 AES 的密钥位数。
     * @param header 待校验并解密的 SES 记录头字节。
     * @param crc 本地头中的 CRC32，用于在无显式 IV 时构造隐式 IV。
     * @param uncompressedSize 条目未压缩大小，用于在无显式 IV 时构造隐式 IV。
     */
    public constructor(password: Uint8Array, bits: StrongBits, header: Uint8Array, crc: number, uncompressedSize: number) {
        const checked = checkBits(bits);
        if (!(password instanceof Uint8Array))
            throw new TypeError("ZIP 强加密密码必须是 Uint8Array。");
        const parsed = parseStrongHeaderHeader(header, crc, uncompressedSize);
        if (parsed.bits !== checked)
            throw new Error(INVALID);
        if (!parsed.password)
            throw new Error("ZIP 强加密条目仅允许证书解密，请使用 StrongCertificateDecryptor 与 RSA 私钥。");
        const masterKey = passwordMasterKey(password, checked);
        let rd: Uint8Array;
        try {
            rd = decryptErdWithMasterKey(masterKey, parsed);
        }
        finally {
            masterKey.fill(0);
        }
        const cipher = new Cbc(schedule(join(parsed.keyIv, rd), checked), parsed.iv, true);
        rd.fill(0);
        // VData 与压缩负载属于同一个 CBC 流。
        const validation = cipher.blocks(parsed.validationData);
        if (crc32(validation.subarray(0, parsed.validationSize - 4)) !== view(validation).getUint32(parsed.validationSize - 4, true))
            throw new Error(BAD_DATA);
        super(cipher, true);
    }
}
/**
 * SES 证书模式流式解密器；解析记录头并匹配接收者公钥哈希（同时接受 CAPI 与 RFC SHA-1），
 * 用 RSA 私钥解包主会话密钥、解密 ErdData、验证 VData/VCRC32 并建立文件 CBC 解密流。
 * 对于密码或证书组合头，在未提供匹配私钥或私钥解包失败时可回退到提供的密码。
 */
export class StrongCertificateDecryptor extends StrongStream {
    /**
     * 校验证书模式 SES 头并初始化解密流。
     * @param privateKey 接收者 RSA 私钥：RSA 实例、私钥 PEM 或私钥 DER；仅用密码回退时可传 null。
     * @param bits 期望的 AES 密钥位数。
     * @param header 待校验并解密的 SES 记录头字节。
     * @param crc 本地头中的 CRC32，用于在无显式 IV 时构造隐式 IV。
     * @param uncompressedSize 条目未压缩大小，用于在无显式 IV 时构造隐式 IV。
     * @param options 可选密码回退选项。
     */
    public constructor(privateKey: RSA | Uint8Array | string | null, bits: StrongBits, header: Uint8Array, crc: number, uncompressedSize: number, options?: StrongCertificateDecryptOptions) {
        const checked = checkBits(bits);
        const parsed = parseStrongHeaderHeader(header, crc, uncompressedSize);
        if (parsed.bits !== checked)
            throw new Error(INVALID);
        const password = normalizePassword(options?.password);
        let key: RSA | null = null;
        let lastError: unknown = null;
        if (privateKey !== null && privateKey !== undefined && parsed.certificates) {
            try {
                key = loadPrivateKey(privateKey);
            }
            catch (error) {
                if (!(parsed.password && password !== undefined))
                    throw error;
                lastError = error;
            }
        }
        let rd: Uint8Array | null = null;
        if (key) {
            try {
                const masterKey = unwrapMasterKeyFromHeader(key, parsed);
                try {
                    rd = decryptErdWithMasterKey(masterKey, parsed);
                }
                finally {
                    masterKey.fill(0);
                }
            }
            catch (error) {
                lastError = error;
            }
        }
        if (!rd && parsed.password && password !== undefined) {
            try {
                const masterKey = passwordMasterKey(password, checked);
                try {
                    rd = decryptErdWithMasterKey(masterKey, parsed);
                }
                finally {
                    masterKey.fill(0);
                }
            }
            catch (error) {
                lastError = error;
            }
        }
        if (!rd) {
            if (lastError instanceof Error)
                throw lastError;
            if (parsed.certificates)
                throw new Error("ZIP 强加密证书条目需要提供 RSA 私钥或有效密码。");
            throw new Error("ZIP 强加密条目需要提供密码。");
        }
        const cipher = new Cbc(schedule(join(parsed.keyIv, rd), checked), parsed.iv, true);
        rd.fill(0);
        const validation = cipher.blocks(parsed.validationData);
        if (crc32(validation.subarray(0, parsed.validationSize - 4)) !== view(validation).getUint32(parsed.validationSize - 4, true))
            throw new Error(BAD_DATA);
        super(cipher, true);
    }
}
