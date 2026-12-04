"use strict";

(() => {
  const key = document.querySelector("#key");
  const level = document.querySelector("#level");
  const model = document.querySelector("#model");
  const effort = document.querySelector("#effort");
  const language = document.querySelector("#target-language");
  const status = document.querySelector("#status");
  const form = document.querySelector("form");
  for (const [select, choices] of [[model, hintModels], [effort, hintEfforts], [language, translationLanguages]]) {
    for (const { value, label } of choices) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      select.append(option);
    }
  }

  async function load() {
    const data = await browser.storage.local.get(settingKeys);
    const saved = hintSettings(data);
    model.value = saved.model;
    effort.value = saved.effort;
    language.value = translationLanguage(data.targetLanguage).value;
    if (typeof data.apiKey === "string") key.value = data.apiKey;
    if (typeof data.level === "string") level.value = data.level;
  }
  form.addEventListener("submit", async event => {
    event.preventDefault();
    try {
      await browser.storage.local.set({
        apiKey: key.value.trim(),
        level: level.value,
        model: model.value,
        effort: effort.value,
        targetLanguage: language.value
      });
      status.textContent = "Settings saved.";
    } catch { status.textContent = "Could not save your settings."; }
  });
  void load().catch(() => { status.textContent = "Could not load your settings."; });
})();
