import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { crc32, inflateRawSync } from "node:zlib";

// Inspect the local entries produced by the project's deterministic ZIP writer.
export function unpack(file) {
  const bytes = readFileSync(file), entries = new Map();
  let offset = 0;
  while (bytes.readUInt32LE(offset) === 0x04034b50) {
    const nameEnd = offset + 30 + bytes.readUInt16LE(offset + 26);
    const name = bytes.toString("utf8", offset + 30, nameEnd);
    const start = nameEnd + bytes.readUInt16LE(offset + 28);
    const end = start + bytes.readUInt32LE(offset + 18);
    const data = inflateRawSync(bytes.subarray(start, end));
    assert.equal(crc32(data), bytes.readUInt32LE(offset + 14));
    assert.equal(entries.has(name), false);
    entries.set(name, data);
    offset = end;
  }
  assert.equal(bytes.readUInt32LE(offset), 0x02014b50);
  return entries;
}
