import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { LocalDatabase } from '../electron/database.ts';
import {
  DEFAULT_CHECK_UPDATES_ON_STARTUP,
  DEFAULT_CLEAR_DATA_ON_CLOSE,
  DEFAULT_SEARCH_ENGINE,
} from '../shared/default-settings.js';

test('new profiles use the shared first-run preferences', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'bagin-default-settings-'));
  const db = new LocalDatabase(directory);
  try {
    const settings = db.settings();
    assert.equal(settings.searchEngine, DEFAULT_SEARCH_ENGINE);
    assert.equal(settings.clearDataOnClose, DEFAULT_CLEAR_DATA_ON_CLOSE);
    assert.equal(settings.checkUpdatesOnStartup, DEFAULT_CHECK_UPDATES_ON_STARTUP);
    assert.equal(settings.searchEngine, 'google');
    assert.equal(settings.clearDataOnClose, false);
    assert.equal(settings.checkUpdatesOnStartup, true);
    assert.equal(settings.pageTranslationEnabled, true);
    assert.equal(settings.translationTargetLanguage, 'tr');
    assert.deepEqual(settings.translationNeverSites, []);
    assert.equal(settings.webauthnEnabled, false);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('opening an existing profile preserves its saved preferences', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'bagin-saved-settings-'));
  const first = new LocalDatabase(directory);
  first.updateSettings({ searchEngine: 'duckduckgo', clearDataOnClose: true, checkUpdatesOnStartup: false });
  first.updateSettings({ pageTranslationEnabled: false, translationNeverSites: ['example.com'] });
  first.updateSettings({ translationTargetLanguage: 'en' });
  first.updateSettings({ webauthnEnabled: true });
  first.close();

  const reopened = new LocalDatabase(directory);
  try {
    assert.equal(reopened.settings().searchEngine, 'duckduckgo');
    assert.equal(reopened.settings().clearDataOnClose, true);
    assert.equal(reopened.settings().checkUpdatesOnStartup, false);
    assert.equal(reopened.settings().pageTranslationEnabled, false);
    assert.equal(reopened.settings().translationTargetLanguage, 'en');
    assert.deepEqual(reopened.settings().translationNeverSites, ['example.com']);
    assert.equal(reopened.settings().webauthnEnabled, true);
  } finally {
    reopened.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('clear all resets preferences to the current defaults', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'bagin-reset-settings-'));
  const db = new LocalDatabase(directory);
  try {
    db.updateSettings({ webauthnEnabled: true });
    db.setSitePermission('https://example.org', 'notifications', 'allow');
    db.clearAll();
    assert.equal(db.settings().searchEngine, DEFAULT_SEARCH_ENGINE);
    assert.equal(db.settings().clearDataOnClose, DEFAULT_CLEAR_DATA_ON_CLOSE);
    assert.equal(db.settings().checkUpdatesOnStartup, DEFAULT_CHECK_UPDATES_ON_STARTUP);
    assert.equal(db.settings().webauthnEnabled, false);
    assert.deepEqual(db.sitePermissions(), []);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('clearHistory removes visits while preserving bookmarks and settings', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'bagin-clear-history-'));
  const db = new LocalDatabase(directory);
  try {
    db.addBookmark('Bagin', 'https://github.com/azizgiorgis/bagini');
    db.updateSettings({ webauthnEnabled: true, theme: 'dark' });
    db.recordVisit('Example', 'https://example.org/');
    assert.equal(db.history().length, 1);
    db.clearHistory();
    assert.equal(db.history().length, 0);
    assert.equal(db.bookmarks().length, 1);
    assert.equal(db.settings().webauthnEnabled, true);
    assert.equal(db.settings().theme, 'dark');
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
