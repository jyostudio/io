/**
 * 断言传入值确实是字节数组，不是时抛出类型错误。
 * @param value 待校验的任意值。
 * @param name 用于错误信息的参数名称。
 * @returns 不返回值；检查通过后，`value` 的类型收窄为 `Uint8Array`。
 * @throws {TypeError} 值不是 `Uint8Array` 时抛出。
 */
export function assertByteArray(value: unknown, name: string): asserts value is Uint8Array {
    if (!(value instanceof Uint8Array)) {
        throw new TypeError(`“${name}”必须是 Uint8Array。`);
    }
}
/**
 * 哈希算法抽象基类（对应 .NET HashAlgorithm 的常用子集）。
 *
 * 约定：
 * - `append` / `update` 可多次增量输入数据，返回当前实例以支持链式调用。
 * - `digest` 完成当前摘要并自动重置内部状态（与 Node.js Hash.digest 类似）。
 * - `computeHash` 会先重置状态，再对传入数据计算摘要；`digest` 完成后实例仍处于重置状态。
 * - 本类同时实现 `CryptoTransform` 接口，可直接传给 `CryptoStream`：
 *   - `transformBlock` 更新哈希状态并返回输入数据的独立副本，因此写模式下原始数据会照常写入底层流。
 *   - `transformFinalBlock` 先把输入并入状态，再返回当前摘要；`CryptoStream.flushFinalBlock()`
 *     以空数组调用时仍会返回并写出摘要（这样写流的结果为“原始数据 || 摘要”）。
 * - 与 .NET `HashAlgorithm.TransformFinalBlock` 的零长度快速路径不同，这里即使输入为空也会完成
 *   摘要，以保证上述 CryptoStream 写模式可用。每次 `transformFinalBlock` 返回后实例已经重置，
 *   可以立即用于下一条消息；重复调用 `transformFinalBlock` 会依次计算各自独立的消息摘要
 *   （连续传入空数组等价于重复计算空消息摘要，结果不变）。
 */
export abstract class HashAlgorithm {
    /**
     * 输入块大小（字节）。
     * @returns 算法每次处理的完整分组所占字节数。
     */
    public abstract get blockSize(): number;
    /**
     * 摘要长度（位）。
     * @returns 一次摘要输出的总位数。
     */
    public abstract get hashSize(): number;
    /**
     * 增量追加待哈希数据。
     * @param data 要加入当前消息的字节。
     * @returns 当前算法实例，以便链式调用。
     */
    public abstract append(data: Uint8Array): this;
    /**
     * `append` 的别名。
     * @param data 要加入当前消息的字节。
     * @returns 当前算法实例，以便链式调用。
     */
    public update(data: Uint8Array): this {
        return this.append(data);
    }
    /**
     * 完成当前哈希并返回摘要，同时重置内部状态。
     * @returns 从上次重置以来所有输入字节的摘要。
     */
    public abstract digest(): Uint8Array;
    /**
     * 重置内部状态。
     */
    public abstract reset(): void;
    /**
     * 计算给定数据的哈希值（不修改调用后实例的状态）。
     * @param data 要独立计算摘要的完整消息。
     * @returns 计算得到的摘要字节。
     */
    public computeHash(data: Uint8Array): Uint8Array {
        assertByteArray(data, "data");
        this.reset();
        this.append(data);
        return this.digest();
    }
    /**
     * 处理一个数据块：将其追加到当前哈希状态，并返回输入数据的副本。
     * 返回副本而不是输入本身，避免调用方后续修改影响流式输出或已计入的状态。
     * @param input 要加入哈希并原样透传的数据块。
     * @returns 输入数据的独立副本。
     */
    public transformBlock(input: Uint8Array): Uint8Array {
        assertByteArray(input, "input");
        this.append(input);
        return input.slice();
    }
    /**
     * 处理最后一段数据并返回摘要。
     * 追加输入后调用 `digest()`；各具体算法的 `digest()` 会在返回前自动重置状态，
     * 因此本方法可重复调用（每次独立计算，不会把上一次消息的字节带入下一次）。
     * @param input 最终追加到消息尾部并参与摘要的字节。
     * @returns 包含此前增量输入与本次尾部的完整消息摘要。
     */
    public transformFinalBlock(input: Uint8Array): Uint8Array {
        assertByteArray(input, "input");
        this.append(input);
        return this.digest();
    }
}
