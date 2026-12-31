#!/usr/bin/env python3
"""v1.0検証: 状態マトリクス撮影/同時押し/命中近中遠/三人称自キャラ/ロール0/CPU/エラー0"""
import json, pathlib, subprocess, sys, time, math
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parent.parent
SHOTS=ROOT/"screenshots-v10"; SHOTS.mkdir(exist_ok=True)
PORT=8993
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
    ctx=b.new_context(viewport={"width":844,"height":390},has_touch=True,is_mobile=True)
    pg=ctx.new_page(); pg.on("pageerror",lambda e:errors.append(str(e))); route(pg)
    pg.goto(f"http://127.0.0.1:{PORT}/index.html"); pg.wait_for_function("window.__game"); pg.wait_for_timeout(1200)
    R["ver"]=pg.evaluate("document.getElementById('verTag').textContent")
    pg.screenshot(path=str(SHOTS/"01-title-landscape.png"))
    pg.evaluate("window.__game.startGame()"); pg.wait_for_timeout(900)
    # 三人称 通常
    pg.evaluate("(()=>{const g=window.__game;g.setView('tps');g.player.pos.set(0,0,24);g.G.yaw=0;g.G.pitch=-.06;g.syncAim()})()")
    pg.wait_for_timeout(700); pg.screenshot(path=str(SHOTS/"02-tps-normal.png"))
    R["selfVisible"]=pg.evaluate("window.__game.selfModel().group.visible")
    # 一人称 通常
    pg.evaluate("window.__game.setView('fps')"); pg.wait_for_timeout(600)
    pg.screenshot(path=str(SHOTS/"03-fps-normal.png"))
    R["vmVisible"]=pg.evaluate("window.__game.vm().visible")
    R["vmArmLocal"]=pg.evaluate("(()=>{const a=window.__game.vm().userData.arm.position;return [a.x,a.y,a.z]})()")
    R["quality"]=pg.evaluate("({level:window.__game.QUALITY.level,pr:window.__game.QUALITY.pr,shadow:window.__game.QUALITY.shadow})")
    R["pitchClamp"]=pg.evaluate("(()=>{const g=window.__game;g.G.pitchT=9;g.G.pitch=9;return new Promise(r=>setTimeout(()=>r({pitch:g.G.pitch,pitchT:g.G.pitchT}),600))})()")
    pg.evaluate("(()=>{const g=window.__game;g.G.pitch=0;g.syncAim()})()"); pg.wait_for_timeout(400)
    R["buttons"]=pg.evaluate("""(()=>{const out={};document.querySelectorAll('.tbtn,#stickBase,#weaponBox').forEach(el=>{
      const r=el.getBoundingClientRect();const cs=getComputedStyle(el);
      out[el.id]={w:Math.round(r.width),h:Math.round(r.height),display:cs.display,
        in:r.left>=-2&&r.top>=-2&&r.right<=innerWidth+2&&r.bottom<=innerHeight+2}});return out})()""")
    # ユーザースクショ相当: 高さ540の横画面でもコンパクト配置になるか
    ctx3=b.new_context(viewport={"width":960,"height":540},has_touch=True,is_mobile=True)
    pg3=ctx3.new_page(); pg3.on("pageerror",lambda e:errors.append(str(e))); route(pg3)
    pg3.goto(f"http://127.0.0.1:{PORT}/index.html"); pg3.wait_for_function("window.__game"); pg3.wait_for_timeout(1000)
    pg3.evaluate("window.__game.startGame()"); pg3.wait_for_timeout(900)
    pg3.evaluate("(()=>{const g=window.__game;g.setView('fps');g.player.pos.set(0,0,24);g.G.yaw=0;g.G.pitch=0;g.syncAim()})()")
    pg3.wait_for_timeout(600); pg3.screenshot(path=str(SHOTS/"16-user-like-960x540-fps.png"))
    R["userLikeButtons"]=pg3.evaluate("""(()=>{const out={};document.querySelectorAll('.tbtn,#stickBase,#weaponBox').forEach(el=>{
      const r=el.getBoundingClientRect();out[el.id]={w:Math.round(r.width),display:getComputedStyle(el).display}});return out})()""")
    R["userLikeVm"]=pg3.evaluate("window.__game.vm().visible")
    ctx3.close()
    # 命中 近/中/遠 x 一人称/三人称
    R["aim"]={}
    for view in ["fps","tps"]:
      for dist in [4,10,20]:
        pg.evaluate(f"""(()=>{{const g=window.__game;g.setView('{view}');g.player.pos.set(0,0,24);g.player.vel.set(0,0,0);
          g.G.yaw=0;g.G.pitch=Math.atan2(1.25-1.62,{dist});g.syncAim();
          const e=g.enemies()[0];e.alive=true;e.hp=100;e.skill=0;e.shootCd=999;e.throwCd=999;e.pos.set(0,0,24-{dist});e.vel.set(0,0,0);
          g.enemies().slice(1).forEach(x=>x.pos.set(25,0,-25));}})()""")
        pg.wait_for_timeout(650); hp0=pg.evaluate("window.__game.enemies()[0].hp")
        pg.evaluate("window.__game.shoot()")
        try: pg.wait_for_function("window.__game.enemies()[0].hp<100",timeout=9000)
        except Exception: pass
        hp1=pg.evaluate("window.__game.enemies()[0].hp")
        R["aim"][f"{view}-{dist}m"]={"before":hp0,"after":hp1,"hit":hp1<hp0}
    # 移動+射撃+照準 3点同時押し
    pg.evaluate("(()=>{const g=window.__game;g.setView('tps');g.player.pos.set(0,0,20);g.G.yaw=0;g.G.pitch=0;g.syncAim()})()")
    pg.wait_for_timeout(500)
    cdp=ctx.new_cdp_session(pg)
    def touch(t,pts): cdp.send("Input.dispatchTouchEvent",{"type":t,"touchPoints":[{"x":x,"y":y,"id":i} for i,(x,y) in enumerate(pts)]})
    y0=pg.evaluate("window.__game.G.yaw"); s0=pg.evaluate("window.__game.G.shots")
    p0=pg.evaluate("({x:window.__game.player.pos.x,z:window.__game.player.pos.z})")
    touch("touchStart",[(90,300),(790,336),(500,170)])
    for i in range(1,9):
        touch("touchMove",[(90,255),(790+i*3,336),(500+i*13,170)]); pg.wait_for_timeout(90)
    pg.wait_for_timeout(300)
    p1=pg.evaluate("({x:window.__game.player.pos.x,z:window.__game.player.pos.z})")
    R["touch3"]={"moved":round(math.hypot(p1["x"]-p0["x"],p1["z"]-p0["z"]),2),
      "shots":pg.evaluate("window.__game.G.shots")-s0,
      "yawDelta":round(pg.evaluate("window.__game.G.yaw")-y0,3),
      "rollDeg":pg.evaluate("+(window.__game.camera.rotation.z*180/Math.PI).toFixed(2)"),
      "selfVisible":pg.evaluate("window.__game.selfModel().group.visible")}
    pg.screenshot(path=str(SHOTS/"04-tps-move-fire-aim.png")); touch("touchEnd",[])
    # ダッシュ/格闘/投げ/必殺/死亡/リスポーン
    pg.evaluate("(()=>{const g=window.__game;g.setView('fps');g.player.pos.set(0,0,18);g.G.yaw=0;g.G.pitch=0;g.syncAim();g.addGauge(100)})()")
    pg.wait_for_timeout(400); pg.evaluate("window.__game.castUlt()"); pg.wait_for_timeout(900)
    pg.screenshot(path=str(SHOTS/"05-fps-ult.png"))
    pg.wait_for_timeout(2600)
    pg.evaluate("window.__game.throwItem()"); pg.wait_for_timeout(500)
    pg.screenshot(path=str(SHOTS/"06-fps-throw.png"))
    pg.evaluate("window.__game.melee()"); pg.wait_for_timeout(250)
    pg.screenshot(path=str(SHOTS/"07-fps-melee.png"))
    pg.evaluate("(()=>{const g=window.__game;g.setView('tps');g.player.hp=1;const e=g.enemies()[0];e.pos.set(0,0,15);e.shootCd=0;e.reactT=9;e._seen=true})()")
    try: pg.wait_for_function("!window.__game.player.alive",timeout=15000)
    except Exception: pass
    R["death"]={"alive":pg.evaluate("window.__game.player.alive"),"hp":pg.evaluate("window.__game.player.hp")}
    pg.screenshot(path=str(SHOTS/"08-tps-death-or-damage.png"))
    try: pg.wait_for_function("window.__game.player.alive",timeout=20000)
    except Exception: pass
    R["respawn"]={"alive":pg.evaluate("window.__game.player.alive"),"hp":pg.evaluate("window.__game.player.hp")}
    pg.screenshot(path=str(SHOTS/"09-tps-respawn.png"))
    # CPU対戦が進むか（30秒相当を短縮: 12秒観察）
    pg.evaluate("(()=>{const g=window.__game;g.player.alive=true;g.player.hp=100})()")
    hp_before=100
    pg.evaluate("(()=>{const g=window.__game;g.player.pos.set(0,0,10);g.enemies().forEach((e,i)=>{e.alive=true;e.hp=100;e.pos.set(-8+i*8,0,-8)})})()")
    pg.wait_for_timeout(8000)
    R["cpu"]={"playerHpBefore":hp_before,"playerHpAfter":pg.evaluate("window.__game.player.hp"),
      "enemyPos":pg.evaluate("window.__game.enemies().map(e=>[+e.pos.x.toFixed(1),+e.pos.z.toFixed(1)])")}
    pg.screenshot(path=str(SHOTS/"10-cpu-battle.png"))
    # 縦画面
    ctx2=b.new_context(viewport={"width":390,"height":844},has_touch=True,is_mobile=True)
    pg2=ctx2.new_page(); pg2.on("pageerror",lambda e:errors.append(str(e))); route(pg2)
    pg2.goto(f"http://127.0.0.1:{PORT}/index.html"); pg2.wait_for_function("window.__game"); pg2.wait_for_timeout(1000)
    pg2.screenshot(path=str(SHOTS/"11-title-portrait.png"))
    pg2.evaluate("window.__game.startGame()"); pg2.wait_for_timeout(900)
    R["portraitButtons"]=pg2.evaluate("""(()=>{const out={};document.querySelectorAll('.tbtn').forEach(el=>{
      const r=el.getBoundingClientRect();if(r.width)out[el.id]={in:r.left>=-2&&r.top>=-2&&r.right<=innerWidth+2&&r.bottom<=innerHeight+2}});return out})()""")
    pg2.screenshot(path=str(SHOTS/"12-play-portrait.png"))
    ctx.close(); ctx2.close(); b.close()
finally: server.terminate()
R["errors"]=errors
(SHOTS/"verify-v10-result.json").write_text(json.dumps(R,ensure_ascii=False,indent=1))
print(json.dumps(R,ensure_ascii=False,indent=1))
