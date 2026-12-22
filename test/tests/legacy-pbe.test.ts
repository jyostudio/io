import { describe, it, expect } from "../runner";
import { RSA } from "../../src/crypto/asymmetric/rsa";
import { MD2 } from "../../src/crypto/asymmetric/md2";
import { bytesToHex } from "../../src/crypto/asymmetric/encoding";
import {
    DerReader,
    decodePem,
    decryptPbes1Der,
    decryptPbes1Pem,
    decryptPkcs8Der,
    encryptPbes1Der,
    encryptPbes1Pem,
    encryptPkcs8Der,
    exportPrivateKeyDer,
    exportPrivateKeyPem,
    exportPublicKeyPem,
    importKeyDer,
    importKeyPem,
    type ImportedKey,
    type ImportedRsaKey
} from "../../src/crypto/asymmetric/pem";

const encoder = new TextEncoder();

function sameBytes(actual: Uint8Array, expected: Uint8Array): void {
    if (actual.length !== expected.length) {
        throw new Error(`字节长度不一致：${actual.length} !== ${expected.length}`);
    }
    for (let i = 0; i < actual.length; i++) {
        if (actual[i] !== expected[i]) throw new Error(`字节不一致（偏移 ${i}）`);
    }
}

function expectThrows(func: () => unknown): void {
    let threw = false;
    try {
        func();
    } catch {
        threw = true;
    }
    expect(threw).toBe(true);
}

function requireRsa(imported: ImportedKey): ImportedRsaKey {
    if (imported.type !== "rsa") throw new Error(`预期 RSA 密钥，实际为 ${imported.type}`);
    return imported;
}

function readAlgorithmOid(der: Uint8Array): string {
    const top = new DerReader(der).readSequence();
    const algorithm = top.readSequence();
    return algorithm.readObjectIdentifier();
}

interface InspectedRc2Pbes2 {
    readonly kdfOid: string;
    readonly keyLength: number | null;
    readonly rc2Version: number | null;
    readonly iv: Uint8Array;
}

function inspectRc2Pbes2(der: Uint8Array): InspectedRc2Pbes2 {
    const top = new DerReader(der).readSequence();
    const algorithm = top.readSequence();
    expect(algorithm.readObjectIdentifier()).toBe("1.2.840.113549.1.5.13");
    const pbes2Params = algorithm.readSequence();

    const kdf = pbes2Params.readSequence();
    const kdfOid = kdf.readObjectIdentifier();
    const kdfParams = kdf.readSequence();
    let keyLength: number | null = null;
    if (kdfOid === "1.2.840.113549.1.5.12") {
        kdfParams.readOctetString();
        kdfParams.readInteger();
        if (kdfParams.hasMore() && kdfParams.peekTag() === 0x02) {
            keyLength = Number(kdfParams.readInteger());
        }
    } else if (kdfOid === "1.3.6.1.4.1.11591.4.11") {
        kdfParams.readOctetString();
        kdfParams.readInteger();
        kdfParams.readInteger();
        kdfParams.readInteger();
        if (kdfParams.hasMore() && kdfParams.peekTag() === 0x02) {
            keyLength = Number(kdfParams.readInteger());
        }
    } else {
        throw new Error(`意外的 PBES2 KDF OID：${kdfOid}`);
    }

    const encryptionScheme = pbes2Params.readSequence();
    expect(encryptionScheme.readObjectIdentifier()).toBe("1.2.840.113549.3.2");
    const rc2Params = encryptionScheme.readSequence();
    let rc2Version: number | null = null;
    if (rc2Params.hasMore() && rc2Params.peekTag() === 0x02) {
        rc2Version = Number(rc2Params.readInteger());
    }
    const iv = rc2Params.readOctetString();
    rc2Params.expectEnd();
    return { kdfOid, keyLength, rc2Version, iv };
}

const MD2_PBE_DES_PEM = `-----BEGIN ENCRYPTED PRIVATE KEY-----
MIICoTAbBgkqhkiG9w0BBQEwDgQIABEiM0RVZncCAgQABIICgD7dGFWaFC78z3SF
QdbB34cxDO71sRekHuopBKE067DK+LT6cd+slqkBvFSlwLSmel73w+dHSiGDMf+m
NjYQcE8YKPwUKYtE9iHRon06hj3asRFWHGxHVcjvQSONSOw9J+gjnk/PnmRzwT6w
dCTt/xtCyPCBagLTlu51v8zcFwXxSmGRvh42KQ0hzKFpxPSLqMrCLX6e/Z9LACiu
o+jSUBD/rjkQm0qhFv5VLdMJt7RTPFxJ72PH4CBIeWRhfTSkd540YqHi5HdXpqqs
bfZuxAKH8xbD4VeVYtMAB4we65WO43rWb+RU2/fzeJkMGd15IycBWDJ/4PXYh168
2GhMbA4jriXR7OGBBMazzcVYtdLMYPhhN9WkenOAo+r1hxdPLa4XVuFbysE3uAqk
AXa36Hocpg46vZ1vPY1MlUUM5r/4rECZtAHXZ7y7ewGAguKP7LHWUHgur/nPl3RO
GATK2bK9V1oPKXou+rgTqiNOvYDxMaVIwkVfm/68xv0/vRPmiNh7Xk+sUV2DTVRl
+tZuksgzEXDDBIus5klEpg3KRJlCCv52joYzLvvm1aj2M44SgVF5PD6glCuyqfOh
sC9Ope8C762JibhQFqKlcKKLC0ZOqd7uPbWp22uL81t8L+YfaDt6dAh20hODtE15
/oh7FRrODG3AAbJKzktRbl5ipSrrhIttghM+YMdGcIwagyaBrvPagiDQXTnPgVl1
gJuOK8ceuJJSNASM/nKGOzMFLTEe8sLd3XO7nm1U+9jOIAPtglVFrbAQAUUQ0A7x
eD01MGxw2eiviB4nPt3+B81AKT4YjClhAPkCrMj/GuPdBWDUMPtnxXUswROBsutj
LTsAITs=
-----END ENCRYPTED PRIVATE KEY-----
`;

const MD2_PBE_RC2_PEM = `-----BEGIN ENCRYPTED PRIVATE KEY-----
MIICoTAbBgkqhkiG9w0BBQQwDgQIABEiM0RVZncCAgQABIICgCxz3UgqxyizwVZ9
MR+ygYThH77lkep5E844MqFkne1htuNxOpTfj3oFPAQDZrNiXfyyFgXUh0AhkJMf
LhtRao3nET8BkOd7D6+N9Q11f9tBFFFmjaGn0P+x4WSbw33UQrBWF69WRLYaAI/G
UDU0u5+HXqL6xDJGSEcfV3x0CFxbDy6pB2npOh0Iokkr84SttOFONp7G/nULOxVv
GGpzPG9jx5aVzMsj439lpvZt1PnYBPrp06LDDfoqrZUNADHWH5XM0WU5Ewv3RTzV
/oklkrrncuvgxrXOEV3IDu2UjN0PxifaJ+X+CQ2WtOFJvPFrT5i4eiz6EenfhXAo
kQbf9YLPTJC5YvL8rryxDrGmhzf/+JUscQmqmGaFrMIGbfxZ34Iw9Y/de0CO77kv
6oK5CSq9I/ST+AJ8oPbMydpOvdFm72TF291odPCru9rvwcp54RMw1Ts+sL/oJlgc
FiRwibPG1EP13uUqdA8fHz/cn/cQsR3HmvE9ECFSRGChPNCDhHb76t25Zqmt+p1q
rh9KpRXHqM4zh2Nqw9VGP6cMv5vxriShOetd2djB36XFTgD6exYGoQPB9Z99MFmx
CvyXMckHOZw+RkHFreeLIjwbFiKV2FYHiKZWATmlCMfKHaHMUSRoqc5ovR/Ojq1M
FEQ+lALGAU9JXc+WQJ+0OkWwQLDyLhpCXDLihyPvYt9KaRHO8++yG5+UkomGmRoG
06DxnYXPgD89waIdx1oNZSUIazkIe1tZI/uRQocqueAkaCPuD/DiSdx6d+eTRWPQ
LimBAKx89+9lEEGzAlBSYuG9sFYYGZfJlfJ/BO274SOUNQGCaiWMgIEaTMkLGc5e
qMjYvXU=
-----END ENCRYPTED PRIVATE KEY-----
`;

const RC2_PBES2_40_PEM = `-----BEGIN ENCRYPTED PRIVATE KEY-----
MIIC3TBXBgkqhkiG9w0BBQ0wSjAsBgkqhkiG9w0BBQwwHwQIABEiM0RVZncCAgQA
AgEFMAwGCCqGSIb3DQIJBQAwGgYIKoZIhvcNAwIwDgICAKAECIiZqrvM3e7/BIIC
gDIHBHxXc7ZVol7RvC3vRBZkrZjE6U3bOu6aoMAPw1n2JZdNpV3OwpsdbbjzKELe
TMZE4ZqZf7XUK1rzfbRfAZNh35at6MsK4wUyCWGrpUe/G7ROg6Au9mmrdrHA59oO
dnQCkeEkAZ4YPahQi08IMc1iawQEOwEkXqcSZZsAOLf30slyOH0vOpAj6OF5pTTB
xqQHXgR2hRV9ONsJE36cD2bY8eeZUNcDSCrWTSvkszGddEGR6vRQxrMMTSxsWL3d
GMCz/FM+LKRIxzrC7WvOnHF4q7NKb1AYqfgjluiatvgbEqJba2x/lODNp2Su/Sjh
wBLjzqsiDE6+OUSvvTtMT/2HA0ave0Ihpl3YaRr/Q+maVXqBlG4aCsCgFoqaRM1m
OQ/whpMuAZdVGWmkYbIISArhLYRE1HnE5/+r95DYVBSii+aRgi+L0hK7g5CZ7jEh
uzmIQOzx6nhaPiDG7gsfDmAkYOnRFnpYMfs7c/FN33IJAopYrqcgsG4vrIpfJD8k
FxD1A+U2MUowoZ+AnxROYl0Bt+M4uH1hw+xP1S6FgJHrijpZD09qzjU0Tdnboa4N
aiPpf0NceNj6XVrV+V1UcpMD8cK2h2syzRMTTtMqXEwGgzQWUGraRLTkPY50J/ra
UIQwmu5dBjBDw/YbM7O0tRRPQ0K/E7FPaJTd6WdwNJtYKf9CvXrPAo4JOMpKp2qp
VGhyyHIvVcGCEBDUIcDrXHSFR1XPCj3EfPc49c3F2ulV2+0US4xJNfoxpfQeJp58
AluqUig06uGQdB1auyEmugAg2hHMvNQTdm8XvfCOPrU2aAlz8VoOXSrQOeflIvPa
zMQNbX3y0j+EqdpuRjORwSc=
-----END ENCRYPTED PRIVATE KEY-----
`;

const RC2_PBES2_64_PEM = `-----BEGIN ENCRYPTED PRIVATE KEY-----
MIIC3DBWBgkqhkiG9w0BBQ0wSTAsBgkqhkiG9w0BBQwwHwQIESIzRFVmd4gCAgQA
AgEIMAwGCCqGSIb3DQIJBQAwGQYIKoZIhvcNAwIwDQIBeAQImaq7zN3u/wAEggKA
fkOgolmrArVq9bmgqgQjSegzF7hDT0G0JWTqZ3T6ntI/EXo6oma/febDspMucZfU
NKouCdML+j/CY14+FmllcPytbxLVBN1VXud0/dDqfpJeOFN0tpw+NPJHGk3uMVXP
cxSOsC57bwaT0pqM4HGCAnCKqDyy/lMqv2v3/KQnwkX6coNVRDNhcB7ofutvvst4
3XaRwesb4cghdIx24FAo+NJ3pWSMpWXp50l/yIdYFlust2QIVrLWL/RFSAfJVVlx
gA7PCbZSMGUUnvB6mt5g+Iee9tZuueJ/AoQU0yFetBWIytq+5Mx5JEoX6hAFreDO
3t8VZpYfVJ6hrKE2e1n5wSSa8Ha73zJZdsMlnY1pllmcuQm5fhi3v+rS4825pnUJ
MvtokL8eLgap8vC9I4PHXiVqCneIgiSa8dwfRXa4tehuDOfGrGcWyVLUBWNMk2LO
4Ax2LvS4Aor3w1wJos/3qGihb7atrORPcJV0CzCqRmsbTVbyXxY1cTIrWIG4P3Jd
LaQ/5IO8G6eJXBVy2Ly0q9qwbkajp9lIeruPMX5gf1LMpfsQNPy4H41ClII+HBB8
44grr/OafuNTa3ya66JEffpb1N+WStAbw03tPbAmbJMz9CWujEUTr3RCVE8P4s91
eizBynMcS/V/GZyNk5nkHg4QkvXHRzI61pycWxd8zo0dnq8sRKliSbnvnz+//bwI
VqpvkvHi4GAxSirbhHJchHpaZCRnrsaXOsPt4kkeiHoDRQTakVCEyOzDGTTC0kd0
1QxvsX+zrqjNWst347eP+Rly+3wdEKSmHikB7Z7CAsUL3X5bNSuzRadWrAx+JTDt
udZIEMTIKVvQ3Q++McD0Xg==
-----END ENCRYPTED PRIVATE KEY-----
`;

const RC2_PBES2_128_PEM = `-----BEGIN ENCRYPTED PRIVATE KEY-----
MIIC3DBWBgkqhkiG9w0BBQ0wSTAsBgkqhkiG9w0BBQwwHwQIIjNEVWZ3iJkCAgQA
AgEQMAwGCCqGSIb3DQIJBQAwGQYIKoZIhvcNAwIwDQIBOgQIqrvM3e7/ABEEggKA
xOxk9HhiYa3kfF1DgrNVSe+6BGmSGM8Kr0dv7k5AsY1mRPqeCbjrIbgxb77lb6AE
l2OYyfiseoEoAitI1UpQUeb1xOIwF5M7xIHRR83pZepPIaio/rqHw911iMMeLwWR
fcDj6hhplmER+QCqMc3+PX/Uu3ffgMqxN8BuYrhKTqRrMYyjn+/pDwL2hl/+IL2G
XtyQUgpwHwbAMFJ8e+noKZMdM4YceTYfDH3B4oYaJEyIyyVbzD3a/iHkvSy8Nlf6
/+0kg90yuEn4gpvep00N9Wzwj1AEbAYns5aF4Z1JbTRDfbBwALc/aziirgChVt6y
/iYBVmBq0sy1HogdviBGU20LN37XTUuFeuSWzWf0ArrKJDsxzP/OAitrbKfKmBbQ
duRFntm3Ep1xj1uVfeLdq/pGLPtTJ8z6+ja0j6O6+/Ib9bvvBSVDLaFzPLOHglbi
yAAL85osme6qMss6/5GiPizywjr8vahb9AaUZ44aFnmBNd/HLsmGWJpzkh0MD/JC
eKDHN2zltRajn37lLy/j5h8uMF46DuD8QluUfIGunUzaeS4kenZBiWm8rlNcf8g5
HwQ0SA+8nadr91S2QBNHmeUYZlWUAH/zB8Q+CNU7GVQJ5HYHGyr4snGXNdHiTi/E
HlM51gzux68eXsIouvX2SgnyQGSRSgHrZRuXRy1gHY8rXlk6TvIFbuNXi2DLGaAQ
Qbe5UVLOgYbbVE+QEdoktO5MIlEnBozobUU/KN7YBdzLT7DpCb1nXlv7JafSFoZN
QfupD+Xm2ckOhB7MyU6VQqOLhmd4IzEVp7nBh1knoewfcBhPFIzr5S+P9U6pJaZD
sjjBiIFXe6m6gN42hF9a1A==
-----END ENCRYPTED PRIVATE KEY-----
`;

const RC2_SCRYPT_PBES2_40_PEM = `-----BEGIN ENCRYPTED PRIVATE KEY-----
MIIC1DBOBgkqhkiG9w0BBQ0wQTAjBgkrBgEEAdpHBAswFgQIM0RVZneImaoCAUAC
AQICAQECAQUwGgYIKoZIhvcNAwIwDgICAKAECLvM3e7/ABEiBIICgI+dLUU34IBB
LhSgABRdrF2foazvQOYzNjgAkWXBla8aNVzTjzcE8bj61eOYf8qW9mLCJhtyiy2P
FMAwUlwF3iIW76fiyYRBJpO3iOjDlD2kxWjP+VMoW800ATKw+lzF+KqPWaK95EMr
GV65BKKOFbR04E1hOmHvuK4/G63GceF9j+P7ox8PxvD1L/hC3MnDBAX+mKfu5f1S
FYu65qimDDObs/kaACNtWHlMj4FFQ/zo/nCMgVjgHSggXF/jxLuQnwySyKGouxgd
7EgdHc3Gehd8KIWnHdGf6+hDG+YRv0ycj8gg3LkrNxzZAOfKQubqjuLjUG+oJNcy
gj0quJlmTZBogWTLgnwuW/W4BETE9uCnREkrcjoluvaVGoXOJkOo5obnIcm7U7pk
KeTcE8d/UXAP758Ncy/qTi3M+7qGq5XqBxuwSePWo2iwzQExEim1pvlxm326q0gx
cSfRjNIFWiXAI6MlUviqcU1nb7Iyy056tdLmbVH1/4AylxeEL2twA3CwJ275Cmks
4VV5iE3vVqjkQ9NMic7/b9eIZb4hv4ZEMWCw7VyqvG1K9Laa25tKZ1s5qfeWw0+e
XbmYtvWw/O67MUTn2pqCrGNU5yp7guXWN9HqrRw9wGa2wrFimW+8iG8B1w4+gzL8
o5mNoqZR57HOEkWEsFWqemHdU7DcTTSlZfWv9dzGVyAsOQhSuKFDo5FflrRqQYEO
gkjq23zzvKwTu2t4kWli61KX62ovRsMbegUkUSv1rM/z6pzYcCutf/mTjJSuJClt
iImV55aP5SiUp/k0uReJV3xlMQhYRT8mQOwNQQ0v+vMsEVqa9lzIhJIIQrj29vPQ
5qb/t2uVq/s=
-----END ENCRYPTED PRIVATE KEY-----
`;

const EXPECTED_LEGACY_PUBLIC_SPKI_PEM = `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC8yGlb2SyUO3lpZP4szy49ZXag
uFkA925ea8TTxV5pM7gqLDt3bLlpnjRvg6dWvolbwb1txgD9cNwW8DA0uc4kFTsb
OoT3CNKf0SC0EkXqx/9UuedaqxN/hs4D6D+ms8cTcLwt4RrWyoyezU8kDCD+9hsO
EjNMpN3SLU/wpuoCPQIDAQAB
-----END PUBLIC KEY-----
`;

describe("MD2 与 PBES1 MD2 兼容测试", () => {
    it("MD2 应符合 RFC 1319 测试向量并支持增量摘要", () => {
        const vectors: Array<[string, string]> = [
            ["", "8350e5a3e24c153df2275c9f80692773"],
            ["a", "32ec01ec4a6dac72c0ab96fb34c0b5d1"],
            ["abc", "da853b0d3f88d99b30283a69e6ded6bb"],
            ["message digest", "ab4f496bfb2a530b219ff33031fe06b0"],
            ["abcdefghijklmnopqrstuvwxyz", "4e8ddff3650292ab5a4108c3aa47940b"],
            [
                "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789",
                "da33def2a42df13975352846c30338cd"
            ],
            [
                "12345678901234567890123456789012345678901234567890123456789012345678901234567890",
                "d5976f79d83d3a0dc9806c3c66f3efd8"
            ]
        ];
        for (const [message, expected] of vectors) {
            const digest = new MD2().computeHash(encoder.encode(message));
            expect(digest.length).toBe(16);
            expect(bytesToHex(digest)).toBe(expected);
        }
        const incremental = new MD2();
        incremental.append(encoder.encode("message "));
        incremental.append(encoder.encode("digest"));
        expect(bytesToHex(incremental.digest())).toBe("ab4f496bfb2a530b219ff33031fe06b0");
        // digest() 后自动复位，下一次空消息摘要应为 MD2("")。
        expect(bytesToHex(incremental.digest())).toBe("8350e5a3e24c153df2275c9f80692773");
    });

    it("应解密独立生成的 PBES1 MD2+DES / MD2+RC2 固件", () => {
        const fixtures: Array<[string, string, string]> = [
            ["pbeWithMD2AndDES-CBC", "1.2.840.113549.1.5.1", MD2_PBE_DES_PEM],
            ["pbeWithMD2AndRC2-CBC", "1.2.840.113549.1.5.4", MD2_PBE_RC2_PEM]
        ];
        let firstDer: Uint8Array | undefined;
        for (const [name, expectedOid, pem] of fixtures) {
            const block = decodePem(pem);
            expect(readAlgorithmOid(block.der)).toBe(expectedOid);
            const imported = requireRsa(importKeyPem(pem, { passphrase: "md2-pass" }));
            expect(imported.format).toBe("pkcs8");
            expect(imported.encrypted).toBe(true);
            expect(imported.key.hasPrivateKey).toBe(true);
            expect(exportPublicKeyPem(imported.key).trim())
                .toBe(EXPECTED_LEGACY_PUBLIC_SPKI_PEM.trim());
            const der = decryptPbes1Der(block.der, "md2-pass");
            sameBytes(decryptPkcs8Der(block.der, "md2-pass"), der);
            if (firstDer === undefined) firstDer = der;
            else sameBytes(der, firstDer);
            expectThrows(() => importKeyPem(pem));
            expectThrows(() => importKeyPem(pem, { passphrase: "wrong-pass" }));
            expectThrows(() => decryptPbes1Der(block.der, "wrong-pass"));
            expect(name.startsWith("pbeWithMD2")).toBe(true);
        }
    });

    it("应支持 PBES1 MD2 两种算法的导出、往返与错误口令拒绝", () => {
        const rsa = new RSA(1024);
        const plainPem = exportPrivateKeyPem(rsa, "pkcs8");
        const plainDer = decodePem(plainPem).der;
        const algorithms: Array<readonly [("pbeWithMD2AndDES-CBC" | "pbeWithMD2AndRC2-CBC"), string]> = [
            ["pbeWithMD2AndDES-CBC", "1.2.840.113549.1.5.1"],
            ["pbeWithMD2AndRC2-CBC", "1.2.840.113549.1.5.4"]
        ];
        for (const [algorithm, oid] of algorithms) {
            const encryptedDer = encryptPbes1Der(plainDer, "md2-pass", {
                algorithm,
                iterations: 64,
                salt: new Uint8Array(8).fill(0x27)
            });
            expect(readAlgorithmOid(encryptedDer)).toBe(oid);
            sameBytes(decryptPbes1Der(encryptedDer, "md2-pass"), plainDer);
            const imported = requireRsa(importKeyDer(encryptedDer, { passphrase: "md2-pass" }));
            expect(imported.encrypted).toBe(true);
            expect(imported.key.privateKey!.d).toBe(rsa.privateKey!.d);
            expectThrows(() => decryptPbes1Der(encryptedDer, "wrong-pass"));
            expectThrows(() => importKeyDer(encryptedDer, { passphrase: "wrong-pass" }));

            const encryptedPem = encryptPbes1Pem(plainPem, "md2-pass", { algorithm, iterations: 64 });
            expect(readAlgorithmOid(decodePem(encryptedPem).der)).toBe(oid);
            sameBytes(decodePem(decryptPbes1Pem(encryptedPem, "md2-pass")).der, plainDer);
            expect(requireRsa(importKeyPem(encryptedPem, { passphrase: "md2-pass" })).encrypted).toBe(true);
            expectThrows(() => decryptPbes1Pem(encryptedPem, "wrong-pass"));
        }
    });
});

describe("PBES2 RC2 可配置密钥长度与有效位数测试", () => {
    it("应解密独立生成的 PBES2 RC2-40 / RC2-64 / RC2-128 与 scrypt+RC2-40 固件", () => {
        const fixtures: Array<{
            name: string;
            pem: string;
            kdfOid: string;
            keyLength: number;
            version: number;
        }> = [
            {
                name: "PBKDF2 + RC2-40",
                pem: RC2_PBES2_40_PEM,
                kdfOid: "1.2.840.113549.1.5.12",
                keyLength: 5,
                version: 160
            },
            {
                name: "PBKDF2 + RC2-64",
                pem: RC2_PBES2_64_PEM,
                kdfOid: "1.2.840.113549.1.5.12",
                keyLength: 8,
                version: 120
            },
            {
                name: "PBKDF2 + RC2-128",
                pem: RC2_PBES2_128_PEM,
                kdfOid: "1.2.840.113549.1.5.12",
                keyLength: 16,
                version: 58
            },
            {
                name: "scrypt + RC2-40",
                pem: RC2_SCRYPT_PBES2_40_PEM,
                kdfOid: "1.3.6.1.4.1.11591.4.11",
                keyLength: 5,
                version: 160
            }
        ];
        for (const fixture of fixtures) {
            const block = decodePem(fixture.pem);
            const info = inspectRc2Pbes2(block.der);
            expect(info.kdfOid).toBe(fixture.kdfOid);
            expect(info.keyLength).toBe(fixture.keyLength);
            expect(info.rc2Version).toBe(fixture.version);

            const imported = requireRsa(importKeyPem(fixture.pem, { passphrase: "rc2-pass" }));
            expect(imported.encrypted).toBe(true);
            expect(imported.format).toBe("pkcs8");
            expect(exportPublicKeyPem(imported.key).trim())
                .toBe(EXPECTED_LEGACY_PUBLIC_SPKI_PEM.trim());
            expect(decryptPkcs8Der(block.der, "rc2-pass").length).toBe(633);
            expectThrows(() => importKeyPem(fixture.pem, { passphrase: "wrong-pass" }));
            expectThrows(() => decryptPkcs8Der(block.der, "wrong-pass"));
            expect(fixture.name.length > 0).toBe(true);
        }
    });

    it("应支持 PBES2 RC2 任意标准密钥长度 / 有效位数组合往返并正确编码参数", () => {
        const rsa = new RSA(1024);
        const plainPem = exportPrivateKeyPem(rsa, "pkcs8");
        const plainDer = decodePem(plainPem).der;
        const salt = new Uint8Array(8).fill(0x31);
        const iv = new Uint8Array(8).fill(0x42);
        // keyLength（字节）、effectiveKeyBits、对应的 rc2ParameterVersion（null 表示省略 = 32 位）
        const combinations: Array<readonly [number, number, number | null]> = [
            [16, 128, 58],
            [5, 40, 160],
            [8, 64, 120],
            [32, 256, 256],
            [16, 40, 160],
            [16, 32, null],
            [4, 32, null],
            [128, 1024, 1024]
        ];
        for (const [keyLength, effectiveKeyBits, version] of combinations) {
            const encryptedDer = exportPrivateKeyDer(rsa, "pkcs8", {
                passphrase: "rc2-pass",
                cipher: "rc2-cbc",
                kdf: "pbkdf2",
                iterations: 64,
                salt,
                iv,
                rc2: { keyLength, effectiveKeyBits }
            });
            const info = inspectRc2Pbes2(encryptedDer);
            expect(info.kdfOid).toBe("1.2.840.113549.1.5.12");
            expect(info.keyLength).toBe(keyLength);
            expect(info.rc2Version).toBe(version);
            expect(bytesToHex(info.iv)).toBe(bytesToHex(iv));
            sameBytes(decryptPkcs8Der(encryptedDer, "rc2-pass"), plainDer);
            const imported = requireRsa(importKeyDer(encryptedDer, { passphrase: "rc2-pass" }));
            expect(imported.encrypted).toBe(true);
            expect(imported.key.privateKey!.d).toBe(rsa.privateKey!.d);
            expectThrows(() => decryptPkcs8Der(encryptedDer, "wrong-pass"));
        }

        // scrypt + RC2-40：KDF 与 RC2 参数组合。
        const scryptDer = encryptPkcs8Der(plainDer, "rc2-pass", {
            kdf: "scrypt",
            cipher: "rc2-cbc",
            scrypt: { cost: 64, blockSize: 2, parallelization: 1 },
            salt,
            iv,
            rc2: { keyLength: 5, effectiveKeyBits: 40 }
        });
        const scryptInfo = inspectRc2Pbes2(scryptDer);
        expect(scryptInfo.kdfOid).toBe("1.3.6.1.4.1.11591.4.11");
        expect(scryptInfo.keyLength).toBe(5);
        expect(scryptInfo.rc2Version).toBe(160);
        sameBytes(decryptPkcs8Der(scryptDer, "rc2-pass"), plainDer);
        expectThrows(() => decryptPkcs8Der(scryptDer, "wrong-pass"));

        const pem = exportPrivateKeyPem(rsa, "pkcs8", {
            passphrase: "rc2-pass",
            cipher: "rc2-cbc",
            iterations: 64,
            salt,
            iv,
            rc2: { keyLength: 5, effectiveKeyBits: 40 }
        });
        const pemInfo = inspectRc2Pbes2(decodePem(pem).der);
        expect(pemInfo.keyLength).toBe(5);
        expect(pemInfo.rc2Version).toBe(160);
        expect(requireRsa(importKeyPem(pem, { passphrase: "rc2-pass" })).encrypted).toBe(true);
    });

    it("应支持 RC2 参数别名、缺省推导并拒绝无效/冲突配置", () => {
        const rsa = new RSA(1024);
        const plainDer = decodePem(exportPrivateKeyPem(rsa, "pkcs8")).der;
        const base = {
            passphrase: "rc2-pass",
            cipher: "rc2-cbc" as const,
            iterations: 32,
            salt: new Uint8Array(8).fill(1),
            iv: new Uint8Array(8).fill(2)
        };

        // 默认 16 字节 / 128 位。
        let info = inspectRc2Pbes2(encryptPkcs8Der(plainDer, "rc2-pass", base));
        expect(info.keyLength).toBe(16);
        expect(info.rc2Version).toBe(58);
        // 仅指定 keyLength=5，默认 effectiveKeyBits=keyLength*8=40。
        info = inspectRc2Pbes2(encryptPkcs8Der(plainDer, "rc2-pass", { ...base, rc2KeyLength: 5 }));
        expect(info.keyLength).toBe(5);
        expect(info.rc2Version).toBe(160);
        // 仅指定 effectiveKeyBits=64，默认 keyLength=ceil(64/8)=8。
        info = inspectRc2Pbes2(encryptPkcs8Der(plainDer, "rc2-pass", { ...base, rc2EffectiveKeyBits: 64 }));
        expect(info.keyLength).toBe(8);
        expect(info.rc2Version).toBe(120);
        // 仅指定 effectiveKeyBits=32，省略 rc2ParameterVersion，keyLength 推导为 4。
        info = inspectRc2Pbes2(encryptPkcs8Der(plainDer, "rc2-pass", {
            ...base,
            kdf: "scrypt",
            iterations: undefined,
            scrypt: { cost: 64, blockSize: 2, parallelization: 1 },
            rc2: { effectiveKeyBits: 32 }
        }));
        expect(info.kdfOid).toBe("1.3.6.1.4.1.11591.4.11");
        expect(info.keyLength).toBe(4);
        expect(info.rc2Version).toBe(null);

        const invalidOptions: any[] = [
            { ...base, cipher: "aes-256-cbc", rc2KeyLength: 5 },
            { ...base, rc2KeyLength: 0 },
            { ...base, rc2KeyLength: 129 },
            { ...base, rc2KeyLength: 1.5 },
            { ...base, rc2EffectiveKeyBits: 24 },
            { ...base, rc2EffectiveKeyBits: 192 },
            { ...base, rc2EffectiveKeyBits: 1025 },
            { ...base, rc2KeyLength: 3 },
            { ...base, rc2: { keyLength: 5, effectiveKeyBits: 24 } },
            { ...base, rc2: { keyLength: 5 }, rc2KeyLength: 8 },
            { ...base, rc2: { effectiveKeyBits: 40 }, rc2EffectiveKeyBits: 64 }
        ];
        for (const options of invalidOptions) {
            expectThrows(() => encryptPkcs8Der(plainDer, "rc2-pass", options));
        }
        // 无 passphrase 但携带 RC2 配置、legacyPem 携带 PBES2 RC2 配置都应拒绝。
        expectThrows(() => exportPrivateKeyDer(rsa, "pkcs8", { rc2KeyLength: 5 }));
        expectThrows(() => exportPrivateKeyPem(rsa, "pkcs1", {
            passphrase: "x",
            legacyPem: true,
            rc2KeyLength: 5
        }));
    });
});
