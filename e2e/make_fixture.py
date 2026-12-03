import json, math
els = []; nid = [1000]; wid = [5000]; rid = [9000]
def node(lon, lat, tags=None):
    nid[0]+=1; els.append({"type":"node","id":nid[0],"lon":lon,"lat":lat,**({"tags":tags} if tags else {})}); return nid[0]
def way(pts):
    wid[0]+=1; els.append({"type":"way","id":wid[0],"tags":{"railway":"subway"},"geometry":[{"lon":a,"lat":b} for a,b in pts]}); return wid[0]
def line(ref, name, colour, stations, kind="subway"):
    stops=[node(lo+0.0002, la, {"name":n,"public_transport":"stop_position"}) for n,lo,la in stations]
    ways=[]
    for (n1,a1,b1),(n2,a2,b2) in zip(stations, stations[1:]):
        mx,my=(a1+a2)/2,(b1+b2)/2; dx,dy=a2-a1,b2-b1
        ways.append(way([(a1+0.0002,b1),(mx+dy*0.12+0.0002,my-dx*0.12),(a2+0.0002,b2)]))
    def rel(order_stops, order_ways, nm):
        rid[0]+=1
        els.append({"type":"relation","id":rid[0],"tags":{"type":"route","route":kind,"ref":ref,"name":nm},
          "members":[{"type":"node","ref":s,"role":"stop"} for s in order_stops]+[{"type":"way","ref":w,"role":""} for w in order_ways]})
        return rid[0]
    r1=rel(stops,ways,f"{ref}: {stations[0][0]} => {stations[-1][0]}")
    r2=rel(stops[::-1],ways[::-1],f"{ref}: {stations[-1][0]} => {stations[0][0]}")
    rid[0]+=1
    t={"type":"route_master","route_master":kind,"ref":ref,"name":name}
    if colour: t["colour"]=colour
    els.append({"type":"relation","id":rid[0],"tags":t,"members":[{"type":"relation","ref":r1,"role":""},{"type":"relation","ref":r2,"role":""}]})
M2=[("Yenikapı",28.951,41.004),("Vezneciler",28.958,41.012),("Haliç",28.966,41.023),("Şişhane",28.975,41.029),("Taksim",28.986,41.037),("Osmanbey",28.987,41.050),("Şişli-Mecidiyeköy",28.995,41.064),("Gayrettepe",29.008,41.068),("Levent",29.011,41.080),("4.Levent",29.008,41.087),("Sanayi Mahallesi",29.000,41.096),("Hacıosman",29.032,41.122)]
M7=[("Kabataş",29.006,41.034),("Yıldız",29.007,41.046),("Fulya",29.000,41.055),("Mecidiyeköy",28.9952,41.0643),("Çağlayan",28.982,41.068),("Kağıthane",28.973,41.080),("Nurtepe",28.965,41.090)]
M4=[("Kadıköy",29.024,40.991),("Ayrılık Çeşmesi",29.031,41.000),("Acıbadem",29.044,41.003),("Ünalan",29.058,41.000),("Göztepe",29.067,40.993),("Yenisahra",29.090,40.986),("Kozyatağı",29.100,40.977),("Bostancı",29.106,40.966),("Küçükyalı",29.118,40.950),("Maltepe",29.131,40.937),("Kartal",29.185,40.909)]
line("M2","M2 Yenikapı–Hacıosman","#00a05a",M2)
line("M7","M7 Kabataş–Mahmutbey","#f4a7c6",M7)
line("M4","M4 Kadıköy–Tavşantepe","#e0479e",M4)
node(28.9953,41.0641,{"railway":"station","station":"subway","name":"Şişli-Mecidiyeköy"})
json.dump({"version":0.6,"elements":els},open("overpass.json","w"),ensure_ascii=False)
json.dump([{"place_id":1,"osm_type":"relation","osm_id":223474,"name":"Kadıköy","display_name":"Kadıköy, İstanbul, Türkiye","lat":"40.99","lon":"29.03","boundingbox":["40.96","41.01","29.01","29.10"],"addresstype":"district"}],open("nominatim.json","w"),ensure_ascii=False)
print(len(els))
