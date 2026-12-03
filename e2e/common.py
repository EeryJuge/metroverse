import json, os, time
from playwright.sync_api import sync_playwright
BASE = "http://localhost:4173/"
HERE = os.path.dirname(os.path.abspath(__file__))
TILE = open(os.path.join(HERE, "tile.png"), "rb").read()
OVERPASS = open(os.path.join(HERE, "overpass.json"), "rb").read()
NOMINATIM = open(os.path.join(HERE, "nominatim.json"), "rb").read()
SHOTS = os.path.join(HERE, "shots"); os.makedirs(SHOTS, exist_ok=True)

def mock(ctx, overpass_status=200):
    ctx.route("**/*.basemaps.cartocdn.com/**", lambda r: r.fulfill(status=200, body=TILE, content_type="image/png"))
    ctx.route("https://tile.openstreetmap.org/**", lambda r: r.fulfill(status=200, body=TILE, content_type="image/png"))
    def ov(r):
        time.sleep(0.6)
        if overpass_status != 200: r.fulfill(status=overpass_status, body="busy")
        else: r.fulfill(status=200, body=OVERPASS, content_type="application/json")
    ctx.route("**/api/interpreter", ov)
    ctx.route("**/nominatim.openstreetmap.org/**", lambda r: r.fulfill(status=200, body=NOMINATIM, content_type="application/json"))

def launch(p):
    return p.chromium.launch(args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])

def state(page, expr):
    return page.evaluate(f"(() => {{ const s = window.__metroverse.getState(); return {expr}; }})()")

def wait_map(page):
    page.wait_for_function("() => { const s = window.__metroverse?.getState(); return !!s?.project && !!document.querySelector('.maplibregl-canvas'); }", timeout=20000)
    page.wait_for_timeout(1500)

def collect_errors(page, sink):
    page.on("pageerror", lambda e: sink.append(f"pageerror: {e}"))
    page.on("console", lambda m: sink.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
