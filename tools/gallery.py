"""Build the offline design comparison from real WebView captures."""
from pathlib import Path
from base64 import b64encode
import json

root = Path(__file__).resolve().parents[1]
screens = ('wittera', 'wittera-night', 'classic', 'classic-night', 'preview', 'night', 'console-light', 'console', 'focus', 'focus-night')
images = []
for name in screens:
    image = (root / '.tools' / (name + '.png')).read_bytes()
    assert image.startswith(b'\x89PNG')
    images.append('data:image/png;base64,' + b64encode(image).decode('ascii'))

html = """<!doctype html>
<html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Wittera · Оформление</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#e3e3dd;background:#151615;font:14px 'Segoe UI',sans-serif;min-height:100vh;display:flex;flex-direction:column;align-items:center}
header,footer{width:min(95vw,1550px);display:flex;align-items:center;justify-content:space-between;gap:14px;padding:18px 0}
strong{font:600 24px "Segoe UI",sans-serif;letter-spacing:-1px}
button{color:#bbbcb8;background:transparent;cursor:pointer;font:inherit;border:none;padding:9px 16px;border-radius:4px}
button[aria-pressed=true]{color:#1e1f1d;background:#e2e2da}button:hover{box-shadow:inset 0 0 0 1px #999}
div{display:flex;align-items:center;gap:3px}
img{display:block;width:min(95vw,1550px);height:calc(100vh - 151px);object-fit:contain;min-height:170px}
footer{color:#c1c1bd}small{color:#999;font-size:12px}
header div{flex-wrap:wrap;justify-content:center}@media(max-width:980px){header,footer{flex-direction:column}img{height:auto}button{padding:9px 12px}}
</style>
<header><strong>Wittera</strong>
<div><button data-d="0">Wittera style</button><button data-d="1">Classic</button><button data-d="2">Атлас</button><button data-d="3">Пульт</button><button data-d="4">Фокус</button></div>
<div><button data-t="0">Светлая</button><button data-t="1">Ночная</button></div></header>
<img alt="Интерфейс Wittera">
<footer><span aria-live="polite"></span><small>← → &nbsp; оформление &nbsp; · &nbsp; ↑ ↓ &nbsp; тема</small></footer>
<script>
const frames=FRAMES_HERE;
const notes=['Wittera style  /  Горизонтальные инструменты, обычный шрифт и действия с файлом без гравюры.', 'Classic  /  Вертикальная панель, проводник, редактор и приветствие агента.', 'Атлас  /  Горная гравюра, дерево проекта слева и разбор файла справа.','Пульт  /  Агент слева. Столбцы показывают длину строк и служат для перехода к коду.','Фокус  /  Структура файла на полях, диалог с агентом под редактором.'];
let d=0,t=0;
function paint(){
 document.querySelector('img').src=frames[2*d+t];
 document.querySelector('span').textContent=notes[d];
 document.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(+b.dataset.d===d||+b.dataset.t===t)));
}
for(const button of document.querySelectorAll('button'))button.onclick=()=>{
 d=Number(button.dataset.d??d); t=Number(button.dataset.t??t); paint()
}
onkeydown=e=>{
 if(e.key==='ArrowRight')d=(d+1)%notes.length;else if(e.key==='ArrowLeft')d=(d+notes.length-1)%notes.length;
 else if(['ArrowUp','ArrowDown'].includes(e.key))t=1-t;else return;
 e.preventDefault();paint()
}
paint();
</script></html>"""
(root / 'release' / 'Wittera-designs.html').write_text(html.replace('FRAMES_HERE',json.dumps(images)), encoding='utf8')
