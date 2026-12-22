import Enum from "@jyostudio/enum";
/**
 * 指定加密流的模式。
 * @enum
 */
export default class CryptoStreamMode extends Enum {
    #private;
    /**
     * 从基础流读取密文，经转换器解密后返回明文。
     * @returns 从基础流取出数据的读取模式。
     */
    static get read(): CryptoStreamMode;
    /**
     * 将写入的明文经转换器加密后写入基础流。
     * @returns 向基础流输出转换结果的写入模式。
     */
    static get write(): CryptoStreamMode;
}
//# sourceMappingURL=crypto-stream-mode.d.ts.map