import Enum from "@jyostudio/enum";
/**
 * 定义用于文件读、写或读写的常数。
 * @enum
 */
export default class FileAccess extends Enum {
    /**
     * 只读权限对应的枚举实例，值为 1。
     */
    static #read = new FileAccess(1);
    /**
     * 只写权限对应的枚举实例，值为 2。
     */
    static #write = new FileAccess(2);
    /**
     * 同时允许读取和写入的枚举实例，值为 3。
     */
    static #readWrite = new FileAccess(3);
    /**
     * 对文件的读访问权限。
     */
    static get read(): FileAccess { return FileAccess.#read; }
    /**
     * 对文件的写访问权限。
     */
    static get write(): FileAccess { return FileAccess.#write; }
    /**
     * 对文件的读访问和写访问权限。
     */
    static get readWrite(): FileAccess { return FileAccess.#readWrite; }
    static {
        Object.freeze(FileAccess);
    }
}
