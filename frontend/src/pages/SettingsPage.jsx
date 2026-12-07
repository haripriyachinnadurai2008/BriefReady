import { useEffect, useMemo, useState } from 'react';
import {
  Accessibility,
  AlertTriangle,
  Check,
  Cpu,
  Download,
  Palette,
  RotateCcw,
  Shield,
  Sliders,
  Trash2,
  User,
} from 'lucide-react';
import { AppLayout } from '../layouts/AppLayout';
import { useAuth } from '../context/AuthContext';
import { useSettings } from '../context/SettingsContext';
import { api } from '../services/api';

const TABS = [
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'ai', label: 'AI & Mode', icon: Cpu },
  { id: 'accessibility', label: 'Accessibility', icon: Accessibility },
  { id: 'privacy', label: 'Privacy & Data', icon: Shield },
  { id: 'scoring', label: 'Scoring', icon: Sliders },
];

const ACCENT_OPTIONS = [
  { id: 'blue', label: 'Blue', swatch: 'bg-blue-500' },
  { id: 'violet', label: 'Violet', swatch: 'bg-violet-500' },
  { id: 'emerald', label: 'Emerald', swatch: 'bg-emerald-500' },
  { id: 'amber', label: 'Amber', swatch: 'bg-amber-500' },
  { id: 'rose', label: 'Rose', swatch: 'bg-rose-500' },
];

const GROQ_MODELS = [
  'openai/gpt-oss-120b',
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
  'qwen/qwen3-32b',
];

const KEYBOARD_SHORTCUTS = [
  { keys: 'Tab / Shift + Tab', desc: 'Move keyboard focus cleanly between controls' },
  { keys: 'Enter / Space', desc: 'Activate focused button, checkbox, or tab' },
  { keys: 'Esc', desc: 'Close confirmation dialogs and inline drawers' },
  { keys: '/ (Dashboard)', desc: 'Focus project search filter input' },
];

export function SettingsPage() {
  const { user, setUser, isAuthenticated } = useAuth();
  const { settings, saving, updateSettings } = useSettings();
  const [activeTab, setActiveTab] = useState('profile');
  const [toast, setToast] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Profile local draft
  const [profileName, setProfileName] = useState(settings.profile_name || user?.name || '');
  const [profileRole, setProfileRole] = useState(settings.profile_role || user?.role || 'Freelancer');
  const [defaultDomain, setDefaultDomain] = useState(settings.default_domain || 'Website');

  // Password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordStatus, setPasswordStatus] = useState({ type: '', text: '' });

  // AI & Mode local draft
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [groqModel, setGroqModel] = useState(settings.groq_model || 'openai/gpt-oss-120b');
  const [testBusy, setTestBusy] = useState(false);
  const [testResult, setTestResult] = useState(null);

  // Privacy modal state
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Scoring weights state
  const [editWeightsMode, setEditWeightsMode] = useState(false);
  const [weightsDraft, setWeightsDraft] = useState(settings.pillar_weights || {});

  useEffect(() => {
    setProfileName(settings.profile_name || user?.name || '');
    setProfileRole(settings.profile_role || user?.role || 'Freelancer');
    setDefaultDomain(settings.default_domain || 'Website');
    setGroqModel(settings.groq_model || 'openai/gpt-oss-120b');
    setWeightsDraft(settings.pillar_weights || settings.default_weights);
    if (settings.custom_weights_enabled) setEditWeightsMode(true);
  }, [settings, user]);

  const notify = (msg) => {
    setErrorMsg('');
    setToast(msg);
    setTimeout(() => setToast(''), 2500);
  };

  const handleSavePatch = async (patch, msg = 'Settings saved.') => {
    setErrorMsg('');
    try {
      await updateSettings(patch);
      notify(msg);
    } catch (err) {
      setErrorMsg(err.message || 'Could not save settings.');
    }
  };

  const handleSaveProfile = async () => {
    setErrorMsg('');
    try {
      if (isAuthenticated && profileName.trim()) {
        const updatedUser = await api.updateProfile({
          name: profileName.trim(),
          role: profileRole,
        });
        setUser(updatedUser);
      }
      await updateSettings({
        profile_name: profileName,
        profile_role: profileRole,
        default_domain: defaultDomain,
      });
      notify('Profile settings saved.');
    } catch (err) {
      setErrorMsg(err.message || 'Could not save profile.');
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPasswordStatus({ type: '', text: '' });
    if (!currentPassword) {
      setPasswordStatus({ type: 'error', text: 'Enter your current password.' });
      return;
    }
    if (newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      setPasswordStatus({
        type: 'error',
        text: 'New password must be at least 8 characters and include a letter and a number.',
      });
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordStatus({ type: 'error', text: 'New passwords do not match.' });
      return;
    }

    setPasswordBusy(true);
    try {
      await api.updatePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPasswordStatus({ type: 'success', text: 'Password updated successfully.' });
    } catch (err) {
      setPasswordStatus({ type: 'error', text: err.message || 'Could not update password.' });
    } finally {
      setPasswordBusy(false);
    }
  };

  const handleExportAllData = async () => {
    setErrorMsg('');
    try {
      const blob = await api.exportAllDataBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'briefready_all_data.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify('Exported workspace data.');
    } catch (err) {
      setErrorMsg(err.message || 'Failed to export data.');
    }
  };

  const handleTestConnection = async () => {
    setTestBusy(true);
    setTestResult(null);
    setErrorMsg('');
    try {
      const res = await api.testSettingsConnection({
        api_key: apiKeyInput.trim() || undefined,
        model: groqModel,
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        message: err.message || 'Connection test failed.',
      });
    } finally {
      setTestBusy(false);
    }
  };

  const handleDeleteAllProjects = async () => {
    setDeleteBusy(true);
    setErrorMsg('');
    try {
      const res = await api.deleteAllProjects();
      setConfirmDeleteOpen(false);
      notify(`Deleted ${res?.deleted_projects ?? 0} stored project(s).`);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to delete projects.');
    } finally {
      setDeleteBusy(false);
    }
  };

  const weightsSum = useMemo(() => {
    return Object.values(weightsDraft || {}).reduce((acc, v) => acc + Number(v || 0), 0);
  }, [weightsDraft]);
  const weightsValid = Math.abs(weightsSum - 100) < 0.01;

  return (
    <AppLayout>
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-white">Settings</h1>
            <p className="mt-1 text-xs text-slate-400">
              Personalize workspace defaults, theme, AI mode, accessibility, privacy, and scoring weights.
            </p>
          </div>
          {toast && (
            <span
              role="status"
              className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-200"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{toast}</span>
            </span>
          )}
        </div>

        {errorMsg && (
          <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}

        {/* Minimalist Tabbed Vertical Layout */}
        <div className="grid gap-6 md:grid-cols-12">
          {/* Left Vertical Tabs */}
          <nav
            role="tablist"
            aria-orientation="vertical"
            aria-label="Settings sections"
            className="flex flex-row gap-1.5 overflow-x-auto md:col-span-3 md:flex-col"
          >
            {TABS.map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  role="tab"
                  type="button"
                  aria-selected={active}
                  onClick={() => setActiveTab(t.id)}
                  className={`flex shrink-0 items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-left text-xs font-semibold transition ${
                    active
                      ? 'border-blue-500/50 bg-blue-600/20 text-white'
                      : 'border-transparent text-slate-300 hover:bg-navy-900 hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0 text-blue-400" aria-hidden="true" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Tab Content Panel */}
          <section className="rounded-2xl border border-slate-800 bg-navy-900/90 p-6 text-xs md:col-span-9">
            {/* 1. PROFILE */}
            {activeTab === 'profile' && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-base font-bold text-white">Profile</h2>
                  <p className="mt-0.5 text-slate-400">
                    Used on exported briefs and new project defaults.
                  </p>
                </div>

                <label className="block">
                  <span className="mb-1.5 block font-semibold text-slate-300">Your name</span>
                  <input
                    type="text"
                    aria-label="Your name"
                    placeholder="e.g. Hari Priya"
                    value={profileName}
                    onChange={(e) => setProfileName(e.target.value)}
                    className="w-full max-w-md rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-white"
                  />
                </label>

                <div>
                  <span className="mb-1.5 block font-semibold text-slate-300">Role</span>
                  <div className="flex flex-wrap gap-2">
                    {['Freelancer', 'Agency', 'Student team'].map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setProfileRole(r)}
                        className={`rounded-lg border px-3.5 py-2 font-semibold transition ${
                          profileRole === r
                            ? 'border-blue-500 bg-blue-600/20 text-white'
                            : 'border-slate-700 bg-navy-950 text-slate-300 hover:border-slate-500'
                        }`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="mb-1.5 block font-semibold text-slate-300">
                    Default domain checklist
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {['Website', 'App'].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setDefaultDomain(d)}
                        className={`rounded-lg border px-3.5 py-2 font-semibold transition ${
                          defaultDomain === d
                            ? 'border-blue-500 bg-blue-600/20 text-white'
                            : 'border-slate-700 bg-navy-950 text-slate-300 hover:border-slate-500'
                        }`}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveProfile}
                  className="rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
                >
                  Save Profile
                </button>

                {isAuthenticated && (
                  <form
                    onSubmit={handleChangePassword}
                    className="mt-6 space-y-3 border-t border-slate-800 pt-5"
                  >
                    <div>
                      <h3 className="text-sm font-bold text-white">Change Password</h3>
                      <p className="mt-0.5 text-slate-400">
                        Update your login password for {user?.email}.
                      </p>
                    </div>

                    {passwordStatus.text && (
                      <div
                        role={passwordStatus.type === 'error' ? 'alert' : 'status'}
                        className={`rounded-lg border px-3 py-2 text-xs ${
                          passwordStatus.type === 'error'
                            ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                            : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                        }`}
                      >
                        {passwordStatus.text}
                      </div>
                    )}

                    <div className="grid max-w-md gap-3">
                      <label className="block">
                        <span className="mb-1 block font-semibold text-slate-300">Current password</span>
                        <input
                          type="password"
                          autoComplete="current-password"
                          value={currentPassword}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                          className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-white"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block font-semibold text-slate-300">New password</span>
                        <input
                          type="password"
                          autoComplete="new-password"
                          placeholder="Min 8 chars, letter + number"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-white"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block font-semibold text-slate-300">Confirm new password</span>
                        <input
                          type="password"
                          autoComplete="new-password"
                          value={confirmNewPassword}
                          onChange={(e) => setConfirmNewPassword(e.target.value)}
                          className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-white"
                        />
                      </label>
                    </div>

                    <button
                      type="submit"
                      disabled={passwordBusy}
                      className="rounded-lg border border-slate-700 bg-navy-950 px-4 py-2 font-semibold text-slate-100 hover:border-slate-500 disabled:opacity-50"
                    >
                      {passwordBusy ? 'Updating Password...' : 'Update Password'}
                    </button>
                  </form>
                )}
              </div>
            )}

            {/* 2. APPEARANCE */}
            {activeTab === 'appearance' && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-base font-bold text-white">Appearance</h2>
                  <p className="mt-0.5 text-slate-400">
                    Theme, accent colour, and layout density apply instantly across the app.
                  </p>
                </div>

                <div>
                  <span className="mb-2 block font-semibold text-slate-300">Theme</span>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { id: 'light', label: 'Light' },
                      { id: 'dark', label: 'Dark' },
                      { id: 'system', label: 'System' },
                    ].map((th) => (
                      <button
                        key={th.id}
                        type="button"
                        onClick={() => handleSavePatch({ theme: th.id }, `Theme set to ${th.label}.`)}
                        className={`rounded-lg border px-4 py-2 font-semibold transition ${
                          settings.theme === th.id
                            ? 'border-blue-500 bg-blue-600/20 text-white'
                            : 'border-slate-700 bg-navy-950 text-slate-300 hover:border-slate-500'
                        }`}
                      >
                        {th.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="mb-2 block font-semibold text-slate-300">Accent colour</span>
                  <div className="flex flex-wrap gap-2">
                    {ACCENT_OPTIONS.map((ac) => (
                      <button
                        key={ac.id}
                        type="button"
                        onClick={() =>
                          handleSavePatch({ accent_color: ac.id }, `Accent colour set to ${ac.label}.`)
                        }
                        className={`inline-flex items-center gap-2 rounded-lg border px-3 py-2 font-semibold transition ${
                          settings.accent_color === ac.id
                            ? 'border-blue-500 bg-blue-600/20 text-white'
                            : 'border-slate-700 bg-navy-950 text-slate-300 hover:border-slate-500'
                        }`}
                      >
                        <span className={`h-3 w-3 rounded-full ${ac.swatch}`} aria-hidden="true" />
                        <span>{ac.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="mb-2 block font-semibold text-slate-300">Density</span>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { id: 'comfortable', label: 'Comfortable' },
                      { id: 'compact', label: 'Compact' },
                    ].map((dn) => (
                      <button
                        key={dn.id}
                        type="button"
                        onClick={() =>
                          handleSavePatch({ density: dn.id }, `Density set to ${dn.label}.`)
                        }
                        className={`rounded-lg border px-4 py-2 font-semibold transition ${
                          settings.density === dn.id
                            ? 'border-blue-500 bg-blue-600/20 text-white'
                            : 'border-slate-700 bg-navy-950 text-slate-300 hover:border-slate-500'
                        }`}
                      >
                        {dn.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* 3. AI & MODE */}
            {activeTab === 'ai' && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-base font-bold text-white">AI &amp; Mode</h2>
                  <p className="mt-0.5 text-slate-400">
                    Choose AI mode (Groq) or deterministic Demo mode. API keys are stored server-side only and never returned to the browser.
                  </p>
                </div>

                <div>
                  <span className="mb-2 block font-semibold text-slate-300">Provider &amp; execution mode</span>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { id: 'groq', label: 'Groq (AI)', aliases: ['ai', 'groq'] },
                      { id: 'gemini', label: 'Gemini (AI)', aliases: ['gemini'] },
                      { id: 'demo', label: 'Demo (rule-based)', aliases: ['demo'] },
                    ].map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() =>
                          handleSavePatch(
                            { analysis_mode_pref: m.id },
                            `Execution mode set to ${m.label}.`
                          )
                        }
                        className={`rounded-lg border px-4 py-2 font-semibold transition ${
                          m.aliases.includes(settings.analysis_mode_pref)
                            ? 'border-blue-500 bg-blue-600/20 text-white'
                            : 'border-slate-700 bg-navy-950 text-slate-300 hover:border-slate-500'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="block max-w-md">
                  <span className="mb-1.5 block font-semibold text-slate-300">
                    Groq API Key (server-side only)
                  </span>
                  <input
                    type="password"
                    autoComplete="off"
                    aria-label="Groq API key"
                    placeholder={
                      settings.has_api_key
                        ? `Configured (${settings.api_key_masked}) — enter new key to replace`
                        : 'Paste gsk_... key (kept server-side only)'
                    }
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-white"
                  />
                  <span className="mt-1 block text-[11px] text-slate-400">
                    Status:{' '}
                    {settings.has_api_key
                      ? `Stored server-side (${settings.api_key_masked})`
                      : 'No key stored'}
                  </span>
                </label>

                <label className="block max-w-md">
                  <span className="mb-1.5 block font-semibold text-slate-300">Model selection</span>
                  <select
                    aria-label="Groq model"
                    value={groqModel}
                    onChange={(e) => setGroqModel(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-navy-950 px-3 py-2 text-white"
                  >
                    {GROQ_MODELS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={async () => {
                      const patch = { groq_model: groqModel };
                      if (apiKeyInput.trim()) patch.groq_api_key = apiKeyInput.trim();
                      await handleSavePatch(patch, 'AI configuration saved.');
                      setApiKeyInput('');
                    }}
                    className="rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
                  >
                    Save AI Settings
                  </button>

                  <button
                    type="button"
                    disabled={testBusy}
                    onClick={handleTestConnection}
                    className="rounded-lg border border-slate-700 bg-navy-950 px-4 py-2 font-semibold text-slate-200 hover:border-slate-500 disabled:opacity-50"
                  >
                    {testBusy ? 'Testing...' : 'Test connection'}
                  </button>

                  {settings.api_key_source === 'settings' && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleSavePatch({ clear_api_key: true }, 'Stored API key cleared.')}
                      className="rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 font-semibold text-rose-200 hover:bg-rose-500/20"
                    >
                      Clear stored key
                    </button>
                  )}
                </div>

                {testResult && (
                  <div
                    role="status"
                    className={`rounded-xl border p-3 text-xs ${
                      testResult.ok
                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                        : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                    }`}
                  >
                    {testResult.message}
                  </div>
                )}
              </div>
            )}

            {/* 4. ACCESSIBILITY */}
            {activeTab === 'accessibility' && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-base font-bold text-white">Accessibility</h2>
                  <p className="mt-0.5 text-slate-400">
                    Readability and motion controls applied immediately across the application.
                  </p>
                </div>

                <div className="space-y-2.5">
                  {[
                    {
                      key: 'larger_text',
                      label: 'Larger text',
                      desc: 'Increases base typography scale for comfortable reading.',
                    },
                    {
                      key: 'reduced_motion',
                      label: 'Reduced motion',
                      desc: 'Minimizes transitions and animated counters.',
                    },
                    {
                      key: 'high_contrast',
                      label: 'High-contrast mode',
                      desc: 'Strengthens card borders and text contrast.',
                    },
                    {
                      key: 'always_show_status_text',
                      label: 'Always show status as text + colour',
                      desc: 'Ensures RED / AMBER / GREEN and requirement statuses never rely on colour alone.',
                    },
                  ].map((item) => (
                    <label
                      key={item.key}
                      className="flex cursor-pointer items-start justify-between gap-4 rounded-xl border border-slate-800 bg-navy-950/75 p-3.5"
                    >
                      <div>
                        <span className="block font-bold text-white">{item.label}</span>
                        <span className="text-[11px] text-slate-400">{item.desc}</span>
                      </div>
                      <input
                        type="checkbox"
                        aria-label={item.label}
                        checked={!!settings[item.key]}
                        onChange={() =>
                          handleSavePatch(
                            { [item.key]: !settings[item.key] },
                            `${item.label} ${!settings[item.key] ? 'enabled' : 'disabled'}.`
                          )
                        }
                        className="mt-1 h-4 w-4 accent-blue-500"
                      />
                    </label>
                  ))}
                </div>

                <div className="rounded-xl border border-slate-800 bg-navy-950/80 p-4">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                    Keyboard Shortcut Cheatsheet
                  </h3>
                  <dl className="mt-3 space-y-2">
                    {KEYBOARD_SHORTCUTS.map((sc) => (
                      <div key={sc.keys} className="flex flex-wrap items-center justify-between gap-2">
                        <dt className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-blue-300">
                          {sc.keys}
                        </dt>
                        <dd className="text-slate-300">{sc.desc}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </div>
            )}

            {/* 5. PRIVACY & DATA */}
            {activeTab === 'privacy' && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-base font-bold text-white">Privacy &amp; Data</h2>
                  <p className="mt-0.5 text-slate-400">
                    Control PII redaction, LLM data sharing notices, full data backup, and deletion.
                  </p>
                </div>

                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-amber-200">
                  <strong className="block font-bold">LLM Data Notice</strong>
                  <p className="mt-1">
                    When AI mode is enabled, pasted client messages are sent to your configured LLM provider (Groq) for claim extraction and verification. Switch to Demo (rule-based) mode in AI &amp; Mode to process everything locally offline.
                  </p>
                </div>

                <label className="flex cursor-pointer items-start justify-between gap-4 rounded-xl border border-slate-800 bg-navy-950/75 p-4">
                  <div>
                    <span className="block font-bold text-white">Auto-redact phone/email</span>
                    <span className="text-[11px] text-slate-400">
                      Automatically masks detected phone numbers and emails before sending briefs on /new (default on).
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    aria-label="Auto-redact phone/email"
                    checked={!!settings.auto_redact_pii}
                    onChange={() =>
                      handleSavePatch(
                        { auto_redact_pii: !settings.auto_redact_pii },
                        `Auto-redact PII ${!settings.auto_redact_pii ? 'enabled' : 'disabled'}.`
                      )
                    }
                    className="mt-1 h-4 w-4 accent-blue-500"
                  />
                </label>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={handleExportAllData}
                    className="inline-flex items-center gap-2 rounded-lg border border-blue-500/40 bg-blue-500/15 px-4 py-2 font-semibold text-blue-200 hover:bg-blue-500/25"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>Export all my data (JSON)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setConfirmDeleteOpen(true)}
                    className="inline-flex items-center gap-2 rounded-lg border border-rose-500/45 bg-rose-500/15 px-4 py-2 font-semibold text-rose-200 hover:bg-rose-500/25"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    <span>Delete all projects</span>
                  </button>
                </div>

                {confirmDeleteOpen && (
                  <div
                    role="dialog"
                    aria-modal="true"
                    aria-label="Confirm delete all projects"
                    className="rounded-xl border border-rose-500/60 bg-rose-950/35 p-4"
                  >
                    <p className="font-bold text-rose-200">
                      Permanently delete all projects and version history?
                    </p>
                    <p className="mt-1 text-slate-300">
                      This action removes every stored project, reply, version, and share link in local SQLite. Consider exporting all data first.
                    </p>
                    <div className="mt-3 flex gap-2">
                      <button
                        type="button"
                        disabled={deleteBusy}
                        onClick={handleDeleteAllProjects}
                        className="rounded-lg bg-rose-600 px-3.5 py-1.5 font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                      >
                        {deleteBusy ? 'Deleting...' : 'Confirm delete all'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteOpen(false)}
                        className="rounded-lg border border-slate-700 px-3.5 py-1.5 text-slate-300 hover:text-white"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 6. SCORING */}
            {activeTab === 'scoring' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-white">Scoring Weights</h2>
                    <p className="mt-0.5 text-slate-400">
                      Deterministic Safe-to-Start Gate weights across the five brief pillars.
                    </p>
                  </div>

                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-700 bg-navy-950 px-3 py-1.5 font-semibold text-slate-200">
                    <input
                      type="checkbox"
                      aria-label="Advanced: edit weights"
                      checked={editWeightsMode}
                      onChange={(e) => setEditWeightsMode(e.target.checked)}
                      className="h-3.5 w-3.5 accent-amber-500"
                    />
                    <span>Advanced: edit weights</span>
                  </label>
                </div>

                {editWeightsMode && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-500/45 bg-amber-500/15 p-3 text-amber-200">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                    <span>
                      <strong>Warning:</strong> Editing pillar weights changes readiness scores and RED/AMBER/GREEN verdicts across projects. Weights must sum strictly to 100.
                    </span>
                  </div>
                )}

                <div className="space-y-2.5">
                  {Object.entries(settings.pillar_labels || {}).map(([key, label]) => (
                    <div
                      key={key}
                      className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-navy-950/75 px-4 py-3"
                    >
                      <span className="font-semibold text-white">{label}</span>
                      {editWeightsMode ? (
                        <input
                          type="number"
                          min={0}
                          max={100}
                          step="1"
                          aria-label={`Weight for ${label}`}
                          value={weightsDraft[key] ?? 0}
                          onChange={(e) =>
                            setWeightsDraft((prev) => ({
                              ...prev,
                              [key]: Number(e.target.value),
                            }))
                          }
                          className="w-24 rounded-lg border border-slate-700 bg-navy-900 px-2.5 py-1 text-right font-mono font-bold text-white"
                        />
                      ) : (
                        <span className="rounded bg-slate-800 px-2.5 py-1 font-mono font-bold text-slate-200">
                          {weightsDraft[key] ?? settings.default_weights?.[key] ?? 0} / 100
                        </span>
                      )}
                    </div>
                  ))}
                </div>

                {editWeightsMode && (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-3">
                    <span
                      className={`font-mono font-bold ${
                        weightsValid ? 'text-emerald-300' : 'text-rose-300'
                      }`}
                    >
                      Total sum: {weightsSum} / 100 {!weightsValid && '(must equal 100)'}
                    </span>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          setWeightsDraft(settings.default_weights);
                          setEditWeightsMode(false);
                          handleSavePatch(
                            {
                              custom_weights_enabled: false,
                              pillar_weights: settings.default_weights,
                            },
                            'Reset pillar weights to defaults.'
                          );
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-3 py-1.5 font-semibold text-slate-300 hover:text-white"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Reset defaults</span>
                      </button>

                      <button
                        type="button"
                        disabled={!weightsValid || saving}
                        onClick={() =>
                          handleSavePatch(
                            {
                              custom_weights_enabled: true,
                              pillar_weights: weightsDraft,
                            },
                            'Custom scoring weights saved.'
                          )
                        }
                        className="rounded-lg bg-blue-600 px-4 py-1.5 font-semibold text-white hover:bg-blue-500 disabled:opacity-45"
                      >
                        Save weights
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </AppLayout>
  );
}
