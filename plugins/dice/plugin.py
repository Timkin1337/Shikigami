"""Кости «Свинка» с {name}: бросаете кубик сколько хотите, очки копятся, но выпала единица — ход сгорел.
Кто первым наберёт 50 — победил. Она рискует по-своему: отстаёт — жадничает, ведёт — осторожничает. И реагирует на каждый провал.
"""
import asyncio
import json
import random
import time

from aiohttp import web

from core import bus, lines
from core.config import DATA
from core.tools import tool

TITLE = "Кости"
DESCRIPTION = "«Свинка» на костях против {name}: бросай или забирай, единица сжигает ход. До 50 очков."

SAVE = DATA / "dice.json"
GOAL = 50
score = {"me": 0, "her": 0}
g = {"me": 0, "her": 0, "turn_pts": 0, "turn": "me", "over": None, "log": [], "last": None}

LINES = {
    "start": [("Кости! До пятидесяти. Единица — и всё сгорело. Не жадничайте, господин.", "happy")],
    "my_bust": [("Единица! Ха-ха, всё сгорело!", "happy"), ("Ой. Сочувствую. Нет, правда. Немножко.", "happy")],
    "my_greedy": [("Вы жадный! Мне нравится. Бросайте ещё.", "happy")],
    "her_bust": [("Мо-у! Единица! Нечестно!", "angry"), ("Опять единица… кубик против меня.", "sad")],
    "her_good": [("Ещё и ещё… всё, забираю {pts}. Хи-хи.", "happy")],
    "her_win": [("Пятьдесят! Победа. Лисья удача, господин.", "happy")],
    "me_win": [("Вы набрали пятьдесят… Ладно. Поздравляю. Реванш?", "shy")],
}
lines.register("dice", LINES, {
    "start": "начинаете игру в кости «свинка» до 50 очков", "my_bust": "кости: у человека выпала единица, его очки за ход сгорели",
    "my_greedy": "кости: человек рискует и копит много очков за ход", "her_bust": "кости: у ТЕБЯ выпала единица, твои очки сгорели",
    "her_good": "кости: ты удачно бросила и забрала {pts} очков", "her_win": "кости: ТЫ набрала 50 и выиграла, человек проиграл",
    "me_win": "кости: человек набрал 50 и выиграл, ТЫ проиграла"})
GESTURE = {"happy": "happy", "angry": "angry", "shy": "shy", "sad": "nod", "neutral": "nod"}
_last = {"t": 0.0}


def say(kind, force=False, **fmt):
    if not force and time.time() - _last["t"] < 2.5:
        return ""
    _last["t"] = time.time()
    text, emo = lines.pick(f"dice.{kind}")
    text = text.format(**fmt)
    from core import voice
    bus.emit("avatar.state", state="idle", emotion=emo)
    bus.emit("avatar.gesture", name=GESTURE.get(emo, "nod"), seconds=2)
    asyncio.create_task(voice.speak(text, emotion=emo))
    return text


def state(text="", her_rolls=None):
    return {**g, "goal": GOAL, "score": score, "text": text, "her_rolls": her_rolls or []}


def _win(who):
    g["over"] = who
    score[who] += 1
    SAVE.write_text(json.dumps(score), encoding="utf-8")
    return say("her_win" if who == "her" else "me_win", force=True)


def her_wants_roll(turn_pts, mine, yours):
    if mine + turn_pts >= GOAL:
        return False
    if yours >= GOAL - 10:                     # хозяин почти выиграл — идёт ва-банк
        return True
    target = 25 if yours - mine > 15 else 20 if yours > mine else 15
    return turn_pts < target


def her_turn():
    """Весь ход за неё сразу; панель проигрывает броски по одному."""
    rolls, pts = [], 0
    while her_wants_roll(pts, g["her"], g["me"]):
        r = random.randint(1, 6)
        rolls.append(r)
        if r == 1:
            pts = 0
            break
        pts += r
    g["her"] += pts
    g["log"] = (g["log"] + [f"Она: {'-'.join(map(str, rolls))} → +{pts}"])[-8:]
    g.update(turn="me", turn_pts=0)
    if g["her"] >= GOAL:
        return rolls, _win("her")
    return rolls, say("her_bust") if pts == 0 else say("her_good", pts=pts) if pts >= 15 else ""


def new_game():
    g.update(me=0, her=0, turn_pts=0, turn="me", over=None, log=[], last=None)
    return state(say("start", force=True))


def roll():
    if g["over"] or g["turn"] != "me":
        return state()
    r = random.randint(1, 6)
    g["last"] = r
    if r == 1:
        g["log"] = (g["log"] + ["Вы: единица → +0"])[-8:]
        g["turn_pts"] = 0
        g["turn"] = "her"
        text = say("my_bust")
        rolls, t2 = her_turn()
        return state(t2 or text, rolls)
    g["turn_pts"] += r
    if g["me"] + g["turn_pts"] >= GOAL:          # дошёл до цели — забираем сам, кнопку не ждём
        return hold()
    return state(say("my_greedy") if g["turn_pts"] >= 20 and random.random() < 0.4 else "")


def hold():
    if g["over"] or g["turn"] != "me" or not g["turn_pts"]:
        return state()
    g["me"] += g["turn_pts"]
    g["log"] = (g["log"] + [f"Вы: +{g['turn_pts']}"])[-8:]
    g["turn_pts"] = 0
    if g["me"] >= GOAL:
        return state(_win("me"))
    g["turn"] = "her"
    rolls, text = her_turn()
    return state(text, rolls)


def setup(api):
    try:
        score.update(json.loads(SAVE.read_text(encoding="utf-8")))
    except Exception:
        pass

    @api.route("GET", "/state")
    async def r_state(_):
        return web.json_response(state())

    @api.route("POST", "/new")
    async def r_new(_):
        return web.json_response(new_game())

    @api.route("POST", "/roll")
    async def r_roll(_):
        return web.json_response(roll())

    @api.route("POST", "/hold")
    async def r_hold(_):
        return web.json_response(hold())


@tool("play_dice", "Сыграть с {name} в кости «свинка»: бросать или забирать очки, единица сжигает ход, до 50.",
      {}, [], group="plugin:dice")
async def play_dice():
    new_game()
    bus.emit("ui.open_plugin", name="dice", title=TITLE)
    return {"opened": "dice", "score": score}
