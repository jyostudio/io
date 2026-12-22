import Enum from "@jyostudio/enum";
/**
 * 指定用于块加密的填充模式（对应 .NET PaddingMode）。
 * @enum
 */
export default class PaddingMode extends Enum {
    /**
     * 不填充模式的枚举单例。
     */
    static #none = new PaddingMode(1);
    /**
     * PKCS#7 填充模式的枚举单例。
     */
    static #pkcs7 = new PaddingMode(2);
    /**
     * 零填充模式的枚举单例。
     */
    static #zeros = new PaddingMode(3);
    /**
     * ANSI X9.23 填充模式的枚举单例。
     */
    static #ansix923 = new PaddingMode(4);
    /**
     * ISO 10126 填充模式的枚举单例。
     */
    static #iso10126 = new PaddingMode(5);
    /**
     * 不填充；要求数据长度为块大小的整数倍。
     * @returns 禁止自动填充的枚举值。
     */
    static get none(): PaddingMode { return PaddingMode.#none; }
    /**
     * PKCS#7 填充。
     * @returns 用填充长度填满所有补位字节的模式。
     */
    static get pkcs7(): PaddingMode { return PaddingMode.#pkcs7; }
    /**
     * 零填充。
     * @returns 用零字节补齐末尾分组的模式。
     */
    static get zeros(): PaddingMode { return PaddingMode.#zeros; }
    /**
     * ANSI X9.23 填充。
     * @returns 在补零后用最后一个字节记录填充长度的模式。
     */
    static get ansix923(): PaddingMode { return PaddingMode.#ansix923; }
    /**
     * ISO 10126 填充。
     * @returns 用随机字节填充并在末字节记录填充长度的模式。
     */
    static get iso10126(): PaddingMode { return PaddingMode.#iso10126; }
    static {
        Object.freeze(PaddingMode);
    }
}
