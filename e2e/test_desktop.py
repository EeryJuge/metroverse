from common import *
errors = []
with sync_playwright() as p:
    b = launch(p)
    ctx = b.new_context(viewport={"width": 1366, "height": 768}, device_scale_factor=1)
    mock(ctx)
    page = ctx.new_page(); collect_errors(page, errors)
    page.goto(BASE); page.wait_for_selector("text=METROVERSE")
    page.screenshot(path=f"{SHOTS}/d1_home.png")
    # --- Mode A: import existing network
    page.click("text=New project"); page.click("button:has-text('İstanbul')")
    page.click("text=Import and start")
    wait_map(page)
    n = state(page, "({lines: s.project.network.lineOrder.length, st: Object.keys(s.project.network.stations).length, snap: !!s.project.originalNetworkSnapshot, warn: s.project.importReport.warnings.map(w=>w.message)})")
    print("imported:", n)
    assert n["lines"] == 3 and n["snap"]
    # zoom to Mecidiyeköy area
    page.evaluate("window.__mvFly = true")
    page.click("[aria-label='Show whole network']"); page.wait_for_timeout(1500)
    page.screenshot(path=f"{SHOTS}/d2_imported.png")
    status = page.inner_text(".panel.absolute.bottom-3")
    print("status bar:", status)
    assert "1 interchanges" in status or "interchanges" in status
    inter = state(page, "(() => { const m = new Map(); for (const id of s.project.network.lineOrder) for (const sid of new Set(s.project.network.lines[id].stationIds)) m.set(sid, (m.get(sid)||0)+1); return [...m.entries()].filter(([,c])=>c>1).map(([id])=>s.project.network.stations[id].name); })()")
    print("interchanges:", inter)
    assert inter == []  # lines keep separate stations
    assert "1 interchanges" in status  # ...linked by a walking transfer
    # --- draw a new line with mouse; finish on an existing station (interchange)
    canvas = page.locator(".maplibregl-canvas")
    box = canvas.bounding_box()
    tgt = page.evaluate("(() => { const s = window.__metroverse.getState(); const st = Object.values(s.project.network.stations).find(x=>x.name==='Taksim'); return st.coord; })()")
    # project station to pixels via maplibre: find map instance through DOM is not public; compute with the fit: use helper on window
    page.click("button[title^='New line']")
    assert state(page, "s.tool") == "draw"
    cx, cy = box["x"] + box["width"]/2, box["y"] + box["height"]/2
    page.mouse.click(cx - 250, cy - 120); page.wait_for_timeout(200)
    page.mouse.click(cx - 180, cy - 60); page.wait_for_timeout(200)
    page.mouse.click(cx - 110, cy - 90); page.wait_for_timeout(200)
    ln = state(page, "s.project.network.lines[s.activeLineId]")
    print("new line stations:", len(ln["stationIds"]))
    assert len(ln["stationIds"]) == 3
    page.screenshot(path=f"{SHOTS}/d3_drawing.png")
    page.click("text=Done")
    assert state(page, "s.tool") == "select"
    # --- undo / redo
    before = state(page, "Object.keys(s.project.network.stations).length")
    page.keyboard.press("Control+z"); after_undo = state(page, "Object.keys(s.project.network.stations).length")
    page.keyboard.press("Control+Shift+z"); after_redo = state(page, "Object.keys(s.project.network.stations).length")
    print("undo/redo stations:", before, after_undo, after_redo)
    assert after_undo == before - 1 and after_redo == before
    # --- select station by clicking it, rename in properties panel
    page.mouse.click(cx - 180, cy - 60); page.wait_for_timeout(300)
    sel = state(page, "s.selection")
    print("selection:", sel)
    assert sel and sel["kind"] == "station"
    page.fill("#st-name", "Beşiktaş Yeni"); page.wait_for_timeout(200)
    assert state(page, f"s.project.network.stations['{sel['id']}'].name") == "Beşiktaş Yeni"
    page.screenshot(path=f"{SHOTS}/d4_props.png")
    # --- drag the station with the mouse
    c0 = state(page, f"s.project.network.stations['{sel['id']}'].coord")
    page.mouse.move(cx - 180, cy - 60); page.mouse.down(); page.mouse.move(cx - 150, cy - 30, steps=8); page.mouse.up()
    page.wait_for_timeout(200)
    c1 = state(page, f"s.project.network.stations['{sel['id']}'].coord")
    print("drag:", c0, "->", c1)
    assert c0 != c1
    # --- station tool: insert into an existing line segment by clicking on it
    # --- delete tool on the station with confirm
    page.click("button[title^='Delete']")
    page.mouse.click(cx - 150, cy - 30); page.wait_for_selector("text=Delete station")
    page.screenshot(path=f"{SHOTS}/d5_confirm.png")
    page.click("button:has-text('Delete station')"); page.wait_for_timeout(200)
    assert state(page, f"!!s.project.network.stations['{sel['id']}']") is False
    # --- persistence: save, reload, reopen
    page.keyboard.press("Escape")
    page.click("[aria-label='Save']"); page.wait_for_timeout(500)
    counts = state(page, "[s.project.network.lineOrder.length, Object.keys(s.project.network.stations).length, s.project.name]")
    page.reload(); page.wait_for_selector("text=Your projects")
    page.click(f"text={counts[2]}")
    wait_map(page)
    counts2 = state(page, "[s.project.network.lineOrder.length, Object.keys(s.project.network.stations).length, s.project.name]")
    print("persist:", counts, counts2)
    assert counts == counts2
    # --- layers: original reference + dark style
    page.click("role=tab[name='Map & data']"); page.click("text=Dark"); page.click("text=Original OSM network (reference)")
    page.wait_for_timeout(1200)
    page.screenshot(path=f"{SHOTS}/d6_dark_layers.png")
    # --- stats tab
    page.click("role=tab[name='Statistics']"); page.wait_for_timeout(200)
    page.screenshot(path=f"{SHOTS}/d7_stats.png")
    b.close()
print("\n".join(errors) or "no console errors")
print("DESKTOP OK")
