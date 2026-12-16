# Horus

Open-source intelligence map: earthquakes, aircraft, satellites, natural events, disaster alerts, shipping chokepoints, submarine cables, day/night and world news, from free public feeds. No accounts, no keys.

- **Web app (installable):** deployed to GitHub Pages by `.github/workflows/pages.yml`. Open it in Chrome on Android, then Menu > Add to Home screen > Install.
- **Android APK:** `.github/workflows/apk.yml` builds a debug APK (Capacitor). Run it from the Actions tab.

Develop: `npm install && npm run dev`. Data: USGS, OpenSky, CelesTrak, NASA EONET, GDACS, NOAA SWPC, TeleGeography, BBC/Al Jazeera/NYT RSS. Basemap © OpenStreetMap contributors, © CARTO; imagery © Esri. Inspired by the MIT-licensed Osiris project.
