"""Виселица с {name}: она загадывает слово, хозяин угадывает буквы, она комментирует каждую.

Слова — из своего списка (мгновенно) или придумывает модель по теме. Вместо виселицы — лисий хвост из 7 частей.
"""
import asyncio
import json
import random
import re

from aiohttp import web

from core import bus, lines
from core.config import DATA
from core.tools import tool, S

TITLE = "Виселица"
DESCRIPTION = "{name} загадывает слово — угадывайте буквы, пока у лисы не кончились хвосты."

SAVE = DATA / "hangman.json"
score = {"win": 0, "lose": 0, "streak": 0, "best_streak": 0}
MAX_MISS = 7
WORDS = [("лисица", "рыжая и хитрая, как я"), ("храм", "там гадают на омикудзи"), ("сакура", "цветёт весной в Японии"),
         ("компьютер", "вы на нём сидите целый день"), ("клавиатура", "по ней вы стучите"), ("чайник", "кипятит воду"),
         ("подушка", "на ней спят"), ("мандарин", "пахнет Новым годом"), ("вулкан", "огнедышащая гора"),
         ("радуга", "после дождя"), ("телескоп", "смотреть на звёзды"), ("паровоз", "чух-чух"), ("библиотека", "много книг"),
         ("шоколад", "сладкое, коричневое"), ("снеговик", "морковка вместо носа"), ("бумеранг", "всегда возвращается"),
         ("фонарь", "светит ночью"), ("карандаш", "им рисуют и пишут"), ("ниндзя", "тихий воин в чёрном"),
         ("дракон", "летает и дышит огнём"), ("пельмени", "лепят всей семьёй"), ("гитара", "шесть струн"),
         ("самурай", "катана и честь"), ("кактус", "колючий цветок"), ("улитка", "носит дом на себе"),
         ("пингвин", "птица, которая не летает"), ("космонавт", "летает к звёздам"), ("молния", "вспышка в грозу"),
         ("будильник", "звенит по утрам, вы его ненавидите"), ("одеяло", "под ним тепло"), ("зонтик", "от дождя"),
         ("кимоно", "японская одежда"), ("фейерверк", "салют в небе"), ("шахматы", "конь, ферзь, мат"),
         ("морковка", "оранжевая, хрустит"), ("медуза", "прозрачная и жжётся"), ("скрипка", "смычок и четыре струны"),
         ("пирамида", "в Египте"), ("маяк", "светит кораблям"), ("крокодил", "зелёный, с зубами")]
game = {"word": "", "hint": "", "guessed": [], "over": None}

LINES = {
    "start": [("Я загадала слово. Угадывайте по буквам — у меня семь хвостов, не больше.", "happy")],
    "hit": [("Есть такая. Хмф.", "neutral"), ("Угадали букву. Повезло.", "shy")],
    "miss": [("Нет такой! Минус хвост.", "happy"), ("Мимо. Мои хвостики, господин!", "sad")],
    "danger": [("Последний хвост остался! Осторожнее!", "surprised")],
    "win": [("Угадали! Ладно… вы умный. Немножко.", "shy"), ("Это «{word}». Как вы догадались?!", "surprised")],
    "lose": [("Хвосты кончились! Было слово «{word}». Я победила.", "happy")],
}
lines.register("hangman", LINES, {
    "start": "виселица: ты загадала слово, человек угадывает буквы", "hit": "виселица: человек угадал букву",
    "miss": "виселица: человек назвал букву, которой нет", "danger": "виселица: у человека осталась последняя попытка",
    "win": "виселица: человек отгадал твоё слово {word}", "lose": "виселица: человек не отгадал, слово было {word}, ты победила"})
GESTURE = {"happy": "happy", "angry": "angry", "shy": "shy", "sad": "nod", "surprised": "nod", "neutral": "nod"}


def say(kind, **fmt):
    text, emo = lines.pick(f"hangman.{kind}")
    text = text.format(**fmt)
    from core import voice
    bus.emit("avatar.state", state="idle", emotion=emo)
    bus.emit("avatar.gesture", name=GESTURE.get(emo, "nod"), seconds=2)
    asyncio.create_task(voice.speak(text, emotion=emo))
    return text


def _norm(ch):
    return ch.lower().replace("ё", "е")


def misses():
    return [c for c in game["guessed"] if c not in _norm(game["word"])]


def state(text=""):
    w = _norm(game["word"])
    shown = "" if not game["word"] else " ".join(c if c in game["guessed"] or game["over"] else "_" for c in w)
    return {"mask": shown, "hint": game["hint"], "guessed": game["guessed"], "misses": len(misses()), "max": MAX_MISS,
            "over": game["over"], "word": game["word"] if game["over"] else None, "score": score, "text": text}


async def _llm_word(topic):
    from core import llm
    txt = await llm.simple(f"Загадай одно русское существительное для игры в виселицу, тема: {topic}. 5–10 букв, без дефисов, "
                           'известное слово. Ответ — только JSON: {"word": "слово", "hint": "короткая подсказка без этого слова"}',
                           max_tokens=120)
    m = re.search(r"\{.*\}", txt or "", re.S)
    d = json.loads(m.group(0)) if m else {}
    w = str(d.get("word", "")).strip().lower()
    return (w, str(d.get("hint", ""))) if re.fullmatch(r"[а-яё]{4,12}", w) else None


async def new_game(topic=None):
    pick = None
    if topic:
        try:
            pick = await _llm_word(topic)
        except Exception:
            pick = None             # модель не ответила — берём из своего списка
    game.update(word=(pick or random.choice(WORDS))[0], hint=(pick or ("", ""))[1], guessed=[], over=None)
    if not pick:
        game["hint"] = next(h for w, h in WORDS if w == game["word"])
    return state(say("start"))


def _save():
    SAVE.write_text(json.dumps(score, ensure_ascii=False), encoding="utf-8")


def letter(ch):
    ch = _norm(ch or "")[:1]
    if not game["word"] or game["over"] or not re.fullmatch(r"[а-я]", ch) or ch in game["guessed"]:
        return state()
    game["guessed"].append(ch)
    w = _norm(game["word"])
    if all(c in game["guessed"] for c in w):
        game["over"] = "me"
        score["win"] += 1
        score["streak"] += 1
        score["best_streak"] = max(score["best_streak"], score["streak"])
        _save()
        return state(say("win", word=game["word"]))
    if len(misses()) >= MAX_MISS:
        game["over"] = "her"
        score["lose"] += 1
        score["streak"] = 0
        _save()
        return state(say("lose", word=game["word"]))
    if ch in w:
        return state(say("hit") if random.random() < 0.4 else "")     # не на каждую букву — иначе тараторит
    return state(say("danger") if len(misses()) == MAX_MISS - 1 else say("miss"))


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
        return web.json_response(await new_game((await r.json()).get("topic")))

    @api.route("POST", "/letter")
    async def r_letter(r):
        return web.json_response(letter((await r.json()).get("ch")))


@tool("play_hangman", "Сыграть с {name} в виселицу: она загадывает слово, хозяин угадывает буквы. Можно задать тему.",
      {"topic": S("Тема слова (необязательно)")}, [], group="plugin:hangman")
async def play_hangman(topic=None):
    st = await new_game(topic)
    bus.emit("ui.open_plugin", name="hangman", title=TITLE)
    return {"opened": "hangman", "letters": len(game["word"]), "hint": st["hint"], "score": score}
