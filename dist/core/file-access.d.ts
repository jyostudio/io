import Enum from "@jyostudio/enum";
/**
 * 定义用于文件读、写或读写的常数。
 * @enum
 */
export default class FileAccess extends Enum {
    #private;
    /**
     * 对文件的读访问权限。
     */
    static get read(): FileAccess;
    /**
     * 对文件的写访问权限。
     */
    static get write(): FileAccess;
    /**
     * 对文件的读访问和写访问权限。
     */
    static get readWrite(): FileAccess;
}
//# sourceMappingURL=file-access.d.ts.map