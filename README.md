# Deficit Drop

Private calorie-deficit and weight-trend PWA for iPhone.

## Run Locally

```powershell
npm test
npm run serve
```

Open `http://localhost:4173`.

The app opens with a single password field. The private build default is
`212121`. If no local tracker exists on that browser yet, the first successful
password entry creates the local encrypted tracker automatically.

For the browser smoke test, keep the local server running, then run:

```powershell
npm run test:browser
```

The browser smoke test uses a 430px mobile viewport and checks the main iPhone
surface: calorie presets, 44px touch targets, bottom tab navigation, chart
pinch/pan behavior, no horizontal overflow, service-worker registration, and a
nonblank graph canvas.

To create a static zip package:

```powershell
npm run package
```

The zip is written to `dist/deficit-drop-pwa.zip`.

## Deploy To GitHub Pages

1. Push these files to a GitHub repository using the `main` branch.
2. In the repository settings, enable GitHub Pages from GitHub Actions.
3. Wait for the `Deploy static PWA to GitHub Pages` workflow to finish.
4. Open the Pages URL in Safari on iPhone.
5. Use Share -> Add to Home Screen.

The GitHub Pages site serves only the static app shell. Your personal calories,
weights, and settings are encrypted in the browser's local IndexedDB vault.

## Demo Data

Use Dashboard -> Load demo to populate one week of mock calories and weight
entries. Use Remove demo to restore the non-demo logs.

## Mobile Graph Controls

- Drag sideways on the graph to pan the date axis.
- Pinch on the graph to zoom the date and weight axes.
- Use `X-`, `X+`, `Y-`, and `Y+` for precise axis zoom.
- Vertical one-finger swipes keep scrolling the page.

## Backup

Use Settings -> Export JSON for a full backup and Settings -> Export CSV for a
spreadsheet-friendly log. Keep the JSON somewhere private if it contains real
health data.

Closing the app or restarting the phone should keep the local vault. Clearing
Safari/PWA website data, using incognito/private browsing, or opening another
device starts with a separate local vault unless a writable backend is added.
