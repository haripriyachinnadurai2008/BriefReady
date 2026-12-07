import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Menu, Moon, Settings, ShieldCheck, Sun, X } from 'lucide-react';
import { useSettings } from '../context/SettingsContext';
import { ModeBadge } from './ModeBadge';

export function Navbar({ variant = 'marketing', modeInfo }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const { settings, updateSettings } = useSettings();

  const navLinks = [
    { label: 'How It Works', href: '/#how-it-works' },
    { label: 'Features', href: '/#features' },
    { label: 'Trust Layer', href: '/#trust-layer' },
    { label: 'Demo', href: '/#demo' },
  ];

  const handleAnchorClick = () => {
    setMobileOpen(false);
  };

  return (
    <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#070B14]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
        <div className="flex items-center gap-3">
          <Link
            to="/"
            className="flex items-center gap-2.5 rounded-lg text-white transition hover:opacity-90"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-violet-600 shadow-glow">
              <ShieldCheck className="h-5 w-5 text-white" aria-hidden="true" />
            </div>
            <div>
              <span className="text-base font-bold tracking-tight text-white">BriefReady</span>
              <span className="hidden text-[11px] text-slate-400 sm:block">
                Verified Project Briefs
              </span>
            </div>
          </Link>
        </div>

        {variant === 'marketing' ? (
          <>
            <nav aria-label="Primary navigation" className="hidden items-center gap-5 md:flex">
              {navLinks.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  className="text-sm font-medium text-slate-300 transition hover:text-white"
                >
                  {item.label}
                </a>
              ))}
              <Link
                to="/evidence"
                className={`text-sm font-medium transition ${
                  location.pathname === '/evidence' ? 'text-blue-300' : 'text-slate-300 hover:text-white'
                }`}
              >
                Evidence
              </Link>
            </nav>

            <div className="hidden items-center gap-3 md:flex">
              <button
                type="button"
                aria-label="Toggle Light or Dark theme"
                onClick={() =>
                  updateSettings({ theme: settings.theme === 'light' ? 'dark' : 'light' })
                }
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-navy-900 text-slate-300 hover:text-white"
              >
                {settings.theme === 'light' ? (
                  <Moon className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Sun className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
              {modeInfo && <ModeBadge mode={modeInfo.mode} notice={modeInfo.notice} />}
              <Link
                to="/login"
                className="rounded-lg border border-slate-700 bg-navy-900 px-3.5 py-2 text-sm font-semibold text-slate-200 transition hover:border-slate-500 hover:text-white"
              >
                Login
              </Link>
              <a
                href="#demo"
                className="rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:from-blue-500 hover:to-violet-500"
              >
                Try Interactive Demo
              </a>
            </div>
          </>
        ) : (
          <>
            <nav aria-label="App navigation" className="hidden items-center gap-2 md:flex">
              <Link
                to="/dashboard"
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                  location.pathname === '/dashboard' || location.pathname === '/app'
                    ? 'bg-blue-600/20 text-blue-300 border border-blue-500/40'
                    : 'text-slate-300 hover:bg-navy-800 hover:text-white'
                }`}
              >
                Dashboard
              </Link>
              <Link
                to="/#demo"
                className="rounded-lg px-3 py-1.5 text-sm font-medium text-slate-300 transition hover:bg-navy-800 hover:text-white"
              >
                Interactive Demo
              </Link>
              <Link
                to="/evidence"
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                  location.pathname === '/evidence'
                    ? 'bg-blue-600/20 text-blue-300 border border-blue-500/40'
                    : 'text-slate-300 hover:bg-navy-800 hover:text-white'
                }`}
              >
                Evidence
              </Link>
              <Link
                to="/settings"
                aria-label="Settings"
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                  location.pathname === '/settings'
                    ? 'bg-blue-600/20 text-blue-300 border border-blue-500/40'
                    : 'text-slate-300 hover:bg-navy-800 hover:text-white'
                }`}
              >
                <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Settings</span>
              </Link>
            </nav>

            <div className="hidden items-center gap-3 md:flex">
              <button
                type="button"
                aria-label="Toggle Light or Dark theme"
                onClick={() =>
                  updateSettings({ theme: settings.theme === 'light' ? 'dark' : 'light' })
                }
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-navy-900 text-slate-300 hover:text-white"
              >
                {settings.theme === 'light' ? (
                  <Moon className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Sun className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
              {modeInfo && <ModeBadge mode={modeInfo.mode} notice={modeInfo.notice} />}
              <Link
                to="/new"
                className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition ${
                  location.pathname === '/new' || location.pathname === '/app/new'
                    ? 'bg-blue-500 ring-2 ring-blue-400/50'
                    : 'bg-gradient-to-r from-blue-600 to-violet-600 hover:from-blue-500 hover:to-violet-500'
                }`}
              >
                <span>Create New Brief</span>
              </Link>
            </div>
          </>
        )}

        <button
          type="button"
          className="inline-flex items-center justify-center rounded-lg border border-slate-700 bg-navy-900 p-2 text-slate-300 hover:text-white md:hidden"
          onClick={() => setMobileOpen((prev) => !prev)}
          aria-expanded={mobileOpen}
          aria-label="Toggle navigation menu"
        >
          {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </div>

      {mobileOpen && (
        <div className="border-t border-slate-800 bg-navy-950 px-4 py-4 md:hidden">
          {modeInfo && (
            <div className="mb-3">
              <ModeBadge mode={modeInfo.mode} notice={modeInfo.notice} />
            </div>
          )}
          <div className="flex flex-col gap-2">
            {variant === 'marketing' ? (
              <>
                {navLinks.map((item) => (
                  <a
                    key={item.href}
                    href={item.href}
                    onClick={handleAnchorClick}
                    className="rounded-lg px-3 py-2 text-sm font-medium text-slate-300 hover:bg-navy-900 hover:text-white"
                  >
                    {item.label}
                  </a>
                ))}
                <Link
                  to="/evidence"
                  onClick={handleAnchorClick}
                  className="rounded-lg px-3 py-2 text-sm font-medium text-slate-300 hover:bg-navy-900 hover:text-white"
                >
                  Evidence
                </Link>
                <Link
                  to="/dashboard"
                  onClick={handleAnchorClick}
                  className="mt-2 rounded-lg border border-slate-700 bg-navy-900 px-3 py-2 text-center text-sm font-semibold text-white"
                >
                  Open App
                </Link>
                <a
                  href="#demo"
                  onClick={handleAnchorClick}
                  className="rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 px-3 py-2 text-center text-sm font-semibold text-white"
                >
                  Try Interactive Demo
                </a>
              </>
            ) : (
              <>
                <Link
                  to="/dashboard"
                  onClick={handleAnchorClick}
                  className="rounded-lg px-3 py-2 text-sm font-medium text-slate-200 hover:bg-navy-900"
                >
                  Dashboard
                </Link>
                <Link
                  to="/new"
                  onClick={handleAnchorClick}
                  className="rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 px-3 py-2 text-center text-sm font-semibold text-white"
                >
                  Create New Brief
                </Link>
                <Link
                  to="/#demo"
                  onClick={handleAnchorClick}
                  className="rounded-lg px-3 py-2 text-sm font-medium text-slate-300 hover:bg-navy-900"
                >
                  Interactive Demo
                </Link>
                <Link
                  to="/"
                  onClick={handleAnchorClick}
                  className="rounded-lg px-3 py-2 text-sm font-medium text-slate-400 hover:bg-navy-900"
                >
                  Landing Page
                </Link>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
