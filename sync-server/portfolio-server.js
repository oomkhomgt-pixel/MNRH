#!/usr/bin/env node
/* เซิร์ฟเวอร์ซิงก์ข้อมูลทั้งชุดของแฟ้มสะสมงาน — สำหรับใช้จริงบนเครื่องของภาควิชา (Windows / Linux / macOS)
 *
 * ทำสัญญาเดียวกับที่แอปใช้ (cloudFetch แบบ REST): GET/PUT ที่ /api/portfolio/dataset
 *   GET  → { rev, updatedAt, device, data }
 *   PUT  { device, baseRev, updatedAt, data } → 200 { ok, rev, updatedAt, bytes } | 409 { rev, data } | 401 | 413 | 422 | 429
 *
 * ต่างจาก server.js (ตัวอย่าง) ตรงที่:
 * - โทเคนแยกรายผู้ดูแล เก็บแค่ค่าแฮช SHA-256 (ไฟล์ tokens.json) ถอนรายคนได้
 * - รับเฉพาะข้อมูลที่เข้ารหัสในแอปแล้ว (mnrh-e2e-v1) — เซิร์ฟเวอร์ไม่มีกุญแจและไม่ต้องมี
 *   ถ้าเครื่องนี้ถูกเจาะหรือถูกขโมย ได้ไปแต่ข้อมูลที่อ่านไม่ออก
 * - เขียนไฟล์แบบปลอดภัย (เขียนไฟล์ชั่วคราวแล้วเปลี่ยนชื่อ) · ทีละคำขอ · เก็บรุ่นก่อนหน้า KEEP_VERSIONS รุ่น
 * - บันทึกการเข้าถึง (access.log) · จำกัดการเดาโทเคน · ฟังเฉพาะ 127.0.0.1 (ให้ Caddy อยู่ข้างหน้าทำ HTTPS)
 * - ไม่มี dependency นอกจาก Node.js 18 ขึ้นไป
 *
 * ใช้งาน
 *   node portfolio-server.js                      เริ่มเซิร์ฟเวอร์
 *   node portfolio-server.js create-token admin   ออกโทเคนให้บัญชี admin (แสดงครั้งเดียว)
 *   node portfolio-server.js revoke-token admin   ถอนโทเคนของบัญชี admin
 *   node portfolio-server.js list-tokens          ดูว่าบัญชีไหนมีโทเคน
 *
 * ตั้งค่าผ่านตัวแปรสภาพแวดล้อม (ทุกตัวมีค่าเริ่มต้น)
 *   PORT=8090  HOST=127.0.0.1  DATA_DIR=./data  KEEP_VERSIONS=30  MAX_MB=15  ALLOW_PLAINTEXT=0
 */
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ENC_VER = "mnrh-e2e-v1";
const ROUTE = "/api/portfolio/dataset";
const PORT = +(process.env.PORT || 8090);
const HOST = process.env.HOST || "127.0.0.1";
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, "data"));
const KEEP_VERSIONS = Math.max(0, +(process.env.KEEP_VERSIONS || 30));
/* รุ่นที่อายุน้อยกว่านี้ไม่ถูกลบแม้เกินจำนวน — คนที่ได้โทเคนไปส่งก้อนขยะรัว ๆ จะไล่ล้างรุ่นดีทิ้งไม่ได้ */
const VERSION_MIN_DAYS = Math.max(0, +(process.env.VERSION_MIN_DAYS ?? 7));
const MAX_BYTES = Math.max(1, +(process.env.MAX_MB || 15)) * 1024 * 1024;
const ALLOW_PLAINTEXT = process.env.ALLOW_PLAINTEXT === "1";
const CURRENT = () => path.join(DATA_DIR, "dataset.json");
const TOKENS = () => path.join(DATA_DIR, "tokens.json");
const VERSIONS = () => path.join(DATA_DIR, "versions");
const LOG = () => path.join(DATA_DIR, "access.log");
/* เลขรุ่นสูงสุดที่เคยออก — ย้อนรุ่นด้วยมือแล้วรุ่นถัดไปต้องไม่ได้เลขที่เคยใช้ไปแล้ว */
const HIGH = () => path.join(DATA_DIR, "highest-rev.txt");
const highRev = () => { try { return +fs.readFileSync(HIGH(), "utf8") || 0; } catch { return 0; } };

/* ต้องมีรูปร่างของก้อนเข้ารหัสจริง (มีเนื้อ มี iv มีรายชื่อผู้ถือกุญแจ) ไม่ใช่แค่ป้าย enc */
const isEnc = (d) => !!d && typeof d === "object" && !Array.isArray(d) && d.enc === ENC_VER &&
  typeof d.ct === "string" && d.ct.length > 0 && typeof d.iv === "string" && d.iv.length > 0 && Array.isArray(d.slots) && d.slots.length > 0;
const sha256 = (s) => crypto.createHash("sha256").update(String(s), "utf8").digest("hex");
const ensureDirs = () => { fs.mkdirSync(VERSIONS(), { recursive: true }); };
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { if (e.code === "ENOENT") return fallback; throw e; } };
/* เขียนไฟล์ใหม่ข้างกันแล้วเปลี่ยนชื่อทับ — ไฟฟ้าดับกลางทางไม่ทำให้ไฟล์หลักเสียครึ่ง ๆ */
function writeAtomic(file, text) {
  const tmp = file + "." + process.pid + "." + Date.now() + ".tmp";
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}
const tokens = () => readJson(TOKENS(), {});
function userForToken(token) {
  if (!token || token.length < 20) return "";
  const h = Buffer.from(sha256(token), "hex"), all = tokens();
  return Object.keys(all).find(u => { const x = Buffer.from(String(all[u]), "hex"); return x.length === h.length && crypto.timingSafeEqual(x, h); }) || "";
}
function logAccess(entry) {
  try { fs.appendFileSync(LOG(), JSON.stringify({ at: new Date().toISOString(), ...entry }) + "\n"); } catch (e) { console.error("เขียน access.log ไม่ได้", e.message); }
}

/* จำกัดการเดาโทเคน: ผิดเกิน 20 ครั้งใน 10 นาทีจาก IP เดียว → 429 จนครบ 10 นาที */
const fails = new Map();
const FAIL_WINDOW = 10 * 60 * 1000, FAIL_MAX = 20;
function tooManyFails(ip) {
  const now = Date.now(), f = fails.get(ip);
  if (!f || now - f.first > FAIL_WINDOW) { fails.delete(ip); return false; }
  return f.count >= FAIL_MAX;
}
function noteFail(ip) {
  const now = Date.now(), f = fails.get(ip);
  if (!f || now - f.first > FAIL_WINDOW) fails.set(ip, { first: now, count: 1 }); else f.count++;
}

function send(res, code, body) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  res.end(JSON.stringify(body));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    /* เกินขนาด: อ่านทิ้งจนจบเพื่อให้ตอบ 413 กลับได้ (ตัดการเชื่อมต่อทันที ผู้ส่งจะเห็นแค่ "เชื่อมต่อไม่ได้")
       แต่ถ้ายังส่งมาเกิน 4 เท่า ถือว่าตั้งใจถล่ม ตัดทิ้ง */
    const chunks = []; let size = 0, tooBig = false;
    req.on("data", c => {
      size += c.length;
      if (size > MAX_BYTES * 4) { req.destroy(); return; }
      if (size > MAX_BYTES) { tooBig = true; chunks.length = 0; } else chunks.push(c);
    });
    req.on("end", () => resolve(tooBig ? null : Buffer.concat(chunks).toString("utf8")));
    req.on("close", () => resolve(null));
    req.on("error", reject);
  });
}
/* ชื่อไฟล์รุ่น = เลขรุ่น + เวลา → ไม่มีวันเขียนทับกัน (เดิมย้อนรุ่นตามคู่มือแล้วรุ่นถัดไปเขียนทับไฟล์เก่าเงียบ ๆ) */
const VERSION_RE = /^dataset-r(\d+)(?:-(\d+))?\.json$/;
const versionFiles = () => fs.readdirSync(VERSIONS()).map(n => VERSION_RE.exec(n)).filter(Boolean)
  .map(m => ({ name: m[0], rev: +m[1], ts: +(m[2] || 0) })).sort((a, b) => b.rev - a.rev || b.ts - a.ts);
function pruneVersions() {
  const cutoff = Date.now() - VERSION_MIN_DAYS * 86400000;
  versionFiles().slice(KEEP_VERSIONS).forEach(f => {
    const full = path.join(VERSIONS(), f.name);
    if (fs.statSync(full).mtimeMs < cutoff) fs.unlinkSync(full);
  });
}

/* อ่าน-เทียบรุ่น-เขียน ต้องเป็นจังหวะเดียว: คิวคำขอเขียนทีละรายการ (โปรเซสเดียว) */
let queue = Promise.resolve();
const serial = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

async function handle(req, res) {
  const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  const url = new URL(req.url, "http://localhost");
  if (url.pathname !== ROUTE) return send(res, 404, { error: "not found" });
  if (req.method !== "GET" && req.method !== "PUT") return send(res, 405, { error: "method not allowed" });
  /* ตรวจโทเคนก่อน — โทเคนถูกผ่านเสมอ · นับ/บล็อกเฉพาะโทเคนผิด (หลัง proxy/tunnel ทุกคนอาจเห็นเป็น IP เดียวกัน
     ถ้าเช็คบล็อกก่อน คนนอกส่งโทเคนมั่ว 20 ครั้งก็ปิดการซิงก์ของผู้ดูแลจริงได้) */
  const user = userForToken(String(req.headers.authorization || "").replace(/^Bearer\s+/i, ""));
  if (!user) {
    if (tooManyFails(ip)) { logAccess({ ip, action: req.method, result: 429 }); return send(res, 429, { error: "too many failed attempts — try again later" }); }
    noteFail(ip); logAccess({ ip, action: req.method, result: 401 }); return send(res, 401, { error: "unauthorised" });
  }

  if (req.method === "GET") {
    const doc = readJson(CURRENT(), { rev: 0 });
    logAccess({ ip, user, action: "get", rev: doc.rev || 0, result: 200 });
    return send(res, 200, { rev: doc.rev || 0, updatedAt: doc.updatedAt || "", device: doc.device || "", data: doc.data || null });
  }

  const raw = await readBody(req);
  if (raw === null) { logAccess({ ip, user, action: "put", result: 413 }); return send(res, 413, { error: "payload too large" }); }
  let body;
  try { body = JSON.parse(raw); } catch { return send(res, 400, { error: "bad json" }); }
  if (!body || typeof body.data !== "object" || body.data === null || Array.isArray(body.data)) return send(res, 400, { error: "missing data" });
  if (!ALLOW_PLAINTEXT && !isEnc(body.data)) {
    logAccess({ ip, user, action: "put", result: 422 });
    return send(res, 422, { error: "encryption required — turn on encryption in the app first" });
  }
  return serial(() => {
    const doc = readJson(CURRENT(), { rev: 0 });
    const rev = doc.rev || 0, baseRev = Number(body.baseRev);
    if (rev > 0 && baseRev !== rev) {
      logAccess({ ip, user, action: "put", baseRev, rev, result: 409 });
      return send(res, 409, { error: "conflict", rev, updatedAt: doc.updatedAt || "", device: doc.device || "", data: doc.data || null });
    }
    if (isEnc(doc.data) && !isEnc(body.data)) {
      logAccess({ ip, user, action: "put", result: 422 });
      return send(res, 422, { error: "dataset is encrypted; refusing an unencrypted write" });
    }
    /* รุ่นใหม่ต้องสูงกว่าทุกรุ่นที่เคยมี (ย้อนรุ่นด้วยมือแล้วเลขรุ่นต้องไม่ซ้ำของเดิม) */
    const top = Math.max(rev, highRev(), ...versionFiles().map(f => f.rev));
    const next = { rev: top + 1, updatedAt: new Date().toISOString(), device: String(body.device || "").slice(0, 200), by: user, data: body.data };
    const text = JSON.stringify(next);
    if (rev > 0) writeAtomic(path.join(VERSIONS(), "dataset-r" + rev + "-" + Date.now() + ".json"), JSON.stringify(doc));
    writeAtomic(CURRENT(), text);
    writeAtomic(HIGH(), String(next.rev));
    pruneVersions();
    logAccess({ ip, user, action: "put", rev: next.rev, bytes: text.length, result: 200 });
    return send(res, 200, { ok: true, rev: next.rev, updatedAt: next.updatedAt, bytes: text.length });
  });
}

function cli(args) {
  ensureDirs();
  const [cmd, name] = args;
  const all = tokens();
  if (cmd === "create-token") {
    if (!name) throw new Error("ระบุชื่อบัญชี เช่น: node portfolio-server.js create-token admin");
    const token = crypto.randomBytes(32).toString("base64url");
    all[name] = sha256(token);
    writeAtomic(TOKENS(), JSON.stringify(all, null, 1));
    console.log("โทเคนของ " + name + " (คัดลอกไปใส่ในแอปของคนนี้ — ระบบไม่เก็บตัวจริงไว้ จะไม่แสดงอีก):\n\n  " + token + "\n");
    return true;
  }
  if (cmd === "revoke-token") {
    if (!name || !all[name]) throw new Error("ไม่พบโทเคนของบัญชี " + (name || "(ไม่ได้ระบุ)"));
    delete all[name];
    writeAtomic(TOKENS(), JSON.stringify(all, null, 1));
    console.log("ถอนโทเคนของ " + name + " แล้ว");
    return true;
  }
  if (cmd === "list-tokens") { console.log(Object.keys(all).join("\n") || "(ยังไม่มีโทเคน)"); return true; }
  if (cmd) throw new Error("ไม่รู้จักคำสั่ง " + cmd + " — ใช้ create-token / revoke-token / list-tokens");
  return false;
}

function start({ port = PORT, host = HOST } = {}) {
  ensureDirs();
  const server = http.createServer((req, res) => {
    handle(req, res).catch(err => { console.error(err); if (!res.headersSent) send(res, 500, { error: "server error" }); });
  });
  return new Promise(resolve => server.listen(port, host, () => {
    if (!Object.keys(tokens()).length) console.warn("⚠ ยังไม่มีโทเคน — ทุกคำขอจะได้ 401 · ออกโทเคนด้วย: node portfolio-server.js create-token <ชื่อบัญชี>");
    console.log("portfolio sync server on http://" + host + ":" + server.address().port + ROUTE + " · data " + DATA_DIR +
      (ALLOW_PLAINTEXT ? " · ⚠ ALLOW_PLAINTEXT=1 (ห้ามใช้กับข้อมูลจริง)" : ""));
    resolve(server);
  }));
}

module.exports = { start, cli };
if (require.main === module) {
  try { if (!cli(process.argv.slice(2))) start(); }
  catch (e) { console.error(e.message); process.exit(1); }
}
