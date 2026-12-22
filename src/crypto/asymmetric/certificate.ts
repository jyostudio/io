import { DerReader, DerWriter, decodePemBlocks, extractPublicKeyFromCertificateDer, importKeyDer, importKeyPem, type ImportedKey } from "./pem.js";
import { RSA } from "./rsa.js";
import { ECDsa } from "./ecdsa.js";
import { DSA } from "./dsa.js";
import { ECDiffieHellman } from "./ecdh.js";
import { hashBytes } from "./hash.js";
/**
 * 证书输入：支持 DER 字节或 PEM 文本。
 */
export type CertInput = Uint8Array | string;
/**
 * 可组合证书接口的通用输入：原始证书输入或已解析的证书信息。
 */
export type CertificateLike = CertInput | CertificateInfo;
/**
 * 证书扩展条目；保留扩展原始 DER 内容，便于调用方自行实现策略。
 */
export interface CertificateExtension {
    /**
     * 扩展 OID（点分十进制字符串）。
     */
    readonly oid: string;
    /**
     * 扩展是否标记为 critical。
     */
    readonly critical: boolean;
    /**
     * extnValue OCTET STRING 的内容字节，即扩展值的原始 DER 编码。
     */
    readonly value: Uint8Array;
    /**
     * 完整 Extension SEQUENCE 的原始 DER TLV 字节（包含 OID、critical 与 extnValue）。
     */
    readonly raw: Uint8Array;
}
/**
 * 已解析的 X.509 证书信息；解析结果本身不代表已受信任。
 */
export interface CertificateInfo {
    /**
     * 完整的证书 DER 编码。
     */
    readonly der: Uint8Array;
    /**
     * 待签名证书主体（TBSCertificate）的原始 DER 字节。
     */
    readonly tbs: Uint8Array;
    /**
     * 证书序列号。
     */
    readonly serialNumber: bigint;
    /**
     * 签发者名称的 DER 字节。
     */
    readonly issuer: Uint8Array;
    /**
     * 证书主体名称的 DER 字节。
     */
    readonly subject: Uint8Array;
    /**
     * 证书生效时间（UTC）。
     */
    readonly notBefore: Date;
    /**
     * 证书失效时间（UTC）。
     */
    readonly notAfter: Date;
    /**
     * 外层签名使用的哈希算法名称。
     */
    readonly signatureAlgorithm: string;
    /**
     * 外层签名算法 OID。
     */
    readonly signatureOid: string;
    /**
     * 外层签名值对应的 DER BIT STRING 内容字节（不含未使用位）。
     */
    readonly signature: Uint8Array;
    /**
     * 证书中的公钥及对应的导入信息。
     */
    readonly publicKey: ImportedKey;
    /**
     * BasicConstraints 是否声明 CA 权限。
     */
    readonly isCA: boolean;
    /**
     * BasicConstraints.pathLenConstraint；未声明时为 undefined。
     */
    readonly pathLenConstraint?: number;
    /**
     * KeyUsage 中的 keyCertSign 位；未声明时为 undefined。
     */
    readonly keyCertSign?: boolean;
    /**
     * 所有被标记为 critical 的扩展 OID。
     */
    readonly criticalExtensions: readonly string[];
    /**
     * 证书中的全部扩展条目（按编码顺序排列，未知扩展同样保留）。
     */
    readonly extensions: readonly CertificateExtension[];
    /**
     * SubjectPublicKeyInfo 的完整原始 DER 编码。
     */
    readonly subjectPublicKeyInfoDer: Uint8Array;
    /**
     * SubjectPublicKeyInfo 中 subjectPublicKey BIT STRING 的完整原始 DER TLV 编码。
     */
    readonly rawPublicKeyBitStringDer: Uint8Array;
}
/**
 * X.509 证书解析选项。
 */
export interface CertificateParseOptions {
    /**
     * 是否允许未知的关键扩展；默认 false，即遇到无法识别的关键扩展时抛出错误。
     */
    readonly allowUnknownCriticalExtensions?: boolean;
}
/**
 * 显式信任链验证选项。
 */
export interface CertificateVerifyOptions {
    /**
     * 用于检查证书有效期的当前时间，默认取系统当前时间。
     */
    readonly now?: Date;
    /**
     * 允许出现在叶证书之上的最大证书数量，默认 16；0 表示不额外追加上级证书。
     */
    readonly maxDepth?: number;
    /**
     * 是否允许未知的关键扩展；默认 false，验证时仍拒绝未知关键扩展。
     */
    readonly allowUnknownCriticalExtensions?: boolean;
}
/**
 * 扩展解析辅助函数的输入：扩展值 DER 字节（也兼容完整 Extension SEQUENCE DER）或 CertificateExtension。
 */
export type ExtensionValueInput = Uint8Array | CertificateExtension;
/**
 * 解码后的 BasicConstraints 扩展。
 */
export interface BasicConstraintsInfo {
    /**
     * 是否声明为 CA。
     */
    readonly isCA: boolean;
    /**
     * 路径长度约束；未设置时为 undefined。
     */
    readonly pathLenConstraint?: number;
    /**
     * 扩展值的原始 DER 字节副本。
     */
    readonly raw: Uint8Array;
}
/**
 * 解码后的 KeyUsage 扩展。
 */
export interface KeyUsageInfo {
    /**
     * digitalSignature 位（第 0 位）。
     */
    readonly digitalSignature: boolean;
    /**
     * nonRepudiation 位（第 1 位）。
     */
    readonly nonRepudiation: boolean;
    /**
     * contentCommitment 位（第 1 位，与 nonRepudiation 同义）。
     */
    readonly contentCommitment: boolean;
    /**
     * keyEncipherment 位（第 2 位）。
     */
    readonly keyEncipherment: boolean;
    /**
     * dataEncipherment 位（第 3 位）。
     */
    readonly dataEncipherment: boolean;
    /**
     * keyAgreement 位（第 4 位）。
     */
    readonly keyAgreement: boolean;
    /**
     * keyCertSign 位（第 5 位）。
     */
    readonly keyCertSign: boolean;
    /**
     * cRLSign 位（第 6 位）。
     */
    readonly cRLSign: boolean;
    /**
     * encipherOnly 位（第 7 位）。
     */
    readonly encipherOnly: boolean;
    /**
     * decipherOnly 位（第 8 位）。
     */
    readonly decipherOnly: boolean;
    /**
     * 扩展值的原始 DER 字节副本。
     */
    readonly raw: Uint8Array;
}
/**
 * SubjectAltName 中未归入 dns/ip/uri/email 的 GeneralName 条目。
 */
export interface SubjectAltNameOther {
    /**
     * GeneralName 的上下文标签号（0 到 8 或未知标签号）。
     */
    readonly tag: number;
    /**
     * 条目类别名称；未知上下文标签为 `"unknown"`。
     */
    readonly kind: "otherName" | "x400Address" | "directoryName" | "ediPartyName" | "registeredID" | "unknown";
    /**
     * 完整 GeneralName 的原始 DER TLV 字节。
     */
    readonly bytes: Uint8Array;
    /**
     * GeneralName 标签内容的原始字节（不含标签与长度）。
     */
    readonly value: Uint8Array;
}
/**
 * 解码后的 SubjectAltName 扩展。
 */
export interface SubjectAltNameInfo {
    /**
     * dNSName 条目列表。
     */
    readonly dns: string[];
    /**
     * iPAddress 条目列表，IPv4 使用点分十进制，IPv6 使用压缩十六进制表示。
     */
    readonly ip: string[];
    /**
     * uniformResourceIdentifier 条目列表。
     */
    readonly uri: string[];
    /**
     * rfc822Name 条目列表。
     */
    readonly email: string[];
    /**
     * 其他 GeneralName 条目列表，保留原始字节。
     */
    readonly other: SubjectAltNameOther[];
    /**
     * 扩展值的原始 DER 字节副本。
     */
    readonly raw: Uint8Array;
}
/**
 * 可分辨名称中的单个属性（AttributeTypeAndValue）。
 */
export interface DistinguishedNameAttribute {
    /**
     * 属性类型 OID。
     */
    readonly oid: string;
    /**
     * 属性短名称（如 CN、O）；未知 OID 使用 OID 本身。
     */
    readonly type: string;
    /**
     * 解码后的属性值字符串。
     */
    readonly value: string;
    /**
     * 与 value 相同的字符串别名，便于调用方按字符串读取。
     */
    readonly string: string;
    /**
     * 属性值（ANY）的原始 DER TLV 字节。
     */
    readonly valueDer: Uint8Array;
    /**
     * 整个 AttributeTypeAndValue SEQUENCE 的原始 DER TLV 字节。
     */
    readonly raw: Uint8Array;
}
/**
 * 可分辨名称比较的输入类型。
 */
export type DistinguishedNameInput = Uint8Array | string | CertificateInfo | readonly DistinguishedNameAttribute[];
/**
 * 可分辨名称匹配选项。
 */
export interface DistinguishedNameMatchOptions {
    /**
     * 比较模式：`"der"` 直接比较名称原始 DER（默认），`"attributes"` 按属性列表比较。
     */
    readonly mode?: "der" | "attributes";
    /**
     * 属性模式下是否按顺序逐一比较；`"any"` 表示忽略顺序（默认），`"strict"` 表示要求顺序一致。
     */
    readonly order?: "any" | "strict";
    /**
     * `order` 的布尔写法；true 等价于 `"strict"`，false 等价于 `"any"`。
     */
    readonly ordered?: boolean;
    /**
     * 属性模式下值比较是否区分大小写，默认 true。
     */
    readonly caseSensitive?: boolean;
    /**
     * 属性模式下的自定义值规范化函数；在大小写处理之前调用。
     * @param value 当前属性的文本值。
     * @param attribute 提供属性标识符和原始编码的名称属性。
     * @returns 用于后续比较的规范化字符串。
     */
    readonly normalizeValue?: (
        /** 规范化前的文本。 */ value: string,
        /** 文本所属的名称属性。 */ attribute: DistinguishedNameAttribute
    ) => string;
    /**
     * 属性模式下的自定义属性比较函数；提供时完全由调用方决定单个属性是否匹配。
     * @param left 左侧名称中的属性。
     * @param right 右侧名称中的候选属性。
     * @returns 两项属性匹配时为 `true`。
     */
    readonly compareAttribute?: (
        /** 待匹配的名称属性。 */ left: DistinguishedNameAttribute,
        /** 候选名称属性。 */ right: DistinguishedNameAttribute
    ) => boolean;
    /**
     * `compareAttribute` 的简写别名。
     * @param left 左侧名称中的属性。
     * @param right 右侧名称中的候选属性。
     * @returns 两项属性匹配时为 `true`。
     */
    readonly compare?: (
        /** 待匹配的名称属性。 */ left: DistinguishedNameAttribute,
        /** 候选名称属性。 */ right: DistinguishedNameAttribute
    ) => boolean;
}
/**
 * 证书公钥摘要选项。
 */
export interface CertificatePublicKeyHashOptions {
    /**
     * 摘要输入格式：`"capi"` 对 subjectPublicKey BIT STRING 的完整 DER TLV 取摘要，
     * `"rfc"` 对 BIT STRING 内容字节（不含标签、长度与未使用位字节）取摘要；默认 `"rfc"`。
     */
    readonly format?: "capi" | "rfc";
    /**
     * `format` 的别名。
     */
    readonly mode?: "capi" | "rfc";
    /**
     * 可选哈希算法名称，默认 `"SHA-1"`；支持 SHA-1、SHA-256、SHA-384、SHA-512。
     */
    readonly hash?: string;
}
/**
 * 证书签名单级验签的密钥或证书输入。
 */
export type CertificateSignatureKey = RSA | ECDsa | DSA | ECDiffieHellman | CertInput | CertificateInfo;
/**
 * 单级验签行为选项。
 */
export interface CertificateSignatureVerifyOptions {
    /**
     * 验签失败或输入无法解析时是否抛出错误而不是返回 false；默认 false。
     */
    readonly throwOnFailure?: boolean;
}
/**
 * 自定义签发者选择函数。
 * @param cert 需要寻找直接签发者的证书。
 * @param candidates 可供选择的候选签发者证书列表。
 * @returns 选定的签发者证书，未选中时返回 `null` 或 `undefined`。
 */
export type CertificateIssuerFinder = (
    /** 当前待查找签发者的证书。 */
    cert: CertificateInfo,
    /** 可供选择的签发者证书。 */
    candidates: readonly CertificateInfo[]
) => CertInput | CertificateInfo | null | undefined;
/**
 * 路径构建选项。
 */
export interface CertificatePathBuildOptions {
    /**
     * 自定义签发者选择函数；省略时按 issuer/subject 原始 DER 精确相等且签名有效选择首个候选。
     */
    readonly findIssuer?: CertificateIssuerFinder;
    /**
     * 除叶证书外最多允许的签发链接数，默认 16；必须是非负安全整数。
     */
    readonly maxDepth?: number;
    /**
     * 是否允许以自签名证书（issuer 与 subject 原始 DER 相等且自签名有效）作为路径根，默认 true。
     */
    readonly allowSelfSigned?: boolean;
}
const algorithms = new Map<string, [
    "rsa" | "ec" | "dsa",
    string
]>([
    ["1.2.840.113549.1.1.11", ["rsa", "SHA-256"]],
    ["1.2.840.113549.1.1.12", ["rsa", "SHA-384"]],
    ["1.2.840.113549.1.1.13", ["rsa", "SHA-512"]],
    ["1.2.840.10045.4.3.2", ["ec", "SHA-256"]],
    ["1.2.840.10045.4.3.3", ["ec", "SHA-384"]],
    ["1.2.840.10045.4.3.4", ["ec", "SHA-512"]],
    ["2.16.840.1.101.3.4.3.2", ["dsa", "SHA-256"]]
]);
/**
 * 名称属性 OID 到常用短名称的映射。
 */
const DN_TYPES: Readonly<Record<string, string>> = {
    /** 通用名称在证书名称中的属性标识。 */
    "2.5.4.3": "CN",
    /** 姓氏在证书名称中的属性标识。 */
    "2.5.4.4": "SN",
    /** 序列号在证书名称中的属性标识。 */
    "2.5.4.5": "serialNumber",
    /** 国家或地区在证书名称中的属性标识。 */
    "2.5.4.6": "C",
    /** 所在地在证书名称中的属性标识。 */
    "2.5.4.7": "L",
    /** 省或州在证书名称中的属性标识。 */
    "2.5.4.8": "ST",
    /** 街道地址在证书名称中的属性标识。 */
    "2.5.4.9": "street",
    /** 组织名称在证书名称中的属性标识。 */
    "2.5.4.10": "O",
    /** 组织单位在证书名称中的属性标识。 */
    "2.5.4.11": "OU",
    /** 职称在证书名称中的属性标识。 */
    "2.5.4.12": "title",
    /** 描述在证书名称中的属性标识。 */
    "2.5.4.13": "description",
    /** 业务类别在证书名称中的属性标识。 */
    "2.5.4.15": "businessCategory",
    /** 邮政编码在证书名称中的属性标识。 */
    "2.5.4.17": "postalCode",
    /** 姓名在证书名称中的属性标识。 */
    "2.5.4.41": "name",
    /** 名字在证书名称中的属性标识。 */
    "2.5.4.42": "givenName",
    /** 姓名首字母在证书名称中的属性标识。 */
    "2.5.4.43": "initials",
    /** 代际限定词在证书名称中的属性标识。 */
    "2.5.4.44": "generationQualifier",
    /** X.500 唯一标识符在证书名称中的属性标识。 */
    "2.5.4.45": "x500UniqueIdentifier",
    /** 可分辨名称限定词在证书名称中的属性标识。 */
    "2.5.4.46": "dnQualifier",
    /** 化名在证书名称中的属性标识。 */
    "2.5.4.65": "pseudonym",
    /** 电子邮件地址在证书名称中的属性标识。 */
    "1.2.840.113549.1.9.1": "emailAddress",
    /** 域名组成部分在证书名称中的属性标识。 */
    "0.9.2342.19200300.100.1.25": "DC",
    /** 用户标识符在证书名称中的属性标识。 */
    "0.9.2342.19200300.100.1.1": "UID"
};
/**
 * 断言条件成立；不成立时抛出带中文前缀的 X.509 错误。
 * @param condition 需要验证的条件。
 * @param message 失败时附加的中文原因。
 * @returns 不返回值；正常返回表示条件成立。
 */
function check(condition: unknown, message: string): asserts condition {
    if (!condition)
        throw new Error(`X.509 证书错误：${message}`);
}
/**
 * 比较两个字节数组是否完全相同。
 * @param a 第一个字节数组。
 * @param b 第二个字节数组。
 * @returns 长度和全部字节都相同时返回 true。
 */
function same(a: Uint8Array, b: Uint8Array): boolean {
    return a.length === b.length && a.every(
        /**
         * 对照相同下标的字节。
         * @param v 左侧字节。
         * @param i 字节下标。
         * @returns 两个字节相同时为真。
         */
        (v, i) => v === b[i]
    );
}
/**
 * 读取 DER 的 UTCTime 或 GeneralizedTime 并转换为 UTC 日期。
 * @param reader 当前 DER 读取器。
 * @returns 解析得到的 UTC 日期。
 */
function readTime(reader: DerReader): Date {
    const { tag, value } = reader.readElement();
    const text = String.fromCharCode(...value.subarray(0, 15));
    check(value.length === (tag === 23 ? 13 : 15) && (tag === 23 || tag === 24) && /^\d+Z$/.test(text), "时间编码无效");
    const full = tag === 23 ? (Number(text.slice(0, 2)) >= 50 ? "19" : "20") + text : text;
    const fields = full.match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z$/)!;
    const [, year, month, day, hour, minute, second] = fields.map(Number);
    const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    check(date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day &&
        date.getUTCHours() === hour && date.getUTCMinutes() === minute && date.getUTCSeconds() === second, "日期越界");
    return date;
}
/**
 * 读取可选的 DER BOOLEAN 默认值；缺省视为 false。
 * @param reader 当前 DER 读取器。
 * @returns 存在且为 DER TRUE 时返回 true，否则返回 false。
 */
function optionalTrue(reader: DerReader): boolean {
    if (reader.peekTag() !== 1)
        return false;
    const { value } = reader.readElement();
    check(value.length === 1 && value[0] === 255, "无效的默认布尔值");
    return true;
}
/**
 * 读取一个 SEQUENCE 并返回其完整 TLV 字节。
 * @param reader 当前 DER 读取器。
 * @param parent 包含该元素的父级内容字节。
 * @returns 该 SEQUENCE 的完整 DER TLV 副本。
 */
function sequenceBytes(reader: DerReader, parent: Uint8Array): Uint8Array {
    const element = reader.readElement();
    check(element.tag === 48, "缺少 SEQUENCE");
    return parent.slice(element.start, element.end);
}
/**
 * 判断对象是否为已解析的 CertificateInfo 结构。
 * @param value 待判断的值。
 * @returns 具有证书主体、公钥与序列号字段时返回 true。
 */
function isCertificateInfo(value: unknown): value is CertificateInfo {
    return value !== null && typeof value === "object" && !(value instanceof Uint8Array) &&
        (value as CertificateInfo).subject instanceof Uint8Array &&
        (value as CertificateInfo).publicKey !== undefined &&
        typeof (value as CertificateInfo).serialNumber === "bigint";
}
/**
 * 将证书输入或已解析证书统一为 CertificateInfo。
 * @param value 证书输入（DER/PEM）或 CertificateInfo。
 * @returns 解析后的 CertificateInfo。
 */
function resolveCertificate(value: CertificateLike): CertificateInfo {
    if (typeof value === "string" || value instanceof Uint8Array)
        return parseCertificate(value);
    check(isCertificateInfo(value), "证书对象无效");
    return value;
}
/**
 * 从扩展值输入中提取原始 DER 字节副本。
 * @param input 扩展值 DER 字节或 CertificateExtension。
 * @param label 调用方用于错误提示的扩展名称。
 * @returns 扩展值 DER 字节的副本。
 */
function extensionValueBytes(input: ExtensionValueInput, label: string): Uint8Array {
    if (input instanceof Uint8Array) {
        try {
            const top = new DerReader(input);
            const sequence = top.readElement();
            top.expectEnd();
            if (sequence.tag === 0x30) {
                const wrapper = new DerReader(sequence.value);
                if (wrapper.peekTag() === 0x06) {
                    wrapper.readObjectIdentifier();
                    if (wrapper.peekTag() === 0x01)
                        optionalTrue(wrapper);
                    if (wrapper.peekTag() === 0x04) {
                        const value = wrapper.readOctetString();
                        wrapper.expectEnd();
                        return value;
                    }
                }
            }
        }
        catch {
            // 不是完整 Extension 结构时按扩展值字节处理。
        }
        return new Uint8Array(input);
    }
    if (input !== null && typeof input === "object" && (input as CertificateExtension).value instanceof Uint8Array)
        return new Uint8Array((input as CertificateExtension).value);
    throw new TypeError(`X.509 证书错误：${label} 需要扩展值 DER 字节或 CertificateExtension。`);
}
/**
 * 从 SubjectPublicKeyInfo DER 中提取 subjectPublicKey BIT STRING 的完整 DER TLV。
 * @param spkiDer SubjectPublicKeyInfo 的完整 DER 字节。
 * @returns subjectPublicKey BIT STRING 的完整 DER TLV 副本。
 */
function extractPublicKeyBitStringDer(spkiDer: Uint8Array): Uint8Array {
    const top = new DerReader(spkiDer);
    const sequence = top.readElement();
    check(sequence.tag === 48, "公钥信息格式无效");
    top.expectEnd();
    const content = sequence.value;
    const reader = new DerReader(content);
    check(reader.readElement().tag === 48, "公钥算法标识无效");
    const bitString = reader.readElement();
    check(bitString.tag === 3, "公钥缺少 BIT STRING");
    reader.expectEnd();
    return content.slice(bitString.start, bitString.end);
}
/**
 * 将 IA5String 的字节按 ASCII 解码为字符串。
 * @param bytes 待解码的字节。
 * @param label 错误提示中的字段名称。
 * @returns ASCII 字符串。
 */
function decodeAscii(bytes: Uint8Array, label: string): string {
    let result = "";
    for (const byte of bytes) {
        check(byte <= 0x7f, `${label}包含非 ASCII 字节`);
        result += String.fromCharCode(byte);
    }
    return result;
}
/**
 * 将名称属性值按 ASN.1 字符串类型解码为字符串。
 * @param tag 属性值 DER 标签。
 * @param value 属性值内容字节。
 * @returns 解码后的字符串。
 */
function decodeDirectoryString(tag: number, value: Uint8Array): string {
    if (tag === 0x0c) {
        try {
            return new TextDecoder("utf-8", {
                /** 遇到无效编码时抛错，不替换为占位字符。 */
                fatal: true
            }).decode(value);
        }
        catch {
            throw new Error("X.509 证书错误：名称字符串不是有效的 UTF-8 编码");
        }
    }
    if (tag === 0x12 || tag === 0x13 || tag === 0x16 || tag === 0x1a)
        return decodeAscii(value, "名称属性值");
    if (tag === 0x14 || tag === 0x1b) {
        let result = "";
        for (const byte of value)
            result += String.fromCharCode(byte);
        return result;
    }
    if (tag === 0x1e) {
        check(value.length % 2 === 0, "BMPString 长度无效");
        let result = "";
        for (let i = 0; i < value.length; i += 2)
            result += String.fromCharCode((value[i] << 8) | value[i + 1]);
        return result;
    }
    if (tag === 0x1c) {
        check(value.length % 4 === 0, "UniversalString 长度无效");
        let result = "";
        for (let i = 0; i < value.length; i += 4) {
            const codePoint = ((value[i] << 24) | (value[i + 1] << 16) | (value[i + 2] << 8) | value[i + 3]) >>> 0;
            check(codePoint <= 0x10ffff && (codePoint < 0xd800 || codePoint > 0xdfff), "UniversalString 码点无效");
            result += String.fromCodePoint(codePoint);
        }
        return result;
    }
    check(false, `不支持的名称属性字符串标签 0x${tag.toString(16)}`);
}
/**
 * 解析 X.509 证书的 DER 或 PEM 编码，提取序列号、颁发者、主体、有效期、公钥与扩展信息。
 * 仅完成结构解析，不校验签名或信任状态；默认拒绝未知关键扩展，可通过解析选项放宽。
 * @param input 证书 DER 字节或包含 `CERTIFICATE` 块的 PEM 文本。
 * @param options 可选的解析选项。
 * @returns 解析得到的只读证书信息。
 * @throws {Error} 缺少受支持的证书、DER 结构非法或关键扩展无法处理时抛出。
 */
export function parseCertificate(input: CertInput, options: CertificateParseOptions = {}): CertificateInfo {
    if (options === null || typeof options !== "object")
        throw new TypeError("X.509 证书错误：解析选项必须是对象。");
    const allowUnknownCritical = options.allowUnknownCriticalExtensions ?? false;
    if (typeof allowUnknownCritical !== "boolean")
        throw new TypeError("X.509 证书错误：allowUnknownCriticalExtensions 必须是布尔值。");
    const block = typeof input === "string" ? decodePemBlocks(input).find(
        /**
         * 识别证书块。
         * @param b 待检查的 PEM 块。
         * @returns 标签属于支持的证书类型时为真。
         */
        b => ["CERTIFICATE", "X509 CERTIFICATE", "TRUSTED CERTIFICATE"].includes(b.label)
    ) : undefined;
    const bytes = typeof input === "string" ? block?.der : input;
    check(bytes instanceof Uint8Array, "缺少证书");
    const file = new DerReader(bytes);
    const outer = file.readElement();
    check(outer.tag === 48, "证书格式无效");
    if (block?.label !== "TRUSTED CERTIFICATE")
        file.expectEnd();
    const publicKey = extractPublicKeyFromCertificateDer(bytes);
    const der = new Uint8Array(bytes.subarray(0, outer.end));
    const cert = new DerReader(outer.value);
    const tbs = sequenceBytes(cert, outer.value);
    const outerAlg = cert.readSequence();
    const signatureOid = outerAlg.readObjectIdentifier();
    const algorithm = algorithms.get(signatureOid);
    check(algorithm, "不支持的证书签名算法");
    if (algorithm[0] === "rsa" && outerAlg.hasMore())
        outerAlg.readNull();
    outerAlg.expectEnd();
    const bits = cert.readBitString();
    check(!bits.unusedBits && bits.bytes.length, "签名格式无效");
    cert.expectEnd();
    const body = new DerReader(tbs).readElement().value;
    const r = new DerReader(body);
    let version = 0n;
    if (r.peekTag() === 0xa0) {
        const v = new DerReader(r.readContext(0, true).value);
        version = v.readInteger();
        check(version === 1n || version === 2n, "证书版本无效");
        v.expectEnd();
    }
    const serialNumber = r.readInteger();
    check(serialNumber > 0n, "序列号无效");
    const innerAlg = sequenceBytes(r, body);
    check(same(innerAlg, outer.value.subarray(tbs.length, tbs.length + innerAlg.length)), "内外签名算法不一致");
    const issuer = sequenceBytes(r, body);
    const validity = r.readSequence();
    const notBefore = readTime(validity), notAfter = readTime(validity);
    validity.expectEnd();
    check(notBefore <= notAfter, "有效期无效");
    const subject = sequenceBytes(r, body);
    const subjectPublicKeyInfoDer = sequenceBytes(r, body);
    const rawPublicKeyBitStringDer = extractPublicKeyBitStringDer(subjectPublicKeyInfoDer);
    let isCA = false, pathLenConstraint: number | undefined, keyCertSign: boolean | undefined;
    const criticalExtensions: string[] = [];
    const extensionsList: CertificateExtension[] = [];
    if (r.hasMore()) {
        check(version === 2n, "仅 v3 支持扩展");
        const wrapper = new DerReader(r.readContext(3, true).value);
        const sequenceElement = wrapper.readElement();
        check(sequenceElement.tag === 48, "扩展列表必须为 SEQUENCE");
        wrapper.expectEnd();
        const extensionBytes = sequenceElement.value;
        const extensions = new DerReader(extensionBytes);
        const seen = new Set<string>();
        while (extensions.hasMore()) {
            const extElement = extensions.readElement();
            check(extElement.tag === 48, "扩展格式无效");
            const raw = extensionBytes.slice(extElement.start, extElement.end);
            const ext = new DerReader(extElement.value);
            const oid = ext.readObjectIdentifier();
            check(!seen.has(oid), "重复扩展");
            seen.add(oid);
            const critical = optionalTrue(ext);
            if (critical)
                criticalExtensions.push(oid);
            const value = ext.readOctetString();
            ext.expectEnd();
            extensionsList.push({
                /** 扩展 OID（点分十进制字符串）。 */
                oid,
                /** 扩展是否标记为 critical。 */
                critical,
                /** extnValue OCTET STRING 的内容字节，即扩展值的原始 DER 编码。 */
                value,
                /** 完整 Extension SEQUENCE 的原始 DER TLV 字节（包含 OID、critical 与 extnValue）。 */
                raw
            });
            if (oid === "2.5.29.19") {
                const decoded = decodeBasicConstraints(value);
                isCA = decoded.isCA;
                pathLenConstraint = decoded.pathLenConstraint;
            }
            else if (oid === "2.5.29.15") {
                keyCertSign = decodeKeyUsage(value).keyCertSign;
            }
            else {
                check(!critical || allowUnknownCritical, `无法处理关键扩展 ${oid}`);
            }
        }
    }
    r.expectEnd();
    check(!keyCertSign || isCA, "非 CA 证书不能签发证书");
    return {
        /** 完整的证书 DER 编码。 */
        der,
        /** 待签名证书主体（TBSCertificate）的原始 DER 字节。 */
        tbs,
        /** 签发者名称的 DER 字节。 */
        issuer,
        /** 证书主体名称的 DER 字节。 */
        subject,
        /** 证书序列号。 */
        serialNumber,
        /** 证书生效时间（UTC）。 */
        notBefore,
        /** 证书失效时间（UTC）。 */
        notAfter,
        /** 证书中的公钥及对应的导入信息。 */
        publicKey,
        /** 外层签名算法 OID。 */
        signatureOid,
        /** 外层签名使用的哈希算法名称。 */
        signatureAlgorithm: algorithm[1],
        /** 外层签名值对应的 DER BIT STRING 内容字节（不含未使用位）。 */
        signature: bits.bytes,
        /** BasicConstraints 是否声明 CA 权限。 */
        isCA,
        /** KeyUsage 中的 keyCertSign 位；未声明时为 undefined。 */
        keyCertSign,
        /** BasicConstraints.pathLenConstraint；未声明时为 undefined。 */
        pathLenConstraint,
        /** 所有被标记为 critical 的扩展 OID。 */
        criticalExtensions,
        /** 证书中的全部扩展条目（按编码顺序排列，未知扩展同样保留）。 */
        extensions: extensionsList,
        /** SubjectPublicKeyInfo 的完整原始 DER 编码。 */
        subjectPublicKeyInfoDer,
        /** SubjectPublicKeyInfo 中 subjectPublicKey BIT STRING 的完整原始 DER TLV 编码。 */
        rawPublicKeyBitStringDer
    };
}
/**
 * 返回证书的 SubjectPublicKeyInfo 原始 DER 字节副本。
 * @param cert 证书输入（DER/PEM）或已解析的 CertificateInfo。
 * @returns SubjectPublicKeyInfo DER 字节副本。
 */
export function certificateSpkiDer(cert: CertificateLike): Uint8Array {
    return new Uint8Array(resolveCertificate(cert).subjectPublicKeyInfoDer);
}
/**
 * 规范化公钥摘要选项。
 * @param options 摘要选项、格式简写或哈希名称简写。
 * @returns 规范化后的格式与哈希算法名称。
 */
function normalizePublicKeyHashOptions(options?: CertificatePublicKeyHashOptions | "capi" | "rfc" | string): {
    /**
     * 摘要输入格式。
     */
    readonly format: "capi" | "rfc";
    /**
     * 哈希算法名称。
     */
    readonly hash: string;
} {
    if (options === undefined)
        return {
            /** 摘要输入格式。 */
            format: "rfc",
            /** 哈希算法名称。 */
            hash: "SHA-1"
        };
    if (typeof options === "string") {
        const lower = options.toLowerCase();
        if (lower === "capi" || lower === "rfc")
            return {
                /** 摘要输入格式。 */
                format: lower,
                /** 哈希算法名称。 */
                hash: "SHA-1"
            };
        return {
            /** 摘要输入格式。 */
            format: "rfc",
            /** 哈希算法名称。 */
            hash: options
        };
    }
    if (options === null || typeof options !== "object")
        throw new TypeError("X.509 证书错误：公钥摘要选项必须是对象或字符串。");
    if (options.format !== undefined && options.mode !== undefined && options.format !== options.mode)
        throw new RangeError("X.509 证书错误：format 与 mode 不能冲突。");
    const format = options.format ?? options.mode ?? "rfc";
    if (format !== "capi" && format !== "rfc")
        throw new RangeError("X.509 证书错误：公钥摘要格式仅支持 \"capi\" 或 \"rfc\"。");
    const hash = options.hash ?? "SHA-1";
    if (typeof hash !== "string")
        throw new TypeError("X.509 证书错误：公钥摘要 hash 必须是字符串。");
    return {
        /** 摘要输入格式。 */
        format,
        /** 哈希算法名称。 */
        hash
    };
}
/**
 * 计算证书公钥摘要。
 * `"capi"` 格式对 subjectPublicKey BIT STRING 的完整 DER TLV 取摘要；
 * `"rfc"` 格式对 BIT STRING 内容字节（不含标签、长度及未使用位字节）取摘要。
 * @param cert 证书输入（DER/PEM）或已解析的 CertificateInfo。
 * @param options 摘要选项、`"capi"`/`"rfc"` 格式简写，或直接传入哈希算法名称；默认 RFC 格式与 SHA-1。
 * @returns 指定哈希算法输出的摘要字节。
 */
export function getCertificatePublicKeyHash(cert: CertificateLike, options?: CertificatePublicKeyHashOptions | "capi" | "rfc" | string): Uint8Array {
    const info = resolveCertificate(cert);
    const normalized = normalizePublicKeyHashOptions(options);
    let input: Uint8Array;
    if (normalized.format === "capi") {
        input = new Uint8Array(info.rawPublicKeyBitStringDer);
    }
    else {
        const reader = new DerReader(info.rawPublicKeyBitStringDer);
        const bits = reader.readBitString();
        reader.expectEnd();
        input = bits.bytes;
    }
    return hashBytes(normalized.hash, input);
}
/**
 * 解码 BasicConstraints 扩展值。
 * @param input 扩展值 DER 字节或 CertificateExtension。
 * @returns 解码后的 CA 标志、路径长度约束与原始字节。
 */
export function decodeBasicConstraints(input: ExtensionValueInput): BasicConstraintsInfo {
    const raw = extensionValueBytes(input, "BasicConstraints");
    const top = new DerReader(raw);
    const sequence = top.readElement();
    check(sequence.tag === 48, "BasicConstraints 必须为 SEQUENCE");
    top.expectEnd();
    const constraints = new DerReader(sequence.value);
    let isCA = false;
    let pathLenConstraint: number | undefined;
    if (constraints.peekTag() === 1)
        isCA = optionalTrue(constraints);
    if (constraints.hasMore()) {
        const pathLen = constraints.readInteger();
        check(isCA && pathLen <= BigInt(Number.MAX_SAFE_INTEGER), "无效的 CA 深度");
        pathLenConstraint = Number(pathLen);
    }
    constraints.expectEnd();
    return {
        /** 是否声明为 CA。 */
        isCA,
        /** 路径长度约束；未设置时为 undefined。 */
        pathLenConstraint,
        /** 扩展值的原始 DER 字节副本。 */
        raw: new Uint8Array(raw)
    };
}
/**
 * 解码 KeyUsage 扩展值，返回各用途位与原始字节。
 * @param input 扩展值 DER 字节或 CertificateExtension。
 * @returns 解码后的用途布尔标志与原始字节。
 */
export function decodeKeyUsage(input: ExtensionValueInput): KeyUsageInfo {
    const raw = extensionValueBytes(input, "KeyUsage");
    const reader = new DerReader(raw);
    const usage = reader.readBitString();
    reader.expectEnd();
    const totalBits = usage.bytes.length * 8 - usage.unusedBits;
    check(usage.bytes.length > 0 && totalBits <= 9, "密钥用途无效");
    /**
     * 按从高位到低位的顺序读取密钥用途标记。
     * @param bit 从零开始的用途位编号。
     * @returns 该位在有效范围内且已置位时为真。
     */
    const flag = (bit: number): boolean => bit < totalBits && ((usage.bytes[bit >> 3] >> (7 - (bit & 7))) & 1) === 1;
    const nonRepudiation = flag(1);
    return {
        /** digitalSignature 位（第 0 位）。 */
        digitalSignature: flag(0),
        /** nonRepudiation 位（第 1 位）。 */
        nonRepudiation,
        /** contentCommitment 位（第 1 位，与 nonRepudiation 同义）。 */
        contentCommitment: nonRepudiation,
        /** keyEncipherment 位（第 2 位）。 */
        keyEncipherment: flag(2),
        /** dataEncipherment 位（第 3 位）。 */
        dataEncipherment: flag(3),
        /** keyAgreement 位（第 4 位）。 */
        keyAgreement: flag(4),
        /** keyCertSign 位（第 5 位）。 */
        keyCertSign: flag(5),
        /** cRLSign 位（第 6 位）。 */
        cRLSign: flag(6),
        /** encipherOnly 位（第 7 位）。 */
        encipherOnly: flag(7),
        /** decipherOnly 位（第 8 位）。 */
        decipherOnly: flag(8),
        /** 扩展值的原始 DER 字节副本。 */
        raw: new Uint8Array(raw)
    };
}
/**
 * 解码 ExtendedKeyUsage 扩展值，返回用途 OID 列表。
 * @param input 扩展值 DER 字节或 CertificateExtension。
 * @returns 扩展用途 OID 数组。
 */
export function decodeExtendedKeyUsage(input: ExtensionValueInput): string[] {
    const raw = extensionValueBytes(input, "ExtendedKeyUsage");
    const top = new DerReader(raw);
    const sequence = top.readSequence();
    top.expectEnd();
    const oids: string[] = [];
    while (sequence.hasMore())
        oids.push(sequence.readObjectIdentifier());
    check(oids.length > 0, "ExtendedKeyUsage 不能为空");
    return oids;
}
/**
 * 将 IPv6 的十六进制分组格式化为 RFC 5952 风格的压缩字符串。
 * @param bytes 16 字节 IPv6 地址。
 * @returns 压缩后的 IPv6 字符串。
 */
function formatIpv6(bytes: Uint8Array): string {
    const groups: number[] = [];
    for (let i = 0; i < 16; i += 2)
        groups.push((bytes[i] << 8) | bytes[i + 1]);
    let bestStart = -1, bestLength = 0;
    for (let i = 0; i < 8;) {
        if (groups[i] !== 0) {
            i++;
            continue;
        }
        let j = i;
        while (j < 8 && groups[j] === 0)
            j++;
        if (j - i > bestLength) {
            bestStart = i;
            bestLength = j - i;
        }
        i = j;
    }
    const hex = groups.map(
        /**
         * 格式化 IPv6 分组。
         * @param group 一组 16 位地址。
         * @returns 省略前导零的十六进制文本。
         */
        group => group.toString(16)
    );
    if (bestLength < 2)
        return hex.join(":");
    const left = hex.slice(0, bestStart).join(":");
    const right = hex.slice(bestStart + bestLength).join(":");
    return `${left}::${right}`;
}
/**
 * 解码 SubjectAltName 扩展值，按 dns、ip、uri、email 与其他类型分类返回。
 * @param input 扩展值 DER 字节或 CertificateExtension。
 * @returns 解码后的各类型名称列表与原始字节。
 */
export function decodeSubjectAltName(input: ExtensionValueInput): SubjectAltNameInfo {
    const raw = extensionValueBytes(input, "SubjectAltName");
    const top = new DerReader(raw);
    const sequenceElement = top.readElement();
    check(sequenceElement.tag === 48, "SubjectAltName 必须为 SEQUENCE");
    top.expectEnd();
    const sequenceBytesValue = sequenceElement.value;
    const sequence = new DerReader(sequenceBytesValue);
    const dns: string[] = [];
    const ip: string[] = [];
    const uri: string[] = [];
    const email: string[] = [];
    const other: SubjectAltNameOther[] = [];
    while (sequence.hasMore()) {
        const element = sequence.readElement();
        const tag = element.tag & 0x1f;
        const rawBytes = sequenceBytesValue.slice(element.start, element.end);
        check((element.tag & 0xc0) === 0x80, "SubjectAltName 条目不是上下文特定标签");
        const constructed = (element.tag & 0x20) !== 0;
        if (tag === 1 || tag === 2 || tag === 6) {
            check(!constructed, "SubjectAltName 字符串条目必须为原始形式");
            const text = decodeAscii(element.value, tag === 1 ? "rfc822Name" : tag === 2 ? "dNSName" : "URI");
            if (tag === 1)
                email.push(text);
            else if (tag === 2)
                dns.push(text);
            else
                uri.push(text);
            continue;
        }
        if (tag === 7) {
            check(!constructed, "SubjectAltName iPAddress 必须为原始形式");
            if (element.value.length === 4)
                ip.push(Array.from(element.value).join("."));
            else if (element.value.length === 16)
                ip.push(formatIpv6(element.value));
            else
                throw new Error("X.509 证书错误：SubjectAltName iPAddress 长度必须为 4 或 16 字节");
            continue;
        }
        if (tag === 8) {
            check(!constructed, "SubjectAltName registeredID 必须为原始形式");
            const oidTlv = rawBytes.slice();
            oidTlv[0] = 0x06;
            const oidReader = new DerReader(oidTlv);
            oidReader.readObjectIdentifier();
            oidReader.expectEnd();
            other.push({
                /** GeneralName 的上下文标签号（0 到 8 或未知标签号）。 */
                tag,
                /** 条目类别名称；未知上下文标签为 `"unknown"`。 */
                kind: "registeredID",
                /** 完整 GeneralName 的原始 DER TLV 字节。 */
                bytes: rawBytes,
                /** GeneralName 标签内容的原始字节（不含标签与长度）。 */
                value: new Uint8Array(element.value)
            });
            continue;
        }
        const kind = tag === 0 ? "otherName" : tag === 3 ? "x400Address" : tag === 4 ? "directoryName" : tag === 5 ? "ediPartyName" : "unknown";
        other.push({
            /** GeneralName 的上下文标签号（0 到 8 或未知标签号）。 */
            tag,
            /** 条目类别名称；未知上下文标签为 `"unknown"`。 */
            kind,
            /** 完整 GeneralName 的原始 DER TLV 字节。 */
            bytes: rawBytes,
            /** GeneralName 标签内容的原始字节（不含标签与长度）。 */
            value: new Uint8Array(element.value)
        });
    }
    return {
        /** dNSName 条目列表。 */
        dns,
        /** iPAddress 条目列表，IPv4 使用点分十进制，IPv6 使用压缩十六进制表示。 */
        ip,
        /** uniformResourceIdentifier 条目列表。 */
        uri,
        /** rfc822Name 条目列表。 */
        email,
        /** 其他 GeneralName 条目列表，保留原始字节。 */
        other,
        /** 扩展值的原始 DER 字节副本。 */
        raw: new Uint8Array(raw)
    };
}
/**
 * 解析 X.509 可分辨名称（Name DER）为属性列表。
 * @param name Name 的 DER 字节、PEM 证书文本（解析其主体名称），或已解析的 CertificateInfo（取其主体名称）。
 * @returns 按 RDN 顺序展开的属性数组。
 */
export function parseDistinguishedName(name: Uint8Array | string | CertificateInfo): DistinguishedNameAttribute[] {
    let bytes: Uint8Array;
    if (typeof name === "string")
        bytes = parseCertificate(name).subject;
    else if (name instanceof Uint8Array)
        bytes = name;
    else if (isCertificateInfo(name))
        bytes = name.subject;
    else
        throw new TypeError("X.509 证书错误：parseDistinguishedName 需要名称 DER、PEM 证书文本或 CertificateInfo。");
    const top = new DerReader(bytes);
    const sequenceElement = top.readElement();
    check(sequenceElement.tag === 48, "可分辨名称必须为 SEQUENCE");
    top.expectEnd();
    const content = sequenceElement.value;
    const reader = new DerReader(content);
    const attributes: DistinguishedNameAttribute[] = [];
    while (reader.hasMore()) {
        const setElement = reader.readElement();
        check(setElement.tag === 0x31, "RDN 必须为 SET");
        const set = new DerReader(setElement.value);
        check(set.hasMore(), "RDN 不能为空");
        while (set.hasMore()) {
            const attributeElement = set.readElement();
            check(attributeElement.tag === 48, "名称属性必须为 SEQUENCE");
            const attribute = new DerReader(attributeElement.value);
            const oidElement = attribute.readElement();
            check(oidElement.tag === 6, "名称属性类型必须为 OBJECT IDENTIFIER");
            const oid = new DerReader(attributeElement.value).readObjectIdentifier();
            const valueElement = attribute.readElement();
            attribute.expectEnd();
            const value = decodeDirectoryString(valueElement.tag, valueElement.value);
            const raw = setElement.value.slice(attributeElement.start, attributeElement.end);
            const valueDer = attributeElement.value.slice(valueElement.start, valueElement.end);
            attributes.push({
                /** 属性类型 OID。 */
                oid,
                /** 属性短名称（如 CN、O）；未知 OID 使用 OID 本身。 */
                type: DN_TYPES[oid] ?? oid,
                /** 解码后的属性值字符串。 */
                value,
                /** 与 value 相同的字符串别名，便于调用方按字符串读取。 */
                string: value,
                /** 属性值（ANY）的原始 DER TLV 字节。 */
                valueDer,
                /** 整个 AttributeTypeAndValue SEQUENCE 的原始 DER TLV 字节。 */
                raw
            });
        }
    }
    return attributes;
}
/**
 * 将属性列表重新编码为名称 DER，用于原始 DER 比较。
 * @param attributes 待编码的属性列表，每项需包含原始属性 TLV。
 * @returns DER 编码的 Name。
 */
function encodeDistinguishedName(attributes: readonly DistinguishedNameAttribute[]): Uint8Array {
    const rdns = attributes.map(
        /**
         * 将单个属性封装成相对可分辨名称。
         * @param attribute 带原始编码的名称属性。
         * @returns 包含该属性的 DER 集合。
         */
        attribute => {
            check(attribute.raw instanceof Uint8Array, "名称属性缺少原始 DER");
            return new DerWriter().writeElement(0x31, attribute.raw).toBytes();
        }
    );
    return new DerWriter().writeSequence(...rdns).toBytes();
}
/**
 * 将名称类输入转换为名称 DER。
 * @param input 名称 DER、PEM 证书文本、CertificateInfo 或属性列表。
 * @returns 名称的 DER 编码。
 */
function distinguishedNameDer(input: DistinguishedNameInput): Uint8Array {
    if (Array.isArray(input))
        return encodeDistinguishedName(input);
    if (typeof input === "string")
        return parseCertificate(input).subject;
    if (input instanceof Uint8Array)
        return input;
    check(isCertificateInfo(input), "可分辨名称输入无效");
    return input.subject;
}
/**
 * 将名称类输入转换为属性列表。
 * @param input 名称 DER、PEM 证书文本、CertificateInfo 或属性列表。
 * @returns 属性列表。
 */
function distinguishedNameAttributes(input: DistinguishedNameInput): readonly DistinguishedNameAttribute[] {
    if (Array.isArray(input))
        return input as readonly DistinguishedNameAttribute[];
    return parseDistinguishedName(input as Uint8Array | string | CertificateInfo);
}
/**
 * 比较两个可分辨名称；默认按原始 DER 精确比较，也可显式选择属性比较并自定义规则。
 * 函数不会强制进行规范化或强制排序。
 * @param a 第一个名称输入。
 * @param b 第二个名称输入。
 * @param options 匹配模式与属性比较规则。
 * @returns 按所选规则匹配时返回 true。
 */
export function matchDistinguishedName(a: DistinguishedNameInput, b: DistinguishedNameInput, options: DistinguishedNameMatchOptions = {}): boolean {
    if (options === null || typeof options !== "object")
        throw new TypeError("X.509 证书错误：名称匹配选项必须是对象。");
    const mode = options.mode ?? "der";
    if (mode !== "der" && mode !== "attributes")
        throw new RangeError("X.509 证书错误：名称匹配 mode 仅支持 \"der\" 或 \"attributes\"。");
    if (mode === "der") {
        if (options.order !== undefined && options.order !== "any" && options.order !== "strict")
            throw new RangeError("X.509 证书错误：名称匹配 order 仅支持 \"any\" 或 \"strict\"。");
        return same(distinguishedNameDer(a), distinguishedNameDer(b));
    }
    if (options.order !== undefined && options.order !== "any" && options.order !== "strict")
        throw new RangeError("X.509 证书错误：名称匹配 order 仅支持 \"any\" 或 \"strict\"。");
    if (options.ordered !== undefined && typeof options.ordered !== "boolean")
        throw new TypeError("X.509 证书错误：名称匹配 ordered 必须是布尔值。");
    if (options.order !== undefined && options.ordered !== undefined &&
        ((options.order === "strict") !== options.ordered))
        throw new RangeError("X.509 证书错误：order 与 ordered 不能冲突。");
    const strict = options.order !== undefined ? options.order === "strict" : options.ordered ?? false;
    const caseSensitive = options.caseSensitive ?? true;
    if (typeof caseSensitive !== "boolean")
        throw new TypeError("X.509 证书错误：名称匹配 caseSensitive 必须是布尔值。");
    if (options.normalizeValue !== undefined && typeof options.normalizeValue !== "function")
        throw new TypeError("X.509 证书错误：名称匹配 normalizeValue 必须是函数。");
    const compareAttribute = options.compareAttribute ?? options.compare;
    if (compareAttribute !== undefined && typeof compareAttribute !== "function")
        throw new TypeError("X.509 证书错误：名称匹配 compareAttribute 必须是函数。");
    if (options.compareAttribute !== undefined && options.compare !== undefined && options.compareAttribute !== options.compare)
        throw new RangeError("X.509 证书错误：compareAttribute 与 compare 不能同时提供不同函数。");
    const left = distinguishedNameAttributes(a);
    const right = distinguishedNameAttributes(b);
    if (left.length !== right.length)
        return false;
    /**
     * 优先调用自定义比较器，否则比较标识符和规范化后的值。
     * @param first 左侧名称的属性。
     * @param second 右侧名称的属性。
     * @returns 两个属性按当前匹配规则相等时为真。
     */
    const equalAttribute = (first: DistinguishedNameAttribute, second: DistinguishedNameAttribute): boolean => {
        if (compareAttribute)
            return compareAttribute(first, second);
        if (first.oid !== second.oid)
            return false;
        let leftValue = options.normalizeValue ? options.normalizeValue(first.value, first) : first.value;
        let rightValue = options.normalizeValue ? options.normalizeValue(second.value, second) : second.value;
        if (typeof leftValue !== "string" || typeof rightValue !== "string")
            throw new TypeError("X.509 证书错误：normalizeValue 必须返回字符串。");
        if (!caseSensitive) {
            leftValue = leftValue.toLowerCase();
            rightValue = rightValue.toLowerCase();
        }
        return leftValue === rightValue;
    };
    if (strict) {
        for (let i = 0; i < left.length; i++) {
            if (!equalAttribute(left[i], right[i]))
                return false;
        }
        return true;
    }
    const used = new Array<boolean>(right.length).fill(false);
    for (const first of left) {
        let matched = false;
        for (let i = 0; i < right.length; i++) {
            if (!used[i] && equalAttribute(first, right[i])) {
                used[i] = true;
                matched = true;
                break;
            }
        }
        if (!matched)
            return false;
    }
    return true;
}
/**
 * 将导入的公钥结果转换为可用于验签的密钥实例。
 * @param imported 导入得到的密钥结果。
 * @returns 密钥实例，或不可用原因。
 */
function verificationKeyFromImported(imported: ImportedKey): {
    /**
     * 可用于验签的 RSA、ECDSA 或 DSA 实例。
     */
    readonly key?: RSA | ECDsa | DSA;
    /**
     * 无法使用时的中文原因。
     */
    readonly reason?: string;
} {
    if (imported.key instanceof RSA || imported.key instanceof ECDsa || imported.key instanceof DSA)
        return {
            /** 可用于验签的 RSA、ECDSA 或 DSA 实例。 */
            key: imported.key
        };
    return {
        /** 无法使用时的中文原因。 */
        reason: "不支持的签发者公钥类型，仅支持 RSA、ECDSA 与 DSA"
    };
}
/**
 * 将验签输入解析为 RSA、ECDSA 或 DSA 公钥实例。
 * @param input 密钥实例、证书输入（DER/PEM）、公钥 PEM/DER 或 CertificateInfo。
 * @returns 密钥实例，或不可用原因。
 */
function resolveVerificationKey(input: CertificateSignatureKey): {
    /**
     * 可用于验签的 RSA、ECDSA 或 DSA 实例。
     */
    readonly key?: RSA | ECDsa | DSA;
    /**
     * 无法使用时的中文原因。
     */
    readonly reason?: string;
} {
    if (input instanceof RSA || input instanceof ECDsa || input instanceof DSA)
        return {
            /** 可用于验签的 RSA、ECDSA 或 DSA 实例。 */
            key: input
        };
    if (input instanceof ECDiffieHellman)
        return {
            /** 无法使用时的中文原因。 */
            reason: "不支持的签发者公钥类型，仅支持 RSA、ECDSA 与 DSA"
        };
    if (typeof input === "string") {
        const blocks = decodePemBlocks(input);
        if (blocks.some(
            /**
             * 判断是否应从证书提取公钥。
             * @param block 待检查的 PEM 块。
             * @returns 块标签标识证书时为真。
             */
            block => ["CERTIFICATE", "X509 CERTIFICATE", "TRUSTED CERTIFICATE"].includes(block.label)
        ))
            return verificationKeyFromImported(parseCertificate(input).publicKey);
        if (blocks.length > 0)
            return verificationKeyFromImported(importKeyPem(input));
        return {
            /** 无法使用时的中文原因。 */
            reason: "签发者 PEM 中缺少证书或密钥块"
        };
    }
    if (input instanceof Uint8Array) {
        try {
            return verificationKeyFromImported(parseCertificate(input).publicKey);
        }
        catch {
            try {
                return verificationKeyFromImported(importKeyDer(input));
            }
            catch {
                throw new Error("X.509 证书错误：签发者输入既不是有效证书，也不是受支持的公钥");
            }
        }
    }
    if (isCertificateInfo(input))
        return verificationKeyFromImported(input.publicKey);
    return {
        /** 无法使用时的中文原因。 */
        reason: "不支持的签发者密钥输入类型"
    };
}
/**
 * 单级验签的详细结果。
 */
interface SignatureCheckResult {
    /**
     * 签名是否有效。
     */
    readonly valid: boolean;
    /**
     * 失败时的中文原因。
     */
    readonly reason?: string;
}
/**
 * 校验单张证书的签名值与签发者公钥是否匹配，不检查名称、CA 权限、有效期或信任链。
 * @param cert 待验签的证书输入或 CertificateInfo。
 * @param issuerKeyOrCertificate 签发者公钥实例、证书（DER/PEM）或公钥（PEM/DER）。
 * @returns 详细验签结果。
 */
function checkCertificateSignature(cert: CertificateLike, issuerKeyOrCertificate: CertificateSignatureKey): SignatureCheckResult {
    const info = resolveCertificate(cert);
    const resolvedKey = resolveVerificationKey(issuerKeyOrCertificate);
    if (!resolvedKey.key)
        return {
            /** 签名是否有效。 */
            valid: false,
            /** 失败时的中文原因。 */
            reason: resolvedKey.reason ?? "无法解析签发者公钥"
        };
    const algorithm = algorithms.get(info.signatureOid);
    if (!algorithm)
        return {
            /** 签名是否有效。 */
            valid: false,
            /** 失败时的中文原因。 */
            reason: `不支持的证书签名算法 ${info.signatureOid}`
        };
    const [type, hash] = algorithm;
    const key = resolvedKey.key;
    try {
        let valid = false;
        if (type === "rsa") {
            if (!(key instanceof RSA))
                return {
                    /** 签名是否有效。 */
                    valid: false,
                    /** 失败时的中文原因。 */
                    reason: "签发者公钥类型与 RSA 签名算法不匹配"
                };
            valid = key.verify(info.tbs, info.signature, {
                /** 本次操作使用的填充方案。 */
                padding: "pkcs1",
                /** 计算消息摘要使用的哈希算法。 */
                hash
            });
        }
        else if (type === "ec") {
            if (!(key instanceof ECDsa))
                return {
                    /** 签名是否有效。 */
                    valid: false,
                    /** 失败时的中文原因。 */
                    reason: "签发者公钥类型与 ECDSA 签名算法不匹配"
                };
            valid = key.verifyDer(info.tbs, info.signature, hash);
        }
        else {
            if (!(key instanceof DSA))
                return {
                    /** 签名是否有效。 */
                    valid: false,
                    /** 失败时的中文原因。 */
                    reason: "签发者公钥类型与 DSA 签名算法不匹配"
                };
            valid = key.verifyDer(info.tbs, info.signature, hash);
        }
        return valid ? {
            /** 签名是否有效。 */
            valid: true
        } : {
            /** 签名是否有效。 */
            valid: false,
            /** 失败时的中文原因。 */
            reason: "签名验证失败"
        };
    }
    catch {
        return {
            /** 签名是否有效。 */
            valid: false,
            /** 失败时的中文原因。 */
            reason: "签名验证失败"
        };
    }
}
/**
 * 校验单张证书的签名是否可由给定签发者公钥或证书验证。
 * 不自动查找证书链，也不检查签发者名称、CA 权限、有效期、用途或吊销状态；失败时返回 false。
 * @param cert 待验签证书输入（DER/PEM）或 CertificateInfo。
 * @param issuerKeyOrCertificate 签发者公钥实例、证书（DER/PEM）、公钥（PEM/DER）或 CertificateInfo。
 * @param options 可选的验签行为选项。
 * @returns 签名验证通过时返回 true，否则返回 false。
 */
export function verifyCertificateSignature(cert: CertificateLike, issuerKeyOrCertificate: CertificateSignatureKey, options: CertificateSignatureVerifyOptions = {}): boolean {
    if (options === null || typeof options !== "object")
        throw new TypeError("X.509 证书错误：验签选项必须是对象。");
    if (options.throwOnFailure !== undefined && typeof options.throwOnFailure !== "boolean")
        throw new TypeError("X.509 证书错误：throwOnFailure 必须是布尔值。");
    try {
        const result = checkCertificateSignature(cert, issuerKeyOrCertificate);
        if (!result.valid && options.throwOnFailure)
            check(false, result.reason ?? "签名验证失败");
        return result.valid;
    }
    catch (error) {
        if (options.throwOnFailure)
            throw error;
        return false;
    }
}
/**
 * 校验单张证书签名，失败时抛出带中文原因的 X.509 错误。
 * 不自动查找证书链，也不检查名称、CA 权限、有效期或信任状态。
 * @param cert 待验签证书输入（DER/PEM）或 CertificateInfo。
 * @param issuerKeyOrCertificate 签发者公钥实例、证书（DER/PEM）、公钥（PEM/DER）或 CertificateInfo。
 * @returns 验签通过时返回 true；失败时抛出 Error。
 */
export function verifyCertificateSignatureOrThrow(cert: CertificateLike, issuerKeyOrCertificate: CertificateSignatureKey): boolean {
    const result = checkCertificateSignature(cert, issuerKeyOrCertificate);
    check(result.valid, result.reason ?? "签名验证失败");
    return true;
}
/**
 * 校验单级证书签名及签发者权限。
 * @param cert 待校验的下级证书。
 * @param issuer 签发者证书。
 */
function verifyLink(cert: CertificateInfo, issuer: CertificateInfo): void {
    check(same(cert.issuer, issuer.subject), "签发者名称不匹配");
    check(issuer.isCA && issuer.keyCertSign !== false, "签发者缺少 CA 权限");
    check(verifyCertificateSignature(cert, issuer.publicKey.key), "签名验证失败");
}
/**
 * 构建从叶证书到根的候选证书路径；不验证信任、时间、域名、吊销或 CA 权限。
 * 找不到完整路径、超出深度或出现循环时返回 null；输入证书或候选证书无法解析时抛出错误。
 * @param leaf 叶证书输入（DER/PEM）或 CertificateInfo。
 * @param candidates 候选签发者证书池。
 * @param options 自定义签发者选择、最大深度与自签名处理选项。
 * @returns 叶证书到根的 CertificateInfo 数组；无法构建时返回 null。
 */
export function buildCertificatePath(leaf: CertificateLike, candidates: readonly CertificateLike[], options: CertificatePathBuildOptions = {}): CertificateInfo[] | null {
    if (options === null || typeof options !== "object")
        throw new TypeError("X.509 证书错误：路径构建选项必须是对象。");
    if (!Array.isArray(candidates))
        throw new TypeError("X.509 证书错误：candidates 必须是证书数组。");
    const maxDepth = options.maxDepth ?? 16;
    if (!Number.isSafeInteger(maxDepth) || maxDepth < 0)
        throw new RangeError("X.509 证书错误：maxDepth 必须是非负安全整数。");
    const allowSelfSigned = options.allowSelfSigned ?? true;
    if (typeof allowSelfSigned !== "boolean")
        throw new TypeError("X.509 证书错误：allowSelfSigned 必须是布尔值。");
    if (options.findIssuer !== undefined && typeof options.findIssuer !== "function")
        throw new TypeError("X.509 证书错误：findIssuer 必须是函数。");
    const pool = candidates.map(
        /**
         * 统一签发者输入。
         * @param candidate 候选签发者证书。
         * @returns 解析后的证书信息。
         */
        candidate => resolveCertificate(candidate)
    );
    const path: CertificateInfo[] = [resolveCertificate(leaf)];
    while (true) {
        const current = path[path.length - 1];
        if (same(current.issuer, current.subject) && verifyCertificateSignature(current, current.publicKey.key)) {
            if (allowSelfSigned)
                return path;
        }
        if (path.length - 1 >= maxDepth)
            return null;
        const selected: CertInput | CertificateInfo | null | undefined = options.findIssuer
            ? options.findIssuer(current, pool.slice())
            : pool.find(
                /**
                 * 筛选直接签发者。
                 * @param candidate 候选签发者。
                 * @returns 主体名称匹配且签名校验通过时为真。
                 */
                candidate => same(candidate.subject, current.issuer) && verifyCertificateSignature(current, candidate)
            );
        if (selected === null || selected === undefined)
            return null;
        const issuer = resolveCertificate(selected);
        if (!same(current.issuer, issuer.subject))
            return null;
        if (!verifyCertificateSignature(current, issuer))
            return null;
        if (path.some(
            /**
             * 检查证书路径是否成环。
             * @param item 路径中已有的证书。
             * @returns 该证书与签发者的 DER 相同时为真。
             */
            item => same(item.der, issuer.der)
        ))
            return null;
        path.push(issuer);
    }
}
/**
 * 验证由叶证书到显式信任根的证书链。
 * 验证有效期、名称匹配、CA 权限、路径长度约束、签名和信任根一致性；
 * 默认拒绝未知关键扩展，可通过选项放宽解析。
 * @param chain 从叶证书到中间 CA 的证书列表；也可省略重复的信任根。
 * @param trustRoot 调用方显式提供的信任根证书。
 * @param options 时间、最大链深度与关键扩展解析等验证选项，默认当前时间与深度 16。
 * @returns 证书链全部校验通过时返回 true。
 * @throws {Error} 证书无法解析、过期、链过长、循环、权限不足或签名无效时抛出。
 */
export function verifyCertificateChain(chain: readonly CertInput[], trustRoot: CertInput, options: CertificateVerifyOptions = {}): boolean {
    const now = options.now ?? new Date(), max = options.maxDepth ?? 16;
    check(Number.isFinite(now.getTime()) && Number.isSafeInteger(max) && max >= 0, "验证参数无效");
    check(chain.length > 0 && chain.length <= max + 1, "证书链长度无效");
    const parseOptions: CertificateParseOptions = {
        /** 是否允许未知的关键扩展；默认 false，即遇到无法识别的关键扩展时抛出错误。 */
        allowUnknownCriticalExtensions: options.allowUnknownCriticalExtensions ?? false
    };
    const path = chain.map(
        /**
         * 按统一的关键扩展策略解析证书。
         * @param item 链中的证书输入。
         * @returns 已解析的证书信息。
         */
        item => parseCertificate(item, parseOptions)
    ), root = parseCertificate(trustRoot, parseOptions);
    if (!same(path[path.length - 1].der, root.der))
        path.push(root);
    check(path.length - 1 <= max, "超过最大深度");
    let caBelow = 0;
    for (let i = 0; i < path.length; i++) {
        const c = path[i];
        check(now >= c.notBefore && now <= c.notAfter, "证书不在有效期内");
        check(!path.slice(0, i).some(
            /**
             * 检查链中是否出现重复证书。
             * @param x 当前证书之前的链成员。
             * @returns 两份证书的 DER 相同时为真。
             */
            x => same(x.der, c.der)
        ), "证书链循环");
        if (i > 0 && c.pathLenConstraint !== undefined)
            check(caBelow <= c.pathLenConstraint, "超过 CA 路径长度");
        if (i > 0 && !same(c.issuer, c.subject))
            caBelow++;
        verifyLink(c, path[i + 1] ?? root);
    }
    return true;
}
/**
 * 校验单张终端实体证书是否由其直接签发者证书签发且在有效期内。
 * @param input 待校验的终端实体证书（DER 或 PEM）。
 * @param issuer 签发者证书（DER 或 PEM）。
 * @param options 时间、最大链深度与关键扩展解析等验证选项。
 * @returns 签名、名称、权限与有效期均通过时返回 true。
 * @throws {Error} 证书结构无效或任一校验失败时抛出。
 */
export function verifyCertificate(input: CertInput, issuer: CertInput, options?: CertificateVerifyOptions): boolean {
    return verifyCertificateChain([input], issuer, options);
}
