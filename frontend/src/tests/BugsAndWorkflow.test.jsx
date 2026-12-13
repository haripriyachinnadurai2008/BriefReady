import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AuthProvider } from '../context/AuthContext';
import { SettingsProvider } from '../context/SettingsContext';
import { ProjectProvider } from '../context/ProjectContext';
import { NewProjectPage } from '../pages/NewProjectPage';
import { ExportTab } from '../components/project/ExportTab';
import { RequirementsTab } from '../components/project/RequirementsTab';

function jsonResponse(body, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: () => Promise.resolve(body),
  });
}

describe('Continuous Workflow & Bug Regression Frontend Integration Tests', () => {
  beforeEach(() => {
    localStorage.setItem('briefready_token', 'jwt-test-token');
  });

  it('NewProjectPage supports editable per-message preview and redacts PII across imported messages before submit', async () => {
    let submittedPayload = null;
    globalThis.fetch = vi.fn((url, opts) => {
      if (url.includes('/api/settings')) {
        return jsonResponse({ theme: 'dark', auto_redact_pii: true, analysis_mode_pref: 'ai' });
      }
      if (url.includes('/api/mode')) {
        return jsonResponse({ mode: 'rule_based', notice: 'Rule mode', providers: [] });
      }
      if (url.includes('/api/import-file')) {
        return jsonResponse({
          filename: 'chat.txt',
          source_type: 'whatsapp',
          is_multi_speaker: true,
          participants: [
            { sender: 'Meera', message_count: 1 },
            { sender: 'Aarav', message_count: 1 },
          ],
          cleaned_messages: [
            {
              message_id: 'MSG-001',
              sender: 'Meera',
              raw_timestamp: '14/06/26, 10:00 AM',
              source_type: 'whatsapp',
              raw_text: 'Contact me at meera@store.in or +91 9876543210 for clothing store.',
              cleaned_text: 'Contact me at meera@store.in or +91 9876543210 for clothing store.',
            },
            {
              message_id: 'MSG-002',
              sender: 'Aarav',
              raw_timestamp: '14/06/26, 10:02 AM',
              source_type: 'whatsapp',
              raw_text: 'Noisy extra message',
              cleaned_text: 'Noisy extra message',
            },
          ],
          extracted_text: 'Meera: Contact me at meera@store.in\nAarav: Noisy extra message',
          warnings: [],
          attachments: [],
        });
      }
      if (url.includes('/api/analyse')) {
        submittedPayload = JSON.parse(opts.body);
        return jsonResponse({ project_id: 'p-123' });
      }
      if (url.includes('/api/projects')) return jsonResponse([]);
      return jsonResponse({});
    });

    render(
      <AuthProvider initialAuth={{ token: 'jwt-test-token', user: { id: 'u1', name: 'Tester', email: 't@t.com', role: 'Freelancer' } }}>
        <SettingsProvider>
          <ProjectProvider>
            <MemoryRouter initialEntries={['/new']}>
              <NewProjectPage />
            </MemoryRouter>
          </ProjectProvider>
        </SettingsProvider>
      </AuthProvider>
    );

    fireEvent.change(screen.getByLabelText(/Project Name/i), { target: { value: 'Editable Import Store' } });
    fireEvent.change(screen.getByPlaceholderText(/Paste WhatsApp chat export/i), {
      target: { value: '[14/06/26, 10:00 AM] Meera: Contact me at meera@store.in' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Detect Speakers/i }));
    await screen.findByTestId('editable-import-preview');

    // Edit MSG-001 inline in preview and remove noisy MSG-002
    fireEvent.change(screen.getByLabelText(/Message text for MSG-001/i), {
      target: { value: 'Call meera@store.in for a 50 product clothing store.' },
    });

    fireEvent.change(screen.getByLabelText(/Assign role for Meera/i), { target: { value: 'client' } });
    fireEvent.change(screen.getByLabelText(/Assign role for Aarav/i), { target: { value: 'builder' } });

    fireEvent.click(screen.getByRole('button', { name: /Analyse Requirements/i }));

    await waitFor(() => {
      expect(submittedPayload).not.toBeNull();
    });
    // Both raw message AND imported cleaned_messages must be PII-redacted
    expect(submittedPayload.parsed_messages[0].cleaned_text).not.toContain('meera@store.in');
    expect(submittedPayload.parsed_messages[0].cleaned_text).toContain('50 product clothing store');
  });

  it('ExportTab enforces GREEN gate for 1-page signoff and sends Bearer auth headers on downloads (no 401)', async () => {
    const fetchSpy = vi.fn((url) => {
      if (url.includes('/export?format=markdown')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          text: () => Promise.resolve('# Verified Markdown Brief'),
          blob: () => Promise.resolve(new Blob(['# Verified Markdown Brief'])),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        blob: () => Promise.resolve(new Blob(['%PDF-1.4 mock'])),
      });
    });
    globalThis.fetch = fetchSpy;
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:mock');
    globalThis.URL.revokeObjectURL = vi.fn();

    const amberProj = { id: 'p-amber', name: 'Amber Store', readiness_verdict: 'AMBER' };
    const { rerender } = render(<ExportTab projectId="p-amber" project={amberProj} />);

    // AMBER MUST block Sign-Off PDF
    expect(screen.getByRole('button', { name: /Sign-Off PDF Blocked \(AMBER\)/i })).toBeDisabled();

    // Clicking Download Full Brief PDF must invoke authenticated fetch with Authorization header (not unauthenticated <a>)
    fireEvent.click(screen.getByRole('button', { name: /Download Full Brief PDF/i }));
    await waitFor(() => {
      expect(
        fetchSpy.mock.calls.some(
          ([u, opts]) => u.includes('/api/projects/p-amber/export?format=pdf') && opts?.headers?.Authorization === 'Bearer jwt-test-token'
        )
      ).toBe(true);
    });

    // GREEN unlocks authenticated Sign-Off PDF download
    rerender(<ExportTab projectId="p-amber" project={{ id: 'p-amber', name: 'Green Store', readiness_verdict: 'GREEN' }} />);
    fireEvent.click(screen.getByRole('button', { name: /Download Scope Sign-Off PDF/i }));
    await waitFor(() => {
      expect(
        fetchSpy.mock.calls.some(
          ([u, opts]) => u.includes('/api/projects/p-amber/export/signoff') && opts?.headers?.Authorization === 'Bearer jwt-test-token'
        )
      ).toBe(true);
    });
  });

  it('RequirementsTab displays SUPPORTS/CONTRADICTS, SINGLE_MODEL_VERIFIED, audit trail, and Contradicted/Request clarification actions', () => {
    const onApprove = vi.fn();
    const project = {
      id: 'p-rev',
      requirements: [
        {
          requirement_id: 'REQ-001',
          category: 'Scope and Features',
          title: 'Online Checkout',
          statement: 'Razorpay checkout',
          status: 'pending_review',
          provenance: 'client_said',
          source_message_id: 'MSG-001',
          evidence_quote: 'use Razorpay',
          substring_verified: true,
          semantic_verified: 'uncertain',
          agreement: 'single_model',
          verification_mode: 'SINGLE_MODEL_VERIFIED — checked by a single model (groq: llama)',
          checks: [
            {
              provider: 'groq',
              model: 'llama',
              verdict: 'SUPPORTED',
              display_verdict: 'SUPPORTS',
              reason: 'Client explicitly wrote use Razorpay',
              message_ids: ['MSG-001'],
              status: 'ok',
            },
          ],
          blocks: [],
        },
      ],
      cleaned_messages: [
        { message_id: 'MSG-001', sender: 'Meera', sender_role: 'client', cleaned_text: 'Please use Razorpay.', raw_text: 'Please use Razorpay.' },
      ],
      audit_log: [
        {
          audit_id: 'AUD-1',
          requirement_id: 'REQ-001',
          requirement_title: 'Online Checkout',
          message_ids: ['MSG-001'],
          mode: 'SINGLE_MODEL_VERIFIED',
          human_decision: 'pending_human_review',
          timestamp: '2026-06-12T10:00:00Z',
        },
      ],
    };

    render(<RequirementsTab project={project} onApproveAction={onApprove} />);

    expect(screen.getByText('SUPPORTS')).toBeInTheDocument();
    expect(screen.getByTestId('single-model-badge')).toHaveTextContent(/SINGLE_MODEL_VERIFIED/i);
    expect(screen.getByTestId('verification-audit-log')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Contradicted/i }));
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ action: 'contradicted', target_id: 'REQ-001' }));

    fireEvent.click(screen.getByRole('button', { name: /Request clarification/i }));
    expect(onApprove).toHaveBeenCalledWith(expect.objectContaining({ action: 'request_clarification', target_id: 'REQ-001' }));
  });
});
