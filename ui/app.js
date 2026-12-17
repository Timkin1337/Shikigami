// Главное окно {name}: связь с ядром по WebSocket, чат, виджеты, дела, плагины, настройки.
import { initCommands, onCommandEvent } from "/ui/commands.js";
import { settingsNavigation, confirmLeave } from "/ui/settings-nav.js";
import { applyWinter } from "./winter.js";
import { bindKeyGuide, keyValid, keyHint, uploadModels } from "/ui/onboarding.js";
import { initWidgets } from "/ui/widgets.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const api = async (path, opts = {}, checked = false) => {
  const r = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts,
    body: opts.body && typeof opts.body !== "string" ? JSON.stringify(opts.body) : opts.body });
  const data = await r.json();
  if (checked && (!r.ok || !data?.ok)) throw new Error("HTTP " + r.status);
  return data;
};
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const translate = text => window.i18n?.t?.(text) ?? text;
const fmtTime = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

const TOOL_NAMES = {
  avatar_home: "Домой", focus_start: "Фокус-таймер", focus_stop: "Стоп фокуса",   open_app: "Запуск программы", open_url: "Открываю сайт", youtube: "YouTube", list_windows: "Окна",
  window_action: "Окно", kill_process: "Завершить процесс", search_files: "Поиск файлов", list_dir: "Папка",
  read_file: "Чтение файла", open_path: "Открыть", write_file: "Запись файла", move_path: "Перенос",
  make_dir: "Новая папка", recycle: "В корзину", web_search: "Поиск в интернете", fetch_page: "Чтение страницы",
  press_keys: "Клавиши", type_text: "Ввод текста", volume: "Громкость", media: "Плеер", run_powershell: "PowerShell",
  clipboard: "Буфер обмена", lock_pc: "Блокировка", power: "Питание", system_info: "Состояние ПК",
  add_reminder: "Напоминание", list_reminders: "Напоминания", cancel_reminder: "Отмена напоминания",
  add_note: "Заметка", find_notes: "Заметки", delete_note: "Удаление заметки", add_task: "Задача",
  list_tasks: "Задачи", complete_task: "Задача выполнена", add_event: "Событие", list_events: "Календарь",
  weather: "Погода", currency: "Курсы валют", remember: "Запоминаю", forget: "Забываю", recall: "Вспоминаю",
  create_command: "Новая команда", list_commands: "Команды", run_command: "Запуск команды",
  screenshot: "Снимок экрана", send_to_phone: "На телефон", play_game: "Мини-игра", avatar_screen: "На другой экран", list_avatars: "Наряды", switch_avatar: "Переодеваюсь", breathe_with_me: "Дышим",
  avatar_gesture: "Жест", chess_game: "Шахматы", search_in_browser: "Поиск в браузере", read_screen: "Текст с экрана",
  avatar_activity: "Занятие", avatar_hide: "Прячусь", avatar_photo: "Фото", avatar_recolor: "Перекраска",
  chatter_mode: "Болтливость", set_theme: "Тема", watch_video_together: "Смотрим видео", read_selection_aloud: "Читаю вслух",
  monitor_off: "Гашу экран", look_at_screen: "Смотрю на экран", modules_list: "Модули", module_install: "Установка модуля",
  ai_model_status: "Модель ИИ", ai_model_pick: "Подбор модели", friendship_status: "Дружба", fun: "Развлечения", alarm: "Будильник",
  minecraft_chat: "Майнкрафт: чат", minecraft_recent: "Майнкрафт: события", minecraft_view: "Майнкрафт: что видно",
  mc_join: "Майнкрафт: захожу", mc_leave: "Майнкрафт: выхожу", mc_status: "Майнкрафт: как я", mc_inventory: "Майнкрафт: инвентарь",
  mc_follow: "Майнкрафт: иду следом", mc_come: "Майнкрафт: подхожу", mc_stop: "Майнкрафт: стоп", mc_collect: "Майнкрафт: добываю",
  mc_craft: "Майнкрафт: крафт", mc_give: "Майнкрафт: отдаю", mc_attack: "Майнкрафт: атака", mc_guard: "Майнкрафт: охрана",
  mc_goto: "Майнкрафт: иду", mc_sleep: "Майнкрафт: сплю", mc_say: "Майнкрафт: пишу в чат",
};

const CLIP_EMPTY = "Пусто. Скопируйте что-нибудь — появится здесь. Пароли из менеджеров паролей не сохраняются.";
// ---------- связь с ядром ----------
let ws, wsReady = false;
const handlers = [];
function send(msg) { if (wsReady) ws.send(JSON.stringify(msg)); }
function connect() {
  ws = new WebSocket(`ws://${location.host}/ws?role=main`);
  ws.onopen = () => { wsReady = true; setStatus("ok", "на связи"); send({ type: "ui.chat", chat_id: state.chat }); };
  ws.onclose = () => { wsReady = false; setStatus("off", "нет связи с ядром"); setTimeout(connect, 1500); };
  ws.onmessage = (e) => { const m = JSON.parse(e.data); handlers.forEach((h) => h(m)); };
}
function setStatus(kind, text) {
  const s = $("#status");
  s.className = `status-pill ${kind}`;
  $(".status-text", s).textContent = text;
}
window.shikigami?.onHotkeyFocus?.(() => goto("chat"));

// ---------- навигация ----------
const state = { chat: null, streaming: null, page: "home", listSub: "reminders", busy: false, plugin: null };
async function goto(page, sub) {
  if (state.page === "settings") {
    state.focusSearch = false;
    if (state.saving || $("#settings-leave").open) return false;
    if (page === "settings" && settingsCfg) {
      if (sub) showSet(sub);
      return true;
    }
    if (state.setDirty) {
      const action = await confirmLeave($("#settings-leave"));
      if (action === "cancel" || (action === "save" && !await saveSettings())) return false;
      if (action === "discard") {
        $$("#settings input[type=password]").forEach(el => { el.value = ""; });
        markDirty(false);
      }
    }
    settingsSession++;
    settingsSearch.reset();
  }
  state.page = page;
  $$(".tab").forEach(t => {
    const current = t.dataset.page === page;
    t.classList.toggle("active", current);
    if (current) {
      t.setAttribute("aria-current","page");
      t.scrollIntoView({block:"nearest", inline:"nearest"});
    }
    else t.removeAttribute("aria-current");
  });
  $$(".page").forEach((p) => p.classList.toggle("active", p.id === `page-${page}`));
  if (page === "chat") { loadChats(); if (!$("#messages").childElementCount) showStarters(); $("#input").focus(); }
  if (page === "lists") showList(sub || state.listSub);
  if (page === "plugins") loadPlugins();
  if (page === "help") filterHelp();
  if (page === "settings") { loadSettings(); if (sub) showSet(sub); }
  if (page === "wardrobe") { wardrobePane("models"); loadWardrobe(); }
  if (page === "home") refreshPortrait();
  if (page === "commands") initCommands();
  if (page === "modules") loadModules();
  return true;
}
$$(".tab").forEach((t) => (t.onclick = () => goto(t.dataset.page)));
document.addEventListener("click", (e) => {
  const g = e.target.closest("[data-goto]");
  if (g) goto(g.dataset.goto, g.dataset.sub);
});

const credits = $("#page-authors");
credits.addEventListener("click", e => {
  if (e.target.closest("[data-credits-top]")) {
    credits.scrollTop = 0;
    $(".credits-index [aria-current]").focus({preventScroll:true});
    return;
  }
  const link = e.target.closest("[data-letter]");
  if (!link) return;
  const id = link.dataset.letter;
  for (const b of $$(".credits-index [data-letter]")) {
    if (b.dataset.letter === id) b.setAttribute("aria-current","true");
    else b.removeAttribute("aria-current");
  }
  for (const article of $$("article", credits)) article.hidden = article.id !== "letter-" + id;
  const title = $("#letter-title-" + id);
  title.focus({preventScroll:true});
  if (link.closest("footer") || credits.scrollTop > 30 || title.getBoundingClientRect().bottom > innerHeight - 80)
    $("#letter-" + id).scrollIntoView({block:"start"});
});

// ---------- чат ----------
function renderText(text) {
  let h = esc(text);
  h = h.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
  // ремарки в звёздочках и скрытую метку эмоции [shy] в чате не показываем
  h = h.replace(/\*[^*\n]{1,160}\*/g, "").replace(/\s*\[(happy|shy|angry|sad|surprised|relaxed|neutral)\]\s*$/i, "");
  h = h.replace(/`([^`\n]+)`/g, "<code>$1</code>");
  h = h.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank">$1</a>');
  return h;
}
function scrollDown() { const m = $("#messages"); m.scrollTop = m.scrollHeight; }
function clearHint() { $(".empty-hint", $("#messages"))?.remove(); }

function addMsg(role, text, meta) {
  clearHint();
  const el = document.createElement("div");
  el.className = `msg ${role}`;
  el.innerHTML = `<div class="bubble">${role === "user" ? esc(text) : renderText(text)}</div>${meta ? `<div class="meta">${esc(meta)}</div>` : ""}`;
  $("#messages").appendChild(el);
  scrollDown();
  return el;
}
function addNotice(text) {
  clearHint();
  const el = document.createElement("div");
  el.className = "notice";
  el.textContent = text;
  $("#messages").appendChild(el);
  scrollDown();
}
function toolCard(id, name, args, status = "run", result) {
  clearHint();
  let el = $(`.tool-card[data-id="${CSS.escape(id)}"]`);
  if (!el) {
    el = document.createElement("div");
    el.className = "tool-card";
    el.dataset.id = id;
    $("#messages").appendChild(el);
  }
  el.className = `tool-card ${status}`;
  const argText = args ? Object.entries(args).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join(", ") : "";
  if (args !== undefined) el.dataset.args = argText;
  // карточка лежит в #messages, куда автоперевод не заходит (там текст людей и модели) — подписи переводим сами
  const tr = (t) => window.i18n?.t?.(t) ?? t;
  const label = { run: "…", ok: "✓", error: "✕", denied: tr("запрещено") }[status] || status;
  el.innerHTML = `<b>${esc(tr(TOOL_NAMES[name] || name))}</b> <span class="args">${esc(el.dataset.args || "")}</span> <span class="st">${label}</span>` +
    (result !== undefined ? `<details><summary>${esc(tr("результат"))}</summary><pre>${esc(JSON.stringify(result, null, 1))}</pre></details>` : "");
  scrollDown();
}
function typing(on) {
  $(".typing", $("#messages"))?.remove();
  if (on) {
    const t = document.createElement("div");
    t.className = "msg assistant typing";
    t.innerHTML = '<div class="bubble"><span></span><span></span><span></span></div>';
    $("#messages").appendChild(t);
    scrollDown();
  }
}
function setBusy(b) {
  state.busy = b;
  $("#send").classList.toggle("hidden", b);
  $("#stop").classList.toggle("hidden", !b);
}

let chatListSeq = 0, chatHistorySeq = 0, chatList = [];
async function loadChats() {
  const request = ++chatListSeq;
  const chats = await api("/api/chats").catch(() => null);
  if (request !== chatListSeq) return;
  if (!Array.isArray(chats)) { toast("Чат","Не удалось загрузить разговоры."); return; }
  chatList = chats;
  renderChats();
}
function renderChats() {
  const q = $("#chat-find").value.trim().toLowerCase();
  $("#chats").innerHTML = chatList.filter(c => !q || String(c.title).toLowerCase().includes(q))
    .map(c => `<li data-id="${c.id}" class="${c.id === state.chat ? "active" : ""}">
      <button class="title agenda">${esc(c.title)}</button><button class="del" title="${translate("Удалить")}">×</button></li>`).join("")
    || (q ? `<li class="muted">${esc(translate("Ничего не найдено"))}</li>` : "");
}
$("#chat-find").oninput = renderChats;
const chatDrafts = new Map();
function switchDraft(id) {
  ++chatHistorySeq;
  if (state.chat === id) return;
  const input = $("#input");
  if (input.value || attached.length) chatDrafts.set(state.chat, {text: input.value, files:attached});
  else chatDrafts.delete(state.chat);
  const draft = chatDrafts.get(id);
  chatDrafts.delete(id);
  input.value = draft?.text || "";
  attached = draft?.files || [];
  autoGrow();
  drawAttached();
  state.chat = id;
}
$("#chats").onclick = async (e) => {
  const li = e.target.closest("li");
  if (!li?.dataset.id) return;
  const id = +li.dataset.id;
  if (e.target.classList.contains("del")) {
    if (!confirm(translate("Удалить чат со всей перепиской?") + "\n" + li.querySelector(".title").textContent)) return;
    const r = await api(`/api/chats/${id}`, { method:"DELETE" }).catch(() => null);
    if (!r || r.error || r.ok === false) return toast("Чат", "Не удалось удалить чат.", "error");
    if (state.chat === id) newChat();
    chatDrafts.delete(id);
    return loadChats();
  }
  openChat(id);
};
async function openChat(id) {
  switchDraft(id);
  const request = chatHistorySeq;
  $("#messages").replaceChildren();
  send({ type: "ui.chat", chat_id: id });
  const msgs = await api(`/api/chats/${id}`).catch(() => null);
  if (state.chat !== id || request !== chatHistorySeq) return;
  if (!Array.isArray(msgs)) { newChat(); toast("Чат","Не удалось загрузить разговоры."); return; }
  $("#messages").innerHTML = "";
  let n = 0;
  for (const m of msgs) {
    if (m.role === "user") addMsg("user", m.content);
    else if (m.role === "assistant" && m.content) addMsg("assistant", m.content);
    else if (m.role === "call") { let a = {}; try { a = JSON.parse(m.args || "{}"); } catch {} toolCard(`h${n++}`, m.name, a, "ok"); }
  }
  if (!msgs.length) showStarters();
  loadChats();
}
function newChat() {
  switchDraft(null);
  send({ type: "ui.chat", chat_id: null });
  showStarters();
  $("#input").focus();
  loadChats();
}
$("#new-chat").onclick = newChat;
function showStarters() {
  const copy = $("#chat-welcome").content.cloneNode(true);
  for (const el of copy.querySelectorAll("h2,p,button")) el.textContent = window.i18n?.t?.(el.textContent) ?? el.textContent;
  $("#messages").replaceChildren(copy);
}
$("#messages").addEventListener("click", e => {
  const idea = e.target.closest("[data-starter]");
  if (!idea) return;
  const input = $("#input");
  if (!input.value.trim()) input.value = idea.textContent.trim();
  input.focus(); autoGrow();
});

// ---- картинки к реплике: 📎, Ctrl+V, перетаскивание в чат; ядро сохраняет их у себя, в облако — только при отправке ----
let attached = [];                                   // [{id, url}]
function drawAttached() {
  $("#attach-row").classList.toggle("hidden", !attached.length);
  $("#attach-row").innerHTML = attached.map((a, i) => `<div class="att"><img src="${a.url}" alt=""><button type="button" class="x" data-i="${i}" title="Убрать">×</button></div>`).join("");
}
async function attachFiles(files) {
  const destination = attached;
  for (const f of [...files].filter((f) => f.type.startsWith("image/")).slice(0, 4 - attached.length)) {
    const data = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); });
    const res = await api("/api/chat/image", { method: "POST", body: { data } }).catch(() => ({ error: "не загрузилась" }));
    if (destination !== attached) return;
    if (res.id) destination.push(res); else toast("Картинка", res.error || "не загрузилась");
  }
  drawAttached();
}
$("#attach-file").onchange = (e) => { attachFiles(e.target.files); e.target.value = ""; };
$("#attach-row").onclick = (e) => { const b = e.target.closest(".x"); if (b) { attached.splice(+b.dataset.i, 1); drawAttached(); } };
$("#input").addEventListener("paste", (e) => {
  const imgs = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith("image/"));
  if (imgs.length) { e.preventDefault(); attachFiles(imgs); }
});

$("#composer").onsubmit = (e) => {
  e.preventDefault();
  const text = $("#input").value.trim();
  if (!text && !attached.length) return;
  if (!wsReady || ws.readyState !== WebSocket.OPEN) {
    toast("Чат", "Нет связи с ядром. Сообщение осталось в поле ввода.");
    return;
  }
  $("#input").value = "";
  autoGrow();
  const images = attached.splice(0).map((a) => a.id), urls = images.map((id) => `/uploads/${id}`);
  drawAttached();
  ++chatHistorySeq;
  state.pendingUser = text;
  const el = addMsg("user", text || "🖼");
  if (urls.length) $(".bubble", el).insertAdjacentHTML("afterbegin", `<div class="att-imgs">${urls.map((u) => `<img class="att-img" src="${u}" alt="">`).join("")}</div>`);
  send({ type: "chat", text, chat_id: state.chat, source: "ui", ...(images.length ? { images } : {}) });
};
$("#input").addEventListener("keydown", (e) => {
  if (!e.isComposing && e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#composer").requestSubmit(); }
});
function autoGrow() { const t = $("#input"); t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 160) + "px"; }
$("#input").addEventListener("input", autoGrow);
$("#stop").onclick = () => send({ type: "stop", chat_id: state.chat });

// Кнопка микрофона: удерживать — говорить
for (const id of ["#mic", "#hero-mic"]) {
  const b = $(id);
  const down = (e) => { e.preventDefault(); b.classList.add("recording"); send({ type: "voice.ptt", down: true }); };
  const up = () => { if (!b.classList.contains("recording")) return; b.classList.remove("recording"); send({ type: "voice.ptt", down: false }); };
  b.addEventListener("mousedown", down);
  b.addEventListener("mouseup", up);
  b.addEventListener("mouseleave", up);
}

handlers.push(async (m) => {
  const mine = (cid) => cid != null && cid === state.chat;
  switch (m.type) {
    case "hello": $$("[data-bind=name]").forEach((e) => (e.textContent = m.name)); window.applyName?.(m.name); break;
    case "chat.created":
      if (state.chat == null) { state.chat = m.chat_id; loadChats(); }
      break;
    case "chat.user":
      if (mine(m.chat_id) && m.source !== "ui") addMsg("user", m.text, (m.source === "voice" ? "голосом" : m.source) + (m.queued ? " · ждёт очереди" : ""));
      if (mine(m.chat_id)) { setBusy(true); typing(true); }
      setStatus("busy", "думает…");
      break;
    case "chat.tool":
      if (mine(m.chat_id)) { typing(false); toolCard(m.id, m.name, m.args, m.status, m.result); typing(m.status !== "run"); }
      break;
    case "chat.switch":
      if (mine(m.chat_id) && state.streaming) { state.streaming.remove(); state.streaming = null; }
      setStatus("busy", `переключилась на ${m.provider}`);
      break;
    case "chat.delta":
      if (!mine(m.chat_id)) break;
      typing(false);
      if (!state.streaming) { state.streaming = addMsg("assistant", ""); state.streamText = ""; }
      state.streamText += m.text;
      $(".bubble", state.streaming).innerHTML = renderText(state.streamText);
      scrollDown();
      break;
    case "chat.meta":
      state.lastMeta = `${m.provider} · ${m.seconds} ${window.i18n?.t?.("с") ?? "с"}`;
      break;
    case "friend.state": showFriend(m); break;
    case "friend.levelup": toast("Дружба", `Новый уровень: ${m.name}`); break;
    case "chat.done":
      setStatus("ok", "на связи");
      if (!mine(m.chat_id)) { if (m.source !== "ui") toast("{name}", m.text.replace(/\*[^*]+\*/g, "").trim().slice(0, 160)); break; }
      typing(false);
      setBusy(false);
      if (state.streaming) {
        $(".bubble", state.streaming).innerHTML = renderText(m.text || state.streamText);
        if (state.lastMeta) state.streaming.insertAdjacentHTML("beforeend", `<div class="meta">${esc(state.lastMeta)}</div>`);
      } else if (m.text) addMsg("assistant", m.text, m.error && m.detail ? `техническая причина: ${m.detail}` : state.lastMeta);
      state.streaming = null;
      loadChats();
      break;
    case "chat.notice":
      if (m.user_text && state.pendingUser !== m.user_text && state.page === "chat") addMsg("user", m.user_text);
      state.pendingUser = null;
      if (state.page === "chat") addNotice(m.text);
      else toast("Команда", m.text);
      break;
    case "confirm.request": showConfirm(m); break;
    case "confirm.expired": if (state.confirmId === m.id) hideConfirm(); break;
    case "notify": toast(m.title, m.text, m.kind); break;
    case "module.progress": moduleProgress(m); break;
    case "voice.design":
      $("#es-progress").textContent = m.text || "";
      if (m.done) { $("#es-make").disabled = false; loadVoices().then(() => { if (m.id) { $("#es-voice").value = m.id; esDesc(); } }); }
      break;
    case "llm.search": setStatus("busy", m.text); break;
    case "lines.progress":                                   // банк фраз под характер пишется в фоне
      $("#lines-out").textContent = m.text || "";
      if (m.finished) { $("#lines-regen").disabled = false; toast(m.error ? "Реплики" : "Реплики готовы", m.text); }
      break;           // ищет рабочую модель — не «зависла»
    case "llm.picked":
      if (settingsCfg?.llm?.providers?.nvidia && $("#nvidia-mode").value === "auto") {
        settingsCfg.llm.providers.nvidia.model = m.model;
        modelInput("nvidia").value = m.model;
        fillModelPick("nvidia", nvidiaRows); renderNvidia();
      }
      break;
    case "avatar.outfit": if (state.page === "wardrobe") loadOutfit(); break;
    case "avatar.tint.parts": {                                // показываем только те части, что нашлись у модели
      if (!m.parts) break;                                    // это эхо нашего же вопроса
      const parts = m.parts || [];
      $$("#tint-row [data-part]").forEach((l) => l.classList.toggle("hidden", !parts.includes(l.dataset.part)));
      $("#tint-note").textContent = parts.length ? "" : "У этой модели не нашлось частей для перекраски (материалы названы не по-VRoid).";
      break;
    }
    case "data.changed": refreshLists(m.what); break;
    case "clip.changed": if (state.page === "lists" && state.listSub === "clip") renderClip(); break;
    case "config.changed":
      if (state.page === "wardrobe") loadWardrobe(true);
      if (state.page === "home") refreshPortrait();
      api("/api/config").then((c) => {                        // сменили имя в настройках — сразу везде, без перезагрузки
        applyTheme(c.ui?.theme);
        applyWinter(c.ui?.winter);
        markScarf(scarfMode(c.fun));
        $$("[data-bind=name]").forEach((e) => (e.textContent = c.assistant_name || "Shikigami"));
        window.applyName?.(c.assistant_name);
      });
      break;
    case "voice.state": setVoiceState(m); break;
    case "voice.heard": if (state.page === "chat" && state.chat == null) addMsg("user", m.text, "голосом"); break;
    case "speech": playSpeech(m); break;
    case "ui.open_plugin":
      if (!await goto("plugins")) break;
      if (state.plugin && state.plugin !== m.name) leavePlugin();   // прежняя панель скрыта — её игра не живёт в фоне
      state.plugin = m.name;
      $("#plugin-frame").src = `/plugins/${m.name}/panel.html${m.tab ? "?tab=" + encodeURIComponent(m.tab) : ""}`;
      $("#plugin-frame-title").textContent = m.title || m.name;
      $("#plugin-frame-wrap").classList.remove("hidden");
      window.shikigami?.attention?.();
      break;
    case "error": toast("Ошибка", m.text); break;
  }
  if (m.type.startsWith("command")) onCommandEvent(m);
});

function setVoiceState(m) {
  const map = { listening: ["busy", "слушаю…"], recognizing: ["busy", "распознаю…"], speaking: ["ok", "говорит"], idle: ["ok", "на связи"],
    wake: ["busy", "слушаю команду…"], error: ["off", m.text || "ошибка голоса"], mic: ["ok", `микрофон: ${m.name || "?"}`] };
  const [k, t] = map[m.state] || ["ok", "на связи"];
  setStatus(k, t);
  $$("#mic, #hero-mic").forEach((b) => b.classList.toggle("recording", m.state === "listening" || m.state === "wake"));
}

// ---------- речь (если аватар скрыт, говорит главное окно) ----------
function playSpeech(m) {
  if (m.player !== "main" || !m.url) return;
  const a = new Audio(m.url);
  const done = () => send({ type: "speech.ended", id: m.id });
  a.onended = done; a.onerror = done;
  a.play().catch(done);
}

// ---------- подтверждение ----------
function showConfirm(m) {
  state.confirmId = m.id;
  $("#confirm-text").textContent = m.text;
  $("#confirm").classList.remove("hidden");
  window.shikigami?.attention?.();
}
function hideConfirm() { $("#confirm").classList.add("hidden"); state.confirmId = null; }
$("#confirm-yes").onclick = () => { send({ type: "confirm", id: state.confirmId, ok: true }); hideConfirm(); };
$("#confirm-no").onclick = () => { send({ type: "confirm", id: state.confirmId, ok: false }); hideConfirm(); };

// ---------- уведомления ----------
function toast(title, text, kind = "", onClick = null) {
  // Системное уведомление уходит в ОС до MutationObserver: имя и язык подставляем здесь, один раз для обоих путей.
  title = window.i18n?.t?.(title) ?? title;
  text = window.i18n?.t?.(text) ?? text;
  const t = document.createElement("div");
  t.className = `toast glass ${kind}`;
  t.innerHTML = `<b class="title">${esc(title)}</b><div class="text">${esc(text)}</div>`;
  $("#toasts").appendChild(t);
  setTimeout(() => t.remove(), kind === "reminder" ? 20000 : 6000);
  t.onclick = () => { t.remove(); onClick?.(); };
  if (document.hidden || kind === "reminder") window.shikigami?.notify?.(title, text);
}

// ---------- главная: виджеты ----------
function tickClock() {
  const d = new Date();
  const loc = document.documentElement.lang || "ru";      // язык выставляет i18n.js
  $(".clock-time").textContent = d.toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit" });
  $(".clock-date").textContent = d.toLocaleDateString(loc, { weekday: "long", day: "numeric", month: "long" });
}
setInterval(tickClock, 1000); tickClock();

const WEATHER_ICON = (c) => c === 0 ? "☀" : c <= 2 ? "🌤" : c === 3 ? "☁" : c <= 48 ? "🌫" : c <= 67 || (c >= 80 && c <= 82) ? "🌧" : c <= 86 ? "❄" : "⛈";
async function loadWeather() {
  const w = await api("/api/weather").catch(() => ({ error: "нет сети" }));
  const box = $("#w-weather");
  if (!w?.now || w.error) {
    const reason = String(w?.error || "погода недоступна");
    $(".w-big", box).textContent = "—";
    $(".w-sub", box).textContent = reason.includes("город") ? "укажите город в настройках" : reason;
    return;
  }
  $(".w-icon", box).textContent = WEATHER_ICON(w.now.code);
  $(".w-big", box).textContent = `${w.now.temp > 0 ? "+" : ""}${w.now.temp}°`;
  $(".w-sub", box).textContent = [w.city, w.now.sky].filter(Boolean).join(", ");
}
async function loadCurrency() {
  const c = await api("/api/currency").catch(() => ({}));
  if (!c.rates) return;
  // символ своей валюты берём у браузера (Br, ₴, ₽, ₸, $…); дешёвые валюты — за 100 единиц, как в обменниках
  const sym = (() => { try { return (0).toLocaleString("ru", { style: "currency", currency: c.base }).replace(/[\d\s,.]/g, "") || c.base; } catch { return c.base; } })();
  $(".w-icon", $("#w-currency")).textContent = sym.length > 3 ? c.base : sym;
  $(".w-rows", $("#w-currency")).innerHTML = Object.entries(c.rates).map(([k, v]) => {
    const per = v.rate < 0.1 ? 100 : 1;
    return `<div>${per > 1 ? per + " " : ""}${esc(k)} <b>${(v.rate * per).toFixed(v.rate * per < 10 ? 3 : 2)}</b> <span class="${v.change_pct >= 0 ? "up" : "down"}">${v.change_pct >= 0 ? "▲" : "▼"}${Math.abs(v.change_pct)}%</span></div>`;
  }).join("");
}
function showFriend(f) {
  const box = $("#w-friend");
  if (!box || !f) return;
  box.classList.toggle("hidden", f.enabled === false);
  const t = (s) => window.i18n?.t(s) ?? s;                    // названия уровней приходят из ядра по-русски
  $(".f-name", box).textContent = t(f.name);
  const pct = f.next ? Math.round(((f.points - f.floor) / (f.next - f.floor)) * 100) : 100;
  $(".f-bar i", box).style.width = pct + "%";
  $(".f-sub", box).textContent = f.next ? `дружба · ${f.points} из ${f.next} до «${t(f.next_name)}»` : `дружба · ${f.points} — выше некуда`;
}
$("#w-friend").onkeydown = e => {
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.currentTarget.click(); }
};
$("#w-friend").onclick = () => {                       // что это вообще такое — раздел в «Помощи»
  goto("help");
  clearHelpSearch();
  const d = $("#help-friend");
  d.open = true;
  d.scrollIntoView({ behavior: "smooth", block: "start" });
};
async function loadFriend() { showFriend(await api("/api/friendship").catch(() => null)); }
function meter(k, pct, text) {
  const m = $(`.meter[data-k=${k}]`);
  if (!m) return;
  $(".m-val", m).textContent = text;
  $(".bar-fill", m).style.width = `${Math.min(100, pct || 0)}%`;
  m.classList.toggle("hot", pct > 85);
}
async function loadSys() {
  if (state.page !== "home" || document.hidden) return;
  const w = await api("/api/widgets").catch(() => null);
  if (!w) return;
  const s = w.sys;
  meter("cpu", s.cpu, `${Math.round(s.cpu)}%`);
  meter("ram", s.ram, `${Math.round(s.ram)}% · ${s.ram_used_gb} ГБ`);
  if (s.gpu !== undefined) {
    meter("gpu", s.gpu, `${s.gpu}% · ${s.gpu_temp}°`);
    meter("vram", (s.vram_used_gb / s.vram_total_gb) * 100, `${s.vram_used_gb}/${s.vram_total_gb} ГБ`);
  }
  const p = w.media, box = $("#w-player");
  box.classList.toggle("idle", !p?.title);
  if (p && p.title) {
    $(".player-title", box).textContent = p.title;
    $(".player-artist", box).textContent = p.artist || "";
    $(".player-pos", box).textContent = fmtTime(p.position);
    $(".player-dur", box).textContent = fmtTime(p.duration);
    $(".bar-fill", box).style.width = p.duration ? `${(p.position / p.duration) * 100}%` : "0";
    box.classList.toggle("playing", !!p.playing);
  } else {
    $(".player-title", box).textContent = "Ничего не играет";
    $(".player-artist", box).textContent = "";
  }
}
setInterval(loadSys, 2000);
$$("[data-media]").forEach((b) => (b.onclick = () => fetch("/api/media/" + b.dataset.media, { method: "POST" }).then(loadSys)));

let upcomingSeq = 0;
async function loadUpcoming() {
  const request = ++upcomingSeq;
  const l = await api("/api/lists").catch(() => null);
  if (!l || l.error || request !== upcomingSeq) return;
  for (const key of ["tasks","notes","events","facts","reminders"]) if (!Array.isArray(l[key])) l[key] = [];
  const items = [
    ...l.reminders.map((r) => ({ sub:"reminders", t: r.due, text: `🔔 ${r.text}` })),
    ...l.events.map((e) => ({ sub:"events", t: e.start, text: `📅 ${e.title}` })),
  ].sort((a,b) => String(a.t).localeCompare(String(b.t))).slice(0, 6);
  const tasks = l.tasks.filter((t) => !t.done);
  $("#w-upcoming .mini-list").innerHTML = items.length
    ? items.map((i) => `<li><button class="agenda" data-goto="lists" data-sub="${i.sub}"><span class="muted">${esc(i.t || "")}</span> ${esc(i.text)}</button></li>`).join("")
    : '<li><button class="agenda" data-goto="lists" data-sub="reminders">+ Добавить напоминание</button></li>';
  $("#badge-tasks").textContent = tasks.length || "";
  $("#badge-rem").textContent = l.reminders.length || "";
  state.lists = l;
}

// ---------- дела ----------
const LIST_FORMS = {
  reminders: { fields: [["text", "О чём напомнить"], ["when", "Когда", "datetime-local"]], add: (f) => ({ text: f.text, when: f.when }) },
  tasks: { fields: [["text", "Задача"]], add: (f) => ({ text: f.text }) },
  events: { fields: [["title", "Событие"], ["start", "Начало", "datetime-local"], ["place", "Где"]], add: (f) => f },
  notes: { fields: [["text", "Текст заметки"]], add: (f) => ({ text: f.text }) },
  facts: { fields: [["fact", "Что запомнить о вас"]], add: (f) => ({ fact: f.fact }) },
};
const listDrafts = new Map(), listQueries = new Map(), savingLists = new Set();
let clipRequest = 0;
function showList(sub) {
  ++clipRequest;
  state.listSub = sub;
  $$(".subtab").forEach(t => {
    t.classList.toggle("active", t.dataset.sub === sub);
    t.setAttribute("aria-pressed", String(t.dataset.sub === sub));
  });
  $("#list-items").replaceChildren();
  $("#list-filter").hidden = sub === "clip";
  if (sub === "clip") return renderClip();
  const form = LIST_FORMS[sub], add = $("#list-add");
  add.innerHTML = form.fields.map(([n, ph, type]) => `<input name="${n}" aria-label="${ph}" placeholder="${ph}" type="${type || "text"}" ${n !== "place" ? "required" : ""}>`).join("") +
    '<button class="btn primary">Добавить</button>';
  add.querySelector("button").disabled = savingLists.has(sub);
  for (const [key, value] of Object.entries(listDrafts.get(sub) || {})) add.elements.namedItem(key).value = value;
  $("#list-find").value = listQueries.get(sub) || "";
  renderList();
}
$$(".subtab").forEach(t => t.onclick = () => showList(t.dataset.sub));
$("#list-find").oninput = e => { listQueries.set(state.listSub, e.target.value); renderList(); };
$("#list-add").oninput = e => {
  if (state.listSub !== "clip") listDrafts.set(state.listSub, Object.fromEntries(new FormData(e.currentTarget)));
};
$("#list-add").onsubmit = async e => {
  e.preventDefault();
  const sub = state.listSub, form = e.target;
  if (!LIST_FORMS[sub] || savingLists.has(sub)) return;
  const draft = Object.fromEntries(new FormData(form));
  const body = LIST_FORMS[sub].add(draft);
  for (const key of Object.keys(body)) body[key] = body[key].trim();
  if (!body.text && !body.title && !body.fact) return form.querySelector("input").focus();
  savingLists.add(sub);
  form.querySelector("button").disabled = true;
  try {
    const r = await api(`/api/lists/${sub}/add`, { method: "POST", body });
    if (!r || r.error || r.ok === false) throw new Error(r?.error || "");
    if (JSON.stringify(listDrafts.get(sub) || draft) === JSON.stringify(draft)) {
      listDrafts.delete(sub);
      if (state.listSub === sub) { form.reset(); form.querySelector("input").focus(); }
    }
    await refreshLists(sub);
  } catch (error) {
    toast("Дела", error.message || "Не удалось сохранить запись.", "error");
  } finally {
    savingLists.delete(sub);
    if (state.listSub === sub) form.querySelector("button").disabled = false;
  }
};
// ---- история буфера обмена (ядро: core/clip.py) и текст с экрана ----
async function renderClip() {
  const request = ++clipRequest;
  const current = () => request === clipRequest && state.listSub === "clip";
  if (!$("#clip-q")) $("#list-add").innerHTML = `<input id="clip-q" placeholder="Поиск по истории…"><button class="btn" type="button" id="clip-ocr" title="Выделите область экрана — текст окажется в буфере">🔍 Текст с экрана (Ctrl+Alt+O)</button>
    <button class="btn" type="button" id="clip-clear">Очистить (кроме закреплённых)</button>`;
  let items = await api("/api/clip").catch(() => null);
  if (!current()) return;
  if (!Array.isArray(items)) { $("#list-items").textContent = translate("Не удалось загрузить историю."); return; }
  const draw = () => {
    if (!current() || !Array.isArray(items)) return;
    const q = ($("#clip-q")?.value || "").toLowerCase();
    $("#list-items").innerHTML = items.map((it, i) => ({ it, i })).filter(({ it }) => !q || it.text.toLowerCase().includes(q))
      .map(({ it, i }) => `<li class="clip-item${it.pinned ? " pinned" : ""}" data-i="${i}"><span class="text" title="Клик — скопировать">${esc(it.text.length > 400 ? it.text.slice(0, 400) + "…" : it.text)}</span>
        <span class="muted">${new Date(it.at * 1000).toLocaleString("ru", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
        <button class="pin" title="${it.pinned ? "Открепить" : "Закрепить — не удалится"}">${it.pinned ? "📌" : "📍"}</button><button class="del" title="Удалить">×</button></li>`).join("")
      || `<li class="muted">${esc(window.i18n?.t?.(CLIP_EMPTY) ?? CLIP_EMPTY)}</li>`;
  };
  draw();
  $("#clip-q").oninput = draw;
  $("#clip-ocr").onclick = () => window.shikigami?.ocr?.();
  $("#clip-clear").onclick = async () => { if (!confirm(translate("Удалить все незакреплённые записи?"))) return; items = await api("/api/clip/clear", { method: "POST", body: {} }); draw(); };
  state.clipClick = async (e) => {                 // свой onclick списка не ставим: он ломал удаление в остальных списках
    const li = e.target.closest(".clip-item"); if (!li) return;
    const i = +li.dataset.i;
    if (e.target.classList.contains("pin")) items = await api("/api/clip/pin", { method: "POST", body: { i } });
    else if (e.target.classList.contains("del")) items = await api("/api/clip/delete", { method: "POST", body: { i } });
    else { await api("/api/clip/copy", { method: "POST", body: { i } }); toast("Буфер", "Скопировано"); return; }
    draw();
  };
}
function renderList() {
  const l = state.lists;
  if (!l || state.listSub === "clip") return;
  const sub = state.listSub;
  const rows = {
    reminders: l.reminders.map((r) => [r.id, r.text, r.due + (r.repeat ? ` · ${r.repeat}` : ""), false]),
    tasks: l.tasks.map((t) => [t.id, t.text, t.due || "", t.done]),
    events: l.events.map((e) => [e.id, e.title, `${e.start}${e.place ? " · " + e.place : ""}`, false]),
    notes: l.notes.map((n) => [n.id, n.text, n.date, false]),
    facts: l.facts.map((f) => [f.id, f.text, "", false]),
  }[sub];
  const q = $("#list-find").value.trim().toLowerCase();
  const found = rows.filter(([,text,date]) => !q || [text,date].join(" ").toLowerCase().includes(q));
  $("#list-count").textContent = `${found.length} / ${rows.length}`;
  $("#list-items").innerHTML = found.length ? found.map(([id, text, date, done]) => `<li data-id="${id}" class="${done ? "done" : ""}">
    <span class="text">${esc(text)}</span><span class="muted">${esc(date || "")}</span>
    ${sub === "tasks" && !done ? '<button class="done-btn" title="Готово">✓</button>' : ""}<button class="del" title="Удалить">×</button></li>`).join("")
    : `<li class="muted">${esc(translate(q ? "Ничего не найдено" : "Пусто"))}</li>`;      // список — вне перевода (данные), подпись — переводим
}
$("#list-items").onclick = async (e) => {
  if (state.listSub === "clip") return state.clipClick?.(e);
  const li = e.target.closest("li[data-id]");
  if (!li) return;
  const id = +li.dataset.id;
  if (e.target.classList.contains("del")) await api(`/api/lists/${state.listSub}/delete`, { method: "POST", body: { id } });
  if (e.target.classList.contains("done-btn")) await api(`/api/lists/tasks/done`, { method: "POST", body: { id } });
};
async function refreshLists(what) {
  if (what === "chats") return loadChats();
  if (what === "tools") return;
  await loadUpcoming();
  if (state.page === "lists") renderList();
}

// ---------- плагины ----------
const PLUGIN_GROUPS = [
  ["chat", "Игры в чате и голосом", ["anagram", "bulls", "riddle", "truth", "voicequiz"]],
  ["board", "Настольные и мини-игры", ["2048", "chess", "connect4", "dice", "hangman", "mines"]],
  ["fun", "Развлечения и активности", ["focus", "fun", "games"]],
  ["games", "Интеграции с играми", ["minecraft"]],
];
function pluginGroup(name) {
  const hit = PLUGIN_GROUPS.find(([, , names]) => names.includes(name));
  return hit ? hit[0] : "other";
}
async function loadPlugins() {
  const ps = await api("/api/plugins").catch(() => null);
  $("#plugin-count").textContent = "";
  if (!Array.isArray(ps)) { $("#plugin-grid").textContent = translate("Не удалось загрузить плагины."); return; }
  if (!ps.length) { $("#plugin-grid").innerHTML = '<div class="muted">Плагинов нет. Положите папку с plugin.py в plugins/.</div>'; return; }
  const groups = PLUGIN_GROUPS.map(([key, title]) => ({ key, title, list: [] }));
  groups.push({ key: "other", title: "Другие", list: [] });
  for (const p of ps) groups.find((g) => g.key === pluginGroup(p.name))?.list.push(p);
  const card = (p) => `<div class="plugin-card glass" data-name="${esc(p.name)}"><h3>${esc(p.title)}</h3>
    <p class="muted">${esc(p.description)}</p>${p.panel ? `<button class="btn" data-plugin="${esc(p.name)}" data-title="${esc(p.title)}">Открыть</button>` : ""}</div>`;
  const open = pluginFolders();
  // группы — папки: закрытые не грузят экран, раскрытие запоминаем. details/summary даёт и клавиатуру (Enter/Space)
  $("#plugin-grid").innerHTML = groups.filter((g) => g.list.length).map((g) => `<details class="plugin-group" data-group="${g.key}"${open[g.key] ? " open" : ""}>
    <summary class="plugin-group-title"><span class="folder-arrow" aria-hidden="true"></span><span>${esc(g.title)}</span><span class="folder-count muted">${g.list.length}</span></summary>
    <div class="plugin-grid">${g.list.map(card).join("")}</div></details>`).join("");
  filterPlugins();
}
function filterPlugins() {
  const q = $("#plugin-find").value.trim().toLowerCase(), open = pluginFolders();
  let total = 0, found = 0;
  for (const group of $$("#plugin-grid details")) {
    let count = 0;
    for (const card of $$(".plugin-card", group)) {
      card.hidden = !!q && ![card.textContent, card.dataset.name, $("summary span:nth-child(2)", group).textContent].join(" ").toLowerCase().includes(q);
      total++;
      if (!card.hidden) count++;
    }
    group.hidden = !count;
    group.open = q ? !!count : !!open[group.dataset.group];
    $(".folder-count", group).textContent = count;
    found += count;
  }
  showCount("plugin", found, total);
}
function showCount(id, count, total) {
  $("#" + id + "-count").textContent = count || !total ? `${count} / ${total}` : translate("Ничего не найдено");
}
$("#plugin-find").oninput = filterPlugins;
function filterHelp() {
  const q = $("#help-find").value.trim().toLowerCase();
  const topics = $$("#page-help .help > details");
  let found = 0;
  for (const topic of topics) {
    const copy = topic.cloneNode(true);
    copy.querySelectorAll("textarea,input,#help-preview,#help-out").forEach(el => el.remove());
    topic.hidden = !!q && !copy.textContent.toLowerCase().includes(q);
    if (!topic.hidden) found++;
  }
  showCount("help", found, topics.length);
}
$("#help-find").oninput = filterHelp;
function clearHelpSearch() {
  $("#help-find").value = "";
  filterHelp();
}
const FOLDERS_KEY = "shikigami.pluginFolders";
function pluginFolders() {
  try { return JSON.parse(localStorage.getItem(FOLDERS_KEY) || "{}"); } catch { return {}; }
}
$("#plugin-grid").addEventListener("toggle", (e) => {
  const d = e.target.closest("details.plugin-group");
  if (!d || $("#plugin-find").value.trim()) return;
  const open = pluginFolders();
  open[d.dataset.group] = d.open;
  localStorage.setItem(FOLDERS_KEY, JSON.stringify(open));
}, true);                                     // toggle не всплывает — слушаем на захвате
$("#plugin-grid").onclick = (e) => {
  const b = e.target.closest("[data-plugin]");
  if (!b) return;
  if (state.plugin && state.plugin !== b.dataset.plugin) leavePlugin();
  state.plugin = b.dataset.plugin;
  $("#plugin-frame").src = `/plugins/${b.dataset.plugin}/panel.html`;
  $("#plugin-frame-title").textContent = b.dataset.title;
  $("#plugin-frame-wrap").classList.remove("hidden");
};
// панель — отдельный документ: переносим в неё палитру выбранной темы, иначе внутри тёмный «Тёплый вечер»
function themeFrame() {
  const frame = $("#plugin-frame"), root = document.documentElement;
  let doc;
  try { doc = frame.contentDocument; } catch { return; }
  if (!doc?.documentElement) return;
  const cs = getComputedStyle(root);
  const vars = ["--bg", "--bg-2", "--glass", "--glass-strong", "--border", "--text", "--muted",
    "--accent", "--accent-2", "--font"];
  for (const v of vars) doc.documentElement.style.setProperty(v, cs.getPropertyValue(v).trim());
  doc.documentElement.style.setProperty("--glass-border", cs.getPropertyValue("--border").trim());
  doc.documentElement.dataset.theme = root.dataset.theme || "";
}
$("#plugin-frame").addEventListener("load", themeFrame);
function leavePlugin() {
  if (state.plugin) send({ type: "ui.plugin_closed", name: state.plugin });   // игра в чате должна замолчать
  state.plugin = null;
}
const closePlugin = () => {
  leavePlugin();
  $("#plugin-frame-wrap").classList.add("hidden"); $("#plugin-frame").src = "about:blank";
};
$("#plugin-frame-close").onclick = closePlugin;
$("#plugin-frame-close").title = "Закрыть (Esc)";
addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#plugin-frame-wrap").classList.contains("hidden")) closePlugin(); });
// Esc внутри самого плагина (фокус в iframe) — тоже закрывает
$("#plugin-frame").addEventListener("load", () => {
  try { $("#plugin-frame").contentWindow.addEventListener("keydown", (e) => { if (e.key === "Escape") closePlugin(); }); } catch {}
});

// ---------- настройки ----------
const getPath = (o, p) => p.split(".").reduce((a, k) => (a == null ? a : a[k]), o);
function setPath(o, p, v) { const ks = p.split("."); let c = o; ks.slice(0, -1).forEach((k) => (c = c[k] ??= {})); c[ks.at(-1)] = v; }
// Экраны: на каких мониторах ей можно быть (список даёт оболочка Electron)
async function loadScreens(cfg, session) {
  const box = $("#screens-box");
  if (!box || !window.shikigami?.screens) return;
  const list = await window.shikigami.screens();
  if (session !== settingsSession) return;
  const allowed = cfg.avatar?.screens || [];
  box.innerHTML = `<div class="muted">Экраны, где ей можно быть (слева направо):</div>` + list.map((d) =>
    `<label class="check"><input type="checkbox" data-screen="${d.id}" ${!allowed.length || allowed.includes(d.id) ? "checked" : ""}>
      Экран ${d.index} — ${d.width}×${d.height}${d.primary ? ` (${window.i18n?.t("основной") ?? "основной"})` : ""}</label>`).join("");
}
function screensPatch() {
  const boxes = $$("#screens-box [data-screen]");
  if (!boxes.length) return null;
  const on = boxes.filter((b) => b.checked).map((b) => Number(b.dataset.screen));
  return on.length === boxes.length || !on.length ? [] : on;      // все или ни одного — без ограничений
}
function secretHint(el, set) {
  const hint = set ? "задан (оставьте пустым)" : "не задан";
  el.dataset.origPlaceholder = hint;
  el.placeholder = window.i18n?.t?.(hint) ?? hint;
}
const fld = (n) => $(`#settings [name="${n}"]`);
let settingsSession = 0, saveMessageTimer;
const form = $("#settings");
// Один источник значения для быстрого старта и профильного раздела.
// Копии без name не попадают в конфигурацию вторым полем.
const quickFields = [];
for (const [name, pane] of [["persona","persona"], ["voice.enabled","voice"], ["voice.tts_engine","voice"], ["avatar.enabled","avatar"]]) {
  const field = fld(name), label = field.closest("label").cloneNode(true);
  const control = $("[name]", label), prop = field.type === "checkbox" ? "checked" : "value";
  control.removeAttribute("name");
  control.dataset.mirror = name;
  const sync = () => control[prop] = field[prop];
  quickFields.push(sync);
  field.addEventListener("change", sync);
  if (name === "persona") {
    const hint = () => $("#persona-hint").hidden = field.value === "custom";
    quickFields.push(hint);
    field.addEventListener("change", hint);
  }
  control.onchange = () => {
    field[prop] = control[prop];
    field.dispatchEvent(new Event("input", {bubbles:true}));
    field.dispatchEvent(new Event("change", {bubbles:true}));
  };
  $(`[data-quick="${pane}"]`).append(label);
}
const settingsSearch = settingsNavigation(form, showSet);
const resetKeyGuide = bindKeyGuide($("#settings-key-guide"), () => !!state.secrets?.NVIDIA_API_KEY);
bindKeyGuide($("#wizard-key-guide"), () => false);
async function loadSettings() {
  const session = ++settingsSession;
  settingsCfg = null;
  form.inert = true;
  markDirty(false);
  const cfg = await api("/api/config").catch(() => null);
  if (session !== settingsSession) return;
  if (!cfg?.llm) {
    state.focusSearch = false;
    toast("Настройки", "Нет связи. Откройте настройки ещё раз.");
    return;
  }
  loadScreens(cfg, session);
  $("#lang-select").value = cfg.ui?.lang || "auto";
  $("#screens-box")?.replaceChildren();
  state.secrets = cfg._secrets || {};
  resetKeyGuide();
  clearLocalSearch();
  const envEl = fld("llm.providers.cloud.api_key_env");
  $("#cloud-key").name = "_secrets." + (getPath(cfg, "llm.providers.cloud.api_key_env") || "OPENAI_API_KEY");   // до цикла: placeholder ключа по его имени
  for (const el of $$("#settings [name]")) {
    if (el.name.startsWith("_secrets.")) { el.value = ""; secretHint(el, state.secrets[el.name.slice(9)]); continue; }
    const v = getPath(cfg, el.name);
    if (el.name === "fun.scarf_mode") el.value = scarfMode(cfg.fun);
    else if (el.type === "checkbox") el.checked = !!v;
    else if (el.name === "mcp.servers") el.value = JSON.stringify(v || {}, null, 2);
    else if (el.name === "telegram.allowed_ids") el.value = (v || []).join(", ");
    else if (el.type === "number" && el.min !== "" && (v == null || Number(v) < Number(el.min))) el.value = el.min;   // 0 из пустого поля блокировал «Сохранить»
    else {
      if (v && ["mic-select","es-voice"].includes(el.id) && ![...el.options].some(o => o.value === v))
        el.add(new Option(v,v));
      el.value = v ?? "";
    }
  }
  quickFields.forEach(sync => sync());
  if (envEl && !envEl.value) envEl.value = "OPENAI_API_KEY";
  providerSync();
  markDirty(false);
  initModelPicks(cfg);
  esShow(); loadVoices(); loadMics();
  form.inert = false;
  if (state.focusSearch) { state.focusSearch = false; settingsSearch.focus(); }
  loadRank(session);
  autoCatalog();
}

// ---------- выбор модели из живого каталога: не надо знать точное имя ----------
let settingsCfg = null;
const modelInput = (prov) => $(`#settings [data-model-input="${prov}"]`);
function modelOption(m) {
  const o = document.createElement("option");
  o.value = m.id;
  const bits = [];
  if (m.best) bits.push("★");
  if (typeof m.score === "number") bits.push(`${m.score}/100`);
  if (typeof m.smart === "number") bits.push(`ум ${m.smart}`);
  if (typeof m.ms === "number") bits.push(`${(m.ms / 1000).toFixed(1)} с`);
  if (m.tools === true) bits.push("инструменты");
  else if (m.tools === false) bits.push("без инструментов");
  if (m.ok === false) bits.push("не отвечала");
  o.textContent = m.id + (bits.length ? " — " + bits.join(" · ") : "");
  return o;
}
function fillModelPick(prov, models) {
  const sel = $("#model-" + prov), input = modelInput(prov);
  if (!sel || !input) return;
  const current = input.value;
  sel.innerHTML = "";
  const ids = new Set();
  for (const m of models || []) { sel.appendChild(modelOption(m)); ids.add(m.id); }
  if (current && !ids.has(current)) {              // выбранная раньше модель не пропадает из списка
    const o = document.createElement("option");
    o.value = current; o.textContent = current + (models ? " (нет в каталоге)" : "");
    sel.appendChild(o);
  }
  const custom = document.createElement("option");
  custom.value = "__custom__"; custom.textContent = "Ввести вручную…";
  sel.appendChild(custom);
  sel.value = current || "__custom__";
  $("#custom-" + prov).classList.toggle("hidden", sel.value !== "__custom__");
}
let nvidiaRows = [];
function renderNvidia() {
  const manual = $("#nvidia-mode").value === "manual";
  const active = settingsCfg?.llm?.providers?.nvidia?.model || "";
  const choice = manual ? modelInput("nvidia").value : active;
  $("#active-nvidia").textContent = active || "Ещё не выбрана";
  $("#manual-nvidia").classList.toggle("hidden", !manual);
  $("#priority-buttons").classList.toggle("hidden", manual);
  $("#filter-nvidia").classList.toggle("hidden", !manual || !nvidiaRows.length);
  for (const [id, sel] of [["mode-buttons",$("#nvidia-mode")], ["priority-buttons",fld("llm.priority")]]) {
    const group = $("#" + id);
    if (!group.childElementCount) for (const opt of sel.options) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = opt.textContent;
      btn.dataset.value = opt.value;
      btn.onclick = () => {
        if (sel.value === opt.value) return;
        sel.value = opt.value;
        renderNvidia(); markDirty(true);
      };
      group.append(btn);
    }
    for (const btn of group.children) btn.setAttribute("aria-pressed", String(btn.dataset.value === sel.value));
  }
  filterCatalog();
  $("#custom-nvidia").classList.toggle("hidden", !manual || $("#model-nvidia").value !== "__custom__");
  const row = nvidiaRows.find(r => r.id === choice);
  const stats = $("#rank-stats");
  stats.replaceChildren();
  const labels = [];
  if (manual && choice && choice !== active) labels.push("После сохранения — " + choice);
  if (row?.ok === false) labels.push("Не ответила при проверке");
  if (typeof row?.smart === "number") labels.push("Тесты " + row.smart + "/100");
  if (typeof row?.ms === "number") labels.push("На сервере " + (row.ms/1000).toFixed(1) + " с");
  if (typeof row?.tools === "boolean") labels.push(row.tools ? "Есть инструменты" : "Без инструментов");
  for (const label of labels) {
    const chip = document.createElement("span");
    chip.textContent = label;
    stats.append(chip);
  }
  $("#note-nvidia").textContent = manual ? "Выбранная модель останется закреплённой." :
    row?.smart != null ? "Оценка учитывает тесты на сервере и время ответа на вашем ПК." :
    "Без оценок с сервера выбор опирается на время ответа на вашем ПК.";
}
function filterCatalog() {
  const q = $("#nvidia-find").value.trim().toLowerCase();
  const selected = modelInput("nvidia").value;
  let count = 0;
  for (const opt of $("#model-nvidia").options) {
    const match = opt.value.toLowerCase().includes(q);
    opt.hidden = !match && opt.value !== selected && opt.value !== "__custom__";
    if (match && opt.value !== "__custom__") count++;
  }
  $("#catalog-count").textContent = q && $("#nvidia-mode").value === "manual" ?
    (count ? "Найдено моделей — " + count : "Нет совпадений. Можно ввести имя вручную.") : "";
}
$("#nvidia-find").oninput = filterCatalog;
$("#nvidia-find").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); $("#model-nvidia").focus(); } };
function orderProviders() {
  const first = fld("llm.primary");
  $("#local-use").hidden = $("#local-primary").hidden = first.value === "local" || $("#llm-found").hidden;
  const second = fld("llm.fallback");
  if (second.value === first.value) second.value = "";
  for (const opt of second.options) opt.disabled = opt.value === first.value;
  const order = [...new Set([first.value,second.value,"nvidia","local","cloud"].filter(Boolean))];
  first.closest("fieldset").after(...order.map(id => $("#" + id + "-panel")));
}
fld("llm.primary").onchange = orderProviders;
$("#nvidia-mode").onchange = () => { renderNvidia(); markDirty(true); };
$("#brain-open").onclick = () => showSet("brain");
$("#local-use").onclick = $("#local-primary").onclick = () => {
  fld("llm.primary").value = "local";
  orderProviders();
  markDirty(true);
  showSet("brain");
};
modelInput("nvidia").addEventListener("input", renderNvidia);
function modelNote(prov) {
  if (prov === "nvidia") return renderNvidia();
  const el = $("#note-" + prov);
  if (!el) return;
  if (settingsCfg?.llm?.manual_model?.[prov]) {
    el.innerHTML = `Выбрана вручную — автоподбор её не меняет. <button type="button" class="btn" id="auto-${prov}">Разрешить автоподбор</button>`;
    $("#auto-" + prov).onclick = async () => {
      await api("/api/config", { method: "POST", body: { llm: { manual_model: { [prov]: false } } } });
      settingsCfg.llm.manual_model[prov] = false;
      modelNote(prov);
    };
  } else el.textContent = "";
}
function initModelPicks(cfg) {
  settingsCfg = cfg;
  orderProviders();
  $("#nvidia-find").value = "";
  nvidiaRows = [];
  $("#out-cloud").textContent = $("#rank-out").textContent = "";
  for (const id of ["rank-refresh","catalog-cloud"]) $("#" + id).disabled = false;
  $("#nvidia-mode").value = cfg.llm?.manual_model?.nvidia || cfg.llm?.auto_model === false ? "manual" : "auto";
  fld("llm.priority").value = cfg.llm?.priority || "balanced";
  for (const prov of ["nvidia", "cloud"]) {
    fillModelPick(prov, null);
    modelNote(prov);
    const sel = $("#model-" + prov);
    if (sel && !sel.dataset.bound) {
      sel.dataset.bound = "1";
      sel.onchange = () => {
        const custom = sel.value === "__custom__";
        $("#custom-" + prov).classList.toggle("hidden", !custom);
        if (!custom) { modelInput(prov).value = sel.value; markDirty(true); }
        else modelInput(prov).focus();
        if (prov === "nvidia") renderNvidia();
      };
    }
  }
}
const catalogSeq = {nvidia:0, cloud:0};
async function refreshCatalog(prov, btn, out, quiet = false) {
  if (btn.disabled) return;
  if ((prov === "cloud" ? $("#cloud-key") : fld("_secrets.NVIDIA_API_KEY")).value.trim()) {
    if (!quiet) out.textContent = "Сначала сохраните ключ.";
    return;
  }
  const seq = ++catalogSeq[prov], session = settingsSession;
  if (prov === "cloud" && fld("llm.providers.cloud.base_url").value !== (settingsCfg?.llm?.providers?.cloud?.base_url ?? "")) {
    if (!quiet) out.textContent = "Сначала сохраните адрес сервиса.";
    return;
  }
  if (!quiet) { btn.disabled = true; out.textContent = "спрашиваю у сервиса список моделей…"; }
  const r = await api(`/api/llm/catalog?provider=${prov}${quiet ? "" : "&refresh_rank=1"}`).catch((e) => ({ ok: false, error: e.message }));
  if (seq !== catalogSeq[prov] || session !== settingsSession) return;
  if (!quiet) btn.disabled = false;
  if (prov === "cloud" && fld("llm.providers.cloud.base_url").value !== (settingsCfg?.llm?.providers?.cloud?.base_url ?? "")) {
    if (!quiet) out.textContent = "Сначала сохраните адрес сервиса.";
    return;
  }
  if (!r.ok || !Array.isArray(r.models)) {
    if (!quiet) out.textContent = `Список не получен: ${r.error || "нет связи"}. Можно «Ввести вручную…».`;
    return;
  }
  if (prov === "nvidia") nvidiaRows = r.models;
  const custom = $("#model-" + prov).value === "__custom__" && !$("#custom-" + prov).classList.contains("hidden");
  fillModelPick(prov, r.models);
  if (custom) {
    $("#model-" + prov).value = "__custom__";
    $("#custom-" + prov).classList.remove("hidden");
  }
  modelNote(prov);
  if (!quiet) {
    const t = s => window.i18n?.t?.(s) ?? s;
    const updated = Date.parse(r.rank_updated);
    out.textContent = t("Моделей в каталоге — " + r.models.length) +
      (Number.isFinite(updated) ? " · " + t("Оценки обновлены " + new Date(updated).toLocaleString()) : "");
  }
}
$("#rank-refresh").onclick = () => refreshCatalog("nvidia", $("#rank-refresh"), $("#rank-out"));
$("#catalog-cloud").onclick = () => refreshCatalog("cloud", $("#catalog-cloud"), $("#out-cloud"));
// при открытии настроек список уже полный, кнопка не нужна; нет сети — просто остаётся текущая модель
function autoCatalog() {
  if (state.secrets.NVIDIA_API_KEY) refreshCatalog("nvidia", $("#rank-refresh"), $("#rank-out"), true);
  if (fld("llm.providers.cloud.base_url")?.value) refreshCatalog("cloud", $("#catalog-cloud"), $("#out-cloud"), true);
}

// список моделей от разработчика: только чтение одного публичного файла, ничего наружу не отправляем
async function loadRank(session) {
  const previous = $("#rank-out").textContent;
  const r = await api("/api/llm/rank").catch(() => null);
  if (!r || session !== settingsSession || previous !== $("#rank-out").textContent) return;
  const best = typeof r.best === "string" ? r.best : "—";      // из файла могло прийти что угодно — показываем только имя
  const updated = typeof r.updated === "string" && Number.isFinite(Date.parse(r.updated)) ? new Date(r.updated).toLocaleString() : "";
  $("#rank-out").textContent = updated ? `Проверено ${updated} · рекомендация сервера — ${best}` : "Нет свежих оценок. Обновите список вручную или включите обновление раз в 8 часов.";
}
// вкладки настроек слева; «Сохранить» появляется в меню только когда что-то изменено (#18)
function showSet(id) {
  settingsSearch.reset();
  $$(".set-tab").forEach((b) => {
    b.classList.toggle("active", b.dataset.set === id);
    if (b.dataset.set === id) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  });
  $$(".set-pane").forEach((p) => p.classList.toggle("active", p.dataset.set === id));
  $("#settings").scrollTop = 0;
  $("#settings .set-body").scrollTop = 0;
}
$("#voice-modules").onclick = () => goto("modules");
function markDirty(on, message = "") {
  clearTimeout(saveMessageTimer);
  state.setDirty = on;
  $("#settings-msg").textContent = message;
  $("#set-save").classList.toggle("show", on || !!message);
  $("#set-save button").hidden = !on;
}
document.addEventListener("keydown", async e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || document.querySelector("dialog[open],.modal:not(.hidden)")) return;
  if (e.code === "KeyK" || e.key.toLowerCase() === "k") {
    e.preventDefault();
    if (state.page !== "settings") {
      if (!await goto("settings")) return;
      if (form.inert) { state.focusSearch = true; return; }
    }
    settingsSearch.focus();
  } else if ((e.code === "KeyS" || e.key.toLowerCase() === "s") && state.page === "settings") {
    e.preventDefault();
    if (state.setDirty) saveSettings();
  }
});
$("#set-nav").addEventListener("click", (e) => { const b = e.target.closest(".set-tab"); if (b) showSet(b.dataset.set); });
$("#settings").addEventListener("input", (e) => { if (e.target.name || e.target.matches("[data-screen],#lang-select")) markDirty(true); });   // язык и тема без name — они сохраняются сразу
$("#voice-test").onclick = () => {
  const v = (n) => $(`#settings [name="voice.${n}"]`).value;
  api("/api/voice/test", { method: "POST", body: { tts_speaker: v("tts_speaker"), tts_pitch: v("tts_pitch"), tts_rate: v("tts_rate"),
    tts_engine: v("tts_engine"), edge_voice: v("edge_voice"),
    espeech_voice: v("espeech_voice"), espeech_strength: v("espeech_strength"), espeech_steps: v("espeech_steps") } });
};

// голос с эмоциями: тембры, их описание, создание нового по описанию
let esVoices = [];
async function loadVoices() {
  const session = settingsSession;
  const r = await api("/api/voices").catch(() => null);
  if (!Array.isArray(r?.voices) || session !== settingsSession || !r.voices.length) return;
  esVoices = r.voices;
  const sel = $("#es-voice"), keep = sel.value || r.current;
  sel.innerHTML = r.voices.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}${x.mild ? "" : " (только яркие эмоции)"}</option>`).join("");
  sel.value = r.voices.some((x) => x.id === keep) ? keep : r.current;
  esDesc();
  const can = r.designer === "installed";
  $("#es-make").disabled = !can || r.busy;
  $("#es-design-note").textContent = can ? "Опишите голос словами — получится новый тембр со всеми эмоциями (1–3 минуты на видеокарте)."
    : "Нужен модуль «Создание тембров по описанию» (вкладка «Модули»).";
}
function esDesc() {
  const x = esVoices.find((v) => v.id === $("#es-voice").value);
  $("#es-desc").textContent = x?.description || "";
}
function esShow() {                    // показываем только поля выбранного движка голоса — остальные лишь путали
  const eng = $('#settings [name="voice.tts_engine"]').value;
  $("#espeech-panel").classList.toggle("hidden", eng !== "espeech");
  $$("#settings .only-silero").forEach((e) => e.classList.toggle("hidden", eng !== "silero"));
  $$("#settings .only-edge").forEach((e) => e.classList.toggle("hidden", eng !== "edge"));
}
$("#es-voice").onchange = esDesc;
$('#settings [name="voice.tts_engine"]').addEventListener("change", esShow);
$("#es-make").onclick = async () => {
  const r = await api("/api/voices/design", { method: "POST", body: { name: $("#es-name").value, description: $("#es-text").value } });
  if (!r.ok) { $("#es-progress").textContent = r.error || "не вышло"; return; }
  $("#es-make").disabled = true;
};
form.onsubmit = e => { e.preventDefault(); saveSettings(); };
async function saveSettings() {
  if (!settingsCfg || state.saving) return false;
  const fail = (el, message) => {
    settingsSearch.reveal(el);
    markDirty(true, message);
    return false;
  };
  const invalid = form.querySelector(":invalid");
  if (invalid) {
    fail(invalid, "Проверьте значение поля.");
    invalid.reportValidity();
    return false;
  }
  const patch = {};
  for (const el of $$("#settings [name]")) {
    let v = el.type === "checkbox" ? el.checked : el.value;
    if (el.name === "fun.scarf_mode") {
      const current = scarfMode(settingsCfg.fun);
      if (current === v) continue; // preserve an avatar-menu change made while this form was open
      setPath(patch, "fun.scarf", v !== "off");
    }
    if (el.name.startsWith("_secrets.")) {
      if (!v.trim()) continue;
      v = v.trim();
      if (el.name === "_secrets.NVIDIA_API_KEY" && !keyValid(v)) return fail(el, keyHint);
      const other = getPath(patch, el.name);
      if (other && v !== other) return fail(el, "Для одного сервиса указаны разные ключи.");
    }
    if (el.type === "number") { if (v === "") continue; v = Number(v); }
    if (el.name === "mcp.servers") {
      try { v = JSON.parse(v.trim() || "{}"); } catch { v = null; }
      if (!v || typeof v !== "object" || Array.isArray(v))
        return fail(el, "Для MCP нужен объект JSON в фигурных скобках.");
    }
    if (el.name === "telegram.allowed_ids") {
      v = v.split(",").map(x => x.trim()).filter(Boolean);
      if (v.some(id => !/^-?\d+$/.test(id) || !Number.isSafeInteger(Number(id)) || !Number(id)))
        return fail(el, "Укажите числовые ID Telegram через запятую.");
      v = [...new Set(v.map(Number))];
    }
    if (el.id === "es-voice" && !v) continue;
    setPath(patch, el.name, v);
  }
  const auto = $("#nvidia-mode").value === "auto";
  if (!auto && !modelInput("nvidia").value.trim()) {
    $("#model-nvidia").value = "__custom__";
    renderNvidia();
    return fail(modelInput("nvidia"), "Выберите модель или введите её имя.");
  }
  setPath(patch, "llm.auto_model", auto);
  setPath(patch, "llm.manual_model.nvidia", !auto);
  if (auto) delete patch.llm.providers.nvidia.model;
  else patch.llm.providers.nvidia.model = modelInput("nvidia").value.trim();
  const scr = screensPatch();
  if (scr) setPath(patch, "avatar.screens", scr);
  const lang = $("#lang-select").value;
  const reload = lang !== (settingsCfg.ui?.lang || "auto");
  const cloudChanged = patch.llm.providers.cloud?.base_url !== settingsCfg.llm?.providers?.cloud?.base_url;
  if (reload) setPath(patch, "ui.lang", lang);
  const restart = ["input_device","stt_model"].some(k => (settingsCfg.voice?.[k] ?? "") !== patch.voice?.[k]);
  state.saving = form.inert = true;
  markDirty(true, "Сохраняю…");
  try {
    await api("/api/config", {method:"POST", body:patch}, true);
    applyWinter(patch.ui?.winter ?? settingsCfg.ui?.winter);
  } catch {
    markDirty(true, "Не удалось сохранить. Правки остались в форме.");
    return false;
  } finally {
    state.saving = form.inert = false;
  }
  for (const el of $$("#settings input[type=password]")) {
    if (!getPath(patch,el.name)) continue;
    state.secrets[el.name.slice(9)] = true;
    el.value = "";
    secretHint(el,true);
  }
  const session = settingsSession;
  markDirty(false, restart ? "Сохранено. Перезапустите приложение, чтобы применить настройки микрофона и распознавания." : "Сохранено");
  saveMessageTimer = setTimeout(() => markDirty(state.setDirty), 4500);
  if (reload) { location.reload(); return true; }
  api("/api/config").then(cfg => {
    if (!cfg?.llm || session !== settingsSession || state.setDirty || state.page !== "settings") return;
    settingsCfg = cfg;
    for (const key of ["voice.wake_word","address"]) {
      if (fld(key) && getPath(cfg,key) != null) fld(key).value = getPath(cfg,key);
    }
    if (auto) {
      modelInput("nvidia").value = cfg.llm.providers.nvidia.model || "";
      fillModelPick("nvidia",nvidiaRows);
    }
    for (const p of ["nvidia","cloud"]) modelNote(p);
    if (patch._secrets || cloudChanged) autoCatalog();
  }).catch(() => {});
  greet(); loadWeather();
  return true;
}
// ---------- гардероб ----------
let outfitRequest = 0;
async function loadOutfit() {
  const req = ++outfitRequest;
  const data = await api("/api/avatar/clothing").catch(() => null);
  if (req !== outfitRequest) return;
  const options = $("#outfit-options");
  options.replaceChildren();
  const groups = new Map();
  for (const part of data?.parts || []) {
    if (!part.removable) continue;
    const key = ["shoes","socks"].includes(part.kind) ? part.kind : part.material;
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(part);
  }
  $("#outfit-hint").textContent = !data || data.error ? "Не удалось загрузить наряд" :
    !groups.size ? "У этой модели нет отдельных съёмных деталей." :
    data.pull_chains?.length ? "Потяните за край ткани или за кисть на рабочем столе." : "Нажмите на предмет, чтобы снять или вернуть его.";
  for (const group of groups.values()) {
    const part = group[0];
    const visible = !group.some(p => data.hidden?.includes(p.material));
    const button = document.createElement("button");
    button.type = "button"; button.className = "btn outfit-choice";
    button.setAttribute("aria-pressed",String(visible));
    button.textContent = part.title;
    button.title = (visible ? "Снять" : "Надеть") + " «" + part.title + "»";
    button.onclick = async () => {
      button.disabled = true;
      try {
        const r = await api("/api/avatar/clothing", {method:"POST",body:{model:data.model,part:part.material,wear:!visible}});
        if (r.error) toast("Гардероб",r.error);
      } catch { toast("Гардероб","Не удалось изменить наряд"); }
      finally { button.disabled = false; loadOutfit(); }
    };
    options.append(button);
  }
}
let portraitSeq = 0, wardrobeSeq = 0, portraitModel = null, useLivePortrait = false;
const portraitChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("shikigami-vrm-portrait") : null;
if (portraitChannel) portraitChannel.onmessage = ({data}) => {
  if (!useLivePortrait || !portraitModel || data?.name !== portraitModel.name ||
      data.revision !== portraitModel.revision || !data.png?.startsWith("data:image/png;base64,")) return;
  showPortrait(data.png);
};
function showPortrait(src) {
  const img = $(".hero-avatar img");
  const fallback = () => {
    img.hidden = true;
    img.removeAttribute("src");
    if (portraitModel && !useLivePortrait) {
      useLivePortrait = true;
      portraitChannel?.postMessage({request:true, name:portraitModel.name, revision:portraitModel.revision});
    }
  };
  if (!src) return fallback();
  if (img.getAttribute("src") === src) return;
  img.hidden = true;
  img.onload = () => { img.hidden = false; };
  img.onerror = fallback;
  img.src = src;
}
async function refreshPortrait() {
  const request = ++portraitSeq;
  const models = await api("/api/models").catch(() => null);
  if (!Array.isArray(models) || request !== portraitSeq) return;
  const m = models.find(m => m.current);
  if (m && m.name === portraitModel?.name && m.revision === portraitModel.revision && !$(".hero-avatar img").hidden) return;
  portraitModel = m;
  useLivePortrait = false;
  $(".hero-avatar span").textContent = Array.from((m?.title || m?.name || "式").trim())[0]?.toUpperCase() || "式";
  $(".hero-avatar").title = [m?.name, window.i18n?.t?.("Открыть гардероб") || "Открыть гардероб"].filter(Boolean).join(" · ");
  showPortrait(m?.thumb);
}
function scarfMode(fun) {
  return fun?.scarf === false ? "off" : fun?.scarf_mode || "auto";
}
function markScarf(mode) {
  for (const button of $$("[data-scarf]")) {
    button.setAttribute("aria-pressed", String(button.dataset.scarf === mode));
    button.classList.toggle("primary", button.dataset.scarf === mode);
  }
}
$("#scarf-options").onclick = async e => {
  const mode = e.target.closest("[data-scarf]")?.dataset.scarf;
  if (!mode) return;
  const group = $("#scarf-options");
  group.inert = true;
  try {
    await api("/api/config", {method:"POST", body:{fun:{scarf:mode!=="off",scarf_mode:mode}}}, true);
    markScarf(mode);
  } catch {
    toast("Гардероб","Не удалось изменить режим шарфа.");
  } finally { group.inert = false; }
};
function wardrobePane(id) {
  if (id==="seasons") api("/api/config").then(cfg=>markScarf(scarfMode(cfg.fun))).catch(()=>{});
  if (id==="seasons") import("./seasonal-preview.js").then(m=>m.showCostumes($("#costumes"))).catch(()=>{
    $("#costumes").textContent=window.i18n?.t?.("Для просмотра нужен WebGL.") || "Для просмотра нужен WebGL.";
  });
  $$("[data-ward-pane]").forEach(el => el.classList.toggle("hidden", el.dataset.wardPane !== id));
  $$("[data-ward]").forEach(el => el.setAttribute("aria-pressed", String(el.dataset.ward === id)));
  $("#page-wardrobe").scrollTop = 0;
}
$("#wardrobe-nav").onclick = e => {
  const btn = e.target.closest("[data-ward]");
  if (btn) wardrobePane(btn.dataset.ward);
};
function filterWardrobe() {
  const q = $("#model-find").value.trim().toLowerCase();
  const cards = $$("#model-grid .model-card");
  let count = 0;
  for (const card of cards) {
    const match = card.dataset.search.toLowerCase().includes(q);
    card.classList.toggle("hidden", !match);
    if (match) count++;
  }
  $("#model-count").textContent = q && !count ? "Нет совпадений" : count + " / " + cards.length;
}
$("#model-find").oninput = filterWardrobe;
const rangeText = input => input.dataset.act === "scale" ? Math.round(input.value * 100) + "%" : Number(input.value).toFixed(2);
$("#model-grid").oninput = e => {
  if (e.target.type === "range") e.target.closest("label").querySelector("output").value = rangeText(e.target);
};
async function loadWardrobe(background = false) {
  const req = ++wardrobeSeq;
  loadOutfit();
  const models = await api("/api/models").catch(() => null);
  if (req !== wardrobeSeq || state.page !== "wardrobe") return;
  if (!Array.isArray(models)) { toast("Гардероб","Не удалось загрузить список моделей."); return; }
  models.sort((a,b) => Number(b.current) - Number(a.current));
  const active = models.find(m => m.current);
  const same = active?.name === tintName && active?.revision === tintRevision;
  if (!same || !background) loadTints(active);
  if (background && same && $("#model-grid .model-card") && $("#anim-list li")) return;
  $("#model-grid").innerHTML = models.map((m) => {
    const st = m.settings || {};
    return `<div class="model-card glass ${m.current ? "current" : ""}" data-name="${esc(m.name)}" data-search="${esc([m.name,m.title,m.author].join(" "))}">
      <div class="model-thumb">${m.thumb ? `<img loading="lazy" src="${esc(m.thumb)}" alt="">` : "👤"}</div>
      <div class="model-info">
        <b title="${esc(m.name)}">${esc(m.title || m.name)}</b>
        ${m.error ? '<p class="err">Не удалось прочитать VRM. Проверьте файл модели.</p>' : ""}
        <div class="muted">${esc(m.author || "автор не указан")} · VRM ${esc(m.spec || "?")} · ${m.size_mb ?? "?"} МБ</div>
        <div class="muted">${esc(m.avatar || "")}${m.credit ? " · нужно указывать автора" : ""}</div>
        <label>Размер <output></output><input type="range" min="0.6" max="1.6" step="0.05" value="${st.scale || 1}" data-act="scale"></label>
        <label title="Если кисти прячутся за пышной юбкой — подвиньте вперёд">Руки вперёд <output></output><input type="range" min="0" max="0.6" step="0.02" value="${st.arm_forward ?? 0.28}" data-act="arm"></label>
        <div class="model-actions">
          ${m.current ? '<span class="badge-on">надета</span>' : '<button class="btn primary" data-act="wear">Надеть</button>'}
          ${m.current ? "" : '<button class="btn danger" data-act="delete">Удалить</button>'}
        </div>
      </div></div>`;
  }).join("") || '<div class="muted">Моделей нет — перетащите сюда .vrm</div>';
  for (const img of $$("#model-grid img")) img.onerror = () => img.replaceWith("👤");
  for (const el of $$("#model-grid input[type=range]")) el.closest("label").querySelector("output").value = rangeText(el);
  filterWardrobe();
  const anims = await api("/api/animations").catch(() => []);
  if (req !== wardrobeSeq || !Array.isArray(anims)) return;
  const checkText = (c) => Object.entries(c).flatMap(([bone, kinds]) => Object.entries(kinds).map(([k, v]) =>
    `${bone}: ${k} ${v.худший}° (предел ${v.предел}), ${Math.round(v.доля * 100)}% кадров`)).join("\n");
  $("#anim-list").innerHTML = anims.length ? anims.map((a) => {
    const bad = a.check && Object.keys(a.check).length;
    const mark = a.check == null ? "" : bad ? `<span class="bad" title="${esc(checkText(a.check))}">✗ суставы</span>` : '<span class="ok" title="Суставы в пределах человеческих">✓</span>';
    return `<li><span class="text">${esc(a.name)}</span><span class="muted">${esc(a.kind)}</span>${mark}</li>`;
  }).join("")
    : '<li class="muted">Анимаций нет</li>';
  loadRoom();
}
$("#model-grid").addEventListener("click", async (e) => {
  const card = e.target.closest(".model-card"), act = e.target.dataset.act;
  if (!card || !["wear","delete"].includes(act)) return;
  const name = card.dataset.name;
  if (act === "delete" && !confirm(`Удалить модель ${name}?`)) return;
  const grid = $("#model-grid");
  grid.inert = true;
  try {
    if (act === "wear") {
      await api("/api/avatar/model", {method:"POST",body:{name}}, true);
      $("#model-find").value = "";
    } else await api(`/api/models/${encodeURIComponent(name)}`, {method:"DELETE"}, true);
    await loadWardrobe();
  } catch { toast("Гардероб","Не удалось изменить модель."); }
  finally { grid.inert = false; }
});
// ---- комната ----
const FURN = { bedSingle: "Кровать", bedDouble: "Двуспальная кровать", bedBunk: "Двухъярусная", desk: "Стол", deskCorner: "Угловой стол",
  chairDesk: "Офисный стул", chair: "Стул", chairCushion: "Стул с подушкой", chairRounded: "Круглый стул", laptop: "Ноутбук",
  computerScreen: "Монитор", bookcaseOpen: "Открытая полка", bookcaseClosed: "Шкаф", books: "Книги", pottedPlant: "Растение в горшке",
  plantSmall1: "Цветочек", plantSmall2: "Кактус", plantSmall3: "Росток", lampRoundFloor: "Торшер", lampSquareFloor: "Торшер квадратный",
  lampRoundTable: "Настольная лампа", rugRound: "Круглый ковёр", rugRectangle: "Ковёр", rugSquare: "Квадратный ковёр", pillow: "Подушка",
  pillowBlue: "Синяя подушка", bear: "Плюшевый мишка", loungeSofa: "Диван", loungeChair: "Кресло", loungeChairRelax: "Кресло-шезлонг",
  tableCoffee: "Журнальный столик", tableRound: "Круглый стол", televisionModern: "Телевизор", televisionVintage: "Старый телевизор",
  radio: "Радио", speaker: "Колонка", trashcan: "Мусорка", coatRackStanding: "Вешалка", sideTable: "Тумбочка", kitchenFridgeSmall: "Мини-холодильник",
  kitchenCoffeeMachine: "Кофемашина", cardboardBoxOpen: "Коробка", ceilingFan: "Вентилятор", bench: "Скамейка", stoolBar: "Табурет" };
const furnName = (m) => FURN[m] || m.replace(/([A-Z])/g, " $1").toLowerCase();
async function loadRoom() {
  const cfg = await api("/api/config");
  const layout = cfg.avatar?.room_layout || [];
  $("#room-items").innerHTML = layout.length ? layout.map((d) => `<span class="chip">${esc(furnName(d.model))}
    <button class="x" data-rm="${esc(d.id)}" title="Убрать из комнаты">✕</button></span>`).join("")
    : '<span class="muted">Стандартная расстановка. Добавьте что-нибудь из каталога.</span>';
  const grid = $("#room-grid");
  if (!grid.childElementCount) {
    const cat = await api("/api/room/catalog");
    const order = (m) => (FURN[m.model] ? 0 : 1);
    grid.innerHTML = cat.sort((a, b) => order(a) - order(b)).map((c) => `<button class="room-cell" data-add="${esc(c.model)}" title="${esc(c.model)}">
      ${c.preview ? `<img src="${c.preview}" alt="" loading="lazy">` : "🪑"}<span>${esc(furnName(c.model))}</span></button>`).join("");
  }
}
$("#room-grid").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-add]");
  if (!b) return;
  await api("/api/room/add", { method: "POST", body: { model: b.dataset.add } });
  toast("Комната", `${furnName(b.dataset.add)} — в комнате`);
  loadRoom();
});
$("#room-items").addEventListener("click", async (e) => {
  const id = e.target.dataset.rm;
  if (!id) return;
  await api("/api/room/remove", { method: "POST", body: { id } });
  loadRoom();
});
$("#room-home").onclick = () => api("/api/avatar/home", { method: "POST", body: { on: true } });
$("#room-desk").onclick = () => api("/api/avatar/home", { method: "POST", body: { on: false } });
$("#room-reset").onclick = async () => {
  if (!confirm("Вернуть стандартную расстановку мебели?")) return;
  await api("/api/config", { method: "POST", body: { avatar: { room_layout: [] } } });
  loadRoom();
};
initWidgets();
// ---- темы оформления ----
function applyTheme(t) {
  if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  document.querySelectorAll("#theme-pick [data-theme]").forEach((b) => b.classList.toggle("on", (b.dataset.theme || "") === (t || "")));
  if (state.plugin) themeFrame();       // открытая панель плагина сразу перекрашивается
}
$("#theme-pick").onclick = async (e) => {
  const b = e.target.closest("[data-theme]"); if (!b) return;
  applyTheme(b.dataset.theme);
  await api("/api/config", { method: "POST", body: { ui: { theme: b.dataset.theme } } });
};
api("/api/config").then((c) => { applyTheme(c.ui?.theme); applyWinter(c.ui?.winter); });
// ---- кнопка голоса ----
const VK = { 8: "Backspace", 9: "Tab", 13: "Enter", 16: "Shift", 17: "Ctrl", 18: "Alt", 19: "Pause", 20: "CapsLock", 32: "Пробел",
  33: "PageUp", 34: "PageDown", 35: "End", 36: "Home", 45: "Insert", 46: "Delete", 91: "Win", 144: "NumLock", 145: "ScrollLock",
  160: "Левый Shift", 161: "Правый Shift", 162: "Левый Ctrl", 163: "Правый Ctrl", 164: "Левый Alt", 165: "Правый Alt", 192: "Ё/~" };
function pttName(k) {
  if (!k) return "не задана";
  if (k === "mouse3") return "Средняя кнопка мыши";
  if (k === "mouse4") return "Мышь: боковая «назад»";
  if (k === "mouse5") return "Мышь: боковая «вперёд»";
  const vk = +k.split(":")[1];
  if (vk >= 112 && vk <= 135) return "F" + (vk - 111);
  if (vk >= 96 && vk <= 105) return "Num " + (vk - 96);
  if ((vk >= 48 && vk <= 57) || (vk >= 65 && vk <= 90)) return String.fromCharCode(vk);
  return VK[vk] || "клавиша " + vk;
}
async function showPtt() { const c = await api("/api/config"); $("#ptt-key").textContent = pttName(c.voice?.ptt_key); }
$("#ptt-set").onclick = async () => {
  $("#ptt-key").textContent = "нажмите клавишу или кнопку мыши… (Esc — отмена)";
  $("#ptt-set").disabled = true;
  const r = await api("/api/voice/capture-key", { method: "POST", body: {} });
  $("#ptt-set").disabled = false;
  $("#ptt-key").textContent = pttName(r.key) + (r.key ? " ✓" : "");
  if (!r.key) showPtt();
};
$("#ptt-clear").onclick = async () => { await api("/api/config", { method: "POST", body: { voice: { ptt_key: "" } } }); showPtt(); };
showPtt();
$("#anim-demo").onclick = () => api("/api/avatar/demo", { method: "POST", body: {} });

// перекраска и фото (вкладка «Гардероб»)
let tintName, tintRevision;
const pendingTints = new Map();
let tintQueue = Promise.resolve();
function loadTints(model) {
  tintName = model?.name;
  tintRevision = model?.revision;
  $("#tint-model").textContent = tintName ? "· " + tintName.replace(/\.vrm$/i, "") : "";
  for (const i of $$("[data-tint]")) {
    i.disabled = !tintName;
    i.closest("label").classList.remove("hidden");
    i.value = pendingTints.get(tintName)?.tint[i.dataset.tint] || model?.settings?.tint?.[i.dataset.tint] || i.defaultValue;
  }
  $("#tint-reset").disabled = !tintName;
  $("#tint-note").textContent = "";
  send({ type: "avatar.tint.parts" });
}
function commitTint(name, tint) {
  pendingTints.delete(name);
  tintQueue = tintQueue.then(() => api("/api/avatar/settings", {method:"POST",body:{name,tint}}, true))
    .catch(() => toast("Гардероб","Не удалось сохранить цвет."));
}
$("#tint-row").oninput = e => {
  const name = tintName, i = e.target.closest("[data-tint]");
  if (!i || !name) return;
  const entry = pendingTints.get(name) || {tint:{}};
  entry.tint[i.dataset.tint] = i.value;
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => commitTint(name, entry.tint), 350);
  pendingTints.set(name, entry);
};
$("#tint-reset").onclick = () => {
  if (!tintName) return;
  clearTimeout(pendingTints.get(tintName)?.timer);
  for (const i of $$("[data-tint]")) i.value = i.defaultValue;
  commitTint(tintName, {hair:"", eyes:"", clothes:""});
};
$("#photo-take").onclick = () => api("/api/avatar/photo", { method: "POST", body: { pose: $("#photo-pose").value, emotion: $("#photo-emo").value } });
$("#model-grid").addEventListener("change", async (e) => {
  const card = e.target.closest(".model-card"), act = e.target.dataset.act;
  if (!card) return;
  const body = { name: card.dataset.name };
  if (act === "scale") body.scale = Number(e.target.value);
  if (act === "arm") body.arm_forward = Number(e.target.value);
  try { await api("/api/avatar/settings", {method:"POST",body}, true); }
  catch { toast("Гардероб","Не удалось сохранить изменения."); loadWardrobe(); }
});
let importing = false;
async function uploadFiles(files, wizard=false) {
  if (importing) return;
  const vrm = files.filter(f => /\.vrm$/i.test(f.name)), anim = files.filter(f => /\.(vrma|fbx)$/i.test(f.name));
  const out = $(wizard ? "#setup-import" : "#wardrobe-import");
  if (wizard && (files.length !== 1 || vrm.length !== 1)) {
    out.textContent = translate("Выберите один файл .vrm. Если это ZIP, сначала распакуйте архив.");
    return;
  }
  if (!wizard && !vrm.length && !anim.length) {
    out.textContent = translate("Нужен файл .vrm. Распакуйте ZIP или экспортируйте персонажа из VRoid Studio.");
    return;
  }
  const lock = wizard ? [$("#setup-browse"),$("#setup-next"),$("#setup-back")] : [$("#wardrobe-browse")];
  importing = true;
  lock.forEach(b => b.disabled=true);
  try {
    out.textContent = "";
    if (vrm.length) {
      const name = await uploadModels(vrm, out, !wizard);
      if (wizard) {
        if (name) { setup.model = name; await setupModels(); }
        return;
      }
    }
    if (anim.length) {
      const fd = new FormData();
      anim.forEach(f => fd.append("file", f));
      const r = await fetch("/api/animations", {method:"POST",body:fd}).then(r=>r.json()).catch(()=>null);
      toast("Гардероб", r?.ok ? "Анимации добавлены" : r?.error || "Не удалось добавить анимации.");
    }
    $("#model-find").value = "";
    wardrobePane(vrm.length ? "models" : "animations");
    await loadWardrobe();
  } finally {
    importing = false;
    lock.forEach(b => b.disabled=false);
  }
}
for (const id of ["wardrobe","setup"]) {
  const input = $("#" + id + "-upload");
  $("#" + id + "-browse").onclick = () => input.click();
  input.onchange = () => {
    const files = [...input.files];
    input.value = "";
    if (files.length) uploadFiles(files, id === "setup");
  };
}
let dragDepth = 0;
addEventListener("dragenter", (e) => { if (e.dataTransfer?.types.includes("Files")) { dragDepth++; $("#drop-overlay").classList.remove("hidden"); } });
addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; $("#drop-overlay").classList.add("hidden"); } });
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", async (e) => {
  e.preventDefault();
  dragDepth = 0;
  $("#drop-overlay").classList.add("hidden");
  if (!e.dataTransfer.files.length) return;
  const files = [...e.dataTransfer.files];             // картинки в чат — к реплике; модели и анимации — в «Гардероб»
  if (!$("#setup").classList.contains("hidden")) {
    if (setup.step !== 3) { $("#setup-err").textContent = translate("Добавить персонажа можно на третьем шаге."); return; }
    return uploadFiles(files, true);
  }
  if (state.page === "chat" && files.every((f) => f.type.startsWith("image/"))) return attachFiles(files);
  if (await goto("wardrobe")) uploadFiles(files);
});

// ---------- старт ----------
if (window.shikigami) document.body.classList.add("in-shell");
connect();
refreshPortrait();
loadWeather(); setInterval(loadWeather, 15 * 60 * 1000);
loadCurrency(); setInterval(loadCurrency, 60 * 60 * 1000);
loadFriend();
loadUpcoming();
loadSys();

// ---------- поиск локальной модели: Ollama / LM Studio / llama.cpp на этом ПК ----------
const localSelectors=[$("#llm-found"),$("#local-found")];
const localSearchButtons=[$("#llm-detect"),$("#local-detect")];
const localMessage = s => { $("#llm-detect-out").textContent = $("#local-status").textContent = translate(s); };
let localRequest=0;
function clearLocalSearch() {
  localRequest++;
  localSelectors.forEach(el=>{el.hidden=true;el.replaceChildren();});
  localSearchButtons.forEach(b=>b.disabled=false);
  $("#local-use").hidden = $("#local-primary").hidden = true;
  $("#local-status").textContent="";
  $("#llm-detect-out").textContent=translate("Ищет запущенные Ollama, LM Studio и llama.cpp на этом ПК.");
}
async function findLocalModels() {
  const found=await api("/api/llm/detect",{method:"POST"}).catch(()=>[]);
  return Array.isArray(found) ? found.flatMap(f=>Array.isArray(f.models)
    ? f.models.filter(id=>typeof id==="string" && id.trim()).map(model=>({model,base_url:f.base_url,app:f.app})) : []) : [];
}
const localOptions=choices=>choices.map((item,i)=>new Option(item.app+" · "+item.model,i));
const localEmpty="Моделей не видно. Загрузите модель и запустите сервер в Ollama или LM Studio.";
for (const el of [$("#local-preset"),fld("llm.providers.local.base_url"),fld("llm.providers.local.model"),fld("llm.providers.local.model_path")])
  el.addEventListener("input",clearLocalSearch);
for (const button of localSearchButtons) button.onclick=async()=>{
  clearLocalSearch();
  const turn=localRequest;
  localSearchButtons.forEach(b=>b.disabled=true);
  localMessage("Ищу модели…");
  const choices=await findLocalModels();
  if(turn!==localRequest)return;
  localSearchButtons.forEach(b=>b.disabled=false);
  if(!choices.length){localMessage(localEmpty);return;}
  const select=index=>{
    localSelectors.forEach(el=>el.selectedIndex=index);
    const model=choices[index];
    fld("llm.providers.local.base_url").value=model.base_url;
    fld("llm.providers.local.model").value=model.model;
    fld("llm.providers.local.model_path").value="";
    providerSync();
    markDirty(true);
    $("#local-use").hidden=$("#local-primary").hidden=fld("llm.primary").value==="local";
    localMessage("Проверьте выбор и нажмите «Сохранить».");
  };
  const initial=choices.findIndex(c=>c.base_url===fld("llm.providers.local.base_url").value && c.model===fld("llm.providers.local.model").value);
  for(const el of localSelectors){
    el.replaceChildren(...localOptions(choices));
    el.hidden=false;
    el.onchange=()=>select(el.selectedIndex);
  }
  select(Math.max(0,initial));
};

// ---------- провайдеры: всё через OpenAI-совместимый адрес, пресет лишь вписывает адрес, имя ключа и подсказку ----------
const CLOUD = [
  { id: "openai", name: "OpenAI (ChatGPT)", url: "https://api.openai.com/v1", env: "OPENAI_API_KEY", keys: "https://platform.openai.com/api-keys",
    models: "https://platform.openai.com/docs/models", hint: "Платный, по карте. Модель — из списка «mini»: быстрая и дешёвая." },
  { id: "openrouter", name: "OpenRouter (сотни моделей)", url: "https://openrouter.ai/api/v1", env: "OPENROUTER_API_KEY", keys: "https://openrouter.ai/keys",
    models: "https://openrouter.ai/models?max_price=0", model: "openrouter/auto", hint: "Один ключ на все модели. Бесплатные — с «:free» в имени; openrouter/auto выберет сам." },
  { id: "groq", name: "Groq (очень быстро)", url: "https://api.groq.com/openai/v1", env: "GROQ_API_KEY", keys: "https://console.groq.com/keys",
    models: "https://console.groq.com/docs/models", hint: "Есть бесплатный лимит. Берите модель с поддержкой tool use — иначе она не сможет пользоваться инструментами." },
  { id: "gemini", name: "Google Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai", env: "GEMINI_API_KEY", keys: "https://aistudio.google.com/apikey",
    models: "https://ai.google.dev/gemini-api/docs/models", hint: "Ключ бесплатно в Google AI Studio. Модель — из семейства «flash», например имя вида gemini-…-flash." },
  { id: "deepseek", name: "DeepSeek", url: "https://api.deepseek.com/v1", env: "DEEPSEEK_API_KEY", keys: "https://platform.deepseek.com/api_keys",
    models: "https://api-docs.deepseek.com/quick_start/pricing", model: "deepseek-chat", hint: "Дёшево, нужен пополненный баланс. deepseek-chat — обычная модель." },
  { id: "mistral", name: "Mistral", url: "https://api.mistral.ai/v1", env: "MISTRAL_API_KEY", keys: "https://console.mistral.ai/api-keys",
    models: "https://docs.mistral.ai/getting-started/models/", model: "mistral-small-latest", hint: "Есть бесплатный план. mistral-small-latest — быстрая, mistral-large-latest — умнее." },
  { id: "nvidia", name: "NVIDIA (тот же ключ, другая модель)", url: "https://integrate.api.nvidia.com/v1", env: "NVIDIA_API_KEY", keys: "https://build.nvidia.com",
    models: "https://build.nvidia.com/models", hint: "Для запасной модели NVIDIA с другим именем. Ключ общий с основной." },
  { id: "custom", name: "Свой адрес (любой OpenAI-совместимый)", url: "", env: "CUSTOM_API_KEY", hint: "Впишите адрес, который заканчивается на /v1, и имя модели." },
];
const LOCAL_HINT = {
  "http://127.0.0.1:11434/v1": "Ollama: скачайте модель командой «ollama pull qwen2.5:7b», имя модели — то же, что в команде.",
  "http://127.0.0.1:1234/v1": "LM Studio: загрузите модель, вкладка Developer → Start Server. Имя модели — как в списке LM Studio.",
  "http://127.0.0.1:8080/v1": "llama.cpp: «llama-server -m модель.gguf -ngl 99 --port 8080». Имя модели можно оставить пустым.",
};
const link = (href, text) => `<a href="${href}" target="_blank">${text}</a>`;
function providerSync() {
  const url = fld("llm.providers.cloud.base_url").value.replace(/\/+$/, "");
  const p = CLOUD.find((c) => c.url && c.url === url) || CLOUD.at(-1);
  $("#cloud-preset").value = p.id;
  cloudHint(p);
  const lurl = fld("llm.providers.local.base_url").value.replace(/\/+$/, "");
  $("#local-preset").value = LOCAL_HINT[lurl] ? lurl : "";
  $("#local-hint").textContent = LOCAL_HINT[lurl] || "Свой адрес: любой сервер с OpenAI-совместимым API на этом ПК или в локальной сети.";
}
function cloudHint(p) {
  const key = $("#cloud-key"), env = fld("llm.providers.cloud.api_key_env").value || p.env;
  if (key.name !== "_secrets." + env) key.value = "";
  key.name = "_secrets." + env;
  secretHint(key,state.secrets?.[env]);
  $("#cloud-hint").innerHTML = [p.hint, p.keys && link(p.keys, "Где взять ключ"), p.models && link(p.models, "Список моделей")].filter(Boolean).join(" · ");
}
$("#cloud-preset").innerHTML = CLOUD.map((c) => `<option value="${c.id}">${c.name}</option>`).join("");
$("#cloud-preset").onchange = () => {
  const p = CLOUD.find((c) => c.id === $("#cloud-preset").value);
  const set = (n, v) => { $(`#settings [name="${n}"]`).value = v; };
  set("llm.providers.cloud.base_url", p.url);
  set("llm.providers.cloud.model", p.model || "");
  set("llm.providers.cloud.api_key_env", p.env);
  cloudHint(p);
  catalogSeq.cloud++;
  $("#catalog-cloud").disabled = false;
  $("#out-cloud").textContent = "";
  fillModelPick("cloud", null);
  markDirty(true);
};
$("#local-preset").onchange = () => {
  const v = $("#local-preset").value;
  if (v) fld("llm.providers.local.base_url").value = v;
  providerSync();
  markDirty(true);
};

// ---------- «Улучшить промпт»: ИИ доводит набросок характера, человек проверяет и сохраняет ----------
$("#persona-improve").onclick = async () => {
  const ta = $('#settings [name="persona_custom"]'), out = $("#persona-improve-out"), btn = $("#persona-improve");
  btn.disabled = true; out.textContent = "переписываю… (до минуты)";
  try {
    const r = await (await fetch("/api/persona/improve", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: ta.value }) })).json();
    if (r.error) { out.textContent = r.error; return; }
    ta.dataset.before = ta.value; ta.value = r.text; markDirty(true);
    const sel = $('#settings [name="persona"]'); if (sel) sel.value = "custom";
    out.innerHTML = 'Готово — проверьте и нажмите «Сохранить». <button class="btn" type="button" id="persona-undo">Вернуть мой вариант</button>';
    $("#persona-undo").onclick = () => { ta.value = ta.dataset.before; out.textContent = "Вернула ваш вариант."; };
  } finally { btn.disabled = false; }
};

// ---------- «Помощь»: логи остаются у человека, отчёт он отправляет сам ----------
$("#help-logs").onclick = () => fetch("/api/logs/open", { method: "POST" });
let helpFiles = null, helpLoading = null;                         // ровно то, что человек видит в окне, то и уйдёт
async function collectHelp() {
  if (helpLoading) return helpLoading;
  helpLoading = (async () => {
    $("#help-out").textContent = "собираю…";
    const r = await fetch("/api/logs/report").then((x) => x.json());
    helpFiles = r.files || {}; $("#help-text").value = r.text || ""; $("#help-preview").hidden = false;
    $("#help-send-server").hidden = !state.cfg?.report?.url;
    $("#help-out").textContent = "";
  })().catch(() => { $("#help-out").textContent = "не удалось собрать отчёт"; })
    .finally(() => { helpLoading = null; });
  return helpLoading;
}
$("#help-collect").onclick = () => { helpFiles = null; return collectHelp(); };
$("#help-report-box").addEventListener("toggle", (e) => { if (e.target.open && !helpFiles) collectHelp(); });
let helpLockUntil = 0;                                        // антиспам: после отправки пауза 10 минут (ядро тоже проверяет)
function helpButtons() {
  const locked = Date.now() < helpLockUntil;
  $("#help-send-server").disabled = locked;
  return locked;
}
async function helpSend(via) {
  const out = $("#help-out");
  if (via === "server" && helpButtons()) {
    out.textContent = `Уже отправлено. Повторно — через ${Math.ceil((helpLockUntil - Date.now()) / 60000)} мин.`;
    return;
  }
  out.textContent = via === "server" ? "отправляю…" : "";
  if (!helpFiles) await collectHelp();
  if (!helpFiles) { out.textContent = "Отчёт не собрался — попробуйте ещё раз."; return; }
  const btn = via === "server" ? $("#help-send-server") : null;
  if (btn) btn.disabled = true;                                  // двойной клик не должен слать два отчёта
  const r = await fetch("/api/logs/report/send", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ via, files: helpFiles, comment: $("#help-comment").value }) }).then((x) => x.json()).catch(() => ({}));
  if (via === "server") {
    if (r.ok) helpLockUntil = Date.now() + 10 * 60 * 1000;
    else if (r.retry_after) helpLockUntil = Date.now() + r.retry_after * 1000;
    out.textContent = r.ok ? `Отправлено, спасибо! Номер отчёта: ${r.id}. Повторно — через 10 минут.`
      : `Не отправилось (${r.error || "нет связи"}). Попробуйте Telegram или почту.`;
    setTimeout(helpButtons, (helpLockUntil - Date.now()) + 500);
  } else if (r.ok) out.textContent = via === "zip" ? `Сохранено: ${r.path}.` : `Сохранено: ${r.path}. Перетащите файл в открывшееся окно.`;
  helpButtons();
  document.querySelectorAll("#help-preview [data-via]").forEach((b) => { b.disabled = false; });
}
$("#help-send-server").onclick = () => helpSend("server");
document.querySelectorAll("#help-preview [data-via]").forEach((b) => { b.onclick = () => helpSend(b.dataset.via); });
$("#help-report").onclick = async () => {
  await navigator.clipboard.writeText($("#help-text").value);
  $("#help-out").textContent = "Скопировано. Вставьте в сообщение тому, кто помогает разобраться.";
};

// ---------- «Что нового?»: список лежит в самой программе, без интернета ----------
async function loadWhatsNew() {
  const data = await api("/ui/whatsnew.json").catch(() => null);
  if (!data?.items?.length) return;
  const lang = state.cfg?.ui?.lang || "auto";
  const en = (lang === "en" || (lang === "auto" && !/^(ru|uk|be|kk)/i.test(navigator.language))) && data.en?.items?.length;
  const shown = en ? data.en : data;
  const list = $("#whatsnew-list");
  if (list) list.innerHTML = `<p class="muted">${esc(shown.title || data.title || "Что нового")}</p>
    <ul>${shown.items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
  const key = "shikigami.whatsnew." + (data.version || "0");
  if (localStorage.getItem(key) || state.cfg?.setup_done === false) return;
  localStorage.setItem(key, "1");
  toast(shown.title || "Что нового", "Откройте «Помощь» → «Что нового?» — коротко о главном.", "whatsnew", () => {
    goto("help");
    clearHelpSearch();
    const d = $("#help-whatsnew"); if (d) { d.open = true; d.scrollIntoView({ block: "start" }); }
  });
}

// ---------- главная: приветствие, подсказки «что сказать», быстрые просьбы ----------
const QUICK_ASKS = [["🔮", "Погадай мне"], ["🌤", "Какая погода завтра?"], ["⏱", "Поставь таймер на 10 минут"],
  ["🍅", "Запусти фокус на 25 минут"], ["♟", "Сыграем в шахматы"], ["🙈", "Давай в прятки"],
  ["💱", "Какой курс доллара?"], ["❓", "Что ты умеешь?"]];
const TIPS = ["{name}, напомни через час выпить воды", "{name}, открой YouTube и включи лоу-фай",
  "{name}, что у меня сегодня по делам?", "{name}, переведи текст из буфера на английский",
  "{name}, сделай громкость 30", "{name}, найди в интернете новости про…", "{name}, разбуди меня в 7:30",
  "{name}, сделай команду: по фразе «работаем» открой почту и календарь", "{name}, скинь скриншот на телефон"];
async function greet() {
  state.cfg = await api("/api/config").catch(() => state.cfg);
  const h = new Date().getHours(), user = (state.cfg?.user_name || "").trim();
  const part = h < 5 ? "Доброй ночи" : h < 12 ? "Доброе утро" : h < 18 ? "Добрый день" : "Добрый вечер";
  const p = window.i18n?.t(part) ?? part;
  $("#hero-greet").textContent = user ? `${p}, ${user}!` : `${p}!`;
  const loc = state.cfg?.llm?.providers?.local || {};          // первый запуск: ни ключа, ни локальной модели
  const provs = Object.values(state.cfg?.llm?.providers || {});   // ключ любого облака — уже «мозг»
  const hasKey = provs.some((p) => state.cfg?._secrets?.[p.api_key_env]);
  state.noBrain = !!state.cfg && !hasKey && !loc.model && !loc.model_path;
}
function askNow(text) {
  goto("chat");
  if ($("#input").value.trim() || attached.length) {
    toast("Чат","В чате есть черновик. Быстрый запрос не отправлен.");
    return;
  }
  $("#input").value = text;
  $("#composer").requestSubmit();
}
$("#quick-asks").innerHTML = QUICK_ASKS.map(([i, t]) => `<button type="button" data-ask="${esc(t)}">${i} ${esc(t)}</button>`).join("");
// отправляем то, что видно на кнопке (на языке интерфейса), без эмодзи в начале
$("#quick-asks").onclick = (e) => { const b = e.target.closest("[data-ask]"); if (b) askNow(b.textContent.replace(/^[^\p{L}\d]+/u, "").trim()); };
let tipN = Math.floor(Math.random() * TIPS.length);
function nextTip() {
  const el = $("#hero-tip");
  el.style.opacity = 0;
  setTimeout(() => {
    el.innerHTML = state.noBrain ? `<button class="tip-link" data-goto="settings" data-sub="brain">Подключить ИИ и выбрать модель →</button>`
      : `Скажите: <b>«${esc(TIPS[tipN++ % TIPS.length])}»</b>`;
    el.style.opacity = 1; window.applyName?.(state.cfg?.assistant_name);
  }, 400);
}
greet().then(() => { nextTip(); loadWhatsNew(); }); setInterval(nextTip, 9000);
setInterval(greet, 60000);

// комната «Домой» — бета, видна только с флагом features.room (сборка разработчика)
api("/api/config").then(c => {
  $("#room-section").hidden = $('[data-ward="room"]').hidden = !c.features?.room;
}).catch(() => {});

// ---------- выбор микрофона: список устройств Windows; «как в Windows» — следовать за основным ----------
async function loadMics() {
  const session = settingsSession;
  const r = await api("/api/voice/devices").catch(() => null);
  const sel = $("#mic-select");
  if (!Array.isArray(r?.devices) || !sel || session !== settingsSession) return;
  const keep = sel.value;
  sel.querySelectorAll("option:not([value=''])").forEach((o) => o.remove());
  for (const n of r.devices) sel.insertAdjacentHTML("beforeend", `<option value="${esc(n)}">${esc(n)}</option>`);
  if (keep && !r.devices.includes(keep)) sel.add(new Option(keep + " (не подключён)", keep));
  sel.value = keep;
}

$("#lines-regen").onclick = async () => {
  $("#lines-out").textContent = "сохраняю настройки…";
  if (!await saveSettings()) { $("#lines-out").textContent = ""; return; }
  const r = await api("/api/lines/regenerate", { method: "POST", body: {} })
    .catch(() => ({ error: "ядро не знает этой кнопки — перезапустите программу целиком (значок в трее → «Выход»)" }));
  if (!r.ok) { $("#lines-out").textContent = r.error || "не вышло"; return; }
  $("#lines-regen").disabled = true;
  $("#lines-out").textContent = "пишу реплики под характер…";
};
// ---------- модули: что поставить под свой ПК ----------
const MOD_STATUS = { installed: "установлен", missing: "не установлен", off: "выключен", busy: "работаю…" };
const GROUP_HINT = {
  "Распознавание речи": "Чтобы она слышала, нужны два модуля: tiny (ловит имя) и один на выбор — small или medium (разбирает саму фразу).",
  "Голос": "Чтобы она говорила, хватит одного голоса. Silero — русский, Kokoro — английский; остальное — по желанию.",
};
const mb = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)} ГБ` : `${n} МБ`);
// «как вы хотите общаться»: два вопроса — каким голосом говорит и слышит ли. Выбор за человеком (в этом смысл
// модулей), а ответ сам скачивает нужное и включает настройки. Та же форма — в мастере и вверху вкладки «Модули».
function kitForm(data, sel, prefix) {
  const meta = (o) => (o.installed ? "<span>уже скачано</span>" : o.size ? `<span>скачается</span> ~${mb(o.size)}` : "<span>ничего не скачивается</span>")
    + (o.warn ? ` · <span class="kit-warn">${esc(o.warn)}</span>` : "");
  const q = (key, title, opts) => `<div class="kit-q"><h4>${title}</h4>${opts.map((o) => `
    <label class="kit-opt glass ${sel[key] === o.id ? "on" : ""}"><input type="radio" name="${prefix}-${key}" value="${o.id}" data-kit="${key}" ${sel[key] === o.id ? "checked" : ""}>
      <div><b>${esc(o.name)}</b>${o.id !== "none" && o.id === data.current[key] ? ` <em class="preset-rec">сейчас</em>` : ""}
        <p>${esc(o.desc)}</p><div class="mod-meta">${meta(o)}</div></div></label>`).join("")}</div>`;
  const v = data.voices.find((o) => o.id === sel.voice), e = data.ears.find((o) => o.id === sel.ears);
  const total = (v?.size || 0) + (e?.size || 0);
  return q("voice", "Каким голосом она говорит?", data.voices) + q("ears", "Слышит ли она вас?", data.ears)
    + (sel.voice !== "none" ? `<label class="check kit-typed"><input type="checkbox" data-kit="speak_typed" ${sel.speak_typed ? "checked" : ""}>
        <span>Озвучивать и ответы в чате (иначе — вслух, только когда говорите с ней голосом)</span></label>` : "")
    + `<p class="muted kit-total">${total ? `<span>Всего скачается</span> ~<span>${mb(total)}</span>. <span>Скачивание идёт в фоне — чатом можно пользоваться сразу.</span>`
      : "<span>Ничего скачивать не нужно.</span>"}</p>`;
}
function kitSame(a, b) { return a.voice === b.voice && a.ears === b.ears && (a.voice === "none" || a.speak_typed === b.speak_typed); }
function kitBind(el, get, render) {
  el.onchange = (ev) => {
    const k = ev.target.dataset.kit;
    if (!k) return;
    get()[k] = k === "speak_typed" ? ev.target.checked : ev.target.value;
    render();
  };
}
async function startKit(sel) {
  const r = await api("/api/modules/kit", { method: "POST", body: sel }).catch(() => null);
  if (!r?.ok) toast("Модули", "Сейчас уже что-то скачивается — дождитесь конца.", "error");
  return !!r?.ok;
}
const kitTab = { data: null, sel: null };
let kitSeq = 0;
async function loadKit() {
  const seq = ++kitSeq;
  const data = await api("/api/modules/kit").catch(() => null);
  if (seq !== kitSeq) return;
  const draft = kitTab.sel && kitTab.data?.current && !kitSame(kitTab.sel, kitTab.data.current);
  kitTab.data = data;
  if (!kitTab.data?.current) {
    $("#modules-presets").textContent = "Не удалось загрузить комплекты. Откройте раздел ещё раз.";
    return;
  }
  const c = kitTab.data.current;
  if (!draft) kitTab.sel = { voice: c.voice, ears: c.ears, speak_typed: c.voice === "none" ? true : c.speak_typed };
  renderKitTab();
}
function renderKitTab() {
  const { data, sel } = kitTab, same = kitSame(sel, data.current);
  $("#modules-presets").innerHTML = kitForm(data, sel, "tab")
    + `<button class="btn primary" id="kit-apply" ${same ? "disabled" : ""}>${same ? "Так и есть" : "Применить"}</button>`;
}
kitBind($("#modules-presets"), () => kitTab.sel, renderKitTab);
$("#modules-presets").onclick = async (e) => {
  const b = e.target.closest("#kit-apply");
  if (!b) return;
  b.disabled = true;
  if (!await startKit(kitTab.sel)) b.disabled = false;
};
// полоса хода набора — на любой вкладке
function presetProgress(m) {
  const bar = $("#preset-bar");
  if (m.done && m.error) { bar.classList.add("hidden"); toast("Модули", m.text, "error"); }
  else if (m.done && !m.restart) { bar.classList.add("hidden"); toast("Готово", "Настройки голоса применены."); }
  else {
    bar.classList.remove("hidden");
    $("#preset-bar-actions").classList.toggle("hidden", !m.done);
    $("#preset-bar-title").textContent = m.done ? (m.installed ? "Скачано." : "Настройки применены.")
      : `Скачиваю ${m.step} из ${m.steps}: ${m.name}`;
    $("#preset-bar-text").textContent = m.done ? "Чтобы голос и микрофон заработали, программу нужно перезапустить." : (m.text || "");
    $("#preset-bar-fill").style.width = m.done || m.pct == null ? "100%" : `${m.pct}%`;
    bar.querySelector(".mod-progress").classList.toggle("indet", !m.done && m.pct == null);
  }
  if (m.done && state.page === "modules") setTimeout(loadModules, 600);
}
$("#preset-bar-close").onclick = () => $("#preset-bar").classList.add("hidden");
$("#preset-bar-restart").onclick = () => {
  if (window.shikigami?.restart) window.shikigami.restart();
  else toast("Перезапуск", "Закройте программу: значок в трее → «Выход», и откройте снова.");
};
let modulesSeq = 0;
async function loadModules() {
  const seq = ++modulesSeq;
  loadKit();
  loadPlace();
  const mods = await api("/api/modules").catch(() => null);
  if (seq !== modulesSeq) return;
  $("#module-count").textContent = "";
  if (!Array.isArray(mods)) { $("#modules-list").textContent = "Не удалось загрузить модули."; return; }
  const groups = {};
  for (const m of mods) (groups[m.group] ||= []).push(m);
  $("#modules-list").innerHTML = Object.entries(groups).map(([g, ms]) => `<section><h3 class="modules-group sub">${esc(g)}</h3>
    ${GROUP_HINT[g] ? `<p class="muted modules-hint">${esc(GROUP_HINT[g])}</p>` : ""}<div class="plugin-grid">${ms.map((m) => {
      const on = m.status === "installed";
      const btn = m.status === "busy" ? `<button class="btn" disabled>…</button>`
        : m.toggle ? `<button class="btn" data-toggle="1" data-mod="${m.id}" data-act="${on ? "remove" : "install"}">${on ? "Выключить" : "Включить"}</button>`
        : on ? `<button class="btn" data-mod="${m.id}" data-act="remove">Удалить</button>`
        : `<button class="btn primary" data-mod="${m.id}" data-act="install">Скачать${m.size ? ` · ${m.size >= 1000 ? (m.size / 1000).toFixed(1) + " ГБ" : m.size + " МБ"}` : ""}</button>`;
      return `<div class="plugin-card glass module ${m.status}" data-state="${m.status}" id="mod-${m.id}">
        <h3>${esc(m.name)} <span class="mod-status">${MOD_STATUS[m.status] || m.status}</span></h3>
        <p>${esc(m.desc)}</p>
        <div class="mod-meta">Нагрузка: ${esc(m.needs)}<br>Лицензия: ${esc(m.license)} · ${esc(m.source)}</div>
        <div class="mod-progress hidden"><div class="bar"><i></i></div><span></span></div>
        ${btn}</div>`;
    }).join("")}</div></section>`).join("");
  filterModules();
}
function filterModules() {
  const q = $("#module-find").value.trim().toLowerCase(), filter = $("#module-filter").value;
  let found = 0, total = 0;
  for (const group of $$("#modules-list section")) {
    let count = 0;
    for (const card of $$(".module", group)) {
      const match = filter === "available" ? ["missing","off"].includes(card.dataset.state) : !filter || card.dataset.state === filter;
      card.hidden = !match || (!!q && ![card.textContent, $("h3", group).textContent].join(" ").toLowerCase().includes(q));
      total++;
      if (!card.hidden) count++;
    }
    group.hidden = !count;
    found += count;
  }
  showCount("module", found, total);
}
$("#modules-jump").onclick = () => {
  $("#module-find").scrollIntoView({block:"start"});
  $("#module-find").focus({preventScroll:true});
};
$("#module-find").oninput = $("#module-filter").onchange = filterModules;
$("#modules-list").onclick = async (e) => {
  const b = e.target.closest("[data-mod]");
  if (!b) return;
  if (b.dataset.act === "remove" && !b.dataset.toggle && !confirm("Удалить модуль и освободить место?")) return;
  b.disabled = true;
  const res = await api(`/api/modules/${b.dataset.mod}/${b.dataset.act}`, { method: "POST" }).catch(() => null);
  if (!res?.ok) {
    b.disabled = false;
    toast("Модули", res?.error || "Не удалось начать операцию. Попробуйте ещё раз.", "error");
    return;
  }
  setTimeout(loadModules, 300);
};
// ---------- где лежат модели: вкладка «Модули» и мастер ----------
// Модели — десятки гигабайт, поэтому папку выбирает человек. Перенос — копия в фоне, новая папка включается после
// перезапуска, старая удаляется при следующем старте (core/modules.py, start_place).
async function pickModelsDir(cur) {
  if (window.shikigami?.pickFolder) return window.shikigami.pickFolder(cur);
  return prompt("Папка для моделей (путь латиницей):", cur);
}
function placeHtml(p, label, btn, chosen) {
  if (p.fixed) return "<span>Пути к моделям заданы разработчиком (dev-paths.json).</span>";
  return `<span>${label}</span> <code>${esc(chosen || p.dir)}</code>`
    + (p.free_gb != null && !chosen ? ` · <span>свободно</span> ${p.free_gb} <span>ГБ</span>` : "")
    + (p.pending ? ` · <span>новая папка включится после перезапуска</span>` : "")
    + (p.fixed || p.pending ? "" : ` <button class="btn" type="button" data-place>${btn}</button>`);
}
async function loadPlace() {
  const p = await api("/api/modules/place").catch(() => null);
  if (p) $("#modules-place").innerHTML = placeHtml(p, "Модели лежат в", "Перенести в другую папку…");
}
$("#modules-place").onclick = async (e) => {
  if (!e.target.closest("[data-place]")) return;
  const p = await api("/api/modules/place").catch(() => null);
  const dir = p && await pickModelsDir(p.dir);
  if (!dir || !confirm(`Перенести модели в ${dir}?\nПока идёт копирование, программой можно пользоваться. Потом нужен перезапуск.`)) return;
  const r = await api("/api/modules/place", { method: "POST", body: { dir } }).catch((x) => ({ error: String(x) }));
  if (!r?.ok) toast("Перенос моделей", r?.error || "Не вышло", "error");
};
function placeProgress(m) {
  const bar = $("#preset-bar");
  if (m.done && m.error) { setup.placing = setup.restartAfterPlace = false; bar.classList.add("hidden"); toast("Перенос моделей", m.text, "error"); return; }
  if (m.done && setup.placing) {                  // из мастера: перезапуск сам, без кнопки
    setup.placeDone = true;
    if (setup.restartAfterPlace) window.shikigami?.restart?.();
    return;
  }
  bar.classList.remove("hidden");
  $("#preset-bar-actions").classList.toggle("hidden", !m.done);
  $("#preset-bar-title").textContent = m.done ? "Модели скопированы." : "Переношу модели: ";
  $("#preset-bar-text").textContent = m.done ? "Новая папка включится после перезапуска, старая удалится сама." : (m.text || "");
  $("#preset-bar-fill").style.width = m.done || m.pct == null ? "100%" : `${m.pct}%`;
  bar.querySelector(".mod-progress").classList.toggle("indet", !m.done && m.pct == null);
  if (m.done && state.page === "modules") setTimeout(loadPlace, 300);
}
function moduleProgress(m) {
  if (m.id === "kit") return presetProgress(m);
  if (m.id === "place") return placeProgress(m);
  const card = document.getElementById(`mod-${m.id}`);
  if (card) {
    const p = card.querySelector(".mod-progress");
    p.classList.remove("hidden");
    p.querySelector("span").textContent = m.text || "";
    p.querySelector("i").style.width = m.pct == null ? "100%" : `${m.pct}%`;
    p.classList.toggle("indet", m.pct == null);
  }
  if (m.done) {
    if (m.error) toast("Модуль", m.text, "error");
    else if (m.restart) toast("Модуль", "Перезапустите программу, чтобы изменение заработало.");
    else if (/^(whisper|voice)-/.test(m.id) && m.text === "готово" && $("#preset-bar").classList.contains("hidden"))
      toast("Модуль", "Скачано. Перезапустите программу, чтобы модуль заработал.");
    if (state.page === "modules") setTimeout(loadModules, 600);
  }
}

// ---------- мастер первого запуска: имя, характер, модель, «мозг» ----------
// Пока он не пройден, ядро молчит само по себе, а окно аватара не показывается (shell/main.js).
const SETUP_STEPS = 5;
const setup = { step: 1, model: "", kit: null, source:"nvidia", choices:[] };
$(".setup-source").onclick = e => {
  const button = e.target.closest("[data-source]");
  if (!button) return;
  setup.source = button.dataset.source;
  $("#setup-err").textContent = "";
  $$("[data-source]").forEach(b=>b.setAttribute("aria-pressed", String(b===button)));
  $$("[data-source-panel]").forEach(el=>el.hidden=el.dataset.sourcePanel!==setup.source);
};
function setupShow(n) {
  setup.step = n;
  $("#setup .setup-body").scrollTop = 0;
  $$("#setup .setup-step").forEach((s) => s.classList.toggle("hidden", +s.dataset.step !== n));
  $("#setup-progress").max = SETUP_STEPS; $("#setup-progress").value = n;
  $("#setup-step-n").textContent = `· ${n} / ${SETUP_STEPS}`;
  $("#setup-back").classList.toggle("hidden", n === 1);
  $("#setup-next").textContent = n === SETUP_STEPS ? "Готово" : "Дальше";
  $("#setup-err").textContent = "";
  if (n === 3) setupModels();
  if (n === 5) setupKit();
}
async function setupKit() {
  const data = setup.kitData || (setup.kitData = await api("/api/modules/kit").catch(() => null));
  if (!data) { $("#setup-presets").innerHTML = '<div class="muted">Список не загрузился — голос можно поставить позже во вкладке «Модули».</div>'; return; }
  setup.kit ||= { voice: data.recommended.voice, ears: data.recommended.ears, speak_typed: true };
  $("#setup-presets").innerHTML = kitForm(data, setup.kit, "setup");
  setup.place ||= await api("/api/modules/place").catch(() => null);
  if (setup.place) $("#setup-place").innerHTML = placeHtml(setup.place, "Модели лягут в", "Выбрать другую папку", setup.placeDir);
}
kitBind($("#setup-presets"), () => setup.kit, setupKit);
$("#setup-place").onclick = async (e) => {
  if (!e.target.closest("[data-place]")) return;
  const dir = await pickModelsDir(setup.placeDir || setup.place.dir);
  if (dir) { setup.placeDir = dir; setupKit(); }
};
async function setupModels() {
  const seq = setup.seq = (setup.seq || 0) + 1;
  const ms = await api("/api/models").catch(() => []);
  if (seq !== setup.seq) return;
  if (!Array.isArray(ms)) return;
  if (!ms.some(m => m.name === setup.model)) setup.model = (ms.find(m => m.current) || ms[0])?.name || "";
  $("#setup-models").innerHTML = ms.map((m) => `<button type="button" class="setup-model ${m.name === setup.model ? "on" : ""}" data-model="${esc(m.name)}" aria-pressed="${m.name === setup.model}" ${m.error ? "disabled" : ""}>
    ${m.thumb ? `<img src="${esc(m.thumb)}" alt="">` : `<span class="empty-face" aria-hidden="true">${esc(Array.from(m.title || m.name)[0] || "式")}</span>`}<div title="${esc(m.title || m.name)}">${esc(m.title || m.name)}</div></button>`).join("")
    || '<div class="muted">Моделей нет — добавьте свою .vrm.</div>';
}
$("#setup-models").onclick = e => {
  const b = e.target.closest("[data-model]");
  if (!b || importing) return;
  setup.model = b.dataset.model;
  $("#setup-import").textContent = "";
  $$("#setup-models button").forEach(el => {
    el.classList.toggle("on",el===b);
    el.setAttribute("aria-pressed",String(el===b));
  });
};
$$('#setup [name="setup-persona"]').forEach((r) => (r.onchange = () => $("#setup-custom").classList.toggle("hidden", r.value !== "custom" || !r.checked)));
$("#setup-lang").onchange = async (e) => {                 // язык — сразу: окна перечитываются, мастер откроется снова
  await api("/api/config", { method: "POST", body: { ui: { lang: e.target.value } } });
  location.reload();
};
$("#setup-local-select").onchange = e => setup.local = setup.choices[Number(e.target.value)];
$("#setup-detect").onclick = async () => {
  const out = $("#setup-detect-out"), sel = $("#setup-local-select"), btn = $("#setup-detect");
  btn.disabled = true;
  sel.hidden = true;
  setup.local = null;
  out.textContent = translate("Ищу модели…");
  setup.choices = await findLocalModels();
  btn.disabled = false;
  sel.replaceChildren(...localOptions(setup.choices));
  sel.hidden = !setup.choices.length;
  setup.local = setup.choices[0];
  out.textContent = translate(setup.local ? "Выберите модель из списка." : localEmpty);
};
$("#setup-back").onclick = () => setupShow(Math.max(1, setup.step - 1));
$("#setup-next").onclick = async () => {
  const name = $("#setup-name").value.trim();
  if (setup.step === 1 && !name) { $("#setup-err").textContent = "Придумайте ей имя — по нему она откликается."; return; }
  if (setup.step === 4) {
    if (setup.source === "nvidia" && !keyValid($("#setup-key").value)) {
      $("#setup-err").textContent = translate($("#setup-key").value.trim() ? keyHint : "Вставьте ключ или выберите «Позже».");
      $("#setup-key").focus();
      return;
    }
    if (setup.source === "local" && !setup.local) {
      $("#setup-err").textContent = translate("Найдите локальную модель или выберите «Позже».");
      return;
    }
  }
  if (setup.step < SETUP_STEPS) return setupShow(setup.step + 1);
  if (setup.saving) return;
  setup.saving = true;
  $("#setup-next").disabled = $("#setup-back").disabled = true;
  $("#setup-err").textContent = "";
  try {
    await finishSetup(name);
  } catch {
    $("#setup-err").textContent = "Не удалось сохранить. Правки остались в форме.";
  } finally {
    setup.saving = false;
    $("#setup-next").disabled = $("#setup-back").disabled = false;
  }
};
async function finishSetup(name) {
  const wantVoice = setup.kit && (setup.kit.voice !== "none" || setup.kit.ears !== "none");
  if (setup.placeDir && !setup.placing) {                 // своя папка: перенос, перезапуск — и голос скачается уже туда
    const r = await api("/api/modules/place", { method: "POST", body: { dir: setup.placeDir, kit: wantVoice ? setup.kit : null } })
      .catch((x) => ({ error: String(x) }));
    if (!r?.ok) { $("#setup-err").textContent = r?.error || "Не получилось выбрать эту папку"; return; }
    setup.placing = true;               // перезапуск — только когда и папка готова, и настройки мастера сохранены
  }
  const persona = $('#setup [name="setup-persona"]:checked').value, key = $("#setup-key").value.trim();
  const patch = {
    assistant_name: name, user_name: $("#setup-user").value.trim(), city: $("#setup-city").value.trim(), persona,
    voice: { wake_word: name.toLowerCase() }, setup_done: true,
  };
  const address = $("#setup-address").value.trim();
  if (address) patch.address = address;
  if (persona === "custom") patch.persona_custom = $("#setup-custom").value.trim();
  if (setup.model) patch.avatar = { model: setup.model };
  if (setup.source === "local" && setup.local) {
    const {base_url,model} = setup.local;
    patch.llm = {primary:"local",fallback:"",providers:{local:{base_url,model,model_path:""}}};
  }
  if (setup.source === "nvidia" && key) {
    patch._secrets = { NVIDIA_API_KEY:key };
    patch.llm = { primary:"nvidia" };
  }
  await api("/api/config", { method: "POST", body: patch }, true);
  $("#setup-key").value = "";
  $("#setup").classList.add("hidden");
  window.applyName?.(name);
  greet();
  if (setup.placing) {
    if (setup.placeDone) return window.shikigami?.restart?.();
    setup.restartAfterPlace = true;
    return toast("Готово", "Готовлю папку для моделей — программа сама перезапустится и начнёт скачивать голос.");
  }
  const voiced = wantVoice && await startKit(setup.kit);
  toast("Готово", voiced ? `${name} уже идёт на рабочий стол. Голос скачивается — ход виден внизу окна.`
    : `${name} уже идёт на рабочий стол. Голос — по желанию, во вкладке «Модули».`);
}
api("/api/config").then((c) => {
  if (c.setup_done !== false) return;
  $("#setup-lang").value = (c.ui?.lang && c.ui.lang !== "auto") ? c.ui.lang : (window.i18n?.lang || "ru");
  $("#setup-address").value = c.address || "";
  $("#setup").classList.remove("hidden");
  setupShow(1);
}).catch(() => {});
