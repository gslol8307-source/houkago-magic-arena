#!/usr/bin/env python3
"""v1.2検証: 全画面相当960x540で innerHeight揺れ(540->480->540)/幅縮小でもcanvas表示・aspect安定 /
対戦中に画質が上がらない(下げる方向だけ) / 回転追従 / 死亡->リスポーン不変 / CPU1体 / 命中 / 3点同時押し / エラー0"""
import json, pathlib, subprocess, sys, time, math
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parent.parent
SHOTS=ROOT/"screenshots-v12"; SHOTS.mkdir(exist_ok=True)
PORT=8995
server=subprocess.Popen([sys.executable,"-m","http.server",str(PORT),"--bind","127.0.0.1"],
    cwd=ROOT/"apps-script",stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
time.sleep(1); errors=[]; R={}
three=pathlib.Path.home()/"workspace/.tmp-capture/three.min.js"
def route(pg):
    pg.route("**/*",lambda r:r.fulfill(path=str(three),content_type="application/javascript")
        if "three" in r.request.url and r.request.url.endswith(".js") and three.exists() else r.continue_())
RECT="""(()=>{const c=document.getElementById('gl');const r=c.getBoundingClientRect();
  const hud=document.getElementById('hud').getBoundingClientRect();
  const g=window.__game;
  return {cssW:Math.round(r.width),cssH:Math.round(r.height),bufW:c.width,bufH:c.height,
    hudW:Math.round(hud.width),hudH:Math.round(hud.height),iw:innerWidth,ih:innerHeight,
    view:g.viewSize(),aspect:+g.camera.aspect.toFixed(4),fov:Math.round(g.camera.fov),
    appW:getComputedStyle(document.documentElement).getPropertyValue('--appW').trim(),
    appH:getComputedStyle(document.documentElement).getPropertyValue('--appH').trim()}})()"""
try:
  with sync_playwright() as pw:
    b=pw.chromium.launch(args=["--use-gl=swiftshader"])
    ctx=b.new_context(viewport={"width":960,"height":540},has_touch=True,is_mobile=True,device_scale_factor=2)
    pg=ctx.new_page(); pg.on("pageerror",lambda e:errors.append(str(e))); route(pg)
    pg.goto(f"http://127.0.0.1:{PORT}/index.html"); pg.wait_for_function("window.__game"); pg.wait_for_timeout(1200)
    R["ver"]=pg.evaluate("document.getElementById('verTag').textContent")
    R["onlineEntry"]=pg.evaluate("""(()=>({create:!!document.getElementById('createRoomBtn'),
      join:!!document.getElementById('joinRoomBtn'),
      label:document.querySelector('#onlineBox h3').textContent}))()""")
    pg.screenshot(path=str(SHOTS/"01-title-landscape.png"))
    pg.evaluate("window.__game.startGame()"); pg.wait_for_timeout(900)
    R["cpuCount"]=pg.evaluate("window.__game.enemies().length")
    R["cpuNames"]=pg.evaluate("window.__game.enemies().map(e=>e.def.name)")
    pg.evaluate("(()=>{const g=window.__game;g.setView('tps');g.player.pos.set(0,0,24);g.G.yaw=0;g.G.pitch=-.06;g.syncAim()})()")
    pg.wait_for_timeout(700); pg.screenshot(path=str(SHOTS/"02-tps-cpu1.png"))
    # --- (a) innerHeight揺れ模擬: 540->480->540 を2回 + 幅900縮小。表示/aspectは960x540のまま ---
    osc={}
    osc["base"]=pg.evaluate(RECT)
    for i,(w,h) in enumerate([(960,480),(960,540),(960,470),(900,540),(960,540)]):
        pg.set_viewport_size({"width":w,"height":h}); pg.wait_for_timeout(650)
        osc[f"step{i}_{w}x{h}"]=pg.evaluate(RECT)
    pg.screenshot(path=str(SHOTS/"03-after-oscillation.png"))
    R["oscillation"]=osc
    R["oscStable"]=all(v["cssW"]==960 and v["cssH"]==540 and v["hudW"]==960 and v["hudH"]==540
                       and abs(v["aspect"]-960/540)<0.001 for v in osc.values())
    # --- (b) 対戦中に画質は上がらない / 下げる方向は効く / 上げるのは境界だけ ---
    R["quality"]=pg.evaluate("""(()=>{const g=window.__game,Q=g.QUALITY;const out={};
      Q.level=2;Q.ema=5;Q.cool=0;g.applyQuality();
      for(let i=0;i<200;i++)g.autoQuality(5);           // 軽いフレームが続いても
      out.levelAfterLightFrames=Q.level;                 // 上がらないはず(2のまま)
      Q.level=0;Q.ema=100;Q.cool=0;g.autoQuality(50);    // 重ければ下がる
      out.levelAfterHeavyFrame=Q.level;
      Q.level=2;Q.ema=5;g.maybeRaiseQuality();           // 境界(タイトル/次戦)では1段階上がる
      out.levelAfterBoundaryRaise=Q.level;
      Q.level=0;Q.ema=16.7;Q.cool=0;g.applyQuality();
      return out})()""")
    R["qualityOk"]=(R["quality"]["levelAfterLightFrames"]==2
                    and R["quality"]["levelAfterHeavyFrame"]==1
                    and R["quality"]["levelAfterBoundaryRaise"]==1)
    # --- 回転追従: 縦540x960 -> 横960x540 ---
    pg.set_viewport_size({"width":540,"height":960}); pg.wait_for_timeout(800)
    R["portrait"]=pg.evaluate(RECT); pg.screenshot(path=str(SHOTS/"04-portrait.png"))
    pg.set_viewport_size({"width":960,"height":540}); pg.wait_for_timeout(800)
    R["backLandscape"]=pg.evaluate(RECT)
    R["rotationOk"]=(R["portrait"]["cssW"]==540 and R["portrait"]["cssH"]==960
                     and R["backLandscape"]["cssW"]==960 and R["backLandscape"]["cssH"]==540)
    # --- (c) 死亡->リスポーンでサイズ不変(揺れも重ねる) ---
    pg.evaluate("(()=>{const g=window.__game;g.setView('fps');g.player.hp=1;const e=g.enemies()[0];e.alive=true;e.pos.set(0,0,15);e.shootCd=0;e.reactT=9;e._seen=true})()")
    try: pg.wait_for_function("!window.__game.player.alive",timeout=20000)
    except Exception: pass
    pg.set_viewport_size({"width":960,"height":480}); pg.wait_for_timeout(600)
    R["death"]={"alive":pg.evaluate("window.__game.player.alive"),"rect":pg.evaluate(RECT)}
    pg.screenshot(path=str(SHOTS/"05-death-shrunk-viewport.png"))
    pg.evaluate("window.__game.player.respawn=0.05")
    try: pg.wait_for_function("window.__game.player.alive",timeout=20000)
    except Exception: pass
    pg.set_viewport_size({"width":960,"height":540}); pg.wait_for_timeout(600)
    R["respawn"]={"alive":pg.evaluate("window.__game.player.alive"),
      "hp":pg.evaluate("window.__game.player.hp"),"rect":pg.evaluate(RECT)}
    pg.screenshot(path=str(SHOTS/"06-respawn.png"))
    R["deathStable"]=(R["death"]["rect"]["cssW"]==960 and R["death"]["rect"]["cssH"]==540
                      and R["respawn"]["rect"]["cssW"]==960 and R["respawn"]["rect"]["cssH"]==540)
    # --- (d) 命中 近/中/遠 x 一人称/三人称 ---
    R["aim"]={}
    for view in ["fps","tps"]:
      for dist in [4,10,20]:
        pg.evaluate(f"""(()=>{{const g=window.__game;g.setView('{view}');g.player.alive=true;g.player.hp=100;
          g.player.pos.set(0,0,24);g.player.vel.set(0,0,0);
          g.G.yaw=0;g.G.pitch=Math.atan2(1.25-1.62,{dist});g.syncAim();
          const e=g.enemies()[0];e.alive=true;e.hp=100;e.skill=0;e.shootCd=999;e.throwCd=999;e.pos.set(0,0,24-{dist});e.vel.set(0,0,0);}})()""")
        pg.wait_for_timeout(650); hp0=pg.evaluate("window.__game.enemies()[0].hp")
        pg.evaluate("window.__game.shoot()")
        try: pg.wait_for_function("window.__game.enemies()[0].hp<100",timeout=9000)
        except Exception: pass
        hp1=pg.evaluate("window.__game.enemies()[0].hp")
        R["aim"][f"{view}-{dist}m"]={"before":hp0,"after":hp1,"hit":hp1<hp0}
    # --- 3点同時押し ---
    pg.evaluate("(()=>{const g=window.__game;g.setView('tps');g.player.alive=true;g.player.hp=100;g.player.pos.set(0,0,20);g.G.yaw=0;g.G.pitch=0;g.syncAim();const e=g.enemies()[0];e.shootCd=999})()")
    pg.wait_for_timeout(500)
    cdp=ctx.new_cdp_session(pg)
    def touch(t,pts): cdp.send("Input.dispatchTouchEvent",{"type":t,"touchPoints":[{"x":x,"y":y,"id":i} for i,(x,y) in enumerate(pts)]})
    y0=pg.evaluate("window.__game.G.yaw"); s0=pg.evaluate("window.__game.G.shots")
    p0=pg.evaluate("({x:window.__game.player.pos.x,z:window.__game.player.pos.z})")
    touch("touchStart",[(100,430),(880,470),(560,220)])
    for i in range(1,9):
        touch("touchMove",[(100,380),(880+i*3,470),(560+i*13,220)]); pg.wait_for_timeout(90)
    pg.wait_for_timeout(300)
    p1=pg.evaluate("({x:window.__game.player.pos.x,z:window.__game.player.pos.z})")
    R["touch3"]={"moved":round(math.hypot(p1["x"]-p0["x"],p1["z"]-p0["z"]),2),
      "shots":pg.evaluate("window.__game.G.shots")-s0,
      "yawDelta":round(pg.evaluate("window.__game.G.yaw")-y0,3),
      "rollDeg":pg.evaluate("+(window.__game.camera.rotation.z*180/Math.PI).toFixed(2)"),
      "selfVisible":pg.evaluate("window.__game.selfModel().group.visible"),
      "rect":pg.evaluate(RECT)}
    pg.screenshot(path=str(SHOTS/"07-tps-move-fire-aim.png")); touch("touchEnd",[])
    ctx.close(); b.close()
finally: server.terminate()
R["errors"]=errors
(SHOTS/"verify-v12-result.json").write_text(json.dumps(R,ensure_ascii=False,indent=1))
print(json.dumps(R,ensure_ascii=False,indent=1))
