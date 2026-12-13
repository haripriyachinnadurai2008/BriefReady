const RAW_API_BASE = (import.meta.env.VITE_API_URL || '')
  .trim()
  .replace(/^['"]|['"]$/g, '')
  .replace(/\/+$/, '');
const API_BASE = RAW_API_BASE
  ? RAW_API_BASE.endsWith('/api')
    ? RAW_API_BASE
    : `${RAW_API_BASE}/api`
  : '/api';

const TOKEN_STORAGE_KEY = 'briefready_token';
let unauthorizedHandler = null;

export function getAuthToken() {
  try {
    return (
      localStorage.getItem(TOKEN_STORAGE_KEY) ||
      sessionStorage.getItem(TOKEN_STORAGE_KEY) ||
      ''
    );
  } catch {
    return '';
  }
}

export function setAuthToken(token, rememberMe = false) {
  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    if (token) {
      if (rememberMe) {
        localStorage.setItem(TOKEN_STORAGE_KEY, token);
      } else {
        sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
      }
    }
  } catch {}
}

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = typeof fn === 'function' ? fn : null;
}

function buildAuthHeaders(extra = {}) {
  const token = getAuthToken();
  const base = token ? { Authorization: `Bearer ${token}` } : {};
  return {
    ...base,
    ...extra,
  };
}

async function request(path, options = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers: buildAuthHeaders({
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      }),
    });
  } catch (networkErr) {
    const isHttpsPage =
      typeof window !== 'undefined' && window.location?.protocol === 'https:';
    if (isHttpsPage && API_BASE.startsWith('http://')) {
      throw new Error(
        `Blocked insecure backend URL (${API_BASE}) from an HTTPS page. Remove VITE_API_URL to use same-origin /api or use an https:// backend URL.`
      );
    }
    throw new Error(
      `Could not connect to BriefReady API (${API_BASE}). Verify the backend server is deployed/running and reachable.`
    );
  }

  if (res.status === 204) {
    return null;
  }

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();

  if (!res.ok) {
    if (
      res.status === 401 &&
      !path.startsWith('/auth/login') &&
      !path.startsWith('/auth/signup') &&
      !path.startsWith('/auth/demo-login')
    ) {
      setAuthToken('');
      if (unauthorizedHandler) {
        unauthorizedHandler();
      }
    }
    let errMsg =
      typeof data === 'object' && data?.error?.message
        ? data.error.message
        : typeof data === 'object' && data?.detail
          ? typeof data.detail === 'string'
            ? data.detail
            : 'Request validation failed'
          : typeof data === 'string' && data
            ? data
            : `Request failed with status ${res.status}`;
    if (
      res.status === 404 &&
      typeof data === 'string' &&
      (data.includes('NOT_FOUND') || data.toLowerCase().includes('<html'))
    ) {
      errMsg =
        'Backend API endpoint not found (404). Make sure the FastAPI backend is deployed or VITE_API_URL is configured.';
    }
    const err = new Error(errMsg);
    err.status = res.status;
    err.details = data?.error?.details || null;
    throw err;
  }

  return data;
}

export const api = {
  signup: (payload) =>
    request('/auth/signup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  login: (payload) =>
    request('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  demoLogin: () =>
    request('/auth/demo-login', {
      method: 'POST',
    }),
  getMe: () => request('/auth/me'),
  logout: () =>
    request('/auth/logout', {
      method: 'POST',
    }),
  updateProfile: (payload) =>
    request('/auth/profile', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  updatePassword: (payload) =>
    request('/auth/password', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  getMode: () => request('/mode'),
  getProvidersStatus: () => request('/providers/status'),
  getDemoPresets: () => request('/demo/presets'),
  demoAnalyze: (payload) =>
    request('/demo/analyze', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  demoSimulateReply: (payload) =>
    request('/demo/simulate-reply', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  demoSignoffPack: (payload) =>
    request('/demo/signoff-pack', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listProjects: () => request('/projects'),
  getDashboardSummary: () => request('/dashboard/summary'),
  cleanThread: (payload) =>
    request('/clean-thread', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  analyseRequirements: (payload) =>
    request('/analyse', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createProject: (payload) =>
    request('/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getProject: (id) => request(`/projects/${id}`),
  updateProject: (id, payload) =>
    request(`/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteProject: (id) =>
    request(`/projects/${id}`, {
      method: 'DELETE',
    }),
  getReadiness: (id) => request(`/projects/${id}/readiness`),
  getPathToGreen: (id) => request(`/projects/${id}/path-to-green`),
  loadExampleProject: () =>
    request('/projects/load-example', {
      method: 'POST',
    }),
  updateParticipants: (id, participantRoles) =>
    request(`/projects/${id}/participants`, {
      method: 'PATCH',
      body: JSON.stringify({ participant_roles: participantRoles }),
    }),
  importFile: (payload) =>
    request('/import-file', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  importFilesMultipart: async (formData) => {
    const res = await fetch(`${API_BASE}/import-file`, {
      method: 'POST',
      headers: buildAuthHeaders(),
      body: formData,
    });
    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json') ? await res.json() : await res.text();
    if (!res.ok) {
      const errMsg =
        typeof data === 'object' && data?.error?.message
          ? data.error.message
          : `Import failed with status ${res.status}`;
      throw new Error(errMsg);
    }
    return data;
  },
  createClientLink: (id, payload = { expires_in_days: 7 }) =>
    request(`/projects/${id}/client-link`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listClientLinks: (id) => request(`/projects/${id}/client-links`),
  revokeClientLink: (id, linkId) =>
    request(`/projects/${id}/client-links/${linkId}/revoke`, {
      method: 'POST',
    }),
  getPublicRespond: (token) => request(`/respond/${token}`),
  submitPublicRespond: (token, payload) =>
    request(`/respond/${token}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getEvidence: () => request('/evidence'),
  runEvidenceBenchmark: (payload = { use_ai: false }) =>
    request('/evidence/run', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getSignoffExportUrl: (id) => `${API_BASE}/projects/${id}/export/signoff`,
  getCriteria: (id) => request(`/projects/${id}/criteria`),
  generateCriteria: (id, payload = {}) =>
    request(`/projects/${id}/criteria/generate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createCriterion: (id, payload) =>
    request(`/projects/${id}/criteria`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  patchCriterion: (id, criterionId, payload) =>
    request(`/projects/${id}/criteria/${encodeURIComponent(criterionId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  generateSignoffPack: (id, payload = {}) =>
    request(`/projects/${id}/signoff-pack`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  downloadSignoffPack: async (id, format = 'pdf', packId = null) => {
    const qs = new URLSearchParams({ format });
    if (packId) qs.set('pack_id', packId);
    const res = await fetch(`${API_BASE}/projects/${id}/signoff-pack/export?${qs.toString()}`, {
      method: 'GET',
      headers: buildAuthHeaders(),
    });
    if (!res.ok) {
      let msg = `Sign-off pack export failed (${res.status})`;
      try {
        const errData = await res.json();
        if (errData?.error?.message) msg = errData.error.message;
      } catch {}
      throw new Error(msg);
    }
    return format === 'md' ? res.text() : res.blob();
  },
  getVersions: (id) => request(`/projects/${id}/versions`),
  restoreVersion: (id, versionNumber) =>
    request(`/projects/${id}/versions/${versionNumber}/restore`, {
      method: 'POST',
    }),
  mergeProjectReply: (id, replyText) =>
    request(`/projects/${id}/merge-reply`, {
      method: 'POST',
      body: JSON.stringify({ reply_text: replyText }),
    }),
  approveAction: (id, payload) =>
    request(`/projects/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  generateSuggestions: (id) =>
    request(`/projects/${id}/suggestions/generate`, {
      method: 'POST',
    }),
  patchSuggestion: (sugId, payload) =>
    request(`/suggestions/${sugId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  bulkSuggestions: (id, payload) =>
    request(`/projects/${id}/suggestions/bulk`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getFirewallHistory: (id) => request(`/projects/${id}/suggestions/history`),
  undoFirewallAction: (id) =>
    request(`/projects/${id}/suggestions/undo`, {
      method: 'POST',
    }),
  getDebt: (id) => request(`/projects/${id}/debt`),
  createDebtItem: (id, payload) =>
    request(`/projects/${id}/debt`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  patchDebtItem: (id, debtId, payload) =>
    request(`/projects/${id}/debt/${encodeURIComponent(debtId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  createQuestionFromDebt: (id, debtId) =>
    request(`/projects/${id}/debt/${encodeURIComponent(debtId)}/question`, {
      method: 'POST',
    }),
  deleteDebtItem: (id, debtId) =>
    request(`/projects/${id}/debt/${encodeURIComponent(debtId)}`, {
      method: 'DELETE',
    }),
  getQuestions: (id) => request(`/projects/${id}/questions`),
  createQuestion: (id, payload) =>
    request(`/projects/${id}/questions`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  patchQuestion: (id, questionId, payload) =>
    request(`/projects/${id}/questions/${encodeURIComponent(questionId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  reorderQuestions: (id, questionIds) =>
    request(`/projects/${id}/questions/reorder`, {
      method: 'PATCH',
      body: JSON.stringify({ question_ids: questionIds }),
    }),
  deleteQuestion: (id, questionId) =>
    request(`/projects/${id}/questions/${encodeURIComponent(questionId)}`, {
      method: 'DELETE',
    }),
  regenerateQuestions: (id) =>
    request(`/projects/${id}/questions/generate`, {
      method: 'POST',
    }),
  getReadiness: (id) => request(`/projects/${id}/readiness`),
  simulateReadiness: (id, resolvedRequirementIds) =>
    request(`/projects/${id}/readiness/simulate`, {
      method: 'POST',
      body: JSON.stringify({ resolved_requirement_ids: resolvedRequirementIds }),
    }),
  previewReplyMerge: (payload) =>
    request('/replies/merge', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  applyReplyMerge: (payload) =>
    request('/replies/merge/apply', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  verifyClaim: (payload) =>
    request('/verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getExportUrl: (id, format) => `${API_BASE}/projects/${id}/export?format=${format}`,
  fetchExportText: async (id, format) => {
    const res = await fetch(`${API_BASE}/projects/${id}/export?format=${format}`, {
      headers: buildAuthHeaders(),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error?.message || err?.detail || 'Export failed');
    }
    return res.text();
  },
  downloadProjectExport: async (id, format) => {
    const res = await fetch(`${API_BASE}/projects/${id}/export?format=${format}`, {
      headers: buildAuthHeaders(),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error?.message || err?.detail || 'Export failed');
    }
    return res.blob();
  },
  downloadSignoffExport: async (id) => {
    const res = await fetch(`${API_BASE}/projects/${id}/export/signoff`, {
      headers: buildAuthHeaders(),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error?.message || err?.detail || 'Sign-off PDF export blocked or failed');
    }
    return res.blob();
  },
  previewCustomExport: (id, options) =>
    request(`/projects/${id}/export/preview`, {
      method: 'POST',
      body: JSON.stringify(options),
    }),
  downloadCustomPdf: async (id, options) => {
    const res = await fetch(`${API_BASE}/projects/${id}/export/pdf`, {
      method: 'POST',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(options),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(err?.error?.message || err?.detail || 'PDF download failed');
    }
    return res.blob();
  },
  createBriefShareLink: (id, options) =>
    request(`/projects/${id}/share-link`, {
      method: 'POST',
      body: JSON.stringify(options),
    }),
  getSharedBrief: (token) => request(`/share/${encodeURIComponent(token)}`),
  respondSharedBrief: (token, payload) =>
    request(`/share/${encodeURIComponent(token)}/respond`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getSettings: () => request('/settings'),
  updateSettings: (payload) =>
    request('/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  testSettingsConnection: (payload) =>
    request('/settings/test-connection', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getExportAllDataUrl: () => `${API_BASE}/settings/export-all`,
  exportAllDataBlob: async () => {
    const res = await fetch(`${API_BASE}/settings/export-all`, {
      headers: buildAuthHeaders(),
    });
    if (!res.ok) throw new Error('Data export failed');
    return res.blob();
  },
  deleteAllProjects: () =>
    request('/settings/projects', {
      method: 'DELETE',
    }),
  getFinalBriefs: () => request('/briefs'),
};
