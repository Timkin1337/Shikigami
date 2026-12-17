"""«Я загадала»: {name} загадывает предмет, хозяин задаёт вопросы «да/нет» в чате или голосом (обратные «20 вопросов»)."""
import importlib.util
import random
import re
import sys
from pathlib import Path

_spec = importlib.util.spec_from_file_location("shikigami_chatkit", Path(__file__).parent.parent / "_chatkit" / "kit.py")
kit = sys.modules.get(_spec.name)
if not kit:
    kit = sys.modules[_spec.name] = importlib.util.module_from_spec(_spec)
    _spec.loader.exec_module(kit)

TITLE = "Я загадала"
DESCRIPTION = "{name} загадывает предмет, вы угадываете вопросами «да/нет» — в чате или голосом."

SECRETS = [("кошка", "животное"), ("собака", "животное"), ("пингвин", "животное"), ("жираф", "животное"), ("лиса", "животное"),
           ("сова", "животное"), ("пицца", "еда"), ("мандарин", "еда"), ("онигири", "еда"), ("мороженое", "еда"),
           ("арбуз", "еда"), ("зонт", "предмет"), ("чайник", "предмет"), ("гитара", "предмет"), ("часы", "предмет"),
           ("ножницы", "предмет"), ("подушка", "предмет"), ("велосипед", "транспорт"), ("самолет", "транспорт"),
           ("метро", "транспорт"), ("луна", "природа"), ("радуга", "природа"), ("вулкан", "природа"), ("снеговик", "предмет"),
           ("телефон", "техника"), ("холодильник", "техника"), ("клавиатура", "техника"), ("книга", "предмет"),
           ("кактус", "растение"), ("сакура", "растение"), ("фонарик", "предмет"), ("носки", "одежда"), ("шляпа", "одежда")]
MAX_Q = 20
ANS = {"yes": ("Да.", "happy"), "no": ("Нет.", "neutral"), "partly": ("Отчасти… скорее да.", "neutral"),
       "unknown": ("Хм, сложно сказать. Спросите иначе.", "shy")}

LINES = {
    "start": [("Загадала! Это {cat}. Спрашивайте — отвечу только «да» или «нет».", "happy"),
              ("Готово, я кое-что задумала. Подсказка: {cat}. Двадцать вопросов, господин.", "happy")],
    "win": [("Угадали! Это {word}! За {n} — хмпф, неплохо.", "surprised"), ("Да, {word}! Как вы догадались?!", "surprised")],
    "wrong": [("Не-а, не {guess}.", "happy"), ("Мимо! Это не {guess}.", "happy")],
    "lose": [("Вопросы кончились! Это был {word}. Лиса победила.", "happy")],
    "give_up": [("Сдаётесь? Это был {word}. Хи-хи.", "happy")],
}
WHAT = {"start": "игра «я загадала»: ты загадала предмет из категории {cat}, человек будет задавать вопросы да/нет",
        "win": "человек угадал твою загадку {word} за {n}", "wrong": "человек предположил {guess}, но это неверно",
        "lose": "человек не угадал за 20 вопросов, это был {word}", "give_up": "человек сдался, ты загадывала {word}"}


FILLER = {"это", "может", "наверное", "ты", "загадала", "ли", "а", "или", "то", "так", "значит", "я", "думаю", "знаю"}


def _stem(w):
    return w[:-1] if len(w) > 4 else w


def is_guess(n, word):
    """«это кошка?», «кошку», «может кошка» — назвал загаданное (грубая основа: без последней буквы)."""
    rest = [t for t in n.split() if t not in FILLER]
    return 0 < len(rest) <= 2 and any(t.startswith(_stem(word)) and len(t) <= len(word) + 2 for t in rest)


class Riddle(kit.Game):
    name, title = "riddle", TITLE
    start_re = r"(давай |сыграем |поиграем )?(в )?(загадки|я загадала|ты загадай|загадай (мне )?(что нибудь|предмет|загадку)|загадай)"
    score0 = {"won": 0, "lost": 0, "best": 0}
    help = "Спрашивайте «оно живое?», называйте догадку «это кошка?» или скажите «сдаюсь»."

    async def start(self, topic=None):
        self.word, self.cat = random.choice(SECRETS)
        self.n = 0
        self.status = f"{self.cat}, вопросов: 0/{MAX_Q}"
        return self.line("start", cat=self.cat)

    def _left(self):
        self.status = f"{self.cat}, вопросов: {self.n}/{MAX_Q}"
        if self.n >= MAX_Q:
            self.score["lost"] += 1
            self.store()
            self.end()
            return self.line("lose", word=self.word)

    async def turn(self, text, n):
        if re.fullmatch(kit.STOP_RE, n):
            self.score["lost"] += 1
            self.store()
            self.end()
            return self.line("give_up", word=self.word)
        if is_guess(n, self.word):
            self.n += 1
            self.score["won"] += 1
            if not self.score["best"] or self.n < self.score["best"]:
                self.score["best"] = self.n
            self.store()
            self.end()
            return self.line("win", word=self.word, n=f"{self.n} {kit.plural(self.n, 'вопрос', 'вопроса', 'вопросов')}")
        if len(n.split()) > 12:
            return None
        try:
            res = await kit.llm_json(
                f"Игра «20 вопросов». Ты загадала: «{self.word}» ({self.cat}). Игрок пишет: «{text}». "
                "Если это вопрос с ответом да/нет про загаданное — ответь честно. Если игрок называет догадку (другой "
                "предмет) — это guess. Если реплика вообще не про игру — other. "
                '{"type": "question" | "guess" | "other", "answer": "yes" | "no" | "partly" | "unknown", "guess": "что назвал"}',
                max_tokens=150) or {}
        except Exception:
            res = {}
        kind = res.get("type")
        if kind == "other" or not kind:
            return None
        self.n += 1
        if kind == "guess":
            said = self.line("wrong", guess=(res.get("guess") or "это").strip())
        else:
            said = self.say(*ANS.get(res.get("answer"), ANS["unknown"]), gesture=False)
        lose = self._left()
        return f"{said} {lose}" if lose else said


def setup(api):
    Riddle(LINES, WHAT).setup(api)
