import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SettingsProvider } from '../context/SettingsContext';
import { ProjectProvider } from '../context/ProjectContext';
import { OnboardingProvider } from '../context/OnboardingContext';
import { DashboardPage } from '../pages/DashboardPage';
import { HelpPage } from '../pages/HelpPage';
import GuidedTour from '../components/onboarding/GuidedTour';
import {
  ONBOARDING_STORAGE_KEY,
  computeNextAction,
  computeWorkflowSteps,
} from '../utils/onboarding';

function jsonOk(payload) {
  return Promise.resolve(
    new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  );
}

describe('First-Time Onboarding, Guidance, Tour & Help', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it('shows welcome panel once for first-time users and hides permanently after skip/explore', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const u = String(url);
      if (u.includes('/api/settings')) return jsonOk({ theme: 'dark', ai_mode: 'demo' });
      if (u.includes('/api/dashboard/summary')) {
        return jsonOk({
          total_projects: 0,
          awaiting_clarification: 0,
          ready_to_start: 0,
          distribution: { RED: 0, AMBER: 0, GREEN: 0 },
          recent_activity: [],
        });
      }
      if (u.includes('/api/projects')) return jsonOk([]);
      if (u.includes('/api/mode')) return jsonOk({ mode: 'rule_based', notice: 'Rule-based fallback mode' });
      return jsonOk({});
    });

    const renderDash = () =>
      render(
        <SettingsProvider>
          <ProjectProvider>
            <OnboardingProvider>
              <MemoryRouter initialEntries={['/dashboard']}>
                <Routes>
                  <Route path="/dashboard" element={<DashboardPage />} />
                </Routes>
              </MemoryRouter>
            </OnboardingProvider>
          </ProjectProvider>
        </SettingsProvider>
      );

    const firstMount = renderDash();
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Welcome to BriefReady/i })).toBeInTheDocument();
    });
    expect(screen.getByText('Understand')).toBeInTheDocument();
    expect(screen.getByText('Verify')).toBeInTheDocument();
    expect(screen.getByText('Approve')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /Explore dashboard/i }));

    expect(screen.queryByRole('heading', { name: /Welcome to BriefReady/i })).not.toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem(ONBOARDING_STORAGE_KEY)).welcomeDismissed).toBe(true);
    firstMount.unmount();

    // Reload / re-mount: stays hidden permanently
    renderDash();
    await waitFor(() => {
      expect(screen.getByText(/Projects Dashboard/i)).toBeInTheDocument();
    });
    expect(screen.queryByRole('heading', { name: /Welcome to BriefReady/i })).not.toBeInTheDocument();
  });

  it('derives deterministic "What happens next?" actions for every real project state', () => {
    expect(computeNextAction(null, 0).key).toBe('no_projects');
    expect(computeNextAction(null, 0).to).toBe('/new');

    const emptyConv = { id: 'p1', name: 'A', raw_message: '', cleaned_messages: [] };
    expect(computeNextAction(emptyConv, 1).key).toBe('no_conversation');

    const unassignedRoles = {
      id: 'p1',
      name: 'A',
      raw_message: 'msg',
      cleaned_messages: [{ message_id: 'M1', sender: 'Bob' }, { message_id: 'M2', sender: 'Alice' }],
      participants: [{ sender: 'Bob' }, { sender: 'Alice' }],
      participant_roles: {},
      import_metadata: { is_multi_speaker: true },
    };
    expect(computeNextAction(unassignedRoles, 1).key).toBe('roles_unassigned');

    const notAnalysed = {
      id: 'p1',
      name: 'A',
      raw_message: 'Need e-commerce store',
      cleaned_messages: [{ message_id: 'M1', sender: 'Client' }],
      requirements: [],
    };
    expect(computeNextAction(notAnalysed, 1).key).toBe('not_analysed');

    const pendingAssumptions = {
      id: 'p1',
      name: 'A',
      raw_message: 'Need store',
      requirements: [{ requirement_id: 'REQ-1', status: 'confirmed' }],
      ai_suggestions: [{ id: 'SUG-1', status: 'suggested' }],
    };
    expect(computeNextAction(pendingAssumptions, 1).key).toBe('assumptions_pending');
    expect(computeNextAction(pendingAssumptions, 1).to).toBe('/project/p1/firewall');

    const openConflict = {
      id: 'p1',
      name: 'A',
      raw_message: 'Budget 60k',
      requirements: [{ requirement_id: 'REQ-1', status: 'unclear', semantic_verified: 'contradicted' }],
      ai_suggestions: [],
    };
    expect(computeNextAction(openConflict, 1).key).toBe('conflicts_open');
    expect(computeNextAction(openConflict, 1).to).toBe('/project/p1/versions');

    const blockingQs = {
      id: 'p1',
      name: 'A',
      raw_message: 'Store',
      requirements: [{ requirement_id: 'REQ-1', status: 'missing' }],
      questions: [{ id: 'Q-1', priority: 'blocking', status: 'open' }],
      ai_suggestions: [],
    };
    expect(computeNextAction(blockingQs, 1).key).toBe('questions_or_blockers_open');
    expect(computeNextAction(blockingQs, 1).to).toBe('/project/p1/questions');

    const amberPath = {
      id: 'p1',
      name: 'A',
      raw_message: 'Store',
      requirements: [{ requirement_id: 'REQ-1', status: 'confirmed' }],
      ai_suggestions: [],
      questions: [],
      debt_items: [],
      readiness_score: 77.5,
      readiness_verdict: 'AMBER',
      path_to_green: { steps: [{ title: 'Confirm product count', action: 'Clarify SKU count with client' }] },
    };
    const amberNext = computeNextAction(amberPath, 1);
    expect(amberNext.key).toBe('readiness_not_green');
    expect(amberNext.description).toContain('Clarify SKU count');

    const greenNoPack = {
      id: 'p1',
      name: 'A',
      raw_message: 'Store',
      requirements: [{ requirement_id: 'REQ-1', status: 'confirmed' }],
      ai_suggestions: [],
      questions: [],
      debt_items: [],
      readiness_score: 92.5,
      readiness_verdict: 'GREEN',
      signoff_packs: [],
    };
    expect(computeNextAction(greenNoPack, 1).key).toBe('green_no_pack');

    const greenWithPack = { ...greenNoPack, signoff_packs: [{ pack_id: 'PACK-1' }], pack_outdated: false };
    expect(computeNextAction(greenWithPack, 1).key).toBe('ready_to_export');
  });

  it('derives all 6 project workflow step statuses accurately from project data', () => {
    const amberProj = {
      id: 'p-42',
      raw_message: 'Need store',
      cleaned_messages: [{ message_id: 'M1' }],
      requirements: [{ requirement_id: 'REQ-1', status: 'confirmed' }],
      ai_suggestions: [{ id: 'SUG-1', status: 'suggested' }],
      debt_items: [{ id: 'D1', status: 'open', priority: 'blocking' }],
      questions: [{ id: 'Q1', status: 'open', priority: 'blocking' }],
      readiness_score: 65,
      readiness_verdict: 'AMBER',
      signoff_packs: [],
    };
    const steps = computeWorkflowSteps(amberProj);
    expect(steps).toHaveLength(6);
    expect(steps.map((s) => s.label)).toEqual([
      'Import',
      'Analyse',
      'Review assumptions',
      'Resolve questions & conflicts',
      'Check readiness',
      'Final brief & sign-off',
    ]);
    expect(steps[0].status).toBe('Completed');
    expect(steps[1].status).toBe('Completed');
    expect(steps[2].status).toBe('Needs attention');
    expect(steps[3].status).toBe('Needs attention');
    expect(steps[4].status).toBe('In progress');
    expect(steps[5].status).toBe('Not started');

    const greenProj = {
      ...amberProj,
      ai_suggestions: [{ id: 'SUG-1', status: 'approved' }],
      debt_items: [{ id: 'D1', status: 'resolved', priority: 'blocking' }],
      questions: [{ id: 'Q1', status: 'answered', priority: 'blocking' }],
      readiness_score: 92.5,
      readiness_verdict: 'GREEN',
      signoff_packs: [{ pack_id: 'PACK-1' }],
      pack_outdated: false,
    };
    const doneSteps = computeWorkflowSteps(greenProj);
    expect(doneSteps.every((s) => s.status === 'Completed')).toBe(true);
  });

  it('guided tour skips missing DOM targets safely, survives refresh, and closes on Esc', async () => {
    window.localStorage.setItem(
      ONBOARDING_STORAGE_KEY,
      JSON.stringify({
        welcomeDismissed: true,
        tourActive: true,
        tourStep: 0,
        tourCompleted: false,
      })
    );

    const customStops = [
      {
        id: 'missing-stop',
        selector: '[data-tour="does-not-exist"]',
        title: 'Should Be Skipped',
        what: 'Missing element test.',
        why: 'Should not render.',
      },
      {
        id: 'real-stop-1',
        selector: '[data-tour="real-target-1"]',
        title: 'First Visible Stop',
        what: 'Found target 1.',
        why: 'Works cleanly.',
      },
      {
        id: 'real-stop-2',
        selector: '[data-tour="real-target-2"]',
        title: 'Second Visible Stop',
        what: 'Found target 2.',
        why: 'Advances cleanly.',
      },
    ];

    render(
      <OnboardingProvider>
        <div>
          <button type="button" data-tour="real-target-1">Target One</button>
          <button type="button" data-tour="real-target-2">Target Two</button>
          <GuidedTour stops={customStops} />
        </div>
      </OnboardingProvider>
    );

    // Missing stop 0 was skipped automatically -> stop 1 rendered ("2 of 3")
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
    expect(screen.getByText('First Visible Stop')).toBeInTheDocument();
    expect(screen.queryByText('Should Be Skipped')).not.toBeInTheDocument();
    expect(screen.getByText('2 of 3')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Second Visible Stop')).toBeInTheDocument();
    expect(screen.getByText('3 of 3')).toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem(ONBOARDING_STORAGE_KEY)).tourStep).toBe(2);

    // Pressing Escape closes tour and persists tourActive=false
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem(ONBOARDING_STORAGE_KEY)).tourActive).toBe(false);
  });

  it('renders /help page with implemented workflow sections, human approval notice, and glossary', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
      const u = String(url);
      if (u.includes('/api/settings')) return jsonOk({ theme: 'dark', ai_mode: 'demo' });
      if (u.includes('/api/projects')) return jsonOk([]);
      if (u.includes('/api/mode')) return jsonOk({ mode: 'rule_based' });
      return jsonOk({});
    });

    render(
      <SettingsProvider>
        <ProjectProvider>
          <OnboardingProvider>
            <MemoryRouter initialEntries={['/help']}>
              <Routes>
                <Route path="/help" element={<HelpPage />} />
              </Routes>
            </MemoryRouter>
          </OnboardingProvider>
        </ProjectProvider>
      </SettingsProvider>
    );

    expect(await screen.findByRole('heading', { name: /How BriefReady Works/i })).toBeInTheDocument();
    expect(screen.getByText(/All results require human approval before locking scope/i)).toBeInTheDocument();
    expect(screen.getByText('Needs Human Review (Pending review)')).toBeInTheDocument();
    expect(screen.getByText('Client said')).toBeInTheDocument();
    expect(screen.getByText('You added')).toBeInTheDocument();
    expect(screen.getByText('GREEN')).toBeInTheDocument();

    // Sidebar (i) tooltip info button toggles without navigating
    const user = userEvent.setup();
    const dashInfoBtn = screen.getByRole('button', { name: 'Dashboard info' });
    await user.click(dashInfoBtn);
    expect(screen.getByRole('tooltip')).toHaveTextContent(/Shows all projects, readiness distribution/i);
  });
});
