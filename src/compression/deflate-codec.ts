/** 原生 DEFLATE（RFC 1951）与 GZip（RFC 1952）编解码实现，不依赖任何第三方库。 */
import CompressionLevel, { normalizeCompressionLevel, type CompressionLevelInput } from "./compression-level.js";
const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
/** CRC32 查表。 */
const CRC_TABLE = (
    /**
     * 预计算每个字节的 CRC 状态更新值。
     * @returns 按字节值索引的 256 项更新表。
     */
    () => {
        const table = new Uint32Array(256);
        for (let i = 0; i < 256; i++) {
            let c = i;
            for (let k = 0; k < 8; k++) {
                c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
            }
            table[i] = c >>> 0;
        }
        return table;
    }
)();
/**
 * 计算完整字节数组的 IEEE 802.3 CRC32 校验值。
 * @param data 待处理或写入的原始字节数据。
 * @returns 数据的无符号 32 位循环冗余校验值。
 */
export function crc32(data: Uint8Array): number {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < data.length; i++) {
        crc = CRC_TABLE[(crc ^ data[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
}
/**
 * 增量更新 CRC32。
 * @param crc 上一次 update 的结果（初始值为 0）。
 * @param data 包含待校验字节区间的数组。
 * @param offset 起始偏移量。
 * @param count 本次计入校验值的字节数。
 * @returns 计入指定字节区间后的 CRC32，可继续用于下一次更新。
 */
export function crc32Update(crc: number, data: Uint8Array, offset: number = 0, count: number = data.length - offset): number {
    let c = (crc ^ 0xFFFFFFFF) >>> 0;
    const end = offset + count;
    for (let i = offset; i < end; i++) {
        c = CRC_TABLE[(c ^ data[i]) & 0xFF] ^ (c >>> 8);
    }
    return (c ^ 0xFFFFFFFF) >>> 0;
}
/**
 * 使用单字节继续更新已有 CRC32，返回新的校验值（初始值为 0）。
 * @param crc 上一次计算的 CRC32 值（初始值为 0）或待校验的 CRC32。
 * @param byte 待处理或写入的单字节值（0 到 255）。
 * @returns 计入该字节后的 CRC32。
 */
export function crc32UpdateByte(crc: number, byte: number): number {
    const c = (crc ^ 0xFFFFFFFF) >>> 0;
    const next = CRC_TABLE[(c ^ (byte & 0xFF)) & 0xFF] ^ (c >>> 8);
    return (next ^ 0xFFFFFFFF) >>> 0;
}
const ADLER_MOD = 65521;
const ADLER_NMAX = 5552;
/**
 * 计算或增量更新 Adler32 校验和。
 * @param data 本次参与 Adler32 校验的字节。
 * @param initial 初始 Adler32 值（初始为 1）。
 * @returns 计入本段数据后的无符号 32 位校验值。
 */
export function adler32(data: Uint8Array, initial: number = 1): number {
    let a = initial & 0xFFFF;
    let b = (initial >>> 16) & 0xFFFF;
    let index = 0;
    const length = data.length;
    while (index < length) {
        const end = Math.min(index + ADLER_NMAX, length);
        while (index < end) {
            a += data[index++];
            b += a;
        }
        a %= ADLER_MOD;
        b %= ADLER_MOD;
    }
    return ((b << 16) | a) >>> 0;
}
/** 原始 DEFLATE 的按位读取器：从输入字节中按低位优先读取任意位数。 */
class BitReader {
    /** 原始字节数据或扩展字段负载。 */
    #data: Uint8Array;
    /** 数据缓冲区中下一个待读取的字节偏移。 */
    #pos = 0;
    /** 按低位在前保存待读比特的位缓冲。 */
    #bitBuf = 0;
    /** 位缓冲中尚未消费的比特数。 */
    #bitCnt = 0;
    /**
     * 创建位读取器并绑定待解码的压缩输入。
     * @param data 待处理或写入的原始字节数据。
     */
    constructor(data: Uint8Array) {
        this.#data = data;
    }
    /**
     * 返回已消费底层输入字节中的下一个字节偏移（忽略当前字节内剩余位）。
     * @returns 下一个尚未载入位缓冲的字节偏移。
     */
    get position(): number {
        return this.#pos;
    }
    /**
     * 从输入中按低位优先读取 count 位；数据不足时抛出截断错误。
     * @param count 要从输入中按低位优先读取的位数。
     * @returns 以首个读入位为最低位的无符号值。
     */
    readBits(count: number): number {
        let value = 0;
        let shift = 0;
        while (count > 0) {
            if (this.#bitCnt === 0) {
                if (this.#pos >= this.#data.length) {
                    throw new Error("压缩数据不完整。");
                }
                this.#bitBuf = this.#data[this.#pos++];
                this.#bitCnt = 8;
            }
            const take = Math.min(count, this.#bitCnt, 16 - shift);
            const mask = (1 << take) - 1;
            value |= (this.#bitBuf & mask) << shift;
            this.#bitBuf >>>= take;
            this.#bitCnt -= take;
            shift += take;
            count -= take;
        }
        return value;
    }
    /**
     * 读取一个输入位并返回 0 或 1。
     * @returns 读出的位值，零或一。
     */
    readBit(): number {
        return this.readBits(1);
    }
    /** 丢弃当前字节内尚未消费的剩余位，使下一次读取从下一字节开始。 */
    alignToByte(): void {
        this.#bitBuf = 0;
        this.#bitCnt = 0;
    }
    /**
     * 对齐到字节边界后读取一个完整字节。
     * @returns 对齐后的下一个无符号字节。
     */
    readByte(): number {
        this.alignToByte();
        if (this.#pos >= this.#data.length) {
            throw new Error("压缩数据不完整。");
        }
        return this.#data[this.#pos++];
    }
    /**
     * 对齐到字节边界后读取 count 个连续字节的视图。
     * @param count 要读取、写入或处理的最大字节数。
     * @returns 覆盖指定输入区间的字节视图。
     */
    readBytes(count: number): Uint8Array {
        this.alignToByte();
        if (this.#pos + count > this.#data.length) {
            throw new Error("压缩数据不完整。");
        }
        const out = this.#data.subarray(this.#pos, this.#pos + count);
        this.#pos += count;
        return out;
    }
}
/** DEFLATE 解码用规范 Huffman 树，按码长与规范码反查符号。 */
class HuffmanTree {
    /** 按码长索引的“规范码 -> 符号”反查表。 */
    #maps: Array<Map<number, number>> = [];
    /** 该前缀码允许的最长码长，即解码表位宽。 */
    #maxBits: number;
    /**
     * 根据各符号码长构建解码用规范 Huffman 树。
     * @param lengths 各符号的码长数组（0 表示该符号未使用）。
     */
    constructor(lengths: number[]) {
        let maxBits = 0;
        for (const len of lengths)
            if (len > maxBits)
                maxBits = len;
        this.#maxBits = maxBits;
        if (maxBits === 0)
            return;
        const counts = new Array<number>(maxBits + 1).fill(0);
        for (const len of lengths)
            if (len > 0)
                counts[len]++;
        const nextCode = new Array<number>(maxBits + 1).fill(0);
        let code = 0;
        for (let bits = 1; bits <= maxBits; bits++) {
            code = (code + counts[bits - 1]) << 1;
            nextCode[bits] = code;
        }
        // counts[0] 表示未使用符号的数量，不应参与 nextCode 递推；这里修正首项计算：
        // 规范码递推：code = (code + count[bits-1]) << 1，其中 count[0] 不参与。
        // 重新计算以确保与 RFC 1951 一致。
        code = 0;
        let prevCount = 0;
        for (let bits = 1; bits <= maxBits; bits++) {
            code = (code + prevCount) << 1;
            nextCode[bits] = code;
            prevCount = counts[bits];
        }
        for (let bits = 1; bits <= maxBits; bits++) {
            this.#maps[bits] = new Map<number, number>();
        }
        for (let symbol = 0; symbol < lengths.length; symbol++) {
            const len = lengths[symbol];
            if (len === 0)
                continue;
            this.#maps[len].set(nextCode[len]++, symbol);
        }
    }
    /**
     * 从位读取器逐位累积码字并解码出一个 Huffman 符号。
     * @param reader Brotli 位读取器。
     * @returns 与当前码字匹配的符号编号。
     */
    decode(reader: BitReader): number {
        let code = 0;
        for (let len = 1; len <= this.#maxBits; len++) {
            code = (code << 1) | reader.readBit();
            const map = this.#maps[len];
            const symbol = map?.get(code);
            if (symbol !== undefined)
                return symbol;
        }
        throw new Error("无效的 Huffman 编码。");
    }
}
/**
 * 构建 RFC 1951 规定的字面量/长度与距离固定 Huffman 树。
 * @returns 依次为固定字面量／长度树和距离树的二元组。
 */
function buildFixedTrees(): [
    HuffmanTree,
    HuffmanTree
] {
    const litLengths = new Array<number>(288);
    for (let i = 0; i <= 143; i++)
        litLengths[i] = 8;
    for (let i = 144; i <= 255; i++)
        litLengths[i] = 9;
    for (let i = 256; i <= 279; i++)
        litLengths[i] = 7;
    for (let i = 280; i <= 287; i++)
        litLengths[i] = 8;
    const distLengths = new Array<number>(32).fill(5);
    return [new HuffmanTree(litLengths), new HuffmanTree(distLengths)];
}
/**
 * 从位流读取动态 Huffman 树描述，重建字面量/长度树和距离树。
 * @param reader Brotli 位读取器。
 * @returns 依次为当前块的字面量／长度树和距离树的二元组。
 */
function decodeDynamicTrees(reader: BitReader): [
    HuffmanTree,
    HuffmanTree
] {
    const hlit = reader.readBits(5) + 257;
    const hdist = reader.readBits(5) + 1;
    const hclen = reader.readBits(4) + 4;
    const codeLengths = new Array<number>(19).fill(0);
    for (let i = 0; i < hclen; i++) {
        codeLengths[CODE_LENGTH_ORDER[i]] = reader.readBits(3);
    }
    const codeTree = new HuffmanTree(codeLengths);
    const lengths: number[] = [];
    while (lengths.length < hlit + hdist) {
        const symbol = codeTree.decode(reader);
        if (symbol < 16) {
            lengths.push(symbol);
        }
        else if (symbol === 16) {
            if (lengths.length === 0)
                throw new Error("无效的代码长度重复。");
            const repeat = reader.readBits(2) + 3;
            const prev = lengths[lengths.length - 1];
            for (let i = 0; i < repeat; i++)
                lengths.push(prev);
        }
        else if (symbol === 17) {
            const repeat = reader.readBits(3) + 3;
            for (let i = 0; i < repeat; i++)
                lengths.push(0);
        }
        else if (symbol === 18) {
            const repeat = reader.readBits(7) + 11;
            for (let i = 0; i < repeat; i++)
                lengths.push(0);
        }
        else {
            throw new Error("无效的代码长度符号。");
        }
    }
    const litLengths = lengths.slice(0, hlit);
    const distLengths = lengths.slice(hlit, hlit + hdist);
    return [new HuffmanTree(litLengths), new HuffmanTree(distLengths)];
}
/**
 * 一次性解压不含封装的原始 DEFLATE 数据，支持存储块、固定树块和动态树块。
 * @param input 待处理或编码的输入字节数据。
 * @returns 所有数据块解压后的连续字节。
 */
export function inflateRaw(input: Uint8Array): Uint8Array {
    const reader = new BitReader(input);
    let output = new Uint8Array(Math.max(256, input.length * 2));
    let outLen = 0;
    /**
     * 确保输出缓冲区还能再容纳 extra 字节，不足时容量翻倍。
     * @param extra 需要额外预留的字节容量，或扩展字段字节。
     */
    const ensure = (extra: number): void => {
        if (outLen + extra <= output.length)
            return;
        let capacity = output.length;
        while (capacity < outLen + extra)
            capacity *= 2;
        const next = new Uint8Array(capacity);
        next.set(output.subarray(0, outLen));
        output = next;
    };
    const [fixedLit, fixedDist] = buildFixedTrees();
    let final = 0;
    while (!final) {
        final = reader.readBits(1);
        const type = reader.readBits(2);
        if (type === 0) {
            reader.alignToByte();
            const len = reader.readByte() | (reader.readByte() << 8);
            const nlen = reader.readByte() | (reader.readByte() << 8);
            if ((len ^ 0xFFFF) !== nlen) {
                throw new Error("无效的存储块长度。");
            }
            const bytes = reader.readBytes(len);
            ensure(len);
            output.set(bytes, outLen);
            outLen += len;
        }
        else if (type === 1 || type === 2) {
            let litTree: HuffmanTree;
            let distTree: HuffmanTree;
            if (type === 1) {
                litTree = fixedLit;
                distTree = fixedDist;
            }
            else {
                [litTree, distTree] = decodeDynamicTrees(reader);
            }
            while (true) {
                const symbol = litTree.decode(reader);
                if (symbol < 256) {
                    ensure(1);
                    output[outLen++] = symbol;
                }
                else if (symbol === 256) {
                    break;
                }
                else if (symbol <= 285) {
                    const index = symbol - 257;
                    const length = LENGTH_BASE[index] + (LENGTH_EXTRA[index] ? reader.readBits(LENGTH_EXTRA[index]) : 0);
                    const distSymbol = distTree.decode(reader);
                    if (distSymbol >= 30)
                        throw new Error("无效的距离代码。");
                    const distance = DIST_BASE[distSymbol] + (DIST_EXTRA[distSymbol] ? reader.readBits(DIST_EXTRA[distSymbol]) : 0);
                    if (distance > outLen)
                        throw new Error("无效的反向引用距离。");
                    ensure(length);
                    for (let i = 0; i < length; i++) {
                        output[outLen] = output[outLen - distance];
                        outLen++;
                    }
                }
                else {
                    throw new Error("无效的字面量/长度代码。");
                }
            }
        }
        else {
            throw new Error("无效的 DEFLATE 块类型。");
        }
    }
    return output.slice(0, outLen);
}
/** 原始 DEFLATE 的按位写入器，按低位优先把位聚合成字节。 */
class BitWriter {
    /** 内部字节缓冲区，按需扩容。 */
    #buffer = new Uint8Array(1024);
    /** 当前数据或缓冲区的字节长度。 */
    #length = 0;
    /** 按低位在前保存待读比特的位缓冲。 */
    #bitBuf = 0;
    /** 位缓冲中尚未消费的比特数。 */
    #bitCnt = 0;
    /**
     * 确保内部字节缓冲还能再容纳 extra 字节，不足时容量翻倍。
     * @param extra 需要额外预留的字节容量，或扩展字段字节。
     */
    #ensure(extra: number): void {
        if (this.#length + extra <= this.#buffer.length)
            return;
        let capacity = this.#buffer.length;
        while (capacity < this.#length + extra)
            capacity *= 2;
        const next = new Uint8Array(capacity);
        next.set(this.#buffer.subarray(0, this.#length));
        this.#buffer = next;
    }
    /**
     * 把 value 的低 count 位写入位缓冲，并输出所有凑满的字节。
     * @param value 待写入的低位比特值。
     * @param count 要写入的比特位数。
     */
    writeBits(value: number, count: number): void {
        if (count <= 0)
            return;
        this.#bitBuf |= (value & ((1 << count) - 1)) << this.#bitCnt;
        this.#bitCnt += count;
        while (this.#bitCnt >= 8) {
            this.#ensure(1);
            this.#buffer[this.#length++] = this.#bitBuf & 0xFF;
            this.#bitBuf >>>= 8;
            this.#bitCnt -= 8;
        }
    }
    /**
     * 按 DEFLATE 规范把 Huffman 码字按位反转后写入位流。
     * @param code 待写入的 Huffman 规范码字（尚未按位反转）。
     * @param length 码字的比特位数。
     */
    writeCode(code: number, length: number): void {
        let reversed = 0;
        for (let i = 0; i < length; i++) {
            reversed = (reversed << 1) | ((code >>> i) & 1);
        }
        this.writeBits(reversed, length);
    }
    /** 把未满一字节的剩余位以零补齐并写出，使后续写入从字节边界开始。 */
    alignToByte(): void {
        if (this.#bitCnt > 0) {
            this.#ensure(1);
            this.#buffer[this.#length++] = this.#bitBuf & 0xFF;
            this.#bitBuf = 0;
            this.#bitCnt = 0;
        }
    }
    /**
     * 对齐到字节边界后写入一个字节。
     * @param value 待写入的字节值（仅使用低 8 位）。
     */
    writeByte(value: number): void {
        this.alignToByte();
        this.#ensure(1);
        this.#buffer[this.#length++] = value & 0xFF;
    }
    /**
     * 对齐到字节边界后写入一整段字节。
     * @param bytes 待解析、转换或写入的字节序列。
     */
    writeBytes(bytes: Uint8Array): void {
        this.alignToByte();
        this.#ensure(bytes.length);
        this.#buffer.set(bytes, this.#length);
        this.#length += bytes.length;
    }
    /**
     * 取出当前已经完成的字节并清空内部字节缓冲，保留未完成的位状态。
     * @param align 是否在取出前按字节对齐（补齐最后一个字节）。
     * @returns 已组成完整字节的输出，不含尚未对齐的末尾位。
     */
    takeBytes(align: boolean): Uint8Array {
        if (align)
            this.alignToByte();
        if (this.#length === 0)
            return new Uint8Array(0);
        const out = this.#buffer.slice(0, this.#length);
        this.#length = 0;
        return out;
    }
    /**
     * 当前是否有尚未组成完整字节的位。
     * @returns 尚有未输出的零散位时为真。
     */
    get hasPendingBits(): boolean {
        return this.#bitCnt > 0;
    }
    /** 写入一个空的非最终存储块使位流回到字节边界（用于 sync flush）。 */
    syncFlush(): void {
        this.writeBits(0, 1); // BFINAL = 0（不是最后一个块）
        this.writeBits(0, 2); // BTYPE = 00（存储块）
        this.alignToByte();
        this.writeByte(0x00);
        this.writeByte(0x00);
        this.writeByte(0xFF);
        this.writeByte(0xFF);
    }
    /**
     * 按字节对齐并返回当前全部已编码字节。
     * @returns 包含末尾补齐位的完整编码结果。
     */
    finish(): Uint8Array {
        this.alignToByte();
        return this.#buffer.slice(0, this.#length);
    }
}
/**
 * 按 RFC 1951 固定字面量/长度树写出一个符号对应的码字。
 * @param writer 目标位写入器。
 * @param symbol 目标字母表中的符号编号。
 */
function writeFixedLiteralLength(writer: BitWriter, symbol: number): void {
    if (symbol <= 143) {
        writer.writeCode(0x30 + symbol, 8);
    }
    else if (symbol <= 255) {
        writer.writeCode(0x190 + (symbol - 144), 9);
    }
    else if (symbol <= 279) {
        writer.writeCode(symbol - 256, 7);
    }
    else {
        writer.writeCode(0xC0 + (symbol - 280), 8);
    }
}
/**
 * 把匹配长度映射为长度符号、额外位偏移值和额外位数。
 * @param length 待处理数据的长度（字节数，或对应位移操作所需的位数）。
 * @returns 依次为长度符号、额外位的值和额外位数。
 */
function lengthCode(length: number): [
    number,
    number,
    number
] {
    for (let i = LENGTH_BASE.length - 1; i >= 0; i--) {
        if (length >= LENGTH_BASE[i]) {
            return [257 + i, length - LENGTH_BASE[i], LENGTH_EXTRA[i]];
        }
    }
    return [257, 0, 0];
}
/**
 * 把回溯距离映射为距离符号、额外位偏移值和额外位数。
 * @param distance 回溯复制距离（字节），或静态字典引用对应的合成距离。
 * @returns 依次为距离符号、额外位的值和额外位数。
 */
function distanceCode(distance: number): [
    number,
    number,
    number
] {
    for (let i = DIST_BASE.length - 1; i >= 0; i--) {
        if (distance >= DIST_BASE[i]) {
            return [i, distance - DIST_BASE[i], DIST_EXTRA[i]];
        }
    }
    return [0, 0, 0];
}
const FAST_CHAIN_LIMIT = 8;
const OPTIMAL_CHAIN_LIMIT = 64;
const SMALLEST_CHAIN_LIMIT = 1024;
/** 固定 Huffman 块的匹配搜索策略：哈希链深度、成本优化与惰性匹配开关。 */
interface FixedBlockStrategy {
    /** 哈希链匹配时最多回溯的候选数量。 */
    chainLimit: number;
    /** 是否按实际编码位数成本优化匹配选择。 */
    optimize: boolean;
    /** 是否启用惰性匹配以比较下一位置。 */
    lazy: boolean;
}
const FASTEST_STRATEGY: FixedBlockStrategy = {
    /** 哈希链匹配时最多回溯的候选数量。 */
    chainLimit: FAST_CHAIN_LIMIT,
    /** 是否按实际编码位数成本优化匹配选择。 */
    optimize: false,
    /** 是否启用惰性匹配以比较下一位置。 */
    lazy: false
};
const OPTIMAL_STRATEGY: FixedBlockStrategy = {
    /** 哈希链匹配时最多回溯的候选数量。 */
    chainLimit: OPTIMAL_CHAIN_LIMIT,
    /** 是否按实际编码位数成本优化匹配选择。 */
    optimize: true,
    /** 是否启用惰性匹配以比较下一位置。 */
    lazy: true
};
const SMALLEST_STRATEGY: FixedBlockStrategy = {
    /** 哈希链匹配时最多回溯的候选数量。 */
    chainLimit: SMALLEST_CHAIN_LIMIT,
    /** 是否按实际编码位数成本优化匹配选择。 */
    optimize: true,
    /** 是否启用惰性匹配以比较下一位置。 */
    lazy: true
};
/**
 * 根据压缩级别选择匹配链深度、成本优化与惰性匹配策略。
 * @param level 压缩级别，可传枚举、名称或 0..3 数值。
 * @returns 固定码块使用的匹配搜索策略。
 */
function strategyFor(level: CompressionLevel): FixedBlockStrategy {
    if (level === CompressionLevel.fastest)
        return FASTEST_STRATEGY;
    if (level === CompressionLevel.smallestSize)
        return SMALLEST_STRATEGY;
    return OPTIMAL_STRATEGY;
}
/** 原始 DEFLATE 压缩选项。 */
export interface DeflateOptions {
    /** 压缩级别；缺省为 optimal。 */
    level?: CompressionLevelInput;
}
/**
 * 从压缩选项或快捷参数中解析 DEFLATE 压缩级别。
 * @param options 压缩级别快捷值，或包含 level 的 DeflateOptions 对象。
 * @returns 标准化的压缩级别；省略时为 optimal。
 */
function resolveDeflateLevel(options?: DeflateOptions | CompressionLevelInput): CompressionLevel {
    if (options === undefined)
        return CompressionLevel.optimal;
    if (typeof options === "object" && options !== null && !(options instanceof CompressionLevel)) {
        return normalizeCompressionLevel((options as DeflateOptions).level);
    }
    return normalizeCompressionLevel(options as CompressionLevelInput);
}
/**
 * 使用固定 Huffman 码将全部输入写成单个最终块。
 * @param data 待处理或写入的原始字节数据。
 * @param strategy 匹配搜索策略。
 * @returns 含最终块标志的固定码块字节。
 */
function deflateFixed(data: Uint8Array, strategy: FixedBlockStrategy = OPTIMAL_STRATEGY): Uint8Array {
    const writer = new BitWriter();
    writeFixedBlock(writer, data, true, strategy);
    return writer.finish();
}
/**
 * 向位流写入一个原始存储块（BTYPE=00），单个数据块不得超过 65535 字节。
 * @param writer 目标位写入器。
 * @param data 待处理或写入的原始字节数据。
 * @param final 当前块是否为最终块（BFINAL=1）。
 */
function writeStoredBlock(writer: BitWriter, data: Uint8Array, final: boolean): void {
    if (data.length > 0xFFFF)
        throw new RangeError("单个存储块不能超过 65535 字节。");
    const blockLength = data.length;
    const nlength = (~blockLength) & 0xFFFF;
    writer.writeBits(final ? 1 : 0, 1);
    writer.writeBits(0, 2);
    writer.alignToByte();
    writer.writeByte(blockLength & 0xFF);
    writer.writeByte((blockLength >>> 8) & 0xFF);
    writer.writeByte(nlength & 0xFF);
    writer.writeByte((nlength >>> 8) & 0xFF);
    if (blockLength > 0)
        writer.writeBytes(data);
}
/**
 * 把输入按最多 65535 字节切分为存储块并编码为原始 DEFLATE 数据。
 * @param data 待处理或写入的原始字节数据。
 * @returns 由一个或多个存储块组成的原始压缩数据。
 */
function deflateStored(data: Uint8Array): Uint8Array {
    const writer = new BitWriter();
    if (data.length === 0) {
        writeStoredBlock(writer, data, true);
        return writer.finish();
    }
    let offset = 0;
    while (offset < data.length) {
        const blockLength = Math.min(65535, data.length - offset);
        const final = offset + blockLength >= data.length;
        writeStoredBlock(writer, data.subarray(offset, offset + blockLength), final);
        offset += blockLength;
    }
    return writer.finish();
}
/**
 * 压缩为原始 DEFLATE 数据（不含 zlib/GZip 头部）。
 * `level` 可为 CompressionLevel/名称/数值，也可传入 `{ level }` 选项对象。
 * @param input 待处理或编码的输入字节数据。
 * @param options 压缩级别快捷值，或包含 level 的 DeflateOptions 对象；省略时采用 optimal。
 * @returns 不含封装头与尾部校验值的压缩数据。
 */
export function deflateRaw(input: Uint8Array, options?: DeflateOptions | CompressionLevelInput): Uint8Array {
    const level = resolveDeflateLevel(options);
    if (level === CompressionLevel.none)
        return deflateStored(input);
    const fixed = deflateFixed(input, strategyFor(level));
    if (fixed.length <= input.length + 5)
        return fixed;
    const stored = deflateStored(input);
    return stored.length < fixed.length ? stored : fixed;
}
/**
 * 向 buffer 的小端 16 位字段写入无符号整数。
 * @param buffer 接收读取结果或提供待写入数据的字节数组。
 * @param offset 字节数组或数据视图中的起始字节偏移。
 * @param value 要写入缓冲区的 16 位无符号整数值。
 */
function writeUint16LE(buffer: Uint8Array, offset: number, value: number): void {
    buffer[offset] = value & 0xFF;
    buffer[offset + 1] = (value >>> 8) & 0xFF;
}
/**
 * 向 buffer 的小端 32 位字段写入无符号整数。
 * @param buffer 接收读取结果或提供待写入数据的字节数组。
 * @param offset 字节数组或数据视图中的起始字节偏移。
 * @param value 要写入缓冲区的 32 位无符号整数值。
 */
function writeUint32LE(buffer: Uint8Array, offset: number, value: number): void {
    buffer[offset] = value & 0xFF;
    buffer[offset + 1] = (value >>> 8) & 0xFF;
    buffer[offset + 2] = (value >>> 16) & 0xFF;
    buffer[offset + 3] = (value >>> 24) & 0xFF;
}
/**
 * 向 buffer 的大端 32 位字段写入无符号整数。
 * @param buffer 接收读取结果或提供待写入数据的字节数组。
 * @param offset 字节数组或数据视图中的起始字节偏移。
 * @param value 要写入缓冲区的 32 位无符号整数值。
 */
function writeUint32BE(buffer: Uint8Array, offset: number, value: number): void {
    buffer[offset] = (value >>> 24) & 0xFF;
    buffer[offset + 1] = (value >>> 16) & 0xFF;
    buffer[offset + 2] = (value >>> 8) & 0xFF;
    buffer[offset + 3] = value & 0xFF;
}
/**
 * 从 buffer 读取小端 32 位无符号整数。
 * @param buffer 接收读取结果或提供待写入数据的字节数组。
 * @param offset 字节数组或数据视图中的起始字节偏移。
 * @returns 按小端字节序解读的无符号整数。
 */
function readUint32LE(buffer: Uint8Array, offset: number): number {
    return (buffer[offset] | (buffer[offset + 1] << 8) | (buffer[offset + 2] << 16) | (buffer[offset + 3] << 24)) >>> 0;
}
/**
 * 从 buffer 读取大端 32 位无符号整数。
 * @param buffer 接收读取结果或提供待写入数据的字节数组。
 * @param offset 字节数组或数据视图中的起始字节偏移。
 * @returns 按大端字节序解读的无符号整数。
 */
function readUint32BE(buffer: Uint8Array, offset: number): number {
    return ((buffer[offset] << 24) | (buffer[offset + 1] << 16) | (buffer[offset + 2] << 8) | buffer[offset + 3]) >>> 0;
}
/**
 * 按顺序拼接多个字节块；利用已知总长度一次性分配结果缓冲区。
 * @param chunks 按顺序待拼接或输出的字节块列表。
 * @param total 所有块拼接后的已知总字节数。
 * @returns 按输入次序排列的连续字节数组。
 */
function concatBytes(chunks: Uint8Array[], total: number): Uint8Array {
    if (chunks.length === 0 || total === 0)
        return new Uint8Array(0);
    if (chunks.length === 1)
        return chunks[0].slice();
    const result = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.length;
    }
    return result;
}
/**
 * 将一个固定 Huffman 块写入 BitWriter（供一次性与流式编码复用）。
 * @param writer 目标位写入器。
 * @param data 待处理或写入的原始字节数据。
 * @param final 当前块是否为最终块（BFINAL=1）。
 * @param strategy 匹配搜索策略。
 */
function writeFixedBlock(writer: BitWriter, data: Uint8Array, final: boolean, strategy: FixedBlockStrategy = OPTIMAL_STRATEGY): void {
    writer.writeBits(final ? 1 : 0, 1);
    writer.writeBits(1, 2);
    const length = data.length;
    if (length > 0) {
        if (length < 16) {
            for (let pos = 0; pos < length; pos++) {
                writeFixedLiteralLength(writer, data[pos]);
            }
        }
        else {
            const optimize = strategy.optimize;
            const lazy = strategy.lazy;
            const chainLimit = strategy.chainLimit;
            const hashHead = new Int32Array(65536).fill(-1);
            const prev = new Int32Array(length).fill(-1);
            /**
             * 计算从 pos 开始三字节的 16 位哈希键。
             * @param pos 当前处理的块内字节偏移或位串位置。
             * @returns 用于索引匹配链头的哈希桶编号。
             */
            const hash = (pos: number): number => ((data[pos] << 10) ^ (data[pos + 1] << 5) ^ data[pos + 2]) & 0xFFFF;
            /**
             * 把位置 pos 插入哈希链，供后续匹配搜索回溯。
             * @param pos 当前处理的块内字节偏移或位串位置。
             */
            const insert = (pos: number): void => {
                if (pos + 2 >= length)
                    return;
                const h = hash(pos);
                prev[pos] = hashHead[h];
                hashHead[h] = pos;
            };
            let literalPrefix: Int32Array | null = null;
            if (optimize) {
                literalPrefix = new Int32Array(length + 1);
                for (let i = 0; i < length; i++) {
                    literalPrefix[i + 1] = literalPrefix[i] + (data[i] <= 143 ? 8 : 9);
                }
            }
            /**
             * 在当前位置查找预估编码收益最大的历史回溯匹配。
             * @param start 起始字节偏移（含）。
             * @param includePrevious 是否把尚未插入哈希链的 start-1 作为距离 1 的候选。
             * @returns 最佳匹配的长度、距离及节省位数；无匹配时各项均为零。
             */
            const findBest = (start: number, includePrevious: boolean): {
                /** 当前最佳匹配的字节长度。 */
                length: number;  
                /** 当前最佳匹配相对于当前位置的字节距离。 */
                distance: number;  
                /** 当前最佳匹配相比字面量编码节省的位数。 */
                saving: number;
            } => {
                let bestLength = 0;
                let bestDistance = 0;
                let bestSaving = 0;
                if (start + 2 >= length)
                    return {
                        /** 当前最佳匹配的字节长度。 */
                        length: 0,
                        /** 当前最佳匹配相对于当前位置的字节距离。 */
                        distance: 0,
                        /** 当前最佳匹配相比字面量编码节省的位数。 */
                        saving: 0
                    };
                const maxLength = Math.min(258, length - start);
                /**
                 * 评估一个历史候选位置是否产生更优匹配，并记录最佳长度、距离与节省位数。
                 * @param candidate 哈希链上待检验的历史匹配位置。
                 * @returns 本次匹配达到允许的最大长度、可停止搜索时为真。
                 */
                const consider = (candidate: number): boolean => {
                    const distance = start - candidate;
                    if (distance < 1 || distance > 32768)
                        return false;
                    if (data[candidate] !== data[start] ||
                        data[candidate + 1] !== data[start + 1] ||
                        data[candidate + 2] !== data[start + 2]) {
                        return false;
                    }
                    let len = 3;
                    while (len < maxLength && data[candidate + len] === data[start + len])
                        len++;
                    if (optimize && literalPrefix) {
                        const [lenSym, , lenExtraBits] = lengthCode(len);
                        const [, , distExtraBits] = distanceCode(distance);
                        const matchCost = (lenSym <= 279 ? 7 : 8) + lenExtraBits + 5 + distExtraBits;
                        const saving = literalPrefix[start + len] - literalPrefix[start] - matchCost;
                        if (saving > 0 && (saving > bestSaving || (saving === bestSaving && len > bestLength))) {
                            bestLength = len;
                            bestDistance = distance;
                            bestSaving = saving;
                        }
                    }
                    else if (len > bestLength) {
                        bestLength = len;
                        bestDistance = distance;
                    }
                    return len === maxLength;
                };
                // 惰性匹配探测下一个位置时，当前位置尚未插入哈希链，需要单独作为候选（距离 1）。
                if (includePrevious && consider(start - 1)) {
                    return {
                        /** 当前最佳匹配的字节长度。 */
                        length: bestLength,
                        /** 当前最佳匹配相对于当前位置的字节距离。 */
                        distance: bestDistance,
                        /** 当前最佳匹配相比字面量编码节省的位数。 */
                        saving: bestSaving
                    };
                }
                const h = hash(start);
                let candidate = hashHead[h];
                let chain = 0;
                while (candidate >= 0 && chain < chainLimit) {
                    if (start - candidate > 32768)
                        break;
                    if (consider(candidate))
                        break;
                    candidate = prev[candidate];
                    chain++;
                }
                return {
                    /** 当前最佳匹配的字节长度。 */
                    length: bestLength,
                    /** 当前最佳匹配相对于当前位置的字节距离。 */
                    distance: bestDistance,
                    /** 当前最佳匹配相比字面量编码节省的位数。 */
                    saving: bestSaving
                };
            };
            let pos = 0;
            while (pos < length) {
                const best = findBest(pos, false);
                let bestLength = best.length;
                let bestDistance = best.distance;
                if (lazy && bestLength >= 3 && bestLength < 258 && pos + 3 < length) {
                    const next = findBest(pos + 1, true);
                    if (next.length >= 3) {
                        if (optimize) {
                            const nextGain = next.saving - (data[pos] <= 143 ? 8 : 9);
                            if (nextGain > best.saving) {
                                bestLength = 0;
                                bestDistance = 0;
                            }
                        }
                        else if (next.length > bestLength) {
                            bestLength = 0;
                            bestDistance = 0;
                        }
                    }
                }
                if (bestLength >= 3) {
                    const [lenSym, lenExtra, lenExtraBits] = lengthCode(bestLength);
                    writeFixedLiteralLength(writer, lenSym);
                    if (lenExtraBits > 0)
                        writer.writeBits(lenExtra, lenExtraBits);
                    const [distSym, distExtra, distExtraBits] = distanceCode(bestDistance);
                    writer.writeCode(distSym, 5);
                    if (distExtraBits > 0)
                        writer.writeBits(distExtra, distExtraBits);
                    const end = pos + bestLength;
                    for (let p = pos; p < end; p++)
                        insert(p);
                    pos = end;
                }
                else {
                    writeFixedLiteralLength(writer, data[pos]);
                    insert(pos);
                    pos++;
                }
            }
        }
    }
    writeFixedLiteralLength(writer, 256);
}
/**
 * 增量原始 DEFLATE 编码器。
 * 每次 push 会立即把输入编码为一个或多个非最终固定 Huffman 块并输出已完成的字节；
 * finish 写入最终空块（BFINAL=1）并按字节对齐。
 */
export interface RawDeflateEncoderOptions {
    /** 单个 DEFLATE 块的最大未压缩字节数，默认 32768。 */
    blockSize?: number;
    /** 压缩级别；缺省为 optimal。none 时输出 stored 块。 */
    level?: CompressionLevelInput;
}
/** 增量原始 DEFLATE 编码器：每次 push 输出非最终块，finish 写出 BFINAL 尾块。 */
export class RawDeflateEncoder {
    /** 按位写出 Brotli/DEFLATE 数据的位写入器。 */
    #writer = new BitWriter();
    /** 单个 DEFLATE 输出块允许包含的最大未压缩字节数。 */
    #blockSize: number;
    /** 是否处于仅存储（不压缩）模式。 */
    #stored: boolean;
    /** 固定 Huffman 块匹配搜索与惰性决策策略。 */
    #strategy: FixedBlockStrategy;
    /** 编码或解码是否已经进入结束状态。 */
    #finished = false;
    /**
     * 校验块大小与压缩级别，并创建增量 DEFLATE 编码器。
     * @param options 块大小与压缩级别配置；省略时采用 32768 与 optimal。
     */
    public constructor(options?: RawDeflateEncoderOptions) {
        const blockSize = options?.blockSize ?? 32768;
        if (!Number.isFinite(blockSize) || blockSize < 1 || blockSize > 0xFFFF) {
            throw new RangeError("“blockSize”必须是 1 到 65535 之间的整数。");
        }
        this.#blockSize = Math.floor(blockSize);
        const level = normalizeCompressionLevel(options?.level);
        this.#stored = level === CompressionLevel.none;
        this.#strategy = strategyFor(level);
    }
    /**
     * 编码器是否已调用 finish 并结束输出。
     * @returns 已经写出最终块时为真。
     */
    public get finished(): boolean {
        return this.#finished;
    }
    /**
     * 立即把输入拆分为一个或多个非最终块进行编码，返回本次新产生的完整字节。
     * @param data 待处理或写入的原始字节数据。
     * @returns 本次编码生成的完整字节，不含仍在位缓冲中的部分。
     */
    public push(data: Uint8Array): Uint8Array {
        if (this.#finished)
            throw new Error("DEFLATE 编码器已结束。");
        if (data.length === 0)
            return new Uint8Array(0);
        let offset = 0;
        while (offset < data.length) {
            const end = Math.min(data.length, offset + this.#blockSize);
            if (this.#stored) {
                writeStoredBlock(this.#writer, data.subarray(offset, end), false);
            }
            else {
                writeFixedBlock(this.#writer, data.subarray(offset, end), false, this.#strategy);
            }
            offset = end;
        }
        return this.#writer.takeBytes(false);
    }
    /**
     * 输出当前已经完成的字节（不结束流）。
     * @returns 已可交付的压缩字节。
     */
    public flush(): Uint8Array {
        if (this.#finished)
            throw new Error("DEFLATE 编码器已结束。");
        if (!this.#stored && this.#writer.hasPendingBits) {
            this.#writer.syncFlush();
        }
        return this.#writer.takeBytes(false);
    }
    /**
     * 写入 BFINAL 尾块并完成编码。
     * @returns 包含最终块的剩余编码结果。
     */
    public finish(): Uint8Array {
        if (this.#finished)
            return new Uint8Array(0);
        this.#finished = true;
        if (this.#stored) {
            writeStoredBlock(this.#writer, new Uint8Array(0), true);
        }
        else {
            writeFixedBlock(this.#writer, new Uint8Array(0), true, this.#strategy);
        }
        return this.#writer.takeBytes(true);
    }
}
/** 供增量解码器使用的 Huffman 树：按“流顺序位”（LSB 优先）索引。 */
class IncrementalHuffman {
    /** 该前缀码允许的最长码长，即解码表位宽。 */
    readonly maxBits: number;
    /** 按码长建立的流顺序位到符号查找表。 */
    #tables: Array<Int32Array | undefined> = [];
    /**
     * 按符号码长构建按流顺序位索引的增量 Huffman 查表。
     * @param lengths 各符号的码长数组（0 表示该符号未使用）。
     */
    constructor(lengths: number[]) {
        let maxBits = 0;
        for (const len of lengths) {
            if (len > maxBits)
                maxBits = len;
        }
        this.maxBits = maxBits;
        if (maxBits === 0)
            return;
        const counts = new Array<number>(maxBits + 1).fill(0);
        for (const len of lengths) {
            if (len > 0)
                counts[len]++;
        }
        const nextCode = new Array<number>(maxBits + 1).fill(0);
        let code = 0;
        let prevCount = 0;
        for (let bits = 1; bits <= maxBits; bits++) {
            code = (code + prevCount) << 1;
            nextCode[bits] = code;
            prevCount = counts[bits];
        }
        for (let symbol = 0; symbol < lengths.length; symbol++) {
            const len = lengths[symbol];
            if (len === 0)
                continue;
            const canonical = nextCode[len]++;
            let reversed = 0;
            for (let i = 0; i < len; i++) {
                reversed = (reversed << 1) | ((canonical >>> i) & 1);
            }
            let table = this.#tables[len];
            if (!table) {
                table = new Int32Array(1 << len);
                table.fill(-1);
                this.#tables[len] = table;
            }
            table[reversed] = symbol;
        }
    }
    /**
     * 在指定码长对应的表中按读入的位值查找符号，未命中返回 -1。
     * @param length 当前尝试匹配的码长。
     * @param bits 从位缓冲低 length 位取得的位模式。
     * @returns 匹配的符号编号；查找失败时为 -1。
     */
    lookup(length: number, bits: number): number {
        const table = this.#tables[length];
        return table === undefined ? -1 : table[bits];
    }
}
let fixedIncrementalLit: IncrementalHuffman | null = null;
let fixedIncrementalDist: IncrementalHuffman | null = null;
/**
 * 惰性构建并缓存固定字面量/长度树与距离树的增量查表。
 * @returns 可复用的字面量／长度和距离解码表。
 */
function getFixedIncrementalTrees(): [
    IncrementalHuffman,
    IncrementalHuffman
] {
    if (!fixedIncrementalLit || !fixedIncrementalDist) {
        const litLengths = new Array<number>(288);
        for (let i = 0; i <= 143; i++)
            litLengths[i] = 8;
        for (let i = 144; i <= 255; i++)
            litLengths[i] = 9;
        for (let i = 256; i <= 279; i++)
            litLengths[i] = 7;
        for (let i = 280; i <= 287; i++)
            litLengths[i] = 8;
        const distLengths = new Array<number>(32).fill(5);
        fixedIncrementalLit = new IncrementalHuffman(litLengths);
        fixedIncrementalDist = new IncrementalHuffman(distLengths);
    }
    return [fixedIncrementalLit, fixedIncrementalDist];
}
const INFLATE_BLOCK_HEADER = 0;
const EMPTY_CHUNK = new Uint8Array(0);
const INFLATE_STORED_LEN = 1;
const INFLATE_STORED_DATA = 2;
const INFLATE_DYNAMIC_BASIC = 3;
const INFLATE_DYNAMIC_CODELENS = 4;
const INFLATE_DYNAMIC_LENGTHS = 5;
const INFLATE_CODES = 6;
const INFLATE_DONE = 7;
const OP_NONE = 0;
const OP_LEN_EXTRA = 1;
const OP_DIST_SYMBOL = 2;
const OP_DIST_EXTRA = 3;
/** 增量解码结果。 */
export interface InflateResult {
    /** 本次写入目标缓冲区的解压字节数。 */
    written: number;
    /** 是否已经到达最终块并完成解压。 */
    done: boolean;
    /** 当前是否因输入不足而暂停。 */
    needsInput: boolean;
}
/** 增量原始 DEFLATE 解码器。支持 stored/fixed/dynamic 块在任意字节边界被拆分。 */
export class RawInflater {
    /** 已收集或已入队的字节块列表。 */
    #chunks: Uint8Array[] = [];
    /** 已推送压缩输入块队列的头部索引。 */
    #head = 0;
    /** 数据缓冲区中下一个待读取的字节偏移。 */
    #pos = 0;
    /** 按低位在前保存待读比特的位缓冲。 */
    #bitBuf = 0;
    /** 位缓冲中尚未消费的比特数。 */
    #bitCnt = 0;
    /** 增量 DEFLATE 解码状态机的当前状态。 */
    #state = INFLATE_BLOCK_HEADER;
    /** 当前块是否为最后一块（BFINAL 标志）。 */
    #final = 0;
    /** 当前块使用的字面量/长度前缀码树。 */
    #litTree: IncrementalHuffman | null = null;
    /** 动态块使用的距离前缀码树。 */
    #distTree: IncrementalHuffman | null = null;
    /** 当前存储块尚未复制到输出的字节数。 */
    #storedRemaining = 0;
    /** 存储块 LEN/NLEN 四字节头部缓存。 */
    #storedHeader = new Uint8Array(4);
    /** 存储块头部已读取的字节数。 */
    #storedHeaderLen = 0;
    /** 动态块字面量/长度码的码长数量（257 到 286）。 */
    #hlit = 0;
    /** 动态块距离码的码长数量（1 到 32）。 */
    #hdist = 0;
    /** 描述码长的字母表实际使用的符号数（4 到 19）。 */
    #hclen = 0;
    /** 动态块码长码的码长表（19 项，按符号编号存放）。 */
    #clLengths: number[] = [];
    /** 描述码长的字母表中待读取的下一个下标。 */
    #clIndex = 0;
    /** 用于解码码长序列的前缀码树。 */
    #codeTree: IncrementalHuffman | null = null;
    /** 每个字母表符号对应的前缀码长度，或各深度下的匹配长度表。 */
    #lengths: number[] = [];
    /** 正在重建的动态码长数组当前位置。 */
    #lengthPos = 0;
    /** 待展开的码长重复操作符（16/17/18），0 表示无。 */
    #clOp = 0;
    /** 当前回溯引用解析阶段的状态标记。 */
    #op = OP_NONE;
    /** 当前待解析的长度码下标。 */
    #lenIndex = 0;
    /** 当前回溯引用命令已解析出的复制长度。 */
    #opLength = 0;
    /** 当前距离码在距离表中的下标。 */
    #distIndex = 0;
    /** 当前回溯引用命令还需复制的字节数。 */
    #copyRemaining = 0;
    /** 待完成回溯复制所使用的字节距离。 */
    #copyDistance = 0;
    /** 滑动窗口历史字节（未使用历史环时为连续缓冲区）。 */
    #history = new Uint8Array(32768);
    /** 历史环中下一个写入位置。 */
    #historyPos = 0;
    /** 解码器累计已经产生的未压缩字节数，用于距离合法性和输出上限检查。 */
    #totalOut = 0;
    /** 累计解压输出上限（字节）；超出时抛出 RangeError。 */
    readonly #maxOutputBytes: number;
    /**
     * 创建增量 DEFLATE 解码器，并设定累计解压输出上限（Infinity 表示不限制）。
     * @param maxOutputBytes 累计解压输出字节数上限；Infinity 表示不限制。
     */
    public constructor(maxOutputBytes = Infinity) {
        this.#maxOutputBytes = maxOutputBytes;
    }
    /**
     * 检查本次将输出的 length 字节是否会超过累计上限，超限时抛出 RangeError。
     * @param length 本次计划新增的解压输出字节数。
     */
    #checkOutput(length: number): void {
        if (length > this.#maxOutputBytes - this.#totalOut) {
            throw new RangeError("解压输出超过 maxOutputBytes 限制。");
        }
    }
    /**
     * 解码器是否已经到达最终块的结束符号。
     * @returns 已经解码到最后一个块的末尾时为真。
     */
    public get finished(): boolean {
        return this.#state === INFLATE_DONE;
    }
    /**
     * 已经解压产生的累计未压缩字节数。
     * @returns 从解码开始累计产生的字节数。
     */
    public get totalOutput(): number {
        return this.#totalOut;
    }
    /**
     * 追加一块压缩输入，等待 inflateInto 消费。
     * @param chunk 待追加或处理的输入数据块。
     */
    public push(chunk: Uint8Array): void {
        if (chunk.length > 0)
            this.#chunks.push(chunk);
    }
    /**
     * 返回当前待消费输入块并回收已耗尽的队列项；无数据时返回 null。
     * @returns 当前输入块；没有可用输入时为 null。
     */
    #currentChunk(): Uint8Array | null {
        while (this.#head < this.#chunks.length && this.#pos >= this.#chunks[this.#head].length) {
            this.#chunks[this.#head] = EMPTY_CHUNK;
            this.#head++;
            this.#pos = 0;
        }
        if (this.#head >= this.#chunks.length) {
            if (this.#head > 0) {
                this.#chunks = [];
                this.#head = 0;
                this.#pos = 0;
            }
            return null;
        }
        if (this.#head > 64 && this.#head * 2 >= this.#chunks.length) {
            this.#chunks = this.#chunks.slice(this.#head);
            this.#head = 0;
        }
        return this.#chunks[this.#head];
    }
    /**
     * 从当前输入块读取下一个字节；没有可用输入时返回 -1。
     * @returns 下一个无符号字节；输入耗尽时为 -1。
     */
    #nextByte(): number {
        const chunk = this.#currentChunk();
        if (!chunk)
            return -1;
        return chunk[this.#pos++];
    }
    /**
     * 确保位缓冲至少有 count 位；输入不足时返回 false 而不消费。
     * @param count 位缓冲至少需要具备的位数。
     * @returns 可读取位数达到要求时为真。
     */
    #ensureBits(count: number): boolean {
        while (this.#bitCnt < count) {
            const byte = this.#nextByte();
            if (byte < 0)
                return false;
            this.#bitBuf = (this.#bitBuf | (byte << this.#bitCnt)) >>> 0;
            this.#bitCnt += 8;
        }
        return true;
    }
    /**
     * 从位缓冲取出低 count 位并推进缓冲状态。
     * @param count 要从位缓冲取出的位数。
     * @returns 本次取出的无符号位值。
     */
    #takeBits(count: number): number {
        if (count === 0)
            return 0;
        const value = this.#bitBuf & ((1 << count) - 1);
        this.#bitBuf >>>= count;
        this.#bitCnt -= count;
        return value;
    }
    /** 丢弃位缓冲，使后续读取从下一输入字节开始。 */
    #alignToByte(): void {
        this.#bitBuf = 0;
        this.#bitCnt = 0;
    }
    /**
     * 按位读取并解码一个符号；输入不足时返回 -1。
     * @param tree 待查询的前缀码解码树。
     * @returns 解码后的符号编号；需要更多输入时为 -1。
     */
    #decodeSymbol(tree: IncrementalHuffman): number {
        if (tree.maxBits === 0)
            throw new Error("无效的 Huffman 编码。");
        for (let len = 1; len <= tree.maxBits; len++) {
            if (!this.#ensureBits(len))
                return -1;
            const bits = this.#bitBuf & ((1 << len) - 1);
            const symbol = tree.lookup(len, bits);
            if (symbol >= 0) {
                this.#bitBuf >>>= len;
                this.#bitCnt -= len;
                return symbol;
            }
        }
        throw new Error("无效的 Huffman 编码。");
    }
    /**
     * 把新解压出的字节写入 32 KiB 循环历史缓冲并累加总输出计数。
     * @param data 待处理或写入的原始字节数据。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param length 待处理数据的长度（字节数，或对应位移操作所需的位数）。
     */
    #pushHistoryBytes(data: Uint8Array, offset: number, length: number): void {
        let hp = this.#historyPos;
        const end = offset + length;
        for (let i = offset; i < end; i++) {
            this.#history[hp] = data[i];
            hp = (hp + 1) & 32767;
        }
        this.#historyPos = hp;
        this.#totalOut += length;
    }
    /** 结束当前 DEFLATE 块：清理树状态，并根据 BFINAL 进入下一块或完成状态。 */
    #endBlock(): void {
        this.#litTree = null;
        this.#distTree = null;
        this.#codeTree = null;
        this.#op = OP_NONE;
        if (this.#final) {
            this.#state = INFLATE_DONE;
            this.#history = EMPTY_CHUNK;
            this.#bitBuf = 0;
            this.#bitCnt = 0;
        }
        else {
            this.#state = INFLATE_BLOCK_HEADER;
        }
    }
    /**
     * 从已推送输入解码到目标缓冲区，最多写入 count 字节，返回本次进度与完成状态。
     * @param target 接收输出字节的目标缓冲区。
     * @param offset 字节数组或数据视图中的起始字节偏移。
     * @param count 要读取、写入或处理的最大字节数。
     * @returns 本次写入量、是否完成解码及是否需要更多输入。
     */
    public inflateInto(target: Uint8Array, offset: number = 0, count: number = target.length - offset): InflateResult {
        if (offset < 0 || count < 0 || offset + count > target.length) {
            throw new RangeError("“offset”和“count”超出范围。");
        }
        let written = 0;
        let stalled = false;
        outer: while (written < count && this.#state !== INFLATE_DONE) {
            if (this.#copyRemaining > 0) {
                let hp = this.#historyPos;
                while (this.#copyRemaining > 0 && written < count) {
                    const byte = this.#history[(hp - this.#copyDistance) & 32767];
                    target[offset + written++] = byte;
                    this.#history[hp] = byte;
                    hp = (hp + 1) & 32767;
                    this.#copyRemaining--;
                    this.#totalOut++;
                }
                this.#historyPos = hp;
                continue;
            }
            switch (this.#state) {
                case INFLATE_BLOCK_HEADER: {
                    if (!this.#ensureBits(3)) {
                        stalled = true;
                        break outer;
                    }
                    this.#final = this.#takeBits(1);
                    const type = this.#takeBits(2);
                    if (type === 0) {
                        this.#alignToByte();
                        this.#storedHeaderLen = 0;
                        this.#state = INFLATE_STORED_LEN;
                    }
                    else if (type === 1) {
                        const [lit, dist] = getFixedIncrementalTrees();
                        this.#litTree = lit;
                        this.#distTree = dist;
                        this.#op = OP_NONE;
                        this.#state = INFLATE_CODES;
                    }
                    else if (type === 2) {
                        this.#state = INFLATE_DYNAMIC_BASIC;
                    }
                    else {
                        throw new Error("无效的 DEFLATE 块类型。");
                    }
                    break;
                }
                case INFLATE_STORED_LEN: {
                    while (this.#storedHeaderLen < 4) {
                        if (!this.#ensureBits(8)) {
                            stalled = true;
                            break outer;
                        }
                        this.#storedHeader[this.#storedHeaderLen++] = this.#takeBits(8);
                    }
                    const len = this.#storedHeader[0] | (this.#storedHeader[1] << 8);
                    const nlen = this.#storedHeader[2] | (this.#storedHeader[3] << 8);
                    if (((len ^ 0xFFFF) & 0xFFFF) !== nlen) {
                        throw new Error("无效的存储块长度。");
                    }
                    this.#checkOutput(len);
                    this.#storedRemaining = len;
                    if (len === 0) {
                        this.#endBlock();
                    }
                    else {
                        this.#state = INFLATE_STORED_DATA;
                    }
                    break;
                }
                case INFLATE_STORED_DATA: {
                    if (this.#storedRemaining === 0) {
                        this.#endBlock();
                        break;
                    }
                    const chunk = this.#currentChunk();
                    if (!chunk) {
                        stalled = true;
                        break outer;
                    }
                    const available = chunk.length - this.#pos;
                    const n = Math.min(available, this.#storedRemaining, count - written);
                    target.set(chunk.subarray(this.#pos, this.#pos + n), offset + written);
                    this.#pushHistoryBytes(chunk, this.#pos, n);
                    this.#pos += n;
                    this.#storedRemaining -= n;
                    written += n;
                    if (this.#storedRemaining === 0)
                        this.#endBlock();
                    break;
                }
                case INFLATE_DYNAMIC_BASIC: {
                    if (!this.#ensureBits(14)) {
                        stalled = true;
                        break outer;
                    }
                    this.#hlit = this.#takeBits(5) + 257;
                    this.#hdist = this.#takeBits(5) + 1;
                    this.#hclen = this.#takeBits(4) + 4;
                    if (this.#hlit > 286)
                        throw new Error("无效的动态 Huffman 头部。");
                    this.#clLengths = new Array<number>(19).fill(0);
                    this.#clIndex = 0;
                    this.#lengths = new Array<number>(this.#hlit + this.#hdist).fill(0);
                    this.#lengthPos = 0;
                    this.#clOp = 0;
                    this.#state = INFLATE_DYNAMIC_CODELENS;
                    break;
                }
                case INFLATE_DYNAMIC_CODELENS: {
                    while (this.#clIndex < this.#hclen) {
                        if (!this.#ensureBits(3)) {
                            stalled = true;
                            break outer;
                        }
                        this.#clLengths[CODE_LENGTH_ORDER[this.#clIndex++]] = this.#takeBits(3);
                    }
                    this.#codeTree = new IncrementalHuffman(this.#clLengths);
                    this.#state = INFLATE_DYNAMIC_LENGTHS;
                    break;
                }
                case INFLATE_DYNAMIC_LENGTHS: {
                    while (this.#lengthPos < this.#lengths.length || this.#clOp !== 0) {
                        if (this.#clOp !== 0) {
                            const op = this.#clOp;
                            const extraBits = op === 16 ? 2 : op === 17 ? 3 : 7;
                            if (!this.#ensureBits(extraBits)) {
                                stalled = true;
                                break outer;
                            }
                            const repeat = this.#takeBits(extraBits) + (op === 18 ? 11 : 3);
                            if (this.#lengthPos + repeat > this.#lengths.length) {
                                throw new Error("无效的代码长度重复。");
                            }
                            const fill = op === 16 ? this.#lengths[this.#lengthPos - 1] : 0;
                            for (let i = 0; i < repeat; i++)
                                this.#lengths[this.#lengthPos++] = fill;
                            this.#clOp = 0;
                            continue;
                        }
                        const symbol = this.#decodeSymbol(this.#codeTree!);
                        if (symbol < 0) {
                            stalled = true;
                            break outer;
                        }
                        if (symbol < 16) {
                            this.#lengths[this.#lengthPos++] = symbol;
                        }
                        else if (symbol <= 18) {
                            if (symbol === 16 && this.#lengthPos === 0) {
                                throw new Error("无效的代码长度重复。");
                            }
                            this.#clOp = symbol;
                        }
                        else {
                            throw new Error("无效的代码长度符号。");
                        }
                    }
                    const litLengths = this.#lengths.slice(0, this.#hlit);
                    const distLengths = this.#lengths.slice(this.#hlit, this.#hlit + this.#hdist);
                    this.#litTree = new IncrementalHuffman(litLengths);
                    this.#distTree = new IncrementalHuffman(distLengths);
                    this.#codeTree = null;
                    this.#op = OP_NONE;
                    this.#state = INFLATE_CODES;
                    break;
                }
                case INFLATE_CODES: {
                    if (this.#op === OP_LEN_EXTRA) {
                        const extraBits = LENGTH_EXTRA[this.#lenIndex];
                        if (!this.#ensureBits(extraBits)) {
                            stalled = true;
                            break outer;
                        }
                        this.#opLength = LENGTH_BASE[this.#lenIndex] + this.#takeBits(extraBits);
                        this.#op = OP_DIST_SYMBOL;
                        break;
                    }
                    if (this.#op === OP_DIST_SYMBOL) {
                        const symbol = this.#decodeSymbol(this.#distTree!);
                        if (symbol < 0) {
                            stalled = true;
                            break outer;
                        }
                        if (symbol >= 30)
                            throw new Error("无效的距离代码。");
                        this.#distIndex = symbol;
                        this.#op = OP_DIST_EXTRA;
                        break;
                    }
                    if (this.#op === OP_DIST_EXTRA) {
                        const extraBits = DIST_EXTRA[this.#distIndex];
                        if (!this.#ensureBits(extraBits)) {
                            stalled = true;
                            break outer;
                        }
                        const distance = DIST_BASE[this.#distIndex] + this.#takeBits(extraBits);
                        if (distance < 1 || distance > this.#totalOut) {
                            throw new Error("无效的反向引用距离。");
                        }
                        this.#checkOutput(this.#opLength);
                        this.#copyRemaining = this.#opLength;
                        this.#copyDistance = distance;
                        this.#op = OP_NONE;
                        break;
                    }
                    const symbol = this.#decodeSymbol(this.#litTree!);
                    if (symbol < 0) {
                        stalled = true;
                        break outer;
                    }
                    if (symbol < 256) {
                        this.#checkOutput(1);
                        target[offset + written++] = symbol;
                        const hp = this.#historyPos;
                        this.#history[hp] = symbol;
                        this.#historyPos = (hp + 1) & 32767;
                        this.#totalOut++;
                    }
                    else if (symbol === 256) {
                        this.#endBlock();
                    }
                    else if (symbol <= 285) {
                        this.#lenIndex = symbol - 257;
                        this.#op = OP_LEN_EXTRA;
                    }
                    else {
                        throw new Error("无效的字面量/长度代码。");
                    }
                    break;
                }
                default:
                    break outer;
            }
        }
        this.#currentChunk(); // 即使目标缓冲刚好写满，也及时释放用尽的输入。
        return {
            /** 本次写入目标缓冲区的解压字节数。 */
            written,
            /** 是否已经到达最终块并完成解压。 */
            done: this.#state === INFLATE_DONE,
            /** 当前是否因输入不足而暂停。 */
            needsInput: stalled
        };
    }
    /**
     * 在解压结束后取出尚未消费的输入字节（例如 GZip/ZLib 尾部或下一个成员的字节）。
     * @returns 结束标记之后尚未消费的字节。
     */
    public takeRemainingInput(): Uint8Array {
        this.#bitBuf = 0;
        this.#bitCnt = 0;
        const parts: Uint8Array[] = [];
        let total = 0;
        while (this.#head < this.#chunks.length) {
            const chunk = this.#chunks[this.#head];
            if (this.#pos < chunk.length) {
                const part = chunk.subarray(this.#pos);
                parts.push(part);
                total += part.length;
            }
            this.#head++;
            this.#pos = 0;
        }
        this.#chunks = [];
        this.#head = 0;
        this.#pos = 0;
        return concatBytes(parts, total);
    }
}
/**
 * 持续从增量解码器取出输出，直到完成；输入不足或未完成时抛出截断错误。
 * @param inflater 已推送完整原始 DEFLATE 数据的增量解码器。
 * @returns 解码器交付的全部未压缩字节。
 */
function inflateAllFromInflater(inflater: RawInflater): Uint8Array {
    const chunks: Uint8Array[] = [];
    let total = 0;
    const buffer = new Uint8Array(16384);
    while (true) {
        const result = inflater.inflateInto(buffer, 0, buffer.length);
        if (result.written > 0) {
            chunks.push(buffer.slice(0, result.written));
            total += result.written;
        }
        if (result.done)
            break;
        if (result.needsInput || result.written === 0) {
            throw new Error("压缩数据不完整。");
        }
    }
    return concatBytes(chunks, total);
}
/** 解析后的 GZip 头部元数据。 */
export interface GzipHeader {
    /** 修改时间（Unix 秒，uint32）。 */
    mtime: number;
    /** 原始文件名字节解码后的字符串（若存在 FNAME）。 */
    filename?: string;
    /** 注释字符串（若存在 FCOMMENT）。 */
    comment?: string;
    /** 额外字段内容（若存在 FEXTRA）。 */
    extra?: Uint8Array;
    /** XFL 字节。 */
    xfl: number;
    /** 操作系统标识字节。 */
    os: number;
    /** 原始 FLG 字节。 */
    flags: number;
    /** 是否包含 FTEXT 标志。 */
    text: boolean;
    /** 是否存在并校验通过的 FHCRC。 */
    headerCrc: boolean;
}
/** GZip 压缩时写入头部的选项。 */
export interface GzipHeaderOptions {
    /** 修改时间，秒（number）或 Date。默认 0。 */
    mtime?: number | Date;
    /** 原始文件名。 */
    filename?: string;
    /** 注释。 */
    comment?: string;
    /** 额外字段（最大 65535 字节）。 */
    extra?: Uint8Array;
    /** 操作系统标识，默认 255。 */
    os?: number;
    /** 额外标志字节 XFL，默认 0。 */
    xfl?: number;
    /** 设置 FTEXT 标志。 */
    text?: boolean;
    /** 写入并计算 FHCRC。 */
    headerCrc?: boolean;
    /** 压缩级别；缺省为 optimal。该选项不会写入 GZip 头部。 */
    level?: CompressionLevelInput;
}
/**
 * 把字符串编码为 UTF-8 字节序列。
 * @param text 待编码的文本字符串。
 * @returns 文本对应的 UTF-8 字节序列。
 */
function encodeUtf8(text: string): Uint8Array {
    return new TextEncoder().encode(text);
}
/**
 * 把已收集的字节集合按 UTF-8 解码为字符串。
 * @param bytes 待解析、转换或写入的字节序列。
 * @returns 按 UTF-8 还原的字符串。
 */
function decodeUtf8Bytes(bytes: number[]): string {
    if (bytes.length === 0)
        return "";
    const data = Uint8Array.from(bytes);
    if (typeof TextDecoder !== "undefined") {
        return new TextDecoder().decode(data);
    }
    let result = "";
    for (let i = 0; i < data.length; i++)
        result += String.fromCharCode(data[i]);
    return result;
}
/** 逐字节解析 GZip 头部（可跨越任意输入块）。 */
export class GzipHeaderParser {
    /** 当前解压或 GZip 头部解析所处的状态阶段。 */
    #stage = 0;
    /** 固定 GZip 头部的 10 个字节，按到达顺序缓存。 */
    #fixed = new Uint8Array(10);
    /** 固定 GZip 头已接收的字节数。 */
    #fixedCount = 0;
    /** GZip 通用标志字节（FLG）。 */
    #flags = 0;
    /** GZip 头部记录的修改时间（Unix 秒，uint32）。 */
    #mtime = 0;
    /** GZip 头部中的附加标志字节 XFL。 */
    #xfl = 0;
    /** GZip 头部记录的操作系统标识字节。 */
    #os = 0;
    /** GZip FEXTRA 字段声明的内容长度。 */
    #extraLen = 0;
    /** GZip FEXTRA 字段的原始字节序列。 */
    #extra: number[] = [];
    /** GZip FNAME 字段的原始字节序列。 */
    #name: number[] = [];
    /** 已解析的 GZip FCOMMENT 字段字节序列。 */
    #comment: number[] = [];
    /** 用于校验 FHCRC 的 GZip 头部 CRC32 累计值。 */
    #crc = 0;
    /** GZip FHCRC 已读入的低字节。 */
    #crcLo = 0;
    /** 已解析完成的 GZip 头部信息；尚未完成时为 null。 */
    #header: GzipHeader | null = null;
    /** 已送入头部解析器的字节数。 */
    #bytesFed = 0;
    /**
     * 已喂入解析器的 GZip 头部字节总数。
     * @returns 已处理的头部字节数。
     */
    public get filled(): number {
        return this.#bytesFed;
    }
    /**
     * 解析完成后得到的 GZip 头部；尚未完成时为 null。
     * @returns 完整的头部元数据；尚未解析完毕时为 null。
     */
    public get header(): GzipHeader | null {
        return this.#header;
    }
    /**
     * 向头部解析器喂入一个字节；完成时返回 GZip 头部，否则返回 null。
     * @param byte 待处理或写入的单字节值（0 到 255）。
     * @returns 读完最后一个头部字节时为解析结果，否则为 null。
     */
    public feed(byte: number): GzipHeader | null {
        if (this.#header)
            return this.#header;
        const b = byte & 0xFF;
        this.#bytesFed++;
        if (this.#stage === 0) {
            this.#crc = crc32UpdateByte(this.#crc, b);
            const index = this.#fixedCount++;
            this.#fixed[index] = b;
            if (index === 0 && b !== 0x1F)
                throw new Error("无效的 GZip 数据。");
            if (index === 1 && b !== 0x8B)
                throw new Error("无效的 GZip 数据。");
            if (index === 2 && b !== 8)
                throw new Error("不支持的 GZip 压缩方法。");
            if (this.#fixedCount === 10) {
                this.#flags = this.#fixed[3];
                if (this.#flags & 0xE0)
                    throw new Error("无效的 GZip 标志位。");
                this.#mtime = readUint32LE(this.#fixed, 4);
                this.#xfl = this.#fixed[8];
                this.#os = this.#fixed[9];
                return this.#advanceAfter(0);
            }
            return null;
        }
        if (this.#stage <= 5) {
            this.#crc = crc32UpdateByte(this.#crc, b);
        }
        switch (this.#stage) {
            case 1:
                this.#extraLen = b;
                this.#stage = 2;
                return null;
            case 2:
                this.#extraLen |= b << 8;
                this.#extra = [];
                if (this.#extraLen === 0)
                    return this.#advanceAfter(1);
                this.#stage = 3;
                return null;
            case 3:
                this.#extra.push(b);
                if (this.#extra.length >= this.#extraLen)
                    return this.#advanceAfter(1);
                return null;
            case 4:
                if (b === 0)
                    return this.#advanceAfter(2);
                this.#name.push(b);
                return null;
            case 5:
                if (b === 0)
                    return this.#advanceAfter(3);
                this.#comment.push(b);
                return null;
            case 6:
                this.#crcLo = b;
                this.#stage = 7;
                return null;
            case 7: {
                const expected = this.#crcLo | (b << 8);
                if ((this.#crc & 0xFFFF) !== expected) {
                    throw new Error("GZip 头部 CRC 校验失败。");
                }
                return this.#buildHeader();
            }
            default:
                return this.#header;
        }
    }
    /**
     * 当前字段阶段完成后，根据 FLG 选择下一个可选头部段或构建最终头部。
     * @param after 刚完成的头部字段阶段编号（0=固定头，1=extra，2=filename）。
     * @returns 头部已完整时为元数据，仍需读取其他字段时为 null。
     */
    #advanceAfter(after: number): GzipHeader | null {
        const flags = this.#flags;
        if (after === 0 && (flags & 0x04)) {
            this.#stage = 1;
            return null;
        }
        if (after <= 1 && (flags & 0x08)) {
            this.#stage = 4;
            return null;
        }
        if (after <= 2 && (flags & 0x10)) {
            this.#stage = 5;
            return null;
        }
        if (flags & 0x02) {
            this.#stage = 6;
            return null;
        }
        return this.#buildHeader();
    }
    /**
     * 根据已解析的 mtime、XFL、OS、FLG 及可选字段构建最终 GZipHeader 对象。
     * @returns 汇总固定字段及已读可选字段的头部对象。
     */
    #buildHeader(): GzipHeader {
        const header: GzipHeader = {
            /** 修改时间（Unix 秒，uint32）。 */
            mtime: this.#mtime,
            /** XFL 字节。 */
            xfl: this.#xfl,
            /** 操作系统标识字节。 */
            os: this.#os,
            /** 原始 FLG 字节。 */
            flags: this.#flags,
            /** 是否包含 FTEXT 标志。 */
            text: !!(this.#flags & 0x01),
            /** 是否存在并校验通过的 FHCRC。 */
            headerCrc: !!(this.#flags & 0x02)
        };
        if (this.#flags & 0x08)
            header.filename = decodeUtf8Bytes(this.#name);
        if (this.#flags & 0x10)
            header.comment = decodeUtf8Bytes(this.#comment);
        if (this.#flags & 0x04)
            header.extra = Uint8Array.from(this.#extra);
        this.#header = header;
        this.#stage = 8;
        return header;
    }
}
/**
 * 从 input 的 offset 开始逐字节解析 GZip 头部，返回元数据及下一偏移。
 * @param input 待处理或编码的输入字节数据。
 * @param offset 字节数组或数据视图中的起始字节偏移。
 * @returns 解码后的成员头和紧接头部的输入偏移。
 */
export function parseGzipHeader(input: Uint8Array, offset: number = 0): {
    /** 解析得到的 GZip 头部元数据。 */
    header: GzipHeader;  
    /** GZip 头部结束后的下一个输入偏移。 */
    nextOffset: number;  
    /** GZip 头部占用的总字节数。 */
    headerLength: number;
} {
    const parser = new GzipHeaderParser();
    let pos = offset;
    while (pos < input.length) {
        const header = parser.feed(input[pos++]);
        if (header) {
            return {
                /** 解析得到的 GZip 头部元数据。 */
                header,
                /** GZip 头部结束后的下一个输入偏移。 */
                nextOffset: pos,
                /** GZip 头部占用的总字节数。 */
                headerLength: pos - offset
            };
        }
    }
    throw new Error("GZip 数据不完整。");
}
/**
 * 按选项生成 GZip 头部字节（含可选 FEXTRA/FNAME/FCOMMENT/FHCRC）。
 * @param options GZip 头部元数据选项：时间、文件名、注释、扩展字段与标志位。
 * @returns 按格式规定的字段顺序排列的完整头部字节。
 */
export function encodeGzipHeader(options: GzipHeaderOptions = {}): Uint8Array {
    let flags = 0;
    if (options.text)
        flags |= 0x01;
    if (options.headerCrc)
        flags |= 0x02;
    const extra = options.extra;
    if (extra) {
        if (extra.length > 0xFFFF)
            throw new RangeError("GZip 扩展字段长度不能超过 65535。");
        flags |= 0x04;
    }
    let nameBytes: Uint8Array | null = null;
    if (options.filename !== undefined) {
        flags |= 0x08;
        nameBytes = encodeUtf8(options.filename);
        if (nameBytes.includes(0))
            throw new RangeError("GZip 文件名不能包含 NUL 字符。");
    }
    let commentBytes: Uint8Array | null = null;
    if (options.comment !== undefined) {
        flags |= 0x10;
        commentBytes = encodeUtf8(options.comment);
        if (commentBytes.includes(0))
            throw new RangeError("GZip 注释不能包含 NUL 字符。");
    }
    let mtime = 0;
    if (options.mtime instanceof Date) {
        mtime = Math.floor(options.mtime.getTime() / 1000);
    }
    else if (typeof options.mtime === "number" && Number.isFinite(options.mtime)) {
        mtime = Math.floor(options.mtime);
    }
    if (mtime < 0)
        mtime = 0;
    const xfl = (options.xfl ?? 0) & 0xFF;
    const os = (options.os ?? 255) & 0xFF;
    const length = 10
        + (extra ? 2 + extra.length : 0)
        + (nameBytes ? nameBytes.length + 1 : 0)
        + (commentBytes ? commentBytes.length + 1 : 0)
        + ((flags & 0x02) ? 2 : 0);
    const output = new Uint8Array(length);
    output[0] = 0x1F;
    output[1] = 0x8B;
    output[2] = 8;
    output[3] = flags;
    writeUint32LE(output, 4, mtime >>> 0);
    output[8] = xfl;
    output[9] = os;
    let offset = 10;
    if (extra) {
        writeUint16LE(output, offset, extra.length);
        offset += 2;
        output.set(extra, offset);
        offset += extra.length;
    }
    if (nameBytes) {
        output.set(nameBytes, offset);
        offset += nameBytes.length;
        output[offset++] = 0;
    }
    if (commentBytes) {
        output.set(commentBytes, offset);
        offset += commentBytes.length;
        output[offset++] = 0;
    }
    if (flags & 0x02) {
        const crc = crc32(output.subarray(0, offset));
        output[offset++] = crc & 0xFF;
        output[offset++] = (crc >>> 8) & 0xFF;
    }
    return output;
}
/**
 * 按头部选项编码 GZip 成员数据，返回头部、原始 DEFLATE 负载与 CRC32/ISIZE 尾部。
 * @param input 待处理或编码的输入字节数据。
 * @param options GZip 头部元数据选项，并可通过 level 指定压缩级别。
 * @returns 包含头部、压缩负载及校验尾部的单个成员。
 */
export function gzip(input: Uint8Array, options?: GzipHeaderOptions): Uint8Array {
    const header = encodeGzipHeader(options);
    const compressed = deflateRaw(input, {
        /** 本次编码使用的压缩级别。 */
        level: options?.level
    });
    const output = new Uint8Array(header.length + compressed.length + 8);
    output.set(header, 0);
    output.set(compressed, header.length);
    const trailerOffset = header.length + compressed.length;
    writeUint32LE(output, trailerOffset, crc32(input));
    writeUint32LE(output, trailerOffset + 4, input.length >>> 0);
    return output;
}
/**
 * 解压一个或多个串联的 GZip 成员，逐成员校验 CRC32 与 ISIZE。
 * @param input 待处理或编码的输入字节数据。
 * @returns 按成员顺序拼接的未压缩数据。
 */
export function gunzip(input: Uint8Array): Uint8Array {
    if (input.length === 0)
        throw new Error("无效的 GZip 数据。");
    const chunks: Uint8Array[] = [];
    let total = 0;
    let pos = 0;
    while (pos < input.length) {
        const parsed = parseGzipHeader(input, pos);
        pos = parsed.nextOffset;
        const inflater = new RawInflater();
        inflater.push(input.subarray(pos));
        const member = inflateAllFromInflater(inflater);
        const rest = inflater.takeRemainingInput();
        const trailerOffset = input.length - rest.length;
        if (trailerOffset + 8 > input.length)
            throw new Error("GZip 数据不完整。");
        const expectedCrc = readUint32LE(input, trailerOffset);
        const expectedSize = readUint32LE(input, trailerOffset + 4);
        if (crc32(member) !== expectedCrc)
            throw new Error("GZip CRC 校验失败。");
        if ((member.length >>> 0) !== expectedSize)
            throw new Error("GZip 长度校验失败。");
        pos = trailerOffset + 8;
        chunks.push(member);
        total += member.length;
    }
    return concatBytes(chunks, total);
}
const ZLIB_CMF = 0x78;
const ZLIB_FLG = 0x9C;
/**
 * 生成默认 ZLib 头部（CMF/FLG，CM=8，32K 窗口，FCHECK 正确）。
 * @returns 包含 CMF 和 FLG 的两个头部字节。
 */
export function encodeZlibHeader(): Uint8Array {
    return Uint8Array.from([ZLIB_CMF, ZLIB_FLG]);
}
/**
 * 按指定级别编码 ZLib 封装数据，并在尾部写入大端 Adler32 校验值。
 * @param input 待处理或编码的输入字节数据。
 * @param options 压缩级别快捷值，或包含 level 的 DeflateOptions 对象。
 * @returns 含封装头、压缩数据与 Adler32 尾部的完整字节序列。
 */
export function zlibDeflate(input: Uint8Array, options?: DeflateOptions | CompressionLevelInput): Uint8Array {
    const compressed = deflateRaw(input, options);
    const output = new Uint8Array(2 + compressed.length + 4);
    output[0] = ZLIB_CMF;
    output[1] = ZLIB_FLG;
    output.set(compressed, 2);
    writeUint32BE(output, 2 + compressed.length, adler32(input));
    return output;
}
/**
 * 校验 ZLib 头的 CMF/FLG 合法性、窗口范围、FCHECK 与预设字典标志。
 * @param cmf ZLib 头部的压缩方法和窗口信息字节（CMF）。
 * @param flg ZLib 头部的标志与校验字段（FLG）。
 */
export function validateZlibHeader(cmf: number, flg: number): void {
    if ((cmf & 0x0F) !== 8)
        throw new Error("不支持的 ZLib 压缩方法。");
    if ((cmf >>> 4) > 7)
        throw new Error("无效的 ZLib 窗口大小。");
    if (((cmf << 8) | flg) % 31 !== 0)
        throw new Error("ZLib 头部校验失败。");
    if (flg & 0x20)
        throw new Error("ZLib 不支持预设字典。");
}
/**
 * 解压 ZLib 封装数据，校验 Adler32 并在不完整或校验失败时抛出错误。
 * @param input 待处理或编码的输入字节数据。
 * @returns 通过 Adler32 校验的未压缩数据。
 */
export function zlibInflate(input: Uint8Array): Uint8Array {
    if (input.length < 6)
        throw new Error("无效的 ZLib 数据。");
    const cmf = input[0];
    const flg = input[1];
    validateZlibHeader(cmf, flg);
    const inflater = new RawInflater();
    inflater.push(input.subarray(2));
    const output = inflateAllFromInflater(inflater);
    const rest = inflater.takeRemainingInput();
    if (rest.length < 4)
        throw new Error("ZLib 数据不完整。");
    const trailerOffset = input.length - rest.length;
    const expected = readUint32BE(input, trailerOffset);
    if (adler32(output) !== expected)
        throw new Error("ZLib Adler32 校验失败。");
    return output;
}
