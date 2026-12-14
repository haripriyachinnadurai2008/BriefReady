import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertOctagon,
  ArrowUpDown,
  CheckCircle2,
  ExternalLink,
  Link2,
  MessageSquarePlus,
  Plus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { PriorityBadge } from '../StatusBadge';
import { formatQuoteAttribution } from '../../utils/formatters';
import { api } from '../../services/api';

const PRIORITY_ORDER = ['blocking', 'important', 'nice_to_know'];
const PRIORITY_GROUP_LABELS = {
  blocking: 'Blocking',
  important: 'Important',
  nice_to_know: 'Nice-to-know',
};

const SOURCE_LABELS = {
  'missing from message': 'missing from message',
  'unclear term': 'unclear term',
  contradiction: 'contradiction',
  'firewall ask_client': 'firewall ask_client',
  manual: 'manual',
};

const CATEGORIES = [
  'Scope and Features',
  'Deadline',
  'Content and Assets',
  'Technical Requirements',
  'Hosting and Deployment',
  'Budget',
];

function inferDecision(item) {
  if (item.decision && item.decision.trim()) return item.decision.trim();
  const cat = (item.category || '').toLowerCase();
  if (cat.includes('deadline')) return 'Launch date';
  if (cat.includes('budget')) return 'Budget range';
  if (cat.includes('content')) return 'Product count and content';
  if (cat.includes('technical')) return 'Domain and hosting';
  if (cat.includes('scope')) return 'Core deliverables & features';
  return item.description || item.category || 'Open decision';
}

function formatScoreDelta(delta) {
  const rounded = Math.round(Number(delta) * 10) / 10;
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded}`;
}

export function DebtTrackerTab({ project, onProjectUpdated, onUpdateProject, busy = false }) {
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortBy, setSortBy] = useState('priority');
  const [activityFilter, setActivityFilter] = useState('all');
  const [savingId, setSavingId] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [scoreNotice, setScoreNotice] = useState(null);
  const [actionNotice, setActionNotice] = useState('');

  // Inline "Mark resolved" answer state
  const [resolvingId, setResolvingId] = useState(null);
  const [resolutionAnswer, setResolutionAnswer] = useState('');

  // Inline "Link to requirement" state
  const [linkingId, setLinkingId] = useState(null);
  const [selectedReqId, setSelectedReqId] = useState('');

  // Add manual debt decision form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newDecision, setNewDecision] = useState('');
  const [newCategory, setNewCategory] = useState('Scope and Features');
  const [newPriority, setNewPriority] = useState('important');
  const [newBlocks, setNewBlocks] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newReqId, setNewReqId] = useState('');

  const [serverSummary, setServerSummary] = useState(null);

  const items = useMemo(() => project?.debt_items || [], [project?.debt_items]);
  const requirements = useMemo(() => project?.requirements || [], [project?.requirements]);

  // Fetch enriched summary when project loads/changes
  useEffect(() => {
    let active = true;
    if (!project?.id) return () => {};
    api
      .getDebt(project.id)
      .then((res) => {
        if (active && res?.summary) {
          setServerSummary(res.summary);
        }
      })
      .catch(() => {
        // Fallback to client-computed summary if offline or mocked
      });
    return () => {
      active = false;
    };
  }, [project?.id, items.length]);

  const computedSummary = useMemo(() => {
    const total = items.length;
    const openItems = items.filter((d) => d.status === 'open');
    const resolvedCount = items.filter((d) => d.status === 'resolved').length;
    const byPriority = {
      blocking: openItems.filter((d) => d.priority === 'blocking').length,
      important: openItems.filter((d) => d.priority === 'important').length,
      nice_to_know: openItems.filter((d) => d.priority === 'nice_to_know').length,
    };

    const activityMap = new Map();
    for (const d of openItems) {
      const blocks = d.blocks?.length ? d.blocks : ['Project sign-off'];
      for (const act of blocks) {
        const entry = activityMap.get(act) || { activity: act, count: 0, blocking_count: 0 };
        entry.count += 1;
        if (d.priority === 'blocking') entry.blocking_count += 1;
        activityMap.set(act, entry);
      }
    }
    const blockedActivities = Array.from(activityMap.values()).sort(
      (a, b) => b.blocking_count - a.blocking_count || b.count - a.count || a.activity.localeCompare(b.activity)
    );

    return {
      total,
      open: openItems.length,
      resolved: resolvedCount,
      by_priority: byPriority,
      blocked_activities: blockedActivities,
    };
  }, [items]);

  const summary = computedSummary.total > 0 || !serverSummary ? computedSummary : serverSummary;
  const resolvedPct = summary.total > 0 ? Math.round((summary.resolved / summary.total) * 100) : 100;

  const filteredItems = useMemo(() => {
    const list = items.filter((d) => {
      if (priorityFilter !== 'all' && d.priority !== priorityFilter) return false;
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (activityFilter !== 'all') {
        const blocks = d.blocks || [];
        if (!blocks.includes(activityFilter)) return false;
      }
      return true;
    });

    const sorted = [...list];
    if (sortBy === 'blocks') {
      sorted.sort((a, b) => {
        const ba = (a.blocks?.[0] || 'zzz').toLowerCase();
        const bb = (b.blocks?.[0] || 'zzz').toLowerCase();
        if (ba !== bb) return ba.localeCompare(bb);
        return PRIORITY_ORDER.indexOf(a.priority) - PRIORITY_ORDER.indexOf(b.priority);
      });
    } else if (sortBy === 'status') {
      sorted.sort((a, b) => {
        if (a.status !== b.status) return a.status === 'open' ? -1 : 1;
        return PRIORITY_ORDER.indexOf(a.priority) - PRIORITY_ORDER.indexOf(b.priority);
      });
    } else {
      sorted.sort((a, b) => {
        const pDiff = PRIORITY_ORDER.indexOf(a.priority) - PRIORITY_ORDER.indexOf(b.priority);
        if (pDiff !== 0) return pDiff;
        if (a.status !== b.status) return a.status === 'open' ? -1 : 1;
        return inferDecision(a).localeCompare(inferDecision(b));
      });
    }
    return sorted;
  }, [items, priorityFilter, statusFilter, activityFilter, sortBy]);

  const groupedSections = useMemo(() => {
    if (sortBy !== 'priority') {
      return [{ key: 'all', label: sortBy === 'blocks' ? 'Sorted by What It Blocks' : 'Sorted by Status', items: filteredItems }];
    }
    return PRIORITY_ORDER.map((prio) => ({
      key: prio,
      label: PRIORITY_GROUP_LABELS[prio],
      items: filteredItems.filter((d) => d.priority === prio),
    })).filter((g) => g.items.length > 0);
  }, [filteredItems, sortBy]);

  const applyProjectResponse = (res) => {
    if (res?.summary) setServerSummary(res.summary);
    if (res?.project) {
      if (onProjectUpdated) onProjectUpdated(res.project);
      else if (onUpdateProject) onUpdateProject({ debt_items: res.project.debt_items });
    }
  };

  const handleResolveSubmit = async (itemId) => {
    setSavingId(itemId);
    setErrorMsg('');
    setActionNotice('');
    try {
      const res = await api.patchDebtItem(project.id, itemId, {
        status: 'resolved',
        resolution_answer: resolutionAnswer.trim() || undefined,
      });
      applyProjectResponse(res);
      if (typeof res?.score_delta === 'number' && res.score_delta !== 0) {
        setScoreNotice({
          delta: res.score_delta,
          previous: res.previous_score,
          next: res.new_score,
        });
      } else {
        setActionNotice('Decision marked as resolved.');
      }
      setResolvingId(null);
      setResolutionAnswer('');
    } catch (err) {
      if (onUpdateProject) {
        const nextDebt = items.map((d) =>
          d.id === itemId
            ? { ...d, status: 'resolved', resolution_answer: resolutionAnswer.trim() || d.resolution_answer }
            : d
        );
        await onUpdateProject({ debt_items: nextDebt });
        setResolvingId(null);
        setResolutionAnswer('');
      } else {
        setErrorMsg(err.message || 'Could not resolve decision.');
      }
    } finally {
      setSavingId(null);
    }
  };

  const handleReopen = async (itemId) => {
    setSavingId(itemId);
    setErrorMsg('');
    setScoreNotice(null);
    try {
      const res = await api.patchDebtItem(project.id, itemId, { status: 'open' });
      applyProjectResponse(res);
      if (typeof res?.score_delta === 'number' && res.score_delta !== 0) {
        setScoreNotice({
          delta: res.score_delta,
          previous: res.previous_score,
          next: res.new_score,
        });
      } else {
        setActionNotice('Decision reopened.');
      }
    } catch (err) {
      setErrorMsg(err.message || 'Could not reopen decision.');
    } finally {
      setSavingId(null);
    }
  };

  const handlePriorityChange = async (itemId, priority) => {
    setSavingId(itemId);
    setErrorMsg('');
    try {
      const res = await api.patchDebtItem(project.id, itemId, { priority });
      applyProjectResponse(res);
      setActionNotice(`Priority updated to ${PRIORITY_GROUP_LABELS[priority] || priority}.`);
    } catch (err) {
      setErrorMsg(err.message || 'Could not update priority.');
    } finally {
      setSavingId(null);
    }
  };

  const handleCreateQuestion = async (itemId) => {
    setSavingId(itemId);
    setErrorMsg('');
    try {
      const res = await api.createQuestionFromDebt(project.id, itemId);
      applyProjectResponse(res);
      const qLabel = res?.question?.question || res?.question?.question_text;
      setActionNotice(
        qLabel
          ? `Question created: "${qLabel}"`
          : 'Client question created in Question Generator.'
      );
    } catch (err) {
      setErrorMsg(err.message || 'Could not create question.');
    } finally {
      setSavingId(null);
    }
  };

  const handleLinkRequirement = async (itemId) => {
    setSavingId(itemId);
    setErrorMsg('');
    try {
      const res = await api.patchDebtItem(project.id, itemId, {
        requirement_id: selectedReqId || null,
      });
      applyProjectResponse(res);
      setLinkingId(null);
      setSelectedReqId('');
      setActionNotice('Decision linked to requirement.');
    } catch (err) {
      setErrorMsg(err.message || 'Could not link requirement.');
    } finally {
      setSavingId(null);
    }
  };

  const handleDeleteManual = async (itemId) => {
    setSavingId(itemId);
    setErrorMsg('');
    try {
      const res = await api.deleteDebtItem(project.id, itemId);
      applyProjectResponse(res);
      setActionNotice('Decision removed.');
    } catch (err) {
      setErrorMsg(err.message || 'Could not delete decision.');
    } finally {
      setSavingId(null);
    }
  };

  const handleAddDecision = async (e) => {
    e.preventDefault();
    if (!newDecision.trim()) return;
    setSavingId('new');
    setErrorMsg('');
    try {
      const blocksArr = newBlocks
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await api.createDebtItem(project.id, {
        decision: newDecision.trim(),
        description: newDescription.trim() || newDecision.trim(),
        category: newCategory,
        priority: newPriority,
        blocks: blocksArr,
        requirement_id: newReqId || null,
        source: 'manual',
      });
      applyProjectResponse(res);
      setNewDecision('');
      setNewBlocks('');
      setNewDescription('');
      setNewReqId('');
      setShowAddForm(false);
      setActionNotice(`Added open decision "${res?.item?.decision || newDecision.trim()}".`);
    } catch (err) {
      setErrorMsg(err.message || 'Could not add decision.');
    } finally {
      setSavingId(null);
    }
  };

  const isDisabled = busy || savingId !== null;

  return (
    <div className="space-y-5">
      {/* Header: Assumption Debt + open decisions + split + resolution progress bar */}
      <section className="rounded-2xl border border-slate-800 bg-navy-900/90 p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-lg font-bold tracking-tight text-white">Assumption Debt</h2>
              <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-xs font-bold text-amber-200">
                {summary.open} open {summary.open === 1 ? 'decision' : 'decisions'}
              </span>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Unmade decisions and ambiguities preventing a confident scope, quote, or launch date.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-xs font-semibold text-rose-200">
              <AlertOctagon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Blocking: {summary.by_priority.blocking}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-200">
              <span>Important: {summary.by_priority.important}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-2.5 py-1 text-xs font-semibold text-slate-200">
              <span>Nice-to-know: {summary.by_priority.nice_to_know}</span>
            </span>
            <button
              type="button"
              onClick={() => setShowAddForm((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add Decision</span>
            </button>
          </div>
        </div>

        {/* Resolution progress bar */}
        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="font-medium text-slate-300">Resolution progress</span>
            <span className="font-semibold text-emerald-300">
              {summary.resolved} / {summary.total} resolved ({resolvedPct}%)
            </span>
          </div>
          <div
            className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800"
            role="progressbar"
            aria-label="Assumption debt resolution progress"
            aria-valuenow={summary.resolved}
            aria-valuemin={0}
            aria-valuemax={Math.max(summary.total, 1)}
          >
            <div
              className="h-full rounded-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${resolvedPct}%` }}
            />
          </div>
        </div>
      </section>

      {/* Score Delta Notification */}
      {scoreNotice && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2.5 text-xs font-semibold text-emerald-200"
        >
          <span className="inline-flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-emerald-300" aria-hidden="true" />
            <span>
              Readiness recomputed live: {formatScoreDelta(scoreNotice.delta)} pts ({scoreNotice.previous} → {scoreNotice.next})
            </span>
          </span>
          <button
            type="button"
            onClick={() => setScoreNotice(null)}
            className="text-emerald-300 underline hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {actionNotice && (
        <div
          role="status"
          className="flex items-center justify-between rounded-xl border border-blue-500/35 bg-blue-500/10 px-4 py-2 text-xs text-blue-200"
        >
          <span>{actionNotice}</span>
          <button
            type="button"
            onClick={() => setActionNotice('')}
            className="text-blue-300 underline hover:text-white"
          >
            Dismiss
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* What is blocked summary card */}
      <section className="rounded-2xl border border-slate-800 bg-navy-900/75 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <h3 className="text-sm font-bold text-white">What is blocked</h3>
          </div>
          {activityFilter !== 'all' && (
            <button
              type="button"
              onClick={() => setActivityFilter('all')}
              className="text-xs font-medium text-blue-300 hover:underline"
            >
              Clear activity filter ({activityFilter})
            </button>
          )}
        </div>

        {summary.blocked_activities.length === 0 ? (
          <p className="mt-2 text-xs text-emerald-300">
            No downstream project activities are currently blocked.
          </p>
        ) : (
          <div className="mt-3 flex flex-wrap gap-2">
            {summary.blocked_activities.map((entry) => {
              const active = activityFilter === entry.activity;
              return (
                <button
                  key={entry.activity}
                  type="button"
                  onClick={() => setActivityFilter(active ? 'all' : entry.activity)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                    active
                      ? 'border-blue-500 bg-blue-600/20 text-white'
                      : entry.blocking_count > 0
                        ? 'border-rose-500/35 bg-rose-500/10 text-rose-200 hover:border-rose-400'
                        : 'border-amber-500/30 bg-amber-500/10 text-amber-200 hover:border-amber-400'
                  }`}
                >
                  <span>{entry.activity}</span>
                  <span className="rounded bg-black/30 px-1.5 py-0.5 text-[10px] font-bold">
                    {entry.count}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Add Manual Decision Form */}
      {showAddForm && (
        <form
          onSubmit={handleAddDecision}
          className="space-y-3 rounded-2xl border border-blue-500/35 bg-navy-900/95 p-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white">Add Open Decision</h3>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="text-xs text-slate-400 hover:text-white"
            >
              Cancel
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block text-xs">
              <span className="mb-1 block font-semibold text-slate-300">Decision</span>
              <input
                type="text"
                required
                placeholder="e.g. Payment gateway and delivery partner"
                value={newDecision}
                onChange={(e) => setNewDecision(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1.5 text-xs text-white"
              />
            </label>
            <label className="block text-xs">
              <span className="mb-1 block font-semibold text-slate-300">Category / Pillar</span>
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1.5 text-xs text-white"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-xs">
              <span className="mb-1 block font-semibold text-slate-300">Priority</span>
              <select
                value={newPriority}
                onChange={(e) => setNewPriority(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1.5 text-xs text-white"
              >
                <option value="blocking">Blocking</option>
                <option value="important">Important</option>
                <option value="nice_to_know">Nice-to-know</option>
              </select>
            </label>
            <label className="block text-xs">
              <span className="mb-1 block font-semibold text-slate-300">Blocks (comma separated)</span>
              <input
                type="text"
                placeholder="Checkout, Schedule"
                value={newBlocks}
                onChange={(e) => setNewBlocks(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1.5 text-xs text-white"
              />
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs">
              <span className="mb-1 block font-semibold text-slate-300">Notes / Why it matters</span>
              <input
                type="text"
                placeholder="Details about what needs client sign-off"
                value={newDescription}
                onChange={(e) => setNewDescription(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1.5 text-xs text-white"
              />
            </label>
            <label className="block text-xs">
              <span className="mb-1 block font-semibold text-slate-300">Link to Requirement (optional)</span>
              <select
                value={newReqId}
                onChange={(e) => setNewReqId(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1.5 text-xs text-white"
              >
                <option value="">— No linked requirement —</option>
                {requirements.map((r) => (
                  <option key={r.requirement_id} value={r.requirement_id}>
                    {r.requirement_id}: {r.title || r.statement}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isDisabled}
              className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-60"
            >
              Save Decision
            </button>
          </div>
        </form>
      )}

      {/* Filters & Sort Controls */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-800 bg-navy-900/60 p-3.5 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'all', label: 'All Priorities' },
            { id: 'blocking', label: 'Blocking' },
            { id: 'important', label: 'Important' },
            { id: 'nice_to_know', label: 'Nice-to-know' },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setPriorityFilter(opt.id)}
              className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                priorityFilter === opt.id
                  ? 'bg-blue-600 text-white'
                  : 'border border-slate-700 bg-navy-950 text-slate-300 hover:border-slate-500'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg border border-slate-700 bg-navy-950 p-0.5 text-xs">
            {[
              { id: 'all', label: 'All Status' },
              { id: 'open', label: 'Open' },
              { id: 'resolved', label: 'Resolved' },
            ].map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setStatusFilter(st.id)}
                className={`rounded-md px-2 py-1 font-medium transition ${
                  statusFilter === st.id ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>

          <label className="inline-flex items-center gap-1.5 text-xs text-slate-300">
            <ArrowUpDown className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            <span className="sr-only">Sort debt items</span>
            <select
              aria-label="Sort debt items"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1 text-xs text-white"
            >
              <option value="priority">Group: Blocking first</option>
              <option value="blocks">Sort by: What it blocks</option>
              <option value="status">Sort by: Status</option>
            </select>
          </label>
        </div>
      </div>

      {/* Grouped Minimalist Table / Rows */}
      {filteredItems.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-700 bg-navy-900/70 p-8 text-center text-xs text-slate-400">
          <p className="font-semibold text-slate-200">
            {items.length === 0
              ? 'No open assumption debt recorded yet.'
              : 'No assumption debt items match the current filters.'}
          </p>
          <p className="mt-1 text-slate-400">
            {items.length === 0
              ? 'Add a manual decision above or check Readiness and Clarification Questions.'
              : 'Reset filters to inspect all items, or review Clarification Questions.'}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {(priorityFilter !== 'all' || statusFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setPriorityFilter('all');
                  setStatusFilter('all');
                }}
                className="rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-500"
              >
                Reset filters
              </button>
            )}
            {project?.id && (
              <>
                <Link
                  to={`/project/${project.id}/questions`}
                  className="rounded-lg border border-slate-700 bg-navy-950 px-3 py-1.5 font-semibold text-slate-200 hover:border-slate-500"
                >
                  Open Clarification Questions
                </Link>
                <Link
                  to={`/project/${project.id}/readiness`}
                  className="rounded-lg border border-slate-700 bg-navy-950 px-3 py-1.5 font-semibold text-slate-200 hover:border-slate-500"
                >
                  Check Readiness
                </Link>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {groupedSections.map((group) => (
            <section
              key={group.key}
              className="overflow-hidden rounded-2xl border border-slate-800 bg-navy-900/80"
            >
              <div className="flex items-center justify-between border-b border-slate-800 bg-navy-950/70 px-4 py-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                  {group.label} ({group.items.length})
                </h3>
              </div>

              <div className="divide-y divide-slate-800/80">
                {group.items.map((item) => {
                  const decisionTitle = inferDecision(item);
                  const sourceLabel = SOURCE_LABELS[item.source] || item.source || 'missing from message';
                  const isResolved = item.status === 'resolved';
                  const linkedReq = requirements.find((r) => r.requirement_id === item.requirement_id);
                  const isCustomManual = String(item.id || '').startsWith('DEBT-MAN-');

                  return (
                    <div key={item.id} className="p-4 transition hover:bg-navy-950/40">
                      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                        {/* Left: Decision + Badges + Blocks */}
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-white">{decisionTitle}</span>
                            <PriorityBadge priority={item.priority} />
                            <span
                              className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase ${
                                isResolved
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-rose-500/15 text-rose-300'
                              }`}
                            >
                              {item.status}
                            </span>
                            {item.is_critical && (
                              <span className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                                Critical for Green
                              </span>
                            )}
                            <span className="rounded bg-slate-800/90 px-2 py-0.5 text-[11px] text-slate-300">
                              Source: {sourceLabel}
                            </span>
                          </div>

                          {item.description && item.description !== decisionTitle && (
                            <p className="text-xs leading-relaxed text-slate-300">{item.description}</p>
                          )}
                          {linkedReq?.evidence_quote && (
                            <p className="font-mono text-[11px] text-slate-400">
                              Quote ({formatQuoteAttribution(linkedReq)}): &quot;{linkedReq.evidence_quote}&quot;
                            </p>
                          )}

                          {/* Blocks chips */}
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            <span className="text-[11px] font-semibold text-amber-300">Blocks:</span>
                            {(item.blocks?.length ? item.blocks : ['Project sign-off']).map((blk) => (
                              <span
                                key={blk}
                                className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-200"
                              >
                                {blk}
                              </span>
                            ))}
                            {linkedReq && (
                              <Link
                                to={`/project/${project.id}/workspace?req=${encodeURIComponent(linkedReq.requirement_id)}`}
                                className="inline-flex items-center gap-1 rounded-md border border-blue-500/30 bg-blue-500/10 px-2 py-0.5 text-[11px] font-medium text-blue-200 hover:bg-blue-500/20"
                              >
                                <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                <span>Linked: {linkedReq.requirement_id}</span>
                              </Link>
                            )}
                          </div>

                          {item.resolution_answer && (
                            <p className="mt-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-200">
                              <strong>Resolution answer:</strong> {item.resolution_answer}
                            </p>
                          )}
                        </div>

                        {/* Right: Actions */}
                        <div className="flex flex-wrap items-center gap-2 lg:shrink-0 lg:justify-end">
                          {!isResolved ? (
                            <button
                              type="button"
                              disabled={isDisabled}
                              onClick={() => {
                                setResolvingId(resolvingId === item.id ? null : item.id);
                                setResolutionAnswer(item.resolution_answer || '');
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Mark resolved</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isDisabled}
                              onClick={() => handleReopen(item.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
                            >
                              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Reopen</span>
                            </button>
                          )}

                          <label className="inline-flex items-center">
                            <span className="sr-only">Change priority for {decisionTitle}</span>
                            <select
                              aria-label={`Change priority for ${decisionTitle}`}
                              disabled={isDisabled}
                              value={item.priority}
                              onChange={(e) => handlePriorityChange(item.id, e.target.value)}
                              className="rounded-lg border border-slate-700 bg-navy-950 px-2 py-1 text-xs text-slate-200"
                            >
                              <option value="blocking">Blocking</option>
                              <option value="important">Important</option>
                              <option value="nice_to_know">Nice-to-know</option>
                            </select>
                          </label>

                          <button
                            type="button"
                            disabled={isDisabled}
                            onClick={() => handleCreateQuestion(item.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-slate-500 disabled:opacity-50"
                          >
                            <MessageSquarePlus className="h-3.5 w-3.5 text-blue-400" aria-hidden="true" />
                            <span>Create question</span>
                          </button>

                          <button
                            type="button"
                            disabled={isDisabled}
                            onClick={() => {
                              setLinkingId(linkingId === item.id ? null : item.id);
                              setSelectedReqId(item.requirement_id || '');
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1 text-xs font-medium text-slate-200 hover:border-slate-500 disabled:opacity-50"
                          >
                            <Link2 className="h-3.5 w-3.5 text-violet-400" aria-hidden="true" />
                            <span>Link to requirement</span>
                          </button>

                          {isCustomManual && (
                            <button
                              type="button"
                              disabled={isDisabled}
                              aria-label={`Delete ${decisionTitle}`}
                              onClick={() => handleDeleteManual(item.id)}
                              className="inline-flex items-center rounded-lg border border-slate-700 bg-navy-950 p-1.5 text-slate-400 hover:border-rose-500/50 hover:text-rose-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Inline Resolution Answer Drawer */}
                      {resolvingId === item.id && (
                        <div className="mt-3 flex flex-col gap-2 rounded-xl border border-emerald-500/35 bg-navy-950 p-3 sm:flex-row sm:items-center">
                          <input
                            type="text"
                            aria-label={`Resolution answer for ${decisionTitle}`}
                            placeholder="Enter client answer or team decision (e.g. Launching 30 March 2026)..."
                            value={resolutionAnswer}
                            onChange={(e) => setResolutionAnswer(e.target.value)}
                            className="flex-1 rounded-lg border border-slate-700 bg-navy-900 px-3 py-1.5 text-xs text-white"
                          />
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={isDisabled}
                              onClick={() => handleResolveSubmit(item.id)}
                              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
                            >
                              Confirm Resolved
                            </button>
                            <button
                              type="button"
                              onClick={() => setResolvingId(null)}
                              className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:text-white"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Inline Link to Requirement Drawer */}
                      {linkingId === item.id && (
                        <div className="mt-3 flex flex-col gap-2 rounded-xl border border-violet-500/35 bg-navy-950 p-3 sm:flex-row sm:items-center">
                          <select
                            aria-label={`Select requirement for ${decisionTitle}`}
                            value={selectedReqId}
                            onChange={(e) => setSelectedReqId(e.target.value)}
                            className="flex-1 rounded-lg border border-slate-700 bg-navy-900 px-3 py-1.5 text-xs text-white"
                          >
                            <option value="">— Unlinked —</option>
                            {requirements.map((r) => (
                              <option key={r.requirement_id} value={r.requirement_id}>
                                {r.requirement_id}: {r.title || r.statement} ({r.status})
                              </option>
                            ))}
                          </select>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={isDisabled}
                              onClick={() => handleLinkRequirement(item.id)}
                              className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-60"
                            >
                              Save Link
                            </button>
                            <button
                              type="button"
                              onClick={() => setLinkingId(null)}
                              className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:text-white"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
