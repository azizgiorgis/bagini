import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PROMPT_QUERY_PERMISSIONS,
  displayNotificationPermission,
  displayPermissionsQueryState,
  mapPermissionsApiName,
} from '../electron/site-permissions.ts';

test('ask setting maps native denied to default/prompt while allow and block keep native values', () => {
  assert.equal(displayNotificationPermission('ask', 'denied'), 'default');
  assert.equal(displayNotificationPermission('ask', 'granted'), 'granted');
  assert.equal(displayNotificationPermission('ask', 'default'), 'default');
  assert.equal(displayNotificationPermission('allow', 'granted'), 'granted');
  assert.equal(displayNotificationPermission('allow', 'denied'), 'denied');
  assert.equal(displayNotificationPermission('block', 'denied'), 'denied');
  assert.equal(displayNotificationPermission('block', 'granted'), 'granted');

  assert.equal(displayPermissionsQueryState('ask', 'denied'), 'prompt');
  assert.equal(displayPermissionsQueryState('ask', 'granted'), 'granted');
  assert.equal(displayPermissionsQueryState('ask', 'prompt'), 'prompt');
  assert.equal(displayPermissionsQueryState('allow', 'granted'), 'granted');
  assert.equal(displayPermissionsQueryState('allow', 'denied'), 'denied');
  assert.equal(displayPermissionsQueryState('block', 'denied'), 'denied');
});

test('mapPermissionsApiName scopes prompt override to the four supported permissions', () => {
  assert.deepEqual([...PROMPT_QUERY_PERMISSIONS], ['notifications', 'geolocation', 'camera', 'microphone']);
  assert.equal(mapPermissionsApiName('notifications'), 'notifications');
  assert.equal(mapPermissionsApiName('geolocation'), 'geolocation');
  assert.equal(mapPermissionsApiName('camera'), 'camera');
  assert.equal(mapPermissionsApiName('microphone'), 'microphone');
  assert.equal(mapPermissionsApiName('midi'), null);
  assert.equal(mapPermissionsApiName('clipboard-read'), null);
  assert.equal(mapPermissionsApiName(null), null);
});
