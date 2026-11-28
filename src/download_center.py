from edit_context_menu import inject_edit_context_menu

def render_download_center_page():
    """Render a central view of active and recent download jobs."""
    page = r'''<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Download Center · Anime LoRA Library</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#17171d;color:#eee;font:14px Arial,sans-serif}
header{background:#22222b;border-bottom:1px solid #383842;padding:20px 4%}
header a{color:#c9a7ff;text-decoration:none;font-size:12px}
header h1{font-size:22px;margin:15px 0 6px}
header p{margin:0;color:#999;font-size:12px;line-height:1.6}
main{max-width:1100px;margin:28px auto;padding:0 4%}
.toolbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:16px}
button{border:1px solid #51465f;border-radius:6px;padding:9px 12px;background:#302a3a;color:#e2d1fa;font-weight:bold;font-size:11px;cursor:pointer}
button:hover:not(:disabled){background:#40344f}
button:disabled{opacity:.5;cursor:wait}
button.danger{background:#442d32;border-color:#70464d;color:#f0c5c5}
.stats{margin-left:auto;color:#999;font-size:11px}
.jobs{display:grid;gap:12px}
.job{background:#22222b;border:1px solid #383842;border-radius:9px;padding:16px}
.job-head{display:flex;justify-content:space-between;gap:12px;align-items:flex-start}
.job-title{font-size:14px;font-weight:bold;overflow-wrap:anywhere}
.job-id{font-size:10px;color:#777;margin-top:5px}
.status{font-size:10px;padding:5px 8px;border-radius:5px;background:#302a3a;color:#d8c2f4;white-space:nowrap}
.status.completed{background:#233a35;color:#a8dfd0}
.status.failed,.status.cancelled,.status.completed_with_errors{background:#442d32;color:#f0c5c5}
.status.paused{background:#3d3827;color:#e7d39a}
.message{font-size:11px;color:#aaa;margin:12px 0 7px;line-height:1.5}
.track{height:9px;background:#111118;border-radius:8px;overflow:hidden}
.fill{height:100%;width:0;background:#9b70d0;transition:width .2s}
.fill.indeterminate{width:30%;animation:slide 1.2s ease-in-out infinite alternate}
@keyframes slide{from{transform:translateX(0)}to{transform:translateX(230%)}}
.details{display:flex;gap:12px;flex-wrap:wrap;margin-top:8px;color:#999;font-size:10px;line-height:1.5}
.controls{display:flex;gap:7px;flex-wrap:wrap;margin-top:12px}.asset-errors{margin-top:10px;color:#e6a0a0;font-size:11px;line-height:1.5}.asset-errors summary{cursor:pointer}.asset-errors ul{margin:7px 0 0;padding-left:20px}.asset-errors li{margin:4px 0;overflow-wrap:anywhere}
.empty{padding:35px 20px;text-align:center;color:#999;background:#22222b;border:1px dashed #494956;border-radius:9px}
.error{color:#e6a0a0;font-size:11px;margin:12px 0}
@media(max-width:560px){.job-head{align-items:flex-start;flex-direction:column}.stats{width:100%;margin-left:0}}
</style>
</head>
<body>
<header>
<a href="/downloads/index.html">← Back to Library</a>
<h1>Download Center</h1>
<p>Monitor and control downloads, library-wide health checks, and repair/update jobs. They continue in the background while you browse the library.</p>
</header>
<main>
<div class="toolbar">
<button type="button" id="refresh">Refresh</button>
<button type="button" id="pause-all">Pause active</button>
<button type="button" id="resume-all">Resume paused</button>
<button type="button" id="cancel-all" class="danger">Cancel active</button>
<span id="stats" class="stats"></span>
</div>
<div id="error" class="error" role="status"></div>
<div id="empty" class="empty" hidden>No download jobs yet. Start a download from a LoRA page or Bulk Import.</div>
<div id="jobs" class="jobs"></div>
</main>
<script>
const $=id=>document.getElementById(id);
let latestJobs=[];
const terminal=new Set(['completed','completed_with_errors','failed','cancelled']);
function bytes(value){
 const n=Number(value||0);if(n<1024)return n+' B';
 const units=['KB','MB','GB','TB'];let size=n/1024,i=0;
 while(size>=1024&&i<units.length-1){size/=1024;i++;}
 return size.toFixed(size>=100?0:1)+' '+units[i];
}
function eta(value){
 const n=Math.max(0,Math.round(Number(value||0))),m=Math.floor(n/60),s=n%60;
 return m?m+'m '+s+'s':s+'s';
}
async function control(jobId,action){
 const response=await fetch('/download-control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({job_id:jobId,action})});
 const payload=await response.json();
 if(!response.ok||!payload.success)throw new Error(payload.error||'Could not update this download.');
 return payload.job;
}
function addAction(container,job,action,label,danger=false){
 const button=document.createElement('button');button.type='button';button.textContent=label;
 if(danger)button.className='danger';
 button.addEventListener('click',async()=>{
  button.disabled=true;
  if(action==='cancel'&&!confirm('Cancel this download? Any safe partial file will be kept for a later retry.')){button.disabled=false;return;}
  try{await control(job.job_id,action);await refresh();}
  catch(error){$('error').textContent=error.message;}
  finally{button.disabled=false;}
 });
 container.appendChild(button);
}
function renderJob(job){
 const card=document.createElement('section');card.className='job';
 const head=document.createElement('div');head.className='job-head';
 const titleWrap=document.createElement('div');
 const title=document.createElement('div');title.className='job-title';
 title.textContent=(job.model_name||(job.result&&job.result.model)||(['checking','updating'].includes(job.stage)?'Library maintenance':'LoRA download'))+' · '+(job.stage||job.status||'');
 const id=document.createElement('div');id.className='job-id';id.textContent='Job '+job.job_id;
 titleWrap.append(title,id);
 const badge=document.createElement('span');badge.className='status '+job.status;badge.textContent=(job.status||'unknown').replaceAll('_',' ');
 head.append(titleWrap,badge);card.append(head);
 const message=document.createElement('div');message.className='message';message.textContent=job.message||'';
 card.append(message);
 const track=document.createElement('div');track.className='track';
 const fill=document.createElement('div');fill.className='fill';
 const percent=job.asset_progress_percent??job.progress_percent;
 if(percent==null&&!terminal.has(job.status))fill.classList.add('indeterminate');
 else fill.style.width=Math.max(0,Math.min(100,Number(percent||0)))+'%';
 track.append(fill);card.append(track);
 const details=document.createElement('div');details.className='details';
 const info=[];
 if(job.asset_name)info.push('File: '+job.asset_name);
 if(job.downloaded_bytes!=null)info.push('Downloaded: '+bytes(job.downloaded_bytes)+(job.total_bytes?' / '+bytes(job.total_bytes):''));
 if(job.speed_bytes_per_second>0)info.push('Speed: '+bytes(job.speed_bytes_per_second)+'/s');
 if(job.eta_seconds!=null)info.push('ETA: '+eta(job.eta_seconds));
 if(job.version_total)info.push('Version: '+(job.version_index||1)+' / '+job.version_total);
 if(job.result&&job.result.errors)info.push('Asset errors: '+job.result.errors);
 details.textContent=info.join(' · ');card.append(details);
 if(job.result&&Array.isArray(job.result.error_details)&&job.result.error_details.length){
  const errors=document.createElement('details');errors.className='asset-errors';
  const summary=document.createElement('summary');summary.textContent=job.result.error_details.length+' asset error(s) · View details';
  const list=document.createElement('ul');
  job.result.error_details.forEach(message=>{const item=document.createElement('li');item.textContent=message;list.appendChild(item);});
  errors.append(summary,list);card.append(errors);
 }
 const actions=document.createElement('div');actions.className='controls';
 if(job.can_pause)addAction(actions,job,'pause','Pause');
 if(job.can_resume)addAction(actions,job,'resume','Resume');
 if(job.can_cancel)addAction(actions,job,'cancel','Cancel',true);
 if(actions.children.length)card.append(actions);
 return card;
}
function updateToolbar(){
 const active=latestJobs.filter(j=>['queued','running','cancelling'].includes(j.status));
 const paused=latestJobs.filter(j=>j.status==='paused');
 $('pause-all').hidden=!active.some(j=>j.can_pause);
 $('resume-all').hidden=!paused.length;
 $('cancel-all').hidden=!active.length&&!paused.length;
 const completed=latestJobs.filter(j=>j.status==='completed').length;
 const errors=latestJobs.filter(j=>j.status==='completed_with_errors').length;
 const failed=latestJobs.filter(j=>j.status==='failed').length;
 $('stats').textContent=active.length+' active · '+paused.length+' paused · '+completed+' completed · '+errors+' with errors · '+failed+' failed · '+latestJobs.length+' recent jobs';
}
async function refresh(){
 try{
  const response=await fetch('/download-jobs',{cache:'no-store'});const payload=await response.json();
  if(!response.ok||!payload.success)throw new Error(payload.error||'Could not load download jobs.');
  latestJobs=payload.jobs||[];$('error').textContent='';
  $('jobs').replaceChildren(...latestJobs.map(renderJob));$('empty').hidden=latestJobs.length>0;
  updateToolbar();
  if(latestJobs.some(j=>['queued','running','cancelling'].includes(j.status)))window.setTimeout(refresh,1000);
 }catch(error){$('error').textContent=error.message;window.setTimeout(refresh,2500);}
}
async function controlAll(action){
 const jobs=latestJobs.filter(j=>action==='pause'?['queued','running'].includes(j.status):action==='resume'?j.status==='paused':['queued','running','paused'].includes(j.status));
 for(const job of jobs){try{await control(job.job_id,action);}catch(_error){}}
 await refresh();
}
$('pause-all').addEventListener('click',()=>controlAll('pause'));
$('resume-all').addEventListener('click',()=>controlAll('resume'));
$('cancel-all').addEventListener('click',async()=>{
 if(!confirm('Cancel all queued and active downloads? Safe partial files will be kept for later retries.'))return;
 await controlAll('cancel');
});
$('refresh').addEventListener('click',refresh);
refresh();
</script>
</body>
</html>'''
    return inject_edit_context_menu(page)

