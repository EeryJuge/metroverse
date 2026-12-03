# METROVERSE

Design metro networks on real-world OpenStreetMap geography. Import a city's existing metro (Mode A) or start from an empty map (Mode B), then draw, extend, branch and connect lines. Works on desktop, tablets and phones, and installs as a PWA.

**Your edits never leave the device.** METROVERSE only *reads* from OpenStreetMap (Overpass API and Nominatim) and stores projects in IndexedDB.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173 (also on your LAN, for testing on a phone)
npm run build      # production build in dist/
npm run preview    # serve the build (service worker active)
npm test           # unit tests (OSM parser, network operations, statistics)
```

`dist/` is a static site: deploy it to Netlify, Vercel, Cloudflare Pages or GitHub Pages (relative base path, works in a sub-folder). PWA install and offline mode need HTTPS (or localhost).

### Optional: satellite imagery
Satellite stays disabled until you configure a licensed provider at build time:
```bash
VITE_SATELLITE_TILES="https://provider.example/{z}/{x}/{y}.jpg?key=…" \
VITE_SATELLITE_ATTRIBUTION="© Provider" npm run build
```

## Phase 1 scope (implemented)

- MapLibre map: pan, zoom, rotate, pinch, full screen; styles: Minimal light, OpenStreetMap, Voyager, Dark (Satellite when configured).
- City search worldwide (Nominatim) + quick picks; district/address search inside the editor.
- **Mode A – existing network:** Overpass import of `route=subway` (+ optional `light_rail`) relations, `route_master` grouping, stop ordering, track stitching, shared-station clustering (interchanges), station-node snapping, branch detection, data-quality warnings, progress, cancel, retry. The import is kept as a reference snapshot layer.
- **Mode B – empty map.**
- Line editor: create line, tap to add stations, connect to existing stations (no duplicates), tap another line's track to create a shared interchange station, extend from start or end, insert into a segment, close loops, reverse, remove segment (trims or splits the line), straighten imported geometry, rename, symbol, colour, type, delete.
- Stations: add, move (drag; press-and-hold on touch; Move tool drags instantly), rename, type, platforms, opening year, notes, coordinates, delete with confirmation.
- Undo/redo (buttons + Ctrl/⌘+Z, Ctrl+Shift+Z / Ctrl+Y), live statistics from real coordinates.
- Projects: autosave to IndexedDB, rename, duplicate, delete, JSON backup export/import.
- Layouts: desktop (side panels), tablet (collapsible drawers), phone (top bar, bottom sheet, thumb toolbar, 44px+ targets).
- PWA: installable, app shell offline, visited map tiles and label glyphs cached; live OSM queries are online-only and say so.

Keyboard: V select · L new line · S station · M move · D delete · Esc/Enter finish · Del delete selection · Ctrl+S save.

## Architecture

```
src/
  network/   types.ts (data model) · ops.ts (pure immutable edit operations) · stats.ts
  osm/       nominatim.ts · overpass.ts (query + streaming download) · parseNetwork.ts · importNetwork.ts
  map/       MapView.tsx (MapLibre + mouse/touch interactions) · networkLayers.ts · styles.ts · mapRef.ts
  store/     editorStore.ts (Zustand: project, history, tools, selection, toasts, confirmations)
  storage/   db.ts (IndexedDB) · projectFile.ts (JSON backup)
  ui/        home/ (projects, new-project flow) · editor/ (DesktopShell, MobileShell, panels, controls) · common/
```

Data model: `Project → Network { stations, lines, lineOrder }`. A `Line` holds ordered `stationIds` and `segments[i]` (geometry between station i and i+1, intermediate points only, so segments stay attached when stations move). Interchanges, terminals and per-station connected lines are **derived**, never stored, so they can't go stale; the JSON export includes them for other tools.

## Tests

- `npm test` – parser fixtures cover route_master grouping, reversed directions, branches, stop clustering into interchanges, way stitching, colours, warnings; network ops cover loops, merges, splits and reversal.
- `e2e/` – Playwright (Python) scenarios with mocked OSM services: desktop, tablet and phone viewports (360×800, 390×844, 430×932, 768×1024, 1366×768, 1920×1080), touch drawing, long-press drag, swipe vs drag, pinch zoom, undo/redo, delete confirmation, persistence after reload, offline reopen/edit, import failure + fallback, JSON round-trip.
  ```bash
  pip install playwright && playwright install chromium
  python3 e2e/make_fixture.py   # (run inside e2e/)
  npm run build && npm run preview -- --port 4173 &
  python3 e2e/test_mobile.py 390 844
  ```

## Attribution
Map data © OpenStreetMap contributors (ODbL). Basemaps © CARTO / OpenStreetMap. Label glyphs: Noto Sans (SIL OFL) via MapLibre demotiles. Respect the [OSM tile](https://operations.osmfoundation.org/policies/tiles/), [Nominatim](https://operations.osmfoundation.org/policies/nominatim/) and Overpass usage policies; for heavy public use, switch to your own tile/geocoding provider in `src/map/styles.ts` and `src/osm/`.

## Next phases
Phase 2: dedicated branch editing on one line, transfer walking distances, segment geometry editing. Phase 3: project comparison, PNG/SVG export with legend. Phase 4: demand and accessibility analysis.
