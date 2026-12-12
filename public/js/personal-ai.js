// Configuration uses the gateway-owned panel independently of native billing.
let launcher, sequence = 0;
export async function mount({
  load = () => import('https://oauth.skoonline.org/sdk/studio.js'),
  fetcher = fetch, doc = document, auth = Auth, loc = location,
  t = source => typeof I18nEngine !== 'undefined' ? I18nEngine.translateSource(source) : source,
} = {}) {
  const ticket = ++sequence;
  launcher?.destroy(); launcher = null;
  const config = await request('config');
  if (ticket !== sequence) return null;
  if (config.origin !== 'https://oauth.skoonline.org') throw Error('Invalid gateway origin.');
  const styleUrl = 'https://oauth.skoonline.org/sdk/studio.css';
  const existingStyle = doc.querySelector('link[data-sko-studio-css]');
  if (existingStyle && existingStyle.href !== styleUrl) throw Error('Unexpected Studio stylesheet.');
  if (!existingStyle) { const link=doc.createElement('link');link.rel='stylesheet';link.href=styleUrl;link.dataset.skoStudioCss='true';doc.head.appendChild(link); }
  const shared = await load();
  if (ticket !== sequence) return null;
  if (typeof shared.mountAccountLauncher !== 'function' || typeof shared.openGenAISetup !== 'function') throw Error('Shared account settings unavailable.');
  const {mountAccountLauncher,openGenAISetup}=shared;
  let host = doc.getElementById('personal-ai-panel-host');
  if (!host) { host = doc.createElement('div'); host.id = 'personal-ai-panel-host'; doc.body.appendChild(host); }
  async function request(path, method = 'GET', body) {
    const response = await fetcher('/api/studio/' + path, {
      method, credentials: 'same-origin', cache: 'no-store',
      headers: { ...auth.getHeaders(), Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await response.json();
    if (!response.ok) throw Error(data.error || 'Studio settings unavailable.');
    return data;
  }
  launcher = mountAccountLauncher(host, {
    t, launcher: false, capacityOnly: true,
    account: { load: () => request('account') },
    smtp: { load: () => request('smtp') },
    genai: {
      capabilities: ['text'],
      load: () => request('ai/settings'),
      refreshConnections: () => request('ai/settings'),
      saveCapacities: value => request('ai/capacities', 'PUT', value),
      connect: async ({ capability, signal } = {}) => {
        const result = await request('ai/connect', 'POST', { capability });
        if (result.loginUrl) {
          const url = new URL(result.loginUrl);
          if (url.origin !== config.origin || !['/genai/auth/email', '/genai/auth/login'].includes(url.pathname)) throw Error('Invalid Studio destination.');
          loc.assign(url.href); return;
        }
        return openGenAISetup({ handoff: result.handoff, gatewayOrigin: config.origin, signal, t });
      },
      disconnect: () => request('ai/disconnect', 'POST', {}),
    },
  });
  return launcher;
}
