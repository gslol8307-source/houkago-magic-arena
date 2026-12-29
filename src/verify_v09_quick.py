import pathlib, subprocess, sys, time, json
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parent.parent
SHOTS=ROOT/"screenshots-v09"; PORT=8991
server=subprocess.Popen([sys.executable,"-m","http.server",str(PORT),"--bind","127.0.0.1"],cwd=ROOT/"apps-script",stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
time.sleep(1); errors=[]
three=pathlib.Path.home()/"workspace/.tmp-capture/three.min.js"
try:
  with sync_playwright() as pw:
    b=pw.chromium.launch(args=["--use-gl=swiftshader"])
    ctx=b.new_context(viewport={"width":844,"height":390},has_touch=True,is_mobile=True)
    pg=ctx.new_page(); pg.on("pageerror",lambda e:errors.append(str(e)))
    pg.route("**/*",lambda r:r.fulfill(path=str(three),content_type="application/javascript") if "three" in r.request.url and r.request.url.endswith(".js") and three.exists() else r.continue_())
    pg.goto(f"http://127.0.0.1:{PORT}/index.html"); pg.wait_for_function("window.__game"); pg.wait_for_timeout(1500)
    pg.screenshot(path=str(SHOTS/"01-title-landscape.png"))
    pg.evaluate("window.__game.startGame()"); pg.wait_for_timeout(800)
    pg.evaluate("(()=>{const g=window.__game;g.setView('tps');g.player.pos.set(0,0,24);g.G.yaw=0;g.G.pitch=-.06;g.syncAim()})()")
    pg.wait_for_timeout(700); pg.screenshot(path=str(SHOTS/"02-tps-normal.png"))
    pg.evaluate("window.__game.setView('fps')"); pg.wait_for_timeout(600)
    pg.screenshot(path=str(SHOTS/"03-fps-normal.png"))
    # enemy closeup front
    pg.evaluate("(()=>{const g=window.__game;g.setView('tps');g.player.pos.set(0,0,10);g.G.yaw=0;g.G.pitch=-.04;g.syncAim();const e=g.enemies()[0];e.alive=true;e.hp=100;e.shootCd=999;e.pos.set(-1.6,0,4);e.group.rotation.y=Math.PI;g.enemies().slice(1).forEach((x,i)=>x.pos.set(2+i*2.4,0,3))})()")
    pg.wait_for_timeout(700); pg.screenshot(path=str(SHOTS/"15-characters-close.png"))
    # respawn check with time acceleration via direct timer
    pg.evaluate("(()=>{const g=window.__game;g.player.alive=false;g.player.hp=0;g.player.respawn=2.6})()"); pg.wait_for_timeout(400)
    dead=pg.evaluate("window.__game.player.alive")
    pg.evaluate("window.__game.player.respawn=.05"); pg.wait_for_timeout(2500)
    print(json.dumps({"errors":errors,"deadAlive":dead,"respawnAlive":pg.evaluate("window.__game.player.alive"),"hp":pg.evaluate("window.__game.player.hp")}))
    b.close()
finally:
  server.terminate()
