# Deye Battery Timer — Chrome Extension (v1.3)

Shows **time until fully charged** (charging) or **time until cutoff** (discharging)
on your Deye Cloud station page. By default it appears **in place of the
"CO2 Displaced" card** on the Overview tab; it can also be a floating panel.

Your settings: 51.2 kWh usable capacity (64 kWh raw × 80% DoD), 20% cutoff.

## Install (~1 minute)

1. Unzip `deye-battery-timer.zip`.
2. Go to `chrome://extensions`, enable **Developer mode** (top-right).
3. Click **Load unpacked** and select the `deye-battery-timer` folder.
4. Open / refresh your Deye station page — the timer takes over the CO2 box.

Settings (capacity, cutoff, poll rate, embed vs floating): click the ⚙ on the
widget, or `chrome://extensions` → Deye Battery Timer → **Details** →
**Extension options**.

## How it works

Reads the same data API the page uses:
`GET /maintain-s/station/display/?stationId=<id>` with the Bearer token from the
site's `localStorage`. From the JSON: `batterySoc` (%), `batteryPower` (signed W,
negative = charging), `batteryStatus` ("CHARGE"/"DISCHARGE" — used for direction),
`batteryBv` (V) and `lastUpdateTime`. Station id comes from the page URL. Polls
every 30 s (configurable).

**Estimate** = remaining % ÷ rate, rate = |power| ÷ usable capacity. Charging
counts down to 100%; discharging to your 20% cutoff. The footer shows the data
timestamp, battery voltage, and a "Trend" cross-check from measured SOC movement.

**Page sync:** each poll also clicks the page's own Refresh button (toggle in
settings) so the flow graph and cards update at the same time as the timer —
keeping all the numbers aligned.

**Display:** "embed" mode hides the CO2 card's contents and renders the timer in
its place, re-asserting itself if the page re-renders. "float" mode is a draggable
top-right panel. If the CO2 card isn't present, embed mode falls back to floating.

If the API fails (e.g. token expired), it falls back to reading the on-page
flow-graph values and the data line shows "(page)".

## Notes

- The timer is an estimate; real time-to-full/empty varies with sun and load.
- If Deye changes the API or markup, update `fetchApi()` / `CO2_SEL` /
  the DOM-fallback selectors in `content.js`.
