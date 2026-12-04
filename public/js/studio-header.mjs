import { mountStudioHeader } from 'https://oauth.skoonline.org/sdk/studio.js';

const host = document.getElementById('studio-header-host');
if (host) {
  let header, panel, panelReason = 'AI settings are loading.', mountedFor = '', generation = 0;
  const landing = !document.getElementById('app-content');
  const embedded = window.self !== window.top || new URL(location.href).searchParams.get('embed') === '1';
  const native = name => typeof App !== 'undefined' && App.isEnabled(name);
  const session = () => typeof Auth !== 'undefined' ? Auth.getUser() : null;
  const t = source => typeof I18nEngine !== 'undefined' ? I18nEngine.translateSource(source) : source;
  const role = () => session()?.isAdmin === true ? 'admin' : session()?.authenticated ? 'user' : 'public';
  function focusHelp() { host.shadowRoot?.querySelector('[data-studio-focus="Help"]')?.focus(); }
  function config() {
    const user = session();
    const authenticated = user?.authenticated === true && typeof user.user?.email === 'string';
    const pageKey = landing ? 'landing' : App.getScreen();
    const navigation = landing ? [
      { id: 'workspace', label: t('Workspace'), href: '/', run: () => authenticated ? location.assign('/') : window.openLogin() },
      { id: 'science', label: t('The science'), href: '#s-framework' },
    ] : [
      { id: 'upload', label: t('Home'), run: () => App.showScreen('upload'), active: pageKey === 'upload' },
      { id: 'process', label: t('Analysis'), run: () => App.showScreen('process'), active: pageKey === 'process', disabled: !native('process') },
      { id: 'results', label: t('Results'), run: () => App.showScreen('results'), active: pageKey === 'results', disabled: !native('results') },
      { id: 'review', label: t('Review'), run: () => App.showScreen('review'), active: pageKey === 'review', disabled: !native('review') },
      { id: 'cost', label: t('Usage & cost'), run: () => TokenFooter.openModal(), authorized: authenticated },
      { id: 'admin', label: t('Admin'), run: () => Admin.openAdmin(), authorized: authenticated && user.isAdmin === true, active: pageKey === 'admin' },
    ];
    return {
      appId: 'neocohmetrix', appUrl: location.origin, pageKey,
      identity: { name: 'NeoCohMetrix', logo: '/studio-mark.svg', home: landing ? '/landing.html' : '/',
        subtitle: 'Cohesion analysis', navigate: () => landing ? window.scrollTo({top:0,behavior:'smooth'}) : App.showScreen('upload') },
      navigation, t, contextMode: embedded ? 'embedded' : 'normal', embeddedControls: ['language','help'],
      language: { value: I18nConfig.getLanguage(), options: languages, change: changeLanguage },
      theme: { value: landing ? 'dark' : 'light', options: [{value:'light',label:t('Light')},{value:'dark',label:t('Dark')}], available: false, reason: t('U05: Existing scientific and public page palettes are fixed for each view.') },
      help: typeof window.contextualHelp?.openStudio === 'function' ? { open: context => window.contextualHelp.openStudio({...context,pageKey,role:role()}) } : {available:false,reason:t('U11: Native contextual Help is unavailable.')},
      feedback: {available:false,reason:t('U09: Automatic BUG LRS capture exists, but no authorized manual feedback launcher is connected.')},
      auth: { authenticated, identity: authenticated ? {name:user.user.name || user.user.email} : undefined, role: role() },
      login: {open: () => landing ? window.openLogin() : Auth.login()},
      profile: panel ? {open: () => panel.open()} : {available:false,reason:t(panelReason)},
      logoutApp: {open: async () => { const result = await Auth.logout(); if(result === false)throw Error('Sign-out unavailable'); }},
      logoutStudio: {available:false,reason:t('U03: Verified Studio-wide logout is not connected to this native session.')},
    };
  }
  function render() { if(header)header.update(config()); else header=mountStudioHeader(host,config()); }
  async function account() {
    const email = session()?.user?.email || '';
    if(email===mountedFor)return;
    mountedFor=email; const run=++generation;
    panel?.destroy(); panel=null;
    if(!email){render();return;}
    try {
      const module=await import('/js/personal-ai.js');
      const next=await module.mount();
      if(run!==generation){next?.destroy();return;}
      panel=next;
    } catch { panelReason='U06/U07: Personal text AI is unavailable or disabled by the administrator.'; }
    render();
  }
  const baseLanguages=[{value:'en',label:'English'}];
  let languages=baseLanguages;
  try {
    const response=await fetch('/api/i18n/languages');
    if(response.ok){const data=await response.json();languages=[...baseLanguages,...(data.languages||[]).filter(item=>typeof item.code==='string'&&item.code!=='en').map(item=>({value:item.code,label:item.name||item.code}))];}
  }catch{}
  const current=I18nConfig.detectLanguage();
  if(!languages.some(item=>item.value===current))languages.push({value:current,label:current});
  I18nConfig.setLanguage(current);
  await I18nEngine.init(current,'auto');
  await I18nUtils.precomputeHashes(['Language','Appearance','Help','BugFix & feedback','Profile & AI','Sign in','Navigation','Close','Sign out of this app','Sign out of Studio','Home','Analysis','Results','Review','Admin','Usage & cost','Workspace','The science']);
  async function changeLanguage(value) {
    if(!languages.some(item=>item.value===value))throw Error('Unsupported language');
    const url=new URL(location.href);url.searchParams.set('lang',value);history.replaceState(history.state,'',url);
    await I18nEngine.switchLanguage(value);
    window.dispatchEvent(new Event('i18n:languagechange'));
    render();
  }
  document.addEventListener('ncm:navigationchange',render);
  document.addEventListener('ncm:authchange',()=>{render();void account();});
  document.addEventListener('ncm:helpclosed',focusHelp);
  window.addEventListener('i18n:languagechange',render);
  render();
  if(landing && typeof Auth !== 'undefined')await Auth.refreshIdentity();
  await account();
}
