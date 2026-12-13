import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { useProject } from '../context/ProjectContext';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const DEMO_EMAIL = 'demo@briefready.app';
const DEMO_PASSWORD = 'Demo@1234';

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { isAuthenticated, login, demoLogin } = useAuth();
  const { settings, updateSettings } = useSettings();
  const { setActiveProjectId } = useProject();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [copyToast, setCopyToast] = useState('');
  const [copiedField, setCopiedField] = useState('');
  const skipAutoRedirectRef = useRef(false);

  const isLight =
    settings.theme === 'light' ||
    (settings.theme === 'system' &&
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-color-scheme: light)')?.matches);

  const fromLocation = location.state?.from;
  const redirectPath =
    fromLocation && fromLocation.pathname && fromLocation.pathname !== '/login'
      ? `${fromLocation.pathname}${fromLocation.search || ''}`
      : '/dashboard';

  const statusToast = location.state?.toast || '';

  useEffect(() => {
    if (isAuthenticated && !skipAutoRedirectRef.current) {
      navigate(redirectPath, { replace: true });
    }
  }, [isAuthenticated, navigate, redirectPath]);

  const validate = () => {
    const errors = {};
    const cleanEmail = email.trim();
    if (!cleanEmail || !EMAIL_RE.test(cleanEmail)) {
      errors.email = 'Please enter a valid email address.';
    }
    if (!password) {
      errors.password = 'Please enter your password.';
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitError('');
    if (!validate()) return;

    setSubmitting(true);
    try {
      await login({ email: email.trim(), password, remember_me: rememberMe });
      navigate(redirectPath, { replace: true });
    } catch (err) {
      setSubmitError(err.message || 'Invalid email or password');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoLogin = async () => {
    setFieldErrors({});
    setSubmitError('');
    setDemoLoading(true);
    skipAutoRedirectRef.current = true;
    try {
      const res = await demoLogin();
      if (res?.demo_project_id) {
        setActiveProjectId(res.demo_project_id);
        navigate(`/project/${res.demo_project_id}/workspace`, { replace: true });
      } else {
        navigate('/dashboard', { replace: true });
      }
    } catch (err) {
      skipAutoRedirectRef.current = false;
      setSubmitError(err.message || 'Could not sign in as Demo User.');
    } finally {
      setDemoLoading(false);
    }
  };

  const handleCopyDemoValue = async (field, value) => {
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      }
    } catch {
      // Ignore clipboard permission errors in restricted contexts
    }
    setCopiedField(field);
    setCopyToast('Copied');
    setTimeout(() => {
      setCopiedField((prev) => (prev === field ? '' : prev));
      setCopyToast('');
    }, 2000);
  };

  const handleFillDemoForm = () => {
    setEmail(DEMO_EMAIL);
    setPassword(DEMO_PASSWORD);
    setFieldErrors({});
    setSubmitError('');
  };

  return (
    <div className="min-h-screen bg-[#F5F7FB] text-[#172033] dark:bg-[#070B14] dark:text-slate-100 flex flex-col">
      <header className="border-b border-[#E2E8F0] bg-white/95 backdrop-blur-md dark:border-slate-800/80 dark:bg-[#070B14]/90">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5 text-[#172033] hover:opacity-90 dark:text-white">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-violet-600 shadow-glow">
              <ShieldCheck className="h-5 w-5 text-white" aria-hidden="true" />
            </div>
            <div>
              <span className="text-base font-bold tracking-tight text-[#172033] dark:text-white">BriefReady</span>
              <span className="hidden text-[11px] text-[#64748B] dark:text-slate-400 sm:block">
                Verified Project Briefs
              </span>
            </div>
          </Link>

          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Toggle Light or Dark theme"
              onClick={() =>
                updateSettings({ theme: settings.theme === 'light' ? 'dark' : 'light' })
              }
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#CBD5E1] bg-white text-[#334155] hover:text-[#172033] dark:border-slate-700 dark:bg-navy-900 dark:text-slate-300 dark:hover:text-white"
            >
              {settings.theme === 'light' ? (
                <Moon className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Sun className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
            <Link
              to="/signup"
              className="rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#172033] transition hover:border-slate-400 dark:border-slate-700 dark:bg-navy-900 dark:text-slate-200 dark:hover:border-slate-500 dark:hover:text-white"
            >
              Create Account
            </Link>
          </div>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-10 sm:px-6">
        <div className="w-full max-w-4xl overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-xl dark:border-slate-800 dark:bg-navy-900/95 dark:shadow-2xl md:grid md:grid-cols-12">
          {/* Left brand panel */}
          <div className="auth-brand-panel flex flex-col justify-between border-b border-[#E2E8F0] bg-gradient-to-br from-blue-50 via-slate-50 to-indigo-50 p-8 dark:border-slate-800 dark:from-[#0B1224] dark:via-navy-950 dark:to-[#111B36] md:col-span-5 md:border-b-0 md:border-r">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-100/80 px-3 py-1 text-[11px] font-semibold text-blue-800 dark:border-blue-500/35 dark:bg-blue-500/10 dark:text-blue-300">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>BriefReady Workspace</span>
              </div>
              <h1 className="mt-5 text-2xl font-extrabold tracking-tight text-[#172033] dark:text-white">
                Never build on an assumption again.
              </h1>
              <p className="mt-2 text-xs leading-relaxed text-[#64748B] dark:text-slate-300">
                Sign in to access your project briefs, requirement evidence, clarification threads, and readiness gates.
              </p>

              <ul className="mt-6 space-y-3 text-xs text-[#334155] dark:text-slate-200">
                {[
                  'Trace every scope item to exact client quotes.',
                  'Isolate AI suggestions from confirmed promises.',
                  'Measure readiness deterministically before quoting.',
                ].map((benefit) => (
                  <li key={benefit} className="flex items-start gap-2.5">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
                    <span>{benefit}</span>
                  </li>
                ))}
              </ul>
            </div>

            <p className="mt-8 text-[11px] text-[#64748B] dark:text-slate-400">
              Your briefs and client threads stay isolated inside your account.
            </p>
          </div>

          {/* Right login form */}
          <div className="p-7 sm:p-8 md:col-span-7">
            <h2 className="text-xl font-bold text-[#172033] dark:text-white">Log in to BriefReady</h2>
            <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400">
              Enter your email and password, or continue with the seeded demo account.
            </p>

            {statusToast && (
              <div
                role="status"
                className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2.5 text-xs font-medium text-emerald-200"
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{statusToast}</span>
              </div>
            )}

            {submitError && (
              <div
                role="alert"
                className="mt-4 flex items-center gap-2 rounded-xl border border-rose-500/45 bg-rose-500/10 px-3.5 py-2.5 text-xs font-medium text-rose-200"
              >
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{submitError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
              <div>
                <label htmlFor="login-email" className="mb-1.5 block text-xs font-semibold text-slate-200">
                  Email address
                </label>
                <input
                  id="login-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (fieldErrors.email) setFieldErrors((p) => ({ ...p, email: '' }));
                  }}
                  placeholder="you@studio.com"
                  aria-invalid={Boolean(fieldErrors.email)}
                  aria-describedby={fieldErrors.email ? 'login-email-error' : undefined}
                  className="w-full rounded-xl border border-slate-700 bg-navy-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
                {fieldErrors.email && (
                  <p id="login-email-error" role="alert" className="mt-1 text-xs text-rose-300">
                    {fieldErrors.email}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="login-password" className="mb-1.5 block text-xs font-semibold text-slate-200">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="login-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (fieldErrors.password) setFieldErrors((p) => ({ ...p, password: '' }));
                    }}
                    placeholder="Enter your password"
                    aria-invalid={Boolean(fieldErrors.password)}
                    aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
                    className="w-full rounded-xl border border-slate-700 bg-navy-950 px-3.5 py-2.5 pr-10 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-400 hover:text-white"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
                {fieldErrors.password && (
                  <p id="login-password-error" role="alert" className="mt-1 text-xs text-rose-300">
                    {fieldErrors.password}
                  </p>
                )}
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 accent-blue-500"
                />
                <span>Remember me for 7 days</span>
              </label>

              <button
                type="submit"
                disabled={submitting || demoLoading}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:from-blue-500 hover:to-violet-500 disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                <span>{submitting ? 'Logging in...' : 'Log in'}</span>
              </button>
            </form>

            <div className="my-5 flex items-center gap-3 text-[11px] uppercase tracking-wider text-slate-500">
              <div className="h-px flex-1 bg-slate-800" />
              <span>or</span>
              <div className="h-px flex-1 bg-slate-800" />
            </div>

            <button
              type="button"
              onClick={handleDemoLogin}
              disabled={submitting || demoLoading}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm font-semibold text-blue-800 transition hover:bg-blue-100 disabled:opacity-60 dark:border-blue-500/45 dark:bg-blue-500/10 dark:text-blue-200 dark:hover:bg-blue-500/20"
            >
              {demoLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{demoLoading ? 'Signing in as Demo User...' : 'Continue as Demo User'}</span>
            </button>

            <section
              aria-label="Demo credentials"
              className={`mt-4 rounded-xl border p-3.5 text-xs ${
                isLight
                  ? 'border-slate-300 bg-slate-50 text-slate-900'
                  : 'border-slate-700/90 bg-navy-950/90 text-slate-200'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3
                  className={`text-xs font-bold ${
                    isLight ? 'text-slate-900' : 'text-white'
                  }`}
                >
                  Demo account (for judges and testers)
                </h3>
                {copyToast && (
                  <span
                    role="status"
                    aria-live="polite"
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                      isLight
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                        : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                    }`}
                  >
                    <Check className="h-3 w-3" aria-hidden="true" />
                    <span>{copyToast}</span>
                  </span>
                )}
              </div>

              <div className="mt-2.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 break-all">
                    <span className={isLight ? 'font-semibold text-slate-700' : 'font-semibold text-slate-300'}>
                      Email:{' '}
                    </span>
                    <span className={`font-mono ${isLight ? 'text-slate-900' : 'text-white'}`}>
                      {DEMO_EMAIL}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopyDemoValue('email', DEMO_EMAIL)}
                    aria-label="Copy demo email"
                    title="Copy demo email"
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400 ${
                      isLight
                        ? 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                        : 'border-slate-700 bg-navy-900 text-slate-200 hover:border-slate-500 hover:text-white'
                    }`}
                  >
                    {copiedField === 'email' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>Copy</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 break-all">
                    <span className={isLight ? 'font-semibold text-slate-700' : 'font-semibold text-slate-300'}>
                      Password:{' '}
                    </span>
                    <span className={`font-mono ${isLight ? 'text-slate-900' : 'text-white'}`}>
                      {DEMO_PASSWORD}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopyDemoValue('password', DEMO_PASSWORD)}
                    aria-label="Copy demo password"
                    title="Copy demo password"
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400 ${
                      isLight
                        ? 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                        : 'border-slate-700 bg-navy-900 text-slate-200 hover:border-slate-500 hover:text-white'
                    }`}
                  >
                    {copiedField === 'password' ? (
                      <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>Copy</span>
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={handleFillDemoForm}
                disabled={submitting || demoLoading}
                className={`mt-3 inline-flex w-full items-center justify-center rounded-lg border px-3 py-1.5 text-xs font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400 disabled:opacity-60 ${
                  isLight
                    ? 'border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100'
                    : 'border-slate-700 bg-navy-900 text-slate-100 hover:border-slate-500 hover:bg-slate-800'
                }`}
              >
                Fill in the form
              </button>
            </section>

            <p
              className={`mt-2 text-center text-[11px] ${
                isLight ? 'text-slate-600' : 'text-slate-400'
              }`}
            >
              Demo data only. Do not enter real client details.
            </p>

            <p className="mt-4 text-center text-xs text-slate-400">
              New to BriefReady?{' '}
              <Link to="/signup" className="font-semibold text-blue-300 hover:text-blue-200 hover:underline">
                Create an account
              </Link>
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
