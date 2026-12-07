import { useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, GitMerge, Loader2 } from 'lucide-react';
import { api } from '../../services/api';
import { formatScore } from '../../utils/formatters';
import { EvidenceHighlightText } from '../EvidenceHighlightText';
import { ModeBadge } from '../ModeBadge';

export function ReplyMergeTab({ project, onReload, initialReplyText = '' }) {
  const [replyText, setReplyText] = useState(initialReplyText);
  const [preview, setPreview] = useState(project.pending_merge || null);
  const [choices, setChoices] = useState({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const handlePreview = async (e) => {
    e.preventDefault();
    if (!replyText.trim()) {
      setError('Please paste the client reply text first.');
      return;
    }
    setLoading(true);
    setError('');
    setSuccessMsg('');
    try {
      const res = await api.previewReplyMerge({
        project_id: project.id,
        reply_text: replyText,
      });
      setPreview(res);
      const defaultChoices = {};
      (res.diff_items || []).forEach((d) => {
        defaultChoices[d.diff_id] = d.is_contradiction ? 'mark_contradiction' : 'apply';
      });
      setChoices(defaultChoices);
    } catch (err) {
      setError(err.message || 'Failed to preview reply merge.');
    } finally {
      setLoading(false);
    }
  };

  const handleApply = async () => {
    if (!preview) return;
    setLoading(true);
    setError('');
    try {
      const effectiveChoices = {};
      (preview.diff_items || []).forEach((d) => {
        effectiveChoices[d.diff_id] =
          choices[d.diff_id] ?? (d.is_contradiction ? 'mark_contradiction' : 'apply');
      });
      const acceptedIds = (preview.diff_items || [])
        .filter((d) => effectiveChoices[d.diff_id] === 'apply')
        .map((d) => d.diff_id);

      await api.applyReplyMerge({
        project_id: project.id,
        reply_text: replyText || project.pending_merge?.reply_text || preview.cleaned_reply,
        source_message_id: preview.source_message_id,
        accepted_diff_ids: acceptedIds,
        resolution_choices: effectiveChoices,
        reason: `Human-approved reply merge (${preview.source_message_id})`,
      });
      setPreview(null);
      setReplyText('');
      setSuccessMsg('Client reply merged and new project version recorded.');
      await onReload();
    } catch (err) {
      setError(err.message || 'Failed to apply reply merge.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-800 bg-navy-900/85 p-5">
        <h3 className="flex items-center gap-2 text-base font-bold text-white">
          <GitMerge className="h-4 w-4 text-blue-400" />
          <span>Merge New Client Reply</span>
        </h3>
        <p className="mt-1 text-xs text-slate-400">
          Replies run through the same thread cleaner and Trust Layer. Confirmed requirements are
          never silently overwritten — contradictions require your explicit review.
        </p>

        <form onSubmit={handlePreview} className="mt-4 space-y-3">
          <textarea
            rows={4}
            value={replyText}
            onChange={(e) => setReplyText(e.target.value)}
            placeholder="Paste client reply here (e.g. Launch by 15 January, budget Rs 60,000, about 80 products, we will send photos and descriptions, use Razorpay.)"
            className="w-full rounded-xl border border-slate-700 bg-navy-950 p-3.5 text-sm text-white placeholder:text-slate-500"
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 px-4 py-2 text-xs font-semibold text-white hover:from-blue-500 hover:to-violet-500 disabled:opacity-50"
            >
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>Verify &amp; Preview Before/After Diff</span>
            </button>
          </div>
        </form>

        {error && (
          <div role="alert" className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
            {error}
          </div>
        )}
        {successMsg && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-200">
            <CheckCircle2 className="h-4 w-4" />
            <span>{successMsg}</span>
          </div>
        )}
      </div>

      {/* Preview Diff Panel */}
      {preview && (
        <div className="rounded-xl border border-blue-500/35 bg-navy-900/90 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-sm font-bold text-white">
                Pending Merge Preview ({preview.source_message_id})
              </h4>
              <ModeBadge mode={preview.mode} notice={preview.mode_notice} />
            </div>

            <div className="flex items-center gap-2 font-mono text-xs font-bold">
              <span className="text-slate-400">
                {formatScore(preview.current_readiness?.overall_score)} ({preview.current_readiness?.verdict})
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-blue-400" />
              <span className="text-emerald-300">
                {formatScore(preview.proposed_readiness?.overall_score)} ({preview.proposed_readiness?.verdict})
              </span>
            </div>
          </div>

          <EvidenceHighlightText
            text={preview.cleaned_reply}
            label={`Cleaned Reply Source (${preview.source_message_id})`}
          />

          {preview.contradictions_detected > 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-500/50 bg-rose-500/10 p-3 text-xs text-rose-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>
                <strong>Possible contradiction detected ({preview.contradictions_detected}):</strong>{' '}
                Please review each conflicting item before applying. Old values are preserved in history.
              </span>
            </div>
          )}

          {preview.diff_items?.length === 0 ? (
            <p className="text-xs text-slate-400">
              No new or changed requirements detected in this reply.
            </p>
          ) : (
            <div className="space-y-3">
              {preview.diff_items.map((diff) => {
                const choice = choices[diff.diff_id] ?? (diff.is_contradiction ? 'mark_contradiction' : 'apply');
                return (
                  <div
                    key={diff.diff_id}
                    className={`rounded-xl border p-4 text-xs ${
                      diff.is_contradiction
                        ? 'border-rose-500/50 bg-rose-950/15'
                        : 'border-slate-800 bg-navy-950/80'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-white">{diff.title}</span>
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] uppercase text-slate-300">
                          {diff.change_type.replace('_', ' ')}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-blue-300">
                        {(diff.before_status || 'none').toUpperCase()} → {diff.after_status.toUpperCase()}
                      </span>
                    </div>

                    {diff.before_statement && (
                      <p className="mt-2 text-slate-400">
                        <strong>Before:</strong> {diff.before_statement}
                      </p>
                    )}
                    <p className="mt-1 text-emerald-200">
                      <strong>After ({diff.source_message_id}):</strong> {diff.after_statement}
                    </p>
                    {diff.evidence_quote && (
                      <p className="mt-1 font-mono text-[11px] text-blue-300">
                        Quote: &quot;{diff.evidence_quote}&quot; | Span: {JSON.stringify(diff.char_span)}
                      </p>
                    )}
                    {diff.verification_reason && (
                      <p className="mt-1 text-[11px] text-slate-400">{diff.verification_reason}</p>
                    )}

                    <div className="mt-3 flex flex-wrap gap-2">
                      <label className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-navy-900 px-2.5 py-1 cursor-pointer">
                        <input
                          type="radio"
                          name={`choice-${diff.diff_id}`}
                          checked={choice === 'apply'}
                          onChange={() => setChoices((prev) => ({ ...prev, [diff.diff_id]: 'apply' }))}
                        />
                        <span>Apply Reply Update</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-navy-900 px-2.5 py-1 cursor-pointer">
                        <input
                          type="radio"
                          name={`choice-${diff.diff_id}`}
                          checked={choice === 'keep_existing'}
                          onChange={() =>
                            setChoices((prev) => ({ ...prev, [diff.diff_id]: 'keep_existing' }))
                          }
                        />
                        <span>Keep Existing</span>
                      </label>
                      {diff.is_contradiction && (
                        <label className="inline-flex items-center gap-1.5 rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-rose-200 cursor-pointer">
                          <input
                            type="radio"
                            name={`choice-${diff.diff_id}`}
                            checked={choice === 'mark_contradiction'}
                            onChange={() =>
                              setChoices((prev) => ({ ...prev, [diff.diff_id]: 'mark_contradiction' }))
                            }
                          />
                          <span>Flag Contradiction (Blocks GREEN)</span>
                        </label>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setPreview(null)}
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs text-slate-300"
            >
              Discard Preview
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={handleApply}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              Approve &amp; Commit Merge
            </button>
          </div>
        </div>
      )}

      {/* Applied Replies History */}
      {project.replies?.length > 0 && (
        <div className="rounded-xl border border-slate-800 bg-navy-900/75 p-5">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
            Merged Client Replies ({project.replies.length})
          </h4>
          <div className="mt-3 space-y-2.5">
            {project.replies.map((rep) => (
              <div key={rep.id} className="rounded-lg border border-slate-800 bg-navy-950 p-3 text-xs">
                <span className="font-mono font-semibold text-cyan-300">{rep.message_id}</span>
                <p className="mt-1 text-slate-200">{rep.cleaned_text}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
