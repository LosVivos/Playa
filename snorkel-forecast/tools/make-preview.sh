#!/usr/bin/env bash
# Builds preview/ : the widget plus a saved forecast snapshot, for places that
# cannot reach the live forecast APIs (for example a Claude artifact preview).
# Usage: tools/make-preview.sh
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
out="$here/preview"
mkdir -p "$out"

read -r lat lon tz < <(python3 -c "import json;c=json.load(open('$here/config.json'))['location'];print(c['lat'],c['lon'],c['timezone'])")
q="latitude=$lat&longitude=$lon&timezone=${tz/\//%2F}"
curl -fsS -m 30 --retry 3 --retry-delay 10 --retry-all-errors "https://api.open-meteo.com/v1/forecast?$q&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m,cloud_cover,precipitation&daily=sunrise,sunset&past_days=3&forecast_days=8&wind_speed_unit=kmh" -o "$out/weather.json"
curl -fsS -m 30 --retry 3 --retry-delay 10 --retry-all-errors "https://marine-api.open-meteo.com/v1/marine?$q&hourly=sea_level_height_msl,swell_wave_height,swell_wave_period,swell_wave_direction,wave_height&past_days=1&forecast_days=8&cell_selection=sea" -o "$out/marine.json"

python3 - "$out" "$tz" <<'EOF'
import json, sys, datetime, zoneinfo, calendar
out, tz = sys.argv[1], sys.argv[2]
now = datetime.datetime.now(zoneinfo.ZoneInfo(tz)).replace(tzinfo=None)
fetched = calendar.timegm(now.timetuple()) // 60
snap = {"weather": json.load(open(f"{out}/weather.json")),
        "marine": json.load(open(f"{out}/marine.json")),
        "fetchedAt": fetched}
json.dump(snap, open(f"{out}/snapshot.json", "w"), separators=(",", ":"))
EOF
rm "$out/weather.json" "$out/marine.json"

cp "$here/snorkel-forecast.js" "$here/config.json" "$out/"
sed 's|<snorkel-forecast></snorkel-forecast>|<snorkel-forecast snapshot="snapshot.json"></snorkel-forecast>|' "$here/index.html" > "$out/index.html"
echo "Preview written to $out"
