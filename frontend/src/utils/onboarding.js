/**
 * Deterministic first-time onboarding, next-action computation,
 * workflow progress derivation, and guided tour state helpers.
 *
 * All state is persisted strictly in localStorage under a versioned key
 * wrapped in try/catch, and all project statuses are derived purely from
 * real backend project fields without fake states or analytics.
 */

export const ONBOARDING_STORAGE_KEY = 'briefready_onboarding_v1';

export const DEFAULT_ONBOARDING_STATE = {
  welcomeDismissed: false,
  tourActive: false,
  tourStep: 0,
  tourCompleted: false,
};

export function loadOnboardingState() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_ONBOARDING_STATE };
    }
    const raw = window.localStorage.getItem(ONBOARDING_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ONBOARDING_STATE };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_ONBOARDING_STATE };
    }
    return {
      welcomeDismissed: Boolean(parsed.welcomeDismissed),
      tourActive: Boolean(parsed.tourActive),
      tourStep: Number.isInteger(parsed.tourStep) && parsed.tourStep >= 0 ? parsed.tourStep : 0,
      tourCompleted: Boolean(parsed.tourCompleted),
    };
  } catch {
    return { ...DEFAULT_ONBOARDING_STATE };
  }
}

export function saveOnboardingState(nextState) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(
      ONBOARDING_STORAGE_KEY,
      JSON.stringify({
        welcomeDismissed: Boolean(nextState.welcomeDismissed),
        tourActive: Boolean(nextState.tourActive),
        tourStep: Number.isInteger(nextState.tourStep) && nextState.tourStep >= 0 ? nextState.tourStep : 0,
        tourCompleted: Boolean(nextState.tourCompleted),
      })
    );
  } catch {
    // Ignore storage quota or private-mode errors safely
  }
}

function isQuestionClosed(q) {
  return Boolean(q?.answered) || q?.status === 'answered' || q?.status === 'removed';
}

function isDebtClosed(d) {
  return Boolean(d?.resolved) || d?.status === 'resolved';
}

/**
 * Determine whether participant roles are required and missing a Client assignment.
 */
export function hasUnassignedRequiredRoles(project) {
  if (!project) return false;
  const participants = Array.isArray(project.participants) ? project.participants : [];
  const roles = project.participant_roles && typeof project.participant_roles === 'object'
    ? project.participant_roles
    : {};
  const isMulti = Boolean(project.import_metadata?.is_multi_speaker) || participants.length > 1;
  if (!isMulti && participants.length === 0) return false;
  if (participants.length === 0) return false;
  const roleValues = participants.map((p) => {
    const key = typeof p === 'string' ? p : (p?.name || p?.sender || '');
    return String(roles[key] || p?.role || '').toLowerCase();
  });
  return !roleValues.includes('client');
}

/**
 * Compute deterministic "What happens next?" action from real project state.
 *
 * States covered cleanly:
 * - no_projects: no projects exist -> New Brief or Try Example
 * - no_conversation: project exists with no raw/cleaned conversation
 * - not_analysed: conversation imported, but zero requirements extracted yet
 * - roles_unassigned: multi-speaker thread missing a Client role assignment
 * - assumptions_pending: pending AI/builder suggestions or unverified assumptions
 * - conflicts_or_questions_open: open contradictions, open blocking questions, or blocking debt
 * - readiness_red_or_amber: verdict is RED or AMBER (surfaces top Path-to-Green item)
 * - green_no_pack: readiness GREEN, no sign-off pack created yet (or pack outdated)
 * - ready_to_export: readiness GREEN and up-to-date pack / ready to export
 */
export function computeNextAction(project, projectsCount = 0) {
  if (!project && (!projectsCount || projectsCount === 0)) {
    return {
      key: 'no_projects',
      badge: 'Get started',
      tone: 'blue',
      title: 'Create your first project brief',
      description: 'Paste a client chat, WhatsApp export, email thread, or load the sample clothing-store project to see BriefReady verify every claim.',
      ctaLabel: 'Create New Brief',
      to: '/new',
      secondaryAction: 'load_example',
      secondaryLabel: 'Try example project',
    };
  }

  if (!project) {
    return {
      key: 'select_project',
      badge: 'Select workspace',
      tone: 'blue',
      title: 'Open a project to inspect next steps',
      description: 'Choose any project from your list or create a new brief from a client conversation.',
      ctaLabel: 'Browse All Projects',
      to: '/projects',
    };
  }

  const pid = project.id;
  const rawText = (project.raw_message || '').trim();
  const cleanedMessages = Array.isArray(project.cleaned_messages) ? project.cleaned_messages : [];
  const hasConversation = Boolean(rawText) || cleanedMessages.length > 0;
  const reqs = Array.isArray(project.requirements) ? project.requirements : [];

  if (!hasConversation) {
    return {
      key: 'no_conversation',
      badge: 'Step 1: Import',
      tone: 'amber',
      title: 'Import a client conversation',
      description: 'This project does not have a conversation yet. Import WhatsApp text, an email thread, Slack JSON, or plain messages to start verification.',
      ctaLabel: 'Import Conversation',
      to: '/new',
    };
  }

  if (hasUnassignedRequiredRoles(project)) {
    return {
      key: 'roles_unassigned',
      badge: 'Speaker roles required',
      tone: 'amber',
      title: 'Assign who is the Client in this thread',
      description: 'Only messages from speakers marked as Client can produce "Client said" evidence. Assign participant roles in the workspace.',
      ctaLabel: 'Assign Participant Roles',
      to: `/project/${pid}/workspace`,
    };
  }

  const isSummaryOnly = !('requirements' in project);
  const reqCount = isSummaryOnly ? (project.requirement_count ?? 0) : reqs.length;

  if (reqCount === 0) {
    return {
      key: 'not_analysed',
      badge: 'Step 2: Analyse',
      tone: 'amber',
      title: 'Conversation imported — run analysis',
      description: 'Extract requirements, run the Trust Layer quote and meaning checks, and flag ambiguities before estimating.',
      ctaLabel: 'Open Brief Workspace',
      to: `/project/${pid}/workspace`,
    };
  }

  const suggestions = Array.isArray(project.ai_suggestions) ? project.ai_suggestions : [];
  const unverified = Array.isArray(project.unverified_assumptions) ? project.unverified_assumptions : [];
  const pendingSuggestions = suggestions.filter((s) => s.status === 'suggested').length;
  const pendingHumanReview = reqs.filter((r) => r.status === 'pending_review').length;

  if (pendingSuggestions > 0 || unverified.length > 0 || pendingHumanReview > 0) {
    const count = pendingSuggestions + unverified.length + pendingHumanReview;
    return {
      key: 'assumptions_pending',
      badge: 'Assumptions pending',
      tone: 'amber',
      title: `Review ${count} unconfirmed item${count === 1 ? '' : 's'}`,
      description: pendingSuggestions > 0 || unverified.length > 0
        ? 'AI suggestions and builder-proposed claims stay isolated from confirmed scope until you approve, edit, or ask the client.'
        : 'Quote-verified items need your human review before counting as confirmed scope.',
      ctaLabel: pendingSuggestions > 0 || unverified.length > 0 ? 'Review Assumption Firewall' : 'Review in Workspace',
      to: pendingSuggestions > 0 || unverified.length > 0 ? `/project/${pid}/firewall` : `/project/${pid}/workspace`,
    };
  }

  const contradictions = Array.isArray(project.readiness_data?.open_contradictions)
    ? project.readiness_data.open_contradictions
    : reqs.filter((r) => String(r.semantic_verified || '').toLowerCase() === 'contradicted');
  const openQuestions = (Array.isArray(project.questions) ? project.questions : []).filter((q) => !isQuestionClosed(q));
  const blockingQuestions = openQuestions.filter((q) => q.priority === 'blocking');
  const openBlockingDebt = (Array.isArray(project.debt_items) ? project.debt_items : []).filter(
    (d) => !isDebtClosed(d) && d.priority === 'blocking'
  );

  if (contradictions.length > 0) {
    return {
      key: 'conflicts_open',
      badge: 'Conflict detected',
      tone: 'red',
      title: `Resolve ${contradictions.length} contradiction${contradictions.length === 1 ? '' : 's'}`,
      description: 'A requirement conflicts with an earlier client statement. Keep the original quote, accept the new statement, or mark it To Be Confirmed.',
      ctaLabel: 'Inspect Conflicts',
      to: `/project/${pid}/versions`,
    };
  }

  if (blockingQuestions.length > 0 || openBlockingDebt.length > 0) {
    const totalBlockers = blockingQuestions.length || openBlockingDebt.length;
    const goToQuestions = blockingQuestions.length > 0;
    return {
      key: 'questions_or_blockers_open',
      badge: 'Blocking clarifications',
      tone: 'red',
      title: `Clarify ${totalBlockers} blocking item${totalBlockers === 1 ? '' : 's'} with the client`,
      description: goToQuestions
        ? 'Send the prioritized blocking questions to the client and paste their reply into Reply Merge.'
        : 'Blocking ambiguity debt prevents a safe scope lock. Review debt items or generate questions.',
      ctaLabel: goToQuestions ? 'Copy Clarification Questions' : 'Open Debt Tracker',
      to: goToQuestions ? `/project/${pid}/questions` : `/project/${pid}/debt`,
    };
  }

  const verdict = String(project.readiness_verdict || 'RED').toUpperCase();
  const score = typeof project.readiness_score === 'number' ? Math.round(project.readiness_score * 10) / 10 : 0;

  if (verdict === 'RED' || verdict === 'AMBER') {
    const topStep = Array.isArray(project.path_to_green?.steps) && project.path_to_green.steps.length > 0
      ? project.path_to_green.steps[0]
      : null;
    const missingCritical = Array.isArray(project.readiness_data?.missing_critical_items)
      ? project.readiness_data.missing_critical_items
      : [];
    const hint = topStep?.action || topStep?.title || (missingCritical.length > 0 ? `Resolve missing critical item: ${missingCritical[0]}` : 'Review remaining Unclear or Missing pillars.');

    return {
      key: 'readiness_not_green',
      badge: `${verdict} (${score}/100)`,
      tone: verdict === 'RED' ? 'red' : 'amber',
      title: verdict === 'RED' ? 'Do not start — resolve critical gaps' : 'Clarify remaining gaps to reach Green',
      description: hint,
      ctaLabel: 'Open Readiness Gate',
      to: `/project/${pid}/readiness`,
    };
  }

  const packs = Array.isArray(project.signoff_packs) ? project.signoff_packs : [];
  const hasPack = packs.length > 0;
  const packOutdated = Boolean(project.pack_outdated);

  if (!hasPack || packOutdated) {
    return {
      key: 'green_no_pack',
      badge: 'GREEN — Ready for criteria',
      tone: 'green',
      title: packOutdated ? 'Brief changed — regenerate Client Sign-Off Pack' : 'Ready to lock scope and export Sign-Off Pack',
      description: packOutdated
        ? 'New replies or requirement updates invalidated the previous pack. Review acceptance criteria and export an updated version.'
        : 'Your project passed the Safe-to-Start gate (GREEN). Review or add acceptance criteria and generate the final brief & Sign-Off Pack.',
      ctaLabel: 'Prepare Final Brief & Export',
      to: `/project/${pid}/export`,
    };
  }

  return {
    key: 'ready_to_export',
    badge: 'GREEN — Ready to export',
    tone: 'green',
    title: 'Brief & Sign-Off Pack ready to share',
    description: 'All critical items are confirmed and your Sign-Off Pack is up to date. Export PDF/Markdown or share the confirmation link.',
    ctaLabel: 'Open Export View',
    to: `/project/${pid}/export`,
  };
}

/**
 * Derive the 6-step Workflow Indicator purely from real project data.
 * Status values: 'Completed' | 'In progress' | 'Needs attention' | 'Not started' | 'Unavailable'
 */
export function computeWorkflowSteps(project) {
  if (!project) {
    return [
      { id: 1, label: 'Import', status: 'Not started', to: '/new', detail: 'Import a conversation' },
      { id: 2, label: 'Analyse', status: 'Not started', to: '/new', detail: 'Run extraction & Trust Layer' },
      { id: 3, label: 'Review assumptions', status: 'Not started', to: null, detail: 'Open a project first' },
      { id: 4, label: 'Resolve questions & conflicts', status: 'Not started', to: null, detail: 'Open a project first' },
      { id: 5, label: 'Check readiness', status: 'Not started', to: null, detail: 'Open a project first' },
      { id: 6, label: 'Final brief & sign-off', status: 'Not started', to: null, detail: 'Open a project first' },
    ];
  }

  const pid = project.id;
  const hasConversation = Boolean((project.raw_message || '').trim()) || (Array.isArray(project.cleaned_messages) && project.cleaned_messages.length > 0);
  const rolesNeeded = hasUnassignedRequiredRoles(project);
  const reqs = Array.isArray(project.requirements) ? project.requirements : [];
  const hasReqs = reqs.length > 0;

  // Step 1: Import
  const step1Status = !hasConversation
    ? 'Not started'
    : rolesNeeded
      ? 'Needs attention'
      : 'Completed';

  // Step 2: Analyse
  const step2Status = !hasConversation
    ? 'Not started'
    : hasReqs
      ? 'Completed'
      : 'In progress';

  // Step 3: Review assumptions
  const suggestions = Array.isArray(project.ai_suggestions) ? project.ai_suggestions : [];
  const unverified = Array.isArray(project.unverified_assumptions) ? project.unverified_assumptions : [];
  const pendingSuggestions = suggestions.filter((s) => s.status === 'suggested').length;
  const pendingReviewReqs = reqs.filter((r) => r.status === 'pending_review').length;
  const hasAnyFirewallWork = suggestions.length > 0 || unverified.length > 0;
  let step3Status = 'Not started';
  if (hasReqs) {
    if (pendingSuggestions > 0 || unverified.length > 0 || pendingReviewReqs > 0) {
      step3Status = 'Needs attention';
    } else if (hasAnyFirewallWork || reqs.some((r) => r.status === 'confirmed')) {
      step3Status = 'Completed';
    } else {
      step3Status = 'In progress';
    }
  }

  // Step 4: Resolve questions and conflicts
  const openContradictions = Array.isArray(project.readiness_data?.open_contradictions)
    ? project.readiness_data.open_contradictions.length
    : reqs.filter((r) => String(r.semantic_verified || '').toLowerCase() === 'contradicted').length;
  const debtItems = Array.isArray(project.debt_items) ? project.debt_items : [];
  const openDebt = debtItems.filter((d) => !isDebtClosed(d));
  const openBlockingDebt = openDebt.filter((d) => d.priority === 'blocking');
  const questions = Array.isArray(project.questions) ? project.questions : [];
  const openQuestions = questions.filter((q) => !isQuestionClosed(q));
  const openBlockingQuestions = openQuestions.filter((q) => q.priority === 'blocking');
  let step4Status = 'Not started';
  if (hasReqs) {
    if (openContradictions > 0 || openBlockingDebt.length > 0 || openBlockingQuestions.length > 0) {
      step4Status = 'Needs attention';
    } else if (openDebt.length > 0 || openQuestions.length > 0) {
      step4Status = 'In progress';
    } else {
      step4Status = 'Completed';
    }
  }

  // Step 5: Check readiness
  const verdict = String(project.readiness_verdict || 'RED').toUpperCase();
  let step5Status = 'Not started';
  if (hasReqs) {
    if (verdict === 'GREEN') step5Status = 'Completed';
    else if (verdict === 'AMBER') step5Status = 'In progress';
    else step5Status = 'Needs attention';
  }

  // Step 6: Final brief and sign-off
  const packs = Array.isArray(project.signoff_packs) ? project.signoff_packs : [];
  const clientConfirmed = project.brief_approval?.status === 'confirmed';
  const packOutdated = Boolean(project.pack_outdated);
  let step6Status = 'Not started';
  if (verdict === 'GREEN') {
    if (packOutdated) {
      step6Status = 'Needs attention';
    } else if (packs.length > 0 || clientConfirmed) {
      step6Status = 'Completed';
    } else {
      step6Status = 'In progress';
    }
  } else if (hasReqs) {
    step6Status = 'Not started';
  }

  return [
    {
      id: 1,
      label: 'Import',
      status: step1Status,
      to: hasConversation ? `/project/${pid}/workspace` : '/new',
      detail: rolesNeeded ? 'Assign Client role' : hasConversation ? 'Conversation loaded' : 'Paste or upload thread',
    },
    {
      id: 2,
      label: 'Analyse',
      status: step2Status,
      to: `/project/${pid}/workspace`,
      detail: hasReqs ? `${reqs.length} requirements checked` : 'Pending extraction',
    },
    {
      id: 3,
      label: 'Review assumptions',
      status: step3Status,
      to: `/project/${pid}/firewall`,
      detail: pendingSuggestions + unverified.length > 0
        ? `${pendingSuggestions + unverified.length} pending review`
        : hasReqs ? 'No unreviewed assumptions' : 'Waiting for analysis',
    },
    {
      id: 4,
      label: 'Resolve questions & conflicts',
      status: step4Status,
      to: openContradictions > 0 ? `/project/${pid}/versions` : openBlockingQuestions.length > 0 ? `/project/${pid}/questions` : `/project/${pid}/debt`,
      detail: openContradictions > 0
        ? `${openContradictions} conflict(s) open`
        : openDebt.length > 0 || openQuestions.length > 0
          ? `${openDebt.length} debt, ${openQuestions.length} open Qs`
          : hasReqs ? 'All clear' : 'Waiting for analysis',
    },
    {
      id: 5,
      label: 'Check readiness',
      status: step5Status,
      to: `/project/${pid}/readiness`,
      detail: hasReqs ? `${verdict} (${Math.round(project.readiness_score ?? 0)}/100)` : 'Not scored yet',
    },
    {
      id: 6,
      label: 'Final brief & sign-off',
      status: step6Status,
      to: `/project/${pid}/export`,
      detail: verdict !== 'GREEN'
        ? 'Requires GREEN gate for Sign-Off Pack'
        : packOutdated
          ? 'Pack outdated — regenerate'
          : packs.length > 0 ? 'Sign-Off Pack saved' : 'Ready to generate',
    },
  ];
}
