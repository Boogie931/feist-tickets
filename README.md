# Feist service tickets

Ticket tracker for Feist Point of Sale Solutions staff. Plain HTML and JavaScript with no build step, served by GitHub Pages from `main`.

- `logic.js` holds the ticket rules: stages, ages, color flags, date filters and sorting.
- `app.js` draws the screens. `store-firebase.js` handles Google sign-in and shared data. `store-demo.js` is sample data, shown when the address ends in `?demo`.
- `vendor/firebase.js` is the Firebase 12.19.0 SDK, bundled with esbuild.
- `report.js` builds the CSV and PDF reports. `vendor/pdf.js` is jsPDF with jspdf-autotable, bundled the same way.
- Tickets live in Firestore (`tickets` and `settings/tickets`). The Firestore rules decide who can open them.

Run `sh set-version.sh` before committing a release, so browsers do not mix cached old files with new ones.
