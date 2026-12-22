import Enum from "@jyostudio/enum";
/** 压缩流的工作方向：compress 表示写入压缩数据，decompress 表示读取解压数据。 */
export default class CompressionMode extends Enum {
    /** 压缩写入模式的枚举实例。 */
    static #compress = new CompressionMode(0);
    /** 解压读取模式的枚举实例。 */
    static #decompress = new CompressionMode(1);
    /**
     * 压缩数据。
     * @returns 用于创建写入流的压缩模式枚举成员。
     */
    static get compress(): CompressionMode { return CompressionMode.#compress; }
    /**
     * 解压数据。
     * @returns 用于创建读取流的解压模式枚举成员。
     */
    static get decompress(): CompressionMode { return CompressionMode.#decompress; }
    static {
        Object.freeze(CompressionMode);
    }
}
