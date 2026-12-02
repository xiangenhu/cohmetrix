// NeoCohMetrix integration only: rendering and behavior are owned by the gateway.
const host = document.getElementById('studio-footer-host');
if (host) {
  try {
    const { mountStudioFooter } = await import('https://oauth.skoonline.org/sdk/studio.js');
    if (typeof mountStudioFooter !== 'function') throw Error('Unexpected Studio release');
    let mounted, previousLanguage;
    function render(language) {
      if (language === previousLanguage) return;
      mounted?.destroy();
      mounted = mountStudioFooter(host, { language, appUrl: window.location.href });
      previousLanguage = language;
    }
    // The existing i18n config updates <html lang> on language changes.
    render(typeof I18nConfig !== 'undefined'
      ? I18nConfig.detectLanguage() : document.documentElement.lang || 'en');
    const observer = new MutationObserver(() => {
      render(document.documentElement.lang || 'en');
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  } catch {
    console.warn('Studio footer unavailable.');
  }
}
