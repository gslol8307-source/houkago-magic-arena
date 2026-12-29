#!/usr/bin/env python3
"""v0.4三人称検証 + オンライン入口/対戦（ローカルNEONサーバー3100前提）"""
import json, pathlib, subprocess, sys, time
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = ROOT / "screenshots-v04"
PORT = 8977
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
    ctx, pg = make(b); open_game(pg)
    pg.evaluate("localStorage.removeItem('hkView')"); pg.reload()
    pg.wait_for_function("window.__game"); pg.wait_for_timeout(600)
    pg.click("#startBtn"); pg.wait_for_timeout(900)
    pg.screenshot(path=str(SHOTS/"09-fps.png"))
    pg.click("#viewBtn"); pg.wait_for_timeout(700)
    R["view_after_btn"] = pg.evaluate("window.__game.state().view")
    R["saved"] = pg.evaluate("localStorage.getItem('hkView')")
    R["self_visible"] = pg.evaluate("window.__game.selfModel().group.visible")
    pg.screenshot(path=str(SHOTS/"10-tps.png"))
    # TPS射撃しながらドラッグ
    y0 = pg.evaluate("window.__game.G.yaw"); s0 = pg.evaluate("window.__game.state().shots")
    pg.mouse.move(480,270); pg.mouse.down(); pg.mouse.move(660,270,steps=10); pg.wait_for_timeout(450)
    pg.screenshot(path=str(SHOTS/"11-tps-firing.png")); pg.mouse.up()
    R["tps_fire_drag"] = {"yawDelta": round(pg.evaluate("window.__game.G.yaw")-y0,3),
                          "shotsDelta": pg.evaluate("window.__game.state().shots")-s0,
                          "roll": pg.evaluate("window.__game.camera.rotation.z")}
    # TPSダッシュ+ジャンプ
    pg.keyboard.down("Shift"); pg.keyboard.down("w"); pg.wait_for_timeout(900)
    pg.keyboard.press(" "); pg.wait_for_timeout(350)
    pg.screenshot(path=str(SHOTS/"12-tps-dash-jump.png"))
    pg.keyboard.up("w"); pg.keyboard.up("Shift")
    # 格闘・投げ・必殺モーション
    pg.evaluate("window.__game.melee()"); pg.wait_for_timeout(200)
    pg.screenshot(path=str(SHOTS/"13-tps-melee.png"))
    pg.evaluate("window.__game.throwItem()"); pg.wait_for_timeout(250)
    pg.evaluate("(()=>{window.__game.addGauge(100);window.__game.castUlt();})()")
    pg.wait_for_timeout(900); pg.screenshot(path=str(SHOTS/"14-tps-ult.png"))
    # 壁際カメラ（北端で北向き＝カメラが校舎側）
    pg.evaluate("(()=>{const g=window.__game;g.player.pos.set(0,0,-28);g.G.yaw=0;g.G.pitch=0;})()")
    pg.wait_for_timeout(600)
    R["wall_cam"] = pg.evaluate("(()=>{const c=window.__game.camera.position;return{x:+c.x.toFixed(2),y:+c.y.toFixed(2),z:+c.z.toFixed(2)}})()")
    pg.screenshot(path=str(SHOTS/"15-tps-wall.png"))
    # Vキーで戻す
    pg.keyboard.press("v"); pg.wait_for_timeout(400)
    R["view_after_v"] = pg.evaluate("window.__game.state().view")
    ctx.close()
    # スマホTPS
    ctx, pg = make(b, 844, 390, touch=True); open_game(pg)
    pg.tap("#startBtn"); pg.wait_for_timeout(800); pg.tap("#viewBtn"); pg.wait_for_timeout(700)
    R["mobile_view"] = pg.evaluate("window.__game.state().view")
    pg.screenshot(path=str(SHOTS/"16-tps-mobile.png"))
    ctx.close()
    # オンライン: 2ページ作成→参加→開始→TPS切替→ダメージ
    c1, h = make(b); c2, g = make(b)
    open_game(h); open_game(g)
    h.fill("#nameInput","う"); h.click("#createRoomBtn")
    h.wait_for_function("window.__game.net && window.__game.net.state().code", timeout=20000)
    code = h.evaluate("window.__game.net.state().code")
    g.fill("#nameInput","へろ"); g.fill("#codeInput",code); g.click("#joinRoomBtn")
    g.wait_for_timeout(2500)
    h.click("#lobbyStartBtn"); h.wait_for_timeout(3000); g.wait_for_timeout(1500)
    h.evaluate("window.__game.setView('tps')")
    h.evaluate("(()=>{const x=window.__game;x.player.pos.set(0,0,3);x.G.yaw=0;x.G.pitch=0;})()")
    g.evaluate("(()=>{const x=window.__game;x.player.pos.set(0,0,-3);x.G.yaw=Math.PI;x.G.pitch=0;})()")
    h.wait_for_timeout(2500)
    hp0 = g.evaluate("window.__game.state().hp")
    h.evaluate("window.__game.setFiring(true)"); h.wait_for_timeout(2500)
    h.evaluate("window.__game.setFiring(false)")
    hp1 = g.evaluate("window.__game.state().hp")
    R["online"] = {"code": code, "hostView": h.evaluate("window.__game.state().view"),
                   "guestHp": [hp0, hp1], "hostMode": h.evaluate("window.__game.state().mode")}
    h.screenshot(path=str(SHOTS/"17-online-tps.png"))
    c1.close(); c2.close(); b.close()
server.terminate()
R["js_errors"] = errors
print(json.dumps(R, ensure_ascii=False, indent=1))
(SHOTS/"verify-v04-tps-result.json").write_text(json.dumps(R, ensure_ascii=False, indent=1))
