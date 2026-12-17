// The same guide is used in the wizard and in Settings. Keys never go in DOM attributes.
const $ = (s, root=document) => root.querySelector(s);
const t = s => window.i18n?.t?.(s) ?? s;
const messages = {
  ok: "NVIDIA ответила. Ключ работает.",
  denied: "Ключ отклонён. Скопируйте его целиком или выпустите новый.",
  access: "NVIDIA ограничила доступ. Проверьте доступность сервиса в вашем регионе и права аккаунта.",
  limit: "Лимит запросов исчерпан. Повторите проверку позже.",
  network: "Нет ответа от NVIDIA. Проверьте интернет или повторите позже.",
  model: "Модель недоступна для проверки. Выберите другую в настройках ИИ.",
  format: "Нужен сам ключ, начинающийся с nvapi-. Уберите кавычки и пробелы.",
  unavailable: "Сервис сейчас недоступен. Повторите проверку позже."
};
export const keyValid = value => /^nvapi-[A-Za-z0-9._~-]{12,500}$/.test(value.trim());
export const keyHint = messages.format;
export function bindKeyGuide(root, stored) {
  const input = $('input[type=password]', root), result = $('[data-key-result]', root);
  const check = $('[data-check-key]', root);
  let seq = 0;
  const show = code => {
    result.textContent = t(messages[code] || messages.unavailable);
    result.dataset.kind = code === "ok" ? "ok" : "warning";
  };
  const reset = () => {
    seq++;
    result.textContent = "";
    check.disabled = false;
  };
  input.addEventListener("input", reset);
  input.addEventListener("blur", () => {
    if (input.value.trim() && !keyValid(input.value)) show("format");
  });
  check.onclick = async () => {
    const key = input.value.trim(), saved = !key && stored();
    if (!saved && !keyValid(key)) { show("format"); input.focus(); return; }
    const turn = ++seq;
    result.textContent = t("Проверяю подключение…");
    result.dataset.kind = "";
    check.disabled = true;
    try {
      const res = await fetch("/api/llm/check-nvidia", {method:"POST",
        headers:{"Content-Type":"application/json"}, body:JSON.stringify(saved ? {stored:true} : {key})});
      const data = await res.json();
      if (turn === seq) show(data.result);
    } catch { if (turn === seq) show("network"); }
    finally { if (turn === seq) check.disabled = false; }
  };
  return reset;
}

export async function uploadModels(files, out, activate=true) {
  const names = new Set(files.map(f => f.name.toLowerCase()));
  function status(s) { out.textContent = t(s); }
  if (!files.length || files.some(f => !/\.vrm$/i.test(f.name))) {
    status("Нужен файл .vrm. Распакуйте ZIP или экспортируйте персонажа из VRoid Studio.");
    return null;
  }
  if (names.size !== files.length) { status("У двух файлов одинаковое имя. Переименуйте один из них."); return null; }
  const old = await fetch("/api/models").then(r => r.json()).catch(() => null);
  if (!Array.isArray(old)) { status("Не удалось загрузить список моделей."); return null; }
  const matches = old.filter(m => names.has(m.name.toLowerCase()));
  if (matches.length && !confirm(t("Заменить файлы в гардеробе?") + "\n" + matches.map(m => m.name).join("\n"))) {
    status("Замена отменена.");
    return null;
  }
  let last;
  for (const [i,file] of files.entries()) {
    const fd = new FormData();
    fd.append("file", file);
    const xhr = new XMLHttpRequest();
    const prefix = files.length > 1 ? (i + 1) + "/" + files.length + " · " : "";
    out.textContent = prefix + t("Добавляю модель…");
    last = await new Promise(resolve => {
      xhr.open("POST", "/api/models" + (activate ? "" : "?activate=0"));
      xhr.responseType = "json";
      xhr.timeout = 120000;
      xhr.upload.onprogress = e => {
        if (e.lengthComputable) out.textContent = prefix + file.name + " · " + Math.floor(e.loaded * 100 / e.total) + "%";
      };
      xhr.upload.onload = () => { out.textContent = prefix + t("Проверяю файл VRM…"); };
      xhr.onerror = xhr.onabort = xhr.ontimeout = () => resolve(null);
      xhr.onload = () => resolve(xhr.response);
      xhr.send(fd);
    });
    if (!last?.ok) {
      out.textContent = prefix + file.name + " · " + t(last?.error || "Не удалось добавить модель. Проверьте файл и подключение к приложению.");
      return null;
    }
  }
  out.textContent = t(activate ? "Модель надета" : "Модель выбрана") + " · " + last.name;
  return last.name;
}
