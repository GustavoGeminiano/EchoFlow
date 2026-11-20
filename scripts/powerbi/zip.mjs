import { readFile } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

function findEocdOffset(buffer) {
  const minOffset = Math.max(0, buffer.length - 65557);
  for (let offset = buffer.length - 22; offset >= minOffset; offset--) {
    if (buffer.readUInt32LE(offset) === EOCD_SIG) {
      const commentLen = buffer.readUInt16LE(offset + 20);
      if (offset + 22 + commentLen === buffer.length) {
        return offset;
      }
    }
  }
  throw new Error('Invalid ZIP: End of Central Directory record not found');
}

export function readZipEntries(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    throw new TypeError('readZipEntries expects a Node.js Buffer');
  }
  if (buffer.length < 22) {
    throw new Error('Invalid ZIP: buffer too small');
  }
  const eocdOffset = findEocdOffset(buffer);
  const diskNum = buffer.readUInt16LE(eocdOffset + 4);
  const cdDisk = buffer.readUInt16LE(eocdOffset + 6);
  const entriesOnDisk = buffer.readUInt16LE(eocdOffset + 8);
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (diskNum !== 0 || cdDisk !== 0 || entriesOnDisk !== totalEntries) {
    throw new Error('Unsupported multi-disk ZIP archive');
  }
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new Error('Unsupported ZIP64 archive');
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('Invalid ZIP: Central Directory extends past EOCD');
  }

  const entries = new Map();
  let cursor = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== CEN_SIG) {
      throw new Error(`Invalid ZIP: bad Central Directory header at index ${i}`);
    }
    const flags = buffer.readUInt16LE(cursor + 8);
    const compressionMethod = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const fileNameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + fileNameLen;
    if (nameEnd + extraLen + commentLen > buffer.length) {
      throw new Error(`Invalid ZIP: truncated Central Directory entry ${i}`);
    }
    const encoding = (flags & 0x0800) ? 'utf8' : 'latin1';
    const rawName = buffer.subarray(nameStart, nameEnd).toString(encoding);
    const name = rawName.replace(/\\/g, '/');

    if (localHeaderOffset + 30 > buffer.length || buffer.readUInt32LE(localHeaderOffset) !== LOC_SIG) {
      throw new Error(`Invalid ZIP: bad local file header for "${name}"`);
    }
    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) {
      throw new Error(`Invalid ZIP: compressed data out of bounds for "${name}"`);
    }

    const compressedSlice = buffer.subarray(dataStart, dataEnd);
    let data;
    if (compressionMethod === 0) {
      data = Buffer.from(compressedSlice);
    } else if (compressionMethod === 8) {
      data = inflateRawSync(compressedSlice);
    } else {
      throw new Error(`Unsupported ZIP compression method ${compressionMethod} for "${name}"`);
    }

    entries.set(name, {
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      data,
    });
    cursor = nameEnd + extraLen + commentLen;
  }
  return entries;
}

export async function readZipFile(filePath) {
  const buf = await readFile(filePath);
  return readZipEntries(buf);
}

export function getZipEntry(entries, targetName) {
  const norm = targetName.replace(/\\/g, '/');
  if (entries.has(norm)) return entries.get(norm);
  const lower = norm.toLowerCase();
  for (const [key, value] of entries.entries()) {
    if (key.toLowerCase() === lower) return value;
  }
  return null;
}

export function decodePowerBiText(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    throw new TypeError('decodePowerBiText expects a Buffer');
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString('utf16le');
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    const swapped = Buffer.from(buffer.subarray(2));
    for (let i = 0; i + 1 < swapped.length; i += 2) {
      const a = swapped[i];
      swapped[i] = swapped[i + 1];
      swapped[i + 1] = a;
    }
    return swapped.toString('utf16le');
  }
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return buffer.subarray(3).toString('utf8');
  }
  // Power BI Desktop writes Report/Layout as UTF-16LE without BOM (e.g. '{' + 0x00).
  if (buffer.length >= 2 && buffer.length % 2 === 0 && buffer[1] === 0x00 && buffer[0] !== 0x00) {
    return buffer.toString('utf16le');
  }
  return buffer.toString('utf8');
}
