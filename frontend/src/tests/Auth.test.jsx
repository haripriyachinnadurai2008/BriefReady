import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../App';
import { AuthProvider } from '../context/AuthContext';
import { SettingsProvider } from '../context/SettingsContext';
import { ProjectProvider } from '../context/ProjectContext';
import { SettingsPage } from '../pages/SettingsPage';

function jsonResponse(body, status = 200) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: () => Promise.resolve(body),
  });
}

function renderWithAuth(initialEntries = ['/login'], initialAuth = null) {
  return render(
    <AuthProvider initialAuth={initialAuth}>
      <SettingsProvider>
        <ProjectProvider>
          <MemoryRouter initialEntries={initialEntries}>
            <AppRoutes />
          </MemoryRouter>
        </ProjectProvider>
      </SettingsProvider>
    </AuthProvider>
  );
}

describe('BriefReady Authentication UI & Route Guards', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('validates /login form, handles wrong credentials, and supports Demo User login', async () => {
    globalThis.fetch = vi.fn((url, opts) => {
      if (url.includes('/api/auth/login')) {
        return jsonResponse({ detail: 'Invalid email or password' }, 401);
      }
      if (url.includes('/api/auth/demo-login')) {
        return jsonResponse({
          access_token: 'demo-jwt',
          token_type: 'bearer',
          expires_in_seconds: 86400,
          user: { id: 'u-demo', name: 'Demo User', email: 'demo@briefready.app', role: 'Freelancer' },
          demo_project_id: 'proj-demo-1',
        });
      }
      if (url.includes('/api/projects/proj-demo-1')) {
        return jsonResponse({
          id: 'proj-demo-1',
          name: 'Clothing Brand Storefront',
          category: 'Website',
          raw_message: 'Sample clothing store',
          cleaned_messages: [],
          requirements: [],
          ai_suggestions: [],
          unverified_assumptions: [],
          debt_items: [],
          questions: [],
          replies: [],
          readiness_score: 77.5,
          readiness_verdict: 'AMBER',
        });
      }
      if (url.includes('/api/projects')) return jsonResponse([]);
      if (url.includes('/api/settings')) return jsonResponse({ theme: 'dark' });
      if (url.includes('/api/mode')) return jsonResponse({ mode: 'rule_based', notice: 'Rule mode' });
      return jsonResponse({});
    });

    renderWithAuth(['/login']);

    // Submit empty form -> inline validation errors
    fireEvent.click(screen.getByRole('button', { name: /^Log in$/i }));
    expect(await screen.findByText(/Please enter a valid email address\./i)).toBeInTheDocument();
    expect(screen.getByText(/Please enter your password\./i)).toBeInTheDocument();

    // Password toggle works
    const pwInput = screen.getByLabelText(/^Password$/i);
    expect(pwInput).toHaveAttribute('type', 'password');
    fireEvent.click(screen.getByRole('button', { name: /Show password/i }));
    expect(pwInput).toHaveAttribute('type', 'text');

    // Wrong credentials -> backend generic message
    fireEvent.change(screen.getByLabelText(/Email address/i), { target: { value: 'a@b.com' } });
    fireEvent.change(pwInput, { target: { value: 'Wrong1234' } });
    fireEvent.click(screen.getByRole('button', { name: /^Log in$/i }));
    expect(await screen.findByText(/Invalid email or password/i)).toBeInTheDocument();

    // Demo login redirects to seeded project workspace
    fireEvent.click(screen.getByRole('button', { name: /Continue as Demo User/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Clothing Brand Storefront/i })).toBeInTheDocument();
    });
  });

  it('validates /signup password rules, duplicate email, and creates account', async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/auth/signup')) {
        callCount += 1;
        if (callCount === 1) {
          return jsonResponse({ detail: 'An account with this email is already registered.' }, 409);
        }
        return jsonResponse(
          {
            access_token: 'new-jwt',
            token_type: 'bearer',
            expires_in_seconds: 86400,
            user: { id: 'u-1', name: 'Priya', email: 'priya@studio.dev', role: 'Agency' },
          },
          201
        );
      }
      if (url.includes('/api/dashboard/summary')) {
        return jsonResponse({
          total_projects: 0,
          awaiting_clarification: 0,
          ready_to_start: 0,
          distribution: { RED: 0, AMBER: 0, GREEN: 0 },
          recent_activity: [],
        });
      }
      if (url.includes('/api/projects')) return jsonResponse([]);
      if (url.includes('/api/settings')) return jsonResponse({ theme: 'dark' });
      if (url.includes('/api/mode')) return jsonResponse({ mode: 'rule_based', notice: 'Rule mode' });
      return jsonResponse({});
    });

    renderWithAuth(['/signup']);

    fireEvent.change(screen.getByLabelText(/Full name/i), { target: { value: 'Priya' } });
    fireEvent.change(screen.getByLabelText(/Email address/i), { target: { value: 'priya@studio.dev' } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: 'weak' } });
    fireEvent.change(screen.getByLabelText(/^Confirm password$/i), { target: { value: 'mismatch' } });
    fireEvent.click(screen.getByRole('button', { name: /Create account/i }));

    expect(
      await screen.findByText(/Password must be at least 8 characters and include a letter and a number\./i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Passwords do not match\./i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: 'StrongPass1' } });
    fireEvent.change(screen.getByLabelText(/^Confirm password$/i), { target: { value: 'StrongPass1' } });
    fireEvent.change(screen.getByLabelText(/Role/i), { target: { value: 'Agency' } });

    // First attempt returns 409 duplicate
    fireEvent.click(screen.getByRole('button', { name: /Create account/i }));
    expect(await screen.findByText(/already registered/i)).toBeInTheDocument();

    // Second attempt succeeds and enters Dashboard
    fireEvent.click(screen.getByRole('button', { name: /Create account/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Dashboard/i })).toBeInTheDocument();
    });
  });

  it('redirects logged-out /dashboard to /login, returns after login, and supports top-bar logout', async () => {
    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/auth/login')) {
        return jsonResponse({
          access_token: 'valid-jwt',
          token_type: 'bearer',
          expires_in_seconds: 86400,
          user: { id: 'u-1', name: 'Akash K', email: 'akash@studio.dev', role: 'Freelancer' },
        });
      }
      if (url.includes('/api/auth/logout')) return jsonResponse({ ok: true });
      if (url.includes('/api/dashboard/summary')) {
        return jsonResponse({
          total_projects: 1,
          awaiting_clarification: 1,
          ready_to_start: 0,
          distribution: { RED: 0, AMBER: 1, GREEN: 0 },
          recent_activity: [],
        });
      }
      if (url.includes('/api/projects')) return jsonResponse([]);
      if (url.includes('/api/settings')) return jsonResponse({ theme: 'dark' });
      if (url.includes('/api/mode')) return jsonResponse({ mode: 'rule_based', notice: 'Rule mode' });
      return jsonResponse({});
    });

    renderWithAuth(['/dashboard']);

    // Redirected to login page
    expect(await screen.findByRole('heading', { name: /Log in to BriefReady/i })).toBeInTheDocument();

    // Log in -> returned to /dashboard
    fireEvent.change(screen.getByLabelText(/Email address/i), { target: { value: 'akash@studio.dev' } });
    fireEvent.change(screen.getByLabelText(/^Password$/i), { target: { value: 'ValidPass1' } });
    fireEvent.click(screen.getByRole('button', { name: /^Log in$/i }));

    expect(await screen.findByRole('heading', { name: /Dashboard/i })).toBeInTheDocument();

    // Open top bar user menu & log out
    fireEvent.click(screen.getByRole('button', { name: /User account menu/i }));
    expect(screen.getByText('akash@studio.dev')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: /Logout/i }));

    expect(await screen.findByText(/Logged out successfully/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Log in to BriefReady/i })).toBeInTheDocument();
  });

  it('allows changing password from Settings Profile tab', async () => {
    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/auth/password')) {
        return jsonResponse({ ok: true, message: 'Password updated successfully.' });
      }
      if (url.includes('/api/settings')) return jsonResponse({ theme: 'dark' });
      if (url.includes('/api/projects')) return jsonResponse([]);
      if (url.includes('/api/mode')) return jsonResponse({ mode: 'rule_based', notice: 'Rule mode' });
      return jsonResponse({});
    });

    render(
      <AuthProvider
        initialAuth={{
          token: 'valid-jwt',
          user: { id: 'u-1', name: 'Hari Priya', email: 'hari@studio.dev', role: 'Freelancer' },
        }}
      >
        <SettingsProvider>
          <ProjectProvider>
            <MemoryRouter initialEntries={['/settings']}>
              <SettingsPage />
            </MemoryRouter>
          </ProjectProvider>
        </SettingsProvider>
      </AuthProvider>
    );

    fireEvent.change(await screen.findByLabelText(/Current password/i), {
      target: { value: 'OldPass123' },
    });
    fireEvent.change(screen.getByLabelText(/^New password$/i), {
      target: { value: 'NewPass456' },
    });
    fireEvent.change(screen.getByLabelText(/Confirm new password/i), {
      target: { value: 'NewPass456' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Update Password/i }));

    expect(await screen.findByText(/Password updated successfully\./i)).toBeInTheDocument();
  });

  it('displays Demo credentials card, copies email/password with toast, and fills login form', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    let capturedBody = null;
    globalThis.fetch = vi.fn((url, opts) => {
      if (url.includes('/api/auth/login')) {
        capturedBody = JSON.parse(opts.body);
        return jsonResponse({
          access_token: 'demo-jwt',
          token_type: 'bearer',
          expires_in_seconds: 86400,
          user: { id: 'u-demo', name: 'Demo User', email: 'demo@briefready.app', role: 'Freelancer' },
        });
      }
      if (url.includes('/api/dashboard/summary')) {
        return jsonResponse({
          total_projects: 1,
          awaiting_clarification: 1,
          ready_to_start: 0,
          distribution: { RED: 0, AMBER: 1, GREEN: 0 },
          recent_activity: [],
        });
      }
      if (url.includes('/api/projects')) return jsonResponse([]);
      if (url.includes('/api/settings')) return jsonResponse({ theme: 'dark' });
      if (url.includes('/api/mode')) return jsonResponse({ mode: 'rule_based', notice: 'Rule mode' });
      return jsonResponse({});
    });

    renderWithAuth(['/login']);

    expect(screen.getByRole('heading', { name: /Demo account \(for judges and testers\)/i })).toBeInTheDocument();
    expect(screen.getByText('demo@briefready.app')).toBeInTheDocument();
    expect(screen.getByText('Demo@1234')).toBeInTheDocument();
    expect(screen.getByText(/Demo data only\. Do not enter real client details\./i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Copy demo email/i }));
    expect(writeText).toHaveBeenCalledWith('demo@briefready.app');
    expect(await screen.findByText(/^Copied$/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Copy demo password/i }));
    expect(writeText).toHaveBeenCalledWith('Demo@1234');

    fireEvent.click(screen.getByRole('button', { name: /Fill in the form/i }));
    expect(screen.getByLabelText(/Email address/i)).toHaveValue('demo@briefready.app');
    expect(screen.getByLabelText(/^Password$/i)).toHaveValue('Demo@1234');

    fireEvent.click(screen.getByRole('button', { name: /^Log in$/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Dashboard/i })).toBeInTheDocument();
    });
    expect(capturedBody).toEqual({
      email: 'demo@briefready.app',
      password: 'Demo@1234',
      remember_me: false,
    });
  });

  it('shows a clear message instead of raw Vercel NOT_FOUND edge payload on 404 API error', async () => {
    globalThis.fetch = vi.fn((url) => {
      if (url.includes('/api/auth/demo-login')) {
        return Promise.resolve({
          ok: false,
          status: 404,
          headers: new Headers({ 'content-type': 'text/plain' }),
          text: () => Promise.resolve('The page could not be found\nNOT_FOUND\nbom1::g4hx7-123'),
        });
      }
      if (url.includes('/api/projects')) return jsonResponse([]);
      if (url.includes('/api/settings')) return jsonResponse({ theme: 'dark' });
      if (url.includes('/api/mode')) return jsonResponse({ mode: 'rule_based', notice: 'Rule mode' });
      return jsonResponse({});
    });

    renderWithAuth(['/login']);
    fireEvent.click(screen.getByRole('button', { name: /Continue as Demo User/i }));

    expect(
      await screen.findByText(/Backend API endpoint not found \(404\)/i)
    ).toBeInTheDocument();
  });
});
