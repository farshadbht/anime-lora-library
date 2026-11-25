"""Small cross-page right-click menu for editable desktop WebView fields."""

_CONTEXT_MENU = r"""
<style id="anime-lora-edit-context-style">
#anime-lora-edit-context{position:fixed;z-index:2147483647;min-width:164px;padding:5px;
 background:#24232d;border:1px solid #51465f;border-radius:7px;box-shadow:0 10px 28px #0008;
 color:#eeeef4;font:13px Arial,sans-serif;display:none}
#anime-lora-edit-context button{display:block;width:100%;padding:8px 11px;text-align:left;
 border:0;border-radius:4px;background:transparent;color:inherit;font:inherit;cursor:pointer}
#anime-lora-edit-context button:hover{background:#40344f}
#anime-lora-edit-context button:disabled{opacity:.38;cursor:default}
#anime-lora-edit-context .context-separator{height:1px;margin:4px 3px;background:#45414f}
</style>
<script>
(()=> {
 if(window.__animeLoraEditContextInstalled)return;
 window.__animeLoraEditContextInstalled=true;
 let menu=null,active=null;
 const editable=target=>target&&target.closest&&target.closest(
  'textarea,input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="range"]),[contenteditable="true"]'
 );
 const isDisabled=el=>!el||el.disabled||el.readOnly;
 const selection=el=>{
  if(typeof el.selectionStart==="number")return {start:el.selectionStart,end:el.selectionEnd,text:el.value.slice(el.selectionStart,el.selectionEnd)};
  const sel=window.getSelection();return {text:sel?sel.toString():""};
 };
 function hide(){if(menu)menu.style.display="none";active=null;}
 function build(){
  if(menu)return menu;
  menu=document.createElement("div");menu.id="anime-lora-edit-context";
  const add=(label,action)=>{const b=document.createElement("button");b.type="button";b.textContent=label;b.addEventListener("mousedown",e=>e.preventDefault());b.addEventListener("click",async e=>{e.preventDefault();e.stopPropagation();const el=active;if(!el||isDisabled(el)){hide();return;}el.focus();try{await action(el);}catch(err){console.warn("Text context action failed:",err);}hide();});menu.appendChild(b);return b;};
  const copy=add("Copy",async el=>{const s=selection(el);if(!s.text)return;try{await navigator.clipboard.writeText(s.text);}catch(_){if(typeof el.selectionStart==="number"){el.setSelectionRange(s.start,s.end);}document.execCommand("copy");}});
  const cut=add("Cut",async el=>{const s=selection(el);if(!s.text||el.readOnly)return;try{await navigator.clipboard.writeText(s.text);}catch(_){if(typeof el.selectionStart==="number")el.setSelectionRange(s.start,s.end);document.execCommand("copy");}
   if(typeof el.setRangeText==="function"){el.setRangeText("",s.start,s.end,"start");el.dispatchEvent(new Event("input",{bubbles:true}));}
   else document.execCommand("delete");
  });
  const paste=add("Paste",async el=>{if(el.readOnly)return;const value=await navigator.clipboard.readText();
   if(typeof el.setRangeText==="function"){const start=el.selectionStart??el.value.length,end=el.selectionEnd??start;el.setRangeText(value,start,end,"end");el.dispatchEvent(new Event("input",{bubbles:true}));}
   else document.execCommand("insertText",false,value);
  });
  const sep=document.createElement("div");sep.className="context-separator";menu.appendChild(sep);
  add("Select all",async el=>{if(typeof el.select==="function")el.select();else{const range=document.createRange();range.selectNodeContents(el);const sel=window.getSelection();sel.removeAllRanges();sel.addRange(range);}});
  menu._update=()=>{const s=selection(active);copy.disabled=!s.text;cut.disabled=!s.text||active.readOnly;paste.disabled=!!active.readOnly;};
  document.body.appendChild(menu);return menu;
 }
 document.addEventListener("contextmenu",event=>{
  const el=editable(event.target);
  if(!el||isDisabled(el))return;
  event.preventDefault();event.stopPropagation();active=el;
  const panel=build();panel._update();
  panel.style.display="block";
  const width=panel.offsetWidth||180,height=panel.offsetHeight||150;
  panel.style.left=Math.max(6,Math.min(event.clientX,window.innerWidth-width-6))+"px";
  panel.style.top=Math.max(6,Math.min(event.clientY,window.innerHeight-height-6))+"px";
 });
 document.addEventListener("pointerdown",event=>{if(menu&&menu.style.display==="block"&&!menu.contains(event.target))hide();});
 document.addEventListener("keydown",event=>{if(event.key==="Escape")hide();});
 window.addEventListener("blur",hide);
 window.addEventListener("scroll",hide,true);
})();
</script>
""";

def inject_edit_context_menu(page):
    """Add Cut/Copy/Paste/Select All to editable fields in a generated page."""
    if not isinstance(page, str) or "anime-lora-edit-context" in page:
        return page
    marker = "</body>"
    if marker not in page:
        return page + _CONTEXT_MENU
    return page.replace(marker, _CONTEXT_MENU + "\n" + marker, 1)
