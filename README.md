# Deficit Drop

Private calorie-deficit and weight-trend PWA for iPhone.

## Run Locally

```powershell
npm test
npm run serve
```

Open `http://localhost:4173`.

The setup and unlock forms are prefilled with `21212121` for your private test
build. Change the passphrase on first setup if you want a stronger vault.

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

Settings -> Cloud backup can create, push, and pull an encrypted GitHub Gist
copy of the vault. The Gist stores the encrypted vault blob, not plain calories
or weights. A new device still needs the GitHub token/Gist ID plus the vault
passphrase to pull and unlock the data. On a fresh device, use the Restore cloud
vault panel on the first screen, then unlock with the original passphrase.
