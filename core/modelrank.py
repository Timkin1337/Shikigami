"""Рейтинг моделей от разработчика: только чтение одного публичного models.json.

На сервере (devtools/modelwatch.py, systemd-таймер раз в 8 часов) проверяются живые модели:
ответили ли, умеют ли инструменты, насколько быстрые. Результат лежит на сайте одним JSON-файлом.
Здесь его только читаем: ни кода оттуда не исполняем, ни своих данных туда не отправляем.
Обновление — вручную кнопкой или явно включённой настройкой llm.auto_model_list.

Если сервер или сайт взломают, файл может навредить только советом «какую модель взять»:
имена проверяются по белому списку символов, применяются лишь к моделям из каталога самого
провайдера (чужой адрес подсунуть нельзя), а перед выбором ядро всё равно меряет модель своим
запросом. Список не меняет настройки, ключи и не запускает ничего. Протухший файл игнорируем.
Остаточный риск — валидный файл переупорядочит существующие модели; если это недопустимо,
нужна подпись публичным ключом или подтверждение человека.
"""
import asyncio
import json
import math
import re
import time
from datetime import datetime, timezone

from .config import DATA, config

URL = "https://timkin1337.github.io/Shikigami/models.json"
FALLBACK = "https://raw.githubusercontent.com/Timkin1337/Shikigami/gh-pages/models.json"
CACHE = DATA / "models-rank.json"
MAX_BYTES = 256 * 1024
TTL = 8 * 3600
MAX_MODELS = 100          # сколько записей берём в работу
MAX_LIST = 512            # а длиннее — файл не наш, не разбираем вовсе
MAX_DEPTH = 8
MAX_AGE = 14 * 86400      # файл старше двух недель — не совет, а мусор: сервер пишет раз в 8 ч
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}")
_ID = re.compile(r"[\w.\-/:]{1,120}", re.ASCII)   # только имя модели: никаких путей, пробелов и команд
_lock = asyncio.Lock()
_state = {"data": None, "error": None, "loaded": False}


def _float(text):
    v = float(text)
    if not math.isfinite(v):                     # 1e999: Infinity в кэше сломал бы JSON для окна
        raise ValueError("неfinite в списке моделей")
    return v


def _const(text):
    raise ValueError(f"NaN/Infinity в списке моделей: {text}")


def loads(text):
    """JSON без NaN/Infinity: дальше по проводам уйдёт только строгий JSON."""
    return json.loads(text, parse_float=_float, parse_constant=_const)


def _depth(obj, d=0):
    if d > MAX_DEPTH:
        raise ValueError("слишком глубокий JSON")
    if isinstance(obj, dict):
        for v in obj.values():
            _depth(v, d + 1)
    elif isinstance(obj, list):
        for v in obj:
            _depth(v, d + 1)


def _text(value, limit=32):
    """Строка ограниченной длины без управляющих символов — иначе пусто."""
    if not isinstance(value, str) or len(value) > limit or any(ord(c) < 32 for c in value):
        return ""
    return value


def weather_call(msg):
    """Текст, похожий на JSON, не заменяет настоящий вызов инструмента."""
    if not isinstance(msg, dict):
        return False
    calls = msg.get("tool_calls")
    if not isinstance(calls, list) or len(calls) != 1 or not isinstance(calls[0], dict):
        return False
    if calls[0].get("type", "function") != "function":
        return False
    fn = calls[0].get("function")
    if not isinstance(fn, dict) or fn.get("name") != "weather":
        return False
    args = fn.get("arguments")
    if isinstance(args, str):
        try:
            args = json.loads(args)
        except ValueError:
            return False
    return isinstance(args, dict) and str(args.get("city", "")).strip().casefold() in {"париж", "paris"}


def clean(raw):
    """Отбрасываем всё лишнее. Файл — данные, а не конфигурация: если что-то не так, список не используем."""
    _depth(raw)
    if not isinstance(raw, dict) or type(raw.get("schema")) is not int or raw["schema"] != 1:
        raise ValueError("не та схема списка моделей")
    items = raw.get("models")
    if not isinstance(items, list) or not 1 <= len(items) <= MAX_LIST:
        raise ValueError("список моделей не того размера")
    models, seen = [], set()
    for m in items[:MAX_MODELS]:
        if not isinstance(m, dict):
            continue
        mid, score, ok = m.get("id"), m.get("score"), m.get("ok")
        if not isinstance(mid, str) or not _ID.fullmatch(mid) or mid in seen:
            continue
        if type(score) is not int or not 0 <= score <= 100:      # bool тоже int — поэтому строго type
            continue
        if type(ok) is not bool:
            continue
        rec = {"id": mid, "score": score, "ok": ok}
        ms, tools = m.get("ms"), m.get("tools")       # детали для селектора в настройках: задержка и инструменты
        if type(ms) is int and 0 <= ms <= 120000:
            rec["ms"] = ms
        if type(tools) is bool:
            rec["tools"] = tools
        smart = m.get("smart")                        # «мозги» по проверкам сервера: контекст, русский, инструкции
        if type(smart) is int and 0 <= smart <= 100:
            rec["smart"] = smart
        reliability = m.get("reliability")
        if type(reliability) is int and 0 <= reliability <= 100:
            rec["reliability"] = reliability
        seen.add(mid)
        models.append(rec)
    if not models:
        raise ValueError("в списке нет ни одной модели")
    updated = _text(raw.get("updated"))
    best = raw.get("best")
    best = best.get("overall") if isinstance(best, dict) else best
    # лучшая — только None или имя модели: объект/число здесь ломал бы окно настроек
    best = best if isinstance(best, str) and _ID.fullmatch(best) else None
    if not any(m["id"] == best and m["ok"] for m in models):
        best = None
    return {"updated": updated if _DATE.match(updated) else "", "models": models, "best": best}


def cached():
    """Последний скачанный список. Диск читаем один раз за жизнь ядра, даже если файл битый."""
    if not _state["loaded"]:
        _state["loaded"] = True
        try:
            with CACHE.open("rb") as f:
                raw = f.read(MAX_BYTES + 1)
            if len(raw) > MAX_BYTES:
                raise ValueError("кэш списка моделей слишком большой")
            _state["data"] = clean(loads(raw.decode("utf-8")))
        except FileNotFoundError:
            pass
        except Exception as e:
            _state["error"] = str(e)
    return _state["data"]


def fresh(data):
    """Свежий ли список: взломанный/заброшенный файл не должен советовать годами."""
    try:
        t = datetime.strptime((data or {}).get("updated", "")[:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc)
        return 0 <= time.time() - t.timestamp() < MAX_AGE
    except (ValueError, TypeError, AttributeError):
        return False


def order(available):
    """Имена моделей от лучших к худшим, из тех, что есть в каталоге провайдера. Пусто — свой список PREFERRED."""
    data = cached()
    if not data or not fresh(data):
        return []
    have = set(available)
    rows = [m for m in data["models"] if m["ok"] and m["id"] in have]   # сначала пересечение с каталогом…
    rows.sort(key=lambda m: -m["score"])                                # …и только потом сортировка
    return [m["id"] for m in rows]


def stale():
    if not config.get("llm.auto_model_list", False):
        return False
    try:
        return time.time() - CACHE.stat().st_mtime > TTL
    except OSError:
        return True


def summary():
    data = cached()
    if not fresh(data):
        data = None
    return {"enabled": bool(config.get("llm.auto_model_list", False)), "updated": (data or {}).get("updated"),
            "best": (data or {}).get("best"), "url": URL, "error": _state.get("error"),
            "top": (data or {}).get("models", [])[:5], "count": len((data or {}).get("models", []))}


async def refresh():
    """Скачать список. Таймаут, предел размера и никаких редиректов: отвечает только сам сайт."""
    async with _lock:
        import aiohttp
        last = None
        for url in (URL, FALLBACK):
            try:
                async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=20)) as s:
                    async with s.get(url, allow_redirects=False,
                                     headers={"User-Agent": "Shikigami/models", "Accept": "application/json"}) as r:
                        if r.status != 200:
                            raise ValueError(f"HTTP {r.status}")
                        raw = await r.content.read(MAX_BYTES + 1)
                if len(raw) > MAX_BYTES:
                    raise ValueError("файл слишком большой")
                data = clean(loads(raw.decode("utf-8")))
                CACHE.parent.mkdir(parents=True, exist_ok=True)
                tmp = CACHE.with_suffix(".tmp")
                tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1, allow_nan=False), encoding="utf-8")
                tmp.replace(CACHE)
                _state.update(data=data, error=None, loaded=True)
                print(f"список моделей обновлён: {data['updated']}, {len(data['models'])} шт.", flush=True)
                return data
            except Exception as e:
                last = f"{type(e).__name__}: {e}"
        _state["error"] = last
        raise RuntimeError(f"не удалось обновить список моделей: {last}")
