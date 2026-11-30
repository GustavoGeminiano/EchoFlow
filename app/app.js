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
  elapsedTimer: null,
  savedRun: null,
};

const BASE_TITLE = document.title;

const els = {
  themeToggle: document.getElementById('theme-toggle'),
  toast: document.getElementById('toast-banner'),
  globalStatus: document.getElementById('global-status-pill'),
  navTabs: [...document.querySelectorAll('.nav-tab')],
  screens: [...document.querySelectorAll('[data-screen-panel]')],

  // Screen 1: New task
  newTaskForm: document.getElementById('new-task-form'),
  goalInput: document.getElementById('goal-input'),
  goalError: document.getElementById('goal-error'),
  examples: [...document.querySelectorAll('[data-example]')],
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
  confirmLimits: document.getElementById('confirm-limits'),
  criterionInput: document.getElementById('criterion-input'),
  criterionChecklist: document.getElementById('criterion-checklist'),
  criterionConfirmCheckbox: document.getElementById('criterion-confirm-checkbox'),
  confirmBackBtn: document.getElementById('confirm-back-btn'),
  confirmStartBtn: document.getElementById('confirm-start-btn'),

  // Screen 3: Live execution
  liveTitle: document.getElementById('live-title'),
  liveCriterionDisplay: document.getElementById('live-criterion-display'),
  liveEmpty: document.getElementById('live-empty'),
  liveRun: document.getElementById('live-run'),
  liveStepAnnounce: document.getElementById('live-step-announce'),
  runOutcome: document.getElementById('run-outcome'),
  outcomeTitle: document.getElementById('outcome-title'),
  outcomeText: document.getElementById('outcome-text'),
  outcomeError: document.getElementById('outcome-error'),
  stopRunBtn: document.getElementById('stop-run-btn'),
  stopRunLabel: document.getElementById('stop-run-label'),
  liveModeBadge: document.getElementById('live-mode-badge'),
  liveStepsBadge: document.getElementById('live-steps-badge'),
  liveSseBadge: document.getElementById('live-sse-badge'),
  statTime: document.getElementById('stat-time'),
  statLanes: {
    code: document.getElementById('stat-code'),
    uia: document.getElementById('stat-uia'),
    vision: document.getElementById('stat-vision'),
  },
  statErrors: document.getElementById('stat-errors'),
  routeScroll: document.getElementById('route-scroll'),
  routeSvg: document.getElementById('route-svg'),
  liveRunIdLabel: document.getElementById('live-run-id-label'),
  followLiveCheckbox: document.getElementById('follow-live-checkbox'),
  liveScreenshotImg: document.getElementById('live-screenshot-img'),
  screenshotPlaceholder: document.getElementById('screenshot-placeholder'),
  screenshotCaption: document.getElementById('screenshot-caption'),
  screenshotOpen: document.getElementById('screenshot-open'),
  liveStepsList: document.getElementById('live-steps-list'),
  liveLogsPre: document.getElementById('live-logs-pre'),
  saveRunBar: document.getElementById('save-run-bar'),
  saveTaskName: document.getElementById('save-task-name'),
  saveRunBtn: document.getElementById('save-run-btn'),
  saveRunDone: document.getElementById('save-run-done'),
  saveRunDoneText: document.getElementById('save-run-done-text'),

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
  }).catch(() => {
    throw new Error('O EchoFlow não respondeu. Confira se o terminal do app continua aberto');
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || `Erro HTTP ${response.status}`);
  }
  return data;
}

let toastTimer = null;
function showToast(message, isError = false, action = null) {
  els.toast.textContent = message;
  if (action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-link';
    btn.textContent = action.label;
    btn.addEventListener('click', () => {
      els.toast.hidden = true;
      action.run();
    });
    els.toast.append(' ', btn);
  }
  els.toast.classList.toggle('is-error', isError);
  els.toast.hidden = false;
  startToastTimer();
}

// The toast waits while the pointer or the focus is on it. Errors stay longer.
function startToastTimer() {
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (els.toast.matches(':hover, :focus-within')) startToastTimer();
    else els.toast.hidden = true;
  }, els.toast.classList.contains('is-error') ? 9000 : 5500);
}

/* DeskLens feedback (matches site/ .lens) */
const motion = {
  live: false,
  reduced: window.matchMedia('(prefers-reduced-motion: reduce)'),
};

let haltTimer = 0;
function clearHalt() {
  clearTimeout(haltTimer);
  document.getElementById('desklens')?.classList.remove('halt');
  document.documentElement.classList.remove('agent-halt');
}

function setAgentLive(live, monitorLabel) {
  if (live === motion.live) return;
  motion.live = live;
  // A new run never starts under the red border of the one before it.
  if (live) clearHalt();
  document.documentElement.classList.toggle('agent-live', live);
  const tag = document.getElementById('desklens-tag');
  if (tag && live) tag.textContent = monitorLabel ? `Agente no controle, ${monitorLabel}` : 'Agente no controle';
}

function flashHalt() {
  const lens = document.getElementById('desklens');
  const tag = document.getElementById('desklens-tag');
  if (!lens) return;
  document.documentElement.classList.add('agent-halt');
  lens.classList.add('halt');
  if (tag) tag.textContent = 'Parado pelo usuário';
  clearTimeout(haltTimer);
  haltTimer = setTimeout(clearHalt, 1100);
}

// Confirm and preview are steps inside a section, so they light up their parent tab.
const PARENT_TAB = { confirm: 'new', preview: 'saved' };

function setScreen(screenName, { focusHeading = false } = {}) {
  state.screen = screenName;
  const tabName = PARENT_TAB[screenName] ?? screenName;
  for (const tab of els.navTabs) {
    const active = tab.dataset.screen === tabName;
    tab.setAttribute('aria-controls', `screen-${active ? screenName : tab.dataset.screen}`);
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
  const activeTab = els.navTabs.find(tab => tab.dataset.screen === tabName);
  activeTab?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  // The map measures its container, which is only laid out once the screen is visible.
  if (screenName === 'live') {
    renderRouteMap();
    if (els.followLiveCheckbox.checked) scrollStepsToLatest();
  }
  if (screenName === 'saved') {
    loadSavedTasks().catch(err => showToast(err.message, true));
  }
}

function formatHarness(harness) {
  if (harness === 'claude') return 'Claude Code';
  if (harness === 'agy') return 'Antigravity';
  if (harness === 'replay') return 'Tarefa gravada';
  return harness || '—';
}

function formatMode(mode) {
  return mode === 'browser' ? 'Navegador de teste' : 'Neste computador';
}

function formatStatusPt(status) {
  const map = {
    running: 'Em execução',
    completed: 'Terminou',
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

function monitorCountText(count) {
  return count === 1 ? '1 monitor encontrado.' : `${count} monitores encontrados.`;
}

function syncMonitorFieldState() {
  const isBrowser = els.modeSelect.value === 'browser';
  els.monitorSelect.disabled = isBrowser;
  els.refreshMonitorsBtn.disabled = isBrowser;
  if (isBrowser) {
    els.monitorHint.textContent = 'O monitor só é usado ao executar neste computador.';
  } else if (state.monitors.length > 0) {
    els.monitorHint.textContent = monitorCountText(state.monitors.length);
  }
}

async function loadMonitors({ probe = false } = {}) {
  els.monitorHint.textContent = probe ? 'Procurando monitores…' : 'Carregando monitores…';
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
      const name = !dims && m.deviceName ? ` · ${m.deviceName}` : '';
      const label = `Monitor ${m.id}${name}${dims}${primary}`;
      opt.textContent = label;
      els.monitorSelect.appendChild(opt);
    }
    if ([...els.monitorSelect.options].some(o => o.value === prev)) {
      els.monitorSelect.value = prev;
    }
    els.monitorHint.textContent = data.note
      ? data.note
      : monitorCountText(monitors.length);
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

function setGoalError(show) {
  els.goalError.hidden = !show;
  if (show) els.goalInput.setAttribute('aria-invalid', 'true');
  else els.goalInput.removeAttribute('aria-invalid');
}

function syncGoalField() {
  const goal = els.goalInput.value;
  if (goal.trim()) setGoalError(false);
  for (const example of els.examples) example.setAttribute('aria-pressed', String(example.dataset.example === goal));
}

function useExample(text) {
  const previous = els.goalInput.value;
  const isOwnText = previous.trim() && !els.examples.some(example => example.dataset.example === previous);
  els.goalInput.value = text;
  els.goalInput.focus();
  syncGoalField();
  if (!isOwnText) return;
  showToast('O exemplo substituiu o seu texto.', false, {
    label: 'Desfazer',
    run: () => {
      setScreen('new');
      els.goalInput.value = previous;
      els.goalInput.focus();
      syncGoalField();
    },
  });
}

async function handleNewTaskSubmit(event) {
  event.preventDefault();
  const goal = els.goalInput.value.trim();
  setGoalError(!goal);
  if (!goal) {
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
    els.confirmLimits.hidden = mode !== 'desktop';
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

  const startLabel = els.confirmStartBtn.textContent;
  els.confirmStartBtn.disabled = true;
  els.confirmStartBtn.textContent = 'Iniciando…';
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
  } finally {
    els.confirmStartBtn.textContent = startLabel;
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
  els.liveTitle.title = run.goal || '';
  els.liveCriterionDisplay.textContent = run.criterion
    ? `Critério de pronto: ${run.criterion}`
    : 'Sem critério registrado.';
  applyStatusPill(els.globalStatus, run.status);
  const monitorPart = run.mode === 'desktop' ? ` · Monitor ${run.monitor}` : '';
  els.liveModeBadge.textContent = `${formatHarness(run.harness)} · ${formatMode(run.mode)}${monitorPart}${run.profile ? ` · ${run.profile}` : ''}`;
  els.liveStepsBadge.textContent = String(state.steps.length);
  els.liveRunIdLabel.textContent = run.id;
  syncElapsedTimer();
  els.stopRunBtn.disabled = run.status !== 'running';
  els.stopRunBtn.hidden = run.status !== 'running';
  setAgentLive(run.status === 'running' && run.mode === 'desktop', run.mode === 'desktop' ? `monitor ${run.monitor}` : '');

  els.liveEmpty.hidden = true;
  els.liveRun.hidden = false;
  els.liveModeBadge.hidden = false;
  document.documentElement.classList.toggle('run-active', run.status === 'running');
  document.title = `${formatStatusPt(run.status)} · ${BASE_TITLE}`;
  renderOutcome(run);
}

// "completed" only means the run ended without an error, so never present it as a checked result.
const OUTCOMES = {
  completed: ['O agente terminou', 'Isso não confirma o resultado. Compare com o critério de pronto antes de usar.'],
  stopped: ['Execução parada', 'Confira o que já mudou antes de continuar.'],
  failed: ['A execução terminou com erro', 'Confira o que já mudou. Os passos e a saída do agente ajudam a entender o erro.'],
};

function renderOutcome(run) {
  const outcome = OUTCOMES[run.status];
  els.runOutcome.hidden = !outcome;
  if (!outcome) return;
  const [title, advice] = outcome;
  const count = stepsText(state.steps.length);
  const summary = Number.isFinite(Date.parse(run.startedAt)) ? `${count} em ${els.statTime.textContent}.` : `${count}.`;
  els.runOutcome.dataset.status = run.status;
  els.outcomeTitle.textContent = title;
  els.outcomeText.textContent = `${summary} ${advice}`;
  els.outcomeError.textContent = run.status === 'failed' ? run.error ?? '' : '';
  els.outcomeError.hidden = !els.outcomeError.textContent;

  const saved = state.savedRun?.id === run.id ? state.savedRun : null;
  els.saveRunBar.hidden = state.steps.length === 0 || saved !== null;
  els.saveRunDone.hidden = saved === null;
  if (saved) els.saveRunDoneText.textContent = saved.message;
}

function setConnectionNotice(text) {
  els.liveSseBadge.textContent = text;
  els.liveSseBadge.hidden = !text;
}

function showScreenshotForStep(step) {
  if (!step || !step.screenshotUrl) return;
  els.liveScreenshotImg.src = withToken(step.screenshotUrl);
  els.liveScreenshotImg.hidden = false;
  els.screenshotOpen.href = els.liveScreenshotImg.src;
  els.screenshotOpen.hidden = false;
  els.screenshotPlaceholder.hidden = true;
  const dur = typeof step.durationMs === 'number' ? ` · ${step.durationMs} ms` : '';
  els.screenshotCaption.textContent = `Passo ${step.step}: ${actionLabel(step.action)}${dur}`;
  els.screenshotCaption.title = step.screenshot ?? '';
}

/* Route map: each step is a station on the line its action implies.
 * code   = never touches the screen (session, waits, files, stop)
 * uia    = keyboard, DOM selector, mark or accessibility element
 * vision = needs screen pixels (coordinates or a capture) */
const LANES = ['code', 'uia', 'vision'];
const CODE_ACTIONS = new Set([
  'open', 'close', 'stop', 'wait', 'wait_until', 'download', 'verified_steps',
  'steps', 'select_monitor', 'list_monitors', 'diagnostics',
]);
const VISION_ACTIONS = new Set(['screenshot', 'observe', 'crop']);

function laneOf(step) {
  const p = step?.params && typeof step.params === 'object' ? step.params : {};
  if (p.selector !== undefined || p.mark !== undefined || p.element !== undefined) return 'uia';
  if (p.x !== undefined && p.y !== undefined) return 'vision';
  if (VISION_ACTIONS.has(step.action)) return 'vision';
  // screen_changed / screen_stable compare pixels; the other wait conditions do not.
  if (step.action === 'wait_until' && String(p.condition ?? '').startsWith('screen_')) return 'vision';
  if (CODE_ACTIONS.has(step.action)) return 'code';
  return 'uia';
}

const ACTION_LABELS = {
  open: 'Abrir', close: 'Fechar', stop: 'Parar',
  screenshot: 'Capturar a tela', observe: 'Observar a página', elements: 'Ler os elementos',
  move: 'Mover o cursor', click: 'Clicar', double_click: 'Clicar duas vezes',
  right_click: 'Clicar com o botão direito', click_mark: 'Clicar no alvo', drag: 'Arrastar', scroll: 'Rolar',
  type: 'Digitar', key: 'Pressionar teclas', fill: 'Preencher', download: 'Baixar arquivo',
  wait: 'Esperar', wait_until: 'Esperar uma condição',
  steps: 'Executar uma sequência', verified_steps: 'Executar passos verificados',
  list_monitors: 'Listar monitores', select_monitor: 'Escolher monitor',
};

function actionLabel(action) {
  return Object.hasOwn(ACTION_LABELS, action) ? ACTION_LABELS[action] : String(action);
}

// Raw action name and parameters, as they appear in the log.
function describeAction(action, args) {
  return [action, formatStepParams(args)].filter(Boolean).join(' · ');
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const ROUTE = { left: 0, gap: 48, right: 28, laneY: { code: 22, uia: 46, vision: 70 }, height: 92 };

function svgEl(tag, attrs, parent) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  if (parent) parent.appendChild(el);
  return el;
}

function formatElapsed(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '0:00';
  const total = Math.floor(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

function updateElapsed() {
  const run = state.currentRun;
  const start = run?.startedAt ? Date.parse(run.startedAt) : NaN;
  if (!Number.isFinite(start)) {
    els.statTime.textContent = '0:00';
    return;
  }
  const end = run.finishedAt ? Date.parse(run.finishedAt) : Date.now();
  els.statTime.textContent = formatElapsed(end - start);
}

function syncElapsedTimer() {
  const running = state.currentRun?.status === 'running';
  if (running && !state.elapsedTimer) {
    state.elapsedTimer = setInterval(updateElapsed, 1000);
  } else if (!running && state.elapsedTimer) {
    clearInterval(state.elapsedTimer);
    state.elapsedTimer = null;
  }
  updateElapsed();
}

function selectStep(i) {
  const step = state.steps[i];
  if (!step) return;
  state.selectedStepIndex = i;
  els.followLiveCheckbox.checked = false;
  renderLiveSteps();
  if (step.screenshotUrl) showScreenshotForStep(step);
}

function renderRouteMap() {
  const svg = els.routeSvg;
  const focusedIndex = svg.contains(document.activeElement)
    ? Number(document.activeElement.closest('.route-station')?.dataset.index ?? -1)
    : -1;
  svg.textContent = '';
  const steps = state.steps;
  const lanes = steps.map(laneOf);
  const counts = { code: 0, uia: 0, vision: 0 };
  for (const lane of lanes) counts[lane]++;
  for (const lane of LANES) els.statLanes[lane].textContent = String(counts[lane]);
  const errors = steps.filter(s => !s.ok).length;
  els.statErrors.textContent = String(errors);
  els.statErrors.parentElement.classList.toggle('has-errors', errors > 0);

  const xOf = i => ROUTE.left + 14 + i * ROUTE.gap;
  const width = Math.max(xOf(Math.max(steps.length - 1, 0)) + ROUTE.right, els.routeScroll.clientWidth || 0, 320);
  svg.setAttribute('viewBox', `0 0 ${width} ${ROUTE.height}`);
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(ROUTE.height));

  // Idle tracks (labels live in .route-lanes so they stay put while the map scrolls).
  const tracks = svgEl('g', { class: 'route-tracks' }, svg);
  for (const lane of LANES) {
    const y = ROUTE.laneY[lane];
    svgEl('line', { class: 'route-track', x1: ROUTE.left, y1: y, x2: width - 8, y2: y }, tracks);
  }
  if (steps.length === 0) return;

  // Travelled route: along a line, then a 45-degree diagonal into the next station's line.
  let d = `M ${ROUTE.left} ${ROUTE.laneY[lanes[0]]} L ${xOf(0)} ${ROUTE.laneY[lanes[0]]}`;
  for (let i = 1; i < steps.length; i++) {
    const y0 = ROUTE.laneY[lanes[i - 1]];
    const y1 = ROUTE.laneY[lanes[i]];
    const x1 = xOf(i);
    const dy = Math.abs(y1 - y0);
    if (dy > 0) d += ` L ${x1 - dy} ${y0}`;
    d += ` L ${x1} ${y1}`;
  }
  svgEl('path', { class: 'route-path', d }, svg);

  const stations = svgEl('g', { class: 'route-stations' }, svg);
  steps.forEach((step, i) => {
    const x = xOf(i);
    const y = ROUTE.laneY[lanes[i]];
    const g = svgEl('g', {
      class: `route-station${step.ok ? '' : ' is-error'}${i === state.selectedStepIndex ? ' is-selected' : ''}`,
      role: 'button',
      tabindex: '0',
      'data-index': i,
      'aria-label': `Passo ${step.step}: ${actionLabel(step.action)}, linha ${lanes[i]}${step.ok ? '' : ', com erro'}`,
    }, stations);
    svgEl('circle', { class: 'route-hit', cx: x, cy: y, r: 14 }, g);
    svgEl('circle', { class: 'route-ring', cx: x, cy: y, r: 9.5 }, g);
    svgEl('circle', { class: 'route-node', cx: x, cy: y, r: 5.5 }, g);
    const title = svgEl('title', {}, g);
    title.textContent = `${step.step}. ${actionLabel(step.action)} · ${lanes[i]}`;
    g.addEventListener('click', () => selectStep(i));
    g.addEventListener('keydown', ev => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        selectStep(i);
      }
    });
  });

  if (focusedIndex >= 0) {
    stations.querySelector(`[data-index="${focusedIndex}"]`)?.focus({ preventScroll: true });
  }
  if (els.followLiveCheckbox.checked) {
    els.routeScroll.scrollLeft = els.routeScroll.scrollWidth;
  }
}

// Draws the leg to the newest station and brings in its row. Only for steps that just arrived.
function animateLatestStep() {
  if (motion.reduced.matches || state.screen !== 'live') return;
  const easing = 'cubic-bezier(0.23, 1, 0.32, 1)';
  const last = state.steps.length - 1;
  const path = els.routeSvg.querySelector('.route-path');
  const station = els.routeSvg.querySelector(`.route-station[data-index="${last}"]`);
  if (path && station) {
    const total = path.getTotalLength();
    let leg = total;
    if (last > 0) {
      const dy = Math.abs(ROUTE.laneY[laneOf(state.steps[last])] - ROUTE.laneY[laneOf(state.steps[last - 1])]);
      leg = ROUTE.gap - dy + dy * Math.SQRT2;
    }
    const strokeDasharray = `${total} ${total}`;
    path.animate([{ strokeDasharray, strokeDashoffset: leg }, { strokeDasharray, strokeDashoffset: 0 }], { duration: 240, easing });
    station.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 140, delay: 100, easing, fill: 'backwards' });
  }
  els.liveStepsList.lastElementChild?.animate(
    [{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }],
    { duration: 200, easing },
  );
}

function scrollStepsToLatest() {
  els.liveStepsList.scrollTop = els.liveStepsList.scrollHeight;
}

function formatStepParams(paramsObj) {
  if (!paramsObj || typeof paramsObj !== 'object') return '';
  const entries = Object.entries(paramsObj).filter(([k]) => k !== 'action');
  if (entries.length === 0) return '';
  return entries.map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(' · ');
}

function renderLiveSteps() {
  // The list is rebuilt, so keep its scroll and focus. It follows new steps unless the user scrolled up.
  const list = els.liveStepsList;
  const { scrollTop } = list;
  const atEnd = list.scrollHeight - scrollTop - list.clientHeight < 48;
  const focusedRow = [...list.querySelectorAll('.step-row')].indexOf(document.activeElement);
  list.textContent = '';
  els.liveStepsBadge.textContent = String(state.steps.length);
  renderRouteMap();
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
    if (!step.ok) li.classList.add('is-error');
    if (i === state.selectedStepIndex) li.classList.add('is-selected');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'step-row';
    if (i === state.selectedStepIndex) {
      btn.classList.add('is-selected');
      btn.setAttribute('aria-current', 'step');
    }

    const top = document.createElement('div');
    top.className = 'step-row-top';
    const actionSpan = document.createElement('span');
    actionSpan.className = 'step-action';
    actionSpan.textContent = `${step.step}. ${actionLabel(step.action)}`;

    const lane = laneOf(step);
    const laneTag = document.createElement('span');
    laneTag.className = `step-lane lane-${lane}`;
    laneTag.textContent = lane;
    actionSpan.append(' ', laneTag);

    const badge = document.createElement('span');
    badge.className = step.ok ? 'step-duration' : 'pill pill-danger';
    badge.textContent = step.ok
      ? (typeof step.durationMs === 'number' ? `${step.durationMs} ms` : 'ok')
      : 'erro';

    top.append(actionSpan, badge);

    const detail = document.createElement('div');
    detail.className = 'step-params';
    detail.textContent = step.error ? `Erro: ${step.error}` : describeAction(step.action, step.params);

    btn.append(top, detail);
    btn.addEventListener('click', () => selectStep(i));
    li.appendChild(btn);
    els.liveStepsList.appendChild(li);
  }
  if (focusedRow >= 0) list.querySelectorAll('.step-row')[focusedRow]?.focus({ preventScroll: true });
  if (els.followLiveCheckbox.checked && atEnd) scrollStepsToLatest();
  else list.scrollTop = scrollTop;
}

function followLatestStep() {
  if (!els.followLiveCheckbox.checked || state.steps.length === 0) return;
  state.selectedStepIndex = state.steps.length - 1;
  showScreenshotForStep(state.steps[state.selectedStepIndex]);
  renderLiveSteps();
  scrollStepsToLatest();
}

function attachToRun(run) {
  closeEventSource();
  state.currentRun = run;
  els.stopRunLabel.textContent = 'Parar';
  state.steps = [];
  state.selectedStepIndex = -1;
  state.logs = [];
  els.liveLogsPre.textContent = 'Sem saída ainda.';
  els.liveScreenshotImg.hidden = true;
  els.screenshotPlaceholder.hidden = false;
  els.screenshotOpen.hidden = true;
  els.screenshotCaption.textContent = 'Aguardando primeira captura…';
  els.liveStepAnnounce.textContent = '';
  els.followLiveCheckbox.checked = true;
  setConnectionNotice('');
  els.saveTaskName.value = '';
  renderRunHeader(run);
  renderLiveSteps();

  const es = new EventSource(withToken(`/api/runs/${encodeURIComponent(run.id)}/events`));
  state.eventSource = es;
  es.onopen = () => setConnectionNotice('');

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
    if (!exists) {
      animateLatestStep();
      els.liveStepAnnounce.textContent = `Passo ${step.step}: ${actionLabel(step.action)}${step.ok ? '' : ', com erro'}`;
    }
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
    setConnectionNotice('');
    closeEventSource();
    // On Ao vivo the outcome panel already says this. A user stop has its own message.
    if (state.screen !== 'live' && finalRun.status !== 'stopped') {
      showToast(`${OUTCOMES[finalRun.status]?.[0] ?? 'A execução terminou'}.`, finalRun.status === 'failed', {
        label: 'Ver execução',
        run: () => setScreen('live', { focusHeading: true }),
      });
    }
  });

  es.onerror = () => {
    if (state.currentRun?.status !== 'running') {
      setConnectionNotice('');
      closeEventSource();
    } else {
      setConnectionNotice('Reconectando…');
    }
  };
}

async function handleStopRun() {
  if (!state.currentRun) return;
  const { id } = state.currentRun;
  const isCurrent = () => state.currentRun?.id === id;
  const hadFocus = document.activeElement === els.stopRunBtn;
  els.stopRunBtn.disabled = true;
  els.stopRunLabel.textContent = 'Parando…';
  try {
    const res = await apiRequest(`/api/runs/${encodeURIComponent(id)}/stop`, {
      method: 'POST',
    });
    // A late answer about an older run must not touch the Stop button of the current one.
    if (!isCurrent()) {
      showToast('A execução anterior foi parada.');
      return;
    }
    state.currentRun = { ...state.currentRun, status: res.status };
    renderRunHeader(state.currentRun);
    flashHalt();
    showToast('Agente parado.');
    // Stop is gone now, so do not leave the keyboard focus nowhere.
    if (hadFocus) {
      if (state.screen === 'live') els.outcomeTitle.focus();
      else els.navTabs.find(tab => tab.classList.contains('is-active'))?.focus();
    }
  } catch (error) {
    // Keep Stop (and Esc, which depends on it) usable so the user can try again.
    els.stopRunBtn.disabled = state.currentRun?.status !== 'running';
    showToast(`Não foi possível parar: ${error.message}. Tente de novo.`, true);
  } finally {
    if (isCurrent()) els.stopRunLabel.textContent = 'Parar';
  }
}

async function handleSaveRun() {
  if (!state.currentRun || els.saveRunBtn.disabled) return;
  const { id } = state.currentRun;
  els.saveRunBtn.disabled = true;
  try {
    const name = els.saveTaskName.value.trim();
    const saved = await apiRequest(`/api/runs/${encodeURIComponent(id)}/save`, {
      method: 'POST',
      body: { name },
    });
    state.savedRun = { id, message: `Tarefa salva em ${saved.filename} (${stepsText(saved.task.steps.length)}).` };
    if (state.currentRun?.id === id) {
      renderOutcome(state.currentRun);
      els.saveRunDoneText.focus();
    }
    await loadSavedTasks();
  } catch (error) {
    showToast(error.message, true);
  } finally {
    els.saveRunBtn.disabled = false;
  }
}

function stepsText(count) {
  return count === 1 ? '1 passo' : `${count} passos`;
}

function mutatingText(count) {
  return count === 1 ? '1 altera conteúdo' : `${count} alteram conteúdo`;
}

async function loadSavedTasks() {
  const { tasks } = await apiRequest('/api/tasks');
  state.tasks = tasks ?? [];
  els.savedTasksList.textContent = '';

  if (state.tasks.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'panel empty-card';
    const p = document.createElement('p');
    p.textContent = 'Nenhuma tarefa salva. Quando uma tarefa terminar, use "Salvar tarefa" para repetir depois.';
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
    card.className = 'panel task-card';

    const body = document.createElement('div');
    const meta = document.createElement('div');
    meta.className = 'task-card-meta';

    const toolPill = document.createElement('span');
    toolPill.className = 'pill pill-subtle';
    toolPill.textContent = formatMode(task.tool);

    const stepsPill = document.createElement('span');
    stepsPill.className = 'pill pill-neutral';
    stepsPill.textContent = stepsText(task.stepsCount);

    meta.append(toolPill, stepsPill);

    if (task.mutatingStepsCount > 0) {
      const mutPill = document.createElement('span');
      mutPill.className = 'pill pill-warning';
      mutPill.textContent = mutatingText(task.mutatingStepsCount);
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
    previewBtn.textContent = 'Revisar e repetir';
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
    countBadge.textContent = stepsText(preview.stepsCount);

    els.previewBadges.append(toolBadge, countBadge);

    if (preview.mutatingStepsCount > 0) {
      const warnBadge = document.createElement('span');
      warnBadge.className = 'pill pill-warning';
      warnBadge.textContent = mutatingText(preview.mutatingStepsCount);
      els.previewBadges.appendChild(warnBadge);
    }

    els.previewDoneCriterion.textContent = preview.done?.criterion ?? '—';
    els.previewDoneCard.hidden = false;

    els.previewStepsList.textContent = '';
    for (const step of preview.steps) {
      const li = document.createElement('li');
      li.className = 'panel preview-step';
      if (step.altersContent) {
        li.classList.add('alters-content');
        li.dataset.altersContent = 'true';
      }

      if (step.thumbnailUrl) {
        const thumb = document.createElement('div');
        thumb.className = 'preview-thumb';
        const img = document.createElement('img');
        img.src = withToken(step.thumbnailUrl);
        img.alt = `Miniatura gravada do passo ${step.stepNumber}: ${actionLabel(step.action)}`;
        thumb.appendChild(img);
        li.append(thumb);
      } else {
        li.classList.add('no-thumb');
      }

      const content = document.createElement('div');
      const head = document.createElement('div');
      head.className = 'preview-step-head';

      const title = document.createElement('span');
      title.className = 'step-action';
      title.textContent = `${step.stepNumber}. ${actionLabel(step.action)}`;
      head.appendChild(title);

      if (step.altersContent) {
        const mutTag = document.createElement('span');
        mutTag.className = 'pill pill-warning';
        mutTag.textContent = `altera conteúdo · ${step.alterReason}`;
        head.appendChild(mutTag);
      }

      const argsEl = document.createElement('p');
      argsEl.className = 'preview-step-details';
      argsEl.textContent = describeAction(step.action, step.args);

      const expEl = document.createElement('p');
      expEl.className = 'preview-step-details';
      expEl.textContent = `Expectativa: ${formatExpectSummary(step.expect)}`;

      content.append(head, argsEl, expEl);
      li.append(content);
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
    showToast(`Repetindo "${state.previewTask.name}".`);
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

  // Global Alt+1..3 shortcuts + Escape to stop active run
  window.addEventListener('keydown', evt => {
    if (evt.key === 'Escape' && state.currentRun?.status === 'running' && !els.stopRunBtn.disabled) {
      evt.preventDefault();
      handleStopRun();
      return;
    }
    if (!evt.altKey || evt.ctrlKey || evt.metaKey) return;
    const map = { '1': 'new', '2': 'live', '3': 'saved' };
    if (map[evt.key]) {
      evt.preventDefault();
      setScreen(map[evt.key], { focusHeading: true });
    }
  });

  // Quick example chips
  els.examples.forEach(example => example.addEventListener('click', () => useExample(example.dataset.example)));
  els.goalInput.addEventListener('input', syncGoalField);
  els.goalInput.addEventListener('keydown', evt => {
    if (evt.key !== 'Enter' || !(evt.ctrlKey || evt.metaKey) || els.startTaskBtn.disabled) return;
    evt.preventDefault();
    els.newTaskForm.requestSubmit();
  });
  syncGoalField();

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

  els.followLiveCheckbox.addEventListener('change', followLatestStep);
  els.stopRunBtn.addEventListener('click', handleStopRun);
  els.saveRunBtn.addEventListener('click', handleSaveRun);
  els.saveTaskName.addEventListener('keydown', evt => {
    if (evt.key === 'Enter') handleSaveRun();
  });

  els.refreshTasksBtn.addEventListener('click', () => {
    loadSavedTasks().then(() => showToast('Lista de tarefas atualizada.')).catch(err => showToast(err.message, true));
  });

  els.previewConfirmCheckbox.addEventListener('change', () => {
    els.previewReplayBtn.disabled = !(state.previewTask && els.previewConfirmCheckbox.checked);
  });
  els.previewBackBtn.addEventListener('click', () => setScreen('saved', { focusHeading: true }));
  els.previewReplayBtn.addEventListener('click', handleConfirmedReplay);
}

function syncNavOverflow() {
  const nav = els.navTabs[0]?.parentElement;
  if (!nav) return;
  const overflow = nav.scrollWidth > nav.clientWidth + 1;
  const atEnd = nav.scrollLeft + nav.clientWidth >= nav.scrollWidth - 1;
  const atStart = nav.scrollLeft <= 1;
  nav.classList.toggle('fade-end', overflow && !atEnd);
  nav.classList.toggle('fade-start', overflow && !atStart);
}

// Theme: dark is the default; light only when picked. The head script in index.html applies
// the saved choice before first paint; this keeps the toggle, storage and meta tags in sync.
const THEME_KEY = 'echoflow-theme';
const THEME_COLORS = { dark: '#0b0d11', light: '#f3f6f4' };

function currentTheme() {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'light') root.setAttribute('data-theme', 'light');
  else root.removeAttribute('data-theme');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[theme]);
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme);
  els.themeToggle?.setAttribute('aria-label', theme === 'light' ? 'Usar tema escuro' : 'Usar tema claro');
}

function initThemeToggle() {
  applyTheme(currentTheme());
  els.themeToggle?.addEventListener('click', () => {
    // Switching is instant: no cross-fade overlay that could sit on top of Stop during a run.
    const next = currentTheme() === 'light' ? 'dark' : 'light';
    applyTheme(next);
    try { localStorage.setItem(THEME_KEY, next); } catch {}
  });
}

async function init() {
  initThemeToggle();
  wireEvents();
  const nav = els.navTabs[0]?.parentElement;
  nav?.addEventListener('scroll', syncNavOverflow, { passive: true });
  let resizeTimer = null;
  let lastRouteWidth = els.routeScroll.clientWidth;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      syncNavOverflow();
      if (els.routeScroll.clientWidth !== lastRouteWidth) {
        lastRouteWidth = els.routeScroll.clientWidth;
        renderRouteMap();
      }
    }, 150);
  });
  syncNavOverflow();
  renderRouteMap();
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
