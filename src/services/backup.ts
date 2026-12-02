import type { Vault } from 'obsidian';

const LIMIT = 0xffffffff;
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value;
});
function checksum(bytes: Uint8Array): number {
  let crc = LIMIT;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255]! ^ (crc >>> 8);
  return (crc ^ LIMIT) >>> 0;
}

/** Standard ZIP32 with stored entries. Preserve binary attachments and UTF-8 paths. */
export async function vaultBackup(vault: Vault): Promise<Blob> {
  const config = vault.configDir;
  const files = vault
    .getFiles()
    .filter(
      ({ path }) =>
        path !== config &&
        !path.startsWith(config + '/') &&
        !path.includes('\\') &&
        path.split('/').every((part) => part && !part.startsWith('.')),
    );
  if (files.length > 65535) throw new Error('Vault exceeds ZIP32 limits.');
  const encoder = new TextEncoder();
  const content: BlobPart[] = [];
  const directory: BlobPart[] = [];
  let offset = 0;
  let directorySize = 0;
  for (const file of files) {
    const name = encoder.encode(file.path);
    if (name.length > 65535 || offset + file.stat.size + name.length + 30 > LIMIT)
      throw new Error('Vault exceeds ZIP32 limits.');
    const data = await vault.readBinary(file);
    const crc = checksum(new Uint8Array(data));
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(12, 33, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.byteLength, true);
    local.setUint32(22, data.byteLength, true);
    local.setUint16(26, name.length, true);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    new Uint8Array(entry.buffer, 6, 26).set(new Uint8Array(local.buffer, 4, 26));
    entry.setUint32(42, offset, true);
    content.push(local.buffer, name, data);
    directory.push(entry.buffer, name);
    offset += local.byteLength + name.length + data.byteLength;
    directorySize += entry.byteLength + name.length;
    if (offset + directorySize + 22 > LIMIT) throw new Error('Vault exceeds ZIP32 limits.');
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...content, ...directory, end.buffer], { type: 'application/zip' });
}

type SavePicker = (options: { suggestedName: string }) => Promise<{
  createWritable(): Promise<FileSystemWritableFileStream>;
}>;

export async function saveVaultBackup(
  vault: Vault,
  doc: Document,
  filename: string,
): Promise<boolean> {
  const win = doc.defaultView! as Window & { showSaveFilePicker?: SavePicker; URL: typeof URL };
  let handle: Awaited<ReturnType<SavePicker>> | undefined;
  if (win.showSaveFilePicker) {
    try {
      handle = await win.showSaveFilePicker({ suggestedName: filename });
    } catch (error) {
      const name = (error as Error).name;
      if (name === 'AbortError') return false;
      if (name !== 'SecurityError' && name !== 'NotSupportedError') throw error;
    }
  }
  const archive = await vaultBackup(vault);
  if (handle) {
    const writer = await handle.createWritable();
    try {
      await writer.write(archive);
      await writer.close();
    } catch (error) {
      await writer.abort().catch(() => undefined);
      throw error;
    }
  } else {
    const url = win.URL.createObjectURL(archive);
    const link = doc.createElement('a');
    link.href = url;
    link.download = filename;
    doc.body.append(link);
    link.click();
    link.remove();
    win.setTimeout(() => win.URL.revokeObjectURL(url), 1000);
  }
  return true;
}
