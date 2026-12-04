"use strict";

(() => {
  const postSelector = 'article[data-testid="tweet"] [data-testid="tweetText"]';

  const views = new Map();
  const styles = document.createElement("style");
  styles.textContent = `
    :host {
      display: block;
      min-inline-size: 0;
      margin-block: 2px 0;
      line-height: 1.35;
      --accent: var(--x-linguo-accent, #1d9bf0);
      --muted: var(--x-linguo-muted, color-mix(in srgb, currentColor 74%, transparent));
      --divider: color-mix(in srgb, currentColor 17%, transparent);
      --label-size: var(--x-linguo-label-size, .875em);
    }
    button {
      appearance: none;
      font: inherit;
      color: inherit;
      background: transparent;
      border: 0;
      cursor: pointer;
    }
    button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    .controls { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 12px; }
    .controls > button, .hint-summary, section > button {
      padding: 2px 0;
      font-size: var(--label-size);
      line-height: 1.4;
      color: var(--accent);
    }
    .controls > button:hover, section > button:hover { text-decoration: underline; }
    section {
      margin-block: 4px 6px;
      font-size: var(--label-size);
      color: var(--muted);
      overflow-wrap: anywhere;
    }
    section:empty { display: none; }
    section > button { font-size: inherit; }
    .hint-summary { display: inline-block; color: var(--muted); }
    .translation { margin-block: 4px 6px; white-space: pre-wrap; overflow-wrap: anywhere; }
    .controls > button[aria-busy="true"] { text-decoration: underline dotted; text-underline-offset: .15em; }
    @media (prefers-reduced-motion: no-preference) and (forced-colors: none) {
      .controls > button[aria-busy="true"] {
        background-image: linear-gradient(105deg, var(--accent) 35%, color-mix(in srgb, var(--accent) 25%, #e2f5ff) 50%, var(--accent) 65%);
        background-size: 260% 100%;
        background-clip: text;
        color: transparent;
        text-decoration: none;
        animation: hints-shimmer 1.4s ease-in-out infinite;
      }
    }
    @keyframes hints-shimmer {
      from { background-position: 100% 50%; }
      to { background-position: 0% 50%; }
    }
    .terms:not(:focus-within) {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    .terms button { padding: 2px 6px; font-size: var(--label-size); }
    .tip {
      position: fixed;
      inset: auto;
      margin: 0;
      box-sizing: border-box;
      inline-size: max-content;
      max-inline-size: min(18rem, calc(100vw - 16px));
      max-block-size: calc(100vh - 16px);
      overflow: auto;
      overflow-wrap: anywhere;
      padding: 10px 14px;
      color: inherit;
      font: inherit;
      line-height: 1.35;
      background: var(--surface, Canvas);
      border: 1px solid var(--divider);
      border-radius: 12px;
      box-shadow: 0 3px 14px rgb(15 20 25 / 20%);
    }
    .tip strong { display: block; font-weight: 700; }
    @media (forced-colors: active) {
      .controls > button, section > button { color: LinkText; }
      button:focus-visible { outline-color: Highlight; }
      .tip { background: Canvas; color: CanvasText; border-color: GrayText; }
    }
  `;

  // Sample the feed once so posts without links can share X's accent color.
  function syncTheme() {
    const accent = document.querySelector(
      'article [data-testid="tweet-text-show-more-link"], article [data-testid="translateTweet"]'
    ) || document.querySelector(postSelector + " a[href]");
    const timestamp = document.querySelector('article[data-testid="tweet"] time');
    const meta = timestamp && getComputedStyle(timestamp);
    const rootStyle = document.documentElement.style;
    for (const [name, value] of [
      ["--x-linguo-accent", accent ? getComputedStyle(accent).color : rootStyle.getPropertyValue("--x-linguo-accent")],
      ["--x-linguo-muted", meta?.color || ""],
      ["--x-linguo-label-size", meta?.fontSize || ""]
    ]) {
      if (rootStyle.getPropertyValue(name) !== value) rootStyle.setProperty(name, value);
    }
  }

  // Use document ranges to highlight phrases across spans without rewriting X's text or links.
  function snapshot(element) {
    let text = "";
    const anchors = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node instanceof Text) {
        anchors.push({ node, start: text.length });
        text += node.data;
      } else if (node instanceof HTMLBRElement) text += "\n";
      else if (node instanceof HTMLImageElement) text += node.alt;
    }
    return { text, anchors };
  }

  function locate(snap, hint) {
    const start = snap.text.indexOf(hint.quote);
    const end = start + hint.quote.length;
    const anchorAt = (offset) => snap.anchors.find(a => a.start <= offset && offset < a.start + a.node.length);
    const first = anchorAt(start);
    const last = anchorAt(end - 1);
    if (!first || !last) return;
    const range = document.createRange();
    range.setStart(first.node, start - first.start);
    range.setEnd(last.node, end - last.start);
    return range;
  }

  function paint() {
    if (typeof Highlight === "undefined" || !CSS.highlights) return;
    const phrases = new Highlight();
    const selected = new Highlight();
    for (const view of views.values()) {
      for (const [hint, range] of view.ranges) {
        phrases.add(range);
        if (hint === view.active()) selected.add(range);
      }
    }
    CSS.highlights.set("x-linguo-phrases", phrases);
    CSS.highlights.set("x-linguo-selected", selected);
  }

  function button(label, click) {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = label;
    el.addEventListener("click", click);
    return el;
  }

  function postRequest(control, status, samePost, getMessage, showResult) {
    let sequence = 0;
    async function load() {
      const token = ++sequence;
      const current = () => token === sequence && samePost();
      control.setAttribute("aria-busy", "true");
      status.replaceChildren();
      try {
        const result = await browser.runtime.sendMessage(getMessage());
        if (!current()) return;
        if (!result.ok) {
          status.textContent = result.message + " ";
          status.append(result.needsKey
            ? button("Settings", () => void browser.runtime.sendMessage({ type: "options" }))
            : button("Try again", () => void load()));
          return;
        }
        showResult(result);
      } catch {
        if (current()) status.textContent = "X Linguo is unavailable. Reload the page.";
      } finally {
        if (token === sequence) control.removeAttribute("aria-busy");
      }
    }
    return {
      load,
      cancel() {
        sequence++;
        control.removeAttribute("aria-busy");
      }
    };
  }

  let dismissActive;

  function mount(post, snap, withHints) {
    const host = document.createElement("div");
    host.dataset.xLinguo = "";
    host.lang = "en";
    const root = host.attachShadow({ mode: "closed" });
    const controls = document.createElement("div");
    controls.className = "controls";
    const status = document.createElement("section");
    status.setAttribute("role", "status");
    const translationStatus = document.createElement("section");
    translationStatus.setAttribute("role", "status");
    const translation = document.createElement("div");
    translation.id = "post-translation";
    translation.className = "translation";
    translation.dir = "auto";
    translation.hidden = true;
    translation.setAttribute("aria-live", "polite");
    const terms = document.createElement("div");
    terms.className = "terms";
    const tip = document.createElement("aside");
    tip.className = "tip";
    tip.popover = "manual";
    tip.setAttribute("role", "tooltip");
    let hints = [];
    let previousHints = [];
    const ranges = new Map();
    let active;
    let fragment = 0;
    let closeTimer;
    const summary = document.createElement("span");
    summary.className = "hint-summary";
    summary.lang = "en";
    summary.tabIndex = -1;
    const toggle = button("Language hints", () => {
      if (toggle.hasAttribute("aria-busy")) hintRequest.cancel();
      else void hintRequest.load();
    });
    toggle.lang = "en";
    toggle.className = "link";
    const hintRequest = postRequest(toggle, status, samePost,
      () => ({ type: "hints", post: snap.text, previousHints }),
      result => {
        snap = snapshot(post);
        tip.lang = result.language || "";
        reveal(result.hints || []);
      });
    const translate = button("Translate post", () => {
      if (translate.hasAttribute("aria-busy")) translationRequest.cancel();
      else if (translation.textContent) setTranslationVisible(translation.hidden);
      else void translationRequest.load();
    });
    translate.className = "translate";
    translate.lang = "en";
    translate.setAttribute("aria-controls", translation.id);
    translate.setAttribute("aria-expanded", "false");
    const translationRequest = postRequest(translate, translationStatus, samePost,
      () => ({ type: "translation", post: snap.text }),
      result => {
        translation.lang = result.language;
        setTranslationVisible(true);
        translation.textContent = result.translation;
      });
    for (const event of ["click", "pointerdown", "keydown"]) root.addEventListener(event, e => e.stopPropagation());
    if (withHints) controls.append(toggle);
    controls.append(translate);
    root.append(styles.cloneNode(true), controls, terms, status, translationStatus, translation, tip);
    post.after(host);

    function syncTextStyle() {
      const source = getComputedStyle(post);
      for (const key of ["fontFamily", "fontSize", "color", "letterSpacing"]) {
        if (host.style[key] !== source[key]) host.style[key] = source[key];
      }
      const surface = [document.body, document.documentElement].map(el => getComputedStyle(el).backgroundColor)
        .find(color => color && color !== "rgba(0, 0, 0, 0)" && color !== "transparent");
      host.style.setProperty("--surface", surface || "Canvas");
    }
    syncTextStyle();

    function anchor(next) {
      snap = next;
      ranges.clear();
      for (const hint of hints) {
        const range = locate(snap, hint);
        if (range) ranges.set(hint, range);
      }
    }
    function position(rect) {
      const box = tip.getBoundingClientRect();
      const left = Math.min(rect.left + (rect.width - box.width) / 2, innerWidth - box.width - 8);
      const above = rect.top - box.height - 5;
      const top = above >= 8 ? above : Math.min(rect.bottom + 5, innerHeight - box.height - 8);
      tip.style.left = Math.max(8, left) + "px";
      tip.style.top = Math.max(8, top) + "px";
    }
    function keepOpen() {
      window.clearTimeout(closeTimer);
      closeTimer = undefined;
    }
    function hideTip() {
      keepOpen();
      if (!active) return;
      active = undefined;
      tip.hidePopover();
      tip.replaceChildren();
      dismissActive = undefined;
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", hideTip);
      document.removeEventListener("keydown", onEscape, true);
      document.removeEventListener("pointerdown", onOutside, true);
      paint();
    }
    function onScroll(e) {
      if (e.target !== host && e.target !== tip) hideTip();
    }
    function onEscape(e) {
      if (e.key !== "Escape") return;
      hideTip();
      e.stopPropagation();
    }
    function onOutside(e) {
      if (e.target !== host && !post.contains(e.target)) hideTip();
    }
    function leave() {
      if (!active || closeTimer !== undefined) return;
      closeTimer = window.setTimeout(() => {
        closeTimer = undefined;
        if (!tip.contains(root.activeElement)) hideTip();
      }, 160);
    }
    function show(hint, rect, line) {
      keepOpen();
      if (active === hint && fragment === line) return;
      fragment = line;
      if (active !== hint) {
        dismissActive?.();
        active = hint;
        dismissActive = hideTip;
        const phrase = document.createElement("strong");
        phrase.lang = "en";
        phrase.textContent = hint.quote;
        tip.replaceChildren(phrase, hint.translation);
        tip.showPopover();
        window.addEventListener("scroll", onScroll, true);
        window.addEventListener("resize", hideTip);
        document.addEventListener("keydown", onEscape, true);
        document.addEventListener("pointerdown", onOutside, true);
        paint();
      }
      position(rect);
    }
    function refreshTerms() {
      anchor(snap);
      terms.replaceChildren();
      for (const hint of ranges.keys()) {
        const reveal = () => {
          const range = ranges.get(hint);
          if (range) show(hint, range.getClientRects()[0] || range.getBoundingClientRect(), 0);
        };
        const target = button(hint.quote, reveal);
        target.lang = "en";
        target.setAttribute("aria-description", hint.translation);
        target.addEventListener("focus", reveal);
        terms.append(target);
      }
      paint();
    }
    function setTranslationVisible(visible) {
      translation.hidden = !visible;
      if (visible) translate.textContent = "Hide translation";
      else translate.textContent = translation.textContent ? "Show translation" : "Translate post";
      translate.setAttribute("aria-expanded", String(visible));
    }
    function reset() {
      hintRequest.cancel();
      translationRequest.cancel();
      hideTip();
      toggle.textContent = "Language hints";
      summary.replaceWith(toggle);
      status.replaceChildren();
      translationStatus.replaceChildren();
      translation.replaceChildren();
      setTranslationVisible(false);
      terms.replaceChildren();
      hints = [];
      previousHints = [];
      ranges.clear();
    }
    function samePost() {
      return post.isConnected && snapshot(post).text === snap.text;
    }
    function reveal(batch) {
      if (!batch.length) {
        const hadFocus = root.activeElement === toggle;
        summary.textContent = hints.length ? "All hints shown" : "No hints for this post";
        toggle.replaceWith(summary);
        if (hadFocus) summary.focus();
        return;
      }
      previousHints = previousHints.concat(batch);
      toggle.textContent = "More language hints";
      const visible = batch.filter(hint => locate(snap, hint));
      if (!visible.length) return;
      hints.push(...visible);
      refreshTerms();
    }
    function hit(e) {
      for (const [hint, range] of ranges) {
        const rects = Array.from(range.getClientRects());
        const line = rects.findIndex(r => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom);
        if (line >= 0) return { hint, rect: rects[line], line };
      }
    }
    function onMove(e) {
      if (e.pointerType === "touch" || e.buttons) return;
      const match = hit(e);
      if (match) show(match.hint, match.rect, match.line);
      else if (active) leave();
    }
    function onPostClick(e) {
      if (e.target.closest("a") || !document.getSelection()?.isCollapsed) return;
      const match = hit(e);
      if (!match) return;
      e.stopPropagation();
      e.preventDefault();
      show(match.hint, match.rect, match.line);
    }
    if (withHints) {
      post.addEventListener("pointermove", onMove);
      post.addEventListener("pointerleave", leave);
      post.addEventListener("click", onPostClick, true);
    }
    tip.addEventListener("pointerenter", keepOpen);
    tip.addEventListener("pointerleave", leave);
    root.addEventListener("focusout", () => queueMicrotask(() => {
      if (active && !terms.contains(root.activeElement) && !tip.contains(root.activeElement)) hideTip();
    }));
    return {
      withHints, ranges, syncTextStyle, reset, active: () => active,
      update(next) {
        if (next.text !== snap.text) reset();
        anchor(next);
        if (post.nextElementSibling !== host) post.after(host);
        if (active) {
          const rect = ranges.get(active)?.getClientRects()[fragment];
          if (rect) position(rect);
          else hideTip();
        }
      },
      dispose() {
        hintRequest.cancel();
        translationRequest.cancel();
        hideTip();
        post.removeEventListener("pointermove", onMove);
        post.removeEventListener("pointerleave", leave);
        post.removeEventListener("click", onPostClick, true);
        host.remove();
      }
    };
  }

  function scan(refreshTextStyles = false) {
    syncTheme();
    const present = new Set();
    for (const post of document.querySelectorAll(postSelector)) {
      const snap = snapshot(post);
      if (!/\p{L}/u.test(snap.text)) continue;
      const lang = post.lang.toLowerCase();
      const withHints = (!lang || lang === "und" || lang.split("-")[0] === "en") && /[a-z]{2}/i.test(snap.text);
      present.add(post);
      const view = views.get(post);
      if (view?.withHints === withHints) {
        view.update(snap);
        if (refreshTextStyles) view.syncTextStyle();
      } else {
        view?.dispose();
        views.set(post, mount(post, snap, withHints));
      }
    }
    for (const [post, view] of views) {
      if (present.has(post)) continue;
      views.delete(post);
      view.dispose();
    }
    paint();
  }

  let scheduled = false;
  let textStylesDirty = false;
  function schedule(refreshTextStyles) {
    textStylesDirty ||= refreshTextStyles;
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      scan(textStylesDirty);
      textStylesDirty = false;
    });
  }
  new MutationObserver(records => {
    const updateTheme = records.some(({ attributeName, target }) => {
      if (attributeName === "data-theme") return true;
      if (attributeName !== "class" && attributeName !== "style") return false;
      return target === document.documentElement || target === document.body || target.matches(
        '[data-testid="tweetText"], article time, article [data-testid="tweetText"] a, ' +
        '[data-testid="tweet-text-show-more-link"], [data-testid="translateTweet"]'
      );
    });
    if (updateTheme || records.some(({ attributeName }) => attributeName !== "class" && attributeName !== "style")) {
      schedule(updateTheme);
    }
  }).observe(document.documentElement, {
    childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ["lang", "data-testid", "class", "style", "data-theme"]
  });
  browser.storage.onChanged.addListener((changes, area) => {
    const change = changes.targetLanguage;
    if (area !== "local" || !change || change.oldValue === change.newValue) return;
    for (const view of views.values()) view.reset();
    paint();
  });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => schedule(true));
  scan();
})();
