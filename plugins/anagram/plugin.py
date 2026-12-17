"""Анаграммы: {name} перемешивает буквы слова, хозяин отвечает в чате или голосом. Слова идут подряд, считается серия."""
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

TITLE = "Анаграммы"
DESCRIPTION = "{name} перемешивает буквы, вы собираете слово. Отвечать можно в чате или голосом."

WORDS = [("апельсин", "фрукт"), ("карандаш", "для рисования"), ("черепаха", "медленное животное"), ("библиотека", "там много книг"),
         ("самовар", "для чая"), ("радуга", "после дождя"), ("компьютер", "техника"), ("снежинка", "зимой"),
         ("пингвин", "птица, которая не летает"), ("ромашка", "цветок"), ("колесо", "у машины"), ("вулкан", "гора"),
         ("лисица", "рыжая и хитрая"), ("подушка", "для сна"), ("фонарь", "светит"), ("барабан", "музыка"),
         ("корабль", "плавает"), ("окно", "в стене"), ("молоко", "белое"), ("ракета", "летит в космос"),
         ("бабочка", "насекомое"), ("шоколад", "сладость"), ("магнит", "притягивает"), ("лестница", "по ней ходят вверх"),
         ("кастрюля", "на кухне"), ("пустыня", "песок"), ("телескоп", "смотреть на звёзды"), ("сапоги", "обувь"),
         ("облако", "в небе"), ("гитара", "музыка"), ("ежевика", "ягода"), ("мандарин", "Новый год"),
         ("будильник", "звенит утром"), ("тетрадь", "для школы"), ("мармелад", "сладость"), ("кролик", "длинные уши")]
SKIP_RE = r"не знаю|дальше|пропусти|пропуск|следующее|другое слово|сложно"
HINT_RE = r"(дай |можно )?подсказк[ауи]|подскажи"

LINES = {
    "start": [("Анаграммы! Собирайте слово, я засекаю серию.", "happy")],
    "right": [("Верно!", "happy"), ("Правильно! Быстро вы.", "happy"), ("Да! Следующее.", "happy")],
    "wrong": [("Не-а.", "neutral"), ("Нет, не то.", "neutral"), ("Мимо, попробуйте ещё.", "neutral")],
    "skip": [("Это было «{word}». Хмпф, легко же!", "happy")],
    "record": [("Новый рекорд серии — {n}! Вы меня пугаете.", "surprised")],
    "end": [("Хватит так хватит. Серия: {n}.", "neutral")],
}
WHAT = {"start": "игра в анаграммы: ты перемешиваешь буквы слова, человек угадывает", "right": "человек собрал анаграмму",
        "wrong": "человек назвал не то слово в анаграммах", "skip": "человек не собрал анаграмму, слово было {word}",
        "record": "человек поставил рекорд серии анаграмм: {n}", "end": "человек закончил анаграммы, серия {n}"}


def shuffle(word):
    s = list(word)
    while "".join(s) == word:
        random.shuffle(s)
    return "".join(s).upper()


class Anagram(kit.Game):
    name, title = "anagram", TITLE
    start_re = r"(давай |сыграем |поиграем )?(в )?(анаграмм[ыу]|собери слово)"
    score0 = {"best": 0, "solved": 0}
    help = "Напишите слово, «подсказка», «дальше» или «хватит»."

    def _next(self, prefix=""):
        left = [w for w in WORDS if w[0] not in self.used] or WORDS
        self.word, self.hint = random.choice(left)
        self.used.add(self.word)
        self.hints = 0
        self.mix = shuffle(self.word)
        self.status = f"{self.mix} · серия {self.streak} (рекорд {self.score['best']})"
        return self.say(f"{prefix} {self.mix}.".strip(), "neutral", False)

    async def start(self, topic=None):
        self.used, self.streak = set(), 0
        first = self.line("start")
        return f"{first} {self._next()}"

    async def turn(self, text, n):
        if re.fullmatch(kit.STOP_RE, n):
            self.end()
            return self.line("end", n=self.streak)
        if re.fullmatch(HINT_RE, n):
            self.hints += 1
            tip = self.hint if self.hints == 1 else f"начинается на «{self.word[:self.hints - 1].upper()}»"
            return self.say(f"Подсказка: {tip}.", "neutral", False)
        if re.fullmatch(SKIP_RE, n):
            self.streak = 0
            return self.line("skip", word=self.word) + " " + self._next("Следующее:")
        if len(n.split()) != 1:
            return None
        if n == self.word:
            self.streak += 1
            self.score["solved"] += 1
            said = self.line("right")
            if self.streak > self.score["best"]:
                self.score["best"] = self.streak
                if self.streak >= 3:
                    said = self.line("record", n=self.streak)
            self.store()
            return said + " " + self._next("Следующее:")
        if abs(len(n) - len(self.word)) > 2:
            return None      # «ок», «привет» — не попытка, пусть ответит ИИ
        return self.line("wrong")


def setup(api):
    Anagram(LINES, WHAT).setup(api)
