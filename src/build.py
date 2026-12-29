#!/usr/bin/env python3
"""src/head.html + src/game.js + src/loader.js を組み立てて
apps-script/index.html (Apps Scriptにそのまま貼れる単一HTML) を作る。"""
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
head = (ROOT / "src/head.html").read_text(encoding="utf-8")
game = (ROOT / "src/game.js").read_text(encoding="utf-8")
loader = (ROOT / "src/loader.js").read_text(encoding="utf-8")

assert "</script" not in game, "game.js に </script が含まれている"
html = (
    head
    + "function startGame(){\n"
    + game
    + "\n}\n"
    + loader
    + "</script>\n</body>\n</html>\n"
)
out = ROOT / "apps-script/index.html"
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(html, encoding="utf-8")
print(f"built {out} ({len(html)} bytes)")
