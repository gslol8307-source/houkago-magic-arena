#!/usr/bin/env python3
"""v0.4 全画面ボタン + 三人称向き修正の検証"""
import json, pathlib, subprocess, sys, time
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = ROOT / "screenshots-v04"
PORT = 8978
BASE = f"http://127.0.0.1:{PORT}/index.html"
server = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1"],
    cwd=ROOT / "apps-script", stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
errors, R = [], {}
three_local = pathlib.Path.home() / "workspace/.tmp-capture/three.min.js"
def make(browser, w=960, h=540, touch=False):
    ctx = browser.new_context(viewport={"width": w, "height": h}, has_touch=touch, is_mobile=touch)
    ctx.route("**/*", lambda r: r.fulfill(path=str(three_local), content_type="application/javascript")
              if "three" in r.request.url and r.request.url.endswith(".js") and three_local.exists()
              else r.continue_())
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append(str(e)))
    return ctx, pg
with sync_playwright() as pw:
    b = pw.chromium.launch(args=["--use-gl=swiftshader"])
    ctx, pg = make(b); pg.goto(BASE)
    pg.wait_for_function("window.__game"); pg.wait_for_timeout(700)
    pg.screenshot(path=str(SHOTS/"18-title-fullscreen-btn.png"))
    R["fs_btn_visible"] = pg.evaluate("(()=>{const r=document.getElementById('fsBtn').getBoundingClientRect();return r.width>0&&r.x>=0&&r.right<=innerWidth})()")
    pg.click("#fsBtn"); pg.wait_for_timeout(900)
    R["fullscreen_on"] = pg.evaluate("!!document.fullscreenElement")
    R["fs_label_on"] = pg.evaluate("document.getElementById('fsBtn').textContent")
    pg.screenshot(path=str(SHOTS/"19-fullscreen-title.png"))
    pg.click("#fsBtn"); pg.wait_for_timeout(700)
    R["fullscreen_off"] = pg.evaluate("!document.fullscreenElement")
    # 拒否時の案内（requestFullscreenを失敗させる）
    pg.evaluate("()=>{document.documentElement.requestFullscreen=()=>Promise.reject(new Error('denied'))}")
    pg.click("#fsBtn"); pg.wait_for_timeout(600)
    R["fs_denied_msg"] = pg.evaluate("document.getElementById('fsMsg').textContent")
    # TPS向き修正スクショ
    pg.evaluate("localStorage.setItem('hkView','tps')"); pg.reload()
    pg.wait_for_function("window.__game"); pg.wait_for_timeout(600)
    pg.click("#startBtn"); pg.wait_for_timeout(1000)
    pg.screenshot(path=str(SHOTS/"20-tps-back.png"))
    pg.keyboard.down("Shift"); pg.keyboard.down("w"); pg.wait_for_timeout(800)
    pg.screenshot(path=str(SHOTS/"21-tps-dash.png"))
    pg.keyboard.up("w"); pg.keyboard.up("Shift")
    ctx.close()
    # スマホ縦横ボタン画面内
    for name,w,h in [("portrait",390,844),("landscape",844,390)]:
        ctx, pg = make(b,w,h,touch=True); pg.goto(BASE)
        pg.wait_for_function("window.__game"); pg.wait_for_timeout(600)
        R[f"fs_btn_{name}"] = pg.evaluate("""(()=>{const r=document.getElementById('fsBtn').getBoundingClientRect();
          return {inside:r.x>=0&&r.y>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,
                  y:Math.round(r.y),b:Math.round(r.bottom),h:innerHeight}})()""")
        pg.screenshot(path=str(SHOTS/f"22-title-{name}.png"))
        ctx.close()
    b.close()
server.terminate()
R["js_errors"] = errors
print(json.dumps(R, ensure_ascii=False, indent=1))
(SHOTS/"verify-v04-fs-result.json").write_text(json.dumps(R, ensure_ascii=False, indent=1))
