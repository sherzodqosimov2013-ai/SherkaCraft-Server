const http = require("http");
const crypto = require("crypto");
const WebSocket = require("ws");
const fs = require("fs");

const PORT = Number(process.env.PORT || 3000);
const SAVE = "./world.json";
const players = new Map();

let world = { seed: 123456, blocks: {} };

try {
  if (fs.existsSync(SAVE)) {
    world = JSON.parse(fs.readFileSync(SAVE, "utf8"));
  }
} catch (e) {
  console.log("World save error:", e.message);
}

function saveWorld() {
  fs.writeFileSync(SAVE, JSON.stringify(world));
}

const server = http.createServer((req, res) => {
  res.writeHead(200, {"Content-Type": "application/json"});
  res.end(JSON.stringify({
    server: "SherkaCraft",
    online: players.size,
    world: "main"
  }));
});

const wss = new WebSocket.Server({server});

function broadcast(data, except) {
  const packet = JSON.stringify(data);
  for (const p of players.values()) {
    if (p.ws !== except && p.ws.readyState === WebSocket.OPEN) {
      p.ws.send(packet);
    }
  }
}

function uniqueName(name) {
  name = String(name || "Guest").replace(/[^a-zA-Z0-9_]/g, "").slice(0, 16) || "Guest";
  const used = new Set([...players.values()].map(p => p.name));
  if (!used.has(name)) return name;
  let i = 1;
  while (used.has(`${name}(${i})`)) i++;
  return `${name}(${i})`;
}

wss.on("connection", ws => {
  const id = crypto.randomUUID();
  let player = null;

  ws.on("message", raw => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (msg.type === "join" && !player) {
      player = {
        id,
        ws,
        name: uniqueName(msg.name),
        x: 8, y: 70, z: 8
      };

      players.set(id, player);

      ws.send(JSON.stringify({
        type: "welcome",
        id,
        name: player.name,
        world,
        players: [...players.values()].map(p => ({
          id: p.id, name: p.name,
          x: p.x, y: p.y, z: p.z
        }))
      }));

      broadcast({
        type: "joined",
        id,
        name: player.name
      }, ws);

      console.log(player.name, "joined");
      return;
    }

    if (!player) return;

    if (msg.type === "position") {
      const x = Number(msg.x);
      const y = Number(msg.y);
      const z = Number(msg.z);

      if (![x,y,z].every(Number.isFinite)) return;
      if (Math.abs(x)>512 || Math.abs(z)>512 || y < -64 || y > 320) return;

      player.x = x;
      player.y = y;
      player.z = z;

      broadcast({
        type: "position",
        id,
        name: player.name,
        x, y, z
      }, ws);
    }

    if (msg.type === "block") {
      const {x,y,z,blockId} = msg;
      if (![x,y,z,blockId].every(Number.isInteger)) return;
      if (Math.abs(x)>512 || Math.abs(z)>512 || y<0 || y>255) return;
      if (blockId<0 || blockId>8191) return;

      const key = `${x},${y},${z}`;
      if (blockId === 0) delete world.blocks[key];
      else world.blocks[key] = blockId;

      saveWorld();
      broadcast({type:"block",x,y,z,blockId},ws);
    }

    if (msg.type === "chat") {
      const text = String(msg.text || "").slice(0,180);
      if (text.trim()) {
        broadcast({
          type:"chat",
          name:player.name,
          text
        });
      }
    }
  });

  ws.on("close", () => {
    if (!player) return;
    players.delete(id);
    broadcast({
      type:"left",
      id,
      name:player.name
    });
    console.log(player.name, "left");
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log("SherkaCraft server ON:", PORT);
  console.log("Health: http://127.0.0.1:" + PORT);
});
