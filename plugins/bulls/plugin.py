"""«Быки и коровы»: {name} загадывает 4 разные цифры, хозяин угадывает в чате или голосом («1234», «один два три четыре»)."""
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

TITLE = "Быки и коровы"
DESCRIPTION = "Угадайте четырёхзначное число {name}: бык — цифра на месте, корова — есть, но не там."

DIGIT = {"ноль": "0", "нуль": "0", "один": "1", "одна": "1", "раз": "1", "два": "2", "две": "2", "три": "3", "четыре": "4",
         "пять": "5", "шесть": "6", "семь": "7", "восемь": "8", "девять": "9"}

LINES = {
    "start": [("Загадала четыре разные цифры. Называйте число — скажу быков и коров.", "happy"),
              ("Число готово! Четыре цифры, без повторов. Удачи, господин.", "happy")],
    "zero": [("Ни одной! Совсем холодно.", "happy"), ("Пусто. Ни быков, ни коров.", "happy")],
    "close": [("Ой… Почти. Мне уже страшно.", "surprised"), ("Горячо! Ещё чуть-чуть.", "surprised")],
    "win": [("Угадали! {secret}, за {n}. Хмпф, ладно, вы молодец.", "shy"), ("{secret}! Как?! За {n}!", "surprised")],
    "give_up": [("Сдаётесь? Было {secret}. Лиса торжествует.", "happy")],
}
WHAT = {"start": "игра «быки и коровы»: ты загадала 4 разные цифры", "zero": "человек назвал число, в котором нет ни одной твоей цифры",
        "close": "человек почти угадал число, три быка", "win": "человек угадал твоё число {secret} за {n}",
        "give_up": "человек сдался в «быках и коровах», число было {secret}"}


def parse(n):
    """'1234' / '12 34' / 'один два три четыре' → '1234'; None, если в реплике нет числа."""
    words = [w for w in n.split() if w not in ("может", "это", "число", "пусть", "давай", "ну")]
    digits = "".join(words) if words and all(w.isdigit() for w in words) else ""
    if not digits:
        if words and all(w in DIGIT for w in words):
            digits = "".join(DIGIT[w] for w in words)
    # shortcut: «тысяча двести тридцать четыре» не разбираем — голосом нужно называть цифры по одной
    return digits or None


def score(secret, guess):
    bulls = sum(a == b for a, b in zip(secret, guess))
    return bulls, len(set(secret) & set(guess)) - bulls


def _b(k):
    return f"{k} {kit.plural(k, 'бык', 'быка', 'быков')}"


def _c(k):
    return f"{k} {kit.plural(k, 'корова', 'коровы', 'коров')}"


class Bulls(kit.Game):
    name, title = "bulls", TITLE
    start_re = r"(давай |сыграем |поиграем )?(в )?(быки и коровы|быков и коров|быки коровы)"
    score0 = {"won": 0, "best": 0}
    help = "Назовите четыре разные цифры, например «1234», или скажите «сдаюсь»."

    async def start(self, topic=None):
        self.secret = "".join(random.sample("0123456789", 4))
        self.tries = []
        self.status = "попыток: 0"
        return self.line("start")

    async def turn(self, text, n):
        if re.fullmatch(kit.STOP_RE, n):
            self.end()
            return self.line("give_up", secret=self.secret)
        g = parse(n)
        if g is None:
            return None
        if len(g) != 4 or len(set(g)) != 4:
            return self.say("Нужно четыре разные цифры, без повторов.", "neutral", False)
        b, c = score(self.secret, g)
        self.tries.append(f"{g}: {b}Б {c}К")
        k = len(self.tries)
        self.status = f"попыток: {k} · " + " · ".join(self.tries[-6:])
        if b == 4:
            self.score["won"] += 1
            if not self.score["best"] or k < self.score["best"]:
                self.score["best"] = k
            self.store()
            self.end()
            return self.line("win", secret=self.secret, n=f"{k} {kit.plural(k, 'попытку', 'попытки', 'попыток')}")
        res = f"{g}: {_b(b)}, {_c(c)}."
        if b == 3:
            return self.line("close", res)
        if b + c == 0:
            return self.line("zero", res)
        return self.say(res, "neutral", False)


def setup(api):
    Bulls(LINES, WHAT).setup(api)
