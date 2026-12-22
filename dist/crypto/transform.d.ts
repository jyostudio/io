/**
 * 加密转换器接口，对应 C# 的 ICryptoTransform。
 */
export interface CryptoTransform {
    /**
     * 转换一个输入数据块（或流片段）。
     * @param input 待转换的输入字节。
     * @returns 转换后的字节；异步转换器可返回 Promise。
     */
    transformBlock(input: Uint8Array): Uint8Array | Promise<Uint8Array>;
    /**
     * 结束转换，处理最后的输入、填充或认证信息。
     * @param input 转换结束时补充的尾随字节。
     * @returns 最终转换结果；未实现的转换器可省略此方法。
     */
    transformFinalBlock?(input: Uint8Array): Uint8Array | Promise<Uint8Array>;
    /**
     * 读取认证加密算法（如 AES-GCM）在完成加密后生成的消息认证标签。
     * @returns 认证标签；当前转换器不支持时返回 null。
     */
    getAuthTag?(): Uint8Array | null;
}
//# sourceMappingURL=transform.d.ts.map