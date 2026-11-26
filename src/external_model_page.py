"""Generate a lightweight offline page for externally registered model files."""
import html
import json
from pathlib import Path
from urllib.parse import quote

IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}


def _local_file_url(entry_id, relative_path):
    return "/library-files/" + quote(str(entry_id), safe="") + "/" + "/".join(
        quote(part, safe="") for part in Path(relative_path).parts
    )


def generate_external_model_page(entry, page_path):
    """Create a managed HTML view without writing anything into the source folder."""
    root = Path(entry["storage_path"]).resolve(strict=True)
    entry_id = str(entry["id"])
    metadata = entry.get("metadata") if isinstance(entry.get("metadata"), dict) else {}
    model_name = str(entry.get("name") or metadata.get("name") or root.name)
    creator = metadata.get("creator") or {}
    creator_name = (
        creator.get("username", "Unknown")
        if isinstance(creator, dict) else str(creator)
    )
    checkpoint_files = entry.get("checkpoint_files") or []

    checkpoint_cards = []
    safetensors_found = False
    for relative in checkpoint_files:
        path = Path(relative)
        absolute = path if path.is_absolute() else root / path
        try:
            relative_to_root = absolute.resolve(strict=True).relative_to(root)
        except (OSError, ValueError):
            continue
        url = _local_file_url(entry_id, relative_to_root)
        size = absolute.stat().st_size
        if absolute.suffix.casefold() == ".safetensors":
            safetensors_found = True
        checkpoint_cards.append(
            '<li><a href="' + html.escape(url, quote=True) + '" download>' +
            html.escape(absolute.name) + '</a><span>' +
            html.escape(f"{size / (1024 ** 3):.2f} GB" if size >= 1024 ** 3 else f"{size / (1024 ** 2):.1f} MB") +
            '</span></li>'
        )

    image_cards = []
    try:
        image_files = sorted(
            path for path in root.rglob("*")
            if path.is_file() and path.suffix.casefold() in IMAGE_EXTENSIONS
        )[:120]
    except OSError:
        image_files = []
    for image_path in image_files:
        try:
            relative = image_path.resolve(strict=True).relative_to(root)
        except (OSError, ValueError):
            continue
        image_cards.append(
            '<a class="image-card" href="' + html.escape(_local_file_url(entry_id, relative), quote=True) +
            '" target="_blank" rel="noopener"><img loading="lazy" src="' +
            html.escape(_local_file_url(entry_id, relative), quote=True) + '" alt=""></a>'
        )

    description = metadata.get("description") or "No description was found in this folder."
    if not isinstance(description, str):
        description = json.dumps(description, ensure_ascii=False, indent=2)

    page = """<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>__TITLE__</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#17171d;color:#eeeef4;font:14px Arial,sans-serif}
header{padding:22px 5%;background:#22222b;border-bottom:1px solid #383842}
main{max-width:1200px;margin:25px auto;padding:0 4%}
a{color:#c9a7ff}.actions{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:18px}
button,.back{border:0;border-radius:6px;padding:10px 14px;background:#49316b;color:white;text-decoration:none;cursor:pointer}
button.copy-checkpoint-button{background:#347e75}
button.copy-checkpoint-button:hover{background:#41988d}
.panel{background:#22222b;border:1px solid #383842;border-radius:9px;padding:18px;margin-bottom:16px}
h1{margin:0 0 8px}.muted{color:#999;font-size:12px}
ul{list-style:none;padding:0;margin:0}li{display:flex;justify-content:space-between;gap:15px;padding:12px 0;border-bottom:1px solid #383842}
li:last-child{border:0}.gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px}
.image-card img{width:100%;height:190px;object-fit:contain;background:#17171d;border-radius:6px}
.description{white-space:pre-wrap;line-height:1.65;overflow-wrap:anywhere}
</style></head><body>
<header><div class="actions"><a class="back" href="/downloads/index.html">← Back to Library</a>
<button type="button" onclick="openFolder(this)">Open LoRA Folder</button>
<button type="button" onclick="openCheckpointFolder(this)" __CHECKPOINT_DISABLED__>Open Safetensors Folder</button>
<button class="copy-checkpoint-button" type="button" onclick="copyCheckpointToFolder(this)" __COPY_DISABLED__>Copy Safetensors to Folder</button></div>
<h1>__TITLE__</h1><div class="muted">Created by __CREATOR__ · Externally registered (files remain in original location)</div></header>
<main>
<section class="panel"><h2>Checkpoint files</h2><ul>__FILES__</ul></section>
<section class="panel"><h2>Images</h2><div class="gallery">__IMAGES__</div></section>
<section class="panel"><h2>Information</h2><div class="description">__DESCRIPTION__</div></section>
</main>
<script>
async function openFolder(button){
 const old=button.textContent;button.disabled=true;button.textContent="Opening...";
 try{const response=await fetch("/open-folder",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({entry_id:__ENTRY_ID__})});
 const result=await response.json();if(!response.ok||!result.success)throw new Error(result.error||"Could not open folder.");
 button.textContent="Folder Opened";
 }catch(error){alert(error.message);button.textContent=old;}finally{button.disabled=false;}
}
async function openCheckpointFolder(button){
 const old=button.textContent;button.disabled=true;button.textContent="Opening...";
 try{const response=await fetch("/open-folder",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({entry_id:__ENTRY_ID__,target:"checkpoints"})});
 const result=await response.json();if(!response.ok||!result.success)throw new Error(result.error||"Could not open the safetensors folder.");
 button.textContent="Folder Opened";
 }catch(error){alert(error.message);button.textContent=old;}finally{button.disabled=false;}
}
async function selectCopyDestinationFolder(){
 if(window.pywebview&&window.pywebview.api&&typeof window.pywebview.api.select_destination_folder==="function"){
  return await window.pywebview.api.select_destination_folder();
 }
 if(window.pywebview){
  await new Promise((resolve,reject)=>{
   const timeout=setTimeout(()=>reject(new Error("The desktop folder picker did not initialize. Please close and reopen the app.")),8000);
   window.addEventListener("pywebviewready",()=>{
    clearTimeout(timeout);
    if(window.pywebview&&window.pywebview.api&&typeof window.pywebview.api.select_destination_folder==="function")resolve();
    else reject(new Error("The native folder picker is unavailable in this app session."));
   },{once:true});
  });
  return await window.pywebview.api.select_destination_folder();
 }
 return window.prompt("Choose a destination folder path:");
}
async function copyCheckpointToFolder(button){
  let destination=null;
  try{destination=await selectCopyDestinationFolder();}
  catch(error){alert(error.message||"Could not open the folder picker.");return;}
  if(destination===null)return;
  if(!String(destination).trim())return;
  const old=button.textContent;button.disabled=true;button.textContent="Copying...";
 try{
  const response=await fetch("/copy-checkpoint",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({entry_id:__ENTRY_ID__,destination:String(destination).trim()})});
  const result=await response.json();if(!response.ok||!result.success)throw new Error(result.error||"Could not copy the SafeTensors file.");
  alert(result.message+"\\nDestination: "+result.destination);button.textContent="Copied!";
 }catch(error){alert(error.message);button.textContent=old;}finally{button.disabled=false;}
}
</script></body></html>"""
    page = (page.replace("__CHECKPOINT_DISABLED__", "" if safetensors_found else "disabled")
        .replace("__COPY_DISABLED__", "" if safetensors_found else "disabled")
        .replace("__TITLE__", html.escape(model_name))
        .replace("__CREATOR__", html.escape(str(creator_name)))
        .replace("__FILES__", "".join(checkpoint_cards) or "<li>No checkpoint files found.</li>")
        .replace("__IMAGES__", "".join(image_cards) or '<span class="muted">No local images found.</span>')
        .replace("__DESCRIPTION__", html.escape(description))
        .replace("__ENTRY_ID__", json.dumps(entry_id)))
    output = Path(page_path)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(page, encoding="utf-8")
    return output
