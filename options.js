const DEFAULTS = { usableCapacityKWh: 51.2, cutoffPct: 20, pollMs: 30000, syncPageRefresh: true, displayMode: "embed", showWidget: true };
function $(id) { return document.getElementById(id); }

chrome.storage.local.get("deyeConfig", (res) => {
  const c = { ...DEFAULTS, ...(res.deyeConfig || {}) };
  $("cap").value = c.usableCapacityKWh;
  $("cutoff").value = c.cutoffPct;
  $("poll").value = Math.round((c.pollMs || 30000) / 1000);
  $("sync").checked = c.syncPageRefresh !== false;
  $("mode").value = c.displayMode || "embed";
  $("show").checked = c.showWidget !== false;
});

$("save").addEventListener("click", () => {
  chrome.storage.local.get("deyeConfig", (res) => {
    const cfg = { ...DEFAULTS, ...(res.deyeConfig || {}) };
    cfg.usableCapacityKWh = parseFloat($("cap").value) || DEFAULTS.usableCapacityKWh;
    cfg.cutoffPct = Math.max(0, Math.min(99, parseInt($("cutoff").value, 10)));
    cfg.pollMs = Math.max(10, Math.min(600, parseInt($("poll").value, 10) || 30)) * 1000;
    cfg.syncPageRefresh = $("sync").checked;
    cfg.displayMode = $("mode").value;
    cfg.showWidget = $("show").checked;
    chrome.storage.local.set({ deyeConfig: cfg }, () => {
      const s = $("saved"); s.textContent = "Saved ✓";
      setTimeout(() => (s.textContent = ""), 1800);
    });
  });
});
