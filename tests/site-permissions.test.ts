import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { LocalDatabase } from '../electron/database.ts';
import { defaultSitePermission, normalizePermissionOrigin, resolveSitePermission } from '../electron/site-permissions.ts';

test('site permission store saves, reads and resets per origin', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'bagin-site-permissions-'));
  const db = new LocalDatabase(directory);
  try {
    const origin = 'https://example.test:8443';
    assert.equal(db.sitePermission(origin, 'notifications'), null);
    db.setSitePermission(origin, 'notifications', 'allow');
    assert.equal(db.sitePermission(origin, 'notifications'), 'allow');
    assert.equal(db.sitePermissions().length, 1);
    db.resetSitePermissions(origin);
    assert.equal(db.sitePermission(origin, 'notifications'), null);
    assert.equal(db.sitePermissions().length, 0);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('global defaults and third-party cookie preference remain local settings', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'bagin-site-settings-'));
  const db = new LocalDatabase(directory);
  try {
    assert.equal(db.sitePermissionDefault('notifications'), null);
    db.setSitePermissionDefault('notifications', 'block');
    assert.equal(db.sitePermissionDefault('notifications'), 'block');
    assert.equal(db.thirdPartyCookiesBlocked(), false);
    db.setThirdPartyCookiesBlocked(true);
    assert.equal(db.thirdPartyCookiesBlocked(), true);
    db.setSitePermission('https://example.test', 'camera', 'allow');
    db.deleteSitePermission('https://example.test', 'camera');
    assert.equal(db.sitePermission('https://example.test', 'camera'), null);
    db.resetAllSitePermissions();
    assert.equal(db.sitePermissions().length, 0);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('defaults and secure-origin restrictions are explicit', () => {
  assert.equal(defaultSitePermission('notifications'), 'ask');
  assert.equal(defaultSitePermission('geolocation'), 'ask');
  assert.equal(defaultSitePermission('camera'), 'ask');
  assert.equal(defaultSitePermission('microphone'), 'ask');
  assert.equal(defaultSitePermission('clipboard-read'), 'ask');
  assert.equal(defaultSitePermission('midi'), 'ask');
  assert.equal(defaultSitePermission('display-capture'), 'ask');
  assert.equal(defaultSitePermission('clipboard-sanitized-write'), 'allow');
  assert.equal(defaultSitePermission('fullscreen'), 'allow');
  assert.equal(defaultSitePermission('popups'), 'block');
  assert.equal(normalizePermissionOrigin('https://example.test/path?q=1'), 'https://example.test');
  assert.equal(resolveSitePermission('http://example.test', 'notifications', 'allow'), 'block');
  assert.equal(resolveSitePermission('http://localhost:1420', 'notifications', null), 'ask');
  assert.equal(resolveSitePermission('https://example.test', 'notifications', 'block'), 'block');
});
