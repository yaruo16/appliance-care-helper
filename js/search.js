/* 家電說明書小管家：純前端檢索（BM25 + 同義詞 + 錯字容忍）
 * 中文沒有空白分詞，所以用「相鄰兩字」(bigram) 當作詞，再用 BM25 計分。
 * 同義詞表把口語說法對應到說明書條目；長度 3 字以上的說法允許錯 1 個字。
 */
(function (root) {
  'use strict';

  const FILLER = ['我家的', '我家', '我的', '家裡的', '家裡', '請問', '怎麼辦', '怎麼了', '怎麼', '為什麼', '是不是', '好像', '有點', '一直', '一點', '突然', '常常', '老是', '總是', '現在', '最近', '今天', '那台', '這台', '我們', '可以', '應該', '要怎麼', '該怎麼', '嗎', '呢', '啊', '耶', '喔', '吧', '了', '的', '很', '都', '會', '有', '在', '就', '也', '又', '台', '我'];

  // 常見錯字（同音或字形相近）先換回正確寫法
  const TYPO = { '濾綱': '濾網', '慮網': '濾網', '過慮': '過濾', '脫氺': '脫水', '洗依': '洗衣', '冷汽': '冷氣', '遙空': '遙控', '遥控': '遙控', '滲氺': '滲水', '泡末': '泡沫', '乾依': '乾衣', '烘衣機': '烘衣' };

  function norm(s) {
    s = String(s || '');
    // 全形英數轉半形
    s = s.replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
    s = s.toLowerCase().replace(/溼/g, '濕').replace(/\s+/g, '');
    for (const [k, v] of Object.entries(TYPO)) s = s.split(k).join(v);
    return s;
  }

  // 只保留中文、英文、數字，切成連續片段
  function runs(s) {
    return norm(s).split(/[^0-9a-z㐀-鿿.]+/).filter(Boolean);
  }

  function bigrams(s) {
    const out = [];
    for (const r of runs(s)) {
      // 英數字詞（例如 u13、pm2.5）整個當一個詞
      const words = r.match(/[a-z]+[0-9.]*|[0-9.]+/g) || [];
      words.forEach(w => out.push(w));
      const cjk = r.replace(/[0-9a-z.]+/g, ' ').split(' ').filter(Boolean);
      for (const c of cjk) {
        if (c.length === 1) out.push(c);
        for (let i = 0; i + 1 < c.length; i++) out.push(c.slice(i, i + 2));
      }
    }
    return out;
  }

  // 錯字容忍：長度 >= 3 的說法，允許 1 個字不同
  function fuzzyContains(text, term) {
    if (text.includes(term)) return { ok: true, exact: true };
    // 含英文或數字的代碼（例如 U11）一定要完全相同，不做錯字容忍
    if (term.length < 3 || /[0-9a-z]/.test(term) || text.length < term.length) return { ok: false };
    for (let i = 0; i + term.length <= text.length; i++) {
      let diff = 0;
      for (let j = 0; j < term.length && diff <= 1; j++) if (text[i + j] !== term[j]) diff++;
      if (diff <= 1) return { ok: true, exact: false, found: text.slice(i, i + term.length) };
    }
    return { ok: false };
  }

  const FIELD_W = { symptom: 3, category: 2, maintItem: 2, causes: 1.5, steps: 0.7, interval: 0.5, warnings: 0.3, text: 1 };

  class Engine {
    constructor(synonyms) {
      this.syn = synonyms || { groups: [], applianceWords: {} };
      this.docs = [];
      this.ready = false;
    }

    setDocs(docs) { this.docs = docs; this.build(); }

    build() {
      this.df = new Map();
      let total = 0;
      for (const d of this.docs) {
        const tf = new Map();
        for (const [f, w] of Object.entries(FIELD_W)) {
          let v = d.fields[f];
          if (!v) continue;
          if (Array.isArray(v)) v = v.join('，');
          for (const t of bigrams(v)) tf.set(t, (tf.get(t) || 0) + w);
        }
        d.tf = tf;
        d.len = [...tf.values()].reduce((a, b) => a + b, 0);
        total += d.len;
        for (const t of tf.keys()) this.df.set(t, (this.df.get(t) || 0) + 1);
      }
      this.avgdl = total / Math.max(1, this.docs.length);
      this.ready = true;
    }

    applianceList() {
      return [...new Set(this.docs.map(d => d.appliance))];
    }

    // 判斷描述中提到哪台家電
    detectAppliance(q) {
      let t = norm(q);
      const hits = [];
      // 先找使用者自己加的家電名稱（例如「除濕機」），找到後從句子拿掉，避免「除濕」又被當成冷氣
      for (const app of this.applianceList()) {
        if (this.syn.applianceWords && this.syn.applianceWords[app]) continue;
        if (app.length >= 2 && t.includes(norm(app))) { hits.push(app); t = t.split(norm(app)).join(' '); }
      }
      for (const [app, words] of Object.entries(this.syn.applianceWords || {})) {
        if (words.some(w => t.includes(norm(w)))) hits.push(app);
      }
      return hits;
    }

    // 把一段描述切成多個問題
    splitClauses(q) {
      return norm(q)
        .split(/[,，。;；!！?？、\n]|還有|還會|而且|另外|然後|以及|加上|同時|還(?!是)|跟著|接著/)
        .map(s => s.trim()).filter(s => s.length >= 2);
    }

    cleanClause(c) {
      let s = norm(c);
      const words = Object.values(this.syn.applianceWords || {}).flat().concat(this.applianceList());
      // 家電名稱不拿來比對問題（但「脫水」「乾衣」本身是問題的一部分，保留）
      for (const w of ['冷氣機', '冷氣', '空調', '洗衣機', '洗衣', '分離式', '滾筒'].concat(this.applianceList())) s = s.split(norm(w)).join('');
      for (const f of FILLER) s = s.split(f).join('');
      return s;
    }

    // 找出命中的同義詞群組
    matchConcepts(clause, appliances) {
      const t = norm(clause), out = [];
      for (const g of this.syn.groups) {
        if (appliances.length && !appliances.includes(g.appliance)) continue;
        let best = null;
        for (const term of g.terms) {
          const r = fuzzyContains(t, norm(term));
          if (r.ok && (!best || (r.exact && !best.exact) || term.length > best.term.length)) best = { term, exact: r.exact, found: r.found };
        }
        if (best) out.push({ group: g, ...best });
      }
      // 同一句已經有完全相符的說法時，就不採用「錯一個字」的模糊比對，避免誤判
      if (out.some(c => c.exact)) return out.filter(c => c.exact);
      return out;
    }

    bm25(qTerms, d) {
      const k1 = 1.2, b = 0.75, N = this.docs.length;
      let s = 0;
      for (const [t, qw] of qTerms) {
        const f = d.tf.get(t);
        if (!f) continue;
        const df = this.df.get(t) || 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        s += qw * idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.len / this.avgdl));
      }
      return s;
    }

    searchClause(clause, appliances, opts = {}) {
      const cleaned = this.cleanClause(clause);
      if (cleaned.length < 2 && !/[a-z]\d/.test(cleaned)) return { clause, cleaned, results: [], concepts: [] };
      const concepts = this.matchConcepts(clause, appliances);
      const qTerms = new Map();
      const base = [...new Set(bigrams(cleaned))];
      base.forEach(t => qTerms.set(t, 1));
      // 同義詞展開：把群組中的說法也加進查詢（權重較低）
      for (const c of concepts) for (const term of c.group.terms) for (const t of bigrams(term)) if (!qTerms.has(t)) qTerms.set(t, 0.5);
      const boosted = new Map();
      for (const c of concepts) c.group.targets.forEach((id, i) => boosted.set(id, Math.max(boosted.get(id) || 0, (c.exact ? 10 : 6) - i)));

      const res = [];
      for (const d of this.docs) {
        if (appliances.length && !appliances.includes(d.appliance)) continue;
        if (opts.kinds && !opts.kinds.includes(d.kind)) continue;
        let s = this.bm25(qTerms, d);
        const hit = base.filter(t => d.tf.has(t)).length;
        const coverage = base.length ? hit / base.length : 0;
        const boost = boosted.get(d.id) || 0;
        if (d.kind === '保養') s *= 0.6;
        const total = s + boost;
        const ok = boost > 0 || (coverage >= 0.5 && s >= 3) || (coverage >= 0.34 && s >= 6);
        if (ok) res.push({ doc: d, score: total, bm25: s, coverage, boost });
      }
      res.sort((a, b) => b.score - a.score);
      return { clause, cleaned, concepts, results: res };
    }

    // 主函式：一段口語描述 → 每個問題最相符的 1–3 個方案
    diagnose(query, choice) {
      let appliances;
      if (choice && choice !== 'auto') appliances = [choice];
      else appliances = this.detectAppliance(query);
      const clauses = this.splitClauses(query);
      if (!clauses.length) return { appliances, groups: [], notFound: true };
      const groups = [];
      const seen = new Set();
      for (const c of clauses) {
        // 子句自己提到別台家電時，以子句為準
        let apps = appliances;
        if (!choice || choice === 'auto') { const own = this.detectAppliance(c); if (own.length) apps = own; }
        const r = this.searchClause(c, apps);
        const top = r.results.filter(x => !seen.has(x.doc.id)).slice(0, 3);
        if (!top.length) { if (r.cleaned.length >= 2) groups.push({ clause: c, results: [], concepts: r.concepts }); continue; }
        // 分數太低的第二、三名不列
        const best = top[0].score;
        const kept = top.filter((x, i) => i === 0 || x.score >= best * 0.45);
        kept.forEach(x => seen.add(x.doc.id));
        groups.push({ clause: c, results: kept, concepts: r.concepts });
      }
      // 只有一個問題時，若整句一起比對分數更好就用整句
      const withResult = groups.filter(g => g.results.length);
      return { appliances, groups, notFound: withResult.length === 0 };
    }
  }

  function kbToDocs(kb) {
    return kb.items.map(it => ({
      id: it.id, appliance: it.appliance, kind: it.kind, item: it, source: 'builtin',
      fields: { symptom: it.symptom, category: it.category, causes: it.causes, steps: it.steps, maintItem: it.maintItem, interval: it.interval, warnings: it.warnings }
    }));
  }

  root.ACSearch = { Engine, norm, bigrams, fuzzyContains, kbToDocs };
  if (typeof module !== 'undefined') module.exports = root.ACSearch;
})(typeof window !== 'undefined' ? window : globalThis);
