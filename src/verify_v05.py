#!/usr/bin/env python3
"""v0.5検証: 傾き(ロール+縦軸投影)/自キャラ表示/照準命中/死亡/同時押し"""
import json, pathlib, subprocess, sys, time
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = ROOT / "screenshots-v05"; SHOTS.mkdir(exist_ok=True)
PORT = 8979
server = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"],
    cwd=ROOT / "apps-script", stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
errors, R = [], {}
three = pathlib.Path.home() / "workspace/.tmp-capture/three.min.js"
MEASURE = """()=>{const g=window.__game,c=g.camera;
 const proj=(x,y,z)=>{const v=new THREE.Vector3(x,y,z).project(c);return[(v.x+1)/2*innerWidth,(1-v.y)/2*innerHeight]};
 const p=g.player.pos, b=proj(p.x-4,0,p.z-8), t=proj(p.x-4,2.2,p.z-8);
 const sm=g.selfModel(); let self=null;
 if(sm){const sp=proj(sm.group.position.x,sm.group.position.y+1.2,sm.group.position.z);
   self={visible:sm.group.visible,screenX:Math.round(sp[0]),screenY:Math.round(sp[1]),
         rotY:+sm.group.rotation.y.toFixed(2),rotX:+sm.group.rotation.x.toFixed(2)};}
 return {rollDeg:+(c.rotation.z*180/Math.PI).toFixed(2),pitch:+g.G.pitch.toFixed(2),fov:c.fov,
   slantDeg:+((Math.atan2(t[0]-b[0],b[1]-t[1])*180/Math.PI)).toFixed(1),
   camY:+c.position.y.toFixed(2),view:g.G.view,alive:g.player.alive,self}}"""
try:
  with sync_playwright() as pw:
    b = pw.chromium.launch(args=["--use-gl=swiftshader"])
    ctx = b.new_context(viewport={"width":960,"height":540})
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.route("**/*", lambda r: r.fulfill(path=str(three), content_type="application/javascript")
      if "three" in r.request.url and r.request.url.endswith(".js") and three.exists() else r.continue_())
    pg.goto(f"http://127.0.0.1:{PORT}/index.html")
    pg.wait_for_function("window.__game"); pg.wait_for_timeout(700)
    pg.evaluate("window.__game.startGame()"); pg.wait_for_timeout(700)
    # 一人称
    pg.evaluate("window.__game.setView('fps')"); pg.wait_for_timeout(500)
    R["fps"] = pg.evaluate(MEASURE); pg.screenshot(path=str(SHOTS/"01-fps.png"))
    # 三人称 通常
    pg.evaluate("(()=>{const g=window.__game;g.setView('tps');g.player.pos.set(0,0,14);g.G.yaw=0;g.G.pitch=0})()")
    pg.wait_for_timeout(600); R["tps"] = pg.evaluate(MEASURE)
    pg.screenshot(path=str(SHOTS/"02-tps-self.png"))
    # ピッチ最大下向き（旧-1.12相当を入れても制限される）
    pg.evaluate("window.__game.G.pitch=-1.12"); pg.wait_for_timeout(600)
    R["tps_pitch_down_max"] = pg.evaluate(MEASURE)
    pg.screenshot(path=str(SHOTS/"03-tps-pitch-down.png"))
    pg.evaluate("window.__game.G.pitch=0"); pg.wait_for_timeout(400)
    # 照準命中テスト: 敵を正面に置き照準を合わせて撃つ（近/中/遠 × fps/tps）
    R["aim"] = {}
    for view in ["fps","tps"]:
      for dist in [4,10,20]:
        pg.evaluate(f"""(()=>{{const g=window.__game;g.setView('{view}');
          g.player.pos.set(0,0,24);g.player.vel.set(0,0,0);g.G.yaw=0;g.G.pitch=0;
          const e=g.enemies()[0];e.alive=true;e.hp=100;e.skill=0;e.shootCd=999;e.throwCd=999;e.pos.set(0,0,24-{dist});e.vel.set(0,0,0);
          g.enemies().slice(1).forEach(x=>x.pos.set(25,0,-25));}})()""")
        pg.wait_for_timeout(500)
        # 照準を敵中心へ: pitch調整（眼1.62→敵1.25）
        pg.evaluate(f"window.__game.G.pitch=Math.atan2(1.25-1.62,{dist})")
        pg.wait_for_timeout(400)
        hp0 = pg.evaluate("window.__game.enemies()[0].hp")
        pg.evaluate("window.__game.shoot()"); pg.wait_for_timeout(2600+dist*150)
        hp1 = pg.evaluate("window.__game.enemies()[0].hp")
        R["aim"][f"{view}-{dist}m"] = {"hpBefore":hp0,"hpAfter":hp1,"hit":hp1<hp0}
        if view=="tps" and dist==10: pg.screenshot(path=str(SHOTS/"04-tps-aim-fire.png"))
    # ダッシュ+射撃中
    pg.evaluate("(()=>{const g=window.__game;g.setView('tps');g.player.pos.set(0,0,18);g.G.yaw=0;g.G.pitch=-.2})()")
    pg.keyboard.down("Shift"); pg.keyboard.down("w"); pg.mouse.move(480,270); pg.mouse.down()
    pg.wait_for_timeout(800); R["dash_fire"] = pg.evaluate(MEASURE)
    pg.screenshot(path=str(SHOTS/"05-tps-dash-fire.png"))
    pg.mouse.up(); pg.keyboard.up("w"); pg.keyboard.up("Shift")
    # 必殺
    pg.evaluate("(()=>{window.__game.G.pitch=-.3})()"); pg.wait_for_timeout(300)
    R["ult_pitch"] = pg.evaluate(MEASURE)
    # 死亡/リスポーン中（スクショ再現: pitch深くして死亡）
    pg.evaluate("""(()=>{const g=window.__game;g.setView('tps');g.player.pos.set(0,0,10);
      g.G.yaw=0;g.G.pitch=-1.12;g.player.hp=1;
      g.enemies().forEach((e,i)=>{e.alive=true;e.pos.set(-2+i*2,0,6);});})()""")
    pg.wait_for_timeout(400)
    pg.evaluate("(()=>{const g=window.__game;g.player.alive=false;g.player.hp=0;g.player.respawn=2.6;document.getElementById('respawnMsg').classList.remove('hidden')})()")
    pg.wait_for_timeout(1200); R["dead"] = pg.evaluate(MEASURE)
    pg.screenshot(path=str(SHOTS/"06-tps-dead.png"))
    pg.evaluate("window.__game.player.respawn=.05"); pg.wait_for_timeout(1500); R["after_respawn"] = pg.evaluate(MEASURE)
    pg.screenshot(path=str(SHOTS/"07-after-respawn.png"))
    ctx.close()
    # スマホ3点同時押し
    ctx = b.new_context(viewport={"width":844,"height":390}, has_touch=True, is_mobile=True)
    pg = ctx.new_page(); pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.route("**/*", lambda r: r.fulfill(path=str(three), content_type="application/javascript")
      if "three" in r.request.url and r.request.url.endswith(".js") and three.exists() else r.continue_())
    pg.goto(f"http://127.0.0.1:{PORT}/index.html")
    pg.wait_for_function("window.__game"); pg.wait_for_timeout(700)
    pg.evaluate("window.__game.startGame()"); pg.wait_for_timeout(700)
    pg.evaluate("window.__game.setView('tps')"); pg.wait_for_timeout(400)
    cdp = ctx.new_cdp_session(pg)
    def touch(typ, pts):
        cdp.send("Input.dispatchTouchEvent", {"type":typ,
          "touchPoints":[{"x":x,"y":y,"id":i} for i,(x,y) in enumerate(pts)]})
    y0 = pg.evaluate("window.__game.G.yaw"); s0 = pg.evaluate("window.__game.G.shots")
    p0 = pg.evaluate("({x:window.__game.player.pos.x,z:window.__game.player.pos.z})")
    touch("touchStart", [(110,300),(760,300),(500,180)])
    for i in range(1,9):
        touch("touchMove", [(110,255),(760+i*6,300),(500+i*14,180)]); pg.wait_for_timeout(90)
    pg.wait_for_timeout(400)
    p1 = pg.evaluate("({x:window.__game.player.pos.x,z:window.__game.player.pos.z})")
    R["touch3"] = {"moved": round(((p1["x"]-p0["x"])**2+(p1["z"]-p0["z"])**2)**.5,2),
      "shots": pg.evaluate("window.__game.G.shots")-s0,
      "yawDelta": round(pg.evaluate("window.__game.G.yaw")-y0,3),
      "measure": pg.evaluate(MEASURE)}
    pg.screenshot(path=str(SHOTS/"08-mobile-tps-touch.png"))
    touch("touchEnd", [])
    ctx.close(); b.close()
finally:
  server.terminate()
R["errors"] = errors
(SHOTS/"verify-v05-result.json").write_text(json.dumps(R,ensure_ascii=False,indent=1))
print(json.dumps(R,ensure_ascii=False,indent=1))
