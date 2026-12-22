# @jyostudio/io

面向 JavaScript / TypeScript 的 IO 工具库：统一的流与取消模型、二进制读写、文件与内存映射、压缩归档、密码学以及文本流。

主要能力：

- **流**：`MemoryStream`、`BufferedStream`、`UnmanagedMemoryStream`、`MemoryMappedFile`、`FileStream`、`NetworkStream`、`PipeStream`，以及 `Stream.from` 对 Web Streams / Node Streams / 异步迭代器的统一适配。
- **二进制与文本**：`BinaryReader` / `BinaryWriter`、`Decimal`、`TextReader` / `TextWriter` 及其字符串、流适配实现。
- **压缩与归档**：纯 TypeScript 的 Deflate / GZip / ZLib / Brotli、ZIP 读写与分卷、ZipCrypto、WinZip AES、PKWARE SES 与中央目录加密。
- **密码学**：AES / DES / TripleDES / RC2 / Rijndael、哈希与 HMAC、PBKDF2 / scrypt、RSA / DSA / ECDSA / ECDH、PEM / DER / JWK、X.509 证书解析与链验证。
- **其他**：跨平台 `Path`，以及可在 Web 与 Node.js 间保持一致行为的错误与边界检查。

## 引用

浏览器

```HTML
<script type="importmap">
  {
    "imports": {
      "@jyostudio/io": "https://unpkg.com/@jyostudio/io/dist/index.js",
      "@jyostudio/io/": "https://unpkg.com/@jyostudio/io/",
      "@jyostudio/list": "https://unpkg.com/@jyostudio/list/dist/list.js",
      "@jyostudio/enum": "https://unpkg.com/@jyostudio/enum/dist/index.js",
      "@jyostudio/overload": "https://unpkg.com/@jyostudio/overload/dist/index.js",
      "@jyostudio/overload/decorator": "https://unpkg.com/@jyostudio/overload/dist/decorator.js",
      "@jyostudio/text": "https://unpkg.com/@jyostudio/text/dist/index.js",
      "@jyostudio/text/": "https://unpkg.com/@jyostudio/text/"
    }
  }
</script>
```

Node.js

```bash
npm install @jyostudio/io
```

根据环境引用后，用法完全一致，不需要在使用时区分引用地址和方式。

### 单独引用功能模块

如果你只需要使用其中的某个模块，可以直接引用 `dist` 目录下的对应文件，以减小体积。

**Node.js / 构建工具:**

```javascript
import BinaryReader from "@jyostudio/io/dist/binary-reader.js";
import Path from "@jyostudio/io/dist/path.js";
```

**浏览器 (CDN):**

先在页面中配置上面的 `importmap`，再引用模块：

```javascript
import BinaryReader from "@jyostudio/io/dist/binary-reader.js";
```

## 兼容性

发布产物为 ESM，使用 ES2020 语法目标构建，运行时依赖原生 `BigInt`（`BinaryReader`/`BinaryWriter` 的 64 位整数方法）以及 `Symbol.dispose`（缺失时入口会注入同名 Symbol 兜底）。

- **Node.js**：要求 `>=20.16`（`process.getBuiltinModule`、`Symbol.asyncDispose` 等能力）；开发与测试环境为 Node.js 22+。
- **浏览器**：需要支持 ES2020、`BigInt`、`Symbol.dispose` 的现代浏览器。使用 `SharedArrayBuffer`（`UnmanagedMemoryStream`、`MemoryMappedFile`）时页面需启用跨源隔离（COOP/COEP）。
- **TypeScript**：包的声明文件支持 `moduleResolution: "NodeNext"` 与 `"bundler"`；请将 `lib` 设为 `ESNext`（或至少包含 `ESNext.Disposable`），并让 `module`/`moduleResolution` 与项目的 ESM 设置一致。使用 Node.js API 时请安装 `@types/node`（本库不把它作为运行时依赖）。
- **CJS**：仅提供 ESM；CommonJS 项目请使用动态 `import()` 或由打包器转换。

运行 `npm test` 会执行类型检查、重建产物、运行 Node 测试并构建浏览器测试 bundle；浏览器用例可通过 `test/index.html` 手动执行。

## 用法

### MemoryStream

内存流，用于在内存中读写数据。

```typescript
import { MemoryStream, SeekOrigin } from "@jyostudio/io";

// 创建一个内存流
const stream = new MemoryStream();

// 写入数据
const data = new Uint8Array([1, 2, 3, 4, 5]);
stream.write(data, 0, data.length);

// 移动位置到开头
stream.seek(0, SeekOrigin.begin);

// 读取数据
const buffer = new Uint8Array(5);
const bytesRead = stream.read(buffer, 0, 5);

console.log(buffer); // Uint8Array(5) [ 1, 2, 3, 4, 5 ]

// 获取内部缓冲区
const internalBuffer = stream.toArray();
// 可公开时零拷贝查看：tryGetBuffer() / getBuffer(publiclyVisible?)
const info = stream.tryGetBuffer(); // { buffer, offset, count } | null
```

### BinaryWriter

用于将基本数据类型以二进制形式写入流。

```typescript
import { MemoryStream, BinaryWriter } from "@jyostudio/io";

const stream = new MemoryStream();
const writer = new BinaryWriter(stream);

// 写入各种类型的数据
writer.writeBoolean(true);
writer.writeInt32(12345);
writer.writeString("Hello World");
writer.writeDouble(3.14159);

// 获取流中的数据
const data = stream.toArray();
```

### BinaryReader

用于从流中读取二进制数据为基本数据类型。

```typescript
import { MemoryStream, BinaryWriter, BinaryReader, SeekOrigin } from "@jyostudio/io";

const stream = new MemoryStream();
const writer = new BinaryWriter(stream);
writer.writeInt32(42);
writer.writeString("Test");

// 重置流位置
stream.seek(0, SeekOrigin.begin);

const reader = new BinaryReader(stream);

// 按顺序读取数据
const num = reader.readInt32();
const str = reader.readString();

console.log(num); // 42
console.log(str); // "Test"
```

### Stream 异步、取消与统一适配

`Stream` 提供统一的异步/取消能力；适配接口不区分 Web 与 Node，函数内部自动识别 `ReadableStream`/`WritableStream`、Node `Readable`/`Writable`、异步迭代器或内存数据。

```typescript
import { MemoryStream, Stream } from "@jyostudio/io";

const source = Stream.from(readable); // Web ReadableStream / Node Readable / AsyncIterable / Uint8Array...
const bounded = Stream.from(readable, { bufferSize: 16 * 1024 }); // 异步源单次内部缓存上限（默认 81920）
await source.pipeTo(writable);         // Stream / Web WritableStream / Node Writable

// 标准异步迭代（Web 与 Node 通用）
for await (const chunk of source.toAsyncIterable()) {
    // chunk: Uint8Array
}

const destination = new MemoryStream();
await source.copyToAsync(destination);

const buffer = new Uint8Array(16);
source.readExactly(buffer, 0, 16);
await source.readExactlyAsync(buffer, 0, 16);
const n = source.readAtLeast(buffer, 0, 16, 8);

// 取消
const controller = new AbortController();
await source.readAsync(buffer, 0, 16, controller.signal);

// 显式释放（closeAsync 存在时会自动调用）
await source[Symbol.asyncDispose]();

// 同步串行化包装：并发 readAsync/writeAsync 会排队执行
const locked = Stream.synchronized(source);

// 双向流自动适配（Web TransformStream / Node Duplex）
const duplex = Stream.from(transformOrDuplex);
await duplex.writeAsync(bytes, 0, bytes.length);
const reply = await duplex.readAsync(buffer, 0, buffer.length);
```

### Path

提供对包含文件或目录路径信息的 String 实例执行操作的方法。这些操作是以跨平台的方式执行的。

```typescript
import { Path } from "@jyostudio/io";

// 合并路径
const fullPath = Path.combine("folder", "subfolder", "file.txt");
// 输出: folder\subfolder\file.txt (Windows) 或 folder/subfolder/file.txt (Linux/macOS)

// 获取文件名
const fileName = Path.getFileName("/path/to/file.txt"); // file.txt

// 获取扩展名
const ext = Path.getExtension("file.txt"); // .txt

// 获取不带扩展名的文件名
const name = Path.getFileNameWithoutExtension("file.txt"); // file

// 获取目录名
const dir = Path.getDirectoryName("/path/to/file.txt"); // /path/to

// 更改扩展名
const newPath = Path.changeExtension("file.txt", ".md"); // file.md
```

### StringWriter

用于将信息写入字符串。底层使用 `StringBuilder`。

```typescript
import { StringWriter } from "@jyostudio/io";

const writer = new StringWriter();
writer.write("Hello");
writer.write(" ");
writer.write("World");
writer.write(123);

console.log(writer.toString()); // "Hello World123"
```

### StringReader

用于从字符串中读取字符。

```typescript
import { StringReader } from "@jyostudio/io";

const reader = new StringReader("Line1\nLine2");

const line1 = reader.readLine(); // "Line1"
const line2 = reader.readLine(); // "Line2"
const line3 = reader.readLine(); // null
```

### FileStream / FileMode / FileAccess

`FileStream.open()` 自动识别文件路径/URL、`Blob`/`File`、`FileSystemFileHandle` 与 OPFS `FileSystemSyncAccessHandle`，无需按平台区分。路径也可传入构造函数进行同步随机访问。

```typescript
import { FileStream, FileMode, FileAccess, SeekOrigin } from "@jyostudio/io";

// Node.js（同步随机访问）
const fs = new FileStream("data.bin", FileMode.openOrCreate, FileAccess.readWrite);
fs.seek(0, SeekOrigin.begin);
fs.write(new Uint8Array([1, 2, 3]), 0, 3);
fs.flush();
fs.close();

// Web File（只读）
const webFile = await FileStream.open(file); // file: File
const buffer = new Uint8Array(webFile.length);
webFile.read(buffer, 0, buffer.length);

// Web FileSystemFileHandle（可写）
const handleStream = await FileStream.open(handle, { access: FileAccess.readWrite });
handleStream.write(new Uint8Array([1, 2]), 0, 2);
await handleStream.closeAsync();

// 同一入口在 Node.js 中也接受路径
const nodeStream = await FileStream.open("data.bin", { mode: FileMode.open, access: FileAccess.read });
```

### NetworkStream

基于 WebSocket 的字节流。同步 `read()` 只消费已缓冲消息；等待网络数据请使用 `readAsync()`。

`NetworkStream` 与 `PipeStream` 按 `segmentSize`（默认 16 KiB）分段存储。`maxBufferSize`（默认 4 MiB）分别限制未读数据（含 Blob 预留）、待写快照和可观测的底层发送积压，不是进程总内存上限。接收溢出时清空队列、断开连接并向读取者报告错误。需要更大单条消息时请预先调大上限。

默认发送高水位为 1 MiB（不超过上限），低水位为高水位的四分之一。遇到背压时 `write()` 抛错，`writeAsync()` 排队；`maxPendingReads`、`maxPendingWrites` 默认各为 16。建议逐次 `await` 写入，并监控 `bufferedBytes`、`bufferedWriteBytes`、`pendingReads` 和 `pendingWrites`。超时、取消撤回的是仍在等待的操作，不回滚已经完成的传输。对端正常关闭时可排空剩余数据；本地关闭直接清空缓冲并移除监听器。

文件快照可设置 `maxSnapshotBytes`，解压流可设置 `maxOutputBytes`，文本 `readLine` / `readToEnd` 可指定最大 UTF-16 码元数。这些可选限制应按业务数据规模配置。`MemoryStream` 是可定位的存储，并非消费队列；仍被调用方持有的公开视图、归档输出卷也会保留底层数据。执行 `npm run test:memory` 可重建并运行带 GC 的 Node 压力回归。

```typescript
import { NetworkStream } from "@jyostudio/io";

const stream = await NetworkStream.connect("wss://example.com/ws");
stream.write(new Uint8Array([1, 2, 3]), 0, 3);
const data = await stream.readAsync(new Uint8Array(1024), 0, 1024); // Uint8Array 切片
stream.close();
```

### PipeStream

基于 `MessagePort` / Worker 的消息通道字节流，适用于 Web Worker 与 Node `worker_threads`。两端默认通过消费确认（ACK）实施背压。对接不理解控制消息的原始端点时，显式设置 `highWaterMark: 0` 关闭 ACK；此时无法观测或限制宿主的发送队列，应用需自行控制发送速率。

```typescript
import { PipeStream } from "@jyostudio/io";

const [client, server] = PipeStream.createPair();
client.write(new Uint8Array([1, 2, 3]), 0, 3);
const chunk = await server.readAsync(new Uint8Array(16), 0, 16);
client.close();
server.close();

// 也可以直接包装 Worker 或 self（Worker 全局作用域）
const workerStream = new PipeStream(worker, { highWaterMark: 0 }); // 对接非 PipeStream 的原始端点

// 协作式背压
const [writer, reader] = PipeStream.createPair({ highWaterMark: 64 * 1024 });
await writer.writeAsync(chunk, 0, chunk.length);

// 读写超时（毫秒，-1 表示无限）与所有权转移
writer.readTimeout = 5000;
writer.writeTimeout = 5000;
const [sender, receiver] = PipeStream.createPair({ transferBuffer: true });
```

### BufferedStream

为底层流增加读写缓冲，支持 `flush()`、切换读写模式以及保留底层流打开。

```typescript
import { BufferedStream, MemoryStream } from "@jyostudio/io";

const base = new MemoryStream();
const buffered = new BufferedStream(base, 4096, true);
buffered.write(new Uint8Array([1, 2, 3]), 0, 3);
buffered.flush();
buffered.close();
```

### CryptoStream

`CryptoStream` 支持自定义同步或异步 `CryptoTransform`，并内置纯 TypeScript 原生实现的 .NET 对称加密算法（跨 Web 与 Node.js 行为一致，不依赖平台 crypto API）：`Aes`（128/192/256 位密钥）、`DES`、`TripleDES`（2-key/3-key）、`RC2` 与可变块大小的 `Rijndael`（128/192/256 位块）。支持 `CBC`、`ECB`、`CFB`（`feedbackSize` 可配置，默认 8 位）、`OFB`、`CTR`、`CTS` 模式，以及 `None`、`PKCS7`、`Zeros`、`ANSIX923`、`ISO10126` 填充；对称转换器逐块流式输出。

```typescript
import { Aes, CipherMode, CryptoStream, CryptoStreamMode, MemoryStream, PaddingMode } from "@jyostudio/io";

// 统一的原生工厂：适用 Web 与 Node.js
const encrypted = new MemoryStream();
const writer = CryptoStream.create(encrypted, CryptoStreamMode.write, "AES", {
    key, iv,
    mode: CipherMode.cbc,
    padding: PaddingMode.pkcs7,
    leaveOpen: true
});
writer.write(plainBytes, 0, plainBytes.length);
writer.flushFinalBlock();

// 解密：algorithm 也可以是 "DES"、"TripleDES"、"RC2"
const reader = CryptoStream.create(new MemoryStream(Uint8Array.from(encrypted.toArray())), CryptoStreamMode.read, "AES", { key, iv, leaveOpen: true });
const plain = new Uint8Array(plainBytes.length);
reader.read(plain, 0, plain.length);

// 也可以使用算法实例（对应 .NET 的 CreateEncryptor/CreateDecryptor）
const aes = new Aes();
aes.key = key;
aes.iv = iv;
aes.mode = CipherMode.cbc;
aes.padding = PaddingMode.pkcs7;
const instanceWriter = new CryptoStream(targetStream, aes.createEncryptor(), CryptoStreamMode.write);
```

#### 哈希、HMAC、密钥派生与 AEAD

同样为纯 TypeScript 原生实现，全部跨平台：

```typescript
import {
    MD5, SHA1, SHA256, SHA384, SHA512,
    HMACSHA256, Rfc2898DeriveBytes, pbkdf2,
    AesGcm, AesCcm, ChaCha20Poly1305
} from "@jyostudio/io";

const digest = new SHA256().computeHash(data);
const mac = new HMACSHA256(key).computeHash(data);
const derived = pbkdf2("password", salt, 100_000, 32, "SHA-256");
const { ciphertext, tag } = AesGcm.encrypt(key, nonce, plaintext, aad);
const restored = AesGcm.decrypt(key, nonce, ciphertext, tag, aad);
```

`HashAlgorithm` 及其子类（MD5/SHA1/SHA2/SHA3/HMAC）实现 `CryptoTransform`，可直接用于 `CryptoStream`。还提供：

- `SHA3_256`、`SHA3_384`、`SHA3_512`、`SHAKE128`、`SHAKE256`
- `MACTripleDES`（兼容 .NET 默认零填充语义）

#### 非对称算法

提供 `RSA`、`DSA`、`ECDsa` 与 `ECDiffieHellman`，支持 P-224、P-256、P-384、P-521。P-224、MD2、DES 和 RC2 仅用于旧数据兼容。生成密钥、盐和 IV 需要 `crypto.getRandomValues`；不可用或调用失败时抛错，不使用弱随机数。导出 RSA 私钥为 PKCS#1/8 时应保留完整 CRT 参数；只有 n/e/d 的对象不支持这个导出格式。

`verifyCertificateChain([leaf, ...intermediates], trustedRoot, { now, maxDepth })` 接收 DER 字节或 PEM，要求调用方独立指定自签名信任根。验证签名、时间、CA 权限和路径长度；签发者名称使用 DER 精确比较。支持 RSA PKCS#1 v1.5、ECDSA（SHA-256/384/512）和 DSA SHA-256。无法处理的关键扩展或算法抛错。此接口不执行主机名、用途、撤销或系统信任库检查。仅提取公钥不等于验证证书。

需要自行实现证书策略时，可使用可组合基础能力：`parseCertificate` 返回原始扩展、SPKI 与公钥 BIT STRING；`decodeBasicConstraints`、`decodeKeyUsage`、`decodeExtendedKeyUsage`、`decodeSubjectAltName` 解析扩展；`parseDistinguishedName`、`matchDistinguishedName` 与 `getCertificatePublicKeyHash` 提供名称和公钥哈希；`verifyCertificateSignature` 仅校验单级签名；`buildCertificatePath` 按候选池构建叶到根的路径但不判断信任、撤销或主机名。调用方可基于这些结果实现系统信任库、吊销查询或域名规则。

```typescript
import { RSA, ECDsa, ECDiffieHellman } from "@jyostudio/io";

const rsa = new RSA(2048);
const encrypted = rsa.encrypt(data); // OAEP-SHA-256
const decrypted = rsa.decrypt(encrypted);
const signature = rsa.sign(data);
const valid = rsa.verify(data, signature);

// PEM/DER 统一编解码（支持 RSA/DSA/EC，PKCS#1/PKCS#8/SPKI/SEC1 以及加密 PKCS#8）
import { exportPrivateKeyPem, importKeyPem, importKeyDer } from "@jyostudio/io";
const pem = exportPrivateKeyPem(rsa, "pkcs8", { passphrase: "secret" });
const imported = importKeyPem(pem, { passphrase: "secret" }); // { type, key, format, encrypted }
```

完整密钥格式支持还包括：传统 `DSA PRIVATE KEY`、多块 PEM（如 `EC PARAMETERS` + `EC PRIVATE KEY`）、`CERTIFICATE` / `TRUSTED CERTIFICATE` 公钥提取、PKCS#8 version 1/attributes/publicKey、多素数 RSA 解析与组件/字节/JWK 持久化往返、传统 OpenSSL `Proc-Type`/`DEK-Info` 加密（AES-128/192/256-CBC、DES-EDE3-CBC、RC2-CBC，EVP_BytesToKey MD5/SHA1）、PBES1（PKCS#5 v1.5 与 PKCS#12 PBE）、PBES2（PBKDF2 或 scrypt KDF；AES-128/192/256-CBC、DES-EDE3-CBC、RC2-CBC）、PBKDF2 PRF HMAC-SHA1/256/384/512、DSA/通用 JWK 导入导出。

### GZipStream / DeflateStream / ZLibStream / BrotliStream / CompressionMode

使用纯 TypeScript 原生实现的流式 GZip / Deflate / ZLib / Brotli 编解码器（不依赖第三方压缩库）。`BrotliStream` 支持惰性 LZ77、跨元块滑动窗口、静态字典匹配、`quality` 0–11 与 `lgwin` 10–24，压缩输出标准合法且质量单调不增。`DeflateStream` 使用原始 DEFLATE（RFC 1951），`ZLibStream` 使用 RFC 1950，`GZipStream` 使用 RFC 1952，`BrotliStream` 使用 RFC 7932。写入时立即输出压缩块并支持 `flush()` 后继续写入；解压时按需增量读取底层流。`GZipStream` 支持 mtime/filename/comment/extra/headerCrc 等头部元数据（通过选项传入，解压后由 `metadata`/`header` 读取）以及多成员 GZip。三个 Deflate/GZip/ZLib 流支持 `CompressionLevel` 选项（`none`/`fastest`/`optimal`/`smallestSize`）。**限制**：`ZLibStream` 解压会拒绝带预设字典（FDICT）的流并抛出明确错误；`BrotliStream` 内置 RFC 7932 静态字典，不支持外部自定义字典。

```typescript
import { BrotliStream, CompressionMode, DeflateStream, GZipStream, ZLibStream, MemoryStream } from "@jyostudio/io";

const compressed = new MemoryStream();
const gzip = new GZipStream(compressed, CompressionMode.compress, true);
gzip.write(bytes, 0, bytes.length);
gzip.close(); // 写入压缩尾部

const gunzip = new GZipStream(new MemoryStream(Uint8Array.from(compressed.toArray())), CompressionMode.decompress, true);
const restored = new Uint8Array(bytes.length);
gunzip.readExactly(restored);
gunzip.close();

const zlibCompressed = new MemoryStream();
const zlib = new ZLibStream(zlibCompressed, CompressionMode.compress, true);
zlib.write(bytes, 0, bytes.length);
zlib.close();

const brotli = new BrotliStream(brotliTarget, CompressionMode.compress, true);
brotli.write(bytes, 0, bytes.length);
brotli.close();

// 原生 ZIP 容器（Store/Deflate、ZIP64、分卷与 ZipCrypto/WinZip AES 加密；Create/Read 支持流式与未知 extra 保留）
import { ZipArchive, ZipArchiveMode } from "@jyostudio/io";
const archive = new ZipArchive(zipStream, ZipArchiveMode.create, true);
archive.addEntry("hello.txt", "Hello ZIP", { level: "optimal" });
archive.close();

const encrypted = new ZipArchive(zipStream2, "create", true, { password, encryption: "aes256" });
encrypted.addEntry("secret.txt", "data", { compressionMethod: 8 });
encrypted.close();
const volumes = ZipArchive.createSplit(64 * 1024, { forceZip64: true });
volumes.addEntry("large.txt", data);
volumes.close();
const parts = volumes.volumes;
```

`ZipArchive.readSequential` 与 `readSequentialAsync` 直接从本地文件头顺序读取，不要求 `seek`。每个条目的 `data` 只能消费一次。迭代耗尽后会继续校验中央目录条目、ZIP64 EOCD、定位器、EOCD、注释长度与条目计数（可通过 `verifyCentralDirectory: false` 关闭）；提前 `break`/`return` 不会执行完整尾部校验。顺序条目只暴露本地文件头可得的元数据（如 `lastWriteTime`），**不提供**位于中央目录的条目注释；需要注释请使用随机访问的 `ZipArchive`。若本地头或中央目录声明启用中央目录加密（通用标志位 13），顺序读取会明确报错，请改用 `ZipArchive.open(..., "read", { password/privateKey })` 的随机访问模式。每个条目的 CRC、长度与认证码只在其数据读到结束时确认；验证通过前不要把输出作为可信数据发布。

```typescript
for await (const entry of ZipArchive.readSequentialAsync(source, { password })) {
    for await (const chunk of entry.data) await consume(chunk);
}
```

分卷使用输出流数组时可边写边换卷；`createSplit()` 未传目标时会保留各卷供取回。`Update` 需要可定位的输入源，并写出到可定位原地目标或独立新目标；若输入不可定位、目标与源重叠且不匹配或分卷布局不兼容，会抛出明确错误而不再静默整档缓冲。非 seekable 输入可用 `rewriteZipStream` / `rewriteZipStreamSync` 按条目顺序流式重写到新目标（支持过滤、删除与替换）。

`strong128/192/256` 支持 PKWARE SES 单密码 AES 与 X.509/RSA 证书接收者：提供 `recipients`（证书 PEM/DER 或 RSA/SPKI 公钥）时未指定加密方式默认使用 `strong256`；同时提供 `password` 与 `recipients` 时生成密码或证书组合模式。读取证书条目或更新时通过 `privateKey`/`decryptionKey` 提供 RSA 私钥。证书信任选择、吊销与主机名策略仍由调用方负责。中央目录加密通过 `encryptCentralDirectory: true` 启用（可配合 `centralDirectoryCompression`、`centralDirectoryHash`、`centralDirectoryBits`），会掩码本地文件头并写入 ZIP64 EOCD v2；加密中央目录的归档必须使用随机访问读取，顺序模式会按格式要求拒绝。证书接收者与中央目录加密并非 WinZip AES（方法 99）或传统 ZipCrypto。

### Decimal 精确读写

```typescript
import { Decimal } from "@jyostudio/io";
const value = Decimal.parse("1.234,5000", "de-DE");
writer.writeDecimal(value);
const exact = reader.readDecimal(); // Decimal，非 number
console.log(exact.toString(), exact.toRawWords());
```

需保留尾零、负零和全部 96 位系数时使用原始 16 字节或原始字。高精度十进制文本不要先转 `number`。超出可表示小数精度时按半偶舍入，整数溢出抛错。

### UnmanagedMemoryStream

直接包装 `ArrayBuffer`、`SharedArrayBuffer`、`Uint8Array` 或 `WebAssembly.Memory` 的固定容量视图，不复制底层内存。

```typescript
import { UnmanagedMemoryStream } from "@jyostudio/io";

const shared = new SharedArrayBuffer(1024);
const stream = new UnmanagedMemoryStream(shared, 0, 1024, true);
stream.write(new Uint8Array([1, 2, 3]), 0, 3);
```

### MemoryMappedFile

支持匿名/命名内存映射、`SharedArrayBuffer` 共享和 Node.js 文件映射；通过 `createViewStream()` 创建共享视图。**Node.js 文件映射说明**：当前实现是整文件读入内存快照、`flush()`/`flushAsync()` 时整文件同步回写的兼容层，并非操作系统 `mmap`；它不提供跨进程实时可见性或内存映射的按页延迟加载，`maxSnapshotBytes` 限制单个文件快照大小。大文件或需要多进程共享时请改用 `FileStream` 或 Node.js 原生映射方案。

```typescript
import { MemoryMappedFile } from "@jyostudio/io";

const map = MemoryMappedFile.createNew(1024, { shared: true });
const view = map.createViewStream();
view.write(new Uint8Array([1, 2, 3]), 0, 3);
const workerMap = MemoryMappedFile.createFromBuffer(map.buffer); // 可在 Worker 中包装同一 SharedArrayBuffer
const accessor = map.createViewAccessor(); // 类型化读写访问器
accessor.writeInt32(0, 123);
const value = accessor.readInt32(0);
map.close();

// Node.js 文件映射（flush 回写）
const fileMap = MemoryMappedFile.open("data.bin");
const fileView = fileMap.createViewStream();
fileView.write(new Uint8Array([9]), 0, 1);
fileMap.flush();
fileMap.close();
```

> 浏览器中使用 `SharedArrayBuffer` 需要页面启用跨源隔离（COOP/COEP 响应头）。

### StreamReader / StreamWriter

基于字节流的增量文本读写器，支持编码（UTF-8/16/32 专用增量边界，其他可通过 TextDecoder 识别的编码走流式解码）、BOM 检测、缓冲区与 `leaveOpen`，不再一次性加载整个底层流。`TextReader`/`TextWriter` 基类也提供异步方法，`StreamReader`/`StreamWriter` 覆盖为真正的异步增量实现。`BinaryReader`/`BinaryWriter` 新增精确精度 `Decimal`（`readDecimal()` 返回 `Decimal`，提供 `toString()`/`toNumber()`/原始 16 字节与字访问；`writeDecimal` 接受 `Decimal`/字符串/BigInt/number；字符串解析按 .NET 规则银行家舍入与 96 位/scale 28 边界校验）、`read7BitEncodedInt64`/`write7BitEncodedInt64`、`BaseStream` 与 `BinaryWriter.seek`。

```typescript
import { MemoryStream, StreamReader, StreamWriter } from "@jyostudio/io";
import UTF8Encoding from "@jyostudio/text/dist/utf8-encoding.js";

const ms = new MemoryStream();
const writer = new StreamWriter(ms, new UTF8Encoding(), 1024, true);
writer.writeLine("Hello 世界");
writer.flush();

ms.position = 0;
const reader = new StreamReader(ms, new UTF8Encoding(), true, 1024, true);
const line = reader.readLine(); // "Hello 世界"
const lineAsync = await reader.readLineAsync();
reader.close();
writer.close();
```

## 开发与验证

```bash
npm install          # 安装依赖（Node.js >= 20.16）
npm run typecheck    # 检查源码与测试类型
npm test             # 类型检查 + 重建产物 + Node 测试 + 构建浏览器测试 bundle
npm run doc          # 生成 TypeDoc API 文档
```

发布产物位于 `dist/`：根入口 `dist/index.js`（声明 `dist/index.d.ts`）之外，`dist/<模块>.js` 提供单模块入口，并与同名 `.d.ts` 配套；`package.json#exports` 只开放根入口与这些扁平入口，`dist/chunks/` 及源码树内部分目录不可作为子路径导入。

## 许可证

MIT License

Copyright (c) 2025 nivk

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
