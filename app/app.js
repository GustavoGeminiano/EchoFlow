const params = new URLSearchParams(window.location.search);
const APP_TOKEN = params.get('token') ?? '';

const state = {
  screen: 'new',
  monitors: [],
  pendingTask: null,
  currentRun: null,
  steps: [],
  selectedStepIndex: -1,
  logs: [],
  eventSource: null,
  tasks: [],
  previewTask: null,
};

const els = {
  asciiBackdrop: document.getElementById('backdrop-ascii'),
  toast: document.getElementById('toast-banner'),
  globalStatus: document.getElementById('global-status-pill'),
  navTabs: [...document.querySelectorAll('.nav-tab')],
  screens: [...document.querySelectorAll('[data-screen-panel]')],

  // Screen 1: New task
  newTaskForm: document.getElementById('new-task-form'),
  goalInput: document.getElementById('goal-input'),
  harnessSelect: document.getElementById('harness-select'),
  profileSelect: document.getElementById('profile-select'),
  modeSelect: document.getElementById('mode-select'),
  monitorField: document.getElementById('monitor-field'),
  monitorSelect: document.getElementById('monitor-select'),
  monitorHint: document.getElementById('monitor-hint'),
  refreshMonitorsBtn: document.getElementById('refresh-monitors-btn'),
  startTaskBtn: document.getElementById('start-task-btn'),

  // Screen 2: Confirm criterion
  confirmGoalText: document.getElementById('confirm-goal-text'),
  confirmConfigText: document.getElementById('confirm-config-text'),
  criterionInput: document.getElementById('criterion-input'),
  criterionChecklist: document.getElementById('criterion-checklist'),
  criterionConfirmCheckbox: document.getElementById('criterion-confirm-checkbox'),
  confirmBackBtn: document.getElementById('confirm-back-btn'),
  confirmStartBtn: document.getElementById('confirm-start-btn'),

  // Screen 3: Live execution
  liveTitle: document.getElementById('live-title'),
  liveCriterionDisplay: document.getElementById('live-criterion-display'),
  stopRunBtn: document.getElementById('stop-run-btn'),
  liveStatusBadge: document.getElementById('live-status-badge'),
  liveModeBadge: document.getElementById('live-mode-badge'),
  liveStepsBadge: document.getElementById('live-steps-badge'),
  liveSseBadge: document.getElementById('live-sse-badge'),
  liveRunIdLabel: document.getElementById('live-run-id-label'),
  followLiveCheckbox: document.getElementById('follow-live-checkbox'),
  liveScreenshotImg: document.getElementById('live-screenshot-img'),
  screenshotPlaceholder: document.getElementById('screenshot-placeholder'),
  screenshotCaption: document.getElementById('screenshot-caption'),
  liveStepsList: document.getElementById('live-steps-list'),
  liveLogsPre: document.getElementById('live-logs-pre'),
  saveRunBar: document.getElementById('save-run-bar'),
  saveTaskName: document.getElementById('save-task-name'),
  saveRunBtn: document.getElementById('save-run-btn'),

  // Screen 4: Saved tasks
  refreshTasksBtn: document.getElementById('refresh-tasks-btn'),
  savedTasksList: document.getElementById('saved-tasks-list'),

  // Screen 5: Preview
  previewTitle: document.getElementById('preview-title'),
  previewGoal: document.getElementById('preview-goal'),
  previewBadges: document.getElementById('preview-badges'),
  previewDoneCard: document.getElementById('preview-done-card'),
  previewDoneCriterion: document.getElementById('preview-done-criterion'),
  previewStepsList: document.getElementById('preview-steps-list'),
  previewControls: document.getElementById('preview-controls'),
  replayFallbackSelect: document.getElementById('replay-fallback-select'),
  previewConfirmCheckbox: document.getElementById('preview-confirm-checkbox'),
  previewBackBtn: document.getElementById('preview-back-btn'),
  previewReplayBtn: document.getElementById('preview-replay-btn'),
};

function withToken(urlPath) {
  const sep = urlPath.includes('?') ? '&' : '?';
  return `${urlPath}${sep}token=${encodeURIComponent(APP_TOKEN)}`;
}

async function apiRequest(urlPath, options = {}) {
  const headers = {
    'X-EchoFlow-Token': APP_TOKEN,
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers ?? {}),
  };
  const response = await fetch(withToken(urlPath), {
    ...options,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Erro HTTP ${response.status}`);
  }
  return data;
}

let toastTimer = null;
function showToast(message, isError = false) {
  clearTimeout(toastTimer);
  els.toast.textContent = message;
  els.toast.classList.toggle('is-error', isError);
  els.toast.hidden = false;
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 5500);
}

function buildAsciiBackdrop() {
  const glyphs = ['·', '∘', '∶', '┼', '─', '░', '╱', ' '];
  const rows = [];
  for (let r = 0; r < 42; r++) {
    let line = '';
    for (let c = 0; c < 76; c++) {
      const idx = (r * 7 + c * 13 + (r ^ c)) % glyphs.length;
      line += glyphs[idx];
    }
    rows.push(line);
  }
  els.asciiBackdrop.textContent = rows.join('\n');
  const lit = document.getElementById('backdrop-ascii-lit');
  if (lit) lit.textContent = els.asciiBackdrop.textContent;
}

/* Motion layer shared with site/: DeskLens, tab indicator, ripple, sheen, ASCII spotlight. */
const motion = {
  reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
  fine: matchMedia('(hover: hover) and (pointer: fine)').matches,
  live: false,
};

function setAgentLive(live, monitorLabel) {
  if (live === motion.live) return;
  motion.live = live;
  document.documentElement.classList.toggle('agent-live', live);
  const tag = document.getElementById('desklens-tag');
  if (tag && live) tag.textContent = monitorLabel ? `Agente no controle, ${monitorLabel}` : 'Agente no controle';
}

function flashHalt() {
  const lens = document.getElementById('desklens');
  const tag = document.getElementById('desklens-tag');
  const shell = document.querySelector('.app-shell');
  if (!lens) return;
  lens.classList.add('halt');
  if (tag) tag.textContent = 'Parado pelo usuário';
  shell?.classList.remove('halted');
  void shell?.offsetWidth;
  shell?.classList.add('halted');
  setTimeout(() => lens.classList.remove('halt'), 1100);
}

function placeNavIndicator() {
  const nav = document.querySelector('.screen-nav');
  const active = nav?.querySelector('.nav-tab.is-active');
  if (!nav || !active) return;
  let ind = nav.querySelector('.nav-ind');
  if (!ind) {
    ind = document.createElement('span');
    ind.className = 'nav-ind';
    ind.setAttribute('aria-hidden', 'true');
    nav.prepend(ind);
    nav.classList.add('has-nav-ind');
  }
  ind.style.width = `${active.offsetWidth}px`;
  ind.style.height = `${active.offsetHeight}px`;
  ind.style.transform = `translate(${active.offsetLeft}px, ${active.offsetTop}px)`;
}

function initMotion() {
  placeNavIndicator();
  addEventListener('resize', placeNavIndicator);
  document.fonts?.ready.then(placeNavIndicator);

  document.addEventListener('pointerdown', event => {
    const btn = event.target.closest('.btn');
    if (!btn || btn.disabled || motion.reduced) return;
    const rect = btn.getBoundingClientRect();
    const dot = document.createElement('span');
    dot.className = 'ripple';
    dot.style.left = `${event.clientX - rect.left}px`;
    dot.style.top = `${event.clientY - rect.top}px`;
    btn.appendChild(dot);
    dot.addEventListener('animationend', () => dot.remove());
  });

  if (motion.reduced || !motion.fine) return;
  for (const el of document.querySelectorAll('.glass-panel, .glass-card')) {
    el.classList.add('has-sheen');
    el.addEventListener('pointermove', event => {
      const rect = el.getBoundingClientRect();
      el.style.setProperty('--gx', `${event.clientX - rect.left}px`);
      el.style.setProperty('--gy', `${event.clientY - rect.top}px`);
      el.style.setProperty('--go', '1');
    });
    el.addEventListener('pointerleave', () => el.style.setProperty('--go', '0'));
  }
  const lit = document.getElementById('backdrop-ascii-lit');
  if (!lit) return;
  let frame = 0;
  let cx = -999;
  let cy = -999;
  addEventListener('pointermove', event => {
    cx = event.clientX;
    cy = event.clientY;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const rect = lit.getBoundingClientRect();
      lit.style.setProperty('--px', `${cx - rect.left}px`);
      lit.style.setProperty('--py', `${cy - rect.top}px`);
      lit.classList.add('on');
    });
  }, { passive: true });
  document.addEventListener('pointerleave', () => lit.classList.remove('on'));
}

function setScreen(screenName, { focusHeading = false } = {}) {
  state.screen = screenName;
  for (const tab of els.navTabs) {
    const active = tab.dataset.screen === screenName;
    tab.classList.toggle('is-active', active);
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
  }
  for (const panel of els.screens) {
    const active = panel.dataset.screenPanel === screenName;
    panel.classList.toggle('is-active', active);
    panel.hidden = !active;
    if (active && focusHeading) {
      const heading = panel.querySelector('h2');
      if (heading) {
        heading.setAttribute('tabindex', '-1');
        heading.focus();
      }
    }
  }
  placeNavIndicator();
  if (screenName === 'saved') {
    loadSavedTasks().catch(err => showToast(err.message, true));
  }
}

function formatHarness(harness) {
  if (harness === 'claude') return 'Claude Code';
  if (harness === 'agy') return 'Antigravity';
  if (harness === 'replay') return 'Reexecução determinística';
  return harness || '—';
}

function formatMode(mode) {
  return mode === 'browser' ? 'Navegador fixture' : 'Desktop real';
}

function formatStatusPt(status) {
  const map = {
    running: 'Em execução',
    completed: 'Concluída',
    stopped: 'Parada pelo usuário',
    failed: 'Encerrada com erro',
  };
  return map[status] ?? 'Pronto';
}

function applyStatusPill(el, status) {
  el.textContent = formatStatusPt(status);
  el.className = 'pill';
  if (status === 'running') el.classList.add('pill-running');
  else if (status === 'completed') el.classList.add('pill-success');
  else if (status === 'stopped' || status === 'failed') el.classList.add('pill-danger');
  else el.classList.add('pill-neutral');
}

function syncMonitorFieldState() {
  const isBrowser = els.modeSelect.value === 'browser';
  els.monitorSelect.disabled = isBrowser;
  els.refreshMonitorsBtn.disabled = isBrowser;
  if (isBrowser) {
    els.monitorHint.textContent = 'Seleção de monitor usada apenas no modo Desktop real.';
  } else if (state.monitors.length > 0) {
    els.monitorHint.textContent = `${state.monitors.length} monitor(es) disponível(is) via list_monitors.`;
  }
}

async function loadMonitors({ probe = false } = {}) {
  els.monitorHint.textContent = probe ? 'Consultando list_monitors…' : 'Carregando monitores…';
  try {
    const data = await apiRequest(`/api/monitors${probe ? '?probe=1' : ''}`);
    const monitors = Array.isArray(data.monitors) && data.monitors.length > 0
      ? data.monitors
      : [{ id: 0, primary: true, deviceName: 'Monitor 0 (padrão)' }];
    state.monitors = monitors;
    const prev = els.monitorSelect.value;
    els.monitorSelect.textContent = '';
    for (const m of monitors) {
      const opt = document.createElement('option');
      opt.value = String(m.id ?? 0);
      const dims = m.width && m.height ? ` · ${m.width}×${m.height}` : '';
      const primary = m.primary ? ' (principal)' : '';
      const label = m.deviceName ? `Monitor ${m.id} — ${m.deviceName}${dims}${primary}` : `Monitor ${m.id}${dims}${primary}`;
      opt.textContent = label;
      els.monitorSelect.appendChild(opt);
    }
    if ([...els.monitorSelect.options].some(o => o.value === prev)) {
      els.monitorSelect.value = prev;
    }
    els.monitorHint.textContent = data.note
      ? data.note
      : `${monitors.length} monitor(es) carregado(s) (${data.source}).`;
  } catch (error) {
    els.monitorHint.textContent = `Usando monitor padrão (${error.message}).`;
  }
  syncMonitorFieldState();
}

function updateConfirmButtonState() {
  const ready = Boolean(
    state.pendingTask
    && els.criterionInput.value.trim().length > 0
    && els.criterionConfirmCheckbox.checked,
  );
  els.confirmStartBtn.disabled = !ready;
}

async function handleNewTaskSubmit(event) {
  event.preventDefault();
  const goal = els.goalInput.value.trim();
  if (!goal) {
    showToast('Digite o objetivo da tarefa antes de continuar.', true);
    els.goalInput.focus();
    return;
  }
  const harness = els.harnessSelect.value;
  const mode = els.modeSelect.value;
  const monitor = Number.parseInt(els.monitorSelect.value, 10) || 0;
  const profile = els.profileSelect?.value || 'balanced';

  els.startTaskBtn.disabled = true;
  try {
    const proposal = await apiRequest('/api/criterion/propose', {
      method: 'POST',
      body: { goal, mode, monitor },
    });
    state.pendingTask = { goal, harness, mode, monitor, profile };
    els.confirmGoalText.textContent = proposal.goal;
    const monitorSuffix = mode === 'desktop' ? ` · Monitor ${monitor}` : '';
    els.confirmConfigText.textContent = `${formatHarness(harness)} · ${formatMode(mode)}${monitorSuffix} · Perfil ${profile}`;
    els.criterionInput.value = proposal.criterion;
    els.criterionChecklist.textContent = '';
    for (const item of proposal.checklist ?? []) {
      const li = document.createElement('li');
      li.textContent = item;
      els.criterionChecklist.appendChild(li);
    }
    els.criterionConfirmCheckbox.checked = false;
    updateConfirmButtonState();
    setScreen('confirm', { focusHeading: true });
  } catch (error) {
    showToast(error.message, true);
  } finally {
    els.startTaskBtn.disabled = false;
  }
}

async function handleConfirmAndStart() {
  if (!state.pendingTask) return;
  const criterion = els.criterionInput.value.trim();
  if (!criterion || !els.criterionConfirmCheckbox.checked) return;

  els.confirmStartBtn.disabled = true;
  try {
    const { run } = await apiRequest('/api/runs', {
      method: 'POST',
      body: {
        ...state.pendingTask,
        criterion,
        criterionConfirmed: true,
      },
    });
    attachToRun(run);
    setScreen('live', { focusHeading: true });
    showToast('Execução iniciada. Acompanhe os passos ao vivo.');
  } catch (error) {
    showToast(error.message, true);
    updateConfirmButtonState();
  }
}

function closeEventSource() {
  if (state.eventSource) {
    state.eventSource.close();
    state.eventSource = null;
  }
}

function renderRunHeader(run) {
  if (!run) return;
  els.liveTitle.textContent = run.goal || run.id;
  els.liveCriterionDisplay.textContent = run.criterion
    ? `Critério de pronto: ${run.criterion}`
    : 'Sem critério registrado.';
  applyStatusPill(els.liveStatusBadge, run.status);
  applyStatusPill(els.globalStatus, run.status);
  const monitorPart = run.mode === 'desktop' ? ` · Monitor ${run.monitor}` : '';
  els.liveModeBadge.textContent = `${formatHarness(run.harness)} · ${formatMode(run.mode)}${monitorPart}${run.profile ? ` · ${run.profile}` : ''}`;
  els.liveStepsBadge.textContent = `${state.steps.length} passo(s)`;
  els.liveRunIdLabel.textContent = run.id;
  els.stopRunBtn.disabled = run.status !== 'running';
  setAgentLive(run.status === 'running' && run.mode === 'desktop', run.mode === 'desktop' ? `monitor ${run.monitor}` : '');

  const canSave = state.steps.length > 0 && run.status !== 'running';
  els.saveRunBar.hidden = !canSave;
}

function showScreenshotForStep(step) {
  if (!step || !step.screenshotUrl) return;
  els.liveScreenshotImg.src = withToken(step.screenshotUrl);
  els.liveScreenshotImg.hidden = false;
  els.screenshotPlaceholder.hidden = true;
  const dur = typeof step.durationMs === 'number' ? ` · ${step.durationMs} ms` : '';
  els.screenshotCaption.textContent = `Passo ${step.step}: ${step.action}${dur} (${step.screenshot})`;
}

function formatStepParams(paramsObj) {
  if (!paramsObj || typeof paramsObj !== 'object') return '';
  const entries = Object.entries(paramsObj).filter(([k]) => k !== 'action');
  if (entries.length === 0) return 'sem parâmetros extras';
  return entries.map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' · ');
}

function renderLiveSteps() {
  els.liveStepsList.textContent = '';
  els.liveStepsBadge.textContent = `${state.steps.length} passo(s)`;
  if (state.steps.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty-item';
    li.textContent = 'Aguardando os primeiros passos do agente…';
    els.liveStepsList.appendChild(li);
    return;
  }

  for (let i = 0; i < state.steps.length; i++) {
    const step = state.steps[i];
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'step-row';
    if (i === state.selectedStepIndex) btn.classList.add('is-selected');

    const top = document.createElement('div');
    top.className = 'step-row-top';
    const actionSpan = document.createElement('span');
    actionSpan.className = 'step-action';
    actionSpan.textContent = `#${step.step} ${step.action}`;

    const badge = document.createElement('span');
    badge.className = `pill ${step.ok ? 'pill-success' : 'pill-danger'}`;
    badge.textContent = step.ok
      ? (typeof step.durationMs === 'number' ? `${step.durationMs} ms` : 'ok')
      : 'erro';

    top.append(actionSpan, badge);

    const detail = document.createElement('div');
    detail.className = 'step-params';
    detail.textContent = step.error ? `Erro: ${step.error}` : formatStepParams(step.params);

    btn.append(top, detail);
    btn.addEventListener('click', () => {
      state.selectedStepIndex = i;
      els.followLiveCheckbox.checked = false;
      renderLiveSteps();
      if (step.screenshotUrl) showScreenshotForStep(step);
    });
    li.appendChild(btn);
    els.liveStepsList.appendChild(li);
  }
}

function attachToRun(run) {
  closeEventSource();
  state.currentRun = run;
  state.steps = [];
  state.selectedStepIndex = -1;
  state.logs = [];
  els.liveLogsPre.textContent = 'Sem saída ainda.';
  els.liveScreenshotImg.hidden = true;
  els.screenshotPlaceholder.hidden = false;
  els.screenshotCaption.textContent = 'Aguardando primeira captura…';
  els.saveTaskName.value = '';
  renderRunHeader(run);
  renderLiveSteps();

  const es = new EventSource(withToken(`/api/runs/${encodeURIComponent(run.id)}/events`));
  state.eventSource = es;
  els.liveSseBadge.textContent = 'SSE conectado';

  es.addEventListener('status', evt => {
    const updated = JSON.parse(evt.data);
    state.currentRun = updated;
    renderRunHeader(updated);
  });

  es.addEventListener('step', evt => {
    const step = JSON.parse(evt.data);
    const exists = state.steps.some(s => s.index === step.index);
    if (!exists) state.steps.push(step);
    if (els.followLiveCheckbox.checked) {
      state.selectedStepIndex = state.steps.length - 1;
      if (step.screenshotUrl) showScreenshotForStep(step);
    }
    renderLiveSteps();
    renderRunHeader(state.currentRun);
  });

  es.addEventListener('output', evt => {
    const log = JSON.parse(evt.data);
    state.logs.push(`[${log.stream}] ${log.text}`);
    if (state.logs.length > 120) state.logs.shift();
    els.liveLogsPre.textContent = state.logs.join('');
  });

  es.addEventListener('done', evt => {
    const finalRun = JSON.parse(evt.data);
    state.currentRun = finalRun;
    renderRunHeader(finalRun);
    els.liveSseBadge.textContent = 'SSE encerrado';
    closeEventSource();
    if (finalRun.error) {
      showToast(finalRun.error, true);
    }
  });

  es.onerror = () => {
    if (state.currentRun?.status !== 'running') {
      els.liveSseBadge.textContent = 'SSE encerrado';
      closeEventSource();
    } else {
      els.liveSseBadge.textContent = 'SSE reconectando…';
    }
  };
}

async function handleStopRun() {
  if (!state.currentRun) return;
  els.stopRunBtn.disabled = true;
  try {
    const res = await apiRequest(`/api/runs/${encodeURIComponent(state.currentRun.id)}/stop`, {
      method: 'POST',
    });
    state.currentRun = { ...state.currentRun, status: res.status };
    renderRunHeader(state.currentRun);
    flashHalt();
    showToast('Agente parado e comando desktop stop acionado.');
  } catch (error) {
    showToast(error.message, true);
  }
}

async function handleSaveRun() {
  if (!state.currentRun) return;
  els.saveRunBtn.disabled = true;
  try {
    const name = els.saveTaskName.value.trim();
    const saved = await apiRequest(`/api/runs/${encodeURIComponent(state.currentRun.id)}/save`, {
      method: 'POST',
      body: { name },
    });
    showToast(`Tarefa salva em ${saved.filename} (${saved.task.steps.length} passos).`);
    await loadSavedTasks();
  } catch (error) {
    showToast(error.message, true);
  } finally {
    els.saveRunBtn.disabled = false;
  }
}

async function loadSavedTasks() {
  const { tasks } = await apiRequest('/api/tasks');
  state.tasks = tasks ?? [];
  els.savedTasksList.textContent = '';

  if (state.tasks.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'glass-card empty-card';
    const p = document.createElement('p');
    p.textContent = 'Nenhuma tarefa salva encontrada ainda. Execute uma tarefa e clique em "Salvar tarefa".';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-primary';
    btn.textContent = 'Criar nova tarefa';
    btn.addEventListener('click', () => setScreen('new', { focusHeading: true }));
    empty.append(p, btn);
    els.savedTasksList.appendChild(empty);
    return;
  }

  for (const task of state.tasks) {
    const card = document.createElement('article');
    card.className = 'glass-card task-card';

    const body = document.createElement('div');
    const meta = document.createElement('div');
    meta.className = 'task-card-meta';

    const toolPill = document.createElement('span');
    toolPill.className = 'pill pill-subtle';
    toolPill.textContent = formatMode(task.tool);

    const stepsPill = document.createElement('span');
    stepsPill.className = 'pill pill-neutral';
    stepsPill.textContent = `${task.stepsCount} passo(s)`;

    meta.append(toolPill, stepsPill);

    if (task.mutatingStepsCount > 0) {
      const mutPill = document.createElement('span');
      mutPill.className = 'pill pill-warning';
      mutPill.textContent = `${task.mutatingStepsCount} altera conteúdo`;
      meta.appendChild(mutPill);
    }

    const h3 = document.createElement('h3');
    h3.className = 'task-card-title';
    h3.textContent = task.name;

    const goal = document.createElement('p');
    goal.className = 'task-card-goal';
    goal.textContent = task.goal;

    const done = document.createElement('p');
    done.className = 'task-card-done';
    done.textContent = `Critério: ${task.done?.criterion ?? '—'}`;

    body.append(meta, h3, goal, done);

    const actions = document.createElement('div');
    actions.className = 'form-actions';
    const previewBtn = document.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = 'btn btn-primary';
    previewBtn.textContent = 'Visualizar preview e reexecutar';
    previewBtn.dataset.previewTaskId = task.id;
    previewBtn.addEventListener('click', () => openTaskPreview(task.id));
    actions.appendChild(previewBtn);

    card.append(body, actions);
    els.savedTasksList.appendChild(card);
  }
}

function formatExpectSummary(expectObj) {
  if (!expectObj || typeof expectObj !== 'object') return 'Sem expectativa registrada';
  if (expectObj.hash) {
    return `Hash visual PNG ${String(expectObj.hash).slice(0, 14)}… (limiar ≤ ${expectObj.threshold ?? 16})`;
  }
  const parts = [];
  for (const [k, v] of Object.entries(expectObj)) {
    if (k === 'download' && v) parts.push(`download=${v.bytes} bytes`);
    else parts.push(`${k}=${JSON.stringify(v)}`);
  }
  return parts.length > 0 ? parts.join(' · ') : 'Sem expectativa registrada';
}

async function openTaskPreview(taskId) {
  try {
    const preview = await apiRequest(`/api/tasks/${encodeURIComponent(taskId)}/preview`);
    state.previewTask = preview;
    els.previewTitle.textContent = preview.name;
    els.previewGoal.textContent = preview.goal;

    els.previewBadges.textContent = '';
    const toolBadge = document.createElement('span');
    toolBadge.className = 'pill pill-subtle';
    toolBadge.textContent = formatMode(preview.tool);

    const countBadge = document.createElement('span');
    countBadge.className = 'pill pill-neutral';
    countBadge.textContent = `${preview.stepsCount} passo(s)`;

    els.previewBadges.append(toolBadge, countBadge);

    if (preview.mutatingStepsCount > 0) {
      const warnBadge = document.createElement('span');
      warnBadge.className = 'pill pill-warning';
      warnBadge.textContent = `${preview.mutatingStepsCount} passo(s) altera conteúdo`;
      els.previewBadges.appendChild(warnBadge);
    }

    els.previewDoneCriterion.textContent = preview.done?.criterion ?? '—';
    els.previewDoneCard.hidden = false;

    els.previewStepsList.textContent = '';
    for (const step of preview.steps) {
      const li = document.createElement('li');
      li.className = 'glass-card preview-step';
      if (step.altersContent) {
        li.classList.add('alters-content');
        li.dataset.altersContent = 'true';
      }

      const thumb = document.createElement('div');
      thumb.className = 'preview-thumb';
      if (step.thumbnailUrl) {
        const img = document.createElement('img');
        img.src = withToken(step.thumbnailUrl);
        img.alt = `Miniatura gravada do passo ${step.stepNumber}: ${step.action}`;
        thumb.appendChild(img);
      } else {
        thumb.textContent = step.expect?.hash
          ? `Hash visual\n${String(step.expect.hash).slice(0, 12)}…`
          : `Passo ${step.stepNumber}\n(${step.action})`;
      }

      const content = document.createElement('div');
      const head = document.createElement('div');
      head.className = 'preview-step-head';

      const title = document.createElement('span');
      title.className = 'step-action';
      title.textContent = `Passo ${step.stepNumber} · ${step.action}`;
      head.appendChild(title);

      if (step.altersContent) {
        const mutTag = document.createElement('span');
        mutTag.className = 'pill pill-warning';
        mutTag.textContent = `altera conteúdo · ${step.alterReason}`;
        head.appendChild(mutTag);
      }

      const argsEl = document.createElement('p');
      argsEl.className = 'preview-step-details';
      argsEl.textContent = `Parâmetros: ${formatStepParams(step.args)}`;

      const expEl = document.createElement('p');
      expEl.className = 'preview-step-details';
      expEl.textContent = `Expectativa: ${formatExpectSummary(step.expect)}`;

      content.append(head, argsEl, expEl);
      li.append(thumb, content);
      els.previewStepsList.appendChild(li);
    }

    els.previewConfirmCheckbox.checked = false;
    els.previewReplayBtn.disabled = true;
    els.previewControls.hidden = false;
    setScreen('preview', { focusHeading: true });
  } catch (error) {
    showToast(error.message, true);
  }
}

async function handleConfirmedReplay() {
  if (!state.previewTask || !els.previewConfirmCheckbox.checked) return;
  els.previewReplayBtn.disabled = true;
  try {
    const fallback = els.replayFallbackSelect.value || undefined;
    const { run } = await apiRequest(`/api/tasks/${encodeURIComponent(state.previewTask.id)}/replay`, {
      method: 'POST',
      body: { confirmed: true, fallback },
    });
    attachToRun(run);
    setScreen('live', { focusHeading: true });
    showToast(`Reexecução iniciada para "${state.previewTask.name}".`);
  } catch (error) {
    showToast(error.message, true);
    els.previewReplayBtn.disabled = !els.previewConfirmCheckbox.checked;
  }
}

function wireEvents() {
  // Tab navigation + keyboard arrow support
  els.navTabs.forEach((tab, idx) => {
    tab.addEventListener('click', () => setScreen(tab.dataset.screen));
    tab.addEventListener('keydown', evt => {
      if (evt.key === 'ArrowRight' || evt.key === 'ArrowLeft') {
        evt.preventDefault();
        const dir = evt.key === 'ArrowRight' ? 1 : -1;
        const nextTab = els.navTabs[(idx + dir + els.navTabs.length) % els.navTabs.length];
        nextTab.focus();
        setScreen(nextTab.dataset.screen);
      }
    });
  });

  // Global Alt+1..5 shortcuts
  window.addEventListener('keydown', evt => {
    if (!evt.altKey || evt.ctrlKey || evt.metaKey) return;
    const map = { '1': 'new', '2': 'confirm', '3': 'live', '4': 'saved', '5': 'preview' };
    if (map[evt.key]) {
      evt.preventDefault();
      setScreen(map[evt.key], { focusHeading: true });
    }
  });

  // Quick example chips
  document.querySelectorAll('[data-example]').forEach(chip => {
    chip.addEventListener('click', () => {
      els.goalInput.value = chip.dataset.example;
      els.goalInput.focus();
    });
  });

  document.querySelectorAll('[data-jump-screen]').forEach(btn => {
    btn.addEventListener('click', () => setScreen(btn.dataset.jumpScreen, { focusHeading: true }));
  });

  els.modeSelect.addEventListener('change', syncMonitorFieldState);
  els.refreshMonitorsBtn.addEventListener('click', () => loadMonitors({ probe: true }));
  els.newTaskForm.addEventListener('submit', handleNewTaskSubmit);

  els.criterionInput.addEventListener('input', updateConfirmButtonState);
  els.criterionConfirmCheckbox.addEventListener('change', updateConfirmButtonState);
  els.confirmBackBtn.addEventListener('click', () => setScreen('new', { focusHeading: true }));
  els.confirmStartBtn.addEventListener('click', handleConfirmAndStart);

  els.stopRunBtn.addEventListener('click', handleStopRun);
  els.saveRunBtn.addEventListener('click', handleSaveRun);

  els.refreshTasksBtn.addEventListener('click', () => {
    loadSavedTasks().then(() => showToast('Lista de tarefas atualizada.')).catch(err => showToast(err.message, true));
  });

  els.previewConfirmCheckbox.addEventListener('change', () => {
    els.previewReplayBtn.disabled = !(state.previewTask && els.previewConfirmCheckbox.checked);
  });
  els.previewBackBtn.addEventListener('click', () => setScreen('saved', { focusHeading: true }));
  els.previewReplayBtn.addEventListener('click', handleConfirmedReplay);
}

async function init() {
  buildAsciiBackdrop();
  wireEvents();
  initMotion();
  await Promise.allSettled([loadMonitors({ probe: false }), loadSavedTasks()]);

  // Reattach to an active run if page was reloaded while a run is live.
  try {
    const health = await apiRequest('/api/health');
    if (health.activeRunId) {
      const { run } = await apiRequest(`/api/runs/${encodeURIComponent(health.activeRunId)}`);
      if (run) attachToRun(run);
    }
  } catch {
    // Health probe failure will surface when the user interacts.
  }
}

init();
