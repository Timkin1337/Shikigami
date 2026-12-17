"""«Четыре в ряд» против {name}: поле 7×6, фишки падают вниз. Она считает ходы минимаксом (глубина по сложности)
и комментирует: заметила вашу угрозу, нашла свою, выиграла или проиграла.
"""
import asyncio
import json
import random
import time

from aiohttp import web

from core import bus, lines
from core.config import DATA
from core.tools import tool, I

TITLE = "Четыре в ряд"
DESCRIPTION = "Соберите четыре фишки в линию раньше {name}. Три уровня сложности, счёт хранится."

SAVE = DATA / "connect4.json"
W, H = 7, 6
score = {"me": 0, "her": 0, "draw": 0}
g = {"board": [[""] * W for _ in range(H)], "level": 2, "over": None, "line": None, "last": None}
DEPTH = {1: 1, 2: 3, 3: 5}

LINES = {
    "start": [("Четыре в ряд? Ходите. Я всё равно вижу на три хода вперёд.", "happy")],
    "block": [("Ага! Думали, я не замечу?", "happy"), ("Не-а. Эту дырочку я закрыла.", "neutral")],
    "threat": [("Хи-хи. Смотрите внимательно, господин.", "happy")],
    "her_win": [("Четыре! Моя победа.", "happy"), ("Я же предупреждала. Ещё партию?", "happy")],
    "me_win": [("Что?! Как вы это собрали?! Реванш!", "angry"), ("…Ладно, ваша взяла. В этот раз.", "shy")],
    "draw": [("Поле кончилось. Ничья, хмпф.", "neutral")],
}
lines.register("connect4", LINES, {
    "start": "начинаете «четыре в ряд», человек ходит первым", "block": "«четыре в ряд»: ты помешала человеку собрать линию",
    "threat": "«четыре в ряд»: у тебя появилась угроза собрать линию", "her_win": "«четыре в ряд»: ТЫ выиграла, человек проиграл",
    "me_win": "«четыре в ряд»: человек выиграл, ТЫ проиграла", "draw": "«четыре в ряд»: ничья"})
GESTURE = {"happy": "happy", "angry": "angry", "shy": "shy", "neutral": "nod"}
_last = {"t": 0.0}


def say(kind, force=False):
    if not force and time.time() - _last["t"] < 3:
        return ""
    _last["t"] = time.time()
    text, emo = lines.pick(f"connect4.{kind}")
    from core import voice
    bus.emit("avatar.state", state="idle", emotion=emo)
    bus.emit("avatar.gesture", name=GESTURE.get(emo, "nod"), seconds=2)
    asyncio.create_task(voice.speak(text, emotion=emo))
    return text


def drop_row(b, col):
    for r in range(H - 1, -1, -1):
        if not b[r][col]:
            return r
    return None


def find_line(b, p):
    for r in range(H):
        for c in range(W):
            for dr, dc in ((0, 1), (1, 0), (1, 1), (1, -1)):
                cells = [(r + dr * k, c + dc * k) for k in range(4)]
                if all(0 <= y < H and 0 <= x < W and b[y][x] == p for y, x in cells):
                    return cells
    return None


def full(b):
    return all(b[0])


def _eval(b):
    """Оценка позиции для «O» (она): окна по 4 клетки, центр ценнее."""
    s = sum(3 for r in range(H) if b[r][W // 2] == "O") - sum(3 for r in range(H) if b[r][W // 2] == "X")
    for r in range(H):
        for c in range(W):
            for dr, dc in ((0, 1), (1, 0), (1, 1), (1, -1)):
                cells = [(r + dr * k, c + dc * k) for k in range(4)]
                if not all(0 <= y < H and 0 <= x < W for y, x in cells):
                    continue
                w = [b[y][x] for y, x in cells]
                o, x_ = w.count("O"), w.count("X")
                if o and not x_:
                    s += (0, 1, 4, 20)[o - 1] if o < 4 else 1000
                elif x_ and not o:
                    s -= (0, 1, 5, 25)[x_ - 1] if x_ < 4 else 1000
    return s


ORDER = [3, 2, 4, 1, 5, 0, 6]          # центр первым — альфа-бета режет больше


def minimax(b, depth, alpha, beta, me):
    if find_line(b, "O"):
        return 100000 + depth, None
    if find_line(b, "X"):
        return -100000 - depth, None
    if depth == 0 or full(b):
        return _eval(b), None
    best_col = None
    best = -10**9 if me else 10**9
    for c in ORDER:
        r = drop_row(b, c)
        if r is None:
            continue
        b[r][c] = "O" if me else "X"
        sc, _ = minimax(b, depth - 1, alpha, beta, not me)
        b[r][c] = ""
        if (me and sc > best) or (not me and sc < best) or best_col is None:
            best, best_col = sc, c
        if me:
            alpha = max(alpha, sc)
        else:
            beta = min(beta, sc)
        if alpha >= beta:
            break
    return best, best_col


def wins_now(b, p):
    """Колонки, куда игрок p выиграет одним ходом."""
    out = []
    for c in range(W):
        r = drop_row(b, c)
        if r is None:
            continue
        b[r][c] = p
        if find_line(b, p):
            out.append(c)
        b[r][c] = ""
    return out


def her_col(b):
    free = [c for c in range(W) if drop_row(b, c) is not None]
    if g["level"] == 1 and random.random() < 0.35:
        return random.choice(free)
    return minimax(b, DEPTH[g["level"]], -10**9, 10**9, True)[1]


def state(text=""):
    return {**g, "score": score, "text": text}


def _finish(winner, line):
    g["over"], g["line"] = winner, line
    score[{"O": "her", "X": "me", "draw": "draw"}[winner]] += 1
    SAVE.write_text(json.dumps(score), encoding="utf-8")
    return say({"O": "her_win", "X": "me_win", "draw": "draw"}[winner], force=True)


async def new_game(level=None, she_starts=False):
    g.update(board=[[""] * W for _ in range(H)], over=None, line=None, last=None)
    if level:
        g["level"] = max(1, min(3, int(level)))
    text = say("start", force=True)
    if she_starts:
        g["board"][H - 1][3] = "O"
        g["last"] = [H - 1, 3]
    return state(text)


async def move(col):
    b = g["board"]
    if g["over"] or not 0 <= col < W or drop_row(b, col) is None:
        return state()
    r = drop_row(b, col)
    b[r][col] = "X"
    g["last"] = [r, col]
    if line := find_line(b, "X"):
        return state(_finish("X", line))
    if full(b):
        return state(_finish("draw", None))
    threat = wins_now(b, "X")                                          # куда хозяин выиграл бы следующим ходом
    await asyncio.sleep(0.4)                                           # «думает»
    c = await asyncio.to_thread(her_col, [row[:] for row in b])        # глубина 5 — до секунды, ядро не держим
    blocked = c in threat
    r = drop_row(b, c)
    b[r][c] = "O"
    g["last"] = [r, c]
    if line := find_line(b, "O"):
        return state(_finish("O", line))
    if full(b):
        return state(_finish("draw", None))
    text = say("block") if blocked else say("threat") if wins_now(b, "O") and random.random() < 0.5 else ""
    return state(text)


def setup(api):
    try:
        score.update(json.loads(SAVE.read_text(encoding="utf-8")))
    except Exception:
        pass

    @api.route("GET", "/state")
    async def r_state(_):
        return web.json_response(state())

    @api.route("POST", "/new")
    async def r_new(r):
        b = await r.json()
        return web.json_response(await new_game(b.get("level"), b.get("she_starts")))

    @api.route("POST", "/move")
    async def r_move(r):
        return web.json_response(await move(int((await r.json()).get("col", -1))))


@tool("play_connect4", "Сыграть с {name} в «четыре в ряд» (7×6, фишки падают вниз). Сложность 1–3.",
      {"level": I("Сложность 1-3")}, [], group="plugin:connect4")
async def play_connect4(level=None):
    await new_game(level)
    bus.emit("ui.open_plugin", name="connect4", title=TITLE)
    return {"opened": "connect4", "level": g["level"], "score": score}
