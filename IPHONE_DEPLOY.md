# iPhone 17 Pro Deployment Checklist

## Local Test

1. Run `npm run serve`.
2. Open `http://localhost:4173`.
3. Create or unlock the vault with `21212121`.
4. Tap `Load demo` on the dashboard to preview a full week of data.
5. Check the graph on the dashboard: sideways drag pans dates, pinch zooms axes, `X/Y` buttons zoom precisely, and vertical swipes scroll the page.
6. Run `npm test` and `npm run test:browser` before publishing changes.

## GitHub Pages

1. Create a GitHub repository.
2. Put this folder's contents in the repository.
3. Push to the `main` branch.
4. In GitHub, go to `Settings -> Pages`.
5. Set the source to `GitHub Actions`.
6. Wait for the `Deploy static PWA to GitHub Pages` workflow to finish.
7. Open the published Pages URL in Safari on the iPhone.

## Install On iPhone

1. Open the GitHub Pages URL in Safari.
2. Tap the Share button.
3. Tap `Add to Home Screen`.
4. Name it `Deficit Drop`.
5. Open the home-screen app.
6. Use `21212121` for this private test build, or set a stronger passphrase before entering real data.

## Important

- The zip package is useful for moving/uploading the static app files, but iOS will not install a PWA directly from a WhatsApp zip.
- GitHub Pages hosts only the app shell. Your calories, weights, and settings stay encrypted in Safari's local storage on the phone.
- The service worker is written to work both at a root Pages URL and under a repository path such as `/deficit-drop/`.
- Use `Settings -> Export JSON` regularly if the data matters.
