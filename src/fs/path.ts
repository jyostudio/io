import List from "@jyostudio/list";
import overload from "@jyostudio/overload";
import StringBuilder from "@jyostudio/text/dist/string-builder.js";
import FileHelper from "../internal/file-helper.js";
import { hideStaticOverloads } from "../internal/utils.js";
/**
 * 对包含文件或目录路径信息的 String 实例执行操作。这些操作是以跨平台的方式执行的。
 */
export default class Path {
    /**
     * 表示扩展路径前缀。
     */
    static get #extendedPathPrefix(): string {
        return "\\\\?\\";
    }
    /**
     * 表示UNC路径前缀。
     */
    static get #uncPathPrefix(): string {
        return "\\\\";
    }
    /**
     * 表示UNC扩展路径前缀。
     */
    static get #uncExtendedPathPrefix(): string {
        return "\\\\?\\UNC\\";
    }
    /**
     * 表示设备路径前缀。
     */
    static get #devicePathPrefix(): string {
        return "\\\\.\\";
    }
    /**
     * 表示设备前缀长度。
     */
    static get #devicePrefixLength(): number {
        return 4;
    }
    /**
     * 表示最大路径长度。
     */
    static get #maxPath(): number {
        return 260;
    }
    /**
     * 表示最大目录长度。
     */
    static get #maxDirectoryLength(): number {
        return 255;
    }
    /**
     * 表示最大路径常量。
     */
    static get #MAX_PATH(): number {
        return 260;
    }
    /**
     * 表示最大目录路径长度。
     */
    static get #MAX_DIRECTORY_PATH(): number {
        return 248;
    }
    /**
     * 用于在环境变量中分隔路径字符串的平台特定的分隔符。
     */
    public static get pathSeparator(): string {
        return ";";
    }
    /**
     * 目录分隔符字符的字符串表示。
     */
    static #directorySeparatorCharAsString = "\\";
    /**
     * 提供平台特定的字符，该字符用于在反映分层文件系统组织的路径字符串中分隔目录级别。
     */
    public static get directorySeparatorChar(): string {
        return "\\";
    }
    /**
     * 提供平台特定的替换字符，该替换字符用于在反映分层文件系统组织的路径字符串中分隔目录级别。
     */
    public static get altDirectorySeparatorChar(): string {
        return "/";
    }
    /**
     * 提供平台特定的卷分隔符。
     */
    public static get volumeSeparatorChar(): string {
        return ":";
    }
    /**
     * 随机字符缓存。
     */
    static #randomCharsReal: string | null = null;
    /**
     * 获取随机字符集合。
     */
    static get #randomChars(): string {
        if (!this.#randomCharsReal) {
            this.#randomCharsReal = "abcdefghijklmnopqrstuvwxyz1234567890";
        }
        return this.#randomCharsReal;
    }
    /**
     * 包含附加检查的无效路径字符缓存。
     */
    static #invalidPathCharsWithAdditionalChecksReal: readonly string[] | null = null;
    /**
     * 获取包含附加检查的无效路径字符。
     */
    static get #invalidPathCharsWithAdditionalChecks(): readonly string[] {
        if (!this.#invalidPathCharsWithAdditionalChecksReal) {
            const invalidChars = "\"<>|\0*?".split("");
            for (let i = 1; i <= 31; i++) {
                invalidChars.push(String.fromCharCode(i));
            }
            this.#invalidPathCharsWithAdditionalChecksReal = new Proxy(invalidChars, {
                /**
                 * 转发读取只读字符数组上的索引或属性。
                 * @param obj 被代理的原始数组。
                 * @param prop 要读取的索引或属性键。
                 */
                get(obj: string[], prop: string | symbol | number) {
                    return (obj as any)[prop];
                },
                /**
                 * 拒绝通过代理写入或删除只读字符集合。
                 */
                set() {
                    throw new Error("不能修改只读属性。");
                }
            }) as readonly string[];
        }
        return this.#invalidPathCharsWithAdditionalChecksReal;
    }
    /**
     * 无效路径字符缓存。
     */
    static #invalidPathCharsReal: readonly string[] | null = null;
    /**
     * 提供平台特定的字符数组，这些字符不能在传递到 Path 类的成员的路径字符串参数中指定。
     */
    public static get invalidPathChars(): readonly string[] {
        if (!this.#invalidPathCharsReal) {
            const invalidChars = "\"<>|\0".split("");
            for (let i = 1; i <= 31; i++) {
                invalidChars.push(String.fromCharCode(i));
            }
            this.#invalidPathCharsReal = new Proxy(invalidChars, {
                /**
                 * 转发读取只读字符数组上的索引或属性。
                 * @param obj 被代理的原始数组。
                 * @param prop 要读取的索引或属性键。
                 */
                get(obj: string[], prop: string | symbol | number) {
                    if (typeof (obj as any)[prop] === "function") {
                        return ((obj as any)[prop] as Function).bind(obj);
                    }
                    return (obj as any)[prop];
                },
                /**
                 * 拒绝通过代理写入或删除只读字符集合。
                 */
                set() {
                    throw new Error("不能修改只读属性。");
                }
            }) as readonly string[];
        }
        return this.#invalidPathCharsReal;
    }
    /**
     * 无效文件名字符缓存。
     */
    static #invalidFileNameCharsReal: readonly string[] | null = null;
    /**
     * 获取无效文件名字符。
     */
    static get #invalidFileNameChars(): readonly string[] {
        if (!this.#invalidFileNameCharsReal) {
            const invalidChars = "\"<>|\0:*?\\/".split("");
            for (let i = 1; i <= 31; i++) {
                invalidChars.push(String.fromCharCode(i));
            }
            this.#invalidFileNameCharsReal = new Proxy(invalidChars, {
                /**
                 * 转发读取只读字符数组上的索引或属性。
                 * @param obj 被代理的原始数组。
                 * @param prop 要读取的索引或属性键。
                 */
                get(obj: string[], prop: string | symbol | number) {
                    if (typeof (obj as any)[prop] === "function") {
                        return ((obj as any)[prop] as Function).bind(obj);
                    }
                    return (obj as any)[prop];
                },
                /**
                 * 拒绝通过代理写入或删除只读字符集合。
                 */
                set() {
                    throw new Error("不能修改只读属性。");
                }
            }) as readonly string[];
        }
        return this.#invalidFileNameCharsReal;
    }
    /**
     * 检查路径长度是否超出限制。
     * @param path 要检查的路径。
     * @returns 如果路径过长则返回 true。
     */
    private static isPathTooLongHelper(path: string): boolean {
        return path.length > Path.#maxPath;
    }
    /**
     * 检查目录名长度是否超出限制。
     * @param directoryName 要检查的目录名。
     * @returns 如果目录名过长则返回 true。
     */
    private static isDirectoryNameTooLongHelper(directoryName: string): boolean {
        return directoryName.length > Path.#maxDirectoryLength;
    }
    /**
     * 判断路径是否为UNC路径。
     * @param path 要检查的路径。
     * @returns 如果是UNC路径则返回 true。
     */
    private static isUncHelper(path: string | StringBuilder): boolean {
        const pathStr = typeof path === "string" ? path : path.toString();
        return pathStr.length >= Path.#uncPathPrefix.length
            && pathStr.startsWith(Path.#uncPathPrefix)
            && !Path.isExtendedHelper(pathStr);
    }
    /**
     * 判断路径是否为设备路径（如 \\.\ 开头）。
     * @param path 要检查的路径。
     * @returns 如果是设备路径则返回 true。
     */
    private static isDevicePathHelper(path: string | StringBuilder): boolean {
        const pathStr = typeof path === "string" ? path : path.toString();
        return pathStr.length >= Path.#devicePathPrefix.length
            && pathStr.startsWith(Path.#devicePathPrefix);
    }
    /**
     * 检查路径中的无效字符。
     * @param path 要检查的路径。
     * @param checkAdditional 是否检查附加字符。
     */
    private static checkInvalidPathCharsHelper(path: string, checkAdditional: boolean = false): void {
        if (Path.hasIllegalCharactersHelper(path, checkAdditional)) {
            throw new Error("路径包含非法字符。");
        }
        // 检查路径长度
        if (Path.isPathTooLongHelper(path)) {
            throw new Error("路径过长。");
        }
    }
    /**
     * 检查路径是否包含非法字符。
     * @param path 要检查的路径。
     * @param checkAdditional 是否检查附加字符。
     * @returns 如果包含非法字符则返回 true。
     */
    private static hasIllegalCharactersHelper(path: string, checkAdditional: boolean = false): boolean {
        if (Path.isDeviceHelper(path)) {
            return false;
        }
        return Path.andPathHasIllegalCharactersHelper(path, checkAdditional);
    }
    /**
     * 检查路径是否包含非法字符的内部方法。
     * @param path 要检查的路径。
     * @param checkAdditional 是否检查附加字符。
     * @returns 如果包含非法字符则返回 true。
     */
    private static andPathHasIllegalCharactersHelper(path: string, checkAdditional: boolean = false): boolean {
        const invalidChars = checkAdditional ? Path.#invalidPathCharsWithAdditionalChecks : Path.invalidPathChars;
        for (let i = 0; i < path.length; i++) {
            if (invalidChars.indexOf(path[i]) >= 0)
                return true;
        }
        return checkAdditional && Path.anyPathHasWildCardCharactersHelper(path);
    }
    /**
     * 检查路径是否包含通配符。
     * @param path 要检查的路径。
     * @returns 如果包含通配符则返回 true。
     */
    private static hasWildCardCharactersHelper(path: string): boolean {
        const startIndex = Path.isDeviceHelper(path) ? Path.#extendedPathPrefix.length : 0;
        return Path.anyPathHasWildCardCharactersHelper(path, startIndex);
    }
    /**
     * 检查路径的任何部分是否包含通配符。
     * @param path 要检查的路径。
     * @param startIndex 开始检查的索引。
     * @returns 如果包含通配符则返回 true。
     */
    private static anyPathHasWildCardCharactersHelper(path: string, startIndex: number = 0): boolean {
        let currentChar;
        for (let i = startIndex; i < path.length; i++) {
            currentChar = path[i];
            if (currentChar === "*" || currentChar === "?") {
                return true;
            }
        }
        return false;
    }
    /**
     * 判断字符是否为目录分隔符。
     * @param c 要检查的字符。
     * @returns 如果是目录分隔符则返回 true。
     */
    private static isDirectorySeparatorHelper(c: string): boolean {
        return (c === Path.#directorySeparatorCharAsString || c === Path.altDirectorySeparatorChar);
    }
    /**
     * 判断路径是否为设备路径。
     * @param path 要检查的路径。
     * @returns 如果是设备路径则返回 true。
     */
    private static isDeviceHelper(path: string | StringBuilder): boolean {
        const pathStr = typeof path === "string" ? path : path.toString();
        return Path.isExtendedHelper(pathStr) || Path.isDevicePathHelper(pathStr) || (pathStr.length > Path.#devicePrefixLength
            && Path.isDirectorySeparatorHelper(pathStr[0])
            && Path.isDirectorySeparatorHelper(pathStr[1])
            && (pathStr[2] == "." || pathStr[2] == "?")
            && Path.isDirectorySeparatorHelper(pathStr[3]));
    }
    /**
     * 判断路径是否为扩展路径。
     * @param path 要检查的路径。
     * @returns 如果是扩展路径则返回 true。
     */
    private static isExtendedHelper(path: string | StringBuilder): boolean {
        const pathStr = typeof path === "string" ? path : path.toString();
        return pathStr.length >= Path.#devicePrefixLength
            && pathStr[0] === "\\"
            && (pathStr[1] === "\\" || pathStr[1] === "?")
            && pathStr[2] === "?"
            && pathStr[3] === "\\";
    }
    /**
     * 判断路径是否为扩展UNC路径。
     * @param path 要检查的路径。
     * @returns 如果是扩展UNC路径则返回 true。
     */
    private static isExtendedUncHelper(path: string | StringBuilder): boolean {
        const pathStr = typeof path === "string" ? path : path.toString();
        return pathStr.length >= Path.#uncExtendedPathPrefix.length
            && Path.isExtendedHelper(pathStr)
            && pathStr[4].toUpperCase() === "U"
            && pathStr[5].toUpperCase() === "N"
            && pathStr[6].toUpperCase() === "C"
            && pathStr[7] === "\\";
    }
    /**
     * 判断路径是否为根路径（内部方法）。
     * @param path 要检查的路径。
     * @returns 如果是根路径则返回 true。
     */
    private static isPathRootedHelper(path: string | null): boolean {
        if (path !== null) {
            Path.checkInvalidPathCharsHelper(path);
            const length = path.length;
            if ((length >= 1 && (path[0] === Path.directorySeparatorChar || path[0] === Path.altDirectorySeparatorChar)) || (length >= 2 && path[1] === Path.volumeSeparatorChar)) {
                return true;
            }
        }
        return false;
    }
    /**
     * 判断字符是否为有效的驱动器字符。
     * @param value 要检查的字符。
     * @returns 如果是有效的驱动器字符则返回 true。
     */
    private static isValidDriveCharHelper(value: string): boolean {
        return ((value >= "A" && value <= "Z") || (value >= "a" && value <= "z"));
    }
    /**
     * 合并路径（无检查）。
     * @param path1 第一个路径。
     * @param path2 第二个路径。
     * @returns 合并后的路径。
     */
    private static combineNoChecksHelper(path1: string, path2: string): string {
        if (!path2.length) {
            return path1;
        }
        if (!path1.length) {
            return path2;
        }
        if (Path.isPathRootedHelper(path2)) {
            return path2;
        }
        const ch = path1[path1.length - 1];
        if (ch !== Path.directorySeparatorChar && ch !== Path.altDirectorySeparatorChar && ch !== Path.volumeSeparatorChar) {
            return path1 + Path.#directorySeparatorCharAsString + path2;
        }
        return path1 + path2;
    }
    /**
     * 检查字符串是否以指定值开头。
     * @param source 源字符串。
     * @param sourceLength 源字符串长度。
     * @param value 要检查的值。
     * @returns 如果以指定值开头则返回 true。
     */
    private static startsWithOrdinalHelper(source: string, sourceLength: number, value: string): boolean {
        if (sourceLength < value.length) {
            return false;
        }
        for (let i = 0; i < value.length; i++) {
            if (value[i] !== source[i]) {
                return false;
            }
        }
        return true;
    }
    /**
     * 获取根路径长度。
     * @param path 要检查的路径。
     * @returns 根路径长度。
     */
    private static getRootLengthHelper(path: string): number {
        Path.checkInvalidPathCharsHelper(path);
        let i = 0;
        let volumeSeparatorLength = 2;
        let uncRootLength = 2;
        const extendedSyntax = Path.startsWithOrdinalHelper(path, path.length, Path.#extendedPathPrefix);
        const extendedUncSyntax = Path.startsWithOrdinalHelper(path, path.length, Path.#uncExtendedPathPrefix);
        if (extendedSyntax) {
            if (extendedUncSyntax) {
                uncRootLength = Path.#uncExtendedPathPrefix.length;
            }
            else {
                volumeSeparatorLength = Path.#extendedPathPrefix.length;
            }
        }
        if ((!extendedSyntax || extendedUncSyntax) && path.length > 0 && Path.isDirectorySeparatorHelper(path[0])) {
            i = 1;
            if (extendedUncSyntax || (path.length > 1 && Path.isDirectorySeparatorHelper(path[1]))) {
                i = uncRootLength;
                let n = 2;
                while (i < path.length && (!Path.isDirectorySeparatorHelper(path[i]) || --n > 0)) {
                    i++;
                }
            }
        }
        else if (path.length >= volumeSeparatorLength && path[volumeSeparatorLength - 1] === Path.volumeSeparatorChar) {
            i = volumeSeparatorLength;
            if (path.length >= volumeSeparatorLength + 1 && Path.isDirectorySeparatorHelper(path[volumeSeparatorLength])) {
                i++;
            }
        }
        return i;
    }
    /**
     * 获取路径开始跳过的空格数。
     * @param path 要检查的路径。
     * @returns 跳过的空格数。
     */
    private static pathStartSkipHelper(path: string): number {
        let startIndex = 0;
        while (startIndex < path.length && path[startIndex] === " ") {
            startIndex++;
        }
        if (startIndex > 0 && (startIndex < path.length && Path.isDirectorySeparatorHelper(path[startIndex]))
            || (startIndex + 1 < path.length && path[startIndex + 1] === Path.volumeSeparatorChar && Path.isValidDriveCharHelper(path[startIndex]))) {
            return startIndex;
        }
        return 0;
    }
    /**
     * 规范化目录分隔符。
     * @param path 要规范化的路径。
     * @returns 规范化后的路径。
     */
    private static normalizeDirectorySeparatorsHelper(path: string): string {
        if (!path.trim()) {
            return path;
        }
        let current;
        const start = Path.pathStartSkipHelper(path);
        if (start === 0) {
            let normalized = true;
            for (let i = 0; i < path.length; i++) {
                current = path[i];
                if (Path.isDirectorySeparatorHelper(current)
                    && (current !== Path.directorySeparatorChar
                        || (i > 0 && i + 1 < path.length && Path.isDirectorySeparatorHelper(path[i + 1])))) {
                    normalized = false;
                    break;
                }
            }
            if (normalized) {
                return path;
            }
        }
        const builder = new StringBuilder();
        if (Path.isDirectorySeparatorHelper(path[start])) {
            builder.append(Path.directorySeparatorChar);
        }
        for (let i = start; i < path.length; i++) {
            current = path[i];
            if (Path.isDirectorySeparatorHelper(current)) {
                if (i + 1 < path.length && Path.isDirectorySeparatorHelper(path[i + 1])) {
                    continue;
                }
                current = Path.directorySeparatorChar;
            }
            builder.append(current);
        }
        return builder.toString();
    }
    /**
     * 标准化路径（有限检查）。
     * @param path 要标准化的路径。
     * @returns 标准化后的路径。
     */
    private static newNormalizePathLimitedChecksHelper(path: string): string {
        const normalized = Path.normalizeDirectorySeparatorsHelper(path);
        return normalized;
    }
    /**
     * 标准化路径。
     * @param path 要标准化的路径。
     * @returns 标准化后的路径。
     */
    private static normalizePathHelper(path: string): string {
        if (Path.isExtendedHelper(path)) {
            return path;
        }
        const normalizedPath = Path.newNormalizePathLimitedChecksHelper(path);
        if (!normalizedPath.trim()) {
            throw new Error("路径为空。");
        }
        return normalizedPath;
    }
    /**
     * 替换路径末段文件名的扩展名；扩展名可为带或不带前导句点的形式，传 null 可移除现有扩展名。
     * @param path 文件路径；传 null 时返回 null。
     * @param extension 新扩展名；null 表示删除扩展名，空字符串保留不带扩展名的结果。
     * @returns 修改扩展名后的路径；空路径或仅有扩展名时保持原路径。
     * @throws {Error} 路径包含非法字符或过长时抛出。
     */
    public static changeExtension(path: string | null, extension: string | null): string | null;
    /**
     * 按路径与扩展名参数分派扩展名替换重载。
     * @param params 要修改的路径及可空的扩展名。
     * @returns 修改后的路径或 null。
     */
    public static changeExtension(...params: any): any {
        return Path.pathChangeExtensionOverload.apply(null, params);
    }
    /**
     * 校验路径后保留或替换目标扩展名的重载分派器。
     */
    private static readonly pathChangeExtensionOverload = overload([[String, null], [String, null]],
        /**
         * 校验路径后保留或替换目标扩展名。
         * @param path 要处理的文件或目录路径。
         * @param extension 新扩展名；传入 null 时删除已有扩展名。
         */
        function (path: string | null, extension: string | null): string | null {
            if (path !== null) {
                Path.checkInvalidPathCharsHelper(path);
                let s = path;
                for (let i = path.length; --i >= 0;) {
                    const ch = path[i];
                    if (ch === ".") {
                        s = path.substr(0, i);
                        break;
                    }
                    if (ch === Path.directorySeparatorChar || ch === Path.altDirectorySeparatorChar || ch === Path.volumeSeparatorChar) {
                        break;
                    }
                }
                if (extension !== null && path.length != 0) {
                    if (extension.length != 0 && extension[0] != ".") {
                        s = s + ".";
                    }
                    s += extension;
                }
                return s;
            }
            return null;
        }).compile();
    /**
     * 将两个字符串组合成一个路径。
     * @param path1 要组合的第一个路径。
     * @param path2 要组合的第二个路径。
     * @returns 包含合并的路径的字符串。如果指定的路径之一是零长度字符串，则该方法返回其他路径。如果 path2 包含绝对路径，则该方法返回 path2。
     * @throws path1 或 path2 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    public static combine(path1: string, path2: string): string;
    /**
     * 将三个字符串组合成一个路径。
     * @param path1 要组合的第一个路径。
     * @param path2 要组合的第二个路径。
     * @param path3 要组合的第三个路径。
     * @returns 包含合并的路径的字符串。
     * @throws path1、path2 或 path3 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    public static combine(path1: string, path2: string, path3: string): string;
    /**
     * 将四个字符串组合成一个路径。
     * @param path1 要组合的第一个路径。
     * @param path2 要组合的第二个路径。
     * @param path3 要组合的第三个路径。
     * @param path4 要组合的第四个路径。
     * @returns 包含合并的路径的字符串。
     * @throws path1、path2、path3 或 path4 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    public static combine(path1: string, path2: string, path3: string, path4: string): string;
    /**
     * 将字符串数组组合成一个路径。
     * @param paths 由路径的各部分构成的数组。
     * @returns 包含合并的路径的字符串。
     * @throws 数组中的一个字符串包含 Path.getInvalidPathChars() 中定义的一个或多个无效字符。
     */
    public static combine(paths: string[] | List<String>): string;
    /**
     * 按两个至四个路径字符串或路径集合分派组合重载。
     * @param params 按顺序组合的路径片段。
     * @returns 组合并规范分隔符后的路径。
     */
    public static combine(...params: any): any {
        return Path.pathCombineOverload.apply(null, params);
    }
    /**
     * 校验各路径片段并依次拼接为组合路径的重载分派器。
     */
    private static readonly pathCombineOverload = overload()
        .add([String, String],
            /**
             * 校验并依次拼接两个路径片段。
             * @param path1 第一个路径片段。
             * @param path2 第二个路径片段。
             */
            function (path1: string, path2: string): string {
                Path.checkInvalidPathCharsHelper(path1);
                Path.checkInvalidPathCharsHelper(path2);
                return Path.combineNoChecksHelper(path1, path2);
            })
        .add([String, String, String],
            /**
             * 校验并依次拼接三个路径片段。
             * @param path1 第一个路径片段。
             * @param path2 第二个路径片段。
             * @param path3 第三个路径片段。
             */
            function (path1: string, path2: string, path3: string): string {
                Path.checkInvalidPathCharsHelper(path1);
                Path.checkInvalidPathCharsHelper(path2);
                Path.checkInvalidPathCharsHelper(path3);
                return Path.combineNoChecksHelper(Path.combineNoChecksHelper(path1, path2), path3);
            })
        .add([String, String, String, String],
            /**
             * 校验并依次拼接四个路径片段。
             * @param path1 第一个路径片段。
             * @param path2 第二个路径片段。
             * @param path3 第三个路径片段。
             * @param path4 第四个路径片段。
             */
            function (path1: string, path2: string, path3: string, path4: string): string {
                Path.checkInvalidPathCharsHelper(path1);
                Path.checkInvalidPathCharsHelper(path2);
                Path.checkInvalidPathCharsHelper(path3);
                Path.checkInvalidPathCharsHelper(path4);
                return Path.combineNoChecksHelper(Path.combineNoChecksHelper(Path.combineNoChecksHelper(path1, path2), path3), path4);
            })
        .add([[Array, List.T(String)]],
            /**
             * 将数组或列表中的路径片段按顺序拼接。
             * @param paths 按拼接顺序排列的路径片段。
             */
            function (paths: string[] | List<String>): string {
                const pathsArray = Array.isArray(paths) ? paths : paths.toArray();
                const parts: string[] = [];
                for (let i = 0; i < pathsArray.length; i++) {
                    const part = pathsArray[i];
                    if (typeof part !== "string") {
                        throw new Error(`paths[${i}] 必须是字符串。`);
                    }
                    parts.push(part);
                }
                let finalSize = 0;
                let firstComponent = 0;
                for (let i = 0; i < parts.length; i++) {
                    if (!parts[i].length) {
                        continue;
                    }
                    Path.checkInvalidPathCharsHelper(parts[i]);
                    if (Path.isPathRootedHelper(parts[i])) {
                        firstComponent = i;
                        finalSize = parts[i].length;
                    }
                    else {
                        finalSize += parts[i].length;
                    }
                    const ch = parts[i][parts[i].length - 1];
                    if (ch !== Path.directorySeparatorChar && ch !== Path.altDirectorySeparatorChar && ch != Path.volumeSeparatorChar) {
                        finalSize++;
                    }
                }
                const finalPath = new StringBuilder();
                for (let i = firstComponent; i < parts.length; i++) {
                    if (!parts[i].length) {
                        continue;
                    }
                    if (!finalPath.length) {
                        finalPath.append(parts[i]);
                    }
                    else {
                        const ch = finalPath.toString()[finalPath.length - 1];
                        if (ch !== Path.directorySeparatorChar && ch !== Path.altDirectorySeparatorChar && ch != Path.volumeSeparatorChar) {
                            finalPath.append(Path.directorySeparatorChar);
                        }
                        finalPath.append(parts[i]);
                    }
                }
                return finalPath.toString();
            }).compile();
    /**
     * 返回指定路径字符串的目录信息。
     * @param path 文件或目录的路径。
     * @returns 包含 path 目录信息的 String；或者为 null（如果 path 表示根目录、是空字符串 ("") 或是 null）。如果 path 没有包含目录信息，则返回空白 String。
     * @throws path 参数包含无效字符、为空、或仅包含空白。
     */
    public static getDirectoryName(path: string | null): string | null;
    /**
     * 按可空路径参数分派目录名提取。
     * @param params 唯一的路径或 null。
     * @returns 目录路径；根目录、空路径或 null 返回 null。
     */
    public static getDirectoryName(...params: any): any {
        return Path.pathGetDirectoryNameOverload.apply(null, params);
    }
    /**
     * 定位路径最后一个目录分隔符并截取父目录的重载分派器。
     */
    private static readonly pathGetDirectoryNameOverload = overload([[String, null]],
        /**
         * 定位路径最后一个目录分隔符并截取父目录。
         * @param path 要处理的文件或目录路径。
         */
        function (path: string | null): string | null {
            if (path !== null) {
                Path.checkInvalidPathCharsHelper(path);
                const root = Path.getRootLengthHelper(path);
                let i = path.length;
                if (i > root) {
                    i = path.length;
                    if (i === root)
                        return "";
                    while (i > root && path[--i] !== Path.directorySeparatorChar && path[i] !== Path.altDirectorySeparatorChar)
                        ;
                    const dir = path.substr(0, i);
                    return dir;
                }
            }
            return null;
        }).compile();
    /**
     * 返回指定的路径字符串的扩展名。
     * @param path 从其获取扩展名的路径字符串。
     * @returns 包含指定路径的扩展名（包括"."）的 String、null 或空白 String。如果 path 为 null，则 GetExtension 返回 null。如果 path 不具有扩展名信息，则 GetExtension 返回 Empty。
     * @throws path 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    public static getExtension(path: string | null): string | null;
    /**
     * 按可空路径参数分派扩展名提取。
     * @param params 唯一的路径或 null。
     * @returns 包含句点的扩展名；无扩展名返回空字符串，路径为 null 返回 null。
     */
    public static getExtension(...params: any): any {
        return Path.pathGetExtensionOverload.apply(null, params);
    }
    /**
     * 从末段文件名末尾向前查找有效扩展名的重载分派器。
     */
    private static readonly pathGetExtensionOverload = overload([[String, null]],
        /**
         * 从末段文件名末尾向前查找有效扩展名。
         * @param path 要处理的文件或目录路径。
         */
        function (path: string | null): string | null {
            if (path === null)
                return null;
            Path.checkInvalidPathCharsHelper(path);
            const length = path.length;
            for (let i = length; --i >= 0;) {
                const ch = path[i];
                if (ch === ".") {
                    if (i != length - 1) {
                        return path.substr(i, length - i);
                    }
                    else {
                        return "";
                    }
                }
                if (ch === Path.directorySeparatorChar || ch === Path.altDirectorySeparatorChar || ch === Path.volumeSeparatorChar) {
                    break;
                }
            }
            return "";
        }).compile();
    /**
     * 返回指定路径字符串的文件名和扩展名。
     * @param path 从其获取文件名和扩展名的路径字符串。
     * @returns 一个 String，由 path 中最后的目录字符后的字符组成。如果 path 的最后一个字符是目录或卷分隔符，则此方法返回空白 String。如果 path 为 null，则此方法返回 null。
     * @throws path 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    public static getFileName(path: string | null): string | null;
    /**
     * 按可空路径参数分派末段文件名提取。
     * @param params 唯一的路径或 null。
     * @returns 末段文件名；路径以分隔符结尾时返回空字符串，null 返回 null。
     */
    public static getFileName(...params: any): any {
        return Path.pathGetFileNameOverload.apply(null, params);
    }
    /**
     * 截取最后一个目录或卷分隔符之后的文件名的重载分派器。
     */
    private static readonly pathGetFileNameOverload = overload([[String, null]],
        /**
         * 截取最后一个目录或卷分隔符之后的文件名。
         * @param path 要处理的文件或目录路径。
         */
        function (path: string | null): string | null {
            if (path !== null) {
                Path.checkInvalidPathCharsHelper(path);
                const length = path.length;
                for (let i = length; --i >= 0;) {
                    const ch = path[i];
                    if (ch === Path.directorySeparatorChar || ch === Path.altDirectorySeparatorChar || ch === Path.volumeSeparatorChar) {
                        return path.substr(i + 1, length - i - 1);
                    }
                }
            }
            return path;
        }).compile();
    /**
     * 返回不具有扩展名的指定路径字符串的文件名。
     * @param path 文件的路径。
     * @returns 包含由 Path.getFileName(String) 返回的字符串的 String，但不包括最后的句点 (.) 和该句点后的所有字符。
     * @throws path 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    public static getFileNameWithoutExtension(path: string): string;
    /**
     * 按路径参数分派去除扩展名的文件名提取。
     * @param params 唯一的文件路径。
     * @returns 不含最后一个扩展名的文件名。
     */
    public static getFileNameWithoutExtension(...params: any): any {
        return Path.pathGetFileNameWithoutExtensionOverload.apply(null, params);
    }
    /**
     * 获取文件名并移除最后一个扩展名的重载分派器。
     */
    private static readonly pathGetFileNameWithoutExtensionOverload = overload([String],
        /**
         * 获取文件名并移除最后一个扩展名。
         * @param path 要处理的文件或目录路径。
         */
        function (path: string): string {
            const fileName = Path.getFileName(path);
            if (fileName) {
                const i = fileName.lastIndexOf(".");
                if (i === -1) {
                    return fileName;
                }
                else {
                    return fileName.substr(0, i);
                }
            }
            return "";
        }).compile();
    /**
     * 返回指定路径字符串的绝对路径。
     * @param path 要为其获取绝对路径信息的文件或目录。
     * @returns 包含 path 的完全限定位置的字符串，例如"C:\MyFile.txt"。
     * @throws path 是一个零长度字符串，仅包含空白或者包含 Path.getInvalidPathChars() 中已定义一个或多个无效字符。- 或 -系统未能检索绝对路径。
     */
    public static getFullPath(path: string | null): string;
    /**
     * 按路径参数分派绝对路径解析。
     * @param params 唯一的路径参数。
     * @returns 规范化后的绝对路径。
     */
    public static getFullPath(...params: any): string {
        return Path.pathGetFullPathOverload.apply(null, params);
    }
    /**
     * 校验路径并基于当前运行环境解析绝对路径的重载分派器。
     */
    private static readonly pathGetFullPathOverload = overload([[String, null]],
        /**
         * 校验路径并基于当前运行环境解析绝对路径。
         * @param path 要处理的文件或目录路径。
         */
        function (path: string | null): string {
            if (path === null || path.trim() === "") {
                throw new Error("路径不能为 null 或空。");
            }
            Path.checkInvalidPathCharsHelper(path);
            // 检查通配符
            if (Path.hasWildCardCharactersHelper(path)) {
                throw new Error("路径包含通配符字符。");
            }
            let normalizedPath = Path.normalizePathHelper(path);
            // 如果已经是绝对路径，直接返回规范化的路径
            if (Path.isPathRootedHelper(normalizedPath)) {
                return normalizedPath;
            }
            // 对于相对路径，在Node.js环境中使用process.cwd()
            // 在浏览器环境中使用当前URL的基路径
            try {
                const nodeProcess = (globalThis as typeof globalThis & { process?: { cwd?: () => string } }).process;
                if (nodeProcess?.cwd) {
                    // Node.js 环境
                    return Path.combine(nodeProcess.cwd(), normalizedPath);
                }
                else {
                    // Web环境 - 使用当前URL的基路径
                    const currentPath = globalThis?.location?.href || "file:///";
                    return FileHelper.resolveAbsolutePath(currentPath, normalizedPath);
                }
            }
            catch {
                // 如果无法解析，返回规范化的路径
                return normalizedPath;
            }
        }).compile();
    /**
     * 获取包含不允许在文件名中使用的字符的数组。
     * @returns 包含不允许在文件名中使用的字符的数组。
     */
    public static getInvalidFileNameChars(): readonly string[];
    /**
     * 按无参重载获取文件名非法字符集合。
     * @param params 应为空参数列表。
     * @returns 只读非法文件名字符数组。
     */
    public static getInvalidFileNameChars(...params: any): any {
        return Path.pathGetInvalidFileNameCharsOverload.apply(null, params);
    }
    /**
     * 返回文件名非法字符只读集合的无参重载分派器。
     */
    private static readonly pathGetInvalidFileNameCharsOverload = overload([],
        /** 返回文件名非法字符只读集合。 */
        function (): readonly string[] {
            return Path.#invalidFileNameChars;
        }).compile();
    /**
     * 获取包含不允许在路径名中使用的字符的数组。
     * @returns 包含不允许在路径名中使用的字符的数组。
     */
    public static getInvalidPathChars(): readonly string[];
    /**
     * 按无参重载获取路径非法字符集合。
     * @param params 应为空参数列表。
     * @returns 只读非法路径字符数组。
     */
    public static getInvalidPathChars(...params: any): any {
        return Path.pathGetInvalidPathCharsOverload.apply(null, params);
    }
    /**
     * 返回路径非法字符只读集合的无参重载分派器。
     */
    private static readonly pathGetInvalidPathCharsOverload = overload([],
        /** 返回路径非法字符只读集合。 */
        function (): readonly string[] {
            return Path.invalidPathChars;
        }).compile();
    /**
     * 获取指定路径的根目录信息。
     * @param path 从其获取根目录信息的路径。
     * @returns 一个包含 path 的根目录的字符串，例如"C:\"；如果 path 为 null，则为 null；如果 path 不包含根目录信息，则为空字符串。
     * @throws path 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。- 或空白 String 被传递到 path。
     */
    public static getPathRoot(path: string | null): string;
    /**
     * 按可空路径参数分派根目录提取。
     * @param params 唯一的路径或 null。
     * @returns 路径根目录前缀，包括驱动器或 UNC 根。
     */
    public static getPathRoot(...params: any): any {
        return Path.pathGetPathRootOverload.apply(null, params);
    }
    /**
     * 规范化路径并截取根前缀的重载分派器。
     */
    private static readonly pathGetPathRootOverload = overload([[String, null]],
        /**
         * 规范化路径并截取根前缀。
         * @param path 要处理的文件或目录路径。
         */
        function (path: string | null): string {
            if (path === null)
                return "";
            const normalizedPath = Path.normalizePathHelper(path);
            return normalizedPath.substr(0, Path.getRootLengthHelper(normalizedPath));
        }).compile();
    /**
     * 返回随机文件夹名或文件名。
     * @returns 随机文件夹名或文件名。
     */
    public static getRandomFileName(): string;
    /**
     * 按无参重载生成随机文件名。
     * @param params 应为空参数列表。
     * @returns 8.3 形式的随机文件名，不创建磁盘文件。
     */
    public static getRandomFileName(...params: any): any {
        return Path.pathGetRandomFileNameOverload.apply(null, params);
    }
    /**
     * 生成随机文件名（不创建实际文件）的无参重载分派器。
     */
    private static readonly pathGetRandomFileNameOverload = overload([],
        /** 生成随机文件名（不创建实际文件）。 */
        function (): string {
            let filename = "";
            for (let i = 12; i--;) {
                if (i === 3) {
                    filename += ".";
                    continue;
                }
                const index = Math.floor(Math.random() * (Path.#randomChars.length));
                filename += Path.#randomChars[index];
            }
            return filename;
        }).compile();
    /**
     * 在磁盘上创建具有唯一名称的零字节临时文件并返回该文件的完整路径。
     * @returns 临时文件的完整路径。
     */
    public static getTempFileName(): string;
    /**
     * 按无参重载生成临时文件名路径。
     * @param params 应为空参数列表。
     * @returns 临时目录与随机文件名组合后的路径。
     */
    public static getTempFileName(...params: any): any {
        return Path.pathGetTempFileNameOverload.apply(null, params);
    }
    /**
     * 组合临时目录与随机文件名的无参重载分派器。
     */
    private static readonly pathGetTempFileNameOverload = overload([],
        /** 组合临时目录与随机文件名。 */
        function (): string {
            const tempPath = Path.getTempPath();
            const tempFileName = Path.getRandomFileName();
            const fullPath = Path.combine(tempPath, tempFileName);
            // 在真实的文件系统环境中，这里应该创建文件并确保唯一性
            // 但在Web环境中我们只返回路径
            return fullPath;
        }).compile();
    /**
     * 返回当前系统的临时文件夹的路径。
     * @returns 包含临时目录的路径信息的 String。
     */
    public static getTempPath(): string;
    /**
     * 按无参重载获取当前系统临时目录。
     * @param params 应为空参数列表。
     * @returns 临时目录路径。
     */
    public static getTempPath(...params: any): any {
        return Path.pathGetTempPathOverload.apply(null, params);
    }
    /**
     * 读取环境临时目录或浏览器基准目录的无参重载分派器。
     */
    private static readonly pathGetTempPathOverload = overload([],
        /** 读取环境临时目录或浏览器基准目录。 */
        function (): string {
            // 在Windows环境下应该返回 %TEMP% 或 %TMP%
            // 在Web环境中我们使用一个合理的默认值
            if (typeof process !== 'undefined' && process.env) {
                return process.env.TEMP || process.env.TMP || "C:\\temp";
            }
            return FileHelper.resolveAbsolutePath(globalThis?.location?.href || "", "./temp");
        }).compile();
    /**
     * 确定路径是否包括文件扩展名。
     * @param path 用于搜索扩展名的路径。
     * @returns 如果路径中最后的目录分隔符（\\ 或 /）或卷分隔符 (:) 之后的字符包括句点 (.)，并且后面跟有一个或多个字符，则为 true；否则为 false。
     * @throws path 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    public static hasExtension(path: string | null): boolean;
    /**
     * 按可空路径参数分派扩展名存在性检查。
     * @param params 唯一的路径或 null。
     * @returns 末段文件名包含有效扩展名时为 true。
     */
    public static hasExtension(...params: any): any {
        return Path.pathHasExtensionOverload.apply(null, params);
    }
    /**
     * 校验非法字符并判断路径是否具有扩展名的重载分派器。
     */
    private static readonly pathHasExtensionOverload = overload([[String, null]],
        /**
         * 校验非法字符并判断路径是否具有扩展名。
         * @param path 要处理的文件或目录路径。
         */
        function (path: string | null): boolean {
            if (path === null) {
                Path.checkInvalidPathCharsHelper("");
                return false;
            }
            Path.checkInvalidPathCharsHelper(path);
            for (let i = path.length; --i >= 0;) {
                const ch = path[i];
                if (ch == ".") {
                    if (i != path.length - 1) {
                        return true;
                    }
                    else {
                        return false;
                    }
                }
                if (ch === Path.directorySeparatorChar || ch === Path.altDirectorySeparatorChar || ch === Path.volumeSeparatorChar) {
                    break;
                }
            }
            return false;
        }).compile();
    /**
     * 获取路径的最大允许长度。
     * @returns 路径的最大允许长度。
     */
    public static getMaxPathLength(): number;
    /**
     * 按无参重载获取最大路径长度。
     * @param params 应为空参数列表。
     * @returns 最大路径长度常量（260）。
     */
    public static getMaxPathLength(...params: any): any {
        return Path.pathGetMaxPathLengthOverload.apply(null, params);
    }
    /**
     * 返回最大路径长度常量的无参重载分派器。
     */
    private static readonly pathGetMaxPathLengthOverload = overload([],
        /** 返回最大路径长度常量。 */
        function (): number {
            return Path.#MAX_PATH;
        }).compile();
    /**
     * 获取目录路径的最大允许长度。
     * @returns 目录路径的最大允许长度。
     */
    public static getMaxDirectoryPathLength(): number;
    /**
     * 按无参重载获取最大目录路径长度。
     * @param params 应为空参数列表。
     * @returns 最大目录路径长度常量（248）。
     */
    public static getMaxDirectoryPathLength(...params: any): any {
        return Path.pathGetMaxDirectoryPathLengthOverload.apply(null, params);
    }
    /**
     * 返回最大目录路径长度常量的无参重载分派器。
     */
    private static readonly pathGetMaxDirectoryPathLengthOverload = overload([],
        /** 返回最大目录路径长度常量。 */
        function (): number {
            return Path.#MAX_DIRECTORY_PATH;
        }).compile();
    /**
     * 检查路径是否包含通配符字符（* 或 ?）。
     * @param path 要检查的路径。
     * @returns 如果路径包含通配符则返回 true，否则返回 false。
     * @throws path 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    public static hasWildCardCharacters(path: string | null): boolean;
    /**
     * 按可空路径参数分派通配符检查。
     * @param params 唯一的路径或 null。
     * @returns 路径包含 `*` 或 `?` 时为 true。
     */
    public static hasWildCardCharacters(...params: any): boolean {
        return Path.pathHasWildCardCharactersOverload.apply(null, params);
    }
    /**
     * 校验非法字符并检查通配符的重载分派器。
     */
    private static readonly pathHasWildCardCharactersOverload = overload([[String, null]],
        /**
         * 校验非法字符并检查通配符。
         * @param path 要处理的文件或目录路径。
         */
        function (path: string | null): boolean {
            if (path === null) {
                return false;
            }
            Path.checkInvalidPathCharsHelper(path);
            return Path.hasWildCardCharactersHelper(path);
        }).compile();
    /**
     * 获取一个值，该值指示指定的路径字符串是包含绝对路径信息还是包含相对路径信息。
     * @param path 要测试的路径。
     * @returns 如果 path 包含绝对路径，则为 true；否则为 false。
     * @throws path 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    public static isPathRooted(path: string | null): boolean;
    /**
     * 按可空路径参数分派绝对路径判断。
     * @param params 唯一的路径或 null。
     * @returns 路径包含根目录或驱动器前缀时为 true。
     */
    public static isPathRooted(...params: any): boolean {
        return Path.pathIsPathRootedOverload.apply(null, params);
    }
    /**
     * 校验非法字符并判断路径是否带根前缀的重载分派器。
     */
    private static readonly pathIsPathRootedOverload = overload([[String, null]],
        /**
         * 校验非法字符并判断路径是否带根前缀。
         * @param path 要处理的文件或目录路径。
         */
        function (path: string | null): boolean {
            if (path === null) {
                return false;
            }
            Path.checkInvalidPathCharsHelper(path);
            const length = path.length;
            if ((length >= 1 && (path[0] === Path.directorySeparatorChar || path[0] === Path.altDirectorySeparatorChar)) || (length >= 2 && path[1] === Path.volumeSeparatorChar)) {
                return true;
            }
            return false;
        }).compile();
    /**
     * 获取一个值，该值指示指定的路径字符串是否为UNC（通用命名约定）路径。
     * @param path 要测试的路径。
     * @returns 如果 path 是UNC路径，则为 true；否则为 false。
     * @throws path 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    public static isUncPath(path: string | null): boolean;
    /**
     * 按可空路径参数分派 UNC 路径判断。
     * @param params 唯一的路径或 null。
     * @returns 路径为普通或扩展 UNC 路径时为 true。
     */
    public static isUncPath(...params: any): boolean {
        return Path.pathIsUncPathOverload.apply(null, params);
    }
    /**
     * 校验非法字符并识别普通或扩展 UNC 路径的重载分派器。
     */
    private static readonly pathIsUncPathOverload = overload([[String, null]],
        /**
         * 校验非法字符并识别普通或扩展 UNC 路径。
         * @param path 要处理的文件或目录路径。
         */
        function (path: string | null): boolean {
            if (path === null) {
                return false;
            }
            Path.checkInvalidPathCharsHelper(path);
            return Path.isUncHelper(path) || Path.isExtendedUncHelper(path);
        }).compile();
    /**
     * 获取一个值，该值指示指定的路径字符串是否为设备路径。
     * @param path 要测试的路径。
     * @returns 如果 path 是设备路径，则为 true；否则为 false。
     * @throws path 包含 Path.getInvalidPathChars() 中已定义的一个或多个无效字符。
     */
    public static isDevicePath(path: string | null): boolean;
    /**
     * 按可空路径参数分派设备路径判断。
     * @param params 唯一的路径或 null。
     * @returns 路径以设备命名空间前缀开头时为 true。
     */
    public static isDevicePath(...params: any): boolean {
        return Path.pathIsDevicePathOverload.apply(null, params);
    }
    /**
     * 校验非法字符并判断路径是否为设备路径的重载分派器。
     */
    private static readonly pathIsDevicePathOverload = overload([[String, null]],
        /**
         * 校验非法字符并判断路径是否为设备路径。
         * @param path 要处理的文件或目录路径。
         */
        function (path: string | null): boolean {
            if (path === null) {
                return false;
            }
            Path.checkInvalidPathCharsHelper(path);
            return Path.isDevicePathHelper(path);
        }).compile();
}
hideStaticOverloads(Path);
