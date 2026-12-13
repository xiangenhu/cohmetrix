// Application-specific route/configuration only. The shared panel is central.
export function bindStudioLogin(host, {language='en',load=()=>import('https://oauth.skoonline.org/sdk/studio.js'),navigate=url=>window.location.assign(url)}={}) {
  let cancelled=false,controller,currentLanguage=language;
  const ready=Promise.resolve().then(load).then(studio=>{
    if(cancelled)return;
    if(typeof studio.mountLogin!=='function')throw Error('Shared sign-in unavailable');
    controller=studio.mountLogin(host,{emailStart:'/api/auth/login?method=email',appId:'neocohmetrix',appName:'NeoCohMetrix',language:currentLanguage,onSignIn:(method,{signal})=>{if(!cancelled&&!signal.aborted)navigate('/api/auth/login?method='+method)}});
    delete host.dataset.studioUnavailable;
  }).catch(()=>{if(!cancelled){host.dataset.studioUnavailable='true';host.setAttribute('role','status');host.textContent='Shared sign-in is unavailable. Reload to try again.'}});
  return {ready,open:()=>ready.then(()=>cancelled?false:controller?.open()),updateLanguage(value){currentLanguage=value;controller?.update?.({language:value})},destroy(){if(cancelled)return;cancelled=true;controller?.destroy();host.replaceChildren()}};
}

if(typeof document!=='undefined'){
  const host=document.querySelector('[data-studio-login-host]');
  if(host){
    const binding=bindStudioLogin(host,{language:document.documentElement.lang||'en'});
    const win=document.defaultView;win.NeoStudioLogin=binding;
    if(win.__ncmLoginRequested){win.__ncmLoginRequested=false;void binding.open();}
    const observer=new MutationObserver(()=>binding.updateLanguage(document.documentElement.lang||'en'));
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
    window.addEventListener('pagehide',event=>{if(event.persisted)return;observer.disconnect();binding.destroy();delete document.defaultView.NeoStudioLogin},{once:true});
  }
}
