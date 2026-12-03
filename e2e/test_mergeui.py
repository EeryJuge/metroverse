from common import *
errors=[]
with sync_playwright() as p:
    b=launch(p); ctx=b.new_context(viewport={"width":390,"height":844},is_mobile=True,has_touch=True); mock(ctx)
    page=ctx.new_page(); collect_errors(page, errors)
    page.goto(BASE); page.tap("text=New project"); page.tap("button:has-text('İstanbul')"); page.tap("text=Import and start"); wait_map(page)
    sid = state(page, "Object.values(s.project.network.stations).find(x=>x.name==='Fulya').id")
    page.evaluate(f"window.__metroverse.getState().select({{kind:'station', id:'{sid}'}})"); page.wait_for_timeout(300)
    page.tap("text=tap to edit"); page.wait_for_timeout(300)
    page.locator("text=Nearby stations").scroll_into_view_if_needed()
    page.screenshot(path=f"{SHOTS}/nearby.png")
    page.locator("button:has-text('Merge')").first.tap(); page.tap("button:has-text('Merge') >> nth=-1"); page.wait_for_timeout(300)
    print("interchange lines at Fulya:", state(page, f"s.project.network.lineOrder.filter(id => s.project.network.lines[id].stationIds.includes('{sid}')).length"))
print([e for e in errors if 'pageerror' in e] or "no page errors")
