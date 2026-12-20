import { PROFILES, createState, step, setSetpoint, setMode, toggleEvent } from "./engine.js";
const config = window.AMBIENTE_CONFIG || {};
const $ = id => document.getElementById(id);
const hasProfile = id => Object.prototype.hasOwnProperty.call(PROFILES, id);
if (config.profile != null && !hasProfile(config.profile)) {
  $("zone-description").textContent = "No se pudo cargar: revisá la configuración del ambiente.";
  throw new Error("Identificador de ambiente no reconocido");
}
const ids = config.profile == null ? Object.keys(PROFILES) : [config.profile];
const hub = ids.length > 1;
const title = config.title || "Control Ambiental";
const journalKey = "lemar:ambiental:alertas-demo:v1";
const journalLimit = 120;
const localJournal = [];
const labels = { invernadero: "Invernadero 1", camara: "Cámara controlada", oficina: "Oficina" };
const fmt = (n, d = 0) => new Intl.NumberFormat("es-AR", { minimumFractionDigits: d, maximumFractionDigits: d }).format(n);
const CLOCK_START = 8 * 60;
const shortClock = minute => String(Math.floor((minute + CLOCK_START) / 60) % 24).padStart(2, "0") + ":" + String(minute % 60).padStart(2, "0");
const clock = minute => "Día " + (Math.floor((minute + CLOCK_START) / 1440) + 1) + " · " + shortClock(minute);
function el(tag, str, cls) {
  const element = document.createElement(tag);
  if (str !== undefined) element.textContent = str;
  if (cls) element.className = cls;
  return element;
}
function session(id) {
  const state = createState(id);
  return { state, history: [{ time: state.time, values: state.values }], delivered: new Set(), origin: (globalThis.crypto?.randomUUID?.() || Date.now() + "-" + Math.random().toString(36).slice(2)), seq: 0 };
}
const sessions = Object.fromEntries(ids.map(id => [id, session(id)]));
let selected = ids[0], running = true, speed = 1;
let displayedAlerts = [], chartNeedsFrame = false;
function readJournal() {
  try {
    const data = JSON.parse(localStorage.getItem(journalKey) || "[]");
    return Array.isArray(data) ? data.filter(x => x && hasProfile(x.profile) && typeof x.id === "string" && typeof x.title === "string" && typeof x.description === "string" && Number.isInteger(x.time) && x.time >= 0).slice(-journalLimit) : [];
  } catch { return []; }
}
function journal() {
  const merged = new Map(localJournal.map(x => [x.id, x]));
  for (const item of readJournal()) merged.set(item.id, item);
  return [...merged.values()].slice(-journalLimit);
}
function storeJournal(items) {
  const next = items.slice(-journalLimit);
  localJournal.splice(0, localJournal.length, ...next);
  try { localStorage.setItem(journalKey, JSON.stringify(next)); } catch { /* private mode/storage quota: this tab only */ }
}
function acceptAlerts(id) {
  const s = sessions[id];
  const entries = [];
  for (const alert of [...(s.state.alerts || [])].reverse()) {
    const key = [alert.time, alert.level, alert.title, alert.description].join("\u241e");
    if (s.delivered.has(key)) continue;
    s.delivered.add(key);
    entries.push({ id: s.origin + ":" + ++s.seq, profile: id,
      time: Number.isInteger(alert.time) ? alert.time : s.state.time, 
      level: String(alert.level || "info").slice(0,24), title: String(alert.title || "").slice(0,150),
      description: String(alert.description || "").slice(0,400), seen: false });
  }
  if (s.delivered.size > 2000) s.delivered = new Set([...s.delivered].slice(-1000));
  return entries;
}
function publish(entries) {
  if (!entries.length) return false;
  storeJournal([...journal(), ...entries]);
  $("new-announcement").textContent = entries.length === 1 ? "Nueva alerta: " + entries[0].title : entries.length + " nuevas alertas.";
  return true;
}
function renderAlerts() {
  const items = journal().filter(x => ids.includes(x.profile));
  const zone = $("alert-zone").value, mark = $("alert-status").value;
  $("quick-unread").textContent = $("unread").textContent = items.filter(x => !x.seen).length;
  displayedAlerts = items.filter(a => (!hub || !zone || zone === a.profile) && (mark === "all" || (mark === "seen") === Boolean(a.seen))).reverse();
  $("ack-all").disabled = !displayedAlerts.some(a => !a.seen);
  const list = $("alerts");
  const focusId = list.contains(document.activeElement) ? document.activeElement.dataset.alert : null;
  list.replaceChildren();
  if (!displayedAlerts.length) { list.append(el("li", "No hay alertas para este filtro.", "empty")); return; }
  for (const alert of displayedAlerts) {
    const li = el("li");
    const level = alert.level.toLowerCase();
    li.className = ["warning","warn","aviso","advertencia","alerta"].includes(level) ? "warning"
      : ["critical","error","critica","crítica","riesgo"].includes(level) ? "critical" : "";
    const body = el("div");
    body.append(el("small", labels[alert.profile] + " · " + clock(alert.time) + " · " + (alert.seen ? "Revisada" : "Sin revisar")), el("strong", alert.title), el("p", alert.description));
    li.append(body);
    if (!alert.seen) {
      const btn = el("button", "Marcar revisada"); btn.type = "button"; btn.dataset.alert = alert.id;
      btn.addEventListener("click", () => { markSeen([alert.id]); $("alert-status").focus(); });
      li.append(btn);
      if (alert.id === focusId) requestAnimationFrame(() => btn.focus());
    }
    list.append(li);
  }
}
function markSeen(alertIds) {
  storeJournal(journal().map(item => alertIds.includes(item.id) ? { ...item, seen: true } : item));
  renderAlerts();
}
function renderStatus() {
  $("time").textContent = clock(sessions[selected].state.time);
  $("run").textContent = running ? "Pausar" : "Reanudar";
  $("run-status").textContent = running ? "Simulando" : "En pausa";
  $("run-status").dataset.paused = String(!running);
  renderCameras();
}
const svgNS = "http://www.w3.org/2000/svg";
function svgNode(svg, name, attrs, str) {
  const node = document.createElementNS(svgNS,name);
  for (const [key,val] of Object.entries(attrs)) node.setAttribute(key, val);
  if (str !== undefined) node.textContent = str;
  svg.append(node);
  return node;
}
const chartCards = [];
const cameraCards = [];
function initCharts() {
  for (const id of ids) {
    const group = el("section", undefined, "curve-group");
    group.dataset.env = id;
    if (hub) group.append(el("h3", labels[id]));
    const grid = el("div", undefined, "curve-grid");
    for (const metric of PROFILES[id].metrics) {
      const card = el("article", undefined, "curve-card");
      const heading = el("div", undefined, "curve-heading");
      const value = el("strong");
      heading.append(el("h4", metric.label), value);
      const chart = el("div", undefined, "chart");
      card.append(heading, chart);
      grid.append(card);
      chartCards.push({id, metric, value, chart});
    }
    group.append(grid);
    $("chart").append(group);
  }
}
function renderChart() {
  for (const {id, metric:m, chart, value} of chartCards) {
    const {history, state} = sessions[id];
    const decimals = m.decimals || 0;
    const width=290, height=126, left=8, right=width-56, top=12, bottom=height-24;
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 " + width + " " + height);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Curva de " + m.label + " · " + labels[id]);
    const current = state.values[m.id];
    value.textContent = Number.isFinite(current) ? fmt(current, decimals) + (m.unit ? " " + m.unit : "") : "—";
    const start = history[0].time;
    const end = Math.max(history[history.length-1].time, start + 10);
    const x = t => left + (t-start)/(end-start)*(right-left);
    const points = history.filter(p => Number.isFinite(p.values[m.id]));
    const readings = points.map(p => p.values[m.id]);
    const low = readings.length ? Math.min(...readings) : m.min;
    const high = readings.length ? Math.max(...readings) : m.max;
    const pad = Math.max((high-low)*.12, m.id === "luz" ? 100 : m.id === "consumo" ? 20 : 1);
    const min = Math.max(m.min, Math.floor(low-pad)), max = Math.max(min+1, Math.ceil(high+pad));
    const y = val => bottom - (val-min)/(max-min)*(bottom-top);
    for (let i=0;i<=2;i++) {
      const n = min+(max-min)*i/2, gy = y(n);
      svgNode(svg,"line",{x1:left,y1:gy,x2:right,y2:gy,class:"grid"});
      svgNode(svg,"text",{x:right+5,y:gy+4},fmt(n, Number.isInteger(n)?0:1));
    }
    for (let i=0;i<=2;i++) {
      const gx = left + (right-left)*i/2;
      svgNode(svg,"line",{x1:gx,y1:top,x2:gx,y2:bottom,class:"grid"});
      svgNode(svg,"text",{x:gx,y:height-6,"text-anchor":i===0?"start":i===2?"end":"middle"},shortClock(Math.round(start+(end-start)*i/2)));
    }
    if (points.length) {
      svgNode(svg,"polyline",{class:"trace",points:points.map(p => x(p.time)+","+y(p.values[m.id])).join(" ")});
      const last=points[points.length-1];
      svgNode(svg,"circle",{class:"dot",cx:x(last.time),cy:y(last.values[m.id]),r:3.5});
    }
    chart.replaceChildren(svg);
  }
}
const scenes = {
  invernadero: "M8 103H292M20 103V61L75 19H225L280 61V103M20 61H280M75 19L55 61V103M225 19L245 61V103M150 19V103M34 94L79 72H221L267 94M85 100L108 72M216 100L192 72M124 100L134 72M177 100L166 72",
  camara: "M15 104H285M30 104V21H270V104M65 24V94H236V24M65 47H236M65 70H236M85 40V30H117V40ZM134 40V30H166V40ZM183 40V30H215V40ZM85 64V54H117V64ZM134 64V54H166V64ZM183 64V54H215V64ZM85 87V77H117V87ZM134 87V77H166V87ZM183 87V77H215V87Z",
  oficina: "M15 103H285M26 99V21H274V99M45 34H113V67H45ZM79 34V67M140 80H240M148 81V103M232 81V103M173 49H218V71H173ZM195 72V79M78 102V81H105V102M131 21V72"
};
function initCameras() {
  for (const id of ids) {
    const card = el("article", undefined, "camera-card");
    const heading = el("div", undefined, "camera-heading");
    const badge = el("strong", "", "camera-state");
    heading.append(el("h3", labels[id]), badge);
    const view = el("div", undefined, "camera-view");
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 300 120");
    svg.setAttribute("aria-hidden", "true");
    svgNode(svg,"path",{d:scenes[id]});
    view.append(svg);
    const empty = el("span", "Sin señal simulada");
    empty.hidden = true;
    view.append(empty);
    const info = el("p", "", "camera-meta");
    card.dataset.env = id;
    card.append(heading, view, info);
    $("camera-grid").append(card);
    cameraCards.push({id, card, svg, badge, info, empty});
  }
}
function renderCameras() {
  for (const {id, card, svg, badge, info, empty} of cameraCards) {
    const state = sessions[id].state;
    const noSignal = state.activeEvents.includes("corte");
    card.dataset.signal = noSignal ? "off" : "on";
    card.dataset.light = state.values.luz < (id === "oficina" ? 100 : 3000) ? "low" : "normal";
    empty.hidden = !noSignal;
    svg.classList.toggle("no-signal", noSignal);
    badge.textContent = noSignal ? "Sin señal" : running ? "Simulada" : "En pausa";
    info.textContent = clock(state.time) + " · " + (noSignal ? "Corte eléctrico de prueba" : state.activeEvents.includes("puerta") ? "Puerta abierta" : "Vista del ambiente");
  }
}
function requestChart() {
  if (chartNeedsFrame) return;
  chartNeedsFrame = true;
  requestAnimationFrame(() => { chartNeedsFrame = false; renderChart(); });
}
function renderValues() {
  const state = sessions[selected].state;
  const p = PROFILES[selected];
  for (const m of p.metrics) {
    const val = Number(state.values[m.id]);
    $("metric-" + m.id).textContent = Number.isFinite(val) ? fmt(val,m.decimals || 0) : "—";
  }
  for (const a of p.actuators) {
    const item = $("actuator-" + a.id), on = !!state.actuators[a.id];
    item.classList.toggle("is-on", on);
    item.lastElementChild.textContent = on ? "● Encendido" : "○ Apagado";
  }
  $("mode").value = state.mode;
  $("mode-note").textContent = state.mode === "histeresis" ? "Usa una banda alrededor del objetivo para evitar cambios frecuentes de estado." : "Enciende o apaga al cruzar un solo límite. Cerca del objetivo puede conmutar más seguido.";
  for (const c of p.controls) {
    const output = $("output-" + c.id);
    output.textContent = fmt(state.setpoints[c.id], Number.isInteger(c.step) ? 0 : 1) + " " + c.unit;
    const input = $("input-" + c.id);
    if (input !== document.activeElement) input.value = state.setpoints[c.id];
  }
  for (const e of p.events) $("event-" + e.id).setAttribute("aria-pressed", String(state.activeEvents.includes(e.id)));
  renderStatus();
  requestChart();
}
function setState(fn) {
  const s = sessions[selected];
  s.state = fn(s.state);
  const added = publish(acceptAlerts(selected));
  renderValues();
  if (added) renderAlerts();
}
function renderProfile() {
  const p = PROFILES[selected], state = sessions[selected].state;
  document.documentElement.dataset.zone = selected;
  $("zone-name").textContent = p.name;
  $("zone-description").textContent = p.description;
  if (hub) for (const id of ids) $("zone-" + id).setAttribute("aria-pressed", String(id===selected));
  $("metrics").replaceChildren();
  for (const m of p.metrics) {
    const card=el("div",undefined,"metric"), value=el("strong");
    const number = el("b"); number.id = "metric-" + m.id;
    value.append(number, el("small",m.unit));
    card.append(el("span",m.label), value);
    $("metrics").append(card);
  }
  $("actuators").replaceChildren();
  for (const a of p.actuators) {
    const item = el("li"); item.id="actuator-" + a.id; item.append(el("span",a.label),el("span")); $("actuators").append(item);
  }
  $("controls").replaceChildren();
  for (const c of p.controls) {
    const label = el("label"), text=el("span"), input=el("input"), out=el("output");
    input.type="range"; input.id="input-" + c.id; input.min=c.min; input.max=c.max; input.step=c.step; input.value=state.setpoints[c.id];
    out.id="output-" + c.id; out.htmlFor=input.id;
    text.append(el("b",c.label),out);
    input.addEventListener("input",() => setState(s => setSetpoint(s, c.id, Number(input.value))));
    label.append(text,input); $("controls").append(label);
  }
  $("events").replaceChildren();
  for (const e of p.events) {
    const button=el("button",e.label); button.id="event-"+e.id; button.type="button";
    button.addEventListener("click",()=>setState(s=>toggleEvent(s,e.id))); $("events").append(button);
  }
  renderValues(); renderAlerts();
}
function advance(ticks) {
  const added = [];
  for (const id of ids) {
    const s=sessions[id];
    for (let k=0;k<ticks;k++) {
      s.state=step(s.state);
      s.history.push({ time:s.state.time, values:s.state.values });
      if(s.history.length>91) s.history.shift();
    }
    added.push(...acceptAlerts(id));
  }
  renderValues();
  if (publish(added)) renderAlerts();
}
document.title = title; $("brand").textContent = title;
if (hub) {
  $("zones").hidden = false; $("alert-zone").hidden = false;
  $("alert-zone").add(new Option("Todos los ambientes",""));
  for (const id of ids) {
    const button = el("button",labels[id]); button.id="zone-"+id; button.type="button";
    button.addEventListener("click",()=>{ selected=id; renderProfile(); });
    $("zones").append(button);
    $("alert-zone").add(new Option(labels[id],id));
  }
}
if (config.hub) { const link=$("hub-link"); link.href=config.hub; link.hidden=false; }
$("alert-scope").textContent = hub
  ? "Alertas ficticias de los tres ambientes. Mientras este panel esté corriendo, simula los tres a la vez."
  : "Solo alertas ficticias de este ambiente. No son mensajes ni alertas de equipos reales.";
$("run").addEventListener("click",()=>{ running=!running;renderStatus(); });
$("advance").addEventListener("click",()=>advance(1));
$("speed").addEventListener("change",e=>{ speed=Number(e.target.value); });
$("reset").addEventListener("click",()=>{ sessions[selected]=session(selected); renderProfile(); });
$("mode").addEventListener("change",e=>setState(s=>setMode(s,e.target.value)));
$("alert-status").addEventListener("change",renderAlerts);
$("alert-zone").addEventListener("change",renderAlerts);
$("ack-all").addEventListener("click",()=>markSeen(displayedAlerts.map(item=>item.id)));
addEventListener("storage",e=>{ if(e.key===journalKey || e.key===null) { localJournal.splice(0);renderAlerts(); } });
let installPrompt;
addEventListener("beforeinstallprompt", e=>{ e.preventDefault();installPrompt=e;$("install").hidden=false; });
$("install").addEventListener("click",()=>{ if(installPrompt){installPrompt.prompt();installPrompt=null;$("install").hidden=true;} });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(()=>{});
initCharts(); initCameras(); renderProfile();
setInterval(()=>{ if(running) advance(speed); },1000);
