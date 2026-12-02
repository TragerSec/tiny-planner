import test from 'node:test';
import assert from 'node:assert/strict';
import type { Vault } from 'obsidian';
import { reviewTasks } from '../src/core/review';
import { normalizeTask } from '../src/core/normalize';
import { saveVaultBackup, vaultBackup } from '../src/services/backup';

test('review reports overdue work and real deadlines within seven days', () => {
  const tasks = [
    normalizeTask('Late.md', { scheduled: '2026-11-28', status: 'todo' }),
    normalizeTask('Due.md', { scheduled: '2026-11-30', due: '2026-12-06', status: 'todo' }),
    normalizeTask('Later.md', { due: '2026-12-07', status: 'todo' }),
    normalizeTask('Closed.md', { due: '2026-12-01', status: 'done' }),
    normalizeTask('Bill.md', { due: '2026-12-01', taskType: 'payment', status: 'todo' }),
  ];
  const result = reviewTasks(tasks, '2026-11-30');
  assert.deepEqual(
    result.overdue.map((item) => item.task.path),
    ['Late.md'],
  );
  assert.deepEqual(
    result.upcoming.map((item) => [item.task.path, item.date]),
    [['Due.md', '2026-12-06']],
  );
});

test('vault ZIP preserves note paths and binary attachments, skipping hidden and configuration paths', async () => {
  const notes = new Map([
    ['Планы/Задача.md', new TextEncoder().encode('# План')],
    ['images/sketch.bin', Uint8Array.of(0, 9, 255)],
    ['settings/plugins/secret.js', Uint8Array.of(1)],
    ['.obsidian/themes/theme.css', Uint8Array.of(2)],
    ['docs/.hidden/draft.md', Uint8Array.of(3)],
  ]);
  const vault = {
    configDir: 'settings',
    getFiles: () => [...notes].map(([path, bytes]) => ({ path, stat: { size: bytes.length } })),
    readBinary: async ({ path }: { path: string }) => notes.get(path)!.slice().buffer,
  } as unknown as Vault;
  const bytes = Buffer.from(await (await vaultBackup(vault)).arrayBuffer());
  const end = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(end), 0x06054b50);
  assert.equal(bytes.readUInt16LE(end + 10), 2);
  let offset = bytes.readUInt32LE(end + 16);
  for (const [path, content] of [...notes].slice(0, 2)) {
    assert.equal(bytes.readUInt32LE(offset), 0x02014b50);
    const nameSize = bytes.readUInt16LE(offset + 28);
    assert.equal(bytes.toString('utf8', offset + 46, offset + 46 + nameSize), path);
    const local = bytes.readUInt32LE(offset + 42);
    assert.equal(bytes.readUInt32LE(local), 0x04034b50);
    const start = local + 30 + nameSize;
    assert.deepEqual(bytes.subarray(start, start + content.length), Buffer.from(content));
    offset += 46 + nameSize;
  }
  assert.equal(offset, end);

  let written: Blob | undefined;
  const doc = {
    defaultView: {
      showSaveFilePicker: async ({ suggestedName }: { suggestedName: string }) => {
        assert.equal(suggestedName, 'Vault.zip');
        return {
          createWritable: async () => ({
            write: async (blob: Blob) => {
              written = blob;
            },
            close: async () => undefined,
          }),
        };
      },
    },
  } as unknown as Document;
  assert.equal(await saveVaultBackup(vault, doc, 'Vault.zip'), true);
  assert.deepEqual(Buffer.from(await written!.arrayBuffer()), bytes);
  const cancel = {
    defaultView: {
      showSaveFilePicker: async () => {
        throw new DOMException('', 'AbortError');
      },
    },
  } as unknown as Document;
  assert.equal(await saveVaultBackup({} as Vault, cancel, 'Vault.zip'), false);
});
