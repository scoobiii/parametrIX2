import { buildUserProfileWithRole } from '../kernel/ecosystemErpLogistics';
import type { AuthUserProfile, EcosystemRole } from '../types/cad';

export interface FirebaseUserLike {
  uid?: string | null;
  email?: string | null;
  displayName?: string | null;
  emailVerified?: boolean | null;
}

export function isVerifiedGoogleUser(user: FirebaseUserLike | null | undefined): boolean {
  if (!user) return false;
  const uid = typeof user.uid === 'string' ? user.uid.trim() : '';
  const email = typeof user.email === 'string' ? user.email.trim() : '';
  return uid.length > 0 && email.includes('@') && user.emailVerified === true;
}

export function buildGoogleAuthProfile(
  fbUser: FirebaseUserLike,
  role: EcosystemRole = 'client',
  existing?: Partial<AuthUserProfile> | null
): AuthUserProfile {
  const uid = (fbUser.uid || '').trim();
  const email = (fbUser.email || '').trim();
  if (!uid || !email) {
    throw new Error('Usuário Google autenticado sem UID ou e-mail válido.');
  }
  const fallbackName = email.split('@')[0] || 'Usuário Google';
  const displayName = (fbUser.displayName?.trim() || existing?.displayName?.trim() || fallbackName).slice(
    0,
    120
  );

  const built = buildUserProfileWithRole(
    {
      id: uid,
      email,
      displayName,
      provider: 'google',
      offlineMode: false,
    },
    role,
    existing?.agentConfig
  );

  return {
    ...built,
    handleAt: existing?.handleAt || built.handleAt,
    phone: existing?.phone ?? built.phone,
    address: existing?.address ?? built.address,
    computeSharePct: existing?.computeSharePct ?? built.computeSharePct,
    offlineMode: false,
  };
}

export interface NormalizedAuthIdentifier {
  raw: string;
  normalizedEmail: string;
  lookupHandle: string | null;
  isHandleOnly: boolean;
  displayNameFallback: string;
}

export function normalizeAuthIdentifier(rawInput: string): NormalizedAuthIdentifier {
  const trimmed = rawInput.trim();
  if (!trimmed || !trimmed.includes('@')) {
    throw new Error('Informe um e-mail ou @usuário válido (ex.: @nome ou nome@gmail.com).');
  }

  if (trimmed.startsWith('@')) {
    const afterAt = trimmed.slice(1).trim();
    if (afterAt.includes('.')) {
      return {
        raw: trimmed,
        normalizedEmail: trimmed.toLowerCase(),
        lookupHandle: null,
        isHandleOnly: false,
        displayNameFallback: '',
      };
    }
    const handleSlug = afterAt.toLowerCase().replace(/[^a-z0-9._-]/g, '');
    if (!handleSlug) {
      throw new Error('Informe um @usuário válido (ex.: @seu_nome).');
    }
    return {
      raw: trimmed,
      normalizedEmail: `${handleSlug}@local.parametrix`,
      lookupHandle: `@${handleSlug}`,
      isHandleOnly: true,
      displayNameFallback: afterAt,
    };
  }

  const atIndex = trimmed.indexOf('@');
  const domainPart = trimmed.slice(atIndex + 1).trim();
  if (!domainPart) {
    throw new Error('Informe um e-mail completo (ex.: nome@gmail.com) ou comece com @usuário.');
  }

  return {
    raw: trimmed,
    normalizedEmail: trimmed.toLowerCase(),
    lookupHandle: null,
    isHandleOnly: false,
    displayNameFallback: trimmed.slice(0, atIndex) || 'Engenheiro Parametrix',
  };
}

export function mapFirebaseAuthError(
  err: unknown,
  contextLabel = 'Google',
  hostname?: string
): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return `Login com ${contextLabel} cancelado antes da conclusão.`;
  }
  if (code === 'auth/popup-blocked') {
    return `Pop-up bloqueado pelo navegador. Permita pop-ups para entrar com ${contextLabel}.`;
  }
  if (code === 'auth/unauthorized-domain') {
    const resolvedHost =
      hostname ||
      (typeof window !== 'undefined' && window.location?.hostname ? window.location.hostname : '');
    const domainTag = resolvedHost ? ` (${resolvedHost})` : '';
    return `Domínio atual${domainTag} não autorizado no Firebase Authentication. Adicione este domínio em Firebase Console > Authentication > Settings > Authorized domains ou entre abaixo digitando @ e senha.`;
  }
  if (code === 'auth/operation-not-allowed') {
    return `O provedor ${contextLabel} precisa estar ativado no Firebase Console (Authentication > Sign-in method).`;
  }
  if (code === 'auth/network-request-failed') {
    return `Falha de rede ao conectar ao Firebase Authentication (${contextLabel}).`;
  }
  if (code === 'auth/account-exists-with-different-credential') {
    return 'Já existe uma conta vinculada a este e-mail com outro método de login.';
  }
  return err instanceof Error && err.message.trim()
    ? `Falha na autenticação ${contextLabel}: ${err.message}`
    : `Falha ao autenticar com ${contextLabel}.`;
}
