// Dropdowns open a HUD-styled list instead of the operating system menu.
// The native <select> stays the source of truth (labels, values, change events);
// only its pop-up is replaced for mouse and keyboard. Touch keeps the native picker.
let panel = null;
let owner = null;
let items = [];
let active = -1;
let typed = "";
let typedAt = 0;

function build() {
  panel = document.createElement("div");
  panel.className = "hudListbox glass";
  panel.hidden = true;
  panel.innerHTML = '<input type="search" class="hudListSearch" placeholder="Search" aria-label="Search" hidden><ul role="listbox" class="hudListItems" tabindex="-1"></ul>';
  document.body.append(panel);
  panel.querySelector("input").addEventListener("input", () => fill(panel.querySelector("input").value));
  panel.addEventListener("keydown", keys);
  panel.addEventListener("mousedown", (e) => {
    if (e.target.tagName !== "INPUT") e.preventDefault();
  });
}

function fill(query = "") {
  const list = panel.querySelector("ul");
  const q = query.trim().toLowerCase();
  list.replaceChildren();
  items = [];
  const add = (option, group) => {
    if (option.hidden || (q && !option.text.toLowerCase().includes(q))) return;
    if (group && group !== add.last) {
      const heading = document.createElement("li");
      heading.className = "hudListGroup";
      heading.setAttribute("role", "presentation");
      heading.textContent = group;
      list.append(heading);
      add.last = group;
    }
    const li = document.createElement("li");
    li.className = "hudListItem";
    li.id = "hud-opt-" + items.length;
    li.setAttribute("role", "option");
    li.textContent = option.text;
    li.title = option.text;
    li.setAttribute("aria-selected", String(option.selected));
    if (option.disabled) li.setAttribute("aria-disabled", "true");
    const k = items.length;
    li.addEventListener("mousemove", () => active !== k && setActive(k));
    li.addEventListener("click", () => choose(k));
    items.push({ li, option });
    list.append(li);
  };
  add.last = null;
  for (const child of owner.children) {
    if (child.tagName === "OPTGROUP") for (const option of child.children) add(option, child.label);
    else add(child, null);
  }
  if (!items.length) {
    const none = document.createElement("li");
    none.className = "hudListGroup";
    none.textContent = "No matches";
    list.append(none);
  }
  setActive(Math.max(0, items.findIndex((i) => i.option.selected)));
}

function setActive(k) {
  if (!items.length) return;
  active = Math.max(0, Math.min(items.length - 1, k));
  items.forEach((item, j) => item.li.classList.toggle("active", j === active));
  items[active].li.scrollIntoView({ block: "nearest" });
  panel.querySelector("ul").setAttribute("aria-activedescendant", items[active].li.id);
}

function place() {
  const r = owner.getBoundingClientRect();
  const width = Math.max(r.width, 200);
  panel.style.minWidth = width + "px";
  panel.style.maxWidth = Math.max(width, 360) + "px";
  panel.style.left = Math.max(8, Math.min(r.left, innerWidth - width - 8)) + "px";
  const below = innerHeight - r.bottom;
  const up = below < 260 && r.top > below;
  panel.style.top = up ? "auto" : r.bottom + 6 + "px";
  panel.style.bottom = up ? innerHeight - r.top + 6 + "px" : "auto";
  panel.style.maxHeight = Math.min(380, (up ? r.top : below) - 16) + "px";
  panel.classList.toggle("up", up);
}

export function closeList(refocus = true) {
  if (!owner) return;
  const select = owner;
  owner = null;
  panel.hidden = true;
  select.setAttribute("aria-expanded", "false");
  if (refocus) select.focus({ preventScroll: true });
}

function open(select) {
  if (!panel) build();
  if (owner === select) return closeList();
  closeList(false);
  owner = select;
  select.setAttribute("aria-expanded", "true");
  const search = panel.querySelector("input");
  search.hidden = select.options.length <= 14;
  search.value = "";
  fill();
  panel.hidden = false;
  place();
  (search.hidden ? panel.querySelector("ul") : search).focus({ preventScroll: true });
}

function choose(k) {
  const item = items[k];
  if (!item || item.option.disabled) return;
  const select = owner;
  const changed = select.value !== item.option.value || !item.option.selected;
  item.option.selected = true;
  closeList();
  if (changed) {
    select.dispatchEvent(new Event("input", { bubbles: true }));
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }
}

function keys(e) {
  if (!owner) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    setActive(active + (e.key === "ArrowDown" ? 1 : -1));
  } else if (e.key === "Home" || e.key === "End") {
    if (e.target.tagName === "INPUT") return;
    e.preventDefault();
    setActive(e.key === "Home" ? 0 : items.length - 1);
  } else if (e.key === "Enter") {
    e.preventDefault();
    choose(active);
  } else if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    closeList();
  } else if (e.key === "Tab") {
    closeList(false);
  } else if (e.key.length === 1 && e.target.tagName !== "INPUT") {
    // Type-ahead: jump to the first option that starts with the typed letters.
    typed = Date.now() - typedAt > 700 ? e.key.toLowerCase() : typed + e.key.toLowerCase();
    typedAt = Date.now();
    const k = items.findIndex((i) => i.option.text.toLowerCase().startsWith(typed));
    if (k >= 0) setActive(k);
  }
}

function enhance(select) {
  if (select.dataset.hudList || select.multiple || select.size > 1 || select.closest("dialog")) return;
  select.dataset.hudList = "1";
  select.setAttribute("aria-haspopup", "listbox");
  select.setAttribute("aria-expanded", "false");
  select.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch" || e.button !== 0 || select.disabled) return;
    e.preventDefault();
    select.focus({ preventScroll: true });
    open(select);
  });
  select.addEventListener("mousedown", (e) => {
    if (!select.disabled && e.button === 0 && !matchMedia("(pointer: coarse)").matches) e.preventDefault();
  });
  select.addEventListener("keydown", (e) => {
    if (select.disabled) return;
    if (e.key === " " || e.key === "Enter" || ((e.key === "ArrowDown" || e.key === "ArrowUp") && (e.altKey || owner !== select))) {
      e.preventDefault();
      open(select);
    }
  });
}

export function enhanceSelects(root = document) {
  for (const select of root.querySelectorAll("select")) enhance(select);
}

enhanceSelects();
new MutationObserver((records) => {
  for (const record of records)
    for (const node of record.addedNodes)
      if (node.nodeType === 1) node.tagName === "SELECT" ? enhance(node) : enhanceSelects(node);
}).observe(document.body, { childList: true, subtree: true });

document.addEventListener(
  "pointerdown",
  (e) => {
    if (owner && !panel.contains(e.target) && e.target !== owner) closeList(false);
  },
  true,
);
addEventListener("resize", () => closeList(false));
addEventListener(
  "scroll",
  (e) => {
    if (owner && !panel.contains(e.target)) closeList(false);
  },
  true,
);
