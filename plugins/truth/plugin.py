"""«Правда или ложь»: {name} говорит факт, хозяин отвечает «правда» или «ложь» в чате или голосом. Раунд — 5 фактов.

Факты встроенные или, если назвать тему («правда или ложь про космос»), их придумывает модель.
"""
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

TITLE = "Правда или ложь"
DESCRIPTION = "{name} рассказывает факты, вы решаете: правда или ложь. Можно назвать тему."
ROUND = 5

FACTS = [("У осьминога три сердца.", True, "Два качают кровь через жабры, одно — по телу."),
         ("Золотая рыбка помнит всего три секунды.", False, "Миф: золотые рыбки помнят месяцами, их даже дрессируют."),
         ("С Земли всегда видна строго половина поверхности Луны.", False, "Из-за либраций за разное время можно увидеть около 59 процентов поверхности."),
         ("На Луне можно услышать по воздуху звук соседней ракеты.", False, "Для звука нужна среда. У Луны нет плотной атмосферы."),
         ("Бананы — ягоды, а клубника — нет.", True, "Ботанически так и есть."),
         ("Молния никогда не бьёт в одно место дважды.", False, "Бьёт, и часто: в высокие здания — десятки раз в год."),
         ("У улитки может быть больше десяти тысяч зубов.", True, "Они крошечные, на языке-тёрке."),
         ("Страусы прячут голову в песок от страха.", False, "Они опускают голову к земле, чтобы переворачивать яйца."),
         ("Венера вращается в обратную сторону по сравнению с большинством планет.", True, "Солнце там встаёт на западе."),
         ("Человек использует только 10 % мозга.", False, "Задействован весь мозг, просто не одновременно."),
         ("Вакуум мешает Солнцу нагревать Землю.", False, "Тепловое излучение распространяется и в вакууме."),
         ("Шахматный слон за всю партию остаётся на клетках одного цвета.", True, "При движении по диагонали цвет клетки сохраняется."),
         ("В двоичной системе после 11 идёт 100.", True, "Это соседние числа три и четыре."),
         ("Быки злятся именно на красный цвет.", False, "Быки плохо различают красный, их злит движение тряпки."),
         ("Вода может закипеть и замёрзнуть одновременно.", True, "В тройной точке, при особом давлении."),
         ("В невесомости невозможно заплакать.", False, "Слёзы образуются, но собираются каплями у глаз."),
         ("Зеркало меняет местами верх и низ, если положить его на пол.", True, "Оно отражает изображение вдоль перпендикуляра к своей поверхности."),
         ("Все простые числа нечётные.", False, "Двойка делится только на единицу и на себя."),
         ("Летучие мыши слепые.", False, "Они видят, а эхолокация лишь помогает."),
         ("Эйфелева башня летом становится выше.", True, "Металл расширяется, прибавка — до 15 см."),
         ("Сахар делает детей гиперактивными.", False, "Исследования этого не подтверждают.")]
YES_RE = r"(это )?(правда|верю|да|верно|похоже на правду|правда же)"
NO_RE = r"(это )?(ложь|неправда|не верю|нет|вранье|врешь|обман|чушь|фейк)"

LINES = {
    "start": [("Правда или ложь! {k} фактов. Отвечайте «правда» или «ложь».", "happy")],
    "right": [("Верно!", "happy"), ("Точно. Не проведёшь вас.", "shy")],
    "wrong": [("А вот и нет!", "happy"), ("Попались!", "happy")],
    "good": [("Итог: {s} из {k}. Хмпф, вы много знаете.", "shy")],
    "bad": [("Итог: {s} из {k}. Лиса вас обхитрила!", "happy")],
}
WHAT = {"start": "игра «правда или ложь»: ты будешь говорить {k} фактов", "right": "человек верно угадал, правда это или ложь",
        "wrong": "человек ошибся в «правда или ложь»", "good": "человек выиграл раунд «правда или ложь»: {s} из {k}",
        "bad": "человек проиграл раунд «правда или ложь»: {s} из {k}"}


POOL_TARGET = 15


async def make_facts(topic=None):
    """Постоянный пул по каждой теме: новые факты генерируются пачкой, показанные не повторяются подряд."""
    from core.questionpool import POOL
    key = topic or "разное"
    kind = "truth-local2" if not topic else "truth-ai2"
    if not topic:
        POOL.add(kind, key, [{"q": s, "true": t, "why": w} for s, t, w in FACTS])
    elif POOL.unused(kind, key) < ROUND:
        avoid = "; ".join(POOL.questions(kind, key, limit=12))
        res = await kit.llm_json(f"Придумай {POOL_TARGET} РАЗНЫХ коротких утверждений для игры «правда или ложь» строго по теме: {key}. "
                                 "Не уходи в другие темы. Примерно половина — правда, остальные — правдоподобная ложь или "
                                 f"популярный миф. Факты точные. Не повторяй: {avoid or 'пока нет'}. "
                                 '[{"q": "утверждение", "true": true/false, "why": "одно короткое пояснение"}]', 2600)
        facts = []
        for f in (res[:POOL_TARGET] if isinstance(res, list) else []):
            if not isinstance(f, dict) or type(f.get("true")) is not bool:
                continue
            q, why = f.get("q") or f.get("s"), f.get("why")
            if isinstance(q, str) and isinstance(why, str) and 10 <= len(q.strip()) <= 200 and 8 <= len(why.strip()) <= 320:
                facts.append({"q": q, "true": f["true"], "why": why})
        POOL.add(kind, key, facts)
    count = min(ROUND, POOL.unused(kind, key)) if topic else ROUND
    got = POOL.take(kind, key, count)
    return [(x["q"], bool(x["true"]), x.get("why", "")) for x in got] or None


class Truth(kit.Game):
    name, title = "truth", TITLE
    start_re = r"(давай |сыграем |поиграем )?(в )?правд[ау] или ложь( (про|о|об|на тему) (?P<topic>.+))?"
    score0 = {"right": 0, "wrong": 0, "rounds": 0}
    help = "Отвечайте «правда» или «ложь», «хватит» — закончить."

    def _ask(self, prefix=""):
        f = self.facts[self.i]
        self.status = f"факт {self.i + 1}/{len(self.facts)} · верно {self.s}"
        return self.say(f"{prefix} {self.i + 1}. {f[0]}".strip(), "neutral", False)

    async def start(self, topic=None):
        self.facts = None
        try:
            self.facts = await make_facts(topic)
        except Exception:
            self.facts = None
        if not self.facts:
            if topic:
                self.end()
                return self.say("Не придумала факты именно по этой теме. Проверь «мозг» или попробуй ещё раз.", "sad", False)
            self.facts = random.sample(FACTS, ROUND)
        self.i = self.s = 0
        return f"{self.line('start', k=len(self.facts))} {self._ask()}"

    async def turn(self, text, n):
        if re.fullmatch(kit.STOP_RE, n):
            self.end()
            return self.say(f"Ладно, хватит. Вы угадали {self.s}.", "neutral")
        yes, no = re.fullmatch(YES_RE, n), re.fullmatch(NO_RE, n)
        if not (yes or no):
            return None
        stmt, truth, why = self.facts[self.i]
        ok = bool(yes) == truth
        self.s += ok
        self.score["right" if ok else "wrong"] += 1
        said = self.line("right" if ok else "wrong", f"Это {'правда' if truth else 'ложь'}. {why}".strip())
        self.i += 1
        if self.i >= len(self.facts):
            self.score["rounds"] += 1
            self.store()
            self.end()
            k = len(self.facts)
            return said + " " + self.line("good" if self.s * 2 > k else "bad", s=self.s, k=k)
        self.store()
        return said + " " + self._ask()


def setup(api):
    Truth(LINES, WHAT).setup(api)
