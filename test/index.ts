import { runTests } from "./runner";
import "./tests/text-binary-extras.test";
import "./tests/crypto-extras.test";
import "./tests/p521.test";
import "./tests/curve224.test";
import "./tests/certificate.test";
import "./tests/legacy-pbe.test";
import "./tests/zip-strong.test";
import "./tests/zip-strong-cert.test";
import "./tests/zip-cd-core.test";
import "./tests/zip-rewrite.test";
import "./tests/zip-ses-integration.test";
import "./tests/zip-cd-integration.test";
import "./tests/zip-split-stream.test";
import "./tests/pem-der.test";
import "./tests/zip-archive.test";
import "./tests/zip-extras.test";
import "./tests/brotli-streaming.test";
import "./tests/asymmetric.test";
import "./tests/crypto-hash-aead.test";
import "./tests/compression-streaming.test";
import "./tests/path.test";
import "./tests/memory-stream.test";
import "./tests/binary-reader.test";
import "./tests/binary-writer.test";
import "./tests/string-reader.test";
import "./tests/string-writer.test";
import "./tests/stream.test";
import "./tests/file-stream.test";
import "./tests/network-pipe.test";
import "./tests/message-memory.test";
import "./tests/buffered-memory.test";
import "./tests/compression-crypto.test";
import "./tests/stream-text.test";
import "./tests/stream-advanced.test";
import "./tests/stream-cancel.test";
import "./tests/crypto-memory.test";
import "./tests/compression-memory.test";
import "./tests/text-memory.test";
import "./tests/file-memory.test";

// 等待 DOM 加载完成
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', runTests);
} else {
    runTests();
}
