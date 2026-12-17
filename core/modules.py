"""Модули: что из тяжёлого поставлено, сколько весит, что требует — и установка/удаление по кнопке.

В установщике только ядро: библиотеки голоса и распознавания (faster-whisper, torch, sherpa-onnx…) модуль
ставит сам в Python программы через uv (runtime/uv.exe в сборке), а потом качает модель.

Идея: в сборке только ядро и заглушка-модель. Голоса, распознавание речи покрупнее, эмоциональный голос
и плагины человек выбирает сам под свой ПК (вкладка «Модули» в настройках). Каждый модуль:
  id, group, name, size (МБ), needs (что нагружает), desc, license, source;
  status() -> "installed" | "missing" | "off"; install(log) / remove() — синхронные, их зовут в потоке.
Ход установки уходит событием module.progress {id, text, pct} — его показывает вкладка.
"""
import hashlib
from functools import lru_cache
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tarfile
import threading
import urllib.request
from pathlib import Path

from . import bus
from .config import ASCII_HOME, DATA, MODELS_FIXED, MODELS_PICK, ROOT, _cache, _models, config

HF_HUB = Path(os.environ.get("HF_HOME", _cache / "hf")) / "hub"
_busy = {}
_loop = None


_relay = {}                       # идёт набор: ход каждого модуля дублируется строкой набора {id, step, steps, name}


def _emit(**data):
    """Ход установки — из рабочего потока в цикл ядра (bus не потокобезопасен)."""
    if not _loop:
        return
    bus.emit_threadsafe(_loop, "module.progress", **data)
    if _relay and data.get("id") != _relay["id"] and not data.get("done"):
        bus.emit_threadsafe(_loop, "module.progress", id=_relay["id"], pct=data.get("pct"),
                            step=_relay["step"], steps=_relay["steps"], name=_relay["name"], text=data.get("text", ""))


@lru_cache(maxsize=24)
def _file_digest(path, mtime_ns, size):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _verified(path, sha256):
    try:
        info = path.stat()
        return _file_digest(path, info.st_mtime_ns, info.st_size) == sha256.lower()
    except OSError:
        return False


def _download(url, dest, mid, label, sha256=None):
    """Скачать файл с ходом в процентах (через .part — оборванная загрузка не выдаёт себя за готовую).

    url — строка или список зеркал: пробуем по порядку, пока одно не ответит.
    sha256 — ожидаемая контрольная сумма готового файла (сверяется до переименования .part).
    """
    if sha256 and _verified(dest, sha256):
        _emit(id=mid, text=f"{label} уже скачан и проверен", pct=100)
        return
    urls = [url] if isinstance(url, str) else list(url)
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    last = None
    for i, u in enumerate(urls, 1):
        try:
            where = f" ({i} из {len(urls)})" if len(urls) > 1 else ""
            _emit(id=mid, text=f"{label}{where}: подключаюсь…", pct=None)
            req = urllib.request.Request(u, headers={"User-Agent": "Shikigami"})
            digest = hashlib.sha256()
            with urllib.request.urlopen(req, timeout=60) as r, open(tmp, "wb") as f:
                if "text/html" in r.headers.get("Content-Type", "").lower():
                    raise RuntimeError("сервер вернул страницу вместо файла")
                total = int(r.headers.get("Content-Length") or 0)
                done = last_pct = 0
                while chunk := r.read(1 << 20):
                    f.write(chunk)
                    digest.update(chunk)
                    done += len(chunk)
                    pct = int(done * 100 / total) if total else None
                    if pct is not None and pct != last_pct:
                        last_pct = pct
                        _emit(id=mid, text=f"{label}: {done >> 20} из {total >> 20} МБ", pct=pct)
            if not done or (total and done != total):
                raise RuntimeError("загрузка оборвалась, повторите установку")
            if sha256 and digest.hexdigest().lower() != sha256.lower():
                raise RuntimeError("контрольная сумма не совпала")
            tmp.replace(dest)
            return
        except Exception as e:
            last = e
            tmp.unlink(missing_ok=True)
            if i < len(urls):
                _emit(id=mid, text=f"{label}: зеркало {i} не подошло, пробую следующее…", pct=None)
    raise RuntimeError(f"{label}: не скачалось ни с одного зеркала: {last}")


def _uv():
    """uv — ставит библиотеки и окружения. В сборке лежит рядом (runtime/uv.exe), у разработчика — в PATH."""
    for p in (ROOT / "runtime" / "uv.exe", shutil.which("uv"), Path.home() / ".local" / "bin" / "uv.exe"):
        if p and Path(p).exists():
            return str(p)
    raise RuntimeError("не найден uv (менеджер Python) — переустановите программу")


# библиотеки модулей: (пакеты для pip, модули для проверки импорта, свой индекс пакетов)
LIBS = {
    "stt": (["faster-whisper", "sounddevice"], ["faster_whisper", "sounddevice", "onnxruntime"], None),
    "silero": (["torch"], ["torch"], "https://download.pytorch.org/whl/cpu"),
    "piper": (["sherpa-onnx"], ["sherpa_onnx"], None),
    "gigaam": (["sherpa-onnx"], ["sherpa_onnx"], None),
}


def libs_ok(kind):
    return all(importlib.util.find_spec(m) is not None for m in LIBS[kind][1])


def _ensure_libs(kind, mid):
    if libs_ok(kind):
        return
    pkgs, _, index = LIBS[kind]
    _emit(id=mid, text=f"ставлю библиотеки: {', '.join(pkgs)}…", pct=None)
    args = [_uv(), "pip", "install", "--python", sys.executable, *pkgs]
    indexes = [index]
    if kind == "silero" and sys.platform == "win32":
        indexes.append("https://pypi.org/simple")
    for pos, source in enumerate(indexes):
        if pos:
            _emit(id=mid, text="Не удалось установить PyTorch с основного сервера. Пробую PyPI…", pct=None)
        r = subprocess.run(args + (["--index-url", source] if source else []), capture_output=True,
                           text=True, encoding="utf-8", errors="replace",
                           env={**os.environ, "UV_CACHE_DIR": str(_cache / "uv-cache")}, creationflags=0x08000000)
        if not r.returncode:
            break
    else:
        if kind == "silero":
            raise RuntimeError("Не удалось установить PyTorch для Silero. Проверьте доступ к download.pytorch.org и pypi.org и свободное место.")
        raise RuntimeError(f"библиотеки не встали: {(r.stderr or r.stdout)[-300:]}")
    importlib.invalidate_caches()


# ---------- распознавание речи (Whisper) ----------
def _whisper(size, mb, desc, needs):
    repo = HF_HUB / f"models--Systran--faster-whisper-{size}"

    def status():
        return "installed" if any(repo.glob("snapshots/*/model.bin")) and libs_ok("stt") else "missing"

    def install():
        _ensure_libs("stt", f"whisper-{size}")
        from faster_whisper.utils import download_model
        _emit(id=f"whisper-{size}", text=f"скачиваю Whisper {size} (~{mb} МБ)…", pct=None)
        download_model(size, cache_dir=str(HF_HUB))
        if not config.get("voice.enabled"):              # распознавание есть — микрофон включаем (с перезапуска)
            config.update({"voice": {"enabled": True}})

    def remove():
        shutil.rmtree(repo, ignore_errors=True)

    return dict(id=f"whisper-{size}", group="Распознавание речи", name=f"Whisper {size}", size=mb, needs=needs,
                desc=desc, license="MIT", source="huggingface.co/Systran", status=status, install=install, remove=remove)


# ---------- распознавание речи (GigaAM v3, sherpa-onnx) ----------
# Только 4 файла с закреплёнными суммами, не весь репозиторий. Зеркало на GitHub — по решению хозяина.
GIGAAM_HF = "https://huggingface.co/Alexxerm/gigaam-v3-e2e-rnnt-sherpa-onnx/resolve/main"
GIGAAM_SHA256 = {
    "encoder.int8.onnx": "aa4e9bd1d8f1b30534c0b56d743970be53fd102dba639c2b1cc06e2aa898ada0",
    "decoder.onnx": "ea08443676485385c0dd31d938233bffaed6e52d47d84844c9b568589f1c9b27",
    "joiner.onnx": "ade116563dbf66e503b0994efab6b5861412743e52bf31c39fc3fffa3783d5d1",
    "tokens.txt": "39abae20e692998290c574e606f11a9edef2902a1995463fcff63d1490cf22b7",
}


def _gigaam():
    from .voice.stt import GIGAAM_DIR

    def status():
        return "installed" if all((GIGAAM_DIR / f).exists() for f in GIGAAM_SHA256) and libs_ok("gigaam") else "missing"

    def install():
        _ensure_libs("gigaam", "voice-gigaam")
        for name, sha in GIGAAM_SHA256.items():
            _download(f"{GIGAAM_HF}/{name}", GIGAAM_DIR / name, "voice-gigaam", f"GigaAM: {name}", sha256=sha)
        if not config.get("voice.enabled"):
            config.update({"voice": {"enabled": True}})

    def remove():
        shutil.rmtree(GIGAAM_DIR, ignore_errors=True)
        if config.get("voice.stt_model") == "gigaam":      # не оставляем выбранной модель, которой больше нет
            config.update({"voice": {"stt_model": "small"}})

    return dict(id="voice-gigaam", group="Распознавание речи", name="GigaAM v3 (русская)", size=227,
                needs="процессор ~0,3 с на фразу, ~1 ГБ ОЗУ",
                desc="Русская фраза целиком — точнее Whisper small: пунктуация, числа, «напомни в 18:30». "
                     "Whisper tiny всё равно нужен, чтобы слышать имя. Только русский.",
                license="MIT", source="huggingface.co/Alexxerm/gigaam-v3-e2e-rnnt-sherpa-onnx",
                status=status, install=install, remove=remove)


# ---------- голоса ----------
# models.silero.ai не открывается из Украины; основное зеркало — ассет GitHub-релиза voice-models-v1.
SILERO_MIRROR = "https://github.com/Timkin1337/Shikigami/releases/download/voice-models-v1"
SILERO_SHA256 = "04cc9b1d08ce38bcaa9d02c488d80d3e6806d17f7eaa7c95982f36a3cbf50b2e"


def _silero():
    from .voice.tts import MODELS
    f = MODELS / "v5_6_ru.pt"
    urls = [f"{SILERO_MIRROR}/v5_6_ru.pt", "https://models.silero.ai/models/tts/ru/v5_6_ru.pt"]
    return dict(id="voice-silero", group="Голос", name="Silero (русский)", size=148, needs="процессор, чуть-чуть",
                desc="Основной офлайн-голос: быстрый, внятный, без эмоций. Голоса xenia, baya, kseniya.",
                license="CC BY-NC-SA 4.0 — только некоммерческое", source="github.com/Timkin1337/Shikigami (зеркало)",
                status=lambda: "installed" if libs_ok("silero") and _verified(f, SILERO_SHA256) else "missing",
                install=lambda: (_ensure_libs("silero", "voice-silero"),
                                 _download(urls, f, "voice-silero", "Silero", sha256=SILERO_SHA256)),
                remove=lambda: f.unlink(missing_ok=True))


def _piper():
    from .voice.tts import PIPER
    url = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-ru_RU-irina-medium.tar.bz2"

    def install():
        _ensure_libs("piper", "voice-piper")
        arc = PIPER.parent / "irina.tar.bz2"
        _download(url, arc, "voice-piper", "Piper «Ирина»")
        _emit(id="voice-piper", text="распаковываю…", pct=None)
        with tarfile.open(arc) as t:
            t.extractall(PIPER.parent, filter="data")
        arc.unlink(missing_ok=True)

    return dict(id="voice-piper", group="Голос", name="Piper «Ирина» (запасной)", size=64, needs="процессор, чуть-чуть",
                desc="Запасной офлайн-голос, если Silero не скачался. Звучит взрослее и суше.",
                license="MIT (sherpa-onnx), голос — piper-voices", source="github.com/k2-fsa/sherpa-onnx",
                status=lambda: "installed" if (PIPER / "tokens.txt").exists() and libs_ok("piper") else "missing",
                install=install, remove=lambda: shutil.rmtree(PIPER, ignore_errors=True))


def _kokoro():
    from .voice.tts import KOKORO
    url = "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-en-v0_19.tar.bz2"   # fp32: int8 медленнее речи

    def install():
        _ensure_libs("piper", "voice-kokoro")                         # тот же sherpa-onnx, что у Piper
        arc = KOKORO.parent / "kokoro.tar.bz2"
        _download(url, arc, "voice-kokoro", "Kokoro")
        _emit(id="voice-kokoro", text="распаковываю…", pct=None)
        with tarfile.open(arc) as t:
            t.extractall(KOKORO.parent, filter="data")
        arc.unlink(missing_ok=True)

    return dict(id="voice-kokoro", group="Голос", name="Kokoro (English)", size=305, needs="процессор, немного",
                desc="Офлайн-голос для английского режима: живой, без интернета. Голоса af_bella, af_nicole, af_sarah, af_sky.",
                license="Apache-2.0 (Kokoro-82M), MIT (sherpa-onnx)", source="github.com/k2-fsa/sherpa-onnx",
                status=lambda: "installed" if (KOKORO / "voices.bin").exists() and libs_ok("piper") else "missing",
                install=install, remove=lambda: shutil.rmtree(KOKORO, ignore_errors=True))


def _espeech():
    """Эмоциональный голос: своё окружение Python (torch + f5-tts + ruaccent) и модель ESpeech 2,7 ГБ."""
    env = _cache / "tts-lab"
    link = ASCII_HOME / "ttslab"           # латинский путь: ударения не открывают файлы по кириллице
    repo = HF_HUB / "models--ESpeech--ESpeech-TTS-1_RL-V2"

    def status():
        from .voice.tts import EspeechTTS
        ok = (link / "Scripts" / "python.exe").exists() and any(repo.glob("snapshots/*/espeech_tts_rlv2.pt"))
        return "installed" if ok and EspeechTTS.available() else "missing"

    def run(args, label):
        _emit(id="voice-espeech", text=label, pct=None)
        r = subprocess.run(args, capture_output=True, text=True, encoding="utf-8", errors="replace",
                           env={**os.environ, "UV_CACHE_DIR": str(_cache / "uv-cache")}, creationflags=0x08000000)
        if r.returncode:
            raise RuntimeError(f"{label}: {(r.stderr or r.stdout)[-400:]}")

    def install():
        uv = _uv()
        py = env / "Scripts" / "python.exe"
        if not py.exists():
            run([uv, "venv", "--python", "3.12", str(env)], "создаю окружение Python 3.12…")
        gpu = shutil.which("nvidia-smi") and config.get("voice.espeech_device", "cuda") == "cuda"
        index = "https://download.pytorch.org/whl/cu128" if gpu else "https://download.pytorch.org/whl/cpu"
        run([uv, "pip", "install", "--python", str(py), "torch", "torchaudio", "--index-url", index],
            f"ставлю torch ({'видеокарта' if gpu else 'процессор'}) — это самая большая часть…")
        run([uv, "pip", "install", "--python", str(py), "f5-tts", "ruaccent", "soundfile"], "ставлю f5-tts и ударения…")
        if not link.exists():
            link.parent.mkdir(parents=True, exist_ok=True)
            subprocess.run(["cmd", "/c", "mklink", "/J", str(link), str(env)], capture_output=True, creationflags=0x08000000)
        run([str(link / "Scripts" / "python.exe"), "-c",
             "from huggingface_hub import hf_hub_download as d; r='ESpeech/ESpeech-TTS-1_RL-V2';"
             "d(r,'espeech_tts_rlv2.pt'); d(r,'vocab.txt'); d('charactr/vocos-mel-24khz','config.yaml');"
             "d('charactr/vocos-mel-24khz','pytorch_model.bin')"], "скачиваю модель ESpeech (2,7 ГБ)…")
        # экспериментальный: основным не становится сам — включается в «Настройки → Голос → Движок голоса»

    def remove():
        if config.get("voice.tts_engine") == "espeech":
            config.update({"voice": {"tts_engine": "silero"}})
        if link.exists():
            os.rmdir(link)                               # junction: удаляется сама ссылка, не содержимое
        shutil.rmtree(env, ignore_errors=True)
        shutil.rmtree(repo, ignore_errors=True)

    return dict(id="voice-espeech", group="Голос", name="Голос с эмоциями (ESpeech) — экспериментальный", size=7500,
                needs="видеокарта NVIDIA, ~3 ГБ видеопамяти: фраза за ~2 с (на процессоре — до минуты, не годится). "
                      "Выгружается сама после 10 мин тишины и на время игр",
                desc="Эксперимент: голос {name} радуется, грустит, ворчит — по настроению ответа. Только русский, тяжёлый, "
                     "звучит не всегда ровно. Основной голос — Silero. После скачивания включается в «Настройки → Голос → "
                     "Движок голоса».",
                license="Apache-2.0 (ESpeech, F5-TTS)", source="huggingface.co/ESpeech",
                status=status, install=install, remove=remove)


def _designer():
    """Создание тембров по описанию: пакет qwen-tts в окружении голоса + модель VoiceDesign 4,3 ГБ."""
    env = _cache / "tts-lab"
    repo = HF_HUB / "models--Qwen--Qwen3-TTS-12Hz-1.7B-VoiceDesign"

    def status():
        ok = (env / "Lib" / "site-packages" / "qwen_tts").exists() and any(repo.glob("snapshots/*/*.safetensors"))
        return "installed" if ok else "missing"

    def install():
        if not (env / "Scripts" / "python.exe").exists():
            raise RuntimeError("сначала поставьте «Голос с эмоциями» — тембры создаются в его окружении")
        uv = _uv()
        _emit(id="voice-designer", text="ставлю qwen-tts…", pct=None)
        r = subprocess.run([uv, "pip", "install", "--python", str(env / "Scripts" / "python.exe"), "qwen-tts"], capture_output=True,
                           text=True, encoding="utf-8", errors="replace", env={**os.environ, "UV_CACHE_DIR": str(_cache / "uv-cache")},
                           creationflags=0x08000000)
        if r.returncode:
            raise RuntimeError(r.stderr[-400:])
        _emit(id="voice-designer", text="скачиваю модель VoiceDesign (4,3 ГБ)…", pct=None)
        r = subprocess.run([str(env / "Scripts" / "python.exe"), "-c",
                            "from huggingface_hub import snapshot_download as s; s('Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign')"],
                           capture_output=True, text=True, encoding="utf-8", errors="replace", creationflags=0x08000000)
        if r.returncode:
            raise RuntimeError(r.stderr[-400:])

    return dict(id="voice-designer", group="Голос", name="Создание тембров по описанию", size=4400,
                needs="видеокарта NVIDIA, ~5 ГБ видеопамяти; тембр рисуется 1–3 минуты, потом не нужна",
                desc="Пишете словами, каким должен быть голос («низкий, спокойный, чуть хрипловатый») — получается новый тембр "
                     "со всеми эмоциями для голоса с эмоциями. Нужен модуль «Голос с эмоциями».",
                license="Apache-2.0 (Qwen3-TTS)", source="huggingface.co/Qwen",
                status=status, install=install, remove=lambda: shutil.rmtree(repo, ignore_errors=True))


def _vision():
    """Зрение — не скачивание, а согласие: снимок экрана уходит в облако модели со зрением, только по просьбе."""
    def toggle(on):
        config.update({"vision": {"enabled": on}})
        from . import bus as _b
        _b.emit("config.changed")
    return dict(id="vision", group="Зрение", name="Смотреть на экран", size=0, toggle=True,
                needs="облако NVIDIA (или своя локальная модель со зрением) — компьютер не грузит",
                desc="«Посмотри, что у меня на экране», «что в игре происходит?» — {name} делает снимок окна и рассказывает. "
                     "Снимок уходит в NVIDIA только в момент просьбы и нигде не сохраняется.",
                license="модели NVIDIA (Nemotron VL, Llama Vision)", source="integrate.api.nvidia.com",
                status=lambda: "installed" if config.get("vision.enabled") else "off",
                install=lambda: toggle(True), remove=lambda: toggle(False))


# ---------- плагины ----------
PLUGIN_INFO = {
    "chess": ("Шахматы", "Партия с {name} на доске, четыре уровня и комментарии к ходам."),
    "games": ("Мини-игры", "Угадай число, реакция, города, викторина — в чате и на рабочем столе."),
    "fun": ("Развлечения", "Омикудзи, пасхалки, наклейки, угощения, прятки за окнами, праздники."),
    "focus": ("Фокус", "Помидорный таймер: {name} не отвлекает, пока вы работаете."),
    "minecraft": ("Майнкрафт", "Видит вашу игру по журналу и (с модом) глазами персонажа; может зайти вторым игроком."),
}


def _plugin(name):
    d = ROOT / "plugins" / name
    title, desc = PLUGIN_INFO.get(name, (name, ""))

    def status():
        return "off" if (d / "disabled").exists() else "installed"

    return dict(id=f"plugin-{name}", group="Плагины", name=title, size=0, needs="почти ничего", desc=desc,
                license="GNU AGPL-3.0", source="в составе программы", status=status, toggle=True,
                install=lambda: (d / "disabled").unlink(missing_ok=True),
                remove=lambda: (d / "disabled").write_text("выключен во вкладке «Модули»\n", encoding="utf-8"))


def all_modules():
    mods = [
        _whisper("tiny", 75, "Слышит имя «{name}» — без него голосовое управление не работает.", "процессор, чуть-чуть"),
        _whisper("small", 480, "Распознаёт команды. Хороший выбор для большинства ПК.", "процессор ~2 с на фразу"),
        _whisper("medium", 1500, "Точнее small на шумном микрофоне и редких словах, но втрое медленнее.",
                 "процессор ~6 с на фразу или видеокарта"),
        _gigaam(), _silero(), _piper(), _kokoro(), _espeech(), _designer(), _vision(),
    ]
    for d in sorted((ROOT / "plugins").iterdir()):
        if d.is_dir() and not d.name.startswith((".", "_")) and (d / "plugin.py").exists():
            mods.append(_plugin(d.name))
    return mods


def listing():
    out = []
    for m in all_modules():
        try:
            st = m["status"]()
        except Exception as e:
            st = "missing"
            print("модуль", m["id"], "— не понять состояние:", e, flush=True)
        out.append({k: v for k, v in m.items() if not callable(v)} | {"status": "busy" if m["id"] in _busy else st})
    return out


# ---------- набор: «как вы хотите общаться» — два вопроса вместо девяти карточек ----------
# Голос и слух человек выбирает сам (в этом смысл модулей), но одним ответом: «каким голосом говорит» и «слышит ли».
# Ответ — это модули И настройки к ним. Без настроек скачанный голос молчал: ответы в чате озвучиваются только
# с voice.speak_typed, микрофон слушается только с voice.enabled, а ESpeech — только с voice.tts_engine=espeech.
LIB_MB = {"stt": 110, "silero": 210, "piper": 40, "gigaam": 25}   # примерный вес библиотек, которые модуль доставит сам
_LIB_OF = {"whisper-tiny": "stt", "whisper-small": "stt", "whisper-medium": "stt", "voice-silero": "silero",
           "voice-piper": "piper", "voice-kokoro": "piper", "voice-gigaam": "gigaam"}

# голос: id, модули, движок (voice.tts_engine), для какого языка интерфейса (None — любой)
VOICES = [
    dict(id="none", name="Не говорит — только текст", modules=[], engine=None, lang=None,
         desc="Отвечает в чате и облачками над головой. Ничего не скачивается."),
    dict(id="silero", name="Silero — лёгкий голос", modules=["voice-silero"], engine="silero", lang="ru",
         desc="Работает на любом ПК, без интернета, фраза за секунду. Ровный, без эмоций."),
    dict(id="kokoro", name="Kokoro — English voice", modules=["voice-kokoro"], engine="silero", lang="en",
         desc="Offline, lively, any PC. English only."),
    dict(id="edge", name="Microsoft — онлайн", modules=[], engine="edge", lang=None,
         desc="Живой голос без скачивания, но нужен интернет, и текст её ответов уходит в Microsoft."),
]
EARS = [
    dict(id="none", name="Не слышит — пишу сам", modules=[], desc="Микрофон не нужен."),
    dict(id="small", name="Слышит (Whisper small)", modules=["whisper-tiny", "whisper-small"],
         desc="Зовёте по имени: «{name}, какая погода?». Хватает большинству ПК, ~2 с на фразу."),
    dict(id="medium", name="Слышит точнее (Whisper medium)", modules=["whisper-tiny", "whisper-medium"],
         desc="Лучше на шумном микрофоне и редких словах. Без видеокарты втрое медленнее small."),
]


def hardware():
    """Что известно о ПК без тяжёлых библиотек: есть ли видеокарта NVIDIA и сколько места там, куда лягут модели."""
    p = _cache
    while not p.exists() and p != p.parent:
        p = p.parent
    try:
        free = round(shutil.disk_usage(p).free / 2 ** 30, 1)
    except OSError:
        free = None
    return {"gpu": bool(shutil.which("nvidia-smi")), "free_gb": free}


def _status_cache():
    by_id = {m["id"]: m for m in all_modules()}
    st = {}

    def status(mid):
        if mid not in st:
            try:
                st[mid] = by_id[mid]["status"]()
            except Exception:
                st[mid] = "missing"
        return st[mid]
    return by_id, status


def _size(ids, by_id, status):
    todo = [i for i in ids if status(i) != "installed"]
    libs = {_LIB_OF[i] for i in todo if i in _LIB_OF and not libs_ok(_LIB_OF[i])}
    return sum(by_id[i]["size"] for i in todo) + sum(LIB_MB[k] for k in libs)


def current(status):
    """Что включено сейчас — то, что человек на самом деле получит, а не что когда-то скачал."""
    from .i18n import lang
    eng = config.get("voice.tts_engine", "silero")
    voice = "none"
    if eng == "edge":
        voice = "edge"
    elif lang() != "ru" and status("voice-kokoro") == "installed":
        voice = "kokoro"
    elif status("voice-silero") == "installed":
        voice = "silero"
    size = config.get("voice.stt_model", "small")
    ears = "none"
    if config.get("voice.enabled") and status("whisper-tiny") == "installed" and status(f"whisper-{size}") == "installed":
        ears = size if size in ("small", "medium") else "small"
    return {"voice": voice, "ears": ears, "speak_typed": bool(config.get("voice.speak_typed"))}


def kit():
    from .i18n import lang
    by_id, status = _status_cache()
    hw = hardware()
    lg = "ru" if lang() == "ru" else "en"

    def opt(o):
        size = _size(o["modules"], by_id, status)
        warn = ""
        if o.get("gpu") and not hw["gpu"]:
            warn = "Видеокарты NVIDIA не видно — на процессоре фраза идёт до минуты."
        elif hw["free_gb"] is not None and size and size / 1024 + 1 > hw["free_gb"]:
            warn = f"На диске свободно {hw['free_gb']} ГБ — может не хватить."
        return {"id": o["id"], "name": o["name"], "desc": o["desc"], "size": size, "warn": warn,
                "installed": bool(o["modules"]) and not size}

    cur = current(status)
    voices = [opt(v) for v in VOICES if v["lang"] in (None, lg)]
    ears = [opt(e) for e in EARS]
    # уже что-то выбрано — показываем его; первый раз — лёгкий голос и обычный слух
    rec = {"voice": cur["voice"] if cur["voice"] != "none" else ("silero" if lg == "ru" else "kokoro"),
           "ears": cur["ears"] if cur["ears"] != "none" else "small"}
    return {"voices": voices, "ears": ears, "hw": hw, "current": cur, "recommended": rec}


def start_kit(voice, ears, speak_typed=True):
    """Поставить выбранное: модули по очереди (uv в один Python параллельно ставить нельзя), потом настройки.
    Ход — module.progress с id «kit»: {step, steps, name, text, pct}; в конце done и restart."""
    v = next((x for x in VOICES if x["id"] == voice), None)
    e = next((x for x in EARS if x["id"] == ears), None)
    if not v or not e or _busy:                            # пока что-то ставится, второй набор не начинаем
        return False
    ids = list(dict.fromkeys(v["modules"] + e["modules"]))
    by_id = {m["id"]: m for m in all_modules()}
    patch = {"voice": {"speak_typed": bool(speak_typed) and voice != "none", "enabled": ears != "none"}}
    # экспериментальный ESpeech включают руками в настройках; выбор «Silero» здесь его не сбрасывает (Silero и так
    # говорит за него, пока тот прогревается или если упал)
    if v["engine"] and not (voice == "silero" and config.get("voice.tts_engine") == "espeech"):
        patch["voice"]["tts_engine"] = v["engine"]
    if ears != "none":
        patch["voice"]["stt_model"] = ears
    was_ears = (config.get("voice.enabled"), config.get("voice.stt_model"))

    def work():
        try:
            todo = [by_id[i] for i in ids if by_id[i]["status"]() != "installed"]
            for n, m in enumerate(todo, 1):
                _relay.update(id="kit", step=n, steps=len(todo), name=m["name"])
                _emit(id=m["id"], text="начинаю…", pct=None)
                m["install"]()
                _emit(id=m["id"], text="готово", pct=100, done=True)
            _relay.clear()
            config.update(patch)
            bus.emit_threadsafe(_loop, "config.changed")
            # новые библиотеки (onnxruntime, torch) в уже работающее ядро не подгружаем: порядок загрузки DLL
            # важен (см. __main__._preload), иначе падение без трассировки. Микрофон тоже запускается при старте.
            ears_now = (patch["voice"]["enabled"], patch["voice"].get("stt_model", was_ears[1]))
            _emit(id="kit", text="готово", pct=100, done=True, restart=bool(todo) or ears_now != was_ears,
                  installed=len(todo))
        except Exception as ex:
            print(f"набор {voice}+{ears}: не удался:", ex, flush=True)
            _emit(id="kit", text=f"не вышло: {ex}"[:300], pct=None, done=True, error=True)
        finally:
            _relay.clear()
            _busy.pop("kit", None)

    global _loop
    import asyncio
    _loop = asyncio.get_running_loop()
    _busy["kit"] = "install"
    threading.Thread(target=work, daemon=True).start()
    return True


def start(mid, action):
    """Установить/удалить в фоне. Итог — событие module.progress с done=True (и error, если не вышло)."""
    m = next((x for x in all_modules() if x["id"] == mid), None)
    if not m or mid in _busy or action not in ("install", "remove") or "kit" in _busy:
        return False

    def work():
        try:
            m[action]()
            _emit(id=mid, text="готово" if action == "install" else "удалено", pct=100, done=True,
                     restart=mid.startswith("plugin-"))
        except Exception as e:
            print(f"модуль {mid}: {action} не удался:", e, flush=True)
            _emit(id=mid, text=f"не вышло: {e}"[:300], pct=None, done=True, error=True)
        finally:
            _busy.pop(mid, None)

    global _loop
    import asyncio
    _loop = asyncio.get_running_loop()
    _busy[mid] = action
    threading.Thread(target=work, daemon=True).start()
    return True


# ---------- где лежат модели: показать, перенести в другую папку ----------
# Работающее ядро держит файлы моделей открытыми, поэтому не двигаем, а копируем в фоне; новая папка включается
# после перезапуска (MODELS_PICK), старую удаляет drop_old() при следующем старте. Junction-ы (ttslab, piper —
# латинские ссылки на окружения в cache) не копируются вглубь, а создаются заново в новой папке.
MODELS_OLD = DATA / "models-old.json"
KIT_AFTER = DATA / "kit-after-restart.json"     # набор из мастера: скачать уже в новую папку, после перезапуска


def _tree_size(p):
    total = 0
    for d, dirs, files in os.walk(p):
        dirs[:] = [x for x in dirs if not os.path.isjunction(os.path.join(d, x))]
        for f in files:
            try:
                total += os.lstat(os.path.join(d, f)).st_size
            except OSError:
                pass
    return total


def _free_gb(p):
    p = Path(p)
    while not p.exists() and p != p.parent:
        p = p.parent
    try:
        return round(shutil.disk_usage(p).free / 2 ** 30, 1)
    except OSError:
        return None


def place_info():
    return {"dir": str(_models), "free_gb": _free_gb(_models), "fixed": MODELS_FIXED,
            "pending": MODELS_PICK.exists() and MODELS_PICK.read_text(encoding="utf-8").strip() != str(_models)}


PLACE_MARK = ".shikigami-models"     # метка «эту папку создали мы»: чужие cache/voice-models не трогаем


def _place_check(dest):
    """Пустая строка — можно переносить; иначе — понятная причина, почему нет."""
    if MODELS_FIXED:
        return "Пути к моделям задал разработчик — переносить нечего."
    if _busy:
        return "Сейчас что-то скачивается или переносится — дождитесь конца."
    p = Path(dest or "")
    if not p.is_absolute():
        return "Нужен полный путь, например D:\\ShikigamiData."
    if not str(p).isascii():
        return "Нужна папка с путём латиницей: голосовые модели не открываются по пути с кириллицей."
    cur, new = _models.resolve(), p.resolve()
    if new == cur:
        return "Модели уже лежат там."
    if cur in new.parents:
        return "Нельзя переносить внутрь текущей папки."
    if new == Path(new.anchor):
        return "Корень диска не годится: выберите папку, например D:\\ShikigamiData."
    try:
        new.mkdir(parents=True, exist_ok=True)
    except OSError:
        return "В эту папку нельзя писать — выберите другую."
    try:
        entries = {x.name for x in new.iterdir()}
    except OSError:
        return "В эту папку нельзя писать — выберите другую."
    # сюда копируются cache и voice-models; если рядом лежит чужое — при следующем переносе оно попадёт под rmtree
    if entries - {"cache", "voice-models", PLACE_MARK}:
        return "Папка не пуста — выберите новую или пустую папку."
    if (entries & {"cache", "voice-models"}) and PLACE_MARK not in entries:
        return "В папке уже есть cache или voice-models, но это не папка Shikigami — выберите другую."
    try:
        (new / ".write-test").write_text("ok")
        (new / ".write-test").unlink()
    except OSError:
        return "В эту папку нельзя писать — выберите другую."
    free = _free_gb(new)
    if free is not None and free < 1:
        return f"Там свободно {free} ГБ — мало для моделей."
    return ""


def _copy(src, dst, links, sizes):
    """Копия дерева с ходом в процентах; junction-ы — в links (их пересоздаёт start_place)."""
    def skip(d, names):
        out = [n for n in names if os.path.isjunction(os.path.join(d, n))]
        links.extend(Path(d) / n for n in out)
        return out

    def copy2(s, d):
        shutil.copy2(s, d)
        sizes["done"] += os.path.getsize(d)
        pct = int(sizes["done"] * 100 / sizes["total"]) if sizes["total"] else None
        if pct != sizes.get("pct"):
            sizes["pct"] = pct
            _emit(id="place", text=f"{sizes['done'] >> 30} из {sizes['total'] >> 30} ГБ", pct=pct)
    if src.exists():
        shutil.copytree(src, dst, ignore=skip, symlinks=True, copy_function=copy2, dirs_exist_ok=True)


def start_place(dest, kit=None):
    """Перенести модели в dest. Ход — module.progress id «place»; в конце done + restart.
    kit — набор из мастера: после перезапуска скачается уже в новую папку."""
    err = _place_check(dest)
    if err:
        return err
    new = Path(dest).resolve()
    pairs = [(_cache, new / "cache"), (ASCII_HOME, new / "voice-models")]

    def work():
        try:
            links, sizes = [], {"done": 0, "total": sum(_tree_size(s) for s, _ in pairs)}
            free = _free_gb(new)
            if free is not None and sizes["total"] / 2 ** 30 + 1 > free:
                _emit(id="place", text=f"не хватает места: нужно ~{sizes['total'] / 2 ** 30:.1f} ГБ, "
                                       f"свободно {free} ГБ", pct=None, done=True, error=True)
                return
            # метку ставим до копии: если ПК выключат посреди переноса, в эту же папку разрешим повтор
            (new / PLACE_MARK).write_text("Shikigami models\n", encoding="utf-8")
            for src, dst in pairs:
                _copy(src, dst, links, sizes)
            old = _models.resolve()
            for link in links:
                target = Path(os.readlink(link).removeprefix("\\\\?\\"))
                if old in target.parents:
                    target = new / target.relative_to(old)
                at = new / link.relative_to(old)
                if not os.path.lexists(at):
                    subprocess.run(["cmd", "/c", "mklink", "/J", str(at), str(target)], capture_output=True,
                                   creationflags=0x08000000, check=True)
                # При повторе возможна чужая папка или оборванная ссылка. Старое хранилище
                # нельзя помечать к удалению до проверки каждой ссылки в новой копии.
                if not at.is_junction() or not at.is_dir() or at.resolve() != target.resolve():
                    raise OSError(f"не удалось восстановить ссылку на папку {at.name}")
            MODELS_OLD.write_text(json.dumps([str(s) for s, _ in pairs]), encoding="utf-8")
            if kit:
                KIT_AFTER.write_text(json.dumps(kit), encoding="utf-8")
            MODELS_PICK.write_text(str(new), encoding="utf-8")   # последним: до него новая папка не включится
            _emit(id="place", text="готово", pct=100, done=True, restart=True)
        except Exception as ex:
            print("перенос моделей не удался:", ex, flush=True)
            _emit(id="place", text=f"не вышло: {ex}"[:300], pct=None, done=True, error=True)
        finally:
            _busy.pop("place", None)

    global _loop
    import asyncio
    _loop = asyncio.get_running_loop()
    _busy["place"] = "move"
    threading.Thread(target=work, daemon=True).start()
    return ""


def drop_old():
    """После перезапуска в новой папке — удалить старые копии (только те, что записал start_place)."""
    try:
        old = json.loads(MODELS_OLD.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    keep = {_cache.resolve(), ASCII_HOME.resolve()}
    for s in old:
        p = Path(s)
        if p.name not in ("cache", "voice-models") or p.resolve() in keep or any(k in p.resolve().parents or p.resolve() in k.parents for k in keep):
            continue
        for d, dirs, _ in os.walk(p):                        # сначала ссылки: rmtree не должен уйти по ним
            for x in list(dirs):
                if os.path.isjunction(os.path.join(d, x)):
                    os.rmdir(os.path.join(d, x))
                    dirs.remove(x)
        shutil.rmtree(p, ignore_errors=True)
        try:
            p.parent.rmdir()                                 # C:/ProgramData/Shikigami — если опустела
        except OSError:
            pass
    MODELS_OLD.unlink(missing_ok=True)


def kit_after_restart():
    """Набор, выбранный в мастере до переноса папки, — скачать сейчас, уже в новую."""
    try:
        kit = json.loads(KIT_AFTER.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    KIT_AFTER.unlink(missing_ok=True)
    start_kit(kit.get("voice", "none"), kit.get("ears", "none"), kit.get("speak_typed", True))