import React, { useEffect, useRef, useState } from 'react';
import { Compass, X } from 'lucide-react';
import { useOnboarding } from '../../context/OnboardingContext';

export const DEFAULT_TOUR_STOPS = [
  {
    id: 'new-brief',
    selector: '[data-tour="sidebar-new-brief"]',
    title: '1. Import & Clean Client Messages',
    what: 'Start on New Brief to paste raw text or import WhatsApp, email (.eml), or Slack conversations.',
    why: 'Multi-speaker threads let you assign who the Client is so team messages never impersonate client scope.',
  },
  {
    id: 'workspace',
    selector: '[data-tour="sidebar-workspace"]',
    title: '2. Brief Workspace & Evidence',
    what: 'Review extracted requirements side-by-side with exact highlighted client quotes.',
    why: 'Click any claim to verify its provenance and fix unclear or missing items early.',
  },
  {
    id: 'firewall',
    selector: '[data-tour="sidebar-firewall"]',
    title: '3. Assumption Firewall',
    what: 'Inspect AI assumptions and builder-proposed ideas separated from confirmed client facts.',
    why: 'Nothing becomes confirmed scope without explicit human approval or a client answer.',
  },
  {
    id: 'questions',
    selector: '[data-tour="sidebar-questions"]',
    title: '4. Clarification Questions & Replies',
    what: 'Send prioritized WhatsApp or email questions for open blockers, then verify replies in Reply Merge.',
    why: 'Resolving questions updates Readiness deterministically without overwriting confirmed scope silently.',
  },
  {
    id: 'readiness',
    selector: '[data-tour="sidebar-readiness"]',
    title: '5. Safe-to-Start Readiness Gate',
    what: 'Check your /100 score across the 5 weighted pillars and inspect exact RED / AMBER / GREEN rules.',
    why: 'Prevents quoting or coding while critical dates, deliverables, or budgets are unconfirmed.',
  },
  {
    id: 'export',
    selector: '[data-tour="sidebar-export"]',
    title: '6. Final Brief & Sign-Off Pack',
    what: 'Approve acceptance criteria and export a clean PDF, Markdown, or Client Sign-Off Pack at GREEN.',
    why: 'Gives both client and builder a quote-backed scope record before work starts.',
  },
];

function isElementRenderable(el) {
  if (!el || typeof window === 'undefined') return false;
  let cur = el;
  while (cur && cur.nodeType === 1) {
    try {
      const style = window.getComputedStyle(cur);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
    } catch {
      return true;
    }
    cur = cur.parentElement;
  }
  return true;
}

export function findTourTarget(selector) {
  if (!selector || typeof document === 'undefined') return null;
  const matches = document.querySelectorAll(selector);
  for (const el of matches) {
    if (isElementRenderable(el)) return el;
  }
  return null;
}

export default function GuidedTour({ stops = DEFAULT_TOUR_STOPS }) {
  const { tourActive, tourStep, setTourStep, stopTour } = useOnboarding();
  const [availableStops, setAvailableStops] = useState([]);
  const [targetRect, setTargetRect] = useState(null);
  const cardRef = useRef(null);
  const previousFocusRef = useRef(null);

  // Resolve DOM targets after commit so page-refresh persistence never misreads
  // an uncommitted DOM as missing.
  useEffect(() => {
    if (!tourActive) {
      setAvailableStops((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const resolved = stops
      .map((stop, originalIndex) => ({
        ...stop,
        originalIndex,
        element: findTourTarget(stop.selector),
      }))
      .filter((s) => Boolean(s.element));

    if (resolved.length === 0) {
      stopTour(false);
      return;
    }

    setAvailableStops(resolved);
    const chosen = resolved.find((s) => s.originalIndex >= tourStep) || resolved[0];
    if (chosen && chosen.originalIndex !== tourStep) {
      setTourStep(chosen.originalIndex);
    }
  }, [tourActive, stops, tourStep, setTourStep, stopTour]);

  const activeEntry =
    tourActive && availableStops.length > 0
      ? availableStops.find((s) => s.originalIndex >= tourStep) || availableStops[0]
      : null;

  // Measure target rect + scroll smoothly respecting prefers-reduced-motion
  useEffect(() => {
    if (!tourActive || !activeEntry?.element) {
      setTargetRect(null);
      return undefined;
    }

    const el = activeEntry.element;
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    try {
      el.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
        behavior: prefersReduced ? 'auto' : 'smooth',
      });
    } catch {
      // JSDOM may not implement scrollIntoView with options
    }

    const updateRect = () => {
      try {
        const rect = el.getBoundingClientRect();
        setTargetRect({
          top: rect.top,
          left: rect.left,
          width: rect.width,
          height: rect.height,
        });
      } catch {
        setTargetRect(null);
      }
    };

    updateRect();
    window.addEventListener('resize', updateRect);
    window.addEventListener('scroll', updateRect, true);
    return () => {
      window.removeEventListener('resize', updateRect);
      window.removeEventListener('scroll', updateRect, true);
    };
  }, [tourActive, activeEntry]);

  // Focus management + Escape handler
  useEffect(() => {
    if (!tourActive || !activeEntry) return undefined;
    if (!previousFocusRef.current) {
      previousFocusRef.current = document.activeElement;
    }
    cardRef.current?.focus();

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        stopTour(false);
        previousFocusRef.current?.focus?.();
        previousFocusRef.current = null;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [tourActive, activeEntry, stopTour]);

  if (!tourActive || !activeEntry) return null;

  const activePos = availableStops.findIndex((s) => s.originalIndex === activeEntry.originalIndex);
  const totalVisible = stops.length;
  const displayStepNumber = activeEntry.originalIndex + 1;
  const hasPrev = activePos > 0;
  const hasNext = activePos < availableStops.length - 1;

  const handleClose = (completed) => {
    stopTour(completed);
    previousFocusRef.current?.focus?.();
    previousFocusRef.current = null;
  };

  // Position floating card safely on desktop & mobile (375px+)
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const hasMeasuredRect = targetRect && (targetRect.width > 0 || targetRect.height > 0);
  const isMobileViewport = vw < 768;

  let cardStyle = {};
  if (!isMobileViewport && hasMeasuredRect) {
    const preferredLeft = Math.min(Math.max(16, targetRect.left + targetRect.width + 16), vw - 360);
    const fitsRight = targetRect.left + targetRect.width + 360 < vw;
    const leftPos = fitsRight
      ? preferredLeft
      : Math.min(Math.max(16, targetRect.left), vw - 360);
    const topPos = fitsRight
      ? Math.min(Math.max(16, targetRect.top), vh - 260)
      : Math.min(Math.max(16, targetRect.top + targetRect.height + 12), vh - 260);
    cardStyle = { top: `${topPos}px`, left: `${leftPos}px` };
  }

  return (
    <div
      className="fixed inset-0 z-50"
      role="dialog"
      aria-modal="true"
      aria-labelledby="guided-tour-title"
      data-testid="guided-tour-overlay"
    >
      <div
        className="fixed inset-0 bg-slate-950/60 backdrop-blur-[1px]"
        onClick={() => handleClose(false)}
        aria-hidden="true"
      />

      {hasMeasuredRect && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed rounded-xl border-2 border-blue-400 shadow-[0_0_0_9999px_rgba(2,6,23,0.45)] transition-all"
          style={{
            top: `${Math.max(0, targetRect.top - 4)}px`,
            left: `${Math.max(0, targetRect.left - 4)}px`,
            width: `${targetRect.width + 8}px`,
            height: `${targetRect.height + 8}px`,
          }}
        />
      )}

      <div
        ref={cardRef}
        tabIndex={-1}
        style={cardStyle}
        className={`fixed z-10 w-[calc(100vw-2rem)] max-w-sm rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xl focus:outline-none dark:border-slate-700 dark:bg-slate-900 ${
          !isMobileViewport && hasMeasuredRect ? '' : 'bottom-4 left-4 right-4 mx-auto sm:bottom-6 sm:left-auto sm:right-6'
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-50 text-[#2563EB] dark:bg-blue-500/20 dark:text-blue-300">
              <Compass className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="text-xs font-bold uppercase tracking-wider text-[#2563EB] dark:text-blue-300">
              {displayStepNumber} of {totalVisible}
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleClose(false)}
            aria-label="Skip guided tour"
            className="rounded-lg p-1 text-[#64748B] hover:bg-slate-100 hover:text-[#172033] focus:outline-none focus:ring-2 focus:ring-blue-500 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <h2
          id="guided-tour-title"
          className="mt-3 text-base font-bold text-[#172033] dark:text-white"
        >
          {activeEntry.title}
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-[#334155] dark:text-slate-200">
          {activeEntry.what}
        </p>
        <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-[#64748B] dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
          <strong className="text-[#172033] dark:text-slate-200">Why it matters: </strong>
          {activeEntry.why}
        </p>

        <div className="mt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => handleClose(false)}
            className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#64748B] hover:text-[#172033] focus:outline-none focus:ring-2 focus:ring-blue-500 dark:text-slate-400 dark:hover:text-white"
          >
            Skip
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!hasPrev}
              onClick={() => {
                if (hasPrev) setTourStep(availableStops[activePos - 1].originalIndex);
              }}
              className="rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#172033] hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Back
            </button>
            {hasNext ? (
              <button
                type="button"
                onClick={() => setTourStep(availableStops[activePos + 1].originalIndex)}
                className="rounded-lg bg-[#2563EB] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                Next
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleClose(true)}
                className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              >
                Finish tour
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
