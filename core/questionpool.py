"""Постоянный пул вопросов для игр: модель пополняет его пачками, повторы уходят в конец очереди.

Хранилище — data/question-pool.json. Пул не является источником фактов: проверка ответов остаётся на модели
в момент генерации, а встроенные вопросы плагинов служат запасным вариантом без «мозга».
"""
import json
import random
import re
import time
from pathlib import Path

from .config import DATA


def norm_topic(topic):
    return " ".join((topic or "разное").strip().lower().split()) or "разное"


def norm_text(text):
    return " ".join(re.sub(r"[^\wё -]", " ", (text or "").lower().replace("ё", "е")).replace("-", " ").split())


class QuestionPool:
    def __init__(self, path):
        self.path = Path(path)
        self._items = None

    def _load(self):
        if self._items is not None:
            return self._items
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
            items = raw.get("items", []) if isinstance(raw, dict) else []
            self._items = [x for x in items if isinstance(x, dict) and x.get("q") and x.get("kind")]
        except (OSError, ValueError):
            self._items = []
        return self._items

    def _save(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_name(self.path.name + ".tmp")
        tmp.write_text(json.dumps({"version": 1, "items": self._load()}, ensure_ascii=False, indent=1), encoding="utf-8")
        tmp.replace(self.path)

    @staticmethod
    def _same(a, kind, topic):
        return a.get("kind") == kind and norm_topic(a.get("topic")) == topic

    def count(self, kind, topic):
        topic = norm_topic(topic)
        return sum(self._same(x, kind, topic) for x in self._load())

    def questions(self, kind, topic, limit=40):
        topic = norm_topic(topic)
        return [x["q"] for x in self._load() if self._same(x, kind, topic)][-limit:]

    def add(self, kind, topic, items):
        """Добавить новые вопросы; дубли по нормализованному тексту не копятся."""
        topic = norm_topic(topic)
        seen = {norm_text(x["q"]) for x in self._load() if x.get("kind") == kind}
        added = 0
        for item in items:
            if not isinstance(item, dict) or not str(item.get("q") or "").strip():
                continue
            key = norm_text(item["q"])
            if not key or key in seen:
                continue
            entry = dict(item)
            entry.update(kind=kind, topic=topic, q=str(item["q"]).strip(), uses=0, last=0.0)
            self._load().append(entry)
            seen.add(key)
            added += 1
        if added:
            self._save()
        return added

    def unused(self, kind, topic):
        topic = norm_topic(topic)
        return sum(self._same(x, kind, topic) and not x.get("uses") for x in self._load())

    def take(self, kind, topic, count):
        """Выдать до count вопросов: сначала неиспользованные, потом самые давние. Одной пачкой — без повторов."""
        topic = norm_topic(topic)
        candidates = [x for x in self._load() if self._same(x, kind, topic)]
        random.shuffle(candidates)
        candidates.sort(key=lambda x: (float(x.get("last") or 0), int(x.get("uses") or 0)))
        got = candidates[:max(0, count)]
        now = time.time()
        for x in got:
            x["last"] = now
            x["uses"] = int(x.get("uses") or 0) + 1
        if got:
            self._save()
        return [dict(x) for x in got]


POOL = QuestionPool(DATA / "question-pool.json")
