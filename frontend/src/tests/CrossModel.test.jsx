import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u1', name: 'Test User', email: 'test@example.com', role: 'Freelancer' },
    isAuthenticated: true,
    loading: false,
    hasProvider: true,
    logout: vi.fn(),
  }),
}));

vi.mock('../context/SettingsContext', () => ({
  useSettings: () => ({
    settings: { theme: 'dark' },
    updateSettings: vi.fn(),
  }),
}));

vi.mock('../context/ProjectContext', () => ({
  useProject: () => ({
    projects: [],
    currentProject: null,
    currentProjectId: null,
    setActiveProjectId: vi.fn(),
  }),
}));

vi.mock('../hooks/useModeStatus', () => ({
  useModeStatus: () => ({
    mode: 'ai',
    notice: 'AI mode: single model (Gemini; Groq simulated down)',
    mode_badge: 'AI mode: single model (Gemini; Groq simulated down)',
    simulate_provider_down: 'groq',
    require_dual_for_confirmed: false,
    providers: [
      { provider: 'groq', status: 'simulated_down', configured: true },
      { provider: 'gemini', status: 'healthy', configured: true },
    ],
  }),
}));

import { ModeBadge } from '../components/ModeBadge';
import { RequirementsTab } from '../components/project/RequirementsTab';
import { AppLayout } from '../layouts/AppLayout';

describe('Improvement 3: Cross-Model Verification & Failover UI', () => {
  it('renders ModeBadge with dual/failover status and SIMULATE_PROVIDER_DOWN banner', () => {
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AppLayout>
          <div>Dashboard body</div>
        </AppLayout>
      </MemoryRouter>
    );

    expect(screen.getAllByTestId('mode-badge')[0]).toHaveTextContent(
      'AI mode: single model (Gemini; Groq simulated down)'
    );
    expect(screen.getByTestId('simulate-provider-down-banner')).toHaveTextContent(
      'SIMULATE_PROVIDER_DOWN=groq'
    );

    render(<ModeBadge mode="ai" modeBadge="AI mode: 2 models" />);
    expect(screen.getAllByText('AI mode: 2 models').length).toBeGreaterThanOrEqual(1);
  });

  it('displays two-column Groq vs Gemini verdicts and Models disagree review badge', () => {
    const project = {
      id: 'p-dual',
      name: 'Dual Model Test',
      raw_message: 'raw',
      cleaned_messages: [
        { message_id: 'MSG-001', cleaned_text: 'Online payments maybe later', sender: 'Client', sender_role: 'client' },
      ],
      requirements: [
        {
          requirement_id: 'REQ-001',
          category: 'Technical Requirements',
          title: 'Online Payments',
          statement: 'Online payment gateway integration',
          status: 'pending_review',
          provenance: 'client_said',
          source_message_id: 'MSG-001',
          source_sender: 'Client',
          evidence_quote: 'Online payments maybe later',
          char_span: [0, 27],
          substring_verified: true,
          semantic_verified: 'uncertain',
          agreement: 'disagree',
          verification_mode: 'dual_model (groq vs gemini)',
          verification_reason: 'Models disagree (groq: SUPPORTED; gemini: CONTRADICTED).',
          checks: [
            { provider: 'groq', model: 'llama-3.3-70b', verdict: 'SUPPORTED', reason: 'Mentioned payment capability', latency_ms: 140, status: 'ok' },
            { provider: 'gemini', model: 'gemini-2.5-flash', verdict: 'CONTRADICTED', reason: 'Client said maybe later (deferred)', latency_ms: 210, status: 'ok' },
          ],
          priority: 'important',
          blocks: [],
        },
        {
          requirement_id: 'REQ-002',
          category: 'Deliverables',
          title: 'Portfolio Website',
          statement: 'Portfolio website',
          status: 'confirmed',
          provenance: 'client_said',
          source_message_id: 'MSG-001',
          evidence_quote: 'Online payments',
          substring_verified: true,
          semantic_verified: 'supported',
          agreement: 'single_model',
          verification_mode: 'checked by a single model (gemini: gemini-2.5-flash)',
          checks: [
            { provider: 'gemini', model: 'gemini-2.5-flash', verdict: 'SUPPORTED', reason: 'Clear', latency_ms: 180, status: 'ok' },
          ],
          priority: 'blocking',
          blocks: [],
        },
      ],
      debt_items: [],
    };

    render(
      <MemoryRouter>
        <RequirementsTab project={project} onApproveAction={vi.fn()} busy={false} />
      </MemoryRouter>
    );

    expect(screen.getByTestId('models-disagree-badge')).toHaveTextContent('Models disagree: your review needed');
    expect(screen.getByTestId('dual-checks-REQ-001')).toHaveTextContent(/groq/i);
    expect(screen.getByTestId('dual-checks-REQ-001')).toHaveTextContent(/gemini/i);
    expect(screen.getByTestId('single-model-badge')).toHaveTextContent(
      'checked by a single model (gemini: gemini-2.5-flash)'
    );
  });
});
