// Provider presets follow the source's external API list (OpenRouter, Hugging
// Face, ProxyAPI, DeepSeek, Custom); Gemini and Claude are added here.
export const PROVIDERS = [
  { id: 'gemini', label: 'Google Gemini', kind: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/', model: 'gemini-3.5-flash-lite' },
  { id: 'claude', label: 'Anthropic Claude', kind: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-5-5' },
  { id: 'openrouter', label: 'OpenRouter', kind: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: '' },
  { id: 'deepseek', label: 'DeepSeek', kind: 'openai', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
  { id: 'huggingface', label: 'Hugging Face', kind: 'openai', baseUrl: 'https://router.huggingface.co/v1', model: '' },
  { id: 'proxyapi', label: 'ProxyAPI', kind: 'openai', baseUrl: 'https://api.proxyapi.ru/v1', model: '' },
  { id: 'custom', label: 'Custom (OpenAI-compatible)', kind: 'openai', baseUrl: '', model: '' },
];

const STORAGE = 'capri.settings.v1';
const defaults = () => ({
  active: 'gemini',
  providers: {},
  voice: { enabled: true, referenceId: '', model: 's2.1-pro-free', latency: 'balanced', effect: 'cybernetic' },
});

export function loadSettings() {
  const base = defaults();
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE) ?? 'null');
    if (saved && typeof saved === 'object') {
      return {
        active: PROVIDERS.some((p) => p.id === saved.active) ? saved.active : base.active,
        providers: saved.providers && typeof saved.providers === 'object' ? saved.providers : {},
        voice: { ...base.voice, ...(saved.voice ?? {}) },
      };
    }
  } catch {
    /* unreadable settings fall back to defaults */
  }
  return base;
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(STORAGE, JSON.stringify(settings));
  } catch {
    /* storage unavailable: settings last for this session only */
  }
}

export function providerConfig(settings, id) {
  const preset = PROVIDERS.find((provider) => provider.id === id) ?? PROVIDERS[0];
  const saved = settings.providers[preset.id] ?? {};
  return {
    id: preset.id,
    label: preset.label,
    kind: preset.kind,
    baseUrl: (saved.baseUrl ?? preset.baseUrl).trim(),
    model: (saved.model ?? preset.model).trim(),
  };
}

export const chatRequest = (config, system, messages, extra = {}) => ({
  kind: config.kind,
  baseUrl: config.baseUrl,
  model: config.model,
  keyId: config.id,
  system,
  messages,
  ...extra,
});
