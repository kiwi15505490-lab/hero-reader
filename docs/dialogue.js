'use strict';
// Playback uses the book's fixed character voices and optional storyteller.
window.HeroDialogue=(()=>{
  const el=id=>document.getElementById(id), audio=el('demoAudio');
  const names={lead:'沉稳男声',partner:'明亮男声',agent:'清晰女声',anchor:'新闻播报',president:'庄重大人声',advisor:'清晰女声'};
  let p=null,selected=0,playVersion=0,pausedForTake=false,onLine=null,onDone=null;
  const num=i=>String(i+1).padStart(2,'0');
  const cast=i=>window.HERO_CAST?.[p.id]?.[i]||{voice:'lead',role:'对白'};
  function meta(i){const c=cast(i);return `${c.role} · ${names[c.voice]}`}
  function stop(){++playVersion;highlight(-1);audio.onended=audio.onerror=null;audio.pause();audio.removeAttribute('src');audio.load();el('stopListen').hidden=true;el('speakState').textContent=''}
  function rate(){audio.defaultPlaybackRate=audio.playbackRate=el('slow').checked?0.85:1;audio.preservesPitch=true;if('webkitPreservesPitch' in audio)audio.webkitPreservesPitch=true}
  function select(pg,i){p=pg;selected=i;onLine?.(i)}
  function highlight(i){for(const row of el('lines').children)row.dataset.playing=String(Number(row.dataset.line)===i)}
  function play(all){
    if(!p||pausedForTake)return;stop();const id=playVersion,queue=[];
    for(const i of all?p.lines.map((_,i)=>i):[selected]){queue.push({i});const cue=window.HERO_NARRATION?.[p.id]?.[i];if(el('storyMode').checked&&cue)queue.push({i,cue})}
    function fail(){if(id!==playVersion)return;const handled=onDone?.({completed:false,error:true});stop();if(!handled)el('speakState').textContent='没有播放成功。请检查网络并刷新，离线前请重新准备离线资源。'}
    function next(pos){
      if(id!==playVersion)return;
      if(pos===queue.length){stop();const handled=onDone?.({completed:true,all});if(!handled)el('speakState').textContent=all?'整页播放完成。':'本条播放完成。';return}
      const {i,cue}=queue[pos];highlight(i);onLine?.(i);audio.onended=audio.onerror=null;
      audio.src=cue?`assets/narration/${p.id}-${num(i)}.m4a`:`assets/dialogue/${p.id}-${num(i)}.m4a`;
      rate();el('stopListen').hidden=false;el('speakState').textContent=`${cue?'故事旁白':'学习配音'} · 第 ${num(i)} 条 · ${cue||meta(i)}`;
      audio.onended=()=>next(pos+1);audio.onerror=fail;audio.play().catch(fail);
    }
    next(0);
  }
  function togglePause(){if(!audio.src||audio.ended)return null;if(audio.paused){audio.play().catch(()=>{});return false;}audio.pause();return true}
  function isPaused(){return !audio.src||audio.paused}
  function setLineListener(fn){onLine=fn}
  function setDoneListener(fn){onDone=fn}
  function lock(b){pausedForTake=b;el('storyMode').disabled=b}
  const storyKey='hero-lines-story:'+new URL('./',location.href).pathname;
  try{el('storyMode').checked=localStorage.getItem(storyKey)!=='off'}catch{}
  el('storyMode').onchange=()=>{stop();const on=el('storyMode').checked;for(const t of el('lines').querySelectorAll('.narrationTag'))t.hidden=!on;try{localStorage.setItem(storyKey,on?'on':'off')}catch{}};
  el('slow').addEventListener('change',rate);
  return {select,stop,play,lock,setLineListener,setDoneListener,togglePause,isPaused};
})();
