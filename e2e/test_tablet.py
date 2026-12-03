from common import *
import sys
errors = []
W, H = int(sys.argv[1]), int(sys.argv[2])
touch = len(sys.argv) > 3
tag = f"t{W}"
with sync_playwright() as p:
    b = launch(p)
    ctx = b.new_context(viewport={"width": W, "height": H}, device_scale_factor=1, has_touch=touch, is_mobile=False)
    mock(ctx)
    page = ctx.new_page(); collect_errors(page, errors)
    page.goto(BASE); page.wait_for_selector("text=METROVERSE")
    page.screenshot(path=f"{SHOTS}/{tag}_1_home.png")
    click = (lambda sel: page.tap(sel)) if touch else (lambda sel: page.click(sel))
    click("text=New project"); click("button:has-text('İstanbul')"); click("text=Import and start")
    wait_map(page)
    click("[aria-label='Show whole network']"); page.wait_for_timeout(1200)
    page.screenshot(path=f"{SHOTS}/{tag}_2_editor.png")
    # draw a line
    click("button[title^='New line']")
    cx, cy = W / 2, H / 2
    for dx, dy in [(-200, 120), (-120, 160), (-40, 120)]:
        (page.touchscreen.tap if touch else page.mouse.click)(cx + dx, cy + dy); page.wait_for_timeout(250)
    n = state(page, "s.project.network.lines[s.activeLineId].stationIds.length"); print("drawn:", n); assert n == 3
    click("text=Done")
    # select a station on the map -> properties panel opens
    sid = state(page, "s.project.network.lines[s.project.network.lineOrder.at(-1)].stationIds[1]")
    xy = page.evaluate(f"(() => {{ const s = window.__metroverse.getState(); const p = window.__metroverseMap.project(s.project.network.stations['{sid}'].coord); return [p.x, p.y]; }})()")
    (page.touchscreen.tap if touch else page.mouse.click)(xy[0], xy[1]); page.wait_for_timeout(400)
    assert state(page, "s.selection?.id") == sid
    assert page.is_visible("#st-name")
    page.screenshot(path=f"{SHOTS}/{tag}_3_selected.png")
    if W < 1280:
        click("[aria-label='Toggle lines panel']"); page.wait_for_timeout(300)
        page.screenshot(path=f"{SHOTS}/{tag}_4_left.png")
    print("no h-overflow:", page.evaluate("document.documentElement.scrollWidth <= innerWidth"))
    b.close()
print("\n".join(errors) or "no console errors")
print("OK", W, H)
