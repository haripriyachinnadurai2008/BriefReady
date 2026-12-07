import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { InteractiveDemo } from '../components/InteractiveDemo';

const BASE_MSG =
  'Hi, we need a modern e-commerce website for our clothing brand with online payment options and order tracking. Make it attractive and complete it quickly within a reasonable budget.';

const MOCK_BASE_RESPONSE = {
  mode: 'sample_data',
  mode_notice: 'Sample data preset — AI unavailable, evaluated by deterministic rules & Trust Layer',
  cleaned_messages: [{ message_id: 'MSG-001', cleaned_text: BASE_MSG }],
  requirements: [
    {
      requirement_id: 'REQ-001',
      category: 'Deliverables',
      title: 'Core Deliverable Type',
      statement: 'Build a e-commerce website as the core deliverable.',
      status: 'confirmed',
      provenance: 'client_said',
      source_message_id: 'MSG-001',
      evidence_quote: 'e-commerce website',
      char_span: [21, 39],
      substring_verified: true,
      semantic_verified: 'supported',
      priority: 'blocking',
      blocks: ['Quote'],
    },
  ],
  ai_suggestions: [
    {
      id: 'SUG-001',
      title: 'Customer Wishlist',
      statement: 'Allow shoppers to save items to a wishlist.',
      provenance: 'to_be_confirmed',
    },
  ],
  unverified_assumptions: [],
  debt_items: [],
  questions: [
    {
      id: 'Q-001',
      question: 'What is your target launch date?',
      priority: 'blocking',
      status: 'open',
    },
  ],
  readiness: {
    overall_score: 40,
    verdict: 'RED',
    verdict_headline: 'Do not quote or build; send Blocking questions',
    pillars: [{ key: 'scope', label: 'Scope & Deliverables', weight: 30, value: 0.5, weighted_score: 15 }],
    reasons: ['Overall readiness score 40.0/100 is below 45.'],
    next_actions: ['Send Blocking clarification questions.'],
  },
  pipeline_stats: {
    claims_proposed_by_ai: 4,
    passed_quote_check: 3,
    supported_by_meaning_check: 2,
    sent_to_review: 1,
    demoted_to_suggestion: 1,
    rejected_claims: [
      {
        title: 'Customer Login',
        statement: 'Add user accounts',
        category: 'Scope and Features',
        reason: 'Quote not found in client message',
        stage_failed: 'quote_check',
        evidence_quote: '',
      },
    ],
  },
  path_to_green: {
    current_score: 40,
    current_verdict: 'RED',
    target_score: 80,
    points_needed_for_80: 40,
    critical_checklist: [
      { key: 'core_deliverable', label: 'Core Deliverable', confirmed: true, status: 'confirmed' },
      { key: 'target_deadline', label: 'Deadline', confirmed: false, status: 'unclear' },
      { key: 'budget', label: 'Budget', confirmed: false, status: 'unclear' },
    ],
    steps: [
      {
        requirement_id: 'REQ-002',
        category: 'Deadline',
        title: 'Launch Deadline',
        question: 'What is your target launch date?',
        current_status: 'unclear',
        priority: 'blocking',
        points_gain: 12.5,
        unlocks_critical: 'Deadline',
        blocks: ['Schedule'],
      },
    ],
  },
  sources: { 'MSG-001': BASE_MSG },
};

const MOCK_REPLY_1_RESPONSE = {
  ...MOCK_BASE_RESPONSE,
  previous_readiness: MOCK_BASE_RESPONSE.readiness,
  readiness: {
    overall_score: 77.5,
    verdict: 'AMBER',
    verdict_headline: 'Clarify before locking scope',
    pillars: [{ key: 'scope', label: 'Scope & Deliverables', weight: 30, value: 0.5, weighted_score: 15 }],
    reasons: ['Score 77.5/100 is between 45 and 80.'],
    next_actions: ['Send targeted clarification questions.'],
  },
  diff_items: [
    {
      diff_id: 'DIFF-001',
      title: 'Launch Deadline',
      before_status: 'unclear',
      before_statement: 'Timeline stated vaguely',
      after_status: 'confirmed',
      after_statement: 'Confirmed target timeline: Launch by 15 January.',
    },
  ],
};

describe('InteractiveDemo', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/demo/presets')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              presets: [
                {
                  id: 'clothing-ecommerce',
                  label: 'Clothing Brand E-Commerce (Default)',
                  category: 'Website',
                  message: BASE_MSG,
                  simulated_replies: [
                    {
                      id: 'reply-1',
                      label: 'Simulate Reply 1 (Timeline, Budget, Content, Razorpay)',
                      text: 'Launch by 15 January, budget Rs 60,000, about 80 products, we will send photos and descriptions, use Razorpay.',
                    },
                  ],
                },
              ],
            }),
        });
      }
      if (url.includes('/api/demo/analyze')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () => Promise.resolve(MOCK_BASE_RESPONSE),
        });
      }
      if (url.includes('/api/demo/simulate-reply')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () => Promise.resolve(MOCK_REPLY_1_RESPONSE),
        });
      }
      return Promise.reject(new Error('Unexpected URL ' + url));
    });
  });

  it('displays initial 40/100 RED score, pipeline view, plain verification labels, Path to Green, and simulates reply diff', async () => {
    const user = userEvent.setup();
    render(<InteractiveDemo />);

    await waitFor(() => {
      expect(screen.getByTestId('readiness-score')).toHaveTextContent('40/100');
    });

    expect(screen.getByTestId('trust-pipeline-banner')).toBeInTheDocument();
    expect(screen.getByText(/AI proposed 4 claims/i)).toBeInTheDocument();
    expect(screen.getByText(/Quote found ✓/i)).toBeInTheDocument();
    expect(screen.getByText(/Meaning: Supported/i)).toBeInTheDocument();

    // Switch to Caught by BriefReady tab
    await user.click(screen.getByRole('button', { name: /Caught by BriefReady/i }));
    expect(screen.getByText(/Customer Login/i)).toBeInTheDocument();

    // Switch to Path to Green tab
    await user.click(screen.getByRole('button', { name: /Path to Green/i }));
    expect(screen.getByText(/\+12\.5 points/i)).toBeInTheDocument();
    expect(screen.getByText(/Unlocks Critical: Deadline/i)).toBeInTheDocument();

    // Back to Requirements tab and click Highlight
    await user.click(screen.getByRole('button', { name: /Requirements/i }));
    await user.click(screen.getByRole('button', { name: /Highlight/i }));
    expect(screen.getByText(/Span \[21:39\]/i)).toBeInTheDocument();

    // Simulate Reply 1
    await user.click(screen.getByRole('button', { name: /Simulate Reply 1/i }));
    await waitFor(() => {
      expect(screen.getByTestId('readiness-score')).toHaveTextContent('77.5/100');
    });
    expect(screen.getByText(/Before \/ After Diff/i)).toBeInTheDocument();
  });
});
