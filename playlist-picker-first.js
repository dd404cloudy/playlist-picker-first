// NAME: Playlist Picker First
// VERSION: 1.2.0
// DESCRIPTION: Open a playlist picker on the first click of Spotify's unsaved-track plus button.
(() => {
  'use strict';
  const TAG = '[Playlist Picker First]';
  if (window.__playlistPickerFirst) return;
  let active = null, bypass = null;
  const track = u => typeof u === 'string' && /^spotify:track:[A-Za-z0-9]+$/.test(u);
  const label = b => (b.getAttribute('aria-label') || b.getAttribute('title') || '').trim();
  // Old Like Button deliberately uses the same accessible label as the native
  // plus button. Its standalone DOM button must never be intercepted.
  const isOldLike = b => !!(b?.closest?.('.oldlike-btn, .oldlike-row, .oldlike-npb, [class*="oldLikeButton"], [class*="old-like-button"]') || b?._oldlikeTippy || b?.querySelector?.('.oldlike-default, .oldlike-hover'));
  const isPlus = b => !!b && !isOldLike(b) && b.getAttribute('aria-checked') !== 'true' && /^(?:add to|save to(?: your)?) liked songs$/i.test(label(b));
  const rowSelector = '[role="row"], [data-testid="tracklist-row"], .main-trackList-trackListRow';
  const playerSelector = '[data-testid="now-playing-widget"], [data-testid="now-playing-widget-v2"], .main-nowPlayingBar-nowPlayingBar, #Desktop_PanelContainer_Id, [data-testid="now-playing-bar"]';
  function fiberUri(el) {
    if (!el) return null;
    const key = Object.keys(el).find(k => k.startsWith('__reactFiber$'));
    let f = key && el[key];
    for (let i = 0; f && i < 20; i++, f = f.return) {
      const p = f.memoizedProps;
      if (track(p?.uri)) return p.uri;
      if (track(p?.track?.uri)) return p.track.uri;
    }
    return null;
  }
  function targetUri(b) {
    const row = b.closest(rowSelector);
    if (row) return fiberUri(b) || fiberUri(row);
    if (b.closest(playerSelector)) {
      return fiberUri(b) || Spicetify.Player?.data?.item?.uri || null;
    }
    return null;
  }
  // Spotify's rootlist may include a URL, internal URI, or no artwork at all.
  const artCache = new Map();
  function imageSources(value, depth = 0) {
    if (!value || depth > 5) return [];
    if (typeof value === 'string') {
      if (/^https?:\/\//i.test(value)) return [value];
      if (/^spotify:image:[a-f0-9]+$/i.test(value)) return ['https://i.scdn.co/image/'+value.split(':')[2]];
      if (/^spotify:mosaic:/i.test(value)) return value.split(':').slice(2).filter(x=>/^[a-f0-9]{40}$/i.test(x)).slice(0,4).map(x=>'https://i.scdn.co/image/'+x);
      if (/^[a-f0-9]{40}$/i.test(value)) return ['https://i.scdn.co/image/'+value];
      return [];
    }
    if (Array.isArray(value)) {
      for (const item of value) { const result=imageSources(item,depth+1); if(result.length)return result; }
      return [];
    }
    if (typeof value === 'object') {
      for (const key of ['url','uri','imageUrl','imageUri','image_url','image_uri','images','image','picture','pictureUrl','coverArt','cover','sources','metadata','playlist']) {
        const result=imageSources(value[key],depth+1); if(result.length)return result;
      }
    }
    return [];
  }
  function sidebarArtwork(uri) {
    const title=document.getElementById('listrow-title-'+uri);
    const row=title?.closest('[role="row"], [role="listitem"], [data-testid="list-row"], [data-testid="playlist-row"]');
    const img=row?.querySelector('img');
    return imageSources(img?.currentSrc || img?.getAttribute('src'));
  }
  function cleanFolder(name) { return typeof name==='string' && name.trim().toLowerCase()!=='<root>' ? name.trim() : ''; }
  function playlists(root) {
    const found = new Map();
    function visit(n, folder = '') {
      if (Array.isArray(n)) { n.forEach(x => visit(x, folder)); return; }
      if (!n || typeof n !== 'object') return;
      if (n.type === 'playlist' && n.canAdd === true && /^spotify:playlist:[A-Za-z0-9]+$/.test(n.uri || '')) {
        found.set(n.uri, {uri:n.uri, name:n.name || 'Untitled playlist', folder, image:imageSources(n)});
      }
      const folderName = n.type === 'folder' ? cleanFolder(n.name) : '';
      const path = folderName ? [folder,folderName].filter(Boolean).join(' / ') : folder;
      visit(n.items || n.rows || n.children || [], path);
    }
    visit(root);
    return [...found.values()];
  }
  function el(tag, cls, txt) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (txt != null) node.textContent = txt;
    return node;
  }
  function paintArt(art,p) {
    const fallback = el('span','ppf-art-fallback',p.uri==='liked'?'♥':'♫');
    art.replaceChildren(fallback);
    art.classList.toggle('ppf-liked-art',p.uri==='liked');
    if (!p.image?.length) return;
    const tiles=el('span','ppf-art-tiles');
    if(p.image.length===4)tiles.classList.add('ppf-mosaic');
    const sources=p.image.length===4?p.image:p.image.slice(0,1);
    let loaded=0, failed=false;
    for(const url of sources){
      const img=el('img');img.alt='';img.decoding='async';
      img.addEventListener('load',()=>{if(++loaded===sources.length&&!failed)tiles.classList.add('ppf-art-loaded');});
      img.addEventListener('error',()=>{failed=true;tiles.remove();},{once:true});
      tiles.append(img);img.src=url;
    }
    art.append(tiles);
  }
  async function fillArtwork(s) {
    const pending=[];
    for(const p of s.choices.values()){
      if(p.uri==='liked')continue;
      const cached=artCache.get(p.uri);
      if(!p.image.length)p.image=sidebarArtwork(p.uri);
      if(!p.image.length && cached && Date.now()-cached.time<300000)p.image=cached.image;
      if(p.image.length){const node=s.artNodes.get(p.uri);if(node)paintArt(node,p);}
      else pending.push(p);
    }
    const api=Spicetify.Platform.PlaylistAPI;
    if(typeof api.getMetadata!=='function')return;
    let next=0;
    async function worker(){
      while(active===s && next<pending.length){
        const p=pending[next++];
        try{
          const data=await api.getMetadata(p.uri);
          const image=imageSources(data);
          if(!image.length)continue;
          artCache.set(p.uri,{image,time:Date.now()});
          if(artCache.size>500)artCache.delete(artCache.keys().next().value);
          p.image=image;
          if(active===s){const node=s.artNodes.get(p.uri);if(node)paintArt(node,p);}
        }catch(e){console.debug(TAG,'Artwork unavailable',p.uri,e);}
      }
    }
    await Promise.all(Array.from({length:Math.min(4,pending.length)},worker));
  }
  // Rewrite only the displayed tooltip, not the aria-label used to identify the
  // original unsaved-track action. This preserves both interception and bypass.
  const tooltipSelector='[role="tooltip"], .main-tooltip-tooltip, .tippy-content';
  let tooltipAnchor=null;
  const oldTooltip=/^(?:add to|save to(?: your)?) liked songs$/i;
  function rewriteTooltip(root){
    if(!root || !tooltipAnchor || !isPlus(tooltipAnchor))return;
    // A tooltip from the heart may still be mounted during a hover transition.
    // Exclude its popper even when the current pointer is over the native plus.
    for(const heart of document.querySelectorAll('.oldlike-btn, .oldlike-row, .oldlike-npb')){
      const popper=heart._oldlikeTippy?.popper || heart._tippy?.popper;
      if(popper && (popper.contains(root)||root.contains(popper)))return;
      const ids=(heart.getAttribute('aria-describedby')||'').split(/\s+/);
      if(ids.some(id=>id && (root.id===id || document.getElementById(id)?.contains(root))))return;
    }
    const walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    let node;
    while(node=walk.nextNode()){
      if(oldTooltip.test(node.nodeValue.trim()))node.nodeValue=node.nodeValue.replace(node.nodeValue.trim(),'Add to playlist');
    }
  }
  function inspectTooltipNode(node){
    const element=node.nodeType===Node.ELEMENT_NODE?node:node.parentElement;
    if(!element)return;
    const own=element.closest(tooltipSelector);
    if(own)rewriteTooltip(own);
    else element.querySelectorAll(tooltipSelector).forEach(rewriteTooltip);
  }
  function syncTooltip(event){
    const b=event.target?.closest?.('button');
    tooltipAnchor=b&&isPlus(b)&&b.closest(rowSelector+','+playerSelector)?b:null;
    if(!tooltipAnchor)return;
    // Tippy may mount the tooltip after its normal hover delay; the observer below
    // catches that insertion without touching Spotify's underlying action label.
    if(b.getAttribute('aria-label') && oldTooltip.test(b.getAttribute('title')||''))b.setAttribute('title','Add to playlist');
    // Do not rewrite every existing tooltip on hover. Only touch the tooltip
    // explicitly associated with this button; newly mounted ones are observed.
    for(const id of (b.getAttribute('aria-describedby')||'').split(/\s+/)){
      if(id)rewriteTooltip(document.getElementById(id));
    }
    if(b._tippy?.popper)rewriteTooltip(b._tippy.popper);
  }
  function notify(msg, error = false) { Spicetify.showNotification?.(msg, error); }
  function close(restore = true) {
    if (!active || active.busy) return;
    const {panel, anchor} = active;
    active = null; panel.remove();
    if (restore && anchor.isConnected) anchor.focus({preventScroll:true});
  }
  function applyTheme(panel,anchor){
    const source=getComputedStyle(anchor);
    // Body portals do not automatically inherit variables scoped to the player
    // or the Encore layout. Read them at the button, with root fallbacks.
    const root=getComputedStyle(document.documentElement);
    const token=name=>source.getPropertyValue(name).trim()||root.getPropertyValue(name).trim();
    const copy=(dest,...names)=>{for(const name of names){const value=token(name);if(value){panel.style.setProperty(dest,value);return;}}};
    copy('--ppf-text','--spice-text','--text-base');
    copy('--ppf-subtext','--spice-subtext','--text-subdued');
    copy('--ppf-accent','--spice-button','--essential-bright-accent');
    copy('--ppf-hover','--background-elevated-highlight','--spice-highlight');
    copy('--ppf-control','--background-tinted-base','--spice-tab-active','--spice-button-disabled');
    copy('--ppf-surface','--background-elevated-base','--spice-main-elevated','--spice-card');
    copy('--ppf-radius','--button-border');
    // Liquify (including older builds) exposes its glass rim as a CSS token;
    // Hazy exposes translucent backdrop colors. Neither is a plain color.ini.
    if(token('--liquify-shadow')){
      panel.dataset.ppfGlass='liquify';
      copy('--ppf-glass-shadow','--liquify-shadow');
      copy('--ppf-glass-blur','--liquify-backdrop-blur','--liquify-glass-blur');
      return;
    }
    if(token('--backdrop') && token('--button-border')){
      panel.dataset.ppfGlass='hazy';
      copy('--ppf-glass-bg','--backdrop-dark','--backdrop-darker','--backdrop');
      return;
    }
    // Other glass themes: sample the nearest real glass surface or playbar.
    // Do not take an opaque or fully transparent ordinary button background.
    const candidates=[];
    for(let n=anchor.parentElement;n&&n!==document.body;n=n.parentElement)candidates.push(n);
    candidates.push(...document.querySelectorAll('.now-playing-bar-area, .Root__now-playing-bar, .main-nowPlayingBar-nowPlayingBar'));
    for(const n of candidates){
      const r=n.getBoundingClientRect();if(r.width<180||r.height<36)continue;
      const c=getComputedStyle(n), blur=c.backdropFilter||c.webkitBackdropFilter;
      if(!blur||blur==='none')continue;
      panel.dataset.ppfGlass='generic';
      const bg=c.backgroundColor;
      if(bg && bg!=='transparent' && bg!=='rgba(0, 0, 0, 0)')panel.style.setProperty('--ppf-glass-bg',bg);
      if(c.boxShadow!=='none')panel.style.setProperty('--ppf-glass-shadow',c.boxShadow);
      if(c.borderRadius!=='0px')panel.style.setProperty('--ppf-radius','min('+c.borderTopLeftRadius+', 20px)');
      // Reuse blur, not SVG filters which may be dimension-specific.
      const m=blur.match(/blur\([^)]*\)/);if(m)panel.style.setProperty('--ppf-glass-filter',m[0]);
      break;
    }
  }
  function applyAccentContrast(panel){
    const probe=el('span');probe.style.color='var(--ppf-accent)';panel.append(probe);
    const c=getComputedStyle(probe).color;probe.remove();
    const channels=c.match(/^rgba?\(\s*(\d+(?:\.\d+)?)[, ]+\s*(\d+(?:\.\d+)?)[, ]+\s*(\d+(?:\.\d+)?)/i);
    if(!channels)return;
    const linear=x=>{x=Number(x)/255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;};
    const luminance=.2126*linear(channels[1])+.7152*linear(channels[2])+.0722*linear(channels[3]);
    panel.style.setProperty('--ppf-accent-ink',luminance>.179?'#000':'#fff');
  }
  function position(s) {
    const r = s.anchor.getBoundingClientRect(), p = s.panel;
    const w = p.offsetWidth, h = p.offsetHeight;
    p.style.left = `${Math.max(8, Math.min(r.right - w, innerWidth - w - 8))}px`;
    p.style.top = `${Math.max(8, Math.min(r.bottom + h + 8 <= innerHeight ? r.bottom + 6 : r.top - h - 6, innerHeight - h - 8))}px`;
  }
  async function openPicker(anchor, uri) {
    if (active?.busy) return;
    if (active) close(false);
    const panel = el('section','ppf-panel main-contextMenu-menu');
    panel.setAttribute('role','dialog'); panel.setAttribute('aria-label','Add to playlist');
    const heading = el('div','ppf-heading','Add to playlist');
    const search = el('input','ppf-search'); search.type='search'; search.placeholder='Find a playlist'; search.setAttribute('aria-label','Find a playlist');
    const list = el('div','ppf-list');
    const status = el('div','ppf-status','Loading playlists…'); status.setAttribute('role','status');
    const footer = el('div','ppf-footer');
    const cancel = el('button','ppf-cancel','Cancel'); cancel.type='button';
    const done = el('button','ppf-done','Done'); done.type='button'; done.disabled=true;
    footer.append(cancel,done); panel.append(heading,search,list,status,footer); document.body.append(panel);
    applyTheme(panel,anchor);
    applyAccentContrast(panel);
    const s = active = {panel,anchor,uri,busy:false, choices:new Map(), selected:new Set(), loaded:false, artNodes:new Map()};
    const liked = {uri:'liked',name:'Liked Songs',folder:'',image:sidebarArtwork('spotify:collection:tracks')};
    function render() {
      if (active !== s) return;
      list.replaceChildren(); s.artNodes.clear();
      const q = search.value.trim().toLowerCase();
      for (const p of s.choices.values()) {
        if (!(p.name+' '+p.folder).toLowerCase().includes(q)) continue;
        const row=el('label','ppf-row'), check=el('input'); check.type='checkbox'; check.checked=s.selected.has(p.uri); check.disabled=s.busy;
        const art=el('span','ppf-art'); paintArt(art,p); s.artNodes.set(p.uri,art);
        const text=el('span','ppf-text'), name=el('span','ppf-name',p.name); text.append(name);
        if(p.folder) text.append(el('span','ppf-folder',p.folder));
        check.addEventListener('change',()=>{if(check.checked)s.selected.add(p.uri);else s.selected.delete(p.uri);done.disabled=!s.selected.size;});
        row.append(art,text,check); list.append(row);
      }
      if (s.loaded && !list.children.length) list.append(el('div','ppf-status','No matching playlists.'));
      position(s);
    }
    search.addEventListener('input',render); cancel.addEventListener('click',()=>close());
    done.addEventListener('click',async()=>{
      if(s.busy || !s.selected.size)return;
      s.busy=true; done.disabled=true; cancel.disabled=true; search.disabled=true; render();
      let added=0, existing=0, errors=[];
      // Only invoke the native Like action if explicitly chosen, and only for the original track.
      if(s.selected.has('liked')) {
        if(anchor.isConnected && targetUri(anchor)===uri && isPlus(anchor)) {
          bypass=anchor;
          try { anchor.click(); s.selected.delete('liked'); } catch(e){errors.push('Liked Songs');console.error(TAG,e);} finally {bypass=null;}
        } else errors.push('Liked Songs (track changed; use the original track button again)');
      }
      const api=Spicetify.Platform.PlaylistAPI;
      for(const id of [...s.selected].filter(x=>x!=='liked')) {
        const name=s.choices.get(id)?.name || id;
        try {
          const contents=await api.getContents(id);
          if(!Array.isArray(contents?.items)) throw new Error('Unexpected playlist contents response');
          if(contents.items.some(x=>x.uri===uri || x.track?.uri===uri)) existing++;
          else { await api.add(id,[uri],{after:'end'}); added++; }
          s.selected.delete(id);
        } catch(e) { errors.push(name); console.error(TAG,'Could not add to playlist',name,e); }
      }
      s.busy=false; cancel.disabled=false; search.disabled=false;
      if(added || existing) notify([added?`Added to ${added} playlist${added===1?'':'s'}`:'',existing?`Already in ${existing} playlist${existing===1?'':'s'}`:''].filter(Boolean).join(' · '));
      if(errors.length){status.textContent='Could not complete: '+errors.join(', ');done.disabled=!s.selected.size;render();return;}
      close();
    });
    s.choices.set('liked',liked); render(); search.focus({preventScroll:true});
    try {
      const root=await Spicetify.Platform.RootlistAPI.getContents();
      if(active!==s)return;
      for(const p of playlists(root))s.choices.set(p.uri,p);
      s.loaded=true; status.textContent=s.choices.size===1?'No editable playlists found.':''; render();
      void fillArtwork(s);
    } catch(e){if(active===s)status.textContent='Could not load playlists. Close and try again.';console.error(TAG,e);}
  }
  function capture(event) {
    const b=event.target?.closest?.('button');
    if(!b || b===bypass || b.closest('.ppf-panel, [role="menu"], form') || event.button!==0 || !isPlus(b)) return;
    if(!b.closest(rowSelector) && !b.closest(playerSelector)) return;
    const uri=targetUri(b);
    event.preventDefault(); event.stopImmediatePropagation();
    if(!track(uri)){notify('Playlist Picker First: could not identify this track.',true);console.warn(TAG,'Unresolved track',b);return;}
    if(active?.anchor===b && !active.busy){close();return;}
    openPicker(b,uri).catch(e=>{console.error(TAG,e);notify('Could not open playlist picker.',true);});
  }
  function init() {
    if(!window.Spicetify?.Platform?.RootlistAPI?.getContents || !Spicetify.Platform?.PlaylistAPI?.add || !Spicetify.Platform?.PlaylistAPI?.getContents || !document.body){setTimeout(init,250);return;}
    const style=el('style');style.textContent=`
    /* Native context menu class lets CSS-only themes style the popup too.
       Low-specificity visual defaults yield to installed theme selectors. */
    :where(.ppf-panel){background-color:var(--ppf-surface,var(--background-elevated-base,var(--spice-card,#282828)));color:var(--ppf-text,var(--spice-text,#fff));border-radius:var(--ppf-radius,8px);box-shadow:0 8px 28px color-mix(in srgb,var(--spice-shadow,#000) 60%,transparent);}
    .ppf-panel.main-contextMenu-menu{position:fixed;z-index:2147483000;box-sizing:border-box;width:min(320px,calc(100vw - 16px));min-width:0;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);display:flex;flex-direction:column;overflow:hidden;margin:0;padding:12px;gap:8px;font-family:inherit;font-size:inherit;}
    .ppf-panel{--ppf-text:var(--spice-text,var(--text-base,#fff));--ppf-subtext:var(--spice-subtext,var(--text-subdued,#b3b3b3));--ppf-hover:var(--spice-highlight-elevated,var(--spice-highlight,var(--background-tinted-highlight,#ffffff1a)));--ppf-accent:var(--spice-button,var(--essential-bright-accent,#1ed760));--ppf-control:var(--spice-tab-active,var(--spice-button-disabled,var(--background-tinted-base,#3e3e3e)));}
    /* Glass styling is scoped to our popup; never change the theme itself. */
    .ppf-panel[data-ppf-glass]{background:var(--ppf-glass-bg,rgba(24,24,28,.52)) !important;backdrop-filter:var(--ppf-glass-filter,blur(24px)) !important;border-radius:var(--ppf-radius,16px) !important;box-shadow:var(--ppf-glass-shadow,0 8px 28px #0005,inset 0 0 0 1px #ffffff20) !important;isolation:isolate;}
    .ppf-panel[data-ppf-glass="liquify"]{border-radius:20px !important;}
    .ppf-panel[data-ppf-glass]::before{content:none !important;}
    .ppf-panel[data-ppf-glass] .ppf-search{background:rgba(127,127,127,.14);border-radius:10px;box-shadow:var(--ppf-glass-shadow,inset 0 0 0 1px #ffffff30);}
    .ppf-panel[data-ppf-glass] .ppf-row{border-radius:10px;}
    .ppf-panel[data-ppf-glass] .ppf-row:hover,.ppf-panel[data-ppf-glass] .ppf-row:focus-within{background:rgba(127,127,127,.16);box-shadow:var(--ppf-glass-shadow,inset 0 0 0 1px #ffffff20);}
    .ppf-heading{font-weight:700;font-size:16px;padding:4px;color:var(--ppf-text);}
    .ppf-panel .ppf-search{width:100%;box-sizing:border-box;background:var(--ppf-control);color:var(--ppf-text);border:1px solid transparent;border-radius:4px;padding:10px;font:inherit;outline:none;}
    .ppf-panel .ppf-search:focus{border-color:var(--ppf-subtext);}.ppf-search::placeholder{color:var(--ppf-subtext);}
    .ppf-list{min-height:0;max-height:min(310px,48vh);overflow:auto;}.ppf-row{display:flex;align-items:center;gap:10px;padding:7px;border-radius:4px;cursor:pointer;color:var(--ppf-text);}.ppf-row:hover,.ppf-row:focus-within{background:var(--ppf-hover);}
    .ppf-art{position:relative;width:36px;height:36px;border-radius:4px;background:var(--ppf-control);display:grid;place-items:center;flex:none;font-size:18px;overflow:hidden;color:var(--ppf-subtext);}.ppf-liked-art{background:linear-gradient(135deg,#450af5,#c4efd9);color:#fff;}
    .ppf-art-tiles{position:absolute;inset:0;display:grid;grid-template-columns:1fr;grid-template-rows:1fr;opacity:0;transition:opacity .12s ease;}.ppf-art-tiles.ppf-mosaic{grid-template-columns:repeat(2,minmax(0,1fr));grid-template-rows:repeat(2,minmax(0,1fr));}.ppf-art-tiles.ppf-art-loaded{opacity:1;}.ppf-art img{width:100%;height:100%;min-width:0;min-height:0;object-fit:cover;display:block;}
    .ppf-text{flex:1;min-width:0;display:flex;flex-direction:column;}.ppf-name,.ppf-folder{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}.ppf-folder,.ppf-status{font-size:12px;color:var(--ppf-subtext);}.ppf-status:empty{display:none;}
    .ppf-panel .ppf-row input[type=checkbox]{appearance:none;display:grid;place-content:center;width:17px;height:17px;margin:0;border:1px solid var(--ppf-subtext);border-radius:3px;background:transparent;flex:none;cursor:pointer;}.ppf-panel .ppf-row input[type=checkbox]:checked{background:var(--ppf-accent);border-color:var(--ppf-accent);}.ppf-panel .ppf-row input[type=checkbox]:checked::after{content:'';width:8px;height:4px;border:solid var(--ppf-accent-ink,var(--text-negative,#000));border-width:0 0 2px 2px;transform:translateY(-1px) rotate(-45deg);}.ppf-panel .ppf-row input[type=checkbox]:focus-visible{outline:2px solid var(--ppf-text);outline-offset:2px;}
    .ppf-footer{display:flex;justify-content:flex-end;gap:8px;padding-top:6px;}.ppf-panel .ppf-footer button{border:0;border-radius:999px;font:inherit;font-weight:700;padding:9px 17px;cursor:pointer;}.ppf-panel .ppf-cancel{background:transparent;color:var(--ppf-text);}.ppf-panel .ppf-done{background:var(--ppf-accent);color:var(--ppf-accent-ink,#000);}.ppf-panel .ppf-done:hover:not(:disabled){background:var(--spice-button-active,var(--ppf-accent));}.ppf-panel .ppf-footer button:disabled{opacity:.5;cursor:default;}`;
    document.head.append(style);
    window.addEventListener('click',capture,true);
    document.addEventListener('pointerover',syncTooltip,true);
    document.addEventListener('focusin',syncTooltip,true);
    document.addEventListener('pointerout',e=>{if(tooltipAnchor && tooltipAnchor.contains(e.target) && !tooltipAnchor.contains(e.relatedTarget))tooltipAnchor=null;},true);
    new MutationObserver(records=>{
      if(!tooltipAnchor?.isConnected || !isPlus(tooltipAnchor))return;
      for(const record of records){
        if(record.type==='characterData')inspectTooltipNode(record.target);
        else for(const node of record.addedNodes)inspectTooltipNode(node);
      }
    }).observe(document.body,{subtree:true,childList:true,characterData:true});
    document.addEventListener('pointerdown',e=>{if(active && !active.panel.contains(e.target) && !active.anchor.contains(e.target))close(false);},true);
    document.addEventListener('keydown',e=>{if(e.key==='Escape' && active){e.preventDefault();e.stopPropagation();close();}},true);
    window.addEventListener('resize',()=>{if(active)position(active);});
    window.__playlistPickerFirst={version:'1.2.0', theme:()=>active?{glass:active.panel.dataset.ppfGlass||'none',background:getComputedStyle(active.panel).backgroundColor,blur:getComputedStyle(active.panel).backdropFilter}:null, inspect:()=>[...document.querySelectorAll('button')].filter(isPlus).map(b=>({label:label(b),checked:b.getAttribute('aria-checked'),uri:targetUri(b),scope:!!b.closest(rowSelector+','+playerSelector)}))};
    console.info(TAG,'Loaded v1.2.0');
  }
  init();
})();
