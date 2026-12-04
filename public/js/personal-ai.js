let launcher;
export async function mount() {
  if (launcher) { launcher.destroy(); launcher = null; }
  const response = await fetch('/api/auth/config');
  if (!response.ok) throw Error('Account settings unavailable.');
  const config = await response.json();
  const gateway = new URL(config.genaiOrigin || config.gatewayUrl);
  if (gateway.protocol !== 'https:' || gateway.origin !== gateway.href.replace(/\/$/, '')) throw Error('Invalid gateway origin.');
  const styleUrl = 'https://oauth.skoonline.org/sdk/studio.css';
  const existingStyle = document.querySelector('link[data-sko-studio-css]');
  if (existingStyle && existingStyle.href !== styleUrl) throw Error('Unexpected Studio stylesheet release.');
  if (!existingStyle) { const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = styleUrl; link.dataset.skoStudioCss = 'true'; document.head.appendChild(link); }
  if (config.personalAIEnabled !== true) throw Error('Personal AI is disabled by the administrator.');
  let host = document.getElementById('personal-ai-panel-host');
  if (!host) { host = document.createElement('div'); host.id = 'personal-ai-panel-host'; document.body.appendChild(host); }
  const shared = await import('https://oauth.skoonline.org/sdk/studio.js');
  if (typeof shared.mountAccountLauncher !== 'function' || typeof shared.openGenAISetup !== 'function') throw Error('AI settings unavailable.');
  const { mountAccountLauncher, openGenAISetup } = shared;
  host.replaceChildren();
  async function request(path, method = 'GET') {
    const result = await fetch('/api/ai/' + path, { method, headers: Auth.getHeaders() });
    const data = await result.json();
    if (!result.ok) throw Error(data.error || 'AI settings unavailable.');
    return data;
  }
  launcher = mountAccountLauncher(host, {
    capacityOnly: true,
    launcher: false,
    genai: {
      capabilities: ['text'],
      load: () => request('status'),
      connect: async () => {
        const handoff = await request('connect', 'POST');
        await openGenAISetup({ handoff, gatewayOrigin: gateway.origin });
      },
      disconnect: () => request('connection', 'DELETE'),
      select: async () => { throw Error('Use Connect / Manage AI to select or refresh your provider and model.'); },
    },
  });
  return launcher;
}
