import { useState } from 'react';
import { AlertCircle, ArrowRight, AudioLines, Loader2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../hooks/useAuth';

export function LoginPage() {
  const { setUser } = useAuth();
  const [tab, setTab] = useState<'login' | 'activate'>('login');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [name, setName] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsActivationHint, setNeedsActivationHint] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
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
        setTab('login');
      }
      setError(err instanceof Error ? err.message : 'Aktivasi gagal.');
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

        {/* Underline Tabs */}
        <div className="flex gap-6 border-b border-ink/[0.1] text-xs font-bold">
          <button
            type="button"
            onClick={() => {
              setTab('login');
              setError(null);
              setNeedsActivationHint(false);
            }}
            className={`pb-2.5 -mb-px border-b-2 transition ${
              tab === 'login'
                ? 'border-ink text-ink'
                : 'border-transparent text-muted hover:text-ink'
            }`}
          >
            Masuk
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('activate');
              setError(null);
              setNeedsActivationHint(false);
            }}
            className={`pb-2.5 -mb-px border-b-2 transition ${
              tab === 'activate'
                ? 'border-ink text-ink'
                : 'border-transparent text-muted hover:text-ink'
            }`}
          >
            Aktivasi
          </button>
        </div>

        {error && (
          <div className="rounded-xl bg-vermilion-soft border border-vermilion/20 p-3 text-xs text-vermilion space-y-2">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="font-medium">{error}</span>
            </div>
            {needsActivationHint && (
              <button
                type="button"
                onClick={() => {
                  setTab('activate');
                  setError(null);
                  setNeedsActivationHint(false);
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-ink hover:bg-ink/85 px-2.5 py-1 text-[11px] font-bold text-white transition"
              >
                Buka Aktivasi
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>
        )}

        {tab === 'login' ? (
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
              <label className="block text-xs font-semibold text-ink mb-1.5">Password</label>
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
        ) : (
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
      </div>
    </div>
  );
}
