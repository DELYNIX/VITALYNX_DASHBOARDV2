import CONFIG from "./config.js";

let supabase = null;

// ---------- Helpers ----------

const $ = (id) => document.getElementById(id);

function fmtTime(iso) {
  if (!iso) return "--";
  const d = new Date(iso);
  return d.toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: "Asia/Jakarta",
  });
}

function fmtDuration(ms) {
  const totalSec = Math.floor(ms / 1000);
  const h = String(Math.floor(totalSec / 3600)).padStart(2, "0");
  const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0");
  const s = String(totalSec % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

function setConn(state) {
  const dot = $("connDot");
  const label = $("connLabel");
  dot.className = "dot " + (state === "live" ? "dot--live" : "dot--offline");
  label.textContent =
    state === "live" ? "LIVE" : state === "connecting" ? "CONNECTING" : "OFFLINE";
}

// ---------- Frame chrome: clock, uptime, serial ----------

const bootTime = Date.now();

function tickChrome() {
  $("clock").textContent = fmtTime(new Date().toISOString());
  $("uptime").textContent = fmtDuration(Date.now() - bootTime);
}
setInterval(tickChrome, 1000);
tickChrome();

(function setSerial() {
  try {
    const host = new URL(CONFIG.SUPABASE_URL).hostname.split(".")[0];
    const code = host.slice(0, 4).toUpperCase();
    $("frameSerial").textContent = `SN VLX-${code}-${new Date().getFullYear()}`;
  } catch {
    $("frameSerial").textContent = "SN VLX-0000";
  }
})();

// ---------- Boot sequence ----------

setTimeout(() => {
  $("bootOverlay").classList.add("boot-done");
}, 1300);

// ---------- Signal / alarm state ----------

let currentHr = 0;
let signalOk = false; // hr_valid && contact

function updateAlarmState() {
  const screen = $("screen");
  if (signalOk) {
    screen.classList.remove("alarm-active");
  } else {
    screen.classList.add("alarm-active");
  }
}

// ---------- Pulse animation synced to real HR (small dot on HR card) ----------

function syncPulseAnimation() {
  const dot = $("pulseDot");
  if (!signalOk || currentHr <= 0) {
    dot.style.animationPlayState = "paused";
    return;
  }
  dot.style.animationDuration = `${60 / currentHr}s`;
  dot.style.animationPlayState = "running";
}

// ---------- Vitals cards ----------

function renderHr(row) {
  $("hrValue").textContent = row.hr ?? "--";
  const validEl = $("hrValidity");
  const valueEl = $("hrValue").parentElement;
  if (row.hr_valid) {
    validEl.textContent = `sinyal valid · ${fmtTime(row.created_at)}`;
    validEl.className = "vital-sub state--ok";
    valueEl.classList.remove("state--warn");
  } else {
    validEl.textContent = `sinyal tidak valid · ${fmtTime(row.created_at)}`;
    validEl.className = "vital-sub state--warn";
    valueEl.classList.add("state--warn");
  }
  currentHr = row.hr_valid ? row.hr : 0;
}

function renderTemp(row) {
  $("tempValue").textContent = row.temp != null ? row.temp.toFixed(1) : "--";
  $("tempTime").textContent = fmtTime(row.created_at);
}

function renderContact(row) {
  const el = $("contactValue");
  const timeEl = $("contactTime");
  if (row.contact) {
    el.textContent = "TERDETEKSI";
    el.className = "vital-value vital-value--state state--ok";
  } else {
    el.textContent = "TIDAK ADA";
    el.className = "vital-value vital-value--state state--warn";
  }
  timeEl.textContent = fmtTime(row.created_at);
}

function handleTelemetryRow(row) {
  renderHr(row);
  renderTemp(row);
  renderContact(row);
  signalOk = !!row.hr_valid && !!row.contact;
  updateAlarmState();
  syncPulseAnimation();
  scheduleHeartbeatSound();
  $("waveBpm").textContent = signalOk && currentHr > 0 ? `${currentHr} bpm` : "-- bpm";
  $("waveState").textContent = signalOk ? "sinyal stabil" : "menunggu sinyal / kontak kulit";
}

// ---------- Device status ----------

function setLed(id, ok) {
  const el = $(id);
  el.className = "led " + (ok ? "led--ok" : "led--bad");
}

function renderDeviceStatus(row) {
  setLed("ledOled", !!row.oled_ok);
  setLed("ledMax", !!row.max30105_ok);
  setLed("ledMlx", !!row.mlx90614_ok);
  setLed("ledOnline", !!row.online);
  $("statusTime").textContent = "laporan terakhir · " + fmtTime(row.created_at);
}

// ---------- Check log ----------

function logEntryHtml(type, timeIso, detail, ok) {
  return `
    <div class="log-entry ${ok ? "log-entry--ok" : "log-entry--bad"}">
      <span class="log-type">${fmtTime(timeIso)}</span>
      <span class="log-detail">${type} — ${detail}</span>
      <span class="log-badge ${ok ? "log-badge--ok" : "log-badge--bad"}">${ok ? "VALID" : "INVALID"}</span>
    </div>`;
}

function checkHrDetail(row) {
  const result = row.result != null ? `${row.result} bpm` : "no result";
  return row.valid ? result : `${result}${row.reason ? " · " + row.reason : ""}`;
}

function checkSpo2Detail(row) {
  const spo2 = row.spo2 != null ? `${row.spo2}%` : "no result";
  const ref = row.hr_ref != null ? ` (HR ref ${row.hr_ref})` : "";
  return spo2 + ref;
}

function checkTempDetail(row) {
  return row.result != null ? `${row.result} °C` : "no result";
}

let logBuffer = [];

function pushLog(type, row, detailFn) {
  logBuffer.push({
    type,
    time: row.created_at,
    detail: detailFn(row),
    ok: !!row.valid,
  });
  logBuffer.sort((a, b) => new Date(b.time) - new Date(a.time));
  logBuffer = logBuffer.slice(0, 30);
  renderLog();
}

function renderLog() {
  const el = $("logList");
  if (logBuffer.length === 0) {
    el.innerHTML = `<div class="log-empty">Belum ada hasil pengecekan.</div>`;
    return;
  }
  el.innerHTML = logBuffer
    .map((e) => logEntryHtml(e.type, e.time, e.detail, e.ok))
    .join("");
}

// ---------- Historical trend canvas ----------

const traceCanvas = $("traceCanvas");
const traceCtx = traceCanvas.getContext("2d");
let telemetryHistory = []; // [{hr, temp, created_at}]

function resizeTraceCanvas() {
  const rect = traceCanvas.getBoundingClientRect();
  traceCanvas.width = rect.width * devicePixelRatio;
  traceCanvas.height = rect.height * devicePixelRatio;
  drawTrace();
}
window.addEventListener("resize", resizeTraceCanvas);

function drawLane(ctx, canvas, points, key, color, laneTop, laneHeight, min, max, unit, decimals) {
  if (points.length < 2) return;
  const w = canvas.width;
  const span = max - min || 1;
  const toY = (val) => laneTop + laneHeight - ((val - min) / span) * laneHeight;
  const fontPx = Math.round(10 * devicePixelRatio);

  // gridlines with value labels (min / mid / max)
  ctx.font = `600 ${fontPx}px 'JetBrains Mono', monospace`;
  [min, (min + max) / 2, max].forEach((v) => {
    const y = toY(v);
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.12;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = color;
    ctx.fillText(v.toFixed(decimals), 6 * devicePixelRatio, Math.max(y - 3 * devicePixelRatio, laneTop + fontPx));
  });
  ctx.globalAlpha = 1;

  // area fill under the line for depth
  ctx.beginPath();
  points.forEach((p, i) => {
    const x = (i / (points.length - 1)) * w;
    const val = p[key];
    const y = val == null ? laneTop + laneHeight / 2 : toY(val);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.lineTo(w, laneTop + laneHeight);
  ctx.lineTo(0, laneTop + laneHeight);
  ctx.closePath();
  const grad = ctx.createLinearGradient(0, laneTop, 0, laneTop + laneHeight);
  grad.addColorStop(0, color + "40");
  grad.addColorStop(1, color + "00");
  ctx.fillStyle = grad;
  ctx.fill();

  // the line itself
  ctx.beginPath();
  points.forEach((p, i) => {
    const x = (i / (points.length - 1)) * w;
    const val = p[key];
    const y = val == null ? laneTop + laneHeight / 2 : toY(val);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = color;
  ctx.lineWidth = 2 * devicePixelRatio;
  ctx.lineJoin = "round";
  ctx.stroke();

  // current-value badge at the last point
  const last = points[points.length - 1];
  const lastVal = last[key];
  if (lastVal != null) {
    const x = w - 4 * devicePixelRatio;
    const y = toY(lastVal);
    ctx.beginPath();
    ctx.arc(x, y, 3 * devicePixelRatio, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.font = `700 ${Math.round(11 * devicePixelRatio)}px 'JetBrains Mono', monospace`;
    ctx.textAlign = "right";
    ctx.fillText(`${lastVal.toFixed(decimals)}${unit}`, x - 8 * devicePixelRatio, Math.max(y - 6 * devicePixelRatio, laneTop + fontPx));
    ctx.textAlign = "left";
  }
}

function statOf(arr) {
  if (!arr.length) return null;
  return {
    min: Math.min(...arr),
    max: Math.max(...arr),
    avg: arr.reduce((a, b) => a + b, 0) / arr.length,
  };
}

function updateTraceStats() {
  const hrVals = telemetryHistory.map((p) => p.hr).filter((v) => v != null);
  const tempVals = telemetryHistory.map((p) => p.temp).filter((v) => v != null);
  const hrS = statOf(hrVals);
  const tempS = statOf(tempVals);

  $("hrMin").textContent = hrS ? `${Math.round(hrS.min)} bpm` : "--";
  $("hrAvg").textContent = hrS ? `${Math.round(hrS.avg)} bpm` : "--";
  $("hrMax").textContent = hrS ? `${Math.round(hrS.max)} bpm` : "--";
  $("tempMin").textContent = tempS ? `${tempS.min.toFixed(1)}°C` : "--";
  $("tempAvg").textContent = tempS ? `${tempS.avg.toFixed(1)}°C` : "--";
  $("tempMax").textContent = tempS ? `${tempS.max.toFixed(1)}°C` : "--";

  $("traceMeta").textContent = telemetryHistory.length
    ? `${telemetryHistory.length} titik · ${fmtTime(telemetryHistory[0].created_at)} → ${fmtTime(telemetryHistory[telemetryHistory.length - 1].created_at)}`
    : "menunggu data...";
}

function drawTrace() {
  const w = traceCanvas.width;
  const h = traceCanvas.height;
  traceCtx.clearRect(0, 0, w, h);

  const laneHeight = h * 0.48;
  const gap = h * 0.04;
  traceCtx.strokeStyle = "#16292a";
  traceCtx.lineWidth = 1;
  traceCtx.beginPath();
  traceCtx.moveTo(0, laneHeight + gap / 2);
  traceCtx.lineTo(w, laneHeight + gap / 2);
  traceCtx.stroke();

  if (telemetryHistory.length === 0) {
    updateTraceStats();
    return;
  }

  const hrVals = telemetryHistory.map((p) => p.hr).filter((v) => v != null);
  const tempVals = telemetryHistory.map((p) => p.temp).filter((v) => v != null);

  const hrMin = hrVals.length ? Math.min(...hrVals) - 5 : 40;
  const hrMax = hrVals.length ? Math.max(...hrVals) + 5 : 140;
  const tempMin = tempVals.length ? Math.min(...tempVals) - 0.5 : 34;
  const tempMax = tempVals.length ? Math.max(...tempVals) + 0.5 : 39;

  const hrColor = getComputedStyle(document.documentElement).getPropertyValue("--hr").trim();
  const tempColor = getComputedStyle(document.documentElement).getPropertyValue("--temp").trim();

  drawLane(traceCtx, traceCanvas, telemetryHistory, "hr", hrColor, 0, laneHeight, hrMin, hrMax, " bpm", 0);
  drawLane(traceCtx, traceCanvas, telemetryHistory, "temp", tempColor, laneHeight + gap, h - laneHeight - gap, tempMin, tempMax, "°C", 1);
  updateTraceStats();
}

function pushTelemetryPoint(row) {
  telemetryHistory.push({ hr: row.hr, temp: row.temp, created_at: row.created_at });
  if (telemetryHistory.length > CONFIG.TELEMETRY_HISTORY_LIMIT) {
    telemetryHistory.shift();
  }
  drawTrace();
}

// ---------- Live pulse waveform (signature element) ----------
// Simulated PPG-style pulse shape (systolic peak + dicrotic notch), driven
// purely by the real, currently measured BPM. Not raw sensor waveform data —
// the device only reports a computed bpm value, not individual pulse samples.

const waveCanvas = $("waveCanvas");
const waveCtx = waveCanvas.getContext("2d");
let waveAmplitude = 0; // smoothed 0..1, lerps toward signalOk

function resizeWaveCanvas() {
  const rect = waveCanvas.getBoundingClientRect();
  waveCanvas.width = rect.width * devicePixelRatio;
  waveCanvas.height = rect.height * devicePixelRatio;
}
window.addEventListener("resize", resizeWaveCanvas);

function pulseShape(u) {
  // u in [0, 1) — one full cardiac cycle
  const main = Math.exp(-Math.pow((u - 0.12) / 0.055, 2));
  const notch = Math.exp(-Math.pow((u - 0.42) / 0.09, 2)) * 0.32;
  return main + notch;
}

function drawWaveFrame() {
  const w = waveCanvas.width;
  const h = waveCanvas.height;
  waveCtx.clearRect(0, 0, w, h);

  // grid
  waveCtx.strokeStyle = "#16292a";
  waveCtx.lineWidth = 1;
  waveCtx.beginPath();
  waveCtx.moveTo(0, h * 0.72);
  waveCtx.lineTo(w, h * 0.72);
  waveCtx.stroke();

  const target = signalOk ? 1 : 0;
  waveAmplitude += (target - waveAmplitude) * 0.04;

  const cycleDuration = currentHr > 0 ? 60 / currentHr : 1.2;
  const windowSeconds = 4;
  const nowSec = performance.now() / 1000;
  const baseline = h * 0.72;
  const scale = h * 0.55;

  waveCtx.beginPath();
  const steps = Math.max(80, Math.floor(w / (2 * devicePixelRatio)));
  for (let i = 0; i <= steps; i++) {
    const x = (i / steps) * w;
    const t = nowSec - ((steps - i) / steps) * windowSeconds;
    const phase = ((t % cycleDuration) + cycleDuration) % cycleDuration / cycleDuration;
    const val = pulseShape(phase) * waveAmplitude;
    const y = baseline - val * scale;
    if (i === 0) waveCtx.moveTo(x, y);
    else waveCtx.lineTo(x, y);
  }
  const hrColor = getComputedStyle(document.documentElement).getPropertyValue("--hr").trim();
  waveCtx.strokeStyle = hrColor;
  waveCtx.lineWidth = 2.2 * devicePixelRatio;
  waveCtx.lineJoin = "round";
  waveCtx.shadowColor = hrColor;
  waveCtx.shadowBlur = 6;
  waveCtx.stroke();
  waveCtx.shadowBlur = 0;

  requestAnimationFrame(drawWaveFrame);
}

// ---------- Heartbeat / alarm audio ----------

let audioCtx = null;
let soundEnabled = false;
let beepTimer = null;

function beep(freq, duration, gainVal, type) {
  if (!audioCtx) return;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.value = gainVal;
  osc.connect(gain).connect(audioCtx.destination);
  osc.start();
  gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + duration);
  osc.stop(audioCtx.currentTime + duration + 0.03);
}

function scheduleHeartbeatSound() {
  clearTimeout(beepTimer);
  if (!soundEnabled) return;

  if (signalOk && currentHr > 0) {
    beep(660, 0.06, 0.045, "sine");
    beepTimer = setTimeout(scheduleHeartbeatSound, (60 / currentHr) * 1000);
  } else {
    beep(920, 0.09, 0.05, "square");
    beepTimer = setTimeout(() => {
      beep(920, 0.09, 0.05, "square");
      beepTimer = setTimeout(scheduleHeartbeatSound, 900);
    }, 170);
  }
}

$("soundToggle").addEventListener("click", async () => {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (audioCtx.state === "suspended") await audioCtx.resume();

  soundEnabled = !soundEnabled;
  const btn = $("soundToggle");
  btn.setAttribute("aria-pressed", String(soundEnabled));
  $("soundIcon").textContent = soundEnabled ? "🔊" : "🔇";
  $("soundLabel").textContent = soundEnabled ? "SOUND ON" : "SOUND OFF";

  if (soundEnabled) scheduleHeartbeatSound();
  else clearTimeout(beepTimer);
});

// ---------- Rekap Data (daily / monthly / yearly views) ----------

const RECAP_VIEWS = { daily: "telemetry_daily", monthly: "telemetry_monthly", yearly: "telemetry_yearly" };
const RECAP_LIMITS = { daily: 14, monthly: 12, yearly: 5 };

const recapCanvas = $("recapCanvas");
const recapCtx = recapCanvas.getContext("2d");
let lastRecapRows = [];

function resizeRecapCanvas() {
  const rect = recapCanvas.getBoundingClientRect();
  recapCanvas.width = rect.width * devicePixelRatio;
  recapCanvas.height = rect.height * devicePixelRatio;
  drawRecapChart(lastRecapRows);
}
window.addEventListener("resize", resizeRecapCanvas);

function fmtPeriodLabel(periodStr, period) {
  const d = new Date(periodStr);
  if (period === "daily") return d.toLocaleDateString("id-ID", { day: "2-digit", month: "short", timeZone: "Asia/Jakarta" });
  if (period === "monthly") return d.toLocaleDateString("id-ID", { month: "short", year: "numeric", timeZone: "Asia/Jakarta" });
  return d.toLocaleDateString("id-ID", { year: "numeric", timeZone: "Asia/Jakarta" });
}

function renderRecapTable(rowsNewestFirst, period) {
  const tbody = $("recapTableBody");
  if (!rowsNewestFirst.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="log-empty">Belum ada data buat periode ini.</td></tr>';
    return;
  }
  tbody.innerHTML = rowsNewestFirst
    .map(
      (r) => `
    <tr>
      <td>${fmtPeriodLabel(r.period, period)}</td>
      <td>${r.avg_hr != null ? r.avg_hr + " bpm" : "--"}</td>
      <td>${r.avg_temp != null ? r.avg_temp + "°C" : "--"}</td>
      <td>${r.sample_count ?? "--"}</td>
      <td>${r.pct_contact_good != null ? r.pct_contact_good + "%" : "--"}</td>
    </tr>`
    )
    .join("");
}

function renderRecapSummary(rows) {
  if (!rows || !rows.length) {
    $("recapAvgHr").textContent = "--";
    $("recapAvgTemp").textContent = "--";
    $("recapSamples").textContent = "--";
    $("recapContact").textContent = "--";
    return;
  }
  const hrVals = rows.map((r) => r.avg_hr).filter((v) => v != null);
  const tempVals = rows.map((r) => r.avg_temp).filter((v) => v != null);
  const contactVals = rows.map((r) => r.pct_contact_good).filter((v) => v != null);
  const totalSamples = rows.reduce((sum, r) => sum + (r.sample_count || 0), 0);

  $("recapAvgHr").textContent = hrVals.length ? `${(hrVals.reduce((a, b) => a + b, 0) / hrVals.length).toFixed(0)} bpm` : "--";
  $("recapAvgTemp").textContent = tempVals.length ? `${(tempVals.reduce((a, b) => a + b, 0) / tempVals.length).toFixed(1)}°C` : "--";
  $("recapSamples").textContent = totalSamples.toLocaleString("id-ID");
  $("recapContact").textContent = contactVals.length ? `${(contactVals.reduce((a, b) => a + b, 0) / contactVals.length).toFixed(0)}%` : "--";
}

function drawRecapChart(rowsOldestFirst) {
  lastRecapRows = rowsOldestFirst;
  const w = recapCanvas.width;
  const h = recapCanvas.height;
  recapCtx.clearRect(0, 0, w, h);
  if (!rowsOldestFirst || rowsOldestFirst.length < 2) return;

  const hrVals = rowsOldestFirst.map((r) => r.avg_hr).filter((v) => v != null);
  const min = hrVals.length ? Math.min(...hrVals) - 3 : 40;
  const max = hrVals.length ? Math.max(...hrVals) + 3 : 140;
  const hrColor = getComputedStyle(document.documentElement).getPropertyValue("--hr").trim();

  drawLane(recapCtx, recapCanvas, rowsOldestFirst.map((r) => ({ hr: r.avg_hr })), "hr", hrColor, 0, h, min, max, " bpm", 0);
}

async function loadRecap(period) {
  document.querySelectorAll("#recapTabs .recap-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.period === period);
  });

  const tbody = $("recapTableBody");
  tbody.innerHTML = '<tr><td colspan="5" class="log-empty">Memuat...</td></tr>';

  const { data, error } = await supabase
    .from(RECAP_VIEWS[period])
    .select("*")
    .order("period", { ascending: false })
    .limit(RECAP_LIMITS[period]);

  if (error) {
    console.error(`Gagal ambil ${RECAP_VIEWS[period]}:`, error.message);
    tbody.innerHTML = `<tr><td colspan="5" class="log-empty">Gagal memuat rekap — pastiin view &amp; GRANT SELECT sudah dijalankan di Supabase (lihat supabase-recap-views.sql).</td></tr>`;
    renderRecapSummary(null);
    drawRecapChart([]);
    return;
  }

  const rowsNewestFirst = data || [];
  const rowsOldestFirst = rowsNewestFirst.slice().reverse();
  renderRecapTable(rowsNewestFirst, period);
  renderRecapSummary(rowsNewestFirst);
  drawRecapChart(rowsOldestFirst);
}

document.querySelectorAll("#recapTabs .recap-tab").forEach((btn) => {
  btn.addEventListener("click", () => loadRecap(btn.dataset.period));
});

// ---------- Rekap Jumlah Check (separate from telemetry recap) ----------

const CHECK_TYPES = ["hr", "spo2", "temp"];
const CHECK_VIEWS = { daily: "checks_daily", monthly: "checks_monthly", yearly: "checks_yearly" };
const CHECK_LIMITS = { daily: 14, monthly: 12, yearly: 5 };

function fmtCheckPeriodLabel(periodStr, period) {
  const d = new Date(periodStr);
  if (period === "daily") return d.toLocaleDateString("id-ID", { day: "2-digit", month: "short", timeZone: "Asia/Jakarta" });
  if (period === "monthly") return d.toLocaleDateString("id-ID", { month: "short", year: "numeric", timeZone: "Asia/Jakarta" });
  return d.toLocaleDateString("id-ID", { year: "numeric", timeZone: "Asia/Jakarta" });
}

function renderCheckRecapSummary(rows) {
  if (!rows || !rows.length) {
    $("chkTotalAll").textContent = "--";
    $("chkHrValid").textContent = "--";
    $("chkSpo2Valid").textContent = "--";
    $("chkTempValid").textContent = "--";
    return;
  }
  const totals = { hr: { total: 0, valid: 0 }, spo2: { total: 0, valid: 0 }, temp: { total: 0, valid: 0 } };
  rows.forEach((r) => {
    if (!totals[r.check_type]) return;
    totals[r.check_type].total += r.total_checks || 0;
    totals[r.check_type].valid += r.valid_checks || 0;
  });
  const grandTotal = CHECK_TYPES.reduce((sum, t) => sum + totals[t].total, 0);
  const pct = (t) => (totals[t].total ? Math.round((100 * totals[t].valid) / totals[t].total) : null);

  $("chkTotalAll").textContent = grandTotal.toLocaleString("id-ID");
  $("chkHrValid").textContent = pct("hr") != null ? `${pct("hr")}%` : "--";
  $("chkSpo2Valid").textContent = pct("spo2") != null ? `${pct("spo2")}%` : "--";
  $("chkTempValid").textContent = pct("temp") != null ? `${pct("temp")}%` : "--";
}

function renderCheckRecapTable(rows, period) {
  const tbody = $("checkRecapTableBody");
  if (!rows || !rows.length) {
    tbody.innerHTML = '<tr><td colspan="4" class="log-empty">Belum ada data check buat periode ini.</td></tr>';
    return;
  }

  // pivot: group rows by period -> { hr: row, spo2: row, temp: row }
  const byPeriod = new Map();
  rows.forEach((r) => {
    if (!byPeriod.has(r.period)) byPeriod.set(r.period, {});
    byPeriod.get(r.period)[r.check_type] = r;
  });

  const periods = Array.from(byPeriod.keys()).sort((a, b) => new Date(b) - new Date(a));
  const cell = (entry) => (entry ? `${entry.total_checks} / ${entry.valid_checks} (${entry.pct_valid ?? 0}%)` : "0 / 0");

  tbody.innerHTML = periods
    .map((p) => {
      const types = byPeriod.get(p);
      return `<tr>
        <td>${fmtCheckPeriodLabel(p, period)}</td>
        <td>${cell(types.hr)}</td>
        <td>${cell(types.spo2)}</td>
        <td>${cell(types.temp)}</td>
      </tr>`;
    })
    .join("");
}

async function loadCheckRecap(period) {
  document.querySelectorAll("#checkRecapTabs .recap-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.period === period);
  });

  const tbody = $("checkRecapTableBody");
  tbody.innerHTML = '<tr><td colspan="4" class="log-empty">Memuat...</td></tr>';

  const { data, error } = await supabase
    .from(CHECK_VIEWS[period])
    .select("*")
    .order("period", { ascending: false })
    .limit(CHECK_LIMITS[period] * CHECK_TYPES.length);

  if (error) {
    console.error(`Gagal ambil ${CHECK_VIEWS[period]}:`, error.message);
    tbody.innerHTML = `<tr><td colspan="4" class="log-empty">Gagal memuat — pastiin supabase-check-recap-views.sql udah dijalanin di Supabase.</td></tr>`;
    renderCheckRecapSummary(null);
    return;
  }

  renderCheckRecapTable(data, period);
  renderCheckRecapSummary(data);
}

document.querySelectorAll("#checkRecapTabs .recap-tab").forEach((btn) => {
  btn.addEventListener("click", () => loadCheckRecap(btn.dataset.period));
});

// ---------- Initial data load ----------

async function loadInitial() {
  const [telemetry, deviceStatus, checkHr, checkSpo2, checkTemp] = await Promise.all([
    supabase
      .from("telemetry")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(CONFIG.TELEMETRY_HISTORY_LIMIT),
    supabase.from("device_status").select("*").order("created_at", { ascending: false }).limit(1),
    supabase.from("check_hr").select("*").order("created_at", { ascending: false }).limit(CONFIG.CHECK_LOG_LIMIT),
    supabase.from("check_spo2").select("*").order("created_at", { ascending: false }).limit(CONFIG.CHECK_LOG_LIMIT),
    supabase.from("check_temp").select("*").order("created_at", { ascending: false }).limit(CONFIG.CHECK_LOG_LIMIT),
  ]);

  if (telemetry.error) {
    console.error("Gagal ambil telemetry:", telemetry.error.message);
  } else if (telemetry.data.length) {
    telemetryHistory = telemetry.data.slice().reverse();
    const latest = telemetryHistory[telemetryHistory.length - 1];
    handleTelemetryRow(latest);
    resizeTraceCanvas();
  } else {
    resizeTraceCanvas();
  }

  if (!deviceStatus.error && deviceStatus.data.length) {
    renderDeviceStatus(deviceStatus.data[0]);
  }

  if (!checkHr.error) checkHr.data.forEach((r) => pushLog("CHECK HR", r, checkHrDetail));
  if (!checkSpo2.error) checkSpo2.data.forEach((r) => pushLog("CHECK SPO2", r, checkSpo2Detail));
  if (!checkTemp.error) checkTemp.data.forEach((r) => pushLog("CHECK TEMP", r, checkTempDetail));
}

// ---------- Realtime subscriptions ----------

function subscribeRealtime() {
  setConn("connecting");

  supabase
    .channel("vitalynx-dashboard")
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "telemetry" }, (payload) => {
      const row = payload.new;
      handleTelemetryRow(row);
      pushTelemetryPoint(row);
    })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "device_status" }, (payload) => {
      renderDeviceStatus(payload.new);
    })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "check_hr" }, (payload) => {
      pushLog("CHECK HR", payload.new, checkHrDetail);
    })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "check_spo2" }, (payload) => {
      pushLog("CHECK SPO2", payload.new, checkSpo2Detail);
    })
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "check_temp" }, (payload) => {
      pushLog("CHECK TEMP", payload.new, checkTempDetail);
    })
    .subscribe((status) => {
      if (status === "SUBSCRIBED") setConn("live");
      else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") setConn("offline");
    });
}

// ---------- Boot ----------

(async function init() {
  resizeWaveCanvas();
  requestAnimationFrame(drawWaveFrame);
  updateAlarmState();
  resizeRecapCanvas();

  if (CONFIG.SUPABASE_ANON_KEY.includes("TEMPEL_ANON_PUBLIC_KEY")) {
    setConn("offline");
    $("logList").innerHTML =
      '<div class="log-empty">Isi dulu SUPABASE_ANON_KEY di config.js sebelum dashboard bisa konek.</div>';
    return;
  }

  try {
    const { createClient } = await import("https://esm.sh/@supabase/supabase-js@2");
    supabase = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
  } catch (err) {
    console.error("Gagal load Supabase client:", err);
    setConn("offline");
    $("logList").innerHTML =
      '<div class="log-empty">Gagal memuat library Supabase — cek koneksi internet, lalu refresh. (Detail error ada di Console browser)</div>';
    return;
  }

  await loadInitial();
  subscribeRealtime();
  loadRecap("daily");
  loadCheckRecap("daily");
})();
