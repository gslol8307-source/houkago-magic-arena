#!/usr/bin/env python3
"""v1.0追検証: 武器表示/三人称/死亡復活/縦画面/自動軽量化/3点同時押し"""
import json, pathlib, subprocess, sys, time, math
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parent.parent
SHOTS=ROOT/"screenshots-v10"; SHOTS.mkdir(exist_ok=True)
PORT=8995
server=subprocess.Popen([sys.executable,"-m","http.server",str(PORT),"--bind","127.0.0.1"],
    cwd=ROOT/"apps-script",stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
time.sleep(1); errors=[]; R={}
three=pathlib.Path.home()/"workspace/.tmp-capture/three.min.js"
def route(pg):
    pg.route("**/*",lambda r:r.fulfill(path=str(three),content_type="application/javascript")
        if "three" in r.request.url and r.request.url.endswith(".js") and three.exists() else r.continue_())
try:
  with sync_playwright() as pw:
    b=pw.chromium.launch(args=["--use-gl=swiftshader"])
    ctx=b.new_context(viewport={"width":960,"height":540},has_touch=True,is_mobile=True)
    pg=ctx.new_page(); pg.on("pageerror",lambda e:errors.append(str(e))); route(pg)
    pg.goto(f"http://127.0.0.1:{PORT}/index.html"); pg.wait_for_function("window.__game"); pg.wait_for_timeout(1000)
    pg.evaluate("window.__game.startGame()"); pg.wait_for_timeout(800)
    pg.evaluate("(()=>{const g=window.__game;g.setView('fps');g.player.pos.set(0,0,24);g.G.yaw=0;g.G.pitch=0;g.syncAim();g.enemies().forEach((e,i)=>{e.pos.set(-4+i*4,0,8);e.shootCd=999})})()")
    pg.wait_for_timeout(600); pg.screenshot(path=str(SHOTS/"16-user-like-960x540-fps.png"))
    R["vmVisible"]=pg.evaluate("window.__game.vm().visible")
    # 射撃中も武器が見える+反動回復
    pg.evaluate("(()=>{const g=window.__game;for(let i=0;i<5;i++){g.G.fireCd=0;g.shoot()}})()")
    pg.wait_for_timeout(400); pg.screenshot(path=str(SHOTS/"17-fps-firing.png"))
    R["pitchAfterFire"]=pg.evaluate("+window.__game.G.pitch.toFixed(3)")
    pg.wait_for_timeout(2500)
    R["pitchRecovered"]=pg.evaluate("+window.__game.G.pitch.toFixed(3)")
    # 三人称自キャラ
    pg.evaluate("(()=>{const g=window.__game;g.setView('tps');g.player.pos.set(0,0,24);g.G.yaw=0;g.G.pitch=-.05;g.syncAim()})()")
    pg.wait_for_timeout(600); pg.screenshot(path=str(SHOTS/"02-tps-normal.png"))
    R["selfVisible"]=pg.evaluate("window.__game.selfModel().group.visible")
    R["vmHiddenInTps"]=pg.evaluate("!window.__game.vm().visible")
    # 死亡→復活（タイマー短縮）
    pg.evaluate("(()=>{const g=window.__game;g.player.alive=false;g.player.hp=0;g.player.respawn=.05;g.G.pitch=.5;g.syncAim()})()")
    pg.wait_for_timeout(500); pg.screenshot(path=str(SHOTS/"08-tps-death-or-damage.png"))
    try: pg.wait_for_function("window.__game.player.alive",timeout=15000)
    except Exception: pass
    R["respawn"]={"alive":pg.evaluate("window.__game.player.alive"),"hp":pg.evaluate("window.__game.player.hp"),
                  "pitch":pg.evaluate("+window.__game.G.pitch.toFixed(3)")}
    pg.evaluate("window.__game.setView('fps')"); pg.wait_for_timeout(500)
    R["vmAfterRespawn"]=pg.evaluate("window.__game.vm().visible")
    pg.screenshot(path=str(SHOTS/"09-tps-respawn.png"))
    # 自動軽量化: 強制的にレベルを上げて適用できるか
    R["qualityForce"]=pg.evaluate("""(()=>{const g=window.__game;const out=[];
      for(let lv=0;lv<=3;lv++){g.QUALITY.level=lv;g.applyQuality();
        out.push({lv,pr:g.QUALITY.pr[lv],shadow:g.QUALITY.shadow[lv]});}
      g.QUALITY.level=0;g.applyQuality();return out})()""")
    # 3点同時押し (960x540: FIRE中心は右下)
    pg.evaluate("(()=>{const g=window.__game;g.setView('tps');g.player.pos.set(0,0,20);g.G.yaw=0;g.G.pitch=0;g.syncAim()})()")
    pg.wait_for_timeout(400)
    cdp=ctx.new_cdp_session(pg)
    def touch(t,pts): cdp.send("Input.dispatchTouchEvent",{"type":t,"touchPoints":[{"x":x,"y":y,"id":i} for i,(x,y) in enumerate(pts)]})
    y0=pg.evaluate("window.__game.G.yaw"); s0=pg.evaluate("window.__game.G.shots")
    p0=pg.evaluate("({x:window.__game.player.pos.x,z:window.__game.player.pos.z})")
    touch("touchStart",[(90,450),(906,486),(560,240)])
    for i in range(1,9):
        touch("touchMove",[(90,405),(906+i*3,486),(560+i*13,240)]); pg.wait_for_timeout(90)
    pg.wait_for_timeout(300)
    p1=pg.evaluate("({x:window.__game.player.pos.x,z:window.__game.player.pos.z})")
    R["touch3"]={"moved":round(math.hypot(p1["x"]-p0["x"],p1["z"]-p0["z"]),2),
      "shots":pg.evaluate("window.__game.G.shots")-s0,
      "yawDelta":round(pg.evaluate("window.__game.G.yaw")-y0,3),
      "rollDeg":pg.evaluate("+(window.__game.camera.rotation.z*180/Math.PI).toFixed(2)"),
      "selfVisible":pg.evaluate("window.__game.selfModel().group.visible")}
    pg.screenshot(path=str(SHOTS/"04-tps-move-fire-aim.png")); touch("touchEnd",[])
    # 縦画面
    ctx2=b.new_context(viewport={"width":390,"height":844},has_touch=True,is_mobile=True)
    pg2=ctx2.new_page(); pg2.on("pageerror",lambda e:errors.append(str(e))); route(pg2)
    pg2.goto(f"http://127.0.0.1:{PORT}/index.html"); pg2.wait_for_function("window.__game"); pg2.wait_for_timeout(900)
    pg2.evaluate("window.__game.startGame()"); pg2.wait_for_timeout(800)
    pg2.evaluate("(()=>{const g=window.__game;g.setView('fps');g.G.pitch=0;g.syncAim()})()"); pg2.wait_for_timeout(500)
    R["portraitVm"]=pg2.evaluate("window.__game.vm().visible")
    R["portraitButtons"]=pg2.evaluate("""(()=>{const out={};document.querySelectorAll('.tbtn').forEach(el=>{
      const r=el.getBoundingClientRect();if(r.width)out[el.id]=r.left>=-2&&r.top>=-2&&r.right<=innerWidth+2&&r.bottom<=innerHeight+2});return out})()""")
    pg2.screenshot(path=str(SHOTS/"12-play-portrait.png"))
    ctx.close(); ctx2.close(); b.close()
finally: server.terminate()
R["errors"]=errors
(SHOTS/"verify-v10-quick-result.json").write_text(json.dumps(R,ensure_ascii=False,indent=1))
print(json.dumps(R,ensure_ascii=False,indent=1))
