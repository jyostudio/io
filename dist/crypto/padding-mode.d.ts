import Enum from "@jyostudio/enum";
/**
 * 指定用于块加密的填充模式（对应 .NET PaddingMode）。
 * @enum
 */
export default class PaddingMode extends Enum {
    #private;
    /**
     * 不填充；要求数据长度为块大小的整数倍。
     * @returns 禁止自动填充的枚举值。
     */
    static get none(): PaddingMode;
    /**
     * PKCS#7 填充。
     * @returns 用填充长度填满所有补位字节的模式。
     */
    static get pkcs7(): PaddingMode;
    /**
     * 零填充。
     * @returns 用零字节补齐末尾分组的模式。
     */
    static get zeros(): PaddingMode;
    /**
     * ANSI X9.23 填充。
     * @returns 在补零后用最后一个字节记录填充长度的模式。
     */
    static get ansix923(): PaddingMode;
    /**
     * ISO 10126 填充。
     * @returns 用随机字节填充并在末字节记录填充长度的模式。
     */
    static get iso10126(): PaddingMode;
}
//# sourceMappingURL=padding-mode.d.ts.map