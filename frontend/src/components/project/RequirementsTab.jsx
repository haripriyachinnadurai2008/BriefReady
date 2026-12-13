import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  GripVertical,
  HelpCircle,
  Plus,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { ProvenanceBadge } from '../ProvenanceBadge';
import { PriorityBadge, StatusBadge } from '../StatusBadge';
import { SourceMessagesPane } from './SourceMessagesPane';
import { formatQuoteAttribution } from '../../utils/formatters';

const CATEGORIES = [
  'Project Overview',
  'Deliverables',
  'Scope and Features',
  'Pages/Screens',
  'Deadline',
  'Milestones',
  'Budget',
  'Content and Assets',
  'Technical Requirements',
  'Hosting and Deployment',
];

const PILLARS = [
  {
    key: 'scope_deliverables',
    title: 'Scope & Deliverables',
    categories: ['Deliverables', 'Project Overview', 'Scope and Features', 'Pages/Screens'],
  },
  {
    key: 'deadline_milestones',
    title: 'Deadline & Milestones',
    categories: ['Deadline', 'Milestones'],
  },
  {
    key: 'content_assets',
    title: 'Content & Assets',
    categories: ['Content and Assets'],
  },
  {
    key: 'technical_hosting',
    title: 'Technical & Hosting',
    categories: ['Technical Requirements', 'Hosting and Deployment'],
  },
  {
    key: 'budget_commercials',
    title: 'Budget & Commercials',
    categories: ['Budget'],
  },
];

function getPillarForCategory(category) {
  return PILLARS.find((p) => p.categories.includes(category)) || PILLARS[0];
}

export function RequirementsTab({ project, onApproveAction, busy }) {
  const [selectedReqId, setSelectedReqId] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({
    title: '',
    status: 'unclear',
    statement: '',
    evidence_quote: '',
  });
  const [showAdd, setShowAdd] = useState(false);
  const [addForm, setAddForm] = useState({
    category: 'Scope and Features',
    title: '',
    statement: '',
    evidence_quote: '',
    priority: 'important',
  });
  const [pillarFilter, setPillarFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const containerRef = useRef(null);
  const rowRefs = useRef({});
  const [leftPct, setLeftPct] = useState(44);
  const [dragging, setDragging] = useState(false);
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1024px)').matches
      : true
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    if (!dragging) return;
    const handleMove = (e) => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      setLeftPct(Math.min(68, Math.max(28, Math.round(pct))));
    };
    const handleUp = () => setDragging(false);
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, [dragging]);

  const handleSelectReq = (reqId) => {
    setSelectedReqId(reqId);
    const el = rowRefs.current[reqId];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };

  const openDebtIds = useMemo(
    () =>
      new Set(
        (project.debt_items || [])
          .filter((d) => (d.status || 'open') === 'open' && d.requirement_id)
          .map((d) => d.requirement_id)
      ),
    [project.debt_items]
  );

  const filteredReqs = useMemo(() => {
    return (project.requirements || []).filter((r) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (pillarFilter !== 'ALL') {
        const pillar = getPillarForCategory(r.category);
        if (pillar.key !== pillarFilter) return false;
      }
      return true;
    });
  }, [project.requirements, pillarFilter, statusFilter]);

  const groupedByPillar = useMemo(() => {
    return PILLARS.map((pillar) => ({
      ...pillar,
      items: filteredReqs.filter((r) => getPillarForCategory(r.category).key === pillar.key),
    })).filter((g) => g.items.length > 0);
  }, [filteredReqs]);

  const startEdit = (e, req) => {
    e.stopPropagation();
    setEditingId(req.requirement_id);
    setEditForm({
      title: req.title,
      status: req.status || 'unclear',
      statement: req.statement,
      evidence_quote: req.evidence_quote || '',
    });
  };

  const submitEdit = async (e, reqId) => {
    e.stopPropagation();
    await onApproveAction({
      action: 'edit_requirement',
      target_id: reqId,
      payload: editForm,
      reason: 'Edited requirement in workspace',
    });
    setEditingId(null);
  };

  const submitAdd = async (e) => {
    e.preventDefault();
    if (!addForm.title.trim() || !addForm.statement.trim()) return;
    await onApproveAction({
      action: 'add_requirement',
      payload: addForm,
      reason: 'Added manual requirement (You added)',
    });
    setAddForm({
      category: 'Scope and Features',
      title: '',
      statement: '',
      evidence_quote: '',
      priority: 'important',
    });
    setShowAdd(false);
  };

  return (
    <div
      ref={containerRef}
      data-testid="split-workspace"
      className="flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-0"
    >
      {/* LEFT PANE: Original client message(s) grouped by message id with evidence highlights */}
      <div
        style={isDesktop ? { width: `${leftPct}%` } : undefined}
        className="w-full shrink-0 space-y-4 lg:pr-2"
      >
        <SourceMessagesPane
          cleanedMessages={project.cleaned_messages || []}
          rawFallback={project.raw_message || ''}
          requirements={project.requirements || []}
          selectedReqId={selectedReqId}
          onSelectReq={handleSelectReq}
        />

        <div className="rounded-xl border border-slate-800 bg-navy-900/80 p-4">
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-blue-500/40 bg-blue-500/10 px-3 py-2 text-xs font-semibold text-blue-200 hover:bg-blue-500/20"
          >
            <Plus className="h-4 w-4" />
            <span>Add Manual Requirement (&quot;You added&quot;)</span>
          </button>

          {showAdd && (
            <form onSubmit={submitAdd} className="mt-4 space-y-3 border-t border-slate-800 pt-4 text-xs">
              <div>
                <label className="block font-medium text-slate-300">Category / Pillar</label>
                <select
                  value={addForm.category}
                  onChange={(e) => setAddForm({ ...addForm, category: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-2 text-white"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="manual-req-title" className="block font-medium text-slate-300">
                  Title
                </label>
                <input
                  id="manual-req-title"
                  type="text"
                  required
                  value={addForm.title}
                  onChange={(e) => setAddForm({ ...addForm, title: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-2 text-white"
                />
              </div>
              <div>
                <label htmlFor="manual-req-statement" className="block font-medium text-slate-300">
                  Statement
                </label>
                <textarea
                  id="manual-req-statement"
                  rows={2}
                  required
                  value={addForm.statement}
                  onChange={(e) => setAddForm({ ...addForm, statement: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-navy-950 p-2.5 text-white"
                />
              </div>
              <div>
                <label htmlFor="manual-req-quote" className="block font-medium text-slate-300">
                  Client Quote (optional — provenance always &quot;You added&quot;)
                </label>
                <input
                  id="manual-req-quote"
                  type="text"
                  value={addForm.evidence_quote}
                  onChange={(e) => setAddForm({ ...addForm, evidence_quote: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-2 text-white"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full rounded-lg bg-blue-600 py-2 font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
              >
                Save Manual Requirement
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Resizable Divider (desktop) */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize source and brief panes"
        aria-valuenow={leftPct}
        aria-valuemin={28}
        aria-valuemax={68}
        tabIndex={0}
        onMouseDown={() => setDragging(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') setLeftPct((p) => Math.max(28, p - 3));
          if (e.key === 'ArrowRight') setLeftPct((p) => Math.min(68, p + 3));
        }}
        className="hidden lg:flex w-3 shrink-0 cursor-col-resize items-center justify-center self-stretch group select-none"
      >
        <div className="flex h-16 w-2 items-center justify-center rounded-full border border-slate-700 bg-navy-900 group-hover:border-blue-400">
          <GripVertical className="h-3.5 w-3.5 text-slate-400 group-hover:text-blue-300" />
        </div>
      </div>

      {/* RIGHT PANE: Editable Project Brief organised by Pillar */}
      <div className="flex-1 min-w-0 space-y-4 lg:pl-2">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-navy-900/90 p-3.5">
          <h3 className="flex items-center gap-2 text-sm font-bold text-white">
            <ShieldCheck className="h-4 w-4 text-blue-400" aria-hidden="true" />
            <span>Editable Project Brief by Pillar ({filteredReqs.length})</span>
          </h3>
          <div className="flex flex-wrap gap-2">
            <select
              value={pillarFilter}
              onChange={(e) => setPillarFilter(e.target.value)}
              aria-label="Filter by pillar"
              className="rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1.5 text-xs text-slate-200"
            >
              <option value="ALL">All Pillars</option>
              {PILLARS.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.title}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              aria-label="Filter by status"
              className="rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1.5 text-xs text-slate-200"
            >
              <option value="ALL">All Statuses</option>
              <option value="confirmed">CONFIRMED</option>
              <option value="unclear">UNCLEAR</option>
              <option value="missing">MISSING</option>
              <option value="pending_review">PENDING REVIEW</option>
            </select>
          </div>
        </div>

        <div className="space-y-5">
          {groupedByPillar.map((pillarGroup) => (
            <section
              key={pillarGroup.key}
              className="rounded-2xl border border-slate-800 bg-navy-900/75 p-4 space-y-3"
            >
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-blue-300">
                  {pillarGroup.title}
                </h4>
                <span className="text-[11px] font-mono text-slate-400">
                  {pillarGroup.items.length} item(s)
                </span>
              </div>

              <div className="space-y-3">
                {pillarGroup.items.map((req) => {
                  const isSelected = selectedReqId === req.requirement_id;
                  const inDebt = openDebtIds.has(req.requirement_id);
                  return (
                    <div
                      key={req.requirement_id}
                      ref={(el) => {
                        if (el) rowRefs.current[req.requirement_id] = el;
                      }}
                      data-testid={`requirement-row-${req.requirement_id}`}
                      onClick={() => handleSelectReq(req.requirement_id)}
                      className={`cursor-pointer rounded-xl border p-4 text-xs transition ${
                        isSelected
                          ? 'border-blue-400 bg-navy-900 ring-1 ring-blue-400/50'
                          : 'border-slate-800 bg-navy-950/75 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-slate-400">{req.requirement_id}</span>
                          <span className="text-sm font-bold text-white">{req.title}</span>
                          <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300">
                            {req.category}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge status={req.status} />
                          <ProvenanceBadge provenance={req.provenance} quote={req.evidence_quote} />
                          <PriorityBadge priority={req.priority} />
                        </div>
                      </div>

                      {editingId === req.requirement_id ? (
                        <div
                          className="mt-3 space-y-2.5 border-t border-slate-800 pt-3"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="grid gap-2 sm:grid-cols-2">
                            <div>
                              <label className="block text-[11px] font-medium text-slate-400">
                                Title
                              </label>
                              <input
                                type="text"
                                aria-label="Edit title"
                                value={editForm.title}
                                onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                                className="mt-1 w-full rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1.5 text-white"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-medium text-slate-400">
                                Status
                              </label>
                              <select
                                aria-label="Edit status"
                                value={editForm.status}
                                onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                                className="mt-1 w-full rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1.5 text-white"
                              >
                                <option value="confirmed">CONFIRMED</option>
                                <option value="unclear">UNCLEAR</option>
                                <option value="missing">MISSING</option>
                                <option value="pending_review">PENDING REVIEW</option>
                              </select>
                            </div>
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-400">
                              Statement
                            </label>
                            <textarea
                              rows={2}
                              aria-label="Edit statement"
                              value={editForm.statement}
                              onChange={(e) => setEditForm({ ...editForm, statement: e.target.value })}
                              className="mt-1 w-full rounded-lg border border-slate-700 bg-navy-950 p-2 text-white"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-400">
                              Client Quote (blank sets provenance to &quot;You added&quot;)
                            </label>
                            <input
                              type="text"
                              aria-label="Edit quote"
                              value={editForm.evidence_quote}
                              onChange={(e) =>
                                setEditForm({ ...editForm, evidence_quote: e.target.value })
                              }
                              placeholder="Exact evidence quote from client text"
                              className="mt-1 w-full rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1.5 font-mono text-white"
                            />
                          </div>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={(e) => submitEdit(e, req.requirement_id)}
                              className="rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-500"
                            >
                              Save &amp; Re-Verify
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingId(null);
                              }}
                              className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <p className="mt-2 text-sm text-slate-200">{req.statement}</p>

                          {req.status === 'missing' && (
                            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-rose-500/35 bg-rose-950/20 px-2.5 py-1.5 text-[11px] text-rose-200">
                              <span className="font-semibold">Not stated by client</span>
                              <button
                                type="button"
                                disabled={busy || inDebt}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onApproveAction({
                                    action: 'add_to_debt',
                                    target_id: req.requirement_id,
                                    reason: 'Missing requirement added to Debt Tracker',
                                  });
                                }}
                                className="ml-auto inline-flex items-center gap-1 rounded border border-amber-500/50 bg-amber-500/15 px-2.5 py-0.5 font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-60"
                              >
                                <AlertTriangle className="h-3 w-3" />
                                <span>{inDebt ? 'In Debt Tracker' : 'Add to Debt Tracker'}</span>
                              </button>
                            </div>
                          )}

                          {req.previous_value && (
                            <div className="mt-2 rounded-md border border-amber-500/35 bg-amber-950/20 px-2.5 py-1.5 text-[11px] text-amber-200">
                              <span className="font-semibold">Previous value:</span>{' '}
                              {req.previous_value}
                              {req.previous_quote && (
                                <span className="ml-2 font-mono text-amber-300/90">
                                  ({req.previous_message_id || 'Earlier'}: &quot;{req.previous_quote}
                                  &quot;)
                                </span>
                              )}
                            </div>
                          )}

                          {req.provenance === 'client_affirmed' && req.builder_quote && (
                            <div className="mt-2 space-y-1 rounded-md border border-amber-500/40 bg-amber-950/20 px-2.5 py-2 text-[11px] text-amber-100">
                              <p className="font-semibold text-amber-300">
                                Client Affirmation Pair (Human Review Required — Not Auto-Confirmed)
                              </p>
                              <p className="font-mono text-violet-200">
                                Builder ({req.builder_sender || 'Builder'}{req.builder_timestamp ? `, ${req.builder_timestamp}` : ''}): &quot;{req.builder_quote}&quot;
                              </p>
                              <p className="font-mono text-blue-200">
                                Client reply ({formatQuoteAttribution(req)}): &quot;{req.evidence_quote}&quot;
                              </p>
                            </div>
                          )}

                          {req.evidence_quote && req.provenance !== 'client_affirmed' && (
                            <div className="mt-2 inline-flex flex-wrap items-center gap-1.5 rounded-md border border-blue-500/35 bg-blue-500/10 px-2.5 py-1 font-mono text-[11px] text-blue-200">
                              <span>
                                {formatQuoteAttribution(req)}: &quot;{req.evidence_quote}&quot;
                              </span>
                              <span className="text-blue-400 underline">Inspect in Source</span>
                            </div>
                          )}

                          {/* Verification Badges */}
                          <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px]">
                            <span
                              className={`rounded px-2 py-0.5 font-medium ${
                                req.substring_verified
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-slate-800 text-slate-400'
                              }`}
                            >
                              {req.substring_verified ? 'Quote verified' : 'Quote not found'}
                            </span>
                            <span
                              className={`rounded px-2 py-0.5 font-medium ${
                                req.semantic_verified === 'supported'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : req.semantic_verified === 'contradicted'
                                    ? 'bg-rose-500/15 text-rose-300'
                                    : req.semantic_verified === 'uncertain'
                                      ? 'bg-amber-500/15 text-amber-300'
                                      : 'bg-slate-800 text-slate-400'
                              }`}
                            >
                              {req.semantic_verified === 'supported'
                                ? 'Meaning verified'
                                : req.semantic_verified === 'contradicted'
                                  ? 'Meaning: Contradicted'
                                  : req.semantic_verified === 'uncertain'
                                    ? 'Needs review'
                                    : 'Meaning: Not checked'}
                            </span>
                            {req.agreement === 'disagree' && (
                              <span
                                data-testid="models-disagree-badge"
                                className="rounded border border-amber-500/50 bg-amber-500/20 px-2 py-0.5 font-semibold text-amber-200"
                              >
                                Models disagree: your review needed
                              </span>
                            )}
                            {req.agreement === 'single_model' && req.verification_mode && (
                              <span
                                data-testid="single-model-badge"
                                className="rounded border border-cyan-500/45 bg-cyan-500/15 px-2 py-0.5 font-medium text-cyan-200"
                              >
                                {req.verification_mode}
                              </span>
                            )}
                            {req.blocks?.length > 0 && (
                              <span className="text-slate-400">Blocks: {req.blocks.join(', ')}</span>
                            )}
                          </div>

                          {Array.isArray(req.checks) && req.checks.length > 0 && (
                            <div
                              data-testid={`dual-checks-${req.requirement_id}`}
                              className="mt-2.5 grid gap-2 sm:grid-cols-2"
                            >
                              {req.checks.map((chk, cIdx) => (
                                <div
                                  key={`${chk.provider}-${cIdx}`}
                                  className={`rounded-lg border px-2.5 py-2 text-[11px] ${
                                    chk.status !== 'ok'
                                      ? 'border-slate-700 bg-navy-950/60 text-slate-400'
                                      : chk.verdict === 'SUPPORTED'
                                        ? 'border-emerald-500/35 bg-emerald-950/15 text-emerald-100'
                                        : chk.verdict === 'CONTRADICTED'
                                          ? 'border-rose-500/35 bg-rose-950/15 text-rose-100'
                                          : 'border-amber-500/35 bg-amber-950/15 text-amber-100'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-1 font-semibold">
                                    <span className="uppercase">
                                      {chk.provider} {chk.model ? `(${chk.model})` : ''}
                                    </span>
                                    <span className="font-mono">
                                      {chk.display_verdict ||
                                        (chk.verdict === 'SUPPORTED'
                                          ? 'SUPPORTS'
                                          : chk.verdict === 'CONTRADICTED'
                                            ? 'CONTRADICTS'
                                            : chk.verdict)}
                                      {chk.latency_ms ? ` · ${chk.latency_ms}ms` : ''}
                                    </span>
                                  </div>
                                  <p className="mt-1 opacity-90">{chk.reason}</p>
                                  {Array.isArray(chk.message_ids) && chk.message_ids.length > 0 && (
                                    <p className="mt-1 font-mono text-[10px] opacity-75">
                                      Source IDs: {chk.message_ids.join(', ')}
                                    </p>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}

                          {req.verification_reason && (
                            <p className="mt-1.5 text-[11px] text-slate-400">
                              {req.verification_reason}
                            </p>
                          )}

                          {/* Accept / Edit / Reject */}
                          <div
                            className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-2.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {(req.status !== 'confirmed' || !req.approved_by_human) && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  onApproveAction({
                                    action: 'approve_requirement',
                                    target_id: req.requirement_id,
                                    reason:
                                      req.status === 'confirmed'
                                        ? 'Human accepted verified requirement'
                                        : 'Human verification check',
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-medium text-emerald-200 hover:bg-emerald-500/20"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                <span>Accept</span>
                              </button>
                            )}
                            {req.approved_by_human && req.status === 'confirmed' && (
                              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                                <CheckCircle2 className="h-3 w-3" />
                                Human Accepted
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={(e) => startEdit(e, req)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-navy-950 px-2.5 py-1 text-slate-300 hover:text-white"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                onApproveAction({
                                  action: 'contradicted',
                                  target_id: req.requirement_id,
                                  reason: 'Human reviewer marked requirement as Contradicted',
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-amber-200 hover:bg-amber-500/20"
                            >
                              <AlertTriangle className="h-3.5 w-3.5" />
                              <span>Contradicted</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                onApproveAction({
                                  action: 'request_clarification',
                                  target_id: req.requirement_id,
                                  reason: 'Human reviewer requested client clarification',
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-blue-500/40 bg-blue-500/10 px-2.5 py-1 text-blue-200 hover:bg-blue-500/20"
                            >
                              <HelpCircle className="h-3.5 w-3.5" />
                              <span>Request clarification</span>
                            </button>
                            {req.status !== 'missing' && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  onApproveAction({
                                    action: 'reject_requirement',
                                    target_id: req.requirement_id,
                                    reason: 'Rejected by human reviewer',
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-md border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-rose-200 hover:bg-rose-500/20"
                              >
                                <XCircle className="h-3.5 w-3.5" />
                                <span>Reject</span>
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>

        {Array.isArray(project?.audit_log) && project.audit_log.length > 0 && (
          <div
            data-testid="verification-audit-log"
            className="mt-5 rounded-xl border border-slate-800 bg-navy-900/75 p-4 text-[11px]"
          >
            <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
              Verification Audit Trail ({project.audit_log.length} entries)
            </h4>
            <div className="mt-2.5 max-h-48 space-y-1.5 overflow-y-auto">
              {project.audit_log.slice(-20).reverse().map((aud, i) => (
                <div
                  key={`${aud.audit_id || aud.requirement_id}-${i}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-navy-950/70 px-2.5 py-1.5"
                >
                  <div className="min-w-0">
                    <span className="font-mono font-semibold text-blue-300">{aud.requirement_id}</span>{' '}
                    <span className="text-slate-200">{aud.requirement_title}</span>{' '}
                    {aud.message_ids?.length > 0 && (
                      <span className="font-mono text-slate-400">({aud.message_ids.join(', ')})</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-300">
                    <span>{aud.mode}</span>
                    <span>•</span>
                    <span className="font-semibold text-emerald-300">{aud.human_decision}</span>
                    <span className="text-slate-500">{String(aud.timestamp || '').slice(0, 19)}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
