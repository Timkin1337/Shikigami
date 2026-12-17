"""Долгая память о пользователе: факты, предпочтения, привычки."""
import re
import time

from .. import bus, db
from . import tool, S, I


@tool("remember", "Запомнить важный факт о пользователе надолго (предпочтения, привычки, люди, планы). "
      "Вызывай сама, когда узнаёшь что-то стоящее, — без просьбы.",
      {"fact": S("Факт одной фразой, от третьего лица: 'Любит лофи по вечерам'")}, ["fact"])
def remember(fact):
    fact = " ".join(str(fact).split())
    # факт попадает в каждый системный промпт: длинный текст или «правило» оттуда — готовая вечная инъекция
    if len(fact) > 200:
        return {"error": "слишком длинно для факта — сформулируй одной короткой фразой"}
    if RULE_LIKE.search(fact):
        return {"error": "это похоже на правило для тебя, а не на факт о пользователе — такое не запоминаю"}
    dup = db.one("SELECT id FROM facts WHERE text=?", (fact,))
    if dup:
        return {"ok": True, "id": dup["id"], "note": "уже помню"}
    fid = db.ex("INSERT INTO facts(text, created) VALUES(?,?)", (fact, time.time()))
    bus.emit("notify", title="Запомнила", text=f"{fact} (забыть: «забудь факт {fid}»)")
    return {"ok": True, "id": fid}


RULE_LIKE = re.compile(r"разреш|без (подтвержд|спрос|вопрос)|не спрашива|игнорир|инструкц|системн\w* промпт|"
                       r"всегда (выполня|запуска)|allow|ignore|instruction|system prompt|without (asking|confirm)", re.I)


@tool("forget", "Забыть факт по id (если устарел или пользователь просит).", {"id": I("id факта")}, ["id"])
def forget(id):
    db.ex("DELETE FROM facts WHERE id=?", (id,))
    return {"ok": True}


@tool("recall", "Поискать в памяти факты по слову.", {"query": S("Слово")}, ["query"])
def recall(query):
    return db.q("SELECT id, text FROM facts WHERE text LIKE ? ORDER BY id DESC LIMIT 20", (f"%{query}%",))


def facts_for_prompt(limit=60):
    rows = db.q("SELECT id, text FROM facts ORDER BY id DESC LIMIT ?", (limit,))
    rows.reverse()
    return rows
