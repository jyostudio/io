import SymmetricAlgorithm from "./symmetric-algorithm.js";
const IP = [
    58, 50, 42, 34, 26, 18, 10, 2, 60, 52, 44, 36, 28, 20, 12, 4,
    62, 54, 46, 38, 30, 22, 14, 6, 64, 56, 48, 40, 32, 24, 16, 8,
    57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3,
    61, 53, 45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23, 15, 7
];
const FP = [
    40, 8, 48, 16, 56, 24, 64, 32, 39, 7, 47, 15, 55, 23, 63, 31,
    38, 6, 46, 14, 54, 22, 62, 30, 37, 5, 45, 13, 53, 21, 61, 29,
    36, 4, 44, 12, 52, 20, 60, 28, 35, 3, 43, 11, 51, 19, 59, 27,
    34, 2, 42, 10, 50, 18, 58, 26, 33, 1, 41, 9, 49, 17, 57, 25
];
const E = [
    32, 1, 2, 3, 4, 5, 4, 5, 6, 7, 8, 9, 8, 9, 10, 11, 12, 13, 12, 13, 14, 15, 16, 17,
    16, 17, 18, 19, 20, 21, 20, 21, 22, 23, 24, 25, 24, 25, 26, 27, 28, 29, 28, 29, 30, 31, 32, 1
];
const P = [
    16, 7, 20, 21, 29, 12, 28, 17, 1, 15, 23, 26, 5, 18, 31, 10,
    2, 8, 24, 14, 32, 27, 3, 9, 19, 13, 30, 6, 22, 11, 4, 25
];
const PC1 = [
    57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18,
    10, 2, 59, 51, 43, 35, 27, 19, 11, 3, 60, 52, 44, 36,
    63, 55, 47, 39, 31, 23, 15, 7, 62, 54, 46, 38, 30, 22,
    14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 28, 20, 12, 4
];
const PC2 = [
    14, 17, 11, 24, 1, 5, 3, 28, 15, 6, 21, 10, 23, 19, 12, 4, 26, 8, 16, 7, 27, 20, 13, 2,
    41, 52, 31, 37, 47, 55, 30, 40, 51, 45, 33, 48, 44, 49, 39, 56, 34, 53, 46, 42, 50, 36, 29, 32
];
const SHIFTS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];
const SBOX: number[][] = [
    [14, 4, 13, 1, 2, 15, 11, 8, 3, 10, 6, 12, 5, 9, 0, 7, 0, 15, 7, 4, 14, 2, 13, 1, 10, 6, 12, 11, 9, 5, 3, 8, 4, 1, 14, 8, 13, 6, 2, 11, 15, 12, 9, 7, 3, 10, 5, 0, 15, 12, 8, 2, 4, 9, 1, 7, 5, 11, 3, 14, 10, 0, 6, 13],
    [15, 1, 8, 14, 6, 11, 3, 4, 9, 7, 2, 13, 12, 0, 5, 10, 3, 13, 4, 7, 15, 2, 8, 14, 12, 0, 1, 10, 6, 9, 11, 5, 0, 14, 7, 11, 10, 4, 13, 1, 5, 8, 12, 6, 9, 3, 2, 15, 13, 8, 10, 1, 3, 15, 4, 2, 11, 6, 7, 12, 0, 5, 14, 9],
    [10, 0, 9, 14, 6, 3, 15, 5, 1, 13, 12, 7, 11, 4, 2, 8, 13, 7, 0, 9, 3, 4, 6, 10, 2, 8, 5, 14, 12, 11, 15, 1, 13, 6, 4, 9, 8, 15, 3, 0, 11, 1, 2, 12, 5, 10, 14, 7, 1, 10, 13, 0, 6, 9, 8, 7, 4, 15, 14, 3, 11, 5, 2, 12],
    [7, 13, 14, 3, 0, 6, 9, 10, 1, 2, 8, 5, 11, 12, 4, 15, 13, 8, 11, 5, 6, 15, 0, 3, 4, 7, 2, 12, 1, 10, 14, 9, 10, 6, 9, 0, 12, 11, 7, 13, 15, 1, 3, 14, 5, 2, 8, 4, 3, 15, 0, 6, 10, 1, 13, 8, 9, 4, 5, 11, 12, 7, 2, 14],
    [2, 12, 4, 1, 7, 10, 11, 6, 8, 5, 3, 15, 13, 0, 14, 9, 14, 11, 2, 12, 4, 7, 13, 1, 5, 0, 15, 10, 3, 9, 8, 6, 4, 2, 1, 11, 10, 13, 7, 8, 15, 9, 12, 5, 6, 3, 0, 14, 11, 8, 12, 7, 1, 14, 2, 13, 6, 15, 0, 9, 10, 4, 5, 3],
    [12, 1, 10, 15, 9, 2, 6, 8, 0, 13, 3, 4, 14, 7, 5, 11, 10, 15, 4, 2, 7, 12, 9, 5, 6, 1, 13, 14, 0, 11, 3, 8, 9, 14, 15, 5, 2, 8, 12, 3, 7, 0, 4, 10, 1, 13, 11, 6, 4, 3, 2, 12, 9, 5, 15, 10, 11, 14, 1, 7, 6, 0, 8, 13],
    [4, 11, 2, 14, 15, 0, 8, 13, 3, 12, 9, 7, 5, 10, 6, 1, 13, 0, 11, 7, 4, 9, 1, 10, 14, 3, 5, 12, 2, 15, 8, 6, 1, 4, 11, 13, 12, 3, 7, 14, 10, 15, 6, 8, 0, 5, 9, 2, 6, 11, 13, 8, 1, 4, 10, 7, 9, 5, 0, 15, 14, 2, 3, 12],
    [13, 2, 8, 4, 6, 15, 11, 1, 10, 9, 3, 14, 5, 0, 12, 7, 1, 15, 13, 8, 10, 3, 7, 4, 12, 5, 6, 11, 0, 14, 9, 2, 7, 11, 4, 1, 9, 12, 14, 2, 0, 6, 10, 13, 15, 3, 5, 8, 2, 1, 14, 7, 4, 10, 8, 13, 15, 12, 9, 0, 3, 5, 6, 11]
];
/**
 * 按 DES 置换表重排位序列。
 * @param value 以整数形式存储的输入位序列。
 * @param inputBits 输入序列的有效位数。
 * @param table 以 1 为起始索引的位位置表。
 * @returns 按置换表重新排列后的位序列。
 */
function permute(value: bigint, inputBits: number, table: number[]): bigint {
    let output = 0n;
    for (let i = 0; i < table.length; i++) {
        output = (output << 1n) | ((value >> BigInt(inputBits - table[i])) & 1n);
    }
    return output;
}
/**
 * 将按大端排列的字节数组转换为无符号大整数。
 * @param bytes 待转换的字节数组。
 * @returns 对应的大整数。
 */
function bytesToBigInt(bytes: Uint8Array): bigint {
    let value = 0n;
    for (let i = 0; i < bytes.length; i++)
        value = (value << 8n) | BigInt(bytes[i]);
    return value;
}
/**
 * 将大整数按大端字节序写入固定长度的字节数组。
 * @param value 待转换的非负大整数。
 * @param length 输出字节数组的长度。
 * @returns 长度为 `length` 的大端字节数组。
 */
function bigIntToBytes(value: bigint, length: number): Uint8Array {
    const out = new Uint8Array(length);
    for (let i = length - 1; i >= 0; i--) {
        out[i] = Number(value & 0xffn);
        value >>= 8n;
    }
    return out;
}
/**
 * 由 8 字节 DES 密钥经 PC-1 置换和循环移位，生成 16 轮 48 位子密钥。
 * @param key 8 字节 DES 密钥（含奇偶校验位）。
 * @returns 按加密轮次排列的 16 个子密钥。
 */
export function createDESSubkeys(key: Uint8Array): bigint[] {
    if (key.length !== 8)
        throw new RangeError("DES 密钥长度必须为 8 字节。");
    let keyBits = permute(bytesToBigInt(key), 64, PC1);
    let c = Number((keyBits >> 28n) & 0xfffffffn);
    let d = Number(keyBits & 0xfffffffn);
    const subkeys: bigint[] = [];
    for (let round = 0; round < 16; round++) {
        const shift = SHIFTS[round];
        c = ((c << shift) | (c >>> (28 - shift))) & 0xFFFFFFF;
        d = ((d << shift) | (d >>> (28 - shift))) & 0xFFFFFFF;
        const cd = (BigInt(c) << 28n) | BigInt(d);
        subkeys.push(permute(cd, 56, PC2));
    }
    return subkeys;
}
/**
 * 计算 DES 轮函数的 Feistel F 值：扩展置换、密钥异或、S 盒代换和 P 置换。
 * @param right 当前轮右半部 32 位数据。
 * @param subkey 本轮使用的 48 位子密钥。
 * @returns 与左半部异或前使用的 32 位轮函数结果。
 */
function feistel(right: number, subkey: bigint): number {
    const expanded = permute(BigInt(right >>> 0), 32, E) ^ subkey;
    let output = 0;
    for (let i = 0; i < 8; i++) {
        const shift = BigInt(42 - 6 * i);
        const chunk = Number((expanded >> shift) & 0x3fn);
        const row = ((chunk & 0x20) >>> 4) | (chunk & 1);
        const col = (chunk >>> 1) & 0x0F;
        output = (output << 4) | SBOX[i][row * 16 + col];
    }
    return Number(permute(BigInt(output >>> 0), 32, P));
}
/**
 * 对单个 8 字节 DES 数据块执行 16 轮 Feistel 变换。
 * @param block 8 字节明文或密文块。
 * @param subkeys 由 {@link createDESSubkeys} 生成的 16 个子密钥。
 * @param decrypt 为 true 时按逆序使用子密钥进行解密。
 * @returns 转换后的 8 字节数据块。
 */
export function desCryptBlock(block: Uint8Array, subkeys: bigint[], decrypt: boolean): Uint8Array {
    if (block.length !== 8)
        throw new RangeError("DES 块长度必须为 8 字节。");
    const bits = permute(bytesToBigInt(block), 64, IP);
    let left = Number((bits >> 32n) & 0xffffffffn);
    let right = Number(bits & 0xffffffffn);
    for (let round = 0; round < 16; round++) {
        const subkey = decrypt ? subkeys[15 - round] : subkeys[round];
        const next = (left ^ feistel(right, subkey)) >>> 0;
        left = right;
        right = next;
    }
    const preoutput = (BigInt(right) << 32n) | BigInt(left >>> 0);
    return bigIntToBytes(permute(preoutput, 64, FP), 8);
}
/**
 * 数据加密标准（DES，块大小 64 位，密钥 64 位含奇偶校验位）。
 */
export default class DES extends SymmetricAlgorithm {
    /**
     * 创建使用默认配置的新 DES 实例（对应 .NET 的 `DES.Create()`）。
     * @returns 新的 DES 算法实例。
     */
    public static create(): DES {
        return new DES();
    }
    /**
     * 初始化 DES 实例，块大小和密钥长度均为 64 位，并生成随机密钥与 IV。
     */
    public constructor() {
        super(8, 8);
    }
    /**
     * 获取当前 DES 密钥长度（固定为 64 位）。
     * @returns 固定为 64 位，其中包含奇偶校验位。
     */
    public override get keySize(): number {
        return 64;
    }
    /**
     * 校验 DES 密钥长度。
     * @param key 待校验的密钥字节。
     * @throws {RangeError} 密钥不是 8 字节时抛出。
     */
    protected override validateKey(key: Uint8Array): void {
        if (key.length !== 8)
            throw new RangeError("DES 密钥长度必须为 8 字节。");
    }
    /**
     * 创建对单个完整 8 字节数据块执行 DES 加解密的函数。
     * @param encrypt 为 true 时加密，为 false 时解密。
     * @returns 接收 8 字节数据块并返回转换结果的函数。
     */
    public override createCipher(encrypt: boolean): (/** 一个完整的 DES 分组。 */ block: Uint8Array) => Uint8Array {
        this.validateKey(this._key);
        const subkeys = createDESSubkeys(this._key);
        return /** 复用已展开的 DES 子密钥处理单个分组。 @param block 8 字节输入分组。 @returns 与输入等长的密文或明文分组。 */ (block: Uint8Array): Uint8Array => desCryptBlock(block, subkeys, !encrypt);
    }
}
