import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { DashboardPage } from '../pages/DashboardPage';
import { NewProjectPage } from '../pages/NewProjectPage';
import { ProjectPage } from '../pages/ProjectPage';
import { FirewallPage } from '../pages/FirewallPage';
import { DebtPage } from '../pages/DebtPage';
import { QuestionsPage } from '../pages/QuestionsPage';
import { VersionsPage } from '../pages/VersionsPage';
import { ReadinessPage } from '../pages/ReadinessPage';
import { ExportPage } from '../pages/ExportPage';
import { SharePage } from '../pages/SharePage';
import { SettingsPage } from '../pages/SettingsPage';
import { ProjectsPage } from '../pages/ProjectsPage';
import { BriefsPage } from '../pages/BriefsPage';
import { NotFoundPage } from '../pages/NotFoundPage';
import { SettingsProvider } from '../context/SettingsContext';
import { ProjectProvider } from '../context/ProjectContext';
import { AppRoutes } from '../App';

describe('Dashboard and NewProject', () => {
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
      if (url.includes('/api/dashboard/summary')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              total_projects: 2,
              awaiting_clarification: 1,
              ready_to_start: 1,
              distribution: { RED: 1, AMBER: 0, GREEN: 1 },
              recent_activity: [
                {
                  id: 'act-1',
                  project_id: 'p-1',
                  project_name: 'Clothing Store',
                  event_type: 'reply_merged',
                  message: 'Reply merged into Clothing Store v2',
                  created_at: new Date().toISOString(),
                },
              ],
            }),
        });
      }
      if (url.includes('/api/clean-thread')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              cleaned_text: 'Priya: Need a clean bakery website.',
              messages: [{ message_id: 'msg_01', cleaned_text: 'Priya: Need a clean bakery website.' }],
              summary: 'Removed 2 timestamps, 1 signature',
              stats: { timestamps_removed: 2, signatures_removed: 1 },
            }),
        });
      }
      if (url.includes('/api/analyse')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              project_id: 'proj-new-1',
              mode: 'rule_based',
              readiness: { overall_score: 35, verdict: 'RED' },
            }),
        });
      }
      if (url.includes('/api/projects')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve([
              {
                id: 'p-1',
                name: 'Clothing Store',
                client_name: 'Neha',
                category: 'Website',
                readiness_score: 40,
                readiness_verdict: 'RED',
                unresolved_count: 5,
                open_blockers_count: 3,
                analysis_mode: 'rule_based',
                mode_notice: 'AI unavailable, rule-based results only',
                created_at: '2026-12-06T00:00:00Z',
                updated_at: '2026-12-06T00:00:00Z',
              },
            ]),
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

  it('renders dashboard projects from backend API', async () => {
    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Clothing Store')).toBeInTheDocument();
    });
    expect(screen.getByText('40/100')).toBeInTheDocument();
    expect(screen.getByText('RED')).toBeInTheDocument();
  });

  it('renders privacy notice and validates empty fields on NewProjectPage', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <NewProjectPage />
      </MemoryRouter>
    );

    expect(screen.getByText(/Privacy & Untrusted Data Notice/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Analyse Requirements/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Please enter a project name/i);
  });

  it('supports /new sample presets, thread cleaner preview, PII redaction, and POST /api/analyse redirect', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/new']}>
        <Routes>
          <Route path="/new" element={<NewProjectPage />} />
          <Route path="/project/:id/workspace" element={<div>New Workspace Loaded</div>} />
        </Routes>
      </MemoryRouter>
    );

    // Click Vague WhatsApp thread preset -> fills fields & triggers PII warning
    await user.click(screen.getByRole('button', { name: /Vague WhatsApp thread/i }));
    expect(screen.getByLabelText(/Project Name/i)).toHaveValue('Neighborhood Bakery Site');
    expect(screen.getByLabelText(/Client Name/i)).toHaveValue('Priya Sharma');
    expect(screen.getByText(/Personal details detected/i)).toBeInTheDocument();

    // Redact masks phone, email, and URL
    await user.click(screen.getByRole('button', { name: /^Redact$/i }));
    const textarea = screen.getByLabelText(/Paste client messages/i);
    expect(textarea.value).toContain('[PHONE REDACTED]');
    expect(textarea.value).toContain('[EMAIL REDACTED]');
    expect(textarea.value).toContain('[URL REDACTED]');

    // Clean thread shows before/after preview & removal summary
    await user.click(screen.getByRole('button', { name: /Clean thread/i }));
    await waitFor(() => {
      expect(screen.getByText(/Removed 2 timestamps, 1 signature/i)).toBeInTheDocument();
    });
    expect(screen.getByText('Before')).toBeInTheDocument();
    expect(screen.getByText('After (Cleaned)')).toBeInTheDocument();

    // Switch to Demo mode and click Analyse Requirements -> calls /api/analyse & redirects
    await user.click(screen.getByRole('button', { name: /Demo mode/i }));
    await user.click(screen.getByRole('button', { name: /Analyse Requirements/i }));

    await waitFor(() => {
      expect(screen.getByText('New Workspace Loaded')).toBeInTheDocument();
    });
  });

  it('renders bento dashboard stats, donut chart, recent activity, search/filter, and workspace route', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <Routes>
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/project/:id/workspace" element={<div>Workspace Target</div>} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Clothing Store')).toBeInTheDocument();
    });
    expect(screen.getByText('Total Projects')).toBeInTheDocument();
    expect(screen.getByText('Awaiting Clarification')).toBeInTheDocument();
    expect(screen.getByText('Ready to Start')).toBeInTheDocument();
    expect(screen.getByLabelText(/Readiness distribution donut chart/i)).toBeInTheDocument();
    expect(screen.getByText('Reply merged into Clothing Store v2')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Create New Brief/i }).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('3 blockers')).toBeInTheDocument();
    expect(screen.getByText('Neha')).toBeInTheDocument();

    // Filter out by verdict GREEN -> shows no matches
    await user.selectOptions(screen.getByLabelText(/Filter by verdict/i), 'GREEN');
    expect(screen.getByText(/No projects match your current search/i)).toBeInTheDocument();

    // Reset filter and click project row -> navigates to /project/p-1/workspace
    await user.selectOptions(screen.getByLabelText(/Filter by verdict/i), 'ALL');
    await user.click(screen.getByText('Clothing Store'));
    await waitFor(() => {
      expect(screen.getByText('Workspace Target')).toBeInTheDocument();
    });
  });

  it('renders empty state with Load sample project button when no projects exist', async () => {
    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/dashboard/summary')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              total_projects: 0,
              awaiting_clarification: 0,
              ready_to_start: 0,
              distribution: { RED: 0, AMBER: 0, GREEN: 0 },
              recent_activity: [],
            }),
        });
      }
      if (url.includes('/api/clean-thread')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              cleaned_text: 'Priya: Need a clean bakery website.',
              messages: [{ message_id: 'msg_01', cleaned_text: 'Priya: Need a clean bakery website.' }],
              summary: 'Removed 2 timestamps, 1 signature',
              stats: { timestamps_removed: 2, signatures_removed: 1 },
            }),
        });
      }
      if (url.includes('/api/analyse')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              project_id: 'proj-new-1',
              mode: 'rule_based',
              readiness: { overall_score: 35, verdict: 'RED' },
            }),
        });
      }
      if (url.includes('/api/projects')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () => Promise.resolve([]),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: () => Promise.resolve({}),
      });
    });

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <DashboardPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/No projects yet/i)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Load sample project/i })).toBeInTheDocument();
  });

  it('applies Light, Dark, and System theme classes across DashboardPage cards and headings', async () => {
    localStorage.clear();
    const user = userEvent.setup();
    let savedTheme = 'dark';
    globalThis.fetch = vi.fn((url, opts) => {
      if (url.includes('/api/settings')) {
        if (opts?.method === 'PUT') {
          const patch = JSON.parse(opts.body || '{}');
          if (patch.theme) savedTheme = patch.theme;
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () => Promise.resolve({ theme: savedTheme }),
        });
      }
      if (url.includes('/api/dashboard/summary')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              total_projects: 1,
              awaiting_clarification: 1,
              ready_to_start: 0,
              distribution: { RED: 0, AMBER: 1, GREEN: 0 },
              recent_activity: [
                {
                  id: 'act-1',
                  event_type: 'reply_merged',
                  message: 'Merged reply into Storefront',
                  created_at: new Date().toISOString(),
                },
              ],
            }),
        });
      }
      if (url.includes('/api/projects')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve([
              {
                id: 'p-1',
                name: 'Storefront',
                client_name: 'Riya',
                category: 'Website',
                readiness_score: 77.5,
                readiness_verdict: 'AMBER',
                open_blockers_count: 1,
              },
            ]),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: () => Promise.resolve({}),
      });
    });

    render(
      <SettingsProvider>
        <MemoryRouter initialEntries={['/dashboard']}>
          <DashboardPage />
        </MemoryRouter>
      </SettingsProvider>
    );

    const heading = await screen.findByRole('heading', { name: /Projects Dashboard/i });
    expect(heading.className).toContain('text-[#172033]');
    expect(heading.className).toContain('dark:text-white');

    const totalCard = screen.getByText(/Total Projects/i).closest('div').parentElement;
    expect(totalCard.className).toContain('bg-white');
    expect(totalCard.className).toContain('dark:bg-[#0B1120]/85');

    const distSection = screen.getByText(/Readiness Distribution/i).closest('section');
    expect(distSection.className).toContain('bg-white');

    const actSection = screen.getByText(/Recent Activity/i).closest('section');
    expect(actSection.className).toContain('bg-white');

    // Switch to Light mode via Top Bar switcher
    await user.click(screen.getByRole('button', { name: /Light theme/i }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.classList.contains('light')).toBe(true);

    // Switch back to Dark mode
    await user.click(screen.getByRole('button', { name: /Dark theme/i }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('renders resizable split workspace at /project/:id/workspace with highlights, vague tooltips, pillars, and missing debt button', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/mode')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () => Promise.resolve({ mode: 'rule_based', notice: 'AI unavailable, rule-based results only' }),
        });
      }
      if (url.includes('/api/projects/p-ws/approve')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              id: 'p-ws',
              name: 'Split Workspace Store',
              client_name: 'Neha',
              category: 'Website',
              raw_message: 'Build a modern website for our store.',
              cleaned_messages: [
                { message_id: 'MSG-001', sender: 'Neha', cleaned_text: 'Build a modern website for our store.' },
              ],
              requirements: [
                {
                  requirement_id: 'REQ-001',
                  category: 'Deliverables',
                  title: 'Website Deliverable',
                  statement: 'Build a website for our store.',
                  status: 'confirmed',
                  provenance: 'client_said',
                  source_message_id: 'MSG-001',
                  evidence_quote: 'website',
                  char_span: [15, 22],
                  substring_verified: true,
                  semantic_verified: 'supported',
                  priority: 'blocking',
                  blocks: ['Scope'],
                },
              ],
              ai_suggestions: [],
              unverified_assumptions: [],
              debt_items: [
                {
                  id: 'DEBT-001',
                  requirement_id: 'REQ-005',
                  description: 'Not stated by client — Budget Range',
                  status: 'open',
                },
              ],
              questions: [],
              brief: {},
              readiness_score: 40,
              readiness_verdict: 'RED',
              readiness_data: { overall_score: 40, verdict: 'RED', pillars: [] },
              analysis_mode: 'rule_based',
              mode_notice: 'AI unavailable, rule-based results only',
              pipeline_stats: { claims_proposed_by_ai: 1, passed_quote_check: 1, supported_by_meaning_check: 1, sent_to_review: 0, demoted_to_suggestion: 0, rejected_claims: [] },
              path_to_green: null,
              replies: [],
            }),
        });
      }
      if (url.includes('/api/projects/p-ws')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              id: 'p-ws',
              name: 'Split Workspace Store',
              client_name: 'Neha',
              category: 'Website',
              raw_message: 'Build a modern website for our store.',
              cleaned_messages: [
                { message_id: 'MSG-001', sender: 'Neha', cleaned_text: 'Build a modern website for our store.' },
              ],
              requirements: [
                {
                  requirement_id: 'REQ-001',
                  category: 'Deliverables',
                  title: 'Website Deliverable',
                  statement: 'Build a website for our store.',
                  status: 'confirmed',
                  provenance: 'client_said',
                  source_message_id: 'MSG-001',
                  evidence_quote: 'website',
                  char_span: [15, 22],
                  substring_verified: true,
                  semantic_verified: 'supported',
                  priority: 'blocking',
                  blocks: ['Scope'],
                },
                {
                  requirement_id: 'REQ-005',
                  category: 'Budget',
                  title: 'Budget Range',
                  statement: 'Budget not specified.',
                  status: 'missing',
                  provenance: 'to_be_confirmed',
                  source_message_id: null,
                  evidence_quote: '',
                  substring_verified: false,
                  semantic_verified: 'not_checked',
                  priority: 'blocking',
                  blocks: ['Pricing'],
                },
              ],
              ai_suggestions: [],
              unverified_assumptions: [],
              debt_items: [],
              questions: [],
              brief: {},
              readiness_score: 40,
              readiness_verdict: 'RED',
              readiness_data: { overall_score: 40, verdict: 'RED', pillars: [] },
              analysis_mode: 'rule_based',
              mode_notice: 'AI unavailable, rule-based results only',
              pipeline_stats: { claims_proposed_by_ai: 1, passed_quote_check: 1, supported_by_meaning_check: 1, sent_to_review: 0, demoted_to_suggestion: 0, rejected_claims: [] },
              path_to_green: null,
              replies: [],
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

    render(
      <MemoryRouter initialEntries={['/project/p-ws/workspace']}>
        <Routes>
          <Route path="/project/:id/workspace" element={<ProjectPage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('split-workspace')).toBeInTheDocument();
    });

    expect(screen.getByTestId('workspace-counts-strip')).toHaveTextContent('1 Confirmed');
    expect(screen.getByTestId('workspace-counts-strip')).toHaveTextContent('1 Missing');
    expect(screen.getByRole('separator', { name: /Resize source and brief panes/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Scope & Deliverables' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Budget & Commercials' })).toBeInTheDocument();
    expect(screen.getByText('Quote verified')).toBeInTheDocument();
    expect(screen.getByText('Meaning verified')).toBeInTheDocument();

    const vagueChip = screen.getByTestId('vague-term-chip');
    expect(vagueChip).toHaveTextContent('modern');
    expect(vagueChip).toHaveAttribute('title', expect.stringMatching(/Vague term/i));

    await user.click(screen.getByTestId('source-highlight-REQ-001'));
    expect(screen.getByTestId('source-highlight-REQ-001')).toHaveAttribute('data-selected', 'true');

    expect(screen.getByText('Not stated by client')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Add to Debt Tracker/i }));
    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        '/api/projects/p-ws/approve',
        expect.objectContaining({ method: 'POST' })
      );
    });
  });

  it('renders /project/:id/firewall review queue with tabs, side comparison, bulk select, and history undo', async () => {
    const user = userEvent.setup();
    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/mode')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () => Promise.resolve({ mode: 'rule_based', notice: 'AI unavailable, rule-based results only' }),
        });
      }
      if (url.includes('/api/suggestions/SUG-001')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              id: 'p-fw',
              name: 'Firewall Store',
              readiness_verdict: 'RED',
              readiness_data: { overall_score: 40, verdict: 'RED', pillars: [] },
              requirements: [
                { requirement_id: 'REQ-001', status: 'confirmed', substring_verified: true, provenance: 'client_said' },
              ],
              ai_suggestions: [
                {
                  id: 'SUG-001',
                  category: 'Scope and Features',
                  title: 'Customer Login',
                  statement: 'Add customer accounts.',
                  rationale: 'Common retail feature',
                  provenance: 'approved_suggestion',
                  status: 'approved',
                },
              ],
              firewall_history: [
                {
                  id: 'h-2',
                  actor: 'Reviewer',
                  summary: "Approved suggestion 'Customer Login'",
                  timestamp: new Date().toISOString(),
                },
              ],
            }),
        });
      }
      if (url.includes('/api/projects/p-fw')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              id: 'p-fw',
              name: 'Firewall Store',
              readiness_verdict: 'RED',
              readiness_data: { overall_score: 40, verdict: 'RED', pillars: [] },
              requirements: [
                { requirement_id: 'REQ-001', status: 'confirmed', substring_verified: true, provenance: 'client_said' },
              ],
              ai_suggestions: [
                {
                  id: 'SUG-001',
                  category: 'Scope and Features',
                  title: 'Customer Login',
                  statement: 'Add customer accounts.',
                  rationale: 'Common retail feature',
                  provenance: 'to_be_confirmed',
                  status: 'suggested',
                },
                {
                  id: 'SUG-002',
                  category: 'Scope and Features',
                  title: 'Discount Coupons',
                  statement: 'Support promo codes.',
                  rationale: 'Common e-commerce feature',
                  provenance: 'to_be_confirmed',
                  status: 'rejected',
                  rejection_reason: 'Out of scope',
                },
              ],
              firewall_history: [
                {
                  id: 'h-1',
                  actor: 'Reviewer',
                  summary: "Rejected suggestion 'Discount Coupons'",
                  timestamp: new Date().toISOString(),
                },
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

    render(
      <MemoryRouter initialEntries={['/project/p-fw/firewall']}>
        <Routes>
          <Route path="/project/:id/firewall" element={<FirewallPage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Customer Login')).toBeInTheDocument();
    });

    expect(screen.getByRole('tab', { name: /Pending \(1\)/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Approved \(0\)/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Rejected \(1\)/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Asked client \(0\)/i })).toBeInTheDocument();

    expect(screen.getByText(/AI assumption - not stated by client/i)).toBeInTheDocument();
    expect(screen.getByText(/No client quote found/i)).toBeInTheDocument();
    expect(screen.getByText(/Client facts vs AI assumptions/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Undo last action/i })).toBeInTheDocument();

    // Select checkbox -> bulk actions appear
    await user.click(screen.getByLabelText(/Select Customer Login/i));
    expect(screen.getByRole('button', { name: /Bulk Approve/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Bulk Reject/i })).toBeInTheDocument();

    // Approve via PATCH /api/suggestions/SUG-001
    await user.click(screen.getByRole('button', { name: /^Approve$/i }));
    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        '/api/suggestions/SUG-001',
        expect.objectContaining({ method: 'PATCH' })
      );
    });
  });

  it('renders /project/:id/debt, shows blocked activities, resolves with live score delta, and creates questions', async () => {
    const user = userEvent.setup();
    const initialDebtItems = [
      {
        id: 'DEBT-001',
        decision: 'Launch date',
        category: 'Deadline',
        priority: 'blocking',
        status: 'open',
        description: 'Client wrote "soon" instead of a calendar date.',
        blocks: ['Schedule and milestones', 'Resource allocation'],
        source: 'unclear term',
        is_critical: true,
        risk_level: 'high',
        requirement_id: 'REQ-002',
      },
      {
        id: 'DEBT-002',
        decision: 'Design references',
        category: 'Content and Assets',
        priority: 'important',
        status: 'open',
        description: 'No brand guide or example links yet.',
        blocks: ['Visual design', 'Copywriting'],
        source: 'missing from message',
        is_critical: false,
        risk_level: 'medium',
        requirement_id: 'REQ-003',
      },
    ];

    const baseProject = {
      id: 'p-debt',
      name: 'Debt Store',
      readiness_score: 40,
      readiness_verdict: 'RED',
      readiness_data: { overall_score: 40, verdict: 'RED', pillars: [] },
      requirements: [
        { requirement_id: 'REQ-002', title: 'Target deadline', statement: 'Soon', status: 'unclear' },
        { requirement_id: 'REQ-003', title: 'Brand assets', statement: 'Missing', status: 'missing' },
      ],
      debt_items: initialDebtItems,
      questions: [],
    };

    const resolvedDebtItems = [
      {
        ...initialDebtItems[0],
        status: 'resolved',
        resolution_answer: 'Launching 30 March 2026',
      },
      initialDebtItems[1],
    ];

    globalThis.fetch = vi.fn((url, opts) => {
      if (url.includes('/api/projects/p-debt/debt/DEBT-001') && opts?.method === 'PATCH') {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              previous_score: 40,
              new_score: 52.5,
              score_delta: 12.5,
              summary: {
                total: 2,
                open: 1,
                resolved: 1,
                by_priority: { blocking: 0, important: 1, nice_to_know: 0 },
                blocked_activities: [{ activity: 'Visual design', count: 1, blocking_count: 0 }],
              },
              project: {
                ...baseProject,
                readiness_score: 52.5,
                readiness_data: { overall_score: 52.5, verdict: 'RED', pillars: [] },
                debt_items: resolvedDebtItems,
              },
            }),
        });
      }
      if (url.includes('/api/projects/p-debt/debt/DEBT-002/question') && opts?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              question: {
                id: 'Q-009',
                question_text: 'Please share brand guidelines or 2-3 reference websites.',
              },
              project: baseProject,
            }),
        });
      }
      if (url.endsWith('/api/projects/p-debt/debt')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              project_id: 'p-debt',
              project_name: 'Debt Store',
              summary: {
                total: 2,
                open: 2,
                resolved: 0,
                by_priority: { blocking: 1, important: 1, nice_to_know: 0 },
                blocked_activities: [
                  { activity: 'Schedule and milestones', count: 1, blocking_count: 1 },
                  { activity: 'Visual design', count: 1, blocking_count: 0 },
                ],
              },
              items: initialDebtItems,
            }),
        });
      }
      if (url.includes('/api/projects/p-debt')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () => Promise.resolve(baseProject),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: () => Promise.resolve({}),
      });
    });

    render(
      <MemoryRouter initialEntries={['/project/p-debt/debt']}>
        <Routes>
          <Route path="/project/:id/debt" element={<DebtPage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Launch date')).toBeInTheDocument();
    });

    expect(screen.getByText(/2 open decisions/i)).toBeInTheDocument();
    expect(screen.getByText(/0 \/ 2 resolved/i)).toBeInTheDocument();
    expect(screen.getByText('What is blocked')).toBeInTheDocument();
    expect(screen.getByText('Critical for Green')).toBeInTheDocument();
    expect(screen.getByText('Design references')).toBeInTheDocument();

    // Mark resolved with resolution answer -> displays +12.5 live readiness change
    const resolveButtons = screen.getAllByRole('button', { name: /Mark resolved/i });
    await user.click(resolveButtons[0]);
    const answerInput = screen.getByLabelText(/Resolution answer for Launch date/i);
    await user.type(answerInput, 'Launching 30 March 2026');
    await user.click(screen.getByRole('button', { name: /Confirm Resolved/i }));

    await waitFor(() => {
      expect(screen.getByText(/\+12\.5 pts/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/1 \/ 2 resolved/i)).toBeInTheDocument();

    // Create question on remaining open item (DEBT-002)
    const qButtons = screen.getAllByRole('button', { name: /Create question/i });
    await user.click(qButtons[1]);
    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        '/api/projects/p-debt/debt/DEBT-002/question',
        expect.objectContaining({ method: 'POST' })
      );
    });
  });

  it('renders /project/:id/questions with 3-item Blocking cap, Copy for client, and Merge reply preloaded on /versions', async () => {
    const user = userEvent.setup();
    const qsList = [
      {
        id: 'Q-001',
        debt_id: 'DEBT-001',
        debt_decision: 'Launch date',
        priority: 'blocking',
        category: 'Deadline',
        question: 'What exact launch date do you need?',
        status: 'open',
      },
      {
        id: 'Q-002',
        debt_id: 'DEBT-002',
        debt_decision: 'Budget range',
        priority: 'blocking',
        category: 'Budget',
        question: 'What is your target budget range?',
        status: 'open',
      },
      {
        id: 'Q-003',
        debt_id: 'DEBT-003',
        debt_decision: 'Core deliverable',
        priority: 'blocking',
        category: 'Scope and Features',
        question: 'Is this a responsive website or native app?',
        status: 'open',
      },
      {
        id: 'Q-004',
        debt_id: 'DEBT-004',
        debt_decision: 'Payment gateway',
        priority: 'blocking',
        category: 'Technical and Hosting',
        question: 'Which payment gateway should we integrate?',
        status: 'open',
      },
      {
        id: 'Q-005',
        debt_id: 'DEBT-005',
        debt_decision: 'Design references',
        priority: 'important',
        category: 'Content and Assets',
        question: 'Can you share 2-3 reference websites?',
        status: 'open',
      },
    ];

    const baseProject = {
      id: 'p-qs',
      name: 'Questions Store',
      client_name: 'Riya',
      readiness_score: 40,
      readiness_verdict: 'RED',
      readiness_data: { overall_score: 40, verdict: 'RED', pillars: [] },
      debt_items: [
        { id: 'DEBT-001', decision: 'Launch date', priority: 'blocking', status: 'open' },
      ],
      questions: qsList,
    };

    globalThis.fetch = vi.fn((url, opts) => {
      if (url.includes('/api/projects/p-qs/questions/generate') && opts?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              mode: 'rule_based',
              notice: 'Questions regenerated cleanly.',
              questions: qsList,
              project: baseProject,
            }),
        });
      }
      if (url.endsWith('/api/projects/p-qs/questions')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              project_id: 'p-qs',
              counts: { blocking: 4, important: 1, nice_to_know: 0, open: 5, total: 5 },
              questions: qsList,
              project: baseProject,
            }),
        });
      }
      if (url.includes('/api/projects/p-qs/versions')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () => Promise.resolve([]),
        });
      }
      if (url.includes('/api/projects/p-qs/links')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () => Promise.resolve({ links: [] }),
        });
      }
      if (url.includes('/api/projects/p-qs')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () => Promise.resolve(baseProject),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: () => Promise.resolve({}),
      });
    });

    render(
      <MemoryRouter initialEntries={['/project/p-qs/questions']}>
        <Routes>
          <Route path="/project/:id/questions" element={<QuestionsPage />} />
          <Route path="/project/:id/versions" element={<VersionsPage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('What exact launch date do you need?')).toBeInTheDocument();
    });

    // Only 3 Blocking questions visible initially; 4th is behind "Show 1 more"
    expect(screen.queryByText('Which payment gateway should we integrate?')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Show 1 more Blocking question/i }));
    expect(screen.getByText('Which payment gateway should we integrate?')).toBeInTheDocument();

    // Regenerate questions button triggers POST /generate
    await user.click(screen.getByRole('button', { name: /Regenerate questions/i }));
    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        '/api/projects/p-qs/questions/generate',
        expect.objectContaining({ method: 'POST' })
      );
    });

    // Copy for client: WhatsApp -> Email toggle & wa.me link
    const waLink = screen.getByRole('link', { name: /Open WhatsApp/i });
    expect(waLink.getAttribute('href')).toContain('https://wa.me/?text=');
    await user.click(screen.getByRole('button', { name: /^Email$/i }));
    expect(screen.getByLabelText(/Formatted client message preview/i).textContent).toContain('Subject: Quick questions');

    // Paste reply and click Merge reply -> navigates to /project/p-qs/versions with preloaded reply
    await user.type(screen.getByLabelText(/Paste client reply/i), 'Launch on 20 April, budget Rs 65,000.');
    await user.click(screen.getByRole('button', { name: /Merge reply/i }));

    await waitFor(() => {
      expect(screen.getByDisplayValue('Launch on 20 April, budget Rs 65,000.')).toBeInTheDocument();
    });
  });

  it('renders /project/:id/readiness with pillars, blockers, sparkline, and live what-if simulator', async () => {
    const user = userEvent.setup();

    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/projects/p-rd/readiness')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              project_id: 'p-rd',
              project_name: 'Readiness Store',
              readiness: {
                overall_score: 40,
                verdict: 'RED',
                verdict_headline: 'Do not start',
                pillars: [
                  { key: 'scope_deliverables', label: 'Scope and Deliverables', weight: 30, value: 0.5, weighted_score: 15, confirmed_count: 1, unclear_count: 1, missing_count: 0 },
                  { key: 'deadline_milestones', label: 'Deadline and Milestones', weight: 25, value: 0.5, weighted_score: 12.5, confirmed_count: 0, unclear_count: 1, missing_count: 0 },
                  { key: 'content_assets', label: 'Content and Assets', weight: 20, value: 0, weighted_score: 0, confirmed_count: 0, unclear_count: 0, missing_count: 1 },
                  { key: 'technical_hosting', label: 'Technical and Hosting', weight: 15, value: 0.5, weighted_score: 7.5, confirmed_count: 0, unclear_count: 1, missing_count: 0 },
                  { key: 'budget_commercials', label: 'Budget and Commercials', weight: 10, value: 0.5, weighted_score: 5, confirmed_count: 0, unclear_count: 1, missing_count: 0 },
                ],
              },
              critical_blockers: [
                {
                  id: 'REQ-002',
                  title: 'Unconfirmed critical item: Deadline',
                  severity: 'RED',
                  type: 'critical_unclear',
                  reason: 'Deadline is unclear ("soon").',
                  link: '/project/p-rd/debt',
                  link_label: 'Resolve in Debt Tracker',
                },
              ],
              why_verdict: ['Rule 1 (RED): Score S = 40.0 is below 45.'],
              how_to_reach_green: {
                minimum_steps: [
                  {
                    requirement_id: 'REQ-002',
                    title: 'Deadline',
                    question: 'What exact launch date do you need?',
                    points_gain: 12.5,
                    projected_score: 52.5,
                    projected_verdict: 'AMBER',
                    unlocks_critical: 'Deadline',
                  },
                ],
              },
              score_history: [
                { version_number: 1, score: 40, verdict: 'RED', change_summary: 'Initial' },
                { version_number: 2, score: 77.5, verdict: 'AMBER', change_summary: 'Reply 1' },
                { version_number: 3, score: 92.5, verdict: 'GREEN', change_summary: 'Reply 2' },
              ],
              requirements: [
                { requirement_id: 'REQ-001', slot_key: 'core_deliverable', category: 'Deliverables', title: 'Website', status: 'confirmed' },
                { requirement_id: 'REQ-001B', slot_key: 'core_features', category: 'Scope and Features', title: 'Core Features', status: 'unclear' },
                { requirement_id: 'REQ-002', slot_key: 'target_deadline', category: 'Deadline', title: 'Target Deadline', status: 'unclear' },
                { requirement_id: 'REQ-003', slot_key: 'content_assets', category: 'Content and Assets', title: 'Product Photos', status: 'missing' },
                { requirement_id: 'REQ-004', slot_key: 'technical_requirements', category: 'Technical Requirements', title: 'Payment Gateway', status: 'unclear' },
                { requirement_id: 'REQ-005', slot_key: 'budget', category: 'Budget', title: 'Budget', status: 'unclear' },
              ],
              debt_items: [],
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

    render(
      <MemoryRouter initialEntries={['/project/p-rd/readiness']}>
        <Routes>
          <Route path="/project/:id/readiness" element={<ReadinessPage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId('hero-readiness-score')).toHaveTextContent('40');
    });

    expect(screen.getByText('Do not start')).toBeInTheDocument();
    expect(screen.getByText('0.5 = 15 / 30')).toBeInTheDocument();
    expect(screen.getByText('0 = 0 / 20')).toBeInTheDocument();
    expect(screen.getByText(/Rule 1 \(RED\): Score S = 40\.0 is below 45\./i)).toBeInTheDocument();
    expect(screen.getByText(/Unconfirmed critical item: Deadline/i)).toBeInTheDocument();
    expect(screen.getByText(/v3: 92\.5 \(GREEN\)/i)).toBeInTheDocument();

    // What-if toggle: resolve Deadline (+12.5 -> 52.5) and Content (+20 -> 72.5)
    await user.click(screen.getByLabelText(/Target Deadline/i));
    expect(screen.getByTestId('hero-readiness-score')).toHaveTextContent('52.5');
    expect(screen.getByText(/Clarify before locking scope/i)).toBeInTheDocument();
  });

  it('renders /project/:id/versions timeline, sample reply merge diff, contradiction review, compare, and restore', async () => {
    const user = userEvent.setup();
    const versionsList = [
      {
        id: 'ver-2',
        version_number: 2,
        change_summary: 'Reply 1 merged: +4 confirmed',
        change_reason: 'Merged Reply 1',
        created_at: new Date().toISOString(),
        snapshot: {
          readiness_score: 77.5,
          readiness_verdict: 'AMBER',
          requirements: [
            { requirement_id: 'REQ-001', title: 'Budget', status: 'confirmed', statement: 'Rs 60,000', evidence_quote: 'budget Rs 60,000', source_message_id: 'REPLY-001' },
          ],
        },
      },
      {
        id: 'ver-1',
        version_number: 1,
        change_summary: 'Initial brief analysis',
        change_reason: 'Created',
        created_at: new Date().toISOString(),
        snapshot: {
          readiness_score: 40,
          readiness_verdict: 'RED',
          requirements: [
            { requirement_id: 'REQ-001', title: 'Budget', status: 'unclear', statement: 'Reasonable budget' },
          ],
        },
      },
    ];

    const projObj = {
      id: 'p-ver',
      name: 'Version Store',
      readiness_score: 77.5,
      readiness_verdict: 'AMBER',
      replies: [{ id: 'r1', message_id: 'REPLY-001', cleaned_text: 'Launch 15 Jan' }],
      requirements: [],
    };

    globalThis.fetch = vi.fn((url, opts) => {
      if (url.includes('/api/projects/p-ver/merge-reply') && opts?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              project_id: 'p-ver',
              source_message_id: 'REPLY-002',
              cleaned_reply: 'Budget changed to Rs 90,000.',
              mode: 'rule_based',
              mode_notice: 'Rule-based mode',
              contradictions_detected: 1,
              current_readiness: { overall_score: 77.5, verdict: 'AMBER' },
              proposed_readiness: { overall_score: 77.5, verdict: 'RED' },
              diff_items: [
                {
                  diff_id: 'DIFF-001',
                  change_type: 'contradiction',
                  title: 'Budget',
                  before_status: 'confirmed',
                  before_statement: 'Budget Rs 60,000',
                  before_quote: 'budget Rs 60,000',
                  after_status: 'pending_review',
                  after_statement: 'Budget Rs 90,000',
                  evidence_quote: 'Budget changed to Rs 90,000',
                  source_message_id: 'REPLY-002',
                  is_contradiction: true,
                },
              ],
            }),
        });
      }
      if (url.includes('/api/projects/p-ver/versions/1/restore') && opts?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              restored_from_version: 1,
              new_version_number: 3,
              project: projObj,
              versions: versionsList,
            }),
        });
      }
      if (url.includes('/api/projects/p-ver/versions')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () => Promise.resolve(versionsList),
        });
      }
      if (url.includes('/api/projects/p-ver')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () => Promise.resolve(projObj),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: () => Promise.resolve({}),
      });
    });

    render(
      <MemoryRouter initialEntries={['/project/p-ver/versions']}>
        <Routes>
          <Route path="/project/:id/versions" element={<VersionsPage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Reply 1 merged: +4 confirmed')).toBeInTheDocument();
    });

    // Try sample reply populates textarea, Analyse reply calls POST /merge-reply and shows contradiction card
    await user.click(screen.getByRole('button', { name: /Try sample reply/i }));
    expect(screen.getByLabelText(/Client reply message/i).value).toContain('reference sites');

    await user.click(screen.getByRole('button', { name: /Analyse reply/i }));
    await waitFor(() => {
      expect(screen.getByText(/Possible contradiction, please review/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Keep old/i)).toBeInTheDocument();
    expect(screen.getByText(/Use new/i)).toBeInTheDocument();
    expect(screen.getByText(/Mark as To be confirmed/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Apply as new version/i })).toBeInTheDocument();

    // Switch to Compare tab -> displays Unclear -> Confirmed diff
    await user.click(screen.getByRole('tab', { name: /Compare Versions/i }));
    expect(screen.getByText(/Unclear → Confirmed/i)).toBeInTheDocument();

    // Restore v1 from timeline
    await user.click(screen.getByRole('button', { name: /Restore this version/i }));
    await waitFor(() => {
      expect(globalThis.fetch).toHaveBeenCalledWith(
        '/api/projects/p-ver/versions/1/restore',
        expect.objectContaining({ method: 'POST' })
      );
    });
  });

  it('renders /project/:id/export A4 preview, options toggles, share link, and /share/:token Confirm flow', async () => {
    const user = userEvent.setup();
    const docStub = {
      header: {
        project_title: 'Clothing Brief',
        client_name: 'Riya',
        date: '2026-12-06',
        version_number: 2,
        readiness_score: 77.5,
        readiness_verdict: 'AMBER',
        template: 'full_brief',
      },
      confirmed_scope: [
        {
          id: 'REQ-001',
          title: 'E-commerce Website',
          category: 'Deliverables',
          statement: 'Online clothing store',
          provenance_label: 'Client said',
          evidence_quote: 'modern e-commerce website for our clothing brand',
          source_message_id: 'MSG-001',
        },
      ],
      approved_suggestions: [
        {
          id: 'SUG-001',
          title: 'Admin Dashboard',
          category: 'Scope and Features',
          statement: 'Admin portal for orders',
          label: 'Added by builder, approved',
        },
      ],
      pending_items: [
        {
          id: 'REQ-006',
          title: 'Domain & Hosting',
          status: 'missing',
          priority: 'important',
          statement: 'Missing hosting details',
        },
      ],
      open_decisions: [
        {
          id: 'DEBT-001',
          decision: 'Domain and hosting',
          priority: 'important',
          blocks: ['Deployment'],
        },
      ],
      readiness_summary: {
        overall_score: 77.5,
        verdict: 'AMBER',
        verdict_headline: 'Clarify before locking scope',
        pillars: [],
      },
      version_history: [],
      client_approval: {
        status: 'not_sent',
        status_label: 'Not sent',
        client_name: 'Riya',
        responded_at: '',
        comment: '',
      },
    };

    globalThis.fetch = vi.fn((url, opts) => {
      if (url.includes('/api/projects/p-exp/versions')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve([
              { id: 'v2', version_number: 2, change_summary: 'Reply 1 merged' },
              { id: 'v1', version_number: 1, change_summary: 'Initial' },
            ]),
        });
      }
      if (url.includes('/api/projects/p-exp/export/preview')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              project_id: 'p-exp',
              document: docStub,
              markdown: '# Clothing Brief\n\nConfirmed Scope...',
            }),
        });
      }
      if (url.includes('/api/projects/p-exp/share-link') && opts?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              token: 'tok-abc123',
              share_path: '/share/tok-abc123',
              status: 'awaiting',
            }),
        });
      }
      if (url.includes('/api/projects/p-exp')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              id: 'p-exp',
              name: 'Clothing Brief',
              client_name: 'Riya',
              readiness_score: 77.5,
              readiness_verdict: 'AMBER',
            }),
        });
      }
      if (url.includes('/api/share/tok-abc123/respond') && opts?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              token: 'tok-abc123',
              status: 'confirmed',
              responded_at: '2026-12-06T23:20:00Z',
              document: {
                ...docStub,
                client_approval: {
                  status: 'confirmed',
                  status_label: 'Confirmed',
                  client_name: 'Riya',
                  responded_at: '2026-12-06T23:20:00Z',
                  comment: 'Looks great',
                },
              },
            }),
        });
      }
      if (url.includes('/api/share/tok-abc123')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              token: 'tok-abc123',
              document: {
                ...docStub,
                client_approval: {
                  status: 'awaiting',
                  status_label: 'Awaiting',
                  client_name: 'Riya',
                  responded_at: '',
                },
              },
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

    const firstRender = render(
      <MemoryRouter initialEntries={['/project/p-exp/export']}>
        <Routes>
          <Route path="/project/:id/export" element={<ExportPage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByLabelText('A4 Brief Preview')).toBeInTheDocument();
    });

    expect(screen.getByText('Added by builder, approved')).toBeInTheDocument();
    expect(screen.getByText('Client said')).toBeInTheDocument();
    expect(screen.getByTestId('brief-approval-status')).toHaveTextContent('Not sent');

    await user.click(screen.getByRole('button', { name: /Generate client confirmation link/i }));
    await waitFor(() => {
      expect(screen.getByText(/\/share\/tok-abc123/i)).toBeInTheDocument();
    });

    firstRender.unmount();

    // Render public /share/:token page and click Confirm
    render(
      <MemoryRouter initialEntries={['/share/tok-abc123']}>
        <Routes>
          <Route path="/share/:token" element={<SharePage />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Confirm$/i })).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: /^Confirm$/i }));

    await waitFor(() => {
      expect(screen.getByTestId('brief-approval-status')).toHaveTextContent('Confirmed');
    });
  });

  it('renders /settings 6 vertical tabs, instant theme toggle, AI connection test, weight sum guard, and delete modal', async () => {
    const user = userEvent.setup();
    let storedSettings = {
      profile_name: 'Hari Priya',
      profile_role: 'Freelancer',
      default_domain: 'Website',
      theme: 'dark',
      accent_color: 'blue',
      density: 'comfortable',
      analysis_mode_pref: 'ai',
      groq_model: 'openai/gpt-oss-120b',
      has_api_key: false,
      api_key_source: 'none',
      api_key_masked: '',
      larger_text: false,
      reduced_motion: false,
      high_contrast: false,
      always_show_status_text: true,
      auto_redact_pii: true,
      custom_weights_enabled: false,
      pillar_weights: {
        scope_deliverables: 30,
        deadline_milestones: 25,
        content_assets: 20,
        technical_hosting: 15,
        budget_commercials: 10,
      },
      pillar_labels: {
        scope_deliverables: 'Scope and Deliverables',
        deadline_milestones: 'Deadline and Milestones',
        content_assets: 'Content and Assets',
        technical_hosting: 'Technical and Hosting',
        budget_commercials: 'Budget and Commercials',
      },
      default_weights: {
        scope_deliverables: 30,
        deadline_milestones: 25,
        content_assets: 20,
        technical_hosting: 15,
        budget_commercials: 10,
      },
    };

    globalThis.fetch = vi.fn((url, opts) => {
      if (url.includes('/api/settings/test-connection') && opts?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () => Promise.resolve({ ok: true, message: 'Connected successfully to Groq.' }),
        });
      }
      if (url.includes('/api/settings/projects') && opts?.method === 'DELETE') {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () => Promise.resolve({ deleted_projects: 2 }),
        });
      }
      if (url.endsWith('/api/settings') && opts?.method === 'PUT') {
        const patch = JSON.parse(opts.body);
        storedSettings = { ...storedSettings, ...patch };
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () => Promise.resolve(storedSettings),
        });
      }
      if (url.endsWith('/api/settings')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () => Promise.resolve(storedSettings),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: () => Promise.resolve({}),
      });
    });

    render(
      <SettingsProvider>
        <MemoryRouter initialEntries={['/settings']}>
          <Routes>
            <Route path="/settings" element={<SettingsPage />} />
          </Routes>
        </MemoryRouter>
      </SettingsProvider>
    );

    await waitFor(() => {
      expect(screen.getByDisplayValue('Hari Priya')).toBeInTheDocument();
    });

    // Appearance -> Light / Dark / System theme updates html[data-theme] and classes immediately
    await user.click(screen.getByRole('tab', { name: /Appearance/i }));
    await user.click(screen.getByRole('button', { name: /^Light$/i }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.classList.contains('light')).toBe(true);
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    await user.click(screen.getByRole('button', { name: /^Dark$/i }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.classList.contains('light')).toBe(false);

    await user.click(screen.getByRole('button', { name: /^System$/i }));
    expect(['light', 'dark']).toContain(document.documentElement.dataset.theme);

    // AI & Mode -> Test connection button
    await user.click(screen.getByRole('tab', { name: /AI & Mode/i }));
    await user.click(screen.getByRole('button', { name: /Test connection/i }));
    await waitFor(() => {
      expect(screen.getByText(/Connected successfully to Groq\./i)).toBeInTheDocument();
    });

    // Accessibility -> keyboard shortcut cheatsheet
    await user.click(screen.getByRole('tab', { name: /Accessibility/i }));
    expect(screen.getByText(/Keyboard Shortcut Cheatsheet/i)).toBeInTheDocument();

    // Scoring -> Advanced: edit weights + sum check
    await user.click(screen.getByRole('tab', { name: /Scoring/i }));
    await user.click(screen.getByLabelText(/Advanced: edit weights/i));
    expect(screen.getByText(/Total sum: 100 \/ 100/i)).toBeInTheDocument();

    // Privacy & Data -> Delete all projects opens confirmation modal
    await user.click(screen.getByRole('tab', { name: /Privacy & Data/i }));
    await user.click(screen.getByRole('button', { name: /Delete all projects/i }));
    expect(screen.getByRole('dialog', { name: /Confirm delete all projects/i })).toBeInTheDocument();
  });

  it('renders AppLayout sidebar disabled tooltips without project, /projects table, /briefs directory, and 404 page', async () => {
    localStorage.clear();
    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/briefs')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () =>
            Promise.resolve({
              briefs: [
                {
                  project_id: 'p-1',
                  project_name: 'Clothing Brand Storefront',
                  client_name: 'Riya Kapoor',
                  version_number: 2,
                  readiness_score: 77.5,
                  readiness_verdict: 'AMBER',
                  confirmed_count: 5,
                  approved_suggestions_count: 1,
                  pending_count: 2,
                  approval_label: 'Awaiting',
                },
              ],
            }),
        });
      }
      if (url.includes('/api/projects')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () => Promise.resolve([]),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: () => Promise.resolve({}),
      });
    });

    const pRender = render(
      <SettingsProvider>
        <ProjectProvider>
          <MemoryRouter initialEntries={['/projects']}>
            <Routes>
              <Route path="/projects" element={<ProjectsPage />} />
            </Routes>
          </MemoryRouter>
        </ProjectProvider>
      </SettingsProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/No matching projects found/i)).toBeInTheDocument();
    });
    // Project-scoped sidebar links disabled with tooltip "Open a project first"
    const wsDisabled = screen.getByRole('button', { name: /^Brief Workspace$/i });
    expect(wsDisabled).toBeDisabled();
    expect(wsDisabled).toHaveAttribute('title', 'Open a project first');
    pRender.unmount();

    // Render /briefs
    const bRender = render(
      <SettingsProvider>
        <ProjectProvider>
          <MemoryRouter initialEntries={['/briefs']}>
            <Routes>
              <Route path="/briefs" element={<BriefsPage />} />
            </Routes>
          </MemoryRouter>
        </ProjectProvider>
      </SettingsProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Clothing Brand Storefront')).toBeInTheDocument();
    });
    expect(screen.getByText(/5 Confirmed/i)).toBeInTheDocument();
    bRender.unmount();

    // Render 404 NotFoundPage
    render(
      <MemoryRouter>
        <NotFoundPage />
      </MemoryRouter>
    );
    expect(screen.getByText(/404 Error/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Page Not Found/i })).toBeInTheDocument();
  });

  it('mounts AppRoutes cleanly across all 15 required routes including project stepper and 404', async () => {
    const sampleProj = {
      id: 'p-1',
      name: 'Clothing Brand Storefront',
      client_name: 'Riya Kapoor',
      category: 'Website',
      readiness_score: 77.5,
      readiness_verdict: 'AMBER',
      readiness_data: {
        overall_score: 77.5,
        verdict: 'AMBER',
        verdict_headline: 'Clarify before locking scope',
        pillars: [],
      },
      cleaned_messages: [{ message_id: 'MSG-001', cleaned_text: 'Clothing website launch 15 Jan' }],
      requirements: [
        { requirement_id: 'REQ-001', title: 'E-commerce Website', category: 'Deliverables', statement: 'Online store', status: 'confirmed', provenance: 'client_said', evidence_quote: 'Clothing website', substring_verified: true, semantic_verified: 'supported' },
      ],
      ai_suggestions: [],
      debt_items: [],
      questions: [],
      replies: [{ id: 'r1', message_id: 'REPLY-001', cleaned_text: 'Launch 15 Jan' }],
      brief: {},
      pipeline_stats: { rejected_claims: [] },
    };

    globalThis.fetch = vi.fn((url) => {
      const jsonOk = (data) =>
        Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: () => Promise.resolve(data),
        });
      if (url.includes('/api/dashboard/summary')) {
        return jsonOk({ counts: { total: 1, awaiting_clarification: 1, ready_to_start: 0 }, distribution: { RED: 0, AMBER: 1, GREEN: 0 }, recent_activity: [] });
      }
      if (url.includes('/api/settings')) {
        return jsonOk({
          profile_name: '', profile_role: 'Freelancer', default_domain: 'Website',
          theme: 'dark', accent_color: 'blue', density: 'comfortable', analysis_mode_pref: 'demo',
          groq_model: 'openai/gpt-oss-120b', has_api_key: false, larger_text: false, reduced_motion: false,
          high_contrast: false, always_show_status_text: true, auto_redact_pii: true,
          custom_weights_enabled: false,
          pillar_weights: { scope_deliverables: 30, deadline_milestones: 25, content_assets: 20, technical_hosting: 15, budget_commercials: 10 },
          pillar_labels: { scope_deliverables: 'Scope and Deliverables', deadline_milestones: 'Deadline and Milestones', content_assets: 'Content and Assets', technical_hosting: 'Technical and Hosting', budget_commercials: 'Budget and Commercials' },
          default_weights: { scope_deliverables: 30, deadline_milestones: 25, content_assets: 20, technical_hosting: 15, budget_commercials: 10 },
        });
      }
      if (url.includes('/api/briefs')) return jsonOk({ briefs: [{ project_id: 'p-1', project_name: 'Clothing Brand Storefront', version_number: 2, readiness_score: 77.5, readiness_verdict: 'AMBER', confirmed_count: 1, approved_suggestions_count: 0, pending_count: 0, approval_label: 'Not sent' }] });
      if (url.includes('/api/projects/p-1/readiness')) {
        return jsonOk({
          project_id: 'p-1', project_name: 'Clothing Brand Storefront',
          readiness: { overall_score: 77.5, verdict: 'AMBER', verdict_headline: 'Clarify before locking scope', pillars: [] },
          critical_blockers: [], why_verdict: ['Rule 3 (AMBER)'], how_to_reach_green: { minimum_steps: [] },
          score_history: [{ version_number: 1, score: 40, verdict: 'RED' }, { version_number: 2, score: 77.5, verdict: 'AMBER' }],
          requirements: sampleProj.requirements, debt_items: [],
        });
      }
      if (url.includes('/api/projects/p-1/debt')) return jsonOk({ summary: { total: 0, open: 0, resolved: 0, by_priority: { blocking: 0, important: 0, nice_to_know: 0 }, blocked_activities: [] }, items: [] });
      if (url.includes('/api/projects/p-1/questions')) return jsonOk({ counts: { open: 0, total: 0, blocking: 0, important: 0, nice_to_know: 0 }, questions: [], project: sampleProj });
      if (url.includes('/api/projects/p-1/versions')) return jsonOk([{ id: 'v2', version_number: 2, change_summary: 'Reply 1 merged', change_reason: 'Reply 1', snapshot: sampleProj }]);
      if (url.includes('/api/projects/p-1/export/preview')) return jsonOk({ project_id: 'p-1', document: { header: { project_title: 'Clothing Brand Storefront', client_name: 'Riya Kapoor', date: '2026-12-06', version_number: 2, readiness_score: 77.5, readiness_verdict: 'AMBER' }, confirmed_scope: [], approved_suggestions: [], pending_items: [], open_decisions: [], client_approval: { status: 'not_sent', status_label: 'Not sent' } }, markdown: '# Brief' });
      if (url.includes('/api/projects/p-1/links')) return jsonOk({ links: [] });
      if (url.includes('/api/demo/presets')) return jsonOk({ presets: [] });
      if (url.includes('/api/demo/analyze')) {
        return jsonOk({
          mode: 'sample_data',
          mode_notice: 'Sample data preset',
          cleaned_messages: [{ message_id: 'MSG-001', cleaned_text: 'Sample' }],
          requirements: [],
          ai_suggestions: [],
          unverified_assumptions: [],
          debt_items: [],
          questions: [],
          readiness: { overall_score: 40, verdict: 'RED', verdict_headline: 'Do not start', pillars: [], reasons: [], next_actions: [] },
          sources: { 'MSG-001': 'Sample' },
        });
      }
      if (url.includes('/api/projects/p-1')) return jsonOk(sampleProj);
      if (url.includes('/api/projects')) return jsonOk([sampleProj]);
      if (url.includes('/api/mode')) return jsonOk({ mode: 'rule_based', notice: 'Rule-based' });
      return jsonOk({});
    });

    const routeChecks = [
      ['/', /Never build on an assumption again/i],
      ['/dashboard', /Dashboard/i],
      ['/projects', /All Projects/i],
      ['/new', /Paste client messages/i],
      ['/project/p-1/workspace', /Original Client Message/i],
      ['/project/p-1/firewall', /Assumption Firewall/i],
      ['/project/p-1/debt', /Assumption Debt/i],
      ['/project/p-1/questions', /Client Clarification Questions/i],
      ['/project/p-1/reply', /Versions & Reply Merge/i],
      ['/project/p-1/readiness', /Readiness Gate/i],
      ['/briefs', /Final Briefs/i],
      ['/project/p-1/versions', /Version Timeline/i],
      ['/project/p-1/export', /Brief Export/i],
      ['/settings', /Scoring/i],
      ['/no-such-route-404', /Page Not Found/i],
    ];

    for (const [path, pattern] of routeChecks) {
      const { unmount } = render(
        <SettingsProvider>
          <ProjectProvider>
            <MemoryRouter initialEntries={[path]}>
              <AppRoutes />
            </MemoryRouter>
          </ProjectProvider>
        </SettingsProvider>
      );
      await waitFor(() => {
        expect(screen.getAllByText(pattern).length).toBeGreaterThanOrEqual(1);
      });
      unmount();
    }
  });
});
