import Enum from "@jyostudio/enum";
/**
 * 指定加密流的模式。
 * @enum
 */
export default class CryptoStreamMode extends Enum {
    /**
     * 读取并解密数据模式的枚举单例。
     */
    static #read = new CryptoStreamMode(0);
    /**
     * 加密并写入数据模式的枚举单例。
     */
    static #write = new CryptoStreamMode(1);
    /**
     * 从基础流读取密文，经转换器解密后返回明文。
     * @returns 从基础流取出数据的读取模式。
     */
    static get read(): CryptoStreamMode { return CryptoStreamMode.#read; }
    /**
     * 将写入的明文经转换器加密后写入基础流。
     * @returns 向基础流输出转换结果的写入模式。
     */
    static get write(): CryptoStreamMode { return CryptoStreamMode.#write; }
    static {
        Object.freeze(CryptoStreamMode);
    }
}
