#!/usr/bin/env python3
"""v0.6検証: 横画面/縦案内/滑らかさ数値/照準命中/同時押し/ロール0"""
import json, pathlib, subprocess, sys, time, math
from playwright.sync_api import sync_playwright
ROOT=pathlib.Path(__file__).resolve().parent.parent
SHOTS=ROOT/"screenshots-v06"; SHOTS.mkdir(exist_ok=True)
PORT=8981
server=subprocess.Popen([sys.executable,"-m","http.server",str(PORT),"--bind","127.0.0.1"],cwd=ROOT/"apps-script",stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
time.sleep(1); errors=[]; R={}
three=pathlib.Path.home()/"workspace/.tmp-capture/three.min.js"
def route(pg):
    pg.route("**/*",lambda r:r.fulfill(path=str(three),content_type="application/javascript") if "three" in r.request.url and r.request.url.endswith(".js") and three.exists() else r.continue_())
BOUNDS="""()=>{const o={};for(const id of ['stickBase','btnFire','btnMelee','btnThrow','btnJump','btnDash','btnUlt','viewBtn','fsHudBtn','bottomLeft','topBar']){const e=document.getElementById(id);if(!e||e.offsetParent===null&&getComputedStyle(e).position!=='absolute')continue;const r=e.getBoundingClientRect();o[id]={l:Math.round(r.left),t:Math.round(r.top),r:Math.round(r.right),b:Math.round(r.bottom),in:r.left>=-1&&r.top>=-1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1}}return o}"""
try:
  with sync_playwright() as pw:
    b=pw.chromium.launch(args=["--use-gl=swiftshader"])
    # 横画面タイトル+対戦
    ctx=b.new_context(viewport={"width":844,"height":390},has_touch=True,is_mobile=True)
    pg=ctx.new_page(); pg.on("pageerror",lambda e:errors.append(str(e))); route(pg)
    pg.goto(f"http://127.0.0.1:{PORT}/index.html"); pg.wait_for_function("window.__game"); pg.wait_for_timeout(800)
    R["landscape_title"]={"startVisible":pg.evaluate("(()=>{const r=document.getElementById('startBtn').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()"),
      "rotateHint":pg.evaluate("getComputedStyle(document.getElementById('rotateHint')).display"),
      "ver":pg.evaluate("document.getElementById('verTag').textContent")}
    pg.screenshot(path=str(SHOTS/"01-landscape-title.png"))
    pg.evaluate("window.__game.startGame()"); pg.wait_for_timeout(800)
    pg.evaluate("window.__game.setView('tps')"); pg.wait_for_timeout(500)
    R["landscape_bounds"]=pg.evaluate(BOUNDS)
    pg.screenshot(path=str(SHOTS/"02-landscape-play.png"))
    # 滑らかさ: TPSで移動+旋回しながら毎フレーム位置を記録し、フレーム間変化の急変(加速度)を測る
    R["smooth"]=pg.evaluate("""()=>new Promise(res=>{const g=window.__game;g.player.pos.set(0,0,20);g.G.yaw=0;
      const cam=[],pl=[];let n=0;const iv=setInterval(()=>{g.G.yaw-=0.03;},16);
      window.__keysW=true;
      const kd=new KeyboardEvent('keydown',{code:'KeyW'});dispatchEvent(kd);
      function fr(){cam.push([g.camera.position.x,g.camera.position.y,g.camera.position.z]);
        pl.push([g.player.pos.x,g.player.pos.z]);
        if(++n<90)requestAnimationFrame(fr);else{clearInterval(iv);
          dispatchEvent(new KeyboardEvent('keyup',{code:'KeyW'}));
          const stat=a=>{const d=[];for(let i=1;i<a.length;i++)d.push(Math.hypot(...a[i].map((v,j)=>v-a[i-1][j])));
            const acc=[];for(let i=1;i<d.length;i++)acc.push(Math.abs(d[i]-d[i-1]));
            return{frames:a.length,maxStep:+Math.max(...d).toFixed(3),maxStepChange:+Math.max(...acc).toFixed(3),
              meanStep:+(d.reduce((x,y)=>x+y,0)/d.length).toFixed(3)}};
          res({camera:stat(cam),player:stat(pl),rollDeg:+(g.camera.rotation.z*180/Math.PI).toFixed(2)});}}
      requestAnimationFrame(fr);})""")
    pg.screenshot(path=str(SHOTS/"03-landscape-tps-move.png"))
    # 照準命中 tps 4/10/20 + fps 10
    R["aim"]={}
    for view,dist in [("tps",4),("tps",10),("tps",20),("fps",10)]:
        pg.evaluate(f"""(()=>{{const g=window.__game;g.setView('{view}');g.player.pos.set(0,0,24);g.player.vel.set(0,0,0);
          g.G.yaw=0;g.G.pitch=Math.atan2(1.25-1.62,{dist});
          const e=g.enemies()[0];e.alive=true;e.hp=100;e.skill=0;e.shootCd=999;e.throwCd=999;e.pos.set(0,0,24-{dist});e.vel.set(0,0,0);
          g.enemies().slice(1).forEach(x=>x.pos.set(25,0,-25));}})()""")
        pg.wait_for_timeout(600); hp0=pg.evaluate("window.__game.enemies()[0].hp")
        pg.evaluate("window.__game.shoot()"); pg.wait_for_timeout(2200+dist*120)
        hp1=pg.evaluate("window.__game.enemies()[0].hp")
        R["aim"][f"{view}-{dist}m"]={"hpBefore":hp0,"hpAfter":hp1,"hit":hp1<hp0}
    # 3点同時押し
    pg.evaluate("(()=>{const g=window.__game;g.setView('tps');g.player.pos.set(0,0,20);g.G.yaw=0;g.G.pitch=0})()")
    pg.wait_for_timeout(500)
    cdp=ctx.new_cdp_session(pg)
    def touch(t,pts): cdp.send("Input.dispatchTouchEvent",{"type":t,"touchPoints":[{"x":x,"y":y,"id":i} for i,(x,y) in enumerate(pts)]})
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
    pg.screenshot(path=str(SHOTS/"04-landscape-touch3.png")); touch("touchEnd",[])
    ctx.close()
    # 縦画面案内+ボタン
    ctx=b.new_context(viewport={"width":390,"height":844},has_touch=True,is_mobile=True)
    pg=ctx.new_page(); pg.on("pageerror",lambda e:errors.append(str(e))); route(pg)
    pg.goto(f"http://127.0.0.1:{PORT}/index.html"); pg.wait_for_function("window.__game"); pg.wait_for_timeout(800)
    R["portrait"]={"rotateHint":pg.evaluate("getComputedStyle(document.getElementById('rotateHint')).display"),
      "hintText":pg.evaluate("document.getElementById('rotateHint').textContent.trim().slice(0,30)")}
    pg.screenshot(path=str(SHOTS/"05-portrait-title.png"))
    pg.evaluate("window.__game.startGame()"); pg.wait_for_timeout(800)
    R["portrait_bounds"]=pg.evaluate(BOUNDS)
    pg.screenshot(path=str(SHOTS/"06-portrait-play.png"))
    ctx.close(); b.close()
finally: server.terminate()
R["errors"]=errors
(SHOTS/"verify-v06-result.json").write_text(json.dumps(R,ensure_ascii=False,indent=1))
print(json.dumps(R,ensure_ascii=False,indent=1))
