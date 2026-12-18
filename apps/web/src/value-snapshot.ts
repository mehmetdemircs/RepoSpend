// Artificial Analysis, December 13, 2026. Costs in USD per Intelligence Index task.
// Keep effort, scores and cost together from the same benchmark configuration.
export const snapshot = [
  { provider: "OpenAI", name: "GPT-6.3 Astra", src: "comparisons/gpt-6-3-astra-vs-gpt-6-2-sol", rows: [
    { effort: "Max", index: 64, terminal: 66.2, frontier: 48.4, cost: 6.13, automation: 76.2, minutes: 13 },
    { effort: "Persistent", index: 63, terminal: 63.6, frontier: 48.1, cost: 18.53, automation: 74.8, minutes: 25.9 },
    { effort: "Xhigh", index: 62, terminal: 66.7, frontier: 44.6, cost: 2.74, automation: 74.7, minutes: 5.8 },
    { effort: "High", index: 61, terminal: 64.1, frontier: 45, cost: 1.95, automation: 74.1, minutes: 4.2 },
    { effort: "Medium", index: 57, terminal: 60.6, frontier: 44.8, cost: 1.01, automation: 72.3, minutes: 2.3 },
    { effort: "Low", index: 43, terminal: 48.5, frontier: 23.3, cost: 0.39, automation: 64.8, minutes: 1 },
  ] },
  { provider: "OpenAI", name: "GPT-6.2 Sol", src: "comparisons/gpt-6-3-astra-vs-gpt-6-2-sol", rows: [
    { effort: "Max", index: 57, terminal: 60.1, frontier: 44.4, cost: 1.01, automation: 71.3, minutes: 10.9 },
    { effort: "Xhigh", index: 56, terminal: 55.1, frontier: 42.8, cost: 0.65, automation: 70.6, minutes: 6.5 },
    { effort: "High", index: 55, terminal: 58.1, frontier: 40.2, cost: 0.56, automation: 69.9, minutes: 5.6 },
    { effort: "Medium", index: 52, terminal: 53.5, frontier: 41.4, cost: 0.41, automation: 70.3, minutes: 3.6 },
    { effort: "Low", index: 41, terminal: 37.9, frontier: 31.4, cost: 0.18, automation: 63.2, minutes: 1.7 },
  ] },
  { provider: "Anthropic", name: "Claude Fable 5.2", src: "comparisons/gpt-6-3-astra-vs-claude-fable-5-2", rows: [
    { effort: "Max", index: 65, terminal: 61.6, frontier: 48.8, cost: 26.54, automation: 76.4, minutes: 41.9 },
    { effort: "Xhigh", index: 62, terminal: 61.6, frontier: 47.6, cost: 14.83, automation: 74.2, minutes: 24.9 },
    { effort: "High", index: 62, terminal: 60.1, frontier: 49.1, cost: 9.08, automation: 71.4, minutes: 15.5 },
    { effort: "Medium", index: 56, terminal: 54.5, frontier: 41.3, cost: 3.8, automation: 68.8, minutes: 6.7 },
    { effort: "Low", index: 54, terminal: 54.5, frontier: 38.4, cost: 3.1, automation: 68, minutes: 5.6 },
  ] },
  { provider: "Anthropic", name: "Claude Opus 5.5", src: "comparisons/gpt-6-3-astra-vs-claude-opus-5-5", rows: [
    { effort: "Max", index: 59, terminal: 59.1, frontier: 46.9, cost: 10.04, automation: 69.5, minutes: 24.9 },
    { effort: "Xhigh", index: 58, terminal: 59.6, frontier: 44.2, cost: 6.05, automation: 65, minutes: 15.4 },
    { effort: "High", index: 52, terminal: 56.1, frontier: 35.9, cost: 3.46, automation: 63.2, minutes: 9.2 },
    { effort: "Medium", index: 48, terminal: 53, frontier: 33.1, cost: 2.45, automation: 61.2, minutes: 6.9 },
    { effort: "Low", index: 35, terminal: 31.3, frontier: 15.8, cost: 0.98, automation: 52.9, minutes: 3 },
  ] },
  { provider: "Google", name: "Gemini 4 Neon", src: "comparisons/gpt-6-3-astra-vs-gemini-4-neon", rows: [
    { effort: "Xhigh", index: 62, terminal: 65.2, frontier: 44.4, cost: 6.44, automation: 79.3, minutes: 20.7 },
    { effort: "High", index: 60, terminal: 63.6, frontier: 43.3, cost: 3.74, automation: 79.2, minutes: 12.2 },
    { effort: "Medium", index: 55, terminal: 55.1, frontier: 36.9, cost: 1.9, automation: 77.8, minutes: 6.6 },
    { effort: "Low", index: 44, terminal: 32.8, frontier: 26.9, cost: 0.88, automation: 76, minutes: 3 },
  ] },
  { provider: "Google", name: "Gemini 4 Argon", src: "comparisons/gpt-6-3-astra-vs-gemini-4-argon", rows: [
    { effort: "High", index: 51, terminal: 58.1, frontier: 25.7, cost: 7.06, automation: 77.5, minutes: 32.8 },
    { effort: "Medium", index: 48, terminal: 56.1, frontier: 25, cost: 8.63, automation: 75.8, minutes: 27.8 },
  ] },
  { provider: "MiniMax", name: "MiniMax-M4", src: "comparisons/minimax-m4-vs-glm-5-4", rows: [
    { effort: "Max", index: 47, terminal: 56.1, frontier: 32.9, cost: 1.74, automation: 70.6, minutes: 32.8 },
    { effort: "Xhigh", index: 42, terminal: 44.9, frontier: 30.1, cost: 1.81, automation: 69.9, minutes: 30.2 },
    { effort: "Medium", index: 41, terminal: 48.5, frontier: 28.1, cost: 1.43, automation: 67.3, minutes: 27.2 },
    { effort: "High", index: 40, terminal: 41.9, frontier: 28.1, cost: 1.57, automation: 69.6, minutes: 28.4 },
    { effort: "Low", index: 40, terminal: 49.5, frontier: 22.4, cost: 1.32, automation: 67.1, minutes: 24.1 },
  ] },
  { provider: "Z.ai", name: "GLM-5.4", src: "comparisons/minimax-m4-vs-glm-5-4", rows: [
    { effort: "Max", index: 42, terminal: 46.5, frontier: 28.2, cost: 5.08, automation: 69.4, minutes: 13.2 },
    { effort: "High", index: 36, terminal: 37.4, frontier: 24.3, cost: 3.3, automation: 63, minutes: 9.8 },
    { effort: "Low", index: 31, terminal: 33.8, frontier: 16.2, cost: 2.71, automation: 58.4, minutes: 8.9 },
  ] },
  { provider: "Google", name: "Gemini 4 Carbon", src: "comparisons/gemini-4-hydrogen-vs-gemini-4-carbon", rows: [
    { effort: "High", index: 60, terminal: 66.2, frontier: 40.6, cost: 7.76, automation: 77.8, minutes: 27.1 },
    { effort: "Medium", index: 58, terminal: 61.6, frontier: 39.5, cost: 6.59, automation: 77.6, minutes: 21.1 },
    { effort: "Low", index: 54, terminal: 62.1, frontier: 29.6, cost: 7.19, automation: 63.5, minutes: 19.7 },
  ] },
  { provider: "Google", name: "Gemini 4 Hydrogen", src: "comparisons/gemini-4-hydrogen-vs-gemini-4-carbon", rows: [
    { effort: "Xhigh", index: 54, terminal: 55.1, frontier: 39, cost: 3.16, automation: 76.1, minutes: 13.7 },
    { effort: "High", index: 51, terminal: 56.1, frontier: 36.3, cost: 1.87, automation: 74.4, minutes: 7.6 },
    { effort: "Medium", index: 41, terminal: 28.3, frontier: 31.5, cost: 0.8, automation: 72, minutes: 3.4 },
    { effort: "Low", index: 27, terminal: 6.6, frontier: 9.3, cost: 0.37, automation: 60.5, minutes: 1.3 },
  ] },
  { provider: "OpenAI", name: "GPT-6.1 Terra", src: "comparisons/gpt-6-1-terra-vs-gpt-6-luna", rows: [
    { effort: "Max", index: 51, terminal: 56.6, frontier: 42.1, cost: 0.96, automation: 60.2, minutes: 15.6 },
    { effort: "Xhigh", index: 45, terminal: 46.5, frontier: 36.9, cost: 0.4, automation: 59.9, minutes: 6.8 },
    { effort: "High", index: 43, terminal: 42.9, frontier: 37.5, cost: 0.26, automation: 58.5, minutes: 4.4 },
    { effort: "Medium", index: 38, terminal: 31.8, frontier: 34.5, cost: 0.17, automation: 57.8, minutes: 3 },
    { effort: "Non-reasoning", index: 30, terminal: 26.3, frontier: 33.4, cost: 0.23, automation: 51, minutes: 2.6 },
    { effort: "Low", index: 29, terminal: 15.2, frontier: 24.5, cost: 0.0713, automation: 56.2, minutes: 1.2 },
  ] },
  { provider: "OpenAI", name: "GPT-6 Luna", src: "comparisons/gpt-6-1-terra-vs-gpt-6-luna", rows: [
    { effort: "Max", index: 28, terminal: 12.6, frontier: 25.2, cost: 0.2, automation: 53.2, minutes: 8.3 },
    { effort: "Xhigh", index: 23, terminal: 8.1, frontier: 18.4, cost: 0.14, automation: 47.8, minutes: 5 },
    { effort: "High", index: 21, terminal: 5.1, frontier: 18.6, cost: 0.0845, automation: 47.8, minutes: 4.1 },
    { effort: "Medium", index: 18, terminal: 2.5, frontier: 12.8, cost: 0.0459, automation: 40.5, minutes: 2.5 },
    { effort: "Low", index: 10, terminal: 0, frontier: 2.2, cost: 0.0056, automation: 12, minutes: 0.5 },
    { effort: "Non-reasoning", index: 9, terminal: 1.5, frontier: 1.6, cost: 0.0985, automation: 9.1, minutes: 1.4 },
  ] },
  { provider: "Anthropic", name: "Claude Sonnet 5.5", src: "comparisons/claude-haiku-5-5-vs-claude-sonnet-5-5", rows: [
    { effort: "Max", index: 55, terminal: 65.2, frontier: 41.9, cost: 10.02, automation: 71.8, minutes: 32.3 },
    { effort: "Xhigh", index: 50, terminal: 56.6, frontier: 35.6, cost: 4.09, automation: 65.5, minutes: 14.3 },
    { effort: "High", index: 41, terminal: 43.9, frontier: 25.5, cost: 1.64, automation: 59.4, minutes: 7 },
    { effort: "Medium", index: 31, terminal: 30.3, frontier: 11, cost: 0.78, automation: 54.9, minutes: 3.7 },
    { effort: "Low", index: 26, terminal: 20.2, frontier: 7.1, cost: 0.51, automation: 49.4, minutes: 2.6 },
  ] },
  { provider: "Anthropic", name: "Claude Haiku 5.5", src: "comparisons/claude-haiku-5-5-vs-claude-sonnet-5-5", rows: [
    { effort: "Max", index: 37, terminal: 33.3, frontier: 34.9, cost: 1.87, automation: 35.4, minutes: 14.6 },
    { effort: "Xhigh", index: 35, terminal: 28.8, frontier: 29.9, cost: 1.09, automation: 36, minutes: 9.6 },
    { effort: "High", index: 30, terminal: 22.7, frontier: 23.2, cost: 0.66, automation: 33.7, minutes: 6.5 },
    { effort: "Medium", index: 25, terminal: 15.2, frontier: 16.1, cost: 0.34, automation: 28.6, minutes: 4.1 },
    { effort: "Low", index: 19, terminal: 12.6, frontier: 8, cost: 0.12, automation: 22.9, minutes: 2.2 },
  ] },
  { provider: "Alibaba", name: "Qwen4 Max", src: "comparisons/gpt-6-3-astra-vs-qwen4-max", rows: [
    { effort: "Default", index: 43, terminal: 47.5, frontier: 26.5, cost: 3.27, automation: 72.6, minutes: 19 },
  ] },
  { provider: "Upstage", name: "Solar Mini 4.5", src: "comparisons/gpt-6-3-astra-vs-solar-mini-4-5", rows: [
    { effort: "Default", index: 24, terminal: 11.6, frontier: 16.8, cost: 1.02, automation: 63.7, minutes: 11.8 },
  ] },
  { provider: "Meta", name: "Muse Ember 1.1", src: "comparisons/gpt-6-3-astra-vs-muse-ember-1-1", rows: [
    { effort: "Max", index: 41, terminal: 54, frontier: 29.7, cost: 0.0773, automation: 71.6, minutes: 7.9 },
  ] },
  { provider: "StepFun", name: "Step 5", src: "step-5", rows: [
    { effort: "Default", index: 40, terminal: 44.4, frontier: 25.1, cost: 1.48, automation: 65.5, minutes: 6.9 },
  ] },
  { provider: "Tencent", name: "Tencent Hy4 Flash", src: "tencent-hy4-flash", rows: [
    { effort: "Default", index: 24, terminal: 17.2, frontier: 20, cost: 0.0562, automation: 61, minutes: 4.9 },
  ] },
  { provider: "NVIDIA", name: "Nemotron 3.5 Lightning", src: "nemotron-3-5-lightning", rows: [
    { effort: "Default", index: 6, terminal: 0.5, frontier: 0, cost: 0.24, automation: 0.8, minutes: 3.5 },
  ] },
  { provider: "Meta", name: "Muse Wonder", src: "comparisons/muse-wonder-vs-gpt-6-luna", rows: [
    { effort: "Max", index: 44, terminal: 53.5, frontier: 27.9, cost: 6.95, automation: 68.1, minutes: 14.6 },
    { effort: "High", index: 41, terminal: 38.4, frontier: 26.6, cost: 4.56, automation: 67.2, minutes: 10.7 },
  ] },
  { provider: "Mistral", name: "Mistral Large 4", src: "comparisons/mistral-large-4-vs-claude-sonnet-5-5", rows: [
    { effort: "High", index: 26, terminal: 24.7, frontier: 15, cost: 2.06, automation: 57.8, minutes: 16.9 },
    { effort: "Medium", index: 23, terminal: 22.7, frontier: 13.3, cost: 1.41, automation: 52.8, minutes: 11.6 },
  ] },
  { provider: "DeepSeek", name: "DeepSeek V4.1 Flash 1017", src: "comparisons/gpt-6-1-terra-vs-deepseek-v4-1-flash-1017", rows: [
    { effort: "Max", index: 32, terminal: 32.3, frontier: 28.2, cost: 0.6, automation: 66.6, minutes: 11.4 },
    { effort: "High", index: 29, terminal: 29.8, frontier: 16.8, cost: 0.46, automation: 68.5, minutes: 8.6 },
    { effort: "Non-reasoning", index: 19, terminal: 9.1, frontier: 6.1, cost: 0.43, automation: 48.8, minutes: 5.7 },
  ] },
];
