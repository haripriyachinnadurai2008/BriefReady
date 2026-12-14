import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Activity,
  AlertOctagon,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FlaskConical,
  Gauge,
  HelpCircle,
  RotateCcw,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { AppLayout } from '../layouts/AppLayout';
import { VerdictBadge } from '../components/StatusBadge';
import { api } from '../services/api';
import { formatScore } from '../utils/formatters';

const PILLAR_DISPLAY_META = [
  {
    key: 'scope_deliverables',
    label: 'Scope & Deliverables',
    weight: 30,
    categories: ['Project Overview', 'Deliverables', 'Scope and Features', 'Pages/Screens'],
  },
  {
    key: 'deadline_milestones',
    label: 'Deadline & Milestones',
    weight: 25,
    categories: ['Deadline', 'Milestones'],
  },
  {
    key: 'content_assets',
    label: 'Content & Assets',
    weight: 20,
    categories: ['Content and Assets'],
  },
  {
    key: 'technical_hosting',
    label: 'Technical & Hosting',
    weight: 15,
    categories: ['Technical Requirements', 'Hosting and Deployment'],
  },
  {
    key: 'budget_commercials',
    label: 'Budget & Commercials',
    weight: 10,
    categories: ['Budget'],
  },
];

const VERDICT_ACTION_TEXT = {
  RED: 'Do not start',
  AMBER: 'Clarify before locking scope',
  GREEN: 'Proceed to scope sign-off',
};

function computeLocalSimulatedReadiness(requirements, debtItems, simulatedResolvedIds) {
  const resolvedSet = new Set(simulatedResolvedIds);
  const simReqs = (requirements || []).map((r) =>
    resolvedSet.has(r.requirement_id)
      ? { ...r, status: 'confirmed', semantic_verified: 'supported' }
      : r
  );

  const pillars = PILLAR_DISPLAY_META.map((def) => {
    const items = simReqs.filter(
      (r) =>
        !(r.provenance === 'approved_suggestion' && r.status !== 'confirmed') &&
        def.categories.includes(r.category)
    );
    let value = 0;
    if (items.length > 0) {
      if (items.every((i) => i.status === 'confirmed')) value = 1;
      else if (items.every((i) => i.status === 'missing')) value = 0;
      else value = 0.5;
    }
    const weighted = Math.round(def.weight * value * 100) / 100;
    return {
      key: def.key,
      label: def.label,
      weight: def.weight,
      value,
      weighted_score: weighted,
      confirmed_count: items.filter((i) => i.status === 'confirmed').length,
      unclear_count: items.filter((i) => i.status === 'unclear').length,
      missing_count: items.filter((i) => i.status === 'missing').length,
      pending_count: items.filter((i) => i.status === 'pending_review').length,
    };
  });

  const overall = Math.round(pillars.reduce((acc, p) => acc + p.weighted_score, 0) * 100) / 100;

  const criticalDefs = [
    { slot: 'core_deliverable', fallback: 'Deliverables', label: 'Core Deliverable' },
    { slot: 'target_deadline', fallback: 'Deadline', label: 'Deadline' },
    { slot: 'budget', fallback: 'Budget', label: 'Budget' },
  ];

  let missingCritical = false;
  let confirmedCritical = 0;
  for (const crit of criticalDefs) {
    let matches = simReqs.filter((r) => r.slot_key === crit.slot);
    if (matches.length === 0) matches = simReqs.filter((r) => r.category === crit.fallback);
    if (matches.length === 0 || matches.every((r) => r.status === 'missing')) {
      missingCritical = true;
    } else if (
      matches.some((r) => r.status === 'confirmed') &&
      !matches.some((r) => r.status === 'unclear' || r.status === 'pending_review')
    ) {
      confirmedCritical += 1;
    }
  }

  const openContradictions = simReqs.some((r) => r.semantic_verified === 'contradicted') ||
    (debtItems || []).some(
      (d) =>
        d.status === 'open' &&
        d.risk_level === 'high' &&
        (d.description || '').toLowerCase().includes('contradiction') &&
        !resolvedSet.has(d.requirement_id)
    );

  let verdict = 'AMBER';
  if (overall < 45 || missingCritical || openContradictions) verdict = 'RED';
  else if (overall >= 80 && confirmedCritical === 3) verdict = 'GREEN';

  return { overall_score: overall, verdict, pillars };
}

function HeroReadinessGauge({ score = 0, verdict = 'RED' }) {
  const safeScore = Math.max(0, Math.min(100, Number(score ?? 0)));
  const size = 148;
  const strokeWidth = 11;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (safeScore / 100) * circumference;

  const strokeColor =
    verdict === 'GREEN' ? '#34d399' : verdict === 'AMBER' ? '#fbbf24' : '#fb7185';

  // Angle positions for ticks 45% and 80% starting from -90deg top
  const tickAngles = [
    { val: 45, angle: (45 / 100) * 360 - 90, color: '#fb7185' },
    { val: 80, angle: (80 / 100) * 360 - 90, color: '#34d399' },
  ];

  return (
    <div
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} aria-hidden="true">
        <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="transparent"
            stroke="var(--gauge-track, #1e293b)"
            strokeWidth={strokeWidth}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="transparent"
            stroke={strokeColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            className="transition-all duration-500 ease-out motion-reduce:transition-none"
          />
        </g>

        {/* Marker ticks at 45 and 80 on the ring */}
        {tickAngles.map((t) => {
          const rad = (t.angle * Math.PI) / 180;
          const cx = size / 2;
          const cy = size / 2;
          const x1 = cx + (radius - 7) * Math.cos(rad);
          const y1 = cy + (radius - 7) * Math.sin(rad);
          const x2 = cx + (radius + 7) * Math.cos(rad);
          const y2 = cy + (radius + 7) * Math.sin(rad);
          return (
            <line
              key={t.val}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke={t.color}
              strokeWidth="2.5"
              strokeLinecap="round"
            />
          );
        })}
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span
          className="font-mono text-3xl font-extrabold leading-none text-[#172033] dark:text-white"
          data-testid="hero-readiness-score"
        >
          {formatScore(safeScore)}
        </span>
        <span className="mt-1 text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-300">
          / 100
        </span>
      </div>
    </div>
  );
}

function ScoreProgressionSparkline({ history = [] }) {
  if (!history.length) return null;
  const width = 320;
  const height = 84;
  const padX = 24;
  const padY = 16;

  const points = history.map((pt, idx) => {
    const x =
      history.length === 1
        ? width / 2
        : padX + (idx / (history.length - 1)) * (width - padX * 2);
    const y = padY + ((100 - Math.max(0, Math.min(100, pt.score))) / 100) * (height - padY * 2);
    return { ...pt, x, y };
  });

  const polylinePts = points.map((p) => `${p.x},${p.y}`).join(' ');

  return (
    <div className="space-y-3">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-24 w-full overflow-visible"
        role="img"
        aria-label="Readiness score progression across project versions"
      >
        {/* 80 threshold guide line */}
        <line
          x1={padX}
          x2={width - padX}
          y1={padY + (20 / 100) * (height - padY * 2)}
          y2={padY + (20 / 100) * (height - padY * 2)}
          stroke="#10b981"
          strokeOpacity="0.35"
          strokeDasharray="3 3"
        />
        {/* 45 threshold guide line */}
        <line
          x1={padX}
          x2={width - padX}
          y1={padY + (55 / 100) * (height - padY * 2)}
          y2={padY + (55 / 100) * (height - padY * 2)}
          stroke="#f43f5e"
          strokeOpacity="0.35"
          strokeDasharray="3 3"
        />

        {points.length > 1 && (
          <polyline
            fill="none"
            stroke="var(--primary, #60a5fa)"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={polylinePts}
          />
        )}

        {points.map((p) => {
          const fill =
            p.verdict === 'GREEN' ? '#34d399' : p.verdict === 'AMBER' ? '#fbbf24' : '#fb7185';
          return (
            <g key={p.version_number}>
              <circle cx={p.x} cy={p.y} r="4.5" fill={fill} stroke="var(--card, #0f172a)" strokeWidth="1.5" />
              <text
                x={p.x}
                y={p.y - 9}
                textAnchor="middle"
                fill="var(--foreground, #f8fafc)"
                fontSize="10"
                fontWeight="700"
              >
                {formatScore(p.score)}
              </text>
              <text
                x={p.x}
                y={height - 2}
                textAnchor="middle"
                fill="var(--muted, #94a3b8)"
                fontSize="9"
              >
                v{p.version_number}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="flex flex-wrap items-center gap-2 text-xs text-[#334155] dark:text-slate-300">
        {history.map((h, i) => (
          <span key={h.version_number} className="inline-flex items-center gap-1.5">
            <span className="rounded border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#172033] dark:border-transparent dark:bg-slate-800 dark:text-white">
              v{h.version_number}: {formatScore(h.score)} ({h.verdict})
            </span>
            {i < history.length - 1 && <ArrowRight className="h-3 w-3 text-slate-500" />}
          </span>
        ))}
      </div>
    </div>
  );
}

export function ReadinessPage() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [whatIfIds, setWhatIfIds] = useState([]);

  const loadReadiness = useCallback(async () => {
    setError('');
    try {
      const res = await api.getReadiness(id);
      setData(res);
    } catch (err) {
      setError(err.message || 'Could not load readiness report.');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadReadiness();
  }, [loadReadiness]);

  const baseReadiness = data?.readiness;
  const openItems = useMemo(
    () =>
      (data?.requirements || []).filter(
        (r) => !(r.status === 'confirmed' && r.semantic_verified !== 'contradicted')
      ),
    [data?.requirements]
  );

  const simulated = useMemo(() => {
    if (!data || whatIfIds.length === 0) return null;
    return computeLocalSimulatedReadiness(data.requirements, data.debt_items, whatIfIds);
  }, [data, whatIfIds]);

  const activeScore = simulated ? simulated.overall_score : Number(baseReadiness?.overall_score ?? 0);
  const activeVerdict = simulated ? simulated.verdict : baseReadiness?.verdict || 'RED';
  const activePillars = useMemo(() => {
    const raw = simulated?.pillars || baseReadiness?.pillars || [];
    return PILLAR_DISPLAY_META.map((meta) => {
      const found = raw.find((p) => p.key === meta.key);
      return {
        ...meta,
        value: found?.value ?? 0,
        weighted_score: found?.weighted_score ?? 0,
        confirmed_count: found?.confirmed_count ?? 0,
        unclear_count: found?.unclear_count ?? 0,
        missing_count: found?.missing_count ?? 0,
      };
    });
  }, [simulated?.pillars, baseReadiness?.pillars]);

  const toggleWhatIf = (reqId) => {
    setWhatIfIds((prev) =>
      prev.includes(reqId) ? prev.filter((x) => x !== reqId) : [...prev, reqId]
    );
  };

  const glassCardClass =
    'rounded-2xl border border-[#E2E8F0] bg-white shadow-sm dark:border-slate-700/80 dark:bg-navy-900/95 dark:backdrop-blur-md dark:shadow-xl';

  return (
    <AppLayout>
      {loading ? (
        <div className="space-y-4" aria-label="Loading Readiness Gate">
          <div className="h-12 w-72 animate-pulse rounded-xl bg-slate-200 dark:bg-navy-900/80" />
          <div className="h-44 animate-pulse rounded-2xl border border-[#E2E8F0] bg-white dark:border-slate-800 dark:bg-navy-900/80" />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {[1, 2, 3, 4, 5].map((n) => (
              <div key={n} className="h-28 animate-pulse rounded-xl border border-[#E2E8F0] bg-white dark:border-slate-800 dark:bg-navy-900/70" />
            ))}
          </div>
        </div>
      ) : error || !data ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-8 text-center dark:border-rose-500/40 dark:bg-rose-500/15">
          <p className="text-sm font-bold text-rose-800 dark:text-rose-200">{error || 'Project readiness not found.'}</p>
          <Link
            to="/dashboard"
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-white px-4 py-2 text-xs font-semibold text-[#172033] dark:border-transparent dark:bg-navy-900 dark:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Dashboard</span>
          </Link>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Top Breadcrumb */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <Link
                to={`/project/${data.project_id}/workspace`}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B] hover:text-[#172033] dark:text-slate-400 dark:hover:text-white"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back to Split Workspace</span>
              </Link>
              <h1 className="mt-1.5 flex items-center gap-2 text-2xl font-extrabold tracking-tight text-[#172033] dark:text-white">
                <Gauge className="h-6 w-6 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <span>Readiness Gate — {data.project_name}</span>
              </h1>
              <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400">
                Deterministic Safe-to-Start gate across five weighted pillars. Inspect blockers, test What-If fixes, and reach GREEN before exporting Sign-Off.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Link
                to={`/project/${data.project_id}/debt`}
                className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#172033] hover:border-slate-400 dark:border-slate-700 dark:bg-navy-900 dark:text-slate-200 dark:hover:border-slate-500"
              >
                Debt Tracker
              </Link>
              <Link
                to={`/project/${data.project_id}/questions`}
                className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#172033] hover:border-slate-400 dark:border-slate-700 dark:bg-navy-900 dark:text-slate-200 dark:hover:border-slate-500"
              >
                Questions
              </Link>
            </div>
          </div>

          {/* HERO: Ring Gauge + Verdict Chip + Threshold Bar with ticks at 45 & 80 */}
          <section className={`${glassCardClass} p-6`}>
            <div className="flex flex-col gap-6 md:flex-row md:items-center">
              <HeroReadinessGauge score={activeScore} verdict={activeVerdict} />

              <div className="min-w-0 flex-1 space-y-3">
                <div className="flex flex-wrap items-center gap-3">
                  <VerdictBadge verdict={activeVerdict} showFull={false} />
                  <span className="text-lg font-extrabold text-[#172033] dark:text-white">
                    {VERDICT_ACTION_TEXT[activeVerdict]}
                  </span>
                  {simulated && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-violet-200 bg-violet-50 px-2.5 py-0.5 text-xs font-bold text-violet-800 dark:border-violet-500/50 dark:bg-violet-500/20 dark:text-violet-200">
                      <FlaskConical className="h-3 w-3" aria-hidden="true" />
                      <span>Simulated Preview ({formatScore(baseReadiness.overall_score)} → {formatScore(activeScore)})</span>
                    </span>
                  )}
                </div>

                <p className="text-xs text-[#64748B] dark:text-slate-300">
                  Formula: <span className="font-mono font-semibold text-[#172033] dark:text-white">S = Σ(weight × completion)</span> computed deterministically by backend rules (never estimated by AI).
                </p>

                {/* Threshold bar with explicit marker ticks at 45 and 80 */}
                <div className="pt-2">
                  <div className="relative h-3.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                    <div className="absolute inset-y-0 left-0 w-[45%] border-r-2 border-rose-400/80 bg-rose-500/15" />
                    <div className="absolute inset-y-0 left-[45%] w-[35%] border-r-2 border-emerald-500/80 bg-amber-500/15 dark:border-emerald-400/80" />
                    <div className="absolute inset-y-0 left-[80%] w-[20%] bg-emerald-500/15" />
                    <div
                      className={`relative h-full rounded-full transition-all duration-500 ${
                        activeVerdict === 'GREEN'
                          ? 'bg-emerald-500 dark:bg-emerald-400'
                          : activeVerdict === 'AMBER'
                            ? 'bg-amber-500 dark:bg-amber-400'
                            : 'bg-rose-500'
                      }`}
                      style={{ width: `${Math.max(0, Math.min(100, activeScore))}%` }}
                    />
                  </div>
                  <div className="relative mt-1.5 h-5 font-mono text-[11px] font-semibold text-[#64748B] dark:text-slate-300">
                    <span className="absolute left-0">0 RED</span>
                    <span className="absolute left-[45%] -translate-x-1/2 text-rose-700 dark:text-rose-300">| 45</span>
                    <span className="absolute left-[80%] -translate-x-1/2 text-emerald-700 dark:text-emerald-300">| 80</span>
                    <span className="absolute right-0 text-emerald-700 dark:text-emerald-300">100 GREEN</span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* PILLARS (5 cards with progress bars & exact completion = points earned) */}
          <section aria-label="Readiness Pillars" className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
            {activePillars.map((p) => {
              const barColor =
                p.value === 1 ? 'bg-emerald-500 dark:bg-emerald-400' : p.value === 0 ? 'bg-rose-500' : 'bg-amber-500 dark:bg-amber-400';
              return (
                <div key={p.key} className={`${glassCardClass} p-4`}>
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="text-xs font-bold leading-snug text-[#172033] dark:text-white">{p.label}</h2>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#172033] dark:bg-slate-800 dark:text-slate-200">
                      {p.weight}
                    </span>
                  </div>

                  <p className="mt-2 font-mono text-sm font-extrabold text-[#172033] dark:text-white">
                    {p.value} = {formatScore(p.weighted_score)} / {p.weight}
                  </p>

                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                      style={{ width: `${p.value * 100}%` }}
                    />
                  </div>

                  <p className="mt-2 text-[11px] text-[#64748B] dark:text-slate-400">
                    {p.confirmed_count} confirmed · {p.unclear_count} unclear · {p.missing_count} missing
                  </p>
                </div>
              );
            })}
          </section>

          {/* PANELS: Critical Blockers + Why this Verdict + Sparkline + How to reach Green + What-If */}
          <div className="grid gap-5 lg:grid-cols-2">
            {/* Critical Blockers */}
            <section className={`${glassCardClass} p-5`}>
              <h2 className="flex items-center gap-2 text-sm font-bold text-[#172033] dark:text-white">
                <AlertOctagon className="h-4 w-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
                <span>Critical blockers</span>
              </h2>
              <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400">
                Items causing a RED verdict or preventing GREEN sign-off.
              </p>

              {(data.critical_blockers || []).length === 0 ? (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium text-emerald-800 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-200">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                    <span>
                      {(data.requirements_count ?? 0) === 0
                        ? 'No requirements analysed yet. Extract requirements in Brief Workspace first.'
                        : 'No critical blockers remain. All 3 critical gates are confirmed.'}
                    </span>
                  </div>
                  <Link
                    to={(data.requirements_count ?? 0) === 0 ? `/project/${data.project_id}/workspace` : `/project/${data.project_id}/export`}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500"
                  >
                    {(data.requirements_count ?? 0) === 0 ? 'Go to Brief Workspace' : 'Open Export & Sign-Off'}
                  </Link>
                </div>
              ) : (
                <div className="mt-4 space-y-2.5">
                  {data.critical_blockers.map((blk) => (
                    <div
                      key={`${blk.id}-${blk.type}`}
                      className="flex flex-col gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3 dark:border-slate-800 dark:bg-navy-950/90 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                              blk.severity === 'RED'
                                ? 'bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300'
                                : 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                            }`}
                          >
                            {blk.severity}
                          </span>
                          <span className="text-xs font-bold text-[#172033] dark:text-white">{blk.title}</span>
                        </div>
                        <p className="mt-1 text-xs text-[#64748B] dark:text-slate-300">{blk.reason}</p>
                      </div>
                      <Link
                        to={blk.link}
                        className="shrink-0 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-[#2563EB] hover:bg-blue-100 dark:border-blue-500/40 dark:bg-blue-500/15 dark:text-blue-200 dark:hover:bg-blue-500/25"
                      >
                        {blk.link_label}
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Why this verdict & Rule breakdown */}
            <section className={`${glassCardClass} p-5`}>
              <h2 className="flex items-center gap-2 text-sm font-bold text-[#172033] dark:text-white">
                <HelpCircle className="h-4 w-4 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
                <span>Why this verdict</span>
              </h2>
              <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400">
                Deterministic gate rules checked in strict order: RED → GREEN → AMBER.
              </p>

              <ul className="mt-4 space-y-2 text-xs text-[#172033] dark:text-slate-200">
                {(data.why_verdict || []).map((line, i) => (
                  <li
                    key={i}
                    className="flex items-start gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2.5 dark:border-slate-800 dark:bg-navy-950/90"
                  >
                    <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </section>

            {/* How to reach Green (minimum items + projected score for each) */}
            <section className={`${glassCardClass} p-5`}>
              <h2 className="flex items-center gap-2 text-sm font-bold text-[#172033] dark:text-white">
                <TrendingUp className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <span>How to reach Green</span>
              </h2>
              <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400">
                Minimum items to resolve, showing the exact projected readiness score for each step.
              </p>

              {(data.how_to_reach_green?.minimum_steps || []).length === 0 ? (
                <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-500/35 dark:bg-emerald-500/15 dark:text-emerald-200">
                  Target already met: project qualifies for GREEN scope sign-off.
                </div>
              ) : (
                <div className="mt-4 space-y-2.5">
                  {data.how_to_reach_green.minimum_steps.map((step, idx) => (
                    <div
                      key={step.requirement_id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs dark:border-slate-800 dark:bg-navy-950/90"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[#64748B] dark:text-slate-400">#{idx + 1}</span>
                          <span className="font-bold text-[#172033] dark:text-white">{step.title}</span>
                          {step.unlocks_critical && (
                            <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800 dark:bg-rose-500/20 dark:text-rose-300">
                              Unlocks {step.unlocks_critical}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[#64748B] dark:text-slate-400">{step.question}</p>
                      </div>
                      <div className="text-right font-mono">
                        <span className="block font-bold text-emerald-700 dark:text-emerald-300">
                          +{formatScore(step.points_gain)} pts
                        </span>
                        <span className="text-[11px] text-[#334155] dark:text-slate-300">
                          Projected: {formatScore(step.projected_score)} ({step.projected_verdict})
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Score Progression Sparkline across Versions */}
            <section className={`${glassCardClass} p-5`}>
              <h2 className="flex items-center gap-2 text-sm font-bold text-[#172033] dark:text-white">
                <Activity className="h-4 w-4 text-[#2563EB] dark:text-blue-400" aria-hidden="true" />
                <span>Score progression across versions</span>
              </h2>
              <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400">
                Version-by-version readiness history from initial client message through replies and resolutions.
              </p>

              <div className="mt-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 dark:border-slate-800 dark:bg-navy-950/90">
                <ScoreProgressionSparkline history={data.score_history || []} />
              </div>
            </section>
          </div>

          {/* What-if Simulator */}
          <section className={`${glassCardClass} p-5`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-bold text-[#172033] dark:text-white">
                  <FlaskConical className="h-4 w-4 text-violet-600 dark:text-violet-400" aria-hidden="true" />
                  <span>What-if simulator (preview without saving)</span>
                </h2>
                <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400">
                  Toggle unresolved items below to simulate resolving them and preview the updated readiness score live.
                </p>
              </div>
              {whatIfIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setWhatIfIds([])}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#172033] hover:border-slate-400 dark:border-slate-700 dark:bg-navy-950 dark:text-slate-200 dark:hover:border-slate-500"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reset simulation ({whatIfIds.length})</span>
                </button>
              )}
            </div>

            {openItems.length === 0 ? (
              <p className="mt-3 text-xs text-emerald-700 dark:text-emerald-300">
                All requirements are already confirmed — nothing left to simulate.
              </p>
            ) : (
              <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {openItems.map((req) => {
                  const checked = whatIfIds.includes(req.requirement_id);
                  return (
                    <label
                      key={req.requirement_id}
                      className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-xs transition ${
                        checked
                          ? 'border-violet-400 bg-violet-50 text-[#172033] dark:border-violet-500 dark:bg-violet-500/15 dark:text-white'
                          : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#334155] hover:border-slate-300 dark:border-slate-800 dark:bg-navy-950/80 dark:text-slate-300 dark:hover:border-slate-600'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleWhatIf(req.requirement_id)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-400 accent-violet-600 dark:border-slate-600 dark:accent-violet-500"
                      />
                      <div className="min-w-0">
                        <span className="block font-bold text-[#172033] dark:text-white">{req.title}</span>
                        <span className="text-[11px] text-[#64748B] dark:text-slate-400">
                          {req.category} · currently {req.status}
                        </span>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </AppLayout>
  );
}
