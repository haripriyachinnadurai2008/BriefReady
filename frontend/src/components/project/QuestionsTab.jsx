import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Ban,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Edit3,
  ExternalLink,
  GitMerge,
  GripVertical,
  Link2,
  Mail,
  MessageCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { api } from '../../services/api';
import { formatDateTime } from '../../utils/formatters';
import { PriorityBadge } from '../StatusBadge';

const PRIORITY_GROUPS = [
  { id: 'blocking', label: 'Blocking' },
  { id: 'important', label: 'Important' },
  { id: 'nice_to_know', label: 'Nice-to-know' },
];

const CATEGORIES = [
  'Scope and Features',
  'Deadline',
  'Content and Assets',
  'Technical Requirements',
  'Hosting and Deployment',
  'Budget',
];

function formatScoreDelta(delta) {
  const rounded = Math.round(Number(delta) * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded}`;
}

export function QuestionsTab({ project, onProjectUpdated, onUpdateProject, busy = false }) {
  const navigate = useNavigate();

  // Collapsed groups & "show more" for Blocking (> 3)
  const [collapsed, setCollapsed] = useState({
    blocking: false,
    important: false,
    nice_to_know: false,
  });
  const [showAllBlocking, setShowAllBlocking] = useState(false);

  // CRUD / action states
  const [savingId, setSavingId] = useState(null);
  const [regenerating, setRegenerating] = useState(false);
  const [notice, setNotice] = useState('');
  const [scoreNotice, setScoreNotice] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');

  // Edit / Answer inline drawers
  const [editingId, setEditingId] = useState(null);
  const [editText, setEditText] = useState('');
  const [answeringId, setAnsweringId] = useState(null);
  const [answerDraft, setAnswerDraft] = useState('');

  // Add custom question form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newQuestion, setNewQuestion] = useState('');
  const [newPriority, setNewPriority] = useState('important');
  const [newCategory, setNewCategory] = useState('Scope and Features');
  const [newDebtId, setNewDebtId] = useState('');

  // Drag reorder state
  const [draggedId, setDraggedId] = useState(null);
  const [dragOverId, setDragOverId] = useState(null);

  // Copy for client panel
  const [copyFormat, setCopyFormat] = useState('whatsapp'); // whatsapp | email
  const [copyToast, setCopyToast] = useState('');

  // Shareable client link panel (compact collapsible)
  const [showLinksPanel, setShowLinksPanel] = useState(false);
  const [links, setLinks] = useState([]);
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkError, setLinkError] = useState('');
  const [copiedLinkId, setCopiedLinkId] = useState(null);

  // Client reply box at bottom
  const [replyDraft, setReplyDraft] = useState('');

  const questions = useMemo(
    () => (project?.questions || []).filter((q) => q.status !== 'removed'),
    [project?.questions]
  );
  const debtItems = useMemo(() => project?.debt_items || [], [project?.debt_items]);

  const debtLookup = useMemo(() => {
    const byId = {};
    const byReq = {};
    for (const d of debtItems) {
      if (d.id) byId[d.id] = d;
      if (d.requirement_id) byReq[d.requirement_id] = d;
    }
    return { byId, byReq };
  }, [debtItems]);

  const openQuestions = useMemo(
    () => questions.filter((q) => q.status !== 'answered'),
    [questions]
  );

  // Load synced questions metadata & shareable links
  useEffect(() => {
    let active = true;
    if (!project?.id) return () => {};
    api
      .getQuestions(project.id)
      .then((res) => {
        if (active && res?.project && onProjectUpdated) {
          // Only update if debt_id enrichment was added
          const currLen = (project?.questions || []).length;
          const nextLen = (res.project.questions || []).length;
          if (nextLen !== currLen) onProjectUpdated(res.project);
        }
      })
      .catch(() => {});

    api
      .listClientLinks(project.id)
      .then((res) => {
        if (active) setLinks(res?.links || []);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project?.id]);

  const grouped = useMemo(() => {
    const prioMap = { blocking: [], important: [], nice_to_know: [] };
    for (const q of questions) {
      const key = prioMap[q.priority] ? q.priority : 'important';
      prioMap[key].push(q);
    }
    return PRIORITY_GROUPS.map((g) => {
      const list = prioMap[g.id];
      const openCount = list.filter((q) => q.status !== 'answered').length;
      const visibleList =
        g.id === 'blocking' && !showAllBlocking && list.length > 3 ? list.slice(0, 3) : list;
      return {
        ...g,
        items: list,
        visibleItems: visibleList,
        hiddenCount: g.id === 'blocking' && !showAllBlocking && list.length > 3 ? list.length - 3 : 0,
        openCount,
      };
    });
  }, [questions, showAllBlocking]);

  const formattedClientMessage = useMemo(() => {
    const active = questions.filter((q) => q.status !== 'answered');
    if (active.length === 0) return 'No open questions remaining — all key decisions are confirmed!';

    const clientGreeting = project?.client_name ? `Hi ${project.client_name},` : 'Hi there,';
    const intro = `${clientGreeting} to finalize the brief for ${project?.name || 'our project'}, could you quickly confirm the points below in one reply?`;

    const sections = [];
    let num = 1;
    for (const g of PRIORITY_GROUPS) {
      const groupItems = active.filter((q) => (q.priority || 'important') === g.id);
      if (groupItems.length === 0) continue;
      const header = copyFormat === 'whatsapp' ? `*${g.label}:*` : `${g.label}:`;
      const lines = groupItems.map((q) => {
        const line = `${num}. ${q.question}`;
        num += 1;
        return line;
      });
      sections.push(`${header}\n${lines.join('\n')}`);
    }

    if (copyFormat === 'email') {
      return `Subject: Quick questions for ${project?.name || 'project brief'}\n\n${intro}\n\n${sections.join('\n\n')}\n\nThanks!`;
    }
    return `${intro}\n\n${sections.join('\n\n')}`;
  }, [questions, copyFormat, project?.client_name, project?.name]);

  const waUrl = useMemo(
    () => `https://wa.me/?text=${encodeURIComponent(formattedClientMessage)}`,
    [formattedClientMessage]
  );

  const applyServerProject = (res) => {
    if (res?.project) {
      if (onProjectUpdated) onProjectUpdated(res.project);
      else if (onUpdateProject) onUpdateProject({ questions: res.project.questions });
    }
  };

  const handleRegenerate = async () => {
    setRegenerating(true);
    setErrorMsg('');
    setNotice('');
    try {
      const res = await api.regenerateQuestions(project.id);
      applyServerProject(res);
      setNotice(res?.notice || 'Questions regenerated from Assumption Debt.');
    } catch (err) {
      setErrorMsg(err.message || 'Could not regenerate questions.');
    } finally {
      setRegenerating(false);
    }
  };

  const handleAddCustom = async (e) => {
    e.preventDefault();
    if (!newQuestion.trim()) return;
    setSavingId('new');
    setErrorMsg('');
    try {
      const res = await api.createQuestion(project.id, {
        question: newQuestion.trim(),
        priority: newPriority,
        category: newCategory,
        debt_id: newDebtId || null,
      });
      applyServerProject(res);
      setNewQuestion('');
      setNewDebtId('');
      setShowAddForm(false);
      setNotice('Custom question added.');
    } catch (err) {
      setErrorMsg(err.message || 'Could not add custom question.');
    } finally {
      setSavingId(null);
    }
  };

  const handleSaveEdit = async (questionId) => {
    if (!editText.trim()) return;
    setSavingId(questionId);
    setErrorMsg('');
    try {
      const res = await api.patchQuestion(project.id, questionId, {
        question: editText.trim(),
      });
      applyServerProject(res);
      setEditingId(null);
      setNotice('Question updated.');
    } catch (err) {
      setErrorMsg(err.message || 'Could not update question.');
    } finally {
      setSavingId(null);
    }
  };

  const handleMarkAnswered = async (questionId) => {
    setSavingId(questionId);
    setErrorMsg('');
    setScoreNotice(null);
    try {
      const res = await api.patchQuestion(project.id, questionId, {
        status: 'answered',
        client_response: answerDraft.trim() || undefined,
      });
      applyServerProject(res);
      setAnsweringId(null);
      setAnswerDraft('');
      if (typeof res?.score_delta === 'number' && res.score_delta !== 0) {
        setScoreNotice({
          delta: res.score_delta,
          previous: res.previous_score,
          next: res.new_score,
        });
      } else {
        setNotice('Question marked answered & synced with Assumption Debt.');
      }
    } catch (err) {
      setErrorMsg(err.message || 'Could not mark question answered.');
    } finally {
      setSavingId(null);
    }
  };

  const handleReopenQuestion = async (questionId) => {
    setSavingId(questionId);
    setErrorMsg('');
    setScoreNotice(null);
    try {
      const res = await api.patchQuestion(project.id, questionId, {
        status: 'open',
      });
      applyServerProject(res);
      setNotice('Question reopened & synced with Assumption Debt.');
    } catch (err) {
      setErrorMsg(err.message || 'Could not reopen question.');
    } finally {
      setSavingId(null);
    }
  };

  const handleRemove = async (questionId) => {
    setSavingId(questionId);
    setErrorMsg('');
    try {
      const res = await api.deleteQuestion(project.id, questionId);
      applyServerProject(res);
      setNotice('Question removed.');
    } catch (err) {
      setErrorMsg(err.message || 'Could not remove question.');
    } finally {
      setSavingId(null);
    }
  };

  const handleDropReorder = async (targetId) => {
    if (!draggedId || draggedId === targetId) {
      setDraggedId(null);
      setDragOverId(null);
      return;
    }
    const ids = questions.map((q) => q.id);
    const fromIdx = ids.indexOf(draggedId);
    const toIdx = ids.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;

    const reordered = [...ids];
    const [moved] = reordered.splice(fromIdx, 1);
    reordered.splice(toIdx, 0, moved);

    setDraggedId(null);
    setDragOverId(null);
    setSavingId(targetId);
    try {
      const res = await api.reorderQuestions(project.id, reordered);
      applyServerProject(res);
      setNotice('Question order updated.');
    } catch (err) {
      setErrorMsg(err.message || 'Could not reorder questions.');
    } finally {
      setSavingId(null);
    }
  };

  const handleCopyClient = async () => {
    try {
      await navigator.clipboard.writeText(formattedClientMessage);
    } catch {
      // Ignore clipboard failures in headless environments
    }
    setCopyToast(copyFormat === 'whatsapp' ? 'Copied WhatsApp message!' : 'Copied Email message!');
    setTimeout(() => setCopyToast(''), 2200);
  };

  const handleMergeReplyNavigate = () => {
    navigate(`/project/${project.id}/versions`, {
      state: { preloadedReply: replyDraft },
    });
  };

  const handleCreateLink = async () => {
    setLinkBusy(true);
    setLinkError('');
    try {
      await api.createClientLink(project.id, { expires_in_days: 7 });
      const res = await api.listClientLinks(project.id);
      setLinks(res?.links || []);
    } catch (err) {
      setLinkError(err.message || 'Could not create client link.');
    } finally {
      setLinkBusy(false);
    }
  };

  const handleRevokeLink = async (linkId) => {
    setLinkBusy(true);
    try {
      await api.revokeClientLink(project.id, linkId);
      const res = await api.listClientLinks(project.id);
      setLinks(res?.links || []);
    } catch (err) {
      setLinkError(err.message || 'Could not revoke link.');
    } finally {
      setLinkBusy(false);
    }
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const isDisabled = busy || savingId !== null || regenerating;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      {/* Header & Top Actions */}
      <section className="rounded-2xl border border-slate-800 bg-navy-900/90 p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-white">
              Client Clarification Questions ({openQuestions.length} open)
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Short, plain, one-reply questions synced with Assumption Debt. Resolving either updates both.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isDisabled}
              onClick={handleRegenerate}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-navy-950 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-slate-500 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${regenerating ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{regenerating ? 'Regenerating...' : 'Regenerate questions'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAddForm((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add custom question</span>
            </button>
            <button
              type="button"
              onClick={() => setShowLinksPanel((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-500/35 bg-blue-500/10 px-3 py-1.5 text-xs font-semibold text-blue-200 hover:bg-blue-500/20"
            >
              <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Shareable Link</span>
            </button>
          </div>
        </div>
      </section>

      {/* Score & Status Notices */}
      {scoreNotice && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2.5 text-xs font-semibold text-emerald-200"
        >
          <span className="inline-flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-emerald-300" aria-hidden="true" />
            <span>
              Debt &amp; readiness updated: {formatScoreDelta(scoreNotice.delta)} pts ({scoreNotice.previous} → {scoreNotice.next})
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

      {notice && (
        <div
          role="status"
          className="flex items-center justify-between rounded-xl border border-blue-500/35 bg-blue-500/10 px-4 py-2 text-xs text-blue-200"
        >
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} className="underline hover:text-white">
            Dismiss
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Optional Shareable Client Link Panel */}
      {showLinksPanel && (
        <div className="rounded-2xl border border-blue-500/30 bg-blue-950/15 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2 text-sm font-bold text-white">
                <Link2 className="h-4 w-4 text-blue-400" aria-hidden="true" />
                <span>Shareable Client Answer Link</span>
              </h3>
              <p className="mt-1 text-slate-300">
                Shows ONLY the project name and unanswered questions. Submissions go to Reply Merge.
              </p>
            </div>
            <button
              type="button"
              disabled={linkBusy || openQuestions.length === 0}
              onClick={handleCreateLink}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-500 disabled:opacity-40"
            >
              <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Create client link</span>
            </button>
          </div>
          {linkError && <p className="mt-2 text-rose-300">{linkError}</p>}
          {links.length > 0 && (
            <div className="mt-3 space-y-2">
              {links.map((l) => {
                const fullUrl = `${origin}${l.url_path}`;
                const isActive = !l.revoked && !l.expired;
                return (
                  <div
                    key={l.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-navy-950/90 px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <a
                        href={l.url_path}
                        target="_blank"
                        rel="noreferrer"
                        className="block truncate font-mono text-blue-300 underline"
                      >
                        {fullUrl}
                      </a>
                      <span className="text-[10px] text-slate-400">
                        Expires {formatDateTime(l.expires_at)}
                        {l.revoked ? ' • REVOKED' : l.expired ? ' • EXPIRED' : ' • ACTIVE'}
                      </span>
                    </div>
                    {isActive && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(fullUrl);
                            } catch {}
                            setCopiedLinkId(l.id);
                            setTimeout(() => setCopiedLinkId(null), 1500);
                          }}
                          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-navy-900 px-2 py-1 text-slate-200"
                        >
                          {copiedLinkId === l.id ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                          <span>{copiedLinkId === l.id ? 'Copied' : 'Copy URL'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={linkBusy}
                          onClick={() => handleRevokeLink(l.id)}
                          className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/10 px-2 py-1 text-rose-200"
                        >
                          <Ban className="h-3 w-3" />
                          <span>Revoke</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Add Custom Question Form */}
      {showAddForm && (
        <form
          onSubmit={handleAddCustom}
          className="space-y-3 rounded-2xl border border-blue-500/35 bg-navy-900/95 p-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white">Add Custom Question</h3>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="text-xs text-slate-400 hover:text-white"
            >
              Cancel
            </button>
          </div>
          <label className="block text-xs">
            <span className="mb-1 block font-semibold text-slate-300">
              Question (short, plain, answerable in one reply)
            </span>
            <input
              type="text"
              required
              placeholder="e.g. Will checkout support Cash on Delivery as well as UPI?"
              value={newQuestion}
              onChange={(e) => setNewQuestion(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-xs text-white"
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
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
              <span className="mb-1 block font-semibold text-slate-300">Category</span>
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
              <span className="mb-1 block font-semibold text-slate-300">Linked Debt Item (optional)</span>
              <select
                value={newDebtId}
                onChange={(e) => setNewDebtId(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1.5 text-xs text-white"
              >
                <option value="">— Standalone question —</option>
                {debtItems.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.id}: {d.decision || d.category}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isDisabled}
              className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
            >
              Save Question
            </button>
          </div>
        </form>
      )}

      {/* Collapsible Priority Groups */}
      {questions.length === 0 && (
        <div className="rounded-2xl border border-dashed border-slate-700 bg-navy-900/70 p-6 text-center text-xs text-slate-300">
          <p className="text-sm font-bold text-white">No clarification questions yet</p>
          <p className="mt-1 text-slate-400">
            Generate questions from open Assumption Debt items or inspect Readiness blockers first.
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              disabled={regenerating}
              onClick={handleRegenerate}
              className="rounded-lg bg-blue-600 px-3.5 py-1.5 font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
            >
              Generate from Debt
            </button>
            {project?.id && (
              <Link
                to={`/project/${project.id}/debt`}
                className="rounded-lg border border-slate-700 bg-navy-950 px-3.5 py-1.5 font-semibold text-slate-200 hover:border-slate-500"
              >
                Open Debt Tracker
              </Link>
            )}
          </div>
        </div>
      )}

      <div className="space-y-4">
        {grouped.map((group) => {
          const isCollapsed = !!collapsed[group.id];
          return (
            <section
              key={group.id}
              className="overflow-hidden rounded-2xl border border-slate-800 bg-navy-900/80"
            >
              <button
                type="button"
                aria-expanded={!isCollapsed}
                onClick={() => setCollapsed((prev) => ({ ...prev, [group.id]: !prev[group.id] }))}
                className="flex w-full items-center justify-between border-b border-slate-800 bg-navy-950/70 px-4 py-3 text-left transition hover:bg-navy-950"
              >
                <div className="flex items-center gap-2">
                  {isCollapsed ? (
                    <ChevronRight className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  )}
                  <span className="text-sm font-bold text-white">{group.label}</span>
                  <span className="rounded-full bg-slate-800 px-2 py-0.5 text-xs font-semibold text-slate-300">
                    {group.items.length}
                  </span>
                  <span className="text-xs text-slate-400">({group.openCount} open)</span>
                </div>
                <PriorityBadge priority={group.id} />
              </button>

              {!isCollapsed && (
                <div className="divide-y divide-slate-800/80">
                  {group.visibleItems.length === 0 ? (
                    <p className="px-4 py-5 text-xs text-slate-400">
                      No questions in {group.label}.
                    </p>
                  ) : (
                    group.visibleItems.map((q) => {
                      const linkedDebt =
                        (q.debt_id && debtLookup.byId[q.debt_id]) ||
                        (q.requirement_id && debtLookup.byReq[q.requirement_id]) ||
                        null;
                      const debtLabel =
                        q.debt_decision || linkedDebt?.decision || linkedDebt?.category || null;
                      const isAnswered = q.status === 'answered';
                      const isDragOver = dragOverId === q.id;

                      return (
                        <article
                          key={q.id}
                          draggable={!isDisabled}
                          onDragStart={() => setDraggedId(q.id)}
                          onDragOver={(e) => {
                            e.preventDefault();
                            setDragOverId(q.id);
                          }}
                          onDragLeave={() => setDragOverId(null)}
                          onDrop={(e) => {
                            e.preventDefault();
                            handleDropReorder(q.id);
                          }}
                          className={`p-4 transition ${
                            isDragOver ? 'bg-blue-950/30 ring-1 ring-inset ring-blue-500' : 'hover:bg-navy-950/35'
                          }`}
                        >
                          <div className="flex items-start gap-3">
                            <span
                              title="Drag to reorder"
                              className="mt-0.5 cursor-grab text-slate-500 hover:text-slate-300"
                              aria-hidden="true"
                            >
                              <GripVertical className="h-4 w-4" />
                            </span>

                            <div className="min-w-0 flex-1 space-y-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-[11px] text-slate-400">{q.id}</span>
                                <PriorityBadge priority={q.priority} />
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase ${
                                    isAnswered
                                      ? 'bg-emerald-500/15 text-emerald-300'
                                      : q.status === 'sent'
                                        ? 'bg-blue-500/15 text-blue-300'
                                        : 'bg-amber-500/15 text-amber-300'
                                  }`}
                                >
                                  {q.status}
                                </span>
                                {debtLabel && (
                                  <Link
                                    to={`/project/${project.id}/debt`}
                                    className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-navy-950 px-2 py-0.5 text-[11px] text-slate-300 hover:border-amber-400 hover:text-amber-200"
                                  >
                                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                                    <span>Debt: {debtLabel}</span>
                                  </Link>
                                )}
                              </div>

                              {editingId === q.id ? (
                                <div className="space-y-2">
                                  <textarea
                                    rows={2}
                                    aria-label={`Edit question ${q.id}`}
                                    value={editText}
                                    onChange={(e) => setEditText(e.target.value)}
                                    className="w-full rounded-lg border border-slate-700 bg-navy-950 p-2 text-xs text-white"
                                  />
                                  <div className="flex gap-2">
                                    <button
                                      type="button"
                                      disabled={isDisabled}
                                      onClick={() => handleSaveEdit(q.id)}
                                      className="rounded-lg bg-blue-600 px-3 py-1 text-xs font-semibold text-white"
                                    >
                                      Save
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingId(null)}
                                      className="rounded-lg border border-slate-700 px-3 py-1 text-xs text-slate-300"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <>
                                  <p className="text-sm font-medium text-white">{q.question}</p>
                                  {q.client_response && (
                                    <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-200">
                                      <strong>Answer:</strong> {q.client_response}
                                    </p>
                                  )}
                                </>
                              )}

                              {answeringId === q.id && (
                                <div className="flex flex-col gap-2 rounded-xl border border-emerald-500/35 bg-navy-950 p-3 sm:flex-row sm:items-center">
                                  <input
                                    type="text"
                                    aria-label={`Answer for ${q.id}`}
                                    placeholder="Optional client answer to sync to brief & debt..."
                                    value={answerDraft}
                                    onChange={(e) => setAnswerDraft(e.target.value)}
                                    className="flex-1 rounded-lg border border-slate-700 bg-navy-900 px-3 py-1.5 text-xs text-white"
                                  />
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      disabled={isDisabled}
                                      onClick={() => handleMarkAnswered(q.id)}
                                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                                    >
                                      Confirm Answered
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setAnsweringId(null)}
                                      className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                </div>
                              )}

                              {/* Card Actions */}
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                {!isAnswered ? (
                                  <button
                                    type="button"
                                    disabled={isDisabled}
                                    onClick={() => {
                                      setAnsweringId(answeringId === q.id ? null : q.id);
                                      setAnswerDraft(q.client_response || '');
                                    }}
                                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20"
                                  >
                                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Mark answered</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isDisabled}
                                    onClick={() => handleReopenQuestion(q.id)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-200 hover:bg-amber-500/20"
                                  >
                                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                                    <span>Reopen</span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  disabled={isDisabled}
                                  onClick={() => {
                                    setEditingId(q.id);
                                    setEditText(q.question);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1 text-xs text-slate-200 hover:border-slate-500"
                                >
                                  <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Edit</span>
                                </button>

                                <button
                                  type="button"
                                  disabled={isDisabled}
                                  onClick={() => handleRemove(q.id)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-xs text-rose-200 hover:bg-rose-500/20"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Remove</span>
                                </button>
                              </div>
                            </div>
                          </div>
                        </article>
                      );
                    })
                  )}

                  {group.hiddenCount > 0 && (
                    <div className="bg-navy-950/40 px-4 py-2.5 text-center">
                      <button
                        type="button"
                        onClick={() => setShowAllBlocking(true)}
                        className="text-xs font-semibold text-blue-300 hover:underline"
                      >
                        Show {group.hiddenCount} more Blocking {group.hiddenCount === 1 ? 'question' : 'questions'}
                      </button>
                    </div>
                  )}
                  {group.id === 'blocking' && showAllBlocking && group.items.length > 3 && (
                    <div className="bg-navy-950/40 px-4 py-2.5 text-center">
                      <button
                        type="button"
                        onClick={() => setShowAllBlocking(false)}
                        className="text-xs font-semibold text-slate-400 hover:text-white"
                      >
                        Show top 3 Blocking questions
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>

      {/* Copy for Client Panel (WhatsApp / Email toggle + Copy toast + Open WhatsApp) */}
      <section className="rounded-2xl border border-slate-800 bg-navy-900/85 p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-sm font-bold text-white">Copy for client</h3>
            <p className="text-xs text-slate-400">
              Polite numbered message grouped by priority, ready to paste in one send.
            </p>
          </div>

          <div className="inline-flex rounded-lg border border-slate-700 bg-navy-950 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setCopyFormat('whatsapp')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-semibold transition ${
                copyFormat === 'whatsapp'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>WhatsApp</span>
            </button>
            <button
              type="button"
              onClick={() => setCopyFormat('email')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 font-semibold transition ${
                copyFormat === 'email'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Mail className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Email</span>
            </button>
          </div>
        </div>

        <pre
          aria-label="Formatted client message preview"
          className="mt-3 max-h-60 overflow-y-auto whitespace-pre-wrap rounded-xl border border-slate-800 bg-navy-950 p-3.5 font-sans text-xs leading-relaxed text-slate-200"
        >
          {formattedClientMessage}
        </pre>

        <div className="mt-3 flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleCopyClient}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500"
          >
            {copyToast ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            <span>Copy message</span>
          </button>

          <a
            href={waUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25"
          >
            <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Open WhatsApp</span>
          </a>

          {copyToast && (
            <span role="status" className="text-xs font-semibold text-emerald-300">
              {copyToast}
            </span>
          )}
        </div>
      </section>

      {/* Client Reply Box at Bottom -> Navigates to /project/:id/versions preloaded */}
      <section className="rounded-2xl border border-slate-800 bg-navy-900/85 p-5">
        <h3 className="flex items-center gap-2 text-sm font-bold text-white">
          <GitMerge className="h-4 w-4 text-violet-400" aria-hidden="true" />
          <span>Client reply</span>
        </h3>
        <p className="mt-1 text-xs text-slate-400">
          Paste the client&apos;s answers here to verify quotes, check contradictions, and merge into a new project version.
        </p>

        <textarea
          rows={4}
          aria-label="Paste client reply"
          placeholder="Paste client reply here (e.g. Launching 30 March 2026, budget Rs 60,000, using Razorpay...)"
          value={replyDraft}
          onChange={(e) => setReplyDraft(e.target.value)}
          className="mt-3 w-full rounded-xl border border-slate-700 bg-navy-950 p-3 text-xs text-white placeholder:text-slate-500"
        />

        <div className="mt-3 flex justify-end">
          <button
            type="button"
            disabled={!replyDraft.trim()}
            onClick={handleMergeReplyNavigate}
            className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 px-4 py-2 text-xs font-semibold text-white hover:from-blue-500 hover:to-violet-500 disabled:opacity-45"
          >
            <GitMerge className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Merge reply</span>
          </button>
        </div>
      </section>
    </div>
  );
}
