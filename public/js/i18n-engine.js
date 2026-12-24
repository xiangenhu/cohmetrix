/** Native hash/GCS UI localization. One bounded automatic request at a time.
 * Original DOM, data and scientific results remain untouched outside data-i18n.
 * Stale replies are cached only in their own language; one refusal pauses auto requests.
 */
const I18nEngine=(()=>{
  let currentLang='en',currentMode='auto',epoch=0,paused=false,observer=null,flushTimer=null;
  const cache=new Map(),pending=new Map(),dirty=new Map(),originalNodes=new WeakMap(),listeners=new Map(),queue=[];
  let active=false,visibilityBound=false;
  const key=(lang,hash)=>lang+':'+hash;
  const notify=()=>window.dispatchEvent(new Event('ncm:i18nlabels'));
  function valid(el){return el?.isConnected&&!el.closest('[data-no-i18n],input,textarea,[contenteditable]');}
  function restore(el){
    const nodes=originalNodes.get(el);if(nodes)el.replaceChildren(...nodes);
    else if(el.hasAttribute('data-i18n-original'))el.textContent=el.getAttribute('data-i18n-original');
    el.classList.remove('i18n-translated');el.removeAttribute('data-i18n-state');
  }
  function remember(el){if(!originalNodes.has(el))originalNodes.set(el,[...el.childNodes]);if(!el.hasAttribute('data-i18n-original'))el.setAttribute('data-i18n-original',el.textContent);}
  function paint(el,text,lang,generation){
    if(!valid(el)||lang!==currentLang||generation!==epoch)return;
    // Never destroy a button, link or form field nested in a marked parent.
    if(el.children.length)return;
    if(el.textContent!==text)el.textContent=text;
    el.classList.add('i18n-translated');el.setAttribute('data-i18n-state','translated');
  }
  async function preload(lang,generation){
    if(lang==='en')return;
    try{const r=await fetch('/api/i18n/load?lang='+encodeURIComponent(lang));if(!r.ok)return;
      const d=await r.json();for(const [h,t] of Object.entries(d.translations||{}))if(typeof t==='string'&&!cache.has(key(lang,h)))cache.set(key(lang,h),t);
      if(lang===currentLang&&generation===epoch)notify();
    }catch{}
  }
  function requestTranslation(source,hash,lang=currentLang,generation=epoch){
    if(lang==='en')return Promise.resolve(source);
    const id=key(lang,hash);const known=staticText(lang,source);if(known)return Promise.resolve(known);
    if(cache.has(id))return Promise.resolve(cache.get(id));
    if(paused||lang!==currentLang||generation!==epoch)return Promise.resolve(source);
    const requestId=id+'|'+generation;
    if(pending.has(requestId))return pending.get(requestId);
    const p=new Promise(resolve=>{queue.push({id,requestId,source,hash,lang,generation,resolve});});pending.set(requestId,p);void pump();return p;
  }
  async function pump(){
    if(active)return;active=true;
    try{while(queue.length){
      const item=queue.shift();const {id,requestId,source,hash,lang,generation,resolve}=item;
      let value=source;
      try{
        if(cache.has(id))value=cache.get(id);
        else if(!paused&&lang===currentLang&&generation===epoch){
          const canonical=await I18nUtils.generateHash(source);
          if(cache.has(key(lang,canonical)))value=cache.get(key(lang,canonical));
          else if(!paused&&lang===currentLang&&generation===epoch){
            const r=await fetch('/api/i18n/translate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:source,lang,hash:canonical})});
            if(!r.ok){paused=true;}
            else{
              const d=await r.json();if(typeof d.translation==='string'&&d.translation.trim()){
                value=d.translation;cache.set(key(lang,canonical),value);if(d.hash===canonical){dirty.set(key(lang,canonical),{lang,hash:canonical,value});scheduleFlush();}
              }else paused=true;
            }
          }
          if(value!==source)cache.set(id,value);
        }
      }catch{paused=true;}
      pending.delete(requestId);resolve(value);
    }}finally{active=false;}
  }
  async function translateElement(el){
    if(!valid(el)||el.children.length)return;
    const hash=el.getAttribute('data-i18n');if(!hash)return;
    remember(el);const source=el.getAttribute('data-i18n-original'),lang=currentLang,generation=epoch;
    if(lang==='en')return;
    const text=await requestTranslation(source,hash,lang,generation);
    if(el.getAttribute('data-i18n-state')==='original')return;
    paint(el,text,lang,generation);
  }
  function toggle(el){
    if(el.getAttribute('data-i18n-state')==='translated'){restore(el);el.setAttribute('data-i18n-state','original');}
    else{el.removeAttribute('data-i18n-state');void translateElement(el);}
  }
  function tracked(el,event,fn){el.addEventListener(event,fn);listeners.get(el).push([event,fn]);}
  function wire(el){
    if(listeners.has(el)||!valid(el)||el.children.length)return;
    listeners.set(el,[]);remember(el);
    if(currentMode==='auto'){void translateElement(el);tracked(el,'click',()=>toggle(el));}
    else if(currentMode==='hover-replace'){
      el.classList.add('i18n-hover');tracked(el,'mouseenter',()=>{if(!el.getAttribute('data-i18n-state'))void translateElement(el);});tracked(el,'click',()=>toggle(el));
    }else if(currentMode==='hover-tooltip'){
      el.classList.add('i18n-has-tooltip');const title=el.getAttribute('title');tracked(el,'mouseenter',async()=>{
        const lang=currentLang,generation=epoch,src=el.getAttribute('data-i18n-original'),hash=el.getAttribute('data-i18n');
        const text=await requestTranslation(src,hash,lang,generation);if(valid(el)&&lang===currentLang&&generation===epoch&&el.classList.contains('i18n-has-tooltip'))el.title=text;
      });tracked(el,'click',()=>{el.classList.remove('i18n-has-tooltip');if(title==null)el.removeAttribute('title');else el.title=title;void translateElement(el);});
    }
  }
  function scan(){if(currentLang==='en')return;I18nUtils.refreshRegistry().forEach(({element})=>wire(element));}
  function cleanup(){
    observer?.disconnect();observer=null;
    for(const [el,events] of listeners){for(const [event,fn] of events)el.removeEventListener(event,fn);el.classList.remove('i18n-hover','i18n-has-tooltip');}
    listeners.clear();
  }
  function observe(){
    observer?.disconnect();observer=new MutationObserver(records=>{
      for(const [el,events] of listeners)if(!el.isConnected){for(const [event,fn] of events)el.removeEventListener(event,fn);listeners.delete(el);}
      if(records.some(r=>r.type==='attributes'||[...r.addedNodes].some(n=>n.nodeType===1)))scan();
    });observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['data-i18n']});
  }
  function setup(){scan();observe();if(!visibilityBound){visibilityBound=true;document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')void flushDirtyBuffer();});window.addEventListener('beforeunload',()=>void flushDirtyBuffer());}}
  async function init(lang,mode='auto'){currentMode=mode;await switchLanguage(lang||I18nConfig.getLanguage());}
  function switchMode(mode){cleanup();currentMode=mode;if(currentLang!=='en')setup();}
  async function switchLanguage(raw){
    const lang=I18nConfig.normalize(raw);if(!lang)throw Error('Unsupported UI language');
    const generation=++epoch;cleanup();void flushDirtyBuffer();currentLang=I18nConfig.setLanguage(lang);
    document.querySelectorAll('[data-i18n-original]').forEach(restore);
    if(lang==='en'){notify();return;}
    await preload(lang,generation);if(lang!==currentLang||generation!==epoch)return;setup();notify();
  }
  function scheduleFlush(){if(!flushTimer)flushTimer=setTimeout(()=>{flushTimer=null;void flushDirtyBuffer();},5000);}
  async function flushDirtyBuffer(){
    if(!dirty.size)return;
    const byLang=new Map();for(const [id,item] of dirty){if(!byLang.has(item.lang))byLang.set(item.lang,[]);byLang.get(item.lang).push([id,item]);}
    for(const [lang,items] of byLang)for(let i=0;i<items.length;i+=100){
      const batch=items.slice(i,i+100);for(const [id,item] of batch)if(dirty.get(id)===item)dirty.delete(id);
      const payload={lang,entries:Object.fromEntries(batch.map(([,x])=>[x.hash,x.value]))};
      try{await fetch('/api/i18n/batch-save',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),keepalive:true});}catch{}
    }
  }
  // Native app labels are deterministic; common Studio labels remain centrally controlled.
  function staticText(lang,source){const row=STATIC_UI[lang];return row&&Object.hasOwn(row,source)?row[source]:null;}
  const STATIC_UI={
  "zh": {
    "Workspace": "工作区",
    "The science": "科学原理",
    "Home": "首页",
    "Analysis": "分析",
    "Results": "结果",
    "Review": "审阅",
    "Usage & cost": "用量与费用",
    "Admin": "管理员",
    "Cohesion Analysis": "衔接分析",
    "New Project": "新建项目",
    "Upload Files": "上传文件",
    "Batch Analyze": "批量分析"
  },
  "zh-tw": {
    "Workspace": "工作區",
    "The science": "科學原理",
    "Home": "首頁",
    "Analysis": "分析",
    "Results": "結果",
    "Review": "審閱",
    "Usage & cost": "用量與費用",
    "Admin": "管理員",
    "Cohesion Analysis": "銜接分析",
    "New Project": "新增專案",
    "Upload Files": "上傳檔案",
    "Batch Analyze": "批次分析"
  },
  "ja": {
    "Workspace": "作業スペース",
    "The science": "科学的根拠",
    "Home": "ホーム",
    "Analysis": "分析",
    "Results": "結果",
    "Review": "レビュー",
    "Usage & cost": "使用量と費用",
    "Admin": "管理者",
    "Cohesion Analysis": "結束性分析",
    "New Project": "新規プロジェクト",
    "Upload Files": "ファイルをアップロード",
    "Batch Analyze": "一括分析"
  },
  "ko": {
    "Workspace": "작업 공간",
    "The science": "과학적 근거",
    "Home": "홈",
    "Analysis": "분석",
    "Results": "결과",
    "Review": "검토",
    "Usage & cost": "사용량 및 비용",
    "Admin": "관리자",
    "Cohesion Analysis": "응집성 분석",
    "New Project": "새 프로젝트",
    "Upload Files": "파일 업로드",
    "Batch Analyze": "일괄 분석"
  },
  "vi": {
    "Workspace": "Không gian làm việc",
    "The science": "Cơ sở khoa học",
    "Home": "Trang chủ",
    "Analysis": "Phân tích",
    "Results": "Kết quả",
    "Review": "Xem xét",
    "Usage & cost": "Mức sử dụng và chi phí",
    "Admin": "Quản trị",
    "Cohesion Analysis": "Phân tích tính liên kết",
    "New Project": "Dự án mới",
    "Upload Files": "Tải tệp lên",
    "Batch Analyze": "Phân tích hàng loạt"
  },
  "th": {
    "Workspace": "พื้นที่ทำงาน",
    "The science": "หลักวิทยาศาสตร์",
    "Home": "หน้าแรก",
    "Analysis": "วิเคราะห์",
    "Results": "ผลลัพธ์",
    "Review": "ตรวจทาน",
    "Usage & cost": "การใช้งานและค่าใช้จ่าย",
    "Admin": "ผู้ดูแลระบบ",
    "Cohesion Analysis": "การวิเคราะห์ความเชื่อมโยง",
    "New Project": "โครงการใหม่",
    "Upload Files": "อัปโหลดไฟล์",
    "Batch Analyze": "วิเคราะห์หลายรายการ"
  },
  "hi": {
    "Workspace": "कार्यस्थल",
    "The science": "वैज्ञानिक आधार",
    "Home": "मुखपृष्ठ",
    "Analysis": "विश्लेषण",
    "Results": "परिणाम",
    "Review": "समीक्षा",
    "Usage & cost": "उपयोग और लागत",
    "Admin": "प्रशासक",
    "Cohesion Analysis": "संसक्ति विश्लेषण",
    "New Project": "नई परियोजना",
    "Upload Files": "फ़ाइलें अपलोड करें",
    "Batch Analyze": "समूह विश्लेषण"
  },
  "ar": {
    "Workspace": "مساحة العمل",
    "The science": "الأساس العلمي",
    "Home": "الرئيسية",
    "Analysis": "التحليل",
    "Results": "النتائج",
    "Review": "المراجعة",
    "Usage & cost": "الاستخدام والتكلفة",
    "Admin": "الإدارة",
    "Cohesion Analysis": "تحليل التماسك",
    "New Project": "مشروع جديد",
    "Upload Files": "رفع الملفات",
    "Batch Analyze": "تحليل دفعي"
  },
  "es": {
    "Workspace": "Espacio de trabajo",
    "The science": "Base científica",
    "Home": "Inicio",
    "Analysis": "Análisis",
    "Results": "Resultados",
    "Review": "Revisión",
    "Usage & cost": "Uso y coste",
    "Admin": "Administración",
    "Cohesion Analysis": "Análisis de cohesión",
    "New Project": "Nuevo proyecto",
    "Upload Files": "Subir archivos",
    "Batch Analyze": "Análisis por lotes"
  },
  "fr": {
    "Workspace": "Espace de travail",
    "The science": "Fondement scientifique",
    "Home": "Accueil",
    "Analysis": "Analyse",
    "Results": "Résultats",
    "Review": "Révision",
    "Usage & cost": "Usage et coût",
    "Admin": "Administration",
    "Cohesion Analysis": "Analyse de la cohésion",
    "New Project": "Nouveau projet",
    "Upload Files": "Téléverser des fichiers",
    "Batch Analyze": "Analyse par lots"
  },
  "de": {
    "Workspace": "Arbeitsbereich",
    "The science": "Wissenschaftliche Grundlage",
    "Home": "Startseite",
    "Analysis": "Analyse",
    "Results": "Ergebnisse",
    "Review": "Überprüfung",
    "Usage & cost": "Nutzung und Kosten",
    "Admin": "Verwaltung",
    "Cohesion Analysis": "Kohäsionsanalyse",
    "New Project": "Neues Projekt",
    "Upload Files": "Dateien hochladen",
    "Batch Analyze": "Stapelanalyse"
  },
  "it": {
    "Workspace": "Area di lavoro",
    "The science": "Fondamento scientifico",
    "Home": "Home",
    "Analysis": "Analisi",
    "Results": "Risultati",
    "Review": "Revisione",
    "Usage & cost": "Utilizzo e costi",
    "Admin": "Amministrazione",
    "Cohesion Analysis": "Analisi della coesione",
    "New Project": "Nuovo progetto",
    "Upload Files": "Carica file",
    "Batch Analyze": "Analisi in batch"
  },
  "pt": {
    "Workspace": "Área de trabalho",
    "The science": "Base científica",
    "Home": "Início",
    "Analysis": "Análise",
    "Results": "Resultados",
    "Review": "Revisão",
    "Usage & cost": "Utilização e custos",
    "Admin": "Administração",
    "Cohesion Analysis": "Análise de coesão",
    "New Project": "Novo projeto",
    "Upload Files": "Carregar ficheiros",
    "Batch Analyze": "Análise em lote"
  },
  "ru": {
    "Workspace": "Рабочая область",
    "The science": "Научная основа",
    "Home": "Главная",
    "Analysis": "Анализ",
    "Results": "Результаты",
    "Review": "Проверка",
    "Usage & cost": "Использование и стоимость",
    "Admin": "Администрирование",
    "Cohesion Analysis": "Анализ связности",
    "New Project": "Новый проект",
    "Upload Files": "Загрузить файлы",
    "Batch Analyze": "Пакетный анализ"
  }
};
  return {init,switchLanguage,switchMode,translateElement,requestTranslation,translateSource:source=>staticText(currentLang,source)||cache.get(key(currentLang,I18nUtils.hash(source)))||source};
})();
window.I18nEngine=I18nEngine;
