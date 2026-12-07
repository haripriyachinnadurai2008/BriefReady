export function EvidenceHighlightText({ text = '', highlightSpan = null, label = 'Source Text' }) {
  if (!text) {
    return (
      <div className="rounded-lg border border-slate-800 bg-navy-950/70 p-3 text-xs text-slate-500">
        No source text available.
      </div>
    );
  }

  const validSpan =
    Array.isArray(highlightSpan) &&
    highlightSpan.length === 2 &&
    highlightSpan[0] >= 0 &&
    highlightSpan[1] > highlightSpan[0] &&
    highlightSpan[1] <= text.length;

  return (
    <div className="rounded-xl border border-slate-800 bg-navy-950/80 p-3.5">
      <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-slate-400">
        <span>{label}</span>
        {validSpan && (
          <span className="font-mono text-blue-300">
            Span [{highlightSpan[0]}:{highlightSpan[1]}]
          </span>
        )}
      </div>
      <p className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-slate-200">
        {validSpan ? (
          <>
            <span>{text.slice(0, highlightSpan[0])}</span>
            <mark className="rounded bg-blue-500/35 px-1 py-0.5 text-blue-100 ring-1 ring-blue-400/70">
              {text.slice(highlightSpan[0], highlightSpan[1])}
            </mark>
            <span>{text.slice(highlightSpan[1])}</span>
          </>
        ) : (
          text
        )}
      </p>
    </div>
  );
}
