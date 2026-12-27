import { describe, expect, it } from 'vitest';
import {
  buildGoogleAuthProfile,
  isVerifiedGoogleUser,
  mapFirebaseAuthError,
  normalizeAuthIdentifier,
} from '../src/contexts/authHelpers';

describe('authHelpers (Firebase Google Sign-In)', () => {
  it('validates verified Google users and rejects unverified or incomplete users', () => {
    expect(isVerifiedGoogleUser(null)).toBe(false);
    expect(isVerifiedGoogleUser({ uid: 'u1', email: 'eng@gmail.com', emailVerified: false })).toBe(
      false
    );
    expect(isVerifiedGoogleUser({ uid: 'u1', email: 'eng@gmail.com', emailVerified: true })).toBe(
      true
    );
  });

  it('builds Google AuthUserProfile with provider=google and offlineMode=false', () => {
    const profile = buildGoogleAuthProfile(
      { uid: 'uid-99', email: 'eng@gmail.com', displayName: null, emailVerified: true },
      'logistics'
    );
    expect(profile.id).toBe('uid-99');
    expect(profile.displayName).toBe('eng');
    expect(profile.provider).toBe('google');
    expect(profile.role).toBe('logistics');
    expect(profile.offlineMode).toBe(false);
    expect(() => buildGoogleAuthProfile({ uid: '', email: '' })).toThrow('UID ou e-mail');
  });

  it('normalizes @handle and email identifiers cleanly', () => {
    expect(normalizeAuthIdentifier('@aero_lead')).toEqual({
      raw: '@aero_lead',
      normalizedEmail: 'aero_lead@local.parametrix',
      lookupHandle: '@aero_lead',
      isHandleOnly: true,
      displayNameFallback: 'aero_lead',
    });
    expect(normalizeAuthIdentifier('user@gmail.com').normalizedEmail).toBe('user@gmail.com');
    expect(() => normalizeAuthIdentifier('invalid')).toThrow('e-mail ou @usuário válido');
    expect(() => normalizeAuthIdentifier('@')).toThrow('@usuário válido');
    expect(() => normalizeAuthIdentifier('user@')).toThrow('e-mail completo');
  });

  it('maps Firebase error codes cleanly', () => {
    expect(mapFirebaseAuthError({ code: 'auth/popup-blocked' })).toContain('Pop-up bloqueado');
    expect(mapFirebaseAuthError({ code: 'auth/unauthorized-domain' })).toContain(
      'não autorizado no Firebase Authentication'
    );
    expect(
      mapFirebaseAuthError({ code: 'auth/unauthorized-domain' }, 'Google', 'preview.run.app')
    ).toContain('(preview.run.app)');
    expect(mapFirebaseAuthError({ code: 'auth/account-exists-with-different-credential' })).toContain(
      'outro método'
    );
  });
});
