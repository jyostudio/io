/**
 * 使用系统密码学安全随机源生成指定长度的随机字节数组。
 * 仅接受 `crypto.getRandomValues` 提供的系统熵源，不使用时间戳、伪随机数或全零缓冲区作为回退；
 * 分块调用以满足单次最多填充 65536 字节的平台限制。并发调用彼此无共享状态，结果互不影响。
 * @param length 要生成的字节数，必须是非负安全整数。
 * @returns 填满安全随机字节的新 `Uint8Array`；长度为 0 时返回空数组。
 * @throws {RangeError} `length` 不是非负安全整数时抛出。
 * @throws {Error} 运行环境缺少 `crypto.getRandomValues` 时抛出。
 */
export function secureBytes(length: number): Uint8Array {
    if (!Number.isSafeInteger(length) || length < 0)
        throw new RangeError("随机字节长度无效。");
    const bytes = new Uint8Array(length);
    if (!length)
        return bytes;
    const provider = globalThis.crypto;
    if (typeof provider?.getRandomValues !== "function")
        throw new Error("缺少安全随机源 crypto.getRandomValues。");
    for (let i = 0; i < length; i += 65536)
        provider.getRandomValues(bytes.subarray(i, i + 65536));
    return bytes;
}
