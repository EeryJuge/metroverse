from common import *
import sys
errors = []
W, H = (int(sys.argv[1]), int(sys.argv[2])) if len(sys.argv) > 2 else (390, 844)
tag = f"m{W}"
def touch_drag(cdp, page, x0, y0, x1, y1, hold_ms=0, steps=10):
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x0, "y": y0}]})
    if hold_ms: page.wait_for_timeout(hold_ms)
    for i in range(1, steps + 1):
        cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x0 + (x1 - x0) * i / steps, "y": y0 + (y1 - y0) * i / steps}]})
        page.wait_for_timeout(16)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    page.wait_for_timeout(250)
def project(page, coord):
    return page.evaluate(f"(() => {{ const p = window.__metroverseMap.project({coord}); const r = document.querySelector('.maplibregl-canvas').getBoundingClientRect(); return [p.x + r.left, p.y + r.top]; }})()")

with sync_playwright() as p:
    b = launch(p)
    ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=2, is_mobile=True, has_touch=True,
                        user_agent="Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36")
    mock(ctx)
    page = ctx.new_page(); collect_errors(page, errors)
    cdp = ctx.new_cdp_session(page)
    page.goto(BASE); page.wait_for_selector("text=METROVERSE")
    page.screenshot(path=f"{SHOTS}/{tag}_1_home.png")
    page.tap("text=New project"); page.tap("button:has-text('İstanbul')")
    page.screenshot(path=f"{SHOTS}/{tag}_2_mode.png")
    page.tap("button:has-text('Only the geography')"); page.tap("text=Start with empty map")
    wait_map(page)
    assert state(page, "s.project.network.lineOrder.length") == 0
    page.screenshot(path=f"{SHOTS}/{tag}_3_empty.png")
    # draw a line by tapping
    page.tap("nav[aria-label='Tools'] >> text=New line")
    assert state(page, "s.tool") == "draw"
    cx, cy = W / 2, H * 0.42
    pts = [(cx - 110, cy - 120), (cx - 20, cy - 40), (cx + 70, cy - 60), (cx + 110, cy + 60)]
    for x, y in pts:
        page.touchscreen.tap(x, y); page.wait_for_timeout(250)
    n = state(page, "s.project.network.lines[s.activeLineId].stationIds.length")
    print("stations on line:", n); assert n == 4
    page.screenshot(path=f"{SHOTS}/{tag}_4_drawing.png")
    page.tap("text=Done"); assert state(page, "s.tool") == "select"
    # second line crossing the first one's track -> interchange by tapping on the track
    page.tap("nav[aria-label='Tools'] >> text=New line")
    page.touchscreen.tap(cx - 120, cy + 40); page.wait_for_timeout(250)
    seg_mid = page.evaluate("(() => { const s = window.__metroverse.getState(); const l = s.project.network.lines[s.project.network.lineOrder[0]]; const a = s.project.network.stations[l.stationIds[1]].coord, b = s.project.network.stations[l.stationIds[2]].coord; return [(a[0]+b[0])/2, (a[1]+b[1])/2]; })()")
    x, y = project(page, seg_mid); page.touchscreen.tap(x, y); page.wait_for_timeout(250)
    page.touchscreen.tap(cx + 40, cy - 200); page.wait_for_timeout(250)
    inter = state(page, "(() => { const m = new Map(); for (const id of s.project.network.lineOrder) for (const sid of new Set(s.project.network.lines[id].stationIds)) m.set(sid, (m.get(sid)||0)+1); return [...m.values()].filter(c=>c>1).length; })()")
    print("interchanges:", inter); assert inter == 1
    page.tap("text=Done")
    # tap a station -> peek summary -> open edit sheet -> rename with keyboard
    sid = state(page, "s.project.network.lines[s.project.network.lineOrder[0]].stationIds[0]")
    x, y = project(page, state(page, f"s.project.network.stations['{sid}'].coord"))
    page.touchscreen.tap(x, y); page.wait_for_timeout(300)
    assert state(page, "s.selection?.id") == sid
    page.screenshot(path=f"{SHOTS}/{tag}_5_peek.png")
    page.tap("text=tap to edit"); page.wait_for_timeout(300)
    page.tap("#st-name"); page.fill("#st-name", "Üsküdar Meydan"); page.wait_for_timeout(100)
    assert state(page, f"s.project.network.stations['{sid}'].name") == "Üsküdar Meydan"
    page.screenshot(path=f"{SHOTS}/{tag}_6_edit.png")
    # collapse the sheet via the toolbar Panel button
    page.tap("nav[aria-label='Tools'] >> text=Panel"); page.wait_for_timeout(250)
    # long-press drag in select mode
    c0 = state(page, f"s.project.network.stations['{sid}'].coord")
    x, y = project(page, c0)
    touch_drag(cdp, page, x, y, x + 40, y + 50, hold_ms=550)
    c1 = state(page, f"s.project.network.stations['{sid}'].coord")
    print("long-press drag:", c0, c1); assert c0 != c1
    # a quick swipe from a station in select mode should pan the map, not move the station
    center0 = page.evaluate("window.__metroverseMap.getCenter().toArray()")
    x, y = project(page, c1)
    touch_drag(cdp, page, x, y, x - 60, y - 30, hold_ms=0)
    c2 = state(page, f"s.project.network.stations['{sid}'].coord")
    center1 = page.evaluate("window.__metroverseMap.getCenter().toArray()")
    print("swipe pans:", center0 != center1, "station unchanged:", c1 == c2); assert c1 == c2 and center0 != center1
    # move tool: immediate drag
    page.tap("nav[aria-label='Tools'] >> text=Move")
    x, y = project(page, c2)
    touch_drag(cdp, page, x, y, x + 30, y - 30)
    c3 = state(page, f"s.project.network.stations['{sid}'].coord")
    print("move tool drag:", c2 != c3); assert c2 != c3
    # undo restores, redo re-applies
    page.tap("[aria-label='Undo']"); c4 = state(page, f"s.project.network.stations['{sid}'].coord")
    assert c4 == c2, (c4, c2)
    page.tap("[aria-label='Redo']")
    # delete tool with confirmation
    page.tap("nav[aria-label='Tools'] >> text=Delete")
    x, y = project(page, c3); page.touchscreen.tap(x, y)
    page.wait_for_selector("text=Delete station")
    page.screenshot(path=f"{SHOTS}/{tag}_7_confirm.png")
    page.tap("button:has-text('Delete station')"); page.wait_for_timeout(200)
    assert state(page, f"!!s.project.network.stations['{sid}']") is False
    # station tool: tap empty map
    page.tap("nav[aria-label='Tools'] >> text=Station")
    before = state(page, "Object.keys(s.project.network.stations).length")
    page.touchscreen.tap(cx + 100, cy + 150); page.wait_for_timeout(250)
    assert state(page, "Object.keys(s.project.network.stations).length") == before + 1
    # pinch zoom
    z0 = page.evaluate("window.__metroverseMap.getZoom()")
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": cx - 20, "y": cy, "id": 1}, {"x": cx + 20, "y": cy, "id": 2}]})
    for i in range(1, 11):
        cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": cx - 20 - 8 * i, "y": cy, "id": 1}, {"x": cx + 20 + 8 * i, "y": cy, "id": 2}]}); page.wait_for_timeout(16)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []}); page.wait_for_timeout(600)
    z1 = page.evaluate("window.__metroverseMap.getZoom()")
    print("pinch zoom:", round(z0, 2), "->", round(z1, 2)); assert z1 > z0 + 0.3
    # lists in the sheet
    page.tap("nav[aria-label='Tools'] >> text=Select")
    page.tap("nav[aria-label='Tools'] >> text=Panel"); page.wait_for_timeout(250)
    page.tap("role=tab[name='Lines']"); page.wait_for_timeout(200)
    page.screenshot(path=f"{SHOTS}/{tag}_8_lines.png")
    page.tap("role=tab[name='Stats']"); page.wait_for_timeout(200)
    page.screenshot(path=f"{SHOTS}/{tag}_9_stats.png")
    scroll = page.evaluate("[document.scrollingElement.scrollTop, document.body.scrollHeight <= innerHeight + 1, document.documentElement.scrollWidth <= innerWidth]")
    print("no page scroll/overflow:", scroll); assert scroll[0] == 0 and scroll[1] and scroll[2]
    b.close()
print("\n".join(errors) or "no console errors")
print("MOBILE OK", W, H)
