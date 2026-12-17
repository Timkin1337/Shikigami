"""Short, explicit connection test. The catalog itself also accepts anonymous requests."""
import asyncio
import re

import aiohttp


def valid_key(key):
    return isinstance(key, str) and re.fullmatch(r"nvapi-[A-Za-z0-9._~-]{12,500}", key) is not None


async def check_nvidia(key, model):
    if not valid_key(key):
        return "format"
    if not model or not isinstance(model, str):
        return "model"
    body = {"model": model, "messages": [{"role": "user", "content": "Reply OK."}], "max_tokens": 8}
    # Never use a custom provider URL, redirect, chat history, or a fallback service for this test.
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=18)) as s:
            async with s.post("https://integrate.api.nvidia.com/v1/chat/completions",
                              headers={"Authorization": "Bearer " + key}, json=body,
                              allow_redirects=False) as r:
                if r.status == 200:
                    data = await r.json(content_type=None)
                    return "ok" if isinstance(data, dict) and data.get("choices") else "unavailable"
                return {401: "denied", 403: "access", 404: "model", 400: "model",
                        422: "model", 429: "limit"}.get(r.status, "unavailable")
    except (aiohttp.ClientError, asyncio.TimeoutError, ValueError):
        return "network"
