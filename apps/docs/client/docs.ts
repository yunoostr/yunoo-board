// What the docs do in the browser. Blume swaps pages in place and runs this file once per visit, so
// every listener is on the document and looks up what it needs when it is called.
import { movedTo } from "../moved.ts";
import { type Part, search } from "../search.ts";

const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector);
const dialog = () => find<HTMLDialogElement>("[data-search]");
const field = () => find<HTMLInputElement>("[data-search] input");
/** "/docs", in front of every address of the site. */
const base = () => dialog()?.dataset.base ?? "";

let loading: Promise<Part[]> | undefined;

function load() {
  loading ??= fetch(`${base()}/search-parts.json`).then((response) => {
    if (!response.ok) throw new Error(String(response.status));
    return response.json() as Promise<Part[]>;
  });
  // The next word typed tries again.
  loading.catch(() => {
    loading = undefined;
  });
  return loading;
}

const options = () =>
  [...(dialog()?.querySelectorAll<HTMLAnchorElement>("[role=option]") ?? [])].filter(
    (option) => option.offsetParent !== null,
  );
const isChosen = (option: Element) => option.getAttribute("aria-selected") === "true";

function choose(option: HTMLAnchorElement | undefined) {
  for (const [index, other] of options().entries()) {
    other.id = `option-${index}`;
    other.setAttribute("aria-selected", String(other === option));
  }
  field()?.setAttribute("aria-activedescendant", option?.id ?? "");
  option?.scrollIntoView({ block: "nearest" });
}

function openSearch() {
  const box = dialog();
  if (!box || box.open) return;
  box.showModal();
  field()?.select();
  void answer();
}

// What was typed and what the docs say only ever enter the page as text.
const element = (tag: string, className: string, ...content: (string | Node)[]) => {
  const result = document.createElement(tag);
  result.className = className;
  result.append(...content);
  return result;
};

function resultRow({ part, passage }: ReturnType<typeof search>[number]) {
  const row = document.createElement("a");
  row.setAttribute("role", "option");
  row.tabIndex = -1;
  row.href = `${base()}/${part.slug}${part.id && `#${part.id}`}`;
  const where = part.question && part.id ? `${part.page} › ${part.heading}` : part.page;
  row.append(
    element("span", "title", part.question ?? part.heading),
    element("span", "where", part.question || part.id ? where : ""),
    element(
      "span",
      "text",
      ...passage.map(({ piece, hit }) => (hit ? element("mark", "", piece) : piece)),
    ),
  );
  return row;
}

async function answer() {
  const typed = () => field()?.value.trim() ?? "";
  const query = typed();
  let results: ReturnType<typeof search> = [];
  let none = "";
  if (query) {
    try {
      results = search(await load(), query);
      if (results.length === 0) {
        none = `Nothing about "${query}". Try one word, such as "bot" or "approval".`;
      }
    } catch {
      none = "The search did not load. Check your connection, then type again.";
    }
  }
  // Something else was typed in the meantime: its own answer is coming.
  if (query !== typed()) return;
  const empty = find("[data-empty]");
  const message = find("[data-none]");
  if (!empty || !message) return;
  empty.hidden = query !== "";
  message.textContent = none;
  find("[data-results]")?.replaceChildren(...results.map(resultRow));
  choose(options()[0]);
}

async function copyPage(button: HTMLElement) {
  const label = button.querySelector("[data-label]");
  if (!label || button.dataset.said !== undefined) return;
  const name = label.textContent;
  button.dataset.said = "";
  try {
    const response = await fetch(button.dataset.copyPage ?? "");
    if (!response.ok) throw new Error(String(response.status));
    await navigator.clipboard.writeText(await response.text());
    button.dataset.said = "copied";
    label.textContent = "Copied";
  } catch {
    label.textContent = "Not copied";
  }
  setTimeout(() => {
    label.textContent = name;
    delete button.dataset.said;
  }, 1800);
}

function toggleTheme() {
  const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = theme;
  try {
    // Blume reads it before the next page is drawn.
    localStorage.setItem("blume-theme", theme);
  } catch {
    // Storage is blocked: the choice holds for this visit.
  }
}

const openMenus = () =>
  document.querySelectorAll<HTMLDetailsElement>("details:is(.menu, .parts)[open]");

// A link to one of the last parts cannot bring it to the top: until the reader scrolls, the part
// they asked for is the one they read.
let scrolledByHand = false;

function markPart() {
  document.documentElement.toggleAttribute("data-reading", scrollY > 48);
  const headings = [
    ...document.querySelectorAll<HTMLElement>("#blume-content .prose :is(h2, h3)[id]"),
  ];
  const atEnd = scrollY > 0 && innerHeight + scrollY >= document.body.scrollHeight - 2;
  const asked = scrolledByHand
    ? undefined
    : headings.find((heading) => `#${heading.id}` === location.hash);
  const current =
    asked ??
    (atEnd
      ? headings.at(-1)
      : headings.findLast((heading) => heading.getBoundingClientRect().top <= 80));
  for (const link of document.querySelectorAll<HTMLAnchorElement>("[data-parts] a")) {
    if (current && link.hash === `#${current.id}`) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
  const part = find("[data-part]");
  const name = scrollY > 120 && current ? current.textContent : part?.dataset.top;
  if (part && name && part.textContent !== name) part.textContent = name;
}

function arrive() {
  const id = location.hash.slice(1);
  const route = location.pathname.slice(base().length).replace(/\/$/, "") || "/";
  const moved = id && !document.getElementById(id) ? movedTo(route, id) : undefined;
  if (moved) location.replace(base() + moved);
  scrolledByHand = false;
  markPart();
}

document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) return;
  const { target } = event;
  const copy = target.closest<HTMLElement>("[data-copy-page]");
  if (copy) void copyPage(copy);
  if (target.closest("[data-theme-toggle]")) toggleTheme();
  if (target.closest("[data-search-open]")) openSearch();
  // A click on the dialog itself is a click on the veil around it.
  if (target.matches("[data-search]") || target.closest("[data-search-close], [data-search] a")) {
    dialog()?.close();
  }
  for (const menu of openMenus()) {
    if (!menu.contains(target) || target.closest("a")) menu.open = false;
  }
});

document.addEventListener("input", (event) => {
  if (event.target === field()) void answer();
});

document.addEventListener("pointermove", (event) => {
  if (!(event.target instanceof Element)) return;
  const option = event.target.closest<HTMLAnchorElement>("[data-search] [role=option]");
  if (option && !isChosen(option)) choose(option);
});

document.addEventListener("keydown", (event) => {
  const box = dialog();
  const command = (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey;
  const isTyping =
    event.target instanceof Element &&
    event.target.closest("input, textarea, [contenteditable]") !== null;
  if (event.key === "k" && command) {
    event.preventDefault();
    if (box?.open) box.close();
    else openSearch();
  } else if (event.key === "/" && !command && !isTyping) {
    event.preventDefault();
    openSearch();
  } else if (box?.open) {
    if (event.target !== field() || event.isComposing) return;
    const list = options();
    const at = list.findIndex(isChosen);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const to = at + (event.key === "ArrowDown" ? 1 : -1);
      choose(list[Math.max(0, Math.min(list.length - 1, to))]);
    } else if (event.key === "Enter") {
      event.preventDefault();
      list[at]?.click();
    }
  } else if (event.key === "Escape") {
    for (const menu of openMenus()) {
      menu.open = false;
      menu.querySelector("summary")?.focus();
    }
  }
});

for (const gesture of ["wheel", "touchmove", "keydown"]) {
  document.addEventListener(
    gesture,
    () => {
      scrolledByHand = true;
    },
    { passive: true },
  );
}
document.addEventListener("scroll", markPart, { passive: true });
document.addEventListener("astro:after-swap", markPart);
document.addEventListener("astro:page-load", arrive);
addEventListener("hashchange", arrive);
arrive();
