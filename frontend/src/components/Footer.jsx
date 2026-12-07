import { Link } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';

export function Footer() {
  return (
    <footer className="border-t border-slate-800/80 bg-[#050811] py-12 text-slate-400">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid gap-8 md:grid-cols-4">
          <div className="md:col-span-2">
            <div className="flex items-center gap-2.5 text-white">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-violet-600">
                <ShieldCheck className="h-4 w-4 text-white" aria-hidden="true" />
              </div>
              <span className="text-base font-bold tracking-tight">BriefReady</span>
            </div>
            <p className="mt-3 max-w-md text-sm leading-relaxed text-slate-400">
              Turn vague project requests into clear, verified project briefs. Built for websites
              and apps with deterministic backend verification and human approval.
            </p>
            <p className="mt-2 text-xs text-slate-500">
              Single-user local app — no user accounts, login, or hidden cloud sync.
            </p>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Navigation
            </h3>
            <ul className="mt-3 space-y-2 text-sm">
              <li>
                <a href="#how-it-works" className="hover:text-white">
                  How It Works
                </a>
              </li>
              <li>
                <a href="#trust-layer" className="hover:text-white">
                  Trust Layer
                </a>
              </li>
              <li>
                <a href="#features" className="hover:text-white">
                  Features
                </a>
              </li>
              <li>
                <a href="#demo" className="hover:text-white">
                  Interactive Demo
                </a>
              </li>
              <li>
                <Link to="/evidence" className="hover:text-white">
                  Benchmark &amp; Evidence
                </Link>
              </li>
              <li>
                <Link to="/app" className="hover:text-white">
                  Open App Dashboard
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Architecture
            </h3>
            <ul className="mt-3 space-y-1.5 text-xs text-slate-400">
              <li>Frontend: React, Vite, Tailwind CSS</li>
              <li>Backend: FastAPI, Pydantic, SQLAlchemy</li>
              <li>Database: SQLite (PostgreSQL-ready)</li>
              <li>AI: Groq JSON mode + deterministic fallback</li>
              <li>PDF Export: ReportLab</li>
            </ul>
          </div>
        </div>

        <div className="mt-10 flex flex-col items-start justify-between gap-3 border-t border-slate-800/80 pt-6 text-xs text-slate-500 sm:flex-row sm:items-center">
          <p>© {new Date().getFullYear()} BriefReady. All rights reserved.</p>
          <p className="font-medium text-slate-300">Built by Team Tech Titans for CodeAstra</p>
        </div>
      </div>
    </footer>
  );
}
