(() => {
  'use strict';
  const all=window.DEREK_WORDS || {themes:[],words:[]};
  // A Skill Set word page (2026-12-10) sets DEREK_WORD_PAGE: that set's word groups in order, taken from the shared list,
  // so a Known tick there is the same tick as on the Words page. It is for preview, so groups and meanings start open.
  const page=window.DEREK_WORD_PAGE||null,byId=new Map(all.words.map(w=>[w.id,w]));
  const data=page?{entryToggle:all.entryToggle,themes:page.groups.map((g,i)=>({id:'group-'+(i+1),title:g.title})),words:page.groups.flatMap((g,i)=>g.ids.filter(id=>byId.has(id)).map(id=>Object.assign({},byId.get(id),{theme:'group-'+(i+1)})))}:all;
  const state={known:new Set(),query:'',unchecked:false,open:new Set(page?data.themes.map(t=>t.id):[]),openWords:new Set(page?data.words.map(w=>w.id):[]),busy:new Set(),ready:false};
  let printSnapshot=null;
  const list=document.getElementById('word-groups'),status=document.getElementById('words-status');
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const countWords=n=>n+' '+(n===1?'word':'words');
  // A page whose data sets entryToggle (Core Words) shows only the word and its part of speech until the word is opened.
  const markTarget=s=>esc(s).replace('[[','<strong>').replace(']]','</strong>');
  const wordEntry=w=>'<details class="word-entry" data-word="'+esc(w.id)+'"'+(state.openWords.has(w.id)?' open':'')+'><summary>'+esc(w.word)+' <small>'+esc(w.pos)+'</small></summary><p>'+esc(w.definition)+'</p>'+(w.example?'<p class="example">'+markTarget(w.example)+'</p>':'')+[['Near-synonyms',w.synonyms],['Contrast',w.contrast],['Other meaning',w.senses]].filter(x=>x[1]).map(x=>'<p><b>'+x[0]+':</b> '+esc(x[1])+'</p>').join('')+'</details>';
  const matches=w=>(!state.unchecked||!state.known.has(w.id))&&(!state.query||[w.word,w.definition,w.example,w.pos,(w.senses||[]).join(' ')].join(' ').toLowerCase().includes(state.query));
  function wordsFor(theme){return data.words.filter(w=>(!theme||w.theme===theme)&&matches(w));}
  const wordConnections=w=>{const show=v=>Array.isArray(v)?v.join(', '):String(v||'');const entries=[['Synonyms',w.synonyms],['Contrast',w.contrast],['Word family',w.family],['Other meanings',w.senses]].filter(x=>show(x[1]));return entries.length?'<details class="word-detail"><summary>Word connections</summary><dl>'+entries.map(x=>'<dt>'+esc(x[0])+'</dt><dd>'+esc(show(x[1]))+'</dd>').join('')+'</dl></details>':'';};
  function render(){
    document.getElementById('words-count').textContent=countWords(data.words.length)+' · '+state.known.size+' marked Known';
    list.innerHTML=data.themes.map(t=>{const all=data.words.filter(w=>w.theme===t.id),words=all.filter(matches);if(!words.length)return '';return '<details class="word-group" data-theme="'+esc(t.id)+'"'+(state.open.has(t.id)||state.query?' open':'')+'><summary><span>'+esc(t.title)+'</span><small>'+countWords(words.length)+'</small></summary><div class="group-actions"><button type="button" class="primary" data-copy="'+esc(t.id)+'">Copy unchecked words<small>复制没勾选的单词，可粘贴到扇贝</small></button><button type="button" data-download="'+esc(t.id)+'">Download .txt<small>下载没勾选的单词</small></button></div><p class="word-msg" data-msg="'+esc(t.id)+'" role="status" aria-live="polite"></p><ul>'+words.map(w=>'<li class="word-row'+(state.known.has(w.id)?' is-known':'')+'"><div class="word-body">'+(data.entryToggle?wordEntry(w):'<h3>'+esc(w.word)+' <small>'+esc(w.pos)+'</small></h3><p>'+esc(w.definition)+'</p>'+(w.example?'<p class="example">'+esc(w.example)+'</p>':'')+wordConnections(w))+'</div><label class="known"><input type="checkbox" data-known="'+esc(w.id)+'"'+(state.known.has(w.id)?' checked':'')+(!state.ready||state.busy.has(w.id)?' disabled':'')+'> Known</label></li>').join('')+'</ul></details>';}).join('')||'<p class="empty">'+(data.words.length?'No words match this view.':'No words yet.')+'</p>';
  }
  // Copy / Download give the unchecked single words of the whole group (or of every group), one per line, for 扇贝.
  // 扇贝 takes single words only, so phrases are left out and the message says how many (as on Thomas's page).
  const isPhrase=w=>/\s/.test(w.word.trim());
  const groupWords=theme=>data.words.filter(w=>!theme||w.theme===theme);
  function exportWords(theme){return [...new Set(groupWords(theme).filter(w=>!state.known.has(w.id)&&!isPhrase(w)).map(w=>w.word.trim()))];}
  function exportNote(theme,n,verb){const all=groupWords(theme),known=all.filter(w=>state.known.has(w.id)).length,phrases=all.filter(w=>!state.known.has(w.id)&&isPhrase(w)).length;const skipped=[known?'已掌握的 '+known+' 个':'',phrases?'词组 '+phrases+' 个（扇贝不能加词组）':''].filter(Boolean).join('、');return verb+' '+n+' 个单词'+(skipped?'，跳过'+skipped:'')+(verb==='已复制'?'，可以粘贴到扇贝。':'。');}
  function say(text,theme){const box=theme?list.querySelector('[data-msg="'+CSS.escape(theme)+'"]'):null;(box||status).textContent=text;}
  async function copy(theme){const words=exportWords(theme);if(!words.length){say('没有要复制的单词（都已掌握）。',theme);return;}const text=words.join('\n');try{await navigator.clipboard.writeText(text);say(exportNote(theme,words.length,'已复制'),theme);}catch{const box=document.getElementById('copy-fallback');box.value=text;box.hidden=false;box.focus();box.select();say('这里不能直接复制：请复制页面上方框里的单词，或用 Download .txt。',theme);}}
  function download(theme){const words=exportWords(theme);if(!words.length){say('没有要下载的单词（都已掌握）。',theme);return;}const url=URL.createObjectURL(new Blob([words.join('\n')+'\n'],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='Derek-words'+(page&&page.slug?'-'+page.slug:'')+(theme?'-'+theme.replace(/[^a-z0-9-]+/gi,'-'):'')+'.txt';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);say(exportNote(theme,words.length,'已下载'),theme);}
  async function toggle(id,known){if(!state.ready||state.busy.has(id))return;const previous=state.known.has(id);known?state.known.add(id):state.known.delete(id);state.busy.add(id);render();say('Saving…');try{const access=window.DerekPortalAccess;await access.ensureFreshAccess();const endpoint=(window.DEREK_PORTAL_CONFIG||{}).submissionEndpoint;if(!endpoint)throw Error('Unavailable');const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'saveVocabularyState',accessToken:access.getToken(),wordId:id,known,eventId:crypto.randomUUID()})});const result=await response.json();if(!response.ok||!result.ok||result.wordId!==id||result.known!==known)throw Error('Not saved');say('Saved');}catch{previous?state.known.add(id):state.known.delete(id);say('We could not confirm that choice. Please try again.');}finally{state.busy.delete(id);render();}}
  document.getElementById('word-search').addEventListener('input',e=>{state.query=e.target.value.trim().toLowerCase();render();});
  document.getElementById('only-unchecked').addEventListener('change',e=>{state.unchecked=e.target.checked;render();});
  list.addEventListener('toggle',e=>{if(printSnapshot)return;const id=e.target.dataset.word;if(id){e.target.open?state.openWords.add(id):state.openWords.delete(id);return;}const key=e.target.dataset.theme;if(!key)return;e.target.open?state.open.add(key):state.open.delete(key);},true);
  list.addEventListener('change',e=>{if(e.target.dataset.known)toggle(e.target.dataset.known,e.target.checked);});
  document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;if(b.hasAttribute('data-copy'))copy(b.dataset.copy);if(b.hasAttribute('data-download'))download(b.dataset.download);if(b.id==='print-words')window.print();});
  window.addEventListener('beforeprint',()=>{
    if(printSnapshot)return;
    printSnapshot=[...document.querySelectorAll('.word-group, .word-detail, .word-entry')].map(node=>({node,open:node.open}));
    printSnapshot.forEach(({node})=>node.open=true);
  });
  window.addEventListener('afterprint',()=>{
    if(!printSnapshot)return;
    printSnapshot.forEach(({node,open})=>node.open=open);
    printSnapshot=null;
  });
  render();
  (async()=>{try{await window.DerekPortalAccess.ready;const r=await window.DerekPortalAccess.request('getVocabularyState',{});if(!r.ok||!Array.isArray(r.known))throw Error('Unavailable');const ids=new Set(data.words.map(w=>w.id));state.known=new Set(r.known.filter(id=>ids.has(id)));state.ready=true;say('');render();}catch{say('Your Known choices could not be opened. You can still read and search the words.');}})();
})();
