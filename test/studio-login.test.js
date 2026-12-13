const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const host=()=>({dataset:{},textContent:'',setAttribute(k,v){this[k]=v},replaceChildren(){this.textContent=''}});
test('shared panel retains the verified route, language, abort signal and single cleanup',async()=>{
 const {bindStudioLogin}=await import('../public/js/studio-login.mjs');let options,disposed=0;const node=host(),navigated=[];
 const binding=bindStudioLogin(node,{language:'zh-Hant',navigate:url=>navigated.push(url),load:async()=>({mountLogin(target,config){assert.equal(target,node);options=config;return {destroy(){disposed++}}}})});
 await binding.ready;assert.equal(options.appId,'neocohmetrix');assert.equal(options.language,'zh-Hant');
 const abort=new AbortController();abort.abort();options.onSignIn('google',{signal:abort.signal});assert.equal(navigated.length,0);
 options.onSignIn('google',{signal:new AbortController().signal});options.onSignIn('email',{signal:new AbortController().signal});assert.deepEqual(navigated,['/api/auth/login?method=google','/api/auth/login?method=email']);binding.destroy();binding.destroy();assert.equal(disposed,1);
});
test('a cancelled or unavailable SDK never creates a native Google fallback',async()=>{
 const {bindStudioLogin}=await import('../public/js/studio-login.mjs');let count=0;
 const cancelled=bindStudioLogin(host(),{load:async()=>({mountLogin(){count++}})});cancelled.destroy();await cancelled.ready;assert.equal(count,0);
 const node=host(),failed=bindStudioLogin(node,{load:async()=>{throw Error('outage')}});await failed.ready;assert.equal(node.dataset.studioUnavailable,'true');assert.equal(node.role,'status');
});
test('a language change while the shared SDK loads is applied to the mounted panel',async()=>{
 const {bindStudioLogin}=await import('../public/js/studio-login.mjs');let config;
 const binding=bindStudioLogin(host(),{language:'en',load:async()=>({mountLogin(_host,options){config=options;return {destroy(){}}}})});
 binding.updateLanguage('zh-Hant');await binding.ready;assert.equal(config.language,'zh-Hant');binding.destroy();
});
test('failed durable logout retains the opaque browser token for a safe retry',async()=>{
 const values=new Map([['ncm_gateway_token','ncm_synthetic']]);let notified=0;
 const context={sessionStorage:{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},fetch:async()=>({ok:false}),window:{alert(){notified++}},console};
 vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/auth.js'),'utf8')+'\nglobalThis.api=Auth;',context);
 assert.equal(await context.api.logout(),false);assert.equal(values.get('ncm_gateway_token'),'ncm_synthetic');assert.equal(notified,1);
});

test('normal entry delegates popup and both provider forms entirely to the canonical SDK',()=>{
 const html=fs.readFileSync(require.resolve('../public/landing.html'),'utf8');assert.ok(html.includes('data-studio-login-host'));assert.doesNotMatch(html,/id="(?:signin-email|signin-password|register-email|register-password|reset-password)"|showLoginView\(/);
});
