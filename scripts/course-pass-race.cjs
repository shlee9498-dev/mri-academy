// 직강 시간권 겹치기 시험 — 연결을 여러 개 열어 같은 순간에 누른 것처럼 한다. CI 에는 안 들어 있고 손으로 돌린다.
//   node scripts/course-pass-race.cjs <연습 폴더>
//   연습 폴더에서 한 번: npm i --ignore-scripts @embedded-postgres/windows-x64@17.12.0-beta.19 pg@8.23.1   (운영과 같은 17판 · 리눅스는 linux-x64)
// 이 컴퓨터 안(127.0.0.1)에 연습 DB 를 새로 만들어 켜고 끝나면 끄고 지운다. 주소나 비밀번호를 받지 않아서 운영 DB 로는 갈 수 없다. 이름은 전부 가짜다.
//   겹침 확인: 한 연결이 잠근 채 끝내지 않고 있을 때 다른 연결을 보내고, 그 연결이 정말 기다리는지 pg_locks 로 본 다음에 끝낸다.
"use strict";
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), net = require("node:net"), assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createRequire } = require("node:module");

const dir = path.resolve(process.argv[2] || ".");
const { Client } = createRequire(path.join(dir, "x.js"))("pg");
const exe = process.platform === "win32" ? ".exe" : "";
const bin = path.join(dir, "node_modules/@embedded-postgres", `${process.platform === "win32" ? "windows" : process.platform}-${process.arch}`, "native/bin");
const run = (name, args) => execFileSync(path.join(bin, name + exe), args, { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// SQL 파일을 문장으로 나눈다(따옴표 · 달러 · 주석을 지나친다)
function statements(src) {
  const out = []; let i = 0, a = 0;
  while (i < src.length) {
    const c = src[i];
    if (src.startsWith("--", i)) { const n = src.indexOf("\n", i); i = n < 0 ? src.length : n; continue; }
    if (src.startsWith("/*", i)) { i = src.indexOf("*/", i) + 2; continue; }
    if (c === "'") { i++; while (i < src.length) { if (src[i] === "'") { if (src[i + 1] === "'") { i += 2; continue; } break; } i++; } i++; continue; }
    if (c === '"') { i = src.indexOf('"', i + 1) + 1; continue; }
    if (c === "$") { const m = /^\$[a-zA-Z_]*\$/.exec(src.slice(i, i + 40)); if (m) { i = src.indexOf(m[0], i + m[0].length) + m[0].length; continue; } }
    if (c === ";") { out.push(src.slice(a, i + 1)); a = i + 1; }
    i++;
  }
  return out;
}
// 정본 파일에는 없고 운영에만 있는 것
const PRE = `create role anon; create role authenticated; create role service_role; create schema storage;
  create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table public.student_snapshots(id bigint generated always as identity primary key, discord_id text not null, snapshot_type text, platform text, created_at timestamptz default now());
  create table public.gdcup_apps(id bigint primary key, season int); create table public.gdcup_team_brand(id bigint primary key);`;
const PROD = `create table if not exists period_locks(period text primary key, locked_by text not null, locked_at timestamptz not null default now(), released_at timestamptz);
  alter table payments add column if not exists settled_period text, add column if not exists pay_channel text not null default 'transfer', add column if not exists fee_amount int not null default 0, add column if not exists net_amount int, add column if not exists handler_id bigint;
  alter table payments drop constraint if exists payments_source_check;`;

(async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "pass-race-"));
  const port = await new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });
  const conns = [];
  const open = async () => { const c = new Client({ host: "127.0.0.1", port, user: "race", database: "postgres" }); c.on("error", () => {}); await c.connect(); conns.push(c); return c; };
  let ok = 0, bad = 0, on = false;
  try {
    run("initdb", ["-D", data, "-U", "race", "-A", "trust", "-E", "UTF8", "--no-locale", "--no-sync"]);
    run("pg_ctl", ["-D", data, "-w", "-l", path.join(data, "log.txt"), "-o", `-p ${port} -h 127.0.0.1 -c fsync=off -c max_connections=40 -c deadlock_timeout=200ms`, "start"]); on = true;
    const db = await open();
    const q = async (s, p) => (await db.query(s, p)).rows, one = async (s, p) => Object.values((await q(s, p))[0])[0];
    console.log((await one("select version()")).split(",")[0]);
    await db.query(PRE);
    const sql = statements(fs.readFileSync(path.join(__dirname, "../supabase_admin_panel.sql"), "utf8").replace(/\r\n/g, "\n")).filter((s) => !/^(begin|commit|rollback)\s*;$/i.test(s.replace(/--.*$/gm, "").trim()));
    let first = []; for (const s of sql) try { await db.query(s); } catch { first.push(s); }
    const still = []; for (const s of first) try { await db.query(s); } catch (e) { still.push(e.message); }
    await db.query(PROD);
    console.log(`정본 ${sql.length}문장 · 못 넣은 것 ${still.length}${still.length ? ` (${still.join(" / ").slice(0, 200)})` : ""}`);
    // 시간권은 1월 9일부터라 연습 DB 의 「지금」을 2027-01-20 낮으로 옮긴다. 함수 본문은 그대로고 찾는 순서만 바꾼다
    await db.query(`create function public.now() returns timestamptz language sql stable as $$ select pg_catalog.now() + (timestamptz '2027-01-20 12:00+09' - timestamptz '${new Date().toISOString()}') $$`);
    for (const f of await q(`select p.oid::regprocedure::text f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.proname <> 'now' and p.proconfig::text like '%search_path%'`)) await db.query(`alter function ${f.f} set search_path = public, pg_catalog`);

    const owner = await one("insert into staff(name, role, discord_id) values ('원장', 'owner', '1') returning id");
    let n = 0;
    const student = () => one("insert into students(name) values ($1) returning id", [`가짜${++n}`]);
    let hour = 0;       // 한 트레이너의 칸은 시작 시각이 겹치면 안 돼서 두 시간씩 뒤로 민다
    const slot = (cap = 6, dur = 60) => one("insert into trainer_slots(trainer_id, slot_start, lesson_type, capacity, status, duration_min) values ($1, timestamptz '2027-01-25 00:00+09' + make_interval(hours => $2), 'course', $3, 'open', $4) returning id", [owner, hour += 2, cap, dur]);
    const request = (sid, o = {}) => one(`insert into payment_requests(status, student_name, student_id, trainer_id, trainer_name, kind, amount, paid_on, requested_by, pay_channel, deposit_ref) values ($1, '가짜', $2, $3, '원장', '강의', $6, '2027-01-10', 't', $4, $5) returning id`, [o.status || "approved", sid, owner, o.ref ? "groble" : "transfer", o.ref || null, o.amount || 99000]);
    // 산 시간을 넣고, 남은 시간이 left 분이 되게 맞춘다
    const pass = async (sid, left = 480) => { const r = await one("select course_pass_apply($1, 8)", [await request(sid)]); assert.ok(r.ok, JSON.stringify(r)); if (left < 480) await q("update courses set confirmed_units = course_units_add_(0, $2) where id = $1", [r.courseId, 480 - left]); return r.courseId; };
    const BOOK = "select book_course_slot($1, $2, null, null) r", CANCEL = "select cancel_booking($1, $2) r";
    const [A, B] = [await open(), await open()];
    const pidB = (await B.query("select pg_backend_pid() p")).rows[0].p;
    const val = (r) => { const v = Object.values(r.rows[0] || {})[0]; return v === undefined ? null : v; };
    // A 를 먼저 하고 끝내지 않은 채 B 를 보낸다. B 가 기다리는 것을 본 뒤 A 를 끝낸다
    async function overlap(a, b, { end = "commit", waits = true } = {}) {
      await A.query("begin"); const ra = val(await A.query(...a));
      let done = false; const pb = B.query(...b).then((r) => { done = true; return val(r); }, (e) => { done = true; return { sqlError: e.code }; });
      let waited = false; for (let i = 0; i < 100 && !done && !waited; i++) { waited = await one("select exists(select 1 from pg_locks where pid = $1 and not granted)", [pidB]); if (!waited) await sleep(10); }
      await A.query(end); const rb = await pb;
      if (waits) assert.ok(waited, "둘이 겹치지 않았다");
      return [ra, rb];
    }
    // 연결 여럿이 한꺼번에
    const pool = []; for (let i = 0; i < 12; i++) pool.push(await open());
    const rush = (jobs) => Promise.all(jobs.map((j, i) => pool[i % pool.length].query(...j).then(val, (e) => ({ sqlError: e.code, message: e.message }))));
    const errs = (rs) => rs.map((r) => r?.sqlError || r?.error || "ok").sort();
    const count = (rs, k) => errs(rs).filter((x) => x === k).length;
    const T = async (name, f) => { try { await f(); ok++; console.log("ok  ", name); } catch (e) { bad++; console.log("FAIL", name, "\n     ", String(e.stack || e).slice(0, 700)); for (const c of [A, B]) await c.query("rollback").catch(() => {}); } };
    const booked = (s) => one("select count(*)::int from slot_bookings where slot_id = $1 and status = 'booked'", [s]);

    await T("마지막 자리를 두 사람이 같이 잡으면 한 사람만 된다", async () => {
      for (const [cap, before] of [[1, 0], [3, 2]]) {
        const s = await slot(cap, cap === 1 ? 90 : 60);
        for (let i = 0; i < before; i++) { const x = await student(); await pass(x); assert.ok((await one(BOOK, [x, s])).bookingId); }
        const [x, y] = [await student(), await student()]; await pass(x); await pass(y);
        const [ra, rb] = await overlap([BOOK, [x, s]], [BOOK, [y, s]]);
        assert.ok(ra.bookingId); assert.equal(rb.error, "slot_full"); assert.equal(await booked(s), cap);
      }
    });
    await T("먼저 잡던 사람이 실패하면 기다리던 사람이 잡는다", async () => {
      const s = await slot(1, 90), [x, y] = [await student(), await student()]; await pass(x); await pass(y);
      const [, rb] = await overlap([BOOK, [x, s]], [BOOK, [y, s]], { end: "rollback" });
      assert.ok(rb.bookingId, JSON.stringify(rb)); assert.equal(await booked(s), 1);
    });
    await T("12명이 2자리에 몰려도 둘만 된다(10번)", async () => {
      for (let k = 0; k < 10; k++) {
        const s = await slot(2), who = []; for (let i = 0; i < 12; i++) { const x = await student(); await pass(x); who.push(x); }
        const r = await rush(who.map((x) => [BOOK, [x, s]]));
        assert.deepEqual([count(r, "ok"), count(r, "slot_full"), await booked(s)], [2, 10, 2], JSON.stringify(errs(r)));
      }
    });
    await T("남은 1시간으로 두 칸을 같이 잡으면 한 칸만 된다", async () => {
      const x = await student(); await pass(x, 60); const [a, b] = [await slot(), await slot()];
      const [ra, rb] = await overlap([BOOK, [x, a]], [BOOK, [x, b]]);
      assert.ok(ra.bookingId); assert.deepEqual([rb.error, rb.solo], ["hours_short", false]);
    });
    await T("남은 3시간으로 개인레슨 둘을 같이 잡으면 하나만 된다", async () => {
      const x = await student(); await pass(x, 180); const [a, b] = [await slot(1, 90), await slot(1, 90)];
      const [ra, rb] = await overlap([BOOK, [x, a]], [BOOK, [x, b]]);
      assert.ok(ra.bookingId); assert.deepEqual([rb.error, rb.solo], ["hours_short", true]);
    });
    await T("8시간을 산 분이 12칸을 한꺼번에 눌러도 8칸만 된다(10번)", async () => {
      for (let k = 0; k < 10; k++) {
        const x = await student(); await pass(x); const ss = []; for (let i = 0; i < 12; i++) ss.push(await slot());
        const r = await rush(ss.map((s) => [BOOK, [x, s]]));
        assert.deepEqual([count(r, "ok"), count(r, "hours_short")], [8, 4], JSON.stringify(errs(r)));
      }
    });
    await T("같은 칸을 두 번 눌러도 예약은 하나", async () => {
      const x = await student(); await pass(x); const s = await slot();
      const [ra, rb] = await overlap([BOOK, [x, s]], [BOOK, [x, s]]);
      assert.ok(ra.bookingId); assert.equal(rb.error, "already_booked"); assert.equal(await booked(s), 1);
    });

    const APPLY = "select course_pass_apply($1, 8) r";
    const got = async (sid) => [await one("select count(*)::int from courses where student_id = $1", [sid]), await one("select count(*)::int from payments where student_id = $1", [sid]), await one("select count(*)::int from course_terms t join courses c on c.id = t.course_id where c.student_id = $1", [sid])];
    await T("승인한 결제 하나를 같이 두 번 넣어도 시간과 결제 기록은 하나", async () => {
      const x = await student(), id = await request(x);
      const [ra, rb] = await overlap([APPLY, [id]], [APPLY, [id]]);
      assert.ok(ra.ok && rb.ok && rb.repeated); assert.equal(rb.courseId, ra.courseId); assert.deepEqual(await got(x), [1, 1, 1]);
      const y = await student(), id2 = await request(y), r = await rush(Array.from({ length: 12 }, () => [APPLY, [id2]]));
      assert.equal(r.filter((v) => v.ok && !v.repeated).length, 1); assert.equal(count(r, "ok"), 12); assert.deepEqual(await got(y), [1, 1, 1]);
    });
    await T("입금은 하나인데 신청 둘을 같이 승인하면 한 신청만 시간이 들어간다", async () => {
      const APPLY24 = "select course_pass_apply($1, 24) r", x = await student(), y = await student();
      await q("insert into bank_alerts(account_key, direction, amount, parse_status, dedupe_key, occurred_at) values ('toss', 'in', 290000, 'ok', repeat('b', 64), timestamptz '2027-01-10 12:00+09')");
      const [ra, rb] = await overlap([APPLY24, [await request(x, { amount: 290000 })]], [APPLY24, [await request(y, { amount: 290000 })]]);
      assert.deepEqual([ra.ok, ra.deposit, rb.error], [true, "linked", "deposit_used"], JSON.stringify([ra, rb]));
      const more = []; for (let i = 0; i < 6; i++) more.push([APPLY24, [await request(await student(), { amount: 290000 })]]);
      assert.equal(count(await rush(more), "deposit_used"), 6); assert.deepEqual([await got(x), await got(y)], [[1, 1, 1], [0, 0, 0]]);
    });
    await T("환불 알림과 시간 넣기가 같은 순간에 와도 환불한 돈으로 산 시간은 못 쓴다", async () => {
      const MARK = "select to_jsonb(course_refund_mark($1, '2027-01-12', false)) r", state = (sid) => one("select course_refund_(t.course_id) from course_terms t join courses c on c.id = t.course_id where c.student_id = $1", [sid]);
      const x = await student(), id = await request(x), [ra, rb] = await overlap([APPLY, [id]], [MARK, [id]]);
      assert.deepEqual([ra.ok, rb, await state(x)], [true, "in", "refunded"], JSON.stringify([ra, rb]));
      const y = await student(), id2 = await request(y), [rc, rd] = await overlap([MARK, [id2]], [APPLY, [id2]]);
      assert.deepEqual([rc, rd.error, await got(y)], ["wait", "refunded", [0, 0, 0]], JSON.stringify([rc, rd]));
    });
    const NEW = "insert into payment_requests(status, student_name, student_id, trainer_id, trainer_name, kind, amount, paid_on, requested_by, pay_channel, deposit_ref) values ('pending', '가짜', $1, $2, '원장', '강의', 99000, '2027-01-10', 'groble', 'groble', $3) returning id";
    await T("그로블 알림이 같은 주문으로 같이 두 번 와도 신청은 하나", async () => {
      const x = await student(); const [ra, rb] = await overlap([NEW, [x, owner, "R1"]], [NEW, [x, owner, "R1"]]);
      assert.ok(ra); assert.equal(rb.sqlError, "23505"); assert.equal(await one("select count(*)::int from payment_requests where deposit_ref = 'R1'"), 1);
    });
    await T("승인 단추를 같이 두 번 눌러도 한 번만 승인된다", async () => {
      const x = await student(), id = await request(x, { status: "pending", ref: "R2" });
      const U = "update payment_requests set status = 'approved' where id = $1 and status = 'pending' returning id";       // server.js 와 bank-match.cjs 의 승인과 같은 조건
      const [ra, rb] = await overlap([U, [id]], [U, [id]]); assert.ok(ra); assert.equal(rb, null);
    });
    await T("통장 알림이 같이 두 번 와도 한 줄", async () => {
      const U = "insert into bank_alerts(account_key, direction, amount, parse_status, dedupe_key) values ('toss', 'in', 99000, 'ok', repeat('a', 64)) on conflict do nothing returning id";
      const [ra, rb] = await overlap([U], [U]); assert.ok(ra); assert.equal(rb, null);
    });
    await T("승인과 시간 넣기를 여섯 사람이 한꺼번에 해도 저마다 하나", async () => {
      const who = []; for (let i = 0; i < 6; i++) { const x = await student(); who.push([x, await request(x)]); }
      const r = await rush([...who, ...who].map(([, id]) => [APPLY, [id]])); assert.equal(count(r, "ok"), 12, JSON.stringify(r)); for (const [x] of who) assert.deepEqual(await got(x), [1, 1, 1]);
    });

    // 지금(2027-01-20 12:00)에서 2시간 뒤 칸 = 지금 취소하면 경고
    const soon = async (sid, cid) => { const s = await one("insert into trainer_slots(trainer_id, slot_start, lesson_type, capacity, status, duration_min) values ($1, public.now() + interval '2 hours' + make_interval(secs => $2), 'course', 6, 'open', 60) returning id", [owner, ++n % 600]); return one("insert into slot_bookings(slot_id, student_id, games_held, status, course_id) values ($1, $2, 0, 'booked', $3) returning id", [s, sid, cid]); };
    const strikes = (sid) => q("select warning_no no, minutes, cleared_by is not null cl from course_strikes where student_id = $1 order by id", [sid]);
    const left = (cid) => one("select course_minutes_(course_units_left($1))", [cid]);
    await T("같은 예약을 같이 두 번 취소해도 경고는 하나", async () => {
      const x = await student(), c = await pass(x), b = await soon(x, c);
      const [ra, rb] = await overlap([CANCEL, [x, b]], [CANCEL, [x, b]]);
      assert.equal(ra.warningNo, 1); assert.ok(rb.error, JSON.stringify(rb)); assert.equal((await strikes(x)).length, 1);
    });
    await T("경고가 2번일 때 두 예약을 같이 취소하면 1시간은 한 번만 빠지고 나머지는 1번째 경고", async () => {
      const x = await student(), c = await pass(x); for (let i = 0; i < 2; i++) await q(CANCEL, [x, await soon(x, c)]);
      const [b1, b2] = [await soon(x, c), await soon(x, c)]; const [ra, rb] = await overlap([CANCEL, [x, b1]], [CANCEL, [x, b2]]);
      assert.deepEqual([ra.warningNo, ra.deductMinutes, rb.warningNo, rb.deductMinutes], [3, 60, 1, null]); assert.equal(await left(c), 420);
    });
    await T("여섯 예약을 한꺼번에 취소하면 2시간만 빠진다(10번)", async () => {
      for (let k = 0; k < 10; k++) {
        const x = await student(), c = await pass(x), bs = []; for (let i = 0; i < 6; i++) bs.push(await soon(x, c));
        const r = await rush(bs.map((b) => [CANCEL, [x, b]])); assert.deepEqual(r.map((v) => v.warningNo).sort(), [1, 1, 2, 2, 3, 3], JSON.stringify(r)); assert.equal(await left(c), 360);
      }
    });
    await T("출석 하나를 같이 두 번 취소해도 시간은 한 번만 돌아오고, 불참으로 취소하면 한 번만 빠진다", async () => {
      for (const [noShow, want] of [[false, 480], [true, 420]]) {
        const x = await student(), c = await pass(x), s = await one("insert into trainer_slots(trainer_id, slot_start, lesson_type, capacity, status, duration_min) values ($1, public.now() - interval '2 days' + make_interval(hours => $2), 'course', 6, 'open', 60) returning id", [owner, noShow ? 3 : 0]);
        await q("insert into slot_bookings(slot_id, student_id, games_held, status, course_id) values ($1, $2, 0, 'booked', $3)", [s, x, c]);
        const rec = await one("select record_course_hours($1, $2, $3, null, null, null, null, 't', true, true, null)", [owner, s, [x]]); assert.ok(!rec.error, JSON.stringify(rec)); assert.equal(await left(c), 420);
        const U = ["select cancel_course_hours($1, $2, '사유', 't', $3) r", [owner, await one("select id from course_attendance where course_id = $1", [c]), noShow]];
        const [ra, rb] = await overlap(U, U); assert.deepEqual([ra.cancelled, ra.deductMinutes, rb.error], [true, noShow ? 60 : 0, "already_cancelled"]); assert.equal(await left(c), want);
      }
    });
    await T("예약, 취소, 출석이 뒤섞여도 서로 막혀 멈추지 않고 시간이 맞는다(15번)", async () => {
      for (let k = 0; k < 15; k++) {
        const who = []; for (let i = 0; i < 3; i++) { const x = await student(); who.push([x, await pass(x)]); }
        const past = await one("insert into trainer_slots(trainer_id, slot_start, lesson_type, capacity, status, duration_min) values ($1, public.now() - interval '3 hours', 'course', 6, 'open', 60) returning id", [owner]);
        for (const [x, c] of who) await q("insert into slot_bookings(slot_id, student_id, games_held, status, course_id) values ($1, $2, 0, 'booked', $3)", [past, x, c]);
        const f1 = await slot(), f2 = await slot(), jobs = [], REC = "select record_course_hours($1, $2, $3, null, null, null, null, 't', true, true, null) r";
        for (const [x, c] of who) jobs.push([BOOK, [x, f1]], [CANCEL, [x, await soon(x, c)]], [BOOK, [x, f2]]);
        jobs.push([REC, [owner, past, who.map(([x]) => x)]], [REC, [owner, past, who.map(([x]) => x).reverse()]]);
        const r = await rush(jobs.sort(() => Math.random() - 0.5));
        assert.deepEqual(r.filter((v) => v.sqlError || v.error), [], "실패한 것"); for (const [, c] of who) assert.equal(await left(c), 420);
      }
    });
    console.log(`통과 ${ok} · 실패 ${bad}`);
  } finally {
    for (const c of conns) await c.end().catch(() => {});
    if (on) run("pg_ctl", ["-D", data, "-w", "-m", "immediate", "stop"]);
    fs.rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
