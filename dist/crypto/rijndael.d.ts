import SymmetricAlgorithm from "./symmetric-algorithm.js";
/**
 * 通用 Rijndael 块密码（对应 .NET Rijndael 语义）。
 *
 * 与固定 128 位块的 AES 不同，Rijndael 支持块大小 128/192/256 位，密钥大小
 * 128/192/256 位，Nb（列数）= 4/6/8，Nk = 4/6/8。默认块大小 128 位、密钥 256 位。
 * 128 位块、128/192/256 位密钥时与 AES 完全一致；192/256 位块使用推广的
 * ShiftRows 偏移与密钥扩展，不能由 Node.js 的 aes-*-ecb 直接验证。
 *
 * 修改 `blockSize` 会同时生成对应长度的新随机 IV，以保证 `iv` 始终合法。
 */
export declare class Rijndael extends SymmetricAlgorithm {
    /**
     * 当前 Rijndael 分组大小（字节），支持 16、24 或 32 字节。
     */
    private _rijndaelBlockBytes;
    /**
     * 创建使用默认配置的新 Rijndael 实例（默认 128 位分组、256 位密钥）。
     * @returns 新的 Rijndael 算法实例。
     */
    static create(): Rijndael;
    /**
     * 初始化 Rijndael 实例，默认分组 128 位、密钥 256 位，并生成随机密钥与 IV。
     */
    constructor();
    /**
     * 获取或设置块大小（128/192/256 位）。
     * @returns 当前分组的位数，为 128、192 或 256。
     */
    get blockSize(): number;
    /**
     * 设置 Rijndael 分组大小（128、192 或 256 位）；改变分组大小时重新生成匹配长度的 IV。
     * @param value 新的分组大小（位）。
     * @throws {RangeError} 分组大小不是 128、192 或 256 位时抛出。
     */
    set blockSize(value: number);
    /**
     * 获取或设置初始化向量；长度必须与当前块大小一致。
     * @returns 与当前分组等长的初始化向量副本。
     */
    get iv(): Uint8Array;
    /**
     * 设置初始化向量（IV）；长度必须等于当前 Rijndael 分组字节数，并保存独立副本。
     * @param value 新的 IV 字节数组。
     * @throws {RangeError} 传入值不是 `Uint8Array` 或长度不匹配时抛出。
     */
    set iv(value: Uint8Array);
    /**
     * 获取或设置密钥大小（128/192/256 位）；修改时生成新的随机密钥。
     * @returns 当前密钥的位数，不包含初始化向量。
     */
    get keySize(): number;
    /**
     * 设置 Rijndael 密钥大小（128、192 或 256 位），并生成对应长度的新随机密钥。
     * @param value 密钥长度（位）。
     * @throws {RangeError} 密钥大小不受支持时抛出。
     */
    set keySize(value: number);
    /**
     * 按当前分组大小生成并替换新的随机初始化向量（IV）。
     */
    generateIV(): void;
    /**
     * 校验 Rijndael 密钥长度是否为 16、24 或 32 字节。
     * @param key 待校验的密钥字节。
     * @throws {RangeError} 密钥长度无效时抛出。
     */
    protected validateKey(key: Uint8Array): void;
    /**
     * 创建作用于单个完整 Rijndael 分组的加解密函数。
     * @param encrypt 为 true 时加密，为 false 时解密。
     * @returns 接收当前分组长度数据块并返回转换结果的函数。
     * @throws {RangeError} 当前密钥或传入数据块长度无效时抛出。
     */
    createCipher(encrypt: boolean): (/** 一个完整的 Rijndael 分组。 */ block: Uint8Array) => Uint8Array;
}
export default Rijndael;
//# sourceMappingURL=rijndael.d.ts.map