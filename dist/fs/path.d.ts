import List from "@jyostudio/list";
/**
 * 对包含文件或目录路径信息的 String 实例执行操作。这些操作是以跨平台的方式执行的。
 */
export default class Path {
    #private;
    /**
     * 用于在环境变量中分隔路径字符串的平台特定的分隔符。
     */
    static get pathSeparator(): string;
    /**
     * 提供平台特定的字符，该字符用于在反映分层文件系统组织的路径字符串中分隔目录级别。
     */
    static get directorySeparatorChar(): string;
    /**
     * 提供平台特定的替换字符，该替换字符用于在反映分层文件系统组织的路径字符串中分隔目录级别。
     */
    static get altDirectorySeparatorChar(): string;
    /**
     * 提供平台特定的卷分隔符。
     */
    static get volumeSeparatorChar(): string;
    /**
     * 提供平台特定的字符数组，这些字符不能在传递到 Path 类的成员的路径字符串参数中指定。
     */
    static get invalidPathChars(): readonly string[];
    /**
     * 检查路径长度是否超出限制。
     * @param path 要检查的路径。
     * @returns 如果路径过长则返回 true。
     */
    private static isPathTooLongHelper;
    /**
     * 检查目录名长度是否超出限制。
     * @param directoryName 要检查的目录名。
     * @returns 如果目录名过长则返回 true。
     */
    private static isDirectoryNameTooLongHelper;
    /**
     * 判断路径是否为UNC路径。
     * @param path 要检查的路径。
     * @returns 如果是UNC路径则返回 true。
     */
    private static isUncHelper;
    /**
     * 判断路径是否为设备路径（如 \\.\ 开头）。
     * @param path 要检查的路径。
     * @returns 如果是设备路径则返回 true。
     */
    private static isDevicePathHelper;
    /**
     * 检查路径中的无效字符。
     * @param path 要检查的路径。
     * @param checkAdditional 是否检查附加字符。
     */
    private static checkInvalidPathCharsHelper;
    /**
     * 检查路径是否包含非法字符。
     * @param path 要检查的路径。
     * @param checkAdditional 是否检查附加字符。
     * @returns 如果包含非法字符则返回 true。
     */
    private static hasIllegalCharactersHelper;
    /**
     * 检查路径是否包含非法字符的内部方法。
     * @param path 要检查的路径。
     * @param checkAdditional 是否检查附加字符。
     * @returns 如果包含非法字符则返回 true。
     */
    private static andPathHasIllegalCharactersHelper;
    /**
     * 检查路径是否包含通配符。
     * @param path 要检查的路径。
     * @returns 如果包含通配符则返回 true。
     */
    private static hasWildCardCharactersHelper;
    /**
     * 检查路径的任何部分是否包含通配符。
     * @param path 要检查的路径。
     * @param startIndex 开始检查的索引。
     * @returns 如果包含通配符则返回 true。
     */
    private static anyPathHasWildCardCharactersHelper;
    /**
     * 判断字符是否为目录分隔符。
     * @param c 要检查的字符。
     * @returns 如果是目录分隔符则返回 true。
     */
    private static isDirectorySeparatorHelper;
    /**
     * 判断路径是否为设备路径。
     * @param path 要检查的路径。
     * @returns 如果是设备路径则返回 true。
     */
    private static isDeviceHelper;
    /**
     * 判断路径是否为扩展路径。
     * @param path 要检查的路径。
     * @returns 如果是扩展路径则返回 true。
     */
    private static isExtendedHelper;
    /**
     * 判断路径是否为扩展UNC路径。
     * @param path 要检查的路径。
     * @returns 如果是扩展UNC路径则返回 true。
     */
    private static isExtendedUncHelper;
    /**
     * 判断路径是否为根路径（内部方法）。
     * @param path 要检查的路径。
     * @returns 如果是根路径则返回 true。
     */
    private static isPathRootedHelper;
    /**
     * 判断字符是否为有效的驱动器字符。
     * @param value 要检查的字符。
     * @returns 如果是有效的驱动器字符则返回 true。
     */
    private static isValidDriveCharHelper;
    /**
     * 合并路径（无检查）。
     * @param path1 第一个路径。
     * @param path2 第二个路径。
     * @returns 合并后的路径。
     */
    private static combineNoChecksHelper;
    /**
     * 检查字符串是否以指定值开头。
     * @param source 源字符串。
     * @param sourceLength 源字符串长度。
     * @param value 要检查的值。
     * @returns 如果以指定值开头则返回 true。
     */
    private static startsWithOrdinalHelper;
    /**
     * 获取根路径长度。
     * @param path 要检查的路径。
     * @returns 根路径长度。
     */
    private static getRootLengthHelper;
    /**
     * 获取路径开始跳过的空格数。
     * @param path 要检查的路径。
     * @returns 跳过的空格数。
     */
    private static pathStartSkipHelper;
    /**
     * 规范化目录分隔符。
     * @param path 要规范化的路径。
     * @returns 规范化后的路径。
     */
    private static normalizeDirectorySeparatorsHelper;
    /**
     * 标准化路径（有限检查）。
     * @param path 要标准化的路径。
     * @returns 标准化后的路径。
     */
    private static newNormalizePathLimitedChecksHelper;
    /**
     * 标准化路径。
     * @param path 要标准化的路径。
     * @returns 标准化后的路径。
     */
    private static normalizePathHelper;
    /**
     * 替换路径末段文件名的扩展名；扩展名可为带或不带前导句点的形式，传 null 可移除现有扩展名。
     * @param path 文件路径；传 null 时返回 null。
     * @param extension 新扩展名；null 表示删除扩展名，空字符串保留不带扩展名的结果。
     * @returns 修改扩展名后的路径；空路径或仅有扩展名时保持原路径。
     * @throws {Error} 路径包含非法字符或过长时抛出。
     */
    static changeExtension(path: string | null, extension: string | null): string | null;
    /**
     * 校验路径后保留或替换目标扩展名的重载分派器。
     */
    private static readonly pathChangeExtensionOverload;
    /**
     * 将两个字符串组合成一个路径。
     * @param path1 要组合的第一个路径。
     * @param path2 要组合的第二个路径。
     * @returns 包含合并的路径的字符串。如果指定的路径之一是零长度字符串，则该方法返回其他路径。如果 path2 包含绝对路径，则该方法返回 path2。
     * @throws path1 或 path2 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    static combine(path1: string, path2: string): string;
    /**
     * 将三个字符串组合成一个路径。
     * @param path1 要组合的第一个路径。
     * @param path2 要组合的第二个路径。
     * @param path3 要组合的第三个路径。
     * @returns 包含合并的路径的字符串。
     * @throws path1、path2 或 path3 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    static combine(path1: string, path2: string, path3: string): string;
    /**
     * 将四个字符串组合成一个路径。
     * @param path1 要组合的第一个路径。
     * @param path2 要组合的第二个路径。
     * @param path3 要组合的第三个路径。
     * @param path4 要组合的第四个路径。
     * @returns 包含合并的路径的字符串。
     * @throws path1、path2、path3 或 path4 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    static combine(path1: string, path2: string, path3: string, path4: string): string;
    /**
     * 将字符串数组组合成一个路径。
     * @param paths 由路径的各部分构成的数组。
     * @returns 包含合并的路径的字符串。
     * @throws 数组中的一个字符串包含 Path.getInvalidPathChars() 中定义的一个或多个无效字符。
     */
    static combine(paths: string[] | List<String>): string;
    /**
     * 校验各路径片段并依次拼接为组合路径的重载分派器。
     */
    private static readonly pathCombineOverload;
    /**
     * 返回指定路径字符串的目录信息。
     * @param path 文件或目录的路径。
     * @returns 包含 path 目录信息的 String；或者为 null（如果 path 表示根目录、是空字符串 ("") 或是 null）。如果 path 没有包含目录信息，则返回空白 String。
     * @throws path 参数包含无效字符、为空、或仅包含空白。
     */
    static getDirectoryName(path: string | null): string | null;
    /**
     * 定位路径最后一个目录分隔符并截取父目录的重载分派器。
     */
    private static readonly pathGetDirectoryNameOverload;
    /**
     * 返回指定的路径字符串的扩展名。
     * @param path 从其获取扩展名的路径字符串。
     * @returns 包含指定路径的扩展名（包括"."）的 String、null 或空白 String。如果 path 为 null，则 GetExtension 返回 null。如果 path 不具有扩展名信息，则 GetExtension 返回 Empty。
     * @throws path 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    static getExtension(path: string | null): string | null;
    /**
     * 从末段文件名末尾向前查找有效扩展名的重载分派器。
     */
    private static readonly pathGetExtensionOverload;
    /**
     * 返回指定路径字符串的文件名和扩展名。
     * @param path 从其获取文件名和扩展名的路径字符串。
     * @returns 一个 String，由 path 中最后的目录字符后的字符组成。如果 path 的最后一个字符是目录或卷分隔符，则此方法返回空白 String。如果 path 为 null，则此方法返回 null。
     * @throws path 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    static getFileName(path: string | null): string | null;
    /**
     * 截取最后一个目录或卷分隔符之后的文件名的重载分派器。
     */
    private static readonly pathGetFileNameOverload;
    /**
     * 返回不具有扩展名的指定路径字符串的文件名。
     * @param path 文件的路径。
     * @returns 包含由 Path.getFileName(String) 返回的字符串的 String，但不包括最后的句点 (.) 和该句点后的所有字符。
     * @throws path 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    static getFileNameWithoutExtension(path: string): string;
    /**
     * 获取文件名并移除最后一个扩展名的重载分派器。
     */
    private static readonly pathGetFileNameWithoutExtensionOverload;
    /**
     * 返回指定路径字符串的绝对路径。
     * @param path 要为其获取绝对路径信息的文件或目录。
     * @returns 包含 path 的完全限定位置的字符串，例如"C:\MyFile.txt"。
     * @throws path 是一个零长度字符串，仅包含空白或者包含 Path.getInvalidPathChars() 中已定义一个或多个无效字符。- 或 -系统未能检索绝对路径。
     */
    static getFullPath(path: string | null): string;
    /**
     * 校验路径并基于当前运行环境解析绝对路径的重载分派器。
     */
    private static readonly pathGetFullPathOverload;
    /**
     * 获取包含不允许在文件名中使用的字符的数组。
     * @returns 包含不允许在文件名中使用的字符的数组。
     */
    static getInvalidFileNameChars(): readonly string[];
    /**
     * 返回文件名非法字符只读集合的无参重载分派器。
     */
    private static readonly pathGetInvalidFileNameCharsOverload;
    /**
     * 获取包含不允许在路径名中使用的字符的数组。
     * @returns 包含不允许在路径名中使用的字符的数组。
     */
    static getInvalidPathChars(): readonly string[];
    /**
     * 返回路径非法字符只读集合的无参重载分派器。
     */
    private static readonly pathGetInvalidPathCharsOverload;
    /**
     * 获取指定路径的根目录信息。
     * @param path 从其获取根目录信息的路径。
     * @returns 一个包含 path 的根目录的字符串，例如"C:\"；如果 path 为 null，则为 null；如果 path 不包含根目录信息，则为空字符串。
     * @throws path 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。- 或空白 String 被传递到 path。
     */
    static getPathRoot(path: string | null): string;
    /**
     * 规范化路径并截取根前缀的重载分派器。
     */
    private static readonly pathGetPathRootOverload;
    /**
     * 返回随机文件夹名或文件名。
     * @returns 随机文件夹名或文件名。
     */
    static getRandomFileName(): string;
    /**
     * 生成随机文件名（不创建实际文件）的无参重载分派器。
     */
    private static readonly pathGetRandomFileNameOverload;
    /**
     * 在磁盘上创建具有唯一名称的零字节临时文件并返回该文件的完整路径。
     * @returns 临时文件的完整路径。
     */
    static getTempFileName(): string;
    /**
     * 组合临时目录与随机文件名的无参重载分派器。
     */
    private static readonly pathGetTempFileNameOverload;
    /**
     * 返回当前系统的临时文件夹的路径。
     * @returns 包含临时目录的路径信息的 String。
     */
    static getTempPath(): string;
    /**
     * 读取环境临时目录或浏览器基准目录的无参重载分派器。
     */
    private static readonly pathGetTempPathOverload;
    /**
     * 确定路径是否包括文件扩展名。
     * @param path 用于搜索扩展名的路径。
     * @returns 如果路径中最后的目录分隔符（\\ 或 /）或卷分隔符 (:) 之后的字符包括句点 (.)，并且后面跟有一个或多个字符，则为 true；否则为 false。
     * @throws path 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    static hasExtension(path: string | null): boolean;
    /**
     * 校验非法字符并判断路径是否具有扩展名的重载分派器。
     */
    private static readonly pathHasExtensionOverload;
    /**
     * 获取路径的最大允许长度。
     * @returns 路径的最大允许长度。
     */
    static getMaxPathLength(): number;
    /**
     * 返回最大路径长度常量的无参重载分派器。
     */
    private static readonly pathGetMaxPathLengthOverload;
    /**
     * 获取目录路径的最大允许长度。
     * @returns 目录路径的最大允许长度。
     */
    static getMaxDirectoryPathLength(): number;
    /**
     * 返回最大目录路径长度常量的无参重载分派器。
     */
    private static readonly pathGetMaxDirectoryPathLengthOverload;
    /**
     * 检查路径是否包含通配符字符（* 或 ?）。
     * @param path 要检查的路径。
     * @returns 如果路径包含通配符则返回 true，否则返回 false。
     * @throws path 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    static hasWildCardCharacters(path: string | null): boolean;
    /**
     * 校验非法字符并检查通配符的重载分派器。
     */
    private static readonly pathHasWildCardCharactersOverload;
    /**
     * 获取一个值，该值指示指定的路径字符串是包含绝对路径信息还是包含相对路径信息。
     * @param path 要测试的路径。
     * @returns 如果 path 包含绝对路径，则为 true；否则为 false。
     * @throws path 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    static isPathRooted(path: string | null): boolean;
    /**
     * 校验非法字符并判断路径是否带根前缀的重载分派器。
     */
    private static readonly pathIsPathRootedOverload;
    /**
     * 获取一个值，该值指示指定的路径字符串是否为UNC（通用命名约定）路径。
     * @param path 要测试的路径。
     * @returns 如果 path 是UNC路径，则为 true；否则为 false。
     * @throws path 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    static isUncPath(path: string | null): boolean;
    /**
     * 校验非法字符并识别普通或扩展 UNC 路径的重载分派器。
     */
    private static readonly pathIsUncPathOverload;
    /**
     * 获取一个值，该值指示指定的路径字符串是否为设备路径。
     * @param path 要测试的路径。
     * @returns 如果 path 是设备路径，则为 true；否则为 false。
     * @throws path 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    static isDevicePath(path: string | null): boolean;
    /**
     * 校验非法字符并判断路径是否为设备路径的重载分派器。
     */
    private static readonly pathIsDevicePathOverload;
}
//# sourceMappingURL=path.d.ts.map