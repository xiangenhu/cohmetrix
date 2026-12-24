import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const {chromium}=await import(pathToFileURL(process.env.STUDIO_BROWSER_DRIVER).href);
const server=spawn(process.execPath,['src/server.js'],{env:{...process.env,PORT:'3306',GENAI_ENABLED:'false',ANTHROPIC_API_KEY:'offline-header-fixture'},stdio:'ignore'});
const origin='http://127.0.0.1:3306';
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/google-chrome',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const rows=[];await mkdir('artifacts/studio-header',{recursive:true});
async function fixture(context,{signedIn=true,isAdmin=false,personalAIEnabled=false}={}){
  await context.addInitScript(({signedIn})=>{if(window.self!==window.top)return;if(signedIn)sessionStorage.setItem('ncm_gateway_token','native-fixture');localStorage.setItem('ncm_i18n_lang','en');},{signedIn});
  const requests=[];
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin==='https://oauth.skoonline.org'){
      if(process.env.STUDIO_TEST_ASSETS){const name=url.pathname.split('/').at(-1);try{return route.fulfill({status:200,contentType:name.endsWith('.css')?'text/css':'application/javascript',body:await readFile(process.env.STUDIO_TEST_ASSETS+'/'+name)});}catch{return route.abort();}}
      return route.continue();
    }
    if(url.origin!==origin)return route.abort();
    if(!url.pathname.startsWith('/api/'))return route.continue();
    requests.push({path:url.pathname,method:route.request().method(),body:route.request().postData()});
    let data={},status=200;
    if(url.pathname==='/api/auth/config')data={gatewayUrl:'https://oauth.skoonline.org',genaiOrigin:'https://oauth.skoonline.org',personalAIEnabled};
    else if(url.pathname==='/api/studio/config')data={configured:true,origin:'https://oauth.skoonline.org'};
    else if(url.pathname==='/api/studio/account')data={configured:true,message:'Fixture learner',details:['learner@example.com']};
    else if(url.pathname==='/api/studio/ai/settings')data={configured:true,linked:false,providers:[],defaults:{}};
    else if(url.pathname==='/api/studio/smtp')data={configured:true,message:'Mocked SMTP configuration; no mail sent'};
    else if(url.pathname==='/api/ai/status')data={configured:true,linked:false,providers:[],selectedProviderId:null};
    else if(url.pathname==='/api/auth/me'){status=signedIn?200:401;data={authenticated:signedIn,user:{email:'learner@example.com',name:'Fixture learner',provider:'email'},isAdmin};}
    else if(url.pathname==='/api/i18n/languages')data={languages:[{code:'zh',name:'中文'},{code:'ar',name:'العربية'}]};
    else if(url.pathname==='/api/i18n/load')data={translations:{}};
    else if(url.pathname==='/api/i18n/translate'){const body=route.request().postDataJSON();data={translation:body.text};}
    else if(url.pathname==='/api/config/help-hover')data={enabled:false,dwellMs:2000};
    else if(url.pathname==='/api/projects')data={projects:[]};
    else if(url.pathname==='/api/documents')data={documents:[]};
    else if(url.pathname==='/api/results')data={results:[]};
    else if(url.pathname==='/api/quota')data={quota:10,spent:0,remaining:10};
    else if(url.pathname==='/api/quota/config')data={};
    else if(url.pathname==='/api/tokens')data={session:{},analysis:{}};
    else if(url.pathname==='/api/telemetry/bug-report')data={success:true};
    else if(url.pathname==='/api/auth/logout')data={message:'Logged out'};
    else if(url.pathname==='/api/meta'||url.pathname==='/api/genres')return route.continue();
    else {status=503;data={error:'Offline UI fixture. No paid AI or production storage is used.'};}
    return route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)});
  });return requests;
}
async function geometry(page,width){const result=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));assert(result.width===width&&result.scroll<=width+1,JSON.stringify(result));return result;}
try{
  for(let i=0;i<100;i++){try{if((await fetch(origin+'/health')).ok)break;}catch{}if(i===99)throw Error('Native server unavailable');await new Promise(resolve=>setTimeout(resolve,100));}
  for(const width of (process.env.STUDIO_TEST_WIDTHS?process.env.STUDIO_TEST_WIDTHS.split(',').map(Number):[1280,768,390,320])){
    for(const path of (process.env.STUDIO_TEST_PATHS?process.env.STUDIO_TEST_PATHS.split(','):['/','/index.html','/app.html','/landing.html'])){
      const context=await browser.newContext({viewport:{width,height:900}});const requests=await fixture(context);const page=await context.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
      const row={path,width,status:'FAIL'};
      try{
        await page.goto(origin+path,{waitUntil:'domcontentloaded'});
        const header=page.locator('header[data-studio-header="u04"]');await header.waitFor({timeout:30000});
        await page.locator('footer.studio-footer').waitFor();assert.equal(await header.count(),1);
        assert.equal(await page.locator('#cx-help-chip,.i18n-selector,#user-bar').count(),0);
        row.geometry=await geometry(page,width);
        if(path!=='/landing.html'){
          await page.locator('#proj-create-input').waitFor();await page.locator('#proj-create-input').fill('Private unsent project draft');
          await page.evaluate(()=>{App.enableNav('btn-process');App.enableNav('btn-results');App.enableNav('btn-review');});
        }
        const expectedLocales=['en','zh','zh-tw','ja','ko','vi','th','hi','ar','es','fr','de','it','pt','ru'];
        for(const value of ['zh','zh-tw','ar','en']){
          await header.locator('[data-studio-focus="Language"]').click();assert.deepEqual(await header.getByRole('combobox').locator('option').evaluateAll(nodes=>nodes.map(n=>n.value)),expectedLocales);await header.getByRole('combobox').selectOption(value);await page.waitForFunction(value=>document.documentElement.lang===(value==='zh'?'zh-CN':value==='zh-tw'?'zh-TW':value),value);await geometry(page,width);
        }
        if(path==='/landing.html'){
          await page.evaluate(()=>openLogin());
          await page.getByRole('button',{name:'Continue with Google',exact:true}).waitFor();
          assert.equal(await page.getByRole('button',{name:'Continue with email',exact:true}).count(),1);
          assert.equal(await page.locator('#signin-email,#signin-password,#register-password').count(),0);
          await geometry(page,width);await page.keyboard.press('Escape');
        }
        if(path!=='/landing.html')assert.equal(await page.locator('#proj-create-input').inputValue(),'Private unsent project draft');
        await header.locator('[data-studio-focus="Help"]').click();await page.locator('#cx-help-card.open').waitFor();
        assert.equal(requests.filter(x=>x.path==='/api/help/ask').length,0);
        await page.locator('#cxh-close').click();assert(await header.locator('[data-studio-focus="Help"]').evaluate(el=>el===el.getRootNode().activeElement));
        if(path!=='/landing.html'){
          await page.locator('#proj-create-input').focus();await page.keyboard.press('Shift');await page.keyboard.press('Shift');
          assert.equal(await page.locator('#cx-help-card.open').count(),0);
        }
        await page.locator('body').click({position:{x:1,y:1}});await page.keyboard.press('Shift');await page.keyboard.press('Shift');await page.locator('#cx-help-card.open').waitFor();await page.keyboard.press('Escape');
        assert.deepEqual(errors,[]);
        row.status='PASS';if(path==='/app.html')await page.screenshot({path:`artifacts/studio-header/native-${width}.png`});
      }catch(error){row.error=error.message;row.helpGeometry=await page.locator('#cx-help-card').evaluate(el=>{const b=el.getBoundingClientRect(),s=getComputedStyle(el);return {x:b.x,y:b.y,width:b.width,height:b.height,top:s.top,left:s.left,transform:s.transform,visibility:s.visibility,scrollY:window.scrollY,innerHeight:window.innerHeight}}).catch(()=>null);await page.screenshot({path:`artifacts/studio-header/failure-${width}-${path.replaceAll('/','_')}.png`}).catch(()=>{});}
      rows.push(row);console.log(JSON.stringify(row));await context.close();
    }
  }
  const context=await browser.newContext({viewport:{width:390,height:900}});await fixture(context,{personalAIEnabled:false});const page=await context.newPage();
  await page.goto(origin+'/app.html');const header=page.locator('header[data-studio-header="u04"]');await header.waitFor();
  await header.locator('.studio-profile > button').click();const profile=header.getByRole('button',{name:'Profile & AI',exact:true}).last();
  await page.waitForFunction(()=>[...document.querySelectorAll('[data-studio-header-host]')].some(host=>[...host.shadowRoot.querySelectorAll('[data-studio-focus="Profile & AI"]')].some(button=>!button.hasAttribute('aria-haspopup')&&!button.disabled)));
  if(!await profile.isVisible())await header.locator('.studio-profile > button').click();
  await profile.click();const dialog=page.getByRole('dialog',{name:'Profile and AI settings',exact:true});await dialog.waitFor();
  // The central panel now uses capacity-first labels. Assert usable controls
  // and the app's supported capability instead of an obsolete heading.
  const mine=dialog.getByRole('button',{name:'My AI Capacities',exact:true});
  await mine.waitFor();assert(await mine.isEnabled());
  const forApp=dialog.getByRole('button',{name:'My AI Capacities for this APP',exact:true});
  assert.equal(await forApp.getAttribute('aria-pressed'),'true');
  await dialog.locator('fieldset[data-capability="text"]').waitFor({timeout:5000});
  assert.equal(await dialog.locator('fieldset[data-capability]').count(),1);
  assert.equal(await dialog.locator('[data-capability="speech"]').count(),0);
  await dialog.getByRole('button',{name:'Close',exact:true}).click();assert(await header.locator('.studio-profile > button').evaluate(el=>el===el.getRootNode().activeElement));
  await context.close();console.log('Independent central text-only Profile & AI panel loads while legacy flag is false; open/close/focus PASS');
}finally{server.kill('SIGTERM');await browser.close();await writeFile('artifacts/studio-header/results.json',JSON.stringify(rows,null,2));}
assert(rows.every(row=>row.status==='PASS'),'Native app checks failed');

