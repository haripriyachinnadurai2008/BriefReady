import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, History, Loader2 } from 'lucide-react';
import { api } from '../../services/api';
import { formatDateTime, formatScore } from '../../utils/formatters';
import { VerdictBadge } from '../StatusBadge';

export function VersionsTab({ projectId }) {
  const [versions, setVersions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [leftNum, setLeftNum] = useState('');
  const [rightNum, setRightNum] = useState('');

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    api
      .getVersions(projectId)
      .then((res) => {
        if (!mounted) return;
        const list = Array.isArray(res) ? res : [];
        setVersions(list);
        if (list.length >= 2) {
          setRightNum(String(list[0].version_number));
          setLeftNum(String(list[1].version_number));
        } else if (list.length === 1) {
          setRightNum(String(list[0].version_number));
          setLeftNum(String(list[0].version_number));
        }
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [projectId]);

  const leftV = versions.find((v) => String(v.version_number) === leftNum);
  const rightV = versions.find((v) => String(v.version_number) === rightNum);

  const reqDiffs = [];
  if (leftV && rightV) {
    const leftMap = Object.fromEntries(
      (leftV.snapshot?.requirements || []).map((r) => [r.requirement_id, r])
    );
    const rightReqs = rightV.snapshot?.requirements || [];
    for (const r of rightReqs) {
      const prev = leftMap[r.requirement_id];
      if (!prev) {
        reqDiffs.push({
          id: r.requirement_id,
          title: r.title,
          change: `Added (${r.status})`,
        });
      } else if (prev.status !== r.status || prev.statement !== r.statement) {
        reqDiffs.push({
          id: r.requirement_id,
          title: r.title,
          change: `${prev.status.toUpperCase()} → ${r.status.toUpperCase()}`,
          before: prev.statement,
          after: r.statement,
        });
      }
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-sm text-slate-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Loading version history...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Compare Versions Panel */}
      {versions.length >= 1 && (
        <div className="rounded-xl border border-slate-800 bg-navy-900/85 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
            <h3 className="flex items-center gap-2 text-sm font-bold text-white">
              <History className="h-4 w-4 text-blue-400" />
              <span>Compare Versions</span>
            </h3>
            <div className="flex w-full flex-col gap-2 text-xs sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
              <select
                value={leftNum}
                onChange={(e) => setLeftNum(e.target.value)}
                aria-label="Base version"
                className="w-full max-w-full rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1.5 text-white sm:w-auto"
              >
                {versions.map((v) => (
                  <option key={v.id} value={v.version_number}>
                    v{v.version_number} — {v.change_summary.slice(0, 32)}
                  </option>
                ))}
              </select>
              <ArrowRight className="hidden h-4 w-4 text-slate-500 sm:block" />
              <select
                value={rightNum}
                onChange={(e) => setRightNum(e.target.value)}
                aria-label="Target version"
                className="w-full max-w-full rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1.5 text-white sm:w-auto"
              >
                {versions.map((v) => (
                  <option key={v.id} value={v.version_number}>
                    v{v.version_number} — {v.change_summary.slice(0, 32)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {leftV && rightV && (
            <div className="mt-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center gap-4 rounded-lg border border-slate-800 bg-navy-950 p-3">
                <div>
                  <span className="text-slate-400">v{leftV.version_number} Score: </span>
                  <strong className="font-mono text-white">
                    {formatScore(leftV.snapshot?.readiness_score)} ({leftV.snapshot?.readiness_verdict})
                  </strong>
                </div>
                <ArrowRight className="h-3.5 w-3.5 text-blue-400" />
                <div>
                  <span className="text-slate-400">v{rightV.version_number} Score: </span>
                  <strong className="font-mono text-emerald-300">
                    {formatScore(rightV.snapshot?.readiness_score)} ({rightV.snapshot?.readiness_verdict})
                  </strong>
                </div>
              </div>

              {reqDiffs.length === 0 ? (
                <p className="text-slate-400">
                  No requirement differences between v{leftV.version_number} and v{rightV.version_number}.
                </p>
              ) : (
                <div className="space-y-2">
                  {reqDiffs.map((d) => (
                    <div key={d.id} className="rounded-lg border border-slate-800 bg-navy-950/80 p-3">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-white">
                          {d.id}: {d.title}
                        </span>
                        <span className="font-mono text-blue-300">{d.change}</span>
                      </div>
                      {d.before && <p className="mt-1 text-slate-400 line-through">{d.before}</p>}
                      {d.after && <p className="mt-0.5 text-emerald-200">{d.after}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Immutable Version Timeline */}
      <div className="space-y-3">
        <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
          Immutable Version History ({versions.length})
        </h4>
        {versions.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-700 bg-navy-900/70 p-6 text-center text-xs text-slate-400">
            <p className="font-semibold text-slate-200">No immutable snapshots yet</p>
            <p className="mt-1">Versions are created automatically when you analyse a brief or merge a client reply.</p>
            <Link
              to={`/project/${projectId}/reply`}
              className="mt-3 inline-flex rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-500"
            >
              Open Reply Merge
            </Link>
          </div>
        ) : (
          versions.map((v) => (
          <div key={v.id} className="rounded-xl border border-slate-800 bg-navy-900/80 p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="rounded bg-blue-500/20 px-2 py-0.5 font-mono font-bold text-blue-300">
                  v{v.version_number}
                </span>
                <span className="font-bold text-white">{v.change_summary}</span>
              </div>
              <VerdictBadge verdict={v.snapshot?.readiness_verdict || 'RED'} showFull={false} />
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-slate-400">
              <span>Reason: {v.change_reason}</span>
              <span>
                Score: <strong className="text-slate-200">{formatScore(v.snapshot?.readiness_score)}/100</strong> •{' '}
                {formatDateTime(v.created_at)}
              </span>
            </div>
          </div>
        ))
        )}
      </div>
    </div>
  );
}
