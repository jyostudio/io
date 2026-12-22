import Enum from "@jyostudio/enum";
/**
 * 指定操作系统打开文件的方式。
 * @enum
 */
export default class FileMode extends Enum {
    #private;
    /**
     * 指定操作系统应创建新文件。如果文件已存在，则引发错误。
     */
    static get createNew(): FileMode;
    /**
     * 指定操作系统应创建新文件。如果文件已存在，则将其覆盖。
     */
    static get create(): FileMode;
    /**
     * 指定操作系统应打开现有文件。如果文件不存在，则引发错误。
     */
    static get open(): FileMode;
    /**
     * 指定操作系统应打开现有文件；如果文件不存在，则创建新文件。
     */
    static get openOrCreate(): FileMode;
    /**
     * 指定操作系统应打开现有文件并将其截断为零字节。如果文件不存在，则引发错误。
     */
    static get truncate(): FileMode;
    /**
     * 指定操作系统应打开现有文件并定位到末尾；如果文件不存在，则创建新文件。
     */
    static get append(): FileMode;
}
//# sourceMappingURL=file-mode.d.ts.map