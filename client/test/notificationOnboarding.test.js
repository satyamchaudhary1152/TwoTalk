import assert from 'node:assert/strict';
import test from 'node:test';
import { getNotificationOnboardingAction } from '../src/utils/notificationOnboarding.js';

const available = {
  supported: true,
  configured: true,
  subscribed: false,
  dismissed: false,
  optedOut: false
};

test('default permission offers onboarding only when no device subscription exists', () => {
  assert.equal(getNotificationOnboardingAction({ ...available, permission: 'default' }), 'prompt');
  assert.equal(getNotificationOnboardingAction({
    ...available,
    permission: 'default',
    subscribed: true
  }), 'hidden');
});

test('granted permission registers automatically unless this device is already subscribed', () => {
  assert.equal(getNotificationOnboardingAction({ ...available, permission: 'granted' }), 'register');
  assert.equal(getNotificationOnboardingAction({
    ...available,
    permission: 'granted',
    subscribed: true
  }), 'hidden');
  assert.equal(getNotificationOnboardingAction({
    ...available,
    permission: 'granted',
    dismissed: true
  }), 'register');
});

test('denied permission shows guidance without requesting permission repeatedly', () => {
  assert.equal(getNotificationOnboardingAction({ ...available, permission: 'denied' }), 'guidance');
  assert.equal(getNotificationOnboardingAction({
    ...available,
    permission: 'denied',
    dismissed: true
  }), 'hidden');
});

test('dismissal and manual opt-out are scoped separately from subscription status', () => {
  assert.equal(getNotificationOnboardingAction({
    ...available,
    permission: 'default',
    dismissed: true
  }), 'hidden');
  assert.equal(getNotificationOnboardingAction({
    ...available,
    permission: 'granted',
    optedOut: true
  }), 'hidden');
});

test('unsupported browsers and unconfigured servers do not show onboarding', () => {
  assert.equal(getNotificationOnboardingAction({
    ...available,
    permission: 'default',
    supported: false
  }), 'hidden');
  assert.equal(getNotificationOnboardingAction({
    ...available,
    permission: 'default',
    configured: false
  }), 'hidden');
});
