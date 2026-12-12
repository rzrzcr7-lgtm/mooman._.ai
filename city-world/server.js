const http = require("http");
const fs = require("fs");
const path = require("path");
const WebSocket = require("ws");
const PORT = process.env.PORT || 3000;
const ROOT = path.join(__dirname, "public");
const DATA = path.join(__dirname, "world.json");
let buildings = [];
try { buildings = JSON.parse(fs.readFileSync(DATA, "utf8")).buildings || []; } catch {}
const clients = new Map();
const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  const requested = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const file = path.resolve(ROOT, requested);
  if (!file.startsWith(ROOT + path.sep) && file !== path.join(ROOT, "index.html")) { res.writeHead(403); return res.end("Forbidden"); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end("Not found"); }
    const ext = path.extname(file);
    const types = { ".html":"text/html; charset=utf-8", ".js":"text/javascript", ".css":"text/css", ".json":"application/json", ".png":"image/png" };
    res.writeHead(200, { "Content-Type": types[ext] || "application/octet-stream" }); res.end(data);
  });
});
const wss = new WebSocket.Server({ server, maxPayload: 16 * 1024 });
function send(ws, data) { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data)); }
function broadcast(data, except) { for (const ws of wss.clients) if (ws !== except) send(ws, data); }
function persist() { fs.writeFile(DATA, JSON.stringify({ buildings }, null, 2), () => {}); }
wss.on("connection", ws => {
  const id = Math.random().toString(36).slice(2, 11);
  ws.meta = { id, name: "بازیکن", x: 0, z: 0 };
  ws.on("message", raw => {
    let m; try { m = JSON.parse(raw.toString()); } catch { return; }
    if (!m || typeof m.type !== "string") return;
    if (m.type === "join") {
      ws.meta.name = String(m.name || "بازیکن").slice(0, 18);
      const x = Number(m.x), z = Number(m.z);
      ws.meta.x = Number.isFinite(x) ? Math.max(-100, Math.min(100, x)) : 0;
      ws.meta.z = Number.isFinite(z) ? Math.max(-100, Math.min(100, z)) : 0;
      clients.set(id, ws);
      send(ws, { type:"world", selfId:id, buildings, players:[...clients.values()].filter(c=>c!==ws).map(c=>c.meta) });
      broadcast({ type:"player", ...ws.meta }, ws);
    }
    if (m.type === "move" && clients.has(id)) {
      const x=Number(m.x), z=Number(m.z); if (!Number.isFinite(x)||!Number.isFinite(z)) return;
      ws.meta.x=Math.max(-100,Math.min(100,x)); ws.meta.z=Math.max(-100,Math.min(100,z));
      broadcast({ type:"player", ...ws.meta }, ws);
    }
    if (m.type === "build" && clients.has(id)) {
      const b=m.building||{}, kind=["house","shop","park"].includes(b.kind)?b.kind:null;
      const x=Number(b.x),z=Number(b.z);
      if (!kind||!Number.isFinite(x)||!Number.isFinite(z)||Math.abs(x)>100||Math.abs(z)>100) return;
      if (buildings.length>=2000) return send(ws,{type:"error",message:"ظرفیت آزمایشی شهر پر شده است."});
      const building={id:String(b.id||Date.now()).slice(0,50),kind,x,z,owner:id};
      buildings.push(building);persist();broadcast({type:"built",building});
    }
  });
  ws.on("close",()=>{clients.delete(id);broadcast({type:"left",id});});
});
server.listen(PORT,()=>console.log("Shahr-e Man server listening on "+PORT));
