#!/usr/bin/env python3
"""オンライン検証: (a)両者WebSocket (b)片方WS不可→5秒でP2P移行 (c)対戦中切断→P2P移行で状態継続
   (d)ホストWS不可でP2P作成→ゲスト合流 (e)CPU対戦 (f)スマホ縦横
   前提: NEONサーバーが 127.0.0.1:3100 で起動していること。"""
import json, os, pathlib, subprocess, sys, time, urllib.parse
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = ROOT / "screenshots-online"; SHOTS.mkdir(exist_ok=True)
PORT = 8974
BASE = f"http://127.0.0.1:{PORT}/index.html?hkServer=http://127.0.0.1:3100&hkPeerHost=127.0.0.1&hkPeerPort=9000"
server = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"],
    cwd=ROOT / "apps-script", stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.0)
peer_server = subprocess.Popen(["node", str(ROOT / "src/verify_peer_server.js")],
    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.0)
errors, results = [], {}
three_local = pathlib.Path.home() / "workspace/.tmp-capture/three.min.js"

def make_page(browser, w=800, h=450, touch=False):
    ctx = browser.new_context(viewport={"width": w, "height": h},
                              has_touch=touch, is_mobile=touch)
    def route(route):
        u = route.request.url
        if "three" in u and u.endswith(".js") and three_local.exists():
            route.fulfill(path=str(three_local), content_type="application/javascript")
        elif "peerjs" in u and pathlib.Path("/tmp/peerjs.min.js").exists():
            route.fulfill(path=str(ROOT / "src/verify_peer_shim.js"), content_type="application/javascript")
        else:
            route.continue_()
    ctx.route("**/*", route)
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
    page.on("console", lambda m: errors.append(f"console: {m.text}") if m.type == "error" else None)
    return ctx, page

def open_game(page, extra=""):
    page.goto(BASE + extra)
    page.wait_for_function("window.__game && window.__game.net", timeout=30000)
    page.wait_for_timeout(600)

def net(page):
    return page.evaluate("window.__game.net.state()")

def wait_net(page, expr, timeout=25000):
    page.wait_for_function(f"(()=>{{const s=window.__game.net.state();return {expr};}})()",
                           timeout=timeout)

def face_each_other(host, guest):
    # 6m離れて向き合う位置へ（移動同期の速度検証に引っかからないよう少しずつ寄せる代わりに
    # サーバー側位置が追いつくまで待つ）
    host.evaluate("(()=>{const g=window.__game;g.player.pos.set(0,0,3);g.G.yaw=0;g.G.pitch=0;})()")
    guest.evaluate("(()=>{const g=window.__game;g.player.pos.set(0,0,-3);g.G.yaw=Math.PI;g.G.pitch=0;})()")
    # サーバー側位置が追いつくまで待つ（速度検証で少しずつ寄る）
    for _ in range(40):
        ps = net(host)["players"]
        if len(ps) >= 2 and abs(ps[0]["z"] - 3) < 1.5 and abs(ps[1]["z"] + 3) < 1.5:
            break
        host.wait_for_timeout(500)

def shoot_until(host, guest, target_hp_below=100, max_sec=25):
    host.evaluate("window.__game.setFiring(true)")
    hp = 100
    for _ in range(max_sec * 2):
        host.wait_for_timeout(500)
        hp = guest.evaluate("window.__game.state().hp")
        if hp < target_hp_below:
            break
    host.evaluate("window.__game.setFiring(false)")
    return hp

try:
    with sync_playwright() as pw:
        launch_kw = {"args": ["--use-gl=swiftshader", "--enable-unsafe-swiftshader",
                              "--autoplay-policy=no-user-gesture-required",
                              "--disable-features=WebRtcHideLocalIpsWithMdns"]}
        proxy_url = None
        if proxy_url:
            u = urllib.parse.urlparse(proxy_url)
            launch_kw["proxy"] = {"server": f"http://{u.hostname}:{u.port}",
                                  "username": urllib.parse.unquote(u.username or ""),
                                  "password": urllib.parse.unquote(u.password or ""),
                                  "bypass": "127.0.0.1,localhost"}
        browser = pw.chromium.launch(**launch_kw)

        print('STEP (a) 両者WebSocket', flush=True)
        # ---------- (a) 両者WebSocket ----------
        _, host = make_page(browser); _, guest = make_page(browser)
        open_game(host); open_game(guest)
        host.fill("#nameInput", "う"); guest.fill("#nameInput", "へろ")
        host.screenshot(path=str(SHOTS / "01-title-online.png"))
        host.click("#createRoomBtn")
        wait_net(host, "s.transport==='ws' && s.code")
        code = net(host)["code"]; results["a_code"] = code
        guest.fill("#codeInput", code); guest.click("#joinRoomBtn")
        wait_net(guest, "s.transport==='ws' && s.phase==='lobby'")
        wait_net(host, "s.players.length===2")
        host.screenshot(path=str(SHOTS / "02-lobby-ws.png"))
        host.click("#lobbyStartBtn")
        wait_net(host, "s.phase==='playing'"); wait_net(guest, "s.phase==='playing'")
        results["a_transport"] = [net(host)["transport"], net(guest)["transport"]]
        face_each_other(host, guest)
        hp = shoot_until(host, guest, 90)
        results["a_guest_hp_after_shots"] = hp
        # 投げ・格闘・必殺ゲージ確認（ゲージは命中で増える）
        host.evaluate("window.__game.throwItem()"); host.wait_for_timeout(900)
        results["a_host_gauge"] = host.evaluate("window.__game.state().gauge")
        # キルまで撃つ
        host.evaluate("window.__game.setFiring(true)")
        for _ in range(60):
            if net(host)["players"] and max(p["kills"] for p in net(host)["players"]) >= 1:
                break
            host.wait_for_timeout(500)
        host.evaluate("window.__game.setFiring(false)")
        results["a_players_after_kill"] = net(host)["players"]
        host.screenshot(path=str(SHOTS / "03-play-ws.png"))
        guest.wait_for_timeout(3200)  # リスポーン
        results["a_guest_hp_after_respawn"] = guest.evaluate("window.__game.state().hp")
        # ゲスト退出 → ホストは結果画面
        guest.click("#leaveBtn"); guest.wait_for_timeout(800)
        results["a_host_phase_after_guest_leave"] = net(host)["phase"]
        host.screenshot(path=str(SHOTS / "04-result-ws.png"))
        host.close(); guest.close()

        print('STEP (b) ゲストWS不可', flush=True)
        # ---------- (b) ゲストWS不可 → 5秒でP2P移行 ----------
        _, host = make_page(browser); _, guest = make_page(browser)
        open_game(host); open_game(guest, "&hkBlockWs=1")
        host.fill("#nameInput", "う"); guest.fill("#nameInput", "へろ")
        host.click("#createRoomBtn")
        wait_net(host, "s.transport==='ws' && s.code")
        code = net(host)["code"]
        host.wait_for_timeout(2500)  # P2P待受の開始を待つ
        t0 = time.time()
        guest.fill("#codeInput", code); guest.click("#joinRoomBtn")
        wait_net(guest, "s.transport==='p2p' && s.phase==='lobby'", timeout=30000)
        wait_net(host, "s.transport==='p2p' && s.players.length===2", timeout=30000)
        results["b_migration_sec"] = round(time.time() - t0, 1)
        results["b_transport"] = [net(host)["transport"], net(guest)["transport"]]
        results["b_reason"] = net(host)["migrationReason"]
        host.screenshot(path=str(SHOTS / "05-lobby-p2p-migrated.png"))
        host.click("#lobbyStartBtn")
        wait_net(host, "s.phase==='playing'"); wait_net(guest, "s.phase==='playing'")
        face_each_other(host, guest)
        hp = shoot_until(host, guest, 90)
        results["b_guest_hp_after_shots"] = hp
        host.screenshot(path=str(SHOTS / "06-play-p2p.png"))
        results["b_netmode_text"] = host.evaluate("document.getElementById('netMode').textContent")
        host.close(); guest.close()

        print('STEP (c) 対戦中切断', flush=True)
        # ---------- (c) 対戦中切断 → 5秒 → P2P移行で状態継続 ----------
        _, host = make_page(browser); _, guest = make_page(browser)
        open_game(host); open_game(guest)
        host.fill("#nameInput", "う"); guest.fill("#nameInput", "へろ")
        host.click("#createRoomBtn"); wait_net(host, "s.transport==='ws' && s.code")
        code = net(host)["code"]
        guest.fill("#codeInput", code); guest.click("#joinRoomBtn")
        wait_net(guest, "s.transport==='ws' && s.phase==='lobby'")
        host.wait_for_timeout(2000)
        host.click("#lobbyStartBtn")
        wait_net(host, "s.phase==='playing'"); wait_net(guest, "s.phase==='playing'")
        face_each_other(host, guest)
        hp_before = shoot_until(host, guest, 90)
        time_before = net(host)["timeLeft"]
        # ゲストのWSを塞いで切断（再接続も失敗する状態）
        guest.evaluate("localStorage.setItem('hkBlockWs','1')")
        t0 = time.time()
        guest.evaluate("window.__game.net.NET.socket.disconnect()")
        wait_net(guest, "s.transport==='p2p'", timeout=30000)
        wait_net(host, "s.transport==='p2p'", timeout=30000)
        results["c_migration_sec"] = round(time.time() - t0, 1)
        guest.wait_for_timeout(600)
        results["c_hp_before"] = hp_before
        results["c_guest_hp_after"] = guest.evaluate("window.__game.state().hp")
        results["c_time_before"] = time_before
        results["c_time_after"] = net(host)["timeLeft"]
        results["c_players"] = net(host)["players"]
        host.screenshot(path=str(SHOTS / "07-play-migrated-midmatch.png"))
        host.close(); guest.close()

        print('STEP (d) ホストWS不可', flush=True)
        # ---------- (d) ホストWS不可でP2P作成 → ゲスト（WS可）合流 ----------
        _, host = make_page(browser); _, guest = make_page(browser)
        open_game(host, "&hkBlockWs=1"); open_game(guest)
        host.fill("#nameInput", "う"); guest.fill("#nameInput", "へろ")
        t0 = time.time()
        host.click("#createRoomBtn")
        wait_net(host, "s.transport==='p2p' && s.code", timeout=30000)
        results["d_host_create_sec"] = round(time.time() - t0, 1)
        code = net(host)["code"]
        guest.fill("#codeInput", code); guest.click("#joinRoomBtn")
        wait_net(guest, "s.transport==='p2p' && s.phase==='lobby'", timeout=30000)
        wait_net(host, "s.players.length===2", timeout=30000)
        results["d_transport"] = [net(host)["transport"], net(guest)["transport"]]
        host.click("#lobbyStartBtn")
        wait_net(guest, "s.phase==='playing'")
        results["d_playing"] = True
        host.close(); guest.close()

        print('STEP (e) CPU対戦', flush=True)
        # ---------- (e) CPU対戦 ----------
        _, page = make_page(browser)
        open_game(page)
        page.click("#startBtn"); page.wait_for_timeout(1500)
        st = page.evaluate("window.__game.state()")
        results["e_cpu"] = {"mode": st["mode"], "enemies": len(st["enemyHp"])}
        page.screenshot(path=str(SHOTS / "08-cpu.png"))
        page.close()

        print('STEP (f) スマホ縦横', flush=True)
        # ---------- (f) スマホ縦横 ----------
        for label, w, h in [("portrait", 390, 844), ("landscape", 844, 390)]:
            _, page = make_page(browser, w, h, touch=True)
            open_game(page)
            page.screenshot(path=str(SHOTS / f"09-mobile-title-{label}.png"))
            page.click("#startBtn"); page.wait_for_timeout(1200)
            boxes = page.evaluate("""(()=>{const out={};for(const id of ['btnFire','btnMelee','btnThrow','btnJump','btnDash','btnUlt','stickBase']){
              const r=document.getElementById(id).getBoundingClientRect();
              out[id]={x:r.x,y:r.y,right:r.right,bottom:r.bottom,w:innerWidth,h:innerHeight};}return out;})()""")
            results[f"f_{label}_buttons_in_view"] = all(
                b["x"] >= -1 and b["y"] >= -1 and b["right"] <= b["w"] + 1 and b["bottom"] <= b["h"] + 1
                for b in boxes.values())
            page.screenshot(path=str(SHOTS / f"10-mobile-game-{label}.png"))
            page.close()

        browser.close()
finally:
    server.terminate(); peer_server.terminate()

results["js_errors"] = errors
print(json.dumps(results, ensure_ascii=False, indent=1))
(SHOTS / "verify-online-result.json").write_text(json.dumps(results, ensure_ascii=False, indent=1))
