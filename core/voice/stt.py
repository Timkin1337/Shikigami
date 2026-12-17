"""Распознавание речи: faster-whisper. tiny — искать имя в начале фразы, small — точная команда.

Опционально GigaAM v3 (sherpa-onnx, модуль «voice-gigaam»): русская фраза целиком — заметно точнее
Whisper small (пунктуация, числа, время). Имя по-прежнему слушает tiny: у него есть вероятности слов,
а у RNNT-трансдьюсера их нет. Модель только русская — на другом языке интерфейса работает Whisper.
"""
import re
import threading

import numpy as np

from ..config import ASCII_HOME, config

GIGAAM_DIR = ASCII_HOME / "gigaam"
GIGAAM_FILES = ("encoder.int8.onnx", "decoder.onnx", "joiner.onnx", "tokens.txt")
GIGAAM_SR = 16000
GIGAAM_SEGMENT = 25          # секунд на кусок: длиннее качество падает, к 200 с совсем плохо
GIGAAM_MAX = 200

_models = {}
_lock = threading.Lock()

# Whisper «озвучивает» тишину и шум фразами из обучающих субтитров, а с подсказкой — повторяет саму подсказку
# (в логе было «🎙 Ассистентка зовут {name}.» как команда). Такие куски выкидываем.
_JUNK = re.compile(r"субтитр|продолжение следует|спасибо за (просмотр|внимание)|подписывайтесь|ставьте лайк"
                   r"|dimatorzok|ассистентк\w* зовут|thanks? for watching|subscribe to|assistant's name is", re.I)


def _bare(s):
    return re.sub(r"[^\wё]", "", s.lower())


def hint():
    """Подсказка Whisper: имя ассистентки + словарь хозяина (город, ники, игры) — так реже «в низке» вместо «в Минске»."""
    from ..config import config as c
    from ..i18n import lang
    en = lang() != "ru"
    parts = [f"The assistant's name is {c['assistant_name']}." if en else f"Ассистентку зовут {c['assistant_name']}."]
    if c.get("city"):
        parts.append(f"City: {c['city']}." if en else f"Город — {c['city']}.")
    if c.get("voice.stt_hint"):
        parts.append(str(c.get("voice.stt_hint")))
    return " ".join(parts)


def gigaam_ready():
    return all((GIGAAM_DIR / f).exists() for f in GIGAAM_FILES)


def _gigaam():
    with _lock:
        if "gigaam" not in _models:
            import sherpa_onnx
            print("загружаю GigaAM v3 (sherpa-onnx)…", flush=True)
            _models["gigaam"] = sherpa_onnx.OfflineRecognizer.from_transducer(
                encoder=str(GIGAAM_DIR / "encoder.int8.onnx"), decoder=str(GIGAAM_DIR / "decoder.onnx"),
                joiner=str(GIGAAM_DIR / "joiner.onnx"), tokens=str(GIGAAM_DIR / "tokens.txt"),
                num_threads=2, sample_rate=GIGAAM_SR, feature_dim=64,        # feature_dim=64 обязателен для GigaAM
                decoding_method="greedy_search", model_type="nemo_transducer")
        return _models["gigaam"]


def _gigaam_text(audio):
    """Фраза целиком. Длинную режем на куски по 25 с: RNNT не Whisper, дальше качество падает."""
    rec = _gigaam()
    audio = np.asarray(audio, dtype=np.float32).reshape(-1)
    if len(audio) > GIGAAM_SR * GIGAAM_MAX:
        print(f"GigaAM: длиннее {GIGAAM_MAX} с — слушаю только начало", flush=True)
        audio = audio[: GIGAAM_SR * GIGAAM_MAX]
    texts = []
    step = GIGAAM_SR * GIGAAM_SEGMENT
    for start in range(0, len(audio), step):
        chunk = audio[start: start + step]
        if len(chunk) < GIGAAM_SR * 0.2:
            continue
        stream = rec.create_stream()
        stream.accept_waveform(GIGAAM_SR, chunk)
        rec.decode_stream(stream)
        t = stream.result.text.strip()
        if t and not _JUNK.search(t):
            texts.append(t)
    return " ".join(texts).strip()


def model(size):
    if size == "gigaam":
        return _gigaam()
    with _lock:
        if size not in _models:
            from faster_whisper import WhisperModel
            dev = config.get("voice.stt_device", "auto")
            device = "cuda" if dev == "cuda" else "cpu"
            ctype = "int8_float16" if device == "cuda" else "int8"
            print(f"загружаю Whisper {size} ({device})…", flush=True)
            try:        # уже скачана — ни одного запроса в сеть (иначе каждый запуск проверял обновления на huggingface.co)
                _models[size] = WhisperModel(size, device=device, compute_type=ctype, cpu_threads=4, local_files_only=True)
            except Exception:
                print(f"модель Whisper {size} не найдена на диске — скачиваю один раз (~{ {'tiny': 75, 'base': 145, 'small': 480, 'medium': 1500}.get(size, 500)} МБ)…", flush=True)
                _models[size] = WhisperModel(size, device=device, compute_type=ctype, cpu_threads=4)
        return _models[size]


def transcribe(audio: np.ndarray, size=None, prompt=None, fast=False, with_conf=False, words=False):
    """Текст фразы. with_conf=True — ещё и уверенность: средний avg_logprob оставшихся кусков (0 — уверен, -1 — гадает).
    words=True — ещё и список (слово, вероятность): по нему видно, правда ли прозвучало имя."""
    size = size or config.get("voice.stt_model", "small")
    from ..i18n import lang
    if size == "gigaam":
        if lang() != "ru":                    # GigaAM только русская — другой язык отдаём Whisper
            size = "small"
        else:
            out = [_gigaam_text(audio)]
            if with_conf:
                out.append(0.0)               # у RNNT нет avg_logprob Whisper; уверенность имени считает tiny
            if words:
                out.append([])
            return tuple(out) if len(out) > 1 else out[0]
    m = model(size)
    segs, _ = m.transcribe(audio, language=lang(), beam_size=1 if fast else 4, vad_filter=False,
                           initial_prompt=prompt, condition_on_previous_text=False,
                           without_timestamps=not words, word_timestamps=words, temperature=0.0)
    texts, probs, ws = [], [], []
    for s in segs:
        t = s.text.strip()
        # эхо подсказки; короткие куски не трогаем — одно «{name}?» тоже входит в подсказку, а это зов
        if not t or _JUNK.search(t) or (prompt and len(_bare(t)) >= 10 and _bare(t) in _bare(prompt)):
            continue
        if s.no_speech_prob > 0.6 and s.avg_logprob < -0.7:  # тишина/шум, которую модель «услышала»
            continue
        texts.append(t)
        probs.append(s.avg_logprob)
        ws += [(w.word.strip(), w.probability) for w in (s.words or [])]
    text = " ".join(texts).strip()
    out = [text]
    if with_conf:
        out.append(sum(probs) / len(probs) if probs else -9.0)
    if words:
        out.append(ws)
    return tuple(out) if len(out) > 1 else text
