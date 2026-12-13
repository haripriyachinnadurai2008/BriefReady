import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Cpu,
  Eraser,
  Loader2,
  ShieldAlert,
  Sparkles,
  Upload,
  Users,
} from 'lucide-react';
import { AppLayout } from '../layouts/AppLayout';
import { useProject } from '../context/ProjectContext';
import { useSettings } from '../context/SettingsContext';
import { useModeStatus } from '../hooks/useModeStatus';
import { api } from '../services/api';
import { detectPii, redactPii } from '../utils/privacy';

const MAX_CHARS = 8000;
const SOURCE_TYPES = ['WhatsApp', 'Email', 'Chat', 'Other'];
const CATEGORIES = ['Website', 'Web app', 'Mobile app', 'Other'];
const PROGRESS_STEPS = [
  'Cleaning thread',
  'AI extraction',
  'Trust Layer (quote match, meaning check)',
  'Scoring',
];

const SAMPLE_PRESETS = [
  {
    id: 'ecommerce-clothing',
    title: 'E-commerce clothing store',
    subtitle: 'WhatsApp thread • Mixed clarity & budget',
    projectName: 'Urban Loom Clothing Store',
    clientName: 'Aarav Patel',
    sourceType: 'WhatsApp',
    category: 'Website',
    message:
      '[12/03, 10:45] Aarav: Forwarded\n' +
      '[12/03, 10:46] Aarav: Hi, we need a modern e-commerce website for our clothing brand with online payment options and order tracking.\n' +
      '[12/03, 10:48] Aarav: Make it attractive and complete it quickly within a reasonable budget.\n' +
      'Sent from my iPhone',
  },
  {
    id: 'college-event',
    title: 'College event app',
    subtitle: 'Chat • Schedule, passes & deadline',
    projectName: 'Campus Fest Companion App',
    clientName: 'Rohan / Cultural Council',
    sourceType: 'Chat',
    category: 'Mobile app',
    message:
      'Hey! We want an Android and iOS mobile app for our annual college tech fest. ' +
      'Students need event schedules, registration form, and QR pass check-in. ' +
      'Launch by 15 February, budget Rs 65,000. We will share 20 event posters and descriptions. Host on Firebase.',
  },
  {
    id: 'logo-brand',
    title: 'Logo/brand design',
    subtitle: 'Email • Signature, headers & quoted reply',
    projectName: 'Atelier K Brand Showcase Site',
    clientName: 'Meera Nair',
    sourceType: 'Email',
    category: 'Website',
    message:
      'From: meera@atelierk.example\n' +
      'Subject: Brand & Logo Design Portfolio Website\n' +
      'Hi team, we need a portfolio website showcasing our logo and brand identity work plus a contact form.\n' +
      'We have brand guidelines ready and 15 project case studies with photos. Launch within 4 weeks, budget $2,400, host on Vercel.\n' +
      'Best regards,\nMeera Nair\n' +
      'On Mon, Dev wrote:\n> Could you share your timeline and assets?',
  },
  {
    id: 'vague-whatsapp',
    title: 'Vague WhatsApp thread',
    subtitle: 'WhatsApp • Timestamps, PII & vague terms',
    projectName: 'Neighborhood Bakery Site',
    clientName: 'Priya Sharma',
    sourceType: 'WhatsApp',
    category: 'Website',
    message:
      '[12/03, 09:15] Priya: Forwarded\n' +
      '[12/03, 09:16] Priya: Hi, we want a clean, sleek website for our bakery with custom cake inquiries.\n' +
      '[12/03, 09:18] Priya: Need it asap with an affordable budget. Reach me at +91 98765 43210 or priya@bakery.example or https://bakery-demo.example.\n' +
      'Sent from my iPhone',
  },
  {
    id: 'restaurant-booking',
    title: 'Restaurant booking site',
    subtitle: 'Email • Table reservation & menu catalog',
    projectName: 'Saffron Bistro Table Booking',
    clientName: 'Chef Kabir',
    sourceType: 'Email',
    category: 'Website',
    message:
      'We run a boutique restaurant and need a booking website with online table reservation, interactive menu pages, and WhatsApp confirmations. ' +
      'We do not need online payment right now. Budget Rs 50,000, launch by 28 February, we will provide photos and descriptions, deploy on Hostinger.',
  },
  {
    id: 'wa-builder-unanswered',
    title: 'WhatsApp: Builder Proposes Login Page (Client Silent)',
    subtitle: 'WhatsApp • Builder proposal must be caught & demoted',
    projectName: 'Lumiere Handmade Candles',
    clientName: 'Meera',
    sourceType: 'WhatsApp',
    category: 'Website',
    participantRoles: { 'Aarav (Freelancer)': 'builder', Meera: 'client' },
    message:
      '[14/06/26, 10:00 AM] Meera: Hi Aarav, we need an online store for handmade candles with about 30 products.\n' +
      '[14/06/26, 10:02 AM] Aarav (Freelancer): Sounds good! Should we also add a login page and customer accounts?\n' +
      '[14/06/26, 10:08 AM] Meera: Target launch is 20 February and our budget is Rs 40,000.',
  },
  {
    id: 'wa-builder-affirmed',
    title: 'WhatsApp: Builder Proposes Login Page (Client Agrees Briefly)',
    subtitle: 'WhatsApp • Client "yeah exactly" -> Pending Review',
    projectName: 'Lumiere Store (Client Affirmed)',
    clientName: 'Meera',
    sourceType: 'WhatsApp',
    category: 'Website',
    participantRoles: { 'Aarav (Freelancer)': 'builder', Meera: 'client' },
    message:
      '[14/06/26, 10:00 AM] Meera: We need an online store for handmade candles with 30 products, launch 20 February, budget Rs 40,000.\n' +
      '[14/06/26, 10:02 AM] Aarav (Freelancer): We can include a login page for repeat buyers.\n' +
      '[14/06/26, 10:03 AM] Meera: yeah exactly',
  },
];

export function NewProjectPage() {
  const modeInfo = useModeStatus();
  const { settings } = useSettings();
  const { setActiveProjectId, refreshProjects } = useProject();
  const [name, setName] = useState('');
  const [clientName, setClientName] = useState('');
  const [sourceType, setSourceType] = useState('WhatsApp');
  const [category, setCategory] = useState(
    settings.default_domain === 'App' ? 'Web app' : 'Website'
  );
  const [rawMessage, setRawMessage] = useState('');
  const [mode, setMode] = useState(settings.analysis_mode_pref || 'ai');

  const [cleaning, setCleaning] = useState(false);
  const [cleanPreview, setCleanPreview] = useState(null);
  const [importState, setImportState] = useState(null);
  const [participantRoles, setParticipantRoles] = useState({});
  const [datePref, setDatePref] = useState('');
  const [loading, setLoading] = useState(false);
  const [progressIdx, setProgressIdx] = useState(0);
  const [error, setError] = useState('');
  const navigate = useNavigate();

  const effectiveCap = importState?.is_multi_speaker ? 120000 : MAX_CHARS;
  const remaining = effectiveCap - rawMessage.length;
  const tooLong = rawMessage.length > effectiveCap;
  const piiSummary = useMemo(() => {
    const importedText = (importState?.cleaned_messages || [])
      .map((m) => `${m.cleaned_text || ''} ${m.raw_text || ''}`)
      .join('\n');
    return detectPii(`${rawMessage}\n${importedText}`);
  }, [rawMessage, importState]);

  useEffect(() => {
    if (!loading) {
      setProgressIdx(0);
      return;
    }
    const timer = setInterval(() => {
      setProgressIdx((prev) => (prev < PROGRESS_STEPS.length - 1 ? prev + 1 : prev));
    }, 500);
    return () => clearInterval(timer);
  }, [loading]);

  const applyImportedResult = (imported, fallbackName = '', presetRoles = null) => {
    setImportState(imported);
    const nextRoles = {};
    if (presetRoles) {
      Object.assign(nextRoles, presetRoles);
    } else if (imported.participants) {
      // Never guess a default role for multi-speaker imports
      for (const p of imported.participants) {
        nextRoles[p.sender] = '';
      }
    }
    setParticipantRoles(nextRoles);
    if (imported.extracted_text) {
      setRawMessage(imported.extracted_text);
    }
    if (!name.trim() && fallbackName) {
      setName(fallbackName.replace(/\.(txt|eml|json|zip)$/i, ''));
    }
    if (imported.source_type === 'email') setSourceType('Email');
    else if (imported.source_type === 'whatsapp') setSourceType('WhatsApp');
    else if (imported.source_type === 'slack') setSourceType('Chat');
  };

  const handleSelectPreset = async (preset) => {
    setError('');
    setCleanPreview(null);
    setImportState(null);
    setParticipantRoles({});
    setName(preset.projectName);
    setClientName(preset.clientName);
    setSourceType(preset.sourceType);
    setCategory(preset.category);
    setRawMessage(preset.message);
    if (preset.participantRoles) {
      try {
        const imported = await api.importFile({
          filename: 'preset.txt',
          content: preset.message,
        });
        applyImportedResult(imported, preset.projectName, preset.participantRoles);
        setRawMessage(preset.message);
      } catch {
        setParticipantRoles(preset.participantRoles);
      }
    }
  };

  const handleFileUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setError('');
    setCleanPreview(null);
    try {
      const hasBinaryOrMulti =
        files.length > 1 ||
        files.some((f) => /\.(zip|json|eml)$/i.test(f.name));
      let imported;
      if (hasBinaryOrMulti && typeof FormData !== 'undefined') {
        const fd = new FormData();
        files.forEach((f) => fd.append('files', f));
        if (datePref) fd.append('date_preference', datePref);
        imported = await api.importFilesMultipart(fd);
      } else {
        const f = files[0];
        const content = await f.text();
        imported = await api.importFile({
          filename: f.name,
          content,
          date_preference: datePref || undefined,
        });
      }
      applyImportedResult(imported, files[0].name);
    } catch (err) {
      setError(err.message || 'Could not import file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleDetectSpeakers = async (overridePref) => {
    if (!rawMessage.trim()) return;
    setError('');
    try {
      const prefToUse = typeof overridePref === 'string' ? overridePref : datePref;
      const imported = await api.importFile({
        filename: sourceType === 'Email' ? 'pasted.eml' : 'pasted.txt',
        content: rawMessage,
        date_preference: prefToUse || undefined,
      });
      applyImportedResult(imported);
      if (imported.source_type === 'plain') {
        setRawMessage(rawMessage);
      }
    } catch (err) {
      setError(err.message || 'Could not detect speakers.');
    }
  };

  const handleCleanThread = async () => {
    setError('');
    if (!rawMessage.trim()) {
      setError('Paste client messages first before cleaning the thread.');
      return;
    }
    setCleaning(true);
    try {
      const res = await api.cleanThread({ message: rawMessage, id_prefix: 'msg' });
      setCleanPreview({
        before: rawMessage,
        after: res.cleaned_text,
        messages: res.messages || [],
        summary: res.summary,
        stats: res.stats || {},
      });
    } catch (err) {
      setError(err.message || 'Could not clean thread.');
    } finally {
      setCleaning(false);
    }
  };

  const handleEditImportedMessage = (msgId, patch) => {
    setImportState((prev) => {
      if (!prev) return prev;
      const updatedMsgs = (prev.cleaned_messages || []).map((m) =>
        m.message_id === msgId ? { ...m, ...patch } : m
      );
      const speakersMap = new Map();
      for (const m of updatedMsgs) {
        if (m.is_system || !m.sender) continue;
        if (!speakersMap.has(m.sender)) {
          speakersMap.set(m.sender, {
            sender: m.sender,
            message_count: 0,
            first_timestamp: m.timestamp || m.raw_timestamp || null,
            last_timestamp: m.timestamp || m.raw_timestamp || null,
          });
        }
        const b = speakersMap.get(m.sender);
        b.message_count += 1;
        b.last_timestamp = m.timestamp || m.raw_timestamp || b.last_timestamp;
      }
      return {
        ...prev,
        cleaned_messages: updatedMsgs,
        participants: Array.from(speakersMap.values()),
      };
    });
  };

  const handleRemoveImportedMessage = (msgId) => {
    setImportState((prev) => {
      if (!prev) return prev;
      const updatedMsgs = (prev.cleaned_messages || []).filter((m) => m.message_id !== msgId);
      const speakersMap = new Map();
      for (const m of updatedMsgs) {
        if (m.is_system || !m.sender) continue;
        if (!speakersMap.has(m.sender)) {
          speakersMap.set(m.sender, {
            sender: m.sender,
            message_count: 0,
            first_timestamp: m.timestamp || m.raw_timestamp || null,
            last_timestamp: m.timestamp || m.raw_timestamp || null,
          });
        }
        const b = speakersMap.get(m.sender);
        b.message_count += 1;
        b.last_timestamp = m.timestamp || m.raw_timestamp || b.last_timestamp;
      }
      return {
        ...prev,
        cleaned_messages: updatedMsgs,
        participants: Array.from(speakersMap.values()),
      };
    });
  };

  const handleRedact = () => {
    const masked = redactPii(rawMessage);
    setRawMessage(masked);
    if (importState?.cleaned_messages?.length) {
      setImportState((prev) =>
        prev
          ? {
              ...prev,
              cleaned_messages: prev.cleaned_messages.map((m) => ({
                ...m,
                raw_text: redactPii(m.raw_text || ''),
                cleaned_text: redactPii(m.cleaned_text || ''),
              })),
            }
          : prev
      );
    }
    setCleanPreview(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (!name.trim()) {
      setError('Please enter a project name.');
      return;
    }
    if (!rawMessage.trim()) {
      setError('Please paste client messages.');
      return;
    }
    if (tooLong) {
      setError(`Message exceeds the ${effectiveCap.toLocaleString()} character cap.`);
      return;
    }

    const isMulti = Boolean(importState?.is_multi_speaker && (importState?.participants || []).length > 0);
    if (isMulti) {
      const assigned = Object.values(participantRoles);
      if (!assigned.some((r) => r === 'client')) {
        setError("Assign at least one participant as 'Client' in the Who is the client? section before continuing.");
        return;
      }
      const unassigned = (importState?.participants || []).filter((p) => !participantRoles[p.sender]);
      if (unassigned.length > 0) {
        setError(`Choose a role for ${unassigned.map((p) => p.sender).join(', ')} (or mark Ignore).`);
        return;
      }
    }

    setLoading(true);
    setProgressIdx(0);
    try {
      const payloadMsg = settings.auto_redact_pii ? redactPii(rawMessage) : rawMessage;
      const preparedParsedMessages = isMulti
        ? (importState.cleaned_messages || []).map((m) =>
            settings.auto_redact_pii
              ? {
                  ...m,
                  raw_text: redactPii(m.raw_text || ''),
                  cleaned_text: redactPii(m.cleaned_text || ''),
                }
              : m
          )
        : undefined;
      const res = await api.analyseRequirements({
        project_name: name.trim(),
        client_name: clientName.trim() || undefined,
        source_type: sourceType,
        category,
        message: payloadMsg,
        mode,
        create_project: true,
        parsed_messages: preparedParsedMessages,
        participant_roles: isMulti ? participantRoles : undefined,
        date_preference: datePref || undefined,
        import_metadata: importState
          ? {
              source_type: importState.source_type,
              is_multi_speaker: importState.is_multi_speaker,
              attachments: importState.attachments || [],
              warnings: importState.warnings || [],
            }
          : undefined,
      });
      if (res.project_id) {
        setActiveProjectId(res.project_id);
        refreshProjects().catch(() => {});
        navigate(`/project/${res.project_id}/workspace`);
      } else {
        setError('Analysis finished without a project ID.');
      }
    } catch (err) {
      setError(err.message || 'Failed to analyse requirements.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AppLayout>
      <div className="mx-auto max-w-6xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link
              to="/dashboard"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B] hover:text-[#172033] dark:text-slate-400 dark:hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to Dashboard</span>
            </Link>
            <h1 className="mt-1.5 text-2xl font-extrabold tracking-tight text-[#172033] dark:text-white">
              Create New Brief
            </h1>
            <p className="text-sm text-[#64748B] dark:text-slate-400">
              Paste raw client messages, clean formatting noise, redact personal details, and run Trust Layer verification.
            </p>
          </div>
        </div>

        {/* Two-column minimalist centered layout */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {/* LEFT COLUMN: Message input, metadata, privacy, thread cleaner, primary action */}
          <form
            onSubmit={handleSubmit}
            className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 space-y-5 shadow-sm dark:border-slate-800 dark:bg-[#0B1120] dark:bg-navy-900/90 dark:shadow-none lg:col-span-7"
          >
            {/* Metadata row */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="project-name"
                  className="block text-xs font-semibold uppercase tracking-wider text-[#334155] dark:text-slate-300"
                >
                  Project Name *
                </label>
                <input
                  id="project-name"
                  type="text"
                  maxLength={200}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Urban Loom Clothing Store"
                  className="mt-1.5 w-full rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-2 text-sm text-[#172033] placeholder:text-[#64748B] dark:border-slate-700 dark:bg-navy-950 dark:text-white dark:placeholder:text-slate-500"
                />
              </div>

              <div>
                <label
                  htmlFor="client-name"
                  className="block text-xs font-semibold uppercase tracking-wider text-[#334155] dark:text-slate-300"
                >
                  Client Name
                </label>
                <input
                  id="client-name"
                  type="text"
                  maxLength={200}
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                  placeholder="e.g. Aarav Patel"
                  className="mt-1.5 w-full rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-2 text-sm text-[#172033] placeholder:text-[#64748B] dark:border-slate-700 dark:bg-navy-950 dark:text-white dark:placeholder:text-slate-500"
                />
              </div>

              <div>
                <label
                  htmlFor="source-type"
                  className="block text-xs font-semibold uppercase tracking-wider text-[#334155] dark:text-slate-300"
                >
                  Source Type
                </label>
                <select
                  id="source-type"
                  value={sourceType}
                  onChange={(e) => setSourceType(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-[#CBD5E1] bg-white px-3.5 py-2 text-sm text-[#172033] dark:border-slate-700 dark:bg-navy-950 dark:text-white"
                >
                  {SOURCE_TYPES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="project-category"
                  className="block text-xs font-semibold uppercase tracking-wider text-[#334155] dark:text-slate-300"
                >
                  Project Category
                </label>
                <select
                  id="project-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-700 bg-navy-950 px-3.5 py-2 text-sm text-white"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Paste client messages textarea */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="raw-message"
                  className="block text-xs font-semibold uppercase tracking-wider text-slate-300"
                >
                  Paste client messages
                </label>
                <div className="flex items-center gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1 text-[11px] font-medium text-blue-300 hover:border-blue-500/50">
                    <Upload className="h-3 w-3" />
                    <span>Import WhatsApp / .eml / Slack (.zip, .json)</span>
                    <input
                      type="file"
                      accept=".txt,.eml,.json,.zip"
                      multiple
                      onChange={handleFileUpload}
                      className="sr-only"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => handleDetectSpeakers()}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-navy-950 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:border-blue-500/50 hover:text-white"
                  >
                    <Users className="h-3 w-3" />
                    <span>Detect speakers</span>
                  </button>
                  <span
                    className={`font-mono text-xs ${
                      tooLong ? 'font-bold text-rose-400' : 'text-slate-400'
                    }`}
                  >
                    {rawMessage.length.toLocaleString()} / {effectiveCap.toLocaleString()} chars (
                    {remaining.toLocaleString()} left)
                  </span>
                </div>
              </div>
              <textarea
                id="raw-message"
                rows={9}
                value={rawMessage}
                onChange={(e) => {
                  setRawMessage(e.target.value);
                  if (cleanPreview) setCleanPreview(null);
                  if (importState) setImportState(null);
                }}
                placeholder="Paste WhatsApp chat export, email thread, Slack messages, or raw client notes..."
                className="mt-1.5 w-full rounded-xl border border-slate-700 bg-navy-950 p-3.5 font-mono text-xs sm:text-sm leading-relaxed text-slate-100 placeholder:text-slate-500"
              />
              {!importState?.is_multi_speaker && (
                <p className="mt-1.5 text-[11px] text-[#64748B] dark:text-slate-400">
                  Plain pasted text with no speakers is treated as one <strong>Client</strong> message as declared on this page.
                </p>
              )}
            </div>

            {/* Ambiguous Date Format Prompt */}
            {importState?.date_format_ambiguous && (
              <div className="rounded-xl border border-amber-500/45 bg-amber-500/10 p-3.5 text-xs text-amber-100 space-y-2">
                <p className="font-bold text-amber-200">
                  Date format in WhatsApp export is ambiguous (DD/MM vs MM/DD)
                </p>
                <div className="flex flex-wrap gap-2">
                  {[
                    { val: 'dmy', label: 'DD/MM/YYYY (Day first)' },
                    { val: 'mdy', label: 'MM/DD/YYYY (Month first)' },
                  ].map((opt) => (
                    <button
                      key={opt.val}
                      type="button"
                      onClick={() => {
                        setDatePref(opt.val);
                        handleDetectSpeakers(opt.val);
                      }}
                      className={`rounded-lg border px-3 py-1 font-semibold ${
                        datePref === opt.val
                          ? 'border-amber-400 bg-amber-500/25 text-white'
                          : 'border-amber-500/30 bg-navy-950 text-amber-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Who is the client? Speaker Role Assignment */}
            {importState?.is_multi_speaker && (importState?.participants || []).length > 0 && (
              <div
                data-testid="who-is-client-panel"
                className="rounded-xl border border-blue-500/40 bg-blue-950/15 p-4 space-y-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-blue-400" />
                    <h3 className="font-bold text-white">Who is the client?</h3>
                  </div>
                  <span className="text-[11px] text-slate-300">
                    Assign every speaker (at least 1 <strong>Client</strong> required; no default guessed).
                  </span>
                </div>
                {importState.attachments?.length > 0 && (
                  <p className="text-[11px] text-slate-400">
                    Ignored email attachments: {importState.attachments.join(', ')}
                  </p>
                )}
                {importState.warnings?.map((w, i) => (
                  <p key={i} className="text-[11px] text-amber-300">
                    {w}
                  </p>
                ))}
                <div className="space-y-2">
                  {importState.participants.map((pt) => (
                    <div
                      key={pt.sender}
                      className="flex flex-col gap-2 rounded-lg border border-slate-800 bg-navy-950/90 p-2.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-bold text-white">{pt.sender}</p>
                        <p className="text-[11px] text-slate-400">
                          {pt.message_count} message(s)
                          {pt.first_timestamp ? ` • ${pt.first_timestamp}` : ''}
                          {pt.last_timestamp && pt.last_timestamp !== pt.first_timestamp
                            ? ` -> ${pt.last_timestamp}`
                            : ''}
                        </p>
                      </div>
                      <select
                        aria-label={`Assign role for ${pt.sender}`}
                        value={participantRoles[pt.sender] || ''}
                        onChange={(e) =>
                          setParticipantRoles((prev) => ({ ...prev, [pt.sender]: e.target.value }))
                        }
                        className="rounded-lg border border-slate-700 bg-navy-900 px-2.5 py-1.5 text-xs text-white"
                      >
                        <option value="">-- Select role --</option>
                        <option value="client">Client</option>
                        <option value="builder">Builder / team</option>
                        <option value="other">Other</option>
                        <option value="ignore">Ignore</option>
                      </select>
                    </div>
                  ))}
                </div>

                {/* Editable Per-Message Preview before analysis */}
                {(importState.cleaned_messages || []).length > 0 && (
                  <div
                    data-testid="editable-import-preview"
                    className="mt-3 border-t border-blue-500/30 pt-3 space-y-2"
                  >
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-200">
                      Editable Message Preview ({importState.cleaned_messages.length} messages)
                    </p>
                    <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
                      {importState.cleaned_messages.map((m) => (
                        <div
                          key={m.message_id}
                          className="rounded-lg border border-slate-800 bg-navy-950/90 p-2.5 space-y-1.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[10px] text-slate-400">
                                {m.message_id}
                              </span>
                              <input
                                type="text"
                                aria-label={`Sender for ${m.message_id}`}
                                value={m.sender || ''}
                                onChange={(e) =>
                                  handleEditImportedMessage(m.message_id, { sender: e.target.value })
                                }
                                className="rounded border border-slate-700 bg-navy-900 px-2 py-0.5 text-[11px] font-semibold text-white"
                              />
                              {(m.raw_timestamp || m.timestamp) && (
                                <span className="text-[10px] text-slate-400">
                                  {m.raw_timestamp || m.timestamp}
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRemoveImportedMessage(m.message_id)}
                              className="rounded border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] text-rose-200 hover:bg-rose-500/20"
                            >
                              Remove
                            </button>
                          </div>
                          <textarea
                            rows={2}
                            aria-label={`Message text for ${m.message_id}`}
                            value={m.cleaned_text || ''}
                            onChange={(e) =>
                              handleEditImportedMessage(m.message_id, {
                                cleaned_text: e.target.value,
                                raw_text: e.target.value,
                              })
                            }
                            className="w-full rounded border border-slate-800 bg-navy-900 px-2.5 py-1 font-mono text-[11px] text-slate-100"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Thread cleaner bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-navy-950/70 px-3.5 py-2.5">
              <div className="text-xs text-slate-300">
                <span className="font-semibold text-white">Thread Cleaner:</span>{' '}
                Strips timestamps, prefixes, Forwarded lines, signatures, and reply chains while preserving message IDs.
              </div>
              <button
                type="button"
                disabled={cleaning}
                onClick={handleCleanThread}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-500/40 bg-blue-500/15 px-3 py-1.5 text-xs font-semibold text-blue-200 hover:bg-blue-500/25 disabled:opacity-50"
              >
                {cleaning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eraser className="h-3.5 w-3.5" />}
                <span>Clean thread</span>
              </button>
            </div>

            {/* Before/After Thread Cleaner Preview */}
            {cleanPreview && (
              <div className="rounded-xl border border-blue-500/35 bg-navy-950 p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>{cleanPreview.summary}</span>
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] text-slate-400">
                      {cleanPreview.messages.map((m) => m.message_id).join(', ')}
                    </span>
                    <button
                      type="button"
                      onClick={() => setRawMessage(cleanPreview.after)}
                      className="rounded-md bg-blue-600/25 border border-blue-500/40 px-2.5 py-1 font-semibold text-blue-200 hover:bg-blue-600/35"
                    >
                      Apply cleaned text
                    </button>
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-slate-800 bg-navy-900/70 p-2.5">
                    <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Before
                    </p>
                    <pre className="whitespace-pre-wrap font-mono text-[11px] text-slate-400 max-h-36 overflow-y-auto">
                      {cleanPreview.before}
                    </pre>
                  </div>
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/15 p-2.5">
                    <p className="mb-1 text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                      After (Cleaned)
                    </p>
                    <pre className="whitespace-pre-wrap font-mono text-[11px] text-slate-100 max-h-36 overflow-y-auto">
                      {cleanPreview.after}
                    </pre>
                  </div>
                </div>
              </div>
            )}

            {/* Privacy Notice + PII Warning Banner with Redact */}
            <div className="space-y-2.5">
              <div className="flex items-start gap-2.5 rounded-xl border border-slate-700/80 bg-navy-950/70 p-3 text-xs text-slate-300">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                <div>
                  <p className="font-semibold text-slate-200">Privacy & Untrusted Data Notice</p>
                  <p className="mt-0.5 text-slate-400">
                    Pasted text is sent to the AI provider. Remove personal details first.
                  </p>
                </div>
              </div>

              {piiSummary.total > 0 && (
                <div
                  role="status"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/50 bg-amber-500/15 p-3 text-xs text-amber-100"
                >
                  <div>
                    <span className="font-bold">Personal details detected:</span>{' '}
                    {[
                      piiSummary.phones > 0 ? `${piiSummary.phones} phone` : '',
                      piiSummary.emails > 0 ? `${piiSummary.emails} email` : '',
                      piiSummary.urls > 0 ? `${piiSummary.urls} URL` : '',
                    ]
                      .filter(Boolean)
                      .join(', ')}
                    . Mask them before sending.
                  </div>
                  <button
                    type="button"
                    onClick={handleRedact}
                    className="rounded-lg border border-amber-400/60 bg-amber-500/25 px-3 py-1 font-semibold text-white hover:bg-amber-500/35"
                  >
                    Redact
                  </button>
                </div>
              )}
            </div>

            {/* Inline Validation Errors */}
            {error && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-sm text-rose-200"
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Mode Toggle + Primary Action */}
            <div className="flex flex-col gap-3 border-t border-slate-800 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div
                  role="group"
                  aria-label="Analysis mode toggle"
                  className="inline-flex rounded-xl border border-slate-700 bg-navy-950 p-1 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => setMode('ai')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition ${
                      mode === 'ai'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>AI mode (Groq)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('demo')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition ${
                      mode === 'demo'
                        ? 'bg-violet-600 text-white'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <Cpu className="h-3.5 w-3.5" />
                    <span>Demo mode (rule-based)</span>
                  </button>
                </div>
                {mode === 'ai' && modeInfo && !modeInfo.groq_configured && (
                  <p className="text-[11px] text-amber-300">
                    No Groq key configured on backend; AI mode falls back to rule-based verification.
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={loading || tooLong}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-5 py-2.5 text-sm font-semibold text-white shadow-glow transition hover:from-blue-500 hover:to-violet-500 disabled:opacity-50"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>
                  {loading ? `${PROGRESS_STEPS[progressIdx]}...` : 'Analyse Requirements'}
                </span>
              </button>
            </div>

            {/* Full-Screen Processing Overlay while Analysing */}
            {loading && (
              <div
                role="status"
                aria-live="polite"
                aria-label="Analysis progress"
                className="fixed inset-0 z-50 flex items-center justify-center bg-[#070B14]/95 px-4 backdrop-blur-md"
              >
                <div className="w-full max-w-lg rounded-2xl border border-blue-500/40 bg-navy-900 p-7 shadow-2xl">
                  <div className="flex items-center gap-3">
                    <Loader2 className="h-6 w-6 animate-spin text-blue-400" aria-hidden="true" />
                    <div>
                      <h2 className="text-base font-extrabold text-white">
                        Verifying Client Requirements...
                      </h2>
                      <p className="text-xs text-slate-400">
                        Running Trust Layer quote matching and Safe-to-Start gate scoring
                      </p>
                    </div>
                  </div>
                  <ol className="mt-5 space-y-2.5 text-xs">
                    {PROGRESS_STEPS.map((label, idx) => (
                      <li
                        key={label}
                        className={`flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 font-semibold ${
                          idx < progressIdx
                            ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                            : idx === progressIdx
                              ? 'border-blue-500/50 bg-blue-600/20 text-white'
                              : 'border-slate-800 bg-navy-950/70 text-slate-500'
                        }`}
                      >
                        <span className="font-mono">
                          {idx < progressIdx ? '✓' : idx === progressIdx ? '●' : `${idx + 1}.`}
                        </span>
                        <span>{label}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
            )}
          </form>

          {/* RIGHT COLUMN: Sample Presets Cards */}
          <aside className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 space-y-4 shadow-sm dark:border-slate-800 dark:bg-[#0B1120] dark:bg-navy-900/90 dark:shadow-none lg:col-span-5">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-wider text-[#172033] dark:text-white">
                Sample Presets
              </h2>
              <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400">
                Click any client scenario below to populate the message thread, project name, and client fields.
              </p>
            </div>

            <div className="space-y-3">
              {SAMPLE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPreset(preset)}
                  className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-left transition hover:border-[#2563EB]/50 hover:bg-white dark:border-slate-800 dark:bg-navy-950/80 dark:hover:border-blue-500/50 dark:hover:bg-navy-900"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#172033] dark:text-white">{preset.title}</span>
                    <span className="rounded bg-blue-50 px-2 py-0.5 text-[10px] font-medium text-[#2563EB] dark:bg-slate-800 dark:text-blue-300">
                      {preset.sourceType}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[#64748B] dark:text-slate-400">{preset.subtitle}</p>
                </button>
              ))}
            </div>
          </aside>
        </div>
      </div>
    </AppLayout>
  );
}
