'use strict';
(() => {
  const $ = id => document.getElementById(id), pages = window.HERO_PAGES;
  const elem = (tag, cls, text) => { const e=document.createElement(tag); if(cls)e.className=cls; if(text!=null)e.textContent=text; return e; };
  const micSVG='<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="8.5" y="2" width="7" height="13" rx="3.5"/><path d="M5.4 10.5v1a6.6 6.6 0 0 0 13.2 0v-1M12 18.1v3.4m-3.4 0h6.8"/></svg>';
  const stopSVG='<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="5.5" y="5.5" width="13" height="13" rx="3" fill="currentColor"/></svg>';
  let page=0, items=[], active=null, replayItem=null, replayURL=null;
  let mode='read', listening=false, listenPaused=false, pageGroup=0;
  const PAGE_WINDOW=10;
  const recent=new Map(), player=$('player'), story=$('storyMode'), figure=$('bookFigure'), badge=$('listenBadge');
  const dbName='hero-lines-takes:'+new URL('./',location.href).pathname;

  function starsOf(points){
    if(points==null||points<=0)return 0;
    if(points>=95)return 5;
    if(points>=85)return 4;
    if(points>=70)return 3;
    if(points>=50)return 2;
    return 1;
  }
  function spokenParts(text){
    const tokens=[],spans=[],frag=document.createDocumentFragment(),re=/[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*/g;
    let m,cursor=0;
    while((m=re.exec(text))){
      if(m.index>cursor)frag.append(document.createTextNode(text.slice(cursor,m.index)));
      const s=elem('span','word',m[0]);s.lang='en';frag.append(s);
      tokens.push(m[0]);spans.push(s);cursor=m.index+m[0].length;
    }
    if(cursor<text.length)frag.append(document.createTextNode(text.slice(cursor)));
    const normMap=[];
    tokens.forEach((raw,ti)=>{HeroScore.words(raw).forEach(()=>normMap.push(ti));});
    if(normMap.length!==HeroScore.words(text).length){normMap.length=0;tokens.forEach((_,ti)=>normMap.push(ti));}
    return {fragment:frag,tokens,spans,normMap};
  }
  function setScore(it,take){
    it.score.replaceChildren();
    if(!take)return;
    if(take.points==null){it.score.textContent='未评分';return;}
    const n=starsOf(take.points),s=elem('span','stars','★'.repeat(n)+'☆'.repeat(5-n));
    s.setAttribute('aria-label',`${n} 星`);
    it.score.append(s,document.createTextNode(` ${take.points} 分`));
  }
  function noteFor(it,wrong,points){
    if(points==null)return '';
    if(!wrong?.length)return '读得很准！';
    const names=[];
    for(const ni of wrong){const raw=it.tokens?.[it.normMap?.[ni]];if(raw&&!names.includes(raw))names.push(raw);}
    if(!names.length)return '标红处再练一练。';
    return '标红处再练一练：'+names.slice(0,6).join('、')+(names.length>6?'…':'');
  }
  function applyMarks(it,wrong){
    const bad=new Set();
    for(const ni of wrong||[]){const ti=it.normMap?.[ni];if(ti!=null)bad.add(ti);}
    it.spans?.forEach((sp,ti)=>sp.classList.toggle('wrong',bad.has(ti)));
  }
  function clearMarks(it){it.spans?.forEach(sp=>sp.classList.remove('wrong'));}

  function updateModeUI(){
    $('modeListen').setAttribute('aria-pressed',String(mode==='listen'));
    $('modeRead').setAttribute('aria-pressed',String(mode==='read'));
    figure.classList.toggle('listening',mode==='listen'&&listening);
    if(!listening)badge.hidden=true;
  }
  function showBadge(text){badge.textContent=text;badge.hidden=false;}
  function stopListening(){listening=false;listenPaused=false;HeroDialogue.stop();badge.hidden=true;}
  function setMode(next){if(next==='read')stopListening();mode=next;updateModeUI();}
  function interruptListen(){
    if(mode!=='listen'&&!listening)return false;
    stopListening();mode='read';updateModeUI();return true;
  }
  function playCurrentPage(){
    HeroDialogue.select(pages[page],0);showBadge('听力播放中 · 点图片暂停');HeroDialogue.play(true);
  }
  function startListening(){
    if(active){$('speakState').textContent='请先结束当前录音。';return;}
    stopReplay();interruptListen();mode='listen';listening=true;updateModeUI();playCurrentPage();
  }
  function toggleListenPause(){
    if(!listening)return;
    const paused=HeroDialogue.togglePause();
    if(paused==null)return;
    listenPaused=paused;
    showBadge(paused?'已暂停 · 点图片继续':'听力播放中 · 点图片暂停');
  }
  function renderPages(){
    const nav=$('pages'),start=pageGroup*PAGE_WINDOW,end=Math.min(start+PAGE_WINDOW,pages.length);nav.replaceChildren();
    const groupBtn=(label,title,delta)=>{const b=elem('button','pageGroupBtn',label);b.type='button';b.setAttribute('aria-label',title);b.disabled=!!active;b.onclick=()=>{if(active)return;pageGroup+=delta;renderPages();refresh();};return b;};
    if(pageGroup>0)nav.append(groupBtn('‹','上一组页码',-1));
    for(let i=start;i<end;i++){
      const b=elem('button','',pages[i].id);b.type='button';b.dataset.page=String(i);b.setAttribute('aria-label','第 '+Number(pages[i].id)+' 页');
      b.onclick=()=>{interruptListen();if(!active&&page!==i){page=i;render();window.scrollTo(0,0);}};
      nav.append(b);
    }
    if(end<pages.length)nav.append(groupBtn('›','下一组页码',1));
    const last=elem('button','lastPageBtn','尾页');last.type='button';last.setAttribute('aria-label','直接到尾页');last.disabled=!!active;last.onclick=()=>goToPage(pages.length-1);nav.append(last);
  }
  function goToPage(i){interruptListen();if(active||i<0||i>=pages.length||page===i)return;page=i;render();window.scrollTo(0,0);}

  function showLine(i){
    const p=pages[page], n=Math.max(0,Math.min(p.images.length-1,i));
    $('art').src=p.images[n];$('art').alt=`第 ${n+1} 句配图`;
  }
  async function store(key,value){
    const db=await new Promise((ok,no)=>{const r=indexedDB.open(dbName,1);r.onupgradeneeded=()=>r.result.createObjectStore('takes');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);r.onblocked=()=>no(Error('存储不可用'));});
    try{return await new Promise((ok,no)=>{const tx=db.transaction('takes',value?'readwrite':'readonly');const st=tx.objectStore('takes'),r=value?st.put(value,key):st.get(key);tx.oncomplete=()=>ok(r.result);tx.onabort=tx.onerror=()=>no(tx.error||r.error);});}finally{db.close();}
  }
  function stopReplay(){player.onended=player.onerror=null;player.pause();if(replayURL){player.removeAttribute('src');player.load();URL.revokeObjectURL(replayURL);replayURL=null;}if(replayItem){replayItem.replay.textContent='回听';replayItem=null;}}
  function userReplay(it){if(active)return;const same=replayItem===it;stopReplay();HeroDialogue.stop();if(same)return;const take=recent.get(it.key);const blob=take?.blob||(take?.bytes&&new Blob([take.bytes],{type:take.mime||'audio/mp4'}));if(!blob?.size)return;replayURL=URL.createObjectURL(blob);replayItem=it;it.replay.textContent='停止回听';player.src=replayURL;player.onended=stopReplay;const fail=()=>{if(replayItem!==it)return;stopReplay();it.note.textContent='未能播放录音，请再试一次。';};player.onerror=fail;player.play().catch(fail);}
  function paint(it){
    const c=active?.item===it?active:null, phase=c?.phase||'idle', take=recent.get(it.key), recording=phase==='recording';it.row.dataset.phase=phase;
    it.mic.disabled=!!active&&!recording;it.mic.setAttribute('aria-pressed',String(recording));
    const label=recording?'结束'+it.name+'录音':'录'+it.name;it.mic.setAttribute('aria-label',label);it.mic.title=label;
    const icon=recording?'stop':'mic';if(it.mic.dataset.icon!==icon){it.mic.dataset.icon=icon;it.mic.innerHTML=recording?stopSVG:micSVG;if(it.whole)it.mic.append(document.createTextNode(recording?'结束整页':'录整页'));}
    if(it.lineButton)it.lineButton.disabled=!!active;
    it.score.hidden=!!c||!take;setScore(it,take);
    it.replay.hidden=!!c||!(take?.blob?.size||take?.bytes?.byteLength);it.replay.disabled=!!active;
    it.feedback.hidden=!it.note.textContent&&it.score.hidden&&it.replay.hidden;
  }
  function refresh(){for(const it of items)paint(it);for(const btn of $('pages').children)btn.disabled=!!active;$('listenPage').disabled=$('slow').disabled=$('modeListen').disabled=$('modeRead').disabled=!!active;$('prev').disabled=!!active||page===0;$('next').disabled=!!active||page===pages.length-1;HeroDialogue.lock(!!active);}
  function status(it,t){it.note.textContent=t;paint(it);}
  async function restore(it){if(recent.has(it.key))return;try{const take=await store(it.key);if(take&&!recent.has(it.key)){recent.set(it.key,take);applyMarks(it,take.wrong||[]);if(take.points!=null&&!it.note.textContent)it.note.textContent=noteFor(it,take.wrong||[],take.points);paint(it);}}catch{/* A take can still be held in memory this session. */}}
  async function finish(c){if(active!==c||c.phase!=='recording')return;c.phase='ending';clearInterval(c.timer);status(c.item,'正在评分…');refresh();const it=c.item;
    try{const out=await c.session.stop();if(active!==c)return;const text=(out.text||'').trim(),detail=text?HeroScore.detail(it.reference,text):null,points=detail?.points??null,wrong=detail?.wrong||[],blob=out.blob;
      if(!blob?.size&&!text){it.note.textContent=out.error||'没有录到声音，请再试一次。';return;}
      clearMarks(it);applyMarks(it,wrong);
      const x={points,text,wrong,blob,at:Date.now()};recent.set(it.key,x);it.note.textContent=points==null?(out.error||'没听清，可以回听后再试。'):noteFor(it,wrong,points);
      try{const data={points,text,wrong,at:x.at,...(blob?{bytes:await blob.arrayBuffer(),mime:blob.type}:{})};await store(it.key,data);}catch{it.note.textContent+=' 本次录音仅在此窗口保留。';}
    }catch(e){it.note.textContent=e.message||'本次未能评分。';c.session?.cancel();}finally{if(active===c){active=null;refresh();}}}
  async function record(it){interruptListen();if(active){if(active.item===it&&active.phase==='recording')await finish(active);return;}
    stopReplay();HeroDialogue.stop();clearMarks(it);const c={item:it,phase:'starting',session:null,timer:null};active=c;status(it,'正在打开麦克风…');refresh();
    try{const session=await HeroVoice.start({onInterrupted:()=>{if(active===c&&c.phase==='recording')void finish(c);}});if(active!==c){session.cancel();return;}c.session=session;c.phase='recording';const start=Date.now();const show=()=>{if(active!==c||c.phase!=='recording')return;const secs=Math.max(0,Math.floor((Date.now()-start)/1000));status(it,`正在录音 ${secs}s · 再点一下结束`);if(secs>=180)void finish(c);};show();c.timer=setInterval(show,500);refresh();}
    catch(e){if(active===c){active=null;status(it,e.message||'没有开始录音；请检查麦克风权限。');refresh();}}}
  function buildItem(row,i,button,spoken){const p=pages[page],whole=i===null,id=whole?'all':i;const mic=elem('button',whole?'pageMic':'mic'),fb=elem('div','feedback'),score=elem('span','score'),replay=elem('button','replay','回听'),note=elem('span','note');fb.setAttribute('aria-live','polite');fb.setAttribute('aria-atomic','true');fb.append(score,replay,note);row.append(mic,fb);
    const it={row,mic,feedback:fb,score,replay,note,lineButton:button,whole,key:p.id+'/'+id,name:whole?'整页':`第 ${i+1} 句`,reference:whole?p.lines.join(' '):p.lines[i],tokens:spoken?.tokens||[],spans:spoken?.spans||[],normMap:spoken?.normMap||[]};mic.onclick=()=>void record(it);replay.onclick=()=>userReplay(it);replay.setAttribute('aria-label','回听'+it.name+'录音');items.push(it);paint(it);void restore(it);return it;}
  function render(){stopReplay();HeroDialogue.stop();items=[];const p=pages[page];pageGroup=Math.floor(page/PAGE_WINDOW);renderPages();showLine(0);$('lines').replaceChildren();$('pageTake').replaceChildren();Array.from($('pages').querySelectorAll('button[data-page]')).forEach(b=>{if(Number(b.dataset.page)===page)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
    p.lines.forEach((text,i)=>{const row=elem('div','row');row.dataset.line=i;const b=elem('button','lineText'),tag=elem('small','castTag',HERO_CAST[p.id][i].role),spoken=spokenParts(text),v=elem('span','spokenText');v.lang='en';v.replaceChildren(spoken.fragment);b.append(tag,v);const cue=window.HERO_NARRATION?.[p.id]?.[i];if(cue){const n=elem('small','narrationTag',cue);n.lang='en';n.hidden=!story.checked;b.append(n);}b.setAttribute('aria-label',`听第 ${i+1} 句：${text}`);b.onclick=()=>{interruptListen();if(active)return;stopReplay();showLine(i);HeroDialogue.select(p,i);HeroDialogue.play(false);};row.append(b);const zh=elem('p','lineZh',p.zh?.[i]||'');zh.lang='zh';row.append(zh);$('lines').append(row);buildItem(row,i,b,spoken);});buildItem($('pageTake'),null,null,null);HeroDialogue.select(p,0);refresh();updateModeUI();}
  $('prev').onclick=()=>goToPage(page-1);$('next').onclick=()=>goToPage(page+1);
  $('modeListen').onclick=startListening;$('modeRead').onclick=()=>{interruptListen();};figure.onclick=()=>{if(mode==='listen'&&listening)toggleListenPause();};
  $('listenPage').onclick=()=>{interruptListen();if(active)return;stopReplay();HeroDialogue.select(pages[page],0);HeroDialogue.play(true);};$('stopListen').onclick=()=>{interruptListen();HeroDialogue.stop();};
  story.addEventListener('change',()=>{if(mode==='listen')interruptListen();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden){interruptListen();stopReplay();HeroDialogue.stop();if(active?.phase==='recording')void finish(active);}});
  window.addEventListener('pagehide',()=>{stopListening();if(active){clearInterval(active.timer);active.session?.cancel();active.item.note.textContent='';active=null;}stopReplay();HeroDialogue.stop();refresh();});
  let sw=null;if('serviceWorker' in navigator&&isSecureContext){sw=navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'}).then(()=>navigator.serviceWorker.ready);sw.catch(()=>{$('offlineState').textContent='此浏览器暂不能保存离线资源。';});}
  HeroDialogue.setLineListener(showLine);
  HeroDialogue.setDoneListener(info=>{
    if(!listening)return false;
    if(!info.completed){stopListening();mode='read';updateModeUI();$('speakState').textContent='播放中断，可点阅读继续。';return true;}
    if(page<pages.length-1){page+=1;render();playCurrentPage();return true;}
    stopListening();mode='read';updateModeUI();$('speakState').textContent='故事播放完成。';return true;
  });
  $('cacheBook').onclick=async()=>{const b=$('cacheBook'),s=$('offlineState');if(!sw){s.textContent='请在 Safari 打开绘本的 HTTPS 链接。';return;}b.disabled=true;try{const reg=await sw,mc=new MessageChannel();await new Promise((resolve,reject)=>{let timer;const arm=()=>{clearTimeout(timer);timer=setTimeout(()=>{mc.port1.close();reject(Error('等待超时，请联网再试。'));},180000);};arm();mc.port1.onmessage=e=>{const m=e.data;s.textContent=m.message;if(m.error||m.done){clearTimeout(timer);mc.port1.close();m.error?reject(Error(m.message)):resolve();}else arm();};reg.active.postMessage({type:'prime'},[mc.port2]);});}catch(e){s.textContent=e.message||'未能保存，请检查网络和本机空间。';}finally{b.disabled=false;}};
  render();
})();
