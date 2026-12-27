import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildGoogleAuthProfile,
  isVerifiedGoogleUser,
  mapFirebaseAuthError,
  normalizeAuthIdentifier,
} from '../src/contexts/authHelpers';

test('isVerifiedGoogleUser enforces uid, email, and emailVerified === true', () => {
  assert.equal(isVerifiedGoogleUser(null), false);
  assert.equal(isVerifiedGoogleUser(undefined), false);
  assert.equal(
    isVerifiedGoogleUser({ uid: 'uid-1', email: 'eng@gmail.com', emailVerified: false }),
    false
  );
  assert.equal(
    isVerifiedGoogleUser({ uid: '', email: 'eng@gmail.com', emailVerified: true }),
    false
  );
  assert.equal(
    isVerifiedGoogleUser({ uid: 'uid-1', email: 'invalid-email', emailVerified: true }),
    false
  );
  assert.equal(
    isVerifiedGoogleUser({ uid: 'uid-1', email: 'eng@gmail.com', emailVerified: true }),
    true
  );
});

test('buildGoogleAuthProfile maps real Google user cleanly with offlineMode=false', () => {
  const profile = buildGoogleAuthProfile(
    {
      uid: 'google-uid-42',
      email: 'sobrinhosj@gmail.com',
      displayName: 'José Sobrinho',
      emailVerified: true,
    },
    'cam_provider'
  );
  assert.equal(profile.id, 'google-uid-42');
  assert.equal(profile.email, 'sobrinhosj@gmail.com');
  assert.equal(profile.displayName, 'José Sobrinho');
  assert.equal(profile.provider, 'google');
  assert.equal(profile.role, 'cam_provider');
  assert.equal(profile.offlineMode, false);

  assert.throws(
    () => buildGoogleAuthProfile({ uid: '', email: 'a@b.com' }),
    /UID ou e-mail válido/
  );
});

test('normalizeAuthIdentifier supports @handle and standard email while rejecting invalid input', () => {
  assert.deepEqual(normalizeAuthIdentifier('  @Scoobiii  '), {
    raw: '@Scoobiii',
    normalizedEmail: 'scoobiii@local.parametrix',
    lookupHandle: '@scoobiii',
    isHandleOnly: true,
    displayNameFallback: 'Scoobiii',
  });
  assert.deepEqual(normalizeAuthIdentifier('Eng@Gmail.com'), {
    raw: 'Eng@Gmail.com',
    normalizedEmail: 'eng@gmail.com',
    lookupHandle: null,
    isHandleOnly: false,
    displayNameFallback: 'Eng',
  });
  assert.deepEqual(normalizeAuthIdentifier('@offline.local'), {
    raw: '@offline.local',
    normalizedEmail: '@offline.local',
    lookupHandle: null,
    isHandleOnly: false,
    displayNameFallback: '',
  });
  assert.throws(() => normalizeAuthIdentifier('sem_arroba'), /e-mail ou @usuário válido/);
  assert.throws(() => normalizeAuthIdentifier('@!!!'), /@usuário válido/);
  assert.throws(() => normalizeAuthIdentifier('user@'), /e-mail completo/);
});

test('mapFirebaseAuthError translates standard Firebase popup/auth errors cleanly', () => {
  assert.match(
    mapFirebaseAuthError({ code: 'auth/popup-closed-by-user' }),
    /cancelado antes da conclusão/
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/popup-blocked' }),
    /Pop-up bloqueado/
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/unauthorized-domain' }, 'Google', 'ais-dev.run.app'),
    /Domínio atual \(ais-dev\.run\.app\) não autorizado no Firebase Authentication/
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/operation-not-allowed' }),
    /Firebase Console/
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/network-request-failed' }),
    /Falha de rede/
  );
  assert.match(
    mapFirebaseAuthError(new Error('Token revoked'), 'Google Drive'),
    /Google Drive: Token revoked/
  );
});
