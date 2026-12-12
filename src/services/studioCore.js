'use strict';
const {Router}=require('express'),crypto=require('node:crypto'),{AsyncLocalStorage}=require('node:async_hooks');
const {createStudioAI,fromEnvironment}=require('./studioAI'),{createBindings}=require('./studioBindings');
const hash=value=>crypto.createHash('sha256').update(String(value)).digest('hex');
const fault=(message,status=403)=>Object.assign(Error(message),{status});
function createStudio({storage,authService,config=fromEnvironment(),fetchImpl=fetch,verifyGatewayToken=token=>require('./identityGateway').validateGatewayToken(token)}){
 const context=new AsyncLocalStorage(),cookie={httpOnly:true,secure:true,sameSite:'lax',path:'/'};
 const names={session:'__Host-ncm-studio',identity:'__Host-ncm-studio-proof',ai:'__Host-ncm-ai-proof',guest:'__Host-ncm-guest'};
 const cookies=req=>Object.fromEntries(String(req.headers.cookie||'').split(';').map(item=>{const i=item.indexOf('=');return i<0?[]:[item.slice(0,i).trim(),item.slice(i+1).trim()];}).filter(x=>x.length===2));
 const path=key=>{if(!/^(pending|grants|identities|owners|bindings|operations)\/[a-f0-9]{64}$/.test(key))throw fault('Invalid Studio storage key.');return 'studio/v1/'+key+'.json';};
 const read=async key=>(await storage._readVersioned(path(key))).data;
 async function mutate(key,change){for(let attempt=0;attempt<5;attempt++){const current=await storage._readVersioned(path(key)),next=await change(current.data);try{await storage.bucket.file(path(key)).save(JSON.stringify(next),{resumable:false,contentType:'application/json',metadata:{cacheControl:'private, no-store'},preconditionOpts:{ifGenerationMatch:current.generation}});return next;}catch(error){if(error.code!==412||attempt===4)throw error;}}throw fault('Concurrent Studio update.',409);}
 const ai=createStudioAI({config,read,mutate,fetchImpl}),bindings=createBindings({key:config.encryptionKey,read,mutate});
 async function native(req){
  const sid=String(req.headers.authorization||'').replace(/^Bearer /i,'')||req.query?.token;if(!sid)return null;
  const result=await authService.verifyToken(sid),user=result?.user||result;if(!user||typeof user.email!=='string'||!user.email.trim())throw fault('Sign in to NeoCohMetrix again.',401);
  const email=user.email.trim().toLowerCase();return {owner:email,email,user:{name:user.name,email,role:'user'},sid};
 }
 async function callbackUser(req){const session=cookies(req)[names.session],record=await bindings.resolve(session),result=await authService.verifyToken(record.bearer),user=result?.user||result;if(!user||user.email?.trim().toLowerCase()!==record.email)throw fault('The initiating account changed.',401);return {owner:record.owner,email:record.email,session};}
 const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
 const router=Router();router.use((req,res,next)=>{res.set({'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; frame-ancestors 'self'"});next();});
 router.get('/oauth/callback',wrap(async(req,res)=>{let connected=false;try{const actor=await callbackUser(req);await ai.finishIdentity(actor.owner,actor.email,actor.session,req.query.state,cookies(req)[names.identity],req.query.code);connected=true;}catch{}res.clearCookie(names.identity,cookie);res.redirect('/app.html?profile_ai='+(connected?'identity':'failed'));}));
 router.get('/ai/callback',wrap(async(req,res)=>{let connected=false;try{const actor=await callbackUser(req);await ai.finish(actor.owner,actor.session,req.query.state,cookies(req)[names.ai],req.query.code);connected=true;}catch{}res.clearCookie(names.ai,cookie);res.type('html').send('<!doctype html><title>AI setup</title><p id="sko-link-result" data-result="'+(connected?'connected':'connection-failed')+'">'+(connected?'Connected. Close this panel to return.':'Setup failed. Reopen Profile & AI.')+'</p>');}));
 router.use((req,res,next)=>{if((req.headers.origin||!['GET','HEAD'].includes(req.method))&&req.headers.origin!==new URL(config.appUrl).origin)return res.status(403).json({error:'Open Studio settings from NeoCohMetrix.'});next();});
 function guest(req,res){let id=cookies(req)[names.guest];if(!/^[A-Za-z0-9_-]{43}$/.test(id||'')){id=crypto.randomBytes(32).toString('base64url');res.cookie(names.guest,id,{...cookie,maxAge:31536000000});}return id;}
 router.get('/guest/status',wrap(async(req,res)=>{const capability=req.query.capability||'text';if(capability!=='text')throw fault('Unsupported app capacity.',400);res.json(await ai.proxy('/services/guest/status',{body:{guestId:guest(req,res),capability}}));}));
 router.use((req,res,next)=>Promise.resolve(native(req)).then(actor=>{if(!actor||!actor.sid)return res.status(401).json({error:'Finish application sign-in first.'});if(actor.impersonated)return res.status(403).json({error:'Leave impersonation before changing personal AI.'});req.studioActor=actor;next();}).catch(next));
 router.get('/config',(req,res)=>res.json({configured:config.configured,origin:config.origin}));
 router.get('/account',(req,res)=>res.json({configured:true,message:req.studioActor.user.name||req.studioActor.email,details:[req.studioActor.email,req.studioActor.user.role]}));
 router.get('/smtp',(req,res)=>res.json(require('./studioMail').createStudioMail({config,fetchImpl}).status()));
 router.post('/smtp/self-test',wrap(async(req,res)=>{if(req.body.confirm!==true)return res.status(400).json({error:'Confirm sending to your own account.'});res.json(await require('./studioMail').createStudioMail({config,fetchImpl}).send({to:req.studioActor.email,subject:'NeoCohMetrix account email check',text:'You requested this check from your signed-in NeoCohMetrix account.',requestId:req.body.requestId}));}));
 router.get('/ai/settings',wrap(async(req,res)=>res.json(await ai.settings(req.studioActor.owner))));
 router.post('/ai/connect',wrap(async(req,res)=>{const actor=req.studioActor;let session=cookies(req)[names.session];try{const old=await bindings.resolve(session);if(old.owner!==actor.owner||old.bearer!==actor.sid)session=null;}catch{session=null;}if(!session)session=await bindings.create(actor.owner,actor.email,actor.sid);const link=await ai.begin(actor.owner,session,req.body.capability,actor.email),result=link.requiresIdentity?await ai.beginIdentity(actor.owner,actor.email,session):link;res.cookie(names.session,session,{...cookie,maxAge:3600000});res.cookie(link.requiresIdentity?names.identity:names.ai,result.state,{...cookie,maxAge:600000});res.json(link.requiresIdentity?{loginUrl:result.url}:{handoff:result.handoff});}));
 router.put('/ai/capacities',wrap(async(req,res)=>res.json(await ai.save(req.studioActor.owner,req.body))));
 router.post('/ai/disconnect',wrap(async(req,res)=>{await ai.disconnect(req.studioActor.owner);res.json({ok:true});}));
 router.use((error,req,res,next)=>res.status(error.status>=400&&error.status<600?error.status:503).json({error:config.configured?'Studio setup could not complete. Sign in again or reconnect the same account.':'The administrator must bind this app’s central Studio registration and encrypted storage.'}));
 const middleware=(req,res,next)=>{if(!req.path.startsWith('/api/')||req.path.startsWith('/api/studio/')||req.path.startsWith('/api/auth/'))return next();Promise.resolve(native(req)).then(async actor=>{if(actor)actor.centralMode=await ai.hasGrant(actor.owner);context.run(actor?{actor}:{guestId:guest(req,res)},next);}).catch(next);};
 async function complete({systemPrompt,userPrompt,maxTokens,jsonMode}){
  const current=context.getStore();if(!current||current.actor?.impersonated||current.actor?.legacyOnly)return null;
  const messages=[{role:'system',content:String(systemPrompt||'')+(jsonMode?'\nReturn valid JSON only.':'')},{role:'user',content:String(userPrompt||'')}];
  if(current.guestId)return ai.proxy('/services/guest/execute',{body:{guestId:current.guestId,capability:'text',messages,...(maxTokens?{maxTokens}:{}),requestId:crypto.randomUUID()}});
  const settings=await ai.settings(current.actor.owner);if(!settings.linked)return null;if(!settings.defaults.text)throw fault('Choose Chat in Profile & AI.',409);
  // Signed-in text dispatch is completed by the service's fixed token adapter.
  return ai.executeText(current.actor.owner,messages,maxTokens);
 }
 async function endSetup(req,res){const session=cookies(req)[names.session];if(!session)return;if(req.headers.origin!==new URL(config.appUrl).origin)throw fault('Open account controls from this app.');await bindings.revoke(session);for(const name of [names.session,names.identity,names.ai])res.clearCookie(name,cookie);}
 const hasPersonal=()=>!!context.getStore()?.actor?.centralMode;
 return {router,middleware,complete,endSetup,hasPersonal,context,ai};
}
module.exports={createStudio};
