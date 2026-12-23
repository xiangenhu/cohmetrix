/** Studio UI locale policy. Persist canonical native codes; zh retains existing GCS registry. */
const I18nConfig = (() => {
  const KEY='ncm_i18n_lang';
  const OPTIONS=Object.freeze([['en','English'],['zh','简体中文'],['zh-tw','繁體中文'],['ja','日本語'],['ko','한국어'],['vi','Tiếng Việt'],['th','ไทย'],['hi','हिन्दी'],['ar','العربية'],['es','Español'],['fr','Français'],['de','Deutsch'],['it','Italiano'],['pt','Português'],['ru','Русский']].map(([value,label])=>Object.freeze({value,label})));
  function normalize(value) {
    const v=String(value||'').trim().toLowerCase().replaceAll('_','-');
    if(/^zh-(hant|tw|hk|mo)(-|$)/.test(v))return 'zh-tw';
    if(v==='zh'||/^zh-(hans|cn|sg)(-|$)/.test(v))return 'zh';
    const code=v.split('-')[0];return OPTIONS.some(o=>o.value===code)?code:null;
  }
  function getCookie(){try{const m=document.cookie.match(/(?:^|;\s*)ncm_i18n_lang=([^;]*)/);return m?decodeURIComponent(m[1]):null;}catch{return null;}}
  function stored(){try{return localStorage.getItem(KEY);}catch{return null;}}
  function detectLanguage(){
    const url=new URLSearchParams(window.location.search).get('lang');
    return normalize(url)||normalize(getCookie())||normalize(stored())||normalize(navigator.language)||'en';
  }
  let current=null;
  function isRTL(lang){return normalize(lang)==='ar';}
  function applyDirection(lang){document.documentElement.dir=isRTL(lang)?'rtl':'ltr';document.documentElement.lang=lang==='zh'?'zh-CN':lang==='zh-tw'?'zh-TW':lang;}
  function setLanguage(raw){
    const lang=normalize(raw);if(!lang)throw Error('Unsupported UI language');
    current=lang;try{localStorage.setItem(KEY,lang);}catch{}
    document.cookie=KEY+'='+encodeURIComponent(lang)+';max-age=31536000;path=/;SameSite=Lax';
    applyDirection(lang);return lang;
  }
  return {detectLanguage,setLanguage,getLanguage:()=>current||detectLanguage(),isRTL,applyDirection,normalize,options:()=>OPTIONS.slice()};
})();
window.I18nConfig=I18nConfig;
