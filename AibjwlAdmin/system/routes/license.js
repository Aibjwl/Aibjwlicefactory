/**
 * 智染云 ERP · 序列号加密模块（私有加密）
 * ---------------------------------------------------------------
 * 序列号结构（明文 payload，定长 20 字节）：
 *   [0..9]   machineHash —— sha256(私有密钥 + 机器码) 前 10 字节（绑定机器）
 *   [10..12] 到期日 yymmdd（000000 = 永久）
 *   [13..15] 签发日 yymmdd
 *   [16..19] 随机盐（保证同一机器每次生成的序列号都不同）
 *
 * 加密流水线（自定义三层）：
 *   ① AES-256-CBC（密钥 = sha256(私有密钥 + '-aes')，IV = sha256(私有密钥 + '-iv') 前 16 字节，确定性 IV）
 *   ② 字节滚动混淆：逐字节与滚动密钥流异或并做位置换盒替换（逆序还原）
 *   ③ 私有字母表 Base32 编码（去易混淆字符的乱序字母表），按 4 位分组连字符
 *
 * 输出格式：XXXX-XXXX-XXXX-…（13 组共 52 字符）
 * 验证在服务端在线完成（客户端不持有密钥，反编译无法离线伪造）。
 */
const crypto = require('crypto');

/* ---- 私有密钥（勿外泄、勿写入任何前端/客户端文件）---- */
const LIC_SECRET = 'ZhiYunLic$2026$BJ-Factory#9f4a7c1e';

/* ---- 私有字母表：32 个去易混淆字符（去 0/1/I/O）并自定义乱序（非标准 Base32）---- */
const ALPHABET = 'T5UJBKRVGMPND8X3F2E4LS7YCHWA9ZQ6'; // 32 字符（已程序化校验唯一）
const REV = {};
for (let i = 0; i < ALPHABET.length; i++) REV[ALPHABET[i]] = i;

/* ---- 派生密钥 ---- */
const AES_KEY = crypto.createHash('sha256').update(LIC_SECRET + '-aes').digest();          // 32B
const AES_IV  = crypto.createHash('sha256').update(LIC_SECRET + '-iv').digest().slice(0, 16); // 16B
const XOR_KEY = crypto.createHash('sha256').update(LIC_SECRET + '-xor').digest();          // 32B 滚动
const SUB_BOX = (() => { // 256 字节置换盒：由密钥洗牌生成
  const box = Buffer.alloc(256);
  for (let i = 0; i < 256; i++) box[i] = i;
  const seed = crypto.createHash('sha512').update(LIC_SECRET + '-box').digest();
  let j = 0;
  for (let i = 255; i > 0; i--) {
    j = (j + box[i] + seed[i % seed.length]) % 256;
    const t = box[i]; box[i] = box[j]; box[j] = t;
  }
  return box;
})();
const INV_BOX = (() => { // 逆盒
  const inv = Buffer.alloc(256);
  for (let i = 0; i < 256; i++) inv[SUB_BOX[i]] = i;
  return inv;
})();

/* ---------------- 日期 <-> 3 字节 yymmdd ---------------- */
function dateToBytes(d) {
  if (!d || !(d instanceof Date) || isNaN(d)) return Buffer.from([0, 0, 0]);
  const y = d.getFullYear() % 100;
  return Buffer.from([y, d.getMonth() + 1, d.getDate()]);
}
function bytesToDate(b) {
  if (!b || b.length < 3 || (b[0] === 0 && b[1] === 0 && b[2] === 0)) return null; // 永久
  const y = 2000 + b[0];
  const d = new Date(y, b[1] - 1, b[2], 23, 59, 59);
  return isNaN(d) ? null : d;
}

/* ---------------- 机器码规范化与指纹 ---------------- */
function normalizeMachineCode(mc) {
  return String(mc || '').toUpperCase().replace(/[^0-9A-F]/g, ''); // 只留十六进制字符
}
function machineHash(mc) {
  return crypto.createHash('sha256').update(LIC_SECRET + '|mc|' + normalizeMachineCode(mc)).digest().slice(0, 10);
}

/* ---------------- 层②：字节滚动混淆（值替换盒 + 滚动 XOR） ---------------- */
function scramble(buf) {
  const out = Buffer.alloc(buf.length);
  for (let i = 0; i < buf.length; i++) {
    out[i] = SUB_BOX[buf[i] ^ XOR_KEY[i % XOR_KEY.length] ^ (i & 0xff)];
  }
  return out;
}
function unscramble(buf) {
  const out = Buffer.alloc(buf.length);
  for (let i = 0; i < buf.length; i++) {
    out[i] = INV_BOX[buf[i]] ^ XOR_KEY[i % XOR_KEY.length] ^ (i & 0xff);
  }
  return out;
}

/* ---------------- 层③：私有 Base32 ---------------- */
function encodeBase32(buf) {
  let bits = 0, value = 0, out = '';
  for (const b of buf) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  // 补齐到 52 字符（32 字节 = 256 bit = 51.2 → 52）
  while (out.length < 52) out += ALPHABET[0];
  return out.slice(0, 52);
}
function decodeBase32(str) {
  const clean = String(str || '').toUpperCase().split('').filter(c => REV[c] !== undefined).join('');
  const bytes = [];
  let bits = 0, value = 0;
  for (const c of clean) {
    value = (value << 5) | REV[c]; bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(bytes);
}

/* ================= 对外：生成 / 验证 ================= */

/**
 * 生成序列号
 * @param machineCode 机器码（客户端显示的 XXXX-XXXX-… 或裸串，均可）
 * @param expiresAt   Date 到期时间；null/undefined = 永久
 * @returns { serial, machineHash, expiresAt }
 */
function makeSerial(machineCode, expiresAt) {
  const mh = machineHash(machineCode);
  const payload = Buffer.concat([
    mh,
    expiresAt ? dateToBytes(expiresAt) : Buffer.from([0, 0, 0]),
    dateToBytes(new Date()),
    crypto.randomBytes(4),
  ]); // 20 字节
  const cipher = crypto.createCipheriv('aes-256-cbc', AES_KEY, AES_IV);
  const enc = Buffer.concat([cipher.update(payload), cipher.final()]); // 32 字节
  const scr = scramble(enc);
  const b32 = encodeBase32(scr);
  const serial = (b32.match(/.{1,4}/g) || []).join('-');
  return { serial, machineHash: mh, expiresAt: expiresAt || null };
}

/**
 * 验证序列号与机器码是否匹配（只做密码学校验，吊销/过期状态由路由层查库）
 * @returns { ok, reason, machineHash, expiresAt }
 */
function parseSerial(serial, machineCode) {
  const buf = decodeBase32(serial);
  if (buf.length !== 32) return { ok: false, reason: 'invalid' };
  let dec;
  try {
    const decipher = crypto.createDecipheriv('aes-256-cbc', AES_KEY, AES_IV);
    dec = Buffer.concat([decipher.update(unscramble(buf)), decipher.final()]);
  } catch (e) { return { ok: false, reason: 'invalid' }; }
  if (dec.length !== 20) return { ok: false, reason: 'invalid' }; // 明文定长 20 字节（填充已被 final() 去除）
  const payload = dec;
  if (machineCode != null && !machineHash(machineCode).equals(payload.slice(0, 10))) {
    return { ok: false, reason: 'machine' };
  }
  return { ok: true, machineHash: payload.slice(0, 10), expiresAt: bytesToDate(payload.slice(10, 13)) };
}

/** 机器码格式化：裸 16 位 hex -> XXXX-XXXX-XXXX-XXXX */
function formatMachineCode(mc) {
  const s = normalizeMachineCode(mc).slice(0, 16);
  return (s.match(/.{1,4}/g) || []).join('-');
}

/* ================= 单元自检（require 时执行） ================= */
(function selfTest() {
  if (process.env.LIC_NO_SELFTEST === '1') return;
  const mc = 'A1B2C3D4E5F60718';
  const forever = makeSerial(mc, null);
  const r1 = parseSerial(forever.serial, mc);
  const r2 = parseSerial(forever.serial, 'FFFFFFFFFFFFFFFF');
  const exp = new Date(Date.now() + 86400000);
  const r3 = parseSerial(makeSerial(mc, exp).serial, mc);
  const r4 = parseSerial('AAAA-BBBB', mc);
  if (!r1.ok || r1.expiresAt) throw new Error('license 自检失败: 永久序列号');
  if (r2.ok) throw new Error('license 自检失败: 机器码未隔离');
  if (!r3.ok || !r3.expiresAt) throw new Error('license 自检失败: 有效期序列号');
  if (r4.ok) throw new Error('license 自检失败: 垃圾串未拒绝');
})();

/* ================= 路由注册（由 server.js 调用） ================= */

/** 序列号规范化：任意输入（小写/无横线/带空格）→ 13 组共 64 个可见字符，非法返回 null */
function normalizeSerial(serial) {
  const clean = String(serial || '').toUpperCase().split('').filter(c => REV[c] !== undefined).join('');
  if (clean.length !== 52) return null;
  return (clean.match(/.{1,4}/g) || []).join('-');
}

/**
 * 客户端授权验证 + 管理端序列号管理路由
 * @param app  express 实例
 * @param ctx  { q, adminAuth }
 */
function registerLicense(app, ctx) {
  const { q, adminAuth } = ctx;

  /* ---------- 客户端验证（免登录：激活前客户端还没有账号） ---------- */
  app.post('/api/license/verify', async (req, res) => {
    const mcRaw = String((req.body && req.body.machineCode) || '');
    const mc = normalizeMachineCode(mcRaw);
    const mcFmt = formatMachineCode(mc);
    const serialRaw = String((req.body && req.body.serial) || '');
    if (mc.length !== 16) return res.status(400).json({ ok: false, reason: 'bad-machine', message: '机器码格式不正确' });
    const ip = req.ip || '';

    // 记录机器码申请（便于管理员在后台看到谁在等序列号）
    try {
      await q(`INSERT INTO LicenseReq (MachineCode, LastSeen, LastIP, ReqCount) VALUES (?, NOW(), ?, 1)
               ON DUPLICATE KEY UPDATE LastSeen = NOW(), LastIP = VALUES(LastIP), ReqCount = ReqCount + 1`,
        [mcFmt, ip]);
    } catch (e) {}

    const fail = (reason, message) => res.json({ ok: false, reason, message, machineCode: mcFmt });

    // ① 客户端持有序列号：按序列号查库验证
    const serial = normalizeSerial(serialRaw);
    if (serial) {
      let rows = [];
      try { rows = await q('SELECT * FROM License WHERE Serial = ?', [serial]); } catch (e) { return fail('error', '服务异常，请稍后重试'); }
      const row = rows[0];
      if (!row) return fail('invalid', '序列号不是本服务端签发的');
      if (row.Status !== '启用') return fail('revoked', '序列号已被吊销，请联系管理员');
      const r = parseSerial(serial, mc);
      if (!r.ok) return fail(r.reason || 'invalid', r.reason === 'machine' ? '序列号与当前电脑不匹配' : '序列号无效');
      if (row.ExpiresAt && new Date(row.ExpiresAt) < new Date()) {
        try { await q('UPDATE License SET LastVerifyAt = NOW(), LastVerifyIP = ?, VerifyCount = VerifyCount + 1 WHERE Id = ?', [ip, row.Id]); } catch (e) {}
        return fail('expired', '授权已到期（' + new Date(row.ExpiresAt).toLocaleDateString('zh-CN') + '），请联系管理员续期');
      }
      try { await q('UPDATE License SET LastVerifyAt = NOW(), LastVerifyIP = ?, VerifyCount = VerifyCount + 1 WHERE Id = ?', [ip, row.Id]); } catch (e) {}
      return res.json({ ok: true, machineCode: mcFmt, serial, expiresAt: row.ExpiresAt || null, note: row.Note || '' });
    }

    // ② 客户端没存序列号：按机器码指纹找「启用」的序列号（换机/重装后服务端仍记得绑定）
    try {
      const mh = machineHash(mc);
      const rows = await q(`SELECT * FROM License WHERE MachineCode = ? AND Status = '启用' ORDER BY Id DESC LIMIT 1`, [mcFmt]);
      const row = rows[0];
      if (row && parseSerial(row.Serial, mc).ok && !(row.ExpiresAt && new Date(row.ExpiresAt) < new Date())) {
        await q('UPDATE License SET LastVerifyAt = NOW(), LastVerifyIP = ?, VerifyCount = VerifyCount + 1 WHERE Id = ?', [ip, row.Id]);
        return res.json({ ok: true, machineCode: mcFmt, serial: row.Serial, expiresAt: row.ExpiresAt || null, note: row.Note || '' });
      }
    } catch (e) {}

    return fail('need-serial', '该电脑尚未授权，请联系管理员获取序列号');
  });

  /* ---------- 管理端：列表 ---------- */
  app.get('/api/admin/licenses', adminAuth, async (req, res) => {
    try {
      const requests = await q(`SELECT r.MachineCode, r.FirstSeen, r.LastSeen, r.LastIP, r.ReqCount,
          (SELECT COUNT(*) FROM License l WHERE l.MachineCode = r.MachineCode AND l.Status = '启用') AS ActiveCount
          FROM LicenseReq r ORDER BY r.LastSeen DESC LIMIT 200`);
      const licenses = await q(`SELECT Id, Serial, MachineCode, Note, ExpiresAt, Status, VerifyCount,
          LastVerifyAt, LastVerifyIP, IssuedAt FROM License ORDER BY Id DESC LIMIT 200`);
      res.json({ ok: true, data: { requests, licenses } });
    } catch (e) { res.status(500).json({ ok: false, message: '查询失败：' + e.message }); }
  });

  /* ---------- 管理端：生成序列号 ---------- */
  app.post('/api/admin/licenses', adminAuth, async (req, res) => {
    const mc = normalizeMachineCode(String((req.body && req.body.machineCode) || ''));
    const days = Number((req.body && req.body.days) || 0);
    const note = String((req.body && req.body.note) || '').trim().slice(0, 100);
    if (mc.length !== 16) return res.status(400).json({ ok: false, message: '机器码格式不正确（应为 16 位十六进制）' });
    if (!(days >= 0) || days > 36500) return res.status(400).json({ ok: false, message: '有效期天数不合法' });
    const expiresAt = days > 0 ? new Date(Date.now() + days * 86400000) : null;
    const mcFmt = formatMachineCode(mc);
    try {
      // 同一机器码重新发号时旧号全部吊销（一机一号，避免歧义）
      const olds = await q(`SELECT Id FROM License WHERE MachineCode = ? AND Status = '启用'`, [mcFmt]);
      if (olds.length) await q(`UPDATE License SET Status = '吊销' WHERE MachineCode = ? AND Status = '启用'`, [mcFmt]);
      const { serial } = makeSerial(mc, expiresAt);
      const r = await q('INSERT INTO License (Serial, MachineCode, MachineHash, Note, ExpiresAt) VALUES (?,?,?,?,?)',
        [serial, mcFmt, machineHash(mc), note || null, expiresAt]);
      res.json({ ok: true, data: { id: r.insertId, serial, machineCode: mcFmt, expiresAt } });
    } catch (e) { res.status(500).json({ ok: false, message: '生成失败：' + e.message }); }
  });

  /* ---------- 管理端：吊销 / 恢复 / 删除 ---------- */
  app.put('/api/admin/licenses/:id/status', adminAuth, async (req, res) => {
    const status = (req.body && req.body.status) === '启用' ? '启用' : '吊销';
    try {
      const rows = await q('SELECT MachineCode FROM License WHERE Id = ?', [req.params.id]);
      if (!rows.length) return res.status(404).json({ ok: false, message: '序列号不存在' });
      if (status === '启用') {
        const active = await q(`SELECT Id FROM License
          WHERE MachineCode = ? AND Status = '启用' AND Id <> ? LIMIT 1`,
          [rows[0].MachineCode, req.params.id]);
        if (active.length) {
          return res.status(409).json({ ok: false, message: '该机器已有生效序列号，请直接使用当前号，或先吊销当前号' });
        }
      }
      const r = await q('UPDATE License SET Status = ? WHERE Id = ?', [status, req.params.id]);
      if (!r.affectedRows) return res.status(404).json({ ok: false, message: '序列号不存在' });
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ ok: false, message: '操作失败：' + e.message }); }
  });
  app.delete('/api/admin/licenses/:id', adminAuth, async (req, res) => {
    try {
      const r = await q('DELETE FROM License WHERE Id = ?', [req.params.id]);
      if (!r.affectedRows) return res.status(404).json({ ok: false, message: '序列号不存在' });
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ ok: false, message: '删除失败：' + e.message }); }
  });
  app.delete('/api/admin/license-reqs/:machineCode', adminAuth, async (req, res) => {
    try {
      await q('DELETE FROM LicenseReq WHERE MachineCode = ?', [req.params.machineCode]);
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ ok: false, message: '删除失败：' + e.message }); }
  });
}

module.exports = { makeSerial, parseSerial, machineHash, normalizeMachineCode, formatMachineCode, normalizeSerial, registerLicense, LIC_VERSION: 1 };
