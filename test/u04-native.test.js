const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const read=p=>fs.readFileSync(p,'utf8');
function nativeApp(isAdmin=false){
  const screens=new Map(['upload','project','process','results','review','admin'].map(name=>['s-'+name,{classList:{add(){},remove(){}}}]));
  let events=0;
  const context={document:{dispatchEvent(){events++;},addEventListener(){},querySelectorAll:()=>[...screens.values()],getElementById:id=>screens.get(id)},Event:class{},Auth:{getUser:()=>({isAdmin})}};
  vm.runInNewContext(read('public/js/app.js')+';globalThis.app=App;',context);
  return {...context,get events(){return events;}};
}
test('native analysis/results/review enablement uses explicit screen IDs, preserving all task routes',()=>{
  const {app}=nativeApp();app.init();
  for(const [id,screen] of [['btn-process','process'],['btn-results','results'],['btn-review','review']]){
    assert.equal(app.isEnabled(screen),false);app.enableNav(id);assert.equal(app.isEnabled(screen),true);app.showScreen(screen);assert.equal(app.getScreen(),screen);app.disableNav(id);assert.equal(app.isEnabled(screen),false);
  }
  app.showScreen('project');assert.equal(app.getScreen(),'project');app.resetNavigation();assert.equal(app.isEnabled('upload'),true);
});
test('native admin screen remains conditional on actual backend-authenticated application authorization',()=>{
  const denied=nativeApp();denied.app.showScreen('admin');assert.equal(denied.app.getScreen(),'upload');
  const allowed=nativeApp(true);allowed.app.showScreen('admin');assert.equal(allowed.app.getScreen(),'admin');
});
test('normal active templates replace duplicate common navigation and language controls with one host',()=>{
  for(const path of ['public/app.html','public/landing.html']){
    const html=read(path);assert.equal(html.split('id="studio-header-host"').length,2);assert.doesNotMatch(html,/class="topbar"|class="nav"|src="\/js\/i18n-selector.js"/);
    assert.equal(html.split('src="/js/studio-header.mjs"').length,2);
  }
  const source=read('public/js/studio-header.mjs');assert.match(source,/https:\/\/oauth\.skoonline\.org\/sdk\/studio.js/);assert.doesNotMatch(source,/releases\/|STUDIO_RELEASE|2\.0\.0-/);
});
test('current native app is selected before historical default index static resolution',()=>{
  const source=read('src/server.js');const route=source.indexOf("app.get(['/', '/index.html']");assert(route>=0&&route<source.indexOf('app.use(express.static'));assert.match(source.slice(route,route+180),/'app.html'/);
});
test('native help has a manual context-only integration, suppressing legacy common triggers',()=>{
  const source=read('public/contextual-help.js');assert.match(source,/openStudio: \(context\)/);assert.match(source,/state.lastElementSnippet = ''/);assert.match(source,/if \(!document.getElementById\('studio-header-host'\)\) buildChip/);
  const header=read('public/js/studio-header.mjs');assert.match(header,/openStudio\(\{\.\.\.context,pageKey,role:role\(\)\}\)/);assert.doesNotMatch(header,/getToken\(|Authorization|location.search.*context|textContent.*context/);
});
test('central personal AI modal uses the existing text capability without a second launcher',()=>{
  const source=read('public/js/personal-ai.js');assert.match(source,/launcher: false/);assert.match(source,/capabilities: \['text'\]/);assert.doesNotMatch(source,/config.personalAIEnabled !== true/);assert.match(source,/saveCapacities/);assert.doesNotMatch(source,/createElement\('button'\)|fallback\.onclick/);
});
