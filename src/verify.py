#!/usr/bin/env python3
"""apps-script/index.html をローカルサーバーで開き、スクショ+操作確認をする。"""
import json, os, pathlib, subprocess, sys, time, urllib.parse
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = ROOT / "screenshots"
SHOTS.mkdir(exist_ok=True)
PORT = 8973
URL = f"http://127.0.0.1:{PORT}/index.html"

server = subprocess.Popen(
    [sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"],
    cwd=ROOT / "apps-script", stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.0)
errors, results = [], {}
try:
    with sync_playwright() as pw:
        launch_kw = {"args": ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"]}
        proxy_url = os.environ.get("https_proxy") or os.environ.get("HTTPS_PROXY")
        if proxy_url:
            u = urllib.parse.urlparse(proxy_url)
            launch_kw["proxy"] = {"server": f"http://{u.hostname}:{u.port}",
                                  "username": urllib.parse.unquote(u.username or ""),
                                  "password": urllib.parse.unquote(u.password or ""),
                                  "bypass": "127.0.0.1,localhost"}
        browser = pw.chromium.launch(**launch_kw)
        # この環境のブラウザはプロキシ経由でCDNに届かないため、
        # CDN要求を同版(r128)のローカルThree.jsで応答して検証する。
        three_local = pathlib.Path.home() / "workspace/.tmp-capture/three.min.js"
        def route_three(route):
            if "three" in route.request.url and route.request.url.endswith(".js"):
                route.fulfill(path=str(three_local), content_type="application/javascript")
            else:
                route.continue_()
        browser_context = browser.new_context(viewport={"width": 1024, "height": 576})
        browser_context.route("**/*", route_three)
        page = browser_context.new_page()
        page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
        page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
        page.goto(URL)
        page.wait_for_function("window.__game && __game.state().mode==='title'", timeout=30000)
        page.wait_for_timeout(1800)
        page.screenshot(path=SHOTS / "01-title-school.png")
        # 魔法系タイトル
        page.click("#worldMagic")
        page.wait_for_timeout(1500)
        page.screenshot(path=SHOTS / "02-title-magic.png")
        results["world_after_click"] = page.evaluate("__game.state().world")
        # 学校に戻して開始
        page.click("#worldSchool")
        page.wait_for_timeout(900)
        page.click("#startBtn")
        page.wait_for_timeout(1600)
        page.screenshot(path=SHOTS / "03-game-school.png")
        results["start"] = page.evaluate("__game.state()")
        # WASD移動 + 右ドラッグで右を向く
        yaw0 = page.evaluate("__game.state().yaw")
        page.mouse.move(512, 288); page.mouse.down()
        page.mouse.move(760, 288, steps=12); page.mouse.up()
        page.wait_for_timeout(300)
        st = page.evaluate("__game.state()")
        results["drag_right"] = {"yaw0": yaw0, "yaw1": st["yaw"],
                                 "turned_right": st["yaw"] < yaw0 - 0.3}
        page.evaluate("__game.G.yaw=0; __game.G.pitch=0")
        page.keyboard.down("w"); page.wait_for_timeout(900); page.keyboard.up("w")
        results["after_walk"] = page.evaluate("__game.state()")
        # 射撃・投げ・格闘(敵を正面近くに置いて当てる)
        page.evaluate("""() => { const e=__game.enemies()[0];
          e.pos.set(__game.player.pos.x, 0, __game.player.pos.z-6); e.hp=100; }""")
        page.mouse.move(512, 288); page.mouse.down(); page.wait_for_timeout(700); page.mouse.up()
        page.keyboard.press("e"); page.wait_for_timeout(900)
        page.evaluate("""() => { const e=__game.enemies()[0];
          e.pos.set(__game.player.pos.x, 0, __game.player.pos.z-1.8); }""")
        for _ in range(3):
            page.keyboard.press("f"); page.wait_for_timeout(420)
        results["combat"] = page.evaluate("__game.state()")
        page.screenshot(path=SHOTS / "04-combat-school.png")
        # 必殺技: ゲージ満タン→発動→周回中と爆発を撮影
        page.evaluate("""() => { __game.G.yaw=0; __game.G.pitch=-0.12;
          __game.player.hp=100; __game.player.alive=true; __game.addGauge(100);
          __game.enemies().forEach((e,i)=>e.pos.set(-8+i*8,0,__game.player.pos.z-13)); }""")
        page.keyboard.press("q")
        page.wait_for_timeout(2500)
        if not page.evaluate("__game.state().ult"):
            page.evaluate("__game.player.hp=100; __game.player.alive=true; __game.addGauge(100); __game.castUlt()")
        page.wait_for_function("__game.state().ultT>0.9", timeout=30000)
        page.screenshot(path=SHOTS / "05-ult-orbit.png")
        results["ult_orbit"] = page.evaluate("__game.state()")
        page.wait_for_function("__game.state().ultT>2.25", timeout=30000)
        page.screenshot(path=SHOTS / "06-ult-boom.png")
        results["ult_boom"] = page.evaluate("__game.state()")
        page.wait_for_timeout(1600)
        page.screenshot(path=SHOTS / "07-ult-after.png")
        # 魔法系ゲーム画面
        page.evaluate("__game.setWorld('magic'); __game.startGame()")
        page.wait_for_timeout(1700)
        page.screenshot(path=SHOTS / "08-game-magic.png")
        page.evaluate("__game.G.yaw=0.5; __game.G.pitch=-0.05")
        page.wait_for_timeout(500)
        page.screenshot(path=SHOTS / "09-game-magic2.png")
        # 結果画面
        page.evaluate("__game.G.kills=7; __game.endGame(true)")
        page.wait_for_timeout(700)
        page.screenshot(path=SHOTS / "10-result.png")
        results["result"] = page.evaluate("__game.state()")

        # ---- スマホ縦 ----
        mctx = browser.new_context(viewport={"width": 390, "height": 780},
                              has_touch=True, is_mobile=True,
                              user_agent="Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36")
        mctx.route("**/*", route_three)
        mp = mctx.new_page()
        mp.on("pageerror", lambda e: errors.append(f"mobile pageerror: {e}"))
        mp.goto(URL)
        mp.wait_for_function("window.__game", timeout=30000)
        mp.wait_for_timeout(1500)
        mp.screenshot(path=SHOTS / "11-mobile-title-portrait.png")
        mp.tap("#startBtn")
        mp.wait_for_timeout(1500)
        mp.screenshot(path=SHOTS / "12-mobile-game-portrait.png")
        # 全ボタン画面内チェック
        results["buttons_portrait"] = mp.evaluate("""() => {
          const out={};
          for (const id of ['btnFire','btnMelee','btnThrow','btnJump','btnDash','btnUlt','stickBase']){
            const r=document.getElementById(id).getBoundingClientRect();
            out[id]={x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),
              inside:r.x>=0&&r.y>=0&&r.x+r.width<=innerWidth&&r.y+r.height<=innerHeight};
          } return out; }""")
        # 同時押し: スティック前進 + 右ドラッグ照準 + FIRE長押し
        cdp = mp.context.new_cdp_session(mp)
        before = mp.evaluate("__game.state()")
        def touch(points):
            cdp.send("Input.dispatchTouchEvent", {"type": "touchStart" if points[0][2] else "touchMove",
                     "touchPoints": [{"x": x, "y": y, "id": i} for x, y, s, i in points]})
        # start: stick(90,640) aim(300,350) fire(330,660)
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [
            {"x": 90, "y": 640, "id": 1}, {"x": 300, "y": 350, "id": 2}, {"x": 330, "y": 660, "id": 3}]})
        for step in range(1, 9):
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [
                {"x": 90, "y": 640 - step * 7, "id": 1},
                {"x": 300 + step * 9, "y": 350, "id": 2},
                {"x": 330, "y": 660, "id": 3}]})
            mp.wait_for_timeout(110)
        mid = mp.evaluate("__game.state()")
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        results["touch_simultaneous"] = {
            "before": before, "mid": mid,
            "moved": abs(mid["pos"]["z"] - before["pos"]["z"]) > 0.5 or abs(mid["pos"]["x"] - before["pos"]["x"]) > 0.5,
            "turned_right": mid["yaw"] < before["yaw"] - 0.15,
            "fired": mid["shots"] > before["shots"]}
        mp.screenshot(path=SHOTS / "13-mobile-after-touch.png")
        # スマホ横
        mp.set_viewport_size({"width": 780, "height": 390})
        mp.wait_for_timeout(900)
        mp.screenshot(path=SHOTS / "14-mobile-game-landscape.png")
        results["buttons_landscape"] = mp.evaluate("""() => {
          const out={};
          for (const id of ['btnFire','btnMelee','btnThrow','btnJump','btnDash','btnUlt','stickBase']){
            const r=document.getElementById(id).getBoundingClientRect();
            out[id]={inside:r.x>=0&&r.y>=0&&r.x+r.width<=innerWidth&&r.y+r.height<=innerHeight};
          } return out; }""")
        browser.close()
finally:
    server.terminate()

out=json.dumps({"results": results, "errors": errors}, ensure_ascii=False, indent=1)
(ROOT/"screenshots"/"verify-result.json").write_text(out, encoding="utf-8")
print(out)
