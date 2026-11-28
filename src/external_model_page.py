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

    stats = metadata.get("stats") if isinstance(metadata.get("stats"), dict) else {}
    base_models = metadata.get("baseModels") or metadata.get("base_models") or []
    tags = metadata.get("tags") or []
    if not isinstance(base_models, list):
        base_models = [base_models]
    model_versions = metadata.get("modelVersions") if isinstance(metadata.get("modelVersions"), list) else []
    latest_version = model_versions[0] if model_versions and isinstance(model_versions[0], dict) else {}
    version_settings = latest_version.get("settings") if isinstance(latest_version.get("settings"), dict) else {}
    usage_tips = ", ".join(
        f"{label}: {version_settings[key]}"
        for key, label in (("clipSkip", "Clip Skip"), ("strength", "Strength"))
        if version_settings.get(key) is not None
    ) or "Not specified"
    version_files = latest_version.get("files") if isinstance(latest_version.get("files"), list) else []
    hash_text = "Not available"
    for model_file in version_files:
        hashes = model_file.get("hashes") if isinstance(model_file, dict) and isinstance(model_file.get("hashes"), dict) else {}
        for algorithm in ("BLAKE3", "SHA256", "AutoV2", "CRC32"):
            if hashes.get(algorithm):
                hash_text = f"{algorithm}: {hashes[algorithm]}"
                break
        if hash_text != "Not available":
            break
    review_count = stats.get("reviewCount") or stats.get("ratingCount") or stats.get("commentCount")
    review_rating = stats.get("rating") or stats.get("reviewRating")
    reviews = " · ".join(str(value) for value in (
        review_rating, f"{review_count} reviews" if review_count is not None else None
    ) if value not in (None, "")) or "Not available"
    detail_rows = [
        ("Type", metadata.get("type") or "Unknown"),
        ("Published", str(
            metadata.get("publishedAt")
            or metadata.get("createdAt")
            or latest_version.get("publishedAt")
            or latest_version.get("createdAt")
            or "Unknown"
        )[:10]),
        ("Last updated", str(metadata.get("updatedAt") or "Unknown")[:10]),
        ("Base Model", ", ".join(str(value) for value in base_models) or "Unknown"),
        ("Downloads", stats.get("downloadCount", "Unknown")),
        ("Likes", stats.get("thumbsUpCount", stats.get("likes", "Unknown"))),
        ("Favorites", stats.get("favoriteCount", "Unknown")),
        ("Reviews", reviews),
        ("Usage Tips", usage_tips),
        ("Hash", hash_text)
    ]
    details_html = '<table class="details-table"><tbody>' + "".join(
        '<tr><th scope="row">' + html.escape(str(label)) + '</th><td>' +
        html.escape(str(value)) + '</td></tr>'
        for label, value in detail_rows if value not in (None, "")
    ) + '</tbody></table>'
    trained_words = metadata.get("trainedWords") or metadata.get("trained_words") or []
    trigger_words = []
    for item in trained_words if isinstance(trained_words, list) else []:
        word = item.get("word") or item.get("name") if isinstance(item, dict) else item
        if word:
            trigger_words.append(str(word))
    trigger_html = "".join(
        '<div class="trigger-entry"><span class="trigger-value">' +
        html.escape(word) + '</span><button type="button" onclick="copyWord(this)">Copy</button></div>'
        for word in trigger_words
    )
    trigger_html = (
        '<div class="trigger-entries">' + trigger_html + '</div>' +
        ('<button type="button" class="copy-all-trigger" onclick="copyAllWords(this)">Copy All</button>' if trigger_words else '<span class="muted">No trigger words were found.</span>')
    )
    detail_trigger_row = '<tr><th scope="row">Trigger Words</th><td>' + trigger_html + '</td></tr>'
    details_html = details_html.replace('</tbody></table>', detail_trigger_row + '</tbody></table>')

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
.image-card{display:flex;flex-direction:column;height:100%;min-width:0}
.image-card img{width:100%;height:260px;flex:0 0 260px;object-fit:contain;background:#17171d;border-radius:6px}
.image-card{align-self:stretch}
 .description{white-space:pre-wrap;line-height:1.65;overflow-wrap:anywhere}
.overview{margin-top:14px;display:grid;grid-template-columns:minmax(0,1.15fr) minmax(340px,.85fr);gap:16px;align-items:start}
.overview>.panel{min-width:0;height:100%}
.remove-comfyui-button{background:#633b49;color:#ffe5ec;border:1px solid #865064}
.remove-comfyui-button:hover{background:#7a4658}
.remove-comfyui-button:disabled{opacity:.55;cursor:wait}
.description{white-space:normal;line-height:1.7;overflow-wrap:anywhere}
.details-table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:12px}
.details-table th,.details-table td{padding:10px 8px;border-bottom:1px solid #383842;text-align:left;vertical-align:top;overflow-wrap:anywhere}
.details-table th{width:112px;color:#999;font-weight:500}
.trigger-entries{display:flex;flex-direction:column;gap:7px}
.trigger-entry{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;padding:7px 8px;border-radius:7px;background:#49316b;color:#e4caff}
.trigger-value{min-width:0;overflow-wrap:anywhere;line-height:1.5}
.trigger-entry button,.copy-all-trigger{flex:0 0 auto;background:#68449a;color:#fff;border:0;border-radius:5px;padding:5px 9px;cursor:pointer;font-size:10px}
.copy-all-trigger{margin-top:8px}
@media(max-width:900px){.overview{grid-template-columns:1fr}}
</style></head><body>
<header><div class="actions"><a class="back" href="/downloads/index.html">← Back to Library</a>
<button type="button" onclick="openFolder(this)">Open LoRA Folder</button>
<button type="button" onclick="openCheckpointFolder(this)" __CHECKPOINT_DISABLED__>Open Safetensors Folder</button>
<button class="copy-checkpoint-button" type="button" onclick="copyCheckpointToFolder(this)" __COPY_DISABLED__>Copy Safetensors to Folder</button><button class="remove-comfyui-button" type="button" onclick="removeCheckpointFromComfyUI(this)" __COPY_DISABLED__>Remove from ComfyUI</button></div>
<h1>__TITLE__</h1><div class="muted">Created by __CREATOR__ · Externally registered (files remain in original location)</div></header>
<main>
<section class="panel"><h2>Checkpoint files</h2><ul>__FILES__</ul></section>
<section class="panel"><h2>Images</h2><div class="gallery">__IMAGES__</div></section>
<section class="overview" data-layout-position="after-gallery" data-trigger-style="purple-v1" data-image-layout="aligned-v1" data-comfyui-remove="tracked-v1">
<section class="panel"><h2>Model Description</h2><div class="description">__DESCRIPTION__</div></section>
<section class="panel"><h2>Model Details</h2>__DETAILS__</section>
</section>

</main>
<script>
async function copyWord(button){
 const value=button.closest(".trigger-entry")?.querySelector(".trigger-value")?.textContent?.trim()||"";
 if(!value)return;
 try{await navigator.clipboard.writeText(value);const old=button.textContent;button.textContent="Copied";setTimeout(()=>button.textContent=old,900);}
 catch(error){alert("Could not copy this trigger word: "+error.message);}
}
async function copyAllWords(button){
 const cell=button.closest("td")||button.parentElement;
 const value=Array.from(cell.querySelectorAll(".trigger-value")).map(item=>item.textContent.trim()).join(", ");
 if(!value)return;
 try{await navigator.clipboard.writeText(value);const old=button.textContent;button.textContent="Copied";setTimeout(()=>button.textContent=old,900);}
 catch(error){alert("Could not copy trigger words: "+error.message);}
}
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
 const response=await fetch("/select-destination-folder",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({})});
 const result=await response.json();
 if(!response.ok||!result.success)throw new Error(result.error||"Could not open the Windows folder picker.");
 return result.cancelled?null:result.destination;
}
async function copyCheckpointToFolder(button){
  let destination=null;
  try{
   const settingsResponse=await fetch("/app-settings");const settings=await settingsResponse.json();
   if(!settingsResponse.ok||!settings.success)throw new Error(settings.error||"Could not read the saved destination.");
   destination=String(settings.comfyui_lora_directory||"").trim();
   if(!destination)destination=await selectCopyDestinationFolder();
  }catch(error){alert(error.message||"Could not load the saved destination or open the folder picker.");return;}
  if(destination===null)return;
  if(!String(destination).trim())return;
  const old=button.textContent;button.disabled=true;button.textContent="Copying...";
 try{
  const response=await fetch("/copy-checkpoint",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({entry_id:__ENTRY_ID__,destination:String(destination).trim()})});
  const result=await response.json();if(!response.ok||!result.success)throw new Error(result.error||"Could not copy the SafeTensors file.");
  alert(result.message+"\\nFiles: "+(result.copied||[]).join(", ")+"\\nDestination: "+result.destination);button.textContent="Copied!";
 }catch(error){alert(error.message);button.textContent=old;}finally{button.disabled=false;}
}
async function removeCheckpointFromComfyUI(button){
 let destination="";
 try{
  const settingsResponse=await fetch("/app-settings");const settings=await settingsResponse.json();
  if(!settingsResponse.ok||!settings.success)throw new Error(settings.error||"Could not read the saved ComfyUI destination.");
  destination=String(settings.comfyui_lora_directory||"").trim();
  if(!destination)destination=await selectCopyDestinationFolder();
  if(destination===null)return;
  if(!String(destination).trim()){alert("Choose a ComfyUI LoRA folder first.");return;}
 }catch(error){alert(error.message||"Could not read the saved ComfyUI destination.");return;}
 if(!confirm("Remove the checkpoint files copied for this LoRA from the configured ComfyUI folder? The original downloaded archive will not be touched."))return;
 const old=button.textContent;button.disabled=true;button.textContent="Removing...";
 try{
  const response=await fetch("/remove-comfyui-copy",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({entry_id:__ENTRY_ID__,destination})});
  const result=await response.json();if(!response.ok||!result.success)throw new Error(result.error||"Could not remove the ComfyUI copies.");
  const removed=(result.removed||[]).join(", "),missing=(result.missing||[]).length?"\\nAlready missing: "+result.missing.join(", "):"";
  alert(result.message+(removed?"\\nFiles: "+removed:"")+missing+"\\nDestination: "+result.destination);button.textContent="Removed!";
 }catch(error){alert(error.message||"Could not remove the ComfyUI copies.");button.textContent=old;}finally{button.disabled=false;}
}
</script></body></html>"""
    page = (page.replace("__CHECKPOINT_DISABLED__", "" if safetensors_found else "disabled")
        .replace("__COPY_DISABLED__", "" if safetensors_found else "disabled")
        .replace("__TITLE__", html.escape(model_name))
        .replace("__CREATOR__", html.escape(str(creator_name)))
         .replace("__DETAILS__", details_html or '<span class="muted">No additional metadata is available.</span>')
        .replace("__FILES__", "".join(checkpoint_cards) or "<li>No checkpoint files found.</li>")
        .replace("__IMAGES__", "".join(image_cards) or '<span class="muted">No local images found.</span>')
        .replace("__DESCRIPTION__", html.escape(description))
        .replace("__ENTRY_ID__", json.dumps(entry_id)))
    output = Path(page_path)
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(page, encoding="utf-8")
    return output
