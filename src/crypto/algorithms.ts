import Aes from "./aes.js";
import DES from "./des.js";
import RC2 from "./rc2.js";
import SymmetricAlgorithm from "./symmetric-algorithm.js";
import TripleDES from "./triple-des.js";
/**
 * 按名称创建内置对称加密算法实例，匹配时忽略大小写、连字符、下划线和空白。
 * 支持 AES（含 Rijndael 别名）、DES、TripleDES（3DES）与 RC2。
 * @param name 对称算法名称。
 * @returns 对应算法的新实例。
 */
export function createSymmetricAlgorithm(name: string): SymmetricAlgorithm {
    if (typeof name !== "string") {
        throw new TypeError("“algorithm”必须是算法名称字符串。");
    }
    const key = name.toLowerCase().replace(/[-_\s]/g, "");
    if (key === "aes" || key === "rijndael")
        return new Aes();
    if (key === "des")
        return new DES();
    if (key === "tripledes" || key === "3des")
        return new TripleDES();
    if (key === "rc2")
        return new RC2();
    throw new RangeError(`不支持的加密算法：“${name}”。支持 AES、DES、TripleDES、RC2。`);
}
export { Aes, DES, RC2, TripleDES, SymmetricAlgorithm };
