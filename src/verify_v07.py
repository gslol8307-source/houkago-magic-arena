#!/usr/bin/env python3
"""v0.7検証: 照準平滑数値/スティック再スケール/同時押し/命中/三人称/ロール0/横画面/オンライン入口"""
import json, pathlib, subprocess, sys, time, math
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parent.parent
SHOTS=ROOT/"screenshots-v07"; SHOTS.mkdir(exist_ok=True)
PORT=8983
server=subprocess.Popen([sys.executable,"-m","http.server",str(PORT),"--bind","127.0.0.1"],cwd=ROOT/"apps-script",stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
time.sleep(1); errors=[]; R={}
three=pathlib.Path.home()/"workspace/.tmp-capture/three.min.js"
def route(pg):
    pg.route("**/*",lambda r:r.fulfill(path=str(three),content_type="application/javascript") if "three" in r.request.url and r.request.url.endswith(".js") and three.exists() else r.continue_())
try:
  with sync_playwright() as pw:
    b=pw.chromium.launch(args=["--use-gl=swiftshader"])
    ctx=b.new_context(viewport={"width":844,"height":390},has_touch=True,is_mobile=True)
    pg=ctx.new_page(); pg.on("pageerror",lambda e:errors.append(str(e))); route(pg)
    pg.goto(f"http://127.0.0.1:{PORT}/index.html"); pg.wait_for_function("window.__game"); pg.wait_for_timeout(800)
    R["landscape_title"]={"startVisible":pg.evaluate("(()=>{const r=document.getElementById('startBtn').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()"),
      "onlineVisible":pg.evaluate("(()=>{const r=document.getElementById('createRoomBtn').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()"),
      "ver":pg.evaluate("document.getElementById('verTag').textContent")}
    pg.screenshot(path=str(SHOTS/"01-landscape-title.png"))
    pg.evaluate("window.__game.startGame()"); pg.wait_for_timeout(800)
    R["cpu"]={"mode":pg.evaluate("window.__game.G.mode"),"enemies":pg.evaluate("window.__game.enemies().length")}
    # 照準平滑: 目標-0.5radへ75ms/200msでどこまで到達するか
    R["aim_smooth"]=pg.evaluate("""()=>new Promise(res=>{const g=window.__game;g.G.yaw=0;g.G.pitch=0;g.syncAim();
      g.addAim(-0.5,0);const t0=performance.now();let at75=null;
      (function fr(){const el=performance.now()-t0;
        if(at75===null&&el>=75)at75=g.G.yaw;
        if(el<220)requestAnimationFrame(fr);
        else res({target:g.G.yawT,at75:+at75.toFixed(3),pct75:+(-at75/0.5*100).toFixed(1),final:+g.G.yaw.toFixed(3)});})();})""")
    # 照準命中 tps10m/fps10m (直接設定後はsyncAim)
    R["aim"]={}
    for view,dist in [("tps",10),("fps",10)]:
        pg.evaluate(f"""(()=>{{const g=window.__game;g.setView('{view}');g.player.pos.set(0,0,24);g.player.vel.set(0,0,0);
          g.G.yaw=0;g.G.pitch=Math.atan2(1.25-1.62,{dist});g.syncAim();
          const e=g.enemies()[0];e.alive=true;e.hp=100;e.skill=0;e.shootCd=999;e.throwCd=999;e.pos.set(0,0,24-{dist});e.vel.set(0,0,0);
          g.enemies().slice(1).forEach(x=>x.pos.set(25,0,-25));}})()""")
        pg.wait_for_timeout(700); hp0=pg.evaluate("window.__game.enemies()[0].hp")
        pg.evaluate("window.__game.shoot()"); pg.wait_for_timeout(5500)
        hp1=pg.evaluate("window.__game.enemies()[0].hp")
        R["aim"][f"{view}-{dist}m"]={"hpBefore":hp0,"hpAfter":hp1,"hit":hp1<hp0}
    # 3点同時押し+スティック再スケール確認(小さい倒しで小さい入力)
    pg.evaluate("(()=>{const g=window.__game;g.setView('tps');g.player.pos.set(0,0,20);g.G.yaw=0;g.G.pitch=0;g.syncAim()})()")
    pg.wait_for_timeout(500)
    cdp=ctx.new_cdp_session(pg)
    def touch(t,pts): cdp.send("Input.dispatchTouchEvent",{"type":t,"touchPoints":[{"x":x,"y":y,"id":i} for i,(x,y) in enumerate(pts)]})
    # スティックを少しだけ倒す(48px基準で約0.3) -> 再スケールで約0.19になるはず
    touch("touchStart",[(90,300)]); touch("touchMove",[(90,286)]); pg.wait_for_timeout(300)
    R["stick_small"]=pg.evaluate("(()=>{const s=window.__game.stick();return{x:+s.x.toFixed(3),y:+s.y.toFixed(3),sy:+s.sy.toFixed(3)}})()")
    touch("touchEnd",[]); pg.wait_for_timeout(200)
    y0=pg.evaluate("window.__game.G.yaw"); s0=pg.evaluate("window.__game.G.shots")
    p0=pg.evaluate("({x:window.__game.player.pos.x,z:window.__game.player.pos.z})")
    touch("touchStart",[(90,300),(760,300),(500,170)])
    for i in range(1,9):
        touch("touchMove",[(90,255),(760+i*5,300),(500+i*13,170)]); pg.wait_for_timeout(90)
    pg.wait_for_timeout(400)
    p1=pg.evaluate("({x:window.__game.player.pos.x,z:window.__game.player.pos.z})")
    R["touch3"]={"moved":round(math.hypot(p1["x"]-p0["x"],p1["z"]-p0["z"]),2),
      "shots":pg.evaluate("window.__game.G.shots")-s0,
      "yawDelta":round(pg.evaluate("window.__game.G.yaw")-y0,3),
      "rollDeg":pg.evaluate("+(window.__game.camera.rotation.z*180/Math.PI).toFixed(2)"),
      "selfVisible":pg.evaluate("window.__game.selfModel().group.visible")}
    pg.screenshot(path=str(SHOTS/"02-landscape-touch3-tps.png")); touch("touchEnd",[])
    ctx.close(); b.close()
finally: server.terminate()
R["errors"]=errors
(SHOTS/"verify-v07-result.json").write_text(json.dumps(R,ensure_ascii=False,indent=1))
print(json.dumps(R,ensure_ascii=False,indent=1))
