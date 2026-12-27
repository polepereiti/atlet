(() => {
  const STORE = "atlet-v1";
  const MONTHS = ["январь","февраль","март","апрель","май","июнь","июль","август","сентябрь","октябрь","ноябрь","декабрь"];
  const DOW = ["пн","вт","ср","чт","пт","сб","вс"];

  const $app = document.getElementById("app");
  const $layer = document.getElementById("layer");

  const ui = {
    view: "home",
    workoutId: null,
    chartExerciseId: null,
    calYear: new Date().getFullYear(),
    calMonth: new Date().getMonth(),
    modal: null,
    pad: null,
    rest: null,
    reorder: false,
    dragId: null,
    confirm: null,
    form: null,
    finishPressedAt: null,
    chartInspect: null,
  };

  let loadedOk = true;
  let data = load();
  if (loadedOk) save();
  let restTimer = null;
  let restFrame = null;
  let sessionClockTimer = null;
  let wakeLock = null;
  let press = null;
  let audioCtx = null;

  function uid() {
    return (crypto.randomUUID && crypto.randomUUID()) || ("id-" + Date.now() + "-" + Math.random().toString(16).slice(2));
  }

  function load() {
    let raw = null;
    try {
      raw = localStorage.getItem(STORE);
      if (!raw) return emptyData();
      const parsed = JSON.parse(raw);
      const data = {
        version: 1,
        workouts: Array.isArray(parsed.workouts) ? parsed.workouts : [],
        history: Array.isArray(parsed.history) ? parsed.history : [],
        session: parsed.session || null,
        imported: parsed.imported && typeof parsed.imported === "object" ? parsed.imported : {},
      };
      migrateInventory(data);
      seedSetWeights(data);
      return data;
    } catch {
      loadedOk = false;
      if (raw) {
        try { localStorage.setItem(STORE + "-corrupt", raw); } catch {}
      }
      return emptyData();
    }
  }

  function emptyData() {
    return { version: 1, workouts: [], history: [], session: null, imported: {} };
  }

  function save() {
    try {
      localStorage.setItem(STORE, JSON.stringify(data));
      loadedOk = true;
    } catch {}
  }

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }

  function workoutById(id) {
    return data.workouts.find((w) => w.id === id) || null;
  }

  function inventoryKind(value) {
    return value === "single" ? "single" : "paired";
  }

  function inventoryLabel(item) {
    if (!item) return "";
    const kind = inventoryKind(item.inventory) === "paired" ? "парный" : "одиночный";
    return item.inventoryNote ? `${kind} · ${item.inventoryNote}` : kind;
  }

  function multiplier(inventory) {
    return inventoryKind(inventory) === "paired" ? 2 : 1;
  }

  function lastExerciseSetsFrom(store, workoutId, exerciseId) {
    const rows = (store.history || [])
      .filter((h) => h.workoutId === workoutId)
      .sort((a, b) => (b.finishedAt || 0) - (a.finishedAt || 0) || String(b.date).localeCompare(String(a.date)));
    for (const row of rows) {
      const ex = (row.exercises || []).find((e) => e.exerciseId === exerciseId);
      if (ex && Array.isArray(ex.sets) && ex.sets.length) return ex.sets;
    }
    return [];
  }

  function seedSetWeights(store) {
    for (const w of store.workouts || []) {
      for (const ex of w.exercises || []) {
        const prevSets = lastExerciseSetsFrom(store, w.id, ex.id);
        for (const [i, s] of (ex.sets || []).entries()) {
          if (s.weight == null) s.weight = prevSets[i]?.weight ?? ex.workingWeight ?? null;
          if (s.reps == null && prevSets[i]?.reps != null) s.reps = prevSets[i].reps;
        }
      }
    }
  }

  function plannedWorkingWeight(ex) {
    const weights = (ex.sets || []).map((s) => s.weight).filter((v) => v != null);
    if (weights.length) return Math.max(...weights);
    return ex.workingWeight ?? null;
  }

  function migrateInventory(store) {
    const workoutInv = new Map();
    for (const w of store.workouts || []) {
      const fallback = inventoryKind(w.inventory);
      const note = w.inventoryNote || "";
      workoutInv.set(w.id, { inventory: fallback, inventoryNote: note });
      for (const ex of w.exercises || []) {
        if (!ex.inventory) ex.inventory = fallback;
        else ex.inventory = inventoryKind(ex.inventory);
        if (ex.inventoryNote == null) ex.inventoryNote = note;
      }
    }
    if (store.session) {
      const fallback = workoutInv.get(store.session.workoutId) || { inventory: "paired", inventoryNote: "" };
      const template = (store.workouts || []).find((w) => w.id === store.session.workoutId);
      for (const ex of store.session.exercises || []) {
        const src = template?.exercises?.find((e) => e.id === ex.id);
        if (!ex.inventory) ex.inventory = inventoryKind(src?.inventory || fallback.inventory);
        else ex.inventory = inventoryKind(ex.inventory);
        if (ex.inventoryNote == null) ex.inventoryNote = src?.inventoryNote || fallback.inventoryNote || "";
      }
    }
    for (const h of store.history || []) {
      const fallback = inventoryKind(h.inventory || workoutInv.get(h.workoutId)?.inventory);
      for (const ex of h.exercises || []) {
        if (!ex.inventory) ex.inventory = fallback;
        else ex.inventory = inventoryKind(ex.inventory);
        if (ex.inventoryNote == null) ex.inventoryNote = h.inventoryNote || workoutInv.get(h.workoutId)?.inventoryNote || "";
      }
    }
  }

  function todayISO(d = new Date()) {
    const z = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
  }

  function formatDate(iso) {
    const [y, m, d] = iso.split("-").map(Number);
    return `${d} ${MONTHS[m - 1]} ${y}`;
  }

  function formatShort(iso) {
    const [, m, d] = iso.split("-");
    return `${d}.${m}`;
  }

  function formatWorkoutClock(ms) {
    const total = Math.max(0, Math.floor((ms || 0) / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const mm = String(m).padStart(2, "0");
    const ss = String(s).padStart(2, "0");
    return h ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
  }

  function sessionElapsedMs(now = Date.now()) {
    if (!data.session?.startedAt) return 0;
    const end = ui.finishPressedAt || now;
    return Math.max(0, end - data.session.startedAt);
  }

  function historyDurationLabel(h) {
    if (h?.durationMs != null) return formatWorkoutClock(h.durationMs);
    if (h?.startedAt && h?.finishedAt && h.finishedAt > h.startedAt && h.startedAt > 1e11) {
      return formatWorkoutClock(h.finishedAt - h.startedAt);
    }
    if (h?.durationMin) return `${h.durationMin} мин`;
    return "";
  }

  function paintSessionClock() {
    const el = document.getElementById("sessionClock");
    if (el) el.textContent = formatWorkoutClock(sessionElapsedMs());
  }

  function stopSessionClock() {
    if (sessionClockTimer) {
      clearInterval(sessionClockTimer);
      sessionClockTimer = null;
    }
  }

  function startSessionClock() {
    stopSessionClock();
    if (!data.session || ui.view !== "workout" || data.session.workoutId !== ui.workoutId) return;
    paintSessionClock();
    sessionClockTimer = setInterval(paintSessionClock, 250);
  }

  function numOrNull(v) {
    if (v === "" || v === null || v === undefined) return null;
    const n = Number(String(v).replace(",", "."));
    return Number.isFinite(n) ? n : null;
  }

  function fmtNum(v) {
    if (v === null || v === undefined || v === "") return "—";
    const n = Number(v);
    if (!Number.isFinite(n)) return "—";
    return String(n).replace(".", ",");
  }

  function restLabel(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, "0")}`;
  }

  function lastHistoryFor(workoutId) {
    return data.history
      .filter((h) => h.workoutId === workoutId)
      .sort((a, b) => (b.finishedAt || 0) - (a.finishedAt || 0))[0] || null;
  }

  function lastExerciseSets(workoutId, exerciseId) {
    const rows = data.history
      .filter((h) => h.workoutId === workoutId)
      .sort((a, b) => (b.finishedAt || 0) - (a.finishedAt || 0) || String(b.date).localeCompare(String(a.date)));
    for (const row of rows) {
      const ex = row.exercises.find((e) => e.exerciseId === exerciseId);
      if (ex && Array.isArray(ex.sets) && ex.sets.length) return ex.sets;
    }
    return [];
  }

  function allChartExercises() {
    const map = new Map();
    for (const h of data.history) {
      for (const ex of h.exercises) {
        if (!map.has(ex.exerciseId)) {
          map.set(ex.exerciseId, { id: ex.exerciseId, name: ex.name, workoutName: h.workoutName });
        } else {
          map.get(ex.exerciseId).name = ex.name;
        }
      }
    }
    return [...map.values()];
  }

  function seriesFor(exerciseId, kind) {
    return data.history
      .filter((h) => h.exercises.some((e) => e.exerciseId === exerciseId))
      .sort((a, b) => a.date.localeCompare(b.date) || (a.finishedAt || 0) - (b.finishedAt || 0))
      .map((h) => {
        const ex = h.exercises.find((e) => e.exerciseId === exerciseId);
        return {
          date: h.date,
          value: kind === "volume" ? (ex.volume || 0) : (ex.workingWeight || 0),
        };
      });
  }

  function historyOn(iso) {
    return data.history.filter((h) => h.date === iso).sort((a, b) => (b.finishedAt || 0) - (a.finishedAt || 0));
  }

  function bestSet(sets) {
    let best = null;
    for (const s of sets) {
      if (s.weight == null || s.reps == null) continue;
      if (!best || s.weight > best.weight || (s.weight === best.weight && s.reps > best.reps)) {
        best = { weight: s.weight, reps: s.reps };
      }
    }
    return best;
  }

  function currentWorkout() {
    return workoutById(ui.workoutId);
  }

  function sessionExercise(id) {
    return data.session?.exercises.find((e) => e.id === id) || null;
  }

  function persistSession() {
    save();
  }

  function render() {
    const y = window.scrollY;
    document.body.classList.toggle("reorder", ui.reorder);
    document.body.classList.toggle("in-session", !!(data.session && ui.view === "workout" && data.session.workoutId === ui.workoutId));
    $app.innerHTML = ui.view === "home" ? renderHome() : renderWorkout();
    renderLayer();
    window.scrollTo(0, y);
    if (ui.view === "home") drawCharts();
    if (ui.rest) tickRest(false);
    startSessionClock();
  }

  function renderHome() {
    const charts = allChartExercises();
    if (charts.length && !charts.some((ex) => ex.id === ui.chartExerciseId)) ui.chartExerciseId = charts[0].id;
    if (!charts.length) ui.chartExerciseId = null;
    const sessionBanner = data.session ? `
      <div class="banner">
        <div>Есть незавершённая тренировка «${esc(workoutById(data.session.workoutId)?.name || "тренировка")}».</div>
        <button class="primary" data-act="resume-session">Продолжить</button>
      </div>` : "";

    const list = data.workouts.length
      ? data.workouts.map((w) => {
          const last = lastHistoryFor(w.id);
          return `<button class="card workout-card" data-act="open-workout" data-id="${w.id}">
            <div>
              <strong>${esc(w.name)}</strong>
              <div class="meta">${w.exercises.length} упр.${last ? " · " + formatShort(last.date) : ""}</div>
            </div>
            <span class="badge">открыть</span>
          </button>`;
        }).join("")
      : `<div class="empty">Создайте первую тренировку — например «Руки». Внутри будут упражнения, подходы, веса и отдых.</div>`;

    const chartBlock = charts.length ? `
      <select class="pick" data-act="chart-ex">
        ${charts.map((ex) => `<option value="${ex.id}" ${ex.id === ui.chartExerciseId ? "selected" : ""}>${esc(ex.workoutName)} · ${esc(ex.name)}</option>`).join("")}
      </select>
      <div class="chart-wrap">
        <div class="tiny">Общий поднятый вес, кг</div>
        <canvas id="chartVolume" width="640" height="280"></canvas>
      </div>
      <div class="chart-wrap">
        <div class="tiny">Рабочий вес, кг</div>
        <canvas id="chartWork" width="640" height="280"></canvas>
      </div>` : `<div class="empty">Графики появятся после первой завершённой тренировки.</div>`;

    return `
      <header class="top">
        <div>
          <p class="kicker">индивидуальные тренировки</p>
          <h1>Атлет</h1>
        </div>
        <button class="icon-btn" data-act="new-workout" aria-label="Создать тренировку">+</button>
      </header>
      ${sessionBanner}
      <section class="section">
        <div class="section-h"><span>Тренировки</span></div>
        ${list}
      </section>
      <section class="section">
        <div class="section-h"><span>График</span></div>
        <div class="card">${chartBlock}</div>
      </section>
      <section class="section">
        <div class="section-h"><span>Календарь</span></div>
        <div class="card">${renderCalendar()}</div>
      </section>
      <p class="tiny" style="margin-top:18px">
        <button class="linkish" data-act="refresh-app">Обновить с сайта</button>
        · сборка 18
      </p>
    `;
  }

  function renderCalendar() {
    const y = ui.calYear;
    const m = ui.calMonth;
    const first = new Date(y, m, 1);
    const startDow = (first.getDay() + 6) % 7;
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const prevDays = new Date(y, m, 0).getDate();
    const today = todayISO();
    const cells = [];
    for (let i = 0; i < startDow; i++) {
      cells.push(`<div class="cal-day out"><span>${prevDays - startDow + i + 1}</span></div>`);
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const has = historyOn(iso).length > 0;
      cells.push(`<button class="cal-day ${iso === today ? "today" : ""} ${has ? "has-workout" : ""}" data-act="${has ? "open-day" : ""}" data-date="${iso}">
        <span>${d}</span>
      </button>`);
    }
    let next = 1;
    while (cells.length % 7) {
      cells.push(`<div class="cal-day out"><span>${next++}</span></div>`);
    }
    return `
      <div class="cal-head">
        <button class="cal-nav" data-act="cal-prev">‹</button>
        <strong>${MONTHS[m]} ${y}</strong>
        <button class="cal-nav" data-act="cal-next">›</button>
      </div>
      <div class="cal-grid">
        ${DOW.map((d) => `<div class="cal-dow">${d}</div>`).join("")}
        ${cells.join("")}
      </div>
    `;
  }

  function renderWorkout() {
    const w = currentWorkout();
    if (!w) {
      ui.view = "home";
      return renderHome();
    }
    const inSession = !!(data.session && data.session.workoutId === w.id);
    const exercises = inSession ? data.session.exercises : w.exercises;
    const hint = ui.reorder ? `<p class="reorder-hint">Перетащите упражнение выше или ниже. Нажмите «Готово», чтобы выйти.</p>
      <button class="ghost" data-act="end-reorder" style="margin-bottom:10px">Готово</button>` : "";

    const body = exercises.length
      ? exercises.map((ex) => renderExercise(ex, inSession)).join("")
      : `<div class="empty">Добавьте упражнения — названия задаёте сами.</div>`;

    const otherSession = !!(data.session && data.session.workoutId !== w.id);
    const startBar = inSession ? "" : otherSession ? `
      <div class="banner">
        <div>Сначала закончите или отмените текущую тренировку.</div>
        <button class="primary" data-act="resume-session">Продолжить текущую</button>
      </div>` : `
      <div class="start-bar">
        <button class="primary" data-act="start-session" ${w.exercises.length ? "" : "disabled"}>Начать тренировку</button>
      </div>`;
    const actions = inSession ? `
      <div class="session-bar">
        <button class="primary" data-act="finish-session">Завершить тренировку</button>
        <button class="danger" data-act="cancel-session">Отменить тренировку</button>
      </div>` : "";

    const clock = inSession ? `
      <div class="session-clock">
        <div>
          <p class="kicker">время тренировки</p>
          <b id="sessionClock">${formatWorkoutClock(sessionElapsedMs())}</b>
        </div>
      </div>` : "";

    return `
      ${clock}
      <button class="back" data-act="go-home">← На главную</button>
      <header class="top" style="margin-top:10px">
        <div>
          <p class="kicker">тренировка</p>
          <h1>${esc(w.name)}</h1>
        </div>
        <button class="icon-btn" data-act="edit-workout" aria-label="Изменить">✎</button>
      </header>
      ${startBar}
      ${hint}
      <section class="section">
        <div class="section-h"><span>Упражнения</span></div>
        <div id="exList">${body}</div>
        <button class="add-line" data-act="add-exercise">+ упражнение</button>
      </section>
      ${actions}
    `;
  }

  function renderExercise(ex, inSession) {
    const sets = inSession ? ex.sets : (ex.sets || []);
    const setsHtml = ui.reorder ? "" : (sets.length ? sets.map((s, i) => renderSet(ex, s, i, inSession)).join("") : `<p class="tiny">Подходов пока нет.</p>`);
    return `
      <article class="exercise ${ui.dragId === ex.id ? "dragging" : ""}" data-ex="${ex.id}">
        <button type="button" class="ex-head" data-act="ex-head" data-id="${ex.id}" aria-label="${esc(ex.name)}">
          <div>
            <h3>${esc(ex.name)}</h3>
            <div class="meta">${inSession ? `${sets.filter((s) => s.done).length}/${sets.length} подходов · ${esc(inventoryLabel(ex))}` : `${sets.length} подх. · ${esc(inventoryLabel(ex))} · ${fmtNum(plannedWorkingWeight(ex))} кг`}</div>
          </div>
          <span class="ex-edit" data-act="rename-exercise" data-id="${ex.id}" role="button" aria-label="Изменить упражнение">✎</span>
        </button>
        <div class="ex-body">
          ${setsHtml}
          ${ui.reorder ? "" : `<button class="add-line" data-act="add-set" data-id="${ex.id}">+ подход</button>`}
          ${!inSession && !ui.reorder ? `<button class="add-line" data-act="delete-exercise" data-id="${ex.id}">Удалить упражнение</button>` : ""}
        </div>
      </article>
    `;
  }

  function renderSet(ex, s, i, inSession) {
    const prevSets = lastExerciseSets(ui.workoutId, ex.id);
    const prevWeight = s.prevWeight ?? prevSets[i]?.weight ?? null;
    const prevReps = s.prevReps ?? prevSets[i]?.reps ?? null;
    const prev = (prevWeight != null || prevReps != null)
      ? `<span class="prev">пред. <b>${fmtNum(prevWeight)}×${fmtNum(prevReps)}</b></span>`
      : `<span class="prev">пред. —</span>`;
    const shownWeight = s.weight ?? prevWeight ?? ex.workingWeight;
    const shownReps = s.reps ?? prevReps;
    const wPh = shownWeight == null;
    const rPh = shownReps == null;
    const canComplete = inSession && !s.done;
    return `
      <div class="set ${s.done ? "done" : ""}">
        <div class="set-top">
          <span class="set-n">подход ${i + 1}</span>
          ${prev}
        </div>
        <div class="fields ${canComplete ? "has-complete" : ""}">
          <button class="num ${wPh ? "placeholder" : ""}" data-act="open-pad" data-ex="${ex.id}" data-set="${s.id}" data-field="weight" ${s.done ? "disabled" : ""}>
            <small>рабочий вес, кг</small>
            <b>${wPh ? "—" : fmtNum(shownWeight)}</b>
          </button>
          <button class="num ${rPh ? "placeholder" : ""}" data-act="open-pad" data-ex="${ex.id}" data-set="${s.id}" data-field="reps" ${s.done ? "disabled" : ""}>
            <small>повторы</small>
            <b>${rPh ? "—" : fmtNum(shownReps)}</b>
          </button>
          ${canComplete ? `<button class="complete complete-set" data-act="complete-set" data-ex="${ex.id}" data-set="${s.id}" aria-label="Завершить подход">✓</button>` : ""}
        </div>
        <div class="rest-line">
          <button class="rest-btn" data-act="open-pad" data-ex="${ex.id}" data-set="${s.id}" data-field="rest" ${s.done ? "disabled" : ""}>отдых ${restLabel(s.restSeconds)}</button>
          ${s.done ? `<span class="tiny">сделан</span>` : ""}
        </div>
      </div>
    `;
  }

  function renderLayer() {
    if (ui.pad) {
      $layer.innerHTML = `<div class="scrim" data-act="close-pad">
        <div class="pad" data-stop>
          <div class="kicker">${padTitle()}</div>
          <div class="pad-val">${esc(padDisplay())}</div>
          <div class="keys">
            ${padKeys().map((k) => `<button class="key" data-act="pad-key" data-key="${k}">${k}</button>`).join("")}
          </div>
          <button class="primary" data-act="pad-ok" style="margin-top:8px">Готово</button>
        </div>
      </div>`;
      return;
    }
    if (ui.rest) {
      $layer.innerHTML = `<div class="scrim">
        <div class="timer" data-stop>
          <p class="kicker">отдых</p>
          <div class="clock" id="restClock">${restLabel(restLeft())}</div>
          <div class="rest-track" aria-hidden="true">
            <div class="rest-bar" id="restBar" style="width:${(restProgress() * 100).toFixed(2)}%"></div>
          </div>
          <button class="primary" data-act="skip-rest">Пропустить</button>
        </div>
      </div>`;
      return;
    }
    if (ui.confirm) {
      $layer.innerHTML = `<div class="scrim">
        <div class="modal" data-stop>
          <h2>${esc(ui.confirm.title)}</h2>
          <p class="dim">${esc(ui.confirm.text)}</p>
          <div class="row-btns">
            <button class="ghost" data-act="confirm-no">${esc(ui.confirm.no || "Нет")}</button>
            <button class="${ui.confirm.danger ? "danger" : "primary"}" data-act="confirm-yes">${esc(ui.confirm.yes || "Да")}</button>
          </div>
        </div>
      </div>`;
      return;
    }
    if (ui.form === "workout") {
      const f = ui.formData;
      $layer.innerHTML = `<div class="scrim" data-act="close-form">
        <div class="sheet" data-stop>
          <p class="kicker">${f.id ? "тренировка" : "новая тренировка"}</p>
          <h2>${f.id ? "Изменить" : "Создать"}</h2>
          <label class="field"><span>название</span><input id="fName" maxlength="40" value="${esc(f.name)}" placeholder="Руки"></label>
          <button class="primary" data-act="save-workout">Сохранить</button>
          ${f.id ? `<button class="danger" data-act="delete-workout" style="margin-top:8px">Удалить тренировку</button>` : ""}
        </div>
      </div>`;
      const name = document.getElementById("fName");
      if (name) name.focus();
      return;
    }
    if (ui.form === "exercise") {
      $layer.innerHTML = `<div class="scrim" data-act="close-form">
        <div class="sheet" data-stop>
          <p class="kicker">упражнение</p>
          <h2>${ui.formData.id ? "Изменить" : "Новое упражнение"}</h2>
          <label class="field"><span>название</span><input id="fEx" maxlength="50" value="${esc(ui.formData.name)}" placeholder="Жим гантелей"></label>
          <div class="choice">
            <button type="button" class="${ui.formData.inventory === "paired" ? "on" : ""}" data-act="inv" data-inv="paired"><strong>Парный</strong><small>две гантели сразу</small></button>
            <button type="button" class="${ui.formData.inventory === "single" ? "on" : ""}" data-act="inv" data-inv="single"><strong>Одиночный</strong><small>гантель, штанга, блок</small></button>
          </div>
          <label class="field"><span>инвентарь</span><input id="fNote" maxlength="40" value="${esc(ui.formData.inventoryNote || "")}" placeholder="две гантели / штанга / блок"></label>
          <button class="primary" data-act="save-exercise">Сохранить</button>
        </div>
      </div>`;
      const inp = document.getElementById("fEx");
      if (inp) inp.focus();
      return;
    }
    if (ui.modal === "day") {
      const items = historyOn(ui.day);
      $layer.innerHTML = `<div class="scrim" data-act="close-modal">
        <div class="modal" data-stop>
          <p class="kicker">тренировка</p>
          <h2>${formatDate(ui.day)}</h2>
          ${items.map((h) => `
            <div class="hist-row">
              <strong>${esc(h.workoutName)}</strong>
              <div class="meta">общий вес ${fmtNum(h.totalVolume)} кг${historyDurationLabel(h) ? ` · ${historyDurationLabel(h)}` : ""}</div>
              ${h.exercises.map((ex) => {
                const best = ex.bestSet;
                return `<div class="tiny" style="margin-top:6px">${esc(ex.name)} · ${esc(inventoryLabel(ex))} · ${ex.sets.length} подх. · лучший сет ${best ? `${fmtNum(best.weight)}×${fmtNum(best.reps)}` : "—"}</div>`;
              }).join("")}
            </div>`).join("")}
          <button class="ghost" data-act="close-modal" style="margin-top:12px">Закрыть</button>
        </div>
      </div>`;
      return;
    }
    $layer.innerHTML = "";
  }

  function padTitle() {
    if (!ui.pad) return "";
    if (ui.pad.field === "weight") return "рабочий вес, кг";
    if (ui.pad.field === "reps") return "повторения";
    return "отдых, мин:сек";
  }

  function padDisplay() {
    if (!ui.pad) return "0";
    if (ui.pad.field === "rest") return ui.pad.draft || "0:00";
    return ui.pad.draft || "0";
  }

  function padKeys() {
    if (!ui.pad) return [];
    if (ui.pad.field === "weight") return ["1","2","3","4","5","6","7","8","9", ",", "0", "⌫"];
    if (ui.pad.field === "rest") return ["1","2","3","4","5","6","7","8","9", ":", "0", "⌫"];
    return ["1","2","3","4","5","6","7","8","9", "⌫", "0", "ок"];
  }

  function drawCharts() {
    const id = ui.chartExerciseId;
    drawChart(document.getElementById("chartVolume"), id ? seriesFor(id, "volume") : []);
    drawChart(document.getElementById("chartWork"), id ? seriesFor(id, "work") : []);
  }

  function drawChart(canvas, points) {
    if (!canvas) return;
    const color = "#e5a13e";
    const dpr = window.devicePixelRatio || 1;
    const cssW = canvas.clientWidth || 320;
    const cssH = 180;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    const pad = { l: 36, r: 10, t: 12, b: 28 };
    const w = cssW - pad.l - pad.r;
    const h = cssH - pad.t - pad.b;
    const xAt = (i) => pad.l + (points.length === 1 ? w / 2 : (i / (points.length - 1)) * w);
    canvas._chart = { points, pad, w, h, cssW, cssH, xAt };
    ctx.strokeStyle = "#1d2b35";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.l, pad.t);
    ctx.lineTo(pad.l, pad.t + h);
    ctx.lineTo(pad.l + w, pad.t + h);
    ctx.stroke();
    if (!points.length) {
      ctx.fillStyle = "#b7b3aa";
      ctx.font = "12px Golos Text, sans-serif";
      ctx.fillText("нет данных", pad.l + 8, pad.t + h / 2);
      return;
    }
    const maxV = Math.max(...points.map((p) => p.value), 1);
    const minV = 0;
    const yAt = (v) => pad.t + h - ((v - minV) / (maxV - minV)) * h;
    ctx.fillStyle = "#b7b3aa";
    ctx.font = "10px IBM Plex Mono, monospace";
    ctx.fillText(String(maxV % 1 ? maxV.toFixed(1).replace(".", ",") : maxV), 4, pad.t + 8);
    ctx.fillText("0", 4, pad.t + h);
    ctx.beginPath();
    points.forEach((p, i) => {
      const x = xAt(i);
      const y = yAt(p.value);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.lineTo(xAt(points.length - 1), pad.t + h);
    ctx.lineTo(xAt(0), pad.t + h);
    ctx.closePath();
    ctx.fillStyle = "rgba(229, 161, 62, 0.28)";
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    points.forEach((p, i) => {
      const x = xAt(i);
      const y = yAt(p.value);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    const inspect = ui.chartInspect?.id === canvas.id ? points[ui.chartInspect.index] : null;
    const inspectIndex = inspect ? ui.chartInspect.index : -1;
    if (inspect) {
      const x = xAt(inspectIndex);
      ctx.strokeStyle = "rgba(240, 195, 124, 0.95)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, pad.t);
      ctx.lineTo(x, pad.t + h);
      ctx.stroke();
    }
    const labelIdx = new Set([0, points.length - 1]);
    if (points.length > 2) {
      const slots = Math.min(4, points.length - 2);
      for (let s = 1; s <= slots; s++) labelIdx.add(Math.round((s * (points.length - 1)) / (slots + 1)));
    }
    let lastLabelX = -999;
    points.forEach((p, i) => {
      const x = xAt(i);
      const y = yAt(p.value);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, i === inspectIndex ? 4.4 : 3.2, 0, Math.PI * 2);
      ctx.fill();
      if (!labelIdx.has(i)) return;
      const label = formatShort(p.date);
      const lx = Math.min(cssW - 28, Math.max(pad.l, x - 12));
      if (i !== points.length - 1 && lx - lastLabelX < 36) return;
      if (i === points.length - 1 && lx - lastLabelX < 36) {
        ctx.clearRect(lastLabelX - 2, cssH - 20, 40, 16);
      }
      ctx.fillStyle = "#b7b3aa";
      ctx.fillText(label, lx, cssH - 8);
      lastLabelX = lx;
    });
    if (inspect) {
      const x = xAt(inspectIndex);
      const y = yAt(inspect.value);
      const line1 = formatDate(inspect.date);
      const line2 = `${fmtNum(inspect.value)} кг`;
      ctx.font = "11px Golos Text, sans-serif";
      const boxW = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width) + 16;
      const boxH = 36;
      let boxX = x + 8;
      if (boxX + boxW > cssW - 4) boxX = x - boxW - 8;
      boxX = Math.max(4, boxX);
      let boxY = Math.max(4, y - boxH - 8);
      ctx.fillStyle = "rgba(8, 12, 16, 0.92)";
      ctx.strokeStyle = "rgba(229, 161, 62, 0.7)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(boxX, boxY, boxW, boxH, 8);
      else ctx.rect(boxX, boxY, boxW, boxH);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#f0c37c";
      ctx.fillText(line1, boxX + 8, boxY + 14);
      ctx.fillStyle = "#f4f1ea";
      ctx.fillText(line2, boxX + 8, boxY + 28);
    }
  }

  function chartCanvasFromEvent(e) {
    const canvas = e.target.closest?.("canvas");
    if (!canvas || (canvas.id !== "chartVolume" && canvas.id !== "chartWork")) return null;
    return canvas;
  }

  function updateChartInspect(canvas, clientX) {
    const meta = canvas._chart;
    if (!meta?.points.length) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * meta.cssW;
    let best = 0;
    let bestDist = Infinity;
    meta.points.forEach((_, i) => {
      const dist = Math.abs(meta.xAt(i) - x);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    });
    ui.chartInspect = { id: canvas.id, index: best };
    drawCharts();
  }

  function openWorkoutForm(existing) {
    ui.form = "workout";
    ui.formData = existing
      ? { id: existing.id, name: existing.name }
      : { id: null, name: "" };
    render();
  }

  function startSession(workout) {
    if (!workout) return;
    if (data.session) {
      ui.confirm = {
        title: "Есть незавершённая тренировка",
        text: "Сначала продолжите, завершите или отмените текущий заход.",
        yes: "Продолжить",
        no: "Закрыть",
        action: "resume-session",
      };
      render();
      return;
    }
    data.session = {
      workoutId: workout.id,
      startedAt: Date.now(),
      exercises: workout.exercises.map((ex) => {
        const prevSets = lastExerciseSets(workout.id, ex.id);
        const planned = (ex.sets && ex.sets.length) ? ex.sets : [{ id: uid(), restSeconds: 90 }];
        return {
          id: ex.id,
          name: ex.name,
          inventory: inventoryKind(ex.inventory),
          inventoryNote: ex.inventoryNote || "",
          workingWeight: ex.workingWeight ?? null,
          sets: planned.map((ps, i) => {
            const prev = prevSets[i];
            return {
              id: ps.id || uid(),
              prevWeight: prev?.weight ?? null,
              prevReps: prev?.reps ?? null,
              weight: ps.weight ?? prev?.weight ?? ex.workingWeight ?? null,
              reps: ps.reps ?? prev?.reps ?? null,
              restSeconds: ps.restSeconds ?? prev?.restSeconds ?? 90,
              done: false,
            };
          }),
        };
      }),
    };
    save();
    ui.view = "workout";
    ui.workoutId = workout.id;
    ui.finishPressedAt = null;
    requestWake();
    render();
  }

  function completeSet(exId, setId) {
    if (!(data.session && data.session.workoutId === ui.workoutId)) return;
    const ex = sessionExercise(exId);
    const set = ex?.sets.find((s) => s.id === setId);
    if (!set || set.done) return;
    if (set.weight == null) {
      openPad(exId, setId, "weight");
      return;
    }
    if (set.reps == null) {
      openPad(exId, setId, "reps");
      return;
    }
    set.done = true;
    persistSession();
    unlockAudio();
    startRest(set.restSeconds || 0);
  }

  function stopRestLoop() {
    clearInterval(restTimer);
    if (restFrame) cancelAnimationFrame(restFrame);
    restTimer = null;
    restFrame = null;
  }

  function startRest(seconds) {
    stopRestLoop();
    if (!seconds) {
      ui.rest = null;
      render();
      return;
    }
    ui.rest = { endsAt: Date.now() + seconds * 1000, total: seconds };
    render();
    const loop = () => {
      tickRest(true);
      if (ui.rest) restFrame = requestAnimationFrame(loop);
    };
    restFrame = requestAnimationFrame(loop);
  }

  function restLeftMs() {
    if (!ui.rest) return 0;
    return Math.max(0, ui.rest.endsAt - Date.now());
  }

  function restLeft() {
    return Math.ceil(restLeftMs() / 1000);
  }

  function restProgress() {
    if (!ui.rest || !ui.rest.total) return 0;
    return Math.max(0, Math.min(1, restLeftMs() / (ui.rest.total * 1000)));
  }

  function tickRest(fromTimer) {
    const left = restLeft();
    const clock = document.getElementById("restClock");
    const bar = document.getElementById("restBar");
    if (clock) clock.textContent = restLabel(left);
    if (bar) bar.style.width = `${(restProgress() * 100).toFixed(2)}%`;
    if (left <= 0 && ui.rest) {
      stopRestLoop();
      ui.rest = null;
      gong();
      if (navigator.vibrate) navigator.vibrate([180, 80, 180]);
      render();
    } else if (!fromTimer) {
      /* overlay already drawn */
    }
  }

  function unlockAudio() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === "suspended") audioCtx.resume();
    } catch {}
  }

  function gong() {
    try {
      unlockAudio();
      if (!audioCtx) return;
      const now = audioCtx.currentTime;
      const master = audioCtx.createGain();
      master.gain.setValueAtTime(0.0001, now);
      master.gain.exponentialRampToValueAtTime(0.42, now + 0.018);
      master.gain.exponentialRampToValueAtTime(0.0001, now + 2.6);
      master.connect(audioCtx.destination);

      const partials = [
        [92, 1, 2.6],
        [138, 0.62, 2.3],
        [184, 0.4, 2.0],
        [246, 0.28, 1.7],
        [311, 0.18, 1.4],
        [415, 0.12, 1.1],
        [554, 0.08, 0.9],
      ];
      for (const [freq, amp, dur] of partials) {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.985, now + dur);
        gain.gain.setValueAtTime(amp, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
        osc.connect(gain);
        gain.connect(master);
        osc.start(now);
        osc.stop(now + dur + 0.05);
      }
    } catch {}
  }

  async function requestWake() {
    try {
      if (navigator.wakeLock) wakeLock = await navigator.wakeLock.request("screen");
    } catch {}
  }

  async function releaseWake() {
    try { await wakeLock?.release(); } catch {}
    wakeLock = null;
  }

  function openPad(exId, setId, field) {
    const inSession = !!(data.session && data.session.workoutId === ui.workoutId);
    const host = inSession ? sessionExercise(exId) : currentWorkout()?.exercises.find((e) => e.id === exId);
    const set = host?.sets.find((s) => s.id === setId);
    if (!set || set.done) return;
    const setIndex = host.sets.findIndex((s) => s.id === setId);
    const prev = lastExerciseSets(ui.workoutId, exId)[setIndex];
    let draft = "";
    if (field === "weight") {
      const weight = set.weight ?? set.prevWeight ?? prev?.weight ?? host.workingWeight ?? null;
      draft = weight == null ? "" : String(weight).replace(".", ",");
    }
    if (field === "reps") {
      const reps = set.reps ?? set.prevReps ?? prev?.reps ?? null;
      draft = reps == null ? "" : String(reps);
    }
    if (field === "rest") draft = restLabel(set.restSeconds || 0);
    ui.pad = { exId, setId, field, draft, fresh: true };
    render();
  }

  function applyPad() {
    if (!ui.pad) return;
    const { exId, setId, field, draft } = ui.pad;
    const inSession = !!(data.session && data.session.workoutId === ui.workoutId);
    const host = inSession ? sessionExercise(exId) : currentWorkout()?.exercises.find((e) => e.id === exId);
    const set = host?.sets.find((s) => s.id === setId);
    if (set) {
      if (field === "weight") {
        set.weight = numOrNull(draft);
        host.workingWeight = plannedWorkingWeight(host);
      }
      if (field === "reps") set.reps = draft === "" ? null : Math.max(0, parseInt(draft, 10) || 0);
      if (field === "rest") set.restSeconds = parseRestDraft(draft);
      if (inSession) persistSession();
      else save();
    }
    ui.pad = null;
    render();
  }

  function parseRestDraft(draft) {
    const raw = String(draft || "").trim();
    if (!raw) return 0;
    if (raw.includes(":")) {
      const [m, s] = raw.split(":");
      return Math.max(0, (parseInt(m, 10) || 0) * 60 + Math.min(59, parseInt(s, 10) || 0));
    }
    return Math.max(0, parseInt(raw, 10) || 0);
  }

  function finishSession() {
    const session = data.session;
    if (!session) return;
    const w = workoutById(session.workoutId);
    if (!w) return;
    const doneSets = session.exercises.flatMap((ex) => ex.sets.filter((s) => s.done));
    if (!doneSets.length) {
      ui.confirm = {
        title: "Нет подходов",
        text: "Завершите хотя бы один подход или отмените тренировку.",
        yes: "Понятно",
        no: "Закрыть",
        action: "noop",
      };
      render();
      return;
    }
    const exercises = session.exercises.map((ex) => {
      const mul = multiplier(ex.inventory);
      const sets = ex.sets.filter((s) => s.done).map((s) => ({
        weight: s.weight,
        reps: s.reps,
        restSeconds: s.restSeconds,
        volume: (s.weight || 0) * mul * (s.reps || 0),
      }));
      const volume = sets.reduce((a, s) => a + s.volume, 0);
      const best = bestSet(sets);
      const workingWeight = best ? best.weight : ex.workingWeight;
      return {
        exerciseId: ex.id,
        name: ex.name,
        inventory: inventoryKind(ex.inventory),
        inventoryNote: ex.inventoryNote || "",
        volume,
        workingWeight,
        sets,
        bestSet: best,
      };
    }).filter((ex) => ex.sets.length);

    const totalVolume = exercises.reduce((a, ex) => a + ex.volume, 0);
    const finishedAt = ui.finishPressedAt || Date.now();
    const startedAt = session.startedAt || finishedAt;
    const durationMs = Math.max(0, finishedAt - startedAt);
    data.history.push({
      id: uid(),
      workoutId: w.id,
      workoutName: w.name,
      date: todayISO(),
      startedAt,
      finishedAt,
      durationMs,
      durationMin: Math.max(0, Math.round(durationMs / 60000)),
      totalVolume,
      exercises,
    });

    w.exercises = session.exercises.map((ex) => {
      const done = ex.sets.filter((s) => s.done);
      const best = bestSet(done);
      return {
        id: ex.id,
        name: ex.name,
        inventory: inventoryKind(ex.inventory),
        inventoryNote: ex.inventoryNote || "",
        workingWeight: best ? best.weight : ex.workingWeight,
        sets: ex.sets.map((s) => ({
          id: s.id,
          restSeconds: s.restSeconds || 90,
          weight: s.weight ?? null,
          reps: s.reps ?? null,
        })),
      };
    });

    data.session = null;
    ui.finishPressedAt = null;
    stopRestLoop();
    stopSessionClock();
    ui.rest = null;
    ui.reorder = false;
    save();
    releaseWake();
    ui.view = "home";
    ui.workoutId = null;
    render();
  }

  function addSetTo(exId) {
    const inSession = !!(data.session && data.session.workoutId === ui.workoutId);
    if (inSession) {
      const ex = sessionExercise(exId);
      if (!ex) return;
      const prevSets = lastExerciseSets(ui.workoutId, exId);
      const i = ex.sets.length;
      const prev = prevSets[i];
      const last = ex.sets[ex.sets.length - 1];
      ex.sets.push({
        id: uid(),
        prevWeight: prev?.weight ?? null,
        prevReps: prev?.reps ?? null,
        weight: last?.weight ?? prev?.weight ?? ex.workingWeight ?? null,
        reps: last?.reps ?? prev?.reps ?? null,
        restSeconds: last?.restSeconds ?? prev?.restSeconds ?? 90,
        done: false,
      });
      persistSession();
    } else {
      const w = currentWorkout();
      const ex = w.exercises.find((e) => e.id === exId);
      if (!ex) return;
      if (!ex.sets) ex.sets = [];
      const last = ex.sets[ex.sets.length - 1];
      ex.sets.push({
        id: uid(),
        weight: last?.weight ?? ex.workingWeight ?? null,
        reps: last?.reps ?? null,
        restSeconds: last?.restSeconds ?? 90,
      });
      save();
    }
    render();
  }

  function moveExercise(fromId, toId) {
    if (!fromId || !toId || fromId === toId) return;
    const inSession = !!(data.session && data.session.workoutId === ui.workoutId);
    const list = inSession ? data.session.exercises : currentWorkout().exercises;
    const from = list.findIndex((e) => e.id === fromId);
    const to = list.findIndex((e) => e.id === toId);
    if (from < 0 || to < 0) return;
    const [item] = list.splice(from, 1);
    list.splice(to, 0, item);
    if (inSession) persistSession();
    else save();
  }

  function onClick(e) {
    const stop = e.target.closest("[data-stop]");
    const actEl = e.target.closest("[data-act]");
    if (!actEl) return;
    const act = actEl.dataset.act;
    if (!act) return;
    if (actEl.classList.contains("scrim") && stop && e.target !== actEl && act !== "close-pad" && act !== "close-form" && act !== "close-modal") {
      /* clicks inside sheet */
    }
    if ((act === "close-pad" || act === "close-form" || act === "close-modal") && e.target.closest("[data-stop]") && !e.target.classList.contains("scrim") && actEl.classList.contains("scrim") === false) {
      /* inner */
    }

    if (act === "new-workout") return openWorkoutForm(null);
    if (act === "open-workout") {
      ui.workoutId = actEl.dataset.id;
      ui.view = "workout";
      ui.reorder = false;
      render();
      return;
    }
    if (act === "go-home") {
      if (data.session && data.session.workoutId === ui.workoutId) {
        ui.view = "home";
        render();
        return;
      }
      ui.view = "home";
      ui.reorder = false;
      render();
      return;
    }
    if (act === "resume-session") {
      ui.workoutId = data.session.workoutId;
      ui.view = "workout";
      requestWake();
      render();
      return;
    }
    if (act === "edit-workout") return openWorkoutForm(currentWorkout());
    if (act === "inv") {
      ui.formData.inventory = actEl.dataset.inv;
      const name = document.getElementById("fEx") || document.getElementById("fName");
      const note = document.getElementById("fNote");
      if (name) ui.formData.name = name.value;
      if (note) ui.formData.inventoryNote = note.value;
      render();
      return;
    }
    if (act === "save-workout") {
      const name = (document.getElementById("fName")?.value || "").trim();
      if (!name) return;
      if (ui.formData.id) {
        const w = workoutById(ui.formData.id);
        w.name = name;
      } else {
        const w = { id: uid(), name, exercises: [] };
        data.workouts.push(w);
        ui.workoutId = w.id;
        ui.view = "workout";
      }
      ui.form = null;
      save();
      render();
      return;
    }
    if (act === "delete-workout") {
      ui.form = null;
      ui.confirm = {
        title: "Удалить тренировку?",
        text: "Шаблон пропадёт. История в календаре сохранится.",
        yes: "Удалить",
        danger: true,
        action: "delete-workout",
      };
      render();
      return;
    }
    if (act === "close-form") {
      if (e.target.closest("[data-stop]") && actEl.classList.contains("scrim") && e.target !== actEl) return;
      if (e.target !== actEl && actEl.classList.contains("scrim")) return;
      ui.form = null;
      render();
      return;
    }
    if (act === "add-exercise") {
      ui.form = "exercise";
      ui.formData = { id: null, name: "", inventory: "paired", inventoryNote: "" };
      render();
      return;
    }
    if (act === "rename-exercise") {
      e.stopPropagation();
      const inSession = !!(data.session && data.session.workoutId === ui.workoutId);
      const ex = inSession
        ? sessionExercise(actEl.dataset.id)
        : currentWorkout()?.exercises.find((x) => x.id === actEl.dataset.id);
      if (!ex) return;
      ui.form = "exercise";
      ui.formData = {
        id: ex.id,
        name: ex.name,
        inventory: inventoryKind(ex.inventory),
        inventoryNote: ex.inventoryNote || "",
      };
      render();
      return;
    }
    if (act === "save-exercise") {
      const name = (document.getElementById("fEx")?.value || "").trim();
      const note = (document.getElementById("fNote")?.value || "").trim();
      const inventory = inventoryKind(ui.formData.inventory);
      if (!name) return;
      const inSession = !!(data.session && data.session.workoutId === ui.workoutId);
      if (ui.formData.id) {
        if (inSession) {
          const ex = sessionExercise(ui.formData.id);
          if (ex) {
            ex.name = name;
            ex.inventory = inventory;
            ex.inventoryNote = note;
          }
          persistSession();
        } else {
          const ex = currentWorkout().exercises.find((x) => x.id === ui.formData.id);
          if (ex) {
            ex.name = name;
            ex.inventory = inventory;
            ex.inventoryNote = note;
          }
          save();
        }
      } else {
        const ex = { id: uid(), name, inventory, inventoryNote: note, workingWeight: null, sets: [{ id: uid(), restSeconds: 90 }] };
        if (inSession) {
          data.session.exercises.push({
            id: ex.id,
            name: ex.name,
            inventory: ex.inventory,
            inventoryNote: ex.inventoryNote,
            workingWeight: null,
            sets: [{
              id: uid(), prevWeight: null, prevReps: null, weight: null, reps: null, restSeconds: 90, done: false,
            }],
          });
          persistSession();
        } else {
          currentWorkout().exercises.push(ex);
          save();
        }
      }
      ui.form = null;
      render();
      return;
    }
    if (act === "delete-exercise") {
      const id = actEl.dataset.id;
      ui.confirm = {
        title: "Удалить упражнение?",
        text: "Подходы этого упражнения в шаблоне будут удалены.",
        yes: "Удалить",
        danger: true,
        action: "delete-exercise",
        payload: id,
      };
      render();
      return;
    }
    if (act === "add-set") return addSetTo(actEl.dataset.id);
    if (act === "start-session") return startSession(currentWorkout());
    if (act === "open-pad") {
      if (actEl.disabled) return;
      return openPad(actEl.dataset.ex, actEl.dataset.set, actEl.dataset.field);
    }
    if (act === "pad-key") return padKey(actEl.dataset.key);
    if (act === "pad-ok") return applyPad();
    if (act === "close-pad") {
      if (e.target.closest(".pad")) return;
      ui.pad = null;
      render();
      return;
    }
    if (act === "complete-set") return completeSet(actEl.dataset.ex, actEl.dataset.set);
    if (act === "skip-rest") {
      stopRestLoop();
      ui.rest = null;
      render();
      return;
    }
    if (act === "finish-session") {
      const doneSets = data.session?.exercises.flatMap((ex) => ex.sets.filter((s) => s.done)) || [];
      if (!doneSets.length) {
        ui.confirm = {
          title: "Нет подходов",
          text: "Завершите хотя бы один подход или отмените тренировку.",
          yes: "Понятно",
          no: "Закрыть",
          action: "noop",
        };
        render();
        return;
      }
      ui.finishPressedAt = Date.now();
      ui.confirm = {
        title: "Завершить тренировку?",
        text: "Рабочие веса обновятся, порядок упражнений сохранится.",
        yes: "Завершить",
        action: "finish-session",
      };
      render();
      return;
    }
    if (act === "cancel-session") {
      ui.confirm = {
        title: "Отменить тренировку?",
        text: "Текущие подходы не сохранятся.",
        yes: "Отменить",
        danger: true,
        action: "cancel-session",
      };
      render();
      return;
    }
    if (act === "confirm-no") {
      ui.confirm = null;
      ui.finishPressedAt = null;
      render();
      return;
    }
    if (act === "confirm-yes") {
      const c = ui.confirm;
      ui.confirm = null;
      if (c.action === "finish-session") return finishSession();
      if (c.action === "resume-session") {
        if (!data.session) {
          render();
          return;
        }
        ui.workoutId = data.session.workoutId;
        ui.view = "workout";
        requestWake();
        render();
        return;
      }
      if (c.action === "cancel-session") {
        data.session = null;
        ui.finishPressedAt = null;
        stopRestLoop();
        stopSessionClock();
        ui.rest = null;
        ui.reorder = false;
        save();
        releaseWake();
        ui.view = "home";
        render();
        return;
      }
      if (c.action === "delete-workout") {
        data.workouts = data.workouts.filter((w) => w.id !== ui.workoutId);
        if (data.session?.workoutId === ui.workoutId) {
          data.session = null;
          releaseWake();
        }
        save();
        ui.view = "home";
        render();
        return;
      }
      if (c.action === "delete-exercise") {
        const w = currentWorkout();
        w.exercises = w.exercises.filter((ex) => ex.id !== c.payload);
        save();
        render();
        return;
      }
      render();
      return;
    }
    if (act === "end-reorder") {
      ui.reorder = false;
      ui.dragId = null;
      render();
      return;
    }
    if (act === "chart-ex") return;
    if (act === "cal-prev") {
      ui.calMonth--;
      if (ui.calMonth < 0) { ui.calMonth = 11; ui.calYear--; }
      render();
      return;
    }
    if (act === "cal-next") {
      ui.calMonth++;
      if (ui.calMonth > 11) { ui.calMonth = 0; ui.calYear++; }
      render();
      return;
    }
    if (act === "open-day") {
      ui.modal = "day";
      ui.day = actEl.dataset.date;
      render();
      return;
    }
    if (act === "close-modal") {
      if (e.target.closest(".modal") && e.target.closest("[data-act='close-modal']")?.classList.contains("ghost") !== true && actEl.classList.contains("scrim") && e.target !== actEl) return;
      ui.modal = null;
      render();
      return;
    }
    if (act === "refresh-app") {
      refreshApp();
    }
  }

  function padKey(key) {
    if (!ui.pad) return;
    if (key === "ок") return applyPad();
    if (key === "⌫") {
      ui.pad.fresh = false;
      ui.pad.draft = ui.pad.draft.slice(0, -1);
      render();
      return;
    }
    if (ui.pad.fresh) {
      ui.pad.draft = "";
      ui.pad.fresh = false;
    }
    if (key === ",") {
      if (ui.pad.field !== "weight") return;
      if (ui.pad.draft.includes(",")) return;
      ui.pad.draft = (ui.pad.draft || "0") + ",";
      render();
      return;
    }
    if (key === ":") {
      if (ui.pad.field !== "rest") return;
      if (ui.pad.draft.includes(":")) return;
      ui.pad.draft = (ui.pad.draft || "0") + ":";
      render();
      return;
    }
    if ((ui.pad.draft === "0" || ui.pad.draft === "0:00") && key !== "," && key !== ":") ui.pad.draft = key;
    else ui.pad.draft += key;
    if (ui.pad.draft.replace(",", "").length > 6) ui.pad.draft = ui.pad.draft.slice(0, -1);
    render();
  }

  function onChange(e) {
    if (e.target.matches("select[data-act='chart-ex']")) {
      ui.chartExerciseId = e.target.value;
      ui.chartInspect = null;
      drawCharts();
    }
  }

  let chartPointerId = null;

  function onChartPointerDown(e) {
    if (ui.view !== "home") return;
    const canvas = chartCanvasFromEvent(e);
    if (!canvas) {
      if (ui.chartInspect) {
        ui.chartInspect = null;
        drawCharts();
      }
      return;
    }
    chartPointerId = canvas.id;
    canvas.setPointerCapture?.(e.pointerId);
    updateChartInspect(canvas, e.clientX);
    e.preventDefault();
  }

  function onChartPointerMove(e) {
    if (!chartPointerId) return;
    const canvas = document.getElementById(chartPointerId);
    if (!canvas) return;
    updateChartInspect(canvas, e.clientX);
    e.preventDefault();
  }

  function onChartPointerUp() {
    chartPointerId = null;
  }

  function onPointerDown(e) {
    const head = e.target.closest(".ex-head");
    if (!head || ui.view !== "workout" || ui.pad || ui.rest || ui.form || ui.confirm) return;
    if (e.target.closest("[data-act='rename-exercise']")) return;
    const id = head.dataset.id;
    press = {
      id,
      x: e.clientX,
      y: e.clientY,
      timer: setTimeout(() => {
        ui.reorder = true;
        ui.dragId = id;
        if (navigator.vibrate) navigator.vibrate(20);
        render();
      }, 420),
    };
  }

  function onPointerMove(e) {
    if (press && !ui.reorder) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) {
        clearTimeout(press.timer);
        press = null;
      }
      return;
    }
    if (!ui.reorder || !ui.dragId) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const card = el && el.closest(".exercise");
    if (card && card.dataset.ex && card.dataset.ex !== ui.dragId) {
      moveExercise(ui.dragId, card.dataset.ex);
      render();
    }
  }

  function onPointerUp() {
    if (press) {
      clearTimeout(press.timer);
      press = null;
    }
    if (ui.reorder) ui.dragId = ui.dragId;
  }

  async function refreshApp() {
    try {
      if (navigator.serviceWorker) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      if (window.caches) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      await Promise.all([
        fetch("./index.html", { cache: "reload" }),
        fetch("./assets/app.js", { cache: "reload" }),
        fetch("./assets/app.css", { cache: "reload" }),
        fetch("./sw.js", { cache: "reload" }),
      ]);
    } catch {}
    location.replace("./index.html?update=" + Date.now());
  }

  document.addEventListener("click", onClick);
  document.addEventListener("change", onChange);
  document.addEventListener("pointerdown", onChartPointerDown);
  document.addEventListener("pointermove", onChartPointerMove);
  document.addEventListener("pointerup", onChartPointerUp);
  document.addEventListener("pointercancel", onChartPointerUp);
  document.addEventListener("pointerdown", onPointerDown);
  document.addEventListener("pointermove", onPointerMove);
  document.addEventListener("pointerup", onPointerUp);
  document.addEventListener("pointercancel", onPointerUp);
  window.addEventListener("resize", () => { if (ui.view === "home") drawCharts(); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && data.session) requestWake();
    if (ui.rest) tickRest(true);
    if (data.session) paintSessionClock();
  });

  if (data.session) {
    ui.workoutId = data.session.workoutId;
  }

  async function importOldJournal() {
    if (data.imported && data.imported.oldJournal) return;
    try {
      const res = await fetch("./assets/journal-old.json", { cache: "no-store" });
      if (!res.ok) return;
      const pack = await res.json();
      if (!pack || !pack.workout || !Array.isArray(pack.history)) return;
      if (!workoutById(pack.workout.id)) data.workouts.unshift(pack.workout);
      const known = new Set(data.history.map((h) => h.id));
      for (const row of pack.history) {
        if (!known.has(row.id)) data.history.push(row);
      }
      migrateInventory(data);
      seedSetWeights(data);
      data.imported = { ...(data.imported || {}), oldJournal: true };
      save();
      if (ui.view === "home") render();
    } catch {}
  }

  render();
  importOldJournal();

  if ("serviceWorker" in navigator) {
    let refreshing = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (refreshing) return;
      refreshing = true;
      location.reload();
    });
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).then((reg) => {
        reg.update();
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible") reg.update();
        });
      }).catch(() => {});
    });
  }
})();
