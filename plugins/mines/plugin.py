"""Сапёр в панели; {name} сидит рядом: ойкает на взрыве, хвалит за быстрые победы, помнит рекорды по уровням.

Поле считается в panel.html; сюда — только события для реплик и лучшее время.
"""
import asyncio
import json
import time

from aiohttp import web

from core import bus, lines
from core.config import DATA
from core.tools import tool, S

TITLE = "Сапёр"
DESCRIPTION = "Классический сапёр на трёх уровнях, {name} переживает за каждую клетку."

SAVE = DATA / "mines.json"
LEVELS = ("easy", "mid", "hard")
score = {"best": {k: 0 for k in LEVELS}, "win": 0, "boom": 0}

LINES = {
    "start": [("Сапёр? Только осторожно, господин. Я не хочу снова слышать «бум».", "neutral")],
    "boom": [("БУМ! …Вы живы? Я испугалась.", "surprised"), ("Ай! Это была мина. Хмф, я бы обошла.", "sad")],
    "boom_early": [("Уже?! Вы даже не начали!", "surprised")],
    "win": [("Все мины найдены! За {sec} секунд. Ладно, вы герой.", "happy")],
    "record": [("Рекорд! {sec} секунд! Как вы так быстро?", "surprised")],
}
lines.register("mines", LINES, {
    "start": "человек начинает играть в сапёра", "boom": "сапёр: человек подорвался на мине",
    "boom_early": "сапёр: человек подорвался почти сразу", "win": "сапёр: человек нашёл все мины за {sec} секунд",
    "record": "сапёр: человек побил свой рекорд времени, {sec} секунд"})
GESTURE = {"happy": "happy", "surprised": "nod", "sad": "nod", "neutral": "nod"}


def say(kind, **fmt):
    text, emo = lines.pick(f"mines.{kind}")
    text = text.format(**fmt)
    from core import voice
    bus.emit("avatar.state", state="idle", emotion=emo)
    bus.emit("avatar.gesture", name=GESTURE.get(emo, "nod"), seconds=2)
    asyncio.create_task(voice.speak(text, emotion=emo))
    return text


_last_start = {"t": 0.0}


def event(kind, level="easy", sec=0, opened=0):
    level = level if level in LEVELS else "easy"
    sec = int(sec or 0)
    text = ""
    if kind == "start":
        if time.time() - _last_start["t"] > 60:            # не на каждую новую партию подряд
            text = say("start")
        _last_start["t"] = time.time()
    elif kind == "boom":
        score["boom"] += 1
        text = say("boom_early" if int(opened or 0) < 5 else "boom")
    elif kind == "win":
        score["win"] += 1
        best = score["best"][level]
        rec = not best or sec < best
        if rec:
            score["best"][level] = sec
        text = say("record" if rec and best else "win", sec=sec)
    SAVE.write_text(json.dumps(score), encoding="utf-8")
    return {"text": text, "score": score}


def setup(api):
    try:
        saved = json.loads(SAVE.read_text(encoding="utf-8"))
        score["best"].update(saved.get("best", {}))
        score.update({k: saved[k] for k in ("win", "boom") if k in saved})
    except Exception:
        pass

    @api.route("GET", "/state")
    async def r_state(_):
        return web.json_response({"score": score})

    @api.route("POST", "/event")
    async def r_event(r):
        b = await r.json()
        return web.json_response(event(b.get("kind"), b.get("level"), b.get("sec"), b.get("opened")))


@tool("play_mines", "Открыть сапёра — {name} переживает и комментирует. Уровни easy, mid, hard.",
      {"level": S("easy | mid | hard", enum=list(LEVELS))}, [], group="plugin:mines")
async def play_mines(level=None):
    bus.emit("ui.open_plugin", name="mines", title=TITLE, tab=level if level in LEVELS else None)
    return {"opened": "mines", "score": score}
