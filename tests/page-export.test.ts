import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  brandDisplayName,
  canExportPageUrl,
  exportBlockedNotice,
  normalizePrintPdfOptions,
  saveTypeForPath,
  suggestedExportFilename,
} from '../electron/page-export.ts';

test('brandDisplayName returns localized display names', () => {
  assert.equal(brandDisplayName('tr'), 'Bagin Tarayıcı');
  assert.equal(brandDisplayName('en'), 'Bagin Browser');
});

test('canExportPageUrl allows only http and https web URLs', () => {
  assert.equal(canExportPageUrl('https://example.org/docs'), true);
  assert.equal(canExportPageUrl('http://localhost:8080/page'), true);
  assert.equal(canExportPageUrl('bagini://newtab'), false);
  assert.equal(canExportPageUrl('bagini://settings#privacy'), false);
  assert.equal(canExportPageUrl('bagini://history'), false);
  assert.equal(canExportPageUrl('file:///tmp/test.html'), false);
  assert.equal(canExportPageUrl('about:blank'), false);
  assert.equal(canExportPageUrl(''), false);
  assert.equal(canExportPageUrl('not-a-url'), false);
});

test('suggestedExportFilename sanitizes names, preserves Turkish characters, and avoids double extensions', () => {
  assert.equal(suggestedExportFilename('Türkçe Rapor: 2026/12?', 'https://example.org/', '.pdf'), 'Türkçe Rapor 2026 12.pdf');
  assert.equal(suggestedExportFilename('', 'https://www.example.org/article', '.html'), 'example.org.html');
  assert.equal(suggestedExportFilename('notes.pdf', 'https://example.org/', '.pdf'), 'notes.pdf');
  assert.equal(suggestedExportFilename('page.html', 'https://example.org/', '.html'), 'page.html');
  assert.equal(suggestedExportFilename('///', '', '.html'), 'sayfa.html');
  const longName = suggestedExportFilename('a'.repeat(120), 'https://example.org/', '.pdf');
  assert.equal(longName.length, 84);
  assert.equal(longName.endsWith('.pdf'), true);
});

test('saveTypeForPath resolves MHTML vs HTML save types cleanly', () => {
  assert.equal(saveTypeForPath('/tmp/page.mhtml'), 'MHTML');
  assert.equal(saveTypeForPath('/tmp/page.MHT'), 'MHTML');
  assert.equal(saveTypeForPath('/tmp/page.html'), 'HTMLComplete');
  assert.equal(saveTypeForPath('/tmp/page.html', 'HTMLOnly'), 'HTMLOnly');
  assert.equal(saveTypeForPath('/tmp/page.html', 'HTMLComplete'), 'HTMLComplete');
});

test('normalizePrintPdfOptions validates orientation, background, and paper size', () => {
  assert.deepEqual(normalizePrintPdfOptions(undefined), {
    landscape: false,
    printBackground: true,
    pageSize: 'A4',
  });
  assert.deepEqual(normalizePrintPdfOptions({ landscape: true, printBackground: false, pageSize: 'Letter' }), {
    landscape: true,
    printBackground: false,
    pageSize: 'Letter',
  });
  assert.deepEqual(normalizePrintPdfOptions({ landscape: 0, printBackground: true, pageSize: 'Tabloid' }), {
    landscape: false,
    printBackground: true,
    pageSize: 'A4',
  });
});

test('exportBlockedNotice returns clear TR and EN feedback messages', () => {
  assert.ok(exportBlockedNotice('save', 'tr').includes('kaydedilemez'));
  assert.ok(exportBlockedNotice('save', 'en').includes('cannot be saved'));
  assert.ok(exportBlockedNotice('print', 'tr').includes('yazdırılamaz'));
  assert.ok(exportBlockedNotice('print', 'en').includes('cannot be printed'));
});

test('desktop branding preserves binary/profile identity while updating display names and print dialog contract', () => {
  const pkg = JSON.parse(readFileSync(path.resolve('package.json'), 'utf8'));
  assert.equal(pkg.version, '0.1.92');
  assert.equal(pkg.name, 'bagin');
  assert.equal(pkg.build.productName, 'Bagin');
  assert.equal(pkg.build.appId, 'app.bagin.browser');
  assert.equal(pkg.build.linux.desktop.entry.Name, 'Bagin Browser');
  assert.equal(pkg.build.linux.desktop.entry['Name[tr]'], 'Bagin Tarayıcı');
  assert.equal(pkg.build.linux.desktop.entry.GenericName, 'Web Browser');
  assert.equal(pkg.build.linux.desktop.entry['GenericName[tr]'], 'Web Tarayıcı');
  assert.equal(pkg.build.nsis.shortcutName, 'Bagin Browser');
  assert.equal(pkg.build.files.includes('electron/print.html'), true);

  const nsh = readFileSync(path.resolve('build/installer.nsh'), 'utf8');
  assert.equal(nsh.includes('Software\\Clients\\StartMenuInternet\\Bagin'), true);
  assert.equal(nsh.includes('"Bagin Browser"'), true);
  assert.equal(nsh.includes('"Bagin Browser URL"'), true);

  const printHtml = readFileSync(path.resolve('electron/print.html'), 'utf8');
  assert.equal(printHtml.includes('innerHTML'), false);
  assert.equal(printHtml.includes('Ya&zdır'), false);
  assert.equal(printHtml.includes('id="save-pdf"'), true);
  assert.equal(printHtml.includes('id="system-print"'), true);
});
