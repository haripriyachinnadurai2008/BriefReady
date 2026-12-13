import { formatQuoteAttribution } from '../utils/formatters';

function cleanPlain(text) {
  return String(text || '').replace(/<[^>]+>/g, '');
}

const VERDICT_PILL_LIGHT = {
  GREEN: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  AMBER: 'border-amber-300 bg-amber-50 text-amber-800',
  RED: 'border-rose-300 bg-rose-50 text-rose-800',
};

export function BriefDocumentPreview({ documentData }) {
  if (!documentData) return null;

  const hdr = documentData.header || {};
  const confirmed = documentData.confirmed_scope || [];
  const approvedSugs = documentData.approved_suggestions || [];
  const pending = documentData.pending_items || [];
  const decisions = documentData.open_decisions || [];
  const readiness = documentData.readiness_summary;
  const history = documentData.version_history || [];
  const approval = documentData.client_approval || { status_label: 'Not sent' };
  const verdict = hdr.readiness_verdict || 'RED';

  return (
    <article
      aria-label="A4 Brief Preview"
      className="mx-auto w-full max-w-[794px] rounded-xl border border-slate-300 bg-white p-8 text-slate-900 shadow-2xl sm:p-10"
    >
      {/* 1. Document Header */}
      <header className="border-b border-slate-200 pb-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-slate-500">
              Verified Project Brief · {hdr.template === 'short_summary' ? 'Short Summary' : 'Full Brief'}
            </p>
            <h2 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-950">
              {cleanPlain(hdr.project_title)}
            </h2>
          </div>
          <span
            className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-bold ${
              VERDICT_PILL_LIGHT[verdict] || VERDICT_PILL_LIGHT.RED
            }`}
          >
            {hdr.readiness_score}/100 · {verdict}
          </span>
        </div>

        <dl className="mt-4 grid gap-2 text-xs text-slate-600 sm:grid-cols-3">
          <div>
            <dt className="font-semibold text-slate-500">Client</dt>
            <dd className="font-bold text-slate-900">{cleanPlain(hdr.client_name)}</dd>
          </div>
          <div>
            <dt className="font-semibold text-slate-500">Date</dt>
            <dd className="font-bold text-slate-900">{cleanPlain(hdr.date)}</dd>
          </div>
          <div>
            <dt className="font-semibold text-slate-500">Version</dt>
            <dd className="font-bold text-slate-900">v{hdr.version_number}</dd>
          </div>
        </dl>
      </header>

      <div className="mt-6 space-y-6 text-xs leading-relaxed">
        {/* 2. Confirmed Scope */}
        <section>
          <h3 className="border-b border-slate-200 pb-1.5 text-sm font-extrabold uppercase tracking-wide text-slate-900">
            Confirmed Scope
          </h3>
          {confirmed.length === 0 ? (
            <p className="mt-2.5 text-slate-500">
              No client-confirmed scope items recorded for this view.
            </p>
          ) : (
            <ul className="mt-3 space-y-2.5">
              {confirmed.map((item) => (
                <li
                  key={item.id}
                  className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-950">
                      {cleanPlain(item.title)} ({cleanPlain(item.category)})
                    </span>
                    <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-800">
                      {cleanPlain(item.provenance_label)}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-800">{cleanPlain(item.statement)}</p>
                  {item.evidence_quote && (
                    <p className="mt-1.5 font-mono text-[11px] text-slate-600">
                      Quote ({cleanPlain(formatQuoteAttribution(item))}): &quot;{cleanPlain(item.evidence_quote)}&quot;
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* 3. Approved Suggestions */}
        {approvedSugs.length > 0 && (
          <section>
            <h3 className="border-b border-slate-200 pb-1.5 text-sm font-extrabold uppercase tracking-wide text-slate-900">
              Approved Suggestions
            </h3>
            <ul className="mt-3 space-y-2">
              {approvedSugs.map((s) => (
                <li
                  key={s.id}
                  className="rounded-lg border border-violet-200 bg-violet-50/50 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-950">{cleanPlain(s.title)}</span>
                    <span className="rounded bg-violet-100 px-2 py-0.5 text-[10px] font-bold text-violet-800">
                      {cleanPlain(s.label || 'Added by builder, approved')}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-800">{cleanPlain(s.statement)}</p>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* 4. Pending / To Be Confirmed */}
        {pending.length > 0 && (
          <section>
            <h3 className="border-b border-slate-200 pb-1.5 text-sm font-extrabold uppercase tracking-wide text-slate-900">
              Pending / To Be Confirmed
            </h3>
            <ul className="mt-3 space-y-2">
              {pending.map((p) => (
                <li
                  key={p.id}
                  className="rounded-lg border border-amber-200 bg-amber-50/50 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-950">{cleanPlain(p.title)}</span>
                    <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-800">
                      Priority: {cleanPlain(p.priority)} · {cleanPlain(p.status)}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-800">{cleanPlain(p.statement)}</p>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* 5. Open Decisions that block work */}
        {decisions.length > 0 && (
          <section>
            <h3 className="border-b border-slate-200 pb-1.5 text-sm font-extrabold uppercase tracking-wide text-slate-900">
              Open Decisions That Block Work
            </h3>
            <ul className="mt-3 space-y-2">
              {decisions.map((d) => (
                <li
                  key={d.id}
                  className="rounded-lg border border-rose-200 bg-rose-50/50 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-950">{cleanPlain(d.decision)}</span>
                    <span className="rounded bg-rose-100 px-2 py-0.5 text-[10px] font-bold uppercase text-rose-800">
                      {cleanPlain(d.priority)}
                    </span>
                  </div>
                  {d.blocks?.length > 0 && (
                    <p className="mt-1 text-slate-700">
                      Blocks: {d.blocks.map(cleanPlain).join(', ')}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Readiness Summary (optional) */}
        {readiness && (
          <section>
            <h3 className="border-b border-slate-200 pb-1.5 text-sm font-extrabold uppercase tracking-wide text-slate-900">
              Readiness Summary
            </h3>
            <p className="mt-2 font-semibold text-slate-800">
              Score: {readiness.overall_score}/100 ({cleanPlain(readiness.verdict)}) —{' '}
              {cleanPlain(readiness.verdict_headline)}
            </p>
            {readiness.pillars?.length > 0 && (
              <div className="mt-2 grid gap-2 sm:grid-cols-5">
                {readiness.pillars.map((p) => (
                  <div key={p.label} className="rounded border border-slate-200 bg-slate-50 p-2">
                    <span className="block truncate font-semibold text-slate-700">
                      {cleanPlain(p.label)}
                    </span>
                    <span className="font-mono font-bold text-slate-900">
                      {p.value} = {p.weighted_score}/{p.weight}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Version History (optional) */}
        {history.length > 0 && (
          <section>
            <h3 className="border-b border-slate-200 pb-1.5 text-sm font-extrabold uppercase tracking-wide text-slate-900">
              Version History
            </h3>
            <ul className="mt-2 space-y-1">
              {history.map((h) => (
                <li key={h.version_number} className="text-slate-700">
                  <strong className="font-mono text-slate-900">v{h.version_number}</strong> (
                  {h.score}/100 {cleanPlain(h.verdict)}): {cleanPlain(h.change_summary)}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* 6. Client Approval Status & Signature Block */}
        <section className="rounded-xl border border-slate-300 bg-slate-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
            <h3 className="text-sm font-extrabold uppercase tracking-wide text-slate-900">
              Client Approval Status
            </h3>
            <span
              data-testid="brief-approval-status"
              className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                approval.status === 'confirmed'
                  ? 'bg-emerald-100 text-emerald-800'
                  : approval.status === 'change_requested'
                    ? 'bg-rose-100 text-rose-800'
                    : approval.status === 'awaiting'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-slate-200 text-slate-700'
              }`}
            >
              {cleanPlain(approval.status_label || 'Not sent')}
            </span>
          </div>

          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <div>
              <p className="text-[11px] font-semibold uppercase text-slate-500">
                Client Signature / Name
              </p>
              <p className="mt-2 border-b border-slate-400 pb-1 font-mono text-xs font-bold text-slate-900">
                {cleanPlain(approval.client_name) || '__________________________'}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase text-slate-500">
                Approval Date
              </p>
              <p className="mt-2 border-b border-slate-400 pb-1 font-mono text-xs font-bold text-slate-900">
                {approval.responded_at ? approval.responded_at.slice(0, 10) : '__________________________'}
              </p>
            </div>
          </div>

          {approval.comment && (
            <p className="mt-3 text-slate-700">
              <strong>Client Note:</strong> {cleanPlain(approval.comment)}
            </p>
          )}
        </section>
      </div>
    </article>
  );
}
