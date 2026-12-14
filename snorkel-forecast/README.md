# Snorkel visibility forecast

A 7-day snorkeling forecast for Bahía Ballena (Playa Los Vivos). For each day
it gives the best snorkeling window and a grade from A to F, with English and
Spanish versions.

It is one self-contained web component, `<snorkel-forecast>`, with no build
step and no dependencies. It uses your website's own fonts and colors when they
are available (Marcellus, Jost, and the sand, canopy, gold and bay tokens).

| File | What it is |
| --- | --- |
| `snorkel-forecast.js` | The widget: fetches data, scores it, draws it |
| `config.json` | Settings staff can edit (algae alert, location, tuning) |
| `index.html` | A standalone page, used for previews and iframe embeds |
| `tools/make-preview.sh` | Builds `preview/` with a saved forecast snapshot |

## How the grade works

All data comes from [Open-Meteo](https://open-meteo.com). The widget scores the
day hour by hour.

1. **Window.** For each high tide, take the 2 hours before it, as long as they
   fall in daylight (20 minutes inside sunrise and sunset). If no rising-tide
   window falls in daylight, use the 90 minutes after a daylight high tide. If
   there is no high tide in daylight at all, show mid-morning. When a day has
   two good windows, the better one is shown first and the other as a
   "second window".
2. **Factors**, each scored 0–100 over the window:

   | Factor | Weight | Best when |
   | --- | --- | --- |
   | Swell | 25 | Small. Open-ocean swell × how exposed the bay is to that direction × `swellShelter`. Periods of 14 s or more lose 10 points. |
   | Wind | 25 | Calm, or offshore (from N/NW here). Onshore wind counts 60% stronger; offshore counts 40% weaker. Gusts are included. |
   | Water clarity | 25 | Little rain in the past 72 hours (river runoff), no rain during the window, dry season, no algae alert. |
   | Cloud cover | 15 | Clear sky. |
   | Tide | 10 | A full 2-hour rising window and a modest tidal range. Spring tides stir sediment. |

3. **Grade:** A ≥ 85, B ≥ 70, C ≥ 55, D ≥ 40, otherwise F. When `algaeAlert` is
   `bloom`, the grade can be no better than D.

The weights and thresholds are first estimates. Compare the grades with what
your snorkel guides see for a few weeks, then adjust `config.json`.

## Staff: setting an algae bloom / red tide alert

No public forecast exists for algae blooms in the Gulf of Nicoya, so staff set
the alert by hand. On GitHub, open `snorkel-forecast/config.json`, click the
pencil icon, and change:

```json
"algaeAlert": {
  "level": "watch",
  "note": { "en": "Reports of brown water near the point.", "es": "Reportes de agua café cerca de la punta." },
  "updated": "2026-12-20"
}
```

- `"none"`: no alert
- `"watch"`: water clarity can score no more than 50, and a banner is shown
- `"bloom"`: water clarity can score no more than 15, the grade can be no better than D, and a red banner is shown

Commit the change. The site shows it once it is redeployed. The widget loads
`config.json` fresh each time and does not cache it.

## Other settings in config.json

- `location`: coordinates and time zone. Weather data comes from these
  coordinates; tides and swell come from the nearest ocean grid cell, which is
  just outside the bay.
- `shoreFacingDeg`: the direction the beach faces toward open water (160° =
  south-southeast). Used to tell offshore wind from onshore and to judge swell
  exposure.
- `swellShelter`: the share of open-ocean swell that reaches the snorkel spot
  (0–1).
- `windowHoursBeforeHigh`, `daylightBufferMin`: window timing.
- `turtles`: when a good window (`minScore`, 55 = grade C or better) starts
  before `morningBefore` (10 = 10 am), the widget adds a turtle note to the
  day and a turtle icon to its day card. Mornings, before the tour boats
  arrive, are the best time to see sea turtles. Set `show` to `false` to turn
  the note off.
- `weights`: how much each factor counts.
- `seasonPenalty`: points taken off water clarity for each month, January to
  December. Runoff is worst from September to November.

## Embedding on playalosvivos.com (Astro)

The site is built with Astro. Pick one option.

**Option 1: put it in the Astro project (recommended).** Copy
`snorkel-forecast.js` and `config.json` into the site's `public/snorkel/`
folder, then add this to any `.astro` page:

```html
<snorkel-forecast fonts="none"></snorkel-forecast>
<script type="module" src="/snorkel/snorkel-forecast.js" is:inline></script>
```

`fonts="none"` stops the widget loading Google Fonts, because the site already
loads Marcellus and Jost. The widget picks up the site's CSS variables (`--sand`,
`--canopy`, `--gold`, `--font-display` and the others) automatically.

**Option 2: an iframe.** Host this folder anywhere, for example on GitHub Pages,
then:

```html
<iframe src="https://YOUR-HOST/snorkel-forecast/" title="Snorkel visibility forecast"
        style="width:100%;height:1100px;border:0" loading="lazy"></iframe>
```

### Attributes

| Attribute | Default | Purpose |
| --- | --- | --- |
| `lang` | browser language | `en` or `es`. A guest's own choice is remembered after that. |
| `config` | `config.json` beside the script | URL of a different settings file |
| `fonts` | loads Google Fonts | `none` to use the page's own fonts |
| `snapshot` | none | A saved-data file to use if the live API can't be reached |

## Developing

```bash
python3 -m http.server 8000 --directory snorkel-forecast
```

Then open <http://localhost:8000/>. The page must be served over HTTP;
opening the file directly doesn't work, because the browser blocks module
scripts and `config.json` on `file://` URLs.

`tools/make-preview.sh` writes `preview/` (git-ignored) with a snapshot of
today's forecast, for viewers that block outside requests.

## Data licence

Open-Meteo's free API is for **non-commercial use**. A resort website counts as
commercial, so before launch either take out an
[Open-Meteo API subscription](https://open-meteo.com/en/pricing) or fetch the
data on a schedule from your own server. Data is CC BY 4.0, and the widget
footer credits Open-Meteo.
