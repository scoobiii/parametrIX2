import React, { useRef, useState } from 'react';
import { ChevronDown, KeyRound, Loader2, ShieldCheck, X } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { normalizeAuthIdentifier } from '../contexts/authHelpers';
import { isGoogleEmailDomain } from '../kernel/cloudColabTelemetry';
import { ECOSYSTEM_ROLE_DEFINITIONS } from '../kernel/ecosystemErpLogistics';
import type { AuthUserProfile, EcosystemRole } from '../types/cad';

interface OfflineAuthModalProps {
  open: boolean;
  onClose: () => void;
  onGoogleAuthenticated?: (payload: {
    uid: string;
    email: string;
    displayName: string;
    role: EcosystemRole;
  }) => Promise<void> | void;
  onLocalAuthenticated?: (profile: AuthUserProfile) => Promise<void> | void;
}

export const OfflineAuthModal: React.FC<OfflineAuthModalProps> = ({
  open,
  onClose,
  onLocalAuthenticated,
}) => {
  const { signInLocalOpenSource, authBusy, authError, clearAuthError } = useAuth();

  const [role, setRole] = useState<EcosystemRole>('client');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const emailInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const displayedError = localError || authError;
  const detectedGoogleEmail = isGoogleEmailDomain(email);

  const handleOpenSourceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();

    let normalized;
    try {
      normalized = normalizeAuthIdentifier(email);
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : 'Informe um e-mail ou @usuário válido (ex.: @nome ou nome@dominio.com).'
      );
      return;
    }

    if (!password.trim()) {
      setLocalError('Informe sua senha para entrar ou criar a conta.');
      return;
    }

    try {
      const profile = await signInLocalOpenSource({
        email: normalized.raw,
        displayName: displayName.trim() || undefined,
        password,
        role,
      });
      await onLocalAuthenticated?.(profile);
      onClose();
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : 'Não foi possível concluir a autenticação.'
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-heading"
    >
      <div className="w-full max-w-[420px] bg-[#0f141d] text-slate-100 border border-white/15 rounded-2xl shadow-2xl overflow-hidden max-h-[92vh] overflow-y-auto">
        <div className="px-6 pt-5 pb-4 flex items-start justify-between gap-4 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <svg viewBox="0 0 32 32" className="w-7 h-7 shrink-0" aria-hidden="true">
              <rect width="32" height="32" rx="7" fill="#172030" />
              <path
                d="M10 8h8.5c3.2 0 5.5 2.1 5.5 5.1s-2.3 5.1-5.5 5.1H14v5.8h-4V8Zm4 3.4v3.4h4.1c1.2 0 2-.7 2-1.7s-.8-1.7-2-1.7H14Z"
                fill="#0091ff"
              />
            </svg>
            <div>
              <h3
                id="auth-modal-heading"
                className="font-sans text-base font-semibold text-slate-100"
              >
                Entrar no ParametrIX
              </h3>
              <span className="block text-[11px] font-mono-tabular text-emerald-300">
                100% Open-Source · Zero Firebase Auth
              </span>
            </div>
          </div>

          <button
            type="button"
            aria-label="Fechar janela de login"
            onClick={() => {
              setLocalError(null);
              clearAuthError();
              onClose();
            }}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-6 py-5 space-y-4">
          <form onSubmit={(e) => void handleOpenSourceSubmit(e)} className="space-y-3" noValidate>
            <div className="space-y-1">
              <label htmlFor="local-auth-email" className="block text-xs font-medium text-slate-300">
                E-mail ou @usuário
              </label>
              <input
                ref={emailInputRef}
                id="local-auth-email"
                type="text"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="@usuario ou nome@empresa.com"
                className="w-full h-10 px-3 text-sm bg-[#080b10] border border-white/15 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400 transition-colors"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="local-auth-password" className="block text-xs font-medium text-slate-300">
                Senha
              </label>
              <input
                id="local-auth-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Digite sua senha"
                className="w-full h-10 px-3 text-sm bg-[#080b10] border border-white/15 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400 transition-colors"
              />
            </div>

            {detectedGoogleEmail && (
              <div className="p-2.5 bg-sky-500/10 border border-sky-400/25 rounded-lg text-[11px] text-sky-200 leading-relaxed">
                Conta criada e verificada localmente em SQLite — funciona em qualquer domínio, sem precisar autorizar no Firebase Console.
              </div>
            )}

            <details className="rounded-lg border border-white/10 bg-[#080b10] px-3 py-2 text-xs text-slate-300">
              <summary className="cursor-pointer select-none font-medium flex items-center justify-between list-none">
                <span>Opções avançadas (perfil e nome)</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
              </summary>
              <div className="pt-2.5 space-y-2.5">
                <div className="space-y-1">
                  <label
                    htmlFor="ecosystem-role-select"
                    className="block text-[11px] font-medium text-slate-400"
                  >
                    Perfil operacional no ecossistema
                  </label>
                  <select
                    id="ecosystem-role-select"
                    aria-label="Perfil de atuação"
                    value={role}
                    onChange={(e) => setRole(e.target.value as EcosystemRole)}
                    className="w-full h-9 px-2.5 text-xs bg-[#0f141d] border border-white/15 rounded-lg text-slate-100 focus:outline-none focus:border-sky-400"
                  >
                    {Object.values(ECOSYSTEM_ROLE_DEFINITIONS).map((r) => (
                      <option key={r.role} value={r.role}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label htmlFor="local-auth-name" className="block text-[11px] font-medium text-slate-400">
                    Nome de exibição (opcional)
                  </label>
                  <input
                    id="local-auth-name"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Eng. Aero AS9100"
                    className="w-full h-9 px-2.5 text-xs bg-[#0f141d] border border-white/15 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
                  />
                </div>
              </div>
            </details>

            {displayedError && (
              <div
                role="alert"
                className="p-3 bg-rose-500/12 border border-rose-400/35 rounded-lg text-xs text-rose-200 leading-relaxed"
              >
                {displayedError}
              </div>
            )}

            <button
              type="submit"
              disabled={authBusy}
              className="w-full min-h-[44px] px-4 py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-xl transition-all flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
            >
              {authBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <KeyRound className="w-4 h-4" />
              )}
              <span>Entrar / Criar conta local</span>
            </button>
          </form>

          <div className="pt-3 border-t border-white/10 space-y-1.5 text-[11px] text-slate-400">
            <div className="flex items-center gap-2 text-emerald-300 font-medium">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>SQLite + scrypt + cookie HttpOnly HMAC-SHA256</span>
            </div>
            <p className="text-[10px] leading-relaxed text-slate-500">
              Funciona em qualquer domínio (localhost, Cloud Run, intranet fabril ou offline) sem lista de domínios autorizados de terceiros.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
