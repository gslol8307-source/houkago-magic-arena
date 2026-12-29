#!/usr/bin/env python3
"""v0.8オンライン検証: ローカルNEONサーバー(3100)+ブラウザ2つで作成→参加→開始→ダメージ"""
import json, pathlib, subprocess, sys, time, os, signal
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parent.parent
SHOTS=ROOT/"screenshots-v09"; SHOTS.mkdir(exist_ok=True)
PORT=8990
static=subprocess.Popen([sys.executable,"-m","http.server",str(PORT),"--bind","127.0.0.1"],
    cwd=ROOT/"apps-script",stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
env=dict(os.environ,PORT="3100")
neon=subprocess.Popen(["node","server.js"],cwd=pathlib.Path.home()/"workspace/web-toilet-td",
    env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
time.sleep(3); errors=[]; R={}
three=pathlib.Path.home()/"workspace/.tmp-capture/three.min.js"
BASE=f"http://127.0.0.1:{PORT}/index.html?hkServer=http://127.0.0.1:3100"
def make(b):
    ctx=b.new_context(viewport={"width":844,"height":390},has_touch=True,is_mobile=True)
    ctx.route("**/*",lambda r:r.fulfill(path=str(three),content_type="application/javascript")
        if "three" in r.request.url and r.request.url.endswith(".js") and three.exists() else r.continue_())
    pg=ctx.new_page(); pg.on("pageerror",lambda e:errors.append(str(e)))
    pg.goto(BASE); pg.wait_for_function("window.__game && window.__game.net",timeout=30000)
    pg.wait_for_timeout(700); return ctx,pg
def net(pg): return pg.evaluate("window.__game.net.state()")
def wait(pg,expr,timeout=30000):
    pg.wait_for_function(f"(()=>{{const s=window.__game.net.state();return {expr};}})()",timeout=timeout)
try:
  with sync_playwright() as pw:
    b=pw.chromium.launch(args=["--use-gl=swiftshader","--enable-unsafe-swiftshader"])
    _,host=make(b); _,guest=make(b)
    host.fill("#nameInput","う"); guest.fill("#nameInput","へろ")
    host.click("#createRoomBtn"); wait(host,"s.transport==='ws' && s.code")
    code=net(host)["code"]; R["code"]=code
    guest.fill("#codeInput",code); guest.click("#joinRoomBtn")
    wait(guest,"s.transport==='ws' && s.phase==='lobby'"); wait(host,"s.players.length===2")
    host.screenshot(path=str(SHOTS/"13-lobby-online.png"))
    host.click("#lobbyStartBtn"); wait(host,"s.phase==='playing'"); wait(guest,"s.phase==='playing'")
    R["transport"]=[net(host)["transport"],net(guest)["transport"]]
    host.evaluate("(()=>{const g=window.__game;g.player.pos.set(0,0,3);g.G.yaw=0;g.G.pitch=0;g.syncAim()})()")
    guest.evaluate("(()=>{const g=window.__game;g.player.pos.set(0,0,-3);g.G.yaw=Math.PI;g.G.pitch=0;g.syncAim()})()")
    for _ in range(40):
        ps=net(host)["players"]
        if len(ps)>=2 and abs(ps[0]["z"]-3)<1.5 and abs(ps[1]["z"]+3)<1.5: break
        host.wait_for_timeout(500)
    host.evaluate("window.__game.setFiring(true)")
    hp=100
    for _ in range(60):
        host.wait_for_timeout(500); hp=guest.evaluate("window.__game.state().hp")
        if hp<100: break
    host.evaluate("window.__game.setFiring(false)")
    R["guestHpAfterShots"]=hp
    host.screenshot(path=str(SHOTS/"14-play-online.png"))
    b.close()
finally:
    static.terminate(); neon.terminate()
R["errors"]=errors
(SHOTS/"verify-v08-online-result.json").write_text(json.dumps(R,ensure_ascii=False,indent=1))
print(json.dumps(R,ensure_ascii=False,indent=1))
