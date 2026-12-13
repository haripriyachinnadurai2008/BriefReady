import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u1', name: 'Test', email: 'test@example.com', role: 'Freelancer' },
    isAuthenticated: true,
    loading: false,
    hasProvider: true,
    logout: vi.fn(),
  }),
}));

vi.mock('../context/SettingsContext', () => ({
  useSettings: () => ({ settings: { theme: 'dark' }, updateSettings: vi.fn() }),
}));

vi.mock('../context/ProjectContext', () => ({
  useProject: () => ({
    projects: [],
    currentProject: null,
    currentProjectId: 'p-pack',
    setActiveProjectId: vi.fn(),
  }),
}));

vi.mock('../hooks/useModeStatus', () => ({
  useModeStatus: () => ({ mode: 'rule_based', notice: 'Offline rules', providers: [] }),
}));

vi.mock('../services/api', () => ({
  api: {
    getProject: vi.fn(),
    getVersions: vi.fn(),
    previewCustomExport: vi.fn(),
    getCriteria: vi.fn(),
    generateCriteria: vi.fn(),
    createCriterion: vi.fn(),
    patchCriterion: vi.fn(),
    generateSignoffPack: vi.fn(),
    downloadSignoffPack: vi.fn(),
  },
}));

import { api } from '../services/api';
import { ExportPage } from '../pages/ExportPage';

describe('Improvement 2: GREEN-Gated Client Sign-Off Pack & Acceptance Criteria', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getVersions.mockResolvedValue([{ version_number: 3, change_summary: 'Reply 2 merged' }]);
    api.previewCustomExport.mockResolvedValue({ document: { header: {} }, markdown: '# Brief' });
  });

  it('blocks Sign-Off Pack when verdict is RED or AMBER with exact reasons', async () => {
    const user = userEvent.setup();
    api.getProject.mockResolvedValue({
      id: 'p-pack',
      name: 'Amber Project',
      readiness_score: 77.5,
      readiness_verdict: 'AMBER',
      requirements: [],
      acceptance_criteria: [],
      signoff_packs: [],
      pack_outdated: false,
    });
    api.getCriteria.mockResolvedValue({
      eligible_for_pack: false,
      block_reasons: ['Safe-to-Start verdict is AMBER (77.5/100); GREEN is required.'],
      acceptance_criteria: [],
      signoff_packs: [],
    });

    render(
      <MemoryRouter initialEntries={['/project/p-pack/export']}>
        <Routes>
          <Route path="/project/:id/export" element={<ExportPage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByRole('tab', { name: /Client Sign-Off Pack/i })).toBeInTheDocument());
    await user.click(screen.getByRole('tab', { name: /Client Sign-Off Pack/i }));

    expect(screen.getByTestId('signoff-pack-blocked-banner')).toHaveTextContent(
      /Current Verdict: AMBER/i
    );
    expect(screen.getByTestId('signoff-pack-blocked-banner')).toHaveTextContent(/77.5\/100/i);
  });

  it('shows scope-creep warning on ungrounded criterion and renders GREEN immutable pack preview with disclaimer', async () => {
    const user = userEvent.setup();
    api.getProject.mockResolvedValue({
      id: 'p-pack',
      name: 'Clothing Store',
      client_name: 'Riya',
      readiness_score: 92.5,
      readiness_verdict: 'GREEN',
      pack_outdated: true,
      requirements: [
        { requirement_id: 'REQ-001', title: 'Razorpay', status: 'confirmed', evidence_quote: 'use Razorpay' },
      ],
      acceptance_criteria: [
        {
          criterion_id: 'CRIT-001',
          requirement_id: 'REQ-001',
          requirement_title: 'Razorpay',
          text: 'Enable Stripe billing for Rs 15,000.',
          source_quote: 'use Razorpay',
          source_sender: 'Riya',
          source_timestamp: '12/06/26, 9:45 AM',
          provenance: 'AI-drafted',
          status: 'suggested',
          approved_by_human: false,
          scope_creep_warning: true,
          scope_creep_reason: 'Introduces a value the client did not state (Stripe, Rs 15,000). Check before approving.',
        },
      ],
      signoff_packs: [
        {
          pack_id: 'PACK-001',
          pack_version: 1,
          project_version: 3,
          content_hash: 'abcdef1234567890',
          outdated: true,
          pack_data: {
            project_name: 'Clothing Store',
            client_name: 'Riya',
            readiness_score: 92.5,
            readiness_verdict: 'GREEN',
            disclaimer: 'Scope summary for sign-off, not a legal contract. No electronic signature is implemented; print and sign or confirm by reply.',
            confirmed_requirements: [
              {
                requirement_id: 'REQ-001',
                title: 'Razorpay',
                statement: 'Use Razorpay checkout.',
                evidence_quote: 'use Razorpay',
                source_sender: 'Riya',
                source_timestamp: '12/06/26, 9:45 AM',
                criteria: [],
              },
            ],
            out_of_scope: [],
          },
        },
      ],
    });
    api.getCriteria.mockResolvedValue({ eligible_for_pack: true, block_reasons: [], acceptance_criteria: [], signoff_packs: [] });

    render(
      <MemoryRouter initialEntries={['/project/p-pack/export']}>
        <Routes>
          <Route path="/project/:id/export" element={<ExportPage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByRole('tab', { name: /Client Sign-Off Pack/i })).toBeInTheDocument());
    await user.click(screen.getByRole('tab', { name: /Client Sign-Off Pack/i }));

    expect(screen.getByTestId('signoff-pack-outdated-banner')).toHaveTextContent(/Outdated/i);
    expect(screen.getByTestId('scope-creep-warning-CRIT-001')).toHaveTextContent(
      /Introduces a value the client did not state/i
    );
    expect(screen.getByText(/No acceptance criteria yet/i)).toBeInTheDocument();
    expect(screen.getByText(/Scope summary for sign-off, not a legal contract/i)).toBeInTheDocument();
  });
});
