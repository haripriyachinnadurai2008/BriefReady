import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockNavigate = vi.fn();

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

vi.mock('../context/SettingsContext', () => ({
  useSettings: () => ({
    settings: {
      theme: 'dark',
      default_domain: 'Website',
      analysis_mode_pref: 'ai',
      auto_redact_pii: false,
      accent_color: 'blue',
      density: 'comfortable',
      larger_text: false,
      reduced_motion: false,
      high_contrast: false,
    },
    updateSettings: vi.fn(),
  }),
}));

vi.mock('../context/ProjectContext', () => ({
  useProject: () => ({
    projects: [],
    activeProjectId: null,
    activeProject: null,
    setActiveProjectId: vi.fn(),
    refreshProjects: vi.fn(() => Promise.resolve([])),
  }),
}));

vi.mock('../hooks/useModeStatus', () => ({
  useModeStatus: () => ({ mode: 'rule_based', groq_configured: false, notice: 'Offline rules' }),
}));

vi.mock('../services/api', () => ({
  api: {
    importFile: vi.fn(),
    importFilesMultipart: vi.fn(),
    analyseRequirements: vi.fn(),
    patchSuggestion: vi.fn(),
    generateSuggestions: vi.fn(),
    bulkSuggestions: vi.fn(),
    undoFirewallAction: vi.fn(),
    listProjects: vi.fn(() => Promise.resolve([])),
  },
}));

import { api } from '../services/api';
import { NewProjectPage } from '../pages/NewProjectPage';
import { FirewallTab } from '../components/project/FirewallTab';
import { RequirementsTab } from '../components/project/RequirementsTab';

describe('Improvement 1: Speaker-Aware Import, Roles & Quote Attribution', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('requires user to choose participant roles with at least one Client before submitting multi-speaker import', async () => {
    const user = userEvent.setup();
    api.importFile.mockResolvedValueOnce({
      filename: 'chat.txt',
      source_type: 'whatsapp',
      is_multi_speaker: true,
      date_format_ambiguous: true,
      attachments: [],
      warnings: [],
      participants: [
        { sender: 'Meera', message_count: 2, first_timestamp: '03/04/2026, 9:00 am', last_timestamp: '06/07/2026, 9:15 am', role: null },
        { sender: 'Aarav', message_count: 1, first_timestamp: '05/06/2026, 9:10 am', last_timestamp: '05/06/2026, 9:10 am', role: null },
      ],
      cleaned_messages: [
        { message_id: 'MSG-001', sender: 'Meera', raw_text: 'Store', cleaned_text: 'We want an online store', source_type: 'whatsapp', is_system: false },
      ],
      extracted_text: 'Meera: We want an online store\nAarav: Add login page',
    });
    api.analyseRequirements.mockResolvedValueOnce({ project_id: 'proj-wa-1' });

    render(
      <MemoryRouter>
        <NewProjectPage />
      </MemoryRouter>
    );

    await user.type(screen.getByLabelText(/Project Name/i), 'Candles Chat');
    await user.type(screen.getByLabelText(/Paste client messages/i), '03/04/2026, 9:00 am - Meera: Store');
    await user.click(screen.getByRole('button', { name: /Detect speakers/i }));

    await waitFor(() => expect(screen.getByTestId('who-is-client-panel')).toBeInTheDocument());
    expect(screen.getByText(/ambiguous \(DD\/MM vs MM\/DD\)/i)).toBeInTheDocument();

    // Roles start blank (never guessed)
    const meeraSelect = screen.getByLabelText(/Assign role for Meera/i);
    const aaravSelect = screen.getByLabelText(/Assign role for Aarav/i);
    expect(meeraSelect.value).toBe('');
    expect(aaravSelect.value).toBe('');

    // Submitting without Client shows inline validation error
    await user.click(screen.getByRole('button', { name: /Analyse Requirements/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Assign at least one participant as 'Client'/i);
    expect(api.analyseRequirements).not.toHaveBeenCalled();

    await user.selectOptions(meeraSelect, 'client');
    await user.selectOptions(aaravSelect, 'builder');
    await user.click(screen.getByRole('button', { name: /Analyse Requirements/i }));

    await waitFor(() =>
      expect(api.analyseRequirements).toHaveBeenCalledWith(
        expect.objectContaining({
          participant_roles: { Meera: 'client', Aarav: 'builder' },
        })
      )
    );
  });

  it('displays Builder-proposed items in Firewall and Speaker/Timestamp on Requirement & Chat Bubble', async () => {
    const mockProject = {
      id: 'proj-1',
      name: 'Candles Store',
      raw_message: 'raw',
      cleaned_messages: [
        {
          message_id: 'MSG-001',
          sender: 'Meera',
          sender_role: 'client',
          raw_timestamp: '14/06/26, 10:00 AM',
          timestamp_note: 'as exported',
          cleaned_text: 'We need an online store for candles.',
          is_system: false,
        },
        {
          message_id: 'MSG-002',
          sender: 'Aarav',
          sender_role: 'builder',
          raw_timestamp: '14/06/26, 10:02 AM',
          timestamp_note: 'as exported',
          cleaned_text: 'We can include a login page.',
          is_system: false,
        },
      ],
      requirements: [
        {
          requirement_id: 'REQ-001',
          category: 'Deliverables',
          title: 'Online Store',
          statement: 'Online store for candles.',
          status: 'confirmed',
          provenance: 'client_said',
          source_message_id: 'MSG-001',
          source_sender: 'Meera',
          source_timestamp: '14/06/26, 10:00 AM',
          evidence_quote: 'online store for candles',
          char_span: [11, 35],
          substring_verified: true,
          semantic_verified: 'supported',
          priority: 'blocking',
          blocks: [],
        },
      ],
      ai_suggestions: [
        {
          id: 'SUG-001',
          category: 'Scope and Features',
          title: 'User Login & Accounts',
          statement: 'Aarav proposed login page.',
          rationale: 'Proposed by Aarav (builder), not confirmed by client.',
          provenance: 'to_be_confirmed',
          status: 'suggested',
          priority: 'important',
          blocks: ['Scope'],
          builder_proposed: true,
          source_sender: 'Aarav',
          source_timestamp: '14/06/26, 10:02 AM',
          evidence_quote: 'We can include a login page.',
        },
      ],
      debt_items: [],
      firewall_history: [],
    };

    const user = userEvent.setup();
    api.patchSuggestion.mockResolvedValueOnce(mockProject);

    render(
      <MemoryRouter>
        <div>
          <RequirementsTab project={mockProject} onApproveAction={vi.fn()} busy={false} />
          <FirewallTab project={mockProject} onProjectUpdated={vi.fn()} />
        </div>
      </MemoryRouter>
    );

    expect(screen.getByText(/Meera, 14\/06\/26, 10:00 AM:/i)).toBeInTheDocument();
    expect(screen.getByTestId('builder-proposed-list')).toBeInTheDocument();
    expect(screen.getAllByText(/Builder-proposed \(not confirmed by client\)/i).length).toBeGreaterThanOrEqual(1);

    const askBtn = screen.getAllByRole('button', { name: /Ask Client/i })[0];
    await user.click(askBtn);
    await waitFor(() =>
      expect(api.patchSuggestion).toHaveBeenCalledWith('SUG-001', {
        action: 'ask_client',
        reason: '',
        project_id: 'proj-1',
      })
    );
  });
});
