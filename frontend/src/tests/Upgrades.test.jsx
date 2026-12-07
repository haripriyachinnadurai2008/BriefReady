import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { TrustPipelineBanner, CaughtByBriefReadyPanel } from '../components/TrustPipelineBanner';
import { PathToGreenPanel } from '../components/PathToGreenPanel';
import { EvidencePage } from '../pages/EvidencePage';
import { ClientRespondPage } from '../pages/ClientRespondPage';

describe('Hackathon Upgrades UI', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/mode')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () => Promise.resolve({ mode: 'rule_based', notice: 'AI unavailable, rule-based results only' }),
        });
      }
      if (url.includes('/api/evidence')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              run_at: '2026-12-06T08:00:00Z',
              execution_mode: 'ai',
              model_name: 'openai/gpt-oss-120b',
              sample_size: 25,
              excluded_rule_based_fallback_count: 1,
              groq_configured: true,
              groups: {
                easy: {
                  sample_size: 8,
                  briefready_excluded_fallback_count: 0,
                  baseline_excluded_count: 0,
                  briefready_metrics: {
                    samples_evaluated: 8,
                    confirmed_total: 24,
                    traceable_confirmed_count: 24,
                    traceability_pct: 100.0,
                    confirmed_faithfulness_pct: 100.0,
                    unclear_missing_expected: 1,
                    unclear_missing_detected: 1,
                    unclear_missing_detection_pct: 100.0,
                    false_flags_total: 0,
                    false_flags_per_message: 0.0,
                  },
                  baseline_metrics: {
                    ran: true,
                    samples_evaluated: 8,
                    total_claims: 28,
                    traceable_claims_count: 25,
                    traceability_pct: 89.3,
                    faithfulness_pct: 89.3,
                    unsupported_claims: 3,
                    unsupported_pct: 10.7,
                  },
                },
                hard: {
                  sample_size: 17,
                  briefready_excluded_fallback_count: 1,
                  baseline_excluded_count: 0,
                  briefready_metrics: {
                    samples_evaluated: 16,
                    confirmed_total: 32,
                    traceable_confirmed_count: 32,
                    traceability_pct: 100.0,
                    confirmed_faithfulness_pct: 96.9,
                    unclear_missing_expected: 40,
                    unclear_missing_detected: 38,
                    unclear_missing_detection_pct: 95.0,
                    false_flags_total: 1,
                    false_flags_per_message: 0.06,
                  },
                  baseline_metrics: {
                    ran: true,
                    samples_evaluated: 17,
                    total_claims: 42,
                    traceable_claims_count: 31,
                    traceability_pct: 73.8,
                    faithfulness_pct: 64.3,
                    unsupported_claims: 15,
                    unsupported_pct: 35.7,
                  },
                },
              },
              targets: { traceability_pct_target: 100.0 },
              limits_note: 'Small hand-labelled set; results depend on model.',
              post_fix_results: {
                set_label: 'post-fix set (written after reviewing earlier errors)',
                run_at: '2026-12-06T12:00:00Z',
                execution_mode: 'ai',
                model_name: 'qwen/qwen3.8-27b',
                sample_size: 10,
                excluded_rule_based_fallback_count: 0,
                limits_note: 'post-fix set: Small hand-labelled set (n=10).',
                groups: {
                  hard: {
                    sample_size: 10,
                    briefready_excluded_fallback_count: 0,
                    baseline_excluded_count: 0,
                    briefready_metrics: {
                      samples_evaluated: 10,
                      confirmed_total: 20,
                      traceable_confirmed_count: 20,
                      traceability_pct: 100.0,
                      confirmed_faithfulness_pct: 100.0,
                      unclear_missing_expected: 30,
                      unclear_missing_detected: 30,
                      unclear_missing_detection_pct: 100.0,
                      false_flags_total: 0,
                      false_flags_per_message: 0.0,
                    },
                    baseline_metrics: {
                      ran: true,
                      samples_evaluated: 10,
                      total_claims: 25,
                      traceable_claims_count: 22,
                      traceability_pct: 88.0,
                      faithfulness_pct: 84.0,
                      unsupported_claims: 4,
                      unsupported_pct: 16.0,
                    },
                  },
                },
                samples: [],
              },
              samples: [],
            }),
        });
      }
      if (url.includes('/api/respond/tok123')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              project_name: 'Public Test Project',
              expires_at: '2026-12-13T00:00:00Z',
              already_submitted: false,
              unanswered_questions: [
                { id: 'Q-001', question: 'What is your budget?', priority: 'blocking', category: 'Budget' },
              ],
            }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: () => Promise.resolve({}),
      });
    });
  });

  it('renders TrustPipelineBanner and CaughtByBriefReadyPanel with real stats', () => {
    const stats = {
      claims_proposed_by_ai: 5,
      passed_quote_check: 4,
      supported_by_meaning_check: 3,
      sent_to_review: 1,
      demoted_to_suggestion: 1,
      rejected_claims: [
        {
          title: 'Online Payment',
          statement: 'Enable Stripe',
          category: 'Technical Requirements',
          reason: 'Client said they do NOT need this',
          stage_failed: 'meaning_check',
          evidence_quote: "don't need online payment",
        },
        {
          title: 'Budget Range',
          statement: 'Client changed budget from Rs 80,000 to Rs 45,000.',
          category: 'Budget',
          reason: 'Client changed budget from Rs 80,000 to Rs 45,000. Confirm which is final.',
          stage_failed: 'meaning_check',
          evidence_quote: 'budget is Rs 45,000 max',
          previous_value: 'Rs 80,000',
          previous_quote: 'Budget Rs 80,000',
        },
      ],
    };
    render(
      <div>
        <TrustPipelineBanner stats={stats} />
        <CaughtByBriefReadyPanel rejectedClaims={stats.rejected_claims} />
      </div>
    );

    expect(screen.getByText(/AI proposed 5 claims/i)).toBeInTheDocument();
    expect(screen.getByText(/Quote check \(4 found\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Meaning check \(3 supported\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Human review \(1 flagged\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Client said they do NOT need this/i)).toBeInTheDocument();
    expect(screen.getByText(/Previous value: Rs 80,000/i)).toBeInTheDocument();
  });

  it('renders PathToGreenPanel with points gain and 3 critical items', () => {
    render(
      <PathToGreenPanel
        pathToGreen={{
          current_score: 40,
          current_verdict: 'RED',
          target_score: 80,
          points_needed_for_80: 40,
          critical_checklist: [
            { key: 'core_deliverable', label: 'Core Deliverable', confirmed: true, status: 'confirmed' },
            { key: 'target_deadline', label: 'Deadline', confirmed: false, status: 'unclear' },
            { key: 'budget', label: 'Budget', confirmed: false, status: 'missing' },
          ],
          steps: [
            {
              requirement_id: 'REQ-009',
              category: 'Budget',
              title: 'Project Budget',
              question: 'What is your budget?',
              current_status: 'missing',
              priority: 'blocking',
              points_gain: 10,
              unlocks_critical: 'Budget',
              blocks: ['Quote'],
            },
          ],
        }}
      />
    );

    expect(screen.getByText(/\+10 points/i)).toBeInTheDocument();
    expect(screen.getByText(/Unlocks Critical: Budget/i)).toBeInTheDocument();
    expect(screen.getByText(/Core Deliverable/i)).toBeInTheDocument();
  });

  it('renders EvidencePage metrics and ClientRespondPage questions cleanly', async () => {
    render(
      <MemoryRouter initialEntries={['/evidence']}>
        <Routes>
          <Route path="/evidence" element={<EvidencePage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Easy Set \(Clear, Explicit Requests\)/i)).toBeInTheDocument();
    });
    expect(
      screen.getByRole('heading', { name: /Hard Set \(Negations/i })
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Known limitations/i })).toBeInTheDocument();
    expect(screen.getByText(/Amount parser unit suffix bug/i)).toBeInTheDocument();
    expect(screen.getByText(/bug fix, not tuning on those cases/i)).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: /post-fix set \(written after reviewing earlier errors\)/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/15 \/ 42/i)).toBeInTheDocument();

    render(
      <MemoryRouter initialEntries={['/respond/tok123']}>
        <Routes>
          <Route path="/respond/:token" element={<ClientRespondPage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Public Test Project')).toBeInTheDocument();
    });
    expect(screen.getByText('What is your budget?')).toBeInTheDocument();
  });
});
