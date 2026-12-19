import assert from 'node:assert/strict';
import test from 'node:test';
import { LocalDatabase } from '../electron/database.ts';
import { filterSettings, menuActionKeepsOpen, menuPageActions, normalizeSettingsSearch, parseSettingsPageUrl, safeSettingsCategory, settingsCategoryForKey } from '../electron/settings-menu.js';
import { internalPageAction } from '../electron/internal-page-action.js';
import { SETTINGS_PAGE_COMMANDS } from '../electron/settings-capabilities.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('menu enables page tools only for regular page content', () => {
  assert.equal(menuPageActions({ url: 'https://example.test' }).pageActionsEnabled, true);
  assert.equal(menuPageActions({ url: 'bagini://settings' }).zoomEnabled, false);
  assert.equal(menuPageActions({ url: 'https://example.test', errorPage: true }).pageActionsEnabled, false);
  assert.equal(menuPageActions({ url: 'bagini://newtab' }).pageActionsEnabled, false);
  assert.equal(menuPageActions({ url: '' }).pageActionsEnabled, false);
});

test('internal page routing opens once, activates an existing page, or does nothing when active', () => {
  assert.equal(internalPageAction(false, false), 'open');
  assert.equal(internalPageAction(true, false), 'activate');
  assert.equal(internalPageAction(true, true), 'none');
  assert.equal(menuActionKeepsOpen('zoom-in'), true);
  assert.equal(menuActionKeepsOpen('zoom-reset'), true);
  assert.equal(menuActionKeepsOpen('settings'), false);
});

test('settings page gets only its documented IPC capabilities', () => {
  for (const command of ['get_settings', 'list_search_engines', 'list_downloads', 'get_page_zoom', 'settings_hash_changed', 'update_settings', 'open_internal_page', 'close_settings_page']) {
    assert.ok(SETTINGS_PAGE_COMMANDS.includes(command), `missing settings command ${command}`);
  }
  for (const command of ['create_tab', 'close_tab', 'open_new_window', 'list_login_credentials', 'import_login_credentials']) {
    assert.equal(SETTINGS_PAGE_COMMANDS.includes(command), false, `settings must not receive ${command}`);
  }
});

test('settings search handles Turkish casing and empty or unmatched queries', () => {
  const items = [
    { title: 'Gizlilik ve güvenlik', description: 'Çerezleri ve önbelleği yönet' },
    { title: 'Başlangıç', description: 'Son sekmeler ile başla' },
  ];
  assert.equal(normalizeSettingsSearch('I İ ı i'), 'i i i i');
  assert.equal(filterSettings(items, 'GİZLİLİK').length, 1);
  assert.equal(filterSettings(items, 'çerez').length, 1);
  assert.equal(filterSettings(items, '').length, 2);
  assert.equal(filterSettings(items, 'olmayan ayar').length, 0);
});

test('category hash accepts only known safe slugs', () => {
  assert.equal(safeSettingsCategory('#search-settings'), 'search-settings');
  assert.equal(safeSettingsCategory('#about'), 'about');
  assert.equal(safeSettingsCategory('#privacy%20settings'), null);
  assert.equal(safeSettingsCategory('#search_settings'), null);
  assert.equal(safeSettingsCategory('#missing'), null);
  assert.deepEqual(parseSettingsPageUrl('bagini://settings#privacy'), { url: 'bagini://settings#privacy', category: 'privacy' });
  assert.equal(parseSettingsPageUrl('bagini://settings#invalid_slug'), null);
  assert.equal(parseSettingsPageUrl('bagini://elsewhere#privacy'), null);
});

test('stored settings retain their keys and values in their new categories', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'bagin-settings-category-'));
  const db = new LocalDatabase(directory);
  try {
    db.updateSettings({ searchEngine: 'google', clearDataOnClose: true, adBlockEnabled: false, checkUpdatesOnStartup: false, restoreLastTabs: true, theme: 'dark', language: 'en', pageTranslationEnabled: false, translationTargetLanguage: 'en' });
    const saved = db.settings();
    assert.equal(settingsCategoryForKey('theme'), 'appearance');
    assert.equal(settingsCategoryForKey('restoreLastTabs'), 'startup');
    assert.equal(settingsCategoryForKey('searchEngine'), 'search-settings');
    assert.equal(settingsCategoryForKey('clearDataOnClose'), 'privacy');
    assert.equal(settingsCategoryForKey('recordingPaused'), 'privacy');
    assert.equal(settingsCategoryForKey('passwordManager'), 'passwords');
    assert.equal(settingsCategoryForKey('downloads'), 'downloads');
    assert.equal(settingsCategoryForKey('translationTargetLanguage'), 'translation');
    assert.equal(settingsCategoryForKey('defaultBrowser'), 'default-browser');
    assert.equal(settingsCategoryForKey('checkUpdatesOnStartup'), 'system-performance');
    assert.equal(settingsCategoryForKey('clearAll'), 'privacy');
    assert.equal(saved.searchEngine, 'google');
    assert.equal(saved.clearDataOnClose, true);
    assert.equal(saved.adBlockEnabled, false);
    assert.equal(saved.checkUpdatesOnStartup, false);
    assert.equal(saved.restoreLastTabs, true);
    assert.equal(saved.theme, 'dark');
    assert.equal(saved.language, 'en');
    assert.equal(saved.pageTranslationEnabled, false);
    assert.equal(saved.translationTargetLanguage, 'en');
    const visitId = db.recordVisit('Ayarlar', 'bagini://settings');
    db.updateVisitUrl(visitId, 'bagini://settings#privacy');
    assert.equal(db.history().find((visit) => visit.id === visitId)?.url, 'bagini://settings#privacy');
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('settings page preference values survive read-update-read', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'bagin-settings-roundtrip-'));
  const db = new LocalDatabase(directory);
  try {
    db.updateSettings({ clearDataOnClose: false, translationTargetLanguage: 'en' });
    const openedPageValues = db.settings();
    assert.equal(openedPageValues.clearDataOnClose, false);
    assert.equal(openedPageValues.translationTargetLanguage, 'en');
    db.updateSettings({ clearDataOnClose: true, translationTargetLanguage: 'tr' });
    const savedValues = db.settings();
    assert.equal(savedValues.clearDataOnClose, true);
    assert.equal(savedValues.translationTargetLanguage, 'tr');
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
