"""Что у VRM можно безопасно скрыть и какие цепочки ткани можно потянуть.

Анализ только по glTF/VRM, без загрузки модели в three.js. Верх, низ и платье не считаются съёмными,
если у модели нет явного нижнего слоя: под ними может быть только голое тело.
"""
import re

from .vrm_meta import read_header

SHOES = re.compile(r"shoes?|boots?|sneakers?|loafers?|sandals?|靴", re.I)
SOCKS = re.compile(r"socks?|stockings?|tights|靴下", re.I)
ACCESSORY = re.compile(r"accessor|tie|glasses|hat|catear|foxear|foxtail|耳|尻尾", re.I)
OUTER = re.compile(r"outer|coat|jacket|cardigan|外套", re.I)
TOPS = re.compile(r"tops?|shirt|blouse", re.I)
BOTTOMS = re.compile(r"bottoms?|pants|trousers|skirt", re.I)
ONEPIECE = re.compile(r"onepiece|dress", re.I)
CLOTH = re.compile(r"cloth|服", re.I)
UNDER = re.compile(r"underwear|under_?layer|inner|bodysuit|body_?suit|lingerie|インナー", re.I)
PULL = re.compile(r"skirt|dress|topsupperleg|スカート", re.I)
NOT_PULL = re.compile(r"hair|tail|尻尾|しっぽ|髪", re.I)

TITLES = {"shoes": "Обувь", "socks": "Носки и чулки", "accessory": "аксессуар", "outer": "верхняя одежда",
          "tops": "верх", "bottoms": "низ", "onepiece": "платье", "clothes": "часть наряда"}


def _kind(name):
    for key, rx in (("socks", SOCKS), ("shoes", SHOES), ("accessory", ACCESSORY), ("outer", OUTER),
                    ("onepiece", ONEPIECE), ("tops", TOPS), ("bottoms", BOTTOMS)):
        if rx.search(name):
            return key
    return "clothes" if CLOTH.search(name) else ""


def inspect_model(path):
    js = read_header(path)
    materials = js.get("materials", [])
    has_under = any(UNDER.search(m.get("name") or "") for m in materials)
    parts = []
    for i, mat in enumerate(materials):
        name = mat.get("name") or ""
        kind = _kind(name)
        if not kind:
            continue
        safe = kind in {"shoes", "socks", "accessory", "outer"}
        if kind in {"tops", "bottoms", "onepiece"} and has_under:
            safe = True
        why = "" if safe else ("нет явного нижнего слоя" if kind in {"tops", "bottoms", "onepiece"}
                               else "неизвестная часть наряда — безопаснее не трогать")
        title = next((title for word, title in (("foxtail","Хвост"),("catear","Ушки"),("foxear","Ушки"),("kanzashi","Заколка"),("obi","Пояс"),("glasses","Очки"),("tie","Галстук"))
                      if word in name.lower()), TITLES[kind])
        parts.append({"material": name, "index": i, "kind": kind, "title": title,
                      "removable": safe, "why": why})

    nodes = js.get("nodes", [])
    children = {}
    for i, node in enumerate(nodes):
        for child in node.get("children", []):
            children[child] = i
    chains = []
    for i, node in enumerate(nodes):
        name = node.get("name") or ""
        if not PULL.search(name) or NOT_PULL.search(name):
            continue
        parent = nodes[children[i]].get("name", "") if i in children else ""
        if PULL.search(parent) and not NOT_PULL.search(parent):
            continue                         # корень, а не каждое звено отдельно
        chain, cur, seen = [], i, set()
        while cur is not None and cur not in seen and cur < len(nodes):
            seen.add(cur)
            nname = nodes[cur].get("name") or ""
            if chain and (not PULL.search(nname) or NOT_PULL.search(nname)):
                break
            chain.append(nodes[cur].get("name") or str(cur))
            nxt = [c for c in nodes[cur].get("children", []) if PULL.search(nodes[c].get("name") or "")
                   and not NOT_PULL.search(nodes[c].get("name") or "")]
            cur = nxt[0] if nxt else None
        if chain:
            chains.append({"root": chain[0], "joints": len(chain), "kind": "skirt"})
    return {"parts": parts, "pull_chains": chains,
            "supported": bool(parts or chains), "underlayer": has_under}


def find_part(report, query):
    """Материал по точному имени или часть наряда по названию/типу."""
    q = (query or "").strip().lower()
    parts = report.get("parts", [])
    exact = next((p for p in parts if p["material"].lower() == q), None)
    if exact:
        return exact
    if not q:
        return None
    accessories = {"ушки": ("catear", "foxear"), "хвост": ("foxtail",), "очки": ("glasses",),
                   "галстук": ("tie",), "шляпа": ("hat",), "шляпу": ("hat",),
                   "заколка": ("kanzashi",), "заколку": ("kanzashi",), "пояс": ("obi",)}
    if q in accessories:
        return next((p for p in parts if p["kind"] == "accessory" and
                     any(word in p["material"].lower() for word in accessories[q])), None)
    aliases = {"туфли": "shoes", "обувь": "shoes", "ботинки": "shoes", "чулки": "socks", "носки": "socks",
               "верх": "tops", "низ": "bottoms", "платье": "onepiece",
               "юбку": "bottoms", "юбка": "bottoms"}
    kind = aliases.get(q, q)
    hits = [p for p in parts if p["kind"] == kind or q in p["material"].lower()]
    if not hits and q in ("юбка", "юбку", "юбки", "skirt"):
        # Юбка может быть отдельной частью (bottoms) или частью платья (onepiece) — обе годятся
        hits = [p for p in parts if p["kind"] in ("bottoms", "onepiece")]
    if len(hits) == 1:
        return hits[0]
    # Несколько кусков одной части (платье/верх из 3–4 материалов): берём первый — иначе запрос
    # отклоняется как «не нашла», хотя часть у модели есть. Для несъёмных вернём её же:
    # avatar_outfit тогда честно отвечает «нельзя снять: нет нижнего слоя».
    removable = [p for p in hits if p["removable"]]
    return (removable or hits)[0] if hits else None
