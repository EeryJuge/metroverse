from common import *
REAL = open(os.environ.get('MV_REAL_OSM','osm.json'),'rb').read()
errors=[]
views = {"all":([28.98,41.03],10.6),"aksaray":([28.952,41.012],15.2),"yenikapi":([28.951,41.004],15.3),"uskudar":([29.015,41.025],14.6),"kadikoy":([29.027,40.99],15.0),"mecidiyekoy":([28.998,41.066],14.8)}
with sync_playwright() as p:
    b=launch(p); ctx=b.new_context(viewport={"width":1366,"height":900},device_scale_factor=1)
    ctx.route("**/api/interpreter", lambda r: r.fulfill(status=200, body=REAL, content_type="application/json"))
    page=ctx.new_page(); collect_errors(page, errors)
    page.goto(BASE); page.click("text=New project"); page.click("button:has-text('İstanbul')"); page.click("text=Import and start"); wait_map(page)
    page.click("[aria-label='Hide panel'] >> nth=-1"); page.click("[aria-label='Show panel']") if False else None
    print(state(page,"[s.project.network.lineOrder.length, Object.keys(s.project.network.stations).length, s.project.importReport.warnings.length]"))
    for k,(c,z) in views.items():
        page.evaluate(f"window.__metroverseMap.jumpTo({{center:{c}, zoom:{z}}})"); page.wait_for_timeout(3500)
        page.screenshot(path=f"{SHOTS}/real_{k}.png")
print([e for e in errors if 'pageerror' in e] or 'no page errors')
