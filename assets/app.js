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
  };

  let data = load();
  let restTimer = null;
  let wakeLock = null;
  let press = null;

  function uid() {
    return (crypto.randomUUID && crypto.randomUUID()) || ("id-" + Date.now() + "-" + Math.random().toString(16).slice(2));
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORE);
      if (!raw) return emptyData();
      const parsed = JSON.parse(raw);
      return {
        version: 1,
        workouts: Array.isArray(parsed.workouts) ? parsed.workouts : [],
        history: Array.isArray(parsed.history) ? parsed.history : [],
        session: parsed.session || null,
      };
    } catch {
      return emptyData();
    }
  }

  function emptyData() {
    return { version: 1, workouts: [], history: [], session: null };
  }

  function save() {
    localStorage.setItem(STORE, JSON.stringify(data));
  }

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }

  function workoutById(id) {
    return data.workouts.find((w) => w.id === id) || null;
  }

  function inventoryLabel(w) {
    if (!w) return "";
    const kind = w.inventory === "paired" ? "парный" : "одиночный";
    return w.inventoryNote ? `${kind} · ${w.inventoryNote}` : kind;
  }

  function multiplier(inventory) {
    return inventory === "paired" ? 2 : 1;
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
    const last = lastHistoryFor(workoutId);
    if (!last) return [];
    const ex = last.exercises.find((e) => e.exerciseId === exerciseId);
    return ex ? ex.sets : [];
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
    const byDate = new Map();
    const rows = data.history
      .filter((h) => h.exercises.some((e) => e.exerciseId === exerciseId))
      .sort((a, b) => a.date.localeCompare(b.date) || (a.finishedAt || 0) - (b.finishedAt || 0));
    for (const h of rows) {
      const ex = h.exercises.find((e) => e.exerciseId === exerciseId);
      if (!ex) continue;
      if (kind === "volume") {
        byDate.set(h.date, (byDate.get(h.date) || 0) + (ex.volume || 0));
      } else {
        byDate.set(h.date, ex.workingWeight || 0);
      }
    }
    return [...byDate.entries()].map(([date, value]) => ({ date, value }));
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
    $app.innerHTML = ui.view === "home" ? renderHome() : renderWorkout();
    renderLayer();
    window.scrollTo(0, y);
    if (ui.view === "home") drawCharts();
    if (ui.rest) tickRest(false);
  }

  function renderHome() {
    const charts = allChartExercises();
    if (!ui.chartExerciseId && charts[0]) ui.chartExerciseId = charts[0].id;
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
              <div class="meta">${esc(inventoryLabel(w))} · ${w.exercises.length} упр.${last ? " · " + formatShort(last.date) : ""}</div>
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
        <div class="home-actions">
          <button class="primary" data-act="new-workout">Создать тренировку</button>
        </div>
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
      cells.push(`<div class="cal-day out">${prevDays - startDow + i + 1}</div>`);
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const has = historyOn(iso).length > 0;
      cells.push(`<button class="cal-day ${iso === today ? "today" : ""}" data-act="${has ? "open-day" : ""}" data-date="${iso}">
        ${d}${has ? '<span class="dot"></span>' : ""}
      </button>`);
    }
    let next = 1;
    while (cells.length % 7) {
      cells.push(`<div class="cal-day out">${next++}</div>`);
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

    const actions = inSession ? `
      <div class="session-bar">
        <button class="primary" data-act="finish-session">Завершить тренировку</button>
        <button class="danger" data-act="cancel-session">Отменить тренировку</button>
      </div>` : `
      <div class="home-actions">
        <button class="primary" data-act="start-session" ${w.exercises.length ? "" : "disabled"}>Начать тренировку</button>
      </div>`;

    return `
      <button class="back" data-act="go-home">← На главную</button>
      <header class="top" style="margin-top:10px">
        <div>
          <p class="kicker">${esc(inventoryLabel(w))}</p>
          <h1>${esc(w.name)}</h1>
        </div>
        <button class="icon-btn" data-act="edit-workout" aria-label="Изменить">✎</button>
      </header>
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
            <div class="meta">${inSession ? `${sets.filter((s) => s.done).length}/${sets.length} подходов` : `${sets.length} подх. · рабочий ${fmtNum(ex.workingWeight)} кг`}</div>
          </div>
          ${inSession ? "" : `<span class="linkish" data-act="rename-exercise" data-id="${ex.id}">имя</span>`}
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
    const wPh = s.weight == null;
    const rPh = s.reps == null;
    return `
      <div class="set ${s.done ? "done" : ""}">
        <div class="set-top">
          <span class="set-n">подход ${i + 1}</span>
          ${prev}
        </div>
        <div class="fields">
          <button class="num ${wPh ? "placeholder" : ""}" data-act="open-pad" data-ex="${ex.id}" data-set="${s.id}" data-field="weight" ${!inSession || s.done ? "disabled" : ""}>
            <small>рабочий вес, кг</small>
            <b>${wPh ? "—" : fmtNum(s.weight)}</b>
          </button>
          <button class="num ${rPh ? "placeholder" : ""}" data-act="open-pad" data-ex="${ex.id}" data-set="${s.id}" data-field="reps" ${!inSession || s.done ? "disabled" : ""}>
            <small>повторы</small>
            <b>${rPh ? "—" : fmtNum(s.reps)}</b>
          </button>
        </div>
        <div class="rest-line">
          <button class="rest-btn" data-act="open-pad" data-ex="${ex.id}" data-set="${s.id}" data-field="rest" ${s.done ? "disabled" : ""}>отдых ${restLabel(s.restSeconds)}</button>
          ${inSession && !s.done ? "" : (s.done ? `<span class="tiny">сделан</span>` : "")}
        </div>
        ${inSession && !s.done ? `<button class="complete" data-act="complete-set" data-ex="${ex.id}" data-set="${s.id}">Завершить подход</button>` : ""}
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
          <div class="choice">
            <button type="button" class="${f.inventory === "paired" ? "on" : ""}" data-act="inv" data-inv="paired"><strong>Парный</strong><small>две гантели сразу</small></button>
            <button type="button" class="${f.inventory === "single" ? "on" : ""}" data-act="inv" data-inv="single"><strong>Одиночный</strong><small>гантель, штанга, блок</small></button>
          </div>
          <label class="field"><span>инвентарь</span><input id="fNote" maxlength="40" value="${esc(f.inventoryNote)}" placeholder="две гантели / штанга / блок"></label>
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
          <h2>${ui.formData.id ? "Название" : "Новое упражнение"}</h2>
          <label class="field"><span>название</span><input id="fEx" maxlength="50" value="${esc(ui.formData.name)}" placeholder="Жим гантелей"></label>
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
              <div class="meta">общий вес ${fmtNum(h.totalVolume)} кг · ${esc(inventoryLabel(h))}</div>
              ${h.exercises.map((ex) => {
                const best = ex.bestSet;
                return `<div class="tiny" style="margin-top:6px">${esc(ex.name)} · ${ex.sets.length} подх. · лучший сет ${best ? `${fmtNum(best.weight)}×${fmtNum(best.reps)}` : "—"}</div>`;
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
    drawChart(document.getElementById("chartVolume"), id ? seriesFor(id, "volume") : [], "#e5a13e");
    drawChart(document.getElementById("chartWork"), id ? seriesFor(id, "work") : [], "#86bfb4");
  }

  function drawChart(canvas, points, color) {
    if (!canvas) return;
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
    ctx.strokeStyle = "#1d2b35";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad.l, pad.t);
    ctx.lineTo(pad.l, pad.t + h);
    ctx.lineTo(pad.l + w, pad.t + h);
    ctx.stroke();
    if (!points.length) {
      ctx.fillStyle = "#89959c";
      ctx.font = "12px Golos Text, sans-serif";
      ctx.fillText("нет данных", pad.l + 8, pad.t + h / 2);
      return;
    }
    const maxV = Math.max(...points.map((p) => p.value), 1);
    const minV = 0;
    const xAt = (i) => pad.l + (points.length === 1 ? w / 2 : (i / (points.length - 1)) * w);
    const yAt = (v) => pad.t + h - ((v - minV) / (maxV - minV)) * h;
    ctx.fillStyle = "#89959c";
    ctx.font = "10px IBM Plex Mono, monospace";
    ctx.fillText(String(maxV % 1 ? maxV.toFixed(1).replace(".", ",") : maxV), 4, pad.t + 8);
    ctx.fillText("0", 4, pad.t + h);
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
    points.forEach((p, i) => {
      const x = xAt(i);
      const y = yAt(p.value);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(x, y, 3.2, 0, Math.PI * 2);
      ctx.fill();
      if (i === 0 || i === points.length - 1 || points.length <= 6) {
        ctx.fillStyle = "#89959c";
        ctx.fillText(formatShort(p.date), Math.max(pad.l, x - 12), cssH - 8);
      }
    });
  }

  function openWorkoutForm(existing) {
    ui.form = "workout";
    ui.formData = existing
      ? { id: existing.id, name: existing.name, inventory: existing.inventory, inventoryNote: existing.inventoryNote || "" }
      : { id: null, name: "", inventory: "paired", inventoryNote: "" };
    render();
  }

  function startSession(workout) {
    const last = lastHistoryFor(workout.id);
    data.session = {
      workoutId: workout.id,
      startedAt: Date.now(),
      exercises: workout.exercises.map((ex) => {
        const prevSets = lastExerciseSets(workout.id, ex.id);
        const planned = (ex.sets && ex.sets.length) ? ex.sets : [{ id: uid(), restSeconds: 90 }];
        return {
          id: ex.id,
          name: ex.name,
          workingWeight: ex.workingWeight ?? null,
          sets: planned.map((ps, i) => {
            const prev = prevSets[i];
            const weight = ex.workingWeight ?? prev?.weight ?? null;
            return {
              id: uid(),
              prevWeight: prev?.weight ?? null,
              prevReps: prev?.reps ?? null,
              weight,
              reps: prev?.reps ?? null,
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
    requestWake();
    render();
  }

  function completeSet(exId, setId) {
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
    startRest(set.restSeconds || 0);
  }

  function startRest(seconds) {
    clearInterval(restTimer);
    if (!seconds) {
      ui.rest = null;
      render();
      return;
    }
    ui.rest = { endsAt: Date.now() + seconds * 1000, total: seconds };
    render();
    restTimer = setInterval(() => tickRest(true), 250);
  }

  function restLeft() {
    if (!ui.rest) return 0;
    return Math.max(0, Math.ceil((ui.rest.endsAt - Date.now()) / 1000));
  }

  function tickRest(fromTimer) {
    const left = restLeft();
    const el = document.getElementById("restClock");
    if (el) el.textContent = restLabel(left);
    if (left <= 0 && ui.rest) {
      clearInterval(restTimer);
      ui.rest = null;
      beep();
      if (navigator.vibrate) navigator.vibrate([180, 80, 180]);
      render();
    } else if (!fromTimer) {
      /* overlay already drawn */
    }
  }

  function beep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 880;
      g.gain.value = 0.04;
      o.connect(g); g.connect(ctx.destination);
      o.start();
      setTimeout(() => { o.stop(); ctx.close(); }, 180);
    } catch {}
  }

  async function requestWake() {
    try {
      if (navigator.wakeLock) wakeLock = await navigator.wakeLock.request("screen");
    } catch {}
  }

  function openPad(exId, setId, field) {
    const inSession = !!data.session;
    const host = inSession ? sessionExercise(exId) : currentWorkout()?.exercises.find((e) => e.id === exId);
    const set = host?.sets.find((s) => s.id === setId);
    if (!set) return;
    let draft = "";
    if (field === "weight") draft = set.weight == null ? "" : String(set.weight).replace(".", ",");
    if (field === "reps") draft = set.reps == null ? "" : String(set.reps);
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
      if (field === "weight") set.weight = numOrNull(draft);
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
    const inventory = w.inventory;
    const mul = multiplier(inventory);
    const exercises = session.exercises.map((ex) => {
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
        volume,
        workingWeight,
        sets,
        bestSet: best,
      };
    }).filter((ex) => ex.sets.length);

    const totalVolume = exercises.reduce((a, ex) => a + ex.volume, 0);
    data.history.push({
      id: uid(),
      workoutId: w.id,
      workoutName: w.name,
      inventory: w.inventory,
      inventoryNote: w.inventoryNote || "",
      date: todayISO(),
      startedAt: session.startedAt,
      finishedAt: Date.now(),
      totalVolume,
      exercises,
    });

    w.exercises = session.exercises.map((ex) => {
      const done = ex.sets.filter((s) => s.done);
      const best = bestSet(done);
      return {
        id: ex.id,
        name: ex.name,
        workingWeight: best ? best.weight : ex.workingWeight,
        sets: ex.sets.map((s) => ({ id: s.id, restSeconds: s.restSeconds || 90 })),
      };
    });

    data.session = null;
    ui.rest = null;
    ui.reorder = false;
    save();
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
        weight: ex.workingWeight ?? last?.weight ?? prev?.weight ?? null,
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
      ex.sets.push({ id: uid(), restSeconds: last?.restSeconds ?? 90 });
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
      const name = document.getElementById("fName");
      const note = document.getElementById("fNote");
      if (name) ui.formData.name = name.value;
      if (note) ui.formData.inventoryNote = note.value;
      render();
      return;
    }
    if (act === "save-workout") {
      const name = (document.getElementById("fName")?.value || "").trim();
      const note = (document.getElementById("fNote")?.value || "").trim();
      if (!name) return;
      if (ui.formData.id) {
        const w = workoutById(ui.formData.id);
        w.name = name;
        w.inventory = ui.formData.inventory;
        w.inventoryNote = note;
      } else {
        const w = { id: uid(), name, inventory: ui.formData.inventory, inventoryNote: note, exercises: [] };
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
      ui.formData = { id: null, name: "" };
      render();
      return;
    }
    if (act === "rename-exercise") {
      e.stopPropagation();
      const w = currentWorkout();
      const ex = w.exercises.find((x) => x.id === actEl.dataset.id);
      ui.form = "exercise";
      ui.formData = { id: ex.id, name: ex.name };
      render();
      return;
    }
    if (act === "save-exercise") {
      const name = (document.getElementById("fEx")?.value || "").trim();
      if (!name) return;
      const inSession = !!(data.session && data.session.workoutId === ui.workoutId);
      if (ui.formData.id) {
        if (inSession) {
          const ex = sessionExercise(ui.formData.id);
          if (ex) ex.name = name;
          persistSession();
        } else {
          const ex = currentWorkout().exercises.find((x) => x.id === ui.formData.id);
          if (ex) ex.name = name;
          save();
        }
      } else {
        const ex = { id: uid(), name, workingWeight: null, sets: [{ id: uid(), restSeconds: 90 }] };
        if (inSession) {
          data.session.exercises.push({
            id: ex.id,
            name: ex.name,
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
      clearInterval(restTimer);
      ui.rest = null;
      render();
      return;
    }
    if (act === "finish-session") {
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
      render();
      return;
    }
    if (act === "confirm-yes") {
      const c = ui.confirm;
      ui.confirm = null;
      if (c.action === "finish-session") return finishSession();
      if (c.action === "cancel-session") {
        data.session = null;
        ui.rest = null;
        ui.reorder = false;
        save();
        ui.view = "home";
        render();
        return;
      }
      if (c.action === "delete-workout") {
        data.workouts = data.workouts.filter((w) => w.id !== ui.workoutId);
        if (data.session?.workoutId === ui.workoutId) data.session = null;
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
      drawCharts();
    }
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
    } catch {}
    location.replace("./index.html?update=" + Date.now());
  }

  document.addEventListener("click", onClick);
  document.addEventListener("change", onChange);
  document.addEventListener("pointerdown", onPointerDown);
  document.addEventListener("pointermove", onPointerMove);
  document.addEventListener("pointerup", onPointerUp);
  document.addEventListener("pointercancel", onPointerUp);
  window.addEventListener("resize", () => { if (ui.view === "home") drawCharts(); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && data.session) requestWake();
    if (ui.rest) tickRest(true);
  });

  if (data.session) {
    ui.workoutId = data.session.workoutId;
  }

  render();

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }
})();
