import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { LocalDatabase } from '../electron/database.ts';

test('bookmark lookup and save reuse the existing store for web and local file URLs', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'bagin-bookmark-url-'));
  const database = new LocalDatabase(directory);
  try {
    database.addBookmark('Example', 'https://example.test/path', 'Yer işaretleri çubuğu');
    const webBookmark = database.bookmarkByUrl('https://example.test/path');
    assert.equal(webBookmark?.title, 'Example');
    assert.equal(webBookmark?.folder, 'Yer işaretleri çubuğu');

    const fileUrl = pathToFileURL('/tmp/yerel sayfa.html').toString();
    database.addBookmark('Yerel sayfa', fileUrl, 'Yer işaretleri çubuğu');
    assert.equal(database.bookmarkByUrl(fileUrl)?.title, 'Yerel sayfa');
    database.updateBookmark(database.bookmarkByUrl(fileUrl)!.id, 'Düzenlendi', fileUrl, null);
    assert.equal(database.bookmarkByUrl(fileUrl)?.title, 'Düzenlendi');
  } finally {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('bookmark storage rejects non-web and non-file schemes and credential URLs', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'bagin-bookmark-invalid-'));
  const database = new LocalDatabase(directory);
  try {
    for (const url of ['javascript:alert(1)', 'data:text/html,hello', 'bagini://settings', 'https://user:pass@example.test/']) {
      assert.throws(() => database.addBookmark('Invalid', url));
    }
  } finally {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
