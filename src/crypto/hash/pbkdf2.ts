import { HashAlgorithm } from "./hash-algorithm.js";
import { HMAC, HMACMD5, HMACSHA1, HMACSHA256, HMACSHA384, HMACSHA512 } from "./hmac.js";
import { MD5 } from "./md5.js";
import { SHA1 } from "./sha1.js";
import { SHA256 } from "./sha256.js";
import { SHA384, SHA512 } from "./sha512.js";
/** 可传给 PBKDF2 的密码/盐类型：字节数组，或按 UTF-8 编码的字符串。 */
export type Pbkdf2Input = Uint8Array | string;
/** 可传给 PBKDF2 的哈希描述：算法名称、HashAlgorithm 实例或无参哈希类。 */
export type Pbkdf2Hash = string | HashAlgorithm | (new () => HashAlgorithm);
/**
 * PBKDF2 内部规范化后的哈希算法描述。
 */
interface ResolvedHash {
    /**
     * 用于展示和记录的规范算法名称（大写）。
     */
    name: string;
    /**
     * 创建全新哈希算法实例的工厂函数。
     * @returns 可从初始状态计算新摘要的哈希实例。
     */
    createHash: () => HashAlgorithm;
    /**
     * 哈希算法的输入分组大小（字节）。
     */
    blockSize: number;
}
const EMPTY_BYTES = new Uint8Array(0);
/**
 * 将 JavaScript 字符串严格编码为 UTF-8 字节数组；孤立代理项替换为 U+FFFD。
 * @param text 待编码的字符串。
 * @returns UTF-8 编码后的字节数组。
 */
function utf8Encode(text: string): Uint8Array {
    const bytes: number[] = [];
    for (let i = 0; i < text.length; i++) {
        let codePoint = text.charCodeAt(i);
        if (codePoint >= 0xd800 && codePoint <= 0xdbff) {
            const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
            if (next >= 0xdc00 && next <= 0xdfff) {
                codePoint = 0x10000 + ((codePoint - 0xd800) << 10) + (next - 0xdc00);
                i++;
            }
            else {
                codePoint = 0xfffd;
            }
        }
        else if (codePoint >= 0xdc00 && codePoint <= 0xdfff) {
            codePoint = 0xfffd;
        }
        if (codePoint < 0x80) {
            bytes.push(codePoint);
        }
        else if (codePoint < 0x800) {
            bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
        }
        else if (codePoint < 0x10000) {
            bytes.push(0xe0 | (codePoint >> 12), 0x80 | ((codePoint >> 6) & 0x3f), 0x80 | (codePoint & 0x3f));
        }
        else {
            bytes.push(0xf0 | (codePoint >> 18), 0x80 | ((codePoint >> 12) & 0x3f), 0x80 | ((codePoint >> 6) & 0x3f), 0x80 | (codePoint & 0x3f));
        }
    }
    return Uint8Array.from(bytes);
}
/**
 * 将字符串或字节数组输入统一转换为独立字节副本。
 * @param value 待转换的密码或盐输入。
 * @param name 用于错误信息的参数名称。
 * @returns 输入的字节副本，字符串按 UTF-8 编码。
 * @throws {TypeError} 输入既不是字符串也不是 `Uint8Array` 时抛出。
 */
function toBytes(value: Pbkdf2Input, name: string): Uint8Array {
    if (value instanceof Uint8Array)
        return value.slice();
    if (typeof value === "string")
        return utf8Encode(value);
    throw new TypeError(`“${name}”必须是 Uint8Array 或字符串。`);
}
/** 按规范化的小写算法名称查找 PBKDF2 使用的哈希工厂。 */
const HASH_FACTORIES: Record<string, () => ResolvedHash> = {
    /** 配置 MD5。 @returns 使用 64 字节分组的 MD5 算法描述。 */
    md5: () => ({
        /** 用于展示和记录的规范算法名称（大写）。 */
        name: "MD5",
        /** 创建底层哈希器。 @returns 新的 MD5 实例。 */
        createHash: () => new MD5(),
        /** 哈希算法的输入分组大小（字节）。 */
        blockSize: 64
    }),
    /** 配置 SHA-1。 @returns 使用 64 字节分组的 SHA-1 算法描述。 */
    sha1: () => ({
        /** 用于展示和记录的规范算法名称（大写）。 */
        name: "SHA1",
        /** 创建底层哈希器。 @returns 新的 SHA-1 实例。 */
        createHash: () => new SHA1(),
        /** 哈希算法的输入分组大小（字节）。 */
        blockSize: 64
    }),
    /** 配置 SHA-256。 @returns 使用 64 字节分组的 SHA-256 算法描述。 */
    sha256: () => ({
        /** 用于展示和记录的规范算法名称（大写）。 */
        name: "SHA256",
        /** 创建底层哈希器。 @returns 新的 SHA-256 实例。 */
        createHash: () => new SHA256(),
        /** 哈希算法的输入分组大小（字节）。 */
        blockSize: 64
    }),
    /** 配置 SHA-384。 @returns 使用 128 字节分组的 SHA-384 算法描述。 */
    sha384: () => ({
        /** 用于展示和记录的规范算法名称（大写）。 */
        name: "SHA384",
        /** 创建底层哈希器。 @returns 新的 SHA-384 实例。 */
        createHash: () => new SHA384(),
        /** 哈希算法的输入分组大小（字节）。 */
        blockSize: 128
    }),
    /** 配置 SHA-512。 @returns 使用 128 字节分组的 SHA-512 算法描述。 */
    sha512: () => ({
        /** 用于展示和记录的规范算法名称（大写）。 */
        name: "SHA512",
        /** 创建底层哈希器。 @returns 新的 SHA-512 实例。 */
        createHash: () => new SHA512(),
        /** 哈希算法的输入分组大小（字节）。 */
        blockSize: 128
    })
};
const KNOWN_HASH_CONSTRUCTORS: ReadonlyArray<readonly [
    Function,
    string
]> = [
    [MD5, "MD5"],
    [SHA1, "SHA1"],
    [SHA256, "SHA256"],
    [SHA384, "SHA384"],
    [SHA512, "SHA512"]
];
const KNOWN_HMAC_CONSTRUCTORS: ReadonlyArray<readonly [
    Function,
    string
]> = [
    [HMACMD5, "MD5"],
    [HMACSHA1, "SHA1"],
    [HMACSHA256, "SHA256"],
    [HMACSHA384, "SHA384"],
    [HMACSHA512, "SHA512"]
];
/**
 * 按名称解析内置 PBKDF2 伪随机函数底层哈希算法，忽略大小写、连字符与空白，并兼容 `HMAC` 前缀。
 * @param name 哈希算法名称。
 * @returns 规范化后的哈希算法描述。
 * @throws {TypeError} 名称不是字符串时抛出。
 * @throws {RangeError} 算法名称不受支持时抛出。
 */
function resolveHashByName(name: string): ResolvedHash {
    if (typeof name !== "string") {
        throw new TypeError("PBKDF2 哈希算法名称必须是字符串。");
    }
    let normalized = name.trim().toLowerCase().replace(/[-_\s]/g, "");
    if (normalized.startsWith("hmac"))
        normalized = normalized.slice(4);
    const factory = HASH_FACTORIES[normalized];
    if (!factory) {
        throw new RangeError(`不支持的 PBKDF2 哈希算法：“${name}”。支持 MD5、SHA1、SHA256、SHA384、SHA512。`);
    }
    return factory();
}
/**
 * 校验自定义哈希工厂返回的实例是否符合 PBKDF2 所需的增量哈希接口。
 * @param createHash 创建哈希实例的无参工厂。
 * @param label 用于错误和结果记录的算法标签。
 * @returns 已验证的哈希算法描述。
 * @throws {TypeError} 无法创建实例、缺少必要方法或块大小无效时抛出。
 */
function resolveCustomFactory(createHash: () => HashAlgorithm, label: string): ResolvedHash {
    let probe: HashAlgorithm;
    try {
        probe = createHash();
    }
    catch (error) {
        throw new TypeError(`无法创建 PBKDF2 哈希算法“${label}”：${error instanceof Error ? error.message : String(error)}`);
    }
    const candidate = probe as unknown as {
        /** 可选的增量追加方法。 */
        append?: unknown;  
        /** 可选的摘要输出方法。 */
        digest?: unknown;  
        /** 可选的状态重置方法。 */
        reset?: unknown;  
        /** 可选的分组大小属性。 */
        blockSize?: unknown;
    };
    if (!candidate || typeof candidate.append !== "function" || typeof candidate.digest !== "function" || typeof candidate.reset !== "function") {
        throw new TypeError(`PBKDF2 哈希算法“${label}”未实现 HashAlgorithm 所需接口。`);
    }
    const blockSize = candidate.blockSize;
    if (typeof blockSize !== "number" || !Number.isInteger(blockSize) || blockSize <= 0) {
        throw new TypeError(`PBKDF2 哈希算法“${label}”的 blockSize 必须是正整数。`);
    }
    return {
        /** 用于展示和记录的规范算法名称（大写）。 */
        name: label,
        /** 创建全新哈希算法实例的工厂函数。 */
        createHash,
        /** 哈希算法的输入分组大小（字节）。 */
        blockSize
    };
}
/**
 * 将名称、哈希实例或哈希构造器解析为可重复创建实例的规范描述。
 * @param hash 用户提供的哈希描述，省略时默认使用 SHA1。
 * @returns 解析后的哈希算法描述。
 * @throws {TypeError} 描述类型不受支持或不符合接口时抛出。
 */
function resolveHash(hash: Pbkdf2Hash | undefined): ResolvedHash {
    if (hash === undefined)
        return resolveHashByName("SHA1");
    if (typeof hash === "string")
        return resolveHashByName(hash);
    if (typeof hash === "function") {
        for (const [ctor, name] of KNOWN_HMAC_CONSTRUCTORS) {
            if (hash === ctor)
                return resolveHashByName(name);
        }
        for (const [ctor, name] of KNOWN_HASH_CONSTRUCTORS) {
            if (hash === ctor)
                return resolveHashByName(name);
        }
        const Ctor = hash as new () => HashAlgorithm;
        const label = Ctor.name || "自定义哈希";
        return resolveCustomFactory(/** 调用传入的无参构造器。 @returns 新的自定义哈希实例。 */ () => new Ctor(), label);
    }
    if (hash instanceof HashAlgorithm) {
        for (const [ctor, name] of KNOWN_HMAC_CONSTRUCTORS) {
            if (hash instanceof ctor)
                return resolveHashByName(name);
        }
        for (const [ctor, name] of KNOWN_HASH_CONSTRUCTORS) {
            if (hash instanceof ctor)
                return resolveHashByName(name);
        }
        const Ctor = hash.constructor as new () => HashAlgorithm;
        const label = Ctor?.name || "自定义哈希";
        try {
            const probe = new Ctor();
            if (probe && probe !== hash) {
                return resolveCustomFactory(/** 按传入实例的类型构造哈希器。 @returns 独立的同类哈希实例。 */ () => new Ctor(), label);
            }
        }
        catch {
            // 构造器需要参数时，退化为串行复用同一实例。
        }
        return resolveCustomFactory(/** 复用无法无参构造的哈希器。 @returns 重置后的原始实例。 */ () => {
            hash.reset();
            return hash;
        }, label);
    }
    throw new TypeError("“hash”必须是哈希算法名称、HashAlgorithm 实例或无参哈希类。");
}
/**
 * 基于 HMAC 的 PBKDF2（RFC 8018 / RFC 2898）密钥派生类。
 * 对应 .NET 的 Rfc2898DeriveBytes；多次 getBytes 调用会依次返回连续的派生字节流。
 */
export class Rfc2898DeriveBytes {
    /**
     * 以字节保存的密码；作为 HMAC 的密钥参与每一次伪随机计算。
     */
    private readonly password: Uint8Array;
    /**
     * 派生时附加在块索引之前的盐字节副本。
     */
    private readonly _salt: Uint8Array;
    /**
     * 每个输出块执行的 HMAC 迭代次数。
     */
    private readonly _iterations: number;
    /**
     * 实际使用的底层哈希规范名称（大写）。
     */
    private readonly _hashName: string;
    /**
     * 以密码为密钥的 HMAC 伪随机函数实例。
     */
    private readonly prf: HMAC;
    /**
     * 下一个待派生数据块的 1 起始编号。
     */
    private blockIndex = 1;
    /**
     * 最近一次派生并缓存的数据块。
     */
    private block: Uint8Array = EMPTY_BYTES;
    /**
     * 当前缓存数据块中下一个待输出的字节偏移量。
     */
    private blockOffset = 0;
    /**
     * 创建基于 HMAC 的 PBKDF2 密钥派生器。
     * @param password 密码（Uint8Array 或 UTF-8 字符串）。
     * @param salt 盐（Uint8Array 或 UTF-8 字符串）。
     * @param iterations 迭代次数，必须为正整数。
     * @param hash 哈希算法名称、HashAlgorithm 实例或哈希类，默认 SHA1。
     * @throws {RangeError} 迭代次数不是大于等于 1 的安全整数时抛出。
     * @throws {TypeError} 密码、盐或哈希描述无效时抛出。
     */
    public constructor(password: Pbkdf2Input, salt: Pbkdf2Input, iterations: number, hash: Pbkdf2Hash = "SHA1") {
        if (!Number.isSafeInteger(iterations) || iterations < 1) {
            throw new RangeError("“iterations”必须是大于等于 1 的整数。");
        }
        this.password = toBytes(password, "password");
        this._salt = toBytes(salt, "salt");
        this._iterations = iterations;
        const resolved = resolveHash(hash);
        this._hashName = resolved.name;
        this.prf = new HMAC(resolved.createHash, resolved.blockSize, this.password);
    }
    /**
     * 获取当前派生器配置的迭代次数。
     * @returns 每个派生分组进行的 HMAC 运算次数。
     */
    public get iterations(): number {
        return this._iterations;
    }
    /**
     * 获取当前盐字节的独立副本。
     * @returns 构造时提供的盐字节副本，修改副本不影响派生状态。
     */
    public get salt(): Uint8Array {
        return this._salt.slice();
    }
    /**
     * 获取实际使用的底层哈希规范名称（大写）。
     * @returns 内置哈希的大写名称或自定义哈希的类名或标签。
     */
    public get hashAlgorithm(): string {
        return this._hashName;
    }
    /**
     * 获取接下来的 length 个派生字节；调用会推进内部派生流位置。
     * @param length 本次需要取得的派生字节数。
     * @returns 连续派生流中的下一段字节。
     * @throws {RangeError} 长度不是非负安全整数或超过块计数上限时抛出。
     */
    public getBytes(length: number): Uint8Array {
        if (!Number.isSafeInteger(length) || length < 0) {
            throw new RangeError("“length”必须是非负整数。");
        }
        const out = new Uint8Array(length);
        let written = 0;
        while (written < length) {
            if (this.blockOffset >= this.block.length) {
                if (this.blockIndex > 0xffffffff) {
                    throw new RangeError("PBKDF2 请求的派生字节数超过 2^32 - 1 个块的上限。");
                }
                this.block = this.deriveBlock(this.blockIndex);
                this.blockIndex++;
                this.blockOffset = 0;
            }
            const take = Math.min(length - written, this.block.length - this.blockOffset);
            out.set(this.block.subarray(this.blockOffset, this.blockOffset + take), written);
            this.blockOffset += take;
            written += take;
        }
        return out;
    }
    /**
     * 重置派生流位置，使后续 getBytes 从头开始返回相同字节。
     */
    public reset(): void {
        this.blockIndex = 1;
        this.block = EMPTY_BYTES;
        this.blockOffset = 0;
    }
    /**
     * 按 RFC 8018 计算指定 1 起始编号的 PBKDF2 输出块。
     * @param blockIndex 输出块编号（1 到 2^32-1）。
     * @returns 长度为底层 HMAC 摘要长度的派生块。
     */
    private deriveBlock(blockIndex: number): Uint8Array {
        const message = new Uint8Array(this._salt.length + 4);
        message.set(this._salt, 0);
        const offset = this._salt.length;
        message[offset] = (blockIndex >>> 24) & 0xff;
        message[offset + 1] = (blockIndex >>> 16) & 0xff;
        message[offset + 2] = (blockIndex >>> 8) & 0xff;
        message[offset + 3] = blockIndex & 0xff;
        let u = this.prf.computeHash(message);
        const result = u.slice();
        for (let i = 1; i < this._iterations; i++) {
            u = this.prf.computeHash(u);
            for (let j = 0; j < result.length; j++)
                result[j] ^= u[j];
        }
        return result;
    }
}
/**
 * PBKDF2 便捷函数（RFC 8018），等价于 new Rfc2898DeriveBytes(...).getBytes(length)。
 * @param password 密码或口令（字节数组或 UTF-8 字符串）。
 * @param salt 盐（字节数组或 UTF-8 字符串）。
 * @param iterations 迭代次数，必须为正整数。
 * @param length 要派生的密钥字节数。
 * @param hash 底层哈希描述，默认 SHA1。
 * @returns 指定长度的派生密钥字节。
 */
export function pbkdf2(password: Pbkdf2Input, salt: Pbkdf2Input, iterations: number, length: number, hash: Pbkdf2Hash = "SHA1"): Uint8Array {
    return new Rfc2898DeriveBytes(password, salt, iterations, hash).getBytes(length);
}
