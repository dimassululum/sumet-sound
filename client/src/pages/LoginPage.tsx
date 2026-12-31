import { useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, ArrowRight, AudioLines, CheckCircle2, Loader2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../hooks/useAuth';

export function LoginPage() {
  const { setUser } = useAuth();
  const [mode, setMode] = useState<'login' | 'activate' | 'forgot'>('login');
  const [forgotStep, setForgotStep] = useState<'request' | 'verify'>('request');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [name, setName] = useState('');
  const [otpCode, setOtpCode] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [needsActivationHint, setNeedsActivationHint] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const switchMode = (next: 'login' | 'activate' | 'forgot') => {
    setMode(next);
    setError(null);
    setInfo(null);
    setNeedsActivationHint(false);
    if (next === 'forgot') {
      setForgotStep('request');
      setOtpCode('');
      setPassword('');
      setConfirmPassword('');
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setNeedsActivationHint(false);
    setLoading(true);
    try {
      const res = await api.auth.login({ email: email.trim(), password });
      setUser(res.user);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'NEEDS_ACTIVATION') {
        setNeedsActivationHint(true);
      }
      setError(err instanceof Error ? err.message : 'Login gagal.');
    } finally {
      setLoading(false);
    }
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (password !== confirmPassword) {
      setError('Konfirmasi password tidak cocok.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.auth.activate({
        email: email.trim(),
        name: name.trim() || undefined,
        password,
      });
      setUser(res.user);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'ALREADY_ACTIVE') {
        setMode('login');
      }
      setError(err instanceof Error ? err.message : 'Aktivasi gagal.');
    } finally {
      setLoading(false);
    }
  };

  const handleRequestOtp = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!email.trim() || loading) return;
    setError(null);
    setInfo(null);
    setNeedsActivationHint(false);
    setLoading(true);
    try {
      const res = await api.auth.forgotPassword(email.trim());
      setForgotStep('verify');
      setResendCooldown(60);
      setInfo(res.message);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'NEEDS_ACTIVATION') {
        setNeedsActivationHint(true);
      }
      setError(err instanceof Error ? err.message : 'Gagal mengirim kode OTP.');
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (password !== confirmPassword) {
      setError('Konfirmasi password tidak cocok.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.auth.resetPassword({
        email: email.trim(),
        code: otpCode.trim(),
        newPassword: password,
      });
      setUser(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset password gagal.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-paper text-ink flex items-center justify-center p-6">
      <div className="w-full max-w-[360px] space-y-6">
        {/* Clean Brand Mark + Subtitle */}
        <div className="space-y-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-vermilion text-white">
              <AudioLines className="w-5 h-5" />
            </div>
            <h1 className="text-lg font-extrabold tracking-tight text-ink">Sumet Sound</h1>
          </div>
          <p className="text-xs text-muted italic">
            Wagir&apos;s man once said : &ldquo;Disumet sek sound e lek!&rdquo;
          </p>
        </div>

        {/* Navigation Header */}
        {mode === 'forgot' ? (
          <div className="flex items-center justify-between border-b border-ink/[0.1] pb-2.5">
            <span className="text-xs font-bold text-ink">Reset Password</span>
            <button
              type="button"
              onClick={() => switchMode('login')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-muted hover:text-ink transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Kembali
            </button>
          </div>
        ) : (
          <div className="flex gap-6 border-b border-ink/[0.1] text-xs font-bold">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`pb-2.5 -mb-px border-b-2 transition ${
                mode === 'login'
                  ? 'border-ink text-ink'
                  : 'border-transparent text-muted hover:text-ink'
              }`}
            >
              Masuk
            </button>
            <button
              type="button"
              onClick={() => switchMode('activate')}
              className={`pb-2.5 -mb-px border-b-2 transition ${
                mode === 'activate'
                  ? 'border-ink text-ink'
                  : 'border-transparent text-muted hover:text-ink'
              }`}
            >
              Aktivasi
            </button>
          </div>
        )}

        {info && (
          <div className="flex items-start gap-2 rounded-xl bg-surface border border-emerald-200 p-3 text-xs text-emerald-800">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span className="font-medium">{info}</span>
          </div>
        )}

        {error && (
          <div className="rounded-xl bg-vermilion-soft border border-vermilion/20 p-3 text-xs text-vermilion space-y-2">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="font-medium">{error}</span>
            </div>
            {needsActivationHint && (
              <button
                type="button"
                onClick={() => switchMode('activate')}
                className="inline-flex items-center gap-1 rounded-lg bg-ink hover:bg-ink/85 px-2.5 py-1 text-[11px] font-bold text-white transition"
              >
                Buka Aktivasi
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>
        )}

        {/* === MODE 1: LOGIN === */}
        {mode === 'login' && (
          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-ink mb-1.5">Email Kantor</label>
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nama@kantor.com"
                className="w-full rounded-xl border border-ink/15 bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-faint focus:border-ink/45 focus:outline-none transition"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-ink">Password</label>
                <button
                  type="button"
                  onClick={() => switchMode('forgot')}
                  className="text-[11px] font-semibold text-muted hover:text-vermilion transition"
                >
                  Lupa password?
                </button>
              </div>
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-ink/15 bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-faint focus:border-ink/45 focus:outline-none transition"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-ink hover:bg-ink/85 disabled:opacity-45 py-2.5 text-sm font-bold text-white transition"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              Masuk
            </button>
          </form>
        )}

        {/* === MODE 2: AKTIVASI === */}
        {mode === 'activate' && (
          <form onSubmit={handleActivate} className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-ink mb-1.5">Email Kantor</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nama@kantor.com"
                className="w-full rounded-xl border border-ink/15 bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-faint focus:border-ink/45 focus:outline-none transition"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-ink mb-1.5">Nickname</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="BudiSpeed46"
                className="w-full rounded-xl border border-ink/15 bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-faint focus:border-ink/45 focus:outline-none transition"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-ink mb-1.5">Password</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min. 6 karakter"
                  className="w-full rounded-xl border border-ink/15 bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-faint focus:border-ink/45 focus:outline-none transition"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-ink mb-1.5">Ulangi</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Ketik ulang"
                  className="w-full rounded-xl border border-ink/15 bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-faint focus:border-ink/45 focus:outline-none transition"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-vermilion hover:bg-vermilion-hover disabled:opacity-45 py-2.5 text-sm font-bold text-white transition mt-1"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              Aktifkan Akun
            </button>
          </form>
        )}

        {/* === MODE 3: FORGOT / RESET PASSWORD (2-STEP OTP) === */}
        {mode === 'forgot' && forgotStep === 'request' && (
          <form onSubmit={(e) => void handleRequestOtp(e)} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-ink mb-1.5">Email Kantor</label>
              <input
                type="email"
                required
                autoFocus
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nama@kantor.com"
                className="w-full rounded-xl border border-ink/15 bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-faint focus:border-ink/45 focus:outline-none transition"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-ink hover:bg-ink/85 disabled:opacity-45 py-2.5 text-sm font-bold text-white transition"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              Kirim Kode OTP
            </button>
          </form>
        )}

        {mode === 'forgot' && forgotStep === 'verify' && (
          <form onSubmit={handleResetPassword} className="space-y-3.5">
            <div className="flex items-center justify-between gap-2 rounded-xl bg-surface border border-ink/10 px-3 py-2 text-xs">
              <span className="truncate font-medium text-ink">{email}</span>
              <button
                type="button"
                onClick={() => {
                  setForgotStep('request');
                  setError(null);
                  setInfo(null);
                }}
                className="font-semibold text-muted hover:text-ink shrink-0"
              >
                Ganti
              </button>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-ink">Kode OTP (6 digit)</label>
                <button
                  type="button"
                  disabled={resendCooldown > 0 || loading}
                  onClick={() => void handleRequestOtp()}
                  className="text-[11px] font-semibold text-muted hover:text-vermilion disabled:opacity-50 transition"
                >
                  {resendCooldown > 0 ? `Kirim ulang (${resendCooldown}d)` : 'Kirim ulang'}
                </button>
              </div>
              <input
                type="text"
                inputMode="numeric"
                required
                autoFocus
                maxLength={8}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value)}
                placeholder="000000"
                className="w-full rounded-xl border border-ink/15 bg-surface px-3.5 py-2.5 text-center font-mono text-lg font-bold tracking-[0.35em] text-ink placeholder:text-faint focus:border-ink/45 focus:outline-none transition"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-ink mb-1.5">
                  Password Baru
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min. 6 karakter"
                  className="w-full rounded-xl border border-ink/15 bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-faint focus:border-ink/45 focus:outline-none transition"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-ink mb-1.5">Ulangi</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Ketik ulang"
                  className="w-full rounded-xl border border-ink/15 bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-faint focus:border-ink/45 focus:outline-none transition"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-vermilion hover:bg-vermilion-hover disabled:opacity-45 py-2.5 text-sm font-bold text-white transition mt-1"
            >
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              Simpan Password & Masuk
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
