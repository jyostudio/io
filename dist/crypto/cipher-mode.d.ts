import Enum from "@jyostudio/enum";
/**
 * 指定用于对称算法的加密模式（对应 .NET CipherMode）。
 * @enum
 */
export default class CipherMode extends Enum {
    #private;
    /**
     * 密码块链接模式。
     * @returns 表示 CBC 模式的枚举单例。
     */
    static get cbc(): CipherMode;
    /**
     * 电子密码本模式。
     * @returns 表示 ECB 模式的枚举单例。
     */
    static get ecb(): CipherMode;
    /**
     * 输出反馈模式。
     * @returns 表示 OFB 模式的枚举单例。
     */
    static get ofb(): CipherMode;
    /**
     * 密码反馈模式（CFB8，与 .NET 默认反馈大小一致）。
     * @returns 表示 CFB 模式的枚举单例。
     */
    static get cfb(): CipherMode;
    /**
     * 计数器模式（常见扩展）。
     * @returns 表示 CTR 模式的枚举单例。
     */
    static get ctr(): CipherMode;
    /**
     * 密文窃取模式（Cipher Text Stealing，CBC-CS3；无需块对齐填充）。
     * @returns 表示 CBC-CS3 模式的枚举单例。
     */
    static get cts(): CipherMode;
}
//# sourceMappingURL=cipher-mode.d.ts.map