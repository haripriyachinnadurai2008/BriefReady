import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, Loader2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { api } from '../services/api';
import { formatDateTime } from '../utils/formatters';
import { PriorityBadge } from '../components/StatusBadge';

export function ClientRespondPage() {
  const { token } = useParams();
  const [info, setInfo] = useState(null);
  const [answers, setAnswers] = useState({});
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setError('');
    api
      .getPublicRespond(token)
      .then((res) => {
        if (mounted) setInfo(res);
      })
      .catch((err) => {
        if (mounted) setError(err.message || 'This client question link is invalid or expired.');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [token]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await api.submitPublicRespond(token, { answers });
      setSubmitted(true);
    } catch (err) {
      setError(err.message || 'Could not submit answers.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#070B14] px-4 py-8 text-slate-100 sm:px-6">
      <div className="mx-auto max-w-2xl">
        <div className="mb-6 flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-violet-600">
            <ShieldCheck className="h-5 w-5 text-white" />
          </div>
          <div>
            <span className="text-base font-bold text-white">BriefReady</span>
            <p className="text-xs text-slate-400">Client Clarification Form</p>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center rounded-2xl border border-slate-800 bg-navy-900/80 py-16 text-sm text-slate-400">
            <Loader2 className="mr-2 h-5 w-5 animate-spin text-blue-400" />
            Loading clarification questions...
          </div>
        ) : error && !info ? (
          <div role="alert" className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-6 text-center">
            <ShieldAlert className="mx-auto h-8 w-8 text-rose-400" />
            <h1 className="mt-3 text-lg font-bold text-white">Link Unavailable</h1>
            <p className="mt-1 text-sm text-rose-200">{error}</p>
          </div>
        ) : submitted ? (
          <div className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-8 text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-400" />
            <h1 className="mt-3 text-xl font-bold text-white">Responses Submitted</h1>
            <p className="mt-2 text-sm text-emerald-100">
              Thank you! Your replies for <strong>{info.project_name}</strong> have been sent to
              your project team for review.
            </p>
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-800 bg-navy-900/90 p-5 sm:p-8">
            <h1 className="text-xl font-extrabold text-white sm:text-2xl">{info.project_name}</h1>
            <p className="mt-1 text-xs text-slate-400">
              Please answer the open questions below so your project team can finalize scope. Link
              expires {formatDateTime(info.expires_at)}.
            </p>

            {info.already_submitted && (
              <div className="mt-4 rounded-lg border border-blue-500/35 bg-blue-500/10 p-3 text-xs text-blue-200">
                A response was previously submitted via this link. Submitting again will update the
                pending review proposal.
              </div>
            )}

            {info.unanswered_questions?.length === 0 ? (
              <div className="mt-6 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-5 text-sm text-emerald-200">
                All clarification questions for this project have already been answered!
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="mt-6 space-y-5">
                {info.unanswered_questions.map((q, idx) => (
                  <div key={q.id} className="rounded-xl border border-slate-800 bg-navy-950/80 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs text-slate-400">Question {idx + 1}</span>
                      <PriorityBadge priority={q.priority} />
                    </div>
                    <label
                      htmlFor={`answer-${q.id}`}
                      className="mt-2 block text-sm font-semibold text-white"
                    >
                      {q.question}
                    </label>
                    <textarea
                      id={`answer-${q.id}`}
                      rows={3}
                      value={answers[q.id] || ''}
                      onChange={(e) =>
                        setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                      }
                      placeholder="Type your answer here..."
                      className="mt-2.5 w-full rounded-lg border border-slate-700 bg-navy-900 p-3 text-sm text-white placeholder:text-slate-500"
                    />
                  </div>
                ))}

                {error && (
                  <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-5 py-3 text-sm font-semibold text-white hover:from-blue-500 hover:to-violet-500 disabled:opacity-50"
                >
                  {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                  <span>Submit Answers</span>
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
