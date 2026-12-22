// Artificial Analysis, December 22, 2026: Intelligence Index v5.1, AutomationBench-AA v1.5, FrontierCode-AA 2.0 and Terminal-Bench 4.1.
// Every row was read again under v5.1, because v5.0.2 scores are not directly comparable. The previous rows are in value-snapshot-2026-12-13.ts.
// Claude 5.5, 5.6 and Fable rows are the published "Default Fallback" configurations. Configurations without a v5.1 cost are left out.
// Costs in USD per Intelligence Index task. Keep effort, scores and cost together from the same benchmark configuration.
export const snapshot = [
  { provider: "OpenAI", name: "GPT-6.3 Astra", src: "comparisons/gpt-6-3-astra-vs-gpt-6-2-sol", rows: [
    { effort: "Max", index: 61, terminal: 66.2, frontier: 48.4, cost: 8.06, automation: 82.4, minutes: 16.3 },
    { effort: "Xhigh", index: 59, terminal: 66.7, frontier: 44.6, cost: 3.37, automation: 80, minutes: 7.5 },
    { effort: "High", index: 58, terminal: 64.1, frontier: 45, cost: 2.39, automation: 77.7, minutes: 5.1 },
    { effort: "Medium", index: 54, terminal: 60.6, frontier: 44.8, cost: 1.2, automation: 71.3, minutes: 3 },
    { effort: "Low", index: 39, terminal: 48.5, frontier: 23.3, cost: 0.41, automation: 61, minutes: 1.2 },
  ] },
  { provider: "OpenAI", name: "GPT-6.2 Sol", src: "comparisons/gpt-6-3-astra-vs-gpt-6-2-sol", rows: [
    { effort: "Max", index: 54, terminal: 60.1, frontier: 44.4, cost: 1.14, automation: 68.9, minutes: 11.3 },
    { effort: "Xhigh", index: 52, terminal: 55.1, frontier: 42.8, cost: 0.73, automation: 68.6, minutes: 6.7 },
    { effort: "High", index: 51, terminal: 58.1, frontier: 40.2, cost: 0.65, automation: 67.4, minutes: 5.8 },
    { effort: "Medium", index: 48, terminal: 53.5, frontier: 41.4, cost: 0.47, automation: 64.7, minutes: 4.1 },
    { effort: "Low", index: 36, terminal: 37.9, frontier: 31.4, cost: 0.22, automation: 52.8, minutes: 2.1 },
  ] },
  { provider: "Anthropic", name: "Claude Fable 5.2", src: "comparisons/gpt-6-3-astra-vs-claude-fable-5-2", rows: [
    { effort: "Max", index: 62, terminal: 61.6, frontier: 48.8, cost: 32.63, automation: 81.3, minutes: 51.4 },
    { effort: "Xhigh", index: 59, terminal: 61.6, frontier: 47.6, cost: 18.26, automation: 71.1, minutes: 30.5 },
    { effort: "High", index: 58, terminal: 60.1, frontier: 49.1, cost: 11, automation: 68.6, minutes: 18.8 },
    { effort: "Medium", index: 54, terminal: 54.5, frontier: 41.3, cost: 4.61, automation: 63.4, minutes: 8.7 },
    { effort: "Low", index: 51, terminal: 54.5, frontier: 38.4, cost: 3.74, automation: 64.3, minutes: 7 },
  ] },
  { provider: "Anthropic", name: "Claude Opus 5.6", src: "comparisons/claude-opus-5-6-vs-claude-sonnet-5-6", rows: [
    { effort: "Max", index: 65, terminal: 73.2, frontier: 50.9, cost: 11.56, automation: 91.8, minutes: 26.2 },
    { effort: "Xhigh", index: 62, terminal: 68.7, frontier: 53.2, cost: 3.48, automation: 85.7, minutes: 8.7 },
    { effort: "High", index: 61, terminal: 67.7, frontier: 53.2, cost: 2.2, automation: 83.7, minutes: 5.7 },
    { effort: "Medium", index: 59, terminal: 66.2, frontier: 52.9, cost: 1.62, automation: 82.1, minutes: 4.6 },
    { effort: "Low", index: 59, terminal: 64.6, frontier: 54.3, cost: 1.44, automation: 79.4, minutes: 4.2 },
  ] },
  { provider: "Anthropic", name: "Claude Sonnet 5.6", src: "comparisons/claude-opus-5-6-vs-claude-sonnet-5-6", rows: [
    { effort: "Max", index: 59, terminal: 62.6, frontier: 48.9, cost: 7.89, automation: 83.4, minutes: 22 },
    { effort: "Xhigh", index: 57, terminal: 61.6, frontier: 51.1, cost: 2.83, automation: 80, minutes: 10.4 },
    { effort: "High", index: 54, terminal: 57.1, frontier: 52.4, cost: 1.42, automation: 79, minutes: 5.9 },
    { effort: "Medium", index: 49, terminal: 52, frontier: 48.2, cost: 0.74, automation: 74.1, minutes: 3.5 },
    { effort: "Low", index: 46, terminal: 46, frontier: 44.6, cost: 0.56, automation: 73.6, minutes: 2.6 },
  ] },
  { provider: "Anthropic", name: "Claude Opus 5.5", src: "claude-opus-5-5", rows: [
    { effort: "Max", index: 55, terminal: 59.1, frontier: 46.9, cost: 12.22, automation: 64.7, minutes: 28.4 },
    { effort: "Xhigh", index: 54, terminal: 59.6, frontier: 44.2, cost: 7.4, automation: 60.4, minutes: 18.8 },
    { effort: "High", index: 48, terminal: 56.1, frontier: 35.9, cost: 4.17, automation: 54.7, minutes: 11.2 },
    { effort: "Medium", index: 45, terminal: 53, frontier: 33.1, cost: 2.91, automation: 52.9, minutes: 8.1 },
    { effort: "Low", index: 32, terminal: 31.3, frontier: 15.8, cost: 1.16, automation: 46.9, minutes: 3.6 },
  ] },
  { provider: "Google", name: "Gemini 4 Neon", src: "comparisons/gpt-6-3-astra-vs-gemini-4-neon", rows: [
    { effort: "Xhigh", index: 59, terminal: 65.2, frontier: 44.4, cost: 7.52, automation: 89.3, minutes: 20.3 },
    { effort: "High", index: 57, terminal: 63.6, frontier: 43.3, cost: 4.39, automation: 87.3, minutes: 13.6 },
    { effort: "Medium", index: 51, terminal: 55.1, frontier: 36.9, cost: 2.18, automation: 78.4, minutes: 7.5 },
    { effort: "Low", index: 39, terminal: 32.8, frontier: 26.9, cost: 1.02, automation: 70.4, minutes: 3.5 },
  ] },
  { provider: "MiniMax", name: "MiniMax-M4", src: "comparisons/minimax-m4-vs-glm-5-4", rows: [
    { effort: "Max", index: 43, terminal: 56.1, frontier: 32.9, cost: 1.91, automation: 71.4, minutes: 34.4 },
    { effort: "Low", index: 37, terminal: 49.5, frontier: 22.4, cost: 1.49, automation: 72.2, minutes: 24.6 },
  ] },
  { provider: "Z.ai", name: "GLM-5.4", src: "comparisons/minimax-m4-vs-glm-5-4", rows: [
    { effort: "Max", index: 37, terminal: 46.5, frontier: 28.2, cost: 6.62, automation: 57.6, minutes: 14.1 },
    { effort: "Low", index: 27, terminal: 33.8, frontier: 16.2, cost: 3.47, automation: 48.3, minutes: 9.2 },
  ] },
  { provider: "Google", name: "Gemini 4 Carbon", src: "comparisons/gemini-4-hydrogen-vs-gemini-4-carbon", rows: [
    { effort: "High", index: 55, terminal: 66.2, frontier: 40.6, cost: 8.8, automation: 77.5, minutes: 23.8 },
    { effort: "Medium", index: 53, terminal: 61.6, frontier: 39.5, cost: 7.53, automation: 76.7, minutes: 20.9 },
    { effort: "Low", index: 50, terminal: 62.1, frontier: 29.6, cost: 8.01, automation: 75.6, minutes: 19.3 },
  ] },
  { provider: "Google", name: "Gemini 4 Hydrogen", src: "comparisons/gemini-4-hydrogen-vs-gemini-4-carbon", rows: [
    { effort: "Xhigh", index: 50, terminal: 55.1, frontier: 39, cost: 3.61, automation: 85.4, minutes: 12.8 },
    { effort: "High", index: 47, terminal: 56.1, frontier: 36.3, cost: 2.17, automation: 78.6, minutes: 8.1 },
    { effort: "Medium", index: 36, terminal: 28.3, frontier: 31.5, cost: 0.9, automation: 68.7, minutes: 3.7 },
    { effort: "Low", index: 22, terminal: 6.6, frontier: 9.3, cost: 0.41, automation: 52.6, minutes: 1.4 },
  ] },
  { provider: "OpenAI", name: "GPT-6.1 Terra", src: "comparisons/gpt-6-1-terra-vs-gpt-6-luna", rows: [
    { effort: "Max", index: 47, terminal: 56.6, frontier: 42.1, cost: 1.08, automation: 64, minutes: 18.1 },
    { effort: "Xhigh", index: 41, terminal: 46.5, frontier: 36.9, cost: 0.46, automation: 62.5, minutes: 8.6 },
    { effort: "High", index: 38, terminal: 42.9, frontier: 37.5, cost: 0.31, automation: 60.3, minutes: 5.8 },
    { effort: "Medium", index: 34, terminal: 31.8, frontier: 34.5, cost: 0.2, automation: 56.8, minutes: 4.1 },
    { effort: "Non-reasoning", index: 28, terminal: 26.3, frontier: 33.4, cost: 0.27, automation: 51, minutes: 3.4 },
    { effort: "Low", index: 25, terminal: 15.2, frontier: 24.5, cost: 0.0783, automation: 52.9, minutes: 1.6 },
  ] },
  { provider: "OpenAI", name: "GPT-6 Luna", src: "comparisons/gpt-6-1-terra-vs-gpt-6-luna", rows: [
    { effort: "Max", index: 24, terminal: 12.6, frontier: 25.2, cost: 0.27, automation: 45.9, minutes: 10.6 },
    { effort: "Xhigh", index: 21, terminal: 8.1, frontier: 18.4, cost: 0.16, automation: 41.6, minutes: 6.9 },
    { effort: "High", index: 19, terminal: 5.1, frontier: 18.6, cost: 0.11, automation: 38.6, minutes: 5.2 },
    { effort: "Medium", index: 16, terminal: 2.5, frontier: 12.8, cost: 0.0524, automation: 35.4, minutes: 3 },
    { effort: "Low", index: 9, terminal: 0, frontier: 2.2, cost: 0.0048, automation: 14, minutes: 0.5 },
    { effort: "Non-reasoning", index: 9, terminal: 1.5, frontier: 1.6, cost: 0.16, automation: 8.6, minutes: 2 },
  ] },
  { provider: "Anthropic", name: "Claude Sonnet 5.5", src: "claude-sonnet-5-5", rows: [
    { effort: "Max", index: 52, terminal: 65.2, frontier: 41.9, cost: 12.25, automation: 69.3, minutes: 38.1 },
    { effort: "Xhigh", index: 46, terminal: 56.6, frontier: 35.6, cost: 4.96, automation: 57.2, minutes: 18.5 },
    { effort: "High", index: 38, terminal: 43.9, frontier: 25.5, cost: 1.98, automation: 49.6, minutes: 8.8 },
    { effort: "Medium", index: 28, terminal: 30.3, frontier: 11, cost: 0.94, automation: 45, minutes: 4.6 },
    { effort: "Low", index: 23, terminal: 20.2, frontier: 7.1, cost: 0.63, automation: 39.6, minutes: 3.4 },
  ] },
  { provider: "Anthropic", name: "Claude Haiku 5.5", src: "claude-haiku-5-5", rows: [
    { effort: "Max", index: 34, terminal: 33.3, frontier: 34.9, cost: 2.28, automation: 45.9, minutes: 18.3 },
    { effort: "Xhigh", index: 31, terminal: 28.8, frontier: 29.9, cost: 1.33, automation: 42, minutes: 11.4 },
    { effort: "High", index: 26, terminal: 22.7, frontier: 23.2, cost: 0.84, automation: 33.7, minutes: 8.1 },
    { effort: "Medium", index: 22, terminal: 15.2, frontier: 16.1, cost: 0.46, automation: 28.2, minutes: 5.2 },
    { effort: "Low", index: 17, terminal: 12.6, frontier: 8, cost: 0.18, automation: 26, minutes: 3 },
  ] },
  { provider: "Alibaba", name: "Qwen4 Max", src: "comparisons/gpt-6-3-astra-vs-qwen4-max", rows: [
    { effort: "Default", index: 39, terminal: 47.5, frontier: 26.5, cost: 3.72, automation: 73.6, minutes: 23.1 },
  ] },
  { provider: "Upstage", name: "Solar Mini 4.5", src: "comparisons/gpt-6-3-astra-vs-solar-mini-4-5", rows: [
    { effort: "Default", index: 23, terminal: 11.6, frontier: 16.8, cost: 1.16, automation: 68.3, minutes: 15.1 },
  ] },
  { provider: "Meta", name: "Muse Ember 1.1", src: "comparisons/gpt-6-3-astra-vs-muse-ember-1-1", rows: [
    { effort: "Max", index: 37, terminal: 54, frontier: 29.7, cost: 0.0882, automation: 61.4, minutes: 6.4 },
  ] },
  { provider: "StepFun", name: "Step 5", src: "step-5", rows: [
    { effort: "Default", index: 36, terminal: 44.4, frontier: 25.1, cost: 1.93, automation: 63.3, minutes: 6.5 },
  ] },
  { provider: "Tencent", name: "Tencent Hy4 Flash", src: "tencent-hy4-flash", rows: [
    { effort: "Default", index: 22, terminal: 17.2, frontier: 20, cost: 0.0675, automation: 59.7, minutes: 6.4 },
  ] },
  { provider: "Meta", name: "Muse Wonder", src: "comparisons/muse-wonder-vs-gpt-6-luna", rows: [
    { effort: "Max", index: 40, terminal: 53.5, frontier: 27.9, cost: 7.83, automation: 56, minutes: 18.1 },
    { effort: "High", index: 36, terminal: 38.4, frontier: 26.6, cost: 5.21, automation: 55.3, minutes: 12.3 },
  ] },
  { provider: "Mistral", name: "Mistral Large 4", src: "mistral-large-4", rows: [
    { effort: "High", index: 24, terminal: 24.7, frontier: 15, cost: 2.77, automation: 58.8, minutes: 15 },
  ] },
  { provider: "DeepSeek", name: "DeepSeek V4.1 Flash 1017", src: "deepseek-v4-1-flash-1017", rows: [
    { effort: "Max", index: 31, terminal: 32.3, frontier: 28.2, cost: 0.69, automation: 73.5, minutes: 10.2 },
  ] },
];
