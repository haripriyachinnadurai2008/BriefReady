import { Link } from 'react-router-dom';
import { ArrowLeft, Compass, Home } from 'lucide-react';

export function NotFoundPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#070B14] px-4 text-center text-slate-100">
      <div className="max-w-md rounded-2xl border border-slate-800 bg-navy-900/90 p-8 shadow-2xl">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-blue-500/40 bg-blue-500/15 text-blue-300">
          <Compass className="h-6 w-6" aria-hidden="true" />
        </div>
        <p className="mt-4 font-mono text-xs font-bold uppercase tracking-widest text-blue-300">
          404 Error
        </p>
        <h1 className="mt-1 text-2xl font-extrabold text-white">Page Not Found</h1>
        <p className="mt-2 text-xs leading-relaxed text-slate-400">
          The route you requested doesn&apos;t exist or the project link may have moved.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Dashboard</span>
          </Link>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-navy-950 px-4 py-2 text-xs font-semibold text-slate-200 hover:border-slate-500"
          >
            <Home className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Home</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
