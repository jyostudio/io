import { DSA } from "./dsa.js";
import { type ECJwk } from "./ec.js";
import { ECDiffieHellman } from "./ecdh.js";
import { ECDsa } from "./ecdsa.js";
import { RSA, type RSAJwk } from "./rsa.js";
/** 密钥算法类别。 */
export type KeyAlgorithm = "rsa" | "dsa" | "ec";
/** 可导出的非对称密钥实例。 */
export type AsymmetricKey = RSA | DSA | ECDsa | ECDiffieHellman;
/** 可导入为 ECDSA 或 ECDH 的 EC 密钥实例。 */
export type EcKeyInstance = ECDsa | ECDiffieHellman;
/** 加密口令：字符串按 UTF-8 编码，Uint8Array 按原始字节使用。 */
export type Passphrase = string | Uint8Array;
/** PBES2 / 传统 PEM 加密支持的对称算法。 */
export type Pbes2Cipher = "aes-128-cbc" | "aes-192-cbc" | "aes-256-cbc" | "des-ede3-cbc" | "rc2-cbc";
/** 传统 OpenSSL PEM 加密算法。 */
export type LegacyPemCipher = Pbes2Cipher;
/** 传统 OpenSSL PEM 的 EVP_BytesToKey 摘要算法。 */
export type LegacyPemDigest = "md5" | "sha1";
/** `encryptLegacyPem` 的选项。 */
export interface LegacyPemEncryptOptions {
    /** 对称算法，默认 `"aes-256-cbc"`。 */
    cipher?: LegacyPemCipher;
    /** EVP_BytesToKey 摘要，默认 `"md5"`（与 OpenSSL / Node 传统 PEM 兼容）；`"sha1"` 为兼容扩展。 */
    digest?: LegacyPemDigest;
    /** 显式 IV（AES 为 16 字节，DES-EDE3 为 8 字节）；默认随机生成。仅建议用于测试向量。 */
    iv?: Uint8Array;
}
/** `decryptLegacyPem` 的选项。 */
export interface LegacyPemDecryptOptions {
    /** 指定 EVP_BytesToKey 摘要；默认 `"auto"` 依次尝试 MD5 与 SHA1。 */
    digest?: LegacyPemDigest | "auto";
}
/** PKCS#5 v1.5 PBES1 与 PKCS#12 PBE 算法名称（OpenSSL `-v1` 常见算法）。 */
export type Pbes1Algorithm = "pbeWithMD2AndDES-CBC" | "pbeWithMD2AndRC2-CBC" | "pbeWithMD5AndDES-CBC" | "pbeWithSHA1AndDES-CBC" | "pbeWithMD5AndRC2-CBC" | "pbeWithSHA1AndRC2-CBC" | "pbeWithSHAAnd3-KeyTripleDES-CBC" | "pbeWithSHAAnd2-KeyTripleDES-CBC" | "pbeWithSHAAnd128BitRC2-CBC" | "pbeWithSHAAnd40BitRC2-CBC" | "pbeWithSHAAnd128BitRC4" | "pbeWithSHAAnd40BitRC4";
/** `encryptPbes1Der` / `encryptPbes1Pem` 的选项。 */
export interface Pbes1EncryptOptions {
    /** 默认 `"pbeWithSHAAnd3-KeyTripleDES-CBC"`。 */
    algorithm?: Pbes1Algorithm;
    /** PBKDF1 / PKCS#12 KDF 迭代次数，默认 2048。 */
    iterations?: number;
    /** 盐，默认随机 8 字节；显式指定时要求 8..65535 字节。 */
    salt?: Uint8Array;
}
/**
 * scrypt 密钥派生函数的成本与并行度参数。
 */
export interface ScryptKdfOptions {
    /** 成本参数 N（2 的幂），默认 16384。 */
    cost?: number;
    /** `cost` 的别名（RFC 7914 记法）。 */
    N?: number;
    /** 块大小参数 r，默认 8。 */
    blockSize?: number;
    /** `blockSize` 的别名（RFC 7914 记法）。 */
    r?: number;
    /** 并行化参数 p，默认 1。 */
    parallelization?: number;
    /** `parallelization` 的别名（RFC 7914 记法）。 */
    p?: number;
}
/** `scrypt` KDF 直接调用参数。 */
export interface ScryptDeriveOptions {
    /**
     * 成本参数 N（必须是大于 1 的 2 的幂），默认 16384。
     */
    cost?: number;
    /** `cost` 的别名。 */
    N?: number;
    /**
     * 块大小参数 r，默认 8。
     */
    blockSize?: number;
    /** `blockSize` 的别名。 */
    r?: number;
    /**
     * 并行化参数 p，默认 1。
     */
    parallelization?: number;
    /** `parallelization` 的别名。 */
    p?: number;
    /** 派生密钥字节数，默认 32。 */
    keyLength?: number;
    /** `keyLength` 的别名。 */
    dkLen?: number;
}
/** PKCS#8 Attribute（未知 OID 可原样保留并重新编码）。 */
export interface Pkcs8Attribute {
    /** Attribute type OID（点分十进制）。 */
    readonly oid: string;
    /** AttributeValue 列表，每项为完整 DER 元素（标签 + 长度 + 内容）。 */
    readonly values: readonly Uint8Array[];
}
/**
 * 从 PKCS#8 PrivateKeyInfo / OneAsymmetricKey 读取到的元数据。
 */
export interface Pkcs8Metadata {
    /**
     * PKCS#8 结构版本：0 为双素数/基础形式，1 支持公钥及多素数扩展。
     */
    readonly version: 0 | 1;
    /**
     * `[0]` 属性集中保留的 PKCS#8 属性列表。
     */
    readonly attributes: readonly Pkcs8Attribute[];
    /** OneAsymmetricKey version 1 的可选 publicKey [1] 比特串内容（不含 unused-bits 字节）。 */
    readonly publicKey?: Uint8Array;
}
/** `exportPrivateKey*` 的 PKCS#8 编码选项（`version` 省略时：有 attributes/publicKey 则默认 1，否则 0）。 */
export interface Pkcs8EncodeOptions {
    /**
     * 可选版本号；省略时若提供属性或公钥则使用 1，否则使用 0。
     */
    readonly version?: 0 | 1;
    /**
     * 可选附加的 PKCS#8 属性列表。
     */
    readonly attributes?: readonly Pkcs8Attribute[];
    /**
     * version 1 可选嵌入的原始公钥比特串内容（不含未使用位计数字节）。
     */
    readonly publicKey?: Uint8Array;
}
/** 私钥 DER/PEM 结构格式。 */
export type PrivateKeyFormat = "pkcs1" | "pkcs8" | "sec1" | "dsa";
/** 公钥 DER/PEM 结构格式。 */
export type PublicKeyFormat = "pkcs1" | "spki";
/** 通用密钥结构格式。 */
export type KeyFormat = PrivateKeyFormat | PublicKeyFormat;
/** `importKeyDer` / `importKeyPem` 可指定的格式；默认 `"auto"` 自动识别。 */
export type ImportKeyFormat = "auto" | KeyFormat | "encrypted-pkcs8";
/** EC 私钥导入后构造的实例类型；默认 `"ecdsa"`。 */
export type EcKeyKind = "ecdsa" | "ecdh";
/** `decodePem` / `decodePemBlocks` 的结果。`headers` 仅由 `decodePemBlocks` 对带 RFC 1421 头部的块提供。 */
export interface PemBlock {
    /** PEM 首尾标签中的类型文本，例如 `"PRIVATE KEY"`。 */
    readonly label: string;
    /** Base64 解码后的字节；传统加密 PEM 中为密文字节。 */
    readonly der: Uint8Array;
    /** 可选的 PEM 头部（如 `Proc-Type`、`DEK-Info`），名称保留原大小写。 */
    readonly headers?: Readonly<Record<string, string>>;
}
/** PBES2 RC2-CBC 专用参数（仅 `cipher: "rc2-cbc"` 使用）。 */
export interface Pbes2Rc2Options {
    /** RC2 密钥字节长度（1..128）；省略且指定 effectiveKeyBits 时取 ceil(bits / 8)（上限 128），都省略时默认 16。 */
    keyLength?: number;
    /** RC2 有效密钥位数，支持 32、40、64、128 或 256..1024；省略且指定 keyLength 时默认 keyLength*8，都省略时默认 128。 */
    effectiveKeyBits?: number;
}
/** PBES2 加密参数（口令另行提供）。 */
export interface Pbes2EncryptOptions {
    /** 对称加密算法，默认 `"aes-256-cbc"`；支持 AES-128/192/256-CBC、DES-EDE3-CBC 与 RC2-CBC。 */
    cipher?: Pbes2Cipher;
    /** KDF 类型，默认 `"pbkdf2"`；`"scrypt"` 使用 RFC 7914 scrypt。 */
    kdf?: "pbkdf2" | "scrypt";
    /** PBKDF2 迭代次数（kdf="pbkdf2"），默认 100000；必须是 1..2147483647 的整数。 */
    iterations?: number;
    /** scrypt 参数（kdf="scrypt"）。 */
    scrypt?: ScryptKdfOptions;
    /** KDF 盐；默认随机 16 字节。显式指定时要求 8..65535 字节，仅建议用于确定性测试向量。 */
    salt?: Uint8Array;
    /** 对称算法 IV；默认随机（AES 16 字节、DES-EDE3 8 字节），显式指定时长度必须匹配算法。 */
    iv?: Uint8Array;
    /** RC2-CBC 专用密钥长度 / 有效位数配置（仅 cipher="rc2-cbc"）。 */
    rc2?: Pbes2Rc2Options;
    /** `rc2.keyLength` 的顶层别名。 */
    rc2KeyLength?: number;
    /** `rc2.effectiveKeyBits` 的顶层别名。 */
    rc2EffectiveKeyBits?: number;
}
/** `exportPrivateKeyDer` / `exportPrivateKeyPem` 的选项。 */
export interface ExportPrivateKeyOptions extends Pbes2EncryptOptions {
    /**
     * 提供（即不为 `undefined`）时启用 PKCS#8 加密；空字符串 / 空 Uint8Array 也是合法口令。
     * PKCS#8 使用 PBES2 加密；传统格式（pkcs1/sec1/dsa）需同时设置 `legacyPem` 才启用传统 PEM 加密。
     */
    passphrase?: Passphrase;
    /** PKCS#8 version / attributes / publicKey 编码选项（仅 `format = "pkcs8"`）。 */
    pkcs8?: Pkcs8EncodeOptions;
    /**
     * 启用传统 OpenSSL `Proc-Type` / `DEK-Info` 加密（仅适用于 pkcs1 / sec1 / dsa 的 PEM 导出）。
     * 传 `true` 使用默认参数，或传对象指定 cipher / digest / iv。
     */
    legacyPem?: boolean | LegacyPemEncryptOptions;
}
/** `exportPublicKeyDer` / `exportPublicKeyPem` 的选项。 */
export interface ExportPublicKeyOptions {
    /** 公钥格式，默认 `"spki"`；`"pkcs1"` 仅适用于 RSA。 */
    format?: PublicKeyFormat;
}
/** `importKeyDer` / `importKeyPem` 的选项。 */
export interface ImportKeyOptions {
    /** 加密 PKCS#8（PBES2 / PBES1 / PKCS#12 PBE）或传统加密 PEM 的口令；未加密密钥会忽略该字段。 */
    passphrase?: Passphrase;
    /** 预期结构格式；默认 `"auto"`。PEM 多块时仅选择匹配格式的密钥块，单块时须与标签一致。 */
    format?: ImportKeyFormat;
    /** EC 密钥构造为 `ECDsa`（默认）还是 `ECDiffieHellman`。 */
    ecKeyType?: EcKeyKind;
    /** 用于缺少曲线参数的 SEC1 `EC PRIVATE KEY`（如 `"P-256"`），或用于校验内嵌曲线参数是否一致。 */
    curve?: string;
    /** 传统 OpenSSL 加密 PEM 的 EVP_BytesToKey 摘要；省略时依次尝试 MD5、SHA1。 */
    legacyDigest?: LegacyPemDigest;
}
/** `importKeyDer` / `importKeyPem` 解析出的 RSA 密钥结果。 */
export interface ImportedRsaKey {
    /**
     * 密钥算法类别，固定为 `"rsa"`。
     */
    readonly type: "rsa";
    /**
     * 导入得到的 RSA 算法实例。
     */
    readonly key: RSA;
    /**
     * 源密钥结构格式：PKCS#1、PKCS#8 或 SPKI。
     */
    readonly format: "pkcs1" | "pkcs8" | "spki";
    /**
     * 输入是否为受口令保护的加密私钥。
     */
    readonly encrypted: boolean;
    /**
     * 源结构为 PKCS#8 时保留的版本、属性与可选公钥元数据。
     */
    readonly pkcs8?: Pkcs8Metadata;
}
/** `importKeyDer` / `importKeyPem` 解析出的 DSA 密钥结果。 */
export interface ImportedDsaKey {
    /**
     * 密钥算法类别，固定为 `"dsa"`。
     */
    readonly type: "dsa";
    /**
     * 导入得到的 DSA 算法实例。
     */
    readonly key: DSA;
    /**
     * 源密钥结构格式：DSA 传统结构、PKCS#8 或 SPKI。
     */
    readonly format: "dsa" | "pkcs8" | "spki";
    /**
     * 输入是否为受口令保护的加密私钥。
     */
    readonly encrypted: boolean;
    /**
     * 源结构为 PKCS#8 时保留的版本、属性与可选公钥元数据。
     */
    readonly pkcs8?: Pkcs8Metadata;
}
/** `importKeyDer` / `importKeyPem` 解析出的 EC 密钥结果。 */
export interface ImportedEcKey {
    /**
     * 密钥算法类别，固定为 `"ec"`。
     */
    readonly type: "ec";
    /**
     * 按导入选项构造的 ECDSA 或 ECDH 实例。
     */
    readonly key: EcKeyInstance;
    /**
     * 源密钥结构格式：SEC1、PKCS#8 或 SPKI。
     */
    readonly format: "sec1" | "pkcs8" | "spki";
    /**
     * 输入是否为受口令保护的加密私钥。
     */
    readonly encrypted: boolean;
    /**
     * 实际构造的 EC 实例类型：签名用途或密钥协商用途。
     */
    readonly ecKeyType: EcKeyKind;
    /**
     * 导入密钥所在的 NIST 曲线规范名称。
     */
    readonly curve: string;
    /**
     * 源结构为 PKCS#8 时保留的版本、属性与可选公钥元数据。
     */
    readonly pkcs8?: Pkcs8Metadata;
}
/** `importKeyDer` / `importKeyPem` 的返回值（可按 `type` 字段收窄）。 */
export type ImportedKey = ImportedRsaKey | ImportedDsaKey | ImportedEcKey;
/** DSA 公钥 JWK（`p` / `q` / `g` / `y` 为 Base64URLUInt）。 */
export interface DsaPublicKeyJwk {
    /**
     * JWK 密钥类型，DSA 密钥对应 `"DSA"`。
     */
    readonly kty: "DSA";
    /**
     * Base64URLUInt 编码的 DSA 模数 p。
     */
    readonly p: string;
    /**
     * Base64URLUInt 编码的子群素数 q。
     */
    readonly q: string;
    /**
     * Base64URLUInt 编码的生成元 g。
     */
    readonly g: string;
    /**
     * Base64URLUInt 编码的公钥值 y。
     */
    readonly y: string;
    /**
     * 可选的预期算法标识。
     */
    readonly alg?: string;
    /**
     * 可选的密钥允许用途列表。
     */
    readonly key_ops?: readonly string[];
    /**
     * 可选的 JWK 扩展性标记。
     */
    readonly ext?: boolean;
}
/** DSA 私钥 JWK（额外包含 `x`）。 */
export interface DsaPrivateKeyJwk extends DsaPublicKeyJwk {
    /**
     * Base64URLUInt 编码的 DSA 私钥标量 x。
     */
    readonly x: string;
}
/**
 * DSA 公钥或私钥 JWK 的联合类型。
 */
export type DsaJwk = DsaPublicKeyJwk | DsaPrivateKeyJwk;
/** DSA JWK 输入；忽略 alg / key_ops / ext 等附加字段。 */
export interface DsaJwkInput {
    /**
     * 可选的 JWK 密钥类型字段，提供时必须为 `"DSA"`。
     */
    readonly kty?: string;
    /**
     * 待解析的 Base64URLUInt 模数字段 p。
     */
    readonly p?: unknown;
    /**
     * 待解析的 Base64URLUInt 子群素数字段 q。
     */
    readonly q?: unknown;
    /**
     * 待解析的 Base64URLUInt 生成元字段 g。
     */
    readonly g?: unknown;
    /**
     * 待解析的 Base64URLUInt 公钥值字段 y。
     */
    readonly y?: unknown;
    /**
     * 待解析的 Base64URLUInt 私钥标量字段 x。
     */
    readonly x?: unknown;
    /**
     * 允许携带的其他 JWK 字段，导入时忽略。
     * @param key JWK 扩展字段的名称。
     * @returns 该扩展字段的原始值，类型由调用方判断。
     */
    readonly [key: string]: unknown;
}
/** RSA / DSA / EC 通用 JWK 联合类型。 */
export type AsymmetricJwk = RSAJwk | DsaJwk | ECJwk;
/**
 * `importKeyJwk` 导入 RSA JWK 后的结果。
 */
export interface ImportedJwkRsaKey {
    /**
     * 密钥算法类别，固定为 `"rsa"`。
     */
    readonly type: "rsa";
    /**
     * 导入得到的 RSA 算法实例。
     */
    readonly key: RSA;
    /**
     * 输入 JWK 是否包含私钥参数。
     */
    readonly isPrivate: boolean;
}
/**
 * `importKeyJwk` 导入 DSA JWK 后的结果。
 */
export interface ImportedJwkDsaKey {
    /**
     * 密钥算法类别，固定为 `"dsa"`。
     */
    readonly type: "dsa";
    /**
     * 导入得到的 DSA 算法实例。
     */
    readonly key: DSA;
    /**
     * 输入 JWK 是否包含私钥标量 `x`。
     */
    readonly isPrivate: boolean;
}
/**
 * `importKeyJwk` 导入 EC JWK 后的结果。
 */
export interface ImportedJwkEcKey {
    /**
     * 密钥算法类别，固定为 `"ec"`。
     */
    readonly type: "ec";
    /**
     * 按选项构造的 ECDSA 或 ECDH 实例。
     */
    readonly key: EcKeyInstance;
    /**
     * 输入 JWK 是否包含私钥标量 `d`。
     */
    readonly isPrivate: boolean;
    /**
     * 实际构造的 EC 实例用途类型。
     */
    readonly ecKeyType: EcKeyKind;
}
/** `importKeyJwk` 的返回值（按 `type` 收窄）。 */
export type ImportedJwkKey = ImportedJwkRsaKey | ImportedJwkDsaKey | ImportedJwkEcKey;
/** `DerReader.readBitString()` 的结果。 */
export interface DerBitString {
    /** 去掉首字节 unused-bits 计数后的实际比特串字节。 */
    readonly bytes: Uint8Array;
    /** 末尾未使用位数（0..7）。 */
    readonly unusedBits: number;
}
/** `DerReader.readElement()` 的结果；`value` 为去掉标签与长度后的内容字节。 */
export interface DerElement {
    /** 完整的一字节 DER 标签。 */
    readonly tag: number;
    /** 元素内容（不含标签与长度）。 */
    readonly value: Uint8Array;
    /** 元素在输入中的起始偏移。 */
    readonly start: number;
    /** 元素在输入中的结束偏移（不含）。 */
    readonly end: number;
}
/**
 * 将 DER 字节编码为 PEM 文本：Base64 每行 64 字符、使用 `\n` 换行，末尾保留一个 `\n`。
 * @param label PEM 类型标签，例如 `"PRIVATE KEY"`、`"PUBLIC KEY"`、`"RSA PRIVATE KEY"`。
 * @param der 要编码的 DER 字节。
 * @returns 标准 PEM 文本。
 */
export declare function encodePem(label: string, der: Uint8Array): string;
/**
 * 解码单个 PEM 块（严格校验首尾标签、Base64 字符/填充与结构，允许 CRLF 与块前后空白）。
 * 不解析多块、带 `Proc-Type` 等旧式 PEM 头部或块外文字；这些场景请使用 `decodePemBlocks`。
 * @param pem 包含单个 PEM 块的文本。
 * @returns 解析得到的标签、DER 或密文字节。
 * @throws {TypeError} 输入不是字符串时抛出。
 * @throws {Error} 边界、标签或 Base64 内容无效时抛出。
 */
export declare function decodePem(pem: string): PemBlock;
/**
 * 解码 PEM 文本中的一个或多个块。
 *
 * 支持块外说明文字（如 OpenSSL `Bag Attributes`）、连续多块（如 `EC PARAMETERS` + `EC PRIVATE KEY`）、
 * `CERTIFICATE` + 私钥/公钥，以及 RFC 1421 头部（`Proc-Type`、`DEK-Info`）。带传统加密头部的块，
 * 其 `der` 字段为密文字节，需传入口令或使用 `decryptLegacyPem` 解密。
 *
 * 单块严格接口 `decodePem` 的行为保持不变（拒绝多块与头部）。
 * @param pem 可能包含多个 PEM 块及块外说明文字的文本。
 * @returns 按文本出现顺序解析出的 PEM 块列表。
 * @throws {TypeError} 输入不是字符串时抛出。
 * @throws {Error} 缺少 END、标签不匹配、嵌套 BEGIN 或 Base64 非法时抛出。
 */
export declare function decodePemBlocks(pem: string): PemBlock[];
/**
 * 轻量 DER 编码器。各 `write*` 方法返回 `this`，便于链式构建；
 * 接受 `DerWriter` 作为子元素的方法会自动取其完整 DER 字节。
 */
export declare class DerWriter {
    /**
     * 按写入顺序收集的 DER 分段副本。
     */
    private readonly chunks;
    /**
     * 当前已累积写入的总字节数。
     */
    private totalLength;
    /**
     * 当前已写入的字节数。
     * @returns 所有已写入 DER 分段的字节数总和。
     */
    get length(): number;
    /**
     * 写入一个完整 DER TLV 元素（单字节标签、最短长度、原始内容）。
     * @param tag 单字节 DER 标签。
     * @param content 元素内容字节。
     * @returns 当前写入器，以便链式调用。
     * @throws {RangeError} 标签不是单字节低位标签号时抛出。
     * @throws {TypeError} 内容不是字节数组时抛出。
     */
    writeElement(tag: number, content: Uint8Array): this;
    /**
     * 写入已编码的 DER 字节，不再添加标签与长度。
     * @param bytes 原样追加的 DER 字节。
     * @returns 当前写入器，以便链式调用。
     * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
     */
    writeRaw(bytes: Uint8Array): this;
    /**
     * 编码非负 DER INTEGER；最高位为 1 时自动补前导 0x00 以保持正数。
     * @param value 非负大整数或安全整数。
     * @returns 当前写入器，以便链式调用。
     * @throws {TypeError} 输入不是 `bigint` 或安全整数时抛出。
     * @throws {RangeError} 输入为负数时抛出。
     */
    writeInteger(value: bigint | number): this;
    /**
     * 写入 DER OCTET STRING 元素。
     * @param bytes 要写入的原始字节。
     * @returns 当前写入器，以便链式调用。
     * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
     */
    writeOctetString(bytes: Uint8Array): this;
    /**
     * 写入 DER BIT STRING；末尾未使用位必须清零。
     * @param bytes 比特串的有效字节。
     * @param unusedBits 最后一个字节末尾未使用位数（0 到 7），默认 0。
     * @returns 当前写入器，以便链式调用。
     * @throws {TypeError} `bytes` 不是字节数组时抛出。
     * @throws {RangeError} 未使用位数越界或对应位未清零时抛出。
     */
    writeBitString(bytes: Uint8Array, unusedBits?: number): this;
    /**
     * 写入 DER NULL。
     * @returns 追加空值元素后的当前写入器，可继续链式写入。
     */
    writeNull(): this;
    /**
     * 写入 DER OBJECT IDENTIFIER 元素。
     * @param oid 点分十进制 OID 字符串。
     * @returns 当前写入器，以便链式调用。
     * @throws {RangeError} OID 格式或分量无效时抛出。
     */
    writeObjectIdentifier(oid: string): this;
    /**
     * 写入 DER SEQUENCE，子项可为已编码字节或尚未取出的写入器。
     * @param items 按顺序写入的子元素。
     * @returns 当前写入器，以便链式调用。
     */
    writeSequence(...items: Array<Uint8Array | DerWriter>): this;
    /**
     * 写入上下文特定标签 `[tagNumber]` 元素。
     * @param tagNumber 上下文标签号（0 到 30）。
     * @param content 标签对应的内容字节。
     * @param constructed 是否使用构造形式，默认 true。
     * @returns 当前写入器，以便链式调用。
     * @throws {RangeError} 标签号越界时抛出。
     */
    writeContext(tagNumber: number, content: Uint8Array, constructed?: boolean): this;
    /**
     * 返回当前写入内容的副本。
     * @returns 按写入顺序拼接所有 DER 分段得到的新字节数组。
     */
    toBytes(): Uint8Array;
}
/**
 * 轻量严格 DER 读取器：支持单字节标签、定长最短长度编码；
 * 拒绝不定长、非最短长度、非最短 INTEGER/OID、负 INTEGER 与高标签号形式。
 */
export declare class DerReader {
    /**
     * 正在读取的原始 DER 字节数组。
     */
    private readonly data;
    /**
     * 当前读取范围的不包含终点偏移量。
     */
    private readonly endOffset;
    /**
     * 下一个待读取字节在原始数组中的偏移量。
     */
    private cursor;
    /**
     * 在指定字节数组的 `[offset, end)` 区间创建严格 DER 读取器。
     * @param data 包含 DER 编码的字节数组。
     * @param offset 读取起始偏移量，默认 0。
     * @param end 读取结束偏移量（不含），默认数组末尾。
     * @throws {TypeError} 数据不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 读取范围非法时抛出。
     */
    constructor(data: Uint8Array, offset?: number, end?: number);
    /**
     * 当前读取偏移（相对构造时传入的 data 起点）。
     * @returns 下一字节在原始输入数组中的下标。
     */
    get offset(): number;
    /**
     * 当前读取范围内剩余字节数。
     * @returns 从游标到读取区间末尾的字节数。
     */
    get remaining(): number;
    /**
     * 是否还有未读取字节。
     * @returns 游标尚未到达区间末尾时为 `true`。
     */
    hasMore(): boolean;
    /**
     * 查看下一个元素的标签；没有更多内容时返回 null。
     * @returns 下一个标签字节；已到达末尾时为 `null`。
     */
    peekTag(): number | null;
    /**
     * 读取一个完整 TLV 元素并推进游标。
     * @returns 包含标签、内容视图及起止偏移量的元素，结束偏移量不计入内容。
     */
    readElement(): DerElement;
    /**
     * 读取 SEQUENCE 并返回仅覆盖其内容的子读取器。
     * @returns 以序列内容为输入、游标从零开始的读取器。
     */
    readSequence(): DerReader;
    /**
     * 读取非负、最短编码的 INTEGER。
     * @returns 由大端序内容解码出的非负大整数。
     */
    readInteger(): bigint;
    /**
     * 读取 OCTET STRING，返回内容副本。
     * @returns 不含标签和长度字段的独立字节数组。
     */
    readOctetString(): Uint8Array;
    /**
     * 读取 BIT STRING（要求未使用位清零）。
     * @returns 比特串的字节数据及末字节中未使用的位数。
     */
    readBitString(): DerBitString;
    /** 读取并校验 DER NULL。 */
    readNull(): void;
    /**
     * 读取 OBJECT IDENTIFIER 并返回点分十进制字符串。
     * @returns 用点号分隔十进制分量的对象标识符。
     */
    readObjectIdentifier(): string;
    /**
     * 读取上下文特定标签 `[tagNumber]`。
     * `constructed` 未指定时接受任意形式，指定后要求与编码一致。
     * @param tagNumber 期望的上下文标签号（0 到 30）。
     * @param constructed 可选的构造形式约束。
     * @returns 读取到的 DER 元素。
     * @throws {RangeError} 标签号越界时抛出。
     * @throws {Error} 标签不匹配或构造标志不符时抛出。
     */
    readContext(tagNumber: number, constructed?: boolean): DerElement;
    /** 确认当前读取范围内已无剩余字节。 */
    expectEnd(): void;
}
/**
 * 从 X.509 `Certificate` DER 中提取公钥（解析 TBSCertificate 的 SubjectPublicKeyInfo）。
 * 支持 OpenSSL `TRUSTED CERTIFICATE` 在证书 DER 后附加的 X509_CERT_AUX SEQUENCE。
 * 支持 RSA、DSA、EC 公钥；EC 默认构造 ECDsa，可传 `{ ecKeyType: "ecdh" }`。
 * @param certDer X.509 证书的 DER 字节。
 * @param options 可选的 EC 实例类型与格式校验选项。
 * @returns 从证书公钥字段导入的密钥结果。
 * @throws {Error} 证书结构或公钥无效，或格式选项不受支持时抛出。
 */
export declare function extractPublicKeyFromCertificateDer(certDer: Uint8Array, options?: ImportKeyOptions): ImportedKey;
/**
 * 从 PEM 文本中的 `CERTIFICATE` / `X509 CERTIFICATE` / `TRUSTED CERTIFICATE` 块提取公钥。
 * 若 PEM 同时含多张证书，选择第一个证书块。
 * @param pem 包含证书块的 PEM 文本。
 * @param options 可选的 EC 实例类型与格式校验选项。
 * @returns 从首个证书块公钥字段导入的密钥结果。
 * @throws {Error} 未找到证书块、证书块含头部或证书无效时抛出。
 */
export declare function extractPublicKeyFromCertificatePem(pem: string, options?: ImportKeyOptions): ImportedKey;
/**
 * 纯 TypeScript RFC 7914 scrypt KDF。
 * 参数约束：N 为 2..1048576 的 2 的幂，r 为 1..32，p 为 1..16，
 * 128*N*r <= 256 MiB，且 N*r*p <= 4194304。
 * @param password 口令（字符串按 UTF-8 编码，或原始字节）。
 * @param salt 盐值字节。
 * @param options 成本、块大小、并行度及输出长度选项。
 * @returns 指定长度的派生密钥。
 * @throws {TypeError} 参数类型无效时抛出。
 * @throws {RangeError} 参数越界、超出资源上限或输出长度无效时抛出。
 */
export declare function scrypt(password: Passphrase, salt: Uint8Array, options: ScryptDeriveOptions): Uint8Array;
/**
 * 使用 PBES1（PKCS#5 v1.5）或 PKCS#12 PBE 将未加密的 PKCS#8 DER 加密为 EncryptedPrivateKeyInfo DER。
 * 默认算法 `"pbeWithSHAAnd3-KeyTripleDES-CBC"`、2048 次迭代、随机 8 字节盐。
 * @param pkcs8Der 未加密的 PKCS#8 私钥 DER。
 * @param passphrase 加密口令。
 * @param options 可选的 PBE 算法、迭代次数与盐值。
 * @returns DER 编码的 EncryptedPrivateKeyInfo。
 */
export declare function encryptPbes1Der(pkcs8Der: Uint8Array, passphrase: Passphrase, options?: Pbes1EncryptOptions): Uint8Array;
/**
 * 将 `"PRIVATE KEY"` PEM 使用 PBES1 / PKCS#12 PBE 加密为 `"ENCRYPTED PRIVATE KEY"` PEM。
 * @param pkcs8Pem 未加密的 `"PRIVATE KEY"` PEM 文本。
 * @param passphrase 加密口令。
 * @param options 可选的 PBE 算法、迭代次数与盐值。
 * @returns 加密后的 `"ENCRYPTED PRIVATE KEY"` PEM 文本。
 */
export declare function encryptPbes1Pem(pkcs8Pem: string, passphrase: Passphrase, options?: Pbes1EncryptOptions): string;
/**
 * 使用 PBES1 / PKCS#12 PBE 解密 EncryptedPrivateKeyInfo DER（不接受 PBES2 算法 OID）。
 * @param encryptedDer 加密 PKCS#8 DER。
 * @param passphrase 解密口令。
 * @returns 解密得到的未加密 PKCS#8 DER。
 */
export declare function decryptPbes1Der(encryptedDer: Uint8Array, passphrase: Passphrase): Uint8Array;
/**
 * 使用 PBES1 / PKCS#12 PBE 解密 `"ENCRYPTED PRIVATE KEY"` PEM 为 `"PRIVATE KEY"` PEM。
 * @param encryptedPem 加密的 `"ENCRYPTED PRIVATE KEY"` PEM 文本。
 * @param passphrase 解密口令。
 * @returns 解密得到的 `"PRIVATE KEY"` PEM 文本。
 */
export declare function decryptPbes1Pem(encryptedPem: string, passphrase: Passphrase): string;
/**
 * 使用传统 OpenSSL PEM 头部（`Proc-Type: 4,ENCRYPTED` / `DEK-Info`）和 EVP_BytesToKey 加密密钥 DER 数据
 *（解密流程按顶层 DER SEQUENCE 校验，适用于 RSA/DSA/EC/PKCS#8 密钥）。
 * 默认 AES-256-CBC + MD5（与 OpenSSL / Node 传统 PEM 输出一致）；支持 AES-128/192/256-CBC、DES-EDE3-CBC 与 RC2-CBC。
 * @param der 要加密的原始 DER 密钥字节。
 * @param label 输出 PEM 的类型标签。
 * @param passphrase 加密口令。
 * @param options 可选的算法、摘要与 IV 选项。
 * @returns 带传统加密头部的 PEM 文本。
 */
export declare function encryptLegacyPem(der: Uint8Array, label: string, passphrase: Passphrase, options?: LegacyPemEncryptOptions): string;
/**
 * 解密传统 OpenSSL `Proc-Type` / `DEK-Info` 加密 PEM，返回含解密后 DER 的 `PemBlock`。
 * `pemOrBlock` 可为 PEM 文本（自动查找第一个加密块）或 `decodePemBlocks` 返回的块。
 * @param pemOrBlock PEM 文本或已解码的 PEM 块。
 * @param passphrase 解密口令。
 * @param options 可选的 EVP_BytesToKey 摘要设置。
 * @returns 含解密后 DER 且保留标签的 PEM 块。
 */
export declare function decryptLegacyPem(pemOrBlock: string | PemBlock, passphrase: Passphrase, options?: LegacyPemDecryptOptions): PemBlock;
/**
 * 从 DER 导入非对称密钥并自动识别算法/格式（RSA PKCS#1、DSA 传统格式、PKCS#8 version 0/1、
 * SPKI、SEC1、加密 PKCS#8（PBES2 / PBES1 / PKCS#12 PBE）、以及多素数 RSA version 1）。
 *
 * 返回值是按 `type` 区分的联合类型：
 * - `{ type: "rsa", key: RSA, format, encrypted }`
 * - `{ type: "dsa", key: DSA, format, encrypted }`
 * - `{ type: "ec", key: ECDsa | ECDiffieHellman, format, encrypted, ecKeyType, curve }`
 *
 * PKCS#8 导入结果附带 `pkcs8: { version, attributes, publicKey? }` 元数据；未知 attributes 以原始 DER 保留。
 * EC 密钥默认构造为 `ECDsa`；传 `{ ecKeyType: "ecdh" }` 可得到 `ECDiffieHellman`。
 * 加密 PKCS#8 需要提供 `options.passphrase`；支持 PBES2（PBKDF2 / scrypt + AES-CBC / 3DES / RC2-CBC）、
 * PKCS#5 v1.5 PBES1 与 PKCS#12 PBE 常见算法。
 * @param der DER 编码的非对称密钥或加密 PKCS#8 私钥。
 * @param options 可选的格式、口令、曲线与 EC 实例类型选项。
 * @returns 带算法类别与格式标记的密钥导入结果。
 * @throws {TypeError} 输入或选项类型无效时抛出。
 * @throws {Error} 结构、口令、格式或公钥/私钥数据无效时抛出。
 */
export declare function importKeyDer(der: Uint8Array, options?: ImportKeyOptions): ImportedKey;
/**
 * 从 PEM 导入非对称密钥；支持单块或多块 PEM（自动跳过 `EC PARAMETERS` 并用于补充曲线参数，
 * 忽略 `CERTIFICATE` / `TRUSTED CERTIFICATE` 当存在密钥块时；仅有证书时提取证书公钥）。
 *
 * 支持标签：`RSA PRIVATE KEY`、`RSA PUBLIC KEY`、`DSA PRIVATE KEY`、`PRIVATE KEY`、
 * `ENCRYPTED PRIVATE KEY`、`EC PRIVATE KEY`、`PUBLIC KEY`、`CERTIFICATE`、`X509 CERTIFICATE`、
 * `TRUSTED CERTIFICATE`。
 * 同时支持带 `Proc-Type: 4,ENCRYPTED` / `DEK-Info` 的传统 OpenSSL 加密 PEM。
 * 返回值结构同 `importKeyDer`。
 *
 * 加密 PKCS#8 / 传统 PEM 需要 `{ passphrase }`；缺少曲线参数的 SEC1 私钥需要 `{ curve }`
 * 或同文件前置的 `EC PARAMETERS` 块。
 * @param pem 包含一个或多个 PEM 块的文本。
 * @param options 可选的格式、口令、曲线与 EC 实例类型选项。
 * @returns 带算法类别与格式标记的密钥导入结果。
 * @throws {TypeError} 输入或选项类型无效时抛出。
 * @throws {Error} PEM 结构、口令、密钥块或密钥数据无效时抛出。
 */
export declare function importKeyPem(pem: string, options?: ImportKeyOptions): ImportedKey;
/**
 * 导出私钥为 DER。
 * @param key RSA / DSA / ECDsa / ECDiffieHellman 实例（必须包含私钥）。
 * @param format 默认 `"pkcs8"`。RSA 支持 `"pkcs1"` / `"pkcs8"`；DSA 支持 `"pkcs8"` / `"dsa"`（传统 DSA PRIVATE KEY）；
 *               EC 支持 `"sec1"`（含 curve OID）/ `"pkcs8"`。
 * @param options 提供 `passphrase` 时输出加密 PKCS#8（EncryptedPrivateKeyInfo），仅 `format="pkcs8"` 可用。
 *                `pkcs8` 字段可设置 version 0/1、attributes [0] 与 publicKey [1]；DER 不支持传统 PEM 加密头。
 * @returns 未加密或 PBES2 加密的私钥 DER 字节。
 */
export declare function exportPrivateKeyDer(key: AsymmetricKey, format?: PrivateKeyFormat, options?: ExportPrivateKeyOptions): Uint8Array;
/**
 * 导出私钥为 PEM：
 * - PKCS#8 未加密：`PRIVATE KEY`
 * - PKCS#8 加密：`ENCRYPTED PRIVATE KEY`
 * - RSA PKCS#1：`RSA PRIVATE KEY`
 * - EC SEC1：`EC PRIVATE KEY`
 * - DSA 传统格式：`DSA PRIVATE KEY`
 *
 * 对传统格式设置 `legacyPem` 与 `passphrase` 时会输出带 `Proc-Type` / `DEK-Info` 头部的传统加密 PEM。
 * @param key RSA、DSA、ECDsa 或 ECDiffieHellman 私钥实例。
 * @param format 私钥结构格式，默认 `"pkcs8"`。
 * @param options 可选的口令、PBES2、PKCS#8 或传统 PEM 加密选项。
 * @returns 对应标签的 PEM 私钥文本。
 */
export declare function exportPrivateKeyPem(key: AsymmetricKey, format?: PrivateKeyFormat, options?: ExportPrivateKeyOptions): string;
/**
 * 导出公钥为 DER；默认 SPKI，RSA 可指定 `{ format: "pkcs1" }`。
 * @param key RSA、DSA、ECDsa 或 ECDiffieHellman 公钥实例。
 * @param options 可选的公钥格式选项。
 * @returns DER 编码的公钥。
 */
export declare function exportPublicKeyDer(key: AsymmetricKey, options?: ExportPublicKeyOptions): Uint8Array;
/**
 * 导出公钥为 PEM；默认 `PUBLIC KEY`（SPKI），RSA 的 `{ format: "pkcs1" }` 输出 `RSA PUBLIC KEY`。
 * @param key RSA、DSA、ECDsa 或 ECDiffieHellman 公钥实例。
 * @param options 可选的公钥格式选项。
 * @returns 对应标签的 PEM 公钥文本。
 */
export declare function exportPublicKeyPem(key: AsymmetricKey, options?: ExportPublicKeyOptions): string;
/**
 * 将未加密的 PKCS#8 PrivateKeyInfo DER 加密为 EncryptedPrivateKeyInfo DER。
 * 使用 PBES2 + PBKDF2-HMAC-SHA256（或 `kdf:"scrypt"` 的 RFC 7914 scrypt）+ 对称 CBC
 * （AES-128/192/256-CBC、DES-EDE3-CBC 或 RC2-CBC）；默认 AES-256-CBC、100000 次迭代、
 * 随机 16 字节盐与对应算法长度的 IV。
 * @param pkcs8Der 未加密的 PKCS#8 私钥 DER。
 * @param passphrase 加密口令。
 * @param options 可选的 PBES2 算法与 KDF 参数。
 * @returns DER 编码的 EncryptedPrivateKeyInfo。
 */
export declare function encryptPkcs8Der(pkcs8Der: Uint8Array, passphrase: Passphrase, options?: Pbes2EncryptOptions): Uint8Array;
/**
 * 解密 EncryptedPrivateKeyInfo DER，返回未加密的 PKCS#8 PrivateKeyInfo / OneAsymmetricKey DER。
 * 支持 PBES2（PBKDF2-HMAC-SHA1/256/384/512 或 scrypt；AES-128/192/256-CBC、DES-EDE3-CBC、RC2-CBC）、
 * PKCS#5 v1.5 PBES1（MD2/MD5/SHA1 + DES/RC2）与 PKCS#12 PBE（SHA1 + 3DES/2DES/RC2/RC4）。
 * 错误口令或损坏密文抛出解密错误。
 * @param encryptedDer DER 编码的 EncryptedPrivateKeyInfo。
 * @param passphrase 解密口令。
 * @returns 解密得到的未加密 PKCS#8 私钥 DER。
 * @throws {Error} 结构、算法、口令或密文无效时抛出。
 */
export declare function decryptPkcs8Der(encryptedDer: Uint8Array, passphrase: Passphrase): Uint8Array;
/**
 * 将 `"PRIVATE KEY"` PEM 加密为 `"ENCRYPTED PRIVATE KEY"` PEM。
 * @param pkcs8Pem 未加密的 `"PRIVATE KEY"` PEM 文本。
 * @param passphrase 加密口令。
 * @param options 可选的 PBES2 算法与 KDF 参数。
 * @returns 加密后的 `"ENCRYPTED PRIVATE KEY"` PEM 文本。
 */
export declare function encryptPkcs8Pem(pkcs8Pem: string, passphrase: Passphrase, options?: Pbes2EncryptOptions): string;
/**
 * 将 `"ENCRYPTED PRIVATE KEY"` PEM 解密为 `"PRIVATE KEY"` PEM。
 * @param encryptedPem 加密的 `"ENCRYPTED PRIVATE KEY"` PEM 文本。
 * @param passphrase 解密口令。
 * @returns 解密后的 `"PRIVATE KEY"` PEM 文本。
 */
export declare function decryptPkcs8Pem(encryptedPem: string, passphrase: Passphrase): string;
/**
 * 导出 DSA JWK：`{ kty: "DSA", p, q, g, y, x? }`，各整数按 Base64URLUInt（最短无符号大端）编码。
 * `includePrivate=true` 时需要私钥；仅公钥时省略 `x`。
 * @param key 要导出的 DSA 实例。
 * @param includePrivate 为 true 时输出包含私钥标量 `x` 的 JWK。
 * @returns DSA 公钥或私钥 JWK。
 * @throws {TypeError} key 不是 DSA 实例时抛出。
 * @throws {Error} 要求导出私钥但实例不含私钥时抛出。
 */
export declare function exportDsaJwk(key: DSA, includePrivate?: boolean): DsaJwk;
/**
 * 从 DSA JWK 导入；提供 `x` 时为私钥（可同时提供 `y` 校验），仅提供 `y` 时为公钥。
 * @param jwk 待导入的 DSA JWK 输入。
 * @returns 导入后的 DSA 实例。
 * @throws {TypeError} 输入不是对象或字段类型无效时抛出。
 * @throws {Error} JWK 类型、域参数或密钥分量不合法时抛出。
 */
export declare function importDsaJwk(jwk: DsaJwkInput): DSA;
/**
 * 导出通用 JWK（RSA / DSA / EC）。`includePrivate=true` 且实例含私钥时包含私有分量。
 * @param key 要导出的非对称密钥实例。
 * @param includePrivate 为 true 时请求导出私钥分量。
 * @returns RSA、DSA 或 EC JWK。
 * @throws {TypeError} 密钥实例类型不受支持时抛出。
 */
export declare function exportKeyJwk(key: AsymmetricKey, includePrivate?: boolean): AsymmetricJwk;
/**
 * 从通用 JWK 导入，按 `kty`（`"RSA"` / `"DSA"` / `"EC"`）自动识别。
 * EC 默认构造 `ECDsa`，可传 `{ ecKeyType: "ecdh" }` 构造 `ECDiffieHellman`。
 * @param jwk RSA、DSA 或 EC JWK 输入。
 * @param options 可选的 EC 实例用途类型。
 * @returns 带 `type`、`key`、`isPrivate` 的通用 JWK 导入结果。
 * @throws {TypeError} JWK 或选项不是对象时抛出。
 * @throws {Error} JWK 类型、参数或密钥分量无效时抛出。
 */
export declare function importKeyJwk(jwk: AsymmetricJwk | DsaJwkInput | Record<string, unknown>, options?: {
    /**
     * EC JWK 导入后要构造的实例用途类型，默认 `"ecdsa"`。
     */
    readonly ecKeyType?: EcKeyKind;
}): ImportedJwkKey;
//# sourceMappingURL=pem.d.ts.map