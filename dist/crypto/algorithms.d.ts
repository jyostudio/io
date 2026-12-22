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
export declare function createSymmetricAlgorithm(name: string): SymmetricAlgorithm;
export { Aes, DES, RC2, TripleDES, SymmetricAlgorithm };
//# sourceMappingURL=algorithms.d.ts.map