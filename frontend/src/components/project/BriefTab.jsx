import { useState } from 'react';
import { CheckCircle2, Edit3, Save } from 'lucide-react';
import { ProvenanceBadge } from '../ProvenanceBadge';
import { formatQuoteAttribution } from '../../utils/formatters';

export function BriefTab({ project, onUpdateProject, busy }) {
  const [editingKey, setEditingKey] = useState(null);
  const [draftSummary, setDraftSummary] = useState('');
  const [savedNotice, setSavedNotice] = useState('');

  const brief = project.brief || {};
  const sections = Object.values(brief).filter((s) => s && typeof s === 'object' && s.title);

  const saveSection = async (key) => {
    const nextBrief = {
      ...brief,
      [key]: {
        ...brief[key],
        summary: draftSummary,
      },
    };
    await onUpdateProject({
      brief: nextBrief,
      change_summary: `Edited brief section: ${brief[key].title}`,
      change_reason: 'Manual brief edit',
    });
    setEditingKey(null);
    setSavedNotice(`Saved "${brief[key].title}" and created a new version.`);
    setTimeout(() => setSavedNotice(''), 2500);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold text-white">Editable Project Brief</h3>
          <p className="text-xs text-slate-400">
            Confirmed (emerald + quote), Unresolved (amber), and Suggested (violet) items are
            visually distinct. Saving any section records a new immutable version.
          </p>
        </div>
        {savedNotice && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs text-emerald-200">
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>{savedNotice}</span>
          </span>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {sections.map((sec) => (
          <div key={sec.key} className="rounded-xl border border-slate-800 bg-navy-900/85 p-4 text-xs">
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
              <h4 className="text-sm font-bold text-white">{sec.title}</h4>
              <button
                type="button"
                onClick={() => {
                  setEditingKey(sec.key);
                  setDraftSummary(sec.summary || '');
                }}
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-navy-950 px-2 py-1 text-[11px] text-slate-300 hover:text-white"
              >
                <Edit3 className="h-3 w-3" />
                <span>Edit Summary</span>
              </button>
            </div>

            {editingKey === sec.key ? (
              <div className="mt-3 space-y-2">
                <textarea
                  rows={3}
                  value={draftSummary}
                  onChange={(e) => setDraftSummary(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-navy-950 p-2 text-white"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => saveSection(sec.key)}
                    className="inline-flex items-center gap-1 rounded bg-blue-600 px-3 py-1 font-semibold text-white"
                  >
                    <Save className="h-3 w-3" />
                    <span>Save Version</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingKey(null)}
                    className="rounded border border-slate-700 px-3 py-1 text-slate-300"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <p className="mt-2.5 text-slate-300">{sec.summary || 'No summary set.'}</p>
            )}

            {sec.items?.length > 0 && (
              <ul className="mt-3 space-y-2">
                {sec.items.map((item) => {
                  const boxClass =
                    item.status === 'confirmed'
                      ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-100'
                      : item.status === 'suggested'
                        ? 'border-violet-500/30 bg-violet-500/5 text-violet-100'
                        : item.status === 'developer_note'
                          ? 'border-slate-700 bg-navy-950/70 text-slate-300'
                          : 'border-amber-500/30 bg-amber-500/5 text-amber-100';
                  return (
                    <li key={item.id} className={`rounded-lg border p-2.5 ${boxClass}`}>
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="font-mono text-[10px] uppercase opacity-80">
                          {item.status}
                        </span>
                        <ProvenanceBadge provenance={item.provenance} quote={item.evidence_quote} />
                      </div>
                      <p className="mt-1">{item.text}</p>
                      {item.evidence_quote && (
                        <p className="mt-1 font-mono text-[11px] text-emerald-300">
                          Quote ({formatQuoteAttribution(item)}): &quot;{item.evidence_quote}&quot;
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
