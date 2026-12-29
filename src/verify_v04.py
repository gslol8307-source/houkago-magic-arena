#!/usr/bin/env python3
"""v0.4検証: CPU/必殺/結果/スマホ縦横スクショ、傾き数値、FIRE長押しドラッグ照準+移動3点同時、PCマウス射撃ドラッグ、オンライン入口"""
import json, pathlib, subprocess, sys, time
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = ROOT / "screenshots-v04"; SHOTS.mkdir(exist_ok=True)
PORT = 8976
BASE = f"http://127.0.0.1:{PORT}/index.html?hkServer=http://127.0.0.1:3100"
server = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"],
    cwd=ROOT / "apps-script", stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
errors, R = [], {}
three_local = pathlib.Path.home() / "workspace/.tmp-capture/three.min.js"
def make(browser, w=960, h=540, touch=False):
    ctx = browser.new_context(viewport={"width": w, "height": h}, has_touch=touch, is_mobile=touch)
    def route(r):
        u = r.request.url
        if "three" in u and u.endswith(".js") and three_local.exists():
            r.fulfill(path=str(three_local), content_type="application/javascript")
        else:
            r.continue_()
    ctx.route("**/*", route)
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    return ctx, pg
def open_game(pg):
    pg.goto(BASE); pg.wait_for_function("window.__game", timeout=30000); pg.wait_for_timeout(700)

with sync_playwright() as pw:
    b = pw.chromium.launch(args=["--use-gl=swiftshader"])
    # --- PC CPU ---
    ctx, pg = make(b); open_game(pg)
    pg.screenshot(path=str(SHOTS/"01-title.png"))
    pg.click("#startBtn"); pg.wait_for_timeout(1200)
    pg.screenshot(path=str(SHOTS/"02-cpu-play.png"))
    # 傾き: スティック相当（横移動キー）+射撃中でも rotation.z=0、shake小
    tilt = pg.evaluate("""async()=>{const g=window.__game;let maxZ=0,maxSh=0;
      g.setFiring(true);
      for(let i=0;i<40;i++){await new Promise(r=>setTimeout(r,50));
        maxZ=Math.max(maxZ,Math.abs(g.camera.rotation.z));maxSh=Math.max(maxSh,g.G.shake);}
      g.setFiring(false);
      return {maxRollDeg:+(maxZ*180/Math.PI).toFixed(3),maxShake:+maxSh.toFixed(3),
        fov:g.camera.fov,shots:g.state().shots};}""")
    R["tilt_pc"] = tilt
    # PCマウス: 射撃しながらドラッグで右を向く
    yaw0 = pg.evaluate("window.__game.G.yaw"); shots0 = pg.evaluate("window.__game.state().shots")
    pg.mouse.move(480, 270); pg.mouse.down(); pg.mouse.move(680, 270, steps=12); pg.wait_for_timeout(500)
    yaw1 = pg.evaluate("window.__game.G.yaw"); shots1 = pg.evaluate("window.__game.state().shots")
    pg.mouse.up()
    R["mouse_fire_drag"] = {"yawDelta": round(yaw1-yaw0,3), "shotsDelta": shots1-shots0,
                            "rightTurn": yaw1 < yaw0}
    # 必殺
    pg.evaluate("(()=>{const g=window.__game;g.addGauge(100);g.castUlt();})()")
    pg.wait_for_timeout(1600); pg.screenshot(path=str(SHOTS/"03-ult.png"))
    pg.wait_for_timeout(2500)
    R["after_ult"] = pg.evaluate("window.__game.state()")
    pg.evaluate("window.__game.endGame(true)"); pg.wait_for_timeout(500)
    pg.screenshot(path=str(SHOTS/"04-result.png"))
    ctx.close()
    # --- スマホ横: 3点同時（スティック前進+FIRE長押し+照準ドラッグ）+FIRE指ドラッグ ---
    ctx, pg = make(b, 844, 390, touch=True); open_game(pg)
    pg.tap("#startBtn"); pg.wait_for_timeout(1000)
    pg.screenshot(path=str(SHOTS/"05-mobile-landscape.png"))
    cdp = ctx.new_cdp_session(pg)
    def touch(typ, pts):
        cdp.send("Input.dispatchTouchEvent", {"type": typ,
            "touchPoints": [{"x": x, "y": y, "id": i} for x, y, i in pts]})
    before = pg.evaluate("(()=>{const g=window.__game,s=g.state();return{yaw:g.G.yaw,shots:s.shots,z:s.pos.z,x:s.pos.x}})()")
    # id1=スティック(左,上へ), id2=FIREボタン上, id3=照準(右側空き)
    fire = pg.evaluate("(()=>{const r=document.getElementById('btnFire').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()")
    touch("touchStart", [(120, 300, 1), (fire["x"], fire["y"], 2), (560, 150, 3)])
    for i in range(1, 11):
        touch("touchMove", [(120, 300-i*5, 1), (fire["x"], fire["y"], 2), (560+i*14, 150, 3)])
        pg.wait_for_timeout(90)
    mid = pg.evaluate("(()=>{const g=window.__game,s=g.state();return{yaw:g.G.yaw,shots:s.shots,z:s.pos.z,x:s.pos.x,firing:g.firing(),roll:g.camera.rotation.z}})()")
    # 照準指を離し、FIRE指自体をドラッグして照準が動くか
    touch("touchEnd", [(120, 250, 1), (700, 150, 3)])
    yaw_a = pg.evaluate("window.__game.G.yaw"); shots_a = pg.evaluate("window.__game.state().shots")
    for i in range(1, 9):
        touch("touchMove", [(fire["x"]+i*12, fire["y"], 2)]); pg.wait_for_timeout(80)
    yaw_b = pg.evaluate("window.__game.G.yaw"); shots_b = pg.evaluate("window.__game.state().shots")
    touch("touchEnd", [(fire["x"]+96, fire["y"], 2)])
    R["touch_3point"] = {"before": before, "mid": mid,
        "yawDelta": round(mid["yaw"]-before["yaw"],3), "shotsDelta": mid["shots"]-before["shots"],
        "moved": round(abs(mid["z"]-before["z"])+abs(mid["x"]-before["x"]),2),
        "rightTurn": mid["yaw"] < before["yaw"]}
    R["fire_finger_drag"] = {"yawDelta": round(yaw_b-yaw_a,3), "shotsDelta": shots_b-shots_a,
                             "rightTurn": yaw_b < yaw_a}
    pg.screenshot(path=str(SHOTS/"06-mobile-after-touch.png"))
    ctx.close()
    # --- スマホ縦 ---
    ctx, pg = make(b, 390, 844, touch=True); open_game(pg)
    pg.screenshot(path=str(SHOTS/"07-mobile-portrait-title.png"))
    pg.tap("#startBtn"); pg.wait_for_timeout(1000)
    btns = pg.evaluate("""()=>{const out={};for(const id of ['btnFire','btnMelee','btnThrow','btnJump','btnDash','btnUlt','stickBase']){
      const r=document.getElementById(id).getBoundingClientRect();
      out[id]={x:Math.round(r.x),y:Math.round(r.y),r:Math.round(r.right),b:Math.round(r.bottom),
        inside:r.x>=0&&r.y>=0&&r.right<=innerWidth&&r.bottom<=innerHeight};}return out}""")
    R["portrait_buttons"] = btns
    R["portrait_fov"] = pg.evaluate("window.__game.camera.fov")
    pg.screenshot(path=str(SHOTS/"08-mobile-portrait-play.png"))
    ctx.close(); b.close()
server.terminate()
R["js_errors"] = errors
print(json.dumps(R, ensure_ascii=False, indent=1))
(SHOTS/"verify-v04-result.json").write_text(json.dumps(R, ensure_ascii=False, indent=1))
