import SymmetricAlgorithm, { randomBytes } from "./symmetric-algorithm.js";
import { createDESSubkeys, desCryptBlock } from "./des.js";
/**
 * 将 2-key（16 字节）或 3-key（24 字节）TripleDES 密钥展开为三组 DES 子密钥。
 * @param key 16 字节或 24 字节的 TripleDES 密钥。
 * @returns 依次用于 EDE 三步运算的三组 DES 子密钥。
 */
function expandKey(key: Uint8Array): bigint[][] {
    if (key.length === 24) {
        return [createDESSubkeys(key.subarray(0, 8)), createDESSubkeys(key.subarray(8, 16)), createDESSubkeys(key.subarray(16, 24))];
    }
    if (key.length === 16) {
        return [createDESSubkeys(key.subarray(0, 8)), createDESSubkeys(key.subarray(8, 16)), createDESSubkeys(key.subarray(0, 8))];
    }
    throw new RangeError("TripleDES 密钥长度必须为 16 或 24 字节。");
}
/**
 * 三重数据加密标准（TripleDES/3DES，EDE 模式，支持 2-key 与 3-key）。
 */
export default class TripleDES extends SymmetricAlgorithm {
    /**
     * 创建使用默认配置的新 TripleDES 实例（对应 .NET 的 `TripleDES.Create()`）。
     * @returns 新的 TripleDES 算法实例。
     */
    public static create(): TripleDES {
        return new TripleDES();
    }
    /**
     * 初始化 TripleDES 实例，块大小为 64 位、默认密钥长度为 192 位，并生成随机密钥与 IV。
     */
    public constructor() {
        super(8, 24);
    }
    /**
     * 获取当前 TripleDES 密钥长度（以位为单位）。
     * @returns 使用两把子密钥时为 128 位，使用三把时为 192 位。
     */
    public override get keySize(): number {
        return this._key.length * 8;
    }
    /**
     * 设置密钥长度，并生成对应长度的新随机密钥。
     * @param value 密钥长度，仅支持 128 位（2-key）或 192 位（3-key）。
     * @throws {RangeError} 密钥长度不是 128 或 192 位时抛出。
     */
    public set keySize(value: number) {
        if (value !== 128 && value !== 192) {
            throw new RangeError("TripleDES 密钥大小必须为 128 或 192 位。");
        }
        this._key = randomBytes(value / 8);
    }
    /**
     * 校验 TripleDES 密钥长度。
     * @param key 待校验的密钥字节。
     * @throws {RangeError} 密钥不是 16 或 24 字节时抛出。
     */
    protected override validateKey(key: Uint8Array): void {
        if (key.length !== 16 && key.length !== 24) {
            throw new RangeError("TripleDES 密钥长度必须为 16 或 24 字节。");
        }
    }
    /**
     * 创建对单个完整 8 字节数据块执行 TripleDES EDE 加解密的函数。
     * @param encrypt 为 true 时按 EDE 顺序加密，为 false 时按逆序解密。
     * @returns 接收 8 字节数据块并返回转换结果的函数。
     */
    public override createCipher(encrypt: boolean): (/** 一个完整的 TripleDES 分组。 */ block: Uint8Array) => Uint8Array {
        this.validateKey(this._key);
        const [k1, k2, k3] = expandKey(this._key);
        return /** 复用已展开的 TripleDES 子密钥处理单个分组。 @param block 8 字节输入分组。 @returns 与输入等长的密文或明文分组。 */ (block: Uint8Array): Uint8Array => {
            if (block.length !== 8)
                throw new RangeError("TripleDES 块长度必须为 8 字节。");
            if (encrypt) {
                return desCryptBlock(desCryptBlock(desCryptBlock(block, k1, false), k2, true), k3, false);
            }
            return desCryptBlock(desCryptBlock(desCryptBlock(block, k3, true), k2, false), k1, true);
        };
    }
}
