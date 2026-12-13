import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useState } from 'react';
import { api } from '../services/api';
import { useAuth } from './AuthContext';

export const DEFAULT_SETTINGS = {
  profile_name: '',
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

const SettingsContext = createContext({
  settings: DEFAULT_SETTINGS,
  loading: false,
  saving: false,
  updateSettings: async () => DEFAULT_SETTINGS,
  reloadSettings: async () => DEFAULT_SETTINGS,
});

function resolveTheme(themePref) {
  if (themePref === 'light' || themePref === 'dark') return themePref;
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return 'dark';
}

function applyDomPreferences(s) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const effectiveTheme = resolveTheme(s.theme);
  root.dataset.theme = effectiveTheme;
  root.classList.toggle('dark', effectiveTheme === 'dark');
  root.classList.toggle('light', effectiveTheme === 'light');
  root.dataset.accent = s.accent_color || 'blue';
  root.dataset.density = s.density || 'comfortable';
  root.dataset.largeText = s.larger_text ? 'true' : 'false';
  root.dataset.reducedMotion = s.reduced_motion ? 'true' : 'false';
  root.dataset.highContrast = s.high_contrast ? 'true' : 'false';
  root.dataset.statusText = s.always_show_status_text ? 'true' : 'false';
  root.style.colorScheme = effectiveTheme;
}

export function SettingsProvider({ children }) {
  const { token, hasProvider } = useAuth();
  const [settings, setSettings] = useState(() => {
    try {
      const cached = localStorage.getItem('briefready_settings');
      if (cached) {
        return { ...DEFAULT_SETTINGS, ...JSON.parse(cached) };
      }
    } catch {}
    return DEFAULT_SETTINGS;
  });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  const reloadSettings = useCallback(async () => {
    if (hasProvider && !token) {
      return DEFAULT_SETTINGS;
    }
    setLoading(true);
    try {
      const data = await api.getSettings();
      if (data && typeof data === 'object' && 'theme' in data) {
        const merged = { ...DEFAULT_SETTINGS, ...data };
        setSettings(merged);
        try {
          localStorage.setItem('briefready_settings', JSON.stringify(merged));
        } catch {}
        return merged;
      }
    } catch {
      // Keep cached/default settings cleanly in offline or mocked unit tests
    } finally {
      setLoading(false);
    }
    return DEFAULT_SETTINGS;
  }, [hasProvider, token]);

  useEffect(() => {
    reloadSettings();
  }, [reloadSettings]);

  useLayoutEffect(() => {
    applyDomPreferences(settings);
    if (settings.theme !== 'system' || typeof window === 'undefined' || !window.matchMedia) {
      return undefined;
    }
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => applyDomPreferences(settings);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, [settings]);

  const updateSettings = useCallback(async (patch) => {
    // Apply & persist immediately so Light/Dark/System toggles stick even on public pages
    let optimisticSnapshot = settings;
    setSettings((prev) => {
      const optimistic = { ...prev, ...patch };
      delete optimistic.groq_api_key;
      optimisticSnapshot = optimistic;
      applyDomPreferences(optimistic);
      try {
        localStorage.setItem('briefready_settings', JSON.stringify(optimistic));
      } catch {}
      return optimistic;
    });
    if (hasProvider && !token) {
      return optimisticSnapshot;
    }
    setSaving(true);
    try {
      const updated = await api.updateSettings(patch);
      if (updated && typeof updated === 'object' && 'theme' in updated) {
        const merged = { ...DEFAULT_SETTINGS, ...updated };
        setSettings(merged);
        try {
          localStorage.setItem('briefready_settings', JSON.stringify(merged));
        } catch {}
        return merged;
      }
    } catch {
      return optimisticSnapshot;
    } finally {
      setSaving(false);
    }
    return optimisticSnapshot;
  }, [settings, hasProvider, token]);

  return (
    <SettingsContext.Provider
      value={{ settings, loading, saving, updateSettings, reloadSettings }}
    >
      {children}
    </SettingsContext.Provider>
  );
}

export function useSettings() {
  return useContext(SettingsContext);
}
