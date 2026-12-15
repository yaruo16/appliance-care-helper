/* 保養計畫：依說明書週期 + 使用頻率排出未來 12 個月 */
(function (root) {
  'use strict';
  const DAY = 86400000;

  function addDays(d, n) { const x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; }
  function ymd(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }

  /* opts: { start: Date, appliances: [名稱...], acHours, wmRuns, wmDry }
   * 每個排程項目都帶 source：'manual'（說明書）、'site'（網站建議，非說明書內容）、'user'（使用者自行輸入） */
  function build(kb, manuals, opts) {
    const start = opts.start;
    const end = addDays(start, 365);
    const schedules = [], perUse = [], asNeeded = [];
    const want = new Set(opts.appliances);

    for (const it of kb.items.filter(i => i.kind === '保養' && want.has(i.appliance))) {
      const ref = { appliance: it.appliance, brand: it.brand, item: it.maintItem, steps: it.steps, warnings: it.warnings, page: it.page, pdfPage: it.pdfPage, interval: it.interval, id: it.id };
      const ur = it.usageRule;
      if (ur && ur.type === 'perUse') {
        const n = it.id === 'wm-m-dryfilter' ? Number(opts.wmDry) || 0 : it.id === 'wm-m-quickrinse' ? Number(opts.wmRuns) || 0 : null;
        perUse.push({ ...ref, freqNote: n === null ? '' : `依你填的頻率，每週約 ${n} 次` });
        continue;
      }

      // 說明書有寫「依使用量」的規則：冷氣凍結洗淨（累積約 100 小時）
      if (ur && ur.type === 'hours') {
        const h = Number(opts.acHours) || 0;
        if (h <= 0) { asNeeded.push({ ...ref, why: '冷氣每天使用 0 小時，暫不排入' }); continue; }
        const days = Math.max(1, Math.round(ur.hours / h));
        schedules.push({ ...ref, everyDays: days, source: 'manual',
          rule: `說明書：運轉累積約 ${ur.hours} 小時會出現洗淨提示。你每天開 ${h} 小時，約每 ${days} 天一次。` });
        continue;
      }
      // 洗衣機槽洗淨：說明書寫「約每月 1 次」，另有「運轉 40 次會閃爍槽洗淨通知」，取先到的
      if (ur && ur.type === 'runs') {
        const w = Number(opts.wmRuns) || 0;
        let days = it.intervalDays, why = `說明書：約每月 1 次（第 ${it.page} 頁）。`;
        if (w > 0) {
          const byRuns = Math.round(ur.runs / w * 7);
          if (byRuns < days) { days = byRuns; why = `說明書：約每月 1 次，或運轉 ${ur.runs} 次時「槽洗淨通知」閃爍（P.13）。你每週洗 ${w} 次，約 ${byRuns} 天就會到 ${ur.runs} 次，所以每 ${byRuns} 天一次。`; }
          else why += `你每週洗 ${w} 次，到 ${ur.runs} 次約要 ${byRuns} 天，所以照每月 1 次。`;
        }
        schedules.push({ ...ref, everyDays: days, source: 'manual', rule: why });
        continue;
      }
      if (!it.intervalDays) { asNeeded.push(ref); continue; }

      // 說明書沒寫依頻率調整的項目：網站可提供建議，但要標示清楚
      let days = it.intervalDays, source = 'manual', rule = `說明書：${it.interval}`, siteNote = '';
      if (it.id === 'ac-m-filter' && Number(opts.acHours) >= 8) {
        days = 7; source = 'site';
        siteNote = `網站建議，非說明書內容：說明書寫「至少每二週清洗一次」。你每天開 ${opts.acHours} 小時以上，網站建議縮短為每週一次。`;
      }
      if (it.id === 'wm-m-drainfilter' && Number(opts.wmRuns) >= 10) {
        days = 4; source = 'site';
        siteNote = `網站建議，非說明書內容：說明書寫「約每週 1 次」。你每週洗 ${opts.wmRuns} 次以上，網站建議改成每週 2 次（約每 4 天）。`;
      }
      if (it.id === 'ac-m-filter' && Number(opts.acHours) === 0) { asNeeded.push({ ...ref, why: '冷氣每天使用 0 小時，暫不排入' }); continue; }
      schedules.push({ ...ref, everyDays: days, source, rule, siteNote });
    }

    // 使用者自己的說明書：手動填的保養項目
    for (const m of manuals.filter(m => want.has(m.name))) {
      for (const x of (m.maint || [])) {
        const ref = { appliance: m.name, brand: [m.brand, m.model].filter(Boolean).join(' '), item: x.item, steps: x.note ? [x.note] : [], warnings: [], page: null, pdfPage: x.page || null, interval: `每 ${x.intervalDays} 天`, id: 'u-' + m.id + '-' + x.id };
        if (!x.intervalDays) { asNeeded.push(ref); continue; }
        schedules.push({ ...ref, everyDays: x.intervalDays, source: x.fromPdf ? 'mine' : 'user', rule: x.fromPdf ? `你的說明書：每 ${x.intervalDays} 天一次（PDF 第 ${x.page} 頁，加入時已確認）` : `自行輸入：每 ${x.intervalDays} 天一次${x.page ? `（說明書 PDF 第 ${x.page} 頁）` : ''}` });
      }
    }

    // 展開成 12 個月內的每一次
    const events = [];
    for (const s of schedules) {
      for (let d = addDays(start, s.everyDays), n = 1; d <= end; d = addDays(start, s.everyDays * ++n)) {
        events.push({ date: d, ...s });
      }
    }
    events.sort((a, b) => a.date - b.date || a.appliance.localeCompare(b.appliance));
    return { start, end, schedules, events, perUse, asNeeded };
  }

  /* 依月份 + 項目整理（每週的項目一個月內合併成一行） */
  function byMonth(plan) {
    const months = new Map();
    for (const e of plan.events) {
      const key = e.date.getFullYear() + '-' + String(e.date.getMonth() + 1).padStart(2, '0');
      if (!months.has(key)) months.set(key, new Map());
      const m = months.get(key);
      if (!m.has(e.id)) m.set(e.id, { ...e, dates: [] });
      m.get(e.id).dates.push(e.date);
    }
    return months;
  }

  /* 匯出 .ics（全天事件） */
  function esc(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
  function fold(line) {
    // RFC 5545：每行 75 個位元組內，這裡用 60 個字元切比較保險（中文 3 bytes）
    const out = []; let cur = ''; let bytes = 0;
    for (const ch of line) {
      const b = new TextEncoder().encode(ch).length;
      if (bytes + b > 73) { out.push(cur); cur = ' ' + ch; bytes = 1 + b; } else { cur += ch; bytes += b; }
    }
    out.push(cur);
    return out.join('\r\n');
  }
  function toICS(plan) {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//appliance-care-helper//ZH-TW', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:家電保養計畫'];
    plan.events.forEach((e, i) => {
      const d = ymd(e.date).replace(/-/g, ''), d2 = ymd(addDays(e.date, 1)).replace(/-/g, '');
      const src = e.source === 'manual' ? '來源：說明書' : e.source === 'site' ? '來源：網站建議（非說明書內容）' : e.source === 'mine' ? '來源：我的說明書（已確認）' : '來源：自行輸入';
      const pg = e.page ? `說明書第 ${e.page} 頁（PDF 第 ${e.pdfPage} 頁）` : e.pdfPage ? `PDF 第 ${e.pdfPage} 頁` : '';
      const desc = [src, e.rule, e.siteNote, '做法：', ...(e.steps || []).map((s, k) => `${k + 1}. ${s}`), pg].filter(Boolean).join('\n');
      lines.push('BEGIN:VEVENT', `UID:${e.id}-${d}-${i}@appliance-care-helper`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${d2}`,
        `SUMMARY:${esc(`【${e.appliance}】${e.item}`)}`, `DESCRIPTION:${esc(desc)}`, 'END:VEVENT');
    });
    lines.push('END:VCALENDAR');
    return lines.map(fold).join('\r\n') + '\r\n';
  }

  root.Plan = { build, byMonth, toICS, ymd, addDays };
  if (typeof module !== 'undefined') module.exports = root.Plan;
})(typeof window !== 'undefined' ? window : globalThis);
