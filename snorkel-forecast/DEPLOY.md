# Brief: adding the snorkel forecast page to playalosvivos.com

**Goal:** a new page, `playalosvivos.com/snorkel-forecast`, that shows a 7-day
snorkeling forecast for Bahía Ballena. The homepage stays exactly as it is,
apart from an optional plain link to the new page.

**Source:** GitHub repo `LosVivos/Playa`, branch `claude/peaceful-brown-p4nmkm`,
folder `snorkel-forecast/`. Only two files go on the site:

- `snorkel-forecast.js`: the widget (35 KB, about 12 KB compressed, no libraries)
- `config.json`: settings, including the algae alert staff can switch on

## Steps (Astro)

1. Copy both files into the site's `public/snorkel/` folder:
   ```
   public/snorkel/snorkel-forecast.js
   public/snorkel/config.json
   ```
2. Create `src/pages/snorkel-forecast.astro`, using the same layout as the
   other pages so the header and footer match. Change the layout import to the
   one the site uses:
   ```astro
   ---
   import Layout from '../layouts/Layout.astro';
   ---
   <Layout title="Snorkel forecast · Playa Los Vivos"
           description="7-day snorkeling visibility forecast for Bahía Ballena, with the best time each day.">
     <section style="max-width:1080px;margin:0 auto;padding:var(--header-h,84px) var(--gutter,1.25rem) var(--section,5rem)">
       <snorkel-forecast fonts="none"></snorkel-forecast>
     </section>
     <script type="module" src="/snorkel/snorkel-forecast.js" is:inline></script>
   </Layout>
   ```
3. Optional: add a plain link to `/snorkel-forecast` from the homepage's
   Snorkel & Adventure section, from the menu, or both.
4. Build and deploy as usual.

## Why it won't slow the site down

- **It only loads on its own page.** The script tag is on
  `/snorkel-forecast` only. The homepage and every other page load nothing
  new; a link costs nothing.
- **It's small.** About 12 KB compressed, with no frameworks, libraries or
  images. The tide chart is drawn in code.
- **It doesn't hold up the page.** `type="module"` scripts are deferred, so the
  page renders first. The forecast data (a few KB) is fetched afterwards by the
  visitor's browser, straight from Open-Meteo.
- **No extra fonts.** `fonts="none"` makes the widget use the Marcellus and Jost
  fonts the site already loads, and it picks up the site's colors through the
  existing CSS variables (`--sand`, `--canopy`, `--gold` and the others).
- **It doesn't bloat the build.** `is:inline` tells Astro to leave the file
  alone instead of bundling it into the site's shared JavaScript.
- **No server work.** The page is static, and Cloudflare caches it and the
  script like any other file.

## Checks after deploy

- The page shows a grade, a time window, 7 day cards and a tide chart.
- The EN / ES toggle switches language.
- It looks right on a phone (the day cards scroll sideways).
- Run PageSpeed Insights on the homepage; the score should be unchanged.
- If the site ever adds a Content-Security-Policy header, allow
  `connect-src https://api.open-meteo.com https://marine-api.open-meteo.com`.

## Algae alert (for staff)

To warn guests of an algae bloom or red tide, edit `public/snorkel/config.json`
and redeploy:

```json
"algaeAlert": { "level": "watch", "note": { "en": "Brown water near the point.", "es": "Agua café cerca de la punta." }, "updated": "2026-12-20" }
```

`level` takes `"none"`, `"watch"` or `"bloom"`.

To turn alerts on and off without redeploying the website, point the widget
at the config file in the GitHub repo instead:
`<snorkel-forecast fonts="none" config="https://raw.githubusercontent.com/LosVivos/Playa/main/snorkel-forecast/config.json">`.
Staff then edit that file on GitHub, and the change shows within about
5 minutes. This needs the branch merged into `main` first.

## Before going public

The forecast data comes from Open-Meteo's free API, which is for
non-commercial use. Before the page goes public, check with the owner that a
commercial licence is in place. Nothing in the code needs to change.
