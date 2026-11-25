from edit_context_menu import inject_edit_context_menu

def render_bulk_import_page():
    """Render the Chrome bookmarks importer. Browser-side parsing keeps Unicode intact."""
    page = r'''<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Bulk LoRA Import</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#17171d;color:#eee;font:14px Arial,sans-serif}
header{background:#22222b;border-bottom:1px solid #383842;padding:20px 4%}
main{max-width:1150px;margin:28px auto;padding:0 4%}
h1{font-size:22px;margin:0 0 6px}.muted{color:#999;font-size:12px;line-height:1.6}
.panel{background:#22222b;border:1px solid #383842;border-radius:9px;padding:18px;margin:16px 0}
input,textarea,select{background:#17171d;border:1px solid #494956;border-radius:5px;color:#eee;padding:10px;min-width:0}
button,.back{background:#68449a;color:white;border:0;border-radius:5px;padding:10px 14px;font-weight:bold;cursor:pointer;text-decoration:none}
button:disabled{opacity:.5;cursor:wait}.controls{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
#paste{width:100%;min-height:90px;margin:12px 0}#status{white-space:pre-wrap;color:#bbb;margin-top:12px}
table{width:100%;border-collapse:collapse;margin-top:14px}th,td{text-align:left;padding:9px;border-bottom:1px solid #383842;vertical-align:top}
th{color:#c9a7ff;font-size:12px}td input{width:100%}.small{font-size:11px;color:#999}
.tag{display:inline-block;padding:3px 6px;background:#302a3a;border-radius:4px;color:#d8c2f4;font-size:10px}
#preview{overflow-x:auto}.row-status{font-size:11px;color:#aaa;min-width:190px}.row-status.error{color:#e6a0a0}.row-status.done{color:#8ed4c9}.progress-track{height:7px;background:#111118;border-radius:8px;overflow:hidden;margin:7px 0 4px;min-width:150px}.progress-fill{height:100%;width:0;background:#9b70d0;transition:width .25s}.progress-fill.indeterminate{width:35%;animation:progress-slide 1.2s ease-in-out infinite alternate}@keyframes progress-slide{from{transform:translateX(0)}to{transform:translateX(185%)}}.progress-meta{font-size:10px;color:#999;line-height:1.5}.batch-progress{margin:14px 0 8px;padding:14px;background:#191920;border:1px solid #383842;border-radius:7px}.batch-progress strong{color:#e7d7fa}.batch-track{height:10px;background:#111118;border-radius:8px;overflow:hidden;margin:9px 0}.batch-fill{height:100%;width:0;background:#9b70d0;transition:width .25s}.batch-stats{display:flex;gap:16px;flex-wrap:wrap;font-size:11px;color:#aaa}.job-controls,.batch-controls{display:flex;gap:6px;flex-wrap:wrap;margin-top:7px}.job-controls button,.batch-controls button{padding:5px 8px;border:1px solid #51465f;border-radius:5px;background:#302a3a;color:#e2d1fa;font-size:10px;cursor:pointer}.job-controls button[data-action="cancel"],.batch-controls button[data-action="cancel"]{background:#442d32;border-color:#70464d;color:#f0c5c5}
</style></head><body>
<header><a class="back" href="/downloads/index.html">← Back to Library</a> · <a class="back" href="/downloads">Download Center</a><h1 style="margin-top:16px">Bulk LoRA Downloader</h1>
<div class="muted">Import your Chrome bookmarks HTML. Folder names become anime categories; bookmark names identify characters.</div></header>
<main>
<section class="panel">
<h2>1. Import Chrome bookmarks</h2>
<p class="muted">In Chrome, open Bookmark Manager (Ctrl+Shift+O), use the three-dot menu, choose Export bookmarks, then select the exported HTML file here. You can also paste Civitai links below.</p>
<div class="controls"><input id="file" type="file" accept=".html,.htm,text/html"><button id="parse-file">Read bookmarks file</button></div>
<textarea id="paste" placeholder="Or paste Civitai URLs, one per line."></textarea>
<div class="controls"><button id="parse-links">Parse pasted links</button><button id="clear" style="background:#494956">Clear</button></div>
<div id="status" role="status"></div>
</section>
<section class="panel" id="preview" hidden>
<h2>2. Review before downloading</h2>
<p class="muted">English names are preferred when available. Japanese names are retained when no English equivalent is supplied. You can edit character and category names before adding anything.</p>
<div class="controls"><button id="queue">Queue selected downloads</button><span id="count" class="small"></span></div>
<div id="batch-progress" class="batch-progress" hidden><strong id="batch-heading">Download progress</strong><div class="batch-track"><div id="batch-fill" class="batch-fill"></div></div><div id="batch-stats" class="batch-stats"></div><div id="batch-current" class="progress-meta"></div><div id="batch-controls" class="batch-controls" hidden><button type="button" data-action="pause">Pause all</button><button type="button" data-action="resume" hidden>Resume all</button><button type="button" data-action="cancel">Cancel remaining</button></div></div>
<table><thead><tr><th><input type="checkbox" id="all" checked></th><th>Character name</th><th>Anime category (bookmark folder)</th><th>Bookmark title / URL</th><th>Status</th></tr></thead><tbody id="rows"></tbody></table>
</section>
</main>
<script>
const $=id=>document.getElementById(id);let entries=[];let seenLinks=new Set();let duplicateCount=0;
function hasLatin(s){return /[A-Za-z]/.test(s||'')}
function preferEnglish(text){
  let s=String(text||'').trim().replace(/^#+\s*/,'');
  // A common bilingual pattern is "English (日本語)" or "English / 日本語".
  const groups=[...s.matchAll(/([^()（）]+?)\s*[（(]([^()（）]+)[）)]/g)];
  for(const m of groups){const a=m[1].trim(),b=m[2].trim();if(hasLatin(a)&&!hasLatin(b))return a;if(!hasLatin(a)&&hasLatin(b))return b;}
  const parts=s.split(/\s*(?:\/|｜|\|)\s*/).filter(Boolean);
  if(parts.length>1){const english=parts.find(hasLatin);if(english)return english;}
  return s;
}
function parseTitle(title,category){
  let raw=String(title||'').trim().replace(/^#+\s*/,'');
  const tagMatch=raw.match(/\s*\|\s*(\[[^\]]+\])\s*$/);if(tagMatch)raw=raw.slice(0,tagMatch.index).trim();
  let character=raw,alternate='';
  const m=raw.match(/^(.+?)\s*[（(]([^()（）]+)[）)]\s*$/);
  if(m){
    const first=m[1].trim(),inside=m[2].trim(),cat=String(category||'').trim().toLocaleLowerCase();
    const detail=inside.toLocaleLowerCase();
    const isFranchiseDetail=cat&&(cat.includes(detail)||detail.includes(cat));
    if(isFranchiseDetail){character=preferEnglish(first);}
    else if(!hasLatin(first)&&hasLatin(inside)){character=inside;alternate=first;}
    else {character=preferEnglish(first);alternate=hasLatin(first)?inside:'';}
  } else character=preferEnglish(raw);
  return {character:character||raw,alternate,tag:tagMatch?tagMatch[1]:'',original:String(title||'')};
}
function addEntry(url,title,category){
  if(!/^https:\/\/(www\.)?civitai\.(com|red)\/models\/\d+/i.test(url))return;
  const parsedUrl=new URL(url);const modelVersion=parsedUrl.searchParams.get('modelVersionId')||'';const key=parsedUrl.pathname.toLowerCase()+'?modelVersionId='+modelVersion;
  if(seenLinks.has(key)){duplicateCount++;return;}seenLinks.add(key);
  const isUrlTitle=!title||/^https?:\/\//i.test(title.trim());
  const parsed=parseTitle(isUrlTitle?'':title,category);
  entries.push({url,title:title||url,character:isUrlTitle?'':parsed.character,alternate:parsed.alternate,tag:parsed.tag,category:category||'Uncategorized',selected:true,status:'Ready',jobId:null});
}
function parseBookmarks(html){
  const doc=new DOMParser().parseFromString(html,'text/html');entries=[];seenLinks=new Set();duplicateCount=0;
  function walk(dl,folder){
    for(const dt of [...dl.children]){
      if(dt.tagName!=='DT')continue;
      const heading=dt.querySelector(':scope > H3');
      const anchor=dt.querySelector(':scope > A');
      const child=dt.querySelector(':scope > DL');
      if(heading&&child){walk(child,preferEnglish(heading.textContent.trim())||folder);}
      else if(anchor)addEntry(anchor.href,anchor.textContent.trim(),folder);
    }
  }
  const root=doc.querySelector('DL');if(root)walk(root,'Uncategorized');
  render();
}
function parsePasted(){
  entries=[];seenLinks=new Set();duplicateCount=0;const lines=$('paste').value.split(/\r?\n/);
  for(const line of lines){const match=line.match(/https:\/\/(?:www\.)?civitai\.(?:com|red)\/models\/\d+(?:\?[^\s]*)?/i);if(match)addEntry(match[0],match[0],'Uncategorized');}
  render();
}
function render(){
  $('preview').hidden=!entries.length;$('rows').innerHTML='';
  entries.forEach((e,i)=>{
    const tr=document.createElement('tr');
    const values=[e.character,e.category];
    tr.innerHTML='<td><input type="checkbox" class="pick" checked></td><td><input class="character"></td><td><input class="category"></td><td><div class="small"></div><a target="_blank" rel="noopener noreferrer"></a><div class="small alt"></div></td><td><div class="row-status">Ready</div><div class="progress-track" hidden><div class="progress-fill"></div></div><div class="progress-meta"></div><div class="job-controls" hidden><button type="button" data-action="pause">Pause</button><button type="button" data-action="resume" hidden>Resume</button><button type="button" data-action="cancel">Cancel</button></div></td>';
    tr.querySelector('.character').value=e.character;
    tr.querySelector('.character').placeholder='Auto-detect from Civitai title';
    tr.querySelector('.category').value=e.category;
    tr.querySelector('td .small').textContent=e.title+(e.tag?' · '+e.tag:'');
    const a=tr.querySelector('a');a.href=e.url;a.textContent=e.url;
    tr.querySelector('.alt').textContent=e.alternate?'Alternate name: '+e.alternate:'';
    tr.querySelector('.pick').checked=e.selected;
    tr.dataset.index=i;$('rows').appendChild(tr);
  });
  $('count').textContent=entries.length+' bookmark(s) found'+(duplicateCount?' · '+duplicateCount+' duplicate(s) ignored':'');
}
$('parse-file').onclick=async()=>{
 const f=$('file').files[0];if(!f){$('status').textContent='Choose the Chrome bookmarks HTML file first.';return;}
 try{parseBookmarks(await f.text());$('status').textContent=entries.length+' Civitai bookmark(s) found. Check the categories and names before queueing.';}
 catch(e){$('status').textContent='Could not read bookmarks: '+e.message;}
};
$('parse-links').onclick=()=>{parsePasted();$('status').textContent=entries.length+' Civitai link(s) found.'};
$('clear').onclick=()=>{entries=[];seenLinks=new Set();duplicateCount=0;$('rows').innerHTML='';$('preview').hidden=true;$('status').textContent='';$('paste').value='';$('file').value=''};
$('all').onchange=()=>document.querySelectorAll('.pick').forEach(x=>x.checked=$('all').checked);
function formatBytes(value){
 if(!Number.isFinite(Number(value))||Number(value)<0)return '';
 const n=Number(value);if(n<1024)return n+' B';
 const units=['KB','MB','GB','TB'];let size=n/1024,index=0;
 while(size>=1024&&index<units.length-1){size/=1024;index++;}
 return size.toFixed(size>=100?0:1)+' '+units[index];
}
function formatEta(seconds){
 if(!Number.isFinite(Number(seconds))||seconds<0)return '';
 const total=Math.round(Number(seconds)),mins=Math.floor(total/60),secs=total%60;
 return mins?mins+'m '+secs+'s':secs+'s';
}
function updateBatchSummary(){
 const tracked=entries.filter(e=>e.jobId);
 const box=$('batch-progress');box.hidden=!tracked.length;
 if(!tracked.length)return;
 let completed=0,withErrors=0,failed=0,cancelled=0,running=0,queued=0,paused=0,activeFraction=0,current='';
 for(const e of tracked){
  const j=e.lastJob||{};
  if(j.status==='completed')completed++;
  else if(j.status==='completed_with_errors')withErrors++;
  else if(j.status==='failed')failed++;
  else if(j.status==='cancelled')cancelled++;
  else if(j.status==='paused'){paused++;activeFraction+=Number(j.asset_progress_percent||0)/100;}
  else if(j.status==='running'||j.status==='cancelling'){running++;activeFraction+=Number(j.asset_progress_percent||0)/100;current=j.asset_name||j.message||'Preparing download…';}
  else if(j.status==='queued')queued++;
 }
 const total=tracked.length,finished=completed+withErrors+failed+cancelled;
 const percent=Math.min(100,Math.round((finished+activeFraction)/total*100));
 $('batch-fill').style.width=percent+'%';
 $('batch-heading').textContent='Overall progress · '+percent+'%';
 $('batch-stats').textContent=completed+' completed · '+withErrors+' with errors · '+running+' active · '+queued+' queued · '+paused+' paused · '+cancelled+' cancelled · '+failed+' failed · '+total+' total';
 $('batch-current').textContent=running?'Currently active: '+current:(paused?'One or more downloads are paused':(queued?'Next in queue: waiting for the current download to finish':(finished===total?'Batch finished.':'')));
 const controls=$('batch-controls');
 controls.hidden=!(queued||running||paused);
 controls.querySelector('[data-action="pause"]').hidden=!(queued||running);
 controls.querySelector('[data-action="resume"]').hidden=!paused;
 controls.querySelector('[data-action="cancel"]').hidden=!(queued||running||paused);
}
async function controlDownload(jobId,action){
 const response=await fetch('/download-control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({job_id:jobId,action})});
 const payload=await response.json();
 if(!response.ok||!payload.success)throw new Error(payload.error||'Could not update download.');
 return payload.job;
}
$('rows').addEventListener('click',async event=>{
 const button=event.target.closest('button[data-action]');if(!button)return;
 const tr=button.closest('tr');const e=entries[Number(tr.dataset.index)];
 if(!e||!e.jobId)return;
 button.disabled=true;
 try{await controlDownload(e.jobId,button.dataset.action);await refreshJobs();}
 catch(error){tr.querySelector('.row-status').textContent=error.message;}
 finally{button.disabled=false;}
});
$('batch-controls').addEventListener('click',async event=>{
 const button=event.target.closest('button[data-action]');if(!button)return;
 const action=button.dataset.action;
 if(action==='cancel'&&!confirm('Cancel all queued and active downloads in this batch?'))return;
 button.disabled=true;
 try{
  for(const e of entries.filter(item=>item.jobId)){
   let job=e.lastJob;
   if(!job){const response=await fetch('/download-status?job_id='+encodeURIComponent(e.jobId));const payload=await response.json();job=payload.job;}
   if(!job)continue;
   const shouldControl=action==='pause'?['queued','running'].includes(job.status):action==='resume'?job.status==='paused':['queued','running','paused','cancelling'].includes(job.status);
   if(shouldControl){try{await controlDownload(e.jobId,action);}catch(_error){}}
  }
  await refreshJobs();
 }finally{button.disabled=false;}
});
async function refreshJobs(){
 let active=false;
 const rows=[...$('rows').children];
 await Promise.all(rows.map(async tr=>{
  const e=entries[Number(tr.dataset.index)];if(!e.jobId)return;
  try{
   const response=await fetch('/download-status?job_id='+encodeURIComponent(e.jobId));
   const payload=await response.json();if(!response.ok||!payload.job)return;
   const job=payload.job;e.lastJob=job;
   const status=tr.querySelector('.row-status'),track=tr.querySelector('.progress-track'),fill=tr.querySelector('.progress-fill'),meta=tr.querySelector('.progress-meta');
   const controls=tr.querySelector('.job-controls');
   let label=job.status==='queued'?'Queued':job.status==='running'?(job.stage||'Downloading'):job.status==='paused'?'Paused':job.status==='cancelling'?'Cancelling':job.status==='completed'?'Completed':job.status==='completed_with_errors'?'Completed with errors':job.status==='cancelled'?'Cancelled':job.status==='failed'?'Failed':(job.message||job.status);
   if(job.status==='completed_with_errors'&&job.result&&job.result.errors)label+=' · '+job.result.errors+' asset error(s)';
   status.textContent=label+(job.error?': '+job.error:'');
   status.className='row-status '+(['failed','completed_with_errors','cancelled'].includes(job.status)?'error':job.status==='completed'?'done':'');
   controls.hidden=['completed','completed_with_errors','failed','cancelled'].includes(job.status);
   controls.querySelector('[data-action="pause"]').hidden=!['queued','running'].includes(job.status);
   controls.querySelector('[data-action="resume"]').hidden=job.status!=='paused';
   controls.querySelector('[data-action="cancel"]').hidden=!job.can_cancel||job.status==='cancelling';
   if(['running','queued','paused','cancelling'].includes(job.status)){
    track.hidden=false;
    const pct=job.asset_progress_percent;
    fill.classList.toggle('indeterminate',pct==null);
    fill.style.width=pct==null?'35%':Math.max(0,Math.min(100,Number(pct)))+'%';
    const bytes=job.total_bytes?formatBytes(job.downloaded_bytes||0)+' / '+formatBytes(job.total_bytes):formatBytes(job.downloaded_bytes||0);
    const speed=job.speed_bytes_per_second?formatBytes(job.speed_bytes_per_second)+'/s':'';
    const eta=job.eta_seconds!=null?'ETA '+formatEta(job.eta_seconds):'';
    meta.textContent=[job.asset_name||job.message,bytes,pct!=null?Number(pct).toFixed(1)+'%':'',speed,eta].filter(Boolean).join(' · ');
   }else{
    track.hidden=!['completed','completed_with_errors','failed','cancelled'].includes(job.status);
    fill.classList.remove('indeterminate');fill.style.width=['completed','completed_with_errors'].includes(job.status)?'100%':'0%';
    meta.textContent=job.status==='completed_with_errors'&&job.result?'Processed with '+(job.result.errors||0)+' asset error(s)':job.status==='completed'?'All assets processed':(job.message||'');
   }
   if(['queued','running','cancelling'].includes(job.status))active=true;
  }catch(_error){active=true}
 }));
 updateBatchSummary();
 if(active)window.setTimeout(refreshJobs,1000);
}
$('queue').onclick=async()=>{
 const trs=[...$('rows').children];const selected=trs.filter(tr=>tr.querySelector('.pick').checked);
 if(!selected.length)return;
 $('queue').disabled=true;let queued=0;let selectedCount=selected.length;
 for(const tr of selected){
  const e=entries[Number(tr.dataset.index)],character=tr.querySelector('.character').value.trim(),anime=tr.querySelector('.category').value.trim(),status=tr.querySelector('.row-status');
  if(!anime){status.textContent='Missing category';status.className='row-status error';continue;}
  status.textContent='Submitting…';
  try{
   const response=await fetch('/start-download',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url:e.url,anime,character_name:character||null,franchise_type:'Anime / Manga'})});
   const result=await response.json();if(!response.ok||!result.success)throw new Error(result.error||'Could not queue');
   queued++;e.jobId=result.job_id;status.textContent='Queued · '+result.job_id;status.className='row-status done';
  }catch(err){status.textContent='Error: '+err.message;status.className='row-status error'}
 }
 $('queue').disabled=false;$('status').textContent=queued+' of '+selectedCount+' download(s) queued. Live progress is shown below.';if(queued){updateBatchSummary();refreshJobs();}
};
</script></body></html>'''
    return inject_edit_context_menu(page)

