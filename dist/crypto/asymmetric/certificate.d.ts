import { type ImportedKey } from "./pem.js";
import { RSA } from "./rsa.js";
import { ECDsa } from "./ecdsa.js";
import { DSA } from "./dsa.js";
import { ECDiffieHellman } from "./ecdh.js";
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
    /** 文本所属的名称属性。 */ attribute: DistinguishedNameAttribute) => string;
    /**
     * 属性模式下的自定义属性比较函数；提供时完全由调用方决定单个属性是否匹配。
     * @param left 左侧名称中的属性。
     * @param right 右侧名称中的候选属性。
     * @returns 两项属性匹配时为 `true`。
     */
    readonly compareAttribute?: (
    /** 待匹配的名称属性。 */ left: DistinguishedNameAttribute, 
    /** 候选名称属性。 */ right: DistinguishedNameAttribute) => boolean;
    /**
     * `compareAttribute` 的简写别名。
     * @param left 左侧名称中的属性。
     * @param right 右侧名称中的候选属性。
     * @returns 两项属性匹配时为 `true`。
     */
    readonly compare?: (
    /** 待匹配的名称属性。 */ left: DistinguishedNameAttribute, 
    /** 候选名称属性。 */ right: DistinguishedNameAttribute) => boolean;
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
candidates: readonly CertificateInfo[]) => CertInput | CertificateInfo | null | undefined;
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
/**
 * 解析 X.509 证书的 DER 或 PEM 编码，提取序列号、颁发者、主体、有效期、公钥与扩展信息。
 * 仅完成结构解析，不校验签名或信任状态；默认拒绝未知关键扩展，可通过解析选项放宽。
 * @param input 证书 DER 字节或包含 `CERTIFICATE` 块的 PEM 文本。
 * @param options 可选的解析选项。
 * @returns 解析得到的只读证书信息。
 * @throws {Error} 缺少受支持的证书、DER 结构非法或关键扩展无法处理时抛出。
 */
export declare function parseCertificate(input: CertInput, options?: CertificateParseOptions): CertificateInfo;
/**
 * 返回证书的 SubjectPublicKeyInfo 原始 DER 字节副本。
 * @param cert 证书输入（DER/PEM）或已解析的 CertificateInfo。
 * @returns SubjectPublicKeyInfo DER 字节副本。
 */
export declare function certificateSpkiDer(cert: CertificateLike): Uint8Array;
/**
 * 计算证书公钥摘要。
 * `"capi"` 格式对 subjectPublicKey BIT STRING 的完整 DER TLV 取摘要；
 * `"rfc"` 格式对 BIT STRING 内容字节（不含标签、长度及未使用位字节）取摘要。
 * @param cert 证书输入（DER/PEM）或已解析的 CertificateInfo。
 * @param options 摘要选项、`"capi"`/`"rfc"` 格式简写，或直接传入哈希算法名称；默认 RFC 格式与 SHA-1。
 * @returns 指定哈希算法输出的摘要字节。
 */
export declare function getCertificatePublicKeyHash(cert: CertificateLike, options?: CertificatePublicKeyHashOptions | "capi" | "rfc" | string): Uint8Array;
/**
 * 解码 BasicConstraints 扩展值。
 * @param input 扩展值 DER 字节或 CertificateExtension。
 * @returns 解码后的 CA 标志、路径长度约束与原始字节。
 */
export declare function decodeBasicConstraints(input: ExtensionValueInput): BasicConstraintsInfo;
/**
 * 解码 KeyUsage 扩展值，返回各用途位与原始字节。
 * @param input 扩展值 DER 字节或 CertificateExtension。
 * @returns 解码后的用途布尔标志与原始字节。
 */
export declare function decodeKeyUsage(input: ExtensionValueInput): KeyUsageInfo;
/**
 * 解码 ExtendedKeyUsage 扩展值，返回用途 OID 列表。
 * @param input 扩展值 DER 字节或 CertificateExtension。
 * @returns 扩展用途 OID 数组。
 */
export declare function decodeExtendedKeyUsage(input: ExtensionValueInput): string[];
/**
 * 解码 SubjectAltName 扩展值，按 dns、ip、uri、email 与其他类型分类返回。
 * @param input 扩展值 DER 字节或 CertificateExtension。
 * @returns 解码后的各类型名称列表与原始字节。
 */
export declare function decodeSubjectAltName(input: ExtensionValueInput): SubjectAltNameInfo;
/**
 * 解析 X.509 可分辨名称（Name DER）为属性列表。
 * @param name Name 的 DER 字节、PEM 证书文本（解析其主体名称），或已解析的 CertificateInfo（取其主体名称）。
 * @returns 按 RDN 顺序展开的属性数组。
 */
export declare function parseDistinguishedName(name: Uint8Array | string | CertificateInfo): DistinguishedNameAttribute[];
/**
 * 比较两个可分辨名称；默认按原始 DER 精确比较，也可显式选择属性比较并自定义规则。
 * 函数不会强制进行规范化或强制排序。
 * @param a 第一个名称输入。
 * @param b 第二个名称输入。
 * @param options 匹配模式与属性比较规则。
 * @returns 按所选规则匹配时返回 true。
 */
export declare function matchDistinguishedName(a: DistinguishedNameInput, b: DistinguishedNameInput, options?: DistinguishedNameMatchOptions): boolean;
/**
 * 校验单张证书的签名是否可由给定签发者公钥或证书验证。
 * 不自动查找证书链，也不检查签发者名称、CA 权限、有效期、用途或吊销状态；失败时返回 false。
 * @param cert 待验签证书输入（DER/PEM）或 CertificateInfo。
 * @param issuerKeyOrCertificate 签发者公钥实例、证书（DER/PEM）、公钥（PEM/DER）或 CertificateInfo。
 * @param options 可选的验签行为选项。
 * @returns 签名验证通过时返回 true，否则返回 false。
 */
export declare function verifyCertificateSignature(cert: CertificateLike, issuerKeyOrCertificate: CertificateSignatureKey, options?: CertificateSignatureVerifyOptions): boolean;
/**
 * 校验单张证书签名，失败时抛出带中文原因的 X.509 错误。
 * 不自动查找证书链，也不检查名称、CA 权限、有效期或信任状态。
 * @param cert 待验签证书输入（DER/PEM）或 CertificateInfo。
 * @param issuerKeyOrCertificate 签发者公钥实例、证书（DER/PEM）、公钥（PEM/DER）或 CertificateInfo。
 * @returns 验签通过时返回 true；失败时抛出 Error。
 */
export declare function verifyCertificateSignatureOrThrow(cert: CertificateLike, issuerKeyOrCertificate: CertificateSignatureKey): boolean;
/**
 * 构建从叶证书到根的候选证书路径；不验证信任、时间、域名、吊销或 CA 权限。
 * 找不到完整路径、超出深度或出现循环时返回 null；输入证书或候选证书无法解析时抛出错误。
 * @param leaf 叶证书输入（DER/PEM）或 CertificateInfo。
 * @param candidates 候选签发者证书池。
 * @param options 自定义签发者选择、最大深度与自签名处理选项。
 * @returns 叶证书到根的 CertificateInfo 数组；无法构建时返回 null。
 */
export declare function buildCertificatePath(leaf: CertificateLike, candidates: readonly CertificateLike[], options?: CertificatePathBuildOptions): CertificateInfo[] | null;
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
export declare function verifyCertificateChain(chain: readonly CertInput[], trustRoot: CertInput, options?: CertificateVerifyOptions): boolean;
/**
 * 校验单张终端实体证书是否由其直接签发者证书签发且在有效期内。
 * @param input 待校验的终端实体证书（DER 或 PEM）。
 * @param issuer 签发者证书（DER 或 PEM）。
 * @param options 时间、最大链深度与关键扩展解析等验证选项。
 * @returns 签名、名称、权限与有效期均通过时返回 true。
 * @throws {Error} 证书结构无效或任一校验失败时抛出。
 */
export declare function verifyCertificate(input: CertInput, issuer: CertInput, options?: CertificateVerifyOptions): boolean;
//# sourceMappingURL=certificate.d.ts.map