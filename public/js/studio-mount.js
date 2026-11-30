// NeoCohMetrix integration only: rendering and behavior are owned by the gateway.
const host = document.getElementById('studio-footer-host');
if (host) {
  try {
    const { mountStudioFooter, STUDIO_RELEASE } = await import('https://oauth.skoonline.org/sdk/v2.0.0-preview.2/studio.js');
    if (STUDIO_RELEASE !== '2.0.0-preview.2') throw Error('Unexpected Studio release');
    const language = typeof I18nConfig !== 'undefined'
      ? I18nConfig.detectLanguage() : document.documentElement.lang || 'en';
    mountStudioFooter(host, { language, appUrl: window.location.href });
  } catch {
    console.warn('Studio footer unavailable.');
  }
}
