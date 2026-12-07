import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LandingPage } from '../pages/LandingPage';

describe('LandingPage', () => {
  beforeEach(() => {
    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/mode')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              mode: 'rule_based',
              notice: 'AI unavailable, rule-based results only',
              groq_configured: false,
            }),
        });
      }
      if (url.includes('/api/demo/presets')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () => Promise.resolve({ presets: [] }),
        });
      }
      if (url.includes('/api/demo/analyze')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              mode: 'sample_data',
              mode_notice: 'Sample data preset',
              cleaned_messages: [{ message_id: 'MSG-001', cleaned_text: 'Sample' }],
              requirements: [],
              ai_suggestions: [],
              unverified_assumptions: [],
              debt_items: [],
              questions: [],
              readiness: {
                overall_score: 40,
                verdict: 'RED',
                verdict_headline: 'Do not quote or build; send Blocking questions',
                pillars: [],
                reasons: [],
                next_actions: [],
              },
              sources: { 'MSG-001': 'Sample' },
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

  it('renders all required landing sections without fake sign-in', () => {
    render(
      <MemoryRouter>
        <LandingPage />
      </MemoryRouter>
    );

    expect(
      screen.getByRole('heading', { name: /Stop Guessing What Your Client Actually Wants\./i })
    ).toBeInTheDocument();
    expect(screen.getByText(/Illustrative example/i)).toBeInTheDocument();
    expect(screen.getByText(/Project Readiness: 40\/100 RED/i)).toBeInTheDocument();
    expect(screen.getByText(/Most project failures start before development\./i)).toBeInTheDocument();
    expect(screen.getByText(/AI can misunderstand\. Your project brief shouldn't\./i)).toBeInTheDocument();
    expect(screen.getByText(/Keep assumptions separate from client promises\./i)).toBeInTheDocument();
    expect(screen.getByText(/Know whether the project is actually ready to begin\./i)).toBeInTheDocument();
    expect(screen.getByText(/Built by Team Tech Titans for CodeAstra/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Team Tech Titans/i })).toBeInTheDocument();
    expect(screen.getByText(/BriefReady - CodeAstra Round 1 \| Problem Statement: Project Brief Review/i)).toBeInTheDocument();
    expect(screen.getByText('Akash K')).toBeInTheDocument();
    expect(screen.getByText('Hari Priya C')).toBeInTheDocument();
    expect(screen.getByText('Jeevitha N')).toBeInTheDocument();
    expect(screen.getByText('Sheerinbanu N')).toBeInTheDocument();
    expect(screen.getByText(/^Team Lead$/i)).toBeInTheDocument();
    expect(screen.getByText(/^Built by Team Tech Titans$/i)).toBeInTheDocument();
    expect(screen.queryByText(/Sign In/i)).not.toBeInTheDocument();
  });
});
