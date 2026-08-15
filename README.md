# Deye Battery Timer

A Chrome extension that adds a live **"time until full"** / **"time until cutoff"**
timer to your [Deye Cloud](https://www.deyecloud.com) solar station page.

By default it takes the place of the **"CO2 Displaced"** card on the Overview tab;
it can also be shown as a draggable floating panel.

![The Battery Timer widget on the station page](documentation/extension.png)

At a glance: how long until the battery is full (or down to your cutoff), the
current SOC and battery power, whether it's charging or discharging, and the rate
of change in % per hour. The footer line carries the timestamp of the data and the
battery voltage, so you can tell how fresh the reading is.

---

## Installing it in your browser

The extension isn't in the Chrome Web Store, so it's loaded as an *unpacked*
extension. Takes about a minute.

### 1. Get the files onto your computer

Either clone the repo:

```bash
git clone https://github.com/Viper3489753489/deye-inverter-browser-extension.git
```

…or download it as a ZIP — on the GitHub page click the green **Code** button →
**Download ZIP**, then unzip it. Put the folder somewhere permanent: Chrome loads
the extension from this folder every time it starts, so if you delete or move it,
the extension stops working.

### 2. Open the extensions page

| Browser | Address to open |
| --- | --- |
| Chrome | `chrome://extensions` |
| Edge | `edge://extensions` |
| Brave | `brave://extensions` |
| Opera | `opera://extensions` |

Type it into the address bar and press Enter (the menu path in Chrome is
**⋮ → Extensions → Manage Extensions**).

### 3. Turn on Developer mode

Flip the **Developer mode** toggle — top-right in Chrome/Brave/Opera, bottom-left
in Edge. Three new buttons appear.

### 4. Load the folder

Click **Load unpacked** and select the folder that contains `manifest.json`
(the `deye-battery-timer` folder). Don't select the file itself, and if you
downloaded the ZIP, make sure you pick the inner folder that has `manifest.json`
directly inside it — not a wrapper folder around it.

"Deye Battery Timer 1.3.0" should now appear in the list.

### 5. Use it

Open or refresh <https://www.deyecloud.com> and go to your station page. The timer
replaces the CO2 Displaced card within a few seconds.

> **Set your battery numbers before trusting it.** The defaults are 51.2 kWh usable
> capacity and a 20% cutoff, which are the original author's system. See
> [Configuration](#configuration) below.

### Keeping it up to date

Pull the latest code, then go back to the extensions page and click the **↻ reload**
icon on the extension's card:

```bash
git pull
```

### Firefox

Not supported as-is. This is a Manifest V3 extension without the
`browser_specific_settings` key Firefox requires, so it can't be installed
permanently there.

---

## Configuration

Click the **⚙** on the widget itself, or go to the extensions page →
**Deye Battery Timer** → **Details** → **Extension options**.

| Setting | Default | What it does |
| --- | --- | --- |
| Usable battery capacity (kWh) | 51.2 | Energy available between full and your cutoff, e.g. 64 kWh raw × 80% DoD |
| Cutoff / shut-off level (%) | 20 | The discharge timer counts down to this level |
| Refresh interval (seconds) | 30 | How often to poll the API (10–600) |
| Refresh the page's flow graph | on | Clicks the page's own Refresh button each cycle so all numbers stay in sync |
| Where to show it | embed | In place of the CO2 card, or a floating draggable panel |
| Show the on-page widget | on | Master on/off switch |

---

## How it works

It reads the same data API the page itself uses —
`GET /maintain-s/station/display/?stationId=<id>`, authorised with the Bearer token
already in the site's `localStorage`. Nothing is sent anywhere else; the extension
only has permission to touch `deyecloud.com`.

That's the same information behind the station's own Flow Graph:

![The Deye Cloud flow graph the extension reads its data from](documentation/base.png)

The battery tile here reads **88%** at **-9.19 kW** — negative meaning power is
flowing *into* the battery. The extension turns exactly that into the
"40m until full" reading in the screenshot above.

**Estimate** = remaining % ÷ rate, where rate = |power| ÷ usable capacity. Charging
counts down to 100%, discharging counts down to your cutoff. The footer shows the
data timestamp, battery voltage, and a "Trend" cross-check derived from measured
SOC movement.

If the API call fails (an expired token, for example), it falls back to reading the
values off the on-page flow graph and the data line shows "(page)".

For the full technical detail, see [INSTALL.md](INSTALL.md).

---

## Troubleshooting

**The widget doesn't appear.** Refresh the station page — the content script only
runs on `https://www.deyecloud.com/station/*`. If you're on a different Deye
domain or a regional portal, it won't match.

**"Load unpacked" is greyed out or missing.** Developer mode isn't on (step 3).

**The extension disappears after restarting the browser.** The folder was moved or
deleted. Unpacked extensions are loaded from their original path every launch.

**Times look wrong.** Check the capacity and cutoff in the options — the estimate
is only as good as those two numbers. It's also a projection from the current rate,
so it moves around as sun and load change.

**Chrome nags about developer-mode extensions on startup.** That's expected for any
unpacked extension; you can dismiss it.
