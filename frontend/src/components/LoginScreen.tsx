import React, { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Lock,
  ShieldCheck,
  AlertCircle,
  KeyRound,
  Send,
  RefreshCw,
  ArrowLeft,
  CheckCircle2,
} from 'lucide-react';
import { api, setCsrfToken } from '../api';
import { AuthUser } from '../types';

interface Props {
  onSuccess: (user: AuthUser) => void;
}

type Step = 'credentials' | 'verify_2fa' | 'setup_2fa';

export const LoginScreen: React.FC<Props> = ({ onSuccess }) => {
  const [step, setStep] = useState<Step>('credentials');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);

  // 2FA challenge state
  const [challengeToken, setChallengeToken] = useState('');
  const [maskedTarget, setMaskedTarget] = useState('Telegram DM');
  const [botUsername, setBotUsername] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [resending, setResending] = useState(false);

  // First-time 2FA setup state
  const [setupToken, setSetupToken] = useState('');
  const [setupHandle, setSetupHandle] = useState('');
  const [setupLocked, setSetupLocked] = useState(false);
  const [setupBotLink, setSetupBotLink] = useState('');
  const [setupCodeSent, setSetupCodeSent] = useState(false);
  const [setupCode, setSetupCode] = useState('');

  const pollTimerRef = useRef<number | null>(null);
  const pollBusyRef = useRef(false);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  // Auto-poll /api/auth/2fa/poll while waiting on Telegram 2FA so 1-Tap Approve works immediately!
  useEffect(() => {
    stopPolling();
    if (step !== 'verify_2fa' || !challengeToken) return;

    pollTimerRef.current = window.setInterval(async () => {
      if (pollBusyRef.current) return;
      pollBusyRef.current = true;
      try {
        const pr = await api.poll2fa(challengeToken);
        if (pr && pr.ok && pr.status === 'logged_in' && pr.user) {
          stopPolling();
          setCsrfToken(pr.csrf_token || '');
          onSuccess(pr.user);
        } else if (pr && (pr.status === 'denied' || pr.status === 'expired')) {
          stopPolling();
          setError(
            pr.error ||
              (pr.status === 'denied'
                ? 'Login request was denied in Telegram.'
                : 'Verification code expired. Click Resend Code or sign in again.')
          );
        }
      } catch {
        // Ignore transient poll errors; user can still submit the code manually
      } finally {
        pollBusyRef.current = false;
      }
    }, 2500);

    return () => stopPolling();
  }, [step, challengeToken, onSuccess]);

  const handleCredentialsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      const res = await api.login(username.trim(), password);
      if (res.requires_2fa && res.challenge_token) {
        setChallengeToken(res.challenge_token);
        setMaskedTarget(res.masked_target || 'Telegram DM');
        setBotUsername(res.bot_username || '');
        setOtpCode('');
        setInfo(
          res.dm_warning
            ? res.dm_warning
            : `Code sent via ${res.masked_target || 'Telegram DM'}. Enter the 6-digit code below or tap Approve in Telegram.`
        );
        setStep('verify_2fa');
        return;
      }
      if (res.requires_2fa_setup && res.setup_token) {
        setSetupToken(res.setup_token);
        setSetupHandle(res.assigned_tg_handle || '');
        setSetupLocked(Boolean(res.tg_chat_id_locked));
        setBotUsername(res.bot_username || '');
        setSetupBotLink(res.bot_link || '');
        setSetupCodeSent(false);
        setSetupCode('');
        setStep('setup_2fa');
        return;
      }
      if (res.user) {
        setCsrfToken(res.csrf_token || '');
        onSuccess(res.user);
        return;
      }
      setError('Unexpected login response from server. Please try again.');
    } catch (err: any) {
      setError(err?.message || 'Sign in failed');
    } finally {
      setLoading(false);
    }
  };

  const handleVerify2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = otpCode.trim();
    if (!cleanCode) {
      setError('Enter the verification code sent to your Telegram.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const res = await api.verify2fa(challengeToken, cleanCode);
      if (res.ok && res.user) {
        stopPolling();
        setCsrfToken(res.csrf_token || '');
        onSuccess(res.user);
        return;
      }
      setError('Verification failed. Check your code and try again.');
    } catch (err: any) {
      setError(err?.message || 'Invalid or expired verification code');
    } finally {
      setLoading(false);
    }
  };

  const handleResend2fa = async () => {
    if (!challengeToken || resending) return;
    setError('');
    setInfo('');
    setResending(true);
    try {
      const res = await api.resend2fa(challengeToken);
      if (res.challenge_token) setChallengeToken(res.challenge_token);
      setInfo(res.dm_warning || 'A fresh Telegram 2FA code has been sent.');
    } catch (err: any) {
      setError(err?.message || 'Could not resend verification code');
    } finally {
      setResending(false);
    }
  };

  const handleSetupSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);
    try {
      const res = await api.setup2faSend(setupToken, setupHandle.trim());
      setSetupCodeSent(true);
      setInfo(res.message || 'Verification code sent to your Telegram. Enter it below to finish setup.');
    } catch (err: any) {
      setError(err?.message || 'Could not send setup verification code');
    } finally {
      setLoading(false);
    }
  };

  const handleSetupConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.setup2faConfirm(setupToken, setupCode.trim());
      if (res.ok && res.user) {
        setCsrfToken(res.csrf_token || '');
        onSuccess(res.user);
        return;
      }
      setError('Could not confirm 2FA setup.');
    } catch (err: any) {
      setError(err?.message || 'Invalid verification code');
    } finally {
      setLoading(false);
    }
  };

  const resetToCredentials = () => {
    stopPolling();
    setStep('credentials');
    setChallengeToken('');
    setOtpCode('');
    setSetupToken('');
    setSetupCode('');
    setError('');
    setInfo('');
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 px-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-indigo-600/20 border border-indigo-500/30 mb-4">
            <BarChart3 className="w-7 h-7 text-indigo-400" />
          </div>
          <h1 className="text-2xl font-bold text-white tracking-tight">Global Report</h1>
          <p className="text-sm text-slate-400 mt-1">
            Email Marketing Statistics &amp; Analytics Platform
          </p>
        </div>

        {step === 'credentials' && (
          <form
            onSubmit={handleCredentialsSubmit}
            className="bg-slate-900/90 border border-slate-800 rounded-2xl p-6 shadow-2xl space-y-5"
          >
            <div className="flex items-center gap-2 text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-3 py-2">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>Unified Aura Auth · Protected by Telegram 2FA</span>
            </div>

            {error && (
              <div className="flex items-center gap-2 text-sm text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2.5">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Username or Email
              </label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="you@domain.com"
                autoComplete="username"
                required
                className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-white text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
            >
              {loading ? 'Checking credentials...' : 'Sign In to Global Report'}
            </button>
          </form>
        )}

        {step === 'verify_2fa' && (
          <form
            onSubmit={handleVerify2fa}
            className="bg-slate-900/90 border border-slate-800 rounded-2xl p-6 shadow-2xl space-y-5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-indigo-300 font-semibold text-sm">
                <Send className="w-4 h-4" />
                <span>Telegram 2FA Verification</span>
              </div>
              <button
                type="button"
                onClick={resetToCredentials}
                className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
            </div>

            {info && (
              <div className="flex items-start gap-2 text-xs text-sky-300 bg-sky-500/10 border border-sky-500/25 rounded-lg px-3 py-2.5">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{info}</span>
              </div>
            )}

            {error && (
              <div className="flex items-center gap-2 text-sm text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2.5">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                6-Digit Telegram Code (or Emergency Backup Code)
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoFocus
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  placeholder="Enter 6-digit code"
                  required
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-white text-center tracking-[0.25em] font-mono text-base focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500"
                />
              </div>
              <p className="text-[11px] text-slate-400 mt-1.5">
                Sent to <strong className="text-slate-200">{maskedTarget}</strong>
                {botUsername ? ` via @${botUsername}` : ''}. Listening automatically if you tap{' '}
                <strong className="text-emerald-400">Approve</strong> in Telegram...
              </p>
            </div>

            <div className="flex gap-2">
              <button
                type="submit"
                disabled={loading}
                className="flex-1 py-2.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
              >
                {loading ? 'Verifying...' : 'Verify & Sign In'}
              </button>
              <button
                type="button"
                onClick={handleResend2fa}
                disabled={resending || loading}
                className="inline-flex items-center gap-1.5 py-2.5 px-3.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-50 text-slate-200 text-xs font-medium transition-colors"
                title="Resend Telegram 2FA code"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${resending ? 'animate-spin' : ''}`} />
                Resend
              </button>
            </div>
          </form>
        )}

        {step === 'setup_2fa' && (
          <form
            onSubmit={setupCodeSent ? handleSetupConfirm : handleSetupSend}
            className="bg-slate-900/90 border border-slate-800 rounded-2xl p-6 shadow-2xl space-y-5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-amber-300 font-semibold text-sm">
                <ShieldCheck className="w-4 h-4" />
                <span>Mandatory Telegram 2FA Setup</span>
              </div>
              <button
                type="button"
                onClick={resetToCredentials}
                className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-white transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
            </div>

            {setupBotLink && (
              <div className="text-xs text-slate-300 bg-slate-800/70 border border-slate-700 rounded-lg px-3 py-2.5">
                First send <code>/start</code> to{' '}
                <a
                  href={setupBotLink}
                  target="_blank"
                  rel="noreferrer"
                  className="text-indigo-400 underline font-semibold"
                >
                  @{botUsername || 'bot'}
                </a>{' '}
                in Telegram, then click Send Code below.
              </div>
            )}

            {info && (
              <div className="flex items-start gap-2 text-xs text-sky-300 bg-sky-500/10 border border-sky-500/25 rounded-lg px-3 py-2.5">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{info}</span>
              </div>
            )}

            {error && (
              <div className="flex items-center gap-2 text-sm text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2.5">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {!setupCodeSent ? (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Telegram Username or Chat ID
                  </label>
                  <input
                    type="text"
                    value={setupHandle}
                    onChange={(e) => setSetupHandle(e.target.value)}
                    disabled={setupLocked}
                    placeholder="@username or chat ID"
                    required
                    className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-white text-sm disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
                >
                  {loading ? 'Sending code...' : 'Send Telegram Verification Code'}
                </button>
              </>
            ) : (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    6-Digit Confirmation Code
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoFocus
                    value={setupCode}
                    onChange={(e) => setSetupCode(e.target.value)}
                    placeholder="Enter 6-digit code"
                    required
                    className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-700 text-white text-center tracking-[0.25em] font-mono text-base focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
                >
                  {loading ? 'Confirming...' : 'Enable 2FA & Sign In'}
                </button>
              </>
            )}
          </form>
        )}
      </div>
    </div>
  );
};
