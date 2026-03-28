// ============================================================
//  ESC Control Panel — app.js
//  Firebase Realtime Database + Chart + Health Monitor
// ============================================================

import { initializeApp }         from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getDatabase, ref, onValue, set }
                                  from "https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js";

// ============================================================
//  🔥 YOUR FIREBASE CONFIG — already set, no changes needed!
// ============================================================
const firebaseConfig = {
  apiKey:            "AIzaSyCFhtrxF1Iu2OZWh8bs4V-aBFrsVa3NHXc",
  authDomain:        "bldc-esc-dashboard.firebaseapp.com",
  databaseURL:       "https://bldc-esc-dashboard-default-rtdb.firebaseio.com",
  projectId:         "bldc-esc-dashboard",
  storageBucket:     "bldc-esc-dashboard.firebasestorage.app",
  messagingSenderId: "393232081993",
  appId:             "1:393232081993:web:5624b86d8f6f47cbac8b98"
};

const firebaseApp = initializeApp(firebaseConfig);
const db          = getDatabase(firebaseApp);

// ── State ──
let isConnected  = false;
let motorRunning = false;
let peakCurrent  = 0;
let rpmHistory   = [];
const MAX_HISTORY = 60;
const MAX_RPM     = 10000;
const MAX_CURRENT = 20;
const MAX_VOLT    = 15;
const MAX_TEMP    = 120;

// ── Auto-connect on page load ──
window.addEventListener('load', () => {
  initChart();
  startListening();
  setConnected(true);
});

// ── Listen to Firebase telemetry ──
function startListening() {
  if (!db) return;

  onValue(ref(db, 'esc/telemetry'), (snap) => {
    const d = snap.val();
    if (!d) return;

    const rpm     = d.rpm      || 0;
    const voltage = d.voltage  || 0;
    const current = d.current  || 0;
    const escTemp = d.escTemp  !== undefined ? d.escTemp  : null;
    const motTemp = d.motorTemp !== undefined ? d.motorTemp : null;
    const status  = d.status   || 'IDLE';

    updateRPM(rpm);
    updateVoltage(voltage);
    updateCurrent(current);
    updateTemperatures(escTemp, motTemp);
    updateStatus(status);
    updateHealthPanel(voltage, current, escTemp);
    pushChart(rpm);

    document.getElementById('lastSync').textContent =
      'Synced ' + new Date().toLocaleTimeString();
  });

  // Listen to control (sync slider when another device changes it)
  onValue(ref(db, 'esc/control'), (snap) => {
    const c = snap.val();
    if (!c) return;
    const t = c.throttle || 0;
    document.getElementById('throttleSlider').value = t;
    updateSliderDisplay(t);
    motorRunning = c.running || false;
  });
}

// ── RPM ──
function updateRPM(rpm) {
  document.getElementById('rpmVal').textContent = rpm.toLocaleString();
  const pct = Math.min((rpm / MAX_RPM) * 100, 100);
  document.getElementById('rpmBar').style.width = pct + '%';
  const badge = document.getElementById('rpmBadge');
  if (rpm > 8000)      { badge.textContent = 'HIGH';  badge.className = 'stat-badge danger'; }
  else if (rpm > 4000) { badge.textContent = 'MID';   badge.className = 'stat-badge warn'; }
  else if (rpm > 0)    { badge.textContent = 'LOW';   badge.className = 'stat-badge'; }
  else                 { badge.textContent = 'IDLE';  badge.className = 'stat-badge'; }
}

// ── Voltage ──
function updateVoltage(v) {
  document.getElementById('voltVal').textContent = v.toFixed(1);
  document.getElementById('voltBar').style.width = Math.min((v / MAX_VOLT) * 100, 100) + '%';
  const card  = document.getElementById('voltCard');
  const badge = document.getElementById('voltBadge');
  if (v < 9) {
    card.classList.add('danger'); card.classList.remove('warn');
    badge.textContent = 'LOW'; badge.className = 'stat-badge danger';
  } else if (v < 10.5) {
    card.classList.add('warn'); card.classList.remove('danger');
    badge.textContent = 'WARN'; badge.className = 'stat-badge warn';
  } else {
    card.className = 'stat-card';
    badge.textContent = 'OK'; badge.className = 'stat-badge';
  }
}

// ── Current ──
function updateCurrent(a) {
  document.getElementById('currVal').textContent = a.toFixed(2);
  document.getElementById('currBar').style.width = Math.min((a / MAX_CURRENT) * 100, 100) + '%';
  const card  = document.getElementById('currCard');
  const badge = document.getElementById('currBadge');

  if (a > peakCurrent) {
    peakCurrent = a;
    document.getElementById('peakVal').textContent = a.toFixed(2);
    document.getElementById('peakBar').style.width = Math.min((a / MAX_CURRENT) * 100, 100) + '%';
  }

  if (a > 18) {
    card.classList.add('danger'); card.classList.remove('warn');
    badge.textContent = 'HIGH'; badge.className = 'stat-badge danger';
    showWarn('⚠️ Current is critically high: ' + a.toFixed(2) + 'A — check motor and connections!');
  } else if (a > 13) {
    card.classList.add('warn'); card.classList.remove('danger');
    badge.textContent = 'WARN'; badge.className = 'stat-badge warn';
    clearWarn();
  } else {
    card.className = 'stat-card';
    badge.textContent = 'OK'; badge.className = 'stat-badge';
    clearWarn();
  }
}

// ── Temperatures ──
function updateTemperatures(escTemp, motorTemp) {
  updateTempWidget('escTemp',   'escTempArc',  escTemp,  75, 100);
  updateTempWidget('motorTemp', 'motorTempArc', motorTemp, 80, 100);
}

function updateTempWidget(valId, arcId, temp, warnAt, hotAt) {
  const valEl    = document.getElementById(valId + 'Val');
  const healthEl = document.getElementById(valId + 'Health');
  const gaugeEl  = document.getElementById(valId + 'GaugeTxt');
  const arcEl    = document.getElementById(arcId);
  const cardEl   = document.getElementById(valId + 'Card');

  if (temp === null || temp === undefined) {
    valEl.textContent    = '--';
    gaugeEl.textContent  = '--';
    healthEl.textContent = 'No sensor';
    return;
  }

  valEl.textContent   = Math.round(temp);
  gaugeEl.textContent = Math.round(temp);

  // Arc fill: 0°C = 0%, hotAt = 100%
  const pct = Math.min(temp / hotAt, 1);
  const circ = 2 * Math.PI * 32; // r=32 → circumference ≈ 201
  arcEl.style.strokeDasharray = (pct * circ).toFixed(1) + ' ' + circ.toFixed(1);

  if (temp >= hotAt) {
    arcEl.style.stroke = '#c0392b';
    cardEl.className   = 'temp-card hot';
    healthEl.textContent = 'CRITICAL';
    healthEl.className   = 'temp-health hot';
  } else if (temp >= warnAt) {
    arcEl.style.stroke = '#c47d0e';
    cardEl.className   = 'temp-card warm';
    healthEl.textContent = 'WARM';
    healthEl.className   = 'temp-health warm';
  } else {
    cardEl.className   = 'temp-card';
    healthEl.textContent = 'NORMAL';
    healthEl.className   = 'temp-health';
  }
}

// ── Health Panel ──
function updateHealthPanel(voltage, current, escTemp) {
  setHealth('hVolt',
    voltage >= 10.5 ? 'ok' : voltage >= 9 ? 'warn' : 'bad',
    voltage >= 10.5 ? 'GOOD' : voltage >= 9 ? 'LOW' : 'CRITICAL'
  );
  setHealth('hCurr',
    current <= 13 ? 'ok' : current <= 18 ? 'warn' : 'bad',
    current <= 13 ? 'NORMAL' : current <= 18 ? 'HIGH' : 'CRITICAL'
  );
  if (escTemp !== null) {
    setHealth('hTemp',
      escTemp < 75 ? 'ok' : escTemp < 100 ? 'warn' : 'bad',
      escTemp < 75 ? 'COOL' : escTemp < 100 ? 'WARM' : 'HOT'
    );
  }
  setHealth('hConn', isConnected ? 'ok' : 'bad', isConnected ? 'ONLINE' : 'OFFLINE');
}

function setHealth(id, state, label) {
  const el = document.querySelector('#' + id + ' .health-status');
  el.className = 'health-status ' + state;
  el.textContent = label;
}

// ── Status Bar ──
function updateStatus(status) {
  const bar   = document.getElementById('statusBar');
  const label = document.getElementById('statusLabel');
  const meta  = document.getElementById('statusMeta');
  bar.className = 'status-bar';
  if (status === 'RUNNING') {
    bar.classList.add('running');
    label.textContent = 'Running';
    meta.textContent  = 'Motor is active';
  } else if (status === 'AUTORAMP') {
    bar.classList.add('autoramp');
    label.textContent = 'Auto Ramp';
    meta.textContent  = '0% → 100% → 0% ramp active';
  } else if (status === 'EMERGENCY') {
    bar.classList.add('emergency');
    label.textContent = 'Emergency Stop';
    meta.textContent  = 'Motor halted immediately';
  } else {
    label.textContent = 'Stopped';
    meta.textContent  = 'Motor not running';
  }
}

// ── Motor Controls ──
window.motorStart = function () {
  if (!db) { showWarn('Not connected to Firebase.'); return; }
  set(ref(db, 'esc/control/running'), true);
  set(ref(db, 'esc/telemetry/status'), 'RUNNING');
  motorRunning = true;
};

window.motorStop = function () {
  if (!db) { showWarn('Not connected to Firebase.'); return; }
  set(ref(db, 'esc/control/running'), false);
  set(ref(db, 'esc/control/throttle'), 0);
  set(ref(db, 'esc/telemetry/status'), 'IDLE');
  motorRunning = false;
  resetSlider();
};

window.emergencyStop = function () {
  if (!db) { showWarn('Not connected to Firebase.'); return; }
  set(ref(db, 'esc/control/running'), false);
  set(ref(db, 'esc/control/throttle'), 0);
  set(ref(db, 'esc/control/emergency'), true);
  set(ref(db, 'esc/telemetry/status'), 'EMERGENCY');
  motorRunning = false;
  resetSlider();
};

window.autoRamp = function () {
  if (!db) { showWarn('Not connected to Firebase.'); return; }
  set(ref(db, 'esc/control/autoramp'), true);
  set(ref(db, 'esc/telemetry/status'), 'AUTORAMP');
};

// ── Throttle Slider ──
window.onSlider = function (val) {
  val = parseInt(val);
  updateSliderDisplay(val);
  if (db) {
    set(ref(db, 'esc/control/throttle'), val);
    set(ref(db, 'esc/control/emergency'), false);
  }
};

function updateSliderDisplay(val) {
  document.getElementById('sliderPct').textContent = val;
  const pwm = Math.round(1000 + (val / 100) * 1000);
  document.getElementById('pwmVal').textContent = pwm + ' µs';
}

function resetSlider() {
  document.getElementById('throttleSlider').value = 0;
  updateSliderDisplay(0);
}

// ── Peak Reset ──
window.resetPeak = function () {
  peakCurrent = 0;
  document.getElementById('peakVal').textContent = '0.00';
  document.getElementById('peakBar').style.width = '0%';
};

// ── Warning box ──
function showWarn(msg) {
  const w = document.getElementById('warnBox');
  w.textContent = msg;
  w.style.display = 'block';
}
function clearWarn() {
  document.getElementById('warnBox').style.display = 'none';
}

// ── Connection state ──
function setConnected(on) {
  isConnected = on;
  document.getElementById('badgeDot').className = 'badge-dot ' + (on ? 'online' : 'offline');
  document.getElementById('badgeText').textContent = on ? 'Connected' : 'Disconnected';
  setHealth('hConn', on ? 'ok' : 'bad', on ? 'ONLINE' : 'OFFLINE');
}

// ── RPM Chart ──
let chartCtx, chartW, chartH;

function initChart() {
  const canvas = document.getElementById('rpmChart');
  chartCtx = canvas.getContext('2d');
  resizeChart();
  window.addEventListener('resize', resizeChart);
  drawChart();
}

function resizeChart() {
  const canvas = document.getElementById('rpmChart');
  canvas.width  = canvas.offsetWidth;
  canvas.height = 90;
  chartW = canvas.width;
  chartH = canvas.height;
}

function pushChart(rpm) {
  rpmHistory.push(rpm);
  if (rpmHistory.length > MAX_HISTORY) rpmHistory.shift();
  drawChart();

  // Stats
  const min = Math.min(...rpmHistory);
  const max = Math.max(...rpmHistory);
  const avg = Math.round(rpmHistory.reduce((a, b) => a + b, 0) / rpmHistory.length);
  document.getElementById('chartMin').textContent = 'Min: ' + min.toLocaleString();
  document.getElementById('chartAvg').textContent = 'Avg: ' + avg.toLocaleString();
  document.getElementById('chartMax').textContent = 'Max: ' + max.toLocaleString();
}

function drawChart() {
  if (!chartCtx) return;
  const ctx = chartCtx;
  const W = chartW, H = chartH;
  ctx.clearRect(0, 0, W, H);

  const data = rpmHistory;
  if (data.length < 2) {
    ctx.fillStyle = '#a0a095';
    ctx.font = '11px DM Mono, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('Waiting for data…', W / 2, H / 2 + 4);
    return;
  }

  const maxVal = Math.max(...data, 100);
  const pts = data.map((v, i) => ({
    x: (i / (MAX_HISTORY - 1)) * W,
    y: H - (v / maxVal) * (H - 10) - 4
  }));

  // Grid lines
  ctx.strokeStyle = '#e8e8e2';
  ctx.lineWidth = 1;
  [0.25, 0.5, 0.75, 1].forEach(f => {
    ctx.beginPath();
    ctx.moveTo(0, H - f * (H - 10) - 4);
    ctx.lineTo(W, H - f * (H - 10) - 4);
    ctx.stroke();
  });

  // Fill gradient
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, 'rgba(26,95,180,0.15)');
  grad.addColorStop(1, 'rgba(26,95,180,0)');
  ctx.beginPath();
  pts.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
  ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  // Line
  ctx.beginPath();
  ctx.strokeStyle = '#1a5fb4';
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  pts.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
  ctx.stroke();

  // Last point dot
  const last = pts[pts.length - 1];
  ctx.beginPath();
  ctx.arc(last.x, last.y, 4, 0, Math.PI * 2);
  ctx.fillStyle = '#1a5fb4';
  ctx.fill();
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.stroke();
}

window.clearChart = function () {
  rpmHistory = [];
  drawChart();
  document.getElementById('chartMin').textContent = 'Min: 0';
  document.getElementById('chartAvg').textContent = 'Avg: 0';
  document.getElementById('chartMax').textContent = 'Max: 0';
};
