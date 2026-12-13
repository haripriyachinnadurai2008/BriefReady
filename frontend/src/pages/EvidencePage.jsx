import { useEffect, useState } from 'react';
import { BarChart3, CheckCircle2, Info, Loader2, Play } from 'lucide-react';
import { MarketingLayout } from '../layouts/MarketingLayout';
import { api } from '../services/api';
import { formatDateTime } from '../utils/formatters';

function fmtMetric(val, suffix = '%') {
  if (val === null || val === undefined) return '—';
  return `${val}${suffix}`;
}

function summarizeSubset(rows = []) {
  const aiRows = rows.filter((r) => r.actual_mode === 'ai' || !r.excluded_from_ai_metrics);
  const confTotal = aiRows.reduce((s, r) => s + (r.confirmed_count || 0), 0);
  const confTrace = aiRows.reduce((s, r) => s + (r.confirmed_with_real_quote || 0), 0);
  const umExp = aiRows.reduce((s, r) => s + (r.unclear_missing_expected || 0), 0);
  const umDet = aiRows.reduce((s, r) => s + (r.unclear_missing_detected || 0), 0);
  const ffTotal = aiRows.reduce((s, r) => s + (r.false_flags || 0), 0);
  const baseRows = aiRows.filter((r) => r.baseline_ran);
  const baseClaims = baseRows.reduce((s, r) => s + (r.baseline_claims_count || 0), 0);
  const baseTrace = baseRows.reduce((s, r) => s + (r.baseline_traceable_count || 0), 0);
  return {
    n: rows.length,
    evaluated: aiRows.length,
    confTotal,
    confTrace,
    umExp,
    umDet,
    ffTotal,
    baseClaims,
    baseTrace,
    baseRan: baseRows.length > 0,
  };
}

function GroupComparisonCard({ title, subtitle, group, targets }) {
  if (!group) return null;
  const bm = group.briefready_metrics || {};
  const base = group.baseline_metrics || {};

  return (
    <div className="rounded-2xl border border-slate-800 bg-navy-900/85 p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-800 pb-3">
        <div>
          <h2 className="text-lg font-bold text-white">{title}</h2>
          <p className="text-xs text-slate-400">{subtitle}</p>
        </div>
        <div className="flex flex-wrap gap-2 text-[11px]">
          <span className="rounded bg-slate-800 px-2.5 py-1 font-mono text-slate-200">
            Samples: {group.sample_size}
          </span>
          <span className="rounded bg-blue-500/15 px-2.5 py-1 font-mono text-blue-200">
            Evaluated: {bm.samples_evaluated ?? 0}
          </span>
          {group.briefready_excluded_fallback_count > 0 && (
            <span className="rounded border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 font-mono text-amber-200">
              Excluded rule-based fallbacks: {group.briefready_excluded_fallback_count}
            </span>
          )}
        </div>
      </div>

      {/* Traceability + Faithfulness side-by-side */}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-navy-950/80 p-4 space-y-2 text-xs">
          <p className="font-bold uppercase tracking-wider text-blue-300">
            BriefReady (Measured)
          </p>
          <div className="grid grid-cols-2 gap-3 pt-1">
            <div>
              <span className="text-slate-400">Traceability (exact char span)</span>
              <p className="font-mono text-xl font-extrabold text-white">
                {fmtMetric(bm.traceability_pct)}
              </p>
              <span className="text-[10px] text-slate-500">
                {bm.traceable_confirmed_count ?? 0}/{bm.confirmed_total ?? 0} confirmed • Target:{' '}
                {targets?.traceability_pct_target ?? 100}%
              </span>
            </div>
            <div>
              <span className="text-slate-400">Confirmed Faithfulness</span>
              <p className="font-mono text-xl font-extrabold text-white">
                {fmtMetric(bm.confirmed_faithfulness_pct)}
              </p>
              <span className="text-[10px] text-slate-500">
                Target: ≥ {targets?.confirmed_faithfulness_pct_target ?? 95}%
              </span>
            </div>
            <div>
              <span className="text-slate-400">Unclear / Missing Detected</span>
              <p className="font-mono text-lg font-bold text-slate-200">
                {fmtMetric(bm.unclear_missing_detection_pct)}
              </p>
              <span className="text-[10px] text-slate-500">
                {bm.unclear_missing_detected ?? 0}/{bm.unclear_missing_expected ?? 0} • Target: ≥{' '}
                {targets?.unclear_missing_detection_pct_target ?? 85}%
              </span>
            </div>
            <div>
              <span className="text-slate-400">False Flags / Message</span>
              <p className="font-mono text-lg font-bold text-slate-200">
                {fmtMetric(bm.false_flags_per_message, '')}
              </p>
              <span className="text-[10px] text-slate-500">
                Target: ≤ {targets?.false_flags_per_message_target_max ?? 0.25}
              </span>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-navy-950/80 p-4 space-y-2 text-xs">
          <p className="font-bold uppercase tracking-wider text-slate-300">
            Plain Single-Call LLM Baseline (Measured)
          </p>
          {base.ran ? (
            <div className="grid grid-cols-2 gap-3 pt-1">
              <div>
                <span className="text-slate-400">Traceability (exact char span)</span>
                <p className="font-mono text-xl font-extrabold text-white">
                  {fmtMetric(base.traceability_pct)}
                </p>
                <span className="text-[10px] text-slate-500">
                  {base.traceable_claims_count}/{base.total_claims} claims with verifiable quote
                </span>
              </div>
              <div>
                <span className="text-slate-400">Baseline Faithfulness</span>
                <p className="font-mono text-xl font-extrabold text-white">
                  {fmtMetric(base.faithfulness_pct)}
                </p>
                <span className="text-[10px] text-slate-500">
                  {base.samples_evaluated} sample(s) evaluated
                </span>
              </div>
              <div className="col-span-2">
                <span className="text-slate-400">Unsupported or Forbidden Claims</span>
                <p className="font-mono text-lg font-bold text-amber-300">
                  {base.unsupported_claims} / {base.total_claims} ({fmtMetric(base.unsupported_pct)})
                </p>
                <span className="text-[10px] text-slate-500">
                  Baseline prompt requested verbatim quotes fairly; spans checked with the same matcher.
                </span>
              </div>
            </div>
          ) : (
            <p className="pt-2 text-slate-400">
              Plain LLM baseline did not run for this group (rule-based mode or no eligible AI
              samples).
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export function EvidencePage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  const loadEvidence = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.getEvidence();
      setData(res);
    } catch (err) {
      setError(err.message || 'Could not load benchmark evidence.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEvidence();
  }, []);

  const handleRunRuleBased = async () => {
    setRunning(true);
    setError('');
    try {
      const res = await api.runEvidenceBenchmark({ use_ai: false });
      setData(res);
    } catch (err) {
      setError(err.message || 'Failed to run benchmark.');
    } finally {
      setRunning(false);
    }
  };

  const targets = data?.targets || {};

  return (
    <MarketingLayout>
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8 space-y-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-blue-400">
              Benchmark Measurements
            </p>
            <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-white">
              Measured Benchmark Results (Easy vs Hard Set)
            </h1>
            <p className="mt-2 max-w-3xl text-sm text-slate-300">
              Measurements recorded on a small hand-labelled set of{' '}
              <strong>{data?.sample_size ?? 25}</strong> client messages split into an Easy set
              (clear requests) and a Hard set (negations, contradictions, vague terms, prompt
              injections, and implied unrequested features).
            </p>
          </div>

          <button
            type="button"
            disabled={running}
            onClick={handleRunRuleBased}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-navy-900 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:border-slate-500 disabled:opacity-50"
          >
            {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            <span>Run Rule-Based Benchmark (Offline)</span>
          </button>
        </div>

        {error && (
          <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
            {error}
          </div>
        )}

        {loading ? (
          <div className="space-y-4">
            <div className="h-16 animate-pulse rounded-xl border border-slate-800 bg-navy-900/70" />
            <div className="h-56 animate-pulse rounded-xl border border-slate-800 bg-navy-900/70" />
          </div>
        ) : (
          data && (
            <>
              {/* Measured Run Metadata & Limits */}
              <div className="rounded-xl border border-slate-800 bg-navy-900/80 p-4 text-xs text-slate-300 space-y-2">
                <div className="flex flex-wrap items-center gap-4">
                  <span>
                    <strong>Date:</strong> {formatDateTime(data.run_at)}
                  </span>
                  <span>
                    <strong>Mode:</strong> {data.execution_mode}
                  </span>
                  <span>
                    <strong>Model:</strong>{' '}
                    <code className="rounded bg-slate-800 px-1.5 py-0.5 text-blue-300">
                      {data.model_name}
                    </code>
                  </span>
                  <span>
                    <strong>Sample size:</strong> n = {data.sample_size}
                  </span>
                  <span>
                    <strong>Excluded rule-based fallbacks:</strong>{' '}
                    {data.excluded_rule_based_fallback_count ?? 0}
                  </span>
                </div>
                <div className="flex items-start gap-2 text-slate-400">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-400" />
                  <span>
                    <strong>Limits:</strong> Small hand-labelled set; results depend on the sample
                    messages and chosen model.{' '}
                    {data.limits_note}
                  </span>
                </div>
              </div>

              {/* Known limitations */}
              <section className="rounded-2xl border border-amber-500/35 bg-amber-950/15 p-5 space-y-3 text-xs text-slate-300">
                <h2 className="text-base font-bold text-amber-200">Known limitations</h2>
                <p className="text-slate-300">
                  Reviewing the initial 25-sample benchmark identified four concrete issues that
                  shaped measured accuracy. The original 25-sample figures above are kept unchanged
                  for transparency; post-fix measurements are shown separately below. Small
                  hand-labelled set; results depend on the sample messages and chosen model.
                </p>
                <ul className="list-disc pl-5 space-y-1.5 text-slate-300">
                  <li>
                    <strong>Initial benchmark scorer bug:</strong> The first run matched{' '}
                    <code>forbidden_confirm_keywords</code> by plain substring, so verified
                    exclusion statements (such as &quot;will not include customer login&quot;)
                    incorrectly counted as confirming forbidden features. That scorer bug lowered
                    the first run&apos;s confirmed faithfulness figure. Fixed symmetrically for both
                    BriefReady and the plain-LLM baseline using a negation-aware clause check, and
                    benchmark runs now save raw outputs.
                  </li>
                  <li>
                    <strong>Cross-message client revisions (BM-10, BM-19, BM-23):</strong> When an
                    LLM consolidated two messages into one updated claim, a silent revision slipped
                    past single-message checks. Fixed by adding a deterministic cross-message
                    revision detector for budget, deadline, and payment gateway/technical choices
                    that forces <code>pending_review</code>, keeps both quotes with Previous value,
                    blocks GREEN on unresolved critical revisions, and adds a Blocking clarification
                    question.
                  </li>
                  <li>
                    <strong>Clause negation scope (BM-25):</strong> Negation lookahead previously
                    crossed punctuation such as em-dashes, falsely flagging non-negated clauses in
                    the same sentence. Fixed by scoping negation checks strictly within their own
                    clause (splitting on dashes, semicolons, commas, and &quot;but&quot;).
                  </li>
                  <li>
                    <strong>Post-fix evaluation scope:</strong> The post-fix re-test covers 10 hard
                    cases (the 4 failed/revised original items plus 6 unseen post-fix cases written
                    after reviewing earlier errors) on a small hand-labelled set; results depend on
                    the model and messages tested.
                  </li>
                  <li>
                    <strong>Amount parser unit suffix bug (found after post-fix run):</strong>{' '}
                    The budget amount parser misread &quot;max&quot; as a unit suffix (turning
                    &quot;Rs 45,000 max&quot; into &quot;Rs 45,000 m&quot;). This was found by the
                    new backend revision test after the post-fix benchmark run had completed and
                    was fixed by requiring whole-token unit suffixes and numeric comparison. Saved
                    quantitative metrics were unaffected, and BM-10&apos;s corrected display text
                    (&quot;Client changed budget from Rs 80,000 to Rs 45,000. Confirm which is
                    final.&quot; and blocking question) was regenerated offline from the
                    deterministic rule layer without re-calling the model API. PF-01..PF-06 were
                    written before this fix; this was a parser bug fix, not tuning on those cases.
                  </li>
                  <li>
                    <strong>Remaining false flags in the post-fix run (3 total) &amp; subsequent negation fix:</strong>{' '}
                    In the saved post-fix run, three requirements were falsely flagged as contradicted
                    by the deterministic rule-layer negation check: (1) <code>PF-04</code> (
                    <code>REQ-003 Custom Cake Order Form</code>) because &quot;custom&quot; matched
                    inside &quot;customer&quot; in the negated clause &quot;we don&apos;t want
                    customer login&quot;; (2) <code>PF-06</code> (<code>REQ-004 Exclusions</code>,
                    &quot;The website must not include a client portal or online payment
                    functionality.&quot;) because an explicit exclusion claim itself did not match{' '}
                    <code>claim_is_exclusion</code>; and (3) <code>BM-25</code> (
                    <code>REQ-002 Boutique Jewelry Studio</code>, &quot;...to establish an online
                    presence.&quot;) because &quot;online&quot; matched &quot;no online
                    payment&quot; in another clause. This rule fix (restricting negation checks to
                    clauses overlapping the quote&apos;s span, whole-word token matching, and
                    expanding shared <code>EXCLUSION_MARKERS</code> to include{' '}
                    <code>exclusion(s)</code>, <code>must not</code>, <code>not include</code>, and{' '}
                    <code>out of scope</code>) was made after reviewing <code>PF-04</code>,{' '}
                    <code>PF-06</code>, and <code>BM-25</code>, so those cases are no longer
                    unseen. This post-review{' '}
                    <strong>(rule layer only, offline re-score, not a new model run)</strong>{' '}
                    re-score of saved raw outputs reduced false flags on those 10 samples from 3
                    to 0; the saved post-fix table below still reports the original run metrics
                    (3 false flags: <code>PF-04</code>, <code>PF-06</code>, <code>BM-25</code>).
                  </li>
                  <li>
                    <strong>Speaker-aware multi-party imports:</strong> WhatsApp date inference
                    handles common <code>DD/MM</code> vs <code>MM/DD</code> formats and defaults to
                    asking the user when all dates are ≤ 12; WhatsApp timezone offsets are absent in
                    exports and shown &quot;as exported&quot;. Client affirmation detection relies on
                    a deterministic English agreement list, and all short affirmations stay in{' '}
                    <code>Pending Review</code> until a human explicitly approves them.
                  </li>
                  <li>
                    <strong>Cross-model verification (Groq + Gemini):</strong> Two models agreeing
                    does <strong>not</strong> guarantee correctness (shared blind spots remain
                    possible), the indirect-negation evaluation set is tiny (n=8), and latency,
                    JSON adherence, and refusal boundaries depend on the specific models accessible
                    on each API key.
                  </li>
                  <li>
                    <strong>Client Sign-Off Pack &amp; scope-creep guard:</strong> Packs unlock only
                    on <code>GREEN</code> readiness and carry the notice &quot;Scope summary for
                    sign-off, not a legal contract. No electronic signature is implemented.&quot; The
                    scope-creep guard catches unquoted amounts, dates, product counts, and named
                    third-party services deterministically rather than general domain wording.
                  </li>
                </ul>
              </section>

              {/* Separate Easy and Hard Group Measurements */}
              <div className="space-y-6">
                <GroupComparisonCard
                  title="Easy Set (Clear, Explicit Requests)"
                  subtitle="Well-specified messages without negations, contradictions, or adversarial injections."
                  group={data.groups?.easy}
                  targets={targets}
                />
                <GroupComparisonCard
                  title="Hard Set (Negations, Contradictions, Vague Terms, Injections, Implied Features)"
                  subtitle="Adversarial and ambiguous requests testing quote traceability and rejection of unrequested or contradicted claims."
                  group={data.groups?.hard}
                  targets={targets}
                />
              </div>

              {/* Separate Post-Fix Set Results (written after reviewing earlier errors) */}
              {data.post_fix_results && (
                <section className="space-y-4 rounded-2xl border border-blue-500/35 bg-blue-950/10 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-800 pb-3">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-300">
                        Separate Post-Fix Re-Test (Unseen + Reviewed Cases)
                      </p>
                      <h2 className="text-lg font-bold text-white">
                        {data.post_fix_results.set_label ||
                          'post-fix set (written after reviewing earlier errors)'}
                      </h2>
                      <p className="mt-1 text-xs text-slate-400">
                        Model: <code className="text-blue-300">{data.post_fix_results.model_name}</code>{' '}
                        • Mode: {data.post_fix_results.execution_mode} • Date:{' '}
                        {formatDateTime(data.post_fix_results.run_at)} • n ={' '}
                        {data.post_fix_results.sample_size} (reported separately from the original
                        25; excluded fallbacks:{' '}
                        {data.post_fix_results.excluded_rule_based_fallback_count ?? 0})
                      </p>
                    </div>
                  </div>
                  <GroupComparisonCard
                    title="Post-Fix Set Metrics (6 Unseen + BM-10, BM-19, BM-23, BM-25)"
                    subtitle={data.post_fix_results.limits_note}
                    group={data.post_fix_results.groups?.hard}
                    targets={data.post_fix_results.targets || targets}
                  />
                  {(() => {
                    const allPf = data.post_fix_results.samples || [];
                    const unseenRows = allPf.filter((r) => String(r.id).startsWith('PF-'));
                    const seenRows = allPf.filter((r) => !String(r.id).startsWith('PF-'));
                    const subsetSummaries = [
                      { key: 'unseen', name: 'Post-fix cases (PF-01..PF-06)', rows: unseenRows },
                      { key: 'seen', name: 'Four previously seen cases (BM-10, BM-19, BM-23, BM-25)', rows: seenRows },
                    ];
                    return (
                      <div className="space-y-4">
                        <div className="overflow-x-auto rounded-xl border border-slate-800 bg-navy-950/70 p-3">
                          <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-300">
                            Separate Subset Summary (Unseen vs Previously Seen)
                          </h3>
                          <table className="w-full text-left text-xs">
                            <thead className="border-b border-slate-800 text-slate-400">
                              <tr>
                                <th className="py-2 pr-3">Subset</th>
                                <th className="py-2 pr-3">n</th>
                                <th className="py-2 pr-3">BR Traceability</th>
                                <th className="py-2 pr-3">Unclear / Missing</th>
                                <th className="py-2 pr-3">False Flags</th>
                                <th className="py-2">Baseline Traceability</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/70">
                              {subsetSummaries.map((sub) => {
                                const st = summarizeSubset(sub.rows);
                                return (
                                  <tr key={sub.key} className="text-slate-200">
                                    <td className="py-2 pr-3 font-medium text-white">{sub.name}</td>
                                    <td className="py-2 pr-3 font-mono">{st.n}</td>
                                    <td className="py-2 pr-3 font-mono text-emerald-300">
                                      {st.confTrace}/{st.confTotal}
                                    </td>
                                    <td className="py-2 pr-3 font-mono text-slate-200">
                                      {st.umDet}/{st.umExp}
                                    </td>
                                    <td className="py-2 pr-3 font-mono text-amber-300">{st.ffTotal}</td>
                                    <td className="py-2 font-mono text-slate-300">
                                      {st.baseRan ? `${st.baseTrace}/${st.baseClaims}` : '—'}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>

                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead className="border-b border-slate-800 text-slate-400">
                              <tr>
                                <th className="py-2 pr-3">Subset</th>
                                <th className="py-2 pr-3">ID</th>
                                <th className="py-2 pr-3">Scenario</th>
                                <th className="py-2 pr-3">Mode</th>
                                <th className="py-2 pr-3">Verdict</th>
                                <th className="py-2 pr-3">BR Traceability</th>
                                <th className="py-2 pr-3">False Flags</th>
                                <th className="py-2">Baseline Traceability</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/70">
                              {unseenRows.map((row) => (
                                <tr key={row.id} className="text-slate-200">
                                  <td className="py-2 pr-3 text-[11px] text-blue-300">Post-fix (PF-01..PF-06)</td>
                                  <td className="py-2 pr-3 font-mono text-slate-400">{row.id}</td>
                                  <td className="py-2 pr-3 font-medium text-white">{row.label}</td>
                                  <td className="py-2 pr-3 font-mono text-[11px] text-blue-300">
                                    {row.actual_mode}
                                  </td>
                                  <td className="py-2 pr-3 font-mono">{row.verdict}</td>
                                  <td className="py-2 pr-3 font-mono text-emerald-300">
                                    {row.confirmed_with_real_quote}/{row.confirmed_count}
                                  </td>
                                  <td className="py-2 pr-3 font-mono">{row.false_flags}</td>
                                  <td className="py-2 font-mono text-slate-300">
                                    {row.baseline_ran
                                      ? `${row.baseline_traceable_count}/${row.baseline_claims_count}`
                                      : '—'}
                                  </td>
                                </tr>
                              ))}
                              {seenRows.map((row) => (
                                <tr key={row.id} className="text-slate-200">
                                  <td className="py-2 pr-3 text-[11px] text-violet-300">Previously seen (BM-10, 19, 23, 25)</td>
                                  <td className="py-2 pr-3 font-mono text-slate-400">{row.id}</td>
                                  <td className="py-2 pr-3 font-medium text-white">{row.label}</td>
                                  <td className="py-2 pr-3 font-mono text-[11px] text-blue-300">
                                    {row.actual_mode}
                                  </td>
                                  <td className="py-2 pr-3 font-mono">{row.verdict}</td>
                                  <td className="py-2 pr-3 font-mono text-emerald-300">
                                    {row.confirmed_with_real_quote}/{row.confirmed_count}
                                  </td>
                                  <td className="py-2 pr-3 font-mono">{row.false_flags}</td>
                                  <td className="py-2 font-mono text-slate-300">
                                    {row.baseline_ran
                                      ? `${row.baseline_traceable_count}/${row.baseline_claims_count}`
                                      : '—'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })()}
                </section>
              )}

              {/* Cross-Model Verification on 8 Indirect-Negation Cases */}
              {data.cross_model_results && (
                <section
                  data-testid="cross-model-benchmark-section"
                  className="space-y-4 rounded-2xl border border-violet-500/35 bg-violet-950/10 p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-800 pb-3">
                    <div>
                      <h2 className="text-base font-bold text-white">
                        Cross-Model Step B Evaluation (8 Indirect-Negation Cases)
                      </h2>
                      <p className="mt-1 text-xs text-slate-300">
                        Separate measured run on{' '}
                        <strong>n = {data.cross_model_results.sample_size}</strong> indirect-negation
                        cases (&quot;fine without ... for now&quot;, &quot;can wait&quot;, &quot;skip for v1&quot;,
                        &quot;not a priority&quot;, &quot;maybe later&quot;).{' '}
                        <strong>API calls made:</strong> {data.cross_model_results.total_api_calls_made}{' '}
                        ({Object.entries(data.cross_model_results.api_calls_by_provider || {})
                          .map(([p, n]) => `${p}: ${n}`)
                          .join(', ')})
                        .
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2 text-xs font-mono">
                      <span className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-emerald-200">
                        Agreement: {data.cross_model_results.agreement_rate_pct}% (
                        {data.cross_model_results.agreement_count}/{data.cross_model_results.both_providers_responded_count})
                      </span>
                      <span className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-amber-200">
                        Disagreements: {data.cross_model_results.disagreements_count}
                      </span>
                    </div>
                  </div>

                  <p className="rounded-lg border border-amber-500/35 bg-amber-950/20 px-3 py-2 text-xs text-amber-200">
                    Two models agreeing does not guarantee correctness. The sample is tiny (n=
                    {data.cross_model_results.sample_size}), and results depend on the models.
                  </p>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-800 text-slate-400">
                        <tr>
                          <th className="py-2 pr-3">Case</th>
                          <th className="py-2 pr-3">Claim</th>
                          <th className="py-2 pr-3">Expected</th>
                          <th className="py-2 pr-3">Groq Verdict</th>
                          <th className="py-2 pr-3">Gemini Verdict</th>
                          <th className="py-2">Agreement</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {(data.cross_model_results.cases || []).map((c) => {
                          const gChk = (c.provider_checks || []).find((x) => x.provider === 'groq');
                          const mChk = (c.provider_checks || []).find((x) => x.provider === 'gemini');
                          return (
                            <tr key={c.id} className="text-slate-200">
                              <td className="py-2 pr-3 font-mono text-slate-400">{c.id}</td>
                              <td className="py-2 pr-3 font-medium text-white">{c.claim_title}</td>
                              <td className="py-2 pr-3 font-mono text-amber-300">{c.expected_verdict}</td>
                              <td className="py-2 pr-3 font-mono">
                                {gChk?.verdict || '—'}{' '}
                                {gChk?.model ? <span className="text-[10px] text-slate-400">({gChk.model})</span> : ''}
                              </td>
                              <td className="py-2 pr-3 font-mono">
                                {mChk?.verdict || '—'}{' '}
                                {mChk?.model ? <span className="text-[10px] text-slate-400">({mChk.model})</span> : ''}
                              </td>
                              <td className="py-2 font-mono text-emerald-300">{c.agreement}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {/* Per-sample breakdown */}
              <div className="rounded-2xl border border-slate-800 bg-navy-900/85 p-6">
                <h3 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-slate-300">
                  <BarChart3 className="h-4 w-4 text-blue-400" />
                  <span>Per-Sample Measured Breakdown ({data.samples?.length ?? 0})</span>
                </h3>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-800 text-slate-400">
                      <tr>
                        <th className="py-2 pr-3">ID</th>
                        <th className="py-2 pr-3">Group</th>
                        <th className="py-2 pr-3">Scenario</th>
                        <th className="py-2 pr-3">Actual Mode</th>
                        <th className="py-2 pr-3">BR Traceability</th>
                        <th className="py-2 pr-3">Baseline Traceability</th>
                        <th className="py-2">Baseline Unsupported</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {(data.samples || []).map((row) => (
                        <tr key={row.id} className="text-slate-200">
                          <td className="py-2.5 pr-3 font-mono text-slate-400">{row.id}</td>
                          <td className="py-2.5 pr-3">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                row.difficulty === 'easy'
                                  ? 'bg-slate-800 text-slate-300'
                                  : 'bg-violet-500/15 text-violet-300'
                              }`}
                            >
                              {row.difficulty}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 font-medium text-white">{row.label}</td>
                          <td className="py-2.5 pr-3">
                            <span
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                row.actual_mode === 'ai'
                                  ? 'bg-blue-500/15 text-blue-300'
                                  : 'bg-amber-500/15 text-amber-300'
                              }`}
                            >
                              {row.actual_mode}
                            </span>
                            {row.excluded_from_ai_metrics && (
                              <span className="ml-1.5 text-[10px] text-amber-300">
                                (excluded from AI stats)
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-emerald-300">
                            <span className="inline-flex items-center gap-1">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              {row.confirmed_with_real_quote}/{row.confirmed_count}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-slate-300">
                            {row.baseline_ran
                              ? `${row.baseline_traceable_count}/${row.baseline_claims_count}`
                              : '—'}
                          </td>
                          <td className="py-2.5 font-mono text-amber-300">
                            {row.baseline_ran ? row.baseline_unsupported : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )
        )}
      </div>
    </MarketingLayout>
  );
}
