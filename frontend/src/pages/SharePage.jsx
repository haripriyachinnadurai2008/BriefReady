import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, FileWarning, Loader2, ShieldCheck } from 'lucide-react';
import { BriefDocumentPreview } from '../components/BriefDocumentPreview';
import { api } from '../services/api';

export function SharePage() {
  const { token } = useParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [clientName, setClientName] = useState('');
  const [comment, setComment] = useState('');
  const [actionDone, setActionDone] = useState('');

  const loadShare = useCallback(async () => {
    setError('');
    try {
      const res = await api.getSharedBrief(token);
      setData(res);
      setClientName(res?.approval?.client_name || '');
    } catch (err) {
      setError(err.message || 'Shared brief link is invalid or unavailable.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadShare();
  }, [loadShare]);

  const handleRespond = async (action) => {
    setSubmitting(true);
    setError('');
    try {
      const res = await api.respondSharedBrief(token, {
        action,
        client_name: clientName,
        comment,
      });
      setData(res);
      setActionDone(
        action === 'confirm'
          ? 'Thank you — brief confirmation recorded with timestamp.'
          : 'Change request recorded and shared with the team.'
      );
    } catch (err) {
      setError(err.message || 'Could not submit response.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 px-4 py-8 text-slate-100">
      <div className="mx-auto max-w-4xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/90 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-blue-400" aria-hidden="true" />
            <span className="text-sm font-extrabold tracking-tight text-white">
              BriefReady · Client Brief Review
            </span>
          </div>
          <span className="text-xs text-slate-400">Read-only public confirmation view</span>
        </header>

        {loading ? (
          <div className="flex items-center justify-center py-20 text-sm text-slate-400">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Loading brief...
          </div>
        ) : error && !data ? (
          <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-8 text-center text-sm text-rose-200">
            {error}
          </div>
        ) : (
          <>
            {actionDone && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-3 text-xs font-semibold text-emerald-200"
              >
                <CheckCircle2 className="h-4 w-4 text-emerald-300" aria-hidden="true" />
                <span>{actionDone}</span>
              </div>
            )}

            <BriefDocumentPreview documentData={data?.document} />

            {/* Client Confirm / Request Change Bar */}
            <section className="mx-auto max-w-[794px] space-y-4 rounded-2xl border border-slate-800 bg-slate-900/95 p-6 text-xs">
              <h2 className="text-sm font-bold text-white">Client Confirmation</h2>
              <p className="text-slate-400">
                Review the confirmed scope above and either confirm sign-off or request a change.
              </p>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1 block font-semibold text-slate-300">Your Name</span>
                  <input
                    type="text"
                    aria-label="Your name"
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder="Enter your name"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block font-semibold text-slate-300">
                    Optional Note / Change Request
                  </span>
                  <input
                    type="text"
                    aria-label="Optional note or change request"
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="Any comments or adjustments needed..."
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                  />
                </label>
              </div>

              {error && <p className="text-rose-300">{error}</p>}

              <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleRespond('request_change')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2.5 font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                >
                  <FileWarning className="h-4 w-4" aria-hidden="true" />
                  <span>Request change</span>
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleRespond('confirm')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>Confirm</span>
                </button>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
