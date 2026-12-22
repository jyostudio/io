import Enum from "@jyostudio/enum";
/**
 * 指定用于对称算法的加密模式（对应 .NET CipherMode）。
 * @enum
 */
export default class CipherMode extends Enum {
    /**
     * 密码块链接（CBC）模式的枚举单例。
     */
    static #cbc = new CipherMode(1);
    /**
     * 电子密码本（ECB）模式的枚举单例。
     */
    static #ecb = new CipherMode(2);
    /**
     * 输出反馈（OFB）模式的枚举单例。
     */
    static #ofb = new CipherMode(3);
    /**
     * 密码反馈（CFB）模式的枚举单例。
     */
    static #cfb = new CipherMode(4);
    /**
     * 计数器（CTR）模式的枚举单例。
     */
    static #ctr = new CipherMode(5);
    /**
     * 密文窃取（CTS）模式的枚举单例。
     */
    static #cts = new CipherMode(6);
    /**
     * 密码块链接模式。
     * @returns 表示 CBC 模式的枚举单例。
     */
    static get cbc(): CipherMode { return CipherMode.#cbc; }
    /**
     * 电子密码本模式。
     * @returns 表示 ECB 模式的枚举单例。
     */
    static get ecb(): CipherMode { return CipherMode.#ecb; }
    /**
     * 输出反馈模式。
     * @returns 表示 OFB 模式的枚举单例。
     */
    static get ofb(): CipherMode { return CipherMode.#ofb; }
    /**
     * 密码反馈模式（CFB8，与 .NET 默认反馈大小一致）。
     * @returns 表示 CFB 模式的枚举单例。
     */
    static get cfb(): CipherMode { return CipherMode.#cfb; }
    /**
     * 计数器模式（常见扩展）。
     * @returns 表示 CTR 模式的枚举单例。
     */
    static get ctr(): CipherMode { return CipherMode.#ctr; }
    /**
     * 密文窃取模式（Cipher Text Stealing，CBC-CS3；无需块对齐填充）。
     * @returns 表示 CBC-CS3 模式的枚举单例。
     */
    static get cts(): CipherMode { return CipherMode.#cts; }
    static {
        Object.freeze(CipherMode);
    }
}
