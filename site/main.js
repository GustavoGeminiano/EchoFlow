/* EchoFlow site — interactions. Vanilla JS, no deps. */
(() => {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fmt = (n, d = 2) => n.toFixed(d).replace(".", ",");

  /* ASCII backdrop ------------------------------------------------------ */
  (function ascii() {
    const el = $("#ascii");
    if (!el) return;
    const glyphs = "  ..··::--==++**//\\\\||<>[]{}01";
    const cols = 150, rows = 70;
    let out = "";
    for (let y = 0; y < rows; y++) {
      let line = "";
      for (let x = 0; x < cols; x++) {
        const wave = Math.sin(x * 0.11 + y * 0.23) + Math.cos(y * 0.09 - x * 0.05);
        line += wave > 0.6 && Math.random() > 0.35 ? glyphs[(Math.random() * glyphs.length) | 0] : Math.random() > 0.93 ? "·" : " ";
      }
      out += line + "\n";
    }
    el.textContent = out;
  })();

  /* Hero demo ----------------------------------------------------------- */
  const screen = $("#screen");
  const cursor = $("#cursor");
  const marksEl = $("#marks");
  const crop = $("#crop");
  const lens = $("#desklens");
  const lensTag = $("#desklens-tag");
  const monitor = $("#demo");
  const audit = $("#audit");
  const runBtn = $("#run");
  const stopBtn = $("#stop");
  const ui = {
    step: $("#r-step"), goal: $("#r-goal"), conf: $("#m-conf"), confBar: $("#m-conf-bar"),
    gap: $("#m-gap"), gapBar: $("#m-gap-bar"), calls: $("#l-calls"), time: $("#l-time"), state: $("#l-state"),
    count: $("#a-count"), input: $("#sim-input"), text: $("#sim-text"), confirm: $("#sim-confirm"),
    status: $("#sim-status"), download: $("#sim-download"), log: $("#sim-log"), file: $("#sim-file"), hash: $("#sim-hash"),
  };

  let run = null; // { id, aborted, t0, timer, calls, lines }
  let runSeq = 0;
  class Aborted extends Error {}

  const sleep = (ms, r) => new Promise((res, rej) => {
    const t = setTimeout(() => (r.aborted ? rej(new Aborted()) : res()), reduced ? Math.min(ms, 120) : ms);
    r.cancel = () => { clearTimeout(t); rej(new Aborted()); };
  });

  function rel(el) {
    const a = el.getBoundingClientRect(), b = screen.getBoundingClientRect();
    return { x: a.left - b.left, y: a.top - b.top, w: a.width, h: a.height };
  }
  function moveCursor(el, dx = 0.5, dy = 0.6) {
    const p = rel(el);
    cursor.style.transform = `translate(${p.x + p.w * dx}px, ${p.y + p.h * dy}px)`;
  }
  async function press(el, r) {
    el.classList.add("pressed");
    await sleep(140, r);
    el.classList.remove("pressed");
  }

  function lane(name) {
    $$(".lane").forEach((l) => l.classList.toggle("active", l.dataset.lane === name));
  }
  function meters(conf, gap) {
    ui.conf.textContent = conf == null ? "–" : fmt(conf);
    ui.confBar.style.width = conf == null ? "0" : `${conf * 100}%`;
    ui.confBar.classList.toggle("low", conf != null && conf < 0.7);
    ui.gap.textContent = gap == null ? "–" : fmt(gap);
    ui.gapBar.style.width = gap == null ? "0" : `${Math.min(gap / 0.5, 1) * 100}%`;
    ui.gapBar.classList.toggle("low", gap != null && gap < 0.12);
  }

  function esc(s) { return String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]); }
  function jsonLine(obj) {
    return "{" + Object.entries(obj).map(([k, v]) => {
      const val = typeof v === "string" ? `<span class="s">"${esc(v)}"</span>` : `<span class="n">${esc(JSON.stringify(v))}</span>`;
      return `<span class="k">"${esc(k)}"</span>:${val}`;
    }).join(",") + "}";
  }
  function log(obj, bad = false) {
    const li = document.createElement("li");
    if (bad) li.className = "bad";
    li.innerHTML = jsonLine(obj);
    audit.appendChild(li);
    audit.scrollTop = audit.scrollHeight;
    if (run) run.lines++;
    ui.count.textContent = `${audit.children.length} linha${audit.children.length === 1 ? "" : "s"}`;
  }
  function call(r) { r.calls++; ui.calls.textContent = r.calls; }
  function setState(text, cls) { ui.state.textContent = text; ui.state.className = cls || ""; }

  function drawMarks() {
    marksEl.innerHTML = "";
    $$("[data-mark]", screen).forEach((el, i) => {
      const p = rel(el);
      const m = document.createElement("div");
      m.className = "mark";
      m.dataset.for = el.id || "";
      m.style.cssText = `left:${p.x - 4}px;top:${p.y - 4}px;width:${p.w + 8}px;height:${p.h + 8}px;animation-delay:${i * 70}ms`;
      m.innerHTML = `<b>${i + 1}</b>`;
      marksEl.appendChild(m);
    });
  }
  const markOf = (el) => $(`.mark[data-for="${el.id}"]`, marksEl);

  function resetScene() {
    audit.innerHTML = "";
    marksEl.innerHTML = "";
    marksEl.classList.remove("static");
    crop.classList.remove("on");
    ui.text.textContent = "";
    ui.input.classList.remove("focus");
    ui.status.textContent = "Aguardando confirmação.";
    ui.status.classList.remove("ok");
    ui.file.hidden = true;
    ui.count.textContent = "0 linhas";
    ui.calls.textContent = "0";
    ui.time.textContent = "0:00";
    ui.step.textContent = "passo 0";
    lane(null);
    meters(null, null);
    cursor.style.transform = "";
  }

  async function sha256Hex(text) {
    if (!crypto.subtle) return "indisponível neste contexto";
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  function setLens(mode) {
    lens.classList.remove("on", "halt");
    monitor.classList.toggle("live", mode === "on");
    if (mode === "on") { lens.classList.add("on"); lensTag.textContent = "Agente no controle, monitor 0"; }
    if (mode === "halt") { lens.classList.add("halt"); lensTag.textContent = "Parado pelo usuário"; }
  }

  async function scenario(r) {
    const goal = (s, n) => { ui.goal.textContent = s; ui.step.textContent = `passo ${n}`; };

    // 1. open
    goal("Abrir a sessão e capturar o monitor 0.", 1);
    lane(null); meters(null, null);
    await sleep(500, r);
    setLens("on");
    call(r);
    log({ step: 1, action: "open", backend: "win32-user32", worker: "rust-native", monitor: 0, durationMs: 107, ok: true });
    await sleep(700, r);

    // 2. elements
    goal("Ler a árvore de acessibilidade da janela, sem imagem.", 2);
    lane("uia");
    call(r);
    drawMarks();
    log({ step: 2, action: "elements", includeImage: false, count: 5, durationMs: 66, ok: true });
    await sleep(1000, r);

    // 3. click_mark input
    goal("Clicar no campo “Texto de confirmação”.", 3);
    meters(0.94, 0.41);
    markOf(ui.input)?.classList.add("hit");
    moveCursor(ui.input, 0.3, 0.55);
    await sleep(750, r);
    call(r);
    ui.input.classList.add("focus");
    log({ step: 3, action: "click_mark", mark: 1, route: "uia", conf: 0.94, durationMs: 71, ok: true });
    await sleep(450, r);

    // 4. type
    goal("Digitar “EchoFlow OK”.", 4);
    meters(null, null);
    for (const ch of "EchoFlow OK") { ui.text.textContent += ch; await sleep(55, r); }
    call(r);
    log({ step: 4, action: "type", text: "EchoFlow OK", durationMs: 253, ok: true });
    await sleep(400, r);

    // 5. click_mark confirm
    goal("Clicar em “Confirmar”.", 5);
    meters(0.97, 0.38);
    markOf(ui.confirm)?.classList.add("hit");
    moveCursor(ui.confirm);
    await sleep(750, r);
    call(r);
    await press(ui.confirm, r);
    ui.input.classList.remove("focus");
    ui.status.textContent = "Confirmado: EchoFlow OK. Baixe o arquivo.";
    ui.status.classList.add("ok");
    log({ step: 5, action: "click_mark", mark: 2, route: "uia", conf: 0.97, durationMs: 68, ok: true });
    await sleep(600, r);

    // 6. ambiguity -> vision
    goal("Achar o link de download do CSV.", 6);
    meters(0.71, 0.05);
    markOf(ui.download)?.classList.add("amb");
    markOf(ui.log)?.classList.add("amb");
    await sleep(900, r);
    ui.goal.textContent = "Dois links “Baixar…” a 0,05 um do outro, abaixo de 0,12. Escalando para visão local.";
    lane("vision");
    const p = rel(ui.download);
    crop.style.left = `${p.x + p.w / 2 - 64}px`;
    crop.style.top = `${p.y + p.h / 2 - 64}px`;
    crop.classList.add("on");
    log({ step: 6, action: "route", route: "vision", reason: "ambiguous", gap: 0.05, model: "LFM3-VL-2B (local)", crop: "128x128" });
    await sleep(1300, r);
    meters(0.93, 0.48);
    markOf(ui.log)?.classList.remove("amb");
    const dm = markOf(ui.download);
    dm?.classList.remove("amb"); dm?.classList.add("hit");
    moveCursor(ui.download, 0.4, 0.6);
    await sleep(750, r);
    call(r);
    await press(ui.download, r);
    crop.classList.remove("on");
    ui.file.hidden = false;
    ui.hash.textContent = "sha256 calculando…";
    log({ step: 7, action: "click", route: "vision", conf: 0.93, target: "Baixar CSV de teste", durationMs: 730, ok: true });
    await sleep(600, r);

    // 7. verify via code
    goal("Conferir o arquivo fora do modelo, pelo SHA-256.", 8);
    lane("code");
    meters(null, null);
    const hash = await sha256Hex("id,status,message\n1,ok,EchoFlow OK\n");
    if (r.aborted) throw new Aborted();
    ui.hash.innerHTML = `<span class="ok-hash">sha256 ${hash.slice(0, 32)}… confere</span>`;
    log({ step: 8, action: "verify", route: "code", file: "echoflow-sample.csv", sha256: hash.slice(0, 16) + "…", match: true });
    await sleep(900, r);

    // done
    lane(null);
    goal("Critério de pronto cumprido. Sessão encerrada e relatório gravado.", 8);
    log({ action: "stop", stopReason: "done", report: "report.json", success: true });
    setLens("off");
  }

  async function start() {
    if (run && !run.done) return;
    resetScene();
    const r = { id: ++runSeq, aborted: false, calls: 0, lines: 0, t0: performance.now(), done: false };
    run = r;
    runBtn.disabled = true;
    $$("[data-run]").forEach((b) => (b.disabled = true));
    stopBtn.disabled = false;
    setState("Executando", "run");
    r.timer = setInterval(() => {
      const s = Math.floor((performance.now() - r.t0) / 1000);
      ui.time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    }, 250);
    try {
      await scenario(r);
      const secs = (performance.now() - r.t0) / 1000;
      setState(`Concluído em ${fmt(secs, 1)} s`, "done");
    } catch (e) {
      if (!(e instanceof Aborted)) { console.error(e); setState("Erro", "halt"); }
    } finally {
      clearInterval(r.timer);
      r.done = true;
      $$("[data-run]").forEach((b) => (b.disabled = false));
      runBtn.textContent = "Executar de novo";
      stopBtn.disabled = true;
    }
  }

  function stopNow() {
    const r = run;
    if (!r || r.done || r.aborted) return;
    r.aborted = true;
    r.cancel && r.cancel();
    setLens("halt");
    setState("Parado", "halt");
    lane(null);
    crop.classList.remove("on");
    ui.goal.textContent = "Parada imediata: teclas e botões soltos, worker encerrado.";
    log({ action: "stop", stopReason: "user", releaseOnlyMs: 15, ok: true }, true);
    log({ action: "click", ok: false, error: "session stopped: action rejected" }, true);
    setTimeout(() => { if (run === r) setLens("off"); }, 1100);
  }

  $$("[data-run]").forEach((b) => b.addEventListener("click", () => {
    if (b !== runBtn) monitor.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "center" });
    start();
  }));
  stopBtn.addEventListener("click", stopNow);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") stopNow(); });
  addEventListener("resize", () => { if (marksEl.children.length) {
    const st = $$(".mark", marksEl).map((m) => m.className);
    marksEl.classList.add("static");
    drawMarks();
    $$(".mark", marksEl).forEach((m, i) => (m.className = st[i] || "mark"));
  } });

  /* Engine playground ---------------------------------------------------- */
  (function engine() {
    const code = $("#e-code"), conf = $("#e-conf"), gap = $("#e-gap");
    const confOut = $("#e-conf-out"), gapOut = $("#e-gap-out"), verdict = $("#e-verdict");
    function update() {
      const c = +conf.value, g = +gap.value;
      confOut.textContent = fmt(c);
      gapOut.textContent = fmt(g);
      conf.disabled = gap.disabled = code.checked;
      let out, text;
      if (code.checked) {
        out = "code";
        text = "<b>code.</b> Dá para resolver por arquivo ou HTTP. A tela nem é tocada e nenhum token de imagem é gasto.";
      } else if (c >= 0.7 && g >= 0.12) {
        out = "uia";
        text = `<b>uia.</b> Alvo claro: confiança ${fmt(c)} ≥ 0,70 e margem ${fmt(g)} ≥ 0,12. Clica pela árvore de acessibilidade, sem screenshot.`;
      } else {
        out = "vision";
        const why = c < 0.7 ? `confiança ${fmt(c)} abaixo de 0,70` : `dois candidatos a ${fmt(g)} um do outro, abaixo de 0,12`;
        text = `<b>vision.</b> Há dúvida: ${why}. Escala para o grounding visual local e, se ainda falhar, devolve ao agente via MCP.`;
      }
      $$(".flow-out").forEach((f) => f.classList.toggle("active", f.dataset.out === out));
      verdict.innerHTML = text;
    }
    [code, conf, gap].forEach((i) => i.addEventListener("input", update));
    update();
  })();

  /* Runs dot matrix ------------------------------------------------------ */
  (function runs() {
    const data = window.ECHOFLOW_RUNS || [];
    const grid = $("#runs-grid"), readout = $("#runs-readout");
    const groups = [
      { name: "Codex", match: (h) => h.startsWith("codex") },
      { name: "Claude Code", match: (h) => h === "claude" },
      { name: "Antigravity", match: (h) => h === "agy" },
      { name: "Aceitação roteirizada", match: (h) => h === "desktop-acceptance", note: "sem modelo" },
    ];
    for (const g of groups) {
      const rows = data.filter((r) => g.match(r[1]));
      if (!rows.length) continue;
      const ok = rows.filter((r) => r[4]).length;
      const wrap = document.createElement("div");
      wrap.className = "run-group";
      wrap.innerHTML = `<h3>${g.name}<span>${ok}/${rows.length} ok${g.note ? `, ${g.note}` : ""}</span></h3><div class="dots-row" role="list"></div>`;
      const row = $(".dots-row", wrap);
      for (const r of rows) {
        const [id, , backend, os, success, steps, secs, utc] = r;
        const b = document.createElement("button");
        b.type = "button";
        b.className = "run-dot" + (success ? "" : " fail");
        b.setAttribute("role", "listitem");
        b.setAttribute("aria-label", `${id}: ${success ? "sucesso" : "falha"}`);
        const show = () => {
          $$(".run-dot.sel").forEach((d) => d.classList.remove("sel"));
          b.classList.add("sel");
          const res = success ? `<span class="good">sucesso</span>` : `<span class="bad">falha preservada</span>`;
          readout.innerHTML = `${esc(id)}: ${res}. ${esc(backend)}, ${os === "win" ? "Windows" : "Linux"}, ${steps} passos${secs ? `, ${fmt(secs)} s` : ""}. ${esc(utc)} UTC.`;
        };
        b.addEventListener("mouseenter", show);
        b.addEventListener("focus", show);
        b.addEventListener("click", show);
        row.appendChild(b);
      }
      grid.appendChild(wrap);
    }
  })();

  /* Rust vs PowerShell bars --------------------------------------------- */
  (function bench() {
    const rows = [
      ["Parar e soltar entradas", 14.5, 364.5],
      ["Recorte 64×48", 1.4, 32.6],
      ["Abrir sessão + 1º frame", 107.3, 583.9],
      ["Screenshot PNG 1920×1080", 15.6, 83.3],
      ["Screenshot JPEG 1280", 17.7, 65.6],
      ["Elementos UIA, sem imagem", 66.3, 174.6],
    ];
    const el = $("#bench");
    const w = (v) => `${Math.max(2, (Math.log10(v) + 0.3) / 3.1 * 100)}%`;
    el.innerHTML = `<div class="bench-legend"><span><i style="background:linear-gradient(90deg,#14e2ee,#38bdf8)"></i>Rust</span><span><i style="background:rgba(255,255,255,.22)"></i>PowerShell</span></div>` +
      rows.map(([op, rs, ps]) => `
        <div class="bench-row">
          <span class="op">${op}</span>
          <span class="bench-bars" aria-label="${op}: Rust ${fmt(rs, 1)} ms, PowerShell ${fmt(ps, 1)} ms">
            <i class="bench-bar rs" data-w="${w(rs)}"></i><i class="bench-bar ps" data-w="${w(ps)}"></i>
          </span>
          <span class="x">${fmt(ps / rs, 1)}×</span>
        </div>`).join("");
    const fill = () => $$(".bench-bar", el).forEach((b) => (b.style.width = b.dataset.w));
    if (reduced || !("IntersectionObserver" in window)) return fill();
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { fill(); io.disconnect(); } }, { threshold: 0.3 });
    io.observe(el);
  })();

  /* Tabs ----------------------------------------------------------------- */
  (function tabs() {
    const list = $$('[role="tab"]');
    function select(t, focus) {
      list.forEach((x) => {
        const on = x === t;
        x.setAttribute("aria-selected", on);
        x.tabIndex = on ? 0 : -1;
        $("#" + x.getAttribute("aria-controls")).hidden = !on;
      });
      if (focus) t.focus();
    }
    list.forEach((t, i) => {
      t.addEventListener("click", () => select(t));
      t.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          select(list[(i + (e.key === "ArrowRight" ? 1 : -1) + list.length) % list.length], true);
        }
      });
    });
    if (/linux|ubuntu/i.test(navigator.userAgent) && !/android/i.test(navigator.userAgent)) select(list[1]);
  })();

  /* Copy buttons ------------------------------------------------------- */
  $$(".copy").forEach((b) => b.addEventListener("click", async () => {
    const text = b.parentElement.querySelector("code").innerText;
    try { await navigator.clipboard.writeText(text); }
    catch {
      const ta = Object.assign(document.createElement("textarea"), { value: text });
      document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
    }
    b.textContent = "Copiado";
    b.classList.add("done");
    setTimeout(() => { b.textContent = "Copiar"; b.classList.remove("done"); }, 1600);
  }));
})();
