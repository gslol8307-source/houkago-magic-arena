#!/usr/bin/env python3
"""v1.1検証: CPU1体 / 全画面相当サイズで画質段階・resize連発・死亡→リスポーンでもcanvas表示サイズ不変 / 命中 / 3点同時押し / オンライン入口 / エラー0"""
import json, pathlib, subprocess, sys, time, math
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parent.parent
SHOTS=ROOT/"screenshots-v11"; SHOTS.mkdir(exist_ok=True)
PORT=8994
server=subprocess.Popen([sys.executable,"-m","http.server",str(PORT),"--bind","127.0.0.1"],
    cwd=ROOT/"apps-script",stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
time.sleep(1); errors=[]; R={}
three=pathlib.Path.home()/"workspace/.tmp-capture/three.min.js"
def route(pg):
    pg.route("**/*",lambda r:r.fulfill(path=str(three),content_type="application/javascript")
        if "three" in r.request.url and r.request.url.endswith(".js") and three.exists() else r.continue_())
RECT="""(()=>{const c=document.getElementById('gl');const r=c.getBoundingClientRect();
  const hud=document.getElementById('hud').getBoundingClientRect();
  return {cssW:Math.round(r.width),cssH:Math.round(r.height),bufW:c.width,bufH:c.height,
    hudW:Math.round(hud.width),hudH:Math.round(hud.height),iw:innerWidth,ih:innerHeight}})()"""
try:
  with sync_playwright() as pw:
    b=pw.chromium.launch(args=["--use-gl=swiftshader"])
    # 全画面相当: 横960x540 + 高DPI(deviceScaleFactor=2)でピクセル比変化を再現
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
    # --- サイズ安定: 画質段階0→3→0、resize/visualViewport連発 ---
    sizes={}
    for lv in [0,1,2,3,0]:
        pg.evaluate(f"(()=>{{const g=window.__game;g.QUALITY.level={lv};g.applyQuality()}})()")
        pg.wait_for_timeout(350); sizes[f"quality{lv}"]=pg.evaluate(RECT)
    pg.evaluate("""(()=>{for(let i=0;i<30;i++){dispatchEvent(new Event('resize'));
      if(window.visualViewport){visualViewport.dispatchEvent(new Event('resize'));
        visualViewport.dispatchEvent(new Event('scroll'));}
      document.dispatchEvent(new Event('fullscreenchange'));}})()""")
    pg.wait_for_timeout(600); sizes["afterResizeStorm"]=pg.evaluate(RECT)
    R["sizes"]=sizes
    R["cssStable"]=all(v["cssW"]==960 and v["cssH"]==540 for v in sizes.values())
    # --- 死亡→リスポーンでサイズ不変 ---
    pg.evaluate("(()=>{const g=window.__game;g.setView('fps');g.player.hp=1;const e=g.enemies()[0];e.alive=true;e.pos.set(0,0,15);e.shootCd=0;e.reactT=9;e._seen=true})()")
    try: pg.wait_for_function("!window.__game.player.alive",timeout=20000)
    except Exception: pass
    R["death"]={"alive":pg.evaluate("window.__game.player.alive"),"rect":pg.evaluate(RECT)}
    pg.screenshot(path=str(SHOTS/"03-death.png"))
    pg.evaluate("window.__game.player.respawn=0.05")
    try: pg.wait_for_function("window.__game.player.alive",timeout=20000)
    except Exception: pass
    pg.wait_for_timeout(500)
    R["respawn"]={"alive":pg.evaluate("window.__game.player.alive"),
      "hp":pg.evaluate("window.__game.player.hp"),"rect":pg.evaluate(RECT)}
    pg.screenshot(path=str(SHOTS/"04-respawn.png"))
    # --- 命中 近/中/遠 x 一人称/三人称 ---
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
    pg.screenshot(path=str(SHOTS/"05-tps-move-fire-aim.png")); touch("touchEnd",[])
    ctx.close(); b.close()
finally: server.terminate()
R["errors"]=errors
(SHOTS/"verify-v11-result.json").write_text(json.dumps(R,ensure_ascii=False,indent=1))
print(json.dumps(R,ensure_ascii=False,indent=1))
