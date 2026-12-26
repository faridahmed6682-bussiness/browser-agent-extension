// Pack a .crx (CRX3) for Lemur Browser from the android zip.
// Zero dependencies: node:crypto only.
//
// The RSA keypair is generated EPHEMERALLY in memory for each pack
// (CI release) and is never written to disk, committed, or logged.
// Consequence, stated plainly: the extension ID derived from the
// public key CHANGES every release, so there is no update
// continuity — installing a new .crx is a fresh extension (remove
// the old one; settings/keys may not carry over). The .zip asset
// remains available alongside it.
//
// CRX3 layout: "Cr24" | uint32le version=3 | uint32le headerLen |
// CrxFileHeader protobuf | zip bytes.
// CrxFileHeader: field 2 (sha256_with_rsa) = AsymmetricKeyProof
//   { field 1 public_key = SubjectPublicKeyInfo DER,
//     field 2 signature = RSA PKCS#1 v1.5 SHA-256 },
//   field 10000 signed_header_data = SignedData { field 1 crx_id }.
// crx_id = first 16 bytes of SHA-256(public_key DER).
// Signed payload: "CRX3 SignedData\0" + uint32le len(signed_header_data)
//   + signed_header_data + zip bytes.
import { createHash, createPrivateKey, createPublicKey, createSign, createVerify, generateKeyPairSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

function varint(n) {
  const out = [];
  let v = BigInt(n);
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return Buffer.from(out);
}
function lenField(fieldNumber, bytes) {
  return Buffer.concat([varint((fieldNumber << 3) | 2), varint(bytes.length), bytes]);
}

export function crxIdFromPublicKey(publicKeyDer) {
  return createHash('sha256').update(publicKeyDer).digest().subarray(0, 16);
}
export function extensionIdFromCrxId(crxId) {
  // Each nibble mapped 0-15 -> a-p, 32 chars.
  let id = '';
  for (const byte of crxId) {
    id += String.fromCharCode(97 + (byte >> 4));
    id += String.fromCharCode(97 + (byte & 0x0f));
  }
  return id;
}

export function packCrx(zipBytes, keyPair) {
  const pair = keyPair || generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicKeyDer = pair.publicKey.export({ type: 'spki', format: 'der' });
  const crxId = crxIdFromPublicKey(publicKeyDer);
  const signedHeaderData = lenField(1, crxId);
  const signedPayload = Buffer.concat([
    Buffer.from('CRX3 SignedData\0', 'latin1'),
    (() => { const b = Buffer.alloc(4); b.writeUInt32LE(signedHeaderData.length); return b; })(),
    signedHeaderData,
    zipBytes
  ]);
  const signature = createSign('sha256').update(signedPayload).sign(pair.privateKey);
  const proof = Buffer.concat([lenField(1, publicKeyDer), lenField(2, signature)]);
  const header = Buffer.concat([lenField(2, proof), lenField(10000, signedHeaderData)]);
  const prefix = Buffer.alloc(12);
  prefix.write('Cr24', 0, 'latin1');
  prefix.writeUInt32LE(3, 4);
  prefix.writeUInt32LE(header.length, 8);
  return {
    crx: Buffer.concat([prefix, header, zipBytes]),
    crxId,
    extensionId: extensionIdFromCrxId(crxId)
  };
}

function readVarint(buf, offset) {
  let value = 0n;
  let shift = 0n;
  let i = offset;
  for (;;) {
    const b = buf[i++];
    value |= BigInt(b & 0x7f) << shift;
    if (!(b & 0x80)) break;
    shift += 7n;
  }
  return { value: Number(value), next: i };
}
function parseFields(buf) {
  const fields = [];
  let i = 0;
  while (i < buf.length) {
    const tag = readVarint(buf, i); i = tag.next;
    const fieldNumber = tag.value >> 3;
    const wireType = tag.value & 7;
    if (wireType !== 2) throw new Error(`unsupported wire type ${wireType}`);
    const len = readVarint(buf, i); i = len.next;
    fields.push({ fieldNumber, bytes: buf.subarray(i, i + len.value) });
    i += len.value;
  }
  return fields;
}

export function parseCrx(crx) {
  if (!Buffer.isBuffer(crx) || crx.length < 12) throw new Error('crx too short');
  const magic = crx.toString('latin1', 0, 4);
  if (magic !== 'Cr24') throw new Error(`bad crx magic: ${magic}`);
  const version = crx.readUInt32LE(4);
  const headerLength = crx.readUInt32LE(8);
  const header = crx.subarray(12, 12 + headerLength);
  const zip = crx.subarray(12 + headerLength);
  const headerFields = parseFields(header);
  const proofField = headerFields.find(f => f.fieldNumber === 2);
  const signedField = headerFields.find(f => f.fieldNumber === 10000);
  if (!proofField || !signedField) throw new Error('crx header missing proof/signed data');
  const proofFields = parseFields(proofField.bytes);
  const publicKey = proofFields.find(f => f.fieldNumber === 1)?.bytes;
  const signature = proofFields.find(f => f.fieldNumber === 2)?.bytes;
  const signedFields = parseFields(signedField.bytes);
  const crxId = signedFields.find(f => f.fieldNumber === 1)?.bytes;
  if (!publicKey || !signature || !crxId) throw new Error('crx proof incomplete');
  return {
    magic, version, headerLength, zip, publicKey, signature,
    signedHeaderData: signedField.bytes, crxId,
    extensionId: extensionIdFromCrxId(crxId)
  };
}

export function verifyCrx(crx) {
  const parsed = parseCrx(crx);
  if (parsed.version !== 3) return false;
  if (!crxIdFromPublicKey(parsed.publicKey).equals(parsed.crxId)) return false;
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32LE(parsed.signedHeaderData.length);
  const signedPayload = Buffer.concat([
    Buffer.from('CRX3 SignedData\0', 'latin1'), lenBuf,
    parsed.signedHeaderData, parsed.zip
  ]);
  return createVerify('sha256').update(signedPayload)
    .verify({ key: parsed.publicKey, format: 'der', type: 'spki' }, parsed.signature);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [zipPath, outPath] = process.argv.slice(2);
  if (!zipPath || !outPath) {
    console.error('usage: node scripts/pack-crx.mjs <input.zip> <output.crx>');
    process.exit(2);
  }
  const zipBytes = readFileSync(zipPath);
  // Stable ID when CRX_SIGNING_KEY (PEM private key, CI secret)
  // is set: same extension ID every release, update continuity.
  // Without it, an ephemeral keypair is generated, used once,
  // never printed or saved — and the ID changes every release.
  let keyPair = null;
  let stable = false;
  if (process.env.CRX_SIGNING_KEY) {
    const privateKey = createPrivateKey(process.env.CRX_SIGNING_KEY);
    keyPair = { privateKey, publicKey: createPublicKey(privateKey) };
    stable = true;
  }
  const { crx, extensionId } = packCrx(zipBytes, keyPair || undefined);
  if (!verifyCrx(crx)) {
    console.error('FAIL: packed crx does not verify');
    process.exit(1);
  }
  writeFileSync(outPath, crx);
  console.log(`packed ${outPath} (${crx.length} bytes, Cr24 v3, extension id ${extensionId}; ` +
    (stable ? 'stable signing key — same id every release)'
      : 'ephemeral key — id changes every release, no update continuity; set CRX_SIGNING_KEY secret for a stable id)'));
}
