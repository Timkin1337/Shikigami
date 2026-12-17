"""Общее для чат-игр (riddle, bulls, anagram, truth, voicequiz): в них играют фразой в чате или голосом.

Папка с «_» — загрузчик плагинов её пропускает, плагины подключают kit сами (см. load() внизу их plugin.py).
Игра = объект Game: start_re (фраза запуска, целиком), start(topic) и turn(text, n). turn вернул None — реплика
не про игру, её получает ИИ как обычно.
"""
import asyncio
import json
import re
import time

from aiohttp import web

from core import bus, lines
from core.config import DATA
from core.tools import tool, S

GAMES = {}
STOP_RE = r"(я )?сдаюсь|хватит|стоп( игра)?|закончим|не хочу (больше )?играть|выход|конец игры"
GESTURE = {"happy": "happy", "angry": "angry", "shy": "shy", "sad": "sad", "surprised": "nod", "neutral": "nod"}


def norm(s):
    return " ".join(re.sub(r"[^\wё -]", " ", s.lower().replace("ё", "е")).replace("-", " ").split())


def plural(n, one, few, many):
    return one if n % 10 == 1 and n % 100 != 11 else few if n % 10 in (2, 3, 4) and n % 100 not in (12, 13, 14) else many


async def llm_json(prompt, max_tokens=600):
    from core import llm
    txt = await llm.simple(prompt + "\nОтвет — только JSON, без пояснений.", max_tokens=max_tokens)
    m = re.search(r"[\[{].*[\]}]", txt or "", re.S)
    return json.loads(m.group(0)) if m else None


class Game:
    name = title = ""
    start_re = ""
    timeout = 1800          # забытую игру не держим вечно

    def __init__(self, lines_table, what):
        self.on = False
        self.t = 0.0
        self.log = []
        self.status = ""
        self.save = DATA / f"{self.name}.json"
        self.score = dict(self.score0)
        try:
            self.score.update(json.loads(self.save.read_text(encoding="utf-8")))
        except Exception:
            pass
        lines.register(self.name, lines_table, what)
        GAMES[self.name] = self

    def store(self):
        self.save.write_text(json.dumps(self.score, ensure_ascii=False), encoding="utf-8")

    def say(self, text, emo="neutral", gesture=True):
        from core import voice
        bus.emit("avatar.state", state="idle", emotion=emo)
        if gesture:
            bus.emit("avatar.gesture", name=GESTURE.get(emo, "nod"), seconds=2)
        asyncio.create_task(voice.speak(text, emotion=emo))
        self.log.append({"who": "her", "text": text})
        del self.log[:-40]
        bus.emit(f"plugin.{self.name}")
        return text

    def line(self, kind, extra="", **fmt):
        """Реплика из банка (в её характере) + хвост с фактами игры."""
        text, emo = lines.pick(f"{self.name}.{kind}")
        return self.say((text.format(**fmt) + (" " + extra if extra else "")).strip(), emo)

    def end(self):
        self.on = False
        bus.emit(f"plugin.{self.name}")

    async def begin(self, topic=None):
        for other in GAMES.values():     # одна чат-игра за раз, иначе ответы уходят не в ту игру
            if other is not self:
                other.on = False
        self.on, self.t, self.log = True, time.time(), []
        bus.emit("ui.open_plugin", name=self.name, title=self.title)
        try:
            return await self.start(topic)
        except Exception as e:
            self.on = False
            return self.say(f"Ой, мысли запутались ({e}). Давайте попозже.", "sad")

    async def on_text(self, text, source=None):
        n = norm(text)
        if self.on and time.time() - self.t > self.timeout:
            self.on = False
        if not self.on:
            m = re.fullmatch(self.start_re, n)
            if not m:
                return None
            return await self.begin((m.groupdict().get("topic") or "").strip() or None)
        self.t = time.time()
        said = await self.turn(text, n)
        if said:
            self.log.insert(len(self.log) - 1, {"who": "me", "text": text})
        return said

    def state(self):
        return {"title": self.title, "on": self.on, "status": self.status if self.on else "", "log": self.log,
                "score": self.score, "help": self.help}

    def setup(self, api):
        api.on_text(self.on_text)

        @api.route("GET", "/state")
        async def r_state(_):
            return web.json_response(self.state())

        @api.route("POST", "/say")
        async def r_say(r):
            b = await r.json()
            text = (b.get("text") or "").strip()
            if b.get("new"):
                said = await self.begin(text or None)
            elif not self.on:
                said = None
            else:
                said = await self.on_text(text) or self.say("Это не похоже на ход. " + self.help, "neutral", False)
            return web.json_response({"text": said, **self.state()})


@tool("chat_game", "Игры с {name}, в которые играют прямо в чате или голосом: «Я загадала» — она загадывает предмет, хозяин "
      "задаёт вопросы да/нет (riddle); «Быки и коровы» — угадать её 4-значное число (bulls); анаграммы (anagram); "
      "«Правда или ложь» (truth); викторина голосом с открытыми ответами (voicequiz). Запускает игру, дальше хозяин просто пишет.",
      {"game": S("riddle | bulls | anagram | truth | voicequiz", enum=["riddle", "bulls", "anagram", "truth", "voicequiz"]),
       "topic": S("Тема (для truth и voicequiz), необязательно")}, ["game"], group="plugin:chatgames")
async def chat_game(game, topic=None):
    g = GAMES.get(game)
    if not g:
        return {"error": f"нет игры {game}"}
    for o in GAMES.values():
        o.on = False
    said = await g.begin(topic)
    return {"started": game, "said": said, "note": "Она уже сказала это голосом; не повторяй, просто ответь коротко."}


def stop_all(panel=None):
    """Панель игры закрыли — игра в чате должна замолчать, а не ждать ходов в пустоту."""
    stopped = False
    for g in GAMES.values():
        if g.on and panel in (None, "", g.name):
            g.end()
            stopped = True
    return stopped


from core import plugins as _plugins          # закрытие панели игры гасит игру (см. core/plugins.py)

_plugins.panel_listeners.append(stop_all)
