/* Deye Battery Timer - content script
 * Estimates time-until-full (charging) / time-until-cutoff (discharging) and
 * displays it either embedded in place of the "CO2 Displaced" card or as a
 * floating widget.
 *
 * Data: the station "display" API the page itself uses
 *   GET /maintain-s/station/display/?stationId=<id>  (Bearer token from localStorage)
 *   -> batterySoc (%), batteryPower (signed W; negative = charging),
 *      batteryStatus ("CHARGE"/"DISCHARGE"/...), batteryBv (V), lastUpdateTime (s)
 * Fallback: scrape the flow-graph DOM if the API is unavailable.
 */
(function () {
  "use strict";

  const DEFAULTS = {
    usableCapacityKWh: 51.2,
    cutoffPct: 20,
    fullPct: 100,
    pollMs: 30000,
    syncPageRefresh: true,      // also click the page's Refresh so the flow graph updates too
    idleThresholdKW: 0.05,
    displayMode: "embed",          // "embed" (replace CO2 card) or "float"
    showWidget: true,
    signConvention: "neg-charge"   // fallback only if status missing (negative = charging)
  };

  const HISTORY_KEY = "deyeSocHistory";
  const POS_KEY = "deyeWidgetPos";
  const TREND_WINDOW_MS = 45 * 60 * 1000;
  const HISTORY_MAX_MS = 3 * 60 * 60 * 1000;
  const TOKEN_KEY = "deyeTokenKey";
  const CO2_SEL = ".decreaseCarbonWrapper";

  let cfg = { ...DEFAULTS };
  let history = [];
  let pos = null;
  let last = null;
  let pollTimer = null, tickTimer = null, busy = false;

  const store = (chrome && chrome.storage && chrome.storage.local) ? chrome.storage.local : null;

  function load(cb) {
    if (!store) { cb(); return; }
    store.get(["deyeConfig", HISTORY_KEY, POS_KEY], (res) => {
      if (res.deyeConfig) cfg = { ...DEFAULTS, ...res.deyeConfig };
      if (Array.isArray(res[HISTORY_KEY])) history = res[HISTORY_KEY];
      if (res[POS_KEY]) pos = res[POS_KEY];
      cb();
    });
  }
  function saveHistory() { if (store) store.set({ [HISTORY_KEY]: history }); }
  function savePos() { if (store) store.set({ [POS_KEY]: pos }); }

  if (store && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.deyeConfig) return;
      const old = cfg;
      cfg = { ...DEFAULTS, ...changes.deyeConfig.newValue };
      if (old.displayMode !== cfg.displayMode) teardownPanel();
      if (old.pollMs !== cfg.pollMs && pollTimer) { clearInterval(pollTimer); pollTimer = setInterval(update, cfg.pollMs); }
      update();
    });
  }

  /* ---------- ids + token ---------- */
  function stationId() {
    const m = location.search.match(/[?&]id=(\d+)/);
    if (m) return m[1];
    const p = location.pathname.match(/(\d{5,})/);
    return p ? p[1] : null;
  }
  function token() { try { return localStorage.getItem(TOKEN_KEY); } catch (e) { return null; } }

  // Click the page's own Refresh control so the flow graph / cards reload too,
  // keeping their numbers aligned with the panel.
  function triggerPageRefresh() {
    const btn = document.querySelector(".fix-refresh-style");
    if (btn) { try { btn.click(); return true; } catch (e) {} }
    return false;
  }

  /* ---------- data ---------- */
  async function fetchApi() {
    const id = stationId(), tok = token();
    if (!id || !tok) return null;
    let r;
    try { r = await fetch("/maintain-s/station/display/?stationId=" + id, { headers: { "Authorization": "Bearer " + tok }, credentials: "include" }); }
    catch (e) { return null; }
    if (!r.ok) return null;
    let j; try { j = await r.json(); } catch (e) { return null; }
    if (j == null || j.batterySoc == null) return null;
    return {
      soc: Number(j.batterySoc),
      powerKW: (typeof j.batteryPower === "number") ? j.batteryPower / 1000 : null,
      status: (j.batteryStatus || "").toString(),
      voltage: (typeof j.batteryBv === "number") ? j.batteryBv : null,
      lastUpdate: j.lastUpdateTime ? j.lastUpdateTime * 1000 : null,
      via: "api"
    };
  }
  function readDom() {
    const socEl = document.querySelector(".batterySOC");
    if (!socEl) return null;
    const soc = parseFloat(String(socEl.textContent).replace(/[^\d.\-]/g, ""));
    if (!isFinite(soc)) return null;
    const node = socEl.closest(".flex-image-text-style") || socEl.parentElement;
    let powerKW = null;
    if (node) {
      const valEl = node.querySelector(".value.number-device-container");
      const unitEl = node.querySelector(".unit-device-container");
      if (valEl) { let v = parseFloat(String(valEl.textContent).replace(/[^\d.\-]/g, "")); const u = unitEl ? unitEl.textContent.trim() : ""; if (isFinite(v)) { if (/^w$/i.test(u)) v = v / 1000; powerKW = v; } }
    }
    let lastUpdate = null;
    const luEl = document.querySelector(".lastUpdateTimeWrapper");
    if (luEl) { const m = luEl.textContent.match(/(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/); if (m) lastUpdate = new Date(+m[1], +m[2]-1, +m[3], +m[4], +m[5], +m[6]).getTime(); }
    return { soc, powerKW, status: "", voltage: null, lastUpdate, via: "dom" };
  }

  /* ---------- history + trend ---------- */
  function recordSoc(soc) {
    const now = Date.now();
    const lastH = history[history.length - 1];
    if (!lastH || lastH.soc !== soc) history.push({ t: now, soc });
    history = history.filter((h) => h.t >= now - HISTORY_MAX_MS);
    saveHistory();
  }
  function trendPctPerHour() {
    const now = Date.now();
    const recent = history.filter((h) => h.t >= now - TREND_WINDOW_MS);
    if (recent.length < 2) return null;
    const a = recent[0], b = recent[recent.length - 1];
    const dh = (b.t - a.t) / 3600000;
    if (dh <= 0) return null;
    return (b.soc - a.soc) / dh;
  }

  /* ---------- compute ---------- */
  function compute(reading) {
    const { soc, powerKW, status } = reading;
    const st = (status || "").toUpperCase();
    let direction;
    if (st.indexOf("DISCHARGE") >= 0) direction = "discharging";
    else if (st.indexOf("CHARGE") >= 0) direction = "charging";
    else if (/STATIC|STANDBY|IDLE/.test(st)) direction = "idle";
    else if (powerKW == null || Math.abs(powerKW) < cfg.idleThresholdKW) direction = "idle";
    else { const charging = (cfg.signConvention === "neg-charge") ? powerKW < 0 : powerKW > 0; direction = charging ? "charging" : "discharging"; }

    let ratePctPerHr = null;
    if (powerKW != null && Math.abs(powerKW) >= cfg.idleThresholdKW && cfg.usableCapacityKWh > 0)
      ratePctPerHr = (Math.abs(powerKW) / cfg.usableCapacityKWh) * 100;

    let target = null, etaMs = null, deltaPct = null;
    if (direction === "charging") { target = cfg.fullPct; deltaPct = Math.max(0, target - soc); }
    else if (direction === "discharging") { target = cfg.cutoffPct; deltaPct = Math.max(0, soc - target); }
    if (target !== null && ratePctPerHr && ratePctPerHr > 0) etaMs = (deltaPct / ratePctPerHr) * 3600000;

    const trend = trendPctPerHour();
    let etaMsTrend = null;
    if (trend !== null && Math.abs(trend) >= 0.3) {
      if (trend > 0) etaMsTrend = ((cfg.fullPct - soc) / Math.abs(trend)) * 3600000;
      else etaMsTrend = ((soc - cfg.cutoffPct) / Math.abs(trend)) * 3600000;
    }
    return { ...reading, direction, target, deltaPct, ratePctPerHr, etaMs, etaMsTrend,
      etaAt: etaMs !== null ? Date.now() + etaMs : null,
      reachedTarget: (direction === "discharging" && soc <= cfg.cutoffPct) || (direction === "charging" && soc >= cfg.fullPct) };
  }

  /* ---------- formatting ---------- */
  function fmtDuration(ms) {
    if (ms === null || !isFinite(ms) || ms < 0) return "--";
    let mins = Math.round(ms / 60000);
    if (mins < 1) return "<1 min";
    const d = Math.floor(mins / 1440); mins -= d * 1440;
    const h = Math.floor(mins / 60); mins -= h * 60;
    const p = []; if (d) p.push(d + "d"); if (h) p.push(h + "h"); if (mins || (!d && !h)) p.push(mins + "m");
    return p.join(" ");
  }
  function fmtClock(ts) {
    if (!ts) return "";
    const dt = new Date(ts);
    const sameDay = dt.toDateString() === new Date().toDateString();
    const t = dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return sameDay ? t : dt.toLocaleDateString([], { weekday: "short" }) + " " + t;
  }

  /* ---------- panel build / mount ---------- */
  let el = {};
  let mode = null; // currently mounted mode

  function panelHTML(embed) {
    return `
      <div class="dbt-head">
        <span class="dbt-dot"></span>
        <span class="dbt-title">Battery Timer</span>
        <span class="dbt-spacer"></span>
        <button class="dbt-btn dbt-gear" title="Settings">&#9881;</button>
        <button class="dbt-btn dbt-refresh2" title="Refresh now">&#8635;</button>
        ${embed ? "" : '<button class="dbt-btn dbt-min" title="Collapse">&#8211;</button>'}
      </div>
      <div class="dbt-body">
        <div class="dbt-main">
          <div class="dbt-eta-label" id="dbt-etaLabel">Estimating…</div>
          <div class="dbt-eta" id="dbt-eta">--</div>
          <div class="dbt-at" id="dbt-at"></div>
        </div>
        <div class="dbt-stats">
          <div class="dbt-grid">
            <div><span class="dbt-k">SOC</span><span class="dbt-v" id="dbt-soc">--</span></div>
            <div><span class="dbt-k">Power</span><span class="dbt-v" id="dbt-pwr">--</span></div>
            <div><span class="dbt-k">Status</span><span class="dbt-v" id="dbt-status">--</span></div>
            <div><span class="dbt-k">Rate</span><span class="dbt-v" id="dbt-rate">--</span></div>
          </div>
          <div class="dbt-foot"><span class="dbt-updated" id="dbt-updated"></span><span class="dbt-note" id="dbt-note"></span></div>
        </div>
      </div>`;
  }

  function grabRefs(w) {
    el = {
      w, head: w.querySelector(".dbt-head"),
      etaLabel: w.querySelector("#dbt-etaLabel"), eta: w.querySelector("#dbt-eta"), at: w.querySelector("#dbt-at"),
      soc: w.querySelector("#dbt-soc"), pwr: w.querySelector("#dbt-pwr"), status: w.querySelector("#dbt-status"),
      rate: w.querySelector("#dbt-rate"), updated: w.querySelector("#dbt-updated"), note: w.querySelector("#dbt-note"),
      gear: w.querySelector(".dbt-gear"), refresh2: w.querySelector(".dbt-refresh2"), min: w.querySelector(".dbt-min")
    };
    el.gear.addEventListener("click", (e) => { e.stopPropagation(); if (chrome.runtime && chrome.runtime.openOptionsPage) chrome.runtime.openOptionsPage(); });
    el.refresh2.addEventListener("click", (e) => { e.stopPropagation(); update(); });
    if (el.min) el.min.addEventListener("click", (e) => { e.stopPropagation(); el.w.classList.toggle("dbt-collapsed"); pos = pos || {}; pos.collapsed = el.w.classList.contains("dbt-collapsed"); savePos(); });
  }

  function teardownPanel() {
    document.querySelectorAll("#deye-bt-widget").forEach((n) => n.remove());
    // un-hide native CO2 content we may have hidden
    document.querySelectorAll("[data-dbt-hidden]").forEach((n) => { n.style.display = n.getAttribute("data-dbt-prev-display") || ""; n.removeAttribute("data-dbt-hidden"); n.removeAttribute("data-dbt-prev-display"); });
    el = {}; mode = null;
  }

  function ensureMounted() {
    if (!cfg.showWidget) { teardownPanel(); return false; }
    const wantEmbed = cfg.displayMode === "embed";
    const host = wantEmbed ? document.querySelector(CO2_SEL) : document.body;
    const effectiveEmbed = wantEmbed && !!host;

    // (re)build if missing / wrong mode / detached
    const existing = document.getElementById("deye-bt-widget");
    const needRebuild = !existing || !existing.isConnected || mode !== (effectiveEmbed ? "embed" : "float") ||
      (effectiveEmbed && existing.parentElement !== host);

    if (needRebuild) {
      teardownPanel();
      const w = document.createElement("div");
      w.id = "deye-bt-widget";
      w.className = effectiveEmbed ? "dbt-embed" : "dbt-float";
      w.innerHTML = panelHTML(effectiveEmbed);
      if (effectiveEmbed) {
        // hide the native CO2 children, then drop our panel in
        [...host.children].forEach((c) => {
          if (c.id === "deye-bt-widget") return;
          if (!c.hasAttribute("data-dbt-hidden")) { c.setAttribute("data-dbt-prev-display", c.style.display || ""); c.setAttribute("data-dbt-hidden", "1"); c.style.display = "none"; }
        });
        host.appendChild(w);
      } else {
        document.body.appendChild(w);
        if (pos && typeof pos.left === "number") { w.style.left = pos.left + "px"; w.style.top = pos.top + "px"; w.style.right = "auto"; }
        if (pos && pos.collapsed) w.classList.add("dbt-collapsed");
        makeDraggable(w, w.querySelector(".dbt-head"));
      }
      grabRefs(w);
      mode = effectiveEmbed ? "embed" : "float";
    } else if (effectiveEmbed) {
      // keep native content hidden across re-renders
      [...host.children].forEach((c) => { if (c.id !== "deye-bt-widget" && c.style.display !== "none") { c.setAttribute("data-dbt-prev-display", c.style.display || ""); c.setAttribute("data-dbt-hidden", "1"); c.style.display = "none"; } });
    }
    return true;
  }

  function makeDraggable(w, handle) {
    let sx, sy, ox, oy, drag = false;
    handle.addEventListener("mousedown", (e) => { if (e.target.classList.contains("dbt-btn")) return; drag = true; const r = w.getBoundingClientRect(); sx = e.clientX; sy = e.clientY; ox = r.left; oy = r.top; document.body.style.userSelect = "none"; });
    window.addEventListener("mousemove", (e) => { if (!drag) return; w.style.left = Math.max(0, Math.min(window.innerWidth - 60, ox + e.clientX - sx)) + "px"; w.style.top = Math.max(0, Math.min(window.innerHeight - 30, oy + e.clientY - sy)) + "px"; w.style.right = "auto"; });
    window.addEventListener("mouseup", () => { if (!drag) return; drag = false; document.body.style.userSelect = ""; const r = w.getBoundingClientRect(); pos = pos || {}; pos.left = r.left; pos.top = r.top; savePos(); });
  }

  function render(r) {
    if (!ensureMounted()) return;
    el.soc.textContent = (r.soc != null ? r.soc + "%" : "--");
    el.pwr.textContent = (r.powerKW != null ? (Math.abs(r.powerKW) < 1 ? Math.round(r.powerKW * 1000) + " W" : r.powerKW.toFixed(2) + " kW") : "--");
    el.status.textContent = { charging: "Charging", discharging: "Discharging", idle: "Idle" }[r.direction] || "--";
    el.w.classList.remove("dbt-charging", "dbt-discharging", "dbt-idle");
    el.w.classList.add("dbt-" + (r.direction === "charging" ? "charging" : r.direction === "discharging" ? "discharging" : "idle"));
    el.rate.textContent = r.ratePctPerHr ? (r.ratePctPerHr.toFixed(1) + " %/h") : "--";

    if (r.reachedTarget) {
      el.etaLabel.textContent = r.direction === "charging" ? "Fully charged" : "At cutoff level";
      el.eta.textContent = r.direction === "charging" ? "100%" : cfg.cutoffPct + "%"; el.at.textContent = "";
    } else if (r.direction === "charging") {
      el.etaLabel.textContent = "Until full (100%)"; el.eta.textContent = fmtDuration(r.etaMs); el.at.textContent = r.etaAt ? "~ " + fmtClock(r.etaAt) : "";
    } else if (r.direction === "discharging") {
      el.etaLabel.textContent = "Until cutoff (" + cfg.cutoffPct + "%)"; el.eta.textContent = fmtDuration(r.etaMs); el.at.textContent = r.etaAt ? "~ " + fmtClock(r.etaAt) : "";
    } else { el.etaLabel.textContent = "Battery idle"; el.eta.textContent = "--"; el.at.textContent = ""; }

    let foot = r.lastUpdate ? "Data " + fmtClock(r.lastUpdate) : "";
    if (r.via === "dom") foot += " (page)";
    el.updated.textContent = foot;
    let note = "";
    if (r.etaMsTrend != null && r.direction !== "idle") note = "Trend " + fmtDuration(r.etaMsTrend);
    if (r.voltage != null) note += (note ? " · " : "") + r.voltage.toFixed(1) + " V";
    el.note.textContent = note;
  }

  /* ---------- loop ---------- */
  async function update() {
    if (busy) return; busy = true;
    if (el.refresh2) el.refresh2.classList.add("dbt-spin");
    try {
      if (cfg.syncPageRefresh) triggerPageRefresh();
      let reading = await fetchApi();
      if (!reading) reading = readDom();
      if (!reading) { if (ensureMounted() && el.etaLabel) { el.etaLabel.textContent = "Waiting for data…"; el.eta.textContent = "--"; } return; }
      recordSoc(reading.soc);
      last = compute(reading);
      render(last);
    } finally { if (el.refresh2) el.refresh2.classList.remove("dbt-spin"); busy = false; }
  }
  function tick() { if (!last || last.etaAt == null || last.reachedTarget || !el.eta) return; const remain = last.etaAt - Date.now(); if (remain > 0) el.eta.textContent = fmtDuration(remain); }

  function start() {
    update();
    pollTimer = setInterval(update, cfg.pollMs);
    tickTimer = setInterval(tick, 1000);
    // re-assert mount if the SPA re-renders the CO2 card
    const obs = new MutationObserver(() => { if (cfg.showWidget) ensureMounted(); });
    obs.observe(document.documentElement, { childList: true, subtree: true });
  }

  load(() => {
    const ready = () => (token() && stationId()) || document.querySelector(".batterySOC") || document.querySelector(CO2_SEL);
    if (ready()) { start(); return; }
    const obs = new MutationObserver(() => { if (ready()) { obs.disconnect(); start(); } });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => { if (!pollTimer) { obs.disconnect(); start(); } }, 20000);
  });
})();
