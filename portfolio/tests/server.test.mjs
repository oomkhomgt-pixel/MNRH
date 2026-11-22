/* เซิร์ฟเวอร์ซิงก์สำหรับเครื่องของภาควิชา (sync-server/portfolio-server.js)
   รันเป็นโปรเซสแยกจริง ๆ ด้วยโฟลเดอร์ข้อมูลชั่วคราว แล้วต่อแอปในเบราว์เซอร์เข้ากับมัน
   ทุกข้อคือด่านที่กันข้อมูลผู้ป่วยหลุดหรือถูกเขียนทับ อย่าลบโดยไม่เข้าใจว่ามันกันอะไรอยู่ */
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { serve, launchOptions, openAs, suite, ROOT } from "./lib.mjs";

const SERVER = path.join(ROOT, "sync-server/portfolio-server.js");
const PII = /DEMO-\d|นพ\.|พญ\./;

function boot(env) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [SERVER], { env: { ...process.env, PORT: "0", ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    const onData = (d) => { out += d; const m = /http:\/\/127\.0\.0\.1:(\d+)/.exec(out); if (m) resolve({ p, base: "http://127.0.0.1:" + m[1] + "/api/portfolio/dataset" }); };
    p.stdout.on("data", onData); p.stderr.on("data", onData);
    p.on("exit", (c) => reject(new Error("server exited " + c + ": " + out)));
    setTimeout(() => reject(new Error("server did not start: " + out)), 8000);
  });
}
const tokenFor = (dir, user) => /\n\n  (\S+)\n/.exec(execFileSync(process.execPath, [SERVER, "create-token", user], { env: { ...process.env, DATA_DIR: dir }, encoding: "utf8" }))[1];
const call = (base, method, token, body) => fetch(base, { method, headers: { ...(token ? { Authorization: "Bearer " + token } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
  body: body ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined }).then(async r => ({ status: r.status, json: await r.json().catch(() => null), cache: r.headers.get("cache-control") }));
const env1 = { enc: "mnrh-e2e-v1", epoch: 1, kid: "k", z: "", iv: "aXY=", ct: "x", slots: [{ id: "admin" }] };

export default async function run() {
  const t = suite("เซิร์ฟเวอร์ซิงก์ของภาควิชา (portfolio-server.js)");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mnrh-srv-"));
  const tok = tokenFor(dir, "admin");
  const tokens = fs.readFileSync(path.join(dir, "tokens.json"), "utf8");
  t.check("create-token: เก็บแค่ค่าแฮช ไม่เก็บโทเคนจริง", tok.length >= 40 && !tokens.includes(tok) && /"admin"/.test(tokens));
  const { p, base } = await boot({ DATA_DIR: dir, KEEP_VERSIONS: "2", MAX_MB: "1", VERSION_MIN_DAYS: "0" });
  try {
    t.eq("ไม่มีโทเคน / โทเคนผิด → 401", [(await call(base, "GET")).status, (await call(base, "GET", "x".repeat(40))).status], [401, 401]);
    const g0 = await call(base, "GET", tok);
    t.eq("ยังไม่มีข้อมูล → rev 0 data null และสั่งห้ามแคช", [g0.status, g0.json.rev, g0.json.data, g0.cache], [200, 0, null, "no-store"]);
    t.eq("ข้อมูลไม่เข้ารหัส → 422 ไม่มีไฟล์ถูกเขียน", [(await call(base, "PUT", tok, { baseRev: 0, data: { residents: [] } })).status, fs.existsSync(path.join(dir, "dataset.json"))], [422, false]);
    const p1 = await call(base, "PUT", tok, { baseRev: 0, device: "", data: env1 });
    const p2 = await call(base, "PUT", tok, { baseRev: 0, device: "", data: { ...env1, ct: "y" } });
    t.eq("ส่งครั้งแรกได้รุ่น 1 · ส่งด้วยรุ่นเก่าได้ 409 พร้อมของปัจจุบัน", [p1.status, p1.json.rev, p2.status, p2.json.rev, p2.json.data?.ct], [200, 1, 409, 1, "x"]);
    /* สองเครื่องส่งพร้อมกันด้วยรุ่นเดียวกัน — ต้องมีคนเดียวที่ผ่าน (อ่าน-เทียบ-เขียนเป็นจังหวะเดียว) */
    const race = await Promise.all([1, 2, 3].map(i => call(base, "PUT", tok, { baseRev: 1, data: { ...env1, ct: "r" + i } })));
    t.eq("ส่งพร้อมกันด้วยรุ่นเดียวกัน: ผ่านหนึ่งเดียว ที่เหลือได้ 409", race.map(r => r.status).sort(), [200, 409, 409]);
    for (let i = 0; i < 3; i++) await call(base, "PUT", tok, { baseRev: 2 + i, data: env1 });
    const vers = fs.readdirSync(path.join(dir, "versions")).map(n => n.replace(/-\d+\.json$/, "")).sort();
    t.check("เก็บสำเนารุ่นก่อนหน้าตาม KEEP_VERSIONS (2) และเป็นรุ่นล่าสุด", JSON.stringify(vers) === '["dataset-r3","dataset-r4"]', JSON.stringify(vers));
    t.eq("ก้อนที่มีแค่ป้าย enc แต่ไม่มีเนื้อ/รายชื่อผู้ถือกุญแจ → 422", (await call(base, "PUT", tok, { baseRev: 5, data: { enc: "mnrh-e2e-v1", ct: "x" } })).status, 422);
    /* ย้อนรุ่นด้วยมือตามคู่มือ: เอารุ่น 4 มาเป็นไฟล์หลัก → รุ่นถัดไปต้องได้เลขใหม่สูงกว่าทุกรุ่น และไฟล์รุ่นเก่าไม่ถูกทับ */
    const v4 = fs.readdirSync(path.join(dir, "versions")).find(n => n.startsWith("dataset-r4-"));
    const before = fs.readdirSync(path.join(dir, "versions")).length;
    fs.copyFileSync(path.join(dir, "versions", v4), path.join(dir, "dataset.json"));
    const rb = await call(base, "PUT", tok, { baseRev: 4, data: env1 });
    t.check("ย้อนรุ่นด้วยมือแล้วส่งต่อ: ได้เลขรุ่นใหม่ที่ไม่ซ้ำของเดิม และไฟล์รุ่นเก่ายังอยู่ครบ",
      rb.status === 200 && rb.json.rev === 6 && fs.existsSync(path.join(dir, "versions", v4)) && fs.readdirSync(path.join(dir, "versions")).length >= before, JSON.stringify(rb.json));
    await call(base, "PUT", tok, { baseRev: 6, data: env1 });
    t.eq("ชุดเข้ารหัสแล้ว: ส่งข้อมูลไม่เข้ารหัสทับ → 422", (await call(base, "PUT", tok, { baseRev: 7, data: { residents: [] } })).status, 422);
    t.eq("ใหญ่เกิน MAX_MB → 413", (await call(base, "PUT", tok, { baseRev: 7, data: { ...env1, ct: "a".repeat(1.2 * 1024 * 1024) } })).status, 413);
    t.eq("JSON เสีย → 400 · เส้นทางอื่น → 404", [(await call(base, "PUT", tok, "{oops")).status, (await call(base.replace("dataset", "other"), "GET", tok)).status], [400, 404]);
    const log = fs.readFileSync(path.join(dir, "access.log"), "utf8").trim().split("\n").map(l => JSON.parse(l));
    t.check("บันทึกการเข้าถึง: มีชื่อบัญชีและผลทุกคำขอ ไม่มีเนื้อข้อมูล", log.some(e => e.user === "admin" && e.action === "put" && e.result === 200) && log.some(e => e.result === 401) && !/"ct"/.test(JSON.stringify(log)));
    let last;
    for (let i = 0; i < 21; i++) last = await call(base, "GET", "y".repeat(40) + i);
    t.eq("เดาโทเคนผิดเกิน 20 ครั้งใน 10 นาที → 429 แต่โทเคนที่ถูกจาก IP เดียวกันยังใช้ได้ (หลัง proxy ทุกคนอาจเป็น IP เดียวกัน)",
      [last.status, (await call(base, "GET", tok)).status], [429, 200]);
  } finally { p.kill(); }

  /* ค่าเริ่มต้นเก็บทุกรุ่นใน 7 วัน: ส่งก้อนขยะรัว ๆ เกินจำนวนที่เก็บ ก็ไล่ลบรุ่นดีที่เพิ่งมีไม่ได้ */
  {
    const d3 = fs.mkdtempSync(path.join(os.tmpdir(), "mnrh-srv-"));
    const t3 = tokenFor(d3, "admin");
    const s3 = await boot({ DATA_DIR: d3, KEEP_VERSIONS: "2" });
    try {
      for (let i = 0; i < 6; i++) await call(s3.base, "PUT", t3, { baseRev: i, data: { ...env1, ct: "c" + i } });
      const n = fs.readdirSync(path.join(d3, "versions")).length;
      t.eq("ส่งรัว 6 ครั้งโดยตั้งเก็บ 2 รุ่น: รุ่นที่อายุไม่ถึง 7 วันยังอยู่ครบ 5 รุ่น", n, 5);
    } finally { s3.p.kill(); fs.rmSync(d3, { recursive: true, force: true }); }
  }

  /* ---------- แอปตัวจริงต่อเข้าเซิร์ฟเวอร์: เปิดการเข้ารหัส → ส่ง → ดึงกลับ (ผ่าน page.route เหมือนมี Caddy อยู่โดเมนเดียวกัน) ---------- */
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "mnrh-srv-"));
  const tok2 = tokenFor(dir2, "admin");
  const s2 = await boot({ DATA_DIR: dir2 });
  const srv = await serve();
  const browser = await chromium.launch(launchOptions());
  try {
    const { page, errors } = await openAs(browser, srv.url, "admin");
    const CLOUD = srv.url + "/api/portfolio/dataset";               /* โดเมนเดียวกับแอป เหมือนตอนอยู่หลัง Caddy */
    await page.route(CLOUD, async (route) => {
      const r = route.request();
      const res = await fetch(s2.base, { method: r.method(), headers: r.headers(), body: r.method() === "PUT" ? r.postData() : undefined });
      await route.fulfill({ status: res.status, headers: { "content-type": "application/json" }, body: await res.text() });
    });
    const out = await page.evaluate(async ({ url, token }) => {
      Object.assign(syncCfg(), { mode: "full", auto: false, cloudUrl: url, rev: 0, token }); store.save();
      await cloudPush(true); const plain = syncCfg().lastStatus;            /* ยังไม่เปิดการเข้ารหัส → เซิร์ฟเวอร์ปฏิเสธ */
      await e2eEnable("รหัสผ่านของแอดมินภาควิชา-1", e2eNewRecoveryKey());
      await cloudPush(true); const pushed = syncCfg().lastStatus;
      const snap = await fetchCloudSnapshot();
      return { plain, pushed, residents: snap.data.residents.length };
    }, { url: CLOUD, token: tok2 });
    const doc = JSON.parse(fs.readFileSync(path.join(dir2, "dataset.json"), "utf8"));
    t.check("แอป → เซิร์ฟเวอร์: ก่อนเปิดการเข้ารหัส ถูกปฏิเสธ (HTTP 422) ไม่มีข้อมูลเปิดลงดิสก์", /422/.test(out.plain), out.plain);
    t.check("แอป → เซิร์ฟเวอร์: หลังเปิดการเข้ารหัส ส่งได้ ไฟล์บนเครื่องเป็นข้อมูลเข้ารหัส ไม่มี HN/ชื่อ และดึงกลับถอดได้ครบ",
      /ส่งขึ้นคลาวด์แล้ว/.test(out.pushed) && doc.data.enc === "mnrh-e2e-v1" && doc.by === "admin" && !PII.test(fs.readFileSync(path.join(dir2, "dataset.json"), "utf8")) && out.residents > 0,
      JSON.stringify(out));
    const errs = errors.filter(e => !/422|Unprocessable/.test(e));
    t.check("ไม่มี error หลุดในคอนโซล", errs.length === 0, errs.join(" | "));
    await page.close();
  } finally {
    s2.p.kill(); await browser.close(); await srv.close();
    fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(dir2, { recursive: true, force: true });
  }
  return t;
}
