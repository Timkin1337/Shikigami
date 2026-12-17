"""2048 в панели, а {name} болеет за хозяина: радуется большим плиткам, ахает на рекорде, подкалывает на проигрыше.

Сама игра идёт в panel.html (мгновенно, без сети); сюда приходят только события для реплик и рекорд.
"""
import asyncio
import json
import time

from aiohttp import web

from core import bus, lines
from core.config import DATA
from core.tools import tool

TITLE = "2048"
DESCRIPTION = "Складывайте плитки до 2048, а {name} комментирует каждую большую."

SAVE = DATA / "g2048.json"
score = {"best": 0, "max_tile": 0, "games": 0}

LINES = {
    "start": [("2048? Двигайте плитки стрелками. Я буду смотреть. Внимательно.", "neutral")],
    "t128": [("Сто двадцать восемь. Неплохое начало.", "neutral")],
    "t512": [("Пятьсот двенадцать! Ого, а вы стараетесь.", "surprised")],
    "t1024": [("Тысяча двадцать четыре! Не дышите, господин…", "surprised")],
    "t2048": [("Две тысячи сорок восемь! Вы правда это сделали! …Я не впечатлена. Совсем чуть-чуть.", "happy")],
    "over_record": [("Новый рекорд — {score}! Ладно, это было красиво.", "happy")],
    "over": [("Всё, ходов нет. {score} очков. Бывает, хмф.", "sad"), ("Застряли! А я говорила — не загоняйте в угол.", "happy")],
}
lines.register("g2048", LINES, {
    "start": "человек начал играть в 2048, ты смотришь", "t128": "2048: у человека плитка 128",
    "t512": "2048: у человека плитка 512, это уже хорошо", "t1024": "2048: у человека плитка 1024, почти победа",
    "t2048": "2048: человек собрал плитку 2048 — победа", "over_record": "2048: игра кончилась, у человека новый рекорд {score} очков",
    "over": "2048: ходов нет, игра кончилась, {score} очков"})
GESTURE = {"happy": "happy", "surprised": "nod", "sad": "nod", "neutral": "nod"}
_last = {"t": 0.0}


def say(kind, force=False, **fmt):
    if not force and time.time() - _last["t"] < 3:
        return ""
    _last["t"] = time.time()
    text, emo = lines.pick(f"g2048.{kind}")
    text = text.format(**fmt)
    from core import voice
    bus.emit("avatar.state", state="idle", emotion=emo)
    bus.emit("avatar.gesture", name=GESTURE.get(emo, "nod"), seconds=2)
    asyncio.create_task(voice.speak(text, emotion=emo))
    return text


def event(kind, value=0):
    value = int(value or 0)
    text = ""
    if kind == "start":
        text = say("start", force=True)
    elif kind == "tile" and value in (128, 512, 1024, 2048):
        score["max_tile"] = max(score["max_tile"], value)
        text = say(f"t{value}", force=value >= 1024)
    elif kind == "over":
        score["games"] += 1
        rec = value > score["best"]
        score["best"] = max(score["best"], value)
        text = say("over_record" if rec else "over", force=True, score=value)
    SAVE.write_text(json.dumps(score), encoding="utf-8")
    return {"text": text, "score": score}


def setup(api):
    try:
        score.update(json.loads(SAVE.read_text(encoding="utf-8")))
    except Exception:
        pass

    @api.route("GET", "/state")
    async def r_state(_):
        return web.json_response({"score": score})

    @api.route("POST", "/event")
    async def r_event(r):
        b = await r.json()
        return web.json_response(event(b.get("kind"), b.get("value")))


@tool("play_2048", "Открыть 2048 — {name} смотрит и комментирует. Возвращает рекорд хозяина.", {}, [], group="plugin:2048")
async def play_2048():
    bus.emit("ui.open_plugin", name="2048", title=TITLE)
    return {"opened": "2048", "score": score}
