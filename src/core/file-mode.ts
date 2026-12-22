import Enum from "@jyostudio/enum";
/**
 * 指定操作系统打开文件的方式。
 * @enum
 */
export default class FileMode extends Enum {
    /**
     * 仅当目标不存在时创建文件的模式。
     */
    static #createNew = new FileMode(1);
    /**
     * 创建文件或覆盖已有文件的模式。
     */
    static #create = new FileMode(2);
    /**
     * 仅打开已有文件的模式。
     */
    static #open = new FileMode(3);
    /**
     * 打开已有文件或在文件不存在时新建的模式。
     */
    static #openOrCreate = new FileMode(4);
    /**
     * 将已有文件的长度截断为零的模式。
     */
    static #truncate = new FileMode(5);
    /**
     * 从文件末尾追加数据的模式。
     */
    static #append = new FileMode(6);
    /**
     * 指定操作系统应创建新文件。如果文件已存在，则引发错误。
     */
    static get createNew(): FileMode { return FileMode.#createNew; }
    /**
     * 指定操作系统应创建新文件。如果文件已存在，则将其覆盖。
     */
    static get create(): FileMode { return FileMode.#create; }
    /**
     * 指定操作系统应打开现有文件。如果文件不存在，则引发错误。
     */
    static get open(): FileMode { return FileMode.#open; }
    /**
     * 指定操作系统应打开现有文件；如果文件不存在，则创建新文件。
     */
    static get openOrCreate(): FileMode { return FileMode.#openOrCreate; }
    /**
     * 指定操作系统应打开现有文件并将其截断为零字节。如果文件不存在，则引发错误。
     */
    static get truncate(): FileMode { return FileMode.#truncate; }
    /**
     * 指定操作系统应打开现有文件并定位到末尾；如果文件不存在，则创建新文件。
     */
    static get append(): FileMode { return FileMode.#append; }
    static {
        Object.freeze(FileMode);
    }
}
