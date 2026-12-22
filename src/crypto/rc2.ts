import SymmetricAlgorithm, { randomBytes } from "./symmetric-algorithm.js";
const PITABLE = [
    0xD9, 0x78, 0xF9, 0xC4, 0x19, 0xDD, 0xB5, 0xED, 0x28, 0xE9, 0xFD, 0x79, 0x4A, 0xA0, 0xD8, 0x9D,
    0xC6, 0x7E, 0x37, 0x83, 0x2B, 0x76, 0x53, 0x8E, 0x62, 0x4C, 0x64, 0x88, 0x44, 0x8B, 0xFB, 0xA2,
    0x17, 0x9A, 0x59, 0xF5, 0x87, 0xB3, 0x4F, 0x13, 0x61, 0x45, 0x6D, 0x8D, 0x09, 0x81, 0x7D, 0x32,
    0xBD, 0x8F, 0x40, 0xEB, 0x86, 0xB7, 0x7B, 0x0B, 0xF0, 0x95, 0x21, 0x22, 0x5C, 0x6B, 0x4E, 0x82,
    0x54, 0xD6, 0x65, 0x93, 0xCE, 0x60, 0xB2, 0x1C, 0x73, 0x56, 0xC0, 0x14, 0xA7, 0x8C, 0xF1, 0xDC,
    0x12, 0x75, 0xCA, 0x1F, 0x3B, 0xBE, 0xE4, 0xD1, 0x42, 0x3D, 0xD4, 0x30, 0xA3, 0x3C, 0xB6, 0x26,
    0x6F, 0xBF, 0x0E, 0xDA, 0x46, 0x69, 0x07, 0x57, 0x27, 0xF2, 0x1D, 0x9B, 0xBC, 0x94, 0x43, 0x03,
    0xF8, 0x11, 0xC7, 0xF6, 0x90, 0xEF, 0x3E, 0xE7, 0x06, 0xC3, 0xD5, 0x2F, 0xC8, 0x66, 0x1E, 0xD7,
    0x08, 0xE8, 0xEA, 0xDE, 0x80, 0x52, 0xEE, 0xF7, 0x84, 0xAA, 0x72, 0xAC, 0x35, 0x4D, 0x6A, 0x2A,
    0x96, 0x1A, 0xD2, 0x71, 0x5A, 0x15, 0x49, 0x74, 0x4B, 0x9F, 0xD0, 0x5E, 0x04, 0x18, 0xA4, 0xEC,
    0xC2, 0xE0, 0x41, 0x6E, 0x0F, 0x51, 0xCB, 0xCC, 0x24, 0x91, 0xAF, 0x50, 0xA1, 0xF4, 0x70, 0x39,
    0x99, 0x7C, 0x3A, 0x85, 0x23, 0xB8, 0xB4, 0x7A, 0xFC, 0x02, 0x36, 0x5B, 0x25, 0x55, 0x97, 0x31,
    0x2D, 0x5D, 0xFA, 0x98, 0xE3, 0x8A, 0x92, 0xAE, 0x05, 0xDF, 0x29, 0x10, 0x67, 0x6C, 0xBA, 0xC9,
    0xD3, 0x00, 0xE6, 0xCF, 0xE1, 0x9E, 0xA8, 0x2C, 0x63, 0x16, 0x01, 0x3F, 0x58, 0xE2, 0x89, 0xA9,
    0x0D, 0x38, 0x34, 0x1B, 0xAB, 0x33, 0xFF, 0xB0, 0xBB, 0x48, 0x0C, 0x5F, 0xB9, 0xB1, 0xCD, 0x2E,
    0xC5, 0xF3, 0xDB, 0x47, 0xE5, 0xA5, 0x9C, 0x77, 0x0A, 0xA6, 0x20, 0x68, 0xFE, 0x7F, 0xC1, 0xAD
];
const S = [1, 2, 3, 5];
/**
 * 按 RFC 2268 的密钥扩展流程生成 RC2 的 64 个 16 位轮密钥。
 * @param key 1 到 128 字节的原始密钥。
 * @param effectiveKeyBits 参与密钥扩展的有效密钥位数（1 到 1024）。
 * @returns 64 个 16 位轮密钥。
 */
function expandKey(key: Uint8Array, effectiveKeyBits: number): Uint16Array {
    if (key.length < 1 || key.length > 128)
        throw new RangeError("RC2 密钥长度必须为 1 到 128 字节。");
    if (effectiveKeyBits < 1 || effectiveKeyBits > 1024)
        throw new RangeError("RC2 有效密钥位数必须在 1 到 1024 之间。");
    const L = new Uint8Array(128);
    L.set(key, 0);
    const T = key.length;
    const T8 = Math.ceil(effectiveKeyBits / 8);
    const TM = (0xFF >>> (8 * T8 - effectiveKeyBits)) & 0xFF;
    for (let i = T; i < 128; i++) {
        L[i] = PITABLE[(L[i - 1] + L[i - T]) & 0xFF];
    }
    L[128 - T8] = PITABLE[L[128 - T8] & TM];
    for (let i = 128 - T8 - 1; i >= 0; i--) {
        L[i] = PITABLE[L[i + 1] ^ L[i + T8]];
    }
    const K = new Uint16Array(64);
    for (let i = 0; i < 64; i++)
        K[i] = L[2 * i] | (L[2 * i + 1] << 8);
    return K;
}
/**
 * 将 16 位无符号整数循环左移指定位数。
 * @param x 待移位的 16 位数值。
 * @param s 循环左移位数。
 * @returns 循环左移后的 16 位结果。
 */
function rol16(x: number, s: number): number {
    return ((x << s) | (x >>> (16 - s))) & 0xFFFF;
}
/**
 * 将 16 位无符号整数循环右移指定位数。
 * @param x 待移位的 16 位数值。
 * @param s 循环右移位数。
 * @returns 循环右移后的 16 位结果。
 */
function ror16(x: number, s: number): number {
    return ((x >>> s) | (x << (16 - s))) & 0xFFFF;
}
/**
 * RC2 块加密算法（RFC 2268）。
 */
export default class RC2 extends SymmetricAlgorithm {
    /**
     * 创建使用默认配置的新 RC2 实例（对应 .NET 的 `RC2.Create()`）。
     * @returns 新的 RC2 算法实例。
     */
    public static create(): RC2 {
        return new RC2();
    }
    /**
     * 有效密钥位数，默认 128 位；即使原始密钥更长，也决定轮密钥扩展强度。
     */
    #effectiveKeyBits: number = 128;
    /**
     * 初始化 RC2 实例，块大小为 64 位、默认密钥长度为 128 位，并生成随机密钥与 IV。
     */
    public constructor() {
        super(8, 16);
    }
    /**
     * 获取当前 RC2 密钥长度（以位为单位）。
     * @returns 原始密钥占用的位数，与 `effectiveKeyBits` 分开设置。
     */
    public override get keySize(): number {
        return this._key.length * 8;
    }
    /**
     * 设置 RC2 密钥长度，并生成对应长度的新随机密钥。
     * @param value 密钥长度（8 到 1024 位，且为 8 的倍数）。
     * @throws {RangeError} 密钥长度不在范围内或不是 8 的倍数时抛出。
     */
    public set keySize(value: number) {
        if (value < 8 || value > 1024 || value % 8 !== 0) {
            throw new RangeError("RC2 密钥大小必须为 8 到 1024 之间 8 的倍数。");
        }
        this._key = randomBytes(value / 8);
    }
    /**
     * 获取参与密钥扩展的有效密钥位数。
     * @returns 扩展密钥时使用的有效位数，默认为 128。
     */
    public get effectiveKeyBits(): number {
        return this.#effectiveKeyBits;
    }
    /**
     * 设置参与密钥扩展的有效密钥位数。
     * @param value 1 到 1024 之间的整数。
     * @throws {RangeError} 取值越界或不是整数时抛出。
     */
    public set effectiveKeyBits(value: number) {
        if (!Number.isInteger(value) || value < 1 || value > 1024) {
            throw new RangeError("RC2 有效密钥位数必须在 1 到 1024 之间。");
        }
        this.#effectiveKeyBits = value;
    }
    /**
     * 校验 RC2 密钥长度。
     * @param key 待校验的密钥字节。
     * @throws {RangeError} 密钥不是 1 到 128 字节时抛出。
     */
    protected override validateKey(key: Uint8Array): void {
        if (key.length < 1 || key.length > 128) {
            throw new RangeError("RC2 密钥长度必须为 1 到 128 字节。");
        }
    }
    /**
     * 创建对单个完整 8 字节数据块执行 RC2 加解密的函数。
     * @param encrypt 为 true 时执行 16 轮混合与 Mash 运算，为 false 时按逆过程解密。
     * @returns 接收 8 字节数据块并返回转换结果的函数。
     */
    public override createCipher(encrypt: boolean): (/** 一个完整的 RC2 分组。 */ block: Uint8Array) => Uint8Array {
        this.validateKey(this._key);
        const K = expandKey(this._key, this.#effectiveKeyBits);
        return /** 复用已展开的 RC2 子密钥处理单个分组。 @param block 8 字节输入分组。 @returns 与输入等长的密文或明文分组。 */ (block: Uint8Array): Uint8Array => {
            if (block.length !== 8)
                throw new RangeError("RC2 块长度必须为 8 字节。");
            const R = [
                block[0] | (block[1] << 8),
                block[2] | (block[3] << 8),
                block[4] | (block[5] << 8),
                block[6] | (block[7] << 8)
            ];
            /**
             * RC2 加密混合操作：累加轮密钥和相邻字，循环左移并推进轮密钥下标。
             * @param i 当前处理的 16 位字下标（0 到 3）。
             * @param j 保存当前轮密钥下标的可变对象。
             */
            const mix = (i: number, j: {
                /**
                 * 当前轮密钥下标，范围为 0 到 63。
                 */
                value: number;
            }): void => {
                const im1 = (i + 3) & 3, im2 = (i + 2) & 3, im3 = (i + 1) & 3;
                R[i] = (R[i] + K[j.value] + (R[im1] & R[im2]) + ((~R[im1]) & R[im3])) & 0xFFFF;
                j.value = (j.value + 1) & 63;
                R[i] = rol16(R[i], S[i]);
            };
            /**
             * RC2 解密逆混合操作：循环右移后减去轮密钥和相邻字，并回退轮密钥下标。
             * @param i 当前处理的 16 位字下标（0 到 3）。
             * @param j 保存当前轮密钥下标的可变对象。
             */
            const rMix = (i: number, j: {
                /**
                 * 当前轮密钥下标，范围为 0 到 63。
                 */
                value: number;
            }): void => {
                const im1 = (i + 3) & 3, im2 = (i + 2) & 3, im3 = (i + 1) & 3;
                R[i] = ror16(R[i], S[i]);
                R[i] = (R[i] - K[j.value] - (R[im1] & R[im2]) - ((~R[im1]) & R[im3])) & 0xFFFF;
                j.value = (j.value - 1) & 63;
            };
            /**
             * RC2 的 Mash 操作：将依赖前一个字的轮密钥加到当前字。
             * @param i 当前处理的 16 位字下标（0 到 3）。
             */
            const mash = (i: number): void => {
                const im1 = (i + 3) & 3;
                R[i] = (R[i] + K[R[im1] & 63]) & 0xFFFF;
            };
            /**
             * RC2 的逆 Mash 操作：从当前字减去依赖前一个字的轮密钥。
             * @param i 当前处理的 16 位字下标（0 到 3）。
             */
            const rMash = (i: number): void => {
                const im1 = (i + 3) & 3;
                R[i] = (R[i] - K[R[im1] & 63]) & 0xFFFF;
            };
            const j = {
                /** 当前轮密钥下标，加密时正向递增，解密时逆向递减。 */
                value: encrypt ? 0 : 63
            };
            if (encrypt) {
                for (let r = 0; r < 5; r++)
                    for (let i = 0; i < 4; i++)
                        mix(i, j);
                for (let i = 0; i < 4; i++)
                    mash(i);
                for (let r = 0; r < 6; r++)
                    for (let i = 0; i < 4; i++)
                        mix(i, j);
                for (let i = 0; i < 4; i++)
                    mash(i);
                for (let r = 0; r < 5; r++)
                    for (let i = 0; i < 4; i++)
                        mix(i, j);
            }
            else {
                for (let r = 0; r < 5; r++)
                    for (let i = 3; i >= 0; i--)
                        rMix(i, j);
                for (let i = 3; i >= 0; i--)
                    rMash(i);
                for (let r = 0; r < 6; r++)
                    for (let i = 3; i >= 0; i--)
                        rMix(i, j);
                for (let i = 3; i >= 0; i--)
                    rMash(i);
                for (let r = 0; r < 5; r++)
                    for (let i = 3; i >= 0; i--)
                        rMix(i, j);
            }
            const out = new Uint8Array(8);
            for (let i = 0; i < 4; i++) {
                out[2 * i] = R[i] & 0xFF;
                out[2 * i + 1] = (R[i] >>> 8) & 0xFF;
            }
            return out;
        };
    }
}
