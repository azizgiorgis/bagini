import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { LocalDatabase } from '../electron/database.ts';
import { defaultSitePermission, normalizePermissionOrigin, resolveSitePermission } from '../electron/site-permissions.ts';
import { resolveManualLocationForOrigin } from '../electron/geolocation-fallback.ts';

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

test('manual geolocation fallback activates only on allowed secure origins with valid coordinates', () => {
  const manual = { enabled: true, latitude: 41.0082, longitude: 28.9784, accuracy: 50, label: 'Istanbul' };
  const allowed = resolveManualLocationForOrigin({ origin: 'https://example.test', permission: 'allow', manual, hasApiKey: false });
  assert.equal(allowed.active, true);
  if (allowed.active) {
    assert.equal(allowed.latitude, 41.0082);
    assert.equal(allowed.longitude, 28.9784);
    assert.equal(allowed.accuracy, 50);
    assert.equal(allowed.label, 'Istanbul');
  }

  for (const deniedCase of [
    { origin: 'https://example.test', permission: 'block' as const, manual },
    { origin: 'https://example.test', permission: 'ask' as const, manual },
    { origin: 'http://example.test', permission: 'allow' as const, manual },
    { origin: null, permission: 'allow' as const, manual },
    { origin: 'https://example.test', permission: 'allow' as const, manual: { ...manual, enabled: false } },
    { origin: 'https://example.test', permission: 'allow' as const, manual: { ...manual, latitude: null } },
    { origin: 'https://example.test', permission: 'allow' as const, manual: { ...manual, longitude: 200 } },
  ]) {
    const res = resolveManualLocationForOrigin({ ...deniedCase, hasApiKey: false });
    assert.equal(res.active, false);
    assert.equal('latitude' in res, false);
    assert.equal('longitude' in res, false);
  }
});

test('manual geolocation settings default off, persist roundtrip, validate ranges, and clear on reset', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'bagin-manual-geo-'));
  const db = new LocalDatabase(directory);
  try {
    const defaults = db.settings();
    assert.equal(defaults.manualLocationEnabled, false);
    assert.equal(defaults.manualLocationLatitude, null);
    assert.equal(defaults.manualLocationLongitude, null);
    assert.equal(defaults.manualLocationAccuracy, 100);
    assert.equal(defaults.manualLocationLabel, '');

    const updated = db.updateSettings({
      manualLocationEnabled: true,
      manualLocationLatitude: 41.0082,
      manualLocationLongitude: 28.9784,
      manualLocationAccuracy: 75,
      manualLocationLabel: 'Istanbul',
    });
    assert.equal(updated.manualLocationEnabled, true);
    assert.equal(updated.manualLocationLatitude, 41.0082);
    assert.equal(updated.manualLocationLongitude, 28.9784);
    assert.equal(updated.manualLocationAccuracy, 75);
    assert.equal(updated.manualLocationLabel, 'Istanbul');

    assert.throws(() => db.updateSettings({ manualLocationLatitude: 95 }));
    assert.throws(() => db.updateSettings({ manualLocationLongitude: -190 }));
    assert.throws(() => db.updateSettings({ manualLocationAccuracy: 0 }));

    db.clearAll();
    const afterClear = db.settings();
    assert.equal(afterClear.manualLocationEnabled, false);
    assert.equal(afterClear.manualLocationLatitude, null);
    assert.equal(afterClear.manualLocationLongitude, null);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
