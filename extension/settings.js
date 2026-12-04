"use strict";

const settingKeys = ["apiKey", "level", "model", "effort", "targetLanguage"];

const hintModels = [
  { value: "google/gemini-4-neon", label: "Gemini 4 Neon (default)" },
  { value: "google/gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
  { value: "openai/gpt-6.2-sol", label: "GPT-6.2 Sol" },
  { value: "anthropic/claude-sonnet-5.5", label: "Claude Sonnet 5.5" },
  { value: "anthropic/claude-haiku-5.5", label: "Claude Haiku 5.5 (lower cost)" }
];

const hintEfforts = [
  { value: "auto", label: "Automatic" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra high" }
];

function hintSettings(data) {
  return {
    model: hintModels.find(choice => choice.value === data.model)?.value ?? hintModels[0].value,
    effort: hintEfforts.find(choice => choice.value === data.effort)?.value ?? "medium"
  };
}

const translationLanguages = [
  { value: "ru", label: "Russian" },
  { value: "en", label: "English" },
  { value: "es", label: "Spanish" },
  { value: "de", label: "German" },
  { value: "fr", label: "French" },
  { value: "it", label: "Italian" },
  { value: "pt", label: "Portuguese" },
  { value: "zh-Hans", label: "Simplified Chinese" },
  { value: "ja", label: "Japanese" }
];

function translationLanguage(value) {
  return translationLanguages.find(choice => choice.value === value) ?? translationLanguages[0];
}
