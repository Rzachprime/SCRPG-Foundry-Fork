/** Token composition is preview-only until Save. Never modifies actor portrait or scene tokens. */
export function cropRect(width, height, zoom = 1, panX = 0, panY = 0, size = 512) {
    const scale = Math.max(size / width, size / height) * zoom;
    return [(size - width * scale) / 2 + panX * size, (size - height * scale) / 2 + panY * size, width * scale, height * scale];
}
export function drawToken(canvas, art, ring, options) {
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    const n = canvas.width;
    ctx.clearRect(0, 0, n, n);
    ctx.save(); ctx.beginPath();
    if (options.shape === 'circle') ctx.arc(n/2, n/2, n/2, 0, Math.PI*2);
    else if (options.shape === 'hex') {
        for (let i=0; i<6; i++) { const a=Math.PI/3*i; const x=n/2+n/2*Math.cos(a), y=n/2+n/2*Math.sin(a); i ? ctx.lineTo(x,y) : ctx.moveTo(x,y); }
        ctx.closePath();
    } else ctx.rect(0,0,n,n);
    ctx.clip();
    if (art) ctx.drawImage(art, ...cropRect(art.width, art.height, options.zoom, options.x, options.y, n));
    ctx.restore();
    if (ring) {
        const layer=document.createElement('canvas'); layer.width=layer.height=n;
        const lc=layer.getContext('2d'); lc.drawImage(ring,0,0,n,n);
        if (options.clearWhite) {
            const pixels=lc.getImageData(0,0,n,n);
            for(let i=0;i<pixels.data.length;i+=4) if(pixels.data[i]>=245 && pixels.data[i+1]>=245 && pixels.data[i+2]>=245) pixels.data[i+3]=0;
            lc.putImageData(pixels,0,0);
        }
        ctx.drawImage(layer,0,0);
    }
}
function loadImage(src) {
    return new Promise((resolve,reject)=>{const img=new Image(); img.crossOrigin='anonymous'; img.onload=()=>resolve(img); img.onerror=()=>reject(new Error('Artwork could not be loaded. Choose local or same-origin artwork.')); img.src=src;});
}
export async function openTokenArtEditor(actor) {
    if (!actor.isOwner || actor.isToken) return;
    const FilePicker=foundry.applications.apps.FilePicker;
    const picker=FilePicker.implementation ?? FilePicker;
    const dialog=document.createElement('dialog');
    dialog.className = "scrpg-token-art";
    dialog.setAttribute("aria-label", "Token Art editor");
    dialog.innerHTML = `<header class="scrpg-token-header">
        <h2>Token Art</h2>
        <p>Compose a new prototype token. The portrait and tokens already on a scene stay unchanged.</p>
    </header>
    <div class="scrpg-token-body">
        <figure class="scrpg-token-preview">
            <canvas width="512" height="512" aria-label="Token preview"></canvas>
            <figcaption>Live preview · 512 × 512 PNG</figcaption>
        </figure>
        <div class="scrpg-token-controls">
            <fieldset><legend>Artwork</legend>
                <button type="button" data-art>Browse Foundry artwork</button>
                <label>Or choose a local image <input data-local-art type="file" accept="image/*"></label>
            </fieldset>
            <fieldset><legend>Shape and crop</legend>
                <label>Shape <select name="shape"><option value="square">Square</option><option value="circle">Round</option><option value="hex">Hex</option></select></label>
                <label>Zoom <input name="zoom" type="range" min="1" max="4" step="0.01" value="1"></label>
                <label>Horizontal position <input name="x" type="range" min="-1" max="1" step="0.01" value="0"></label>
                <label>Vertical position <input name="y" type="range" min="-1" max="1" step="0.01" value="0"></label>
            </fieldset>
            <fieldset><legend>Optional ring</legend>
                <label>Ring image (PNG) <input data-ring type="file" accept="image/png"></label>
                <label class="scrpg-token-check"><input name="clearWhite" type="checkbox"> Clear near-white pixels, including white highlights</label>
                <button type="button" data-remove>Remove ring</button>
            </fieldset>
        </div>
    </div>
    <footer class="scrpg-token-footer">
        <p role="status" aria-live="polite"></p>
        <div><button type="button" data-cancel>Cancel</button><button type="button" data-save>Save token PNG</button></div>
    </footer>`;
    document.body.append(dialog); dialog.showModal();
    const canvas=dialog.querySelector('canvas'), status=dialog.querySelector('[role=status]'), save=dialog.querySelector('[data-save]');
    let art=null,ring=null,busy=false,ready=false,loadSequence=0,loading=false;
    const options=()=>Object.fromEntries(['shape','zoom','x','y','clearWhite'].map(key=>{const el=dialog.querySelector(`[name=${key}]`);return [key,key==='shape'?el.value:key==='clearWhite'?el.checked:Number(el.value)];}));
    const paint=()=>{try {drawToken(canvas,art,ring,options());canvas.getContext('2d').getImageData(0,0,1,1); ready=!!art;status.textContent='';}catch {ready=false;status.textContent='Image export is blocked. Choose local or same-origin artwork.';}save.disabled=busy||loading||!ready||!game.user.can('FILES_UPLOAD');};
    const setArt=async src=>{
        const seq=++loadSequence; loading=true;
        save.disabled=true;
        try {
            const next=await loadImage(src);
            if(seq!==loadSequence||!dialog.isConnected)return;
            loading=false;art=next;canvas.width=512;paint();
        } catch(e) {
            if(seq!==loadSequence||!dialog.isConnected)return;
            loading=false;paint();status.textContent=e.message;
        }
    };
    dialog.querySelector('[data-art]').onclick=async()=>{
        const restore=()=>{if(dialog.isConnected&&!dialog.open)dialog.showModal();};
        // A modal makes outside windows inert. Suspend it until the Foundry picker closes.
        class TokenArtPicker extends picker {
            async close(...args) {
                try { return await super.close(...args); } finally { restore(); }
            }
        }
        dialog.close();
        try {
            await new TokenArtPicker({type:'image',current:actor.img,allowUpload:false,callback:src=>setArt(src)}).render(true);
        } catch {
            restore();status.textContent='The artwork picker could not open. Use local artwork instead.';
        }
    };
    dialog.querySelector('[data-local-art]').onchange=async event=>{
        const file=event.target.files[0];if(!file)return;
        const url=URL.createObjectURL(file);
        try { await setArt(url); } finally { URL.revokeObjectURL(url); }
    };
    let ringSequence=0;
    dialog.querySelector('[data-ring]').onchange=async event=>{
        const file=event.target.files[0];if(!file)return;
        const seq=++ringSequence;
        let url;
        try {
            const signature=new Uint8Array(await file.slice(0,8).arrayBuffer());
            if(signature.length!==8 || ![137,80,78,71,13,10,26,10].every((byte,index)=>signature[index]===byte))throw new Error('Choose a valid PNG ring.');
            url=URL.createObjectURL(file);
            const next=await loadImage(url);
            if(seq===ringSequence&&dialog.isConnected&&!busy){ring=next;paint();}
        } catch(e) {
            if(seq===ringSequence)status.textContent=e.message;
        } finally { if(url)URL.revokeObjectURL(url); }
    };
    dialog.querySelector('[data-remove]').onclick=()=>{ringSequence++;ring=null;dialog.querySelector('[data-ring]').value='';paint();};
    dialog.querySelectorAll('[name]').forEach(el=>el.addEventListener('input',paint));
    const close=()=>{if(!busy){dialog.close();dialog.remove();}};
    dialog.querySelector('[data-cancel]').onclick=close;
    dialog.addEventListener('cancel',event=>{event.preventDefault();close();});
    save.onclick=async()=>{
        if(busy||loading||!ready||!actor.isOwner||!game.user.can('FILES_UPLOAD'))return;
        busy=true;save.disabled=true;dialog.querySelectorAll('input,select,button').forEach(el=>el.disabled=true);
        try {
            const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('PNG export failed.')),'image/png'));
            const nonce=Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
            const file=new File([blob],`token-${actor.id}-${nonce}.png`,{type:'image/png'});
            try { await picker.browse('data','scrpg-token-art'); } catch { await picker.createDirectory('data','scrpg-token-art'); }
            const result=await picker.upload('data','scrpg-token-art',file,{}, {notify:false});
            if(!result?.path)throw new Error('Upload failed. Prototype token unchanged.');
            if(!actor.isOwner)throw new Error('Ownership changed. PNG uploaded but prototype unchanged.');
            await actor.update({'prototypeToken.texture.src':result.path});
            busy=false;close();
        } catch(e) {status.textContent=e.message;busy=false;dialog.querySelectorAll('input,select,button').forEach(el=>el.disabled=false);save.disabled=!ready;}
    };
    await setArt(actor.img);
    if(!game.user.can('FILES_UPLOAD'))status.textContent='Upload permission is required to save. Preview remains available.';
}
export function registerTokenArtEditor() {
    Hooks.on('renderActorSheet',(sheet,html)=>{
        const actor=sheet.actor,root=html?.[0]??html;
        if(!actor?.isOwner||actor.isToken||!root?.querySelector||root.querySelector('[data-token-art-editor]'))return;
        const artToolSelectors={environment:"[data-environment-art-tools]",villain:"[data-villain-art-tools]"};
        const toolSelector=Object.hasOwn(artToolSelectors,actor.type) ? artToolSelectors[actor.type] : null;
        const tools=toolSelector ? root.querySelector(toolSelector) : null;
        if(actor.type==="villain" && !tools)return;
        const portrait=root.querySelector('button.npc-product-art-preview') ?? root.querySelector('img[data-edit="img"], .npc-portrait img, img.npc-portrait');
        if(!portrait && !tools)return;
        const button=document.createElement('button');button.type='button';button.dataset.tokenArtEditor='';button.textContent='Token Art';button.setAttribute('aria-label','Edit prototype token artwork');
        button.addEventListener('click',event=>{event.preventDefault();event.stopPropagation();openTokenArtEditor(actor);});if(tools) tools.append(button);
        else portrait.insertAdjacentElement('afterend',button);
    });
}
