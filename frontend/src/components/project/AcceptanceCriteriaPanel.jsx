import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Check,
  Edit3,
  Loader2,
  Plus,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../../services/api';
import { formatQuoteAttribution } from '../../utils/formatters';

export function AcceptanceCriteriaPanel({ project, onProjectUpdated, busy: externalBusy = false }) {
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState('');
  const [notice, setNotice] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editText, setEditText] = useState('');
  const [manualText, setManualText] = useState('');
  const [manualReqId, setManualReqId] = useState('');

  const criteria = project?.acceptance_criteria || [];
  const confirmedReqs = (project?.requirements || []).filter((r) => r.status === 'confirmed');
  const isBusy = busy || externalBusy;

  const refreshAndNotify = async (msg = '') => {
    if (msg) {
      setNotice(msg);
      setTimeout(() => setNotice(''), 2500);
    }
    if (onProjectUpdated && project?.id) {
      try {
        const refreshed = await api.getProject(project.id);
        onProjectUpdated(refreshed);
      } catch {}
    }
  };

  const handleGenerate = async () => {
    setBusy(true);
    setErrMsg('');
    try {
      const res = await api.generateCriteria(project.id, {});
      if (res?.project) onProjectUpdated?.(res.project);
      else await refreshAndNotify();
      setNotice(`Drafted acceptance criteria (${res?.mode_used || 'ready'}).`);
      setTimeout(() => setNotice(''), 2500);
    } catch (err) {
      setErrMsg(err.message || 'Could not draft acceptance criteria.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddManual = async (e) => {
    e.preventDefault();
    if (!manualText.trim()) return;
    setBusy(true);
    setErrMsg('');
    try {
      await api.createCriterion(project.id, {
        text: manualText.trim(),
        requirement_id: manualReqId || null,
      });
      setManualText('');
      await refreshAndNotify('Added manual acceptance criterion ("You added").');
    } catch (err) {
      setErrMsg(err.message || 'Could not add criterion.');
    } finally {
      setBusy(false);
    }
  };

  const handlePatch = async (criterionId, action, text = undefined) => {
    setBusy(true);
    setErrMsg('');
    try {
      const res = await api.patchCriterion(project.id, criterionId, {
        action,
        text,
      });
      setEditingId(null);
      if (res?.project) onProjectUpdated?.(res.project);
      else await refreshAndNotify();
    } catch (err) {
      setErrMsg(err.message || 'Could not update criterion.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="acceptance-criteria-panel" className="space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-navy-900/90 p-3.5">
        <div>
          <h3 className="text-sm font-bold text-white">
            Acceptance Criteria ({criteria.length})
          </h3>
          <p className="mt-0.5 text-slate-400">
            Testable criteria for Confirmed items. Unapproved or rejected criteria never enter the Sign-Off Pack.
          </p>
        </div>
        <button
          type="button"
          disabled={isBusy || confirmedReqs.length === 0}
          onClick={handleGenerate}
          className="inline-flex items-center gap-1.5 rounded-lg border border-blue-500/45 bg-blue-600/20 px-3 py-1.5 font-semibold text-blue-200 hover:bg-blue-600/30 disabled:opacity-50"
        >
          {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
          <span>Draft Acceptance Criteria</span>
        </button>
      </div>

      {errMsg && (
        <div role="alert" className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-rose-200">
          {errMsg}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-2.5 text-emerald-200">
          {notice}
        </div>
      )}

      {/* Manual criterion form (works 100% in rule-based mode without AI) */}
      <form
        onSubmit={handleAddManual}
        className="flex flex-col gap-2 rounded-xl border border-slate-800 bg-navy-950/70 p-3 sm:flex-row"
      >
        <select
          aria-label="Link manual criterion to confirmed requirement"
          value={manualReqId}
          onChange={(e) => setManualReqId(e.target.value)}
          className="rounded-lg border border-slate-700 bg-navy-900 px-2.5 py-1.5 text-white sm:max-w-[200px]"
        >
          <option value="">General scope</option>
          {confirmedReqs.map((r) => (
            <option key={r.requirement_id} value={r.requirement_id}>
              {r.requirement_id}: {r.title}
            </option>
          ))}
        </select>
        <input
          type="text"
          aria-label="Manual acceptance criterion text"
          value={manualText}
          onChange={(e) => setManualText(e.target.value)}
          placeholder="Add testable acceptance criterion ('You added')..."
          className="flex-1 rounded-lg border border-slate-700 bg-navy-900 px-3 py-1.5 text-white placeholder:text-slate-500"
        />
        <button
          type="submit"
          disabled={isBusy || !manualText.trim()}
          className="inline-flex items-center justify-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Add (&quot;You added&quot;)</span>
        </button>
      </form>

      {criteria.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-700 bg-navy-900/50 p-6 text-center text-slate-400">
          <p className="font-semibold text-slate-200">No acceptance criteria drafted yet</p>
          <p className="mt-1">
            {confirmedReqs.length > 0
              ? 'Draft testable criteria from your confirmed requirements or add a manual one above.'
              : 'Confirm requirements in Brief Workspace or Readiness Gate first before drafting acceptance criteria.'}
          </p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            {confirmedReqs.length > 0 ? (
              <button
                type="button"
                disabled={isBusy}
                onClick={handleGenerate}
                className="rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
              >
                Generate Criteria Now
              </button>
            ) : project?.id ? (
              <Link
                to={`/project/${project.id}/readiness`}
                className="rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-500"
              >
                Check Readiness Gate
              </Link>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {criteria.map((c) => {
            const status = c.status || 'suggested';
            const badgeCls =
              status === 'approved' || status === 'edited'
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                : status === 'rejected'
                  ? 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                  : 'border-amber-500/40 bg-amber-500/15 text-amber-200';
            return (
              <div
                key={c.criterion_id}
                data-testid={`criterion-card-${c.criterion_id}`}
                className="rounded-xl border border-slate-800 bg-navy-900/85 p-3.5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[11px] text-slate-400">{c.criterion_id}</span>
                    {c.requirement_id && (
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-blue-300">
                        {c.requirement_id} · {c.requirement_title}
                      </span>
                    )}
                    <span className="rounded border border-violet-500/35 bg-violet-500/15 px-2 py-0.5 text-[10px] font-semibold text-violet-200">
                      {c.provenance || 'AI-drafted'}
                    </span>
                  </div>
                  <span className={`rounded border px-2 py-0.5 text-[10px] font-bold uppercase ${badgeCls}`}>
                    {status}
                  </span>
                </div>

                {editingId === c.criterion_id ? (
                  <div className="space-y-2">
                    <input
                      type="text"
                      aria-label="Edit acceptance criterion text"
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-1.5 text-white"
                    />
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handlePatch(c.criterion_id, 'edit', editText)}
                        className="rounded-lg bg-blue-600 px-3 py-1 font-semibold text-white"
                      >
                        Save &amp; Approve Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-lg border border-slate-700 px-2.5 py-1 text-slate-300"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-slate-100">{c.text}</p>
                )}

                {c.source_quote && (
                  <p className="font-mono text-[11px] text-slate-400">
                    Source ({formatQuoteAttribution(c)}): &quot;{c.source_quote}&quot;
                  </p>
                )}

                {c.scope_creep_warning && (
                  <div
                    role="status"
                    data-testid={`scope-creep-warning-${c.criterion_id}`}
                    className="flex items-start gap-2 rounded-lg border border-amber-500/50 bg-amber-500/15 px-2.5 py-2 text-[11px] text-amber-100"
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
                    <span>{c.scope_creep_reason || 'Introduces a value the client did not state. Check before approving.'}</span>
                  </div>
                )}

                <div className="flex flex-wrap gap-2 border-t border-slate-800 pt-2">
                  {status !== 'approved' && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handlePatch(c.criterion_id, 'approve')}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 font-semibold text-emerald-200 hover:bg-emerald-500/25"
                    >
                      <Check className="h-3 w-3" />
                      <span>Approve</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setEditingId(c.criterion_id);
                      setEditText(c.text);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1 font-semibold text-slate-200 hover:text-white"
                  >
                    <Edit3 className="h-3 w-3" />
                    <span>Edit</span>
                  </button>
                  {status !== 'rejected' && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handlePatch(c.criterion_id, 'reject')}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 font-semibold text-rose-200 hover:bg-rose-500/25"
                    >
                      <X className="h-3 w-3" />
                      <span>Reject</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
