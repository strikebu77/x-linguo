import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setImmediate, setTimeout } from "node:timers/promises";
import { test } from "node:test";
import vm from "node:vm";

const script = name => readFile(new URL("../extension/" + name, import.meta.url), "utf8");
const post = "We almost called off the launch, but the team pulled it off.";
const examples = [
  { quote: "called off", lemma: "call off", sense: "cancel", translation: "отменили" },
  { quote: "pulled it off", lemma: "pull off", sense: "succeed", translation: "справились" }
];
const quotes = hints => Array.from(hints, hint => hint.quote);
const requestInput = body => JSON.parse(body.messages[1].content);
const modelReply = data => Response.json({ choices: [{ message: { content: JSON.stringify(data) } }] });
const answer = hints => modelReply({ hints });
const translated = translation => modelReply({ translation });

function localStorage(initialValues) {
  const data = { ...initialValues };
  const listeners = new Set();
  return {
    data,
    storage: {
      local: {
        async get(keys) {
          return Object.fromEntries(keys.filter(key => Object.hasOwn(data, key)).map(key => [key, data[key]]));
        },
        async set(values) {
          const changes = Object.fromEntries(Object.entries(values).map(([key, newValue]) =>
            [key, { oldValue: data[key], newValue }]));
          Object.assign(data, values);
          for (const listener of listeners) listener(changes, "local");
        }
      },
      onChanged: { addListener: listener => listeners.add(listener) }
    }
  };
}

async function setup(fetch, settings) {
  const { storage } = localStorage(settings);
  let handler;
  const browser = {
    storage,
    action: { onClicked: { addListener() {} } },
    runtime: { onMessage: { addListener(fn) { handler = fn; } }, sendMessage: message => handler(message) }
  };
  const context = vm.createContext({ browser, fetch, AbortSignal });
  const manifest = JSON.parse(await script("manifest.json"));
  for (const file of manifest.background.scripts) vm.runInContext(await script(file), context);
  return {
    browser,
    hints: (message = {}) => browser.runtime.sendMessage({ type: "hints", post, previousHints: [], ...message })
  };
}

test("background authenticates each new hint request and uses default settings", async () => {
  const requests = [];
  const app = await setup((url, options) => {
    requests.push({ url, options });
    return answer(examples);
  }, {
    apiKey: "fixture",
    'word:["call off","cancel"]': { hint: examples[0], status: "known", example: post }
  });

  const results = await Promise.all([app.hints(), app.hints()]);
  assert.equal(requests.length, 2);
  for (const { url, options } of requests) {
    assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(options.method, "POST");
    assert.equal(new Headers(options.headers).get("Authorization"), "Bearer fixture");
    const body = JSON.parse(options.body);
    assert.equal(body.model, "google/gemini-4-neon");
    assert.equal(body.reasoning?.effort, "medium");
    assert.equal(body.response_format.type, "json_schema");
    assert.match(body.messages[0].content, /Use Russian as the target language/);
    assert.deepEqual(requestInput(body), { post, level: "B1", previousHints: [] });
  }
  for (const result of results) assert.deepEqual(quotes(result.hints), quotes(examples));
});

test("background returns all valid first-pass hints and caps follow-up batches", async () => {
  const text = post + " They canceled the demo, wrapped up, and headed out. We caught up, sorted it out, made do, and moved on.";
  const invented = { quote: "made up", lemma: "make up", sense: "invent", translation: "придумали" };
  const partial = { quote: "called", lemma: "call", sense: "name", translation: "назвали" };
  const duplicate = { quote: "canceled", lemma: " Call off ", sense: "CANCEL", translation: "отменили" };
  const overlap = { quote: "it off", lemma: "off", sense: "away", translation: "прочь" };
  const wrap = { quote: "wrapped up", lemma: "wrap up", sense: "finish", translation: "закончили" };
  const next = { quote: "headed out", lemma: "head out", sense: "leave", translation: "ушли" };
  const followUp = [
    { quote: "caught up", lemma: "catch up", sense: "exchange updates", translation: "обменялись новостями" },
    { quote: "sorted it out", lemma: "sort out", sense: "resolve", translation: "разобрались" },
    { quote: "made do", lemma: "make do", sense: "manage with what is available", translation: "обошлись тем, что было" },
    { quote: "moved on", lemma: "move on", sense: "continue with something else", translation: "двинулись дальше" }
  ];
  const replies = [
    [invented, partial, ...examples, duplicate, wrap, next],
    [duplicate, overlap, ...followUp],
    [overlap]
  ];
  const prompts = [];
  const app = await setup((_url, { body }) => {
    prompts.push(JSON.parse(body).messages[0].content);
    return answer(replies.shift());
  }, { apiKey: "fixture" });

  const first = await app.hints({ post: text });
  assert.equal(first.ok, true, first.message);
  assert.deepEqual(quotes(first.hints), ["called off", "pulled it off", "wrapped up", "headed out"]);
  assert.match(prompts[0], /return all expressions important for understanding/);
  assert.doesNotMatch(prompts[0], /up to \d+ new hints/);
  const second = await app.hints({ post: text, previousHints: first.hints });
  assert.equal(second.ok, true, second.message);
  assert.deepEqual(quotes(second.hints), ["caught up", "sorted it out", "made do"]);
  assert.match(prompts[1], /Return up to 3 new hints/);
  const blocked = await app.hints({ post: text, previousHints: first.hints });
  assert.equal(blocked.ok, false);
  assert.match(blocked.message, /no new expressions/);
});

test("background handles a missing key, a rejected key and retry", async () => {
  let calls = 0;
  const app = await setup(() => ++calls === 1 ? new Response("", { status: 401 }) : answer(examples));
  assert.equal((await app.hints()).needsKey, true);
  assert.equal(calls, 0);

  await app.browser.storage.local.set({ apiKey: "fixture" });
  const rejected = await app.hints();
  assert.equal(rejected.ok, false);
  assert.match(rejected.message, /Check your OpenRouter API key/);
  assert.equal((await app.hints()).ok, true);
  assert.equal(calls, 2);
});

test("background applies explicit settings, automatic effort and invalid-value defaults", async () => {
  const requests = [];
  const app = await setup((_url, { body }) => {
    const request = JSON.parse(body);
    requests.push({ model: request.model, reasoning: request.reasoning, level: requestInput(request).level });
    return answer(examples);
  }, { apiKey: "fixture", level: "B2" });
  const explicit = { model: "openai/gpt-6.2-sol", effort: "high" };
  const automatic = { model: "anthropic/claude-sonnet-5.5", effort: "auto" };
  for (const settings of [explicit, automatic, { model: "invalid", effort: "invalid" }]) {
    await app.browser.storage.local.set(settings);
    assert.equal((await app.hints()).ok, true);
  }
  assert.deepEqual(requests, [
    { model: explicit.model, reasoning: { effort: "high", exclude: true }, level: "B2" },
    { model: automatic.model, reasoning: undefined, level: "B2" },
    { model: "google/gemini-4-neon", reasoning: { effort: "medium", exclude: true }, level: "B2" }
  ]);
});

test("background rejects blank translations and falls back to Russian for an unknown language", async () => {
  const requests = [];
  const app = await setup((_url, { body }) => {
    requests.push(JSON.parse(body));
    return translated(requests.length === 1 ? " \n " : "  Поехали!  ");
  }, { apiKey: "fixture", targetLanguage: "unsupported" });
  const translate = () => app.browser.runtime.sendMessage({ type: "translation", post: "Here we go!" });

  assert.equal((await translate()).ok, false);
  assert.deepEqual(structuredClone(await translate()), { ok: true, translation: "Поехали!", language: "ru" });
  const request = requests[0];
  assert.equal(request.response_format.json_schema.name, "post_translation");
  assert.match(request.messages[0].content, /Translate the whole post into Russian/);
  assert.deepEqual(requestInput(request), { post: "Here we go!" });
});

async function createDOM(t, html) {
  const { JSDOM } = await import("jsdom");
  const dom = new JSDOM(html, {
    url: "https://x.com/home",
    runScripts: "outside-only",
    pretendToBeVisual: true
  });
  t.after(() => dom.window.close());
  return dom;
}

const postSelector = '[data-testid="tweetText"]';
const tweet = text => '<article data-testid="tweet"><div data-testid="tweetText" lang="en">' + text + '</div></article>';
const hintLabels = root => Array.from(root.querySelectorAll(".terms button"), button => button.textContent);

async function openFeed(t, browser, html = tweet(post)) {
  const { window: win } = await createDOM(t, html);
  win.browser = browser;
  const roots = new WeakMap();
  const attach = win.HTMLElement.prototype.attachShadow;
  win.HTMLElement.prototype.attachShadow = function(options) {
    const root = attach.call(this, options);
    roots.set(this, root);
    return root;
  };
  // jsdom supplies DOM ranges but does not calculate their geometry or open popovers.
  win.matchMedia = () => new win.EventTarget();
  win.Highlight = Set;
  win.CSS.highlights = new Map();
  win.Range.prototype.getClientRects = () => [new win.DOMRect(80, 100, 40, 20)];
  win.HTMLElement.prototype.showPopover = function() { this.setAttribute("data-open", ""); };
  win.HTMLElement.prototype.hidePopover = function() { this.removeAttribute("data-open"); };
  win.eval(await script("content.js"));
  return { win, rootFor: (element = win.document.querySelector(postSelector)) => roots.get(element.nextElementSibling) };
}

async function waitFor(check, description) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await setTimeout(10);
  }
  assert.ok(check(), description);
}

test("UI loads and saves settings locally", async t => {
  const saved = { apiKey: "old", level: "B2", model: "openai/gpt-6.2-sol", effort: "high", targetLanguage: "fr" };
  const next = { apiKey: "fixture", level: "A2", model: "anthropic/claude-sonnet-5.5", effort: "low", targetLanguage: "es" };
  const { storage, data } = localStorage(saved);
  const dom = await createDOM(t, await script("options.html"));
  const win = dom.window;
  win.browser = { storage };
  for (const element of win.document.scripts) {
    const filename = element.getAttribute("src");
    vm.runInContext(await script(filename), dom.getInternalVMContext(), { filename });
  }
  await setImmediate();

  const fields = { key: "apiKey", level: "level", model: "model", effort: "effort", "target-language": "targetLanguage" };
  for (const [id, setting] of Object.entries(fields)) {
    const field = win.document.getElementById(id);
    assert.equal(field.value, saved[setting], id);
    field.value = id === "key" ? " fixture " : next[setting];
  }
  win.document.querySelector("form").requestSubmit();
  await setImmediate();
  assert.deepEqual(data, next);
  assert.equal(win.document.querySelector("#status").textContent, "Settings saved.");
});

test("UI keeps a newer hint request busy after cancellation and retries failures", async t => {
  const pending = [];
  const { rootFor } = await openFeed(t, {
    storage: localStorage().storage,
    runtime: { sendMessage: () => new Promise(resolve => pending.push(resolve)) }
  });
  const root = rootFor();
  const toggle = root.querySelector(".link");
  const status = root.querySelector('[role="status"]');
  toggle.click();
  assert.equal(toggle.getAttribute("aria-busy"), "true");
  toggle.click();
  assert.equal(toggle.hasAttribute("aria-busy"), false);
  toggle.click();

  pending[0]({ ok: true, hints: examples });
  await setImmediate();
  assert.equal(toggle.getAttribute("aria-busy"), "true");
  assert.deepEqual(hintLabels(root), []);

  pending[1]({ ok: false, message: "Network error" });
  await setImmediate();
  assert.equal(toggle.hasAttribute("aria-busy"), false);
  assert.match(status.textContent, /Network error/);
  const retry = status.querySelector("button");
  assert.equal(retry.textContent, "Try again");
  retry.click();
  pending[2]({ ok: true, hints: examples });
  await setImmediate();
  assert.equal(status.textContent, "");
  assert.deepEqual(hintLabels(root), quotes(examples));
});

test("UI accumulates hints per post, sends their history and stops on an empty batch", async t => {
  const text = post + " They headed out.";
  const otherPost = "Good morning!";
  const launch = { quote: "launch", lemma: "launch", sense: "start", translation: "запуск" };
  const departure = { quote: "headed out", lemma: "head out", sense: "leave", translation: "ушли" };
  const almost = { quote: "almost", lemma: "almost", sense: "nearly", translation: "чуть не" };
  const firstBatch = [...examples, launch, departure];
  const allHints = [...firstBatch, almost];
  const batches = [firstBatch, [almost], []];
  const requests = [];
  const app = await setup((_url, { body }) => {
    const { post, previousHints } = requestInput(JSON.parse(body));
    requests.push({ post, previousHints });
    return answer(post === otherPost ? [] : batches.shift());
  }, { apiKey: "fixture" });
  const { win, rootFor } = await openFeed(t, app.browser, tweet(text) + tweet(otherPost));
  const [first, second] = win.document.querySelectorAll(postSelector);
  const root = rootFor(first);
  const toggle = root.querySelector(".link");
  toggle.click();
  await setImmediate();
  assert.equal(toggle.textContent, "More language hints");
  assert.deepEqual(hintLabels(root), quotes(firstBatch));
  toggle.click();
  await setImmediate();
  assert.deepEqual(hintLabels(root), quotes(allHints));
  toggle.click();
  await setImmediate();
  assert.equal(root.querySelector(".link"), null);
  assert.equal(root.querySelector(".hint-summary")?.textContent, "All hints shown");
  assert.deepEqual(hintLabels(root), quotes(allHints));

  const other = rootFor(second);
  other.querySelector(".link").click();
  await setImmediate();
  assert.equal(other.querySelector(".hint-summary")?.textContent, "No hints for this post");
  assert.deepEqual(requests, [
    { post: text, previousHints: [] }, { post: text, previousHints: firstBatch },
    { post: text, previousHints: allHints }, { post: otherPost, previousHints: [] }
  ]);
});

test("UI highlights phrases across text nodes and resets hints when a post is reused", async t => {
  const app = await setup(() => answer(examples), { apiKey: "fixture" });
  const { win, rootFor } = await openFeed(t, app.browser, "");
  win.document.body.innerHTML = tweet(post.replace("called", "<span>called</span>"));
  const element = win.document.querySelector(postSelector);
  await waitFor(() => rootFor(element), "added post gets controls");
  const root = rootFor(element);
  root.querySelector(".link").click();
  await setImmediate();
  assert.deepEqual(Array.from(win.CSS.highlights.get("x-linguo-phrases"), String), quotes(examples));
  assert.equal(element.textContent, post);
  assert.equal(element.querySelector("span")?.textContent, "called");

  const tip = root.querySelector('[role="tooltip"]');
  element.dispatchEvent(new win.PointerEvent("pointermove", {
    pointerType: "mouse", clientX: 90, clientY: 110
  }));
  assert.equal(tip.hasAttribute("data-open"), true);
  assert.match(tip.textContent, /отменили/);
  assert.deepEqual(Array.from(win.CSS.highlights.get("x-linguo-selected"), String), ["called off"]);
  win.dispatchEvent(new win.Event("scroll"));
  assert.equal(tip.hasAttribute("data-open"), false);
  assert.equal(win.CSS.highlights.get("x-linguo-phrases").size, 2);

  const term = root.querySelectorAll(".terms button")[1];
  term.focus();
  assert.equal(term.getAttribute("aria-description"), "справились");
  assert.equal(tip.hasAttribute("data-open"), true);
  assert.match(tip.textContent, /справились/);
  win.document.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape" }));
  assert.equal(tip.hasAttribute("data-open"), false);

  element.textContent = "A different post";
  await waitFor(() => rootFor(element)?.querySelector(".link")?.textContent === "Language hints",
    "reused post resets its hint controls");
  assert.deepEqual(hintLabels(rootFor(element)), []);
  assert.equal(win.CSS.highlights.get("x-linguo-phrases").size, 0);
  element.lang = "fr";
  await waitFor(() => rootFor(element)?.querySelector(".link") === null, "foreign post hides English hints");
  assert.ok(rootFor(element).querySelector(".translate"));
  assert.equal(win.document.querySelectorAll("[data-x-linguo]").length, 1);
});

test("UI updates the post styling when the feed theme changes", async t => {
  const { win } = await openFeed(t, { storage: localStorage().storage });
  const element = win.document.querySelector(postSelector);
  const nativeLink = win.document.createElement("a");
  nativeLink.dataset.testid = "tweet-text-show-more-link";
  nativeLink.style.color = "rgb(120, 86, 255)";
  element.before(nativeLink);
  const accent = () => win.document.documentElement.style.getPropertyValue("--x-linguo-accent");
  await waitFor(() => accent() === nativeLink.style.color, "initial feed accent");

  nativeLink.style.color = "rgb(0, 186, 124)";
  element.style.color = "rgb(231, 233, 234)";
  await waitFor(() => accent() === nativeLink.style.color, "updated feed accent");
  assert.equal(element.nextElementSibling.style.color, element.style.color);
});

test("UI switches both results to the saved language and ignores stale translations", async t => {
  const requests = [];
  const russian = Promise.withResolvers();
  const spanishHint = { ...examples[0], translation: "cancelamos" };
  const spanishPost = "Casi cancelamos el lanzamiento.\n\nEl equipo lo logró.";
  const app = await setup((_url, { body }) => {
    const request = JSON.parse(body);
    requests.push(request);
    const inSpanish = request.messages[0].content.includes("Spanish");
    if (request.response_format.json_schema.name === "language_hints") {
      return answer([inSpanish ? spanishHint : examples[0]]);
    }
    return inSpanish ? translated(spanishPost) : russian.promise;
  }, { apiKey: "fixture" });
  const { win, rootFor } = await openFeed(t, app.browser);
  const root = rootFor();
  const translate = root.querySelector(".translate");
  const translation = root.querySelector(".translation");
  const hints = root.querySelector(".link");
  hints.click();
  translate.click();
  await setImmediate();
  assert.deepEqual(hintLabels(root), ["called off"]);
  assert.match(requests.at(-1).messages[0].content, /Translate the whole post into Russian/);

  await app.browser.storage.local.set({ targetLanguage: "es" });
  assert.deepEqual(hintLabels(root), []);
  assert.equal(translate.hasAttribute("aria-busy"), false);
  hints.click();
  translate.click();
  await setImmediate();
  const [hintRequest, translationRequest] = requests.slice(2);
  assert.deepEqual(requestInput(hintRequest).previousHints, []);
  assert.match(translationRequest.messages[0].content, /Translate the whole post into Spanish/);
  root.querySelector(".terms button").focus();
  const tip = root.querySelector('[role="tooltip"]');
  assert.equal(tip.lang, "es");
  assert.match(tip.textContent, /cancelamos/);
  assert.equal(translation.hidden, false);

  russian.resolve(translated("Русский перевод"));
  await setImmediate();
  assert.equal(translation.lang, "es");
  assert.equal(translation.textContent, spanishPost);
  assert.equal(win.document.querySelector(postSelector).textContent, post);
  await app.browser.storage.local.set({ targetLanguage: "es" });
  assert.equal(translation.hidden, false);
  translate.click();
  assert.equal(translation.hidden, true);
  translate.click();
  assert.equal(translation.hidden, false);
  await setImmediate();
  assert.equal(requests.length, 4);
});
