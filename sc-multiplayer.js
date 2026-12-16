(() => {
  'use strict';
  if (window.__SC_WS_CLIENT__) return;
  window.__SC_WS_CLIENT__ = true;

  let URL = localStorage.getItem('sherkacraft_server_url') || 'ws://127.0.0.1:3000';
  let socket = null, selfId = null, lastSent = 0;
  const remotes = new Map();
  const onlinePlayers = new Map();
  function updateOnlineCount(){ status("Online • "+onlinePlayers.size+"/20",true); }

  const badge = document.createElement('div');
  badge.textContent = 'SherkaCraft: server ulanmagan';
  Object.assign(badge.style, {
    position:'fixed', top:'8px', right:'8px', zIndex:99999,
    padding:'7px', borderRadius:'8px',
    background:'#18263ddd', color:'#ffd36b',
    font:'bold 12px system-ui', pointerEvents:'none'
  });
  document.body.appendChild(badge);

  function status(s, ok) {
    badge.textContent = '🌐 ' + s;
    badge.style.color = ok ? '#69f0a7' : '#ffd36b';
  }

  function remove(p) {
    if (p.group && Game.scene) Game.scene.remove(p.group);
    p.group = null;
  }

  function avatar(p) {
    if (p.group || !Game.scene) return;
    const g = new THREE.Group();
    const colors = [0x28a8e8,0x35b879,0xb56ce0,0xe49b35];
    let hash = 0;
    for (const c of String(p.name)) hash = (hash * 31 + c.charCodeAt(0)) | 0;
    const shirt = new THREE.MeshLambertMaterial({
      color: colors[Math.abs(hash) % colors.length]
    });
    const skin = new THREE.MeshLambertMaterial({color:0xe4b58d});
    const pants = new THREE.MeshLambertMaterial({color:0x344b83});

    function part(w,h,d,x,y,z,m) {
      const o = new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);
      o.position.set(x,y,z);
      g.add(o);
    }

    part(.5,.5,.5,0,1.55,0,skin);
    part(.52,.75,.28,0,1.02,0,shirt);
    part(.22,.72,.22,-.37,1.03,0,skin);
    part(.22,.72,.22,.37,1.03,0,skin);
    part(.24,.75,.24,-.14,.375,0,pants);
    part(.24,.75,.24,.14,.375,0,pants);

    try {
      const c = document.createElement('canvas');
      c.width=256; c.height=64;
      const x=c.getContext('2d');
      x.fillStyle='#142033cc'; x.fillRect(0,0,256,64);
      x.fillStyle='white'; x.font='bold 28px sans-serif';
      x.textAlign='center'; x.fillText(String(p.name).slice(0,16),128,42);
      const t=new THREE.CanvasTexture(c);
      const s=new THREE.Sprite(new THREE.SpriteMaterial({map:t,transparent:true}));
      s.position.y=2.2; s.scale.set(1.5,.38,1); g.add(s);
    } catch(e) {}

    g.position.set(p.x||0,p.y||0,p.z||0);
    Game.scene.add(g);
    p.group=g;
  }

  function add(p) {
    if (!p.id || p.id===selfId) return;
    const old=remotes.get(p.id);
    if (old) {
      old.name=p.name || old.name;
      old.tx=p.x; old.ty=p.y; old.tz=p.z;
      return;
    }
    remotes.set(p.id,{
      ...p, tx:p.x||8, ty:p.y||70, tz:p.z||8, group:null
    });
  }

  function clear() {
    for (const p of remotes.values()) remove(p);
    remotes.clear();
  }

  // SHERKACRAFT_REMOTE_BLOCKS
  const pendingBlocks = [];
  let applyingRemoteBlock = false;
  function applyRemoteBlock(m) {
    if (!Number.isInteger(m.x) || !Number.isInteger(m.y) ||
        !Number.isInteger(m.z) || !Number.isInteger(m.blockId)) return;
    if (m.y < 0 || m.y >= CHUNK_H) return;
    const c = world.chunkAt(m.x, m.z);
    if (!c || c.state === CH_EMPTY) {
      if (pendingBlocks.length < 2000) pendingBlocks.push(m);
      return;
    }
    applyingRemoteBlock = true;
    try { world.setBlock(m.x, m.y, m.z, m.blockId, Number.isInteger(m.meta) ? m.meta : 0); }
    finally { applyingRemoteBlock = false; }
  }
  function flushPendingBlocks() {
    for (let i = pendingBlocks.length - 1; i >= 0; i--) {
      const m = pendingBlocks[i], c = world.chunkAt(m.x, m.z);
      if (c && c.state !== CH_EMPTY) {
        pendingBlocks.splice(i, 1);
        applyRemoteBlock(m);
      }
    }
  }

  // SHERKACRAFT_WORLD_SNAPSHOT
  const pendingSnapshot = [];
  function applyWorldSnapshot(data) {
    if (!data || !data.blocks) return;
    for (const key of Object.keys(data.blocks)) {
      const parts = key.split(",").map(Number);
      if (parts.length !== 3 || !parts.every(Number.isInteger)) continue;
      const [x,y,z] = parts;
      const blockId = data.blocks[key];
      if (!Number.isInteger(blockId) || blockId < 0 || blockId > 8191) continue;
      const meta = data.metas && Number.isInteger(data.metas[key]) ? data.metas[key] : 0;
      const c = world.chunkAt(x,z);
      if (!c || c.state === CH_EMPTY) {
        if (pendingSnapshot.length < 10000) pendingSnapshot.push({x,y,z,blockId,meta});
      } else {
        applyRemoteBlock({x,y,z,blockId,meta});
      }
    }
  }
  function flushSnapshot() {
    for (let i=pendingSnapshot.length-1; i>=0; i--) {
      const m=pendingSnapshot[i], c=world.chunkAt(m.x,m.z);
      if (c && c.state !== CH_EMPTY) {
        pendingSnapshot.splice(i,1);
        applyRemoteBlock(m);
      }
    }
  }
  function connect() {
    if (socket && socket.readyState < WebSocket.CLOSING) return;
    status('serverga ulanmoqda...',false);
    let ws;
    try { ws=new WebSocket(URL); }
    catch(e) { status('WebSocket xatosi',false); return; }
    socket=ws;

    ws.onopen=()=>{
      let name='Guest';
      try {
        if (Auth && Auth.user) name=Auth.displayName() || 'Guest';
      } catch(e) {}
      ws.send(JSON.stringify({type:'join',name}));
    };

    ws.onmessage=(event)=>{
      let m;
      try { m=JSON.parse(event.data); } catch(e) { return; }

      if (m.type==='welcome') {
        selfId=m.id;
        onlinePlayers.clear();
        onlinePlayers.set(m.id,m.name);
        (m.players||[]).forEach(p=>onlinePlayers.set(p.id,p.name));
        applyWorldSnapshot(m.world);
        updateOnlineCount();
        if (typeof HUD!=='undefined') HUD.message('Multiplayer: '+m.name);
        (m.players||[]).forEach(add);
      }
      if (m.type==='joined') {
        onlinePlayers.set(m.id,m.name);
        updateOnlineCount();
        if (m.id===selfId) return;
        add({id:m.id,name:m.name,x:8,y:70,z:8});
        if (typeof HUD!=='undefined') HUD.message(m.name+' dunyoga kirdi');
      }
      if (m.type==='position' && m.id!==selfId) add(m);
      if (m.type==='chat') addChatMessage(m.name || 'Guest', m.text || '');
      if (m.type==='block') applyRemoteBlock(m);
      if (m.type==='left') {
        onlinePlayers.delete(m.id);
        updateOnlineCount();
        const p=remotes.get(m.id);
        if (p) remove(p);
        remotes.delete(m.id);
      }
    };

    ws.onerror=()=>status('ulanish xatosi',false);
    ws.onclose=()=>{
      if (socket===ws) socket=null;
      selfId=null; onlinePlayers.clear(); clear();
      status('serverdan uzildi',false);
    };
  }

  function disconnect() {
    const ws=socket;
    socket=null; selfId=null;
    if (ws && ws.readyState<WebSocket.CLOSING) ws.close();
    clear();
  }

  const serverButton=document.createElement('button');serverButton.textContent='🌐 Server';Object.assign(serverButton.style,{position:'fixed',right:'14px',top:'60px',zIndex:100001,padding:'10px',borderRadius:'9px',background:'#1675bd',color:'white',border:'2px solid white'});document.body.appendChild(serverButton);serverButton.addEventListener('click',()=>{const entered=prompt('SherkaCraft server manzilini kiriting:',URL);if(entered===null)return;const next=entered.trim();if(!(next.startsWith('ws://')||next.startsWith('wss://'))||next.includes(' ')){alert('Noto‘g‘ri server manzili');return;}localStorage.setItem('sherkacraft_server_url',next);URL=next;disconnect();status('Server manzili saqlandi',false);if(Game.running)connect();});
// SHERKACRAFT_CHAT_UI
  const chatToggle=document.createElement("button");
  chatToggle.textContent="💬";
  Object.assign(chatToggle.style,{position:"fixed",right:"14px",top:"90px",width:"48px",height:"48px",borderRadius:"50%",zIndex:100001,fontSize:"23px",background:"#1675bd",color:"white",border:"2px solid white"});
  document.body.appendChild(chatToggle);
  const chatBox=document.createElement("div");
  Object.assign(chatBox.style,{position:"fixed",right:"12px",top:"145px",width:"min(290px,76vw)",zIndex:100000,background:"#101b2eee",border:"1px solid #55718f",borderRadius:"10px",padding:"8px",color:"white",font:"13px system-ui",display:"none"});
  chatToggle.addEventListener("click",()=>{chatBox.style.display=chatBox.style.display==="none"?"block":"none";});
  const chatMessages=document.createElement("div");
  Object.assign(chatMessages.style,{height:"115px",overflowY:"auto",marginBottom:"7px",overflowWrap:"anywhere"});
  const chatRow=document.createElement("div");
  Object.assign(chatRow.style,{display:"flex",gap:"5px"});
  const chatInput=document.createElement("input");
  chatInput.placeholder="Xabar yozing...";
  chatInput.maxLength=180;
  Object.assign(chatInput.style,{minWidth:"0",flex:"1",padding:"8px",borderRadius:"6px",border:"0"});
  const chatSend=document.createElement("button");
  chatSend.textContent="Yuborish";
  function addChatMessage(name,message){const line=document.createElement("div");line.textContent=name+": "+message;chatMessages.appendChild(line);while(chatMessages.children.length>40)chatMessages.removeChild(chatMessages.firstChild);chatMessages.scrollTop=chatMessages.scrollHeight;}
  function sendChat(){const message=chatInput.value.trim();if(!message)return;if(!socket||socket.readyState!==WebSocket.OPEN){addChatMessage("SherkaCraft","Serverga ulanmagan!");return;}socket.send(JSON.stringify({type:"chat",text:message}));chatInput.value="";}
  chatSend.addEventListener("click",sendChat);
  chatInput.addEventListener("keydown",e=>{if(e.key==="Enter")sendChat();});
  chatRow.append(chatInput,chatSend);chatBox.append(chatMessages,chatRow);document.body.appendChild(chatBox);
  window.SherkaChat={send:sendChat,add:addChatMessage};

  // SHERKACRAFT_BLOCK_SYNC
  const blockChanges = new Map();
  let blockActionDepth = 0;
  const originalWorldSetBlock = world.setBlock.bind(world);
  world.setBlock = function(x,y,z,id,meta=0,flags=0) {
    const changed = originalWorldSetBlock(x,y,z,id,meta,flags);
    if (changed && blockActionDepth > 0 && !applyingRemoteBlock) {
      const key = x+","+y+","+z;
      blockChanges.set(key,{type:"block",x,y,z,blockId:world.getBlock(x,y,z),meta:world.getMeta(x,y,z)});
    }
    return changed;
  };
  function sendBlockChanges() {
    if (!blockChanges.size || !socket || socket.readyState !== WebSocket.OPEN) return;
    for (const change of blockChanges.values()) socket.send(JSON.stringify(change));
    blockChanges.clear();
  }
  function wrapBlockAction(name) {
    const original = Interaction[name];
    Interaction[name] = function(...args) {
      blockActionDepth++;
      try { return original.apply(this,args); }
      finally {
        blockActionDepth--;
        if (!blockActionDepth) sendBlockChanges();
      }
    };
  }
  wrapBlockAction("breakBlock");
  wrapBlockAction("placeHeldBlock");

  const oldStart=Game.start;
  Game.start=function(...args) {
    oldStart.apply(this,args);
    connect();
  };

  const oldStop=Game.stop;
  Game.stop=function(...args) {
    oldStop.apply(this,args);
    disconnect();
  };

  const oldLoop=Game.loop;
  Game.loop=function(now) {
    oldLoop.call(this,now);
    flushPendingBlocks();

    if (!Game.running || !Game.ready) {
      for (const p of remotes.values()) remove(p);
      return;
    }

    for (const p of remotes.values()) {
      if (!p.group) avatar(p);
      if (p.group) {
        const k=.18;
        p.group.position.x+=(p.tx-p.group.position.x)*k;
        p.group.position.y+=(p.ty-p.group.position.y)*k;
        p.group.position.z+=(p.tz-p.group.position.z)*k;
      }
    }

    if (!Game.paused && socket &&
        socket.readyState===WebSocket.OPEN && now-lastSent>100) {
      lastSent=now;
      socket.send(JSON.stringify({
        type:'position',
        x:Number(player.x),y:Number(player.y),z:Number(player.z)
      }));
    }
  };

  window.addEventListener('pagehide',disconnect);
  status('tayyor',false);
})();
