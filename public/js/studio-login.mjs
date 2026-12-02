// Application-specific route/configuration only. The shared panel is central.
export function bindStudioLogin(host, {language='en',load=()=>import('https://oauth.skoonline.org/sdk/studio.js'),navigate=url=>window.location.assign(url)}={}) {
  let cancelled=false,controller,currentLanguage=language;
  const ready=Promise.resolve().then(load).then(studio=>{
    if(cancelled)return;
    if(typeof studio.mountGoogleSignIn!=='function')throw Error('Shared sign-in unavailable');
    controller=studio.mountGoogleSignIn(host,{language:currentLanguage,app:{name:'NeoCohMetrix'},signIn:({signal}={})=>{if(!signal?.aborted)navigate('/api/auth/login')}});
    delete host.dataset.studioUnavailable;
  }).catch(()=>{if(!cancelled){host.dataset.studioUnavailable='true';host.setAttribute('role','status');host.textContent='Shared sign-in is unavailable. Reload to try again.'}});
  return {ready,updateLanguage(value){currentLanguage=value;controller?.updateLanguage?.(value);controller?.refresh?.()},destroy(){if(cancelled)return;cancelled=true;controller?.destroy();host.replaceChildren()}};
}

if(typeof document!=='undefined'){
  const host=document.querySelector('[data-studio-login-host]');
  if(host){
    const binding=bindStudioLogin(host,{language:document.documentElement.lang||'en'});
    const observer=new MutationObserver(()=>binding.updateLanguage(document.documentElement.lang||'en'));
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
    window.addEventListener('pagehide',event=>{if(event.persisted)return;observer.disconnect();binding.destroy()},{once:true});
  }
}
