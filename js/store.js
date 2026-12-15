/* 我的說明書：存在瀏覽器的 IndexedDB，不會上傳 */
(function (root) {
  'use strict';
  const DB = 'appliance-care-helper', STORE = 'manuals', VER = 1;

  function open() {
    return new Promise((resolve, reject) => {
      if (!root.indexedDB) return reject(new Error('這個瀏覽器不支援 IndexedDB'));
      const req = indexedDB.open(DB, VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function tx(mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const st = t.objectStore(STORE);
      let out;
      Promise.resolve(fn(st)).then(v => { out = v; });
      t.oncomplete = () => { db.close(); resolve(out); };
      t.onerror = () => { db.close(); reject(t.error); };
    });
  }

  const Store = {
    all() {
      return tx('readonly', st => new Promise((res, rej) => {
        const r = st.getAll(); r.onsuccess = () => res(r.result || []); r.onerror = () => rej(r.error);
      }));
    },
    put(m) { return tx('readwrite', st => { st.put(m); }); },
    remove(id) { return tx('readwrite', st => { st.delete(id); }); },
    async clearAndPutMany(list) { return tx('readwrite', st => { list.forEach(m => st.put(m)); }); }
  };

  // 把 PDF 每一頁的文字切成約 80–200 字的段落，保留頁碼
  function chunkPages(pages) {
    const chunks = [];
    pages.forEach((text, i) => {
      const page = i + 1;
      const clean = text.replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
      if (!clean) return;
      const parts = clean.split(/(?<=[。！？!?；;])|\n/).map(s => s.trim()).filter(Boolean);
      let buf = '';
      for (const p of parts) {
        if ((buf + p).length > 90 && buf.length >= 30) { chunks.push({ page, text: buf }); buf = ''; }
        buf += (buf && !/[。！？!?；;]$/.test(buf) ? '\n' : '') + p;
      }
      if (buf.trim().length >= 4) chunks.push({ page, text: buf });
    });
    return chunks;
  }

  // 在說明書文字中找「每 X 天／週／個月／年 一次」之類的保養週期，當作候選讓使用者確認
  const NUM = { '一': 1, '二': 2, '兩': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10, '十二': 12, '半': 0.5 };
  function toNum(s) { if (/^\d+(\.\d+)?$/.test(s)) return parseFloat(s); return NUM[s] || null; }
  function findMaintCandidates(chunks) {
    const re = /(?:每隔?|約每|至少每)\s*(\d+|十二|[一二兩三四五六七八九十半])?\s*(?:個)?\s*(天|日|週|周|星期|禮拜|月|年)/g;
    const unit = { '天': 1, '日': 1, '週': 7, '周': 7, '星期': 7, '禮拜': 7, '月': 30, '年': 365 };
    const out = [];
    for (const c of chunks) {
      let m;
      re.lastIndex = 0;
      while ((m = re.exec(c.text))) {
        const n = m[1] ? toNum(m[1]) : 1;
        if (!n) continue;
        const days = Math.round(n * unit[m[2]]);
        if (days < 1 || days > 3650) continue;
        const s = Math.max(0, m.index - 40), e = Math.min(c.text.length, m.index + m[0].length + 40);
        const sentence = (c.text.split(/[。！？\n]/).find(x => x.includes(m[0])) || '').trim();
        out.push({ page: c.page, phrase: m[0], intervalDays: days, sentence, context: c.text.slice(s, e).replace(/\n/g, ' ') });
      }
    }
    // 同頁同週期只留一個
    const seen = new Set();
    return out.filter(x => { const k = x.page + '|' + x.intervalDays + '|' + x.context.slice(0, 20); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 30);
  }

  root.MyStore = { Store, chunkPages, findMaintCandidates };
})(typeof window !== 'undefined' ? window : globalThis);
