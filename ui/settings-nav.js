// Search only visible labels and headings. Never index a form value or a user secret.
export function settingsNavigation(form, showSet) {
  const find = form.querySelector("#settings-find");
  const results = form.querySelector("#settings-results");
  const normalize = s => s.toLowerCase().replaceAll("ё", "е").trim();
  const tabs = [...form.querySelectorAll(".set-tab")];
  const body = form.querySelector(".set-body");
  function reset() {
    find.value = "";
    results.replaceChildren();
    results.classList.add("hidden");
    body.classList.remove("searching");
  }
  function reveal(target) {
    const pane = target.closest(".set-pane");
    if (!pane) return;
    showSet(pane.dataset.set);
    for (let node = target; node && node !== pane; node = node.parentElement) {
      if (node.tagName === "DETAILS") node.open = true;
    }
    const row = target.closest("label") || target;
    const dest = row.matches("button,input,textarea,select") ? row :
      row.querySelector("input:not([type=hidden]),textarea,select,button") || row;
    if (dest === row && dest.tagName === "LEGEND") dest.tabIndex = -1;
    dest.focus({preventScroll:true});
    row.scrollIntoView({block:"center"});
    row.classList.add("found-setting");
    setTimeout(() => row.classList.remove("found-setting"), 1600);
  }
  function draw() {
    const q = normalize(find.value);
    if (!q) return reset();
    const words = q.split(/\s+/);
    results.replaceChildren();
    results.classList.remove("hidden");
    body.classList.add("searching");
    form.scrollTop = body.scrollTop = 0;
    for (const pane of form.querySelectorAll(".set-pane")) {
      const section = tabs.find(b => b.dataset.set === pane.dataset.set)?.textContent || "";
      for (const row of pane.querySelectorAll("legend, label, .nvidia-choices, #theme-pick button, .detect-row button, summary")) {
        if (row.closest(".hidden,[hidden]")) continue;
        const clean = row.cloneNode(true);
        clean.querySelectorAll("select,textarea,input,option").forEach(el => el.remove());
        const title = row.matches(".nvidia-choices") ? [...row.querySelectorAll(".segments:not(.hidden) button")].map(b => b.textContent).join(" · ") :
          clean.textContent.trim().replace(/\s+/g," ");
        if (!title) continue;
        const group = row.closest("fieldset")?.querySelector("legend")?.textContent || "";
        const path = [section, group !== title && group].filter(Boolean).join("  /  ");
        const tags = row.querySelector("[name]")?.name || row.querySelector("[data-mirror]")?.dataset.mirror || "";
        const choices = [...row.querySelectorAll("select:not(#mic-select):not(#es-voice) option:not([data-raw])")]
          .filter(o => !o.parentElement.id || o.parentElement.id === "lang-select").map(o => o.textContent).join(" ");
        const haystack = normalize([path, title, choices, tags.startsWith("_secrets.") ? "API" : tags].join(" "));
        if (!words.every(word => haystack.includes(word))) continue;
        const button = document.createElement("button");
        button.type = "button";
        const where = document.createElement("small");
        where.textContent = path;
        button.append(where, document.createTextNode(title));
        button.onclick = () => reveal(row);
        results.append(button);
      }
    }
    if (!results.childElementCount) results.textContent = "Ничего не найдено. Попробуйте другое слово.";
  }
  find.oninput = draw;
  form.addEventListener("keydown", e => {
    if (e.isComposing) return;
    if (e.key === "Escape" && find.value) {
      e.preventDefault(); reset(); find.focus(); return;
    }
    if (e.target !== find && !results.contains(e.target)) return;
    if (e.key === "Enter" && e.target === find) {
      e.preventDefault(); results.querySelector("button")?.click();
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const down = e.key === "ArrowDown";
      const next = e.target === find ? results.querySelector("button") :
        down ? e.target.nextElementSibling : e.target.previousElementSibling;
      (next || find).focus();
    }
  });
  return {reset, reveal, focus: () => {find.focus(); find.select();}};
}

export function confirmLeave(dialog) {
  if (dialog.open) return Promise.resolve("cancel");
  return new Promise(resolve => {
    dialog.returnValue = "cancel";
    dialog.addEventListener("close", () => resolve(dialog.returnValue), {once:true});
    dialog.showModal();
  });
}
