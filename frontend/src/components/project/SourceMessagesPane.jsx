import { useEffect, useMemo, useRef } from 'react';
import { AlertCircle, MessageSquare } from 'lucide-react';

const VAGUE_TERMS = [
  'reasonable budget',
  'flexible budget',
  'as soon as possible',
  'all standard features',
  'at the earliest',
  'good looking',
  'good-looking',
  'user-friendly',
  'user friendly',
  'eye-catching',
  'premium look',
  'not too expensive',
  'competitive price',
  'best price',
  'end-to-end',
  'end to end',
  'modern',
  'attractive',
  'sleek',
  'clean',
  'simple',
  'intuitive',
  'quickly',
  'quick',
  'soon',
  'asap',
  'urgent',
  'reasonable',
  'affordable',
  'flexible',
  'complete',
];

function findVagueMatches(text) {
  if (!text) return [];
  const lower = text.toLowerCase();
  const matches = [];
  for (const term of VAGUE_TERMS) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = term.includes(' ') || term.includes('-')
      ? new RegExp(escaped, 'gi')
      : new RegExp(`\\b${escaped}\\b`, 'gi');
    for (const m of text.matchAll(re)) {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      if (!matches.some((existing) => start < existing.end && end > existing.start)) {
        matches.push({ start, end, term: lower.slice(start, end) });
      }
    }
  }
  return matches.sort((a, b) => a.start - b.start);
}

function renderWithVagueUnderlines(sliceText, keyPrefix) {
  const vagueList = findVagueMatches(sliceText);
  if (vagueList.length === 0) return sliceText;

  const nodes = [];
  let cursor = 0;
  vagueList.forEach((v, idx) => {
    if (v.start > cursor) {
      nodes.push(<span key={`${keyPrefix}-t-${idx}`}>{sliceText.slice(cursor, v.start)}</span>);
    }
    const word = sliceText.slice(v.start, v.end);
    nodes.push(
      <span
        key={`${keyPrefix}-v-${idx}`}
        data-testid="vague-term-chip"
        title={`Vague term ("${word}") — lacks measurable metric or concrete scope`}
        aria-label={`Vague term ${word}: lacks concrete scope`}
        className="cursor-help rounded bg-amber-500/10 px-0.5 text-amber-200 underline decoration-amber-400 decoration-wavy underline-offset-4"
      >
        {word}
      </span>
    );
    cursor = v.end;
  });
  if (cursor < sliceText.length) {
    nodes.push(<span key={`${keyPrefix}-tail`}>{sliceText.slice(cursor)}</span>);
  }
  return nodes;
}

function buildNonOverlappingSpans(text, msgReqs) {
  const raw = [];
  for (const r of msgReqs) {
    const span = r.char_span;
    if (
      Array.isArray(span) &&
      span.length === 2 &&
      span[0] >= 0 &&
      span[1] > span[0] &&
      span[1] <= text.length
    ) {
      raw.push({
        start: span[0],
        end: span[1],
        req: r,
      });
    }
  }
  raw.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const merged = [];
  for (const item of raw) {
    const prev = merged[merged.length - 1];
    if (prev && item.start < prev.end) {
      // Keep non-overlapping segments by trimming if needed
      if (item.end > prev.end) {
        merged.push({ ...item, start: prev.end });
      }
    } else {
      merged.push(item);
    }
  }
  return merged;
}

export function SourceMessagesPane({
  cleanedMessages = [],
  rawFallback = '',
  requirements = [],
  selectedReqId = null,
  onSelectReq,
}) {
  const markRefs = useRef({});

  const messages = useMemo(() => {
    if (cleanedMessages.length > 0) return cleanedMessages;
    if (!rawFallback) return [];
    return [{ message_id: 'MSG-001', sender: null, cleaned_text: rawFallback }];
  }, [cleanedMessages, rawFallback]);

  const missingReqs = useMemo(
    () => requirements.filter((r) => r.status === 'missing'),
    [requirements]
  );

  useEffect(() => {
    if (!selectedReqId) return;
    const targetEl = markRefs.current[selectedReqId];
    if (targetEl && typeof targetEl.scrollIntoView === 'function') {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [selectedReqId]);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-800 bg-navy-900/90 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
          <h3 className="flex items-center gap-2 text-sm font-bold text-white">
            <MessageSquare className="h-4 w-4 text-blue-400" aria-hidden="true" />
            <span>Original Client Messages</span>
          </h3>
          <span className="text-[11px] text-slate-400">
            Click a highlighted quote or right-pane item to sync
          </span>
        </div>

        {/* Highlight Legend */}
        <div className="flex flex-wrap gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-emerald-200">
            Confirmed evidence
          </span>
          <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-amber-200">
            Unclear / Review
          </span>
          <span className="inline-flex items-center gap-1 rounded border border-rose-500/60 bg-rose-950/20 px-2 py-0.5 text-rose-200">
            Missing hints
          </span>
        </div>

        {/* Grouped Plain-Text Client & Thread Messages (Chat Bubbles) */}
        <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
          {messages.map((msg, msgIdx) => {
            const text = msg.cleaned_text || '';
            const isSystem = Boolean(msg.is_system);
            const role = msg.sender_role || null;
            const roleBadge =
              role === 'client'
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                : role === 'builder'
                  ? 'bg-violet-500/15 text-violet-300 border-violet-500/40'
                  : role === 'ignore'
                    ? 'bg-slate-800 text-slate-500 border-slate-700'
                    : 'bg-slate-800 text-slate-300 border-slate-700';

            const msgReqs = isSystem
              ? []
              : requirements.filter(
                  (r) =>
                    r.status !== 'missing' &&
                    (r.source_message_id === msg.message_id ||
                      r.builder_message_id === msg.message_id ||
                      (!r.source_message_id && msgIdx === 0))
                );
            const spans = buildNonOverlappingSpans(
              text,
              msgReqs.filter((r) => r.source_message_id === msg.message_id || (!r.source_message_id && msgIdx === 0))
            );

            const segments = [];
            let cursor = 0;
            spans.forEach((sp, sIdx) => {
              if (sp.start > cursor) {
                segments.push(
                  <span key={`${msg.message_id}-plain-${sIdx}`}>
                    {renderWithVagueUnderlines(text.slice(cursor, sp.start), `${msg.message_id}-p-${sIdx}`)}
                  </span>
                );
              }

              const req = sp.req;
              const isSelected = selectedReqId === req.requirement_id;
              const isConfirmed = req.status === 'confirmed';
              const baseHighlight = isConfirmed
                ? 'bg-emerald-500/20 text-emerald-100 border-b-2 border-emerald-400 hover:bg-emerald-500/30'
                : 'bg-amber-500/20 text-amber-100 border-b-2 border-amber-400 hover:bg-amber-500/30';
              const activePulse = isSelected
                ? 'animate-pulse ring-2 ring-blue-400 bg-blue-500/35 text-white'
                : '';

              segments.push(
                <mark
                  key={`${msg.message_id}-mark-${req.requirement_id}-${sIdx}`}
                  ref={(el) => {
                    if (el && !markRefs.current[req.requirement_id]) {
                      markRefs.current[req.requirement_id] = el;
                    } else if (el && isSelected) {
                      markRefs.current[req.requirement_id] = el;
                    }
                  }}
                  role="button"
                  tabIndex={0}
                  data-testid={`source-highlight-${req.requirement_id}`}
                  data-selected={isSelected ? 'true' : 'false'}
                  title={`${req.title} [${sp.start}:${sp.end}]`}
                  onClick={() => onSelectReq?.(req.requirement_id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectReq?.(req.requirement_id);
                    }
                  }}
                  className={`cursor-pointer rounded px-1 py-0.5 transition ${baseHighlight} ${activePulse}`}
                >
                  {renderWithVagueUnderlines(
                    text.slice(sp.start, sp.end),
                    `${msg.message_id}-m-${sIdx}`
                  )}
                </mark>
              );
              cursor = sp.end;
            });

            if (cursor < text.length) {
              segments.push(
                <span key={`${msg.message_id}-tail`}>
                  {renderWithVagueUnderlines(text.slice(cursor), `${msg.message_id}-tail`)}
                </span>
              );
            }

            return (
              <div
                key={msg.message_id}
                data-testid={`source-bubble-${msg.message_id}`}
                className={`rounded-xl border p-3.5 ${
                  isSystem
                    ? 'border-slate-800/70 bg-navy-950/40 opacity-70'
                    : role === 'builder'
                      ? 'border-violet-500/30 bg-violet-950/15'
                      : 'border-slate-800 bg-navy-950/85'
                }`}
              >
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono font-bold text-blue-300">{msg.message_id}</span>
                    {msg.sender && (
                      <span className="rounded bg-slate-800 px-2 py-0.5 font-semibold text-slate-200">
                        {msg.sender}
                      </span>
                    )}
                    {role && (
                      <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${roleBadge}`}>
                        {role}
                      </span>
                    )}
                    {isSystem && (
                      <span className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                        System / Omitted (never evidence)
                      </span>
                    )}
                  </div>
                  {(msg.raw_timestamp || msg.timestamp) && (
                    <span className="font-mono text-[10px] text-slate-400">
                      {msg.raw_timestamp || msg.timestamp}
                      {msg.timestamp_note === 'as exported' ? ' (as exported)' : ''}
                    </span>
                  )}
                </div>
                <p className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-slate-200">
                  {segments.length > 0 ? segments : text}
                </p>
                {Array.isArray(msg.attachments) && msg.attachments.length > 0 && (
                  <p className="mt-2 text-[10px] text-slate-400">
                    Ignored attachments: {msg.attachments.join(', ')}
                  </p>
                )}
              </div>
            );
          })}

          {/* Missing Hints (Red-Outline) */}
          {missingReqs.length > 0 && (
            <div className="rounded-xl border border-rose-500/60 bg-rose-950/15 p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-200">
                <AlertCircle className="h-3.5 w-3.5 text-rose-400" aria-hidden="true" />
                <span>Missing from client messages ({missingReqs.length})</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {missingReqs.map((mr) => {
                  const isSel = selectedReqId === mr.requirement_id;
                  return (
                    <button
                      key={mr.requirement_id}
                      type="button"
                      onClick={() => onSelectReq?.(mr.requirement_id)}
                      className={`rounded-lg border border-rose-500/70 bg-navy-950/80 px-2.5 py-1 text-[11px] font-medium text-rose-200 transition hover:bg-rose-950/40 ${
                        isSel ? 'animate-pulse ring-2 ring-rose-400' : ''
                      }`}
                    >
                      {mr.title}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
