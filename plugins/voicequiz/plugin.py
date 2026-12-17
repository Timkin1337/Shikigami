"""Викторина голосом: {name} ведёт, задаёт 5 вопросов с открытым ответом (не варианты, как в games), хозяин отвечает в чате
или голосом. Вопросы по теме придумывает модель, без темы или без модели берутся встроенные.
"""
import difflib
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

TITLE = "Викторина голосом"
DESCRIPTION = "{name} ведёт викторину: 5 вопросов, отвечаете словами, в чате или голосом. Тему можно назвать."
ROUND = 5

QUESTIONS = [
    ("Какая планета Солнечной системы известна Большим красным пятном?", ["юпитер"]),
    ("Какая планета вращается вокруг оси дольше, чем обходит Солнце?", ["венера"]),
    ("Как называется крупнейший спутник Юпитера?", ["ганимед"]),
    ("На каком спутнике Сатурна есть озёра метана?", ["титан", "титане"]),
    ("Как называют границу чёрной дыры, из-за которой свет не может выйти?", ["горизонт событий", "горизонтом событий"]),
    ("Как называется наша галактика?", ["млечный путь"]),
    ("Какой химический элемент обозначают буквами Fe?", ["железо"]),
    ("Какой металл в чистом виде жидкий при двадцати градусах Цельсия?", ["ртуть"]),
    ("В какой стране находится город Киото?", ["япония", "японии"]),
    ("Какой пролив разделяет Азию и Северную Америку?", ["берингов", "берингов пролив"]),
    ("Что измеряют в герцах?", ["частота", "частоту"]),
    ("Кто написал роман «Путешествие к центру Земли»?", ["жюль верн", "верн"]),
    ("Какая звезда ближе всего к Земле после Солнца?", ["проксима центавра", "проксима"]),
    ("Как называют мельчайшую единицу информации с двумя возможными значениями?", ["бит"]),
    ("Какой газ составляет основную часть атмосферы Земли?", ["азот"]),
    ("Сколько рёбер у куба?", ["12", "двенадцать"]),
    ("Как называется прибор для измерения атмосферного давления?", ["барометр"]),
    ("Какой цвет даёт смесь красного и зелёного света на экране?", ["желтый", "желтого"]),
]

SKIP_RE = r"не знаю|пропуск|пропусти|дальше|без понятия|сдаюсь на этот|следующий( вопрос)?"

LINES = {
    "start": [("Добро пожаловать на викторину! {k} вопросов, отвечайте своими словами.", "happy"),
              ("Викторина начинается! Я ведущая, вы — игрок. {k} вопросов.", "happy")],
    "right": [("Правильно!", "happy"), ("Верно, засчитываю.", "happy"), ("Да! Браво.", "happy")],
    "wrong": [("Увы, нет.", "sad"), ("Не угадали.", "neutral")],
    "great": [("Итог: {s} из {k}! Вы настоящий знаток.", "surprised")],
    "ok": [("Итог: {s} из {k}. Неплохо!", "happy")],
    "bad": [("Итог: {s} из {k}. Подучите, господин, и реванш!", "happy")],
}
WHAT = {"start": "ты ведёшь викторину из {k} вопросов", "right": "человек верно ответил на вопрос викторины",
        "wrong": "человек неверно ответил на вопрос викторины", "great": "итог викторины: человек ответил на {s} из {k}, почти всё",
        "ok": "итог викторины: {s} из {k}, неплохо", "bad": "итог викторины: {s} из {k}, плохо"}


def correct(n, answers):
    """Ответ засчитан, если совпал, содержит верный ответ словом, или отличается опечаткой (распознавание голоса)."""
    if not n or re.search(r"\b(не|нет|или)\b", n):
        return False
    for a in answers:
        a = kit.norm(a)
        if not a:
            continue
        if a.isdigit():
            if re.findall(r"-?\d+(?:[.,]\d+)?", n) == [a]:
                return True
            continue
        if n == a or re.search(rf"(^| ){re.escape(a)}( |$)", n):
            return True
        if len(a) >= 6 and any(difflib.SequenceMatcher(None, w, a).ratio() >= 0.86 for w in [n, *n.split()]):
            return True
    return False


POOL_TARGET = 15


async def make_questions(topic=None):
    """Взять раунд из постоянного пула; при малом запасе модель дописывает сразу пачку, не по одному вопросу."""
    from core.questionpool import POOL
    key = topic or "разное"
    kind = "voice-local2" if not topic else "voice-ai2"
    if not topic:
        POOL.add(kind, key, [{"q": q, "answers": a} for q, a in QUESTIONS])
    elif POOL.unused(kind, key) < ROUND:
        avoid = "; ".join(POOL.questions(kind, key, limit=12))
        res = await kit.llm_json(f"Придумай {POOL_TARGET} РАЗНЫХ вопросов для устной викторины строго по теме: {key}. "
                                 "Не уходи в другие темы. Ответ на каждый — одно-два слова, факт точный и общеизвестный, "
                                 f"средняя сложность. Не повторяй эти вопросы: {avoid or 'пока нет'}. "
                                 "В answers — правильный ответ и его частые формы. "
                                 '[{"q": "вопрос", "answers": ["ответ", "вариант"]}]', 2400)
        qs = []
        for q in (res[:POOL_TARGET] if isinstance(res, list) else []):
            if not isinstance(q, dict) or not isinstance(q.get("q"), str) or not isinstance(q.get("answers"), list):
                continue
            answers = [a.strip() for a in q["answers"] if isinstance(a, str) and 0 < len(a.strip()) <= 60]
            if 12 <= len(q["q"].strip()) <= 180 and answers:
                qs.append({"q": q["q"], "answers": answers[:6]})
        POOL.add(kind, key, qs)
    count = min(ROUND, POOL.unused(kind, key)) if topic else ROUND
    got = POOL.take(kind, key, count)
    return [(x["q"], x["answers"]) for x in got] or None


class VoiceQuiz(kit.Game):
    name, title = "voicequiz", TITLE
    start_re = r"(давай |сыграем |поиграем |устрой |проведи )?(в )?(викторин[ауы] голосом|голосов[ауюя][яю]? викторин[ау]|" \
               r"задавай (мне )?вопросы|викторин[ау] (про|о|об|на тему) (?P<topic>.+))"
    score0 = {"right": 0, "wrong": 0, "rounds": 0, "best": 0}
    help = "Отвечайте словами, «не знаю» — пропустить, «хватит» — закончить."

    def _ask(self):
        self.status = f"вопрос {self.i + 1}/{len(self.qs)} · верно {self.s}"
        return self.say(f"Вопрос {self.i + 1}. {self.qs[self.i][0]}", "neutral", False)

    async def start(self, topic=None):
        self.qs = None
        try:
            self.qs = await make_questions(topic)
        except Exception:
            self.qs = None
        if not self.qs:
            if topic:
                self.end()
                return self.say("Не придумала вопросы именно по этой теме. Проверь «мозг» или попробуй ещё раз.", "sad", False)
            self.qs = random.sample(QUESTIONS, ROUND)
        self.i = self.s = 0
        return f"{self.line('start', k=len(self.qs))} {self._ask()}"

    async def turn(self, text, n):
        if re.fullmatch(kit.STOP_RE, n):
            self.end()
            return self.say(f"Викторина окончена досрочно. Верно: {self.s}.", "neutral")
        q, answers = self.qs[self.i]
        if re.fullmatch(SKIP_RE, n):
            ok = False
        elif len(n.split()) > 6:
            return None       # длинная реплика — не ответ, а разговор
        else:
            ok = correct(n, answers)
        self.s += ok
        self.score["right" if ok else "wrong"] += 1
        said = self.line("right") if ok else self.line("wrong", f"Правильный ответ: {answers[0]}.")
        self.i += 1
        if self.i >= len(self.qs):
            k = len(self.qs)
            self.score["rounds"] += 1
            self.score["best"] = max(self.score["best"], self.s)
            self.store()
            self.end()
            return said + " " + self.line("great" if self.s >= k - 1 else "ok" if self.s * 2 >= k else "bad", s=self.s, k=k)
        self.store()
        return said + " " + self._ask()


def setup(api):
    VoiceQuiz(LINES, WHAT).setup(api)
