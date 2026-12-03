from common import *
errors=[]
with sync_playwright() as p:
    b=launch(p); ctx=b.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True); mock(ctx)
    page=ctx.new_page(); collect_errors(page, errors)
    page.goto(BASE); page.tap("text=New project"); page.tap("button:has-text('İstanbul')")
    page.screenshot(path=f"{SHOTS}/kinds.png")
    page.tap("text=Import and start"); wait_map(page)
    n0=state(page,"s.project.network.lineOrder.length")
    page.tap("nav[aria-label='Tools'] >> text=Panel"); page.tap("role=tab[name='Map']")
    page.tap("button:has-text('Import city')"); page.wait_for_selector("text=Add to my network", timeout=20000)
    page.screenshot(path=f"{SHOTS}/merge.png")
    page.tap("text=Add to my network"); page.wait_for_timeout(400)
    print("lines", n0, "->", state(page,"s.project.network.lineOrder.length"), "stations", state(page,"Object.keys(s.project.network.stations).length"))
    page.tap("[aria-label='Undo']"); print("after undo", state(page,"s.project.network.lineOrder.length"))
print([e for e in errors if 'pageerror' in e] or "no page errors")
