/**
 * 非对称密钥 PEM / DER 编解码（纯 TypeScript，不依赖 Node.js、Web Crypto 或第三方库）。
 *
 * 支持范围：
 * - RSA：PKCS#1 私钥 / 公钥、PKCS#8 私钥（PrivateKeyInfo）、SPKI 公钥（SubjectPublicKeyInfo）；
 * - DSA：传统 `DSA PRIVATE KEY`、PKCS#8 私钥、SPKI 公钥；
 * - EC（`ECDsa` / `ECDiffieHellman`）：SEC1 `EC PRIVATE KEY`、PKCS#8 私钥、SPKI 公钥；
 *   曲线 OID 支持 P-224 / P-256 / P-384 / P-521；
 * - 加密 PKCS#8：PBES2 + PBKDF2（HMAC-SHA1/256/384/512）或 scrypt + 对称 CBC
 *   （AES-128/192/256-CBC、DES-EDE3-CBC、RC2-CBC）；兼容 PKCS#5 v1.5 PBES1
 *   （MD2/MD5/SHA1 + DES/RC2）与 PKCS#12 PBE（SHA1 + 3DES/2DES/RC2/RC4）；
 * - 传统 OpenSSL PEM 加密：`Proc-Type: 4,ENCRYPTED` / `DEK-Info` 头部、EVP_BytesToKey MD5/SHA1、
 *   AES-128/192/256-CBC、DES-EDE3-CBC 与 RC2-CBC；
 * - 多块 PEM、EC PARAMETERS 上下文、`CERTIFICATE` / `X509 CERTIFICATE` / `TRUSTED CERTIFICATE` 公钥提取；
 * - PKCS#8 version 0/1、attributes [0]、可选 publicKey [1]、多素数 RSA version 1（保留完整因子，
 *   可从组件/字节/JWK 重建并往返导出）；
 * - scrypt KDF（RFC 7914，纯 TypeScript）。
 *
 * 模块内部提供可独立使用的 `DerReader` / `DerWriter`、Base64 与 PEM 编解码。
 * 加密私钥仅提供机密性（PBES2 不带 MAC，不是认证加密）；错误口令与密文损坏统一以解密错误报告。
 *
 * 限制：仅含 n/e/d 的 RSA 实例无 CRT 参数时无法导出 PKCS#1 / PKCS#8 私钥；SEC1 显式 ECParameters 仅支持
 * 已知的 P-224 / P-256 / P-384 / P-521 参数；scrypt 参数受内存与 CPU 上限保护。
 */
import { createAesKeySchedule, decryptAesBlock, encryptAesBlock } from "../aes.js";
import { desCryptBlock, createDESSubkeys } from "../des.js";
import { MD5 } from "../hash/md5.js";
import RC2 from "../rc2.js";
import { MD2 } from "./md2.js";
import { randomBytes } from "./bigint.js";
import { DSA, type DSAParameters } from "./dsa.js";
import { derivePublicKey, decodeECPoint, getCurve, validatePublicKey, type ECCurveParameters, type ECJwk, type ECPublicKey, type ECPrivateKey } from "./ec.js";
import { ECDiffieHellman } from "./ecdh.js";
import { ECDsa } from "./ecdsa.js";
import { base64UrlDecode, base64UrlEncode, bigIntToBytes, bytesToBigInt, bytesToHex, concatBytes, hexToBytes } from "./encoding.js";
import { hmacBytes, sha1 } from "./hash.js";
import { RSA, type RSAJwk, type RSAOtherPrimeInfo, type RSAPrivateKey, type RSAPublicKey } from "./rsa.js";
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
// ---------------------------------------------------------------------------
// Base64 与 PEM
// ---------------------------------------------------------------------------
const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_DECODE_TABLE = (/** 初始化 Base64 解码表。 @returns 以 ASCII 码为下标的数值表，非法字符对应 -1。 */ () => {
    const table = new Int16Array(128);
    table.fill(-1);
    for (let i = 0; i < BASE64_ALPHABET.length; i++) {
        table[BASE64_ALPHABET.charCodeAt(i)] = i;
    }
    return table;
})();
const PEM_LABEL_PATTERN = /^[A-Z0-9](?:[A-Z0-9 _-]*[A-Z0-9])?$/;
/**
 * 将字节数组编码为标准 Base64 字符串，使用 `+`、`/` 字符与 `=` 填充。
 * @param bytes 待编码字节。
 * @returns 标准 Base64 文本。
 */
function base64Encode(bytes: Uint8Array): string {
    let out = "";
    let i = 0;
    for (; i + 2 < bytes.length; i += 3) {
        const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
        out += BASE64_ALPHABET[(n >>> 18) & 63];
        out += BASE64_ALPHABET[(n >>> 12) & 63];
        out += BASE64_ALPHABET[(n >>> 6) & 63];
        out += BASE64_ALPHABET[n & 63];
    }
    const remaining = bytes.length - i;
    if (remaining === 1) {
        const n = bytes[i];
        out += BASE64_ALPHABET[n >>> 2];
        out += BASE64_ALPHABET[(n & 3) << 4];
        out += "==";
    }
    else if (remaining === 2) {
        const n = (bytes[i] << 8) | bytes[i + 1];
        out += BASE64_ALPHABET[n >>> 10];
        out += BASE64_ALPHABET[(n >>> 4) & 63];
        out += BASE64_ALPHABET[(n & 15) << 2];
        out += "=";
    }
    return out;
}
/**
 * 严格解码标准 Base64 字符串，校验长度、填充位置、字符集及末尾未使用位。
 * @param text 待解码的 Base64 文本。
 * @returns 解码得到的字节数组。
 * @throws {Error} 长度、填充或非零尾部位不合法时抛出。
 */
function base64Decode(text: string): Uint8Array {
    if (text.length === 0)
        return new Uint8Array(0);
    if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) {
        throw new Error("PEM Base64 内容无效。");
    }
    let padding = 0;
    if (text.endsWith("=="))
        padding = 2;
    else if (text.endsWith("="))
        padding = 1;
    const bodyLength = text.length - padding;
    if (padding > 0 && text.indexOf("=") !== bodyLength) {
        throw new Error("PEM Base64 填充位置无效。");
    }
    const out = new Uint8Array((text.length / 4) * 3 - padding);
    let buffer = 0;
    let bits = 0;
    let written = 0;
    for (let i = 0; i < bodyLength; i++) {
        const code = text.charCodeAt(i);
        const value = code < 128 ? BASE64_DECODE_TABLE[code] : -1;
        if (value < 0)
            throw new Error("PEM Base64 包含非法字符。");
        buffer = (buffer << 6) | value;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out[written++] = (buffer >>> bits) & 0xff;
            buffer &= (1 << bits) - 1;
        }
    }
    if (bits > 0 && buffer !== 0) {
        throw new Error("PEM Base64 末尾包含非零填充位。");
    }
    return out;
}
/**
 * 校验 PEM 标签是否符合大写字母、数字、空格、下划线与连字符的格式要求。
 * @param label 待校验标签。
 * @throws {RangeError} 标签为空、类型错误或包含非法字符时抛出。
 */
function validatePemLabel(label: string): void {
    if (typeof label !== "string" || !PEM_LABEL_PATTERN.test(label)) {
        throw new RangeError("PEM 标签必须由大写字母、数字、空格、下划线或连字符组成。");
    }
}
/**
 * 将字节数组编码为 Base64，并按每行 64 字符拆分为多行。
 * @param bytes 待编码字节。
 * @returns 每行不超过 64 字符的 Base64 行数组。
 */
function wrapBase64Lines(bytes: Uint8Array): string[] {
    const base64 = base64Encode(bytes);
    const lines: string[] = [];
    for (let offset = 0; offset < base64.length; offset += 64) {
        lines.push(base64.slice(offset, offset + 64));
    }
    return lines;
}
/**
 * 将 DER 数据编码为可带 RFC 1421 头部的 PEM 文本。
 * @param label PEM 类型标签。
 * @param data 要编码的 DER 或密文字节。
 * @param headers 可选的头部名称与值列表。
 * @returns 以 `\n` 换行并带首尾边界的 PEM 文本。
 */
function encodePemWithHeaders(label: string, data: Uint8Array, headers?: ReadonlyArray<readonly [
    string,
    string
]>): string {
    validatePemLabel(label);
    if (!(data instanceof Uint8Array))
        throw new TypeError("der 必须是 Uint8Array。");
    const body = wrapBase64Lines(data).join("\n");
    if (headers !== undefined && headers.length > 0) {
        const headerText = headers.map(
            /**
             * 拼接 PEM 头字段。
             * @param name PEM 头字段名称。
             * @param value PEM 头字段内容。
             * @returns 以冒号和空格分隔的单行文本。
             */
            ([name, value]) => `${name}: ${value}`
        ).join("\n");
        return `-----BEGIN ${label}-----\n${headerText}\n\n${body}\n-----END ${label}-----\n`;
    }
    return `-----BEGIN ${label}-----\n${body}\n-----END ${label}-----\n`;
}
/**
 * 将 DER 字节编码为 PEM 文本：Base64 每行 64 字符、使用 `\n` 换行，末尾保留一个 `\n`。
 * @param label PEM 类型标签，例如 `"PRIVATE KEY"`、`"PUBLIC KEY"`、`"RSA PRIVATE KEY"`。
 * @param der 要编码的 DER 字节。
 * @returns 标准 PEM 文本。
 */
export function encodePem(label: string, der: Uint8Array): string {
    return encodePemWithHeaders(label, der);
}
/**
 * 解码单个 PEM 块（严格校验首尾标签、Base64 字符/填充与结构，允许 CRLF 与块前后空白）。
 * 不解析多块、带 `Proc-Type` 等旧式 PEM 头部或块外文字；这些场景请使用 `decodePemBlocks`。
 * @param pem 包含单个 PEM 块的文本。
 * @returns 解析得到的标签、DER 或密文字节。
 * @throws {TypeError} 输入不是字符串时抛出。
 * @throws {Error} 边界、标签或 Base64 内容无效时抛出。
 */
export function decodePem(pem: string): PemBlock {
    if (typeof pem !== "string")
        throw new TypeError("PEM 输入必须是字符串。");
    const normalized = pem.replace(/\r\n?/g, "\n").trim();
    if (normalized.length === 0)
        throw new Error("PEM 内容为空。");
    const lines = normalized.split("\n").map(
        /**
         * 清理边界行与正文行。
         * @param line 原始 PEM 行。
         * @returns 去除首尾空白的文本。
         */
        (line) => line.trim()
    );
    if (lines.length < 2)
        throw new Error("PEM 缺少 BEGIN / END 边界。");
    const beginMatch = /^-----BEGIN ([A-Z0-9](?:[A-Z0-9 _-]*[A-Z0-9])?)-----$/.exec(lines[0]);
    if (!beginMatch)
        throw new Error("PEM 缺少有效的 BEGIN 边界。");
    const endMatch = /^-----END ([A-Z0-9](?:[A-Z0-9 _-]*[A-Z0-9])?)-----$/.exec(lines[lines.length - 1]);
    if (!endMatch)
        throw new Error("PEM 缺少有效的 END 边界。");
    const label = beginMatch[1];
    if (endMatch[1] !== label) {
        throw new Error(`PEM BEGIN/END 标签不一致：“${label}” 与 “${endMatch[1]}”。`);
    }
    const bodyLines = lines.slice(1, -1).map(
        /**
         * 清理正文。
         * @param line 边界内的一行。
         * @returns 去除首尾空白的文本。
         */
        (line) => line.trim()
    ).filter(
        /**
         * 过滤空行。
         * @param line 清理后的正文行。
         * @returns 正文行非空时为真。
         */
        (line) => line.length > 0
    );
    const base64 = bodyLines.join("");
    return {
        /** PEM 首尾标签中的类型文本，例如 `"PRIVATE KEY"`。 */
        label,
        /** Base64 解码后的字节；传统加密 PEM 中为密文字节。 */
        der: base64Decode(base64)
    };
}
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
export function decodePemBlocks(pem: string): PemBlock[] {
    if (typeof pem !== "string")
        throw new TypeError("PEM 输入必须是字符串。");
    const lines = pem.replace(/\r\n?/g, "\n").split("\n");
    const beginPattern = /^-----BEGIN ([A-Z0-9](?:[A-Z0-9 _-]*[A-Z0-9])?)-----$/;
    const endPattern = /^-----END ([A-Z0-9](?:[A-Z0-9 _-]*[A-Z0-9])?)-----$/;
    const blocks: PemBlock[] = [];
    let index = 0;
    while (index < lines.length) {
        const beginMatch = beginPattern.exec(lines[index].trim());
        if (!beginMatch) {
            index++;
            continue;
        }
        const label = beginMatch[1];
        index++;
        const headers: Record<string, string> = {};
        const bodyLines: string[] = [];
        let bodyStarted = false;
        let foundEnd = false;
        for (; index < lines.length; index++) {
            const trimmed = lines[index].trim();
            const endMatch = endPattern.exec(trimmed);
            if (endMatch) {
                if (endMatch[1] !== label) {
                    throw new Error(`PEM BEGIN/END 标签不一致：“${label}” 与 “${endMatch[1]}”。`);
                }
                foundEnd = true;
                index++;
                break;
            }
            if (trimmed.startsWith("-----BEGIN ")) {
                throw new Error(`PEM 块“${label}”缺少 END 边界或存在嵌套 BEGIN。`);
            }
            if (!bodyStarted) {
                if (trimmed.length === 0) {
                    if (Object.keys(headers).length > 0)
                        bodyStarted = true;
                    continue;
                }
                const headerMatch = /^([A-Za-z][A-Za-z0-9-]*):[ \t]*(.*)$/.exec(trimmed);
                if (headerMatch) {
                    headers[headerMatch[1]] = headerMatch[2].trim();
                    continue;
                }
                bodyStarted = true;
            }
            if (trimmed.length === 0)
                continue;
            bodyLines.push(trimmed);
        }
        if (!foundEnd)
            throw new Error(`PEM 块“${label}”缺少 END 边界。`);
        const der = base64Decode(bodyLines.join(""));
        blocks.push(Object.keys(headers).length > 0 ? {
            /** PEM 首尾标签中的类型文本，例如 `"PRIVATE KEY"`。 */
            label,
            /** Base64 解码后的字节；传统加密 PEM 中为密文字节。 */
            der,
            /** 可选的 PEM 头部（如 `Proc-Type`、`DEK-Info`），名称保留原大小写。 */
            headers
        } : {
            /** PEM 首尾标签中的类型文本，例如 `"PRIVATE KEY"`。 */
            label,
            /** Base64 解码后的字节；传统加密 PEM 中为密文字节。 */
            der
        });
    }
    if (blocks.length === 0)
        throw new Error("未找到 PEM 块。");
    return blocks;
}
// ---------------------------------------------------------------------------
// DER 写入器 / 读取器
// ---------------------------------------------------------------------------
/**
 * 断言参数是字节数组并原样返回，供 PEM/DER 辅助函数校验输入。
 * @param value 待校验值。
 * @param name 用于错误信息的参数名称。
 * @returns 已确认类型的字节数组。
 * @throws {TypeError} 值不是 `Uint8Array` 时抛出。
 */
function ensureUint8Array(value: unknown, name: string): Uint8Array {
    if (!(value instanceof Uint8Array))
        throw new TypeError(`${name} 必须是 Uint8Array。`);
    return value;
}
/**
 * 按 DER 最短长度规则编码内容长度。
 * @param length 待编码的非负内容长度。
 * @returns DER 长度字段字节。
 * @throws {RangeError} 长度不是非负 32 位有符号整数时抛出。
 */
function encodeDerLength(length: number): Uint8Array {
    if (!Number.isInteger(length) || length < 0 || length > 0x7fffffff) {
        throw new RangeError("DER 长度必须是非负 32 位有符号整数。");
    }
    if (length < 0x80)
        return Uint8Array.of(length);
    const bytes: number[] = [];
    let remaining = length;
    while (remaining > 0) {
        bytes.unshift(remaining & 0xff);
        remaining = Math.floor(remaining / 256);
    }
    return Uint8Array.from([0x80 | bytes.length, ...bytes]);
}
/**
 * 将点分十进制 OBJECT IDENTIFIER 编码为 DER 内容字节（不含标签与长度）。
 * @param oid 点分十进制 OID 字符串。
 * @returns DER 编码的 OID 内容。
 * @throws {RangeError} OID 语法、分量数量或起始分量不符合规范时抛出。
 */
function encodeOidContent(oid: string): Uint8Array {
    if (typeof oid !== "string" || !/^(0|[1-9]\d*)(\.(0|[1-9]\d*))+$/.test(oid)) {
        throw new RangeError(`无效的 OBJECT IDENTIFIER：“${String(oid)}”。`);
    }
    const arcs = oid.split(".").map(
        /**
         * 转换对象标识符分量。
         * @param part 十进制分量文本。
         * @returns 分量对应的大整数。
         */
        (part) => BigInt(part)
    );
    if (arcs.length < 2)
        throw new RangeError("OBJECT IDENTIFIER 至少需要两个分量。");
    const first = arcs[0];
    const second = arcs[1];
    if (first > 2n || (first < 2n && second > 39n)) {
        throw new RangeError(`无效的 OBJECT IDENTIFIER 起始分量：“${oid}”。`);
    }
    /**
     * 将单个非负 OID 子标识符按 base-128 变长形式编码。
     * @param value 子标识符的数值。
     * @returns 编码得到的字节列表。
     */
    const encodeSubIdentifier = (value: bigint): number[] => {
        if (value === 0n)
            return [0];
        const groups: number[] = [];
        let remaining = value;
        while (remaining > 0n) {
            groups.unshift(Number(remaining & 0x7fn));
            remaining >>= 7n;
        }
        for (let i = 0; i < groups.length - 1; i++)
            groups[i] |= 0x80;
        return groups;
    };
    const bytes: number[] = [];
    bytes.push(...encodeSubIdentifier(first * 40n + second));
    for (let i = 2; i < arcs.length; i++)
        bytes.push(...encodeSubIdentifier(arcs[i]));
    return Uint8Array.from(bytes);
}
/**
 * 将 DER OBJECT IDENTIFIER 内容解码为点分十进制 OID 字符串。
 * @param content 不含标签与长度的 OID 内容字节。
 * @returns 点分十进制 OID。
 * @throws {Error} 内容为空、非最短编码或变长字节不完整时抛出。
 */
function decodeOidContent(content: Uint8Array): string {
    if (content.length === 0)
        throw new Error("OBJECT IDENTIFIER 内容为空。");
    const subIdentifiers: bigint[] = [];
    let value = 0n;
    let inProgress = false;
    for (let i = 0; i < content.length; i++) {
        const byte = content[i];
        if (!inProgress && byte === 0x80) {
            throw new Error("OBJECT IDENTIFIER 不是最短编码。");
        }
        value = (value << 7n) | BigInt(byte & 0x7f);
        inProgress = true;
        if ((byte & 0x80) === 0) {
            subIdentifiers.push(value);
            value = 0n;
            inProgress = false;
        }
    }
    if (inProgress)
        throw new Error("OBJECT IDENTIFIER 编码不完整。");
    const firstValue = subIdentifiers[0];
    let first: bigint;
    let second: bigint;
    if (firstValue < 40n) {
        first = 0n;
        second = firstValue;
    }
    else if (firstValue < 80n) {
        first = 1n;
        second = firstValue - 40n;
    }
    else {
        first = 2n;
        second = firstValue - 80n;
    }
    return [first, second, ...subIdentifiers.slice(1)].map(
        /**
         * 格式化对象标识符分量。
         * @param part 已解码的大整数。
         * @returns 分量的十进制文本。
         */
        (part) => part.toString()
    ).join(".");
}
/**
 * 校验并解码 DER BIT STRING 内容，提取实际字节与未使用位数。
 * @param content 不含标签与长度的 BIT STRING 内容字节。
 * @returns 有效比特字节与末尾未使用位数。
 * @throws {Error} 内容为空、未使用位越界或未使用位未清零时抛出。
 */
function decodeBitStringContent(content: Uint8Array): DerBitString {
    if (content.length === 0)
        throw new Error("DER BIT STRING 内容为空。");
    const unusedBits = content[0];
    if (unusedBits > 7)
        throw new Error("DER BIT STRING 的未使用位数必须在 0..7 之间。");
    const bytes = new Uint8Array(content.subarray(1));
    if (bytes.length === 0 && unusedBits !== 0) {
        throw new Error("空 BIT STRING 的未使用位数必须为 0。");
    }
    if (unusedBits > 0) {
        const mask = (1 << unusedBits) - 1;
        if ((bytes[bytes.length - 1] & mask) !== 0) {
            throw new Error("DER BIT STRING 的未使用位必须清零。");
        }
    }
    return {
        /** 去掉首字节 unused-bits 计数后的实际比特串字节。 */
        bytes,
        /** 末尾未使用位数（0..7）。 */
        unusedBits
    };
}
/**
 * 轻量 DER 编码器。各 `write*` 方法返回 `this`，便于链式构建；
 * 接受 `DerWriter` 作为子元素的方法会自动取其完整 DER 字节。
 */
export class DerWriter {
    /**
     * 按写入顺序收集的 DER 分段副本。
     */
    private readonly chunks: Uint8Array[] = [];
    /**
     * 当前已累积写入的总字节数。
     */
    private totalLength = 0;
    /**
     * 当前已写入的字节数。
     * @returns 所有已写入 DER 分段的字节数总和。
     */
    public get length(): number {
        return this.totalLength;
    }
    /**
     * 写入一个完整 DER TLV 元素（单字节标签、最短长度、原始内容）。
     * @param tag 单字节 DER 标签。
     * @param content 元素内容字节。
     * @returns 当前写入器，以便链式调用。
     * @throws {RangeError} 标签不是单字节低位标签号时抛出。
     * @throws {TypeError} 内容不是字节数组时抛出。
     */
    public writeElement(tag: number, content: Uint8Array): this {
        if (!Number.isInteger(tag) || tag < 0 || tag > 0xff || (tag & 0x1f) === 0x1f) {
            throw new RangeError("DER 标签必须是单字节且不使用高标签号形式。");
        }
        if (!(content instanceof Uint8Array))
            throw new TypeError("DER 内容必须是 Uint8Array。");
        return this.writeRaw(concatBytes(Uint8Array.of(tag), encodeDerLength(content.length), content));
    }
    /**
     * 写入已编码的 DER 字节，不再添加标签与长度。
     * @param bytes 原样追加的 DER 字节。
     * @returns 当前写入器，以便链式调用。
     * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
     */
    public writeRaw(bytes: Uint8Array): this {
        if (!(bytes instanceof Uint8Array))
            throw new TypeError("DER 原始字节必须是 Uint8Array。");
        if (bytes.length > 0) {
            this.chunks.push(new Uint8Array(bytes));
            this.totalLength += bytes.length;
        }
        return this;
    }
    /**
     * 编码非负 DER INTEGER；最高位为 1 时自动补前导 0x00 以保持正数。
     * @param value 非负大整数或安全整数。
     * @returns 当前写入器，以便链式调用。
     * @throws {TypeError} 输入不是 `bigint` 或安全整数时抛出。
     * @throws {RangeError} 输入为负数时抛出。
     */
    public writeInteger(value: bigint | number): this {
        let big: bigint;
        if (typeof value === "bigint")
            big = value;
        else if (typeof value === "number" && Number.isSafeInteger(value))
            big = BigInt(value);
        else
            throw new TypeError("DER INTEGER 必须是 bigint 或安全整数。");
        if (big < 0n)
            throw new RangeError("DER 非负 INTEGER 不能为负数。");
        let content = bigIntToBytes(big);
        if (content.length === 0)
            content = Uint8Array.of(0);
        if ((content[0] & 0x80) !== 0)
            content = concatBytes(Uint8Array.of(0), content);
        return this.writeElement(0x02, content);
    }
    /**
     * 写入 DER OCTET STRING 元素。
     * @param bytes 要写入的原始字节。
     * @returns 当前写入器，以便链式调用。
     * @throws {TypeError} 输入不是 `Uint8Array` 时抛出。
     */
    public writeOctetString(bytes: Uint8Array): this {
        return this.writeElement(0x04, ensureUint8Array(bytes, "bytes"));
    }
    /**
     * 写入 DER BIT STRING；末尾未使用位必须清零。
     * @param bytes 比特串的有效字节。
     * @param unusedBits 最后一个字节末尾未使用位数（0 到 7），默认 0。
     * @returns 当前写入器，以便链式调用。
     * @throws {TypeError} `bytes` 不是字节数组时抛出。
     * @throws {RangeError} 未使用位数越界或对应位未清零时抛出。
     */
    public writeBitString(bytes: Uint8Array, unusedBits = 0): this {
        ensureUint8Array(bytes, "bytes");
        if (!Number.isInteger(unusedBits) || unusedBits < 0 || unusedBits > 7) {
            throw new RangeError("unusedBits 必须是 0..7 的整数。");
        }
        if (bytes.length === 0 && unusedBits !== 0) {
            throw new RangeError("空 BIT STRING 的未使用位数必须为 0。");
        }
        if (unusedBits > 0 && (bytes[bytes.length - 1] & ((1 << unusedBits) - 1)) !== 0) {
            throw new RangeError("BIT STRING 的未使用位必须清零。");
        }
        return this.writeElement(0x03, concatBytes(Uint8Array.of(unusedBits), bytes));
    }
    /**
     * 写入 DER NULL。
     * @returns 追加空值元素后的当前写入器，可继续链式写入。
     */
    public writeNull(): this {
        return this.writeElement(0x05, new Uint8Array(0));
    }
    /**
     * 写入 DER OBJECT IDENTIFIER 元素。
     * @param oid 点分十进制 OID 字符串。
     * @returns 当前写入器，以便链式调用。
     * @throws {RangeError} OID 格式或分量无效时抛出。
     */
    public writeObjectIdentifier(oid: string): this {
        return this.writeElement(0x06, encodeOidContent(oid));
    }
    /**
     * 写入 DER SEQUENCE，子项可为已编码字节或尚未取出的写入器。
     * @param items 按顺序写入的子元素。
     * @returns 当前写入器，以便链式调用。
     */
    public writeSequence(...items: Array<Uint8Array | DerWriter>): this {
        const parts = items.map(
            /**
             * 统一序列子项的表示。
             * @param item 已编码字节或子写入器。
             * @returns 待拼接的 DER 字节。
             */
            (item) => item instanceof DerWriter ? item.toBytes() : ensureUint8Array(item, "子元素")
        );
        return this.writeElement(0x30, concatBytes(...parts));
    }
    /**
     * 写入上下文特定标签 `[tagNumber]` 元素。
     * @param tagNumber 上下文标签号（0 到 30）。
     * @param content 标签对应的内容字节。
     * @param constructed 是否使用构造形式，默认 true。
     * @returns 当前写入器，以便链式调用。
     * @throws {RangeError} 标签号越界时抛出。
     */
    public writeContext(tagNumber: number, content: Uint8Array, constructed = true): this {
        if (!Number.isInteger(tagNumber) || tagNumber < 0 || tagNumber > 30) {
            throw new RangeError("DER 上下文标签号必须是 0..30 的整数。");
        }
        const tag = 0x80 | (constructed ? 0x20 : 0) | tagNumber;
        return this.writeElement(tag, content);
    }
    /**
     * 返回当前写入内容的副本。
     * @returns 按写入顺序拼接所有 DER 分段得到的新字节数组。
     */
    public toBytes(): Uint8Array {
        return concatBytes(...this.chunks);
    }
}
/**
 * 轻量严格 DER 读取器：支持单字节标签、定长最短长度编码；
 * 拒绝不定长、非最短长度、非最短 INTEGER/OID、负 INTEGER 与高标签号形式。
 */
export class DerReader {
    /**
     * 正在读取的原始 DER 字节数组。
     */
    private readonly data: Uint8Array;
    /**
     * 当前读取范围的不包含终点偏移量。
     */
    private readonly endOffset: number;
    /**
     * 下一个待读取字节在原始数组中的偏移量。
     */
    private cursor: number;
    /**
     * 在指定字节数组的 `[offset, end)` 区间创建严格 DER 读取器。
     * @param data 包含 DER 编码的字节数组。
     * @param offset 读取起始偏移量，默认 0。
     * @param end 读取结束偏移量（不含），默认数组末尾。
     * @throws {TypeError} 数据不是 `Uint8Array` 时抛出。
     * @throws {RangeError} 读取范围非法时抛出。
     */
    public constructor(data: Uint8Array, offset = 0, end = data.length) {
        if (!(data instanceof Uint8Array))
            throw new TypeError("DER 数据必须是 Uint8Array。");
        if (!Number.isInteger(offset) || !Number.isInteger(end) ||
            offset < 0 || end < offset || end > data.length) {
            throw new RangeError("DER 读取范围无效。");
        }
        this.data = data;
        this.cursor = offset;
        this.endOffset = end;
    }
    /**
     * 当前读取偏移（相对构造时传入的 data 起点）。
     * @returns 下一字节在原始输入数组中的下标。
     */
    public get offset(): number {
        return this.cursor;
    }
    /**
     * 当前读取范围内剩余字节数。
     * @returns 从游标到读取区间末尾的字节数。
     */
    public get remaining(): number {
        return this.endOffset - this.cursor;
    }
    /**
     * 是否还有未读取字节。
     * @returns 游标尚未到达区间末尾时为 `true`。
     */
    public hasMore(): boolean {
        return this.cursor < this.endOffset;
    }
    /**
     * 查看下一个元素的标签；没有更多内容时返回 null。
     * @returns 下一个标签字节；已到达末尾时为 `null`。
     */
    public peekTag(): number | null {
        return this.cursor < this.endOffset ? this.data[this.cursor] : null;
    }
    /**
     * 读取一个完整 TLV 元素并推进游标。
     * @returns 包含标签、内容视图及起止偏移量的元素，结束偏移量不计入内容。
     */
    public readElement(): DerElement {
        if (this.cursor >= this.endOffset)
            throw new Error("DER 数据不完整。");
        const start = this.cursor;
        const tag = this.data[this.cursor++];
        if ((tag & 0x1f) === 0x1f)
            throw new Error("DER 高标签号形式不受支持。");
        if (tag === 0x00)
            throw new Error("DER 元素标签无效（0x00）。");
        if (this.cursor >= this.endOffset)
            throw new Error("DER 长度字段不完整。");
        const firstLength = this.data[this.cursor++];
        let length: number;
        if (firstLength < 0x80) {
            length = firstLength;
        }
        else {
            if (firstLength === 0x80)
                throw new Error("DER 不允许不定长编码。");
            const count = firstLength & 0x7f;
            if (count > 4)
                throw new Error("DER 长度字段过长。");
            if (this.cursor + count > this.endOffset)
                throw new Error("DER 长度字段不完整。");
            if (this.data[this.cursor] === 0)
                throw new Error("DER 长度字段不是最短编码。");
            length = 0;
            for (let i = 0; i < count; i++)
                length = length * 256 + this.data[this.cursor++];
            if (length < 0x80)
                throw new Error("DER 长度字段不是最短编码。");
            if (length > 0x7fffffff)
                throw new Error("DER 长度超出支持范围。");
        }
        const contentStart = this.cursor;
        const elementEnd = contentStart + length;
        if (elementEnd > this.endOffset)
            throw new Error("DER 内容长度超出输入。");
        this.cursor = elementEnd;
        return {
            /** 完整的一字节 DER 标签。 */
            tag,
            /** 元素内容（不含标签与长度）。 */
            value: this.data.subarray(contentStart, elementEnd),
            /** 元素在输入中的起始偏移。 */
            start,
            /** 元素在输入中的结束偏移（不含）。 */
            end: elementEnd
        };
    }
    /**
     * 读取 SEQUENCE 并返回仅覆盖其内容的子读取器。
     * @returns 以序列内容为输入、游标从零开始的读取器。
     */
    public readSequence(): DerReader {
        const element = this.readElement();
        if (element.tag !== 0x30)
            throw new Error("DER 元素不是 SEQUENCE。");
        return new DerReader(element.value);
    }
    /**
     * 读取非负、最短编码的 INTEGER。
     * @returns 由大端序内容解码出的非负大整数。
     */
    public readInteger(): bigint {
        const element = this.readElement();
        if (element.tag !== 0x02)
            throw new Error("DER 元素不是 INTEGER。");
        const content = element.value;
        if (content.length === 0)
            throw new Error("DER INTEGER 内容为空。");
        if ((content[0] & 0x80) !== 0)
            throw new Error("DER INTEGER 不能为负数。");
        if (content.length > 1 && content[0] === 0 && (content[1] & 0x80) === 0) {
            throw new Error("DER INTEGER 不是最短编码。");
        }
        return bytesToBigInt(content);
    }
    /**
     * 读取 OCTET STRING，返回内容副本。
     * @returns 不含标签和长度字段的独立字节数组。
     */
    public readOctetString(): Uint8Array {
        const element = this.readElement();
        if (element.tag !== 0x04)
            throw new Error("DER 元素不是 OCTET STRING。");
        return new Uint8Array(element.value);
    }
    /**
     * 读取 BIT STRING（要求未使用位清零）。
     * @returns 比特串的字节数据及末字节中未使用的位数。
     */
    public readBitString(): DerBitString {
        const element = this.readElement();
        if (element.tag !== 0x03)
            throw new Error("DER 元素不是 BIT STRING。");
        return decodeBitStringContent(element.value);
    }
    /** 读取并校验 DER NULL。 */
    public readNull(): void {
        const element = this.readElement();
        if (element.tag !== 0x05 || element.value.length !== 0) {
            throw new Error("DER 元素不是 NULL。");
        }
    }
    /**
     * 读取 OBJECT IDENTIFIER 并返回点分十进制字符串。
     * @returns 用点号分隔十进制分量的对象标识符。
     */
    public readObjectIdentifier(): string {
        const element = this.readElement();
        if (element.tag !== 0x06)
            throw new Error("DER 元素不是 OBJECT IDENTIFIER。");
        return decodeOidContent(element.value);
    }
    /**
     * 读取上下文特定标签 `[tagNumber]`。
     * `constructed` 未指定时接受任意形式，指定后要求与编码一致。
     * @param tagNumber 期望的上下文标签号（0 到 30）。
     * @param constructed 可选的构造形式约束。
     * @returns 读取到的 DER 元素。
     * @throws {RangeError} 标签号越界时抛出。
     * @throws {Error} 标签不匹配或构造标志不符时抛出。
     */
    public readContext(tagNumber: number, constructed?: boolean): DerElement {
        if (!Number.isInteger(tagNumber) || tagNumber < 0 || tagNumber > 30) {
            throw new RangeError("DER 上下文标签号必须是 0..30 的整数。");
        }
        const element = this.readElement();
        if ((element.tag & 0xc0) !== 0x80 || (element.tag & 0x1f) !== tagNumber) {
            throw new Error(`DER 元素不是上下文标签 [${tagNumber}]。`);
        }
        const isConstructed = (element.tag & 0x20) !== 0;
        if (constructed !== undefined && isConstructed !== constructed) {
            throw new Error(`DER 上下文标签 [${tagNumber}] 的 constructed 标志不符合预期。`);
        }
        return element;
    }
    /** 确认当前读取范围内已无剩余字节。 */
    public expectEnd(): void {
        if (this.cursor !== this.endOffset)
            throw new Error("DER 数据末尾存在多余内容。");
    }
}
// ---------------------------------------------------------------------------
// ASN.1 结构与 OID 常量
// ---------------------------------------------------------------------------
const OID_RSA_ENCRYPTION = "1.2.840.113549.1.1.1";
const OID_DSA = "1.2.840.10040.4.1";
const OID_PRIME_FIELD = "1.2.840.10045.1.1";
const OID_EC_PUBLIC_KEY = "1.2.840.10045.2.1";
const OID_PBES2 = "1.2.840.113549.1.5.13";
const OID_PBKDF2 = "1.2.840.113549.1.5.12";
const OID_SCRYPT = "1.3.6.1.4.1.11591.4.11";
const OID_HMAC_SHA1 = "1.2.840.113549.2.7";
const OID_HMAC_SHA256 = "1.2.840.113549.2.9";
const OID_HMAC_SHA384 = "1.2.840.113549.2.11";
const OID_HMAC_SHA512 = "1.2.840.113549.2.12";
const OID_AES_128_CBC = "2.16.840.1.101.3.4.1.2";
const OID_AES_192_CBC = "2.16.840.1.101.3.4.1.22";
const OID_AES_256_CBC = "2.16.840.1.101.3.4.1.42";
const OID_DES_EDE3_CBC = "1.2.840.113549.3.7";
const OID_RC2_CBC = "1.2.840.113549.3.2";
// PKCS#5 v1.5 定义的 PBES1 口令加密算法对象标识符。
const OID_PBE_MD2_DES_CBC = "1.2.840.113549.1.5.1";
const OID_PBE_MD5_DES_CBC = "1.2.840.113549.1.5.3";
const OID_PBE_MD2_RC2_CBC = "1.2.840.113549.1.5.4";
const OID_PBE_MD5_RC2_CBC = "1.2.840.113549.1.5.6";
const OID_PBE_SHA1_DES_CBC = "1.2.840.113549.1.5.10";
const OID_PBE_SHA1_RC2_CBC = "1.2.840.113549.1.5.11";
// PKCS#12 规范定义的 PBE 口令加密算法对象标识符。
const OID_PBE_SHA1_RC4_128 = "1.2.840.113549.1.12.1.1";
const OID_PBE_SHA1_RC4_40 = "1.2.840.113549.1.12.1.2";
const OID_PBE_SHA1_3DES = "1.2.840.113549.1.12.1.3";
const OID_PBE_SHA1_2DES = "1.2.840.113549.1.12.1.4";
const OID_PBE_SHA1_RC2_128 = "1.2.840.113549.1.12.1.5";
const OID_PBE_SHA1_RC2_40 = "1.2.840.113549.1.12.1.6";
const CURVE_OID_BY_NAME: Readonly<Record<string, string>> = {
    /** P-224 命名曲线的对象标识符。 */
    "P-224": "1.3.132.0.33",
    /** P-256 命名曲线的对象标识符。 */
    "P-256": "1.2.840.10045.3.1.7",
    /** P-384 命名曲线的对象标识符。 */
    "P-384": "1.3.132.0.34",
    /** P-521 命名曲线的对象标识符。 */
    "P-521": "1.3.132.0.35"
};
const CURVE_NAME_BY_OID: Readonly<Record<string, string>> = {
    /** 将该对象标识符解析为 P-224 曲线。 */
    "1.3.132.0.33": "P-224",
    /** 将该对象标识符解析为 P-256 曲线。 */
    "1.2.840.10045.3.1.7": "P-256",
    /** 将该对象标识符解析为 P-384 曲线。 */
    "1.3.132.0.34": "P-384",
    /** 将该对象标识符解析为 P-521 曲线。 */
    "1.3.132.0.35": "P-521"
};
const DEFAULT_PBKDF2_ITERATIONS = 100000;
const AES_BLOCK_SIZE = 16;
const DES_BLOCK_SIZE = 8;
/**
 * PBES2 中 PBKDF2 可用的 HMAC 伪随机函数哈希名称。
 */
type Pbkdf2PrfHash = "SHA-1" | "SHA-256" | "SHA-384" | "SHA-512";
/**
 * 对称加密算法的内部参数规格。
 */
interface CipherSpec {
    /**
     * 规范化后的算法配置名称。
     */
    readonly name: Pbes2Cipher;
    /**
     * 对称密钥所需字节长度。
     */
    readonly keyLength: number;
    /**
     * 初始化向量所需字节长度。
     */
    readonly ivLength: 8 | 16;
    /**
     * CBC 分组字节大小。
     */
    readonly blockSize: 8 | 16;
    /**
     * 底层分组密码实现类别。
     */
    readonly kind: "aes" | "des3" | "rc2";
    /**
     * PBES2 中标识该算法的 OBJECT IDENTIFIER。
     */
    readonly pbes2Oid: string;
    /**
     * 传统 OpenSSL PEM `DEK-Info` 头部使用的算法名称。
     */
    readonly legacyName: string;
    /**
     * RC2 默认有效密钥位数；仅 RC2 规格提供。
     */
    readonly rc2EffectiveBits?: number;
}
const CIPHER_SPECS: Readonly<Record<Pbes2Cipher, CipherSpec>> = {
    /** AES-128-CBC 的密钥、分组和编码参数。 */
    "aes-128-cbc": {
        /** 规范化后的算法配置名称。 */
        name: "aes-128-cbc",
        /** 对称密钥所需字节长度。 */
        keyLength: 16,
        /** 初始化向量所需字节长度。 */
        ivLength: 16,
        /** CBC 分组字节大小。 */
        blockSize: 16,
        /** 底层分组密码实现类别。 */
        kind: "aes",
        /** PBES2 中标识该算法的 OBJECT IDENTIFIER。 */
        pbes2Oid: OID_AES_128_CBC,
        /** 传统 OpenSSL PEM `DEK-Info` 头部使用的算法名称。 */
        legacyName: "AES-128-CBC"
    },
    /** AES-192-CBC 的密钥、分组和编码参数。 */
    "aes-192-cbc": {
        /** 规范化后的算法配置名称。 */
        name: "aes-192-cbc",
        /** 对称密钥所需字节长度。 */
        keyLength: 24,
        /** 初始化向量所需字节长度。 */
        ivLength: 16,
        /** CBC 分组字节大小。 */
        blockSize: 16,
        /** 底层分组密码实现类别。 */
        kind: "aes",
        /** PBES2 中标识该算法的 OBJECT IDENTIFIER。 */
        pbes2Oid: OID_AES_192_CBC,
        /** 传统 OpenSSL PEM `DEK-Info` 头部使用的算法名称。 */
        legacyName: "AES-192-CBC"
    },
    /** AES-256-CBC 的密钥、分组和编码参数。 */
    "aes-256-cbc": {
        /** 规范化后的算法配置名称。 */
        name: "aes-256-cbc",
        /** 对称密钥所需字节长度。 */
        keyLength: 32,
        /** 初始化向量所需字节长度。 */
        ivLength: 16,
        /** CBC 分组字节大小。 */
        blockSize: 16,
        /** 底层分组密码实现类别。 */
        kind: "aes",
        /** PBES2 中标识该算法的 OBJECT IDENTIFIER。 */
        pbes2Oid: OID_AES_256_CBC,
        /** 传统 OpenSSL PEM `DEK-Info` 头部使用的算法名称。 */
        legacyName: "AES-256-CBC"
    },
    /** DES-EDE3-CBC 的密钥、分组和编码参数。 */
    "des-ede3-cbc": {
        /** 规范化后的算法配置名称。 */
        name: "des-ede3-cbc",
        /** 对称密钥所需字节长度。 */
        keyLength: 24,
        /** 初始化向量所需字节长度。 */
        ivLength: 8,
        /** CBC 分组字节大小。 */
        blockSize: 8,
        /** 底层分组密码实现类别。 */
        kind: "des3",
        /** PBES2 中标识该算法的 OBJECT IDENTIFIER。 */
        pbes2Oid: OID_DES_EDE3_CBC,
        /** 传统 OpenSSL PEM `DEK-Info` 头部使用的算法名称。 */
        legacyName: "DES-EDE3-CBC"
    },
    /** RC2-CBC 的密钥、分组和编码参数。 */
    "rc2-cbc": {
        /** 规范化后的算法配置名称。 */
        name: "rc2-cbc",
        /** 对称密钥所需字节长度。 */
        keyLength: 16,
        /** 初始化向量所需字节长度。 */
        ivLength: 8,
        /** CBC 分组字节大小。 */
        blockSize: 8,
        /** 底层分组密码实现类别。 */
        kind: "rc2",
        /** PBES2 中标识该算法的 OBJECT IDENTIFIER。 */
        pbes2Oid: OID_RC2_CBC,
        /** 传统 OpenSSL PEM `DEK-Info` 头部使用的算法名称。 */
        legacyName: "RC2-CBC",
        /** RC2 默认有效密钥位数；仅 RC2 规格提供。 */
        rc2EffectiveBits: 128
    }
};
const PBES2_CIPHER_BY_OID: Readonly<Record<string, CipherSpec>> = {
    /** 按对象标识符查找 AES-128-CBC 的算法规格。 */
    [OID_AES_128_CBC]: CIPHER_SPECS["aes-128-cbc"],
    /** 按对象标识符查找 AES-192-CBC 的算法规格。 */
    [OID_AES_192_CBC]: CIPHER_SPECS["aes-192-cbc"],
    /** 按对象标识符查找 AES-256-CBC 的算法规格。 */
    [OID_AES_256_CBC]: CIPHER_SPECS["aes-256-cbc"],
    /** 按对象标识符查找 DES-EDE3-CBC 的算法规格。 */
    [OID_DES_EDE3_CBC]: CIPHER_SPECS["des-ede3-cbc"],
    /** 按对象标识符查找 RC2-CBC 的算法规格。 */
    [OID_RC2_CBC]: CIPHER_SPECS["rc2-cbc"]
};
/**
 * 内部 PBES1 / PKCS#12 使用的密钥派生函数类别。
 */
type PbeKdfKind = "pbes1-md2" | "pbes1-md5" | "pbes1-sha1" | "pkcs12-sha1";
/**
 * 内部旧式 PBE 使用的对称密码类别。
 */
type PbeCipherKind = "des-cbc" | "des3-cbc" | "rc2-cbc" | "rc4";
/**
 * PBES1 / PKCS#12 PBE 算法的内部规格。
 */
interface PbeAlgorithmSpec {
    /**
     * OpenSSL 风格的规范化算法名称。
     */
    readonly name: Pbes1Algorithm;
    /**
     * 算法对应的 ASN.1 OBJECT IDENTIFIER。
     */
    readonly oid: string;
    /**
     * 关联的密钥派生函数类别。
     */
    readonly kdf: PbeKdfKind;
    /**
     * 关联的对称加密算法类别。
     */
    readonly cipher: PbeCipherKind;
    /**
     * 对称密钥字节长度。
     */
    readonly keyLength: number;
    /**
     * 初始化向量字节长度；流密码为 0。
     */
    readonly ivLength: number;
    /**
     * 分组密码的块大小（字节）。
     */
    readonly blockSize: number;
    /**
     * RC2 的有效密钥位数；仅 RC2 规格提供。
     */
    readonly rc2EffectiveBits?: number;
}
const PBE_MD2_DES_CBC: PbeAlgorithmSpec = {
    /** OpenSSL 风格的规范化算法名称。 */
    name: "pbeWithMD2AndDES-CBC",
    /** 算法对应的 ASN.1 OBJECT IDENTIFIER。 */
    oid: OID_PBE_MD2_DES_CBC,
    /** 关联的密钥派生函数类别。 */
    kdf: "pbes1-md2",
    /** 关联的对称加密算法类别。 */
    cipher: "des-cbc",
    /** 对称密钥字节长度。 */
    keyLength: 8,
    /** 初始化向量字节长度；流密码为 0。 */
    ivLength: 8,
    /** 分组密码的块大小（字节）。 */
    blockSize: 8
};
const PBE_MD2_RC2_CBC: PbeAlgorithmSpec = {
    /** OpenSSL 风格的规范化算法名称。 */
    name: "pbeWithMD2AndRC2-CBC",
    /** 算法对应的 ASN.1 OBJECT IDENTIFIER。 */
    oid: OID_PBE_MD2_RC2_CBC,
    /** 关联的密钥派生函数类别。 */
    kdf: "pbes1-md2",
    /** 关联的对称加密算法类别。 */
    cipher: "rc2-cbc",
    /** 对称密钥字节长度。 */
    keyLength: 8,
    /** 初始化向量字节长度；流密码为 0。 */
    ivLength: 8,
    /** 分组密码的块大小（字节）。 */
    blockSize: 8,
    /** RC2 的有效密钥位数；仅 RC2 规格提供。 */
    rc2EffectiveBits: 64
};
const PBE_MD5_DES_CBC: PbeAlgorithmSpec = {
    /** OpenSSL 风格的规范化算法名称。 */
    name: "pbeWithMD5AndDES-CBC",
    /** 算法对应的 ASN.1 OBJECT IDENTIFIER。 */
    oid: OID_PBE_MD5_DES_CBC,
    /** 关联的密钥派生函数类别。 */
    kdf: "pbes1-md5",
    /** 关联的对称加密算法类别。 */
    cipher: "des-cbc",
    /** 对称密钥字节长度。 */
    keyLength: 8,
    /** 初始化向量字节长度；流密码为 0。 */
    ivLength: 8,
    /** 分组密码的块大小（字节）。 */
    blockSize: 8
};
const PBE_SHA1_DES_CBC: PbeAlgorithmSpec = {
    /** OpenSSL 风格的规范化算法名称。 */
    name: "pbeWithSHA1AndDES-CBC",
    /** 算法对应的 ASN.1 OBJECT IDENTIFIER。 */
    oid: OID_PBE_SHA1_DES_CBC,
    /** 关联的密钥派生函数类别。 */
    kdf: "pbes1-sha1",
    /** 关联的对称加密算法类别。 */
    cipher: "des-cbc",
    /** 对称密钥字节长度。 */
    keyLength: 8,
    /** 初始化向量字节长度；流密码为 0。 */
    ivLength: 8,
    /** 分组密码的块大小（字节）。 */
    blockSize: 8
};
const PBE_MD5_RC2_CBC: PbeAlgorithmSpec = {
    /** OpenSSL 风格的规范化算法名称。 */
    name: "pbeWithMD5AndRC2-CBC",
    /** 算法对应的 ASN.1 OBJECT IDENTIFIER。 */
    oid: OID_PBE_MD5_RC2_CBC,
    /** 关联的密钥派生函数类别。 */
    kdf: "pbes1-md5",
    /** 关联的对称加密算法类别。 */
    cipher: "rc2-cbc",
    /** 对称密钥字节长度。 */
    keyLength: 8,
    /** 初始化向量字节长度；流密码为 0。 */
    ivLength: 8,
    /** 分组密码的块大小（字节）。 */
    blockSize: 8,
    /** RC2 的有效密钥位数；仅 RC2 规格提供。 */
    rc2EffectiveBits: 64
};
const PBE_SHA1_RC2_CBC: PbeAlgorithmSpec = {
    /** OpenSSL 风格的规范化算法名称。 */
    name: "pbeWithSHA1AndRC2-CBC",
    /** 算法对应的 ASN.1 OBJECT IDENTIFIER。 */
    oid: OID_PBE_SHA1_RC2_CBC,
    /** 关联的密钥派生函数类别。 */
    kdf: "pbes1-sha1",
    /** 关联的对称加密算法类别。 */
    cipher: "rc2-cbc",
    /** 对称密钥字节长度。 */
    keyLength: 8,
    /** 初始化向量字节长度；流密码为 0。 */
    ivLength: 8,
    /** 分组密码的块大小（字节）。 */
    blockSize: 8,
    /** RC2 的有效密钥位数；仅 RC2 规格提供。 */
    rc2EffectiveBits: 64
};
const PBE_SHA1_3DES_CBC: PbeAlgorithmSpec = {
    /** OpenSSL 风格的规范化算法名称。 */
    name: "pbeWithSHAAnd3-KeyTripleDES-CBC",
    /** 算法对应的 ASN.1 OBJECT IDENTIFIER。 */
    oid: OID_PBE_SHA1_3DES,
    /** 关联的密钥派生函数类别。 */
    kdf: "pkcs12-sha1",
    /** 关联的对称加密算法类别。 */
    cipher: "des3-cbc",
    /** 对称密钥字节长度。 */
    keyLength: 24,
    /** 初始化向量字节长度；流密码为 0。 */
    ivLength: 8,
    /** 分组密码的块大小（字节）。 */
    blockSize: 8
};
const PBE_SHA1_2DES_CBC: PbeAlgorithmSpec = {
    /** OpenSSL 风格的规范化算法名称。 */
    name: "pbeWithSHAAnd2-KeyTripleDES-CBC",
    /** 算法对应的 ASN.1 OBJECT IDENTIFIER。 */
    oid: OID_PBE_SHA1_2DES,
    /** 关联的密钥派生函数类别。 */
    kdf: "pkcs12-sha1",
    /** 关联的对称加密算法类别。 */
    cipher: "des3-cbc",
    /** 对称密钥字节长度。 */
    keyLength: 16,
    /** 初始化向量字节长度；流密码为 0。 */
    ivLength: 8,
    /** 分组密码的块大小（字节）。 */
    blockSize: 8
};
const PBE_SHA1_RC2_128_CBC: PbeAlgorithmSpec = {
    /** OpenSSL 风格的规范化算法名称。 */
    name: "pbeWithSHAAnd128BitRC2-CBC",
    /** 算法对应的 ASN.1 OBJECT IDENTIFIER。 */
    oid: OID_PBE_SHA1_RC2_128,
    /** 关联的密钥派生函数类别。 */
    kdf: "pkcs12-sha1",
    /** 关联的对称加密算法类别。 */
    cipher: "rc2-cbc",
    /** 对称密钥字节长度。 */
    keyLength: 16,
    /** 初始化向量字节长度；流密码为 0。 */
    ivLength: 8,
    /** 分组密码的块大小（字节）。 */
    blockSize: 8,
    /** RC2 的有效密钥位数；仅 RC2 规格提供。 */
    rc2EffectiveBits: 128
};
const PBE_SHA1_RC2_40_CBC: PbeAlgorithmSpec = {
    /** OpenSSL 风格的规范化算法名称。 */
    name: "pbeWithSHAAnd40BitRC2-CBC",
    /** 算法对应的 ASN.1 OBJECT IDENTIFIER。 */
    oid: OID_PBE_SHA1_RC2_40,
    /** 关联的密钥派生函数类别。 */
    kdf: "pkcs12-sha1",
    /** 关联的对称加密算法类别。 */
    cipher: "rc2-cbc",
    /** 对称密钥字节长度。 */
    keyLength: 5,
    /** 初始化向量字节长度；流密码为 0。 */
    ivLength: 8,
    /** 分组密码的块大小（字节）。 */
    blockSize: 8,
    /** RC2 的有效密钥位数；仅 RC2 规格提供。 */
    rc2EffectiveBits: 40
};
const PBE_SHA1_RC4_128: PbeAlgorithmSpec = {
    /** OpenSSL 风格的规范化算法名称。 */
    name: "pbeWithSHAAnd128BitRC4",
    /** 算法对应的 ASN.1 OBJECT IDENTIFIER。 */
    oid: OID_PBE_SHA1_RC4_128,
    /** 关联的密钥派生函数类别。 */
    kdf: "pkcs12-sha1",
    /** 关联的对称加密算法类别。 */
    cipher: "rc4",
    /** 对称密钥字节长度。 */
    keyLength: 16,
    /** 初始化向量字节长度；流密码为 0。 */
    ivLength: 0,
    /** 分组密码的块大小（字节）。 */
    blockSize: 1
};
const PBE_SHA1_RC4_40: PbeAlgorithmSpec = {
    /** OpenSSL 风格的规范化算法名称。 */
    name: "pbeWithSHAAnd40BitRC4",
    /** 算法对应的 ASN.1 OBJECT IDENTIFIER。 */
    oid: OID_PBE_SHA1_RC4_40,
    /** 关联的密钥派生函数类别。 */
    kdf: "pkcs12-sha1",
    /** 关联的对称加密算法类别。 */
    cipher: "rc4",
    /** 对称密钥字节长度。 */
    keyLength: 5,
    /** 初始化向量字节长度；流密码为 0。 */
    ivLength: 0,
    /** 分组密码的块大小（字节）。 */
    blockSize: 1
};
const PBE_ALGORITHM_SPECS: readonly PbeAlgorithmSpec[] = [
    PBE_MD2_DES_CBC,
    PBE_MD2_RC2_CBC,
    PBE_MD5_DES_CBC,
    PBE_SHA1_DES_CBC,
    PBE_MD5_RC2_CBC,
    PBE_SHA1_RC2_CBC,
    PBE_SHA1_3DES_CBC,
    PBE_SHA1_2DES_CBC,
    PBE_SHA1_RC2_128_CBC,
    PBE_SHA1_RC2_40_CBC,
    PBE_SHA1_RC4_128,
    PBE_SHA1_RC4_40
];
const PBE_ALGORITHM_BY_OID: Readonly<Record<string, PbeAlgorithmSpec>> = Object.fromEntries(PBE_ALGORITHM_SPECS.map(
    /**
     * 生成对象标识符索引项。
     * @param spec 口令加密算法规格。
     * @returns 以 OID 为键的键值对。
     */
    (spec) => [spec.oid, spec]
));
const PBE_ALGORITHM_BY_NAME: Readonly<Record<string, PbeAlgorithmSpec>> = Object.fromEntries(PBE_ALGORITHM_SPECS.map(
    /**
     * 生成名称索引项。
     * @param spec 口令加密算法规格。
     * @returns 以小写算法名为键的键值对。
     */
    (spec) => [spec.name.toLowerCase(), spec]
));
/**
 * 解析后的 ASN.1 AlgorithmIdentifier 结构与参数。
 */
interface AlgorithmIdentifierValue {
    /**
     * 算法 OBJECT IDENTIFIER。
     */
    readonly oid: string;
    /**
     * 算法参数 DER 元素；省略时为 null。
     */
    readonly params: DerElement | null;
}
/**
 * 解析后的命名曲线描述。
 */
interface ResolvedCurve {
    /**
     * 规范化曲线名称。
     */
    readonly name: string;
    /**
     * 曲线对应的 OBJECT IDENTIFIER。
     */
    readonly oid: string;
    /**
     * 完整的椭圆曲线数学参数。
     */
    readonly params: ECCurveParameters;
}
/**
 * 补齐默认值并校验后的密钥导入选项。
 */
interface NormalizedImportOptions {
    /**
     * 解密私钥时使用的可选口令。
     */
    readonly passphrase?: Passphrase;
    /**
     * 规范化后的期望导入格式。
     */
    readonly format: ImportKeyFormat;
    /**
     * 导入 EC 密钥后应构造的实例用途类型。
     */
    readonly ecKeyType: EcKeyKind;
    /**
     * 可选的外部曲线约束或 SEC1 曲线补充信息。
     */
    readonly curve?: string;
    /**
     * 可选的传统 OpenSSL PEM 摘要算法约束。
     */
    readonly legacyDigest?: LegacyPemDigest;
}
/**
 * 规范化后的 PBES2 密钥派生函数参数。
 */
type NormalizedPbes2Kdf = {
    /**
     * 使用 PBKDF2 派生密钥。
     */
    readonly kind: "pbkdf2";  
    /**
     * PBKDF2 迭代次数。
     */
    readonly iterations: number;
} | {
    /**
     * 使用 scrypt 派生密钥。
     */
    readonly kind: "scrypt";
    /**
     * 已校验的 scrypt 成本参数 N。
     */
    readonly cost: number;
    /**
     * 已校验的 scrypt 块大小参数 r。
     */
    readonly blockSize: number;
    /**
     * 已校验的 scrypt 并行化参数 p。
     */
    readonly parallelization: number;
};
/**
 * 补齐默认值后的 PBES2 加密参数。
 */
interface NormalizedPbes2Options {
    /**
     * 选中的对称算法内部规格。
     */
    readonly spec: CipherSpec;
    /**
     * 规范化后的对称算法名称。
     */
    readonly cipher: Pbes2Cipher;
    /**
     * 实际采用的对称密钥字节长度。
     */
    readonly keyLength: number;
    /**
     * 实际采用的初始化向量字节长度。
     */
    readonly ivLength: 8 | 16;
    /**
     * RC2 可选有效密钥位数。
     */
    readonly rc2EffectiveBits?: number;
    /**
     * 选中的密钥派生函数及其参数。
     */
    readonly kdf: NormalizedPbes2Kdf;
    /**
     * 已校验或生成的盐值字节。
     */
    readonly salt: Uint8Array;
    /**
     * 已校验或生成的初始化向量字节。
     */
    readonly iv: Uint8Array;
}
/**
 * 读取一个顶层 DER SEQUENCE，并确认序列之外没有尾随数据。
 * @param der 完整 DER 编码字节。
 * @returns 仅覆盖 SEQUENCE 内容的读取器。
 */
function readTopLevelSequence(der: Uint8Array): DerReader {
    const reader = new DerReader(der);
    const sequence = reader.readSequence();
    reader.expectEnd();
    return sequence;
}
/**
 * 读取顶层 DER SEQUENCE 的直接子元素列表。
 * @param der 完整 DER 编码字节。
 * @returns 按编码顺序排列的顶层子元素。
 */
function collectTopLevelChildren(der: Uint8Array): DerElement[] {
    const sequence = readTopLevelSequence(der);
    const children: DerElement[] = [];
    while (sequence.hasMore())
        children.push(sequence.readElement());
    return children;
}
/**
 * 将算法 OID 与可选参数编码为 DER AlgorithmIdentifier SEQUENCE。
 * @param oid 算法 OBJECT IDENTIFIER。
 * @param params 可选的已编码算法参数字节。
 * @returns 完整的 DER AlgorithmIdentifier。
 */
function encodeAlgorithmIdentifier(oid: string, params?: Uint8Array): Uint8Array {
    const writer = new DerWriter().writeObjectIdentifier(oid);
    if (params !== undefined)
        writer.writeRaw(params);
    return new DerWriter().writeSequence(writer).toBytes();
}
/**
 * 从读取器当前位置解析一个 DER AlgorithmIdentifier。
 * @param reader 当前 DER 读取器。
 * @returns 算法 OID 与可选的原始参数 DER 元素。
 */
function readAlgorithmIdentifier(reader: DerReader): AlgorithmIdentifierValue {
    const sequence = reader.readSequence();
    const oid = sequence.readObjectIdentifier();
    const params = sequence.hasMore() ? sequence.readElement() : null;
    sequence.expectEnd();
    return {
        /** 算法 OBJECT IDENTIFIER。 */
        oid,
        /** 算法参数 DER 元素；省略时为 null。 */
        params
    };
}
/**
 * 断言算法参数为空或省略，适用于参数应为 ASN.1 NULL 的算法。
 * @param params 解析出的参数元素或 null。
 * @param label 用于错误信息的算法名称。
 * @throws {Error} 参数不是 NULL 且未省略时抛出。
 */
function assertNullAlgorithmParams(params: DerElement | null, label: string): void {
    if (params === null)
        return;
    if (params.tag === 0x05 && params.value.length === 0)
        return;
    throw new Error(`${label} 的算法参数必须为 NULL 或省略。`);
}
/**
 * 将解析出的 DER 元素重新编码为原始标签—长度—内容字节。
 * @param element 待重新编码的 DER 元素。
 * @returns 完整 DER 编码。
 */
function encodeRawDerElement(element: DerElement): Uint8Array {
    return concatBytes(Uint8Array.of(element.tag), encodeDerLength(element.value.length), element.value);
}
/**
 * 将 PKCS#8 属性编码为 `SEQUENCE { oid, SET OF values }`。
 * @param attribute 待编码的属性对象。
 * @returns 完整 DER 属性编码。
 * @throws {TypeError} 属性对象、OID 或值列表类型无效时抛出。
 * @throws {Error} 属性值不是单个完整 DER 元素时抛出。
 */
function encodePkcs8Attribute(attribute: Pkcs8Attribute): Uint8Array {
    if (attribute === null || typeof attribute !== "object") {
        throw new TypeError("PKCS#8 attribute 必须是对象。");
    }
    if (typeof attribute.oid !== "string")
        throw new TypeError("PKCS#8 attribute.oid 必须是字符串。");
    if (!Array.isArray(attribute.values))
        throw new TypeError("PKCS#8 attribute.values 必须是数组。");
    const values = attribute.values.map(
        /**
         * 检查属性值是否恰好包含一个 DER 元素。
         * @param value 待校验的属性值。
         * @param index 属性值下标，用于定位异常。
         * @returns 校验通过的原字节数组。
         */
        (value, index) => {
            ensureUint8Array(value, `attributes.values[${index}]`);
            const reader = new DerReader(value);
            reader.readElement();
            reader.expectEnd();
            return value;
        }
    );
    const valuesSet = new DerWriter().writeElement(0x31, concatBytes(...values)).toBytes();
    return new DerWriter().writeSequence(new DerWriter().writeObjectIdentifier(attribute.oid), valuesSet).toBytes();
}
/**
 * 读取 PKCS#8 可选 `attributes [0]` 与 version 1 的 `publicKey [1]` 字段。
 * @param sequence 正在解析的 PKCS#8 主体读取器。
 * @param version 已读取的 PKCS#8 版本号。
 * @returns 解析出的属性列表与可选公钥比特串内容。
 * @throws {Error} 属性 SET 标签错误、版本不允许公钥或未使用位非零时抛出。
 */
function readPkcs8OptionalFields(sequence: DerReader, version: bigint): {
    /**
     * 解析出的 PKCS#8 属性数组。
     */
    attributes: Pkcs8Attribute[];  
    /**
     * 可选的 version 1 公钥比特串内容。
     */
    publicKey?: Uint8Array;
} {
    const attributes: Pkcs8Attribute[] = [];
    let publicKey: Uint8Array | undefined;
    if (sequence.hasMore() && sequence.peekTag() === 0xa0) {
        const wrapper = sequence.readContext(0, true);
        const attrsReader = new DerReader(wrapper.value);
        while (attrsReader.hasMore()) {
            const attributeReader = attrsReader.readSequence();
            const oid = attributeReader.readObjectIdentifier();
            const valuesElement = attributeReader.readElement();
            if (valuesElement.tag !== 0x31) {
                throw new Error("PKCS#8 Attribute values 必须是 SET（0x31）。");
            }
            const valuesReader = new DerReader(valuesElement.value);
            const values: Uint8Array[] = [];
            while (valuesReader.hasMore()) {
                values.push(encodeRawDerElement(valuesReader.readElement()));
            }
            attributeReader.expectEnd();
            attributes.push({
                /** Attribute type OID（点分十进制）。 */
                oid,
                /** AttributeValue 列表，每项为完整 DER 元素（标签 + 长度 + 内容）。 */
                values
            });
        }
    }
    if (sequence.hasMore()) {
        const nextTag = sequence.peekTag();
        if (nextTag === 0x81 || nextTag === 0xa1) {
            if (version !== 1n) {
                throw new Error("PKCS#8 version 0 不允许出现 publicKey [1]。");
            }
            let bitString: DerBitString;
            if (nextTag === 0x81) {
                const element = sequence.readElement();
                bitString = decodeBitStringContent(element.value);
            }
            else {
                const wrapper = sequence.readContext(1, true);
                const inner = new DerReader(wrapper.value);
                bitString = inner.readBitString();
                inner.expectEnd();
            }
            if (bitString.unusedBits !== 0) {
                throw new Error("PKCS#8 publicKey [1] 的未使用位数必须为 0。");
            }
            publicKey = bitString.bytes;
        }
    }
    return publicKey === undefined ? {
        /** 解析出的 PKCS#8 属性数组。 */
        attributes
    } : {
        /** 解析出的 PKCS#8 属性数组。 */
        attributes,
        /** 可选的 version 1 公钥比特串内容。 */
        publicKey
    };
}
/**
 * 将算法标识与内部私钥数据封装为 PKCS#8 PrivateKeyInfo / OneAsymmetricKey。
 * @param algorithm 已编码的算法标识 DER。
 * @param privateKeyData 放入 OCTET STRING 的内部私钥结构字节。
 * @param pkcs8 可选的 PKCS#8 版本、属性与公钥编码选项。
 * @returns 完整的 PKCS#8 DER 字节。
 * @throws {TypeError} PKCS#8 选项结构无效时抛出。
 * @throws {RangeError} 版本号或版本 0 与公钥组合无效时抛出。
 */
function buildPkcs8Envelope(algorithm: Uint8Array, privateKeyData: Uint8Array, pkcs8?: Pkcs8EncodeOptions): Uint8Array {
    if (pkcs8 !== undefined && (pkcs8 === null || typeof pkcs8 !== "object")) {
        throw new TypeError("pkcs8 选项必须是对象。");
    }
    const attrsInput = pkcs8?.attributes;
    const attributes: readonly Pkcs8Attribute[] = attrsInput ?? [];
    if (!Array.isArray(attributes))
        throw new TypeError("pkcs8.attributes 必须是数组。");
    const publicKey = pkcs8?.publicKey;
    if (publicKey !== undefined)
        ensureUint8Array(publicKey, "pkcs8.publicKey");
    let version = pkcs8?.version;
    if (version === undefined) {
        version = attributes.length > 0 || publicKey !== undefined ? 1 : 0;
    }
    if (version !== 0 && version !== 1) {
        throw new RangeError("pkcs8.version 必须是 0 或 1。");
    }
    if (version === 0 && publicKey !== undefined) {
        throw new RangeError("PKCS#8 version 0 不允许 publicKey [1]。");
    }
    const writer = new DerWriter()
        .writeInteger(version)
        .writeRaw(algorithm)
        .writeOctetString(privateKeyData);
    if (attributes.length > 0) {
        const encodedAttributes = attributes.map(encodePkcs8Attribute);
        writer.writeContext(0, concatBytes(...encodedAttributes), true);
    }
    if (publicKey !== undefined) {
        writer.writeContext(1, concatBytes(Uint8Array.of(0), publicKey), false);
    }
    return new DerWriter().writeSequence(writer).toBytes();
}
/**
 * 解析显式 ECParameters SEQUENCE，并与内置标准曲线参数逐一匹配。
 * @param element 显式 EC 参数的 DER 元素。
 * @returns 匹配到的内置命名曲线。
 * @throws {Error} 参数结构、域、辅因子、基点或曲线数值不受支持时抛出。
 */
function resolveCurveFromExplicitParameters(element: DerElement): ResolvedCurve {
    const reader = new DerReader(element.value);
    const version = reader.readInteger();
    if (version !== 1n)
        throw new Error("显式 ECParameters 版本必须为 1。");
    const field = reader.readSequence();
    const fieldType = field.readObjectIdentifier();
    if (fieldType !== OID_PRIME_FIELD) {
        throw new Error(`不支持的 EC 有限域类型 OID：“${fieldType}”。`);
    }
    const p = field.readInteger();
    field.expectEnd();
    const curveSequence = reader.readSequence();
    const a = bytesToBigInt(curveSequence.readOctetString());
    const b = bytesToBigInt(curveSequence.readOctetString());
    if (curveSequence.hasMore()) {
        // 可选 seed，不参与曲线运算，仅校验编码后忽略。
        curveSequence.readBitString();
    }
    curveSequence.expectEnd();
    const base = reader.readOctetString();
    const order = reader.readInteger();
    const cofactor = reader.hasMore() ? reader.readInteger() : 1n;
    reader.expectEnd();
    if (cofactor !== 1n)
        throw new Error("仅支持辅因子为 1 的素数域 EC 曲线。");
    if (p <= 3n)
        throw new Error("显式 ECParameters 的素数 p 无效。");
    const fieldBytes = Math.ceil(p.toString(2).length / 8);
    if (base.length !== 1 + 2 * fieldBytes || base[0] !== 0x04) {
        throw new Error("显式 ECParameters 的基点必须使用未压缩点编码。");
    }
    const gx = bytesToBigInt(base.subarray(1, 1 + fieldBytes));
    const gy = bytesToBigInt(base.subarray(1 + fieldBytes));
    for (const curveName of Object.keys(CURVE_OID_BY_NAME)) {
        let candidate: ResolvedCurve;
        try {
            candidate = resolveCurve(curveName);
        }
        catch {
            // 当前运行环境的 ec.ts 可能尚未实现 P-521，跳过不支持的候选曲线。
            continue;
        }
        const params = candidate.params;
        if (params.p === p && params.a === a && params.b === b &&
            params.n === order && params.gx === gx && params.gy === gy) {
            return candidate;
        }
    }
    throw new Error("不支持的显式 ECParameters：参数必须与已支持的标准曲线完全匹配。");
}
/**
 * 解码 EC AlgorithmIdentifier 的命名曲线 OID 或显式 ECParameters。
 * @param element 算法参数 DER 元素或 null。
 * @returns 解析得到的命名曲线。
 * @throws {Error} 参数缺失、类型非法或曲线不受支持时抛出。
 */
function decodeEcParametersElement(element: DerElement | null): ResolvedCurve {
    if (element === null)
        throw new Error("EC 算法参数缺失。");
    if (element.tag === 0x06)
        return resolveCurveByOid(decodeOidContent(element.value));
    if (element.tag === 0x30)
        return resolveCurveFromExplicitParameters(element);
    throw new Error("EC 算法参数必须是命名曲线 OID 或显式 ECParameters SEQUENCE。");
}
/**
 * 解码 DSA AlgorithmIdentifier 中的 `SEQUENCE { p, q, g }` 参数。
 * @param element 算法参数 DER 元素或 null。
 * @returns DSA 域参数三元组。
 * @throws {Error} 参数缺失、标签错误或尾随数据存在时抛出。
 */
function decodeDsaParametersElement(element: DerElement | null): DSAParameters {
    if (element === null || element.tag !== 0x30) {
        throw new Error("DSA 算法参数必须是 SEQUENCE { p, q, g }。");
    }
    const reader = new DerReader(element.value);
    const p = reader.readInteger();
    const q = reader.readInteger();
    const g = reader.readInteger();
    reader.expectEnd();
    return {
        /** 大素数模数 p，定义了有限域乘法群。 */
        p,
        /** 整除 `p-1` 的素数 q，定义签名所在的 q 阶子群。 */
        q,
        /** q 阶子群的生成元，满足 `1 < g < p` 且 `g^q mod p = 1`。 */
        g
    };
}
/**
 * 宽松规范化曲线名称与别名，用于 PEM/DER 导入时的曲线解析。
 * @param curve 曲线名称或别名。
 * @returns 规范化的 NIST 曲线名称。
 * @throws {TypeError} 输入不是字符串时抛出。
 * @throws {RangeError} 曲线不受支持时抛出。
 */
function normalizeCurveNameLoose(curve: string): string {
    if (typeof curve !== "string")
        throw new TypeError("curve 必须是字符串。");
    const key = curve.trim().toLowerCase().replace(/[\s_-]/g, "");
    if (key === "p224" || key === "nistp224" || key === "secp224r1")
        return "P-224";
    if (key === "p256" || key === "nistp256" || key === "prime256v1" || key === "secp256r1")
        return "P-256";
    if (key === "p384" || key === "nistp384" || key === "secp384r1")
        return "P-384";
    if (key === "p521" || key === "nistp521" || key === "secp521r1")
        return "P-521";
    throw new RangeError(`不支持的椭圆曲线：“${curve}”。支持 P-224、P-256、P-384、P-521。`);
}
/**
 * 解析曲线名称，返回规范名称、OID 与完整椭圆曲线参数。
 * @param curve 曲线名称或别名。
 * @returns 解析后的曲线描述。
 * @throws {TypeError} 参数不是字符串时抛出。
 * @throws {RangeError} 曲线不受支持时抛出。
 */
function resolveCurve(curve: string): ResolvedCurve {
    const canonical = normalizeCurveNameLoose(curve);
    const params = getCurve(canonical);
    const name = String((params as {
        /**
         * 曲线参数对象中的规范名称字段。
         */
        name: unknown;
    }).name);
    const oid = CURVE_OID_BY_NAME[canonical] ?? CURVE_OID_BY_NAME[name];
    if (!oid)
        throw new RangeError(`不支持的椭圆曲线：“${curve}”。`);
    return {
        /** 规范化曲线名称。 */
        name,
        /** 曲线对应的 OBJECT IDENTIFIER。 */
        oid,
        /** 完整的椭圆曲线数学参数。 */
        params
    };
}
/**
 * 按 OBJECT IDENTIFIER 解析受支持的命名曲线。
 * @param oid 曲线 OID 字符串。
 * @returns 对应曲线的规范化描述。
 * @throws {RangeError} OID 不受支持或解析结果不一致时抛出。
 */
function resolveCurveByOid(oid: string): ResolvedCurve {
    const name = CURVE_NAME_BY_OID[oid];
    if (!name)
        throw new RangeError(`不支持的椭圆曲线 OID：“${oid}”。`);
    const resolved = resolveCurve(name);
    if (resolved.oid !== oid)
        throw new RangeError(`椭圆曲线 OID 不一致：“${oid}”。`);
    return resolved;
}
// ---------------------------------------------------------------------------
// RSA / DSA / EC 密钥结构编码
// ---------------------------------------------------------------------------
/**
 * 获取并校验可编码为 PKCS#1/PKCS#8 RSA 私钥的 CRT 参数数据。
 * @param key RSA 密钥实例。
 * @returns 含完整 CRT 参数的私钥与可选的额外素因子。
 * @throws {Error} 实例无私钥或缺少必要 CRT 参数时抛出。
 */
function getRsaPrivateEncodingData(key: RSA): {
    /**
     * 已确认含完整 CRT 参数的 RSA 私钥。
     */
    privateKey: RSAPrivateKey;
    /**
     * 可选的多素数扩展 CRT 参数。
     */
    otherPrimeInfos?: readonly RSAOtherPrimeInfo[];
} {
    if (!key.privateKey)
        throw new Error("当前 RSA 实例不包含私钥，无法导出。");
    const privateKey = key.privateKey;
    if (privateKey.p === undefined || privateKey.q === undefined ||
        privateKey.dp === undefined || privateKey.dq === undefined || privateKey.qi === undefined) {
        throw new Error("RSA 私钥缺少 CRT 参数（p、q、dp、dq、qi），无法编码为 PKCS#1 / PKCS#8 RSAPrivateKey。");
    }
    const otherPrimeInfos = privateKey.otherPrimeInfos !== undefined && privateKey.otherPrimeInfos.length > 0
        ? privateKey.otherPrimeInfos
        : undefined;
    return {
        /** 已确认含完整 CRT 参数的 RSA 私钥。 */
        privateKey,
        /** 可选的多素数扩展 CRT 参数。 */
        otherPrimeInfos
    };
}
/**
 * 将 RSA 公钥编码为 PKCS#1 `RSAPublicKey` 结构。
 * @param publicKey 包含 n、e 的 RSA 公钥。
 * @returns DER 编码的 RSAPublicKey。
 */
function encodeRsaPkcs1PublicStructure(publicKey: RSAPublicKey): Uint8Array {
    return new DerWriter().writeSequence(new DerWriter().writeInteger(publicKey.n), new DerWriter().writeInteger(publicKey.e)).toBytes();
}
/**
 * 将 RSA 私钥编码为 PKCS#1 `RSAPrivateKey`（支持双素数及多素数 version 1）。
 * @param key 含完整 CRT 参数的 RSA 实例。
 * @returns DER 编码的 RSAPrivateKey。
 * @throws {Error} 缺少私钥或 CRT 参数时抛出。
 */
function encodeRsaPkcs1PrivateStructure(key: RSA): Uint8Array {
    const { privateKey, otherPrimeInfos } = getRsaPrivateEncodingData(key);
    const fields: Array<Uint8Array | DerWriter> = [
        new DerWriter().writeInteger(otherPrimeInfos !== undefined ? 1 : 0),
        new DerWriter().writeInteger(privateKey.n),
        new DerWriter().writeInteger(privateKey.e),
        new DerWriter().writeInteger(privateKey.d),
        new DerWriter().writeInteger(privateKey.p!),
        new DerWriter().writeInteger(privateKey.q!),
        new DerWriter().writeInteger(privateKey.dp!),
        new DerWriter().writeInteger(privateKey.dq!),
        new DerWriter().writeInteger(privateKey.qi!)
    ];
    if (otherPrimeInfos !== undefined) {
        const infosWriter = new DerWriter().writeSequence(...otherPrimeInfos.map(
            /**
             * 按 PKCS#1 顺序编码额外素因子参数。
             * @param info 额外素因子及其 CRT 参数。
             * @returns 包含素因子、指数与系数的 DER 序列。
             */
            (info) => new DerWriter().writeSequence(new DerWriter().writeInteger(info.prime), new DerWriter().writeInteger(info.exponent), new DerWriter().writeInteger(info.coefficient))
        ));
        fields.push(infosWriter);
    }
    return new DerWriter().writeSequence(...fields).toBytes();
}
/**
 * 将 RSA 私钥封装编码为 PKCS#8 PrivateKeyInfo / OneAsymmetricKey。
 * @param key 含完整 CRT 参数的 RSA 实例。
 * @param pkcs8 可选的 PKCS#8 版本、属性与公钥编码选项。
 * @returns DER 编码的 PKCS#8 私钥。
 */
function encodeRsaPkcs8Private(key: RSA, pkcs8?: Pkcs8EncodeOptions): Uint8Array {
    const privateKeyStructure = encodeRsaPkcs1PrivateStructure(key);
    const algorithm = encodeAlgorithmIdentifier(OID_RSA_ENCRYPTION, new DerWriter().writeNull().toBytes());
    return buildPkcs8Envelope(algorithm, privateKeyStructure, pkcs8);
}
/**
 * 将 RSA 公钥编码为 SubjectPublicKeyInfo（SPKI）DER 结构。
 * @param key RSA 实例。
 * @returns DER 编码的 SPKI 公钥。
 */
function encodeRsaSpki(key: RSA): Uint8Array {
    const algorithm = encodeAlgorithmIdentifier(OID_RSA_ENCRYPTION, new DerWriter().writeNull().toBytes());
    return new DerWriter().writeSequence(algorithm, new DerWriter().writeBitString(encodeRsaPkcs1PublicStructure(key.publicKey))).toBytes();
}
/**
 * 将 DSA 域参数编码为 `SEQUENCE { p, q, g }`。
 * @param parameters DSA 域参数。
 * @returns DER 编码的 DSA 参数。
 */
function encodeDsaParameters(parameters: DSAParameters): Uint8Array {
    return new DerWriter().writeSequence(new DerWriter().writeInteger(parameters.p), new DerWriter().writeInteger(parameters.q), new DerWriter().writeInteger(parameters.g)).toBytes();
}
/**
 * 将 DSA 私钥编码为 OpenSSL 传统 `DSA PRIVATE KEY` 结构。
 * @param key 含私钥的 DSA 实例。
 * @returns DER 编码的传统 DSA 私钥结构。
 * @throws {Error} 实例不含私钥时抛出。
 */
function encodeDsaTraditionalPrivate(key: DSA): Uint8Array {
    if (!key.privateKey)
        throw new Error("当前 DSA 实例不包含私钥，无法导出。");
    const { p, q, g, y, x } = key.privateKey;
    return new DerWriter().writeSequence(new DerWriter().writeInteger(0), new DerWriter().writeInteger(p), new DerWriter().writeInteger(q), new DerWriter().writeInteger(g), new DerWriter().writeInteger(y), new DerWriter().writeInteger(x)).toBytes();
}
/**
 * 将 DSA 私钥封装编码为 PKCS#8 结构。
 * @param key 含私钥的 DSA 实例。
 * @param pkcs8 可选的 PKCS#8 版本、属性与公钥编码选项。
 * @returns DER 编码的 PKCS#8 私钥。
 * @throws {Error} 实例不含私钥时抛出。
 */
function encodeDsaPkcs8Private(key: DSA, pkcs8?: Pkcs8EncodeOptions): Uint8Array {
    if (!key.privateKey)
        throw new Error("当前 DSA 实例不包含私钥，无法导出。");
    const parameters = encodeDsaParameters(key.parameters);
    const algorithm = encodeAlgorithmIdentifier(OID_DSA, parameters);
    const secret = new DerWriter().writeInteger(key.privateKey.x).toBytes();
    return buildPkcs8Envelope(algorithm, secret, pkcs8);
}
/**
 * 将 DSA 公钥编码为 SubjectPublicKeyInfo（SPKI）结构。
 * @param key DSA 实例。
 * @returns DER 编码的 SPKI 公钥。
 */
function encodeDsaSpki(key: DSA): Uint8Array {
    const parameters = encodeDsaParameters(key.parameters);
    const algorithm = encodeAlgorithmIdentifier(OID_DSA, parameters);
    const publicValue = new DerWriter().writeInteger(key.publicKey.y).toBytes();
    return new DerWriter().writeSequence(algorithm, new DerWriter().writeBitString(publicValue)).toBytes();
}
/**
 * 校验并将 EC 公钥点编码为 SEC1 未压缩格式 `0x04 || x || y`。
 * @param curve 当前曲线参数。
 * @param point 待编码的公钥点。
 * @returns 未压缩 EC 公钥点字节。
 */
function encodeEcPoint(curve: ECCurveParameters, point: ECPublicKey): Uint8Array {
    validatePublicKey(curve, point.x, point.y);
    const out = new Uint8Array(1 + 2 * curve.fieldBytes);
    out[0] = 0x04;
    out.set(bigIntToBytes(point.x, curve.fieldBytes), 1);
    out.set(bigIntToBytes(point.y, curve.fieldBytes), 1 + curve.fieldBytes);
    return out;
}
/**
 * 解码 SEC1 压缩或未压缩 EC 公钥点字节并验证其位于当前曲线上。
 * @param curve 当前曲线参数。
 * @param bytes SEC1 公钥点编码。
 * @returns 验证后的 EC 公钥。
 * @throws {Error} 点前缀、长度或曲线合法性无效时抛出。
 */
function decodeEcPoint(curve: ECCurveParameters, bytes: Uint8Array): ECPublicKey {
    if (bytes.length === 0)
        throw new Error("EC 公钥点编码为空。");
    const prefix = bytes[0];
    if (prefix === 0x04) {
        if (bytes.length !== 1 + 2 * curve.fieldBytes) {
            throw new Error("EC 未压缩公钥点长度与曲线不匹配。");
        }
        const x = bytesToBigInt(bytes.subarray(1, 1 + curve.fieldBytes));
        const y = bytesToBigInt(bytes.subarray(1 + curve.fieldBytes));
        return validatePublicKey(curve, x, y);
    }
    if (prefix === 0x02 || prefix === 0x03) {
        if (bytes.length !== 1 + curve.fieldBytes) {
            throw new Error("EC 压缩公钥点长度与曲线不匹配。");
        }
        return decodeECPoint(curve, bytes);
    }
    throw new Error("EC 公钥点必须使用未压缩（0x04）或压缩（0x02/0x03）格式。");
}
/**
 * 构造 SEC1 `ECPrivateKey` 内部结构，可选择是否包含 `[0]` 曲线 OID。
 * @param key 含私钥的 EC 实例。
 * @param includeCurveOid 为 true 时写入命名曲线 OID。
 * @returns 内部 DER、解析后的曲线与推导出的公钥点。
 * @throws {Error} 实例不含私钥时抛出。
 */
function encodeEcSecretKeyStructure(key: EcKeyInstance, includeCurveOid: boolean): {
    /**
     * 编码得到的 SEC1 私钥结构 DER 字节。
     */
    readonly der: Uint8Array;  
    /**
     * 已解析的曲线描述。
     */
    readonly curve: ResolvedCurve;  
    /**
     * 由私钥标量推导出的公钥点。
     */
    readonly publicPoint: ECPublicKey;
} {
    if (!key.privateKey)
        throw new Error("当前 EC 实例不包含私钥，无法导出。");
    const curve = resolveCurve(String(key.curve));
    const d = key.privateKey.d;
    const publicPoint = derivePublicKey(curve.params, d);
    const writer = new DerWriter()
        .writeInteger(1)
        .writeOctetString(bigIntToBytes(d, curve.params.orderBytes));
    if (includeCurveOid) {
        writer.writeContext(0, new DerWriter().writeObjectIdentifier(curve.oid).toBytes(), true);
    }
    writer.writeContext(1, new DerWriter().writeBitString(encodeEcPoint(curve.params, publicPoint), 0).toBytes(), true);
    return {
        /** 编码得到的 SEC1 私钥结构 DER 字节。 */
        der: new DerWriter().writeSequence(writer).toBytes(),
        /** 已解析的曲线描述。 */
        curve,
        /** 由私钥标量推导出的公钥点。 */
        publicPoint
    };
}
/**
 * 将 EC 私钥编码为带曲线 OID 的 SEC1 `EC PRIVATE KEY` DER。
 * @param key 含私钥的 EC 实例。
 * @returns DER 编码的 SEC1 私钥。
 */
function encodeEcSec1Private(key: EcKeyInstance): Uint8Array {
    return encodeEcSecretKeyStructure(key, true).der;
}
/**
 * 将 EC 私钥封装编码为 PKCS#8 结构，曲线 OID 放在外层算法标识中。
 * @param key 含私钥的 EC 实例。
 * @param pkcs8 可选的 PKCS#8 版本、属性与公钥编码选项。
 * @returns DER 编码的 PKCS#8 私钥。
 */
function encodeEcPkcs8Private(key: EcKeyInstance, pkcs8?: Pkcs8EncodeOptions): Uint8Array {
    const inner = encodeEcSecretKeyStructure(key, false);
    const algorithm = encodeAlgorithmIdentifier(OID_EC_PUBLIC_KEY, new DerWriter().writeObjectIdentifier(inner.curve.oid).toBytes());
    return buildPkcs8Envelope(algorithm, inner.der, pkcs8);
}
/**
 * 将 EC 公钥编码为带命名曲线 OID 的 SubjectPublicKeyInfo（SPKI）结构。
 * @param key EC 实例。
 * @returns DER 编码的 SPKI 公钥。
 */
function encodeEcSpki(key: EcKeyInstance): Uint8Array {
    const curve = resolveCurve(String(key.curve));
    const algorithm = encodeAlgorithmIdentifier(OID_EC_PUBLIC_KEY, new DerWriter().writeObjectIdentifier(curve.oid).toBytes());
    return new DerWriter().writeSequence(algorithm, new DerWriter().writeBitString(encodeEcPoint(curve.params, key.publicKey))).toBytes();
}
// ---------------------------------------------------------------------------
// RSA / DSA / EC 密钥结构解析
// ---------------------------------------------------------------------------
/**
 * 从 PKCS#1 序列内容解析 RSA 公钥并构造实例。
 * @param sequence 位于 `RSAPublicKey` 内容处的 DER 读取器。
 * @returns 仅含公钥的 RSA 实例。
 */
function decodeRsaPublicKeySequence(sequence: DerReader): RSA {
    const n = sequence.readInteger();
    const e = sequence.readInteger();
    sequence.expectEnd();
    return new RSA({
        /** RSA 公钥模数。 */
        n,
        /** RSA 公钥指数。 */
        e
    });
}
/**
 * 从 PKCS#1 序列内容解析双素数或多素数 RSA 私钥并构造实例。
 * @param sequence 位于 `RSAPrivateKey` 内容处的 DER 读取器。
 * @returns 含完整 CRT 参数的 RSA 实例。
 * @throws {Error} 版本、otherPrimeInfos 结构或数学关系无效时抛出。
 */
function decodeRsaPrivateKeySequence(sequence: DerReader): RSA {
    const version = sequence.readInteger();
    if (version !== 0n && version !== 1n) {
        throw new Error("仅支持版本 0/1 的 PKCS#1 RSAPrivateKey。");
    }
    const n = sequence.readInteger();
    const e = sequence.readInteger();
    const d = sequence.readInteger();
    const p = sequence.readInteger();
    const q = sequence.readInteger();
    const dp = sequence.readInteger();
    const dq = sequence.readInteger();
    const qi = sequence.readInteger();
    if (version === 0n) {
        sequence.expectEnd();
        return new RSA({
            /** RSA 公钥模数。 */
            n,
            /** RSA 公钥指数。 */
            e,
            /** RSA 私钥指数。 */
            d,
            /** 第一个 RSA 素因子。 */
            p,
            /** 第二个 RSA 素因子。 */
            q,
            /** 对应首个素因子的 CRT 指数。 */
            dp,
            /** 对应第二个素因子的 CRT 指数。 */
            dq,
            /** 第二个素因子模第一个素因子的乘法逆元。 */
            qi
        });
    }
    if (!sequence.hasMore()) {
        throw new Error("version 1 多素数 RSA 私钥缺少 otherPrimeInfos。");
    }
    const othersReader = sequence.readSequence();
    sequence.expectEnd();
    const otherPrimeInfos: RSAOtherPrimeInfo[] = [];
    while (othersReader.hasMore()) {
        const infoReader = othersReader.readSequence();
        const prime = infoReader.readInteger();
        const exponent = infoReader.readInteger();
        const coefficient = infoReader.readInteger();
        infoReader.expectEnd();
        otherPrimeInfos.push({
            /** 第 i 个素因子 r_i。 */
            prime,
            /** 私钥指数 d 对 r_i - 1 取模所得的 CRT 指数。 */
            exponent,
            /** 前序素因子乘积对 r_i 取模后的乘法逆元系数。 */
            coefficient
        });
    }
    if (otherPrimeInfos.length === 0) {
        throw new Error("version 1 多素数 RSA 私钥的 otherPrimeInfos 不能为空。");
    }
    return new RSA({
        /** RSA 公钥模数。 */
        n,
        /** RSA 公钥指数。 */
        e,
        /** RSA 私钥指数。 */
        d,
        /** 第一个 RSA 素因子。 */
        p,
        /** 第二个 RSA 素因子。 */
        q,
        /** 对应首个素因子的 CRT 指数。 */
        dp,
        /** 对应第二个素因子的 CRT 指数。 */
        dq,
        /** 第二个素因子模第一个素因子的乘法逆元。 */
        qi,
        /** 多素数 RSA 额外素因子及其 CRT 参数。 */
        otherPrimeInfos
    });
}
/**
 * 解析 DER 编码的 PKCS#1 RSA 公钥。
 * @param der 完整的 RSAPublicKey DER 字节。
 * @returns RSA 公钥实例。
 */
function parseRsaPkcs1PublicDer(der: Uint8Array): RSA {
    return decodeRsaPublicKeySequence(readTopLevelSequence(der));
}
/**
 * 解析 DER 编码的 PKCS#1 RSA 私钥（version 0 或 1）。
 * @param der 完整的 RSAPrivateKey DER 字节。
 * @returns RSA 私钥实例。
 */
function parseRsaPkcs1PrivateDer(der: Uint8Array): RSA {
    return decodeRsaPrivateKeySequence(readTopLevelSequence(der));
}
/**
 * 解析 DER 编码的传统 DSA 私钥结构。
 * @param der 完整的传统 DSA PRIVATE KEY DER 字节。
 * @returns DSA 私钥实例。
 * @throws {Error} 版本或结构不正确时抛出。
 */
function parseDsaTraditionalPrivateDer(der: Uint8Array): DSA {
    const sequence = readTopLevelSequence(der);
    const version = sequence.readInteger();
    if (version !== 0n)
        throw new Error("传统 DSA PRIVATE KEY 版本必须为 0。");
    const p = sequence.readInteger();
    const q = sequence.readInteger();
    const g = sequence.readInteger();
    const y = sequence.readInteger();
    const x = sequence.readInteger();
    sequence.expectEnd();
    return new DSA({
        /** DSA 有限域模数。 */
        p,
        /** DSA 子群阶。 */
        q,
        /** DSA 子群生成元。 */
        g,
        /** DSA 公钥值。 */
        y,
        /** DSA 私钥标量。 */
        x
    });
}
/**
 * 按用途类型由公钥和可选私钥构造 ECDsa 或 ECDiffieHellman 实例。
 * @param privateKey 可选私钥；导入公钥时为 null。
 * @param publicKey 已验证的 EC 公钥。
 * @param ecKeyType 目标实例用途：`"ecdsa"` 或 `"ecdh"`。
 * @returns 新建的 EC 密钥实例。
 */
function createEcInstance(privateKey: ECPrivateKey | null, publicKey: ECPublicKey, ecKeyType: EcKeyKind): EcKeyInstance {
    const input = {
        /** 密钥所属曲线的规范名称。 */
        curve: String(publicKey.curve),
        /** 公钥点的仿射横坐标。 */
        x: publicKey.x,
        /** 公钥点的仿射纵坐标。 */
        y: publicKey.y,
        /** 仅在存在私钥时附加私钥标量。 */
        ...(privateKey ? {
            /** 椭圆曲线私钥标量。 */
            d: privateKey.d
        } : {})
    };
    return ecKeyType === "ecdh" ? new ECDiffieHellman(input) : new ECDsa(input);
}
/**
 * 解析 SEC1 `ECPrivateKey` 结构，校验曲线、标量长度及内嵌公钥一致性。
 * @param der SEC1 结构完整的 DER 字节。
 * @param expectedCurve 可选的外部曲线约束或补充曲线名称。
 * @returns 验证并推导出的 EC 私钥。
 * @throws {Error} 版本、曲线、标量长度或内嵌公钥不一致时抛出。
 */
function decodeEcPrivateKeyStructure(der: Uint8Array, expectedCurve?: string): ECPrivateKey {
    const sequence = readTopLevelSequence(der);
    const version = sequence.readInteger();
    if (version !== 1n)
        throw new Error("SEC1 ECPrivateKey 版本必须为 1。");
    const privateKeyBytes = sequence.readOctetString();
    let curveName = expectedCurve === undefined ? undefined : resolveCurve(expectedCurve).name;
    let encodedPublicKey: Uint8Array | undefined;
    if (sequence.hasMore() && sequence.peekTag() === 0xa0) {
        const wrapper = sequence.readContext(0, true);
        const inner = new DerReader(wrapper.value);
        const parameters = inner.readElement();
        inner.expectEnd();
        const namedCurve = decodeEcParametersElement(parameters).name;
        if (curveName !== undefined && curveName !== namedCurve) {
            throw new Error(`EC 私钥曲线不一致：外部为 ${curveName}，SEC1 参数为 ${namedCurve}。`);
        }
        curveName = namedCurve;
    }
    if (sequence.hasMore() && sequence.peekTag() === 0xa1) {
        const wrapper = sequence.readContext(1, true);
        const inner = new DerReader(wrapper.value);
        const bitString = inner.readBitString();
        inner.expectEnd();
        if (bitString.unusedBits !== 0) {
            throw new Error("SEC1 ECPrivateKey 内嵌公钥 BIT STRING 的未使用位数必须为 0。");
        }
        encodedPublicKey = bitString.bytes;
    }
    sequence.expectEnd();
    if (curveName === undefined) {
        throw new Error("SEC1 EC 私钥缺少曲线 OID，请通过 options.curve 指定曲线。");
    }
    const curve = resolveCurve(curveName);
    if (privateKeyBytes.length !== curve.params.orderBytes) {
        throw new Error(`EC 私钥标量长度必须为 ${curve.params.orderBytes} 字节。`);
    }
    const d = bytesToBigInt(privateKeyBytes);
    const derived = derivePublicKey(curve.params, d);
    if (encodedPublicKey !== undefined) {
        const supplied = decodeEcPoint(curve.params, encodedPublicKey);
        if (supplied.x !== derived.x || supplied.y !== derived.y) {
            throw new Error("SEC1 EC 私钥与其内嵌公钥不匹配。");
        }
    }
    return {
        /** 公钥点所在曲线的规范名称。 */
        curve: derived.curve,
        /** 仿射公钥点的横坐标。 */
        x: derived.x,
        /** 仿射公钥点的纵坐标。 */
        y: derived.y,
        /** 满足 `1 <= d < n` 的私钥标量。 */
        d
    };
}
/**
 * 根据顶层 INTEGER 数量自动区分 PKCS#1 RSA 公钥与私钥并解析。
 * @param der DER 编码的 PKCS#1 密钥。
 * @returns 带格式标记的 RSA 密钥导入结果。
 * @throws {Error} 结构不属于可识别的 PKCS#1 公钥或私钥时抛出。
 */
function parsePkcs1Auto(der: Uint8Array): ImportedRsaKey {
    const children = collectTopLevelChildren(der);
    if (children.length === 2 && children[0].tag === 0x02 && children[1].tag === 0x02) {
        return {
            /** 标记为 RSA 公钥。 */
            type: "rsa",
            /** 由导入分量构造的 RSA 公钥实例。 */
            key: parseRsaPkcs1PublicDer(der),
            /** 源密钥结构格式：PKCS#1、PKCS#8 或 SPKI。 */
            format: "pkcs1",
            /** 输入是否为受口令保护的加密私钥。 */
            encrypted: false
        };
    }
    if (children.length >= 3 && children[0].tag === 0x02 && children[1].tag === 0x02) {
        return {
            /** 标记为 RSA 私钥。 */
            type: "rsa",
            /** 由导入分量构造的 RSA 私钥实例。 */
            key: parseRsaPkcs1PrivateDer(der),
            /** 源密钥结构格式：PKCS#1、PKCS#8 或 SPKI。 */
            format: "pkcs1",
            /** 输入是否为受口令保护的加密私钥。 */
            encrypted: false
        };
    }
    throw new Error("无法识别的 PKCS#1 密钥结构。");
}
/**
 * 解析传统 DSA 私钥 DER 并包装为统一导入结果。
 * @param der 传统 DSA PRIVATE KEY 的 DER 字节。
 * @returns 带格式标记的 DSA 密钥导入结果。
 */
function parseDsaTraditionalPrivate(der: Uint8Array): ImportedDsaKey {
    return {
            /** 标记为 DSA 私钥。 */
            type: "dsa",
            /** 由传统 DSA 分量构造的私钥实例。 */
            key: parseDsaTraditionalPrivateDer(der),
        /** 源密钥结构格式：DSA 传统结构、PKCS#8 或 SPKI。 */
        format: "dsa",
        /** 输入是否为受口令保护的加密私钥。 */
        encrypted: false
    };
}
/**
 * 解析 PKCS#8 PrivateKeyInfo / OneAsymmetricKey，并按算法构造 RSA、DSA 或 EC 实例。
 * @param der 未加密 PKCS#8 私钥 DER。
 * @param options 规范化后的导入选项。
 * @returns 带格式及 PKCS#8 元数据的导入结果。
 * @throws {Error} 结构、版本、算法或内部私钥无效时抛出。
 */
function parsePkcs8PrivateInfo(der: Uint8Array, options: NormalizedImportOptions): ImportedKey {
    const sequence = readTopLevelSequence(der);
    const version = sequence.readInteger();
    if (version !== 0n && version !== 1n) {
        throw new Error("仅支持版本 0/1 的 PKCS#8 PrivateKeyInfo / OneAsymmetricKey。");
    }
    const algorithm = readAlgorithmIdentifier(sequence);
    const privateKeyData = sequence.readOctetString();
    const optional = readPkcs8OptionalFields(sequence, version);
    sequence.expectEnd();
    const pkcs8: Pkcs8Metadata = {
        /** 私钥信息的结构版本，包含公钥字段时使用版本 1。 */
        version: version === 1n ? 1 : 0,
        /** `[0]` 属性集中保留的 PKCS#8 属性列表。 */
        attributes: optional.attributes,
        /** 仅在编码中包含公钥时保留公钥位串。 */
        ...(optional.publicKey !== undefined ? {
            /** OneAsymmetricKey version 1 的可选 publicKey [1] 比特串内容（不含 unused-bits 字节）。 */
            publicKey: optional.publicKey
        } : {})
    };
    if (algorithm.oid === OID_RSA_ENCRYPTION) {
        assertNullAlgorithmParams(algorithm.params, "RSA");
        const key = parseRsaPkcs1PrivateDer(privateKeyData);
        return {
            /** 标记为 RSA 私钥。 */
            type: "rsa",
            /** 从容器内的 PKCS#1 私钥数据还原的 RSA 实例。 */
            key,
            /** 外层私钥容器采用 PKCS#8 编码。 */
            format: "pkcs8",
            /** 输入是否为受口令保护的加密私钥。 */
            encrypted: false,
            /** 源结构为 PKCS#8 时保留的版本、属性与可选公钥元数据。 */
            pkcs8
        };
    }
    if (algorithm.oid === OID_DSA) {
        const parameters = decodeDsaParametersElement(algorithm.params);
        const inner = new DerReader(privateKeyData);
        const x = inner.readInteger();
        inner.expectEnd();
        const key = new DSA({
            /** 复用公私钥共用的域参数。 */
            ...parameters,
            /** DSA 私钥标量。 */
            x
        });
        return {
            /** 标记为 DSA 私钥。 */
            type: "dsa",
            /** 由域参数和私钥标量构造的 DSA 实例。 */
            key,
            /** 外层私钥容器采用 PKCS#8 编码。 */
            format: "pkcs8",
            /** 输入是否为受口令保护的加密私钥。 */
            encrypted: false,
            /** 源结构为 PKCS#8 时保留的版本、属性与可选公钥元数据。 */
            pkcs8
        };
    }
    if (algorithm.oid === OID_EC_PUBLIC_KEY) {
        const curve = decodeEcParametersElement(algorithm.params);
        const privateKey = decodeEcPrivateKeyStructure(privateKeyData, curve.name);
        const publicKey: ECPublicKey = {
            /** 公钥点所在曲线的规范名称。 */
            curve: privateKey.curve,
            /** 仿射公钥点的横坐标。 */
            x: privateKey.x,
            /** 仿射公钥点的纵坐标。 */
            y: privateKey.y
        };
        const key = createEcInstance(privateKey, publicKey, options.ecKeyType);
        return {
            /** 标记为椭圆曲线私钥。 */
            type: "ec",
            /** 根据用途创建的 ECDSA 或 ECDH 私钥实例。 */
            key,
            /** 外层私钥容器采用 PKCS#8 编码。 */
            format: "pkcs8",
            /** 输入是否为受口令保护的加密私钥。 */
            encrypted: false,
            /** 按签名或密钥协商用途选择 EC 实例。 */
            ecKeyType: options.ecKeyType,
            /** 密钥所属曲线的规范名称。 */
            curve: curve.name,
            /** 源结构为 PKCS#8 时保留的版本、属性与可选公钥元数据。 */
            pkcs8
        };
    }
    throw new Error(`不支持的 PKCS#8 私钥算法 OID：“${algorithm.oid}”。`);
}
/**
 * 解析 SubjectPublicKeyInfo（SPKI）并构造对应算法的公钥实例。
 * @param der SPKI 公钥 DER。
 * @param options 规范化后的导入选项。
 * @returns 带格式标记的 RSA、DSA 或 EC 公钥导入结果。
 * @throws {Error} 结构、算法或公钥数据无效时抛出。
 */
function parseSpkiPublic(der: Uint8Array, options: NormalizedImportOptions): ImportedKey {
    const sequence = readTopLevelSequence(der);
    const algorithm = readAlgorithmIdentifier(sequence);
    const subjectPublicKey = sequence.readBitString();
    sequence.expectEnd();
    if (subjectPublicKey.unusedBits !== 0) {
        throw new Error("SPKI subjectPublicKey BIT STRING 的未使用位数必须为 0。");
    }
    if (algorithm.oid === OID_RSA_ENCRYPTION) {
        assertNullAlgorithmParams(algorithm.params, "RSA");
        const key = parseRsaPkcs1PublicDer(subjectPublicKey.bytes);
        return {
            /** 标记为 RSA 公钥。 */
            type: "rsa",
            /** 从公钥位串解码得到的 RSA 实例。 */
            key,
            /** 公钥容器采用 SPKI 编码。 */
            format: "spki",
            /** 输入是否为受口令保护的加密私钥。 */
            encrypted: false
        };
    }
    if (algorithm.oid === OID_DSA) {
        const parameters = decodeDsaParametersElement(algorithm.params);
        const inner = new DerReader(subjectPublicKey.bytes);
        const y = inner.readInteger();
        inner.expectEnd();
        const key = new DSA({
            /** 复用公私钥共用的域参数。 */
            ...parameters,
            /** 从公钥位串解析出的 DSA 公钥整数。 */
            y
        });
        return {
            /** 标记为 DSA 公钥。 */
            type: "dsa",
            /** 由域参数和公钥值构造的 DSA 实例。 */
            key,
            /** 公钥容器采用 SPKI 编码。 */
            format: "spki",
            /** 输入是否为受口令保护的加密私钥。 */
            encrypted: false
        };
    }
    if (algorithm.oid === OID_EC_PUBLIC_KEY) {
        const curve = decodeEcParametersElement(algorithm.params);
        const publicPoint = decodeEcPoint(curve.params, subjectPublicKey.bytes);
        const key = createEcInstance(null, publicPoint, options.ecKeyType);
        return {
            /** 标记为椭圆曲线公钥。 */
            type: "ec",
            /** 根据用途创建的 ECDSA 或 ECDH 公钥实例。 */
            key,
            /** 公钥容器采用 SPKI 编码。 */
            format: "spki",
            /** 输入是否为受口令保护的加密私钥。 */
            encrypted: false,
            /** 按签名或密钥协商用途选择 EC 实例。 */
            ecKeyType: options.ecKeyType,
            /** 密钥所属曲线的规范名称。 */
            curve: curve.name
        };
    }
    throw new Error(`不支持的 SPKI 公钥算法 OID：“${algorithm.oid}”。`);
}
/**
 * 解析 SEC1 EC 私钥 DER 并按导入选项构造 EC 实例。
 * @param der 按 SEC1 的 ECPrivateKey 结构编码的 DER 字节。
 * @param options 规范化后的导入选项。
 * @returns 带格式与曲线信息的 EC 密钥导入结果。
 */
function parseSec1Private(der: Uint8Array, options: NormalizedImportOptions): ImportedEcKey {
    const privateKey = decodeEcPrivateKeyStructure(der, options.curve);
    const publicKey: ECPublicKey = {
        /** 公钥点所在曲线的规范名称。 */
        curve: privateKey.curve,
        /** 仿射公钥点的横坐标。 */
        x: privateKey.x,
        /** 仿射公钥点的纵坐标。 */
        y: privateKey.y
    };
    const key = createEcInstance(privateKey, publicKey, options.ecKeyType);
    return {
        /** 密钥算法类别，固定为 `"ec"`。 */
        type: "ec",
        /** 按导入选项构造的 ECDSA 或 ECDH 实例。 */
        key,
        /** 源密钥结构格式：SEC1、PKCS#8 或 SPKI。 */
        format: "sec1",
        /** 输入是否为受口令保护的加密私钥。 */
        encrypted: false,
        /** 实际构造的 EC 实例类型：签名用途或密钥协商用途。 */
        ecKeyType: options.ecKeyType,
        /** 导入密钥所在的 NIST 曲线规范名称。 */
        curve: privateKey.curve
    };
}
/**
 * 校验 OpenSSL TRUSTED CERTIFICATE 附加的 X509_CERT_AUX 结构，并拒绝尾随数据。
 * @param element 证书后的辅助数据 DER 元素。
 * @throws {Error} 辅助数据结构不符或字段编码错误时抛出。
 */
function validateCertificateAux(element: DerElement): void {
    if (element.tag !== 0x30) {
        throw new Error("X.509 TRUSTED CERTIFICATE 辅助数据必须是 SEQUENCE。");
    }
    const reader = new DerReader(element.value);
    if (reader.hasMore() && reader.peekTag() === 0x30) {
        const trust = reader.readSequence();
        while (trust.hasMore())
            trust.readObjectIdentifier();
        trust.expectEnd();
    }
    if (reader.hasMore() && reader.peekTag() === 0xa0) {
        const reject = reader.readContext(0, true);
        const rejectReader = new DerReader(reject.value);
        while (rejectReader.hasMore())
            rejectReader.readObjectIdentifier();
        rejectReader.expectEnd();
    }
    if (reader.hasMore() && reader.peekTag() === 0x0c) {
        reader.readElement();
    }
    if (reader.hasMore() && reader.peekTag() === 0x04) {
        reader.readOctetString();
    }
    if (reader.hasMore() && reader.peekTag() === 0xa1) {
        const other = reader.readContext(1, true);
        const otherReader = new DerReader(other.value);
        while (otherReader.hasMore())
            readAlgorithmIdentifier(otherReader);
        otherReader.expectEnd();
    }
    reader.expectEnd();
}
/**
 * 从 X.509 Certificate DER 中提取 TBSCertificate 内的 SubjectPublicKeyInfo DER。
 * @param certDer X.509 证书 DER 字节。
 * @returns 原始 SPKI DER 字节。
 * @throws {Error} 证书或 TBSCertificate 结构不合法时抛出。
 */
function extractSpkiDerFromCertificate(certDer: Uint8Array): Uint8Array {
    const reader = new DerReader(certDer);
    const certificate = reader.readSequence();
    if (reader.hasMore()) {
        // OpenSSL TRUSTED CERTIFICATE：X.509 Certificate DER 后紧跟 X509_CERT_AUX SEQUENCE。
        validateCertificateAux(reader.readElement());
        reader.expectEnd();
    }
    const tbsElement = certificate.readElement();
    if (tbsElement.tag !== 0x30) {
        throw new Error("X.509 Certificate 的 tbsCertificate 必须是 SEQUENCE。");
    }
    readAlgorithmIdentifier(certificate);
    certificate.readBitString();
    certificate.expectEnd();
    const tbs = new DerReader(tbsElement.value);
    if (tbs.peekTag() === 0xa0) {
        const versionWrapper = tbs.readContext(0, true);
        const versionReader = new DerReader(versionWrapper.value);
        versionReader.readInteger();
        versionReader.expectEnd();
    }
    tbs.readInteger();
    readAlgorithmIdentifier(tbs);
    const issuer = tbs.readElement();
    if (issuer.tag !== 0x30)
        throw new Error("X.509 TBSCertificate 缺少 issuer SEQUENCE。");
    const validity = tbs.readElement();
    if (validity.tag !== 0x30)
        throw new Error("X.509 TBSCertificate 缺少 validity SEQUENCE。");
    const subject = tbs.readElement();
    if (subject.tag !== 0x30)
        throw new Error("X.509 TBSCertificate 缺少 subject SEQUENCE。");
    const spkiElement = tbs.readElement();
    if (spkiElement.tag !== 0x30) {
        throw new Error("X.509 TBSCertificate 缺少 SubjectPublicKeyInfo SEQUENCE。");
    }
    return encodeRawDerElement(spkiElement);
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
export function extractPublicKeyFromCertificateDer(certDer: Uint8Array, options?: ImportKeyOptions): ImportedKey {
    ensureUint8Array(certDer, "certDer");
    if (certDer.length === 0)
        throw new Error("证书 DER 内容为空。");
    certDer = new Uint8Array(certDer);
    const normalized = normalizeImportOptions(options);
    if (normalized.format !== "auto" && normalized.format !== "spki") {
        throw new RangeError('证书公钥提取仅支持省略 format、format "auto" 或 "spki"。');
    }
    return parseSpkiPublic(extractSpkiDerFromCertificate(certDer), normalized);
}
/**
 * 从 PEM 文本中的 `CERTIFICATE` / `X509 CERTIFICATE` / `TRUSTED CERTIFICATE` 块提取公钥。
 * 若 PEM 同时含多张证书，选择第一个证书块。
 * @param pem 包含证书块的 PEM 文本。
 * @param options 可选的 EC 实例类型与格式校验选项。
 * @returns 从首个证书块公钥字段导入的密钥结果。
 * @throws {Error} 未找到证书块、证书块含头部或证书无效时抛出。
 */
export function extractPublicKeyFromCertificatePem(pem: string, options?: ImportKeyOptions): ImportedKey {
    const blocks = decodePemBlocks(pem);
    const certificateBlock = blocks.find(
        /**
         * 筛选可提取公钥的证书。
         * @param block 待检查的 PEM 块。
         * @returns 标签标识支持的证书时为真。
         */
        (block) => block.label === "CERTIFICATE" || block.label === "X509 CERTIFICATE" ||
        block.label === "TRUSTED CERTIFICATE"
    );
    if (certificateBlock === undefined) {
        throw new Error("PEM 中未找到 CERTIFICATE / X509 CERTIFICATE / TRUSTED CERTIFICATE 块。");
    }
    if (certificateBlock.headers !== undefined && Object.keys(certificateBlock.headers).length > 0) {
        throw new Error("不支持带 PEM 头部的证书块。");
    }
    return extractPublicKeyFromCertificateDer(certificateBlock.der, options);
}
// ---------------------------------------------------------------------------
// PBES2 / PBKDF2 / 对称 CBC / 传统 OpenSSL PEM 加密
// ---------------------------------------------------------------------------
/**
 * 将字符串或字节数组口令统一转换为独立字节数组；字符串按 UTF-8 编码。
 * @param value 待转换的口令。
 * @returns 口令字节副本。
 * @throws {TypeError} 口令既不是字符串也不是 `Uint8Array` 时抛出。
 */
function passphraseToBytes(value: Passphrase): Uint8Array {
    if (value instanceof Uint8Array)
        return new Uint8Array(value);
    if (typeof value === "string")
        return new TextEncoder().encode(value);
    throw new TypeError("passphrase 必须是字符串或 Uint8Array。");
}
/**
 * 按名称或别名解析 PBES2 / 传统 PEM 对称加密算法规格，省略时取 AES-256-CBC。
 * @param input 算法名称。
 * @param label 用于错误信息的算法类别名称。
 * @returns 对称算法内部规格。
 * @throws {TypeError} 输入不是字符串时抛出。
 * @throws {RangeError} 算法不受支持时抛出。
 */
function resolveCipherSpec(input: unknown, label = "加密算法"): CipherSpec {
    const value = input === undefined ? "aes-256-cbc" : input;
    if (typeof value !== "string")
        throw new TypeError("cipher 必须是字符串。");
    const key = value.trim().toLowerCase().replace(/[\s_]/g, "").replace(/-/g, "");
    if (key === "aes128cbc" || key === "aes128")
        return CIPHER_SPECS["aes-128-cbc"];
    if (key === "aes192cbc" || key === "aes192")
        return CIPHER_SPECS["aes-192-cbc"];
    if (key === "aes256cbc" || key === "aes256")
        return CIPHER_SPECS["aes-256-cbc"];
    if (key === "desede3cbc" || key === "desede3" || key === "des3cbc" ||
        key === "des3" || key === "3des" || key === "tripledes") {
        return CIPHER_SPECS["des-ede3-cbc"];
    }
    if (key === "rc2cbc" || key === "rc2")
        return CIPHER_SPECS["rc2-cbc"];
    throw new RangeError(`不支持的${label}：“${value}”。支持 "aes-128-cbc"、"aes-192-cbc"、"aes-256-cbc"、"des-ede3-cbc" 与 "rc2-cbc"。`);
}
/**
 * 校验 RC2 有效密钥位数是否可由标准 rc2ParameterVersion 表示。
 * @param value 待校验的有效密钥位数。
 * @returns 校验通过的有效密钥位数。
 * @throws {RangeError} 取值不是 1..1024 整数或不在允许集合中时抛出。
 */
function validateRc2EffectiveKeyBits(value: unknown): number {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 1024) {
        throw new RangeError("RC2 effectiveKeyBits 必须是 1..1024 的整数。");
    }
    if (value !== 32 && value !== 40 && value !== 64 && value !== 128 &&
        !(value >= 256 && value <= 1024)) {
        throw new RangeError("RC2 effectiveKeyBits 无法用标准 rc2ParameterVersion 编码；支持 32、40、64、128 或 256..1024。");
    }
    return value;
}
/**
 * 将 RC2 有效密钥位数映射为 ASN.1 rc2ParameterVersion；32 位按规范省略时返回 null。
 * @param effectiveKeyBits 有效密钥位数。
 * @returns 参数版本号或 null。
 */
function rc2ParameterVersionForEffectiveBits(effectiveKeyBits: number): number | null {
    const bits = validateRc2EffectiveKeyBits(effectiveKeyBits);
    if (bits === 32)
        return null; // RFC 8018：省略 rc2ParameterVersion 默认 32 位。
    if (bits === 40)
        return 160;
    if (bits === 64)
        return 120;
    if (bits === 128)
        return 58;
    return bits;
}
/**
 * 将 ASN.1 rc2ParameterVersion 还原为 RC2 有效密钥位数。
 * @param version 参数版本号；省略时为 null。
 * @returns 还原后的有效密钥位数。
 * @throws {RangeError} 参数版本号不受支持时抛出。
 */
function rc2EffectiveBitsFromParameterVersion(version: bigint | null): number {
    if (version === null)
        return 32;
    if (version === 160n)
        return 40;
    if (version === 120n)
        return 64;
    if (version === 58n)
        return 128;
    if (version >= 256n && version <= 1024n)
        return Number(version);
    throw new RangeError(`不支持的 RC2 rc2ParameterVersion：${version.toString()}。`);
}
/**
 * 解析并校验 PBES2 的 RC2 密钥长度与有效位数，处理嵌套和顶层别名冲突。
 * @param options 用户提供的 PBES2 加密选项。
 * @param spec 已选中的对称算法规格。
 * @returns 规范化后的 RC2 密钥长度与可选有效位数。
 * @throws {RangeError} 选项冲突、越界或在非 RC2 算法上使用时抛出。
 */
function resolveRc2CipherOptions(options: Pbes2EncryptOptions | undefined, spec: CipherSpec): {
    /**
     * 解析后的 RC2 密钥字节长度。
     */
    readonly keyLength: number;  
    /**
     * 解析后的 RC2 有效密钥位数。
     */
    readonly effectiveKeyBits?: number;
} {
    const hasRc2Options = options?.rc2 !== undefined ||
        options?.rc2KeyLength !== undefined ||
        options?.rc2EffectiveKeyBits !== undefined;
    if (spec.kind !== "rc2") {
        if (hasRc2Options) {
            throw new RangeError('RC2 参数（rc2 / rc2KeyLength / rc2EffectiveKeyBits）仅适用于 cipher="rc2-cbc"。');
        }
        return {
            /** 解析后的 RC2 密钥字节长度。 */
            keyLength: spec.keyLength
        };
    }
    const rc2 = options?.rc2;
    if (rc2 !== undefined && (rc2 === null || typeof rc2 !== "object")) {
        throw new TypeError("rc2 参数必须是对象。");
    }
    const nestedKeyLength = rc2?.keyLength;
    const nestedBits = rc2?.effectiveKeyBits;
    const topKeyLength = options?.rc2KeyLength;
    const topBits = options?.rc2EffectiveKeyBits;
    if (nestedKeyLength !== undefined && topKeyLength !== undefined &&
        nestedKeyLength !== topKeyLength) {
        throw new RangeError("rc2.keyLength 与 rc2KeyLength 不一致。");
    }
    if (nestedBits !== undefined && topBits !== undefined && nestedBits !== topBits) {
        throw new RangeError("rc2.effectiveKeyBits 与 rc2EffectiveKeyBits 不一致。");
    }
    const rawKeyLength = nestedKeyLength ?? topKeyLength;
    const rawEffectiveKeyBits = nestedBits ?? topBits;
    if (rawKeyLength === undefined && rawEffectiveKeyBits === undefined) {
        return {
            /** 解析后的 RC2 密钥字节长度。 */
            keyLength: 16,
            /** 解析后的 RC2 有效密钥位数。 */
            effectiveKeyBits: 128
        };
    }
    let keyLength: number;
    let effectiveKeyBits: number;
    if (rawKeyLength !== undefined) {
        if (typeof rawKeyLength !== "number" || !Number.isInteger(rawKeyLength) ||
            rawKeyLength < 1 || rawKeyLength > 128) {
            throw new RangeError("RC2 keyLength 必须是 1..128 的整数（字节）。");
        }
        keyLength = rawKeyLength;
        if (rawEffectiveKeyBits !== undefined) {
            effectiveKeyBits = validateRc2EffectiveKeyBits(rawEffectiveKeyBits);
        }
        else {
            effectiveKeyBits = validateRc2EffectiveKeyBits(keyLength * 8);
        }
    }
    else {
        effectiveKeyBits = validateRc2EffectiveKeyBits(rawEffectiveKeyBits);
        keyLength = Math.min(Math.ceil(effectiveKeyBits / 8), 128);
    }
    return {
        /** 解析后的 RC2 密钥字节长度。 */
        keyLength,
        /** 解析后的 RC2 有效密钥位数。 */
        effectiveKeyBits
    };
}
/**
 * 补齐默认值并校验 PBES2 的算法、KDF、盐值、IV 与 RC2 参数。
 * @param options 可选的加密选项。
 * @returns 可直接用于 PBES2 加密的规范化参数。
 * @throws {TypeError} 选项结构或字段类型无效时抛出。
 * @throws {RangeError} KDF、迭代次数、盐值、IV 或 RC2 参数无效时抛出。
 */
function normalizePbes2EncryptOptions(options?: Pbes2EncryptOptions): NormalizedPbes2Options {
    if (options !== undefined && (options === null || typeof options !== "object")) {
        throw new TypeError("加密选项必须是对象。");
    }
    const spec = resolveCipherSpec(options?.cipher);
    const rc2Options = resolveRc2CipherOptions(options, spec);
    const kdfName = options?.kdf ?? "pbkdf2";
    if (kdfName !== "pbkdf2" && kdfName !== "scrypt") {
        throw new RangeError('kdf 必须是 "pbkdf2" 或 "scrypt"。');
    }
    let kdf: NormalizedPbes2Kdf;
    if (kdfName === "scrypt") {
        if (options?.iterations !== undefined) {
            throw new RangeError('kdf="scrypt" 时不能指定 PBKDF2 iterations。');
        }
        const scryptOptions = options?.scrypt;
        if (scryptOptions !== undefined && (scryptOptions === null || typeof scryptOptions !== "object")) {
            throw new TypeError("scrypt 参数必须是对象。");
        }
        const normalized = normalizeScryptParams(scryptOptions?.cost ?? scryptOptions?.N, scryptOptions?.blockSize ?? scryptOptions?.r, scryptOptions?.parallelization ?? scryptOptions?.p);
        kdf = {
            /** 使用 scrypt 派生密钥。 */
            kind: "scrypt",
            /** scrypt 的计算成本参数 N。 */
            cost: normalized.cost,
            /** scrypt 的块大小参数 r。 */
            blockSize: normalized.blockSize,
            /** scrypt 的并行度参数 p。 */
            parallelization: normalized.parallelization
        };
    }
    else {
        if (options?.scrypt !== undefined) {
            throw new RangeError('kdf="pbkdf2" 时不能指定 scrypt 参数。');
        }
        const iterations = options?.iterations ?? DEFAULT_PBKDF2_ITERATIONS;
        if (!Number.isInteger(iterations) || iterations < 1 || iterations > 0x7fffffff) {
            throw new RangeError("iterations 必须是 1..2147483647 的整数。");
        }
        kdf = {
            /** 使用 PBKDF2 派生密钥。 */
            kind: "pbkdf2",
            /** 派生密钥所用的迭代次数。 */
            iterations
        };
    }
    let salt: Uint8Array;
    if (options?.salt === undefined) {
        salt = randomBytes(16);
    }
    else {
        ensureUint8Array(options.salt, "salt");
        if (options.salt.length < 8 || options.salt.length > 65535) {
            throw new RangeError("salt 长度必须在 8..65535 字节之间。");
        }
        salt = new Uint8Array(options.salt);
    }
    let iv: Uint8Array;
    if (options?.iv === undefined) {
        iv = randomBytes(spec.ivLength);
    }
    else {
        ensureUint8Array(options.iv, "iv");
        if (options.iv.length !== spec.ivLength) {
            throw new RangeError(`iv 长度必须为 ${spec.ivLength} 字节。`);
        }
        iv = new Uint8Array(options.iv);
    }
    return {
        /** 选中的对称算法内部规格。 */
        spec,
        /** 规范化后的对称算法名称。 */
        cipher: spec.name,
        /** 实际采用的对称密钥字节长度。 */
        keyLength: rc2Options.keyLength,
        /** 实际采用的初始化向量字节长度。 */
        ivLength: spec.ivLength,
        /** 仅在指定了有效位数时附加 RC2 参数。 */
        ...(rc2Options.effectiveKeyBits !== undefined
            ? {
                /** RC2 可选有效密钥位数。 */
                rc2EffectiveBits: rc2Options.effectiveKeyBits
            }
            : {}),
        /** 选中的密钥派生函数及其参数。 */
        kdf,
        /** 已校验或生成的盐值字节。 */
        salt,
        /** 已校验或生成的初始化向量字节。 */
        iv
    };
}
/**
 * 使用基于指定哈希的 HMAC 执行 PBKDF2 密钥派生（RFC 8018）。
 * @param password 口令字节。
 * @param salt 盐值字节。
 * @param iterations 迭代次数。
 * @param keyLength 目标密钥字节长度。
 * @param hash 伪随机函数底层哈希名称。
 * @returns 指定长度的派生密钥。
 */
function pbkdf2Hmac(password: Uint8Array, salt: Uint8Array, iterations: number, keyLength: number, hash: Pbkdf2PrfHash): Uint8Array {
    const hashLength = hash === "SHA-1" ? 20 : hash === "SHA-256" ? 32 : hash === "SHA-384" ? 48 : 64;
    const blockCount = Math.ceil(keyLength / hashLength);
    const output = new Uint8Array(blockCount * hashLength);
    for (let blockIndex = 1; blockIndex <= blockCount; blockIndex++) {
        const index = Uint8Array.of((blockIndex >>> 24) & 0xff, (blockIndex >>> 16) & 0xff, (blockIndex >>> 8) & 0xff, blockIndex & 0xff);
        let u = hmacBytes(hash, password, concatBytes(salt, index));
        const block = u.slice();
        for (let iteration = 1; iteration < iterations; iteration++) {
            u = hmacBytes(hash, password, u);
            for (let i = 0; i < block.length; i++)
                block[i] ^= u[i];
        }
        output.set(block, (blockIndex - 1) * hashLength);
    }
    return output.slice(0, keyLength);
}
/**
 * 将 32 位整数按无符号语义循环左移指定位数，并以有符号 32 位整数返回。
 * @param value 待移位的数值。
 * @param shift 循环左移位数。
 * @returns 循环左移后的结果。
 */
function rotl32(value: number, shift: number): number {
    return ((value << shift) | (value >>> (32 - shift))) | 0;
}
/**
 * Salsa20/8 核心变换：将输入与 8 轮后的输入相加并写入输出，均按 16 个小端 32 位字处理。
 * @param input 输入字数组。
 * @param inOffset 输入起始字偏移量。
 * @param output 接收结果的输出字数组。
 * @param outOffset 输出起始字偏移量。
 */
function salsa208Block(input: Uint32Array, inOffset: number, output: Uint32Array, outOffset: number): void {
    let x0 = input[inOffset] | 0;
    let x1 = input[inOffset + 1] | 0;
    let x2 = input[inOffset + 2] | 0;
    let x3 = input[inOffset + 3] | 0;
    let x4 = input[inOffset + 4] | 0;
    let x5 = input[inOffset + 5] | 0;
    let x6 = input[inOffset + 6] | 0;
    let x7 = input[inOffset + 7] | 0;
    let x8 = input[inOffset + 8] | 0;
    let x9 = input[inOffset + 9] | 0;
    let x10 = input[inOffset + 10] | 0;
    let x11 = input[inOffset + 11] | 0;
    let x12 = input[inOffset + 12] | 0;
    let x13 = input[inOffset + 13] | 0;
    let x14 = input[inOffset + 14] | 0;
    let x15 = input[inOffset + 15] | 0;
    const o0 = x0, o1 = x1, o2 = x2, o3 = x3;
    const o4 = x4, o5 = x5, o6 = x6, o7 = x7;
    const o8 = x8, o9 = x9, o10 = x10, o11 = x11;
    const o12 = x12, o13 = x13, o14 = x14, o15 = x15;
    for (let round = 0; round < 4; round++) {
        x4 = (x4 ^ rotl32((x0 + x12) | 0, 7)) | 0;
        x8 = (x8 ^ rotl32((x4 + x0) | 0, 9)) | 0;
        x12 = (x12 ^ rotl32((x8 + x4) | 0, 13)) | 0;
        x0 = (x0 ^ rotl32((x12 + x8) | 0, 18)) | 0;
        x9 = (x9 ^ rotl32((x5 + x1) | 0, 7)) | 0;
        x13 = (x13 ^ rotl32((x9 + x5) | 0, 9)) | 0;
        x1 = (x1 ^ rotl32((x13 + x9) | 0, 13)) | 0;
        x5 = (x5 ^ rotl32((x1 + x13) | 0, 18)) | 0;
        x14 = (x14 ^ rotl32((x10 + x6) | 0, 7)) | 0;
        x2 = (x2 ^ rotl32((x14 + x10) | 0, 9)) | 0;
        x6 = (x6 ^ rotl32((x2 + x14) | 0, 13)) | 0;
        x10 = (x10 ^ rotl32((x6 + x2) | 0, 18)) | 0;
        x3 = (x3 ^ rotl32((x15 + x11) | 0, 7)) | 0;
        x7 = (x7 ^ rotl32((x3 + x15) | 0, 9)) | 0;
        x11 = (x11 ^ rotl32((x7 + x3) | 0, 13)) | 0;
        x15 = (x15 ^ rotl32((x11 + x7) | 0, 18)) | 0;
        x1 = (x1 ^ rotl32((x0 + x3) | 0, 7)) | 0;
        x2 = (x2 ^ rotl32((x1 + x0) | 0, 9)) | 0;
        x3 = (x3 ^ rotl32((x2 + x1) | 0, 13)) | 0;
        x0 = (x0 ^ rotl32((x3 + x2) | 0, 18)) | 0;
        x6 = (x6 ^ rotl32((x5 + x4) | 0, 7)) | 0;
        x7 = (x7 ^ rotl32((x6 + x5) | 0, 9)) | 0;
        x4 = (x4 ^ rotl32((x7 + x6) | 0, 13)) | 0;
        x5 = (x5 ^ rotl32((x4 + x7) | 0, 18)) | 0;
        x11 = (x11 ^ rotl32((x10 + x9) | 0, 7)) | 0;
        x8 = (x8 ^ rotl32((x11 + x10) | 0, 9)) | 0;
        x9 = (x9 ^ rotl32((x8 + x11) | 0, 13)) | 0;
        x10 = (x10 ^ rotl32((x9 + x8) | 0, 18)) | 0;
        x12 = (x12 ^ rotl32((x15 + x14) | 0, 7)) | 0;
        x13 = (x13 ^ rotl32((x12 + x15) | 0, 9)) | 0;
        x14 = (x14 ^ rotl32((x13 + x12) | 0, 13)) | 0;
        x15 = (x15 ^ rotl32((x14 + x13) | 0, 18)) | 0;
    }
    output[outOffset] = (x0 + o0) >>> 0;
    output[outOffset + 1] = (x1 + o1) >>> 0;
    output[outOffset + 2] = (x2 + o2) >>> 0;
    output[outOffset + 3] = (x3 + o3) >>> 0;
    output[outOffset + 4] = (x4 + o4) >>> 0;
    output[outOffset + 5] = (x5 + o5) >>> 0;
    output[outOffset + 6] = (x6 + o6) >>> 0;
    output[outOffset + 7] = (x7 + o7) >>> 0;
    output[outOffset + 8] = (x8 + o8) >>> 0;
    output[outOffset + 9] = (x9 + o9) >>> 0;
    output[outOffset + 10] = (x10 + o10) >>> 0;
    output[outOffset + 11] = (x11 + o11) >>> 0;
    output[outOffset + 12] = (x12 + o12) >>> 0;
    output[outOffset + 13] = (x13 + o13) >>> 0;
    output[outOffset + 14] = (x14 + o14) >>> 0;
    output[outOffset + 15] = (x15 + o15) >>> 0;
}
/**
 * 按 RFC 7914 执行 scrypt 的 BlockMix 变换，并交错排列偶数与奇数输出块。
 * @param input 含 2r 个 64 字节块的输入字数组。
 * @param r scrypt 块大小参数。
 * @param output 接收混合结果的输出字数组。
 * @param xScratch 可复用的 16 字 X 临时区。
 * @param tmpScratch 可复用的 16 字临时区。
 */
function scryptBlockMix(input: Uint32Array, r: number, output: Uint32Array, xScratch: Uint32Array, tmpScratch: Uint32Array): void {
    const blocks = 2 * r;
    const lastOffset = (blocks - 1) * 16;
    for (let j = 0; j < 16; j++)
        xScratch[j] = input[lastOffset + j];
    for (let i = 0; i < blocks; i++) {
        const inputOffset = i * 16;
        for (let j = 0; j < 16; j++) {
            tmpScratch[j] = (xScratch[j] ^ input[inputOffset + j]) >>> 0;
        }
        salsa208Block(tmpScratch, 0, xScratch, 0);
        const outputOffset = (i & 1) === 0 ? (i >> 1) * 16 : (r + (i >> 1)) * 16;
        for (let j = 0; j < 16; j++)
            output[outputOffset + j] = xScratch[j];
    }
}
/**
 * 将字节数组按每 4 字节一组转换为小端 32 位无符号字数组。
 * @param bytes 长度可被 4 整除的输入字节。
 * @returns 解码后的无符号字数组。
 */
function bytesToUint32LE(bytes: Uint8Array): Uint32Array {
    const words = new Uint32Array(bytes.length / 4);
    for (let i = 0; i < words.length; i++) {
        const offset = i * 4;
        words[i] = (bytes[offset] |
            (bytes[offset + 1] << 8) |
            (bytes[offset + 2] << 16) |
            (bytes[offset + 3] << 24)) >>> 0;
    }
    return words;
}
/**
 * 将 32 位无符号字数组按小端序写回字节数组。
 * @param words 待编码的字数组。
 * @returns 长度为 `words.length * 4` 的字节数组。
 */
function uint32ToBytesLE(words: Uint32Array): Uint8Array {
    const bytes = new Uint8Array(words.length * 4);
    for (let i = 0; i < words.length; i++) {
        const value = words[i];
        const offset = i * 4;
        bytes[offset] = value & 0xff;
        bytes[offset + 1] = (value >>> 8) & 0xff;
        bytes[offset + 2] = (value >>> 16) & 0xff;
        bytes[offset + 3] = (value >>> 24) & 0xff;
    }
    return bytes;
}
/**
 * 补齐 scrypt 默认参数（N=16384、r=8、p=1）并校验范围与内存上限。
 * @param cost 成本参数 N。
 * @param blockSize 块大小参数 r。
 * @param parallelization 并行化参数 p。
 * @returns 规范化后的 `(cost, blockSize, parallelization)`。
 * @throws {RangeError} 参数范围、2 的幂或内存/计算量限制不满足时抛出。
 */
function normalizeScryptParams(cost: unknown, blockSize: unknown, parallelization: unknown): {
    /**
     * 规范化后的成本参数 N。
     */
    cost: number;  
    /**
     * 规范化后的块大小参数 r。
     */
    blockSize: number;  
    /**
     * 规范化后的并行化参数 p。
     */
    parallelization: number;
} {
    const n = cost === undefined ? 16384 : cost;
    const r = blockSize === undefined ? 8 : blockSize;
    const p = parallelization === undefined ? 1 : parallelization;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 2 || n > 0x100000 || (n & (n - 1)) !== 0) {
        throw new RangeError("scrypt cost（N）必须是 2..1048576 之间的 2 的幂。");
    }
    if (typeof r !== "number" || !Number.isInteger(r) || r < 1 || r > 32) {
        throw new RangeError("scrypt blockSize（r）必须是 1..32 的整数。");
    }
    if (typeof p !== "number" || !Number.isInteger(p) || p < 1 || p > 16) {
        throw new RangeError("scrypt parallelization（p）必须是 1..16 的整数。");
    }
    if (128 * n * r > 256 * 1024 * 1024) {
        throw new RangeError("scrypt 参数（128 * N * r）超过 256 MiB 限制。");
    }
    if (n * r * p > 4 * 1024 * 1024) {
        throw new RangeError("scrypt 计算量（N * r * p）超过 4194304 限制。");
    }
    return {
        /** 规范化后的成本参数 N。 */
        cost: n,
        /** 规范化后的块大小参数 r。 */
        blockSize: r,
        /** 规范化后的并行化参数 p。 */
        parallelization: p
    };
}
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
export function scrypt(password: Passphrase, salt: Uint8Array, options: ScryptDeriveOptions): Uint8Array {
    ensureUint8Array(salt, "salt");
    if (options === null || typeof options !== "object") {
        throw new TypeError("scrypt 参数必须是对象。");
    }
    const { cost: n, blockSize: r, parallelization: p } = normalizeScryptParams(options.cost ?? options.N, options.blockSize ?? options.r, options.parallelization ?? options.p);
    const keyLength = options.keyLength ?? options.dkLen ?? 32;
    if (!Number.isInteger(keyLength) || keyLength < 1 || keyLength > 4096) {
        throw new RangeError("scrypt keyLength 必须是 1..4096 的整数。");
    }
    const passwordBytes = passphraseToBytes(password);
    const blockBytes = 128 * r;
    const initial = pbkdf2Hmac(passwordBytes, salt, 1, p * blockBytes, "SHA-256");
    const words = bytesToUint32LE(initial);
    const blockWords = 32 * r;
    const v = new Uint32Array(n * blockWords);
    const mixX = new Uint32Array(16);
    const mixTmp = new Uint32Array(16);
    for (let index = 0; index < p; index++) {
        const base = index * blockWords;
        let x = new Uint32Array(blockWords);
        let y = new Uint32Array(blockWords);
        x.set(words.subarray(base, base + blockWords));
        for (let i = 0; i < n; i++) {
            v.set(x, i * blockWords);
            scryptBlockMix(x, r, y, mixX, mixTmp);
            const swap = x;
            x = y;
            y = swap;
        }
        for (let i = 0; i < n; i++) {
            const integerify = x[(2 * r - 1) * 16] & (n - 1);
            const vOffset = integerify * blockWords;
            for (let k = 0; k < blockWords; k++)
                x[k] = (x[k] ^ v[vOffset + k]) >>> 0;
            scryptBlockMix(x, r, y, mixX, mixTmp);
            const swap = x;
            x = y;
            y = swap;
        }
        words.set(x, base);
    }
    const mixed = uint32ToBytesLE(words);
    return pbkdf2Hmac(passwordBytes, mixed, 1, keyLength, "SHA-256");
}
/**
 * 按 PKCS#7 规则追加 `1..blockSize` 个值等于填充长度的字节。
 * @param data 待填充数据。
 * @param blockSize 分组字节长度，默认 AES 的 16 字节。
 * @returns 填充后的新字节数组。
 */
function pkcs7Pad(data: Uint8Array, blockSize: number = AES_BLOCK_SIZE): Uint8Array {
    const paddingLength = blockSize - (data.length % blockSize);
    const padded = new Uint8Array(data.length + paddingLength);
    padded.set(data, 0);
    padded.fill(paddingLength, data.length);
    return padded;
}
/**
 * 校验并移除 PKCS#7 填充字节，使用累积差异检查全部填充位。
 * @param data 待去填充数据。
 * @param blockSize 分组字节长度，默认 AES 的 16 字节。
 * @returns 去除填充后的明文副本。
 * @throws {Error} 数据长度、填充长度或填充字节无效时抛出。
 */
function pkcs7Unpad(data: Uint8Array, blockSize: number = AES_BLOCK_SIZE): Uint8Array {
    if (data.length === 0 || data.length % blockSize !== 0) {
        throw new Error("无效的 PKCS#7 填充数据。");
    }
    const paddingLength = data[data.length - 1];
    if (paddingLength < 1 || paddingLength > blockSize || paddingLength > data.length) {
        throw new Error("无效的 PKCS#7 填充长度。");
    }
    let mismatch = 0;
    for (let i = data.length - paddingLength; i < data.length; i++) {
        mismatch |= data[i] ^ paddingLength;
    }
    if (mismatch !== 0)
        throw new Error("无效的 PKCS#7 填充字节。");
    return data.slice(0, data.length - paddingLength);
}
/**
 * 对两个分组逐字节异或并返回指定分组大小的新数组。
 * @param left 第一个分组。
 * @param right 第二个分组。
 * @param blockSize 分组字节长度。
 * @returns 异或后的新分组。
 */
function xorBlocks(left: Uint8Array, right: Uint8Array, blockSize: number): Uint8Array {
    const out = new Uint8Array(blockSize);
    for (let i = 0; i < blockSize; i++)
        out[i] = left[i] ^ right[i];
    return out;
}
/**
 * 对单个完整分组执行加密或解密变换的函数类型。
 * @param block 长度符合所选算法要求的输入分组。
 * @returns 转换后的完整分组，长度与输入相同。
 */
type BlockCrypt = (/** 一个完整的分组密码输入。 */ block: Uint8Array) => Uint8Array;
/**
 * 按算法规格与密钥创建单分组加解密函数（AES、TripleDES 或 RC2）。
 * @param spec 对称算法内部规格。
 * @param key 长度匹配的对称密钥。
 * @param encrypt 为 true 时加密，为 false 时解密。
 * @returns 输入一个完整分组并返回结果分组的函数。
 * @throws {RangeError} 密钥长度不匹配时抛出。
 */
function createBlockCrypt(spec: CipherSpec, key: Uint8Array, encrypt: boolean): BlockCrypt {
    if (key.length !== spec.keyLength) {
        throw new RangeError(`${spec.name} 密钥长度必须为 ${spec.keyLength} 字节。`);
    }
    if (spec.kind === "aes") {
        const schedule = createAesKeySchedule(key);
        return encrypt
            ? /** AES 单分组加密。 @param block 16 字节明文。 @returns 16 字节密文。 */ (block: Uint8Array) => encryptAesBlock(block, schedule)
            : /** AES 单分组解密。 @param block 16 字节密文。 @returns 16 字节明文。 */ (block: Uint8Array) => decryptAesBlock(block, schedule);
    }
    if (spec.kind === "rc2") {
        return createRc2BlockCrypt(key, spec.rc2EffectiveBits ?? 128, encrypt);
    }
    const k1 = createDESSubkeys(key.subarray(0, 8));
    const k2 = createDESSubkeys(key.subarray(8, 16));
    const k3 = createDESSubkeys(key.subarray(16, 24));
    if (encrypt) {
        return /** TripleDES 单分组加密。 @param block 8 字节明文。 @returns 8 字节密文。 */ (block: Uint8Array) => desCryptBlock(desCryptBlock(desCryptBlock(block, k1, false), k2, true), k3, false);
    }
    return /** TripleDES 单分组解密。 @param block 8 字节密文。 @returns 8 字节明文。 */ (block: Uint8Array) => desCryptBlock(desCryptBlock(desCryptBlock(block, k3, true), k2, false), k1, true);
}
/**
 * 按算法规格使用 PKCS#7 填充与 CBC 模式加密数据。
 * @param spec 对称算法内部规格。
 * @param key 对称密钥。
 * @param iv 初始化向量。
 * @param plaintext 待加密明文。
 * @returns 密文字节。
 * @throws {RangeError} IV 或密钥长度不匹配时抛出。
 */
function cbcEncrypt(spec: CipherSpec, key: Uint8Array, iv: Uint8Array, plaintext: Uint8Array): Uint8Array {
    if (iv.length !== spec.ivLength)
        throw new RangeError(`iv 长度必须为 ${spec.ivLength} 字节。`);
    const blockCrypt = createBlockCrypt(spec, key, true);
    const padded = pkcs7Pad(plaintext, spec.blockSize);
    const out = new Uint8Array(padded.length);
    let previous = iv;
    for (let offset = 0; offset < padded.length; offset += spec.blockSize) {
        const block = xorBlocks(padded.subarray(offset, offset + spec.blockSize), previous, spec.blockSize);
        const encrypted = blockCrypt(block);
        out.set(encrypted, offset);
        previous = encrypted;
    }
    return out;
}
/**
 * 按算法规格执行 CBC 解密并校验、移除 PKCS#7 填充。
 * @param spec 对称算法内部规格。
 * @param key 对称密钥。
 * @param iv 初始化向量。
 * @param ciphertext 待解密密文。
 * @returns 去填充后的明文。
 * @throws {RangeError} IV 长度不匹配时抛出。
 * @throws {Error} 密文长度或 PKCS#7 填充无效时抛出。
 */
function cbcDecrypt(spec: CipherSpec, key: Uint8Array, iv: Uint8Array, ciphertext: Uint8Array): Uint8Array {
    if (iv.length !== spec.ivLength)
        throw new RangeError(`iv 长度必须为 ${spec.ivLength} 字节。`);
    const source = new Uint8Array(ciphertext);
    if (source.length === 0 || source.length % spec.blockSize !== 0) {
        throw new Error("无效的 CBC 密文长度。");
    }
    const blockCrypt = createBlockCrypt(spec, key, false);
    const plaintext = new Uint8Array(source.length);
    let previous = iv;
    for (let offset = 0; offset < source.length; offset += spec.blockSize) {
        const block = source.subarray(offset, offset + spec.blockSize);
        const decrypted = blockCrypt(block);
        plaintext.set(xorBlocks(decrypted, previous, spec.blockSize), offset);
        previous = block;
    }
    return pkcs7Unpad(plaintext, spec.blockSize);
}
/**
 * 使用任意单分组密码函数，以指定分组大小执行带 PKCS#7 填充的 CBC 加密。
 * @param blockSize 分组字节长度。
 * @param iv 初始化向量。
 * @param plaintext 待加密明文。
 * @param blockCrypt 单分组加密函数。
 * @returns 密文字节。
 * @throws {RangeError} IV 长度与分组大小不一致时抛出。
 */
function cbcEncryptWith(blockSize: number, iv: Uint8Array, plaintext: Uint8Array, blockCrypt: BlockCrypt): Uint8Array {
    if (iv.length !== blockSize)
        throw new RangeError(`iv 长度必须为 ${blockSize} 字节。`);
    const padded = pkcs7Pad(plaintext, blockSize);
    const out = new Uint8Array(padded.length);
    let previous = iv;
    for (let offset = 0; offset < padded.length; offset += blockSize) {
        const block = xorBlocks(padded.subarray(offset, offset + blockSize), previous, blockSize);
        const encrypted = blockCrypt(block);
        out.set(encrypted, offset);
        previous = encrypted;
    }
    return out;
}
/**
 * 使用任意单分组密码函数，以指定分组大小执行 CBC 解密并校验 PKCS#7 填充。
 * @param blockSize 分组字节长度。
 * @param iv 初始化向量。
 * @param ciphertext 待解密密文。
 * @param blockCrypt 单分组解密函数。
 * @returns 去填充后的明文。
 * @throws {RangeError} IV 长度与分组大小不一致时抛出。
 * @throws {Error} 密文长度或 PKCS#7 填充无效时抛出。
 */
function cbcDecryptWith(blockSize: number, iv: Uint8Array, ciphertext: Uint8Array, blockCrypt: BlockCrypt): Uint8Array {
    if (iv.length !== blockSize)
        throw new RangeError(`iv 长度必须为 ${blockSize} 字节。`);
    const source = new Uint8Array(ciphertext);
    if (source.length === 0 || source.length % blockSize !== 0) {
        throw new Error("无效的 CBC 密文长度。");
    }
    const plaintext = new Uint8Array(source.length);
    let previous = iv;
    for (let offset = 0; offset < source.length; offset += blockSize) {
        const block = source.subarray(offset, offset + blockSize);
        const decrypted = blockCrypt(block);
        plaintext.set(xorBlocks(decrypted, previous, blockSize), offset);
        previous = block;
    }
    return pkcs7Unpad(plaintext, blockSize);
}
/**
 * 由 8 字节 DES 密钥创建单分组加密或解密函数。
 * @param key 8 字节 DES 密钥。
 * @param encrypt 为 true 时加密，为 false 时解密。
 * @returns 单分组 DES 转换函数。
 * @throws {RangeError} 密钥长度不是 8 字节时抛出。
 */
function createDesBlockCrypt(key: Uint8Array, encrypt: boolean): BlockCrypt {
    if (key.length !== 8)
        throw new RangeError("DES 密钥长度必须为 8 字节。");
    const subkeys = createDESSubkeys(key);
    return encrypt
        ? /** DES 单分组加密。 @param block 8 字节明文。 @returns 8 字节密文。 */ (block: Uint8Array) => desCryptBlock(block, subkeys, false)
        : /** DES 单分组解密。 @param block 8 字节密文。 @returns 8 字节明文。 */ (block: Uint8Array) => desCryptBlock(block, subkeys, true);
}
/**
 * 由 16 或 24 字节密钥创建 TripleDES EDE 单分组转换函数。
 * @param key 16 字节（2-key）或 24 字节（3-key）密钥。
 * @param encrypt 为 true 时加密，为 false 时解密。
 * @returns 单分组 TripleDES 转换函数。
 * @throws {RangeError} 密钥长度无效时抛出。
 */
function createDes3BlockCrypt(key: Uint8Array, encrypt: boolean): BlockCrypt {
    if (key.length !== 16 && key.length !== 24) {
        throw new RangeError("TripleDES 密钥长度必须为 16 或 24 字节。");
    }
    const k1 = createDESSubkeys(key.subarray(0, 8));
    const k2 = createDESSubkeys(key.subarray(8, 16));
    const k3 = key.length === 24 ? createDESSubkeys(key.subarray(16, 24)) : k1;
    if (encrypt) {
        return /** TripleDES 单分组加密。 @param block 8 字节明文。 @returns 8 字节密文。 */ (block: Uint8Array) => desCryptBlock(desCryptBlock(desCryptBlock(block, k1, false), k2, true), k3, false);
    }
    return /** TripleDES 单分组解密。 @param block 8 字节密文。 @returns 8 字节明文。 */ (block: Uint8Array) => desCryptBlock(desCryptBlock(desCryptBlock(block, k3, true), k2, false), k1, true);
}
/**
 * 使用指定有效密钥位数创建 RC2 单分组转换函数。
 * @param key RC2 原始密钥字节。
 * @param effectiveKeyBits RC2 有效密钥位数。
 * @param encrypt 为 true 时加密，为 false 时解密。
 * @returns 单分组 RC2 转换函数。
 */
function createRc2BlockCrypt(key: Uint8Array, effectiveKeyBits: number, encrypt: boolean): BlockCrypt {
    const rc2 = new RC2();
    rc2.effectiveKeyBits = effectiveKeyBits;
    rc2.key = key;
    return rc2.createCipher(encrypt);
}
/**
 * 按 RC4 流密码算法对输入执行加密或解密（两者为同一异或操作）。
 * @param key 非空 RC4 密钥。
 * @param input 待转换的输入字节。
 * @returns 与输入等长的输出字节。
 * @throws {RangeError} 密钥为空时抛出。
 */
function rc4Crypt(key: Uint8Array, input: Uint8Array): Uint8Array {
    if (key.length === 0)
        throw new RangeError("RC4 密钥不能为空。");
    const state = new Uint8Array(256);
    for (let i = 0; i < 256; i++)
        state[i] = i;
    let j = 0;
    for (let i = 0; i < 256; i++) {
        j = (j + state[i] + key[i % key.length]) & 0xff;
        const temp = state[i];
        state[i] = state[j];
        state[j] = temp;
    }
    const out = new Uint8Array(input.length);
    let i = 0;
    j = 0;
    for (let index = 0; index < input.length; index++) {
        i = (i + 1) & 0xff;
        j = (j + state[i]) & 0xff;
        const temp = state[i];
        state[i] = state[j];
        state[j] = temp;
        out[index] = input[index] ^ state[(state[i] + state[j]) & 0xff];
    }
    return out;
}
/**
 * 按 PKCS#5 v1.5 实现 PBKDF1 密钥派生，支持 MD2、MD5 与 SHA-1。
 * @param password 口令字节。
 * @param salt 盐值字节。
 * @param iterations 迭代次数。
 * @param digest 底层摘要算法。
 * @param outputLength 输出字节数，不能超过摘要长度。
 * @returns 派生密钥字节。
 * @throws {RangeError} 迭代次数或输出长度无效时抛出。
 */
function pbkdf1(password: Uint8Array, salt: Uint8Array, iterations: number, digest: "md2" | "md5" | "sha1", outputLength: number): Uint8Array {
    if (!Number.isInteger(iterations) || iterations < 1 || iterations > 0x7fffffff) {
        throw new RangeError("PBKDF1 iterations 必须是 1..2147483647 的整数。");
    }
    /**
     * 使用当前所选摘要算法计算一次消息摘要。
     * @param data 待哈希数据。
     * @returns 摘要字节。
     */
    const hash = (data: Uint8Array): Uint8Array => digest === "md2"
        ? new MD2().append(data).digest()
        : digest === "md5"
            ? new MD5().append(data).digest()
            : sha1(data);
    let value: Uint8Array = hash(concatBytes(password, salt));
    for (let i = 1; i < iterations; i++)
        value = hash(value);
    if (outputLength > value.length) {
        throw new RangeError("PBKDF1 输出长度不能超过所选摘要长度。");
    }
    return value.slice(0, outputLength);
}
/**
 * 将原始口令字节逐字节放入 16 位单元高字节为 0 的 BMPString，并追加双字节终止符。
 * @param password 原始口令字节。
 * @returns 以 UTF-16BE 字节形式表示的 BMPString。
 */
function pkcs12PasswordBmp(password: Uint8Array): Uint8Array {
    const out = new Uint8Array(password.length * 2 + 2);
    for (let i = 0; i < password.length; i++)
        out[i * 2 + 1] = password[i];
    return out;
}
/**
 * 将 JavaScript 字符串按 UTF-16BE 编码为 PKCS#12 BMPString，并追加双字节终止符。
 * @param password 原始口令字符串。
 * @returns 以 UTF-16BE 字节形式表示的 BMPString。
 */
function utf16bePasswordBmp(password: string): Uint8Array {
    const out = new Uint8Array(password.length * 2 + 2);
    for (let i = 0; i < password.length; i++) {
        const code = password.charCodeAt(i);
        out[i * 2] = (code >>> 8) & 0xff;
        out[i * 2 + 1] = code & 0xff;
    }
    return out;
}
/**
 * PKCS#12 PBE 口令 BMPString 候选：字符串按现代 OpenSSL（UTF-16BE）优先编码，
 * 并回退 LibreSSL/旧式 asc2uni（UTF-8 字节逐字节补零）以兼容旧固件。
 * @param passphrase 待编码口令。
 * @returns 按尝试顺序排列的口令 BMPString 候选。
 */
function pkcs12PasswordBmpCandidates(passphrase: Passphrase): Uint8Array[] {
    if (typeof passphrase === "string") {
        const modern = utf16bePasswordBmp(passphrase);
        const legacy = pkcs12PasswordBmp(passphraseToBytes(passphrase));
        if (modern.length === legacy.length) {
            let same = true;
            for (let i = 0; i < modern.length; i++) {
                if (modern[i] !== legacy[i]) {
                    same = false;
                    break;
                }
            }
            if (same)
                return [modern];
        }
        return [modern, legacy];
    }
    return [pkcs12PasswordBmp(passphraseToBytes(passphrase))];
}
/**
 * 生成加密时优先采用的主 PKCS#12 口令 BMPString（字符串使用现代 UTF-16BE 编码）。
 * @param passphrase 待编码口令。
 * @returns 主编码形式的口令 BMPString。
 */
function pkcs12PasswordBmpPrimary(passphrase: Passphrase): Uint8Array {
    return typeof passphrase === "string"
        ? utf16bePasswordBmp(passphrase)
        : pkcs12PasswordBmp(passphraseToBytes(passphrase));
}
/**
 * 按 PKCS#12 规范执行基于 SHA-1 的多轮密钥派生。
 * @param passwordBmp BMPString 形式的口令字节。
 * @param salt 盐值字节。
 * @param id 密钥用途标识：1 为加密密钥，2 为 IV，3 为 MAC 密钥。
 * @param iterations 迭代次数。
 * @param outputLength 输出字节长度。
 * @returns 指定长度的派生材料。
 * @throws {RangeError} 迭代次数或输出长度无效时抛出。
 */
function pkcs12Kdf(passwordBmp: Uint8Array, salt: Uint8Array, id: 1 | 2 | 3, iterations: number, outputLength: number): Uint8Array {
    if (!Number.isInteger(iterations) || iterations < 1 || iterations > 0x7fffffff) {
        throw new RangeError("PKCS#12 KDF iterations 必须是 1..2147483647 的整数。");
    }
    if (!Number.isInteger(outputLength) || outputLength < 1 || outputLength > 1024) {
        throw new RangeError("PKCS#12 KDF 输出长度必须是 1..1024 的整数。");
    }
    const u = 20;
    const v = 64;
    const sLength = salt.length === 0 ? 0 : Math.ceil(salt.length / v) * v;
    const pLength = passwordBmp.length === 0 ? 0 : Math.ceil(passwordBmp.length / v) * v;
    const s = new Uint8Array(sLength);
    for (let i = 0; i < sLength; i++)
        s[i] = salt[i % salt.length];
    const p = new Uint8Array(pLength);
    for (let i = 0; i < pLength; i++)
        p[i] = passwordBmp[i % passwordBmp.length];
    const input = new Uint8Array(sLength + pLength);
    input.set(s, 0);
    input.set(p, sLength);
    const diversifier = new Uint8Array(v).fill(id);
    const output = new Uint8Array(outputLength);
    let written = 0;
    while (written < outputLength) {
        let a = sha1(concatBytes(diversifier, input));
        for (let i = 1; i < iterations; i++)
            a = sha1(a);
        const take = Math.min(u, outputLength - written);
        output.set(a.subarray(0, take), written);
        written += take;
        const b = new Uint8Array(v);
        for (let i = 0; i < v; i++)
            b[i] = a[i % u];
        for (let offset = 0; offset < input.length; offset += v) {
            let carry = 1;
            for (let k = v - 1; k >= 0; k--) {
                const sum = input[offset + k] + b[k] + carry;
                input[offset + k] = sum & 0xff;
                carry = sum >>> 8;
            }
        }
    }
    return output;
}
/**
 * 按名称解析受支持的 PBES1 / PKCS#12 PBE 算法，省略时使用 3-key TripleDES-CBC。
 * @param name 可选的 OpenSSL 风格算法名称。
 * @returns 对应的 PBE 算法规格。
 * @throws {TypeError} 名称不是字符串时抛出。
 * @throws {RangeError} 算法不受支持时抛出。
 */
function resolvePbeAlgorithm(name: unknown): PbeAlgorithmSpec {
    const value = name === undefined ? "pbeWithSHAAnd3-KeyTripleDES-CBC" : name;
    if (typeof value !== "string")
        throw new TypeError("PBE 算法名称必须是字符串。");
    const spec = PBE_ALGORITHM_BY_NAME[value.trim().toLowerCase()];
    if (spec === undefined) {
        throw new RangeError(`不支持的 PBES1 / PKCS#12 PBE 算法：“${String(value)}”。`);
    }
    return spec;
}
/**
 * 为 PBES1 或 PKCS#12 PBE 算法派生对称密钥与 IV。
 * @param spec PBE 算法规格。
 * @param passwordBytes UTF-8 或原始口令字节。
 * @param salt 盐值字节。
 * @param iterations 迭代次数。
 * @param pkcs12Password 可选的预编码 PKCS#12 口令 BMPString。
 * @returns 派生得到的密钥与 IV。
 */
function derivePbeMaterial(spec: PbeAlgorithmSpec, passwordBytes: Uint8Array, salt: Uint8Array, iterations: number, pkcs12Password?: Uint8Array): {
    /**
     * 派生的对称加密密钥。
     */
    readonly key: Uint8Array;  
    /**
     * 派生的初始化向量；流密码为空数组。
     */
    readonly iv: Uint8Array;
} {
    if (spec.kdf === "pkcs12-sha1") {
        const passwordBmp = pkcs12Password ?? pkcs12PasswordBmp(passwordBytes);
        const key = pkcs12Kdf(passwordBmp, salt, 1, iterations, spec.keyLength);
        const iv = spec.ivLength === 0
            ? new Uint8Array(0)
            : pkcs12Kdf(passwordBmp, salt, 2, iterations, spec.ivLength);
        return {
            /** 派生的对称加密密钥。 */
            key,
            /** 派生的初始化向量；流密码为空数组。 */
            iv
        };
    }
    const derived = pbkdf1(passwordBytes, salt, iterations, spec.kdf === "pbes1-md2" ? "md2" : spec.kdf === "pbes1-md5" ? "md5" : "sha1", spec.keyLength + spec.ivLength);
    return {
        /** 派生的对称加密密钥。 */
        key: derived.slice(0, spec.keyLength),
        /** 派生的初始化向量；流密码为空数组。 */
        iv: derived.slice(spec.keyLength)
    };
}
/**
 * 使用 PBES1 或 PKCS#12 PBE 派生出的密钥与 IV 加密 PKCS#8 负载数据。
 * @param spec PBE 算法规格。
 * @param passwordBytes 口令字节。
 * @param salt 盐值字节。
 * @param iterations 迭代次数。
 * @param plaintext 待加密负载。
 * @param pkcs12Password 可选的预编码 PKCS#12 口令 BMPString。
 * @returns 加密后的密文字节。
 */
function encryptPbeData(spec: PbeAlgorithmSpec, passwordBytes: Uint8Array, salt: Uint8Array, iterations: number, plaintext: Uint8Array, pkcs12Password?: Uint8Array): Uint8Array {
    const { key, iv } = derivePbeMaterial(spec, passwordBytes, salt, iterations, pkcs12Password);
    if (spec.cipher === "des-cbc") {
        return cbcEncryptWith(8, iv, plaintext, createDesBlockCrypt(key, true));
    }
    if (spec.cipher === "des3-cbc") {
        return cbcEncryptWith(8, iv, plaintext, createDes3BlockCrypt(key, true));
    }
    if (spec.cipher === "rc2-cbc") {
        return cbcEncryptWith(8, iv, plaintext, createRc2BlockCrypt(key, spec.rc2EffectiveBits ?? 128, true));
    }
    return rc4Crypt(key, plaintext);
}
/**
 * 使用 PBES1 或 PKCS#12 PBE 派生出的密钥与 IV 解密负载数据。
 * @param spec PBE 算法规格。
 * @param passwordBytes 口令字节。
 * @param salt 盐值字节。
 * @param iterations 迭代次数。
 * @param ciphertext 待解密密文。
 * @param pkcs12Password 可选的预编码 PKCS#12 口令 BMPString。
 * @returns 解密后的负载字节。
 */
function decryptPbeData(spec: PbeAlgorithmSpec, passwordBytes: Uint8Array, salt: Uint8Array, iterations: number, ciphertext: Uint8Array, pkcs12Password?: Uint8Array): Uint8Array {
    const { key, iv } = derivePbeMaterial(spec, passwordBytes, salt, iterations, pkcs12Password);
    if (spec.cipher === "des-cbc") {
        return cbcDecryptWith(8, iv, ciphertext, createDesBlockCrypt(key, false));
    }
    if (spec.cipher === "des3-cbc") {
        return cbcDecryptWith(8, iv, ciphertext, createDes3BlockCrypt(key, false));
    }
    if (spec.cipher === "rc2-cbc") {
        return cbcDecryptWith(8, iv, ciphertext, createRc2BlockCrypt(key, spec.rc2EffectiveBits ?? 128, false));
    }
    return rc4Crypt(key, ciphertext);
}
/**
 * 解码 PBES1 / PKCS#12 PBE 的 `SEQUENCE { salt, iterationCount }` 参数。
 * @param params 算法参数 DER 元素或 null。
 * @returns 解析并校验后的盐值与迭代次数。
 * @throws {Error} 参数结构或盐值无效时抛出。
 * @throws {RangeError} 迭代次数越界时抛出。
 */
function decodePbeParameter(params: DerElement | null): {
    /**
     * 从参数中读取的盐值字节。
     */
    salt: Uint8Array;  
    /**
     * 从参数中读取的迭代次数。
     */
    iterations: number;
} {
    if (params === null || params.tag !== 0x30) {
        throw new Error("PBES1 / PKCS#12 PBE 参数必须是 SEQUENCE { salt, iterationCount }。");
    }
    const reader = new DerReader(params.value);
    const salt = reader.readOctetString();
    const iterationsValue = reader.readInteger();
    reader.expectEnd();
    if (salt.length === 0)
        throw new Error("PBE salt 不能为空。");
    if (iterationsValue < 1n || iterationsValue > 0x7fffffffn) {
        throw new RangeError("PBE iterationCount 必须在 1..2147483647 之间。");
    }
    return {
        /** 从参数中读取的盐值字节。 */
        salt,
        /** 从参数中读取的迭代次数。 */
        iterations: Number(iterationsValue)
    };
}
/**
 * 解密 PBES1 / PKCS#12 PBE 保护的 PKCS#8 负载，并校验其结构形态。
 * @param spec PBE 算法规格。
 * @param paramsElement 算法参数 DER 元素或 null。
 * @param encryptedData 加密负载字节。
 * @param passphrase 解密口令。
 * @returns 解密得到的 PKCS#8 私钥 DER。
 * @throws {Error} 密文、结构或解密结果无效时抛出。
 */
function decryptPbePayload(spec: PbeAlgorithmSpec, paramsElement: DerElement | null, encryptedData: Uint8Array, passphrase: Passphrase): Uint8Array {
    const { salt, iterations } = decodePbeParameter(paramsElement);
    if (encryptedData.length === 0 ||
        (spec.blockSize > 1 && encryptedData.length % spec.blockSize !== 0)) {
        throw new Error("PBE 密文长度无效。");
    }
    if (spec.kdf === "pkcs12-sha1") {
        for (const candidate of pkcs12PasswordBmpCandidates(passphrase)) {
            try {
                const plaintext = decryptPbeData(spec, new Uint8Array(0), salt, iterations, encryptedData, candidate);
                if (isPkcs8PrivateInfoShape(plaintext))
                    return plaintext;
            }
            catch {
                // 尝试下一个口令编码候选。
            }
        }
        throw new Error("PKCS#8 解密失败：密码错误或密文已损坏。");
    }
    const passwordBytes = passphraseToBytes(passphrase);
    let plaintext: Uint8Array;
    try {
        plaintext = decryptPbeData(spec, passwordBytes, salt, iterations, encryptedData);
    }
    catch {
        throw new Error("PKCS#8 解密失败：密码错误或密文已损坏。");
    }
    if (!isPkcs8PrivateInfoShape(plaintext)) {
        throw new Error("PKCS#8 解密失败：密码错误或密文已损坏。");
    }
    return plaintext;
}
/**
 * 使用 PBES1（PKCS#5 v1.5）或 PKCS#12 PBE 将未加密的 PKCS#8 DER 加密为 EncryptedPrivateKeyInfo DER。
 * 默认算法 `"pbeWithSHAAnd3-KeyTripleDES-CBC"`、2048 次迭代、随机 8 字节盐。
 * @param pkcs8Der 未加密的 PKCS#8 私钥 DER。
 * @param passphrase 加密口令。
 * @param options 可选的 PBE 算法、迭代次数与盐值。
 * @returns DER 编码的 EncryptedPrivateKeyInfo。
 */
export function encryptPbes1Der(pkcs8Der: Uint8Array, passphrase: Passphrase, options?: Pbes1EncryptOptions): Uint8Array {
    ensureUint8Array(pkcs8Der, "pkcs8Der");
    if (!isPkcs8PrivateInfoShape(pkcs8Der)) {
        throw new Error("encryptPbes1Der 需要未加密的 PKCS#8 PrivateKeyInfo / OneAsymmetricKey DER。");
    }
    if (options !== undefined && (options === null || typeof options !== "object")) {
        throw new TypeError("PBES1 加密选项必须是对象。");
    }
    const spec = resolvePbeAlgorithm(options?.algorithm);
    const iterations = options?.iterations ?? 2048;
    if (!Number.isInteger(iterations) || iterations < 1 || iterations > 0x7fffffff) {
        throw new RangeError("iterations 必须是 1..2147483647 的整数。");
    }
    let salt: Uint8Array;
    if (options?.salt === undefined) {
        salt = randomBytes(8);
    }
    else {
        ensureUint8Array(options.salt, "salt");
        if (options.salt.length < 8 || options.salt.length > 65535) {
            throw new RangeError("salt 长度必须在 8..65535 字节之间。");
        }
        salt = new Uint8Array(options.salt);
    }
    const passwordBytes = passphraseToBytes(passphrase);
    const pkcs12Password = spec.kdf === "pkcs12-sha1"
        ? pkcs12PasswordBmpPrimary(passphrase)
        : undefined;
    const encryptedData = encryptPbeData(spec, passwordBytes, salt, iterations, pkcs8Der, pkcs12Password);
    const pbeParameter = new DerWriter().writeSequence(new DerWriter().writeOctetString(salt), new DerWriter().writeInteger(iterations));
    const algorithm = new DerWriter().writeSequence(new DerWriter().writeObjectIdentifier(spec.oid), pbeParameter);
    return new DerWriter().writeSequence(algorithm, new DerWriter().writeOctetString(encryptedData)).toBytes();
}
/**
 * 将 `"PRIVATE KEY"` PEM 使用 PBES1 / PKCS#12 PBE 加密为 `"ENCRYPTED PRIVATE KEY"` PEM。
 * @param pkcs8Pem 未加密的 `"PRIVATE KEY"` PEM 文本。
 * @param passphrase 加密口令。
 * @param options 可选的 PBE 算法、迭代次数与盐值。
 * @returns 加密后的 `"ENCRYPTED PRIVATE KEY"` PEM 文本。
 */
export function encryptPbes1Pem(pkcs8Pem: string, passphrase: Passphrase, options?: Pbes1EncryptOptions): string {
    const block = decodePem(pkcs8Pem);
    if (block.label !== "PRIVATE KEY") {
        throw new Error(`PBES1/PKCS#12 PBE 加密需要标签 "PRIVATE KEY"，实际为“${block.label}”。`);
    }
    return encodePem("ENCRYPTED PRIVATE KEY", encryptPbes1Der(block.der, passphrase, options));
}
/**
 * 使用 PBES1 / PKCS#12 PBE 解密 EncryptedPrivateKeyInfo DER（不接受 PBES2 算法 OID）。
 * @param encryptedDer 加密 PKCS#8 DER。
 * @param passphrase 解密口令。
 * @returns 解密得到的未加密 PKCS#8 DER。
 */
export function decryptPbes1Der(encryptedDer: Uint8Array, passphrase: Passphrase): Uint8Array {
    ensureUint8Array(encryptedDer, "encryptedDer");
    if (encryptedDer.length === 0)
        throw new Error("加密 PKCS#8 DER 内容为空。");
    const structure = parseEncryptedPkcs8Structure(new Uint8Array(encryptedDer));
    const spec = PBE_ALGORITHM_BY_OID[structure.algorithm.oid];
    if (spec === undefined) {
        throw new RangeError(`算法 OID “${structure.algorithm.oid}” 不是支持的 PBES1 / PKCS#12 PBE。`);
    }
    return decryptPbePayload(spec, structure.algorithm.params, structure.encryptedData, passphrase);
}
/**
 * 使用 PBES1 / PKCS#12 PBE 解密 `"ENCRYPTED PRIVATE KEY"` PEM 为 `"PRIVATE KEY"` PEM。
 * @param encryptedPem 加密的 `"ENCRYPTED PRIVATE KEY"` PEM 文本。
 * @param passphrase 解密口令。
 * @returns 解密得到的 `"PRIVATE KEY"` PEM 文本。
 */
export function decryptPbes1Pem(encryptedPem: string, passphrase: Passphrase): string {
    const block = decodePem(encryptedPem);
    if (block.label !== "ENCRYPTED PRIVATE KEY") {
        throw new Error(`PBES1/PKCS#12 PBE 解密需要标签 "ENCRYPTED PRIVATE KEY"，实际为“${block.label}”。`);
    }
    return encodePem("PRIVATE KEY", decryptPbes1Der(block.der, passphrase));
}
/**
 * 规范化传统 OpenSSL PEM 的 EVP_BytesToKey 摘要名称，省略时使用调用方给出的默认值。
 * @param value 待规范化摘要名称。
 * @param fallback 未提供时采用的摘要，默认 `"md5"`。
 * @returns 规范化后的 `"md5"` 或 `"sha1"`。
 * @throws {TypeError} 输入不是字符串时抛出。
 * @throws {RangeError} 摘要不受支持时抛出。
 */
function normalizeLegacyDigest(value: unknown, fallback: LegacyPemDigest = "md5"): LegacyPemDigest {
    if (value === undefined)
        return fallback;
    if (typeof value !== "string")
        throw new TypeError("digest 必须是 \"md5\" 或 \"sha1\"。");
    const key = value.trim().toLowerCase();
    if (key === "md5" || key === "sha1")
        return key;
    throw new RangeError(`不支持的 EVP_BytesToKey 摘要：“${String(value)}”。支持 "md5" 与 "sha1"。`);
}
/**
 * OpenSSL EVP_BytesToKey：连续对 prev || password || salt 做摘要，拼接直到得到 keyLength + ivLength 字节。
 * @param password 口令字节。
 * @param salt 盐值字节。
 * @param keyLength 需要派生的密钥字节数。
 * @param ivLength 需要派生的 IV 字节数。
 * @param digest 使用的 MD5 或 SHA-1 摘要。
 * @returns 从派生字节流切出的密钥与 IV。
 */
function evpBytesToKey(password: Uint8Array, salt: Uint8Array, keyLength: number, ivLength: number, digest: LegacyPemDigest): {
    /**
     * 派生得到的对称密钥。
     */
    readonly key: Uint8Array;  
    /**
     * 派生得到的初始化向量。
     */
    readonly iv: Uint8Array;
} {
    const needed = keyLength + ivLength;
    let derived: Uint8Array = new Uint8Array(0);
    let previous: Uint8Array = new Uint8Array(0);
    while (derived.length < needed) {
        const input = concatBytes(previous, password, salt);
        previous = digest === "md5" ? new MD5().append(input).digest() : sha1(input);
        derived = concatBytes(derived, previous);
    }
    return {
        /** 派生得到的对称密钥。 */
        key: derived.slice(0, keyLength),
        /** 派生得到的初始化向量。 */
        iv: derived.slice(keyLength, keyLength + ivLength)
    };
}
/**
 * 在大小写不敏感的 PEM 头部映射中查找指定名称的值。
 * @param headers PEM 头部记录。
 * @param name 待查找的头部名称。
 * @returns 头部值或 undefined。
 */
function getPemHeader(headers: Readonly<Record<string, string>>, name: string): string | undefined {
    const wanted = name.toLowerCase();
    for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === wanted)
            return headers[key];
    }
    return undefined;
}
/**
 * 从传统 OpenSSL PEM 头部解析出的加密信息。
 */
interface LegacyPemHeaderInfo {
    /**
     * 头部 `DEK-Info` 指定的对称算法规格。
     */
    readonly spec: CipherSpec;
    /**
     * 从 `DEK-Info` 十六进制字段解析出的 IV。
     */
    readonly iv: Uint8Array;
}
/**
 * 解析传统 OpenSSL PEM 的 `Proc-Type` 与 `DEK-Info` 头部，提取算法和 IV。
 * @param headers PEM 头部映射。
 * @returns 解析出的加密信息；没有相关头部时为 null。
 * @throws {Error} 头部组合、Proc-Type、DEK-Info 或 IV 不合法时抛出。
 */
function parseLegacyPemHeaderInfo(headers: Readonly<Record<string, string>> | undefined): LegacyPemHeaderInfo | null {
    if (headers === undefined || Object.keys(headers).length === 0)
        return null;
    const procType = getPemHeader(headers, "Proc-Type");
    const dekInfo = getPemHeader(headers, "DEK-Info");
    if (procType === undefined && dekInfo === undefined) {
        throw new Error(`不支持的 PEM 头：${Object.keys(headers).join(", ")}。`);
    }
    if (procType === undefined || dekInfo === undefined) {
        throw new Error("传统加密 PEM 缺少 Proc-Type 或 DEK-Info 头。");
    }
    const procParts = procType.split(",").map(
        /**
         * 整理 Proc-Type 字段。
         * @param part 逗号分隔的头字段分量。
         * @returns 去除首尾空白的分量。
         */
        (part) => part.trim()
    );
    if (procParts.length !== 2 || procParts[0] !== "4" || procParts[1].toUpperCase() !== "ENCRYPTED") {
        throw new Error(`不支持的 Proc-Type：“${procType}”，仅支持 4,ENCRYPTED。`);
    }
    const commaIndex = dekInfo.indexOf(",");
    if (commaIndex <= 0)
        throw new Error(`无效的 DEK-Info：“${dekInfo}”。`);
    const cipherName = dekInfo.slice(0, commaIndex).trim();
    const ivHex = dekInfo.slice(commaIndex + 1).trim();
    if (ivHex.length === 0 || ivHex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(ivHex)) {
        throw new Error(`无效的 DEK-Info IV：“${ivHex}”。`);
    }
    const spec = resolveCipherSpec(cipherName, "传统 PEM 加密算法");
    const iv = hexToBytes(ivHex);
    if (iv.length !== spec.ivLength) {
        throw new Error(`${spec.legacyName} DEK-Info IV 长度必须为 ${spec.ivLength} 字节。`);
    }
    return {
        /** 从加密头识别出的对称算法规格。 */
        spec,
        /** 分组加密使用的初始化向量。 */
        iv
    };
}
/**
 * 判断字节数组能否无尾随数据地解析为一个 DER SEQUENCE，用于传统 PEM 解密结果校验。
 * @param data 待检测字节。
 * @returns 结构完整且顶层为 SEQUENCE 时为 true。
 */
function looksLikeDerSequence(data: Uint8Array): boolean {
    try {
        const reader = new DerReader(data);
        reader.readSequence();
        reader.expectEnd();
        return true;
    }
    catch {
        return false;
    }
}
/**
 * 解密单个带传统加密头的 PEM 块，并尝试配置的 EVP_BytesToKey 摘要。
 * @param block 含 `Proc-Type` / `DEK-Info` 的 PEM 块。
 * @param passphrase 解密口令。
 * @param options 可选的摘要选择。
 * @returns 保留原标签与解密后 DER 的块数据。
 * @throws {Error} 缺少加密头、口令错误、密文损坏或结果不是 DER SEQUENCE 时抛出。
 */
function decryptLegacyPemBlock(block: PemBlock, passphrase: Passphrase, options?: LegacyPemDecryptOptions): {
    /**
     * 原 PEM 块的类型标签。
     */
    readonly label: string;  
    /**
     * 解密得到的 DER 字节。
     */
    readonly der: Uint8Array;
} {
    const headerInfo = parseLegacyPemHeaderInfo(block.headers);
    if (headerInfo === null)
        throw new Error("PEM 块不包含传统加密头。");
    if (options !== undefined && (options === null || typeof options !== "object")) {
        throw new TypeError("解密选项必须是对象。");
    }
    const digestOption = options?.digest ?? "auto";
    let digests: LegacyPemDigest[];
    if (digestOption === "auto") {
        digests = ["md5", "sha1"];
    }
    else if (digestOption === "md5" || digestOption === "sha1") {
        digests = [digestOption];
    }
    else {
        throw new RangeError(`不支持的 legacy digest：“${String(digestOption)}”。`);
    }
    const password = passphraseToBytes(passphrase);
    for (const digest of digests) {
        try {
            // OpenSSL 传统 PEM 用 DEK-Info 中 IV 的前 8 字节作为 EVP_BytesToKey salt，实际 CBC IV 使用完整头部 IV。
            const { key } = evpBytesToKey(password, headerInfo.iv.slice(0, 8), headerInfo.spec.keyLength, 0, digest);
            const plaintext = cbcDecrypt(headerInfo.spec, key, headerInfo.iv, block.der);
            if (!looksLikeDerSequence(plaintext))
                continue;
            return {
                /** 原 PEM 块的类型标签。 */
                label: block.label,
                /** 解密得到的 DER 字节。 */
                der: plaintext
            };
        }
        catch {
            // 尝试下一个摘要。
        }
    }
    throw new Error("PEM 解密失败：密码错误或密文已损坏。");
}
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
export function encryptLegacyPem(der: Uint8Array, label: string, passphrase: Passphrase, options?: LegacyPemEncryptOptions): string {
    ensureUint8Array(der, "der");
    validatePemLabel(label);
    if (options !== undefined && (options === null || typeof options !== "object")) {
        throw new TypeError("传统 PEM 加密选项必须是对象。");
    }
    const spec = resolveCipherSpec(options?.cipher ?? "aes-256-cbc", "传统 PEM 加密算法");
    const digest = normalizeLegacyDigest(options?.digest, "md5");
    let iv: Uint8Array;
    if (options?.iv === undefined) {
        iv = randomBytes(spec.ivLength);
    }
    else {
        ensureUint8Array(options.iv, "iv");
        if (options.iv.length !== spec.ivLength) {
            throw new RangeError(`iv 长度必须为 ${spec.ivLength} 字节。`);
        }
        iv = new Uint8Array(options.iv);
    }
    const password = passphraseToBytes(passphrase);
    const { key } = evpBytesToKey(password, iv.slice(0, 8), spec.keyLength, 0, digest);
    const encrypted = cbcEncrypt(spec, key, iv, der);
    const dekInfo = `${spec.legacyName},${bytesToHex(iv).toUpperCase()}`;
    return encodePemWithHeaders(label, encrypted, [
        ["Proc-Type", "4,ENCRYPTED"],
        ["DEK-Info", dekInfo]
    ]);
}
/**
 * 解密传统 OpenSSL `Proc-Type` / `DEK-Info` 加密 PEM，返回含解密后 DER 的 `PemBlock`。
 * `pemOrBlock` 可为 PEM 文本（自动查找第一个加密块）或 `decodePemBlocks` 返回的块。
 * @param pemOrBlock PEM 文本或已解码的 PEM 块。
 * @param passphrase 解密口令。
 * @param options 可选的 EVP_BytesToKey 摘要设置。
 * @returns 含解密后 DER 且保留标签的 PEM 块。
 */
export function decryptLegacyPem(pemOrBlock: string | PemBlock, passphrase: Passphrase, options?: LegacyPemDecryptOptions): PemBlock {
    let block: PemBlock;
    if (typeof pemOrBlock === "string") {
        const blocks = decodePemBlocks(pemOrBlock);
        const headerBlocks = blocks.filter(
            /**
             * 筛选带有头字段的块。
             * @param candidate 待检查的 PEM 块。
             * @returns 至少存在一个头字段时为真。
             */
            (candidate) => candidate.headers !== undefined && Object.keys(candidate.headers).length > 0
        );
        if (headerBlocks.length === 0)
            throw new Error("未找到传统加密 PEM 块。");
        block = headerBlocks.find(
            /**
             * 识别传统加密头。
             * @param candidate 带头字段的 PEM 块。
             * @returns 存在 Proc-Type 或 DEK-Info 时为真。
             */
            (candidate) => getPemHeader(candidate.headers!, "Proc-Type") !== undefined ||
            getPemHeader(candidate.headers!, "DEK-Info") !== undefined
        ) ?? headerBlocks[0];
    }
    else if (pemOrBlock !== null && typeof pemOrBlock === "object" &&
        typeof pemOrBlock.label === "string" && pemOrBlock.der instanceof Uint8Array) {
        block = pemOrBlock;
    }
    else {
        throw new TypeError("pemOrBlock 必须是 PEM 字符串或 PemBlock。");
    }
    const decrypted = decryptLegacyPemBlock(block, passphrase, options);
    return {
        /** PEM 首尾标签中的类型文本，例如 `"PRIVATE KEY"`。 */
        label: decrypted.label,
        /** Base64 解码后的字节；传统加密 PEM 中为密文字节。 */
        der: decrypted.der
    };
}
/**
 * 判断字节数组是否符合未加密 PKCS#8 PrivateKeyInfo / OneAsymmetricKey 的顶层结构。
 * @param der 待检测 DER 字节。
 * @returns 结构可解析且无尾随数据时为 true。
 */
function isPkcs8PrivateInfoShape(der: Uint8Array): boolean {
    try {
        const sequence = readTopLevelSequence(der);
        const version = sequence.readInteger();
        if (version !== 0n && version !== 1n)
            return false;
        readAlgorithmIdentifier(sequence);
        sequence.readOctetString();
        readPkcs8OptionalFields(sequence, version);
        sequence.expectEnd();
        return true;
    }
    catch {
        return false;
    }
}
/**
 * 按 PBES2 使用 PBKDF2 或 scrypt 派生密钥并加密 PKCS#8 负载，输出 EncryptedPrivateKeyInfo DER。
 * @param plaintext 未加密 PKCS#8 私钥 DER。
 * @param passphrase 已编码为 UTF-8 字节的口令。
 * @param options 规范化后的 PBES2 参数。
 * @returns DER 编码的 EncryptedPrivateKeyInfo。
 */
function encryptPbes2Payload(plaintext: Uint8Array, passphrase: Uint8Array, options: NormalizedPbes2Options): Uint8Array {
    let key: Uint8Array;
    let keyDerivationFunction: DerWriter;
    if (options.kdf.kind === "pbkdf2") {
        key = pbkdf2Hmac(passphrase, options.salt, options.kdf.iterations, options.keyLength, "SHA-256");
        const prf = new DerWriter().writeSequence(new DerWriter().writeObjectIdentifier(OID_HMAC_SHA256), new DerWriter().writeNull());
        const pbkdf2ParamFields = new DerWriter()
            .writeOctetString(options.salt)
            .writeInteger(options.kdf.iterations);
        if (options.spec.kind === "rc2") {
            pbkdf2ParamFields.writeInteger(options.keyLength);
        }
        pbkdf2ParamFields.writeRaw(prf.toBytes());
        const pbkdf2Params = new DerWriter().writeSequence(pbkdf2ParamFields);
        keyDerivationFunction = new DerWriter().writeSequence(new DerWriter().writeObjectIdentifier(OID_PBKDF2), pbkdf2Params);
    }
    else {
        key = scrypt(passphrase, options.salt, {
            /** 成本参数 N（必须是大于 1 的 2 的幂），默认 16384。 */
            cost: options.kdf.cost,
            /** 块大小参数 r，默认 8。 */
            blockSize: options.kdf.blockSize,
            /** 并行化参数 p，默认 1。 */
            parallelization: options.kdf.parallelization,
            /** 派生密钥字节数，默认 32。 */
            keyLength: options.keyLength
        });
        const scryptParams = new DerWriter().writeSequence(new DerWriter().writeOctetString(options.salt), new DerWriter().writeInteger(options.kdf.cost), new DerWriter().writeInteger(options.kdf.blockSize), new DerWriter().writeInteger(options.kdf.parallelization), new DerWriter().writeInteger(options.keyLength));
        keyDerivationFunction = new DerWriter().writeSequence(new DerWriter().writeObjectIdentifier(OID_SCRYPT), scryptParams);
    }
    const blockSpec = options.spec.kind === "rc2"
        ? {
            /** 沿用已选算法的分组与向量规格。 */
            ...options.spec,
            /** 对称密钥的字节长度。 */
            keyLength: options.keyLength,
            /** RC2 有效密钥位数。 */
            rc2EffectiveBits: options.rc2EffectiveBits ?? 128
        }
        : options.spec;
    const encryptedData = cbcEncrypt(blockSpec, key, options.iv, plaintext);
    let encryptionScheme: DerWriter;
    if (options.spec.kind === "rc2") {
        const version = rc2ParameterVersionForEffectiveBits(options.rc2EffectiveBits ?? 128);
        const rc2Params = new DerWriter();
        if (version !== null)
            rc2Params.writeInteger(version);
        rc2Params.writeOctetString(options.iv);
        encryptionScheme = new DerWriter().writeSequence(new DerWriter().writeObjectIdentifier(options.spec.pbes2Oid), new DerWriter().writeSequence(rc2Params));
    }
    else {
        encryptionScheme = new DerWriter().writeSequence(new DerWriter().writeObjectIdentifier(options.spec.pbes2Oid), new DerWriter().writeOctetString(options.iv));
    }
    const pbes2Params = new DerWriter().writeSequence(keyDerivationFunction, encryptionScheme);
    const algorithm = new DerWriter().writeSequence(new DerWriter().writeObjectIdentifier(OID_PBES2), pbes2Params);
    return new DerWriter().writeSequence(algorithm, new DerWriter().writeOctetString(encryptedData)).toBytes();
}
/**
 * 解析 PBES2 参数并以 PBKDF2 或 scrypt 派生密钥，解密并校验 PKCS#8 负载。
 * @param paramsElement PBES2 AlgorithmIdentifier 的参数 DER 元素。
 * @param encryptedData 加密负载字节。
 * @param passphrase 已编码为 UTF-8 字节的口令。
 * @returns 解密得到的 PKCS#8 私钥 DER。
 * @throws {Error} 参数、算法、PRF、密文或解密结果无效时抛出。
 */
function decryptPbes2Payload(paramsElement: DerElement | null, encryptedData: Uint8Array, passphrase: Uint8Array): Uint8Array {
    if (paramsElement === null || paramsElement.tag !== 0x30) {
        throw new Error("PBES2 参数必须是 SEQUENCE。");
    }
    const paramsReader = new DerReader(paramsElement.value);
    const keyDerivationFunction = readAlgorithmIdentifier(paramsReader);
    const encryptionScheme = readAlgorithmIdentifier(paramsReader);
    paramsReader.expectEnd();
    const cipherSpec = PBES2_CIPHER_BY_OID[encryptionScheme.oid];
    if (cipherSpec === undefined) {
        throw new Error(`不支持的 PBES2 对称加密算法 OID：“${encryptionScheme.oid}”。`);
    }
    let blockSpec = cipherSpec;
    let iv: Uint8Array;
    if (cipherSpec.kind === "rc2") {
        if (encryptionScheme.params === null || encryptionScheme.params.tag !== 0x30) {
            throw new Error("RC2-CBC 参数必须是 SEQUENCE { rc2ParameterVersion, iv }。");
        }
        const rc2Reader = new DerReader(encryptionScheme.params.value);
        let version: bigint | null = null;
        if (rc2Reader.hasMore() && rc2Reader.peekTag() === 0x02) {
            version = rc2Reader.readInteger();
        }
        iv = rc2Reader.readOctetString();
        rc2Reader.expectEnd();
        if (iv.length !== 8)
            throw new Error("RC2-CBC IV 长度必须为 8 字节。");
        const effectiveKeyBits = rc2EffectiveBitsFromParameterVersion(version);
        blockSpec = {
            /** 保留所选密码算法的其他规格。 */
            ...cipherSpec,
            /** RC2 默认有效密钥位数；仅 RC2 规格提供。 */
            rc2EffectiveBits: effectiveKeyBits
        };
    }
    else {
        if (encryptionScheme.params === null || encryptionScheme.params.tag !== 0x04) {
            throw new Error("PBES2 对称加密参数必须是 OCTET STRING IV。");
        }
        iv = encryptionScheme.params.value;
        if (iv.length !== cipherSpec.ivLength) {
            throw new Error(`${cipherSpec.legacyName} IV 长度必须为 ${cipherSpec.ivLength} 字节。`);
        }
    }
    if (encryptedData.length === 0 || encryptedData.length % cipherSpec.blockSize !== 0) {
        throw new Error("加密 PKCS#8 密文长度无效。");
    }
    let keyLength = cipherSpec.keyLength;
    let key: Uint8Array;
    if (keyDerivationFunction.oid === OID_PBKDF2) {
        if (keyDerivationFunction.params === null || keyDerivationFunction.params.tag !== 0x30) {
            throw new Error("PBKDF2 参数必须是 SEQUENCE。");
        }
        const kdfReader = new DerReader(keyDerivationFunction.params.value);
        const salt = kdfReader.readOctetString();
        if (salt.length === 0)
            throw new Error("PBKDF2 salt 不能为空。");
        const iterationsValue = kdfReader.readInteger();
        if (iterationsValue < 1n || iterationsValue > 0x7fffffffn) {
            throw new RangeError("PBKDF2 iterationCount 必须在 1..2147483647 之间。");
        }
        let encodedKeyLength: number | null = null;
        if (kdfReader.hasMore() && kdfReader.peekTag() === 0x02) {
            const keyLengthValue = kdfReader.readInteger();
            if (keyLengthValue < 1n || keyLengthValue > BigInt(Number.MAX_SAFE_INTEGER)) {
                throw new RangeError("PBKDF2 keyLength 无效。");
            }
            encodedKeyLength = Number(keyLengthValue);
        }
        let prf: AlgorithmIdentifierValue | null = null;
        if (kdfReader.hasMore())
            prf = readAlgorithmIdentifier(kdfReader);
        kdfReader.expectEnd();
        let prfHash: Pbkdf2PrfHash;
        if (prf === null) {
            // RFC 8018：省略 prf 时默认为 hmacWithSHA1（OpenSSL / LibreSSL 默认加密输出）。
            prfHash = "SHA-1";
        }
        else if (prf.oid === OID_HMAC_SHA256) {
            prfHash = "SHA-256";
        }
        else if (prf.oid === OID_HMAC_SHA1) {
            prfHash = "SHA-1";
        }
        else if (prf.oid === OID_HMAC_SHA384) {
            prfHash = "SHA-384";
        }
        else if (prf.oid === OID_HMAC_SHA512) {
            prfHash = "SHA-512";
        }
        else {
            throw new Error(`不支持的 PBKDF2 PRF OID：“${prf.oid}”，支持 HMAC-SHA1/256/384/512。`);
        }
        if (prf !== null)
            assertNullAlgorithmParams(prf.params, "PBKDF2 PRF");
        if (encodedKeyLength !== null) {
            if (cipherSpec.kind === "rc2") {
                if (encodedKeyLength < 1 || encodedKeyLength > 128) {
                    throw new RangeError("RC2 PBKDF2 keyLength 必须在 1..128 字节之间。");
                }
                keyLength = encodedKeyLength;
            }
            else if (encodedKeyLength !== cipherSpec.keyLength) {
                throw new Error("PBKDF2 keyLength 与对称加密算法所需密钥长度不一致。");
            }
        }
        key = pbkdf2Hmac(passphrase, salt, Number(iterationsValue), keyLength, prfHash);
    }
    else if (keyDerivationFunction.oid === OID_SCRYPT) {
        if (keyDerivationFunction.params === null || keyDerivationFunction.params.tag !== 0x30) {
            throw new Error("scrypt 参数必须是 SEQUENCE。");
        }
        const scryptReader = new DerReader(keyDerivationFunction.params.value);
        const salt = scryptReader.readOctetString();
        if (salt.length === 0)
            throw new Error("scrypt salt 不能为空。");
        const costValue = scryptReader.readInteger();
        const blockSizeValue = scryptReader.readInteger();
        const parallelizationValue = scryptReader.readInteger();
        let encodedKeyLength: number | null = null;
        if (scryptReader.hasMore() && scryptReader.peekTag() === 0x02) {
            const keyLengthValue = scryptReader.readInteger();
            if (keyLengthValue < 1n || keyLengthValue > BigInt(Number.MAX_SAFE_INTEGER)) {
                throw new RangeError("scrypt keyLength 无效。");
            }
            encodedKeyLength = Number(keyLengthValue);
        }
        scryptReader.expectEnd();
        if (costValue > 0x100000n || blockSizeValue > 32n || parallelizationValue > 16n) {
            throw new RangeError("scrypt 参数超出支持范围（N <= 1048576，r <= 32，p <= 16）。");
        }
        const scryptParams = normalizeScryptParams(Number(costValue), Number(blockSizeValue), Number(parallelizationValue));
        if (encodedKeyLength !== null) {
            if (cipherSpec.kind === "rc2") {
                if (encodedKeyLength < 1 || encodedKeyLength > 128) {
                    throw new RangeError("RC2 scrypt keyLength 必须在 1..128 字节之间。");
                }
                keyLength = encodedKeyLength;
            }
            else if (encodedKeyLength !== cipherSpec.keyLength) {
                throw new Error("scrypt keyLength 与对称加密算法所需密钥长度不一致。");
            }
        }
        key = scrypt(passphrase, salt, {
            /** 成本参数 N（必须是大于 1 的 2 的幂），默认 16384。 */
            cost: scryptParams.cost,
            /** 块大小参数 r，默认 8。 */
            blockSize: scryptParams.blockSize,
            /** 并行化参数 p，默认 1。 */
            parallelization: scryptParams.parallelization,
            /** 派生密钥字节数，默认 32。 */
            keyLength
        });
    }
    else {
        throw new Error(`不支持的 PBES2 密钥派生函数 OID：“${keyDerivationFunction.oid}”。支持 PBKDF2 与 scrypt。`);
    }
    if (cipherSpec.kind === "rc2") {
        blockSpec = {
            /** 沿用已解析的分组密码参数。 */
            ...blockSpec,
            /** 对称密钥所需字节长度。 */
            keyLength,
            /** RC2 默认有效密钥位数；仅 RC2 规格提供。 */
            rc2EffectiveBits: blockSpec.rc2EffectiveBits ?? 128
        };
    }
    let plaintext: Uint8Array;
    try {
        plaintext = cbcDecrypt(blockSpec, key, iv, encryptedData);
    }
    catch {
        throw new Error("PKCS#8 解密失败：密码错误或密文已损坏。");
    }
    if (!isPkcs8PrivateInfoShape(plaintext)) {
        throw new Error("PKCS#8 解密失败：密码错误或密文已损坏。");
    }
    return plaintext;
}
/**
 * 解析 EncryptedPrivateKeyInfo 结构，提取算法标识与加密数据。
 * @param der DER 编码的加密 PKCS#8。
 * @returns 算法标识与密文字节。
 */
function parseEncryptedPkcs8Structure(der: Uint8Array): {
    /**
     * 加密所用的算法标识（PBES2 或 PBES1/PKCS#12 PBE）。
     */
    readonly algorithm: AlgorithmIdentifierValue;
    /**
     * OCTET STRING 中的密文字节。
     */
    readonly encryptedData: Uint8Array;
} {
    const sequence = readTopLevelSequence(der);
    const algorithm = readAlgorithmIdentifier(sequence);
    const encryptedData = sequence.readOctetString();
    sequence.expectEnd();
    return {
        /** 加密所用的算法标识（PBES2 或 PBES1/PKCS#12 PBE）。 */
        algorithm,
        /** OCTET STRING 中的密文字节。 */
        encryptedData
    };
}
/**
 * 根据结构中的算法 OID 分派 PBES2、PBES1 或 PKCS#12 PBE 解密。
 * @param structure 已解析的加密 PKCS#8 结构。
 * @param passphrase 解密口令。
 * @returns 解密得到的未加密 PKCS#8 DER。
 * @throws {Error} 算法 OID 不受支持或解密失败时抛出。
 */
function decryptEncryptedPkcs8Structure(structure: {
    /**
     * 加密所用的算法标识。
     */
    readonly algorithm: AlgorithmIdentifierValue;  
    /**
     * 密文字节。
     */
    readonly encryptedData: Uint8Array;
}, passphrase: Passphrase): Uint8Array {
    const { algorithm, encryptedData } = structure;
    if (algorithm.oid === OID_PBES2) {
        return decryptPbes2Payload(algorithm.params, encryptedData, passphraseToBytes(passphrase));
    }
    const pbeSpec = PBE_ALGORITHM_BY_OID[algorithm.oid];
    if (pbeSpec !== undefined) {
        return decryptPbePayload(pbeSpec, algorithm.params, encryptedData, passphrase);
    }
    throw new Error(`不支持的加密 PKCS#8 算法 OID：“${algorithm.oid}”。支持 PBES2、PKCS#5 v1.5 PBES1 与 PKCS#12 PBE。`);
}
/**
 * 返回一份将 `encrypted` 标志设为 true 的导入结果副本。
 * @param imported 已解析的 RSA、DSA 或 EC 密钥结果。
 * @returns 标记为来自加密输入的等价结果。
 */
function withEncryptedFlag(imported: ImportedKey): ImportedKey {
    if (imported.type === "rsa")
        return {
            /** 保留原导入结果中的密钥和格式元数据。 */
            ...imported,
            /** 输入是否为受口令保护的加密私钥。 */
            encrypted: true
        };
    if (imported.type === "dsa")
        return {
            /** 保留原导入结果中的密钥和格式元数据。 */
            ...imported,
            /** 输入是否为受口令保护的加密私钥。 */
            encrypted: true
        };
    return {
        /** 保留原导入结果中的密钥和格式元数据。 */
        ...imported,
        /** 输入是否为受口令保护的加密私钥。 */
        encrypted: true
    };
}
/**
 * 解析加密 PKCS#8 私钥，使用口令解密后再解析内部 RSA、DSA 或 EC 私钥。
 * @param der DER 编码的 EncryptedPrivateKeyInfo。
 * @param options 规范化后的导入选项，必须含口令。
 * @returns 带 `encrypted: true` 标记的密钥导入结果。
 * @throws {Error} 缺少口令、算法不支持或解密失败时抛出。
 */
function parseEncryptedPrivateKeyInfo(der: Uint8Array, options: NormalizedImportOptions): ImportedKey {
    if (options.passphrase === undefined) {
        throw new Error("该 PKCS#8 私钥已加密，必须提供 passphrase。");
    }
    const structure = parseEncryptedPkcs8Structure(der);
    const plaintext = decryptEncryptedPkcs8Structure(structure, options.passphrase);
    return withEncryptedFlag(parsePkcs8PrivateInfo(plaintext, options));
}
// ---------------------------------------------------------------------------
// 导入格式识别
// ---------------------------------------------------------------------------
/**
 * 补齐并校验密钥导入选项（格式、EC 实例类型、曲线与旧式摘要）。
 * @param options 用户提供的导入选项。
 * @returns 规范化后的导入选项。
 * @throws {TypeError} 选项或字段类型无效时抛出。
 * @throws {RangeError} 格式、EC 实例类型或旧式摘要不受支持时抛出。
 */
function normalizeImportOptions(options?: ImportKeyOptions): NormalizedImportOptions {
    if (options === undefined)
        return {
            /** 规范化后的期望导入格式。 */
            format: "auto",
            /** 导入 EC 密钥后应构造的实例用途类型。 */
            ecKeyType: "ecdsa"
        };
    if (options === null || typeof options !== "object") {
        throw new TypeError("导入选项必须是对象。");
    }
    const format = options.format ?? "auto";
    if (format !== "auto" && format !== "pkcs1" && format !== "pkcs8" &&
        format !== "spki" && format !== "sec1" && format !== "dsa" &&
        format !== "encrypted-pkcs8") {
        throw new RangeError(`不支持的导入格式：“${String(format)}”。`);
    }
    const ecKeyType = options.ecKeyType ?? "ecdsa";
    if (ecKeyType !== "ecdsa" && ecKeyType !== "ecdh") {
        throw new RangeError(`ecKeyType 必须是 "ecdsa" 或 "ecdh"。`);
    }
    if (options.passphrase !== undefined &&
        typeof options.passphrase !== "string" &&
        !(options.passphrase instanceof Uint8Array)) {
        throw new TypeError("passphrase 必须是字符串或 Uint8Array。");
    }
    let curve: string | undefined;
    if (options.curve !== undefined) {
        if (typeof options.curve !== "string" || options.curve.trim().length === 0) {
            throw new TypeError("curve 必须是非空字符串。");
        }
        curve = normalizeCurveNameLoose(options.curve);
    }
    let legacyDigest: LegacyPemDigest | undefined;
    if (options.legacyDigest !== undefined) {
        if (options.legacyDigest !== "md5" && options.legacyDigest !== "sha1") {
            throw new RangeError('legacyDigest 必须是 "md5" 或 "sha1"。');
        }
        legacyDigest = options.legacyDigest;
    }
    return {
        /** 解密私钥时使用的可选口令。 */
        passphrase: options.passphrase,
        /** 规范化后的期望导入格式。 */
        format,
        /** 导入 EC 密钥后应构造的实例用途类型。 */
        ecKeyType,
        /** 可选的外部曲线约束或 SEC1 曲线补充信息。 */
        curve,
        /** 可选的传统 OpenSSL PEM 摘要算法约束。 */
        legacyDigest
    };
}
/**
 * 自动识别完成后的具体密钥导入格式（不含 `"auto"`）。
 */
type ConcreteImportFormat = Exclude<ImportKeyFormat, "auto">;
/**
 * 根据顶层 DER 子元素标签与数量猜测密钥结构格式。
 * @param der DER 编码密钥字节。
 * @returns 推断出的具体导入格式。
 * @throws {Error} 内容为空或结构无法识别时抛出。
 */
function detectDerFormat(der: Uint8Array): ConcreteImportFormat {
    const children = collectTopLevelChildren(der);
    if (children.length === 0)
        throw new Error("DER 密钥内容为空。");
    const first = children[0];
    const second = children[1];
    if (first.tag === 0x30 && second !== undefined) {
        if (second.tag === 0x03)
            return "spki";
        if (second.tag === 0x04)
            return "encrypted-pkcs8";
        throw new Error("无法识别的 DER 密钥结构。");
    }
    if (first.tag === 0x02 && second !== undefined) {
        if (second.tag === 0x30)
            return "pkcs8";
        if (second.tag === 0x04)
            return "sec1";
        if (second.tag === 0x02) {
            if (children.length === 2)
                return "pkcs1";
            if (children.length === 6)
                return "dsa";
            if (children.length >= 9)
                return "pkcs1";
        }
    }
    throw new Error("无法识别的 DER 密钥结构。");
}
/**
 * 按指定具体格式分派 RSA、DSA、EC 或加密 PKCS#8 密钥解析。
 * @param der DER 编码的密钥字节。
 * @param format 已确定的具体导入格式。
 * @param options 规范化后的导入选项。
 * @returns 解析后的统一密钥结果。
 */
function parseKeyByFormat(der: Uint8Array, format: ConcreteImportFormat, options: NormalizedImportOptions): ImportedKey {
    switch (format) {
        case "pkcs1":
            return parsePkcs1Auto(der);
        case "dsa":
            return parseDsaTraditionalPrivate(der);
        case "pkcs8":
            return parsePkcs8PrivateInfo(der, options);
        case "encrypted-pkcs8":
            return parseEncryptedPrivateKeyInfo(der, options);
        case "spki":
            return parseSpkiPublic(der, options);
        case "sec1":
            return parseSec1Private(der, options);
    }
}
/**
 * 将受支持的 PEM 密钥标签映射为具体导入格式。
 * @param label PEM 类型标签。
 * @returns 对应 DER 结构格式。
 * @throws {Error} 标签不是受支持的密钥标签时抛出。
 */
function pemLabelToFormat(label: string): ConcreteImportFormat {
    switch (label) {
        case "RSA PRIVATE KEY":
        case "RSA PUBLIC KEY":
            return "pkcs1";
        case "PRIVATE KEY":
            return "pkcs8";
        case "ENCRYPTED PRIVATE KEY":
            return "encrypted-pkcs8";
        case "DSA PRIVATE KEY":
            return "dsa";
        case "EC PRIVATE KEY":
            return "sec1";
        case "PUBLIC KEY":
            return "spki";
        default:
            throw new Error(`不支持的密钥 PEM 标签：“${label}”。`);
    }
}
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
export function importKeyDer(der: Uint8Array, options?: ImportKeyOptions): ImportedKey {
    ensureUint8Array(der, "der");
    if (der.length === 0)
        throw new Error("DER 密钥内容为空。");
    der = new Uint8Array(der);
    const normalized = normalizeImportOptions(options);
    const format = normalized.format === "auto" ? detectDerFormat(der) : normalized.format;
    return parseKeyByFormat(der, format, normalized);
}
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
export function importKeyPem(pem: string, options?: ImportKeyOptions): ImportedKey {
    const blocks = decodePemBlocks(pem);
    const normalized = normalizeImportOptions(options);
    /**
     * PEM 导入阶段用于按格式与优先级筛选的候选块。
     */
    type PemCandidate = {
        /**
         * 原始 PEM 块。
         */
        readonly block: PemBlock;
        /**
         * 块在原始 PEM 解码列表中的索引。
         */
        readonly index: number;
        /**
         * 块内容属于密钥还是证书。
         */
        readonly kind: "key" | "certificate";
        /**
         * 该块对应的具体导入格式。
         */
        readonly format: ConcreteImportFormat;
        /**
         * 选择优先级：私钥 0、公钥 1、证书 2。
         */
        readonly priority: number;
    };
    const candidates: PemCandidate[] = [];
    for (let index = 0; index < blocks.length; index++) {
        const block = blocks[index];
        let kind: "key" | "certificate";
        let format: ConcreteImportFormat;
        let priority: number;
        if (block.label === "PRIVATE KEY") {
            kind = "key";
            format = "pkcs8";
            priority = 0;
        }
        else if (block.label === "ENCRYPTED PRIVATE KEY") {
            kind = "key";
            format = "encrypted-pkcs8";
            priority = 0;
        }
        else if (block.label === "RSA PRIVATE KEY") {
            kind = "key";
            format = "pkcs1";
            priority = 0;
        }
        else if (block.label === "DSA PRIVATE KEY") {
            kind = "key";
            format = "dsa";
            priority = 0;
        }
        else if (block.label === "EC PRIVATE KEY") {
            kind = "key";
            format = "sec1";
            priority = 0;
        }
        else if (block.label === "PUBLIC KEY") {
            kind = "key";
            format = "spki";
            priority = 1;
        }
        else if (block.label === "RSA PUBLIC KEY") {
            kind = "key";
            format = "pkcs1";
            priority = 1;
        }
        else if (block.label === "CERTIFICATE" || block.label === "X509 CERTIFICATE" ||
            block.label === "TRUSTED CERTIFICATE") {
            kind = "certificate";
            format = "spki";
            priority = 2;
        }
        else {
            continue;
        }
        candidates.push({
            /** 原始 PEM 块。 */
            block,
            /** 块在原始 PEM 解码列表中的索引。 */
            index,
            /** 块内容属于密钥还是证书。 */
            kind,
            /** 该块对应的具体导入格式。 */
            format,
            /** 选择优先级：私钥 0、公钥 1、证书 2。 */
            priority
        });
    }
    let selectedCandidates = candidates;
    if (normalized.format !== "auto") {
        selectedCandidates = candidates.filter(
            /**
             * 匹配导入格式。
             * @param candidate 候选密钥或证书块。
             * @returns 格式相符或可从证书提取所需公钥时为真。
             */
            (candidate) => candidate.kind === "certificate"
            ? normalized.format === "spki"
            : candidate.format === normalized.format
        );
        if (selectedCandidates.length === 0) {
            if (blocks.length === 1) {
                const labelFormat = pemLabelToFormat(blocks[0].label);
                if (labelFormat !== normalized.format) {
                    throw new Error(`PEM 标签“${blocks[0].label}”与指定格式“${normalized.format}”不一致。`);
                }
            }
            throw new Error(`PEM 中未找到格式为 “${normalized.format}” 的密钥块。`);
        }
    }
    if (selectedCandidates.length === 0) {
        if (blocks.length === 1)
            pemLabelToFormat(blocks[0].label);
        throw new Error("PEM 中未找到可导入的密钥或证书块。");
    }
    const ordered = selectedCandidates.slice().sort(
        /**
         * 按优先级排序，同级保留原顺序。
         * @param left 左侧候选块。
         * @param right 右侧候选块。
         * @returns 优先级差值，同级时返回原始下标差值。
         */
        (left, right) => left.priority - right.priority || left.index - right.index
    );
    const chosen = ordered[0];
    if (chosen.kind === "certificate") {
        if (chosen.block.headers !== undefined && Object.keys(chosen.block.headers).length > 0) {
            throw new Error("不支持带 PEM 头部的证书块。");
        }
        return parseSpkiPublic(extractSpkiDerFromCertificate(chosen.block.der), normalized);
    }
    let curve = normalized.curve;
    if (chosen.format === "sec1" && curve === undefined) {
        for (let index = chosen.index - 1; index >= 0; index--) {
            const block = blocks[index];
            if (block.label !== "EC PARAMETERS")
                continue;
            if (block.headers !== undefined && Object.keys(block.headers).length > 0)
                break;
            try {
                const reader = new DerReader(block.der);
                const element = reader.readElement();
                reader.expectEnd();
                curve = decodeEcParametersElement(element).name;
                break;
            }
            catch {
                // 可选 EC PARAMETERS 块解析失败时仍允许使用密钥块自带的曲线参数。
                continue;
            }
        }
    }
    let der = chosen.block.der;
    let legacyEncrypted = false;
    if (chosen.block.headers !== undefined && Object.keys(chosen.block.headers).length > 0) {
        if (normalized.passphrase === undefined) {
            throw new Error("该 PEM 已使用传统 OpenSSL 方式加密，必须提供 passphrase。");
        }
        der = decryptLegacyPemBlock(chosen.block, normalized.passphrase, {
            /** 传统 PEM 口令派生使用的摘要算法。 */
            digest: normalized.legacyDigest
        }).der;
        legacyEncrypted = true;
    }
    const parseOptions: NormalizedImportOptions = curve === normalized.curve
        ? normalized
        : {
            /** 沿用已规范化的导入选项。 */
            ...normalized,
            /** 可选的外部曲线约束或 SEC1 曲线补充信息。 */
            curve
        };
    const imported = parseKeyByFormat(der, chosen.format, parseOptions);
    return legacyEncrypted ? withEncryptedFlag(imported) : imported;
}
// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------
/**
 * 校验并规范化私钥导出格式。
 * @param format 待校验的格式值。
 * @returns 有效的私钥格式。
 * @throws {RangeError} 格式不受支持时抛出。
 */
function normalizePrivateFormat(format: unknown): PrivateKeyFormat {
    if (format !== "pkcs1" && format !== "pkcs8" && format !== "sec1" && format !== "dsa") {
        throw new RangeError(`不支持的私钥格式：“${String(format)}”。支持 "pkcs1"、"pkcs8"、"sec1"、"dsa"。`);
    }
    return format;
}
/**
 * 校验并规范化公钥导出格式。
 * @param format 待校验的格式值。
 * @returns 有效的公钥格式。
 * @throws {RangeError} 格式不受支持时抛出。
 */
function normalizePublicFormat(format: unknown): PublicKeyFormat {
    if (format !== "pkcs1" && format !== "spki") {
        throw new RangeError(`不支持的公钥格式：“${String(format)}”。支持 "pkcs1"、"spki"。`);
    }
    return format;
}
/**
 * 根据密钥算法类别和 DER 格式选择私钥 PEM 的类型标签。
 * @param family 密钥算法类别。
 * @param format 私钥结构格式。
 * @returns 对应的 PEM 私钥标签。
 */
function privatePemLabel(family: KeyAlgorithm, format: PrivateKeyFormat): string {
    if (family === "rsa")
        return format === "pkcs1" ? "RSA PRIVATE KEY" : "PRIVATE KEY";
    if (family === "ec" && format === "sec1")
        return "EC PRIVATE KEY";
    if (family === "dsa" && format === "dsa")
        return "DSA PRIVATE KEY";
    return "PRIVATE KEY";
}
/**
 * 根据密钥算法类别和 DER 格式选择公钥 PEM 的类型标签。
 * @param family 密钥算法类别。
 * @param format 公钥结构格式。
 * @returns 对应的 PEM 公钥标签。
 */
function publicPemLabel(family: KeyAlgorithm, format: PublicKeyFormat): string {
    return family === "rsa" && format === "pkcs1" ? "RSA PUBLIC KEY" : "PUBLIC KEY";
}
/**
 * 将非对称密钥实例编码为指定格式的未加密私钥 DER。
 * @param key RSA、DSA、ECDsa 或 ECDiffieHellman 实例。
 * @param format 目标私钥 DER 格式。
 * @param pkcs8 可选的 PKCS#8 版本、属性与公钥编码选项。
 * @returns 完整 DER、算法类别与格式。
 * @throws {RangeError} 格式不适用于算法或 pkcs8 选项误用时抛出。
 * @throws {Error} 实例不含私钥时抛出。
 * @throws {TypeError} 密钥实例类型不受支持时抛出。
 */
function encodeUnencryptedPrivateKeyDer(key: AsymmetricKey, format: PrivateKeyFormat, pkcs8?: Pkcs8EncodeOptions): {
    /**
     * 编码得到的私钥 DER 字节。
     */
    der: Uint8Array;  
    /**
     * 对应的密钥算法类别。
     */
    family: KeyAlgorithm;  
    /**
     * 实际采用的私钥结构格式。
     */
    format: PrivateKeyFormat;
} {
    if (pkcs8 !== undefined && format !== "pkcs8") {
        throw new RangeError("pkcs8 编码选项仅适用于 format=\"pkcs8\"。");
    }
    let der: Uint8Array;
    let family: KeyAlgorithm;
    if (key instanceof RSA) {
        family = "rsa";
        if (format === "sec1" || format === "dsa") {
            throw new RangeError("RSA 私钥不支持 SEC1 或传统 DSA 格式。");
        }
        if (!key.privateKey)
            throw new Error("当前 RSA 实例不包含私钥，无法导出。");
        der = format === "pkcs1"
            ? encodeRsaPkcs1PrivateStructure(key)
            : encodeRsaPkcs8Private(key, pkcs8);
    }
    else if (key instanceof DSA) {
        family = "dsa";
        if (format === "pkcs8")
            der = encodeDsaPkcs8Private(key, pkcs8);
        else if (format === "dsa")
            der = encodeDsaTraditionalPrivate(key);
        else
            throw new RangeError("DSA 私钥支持 \"pkcs8\" 与 \"dsa\"（传统 DSA PRIVATE KEY）格式。");
    }
    else if (key instanceof ECDsa || key instanceof ECDiffieHellman) {
        family = "ec";
        if (format === "pkcs1" || format === "dsa") {
            throw new RangeError("EC 私钥不支持 PKCS#1 或传统 DSA 格式。");
        }
        if (!key.privateKey)
            throw new Error("当前 EC 实例不包含私钥，无法导出。");
        der = format === "sec1" ? encodeEcSec1Private(key) : encodeEcPkcs8Private(key, pkcs8);
    }
    else {
        throw new TypeError("key 必须是 RSA、DSA、ECDsa 或 ECDiffieHellman 实例。");
    }
    return {
        /** 编码得到的私钥 DER 字节。 */
        der,
        /** 对应的密钥算法类别。 */
        family,
        /** 实际采用的私钥结构格式。 */
        format
    };
}
/**
 * 构造私钥 DER；若提供口令且格式为 PKCS#8，则使用 PBES2 加密输出。
 * @param key 非对称密钥实例。
 * @param format 规范化后的私钥格式。
 * @param options 可选的加密与 PKCS#8 编码选项。
 * @returns DER 字节、是否加密及算法与格式信息。
 * @throws {TypeError} 选项类型无效时抛出。
 * @throws {RangeError} 加密选项与目标格式不兼容时抛出。
 */
function buildPrivateKeyDer(key: AsymmetricKey, format: PrivateKeyFormat, options?: ExportPrivateKeyOptions): {
    /**
     * 编码或加密后的 DER 字节。
     */
    der: Uint8Array;  
    /**
     * 输出是否为加密的 PKCS#8 结构。
     */
    encrypted: boolean;  
    /**
     * 密钥算法类别。
     */
    family: KeyAlgorithm;  
    /**
     * 实际采用的私钥结构格式。
     */
    format: PrivateKeyFormat;
} {
    if (options !== undefined && (options === null || typeof options !== "object")) {
        throw new TypeError("导出选项必须是对象。");
    }
    const passphrase = options?.passphrase;
    if (passphrase !== undefined && typeof passphrase !== "string" && !(passphrase instanceof Uint8Array)) {
        throw new TypeError("passphrase 必须是字符串或 Uint8Array。");
    }
    const legacySetting = options?.legacyPem;
    if (legacySetting !== undefined && legacySetting !== false && legacySetting !== true &&
        (legacySetting === null || typeof legacySetting !== "object")) {
        throw new TypeError("legacyPem 必须是布尔值或对象。");
    }
    if (legacySetting !== undefined && legacySetting !== false) {
        throw new RangeError("legacyPem 加密仅适用于 exportPrivateKeyPem 的传统私钥格式。");
    }
    const hasCipherOptions = options?.cipher !== undefined || options?.kdf !== undefined ||
        options?.iterations !== undefined || options?.scrypt !== undefined ||
        options?.salt !== undefined || options?.iv !== undefined ||
        options?.rc2 !== undefined || options?.rc2KeyLength !== undefined ||
        options?.rc2EffectiveKeyBits !== undefined;
    if (passphrase === undefined && hasCipherOptions) {
        throw new RangeError("未提供 passphrase 时不能指定加密参数。");
    }
    if (passphrase !== undefined && format !== "pkcs8") {
        throw new RangeError("只有 PKCS#8 私钥支持 passphrase 加密（传统 PEM 请启用 legacyPem）。");
    }
    const encoded = encodeUnencryptedPrivateKeyDer(key, format, options?.pkcs8);
    let der = encoded.der;
    let encrypted = false;
    if (passphrase !== undefined) {
        const normalized = normalizePbes2EncryptOptions({
            /** 保护私钥时使用的对称密码算法。 */
            cipher: options?.cipher,
            /** 保护私钥时使用的密钥派生算法。 */
            kdf: options?.kdf,
            /** 派生密钥所用的迭代次数。 */
            iterations: options?.iterations,
            /** scrypt 参数（kdf="scrypt"）。 */
            scrypt: options?.scrypt,
            /** 派生密钥所用的盐值字节。 */
            salt: options?.salt,
            /** 分组加密使用的初始化向量。 */
            iv: options?.iv,
            /** RC2-CBC 专用密钥长度 / 有效位数配置（仅 cipher="rc2-cbc"）。 */
            rc2: options?.rc2,
            /** `rc2.keyLength` 的顶层别名。 */
            rc2KeyLength: options?.rc2KeyLength,
            /** `rc2.effectiveKeyBits` 的顶层别名。 */
            rc2EffectiveKeyBits: options?.rc2EffectiveKeyBits
        });
        der = encryptPbes2Payload(der, passphraseToBytes(passphrase), normalized);
        encrypted = true;
    }
    return {
        /** 编码或加密后的 DER 字节。 */
        der,
        /** 输出是否为加密的 PKCS#8 结构。 */
        encrypted,
        /** 密钥算法类别。 */
        family: encoded.family,
        /** 实际采用的私钥结构格式。 */
        format
    };
}
/**
 * 将非对称密钥实例编码为指定 DER 格式的公钥。
 * @param key RSA、DSA、ECDsa 或 ECDiffieHellman 实例。
 * @param options 可选的公钥格式选项，默认 SPKI。
 * @returns DER 字节、算法类别与实际格式。
 * @throws {TypeError} 选项或密钥实例类型无效时抛出。
 * @throws {RangeError} 目标格式不适用于该算法时抛出。
 */
function buildPublicKeyDer(key: AsymmetricKey, options?: ExportPublicKeyOptions): {
    /**
     * 编码得到的公钥 DER 字节。
     */
    der: Uint8Array;  
    /**
     * 密钥算法类别。
     */
    family: KeyAlgorithm;  
    /**
     * 实际采用的公钥结构格式。
     */
    format: PublicKeyFormat;
} {
    if (options !== undefined && (options === null || typeof options !== "object")) {
        throw new TypeError("导出选项必须是对象。");
    }
    const format = normalizePublicFormat(options?.format ?? "spki");
    let der: Uint8Array;
    let family: KeyAlgorithm;
    if (key instanceof RSA) {
        family = "rsa";
        der = format === "pkcs1" ? encodeRsaPkcs1PublicStructure(key.publicKey) : encodeRsaSpki(key);
    }
    else if (key instanceof DSA) {
        family = "dsa";
        if (format === "pkcs1")
            throw new RangeError("DSA 公钥不支持 PKCS#1 格式。");
        der = encodeDsaSpki(key);
    }
    else if (key instanceof ECDsa || key instanceof ECDiffieHellman) {
        family = "ec";
        if (format === "pkcs1")
            throw new RangeError("EC 公钥不支持 PKCS#1 格式。");
        der = encodeEcSpki(key);
    }
    else {
        throw new TypeError("key 必须是 RSA、DSA、ECDsa 或 ECDiffieHellman 实例。");
    }
    return {
        /** 编码得到的公钥 DER 字节。 */
        der,
        /** 密钥算法类别。 */
        family,
        /** 实际采用的公钥结构格式。 */
        format
    };
}
/**
 * 导出私钥为 DER。
 * @param key RSA / DSA / ECDsa / ECDiffieHellman 实例（必须包含私钥）。
 * @param format 默认 `"pkcs8"`。RSA 支持 `"pkcs1"` / `"pkcs8"`；DSA 支持 `"pkcs8"` / `"dsa"`（传统 DSA PRIVATE KEY）；
 *               EC 支持 `"sec1"`（含 curve OID）/ `"pkcs8"`。
 * @param options 提供 `passphrase` 时输出加密 PKCS#8（EncryptedPrivateKeyInfo），仅 `format="pkcs8"` 可用。
 *                `pkcs8` 字段可设置 version 0/1、attributes [0] 与 publicKey [1]；DER 不支持传统 PEM 加密头。
 * @returns 未加密或 PBES2 加密的私钥 DER 字节。
 */
export function exportPrivateKeyDer(key: AsymmetricKey, format: PrivateKeyFormat = "pkcs8", options?: ExportPrivateKeyOptions): Uint8Array {
    const normalizedFormat = normalizePrivateFormat(format);
    return buildPrivateKeyDer(key, normalizedFormat, options).der;
}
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
export function exportPrivateKeyPem(key: AsymmetricKey, format: PrivateKeyFormat = "pkcs8", options?: ExportPrivateKeyOptions): string {
    const normalizedFormat = normalizePrivateFormat(format);
    if (options !== undefined && (options === null || typeof options !== "object")) {
        throw new TypeError("导出选项必须是对象。");
    }
    const passphrase = options?.passphrase;
    if (passphrase !== undefined && typeof passphrase !== "string" && !(passphrase instanceof Uint8Array)) {
        throw new TypeError("passphrase 必须是字符串或 Uint8Array。");
    }
    const legacySetting = options?.legacyPem;
    if (legacySetting !== undefined && legacySetting !== false && legacySetting !== true &&
        (legacySetting === null || typeof legacySetting !== "object")) {
        throw new TypeError("legacyPem 必须是布尔值或对象。");
    }
    const legacyActive = legacySetting === true ||
        (legacySetting !== undefined && legacySetting !== false && typeof legacySetting === "object");
    if (legacyActive) {
        if (normalizedFormat === "pkcs8") {
            throw new RangeError("PKCS#8 私钥使用 PBES2 加密，legacyPem 仅适用于 pkcs1、sec1、dsa 格式。");
        }
        if (passphrase === undefined) {
            throw new RangeError("legacyPem 加密需要提供 passphrase。");
        }
        if (options?.pkcs8 !== undefined) {
            throw new RangeError("pkcs8 编码选项仅适用于 format=\"pkcs8\"。");
        }
        if (options?.kdf !== undefined || options?.iterations !== undefined ||
            options?.scrypt !== undefined || options?.salt !== undefined ||
            options?.rc2 !== undefined || options?.rc2KeyLength !== undefined ||
            options?.rc2EffectiveKeyBits !== undefined) {
            throw new RangeError("legacyPem 加密不支持 PBES2 参数（kdf/iterations/scrypt/salt/rc2）。");
        }
        const legacyObject: LegacyPemEncryptOptions = legacySetting === true
            ? {}
            : legacySetting as LegacyPemEncryptOptions;
        const encoded = encodeUnencryptedPrivateKeyDer(key, normalizedFormat);
        const label = privatePemLabel(encoded.family, encoded.format);
        return encryptLegacyPem(encoded.der, label, passphrase, {
            /** 保护私钥时使用的对称密码算法。 */
            cipher: legacyObject.cipher ?? options?.cipher ?? "aes-256-cbc",
            /** 传统 PEM 口令派生使用的摘要算法。 */
            digest: legacyObject.digest,
            /** 分组加密使用的初始化向量。 */
            iv: legacyObject.iv ?? options?.iv
        });
    }
    const built = buildPrivateKeyDer(key, normalizedFormat, options);
    const label = built.encrypted ? "ENCRYPTED PRIVATE KEY" : privatePemLabel(built.family, built.format);
    return encodePem(label, built.der);
}
/**
 * 导出公钥为 DER；默认 SPKI，RSA 可指定 `{ format: "pkcs1" }`。
 * @param key RSA、DSA、ECDsa 或 ECDiffieHellman 公钥实例。
 * @param options 可选的公钥格式选项。
 * @returns DER 编码的公钥。
 */
export function exportPublicKeyDer(key: AsymmetricKey, options?: ExportPublicKeyOptions): Uint8Array {
    return buildPublicKeyDer(key, options).der;
}
/**
 * 导出公钥为 PEM；默认 `PUBLIC KEY`（SPKI），RSA 的 `{ format: "pkcs1" }` 输出 `RSA PUBLIC KEY`。
 * @param key RSA、DSA、ECDsa 或 ECDiffieHellman 公钥实例。
 * @param options 可选的公钥格式选项。
 * @returns 对应标签的 PEM 公钥文本。
 */
export function exportPublicKeyPem(key: AsymmetricKey, options?: ExportPublicKeyOptions): string {
    const built = buildPublicKeyDer(key, options);
    return encodePem(publicPemLabel(built.family, built.format), built.der);
}
// ---------------------------------------------------------------------------
// 显式加密 / 解密 PKCS#8 便捷函数（PEM 版本输入输出均为 PEM）
// ---------------------------------------------------------------------------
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
export function encryptPkcs8Der(pkcs8Der: Uint8Array, passphrase: Passphrase, options?: Pbes2EncryptOptions): Uint8Array {
    ensureUint8Array(pkcs8Der, "pkcs8Der");
    if (!isPkcs8PrivateInfoShape(pkcs8Der)) {
        throw new Error("encryptPkcs8Der 需要未加密的 PKCS#8 PrivateKeyInfo DER。");
    }
    const password = passphraseToBytes(passphrase);
    return encryptPbes2Payload(pkcs8Der, password, normalizePbes2EncryptOptions(options));
}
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
export function decryptPkcs8Der(encryptedDer: Uint8Array, passphrase: Passphrase): Uint8Array {
    ensureUint8Array(encryptedDer, "encryptedDer");
    encryptedDer = new Uint8Array(encryptedDer);
    const structure = parseEncryptedPkcs8Structure(encryptedDer);
    return decryptEncryptedPkcs8Structure(structure, passphrase);
}
/**
 * 将 `"PRIVATE KEY"` PEM 加密为 `"ENCRYPTED PRIVATE KEY"` PEM。
 * @param pkcs8Pem 未加密的 `"PRIVATE KEY"` PEM 文本。
 * @param passphrase 加密口令。
 * @param options 可选的 PBES2 算法与 KDF 参数。
 * @returns 加密后的 `"ENCRYPTED PRIVATE KEY"` PEM 文本。
 */
export function encryptPkcs8Pem(pkcs8Pem: string, passphrase: Passphrase, options?: Pbes2EncryptOptions): string {
    const block = decodePem(pkcs8Pem);
    if (block.label !== "PRIVATE KEY") {
        throw new Error(`加密 PKCS#8 PEM 需要标签 "PRIVATE KEY"，实际为“${block.label}”。`);
    }
    return encodePem("ENCRYPTED PRIVATE KEY", encryptPkcs8Der(block.der, passphrase, options));
}
/**
 * 将 `"ENCRYPTED PRIVATE KEY"` PEM 解密为 `"PRIVATE KEY"` PEM。
 * @param encryptedPem 加密的 `"ENCRYPTED PRIVATE KEY"` PEM 文本。
 * @param passphrase 解密口令。
 * @returns 解密后的 `"PRIVATE KEY"` PEM 文本。
 */
export function decryptPkcs8Pem(encryptedPem: string, passphrase: Passphrase): string {
    const block = decodePem(encryptedPem);
    if (block.label !== "ENCRYPTED PRIVATE KEY") {
        throw new Error(`解密 PKCS#8 PEM 需要标签 "ENCRYPTED PRIVATE KEY"，实际为“${block.label}”。`);
    }
    return encodePem("PRIVATE KEY", decryptPkcs8Der(block.der, passphrase));
}
// ---------------------------------------------------------------------------
// JWK 通用接口（RSA / DSA / EC；DSA JWK 的编解码在此实现）
// ---------------------------------------------------------------------------
/**
 * 解码 DSA JWK 的 Base64URLUInt 字段为无符号大整数。
 * @param value 待解码的字段值。
 * @param name 字段名，用于错误信息。
 * @returns 解码得到的大整数。
 * @throws {TypeError} 字段值不是字符串时抛出。
 * @throws {Error} Base64URL 数据非法时抛出。
 * @throws {RangeError} 解码结果为空时抛出。
 */
function decodeJwkUInt(value: unknown, name: string): bigint {
    if (typeof value !== "string") {
        throw new TypeError(`DSA JWK 字段 ${name} 必须是 Base64URL 字符串。`);
    }
    let bytes: Uint8Array;
    try {
        bytes = base64UrlDecode(value);
    }
    catch {
        throw new Error(`DSA JWK 字段 ${name} 不是有效的 Base64URL 数据。`);
    }
    if (bytes.length === 0)
        throw new RangeError(`DSA JWK 字段 ${name} 不能为空。`);
    return bytesToBigInt(bytes);
}
/**
 * 导出 DSA JWK：`{ kty: "DSA", p, q, g, y, x? }`，各整数按 Base64URLUInt（最短无符号大端）编码。
 * `includePrivate=true` 时需要私钥；仅公钥时省略 `x`。
 * @param key 要导出的 DSA 实例。
 * @param includePrivate 为 true 时输出包含私钥标量 `x` 的 JWK。
 * @returns DSA 公钥或私钥 JWK。
 * @throws {TypeError} key 不是 DSA 实例时抛出。
 * @throws {Error} 要求导出私钥但实例不含私钥时抛出。
 */
export function exportDsaJwk(key: DSA, includePrivate = false): DsaJwk {
    if (!(key instanceof DSA))
        throw new TypeError("key 必须是 DSA 实例。");
    const base: DsaPublicKeyJwk = {
        /** JWK 密钥类型，DSA 密钥对应 `"DSA"`。 */
        kty: "DSA",
        /** Base64URLUInt 编码的 DSA 模数 p。 */
        p: base64UrlEncode(bigIntToBytes(key.parameters.p)),
        /** Base64URLUInt 编码的子群素数 q。 */
        q: base64UrlEncode(bigIntToBytes(key.parameters.q)),
        /** Base64URLUInt 编码的生成元 g。 */
        g: base64UrlEncode(bigIntToBytes(key.parameters.g)),
        /** Base64URLUInt 编码的公钥值 y。 */
        y: base64UrlEncode(bigIntToBytes(key.publicKey.y))
    };
    if (!includePrivate)
        return base;
    if (!key.privateKey)
        throw new Error("当前 DSA 实例不包含私钥，无法导出私钥 JWK。");
    return {
        /** 沿用 DSA 公钥及域参数的 JWK 字段。 */
        ...base,
        /** 以 Base64URL 编码的 DSA 私钥标量。 */
        x: base64UrlEncode(bigIntToBytes(key.privateKey.x))
    };
}
/**
 * 从 DSA JWK 导入；提供 `x` 时为私钥（可同时提供 `y` 校验），仅提供 `y` 时为公钥。
 * @param jwk 待导入的 DSA JWK 输入。
 * @returns 导入后的 DSA 实例。
 * @throws {TypeError} 输入不是对象或字段类型无效时抛出。
 * @throws {Error} JWK 类型、域参数或密钥分量不合法时抛出。
 */
export function importDsaJwk(jwk: DsaJwkInput): DSA {
    if (jwk === null || typeof jwk !== "object")
        throw new TypeError("DSA JWK 必须是对象。");
    if (jwk.kty !== undefined && jwk.kty !== "DSA") {
        throw new Error(`不支持的 JWK kty：“${String(jwk.kty)}”，期望 “DSA”。`);
    }
    const p = decodeJwkUInt(jwk.p, "p");
    const q = decodeJwkUInt(jwk.q, "q");
    const g = decodeJwkUInt(jwk.g, "g");
    const y = jwk.y === undefined ? undefined : decodeJwkUInt(jwk.y, "y");
    const x = jwk.x === undefined ? undefined : decodeJwkUInt(jwk.x, "x");
    if (y === undefined && x === undefined) {
        throw new Error("DSA JWK 缺少公钥 y 或私钥 x。");
    }
    return new DSA({
        /** DSA 有限域模数。 */
        p,
        /** DSA 子群阶。 */
        q,
        /** DSA 子群生成元。 */
        g,
        /** 仅在提供公钥分量时附加公钥值。 */
        ...(y !== undefined ? {
            /** DSA 公钥值。 */
            y
        } : {}),
        /** 仅在提供私钥分量时附加私钥值。 */
        ...(x !== undefined ? {
            /** DSA 私钥标量。 */
            x
        } : {})
    });
}
/**
 * 导出通用 JWK（RSA / DSA / EC）。`includePrivate=true` 且实例含私钥时包含私有分量。
 * @param key 要导出的非对称密钥实例。
 * @param includePrivate 为 true 时请求导出私钥分量。
 * @returns RSA、DSA 或 EC JWK。
 * @throws {TypeError} 密钥实例类型不受支持时抛出。
 */
export function exportKeyJwk(key: AsymmetricKey, includePrivate = false): AsymmetricJwk {
    if (key instanceof RSA)
        return key.toJwk(includePrivate);
    if (key instanceof DSA)
        return exportDsaJwk(key, includePrivate);
    if (key instanceof ECDsa || key instanceof ECDiffieHellman)
        return key.toJwk(includePrivate);
    throw new TypeError("key 必须是 RSA、DSA、ECDsa 或 ECDiffieHellman 实例。");
}
/**
 * 从通用 JWK 导入，按 `kty`（`"RSA"` / `"DSA"` / `"EC"`）自动识别。
 * EC 默认构造 `ECDsa`，可传 `{ ecKeyType: "ecdh" }` 构造 `ECDiffieHellman`。
 * @param jwk RSA、DSA 或 EC JWK 输入。
 * @param options 可选的 EC 实例用途类型。
 * @returns 带 `type`、`key`、`isPrivate` 的通用 JWK 导入结果。
 * @throws {TypeError} JWK 或选项不是对象时抛出。
 * @throws {Error} JWK 类型、参数或密钥分量无效时抛出。
 */
export function importKeyJwk(jwk: AsymmetricJwk | DsaJwkInput | Record<string, unknown>, options?: {
    /**
     * EC JWK 导入后要构造的实例用途类型，默认 `"ecdsa"`。
     */
    readonly ecKeyType?: EcKeyKind;
}): ImportedJwkKey {
    if (jwk === null || typeof jwk !== "object")
        throw new TypeError("JWK 必须是对象。");
    if (options !== undefined && (options === null || typeof options !== "object")) {
        throw new TypeError("JWK 导入选项必须是对象。");
    }
    const ecKeyType = options?.ecKeyType ?? "ecdsa";
    if (ecKeyType !== "ecdsa" && ecKeyType !== "ecdh") {
        throw new RangeError('ecKeyType 必须是 "ecdsa" 或 "ecdh"。');
    }
    const record = jwk as Record<string, unknown>;
    const kty = record.kty;
    if (kty === "RSA") {
        const key = new RSA(record as unknown as RSAJwk);
        return {
            /** 密钥算法类别，固定为 `"rsa"`。 */
            type: "rsa",
            /** 导入得到的 RSA 算法实例。 */
            key,
            /** 输入 JWK 是否包含私钥参数。 */
            isPrivate: key.hasPrivateKey
        };
    }
    if (kty === "DSA") {
        const key = importDsaJwk(record as DsaJwkInput);
        return {
            /** 标记导入的 JWK 属于 DSA。 */
            type: "dsa",
            /** 从 JWK 分量还原的 DSA 实例。 */
            key,
            /** 输入 JWK 是否包含私钥参数。 */
            isPrivate: key.hasPrivateKey
        };
    }
    if (kty === "EC") {
        const key = ecKeyType === "ecdh"
            ? new ECDiffieHellman(record as unknown as ECJwk)
            : new ECDsa(record as unknown as ECJwk);
        return {
            /** 标记导入的 JWK 属于椭圆曲线密钥。 */
            type: "ec",
            /** 由指定用途决定的 ECDSA 或 ECDH 实例。 */
            key,
            /** 输入 JWK 是否包含私钥参数。 */
            isPrivate: key.hasPrivateKey,
            /** 按签名或密钥协商用途选择 EC 实例。 */
            ecKeyType
        };
    }
    throw new Error(`不支持的 JWK kty：“${String(kty)}”。支持 "RSA"、"DSA"、"EC"。`);
}
