import { formatScore } from '../utils/formatters';

export function ScoreGauge({ score = 0, verdict = 'RED', size = 84 }) {
  const safeScore = Math.max(0, Math.min(100, Number(score ?? 0)));
  const strokeWidth = 7;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (safeScore / 100) * circumference;

  const strokeColor =
    verdict === 'GREEN'
      ? '#34d399'
      : verdict === 'AMBER'
        ? '#fbbf24'
        : '#fb7185';

  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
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
          className="transition-all duration-700 ease-out motion-reduce:transition-none"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-mono text-lg font-extrabold text-[#172033] dark:text-white leading-none">
          {formatScore(safeScore)}
        </span>
        <span className="mt-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
          / 100
        </span>
      </div>
    </div>
  );
}
