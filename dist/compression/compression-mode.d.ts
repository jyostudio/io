import Enum from "@jyostudio/enum";
/** 压缩流的工作方向：compress 表示写入压缩数据，decompress 表示读取解压数据。 */
export default class CompressionMode extends Enum {
    #private;
    /**
     * 压缩数据。
     * @returns 用于创建写入流的压缩模式枚举成员。
     */
    static get compress(): CompressionMode;
    /**
     * 解压数据。
     * @returns 用于创建读取流的解压模式枚举成员。
     */
    static get decompress(): CompressionMode;
}
//# sourceMappingURL=compression-mode.d.ts.map