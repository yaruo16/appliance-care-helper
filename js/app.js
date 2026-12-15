/* 家電說明書小管家：頁面邏輯 */
(function () {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const h = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const state = { kb: null, syn: null, engine: null, manuals: [], lastPlan: null };
  const PAGENO = { home: '— 1 —', diagnose: '— 2 —', plan: '— 3 —', mine: '— 4 —', kb: '— 附 —' };

  /* ───────── 路由 ───────── */
  function route() {
    const id = (location.hash || '#home').slice(1).split('?')[0];
    const page = PAGENO[id] ? id : 'home';
    $$('.page').forEach(p => { p.hidden = p.dataset.page !== page; p.dataset.pageno = PAGENO[p.dataset.page]; });
    $$('.nav a').forEach(a => a.classList.toggle('on', a.dataset.route === page));
    $('#nav').classList.remove('open'); $('#menuBtn').setAttribute('aria-expanded', 'false');
    window.scrollTo(0, 0);
    setTimeout(() => window.scrollTo(0, 0), 0); // 避免瀏覽器的錨點跳轉讓章節標題被固定頁首蓋住
  }
  window.addEventListener('hashchange', route);
  $('#menuBtn').addEventListener('click', () => {
    const open = $('#nav').classList.toggle('open');
    $('#menuBtn').setAttribute('aria-expanded', String(open));
  });

  /* ───────── 載入資料 ───────── */
  async function init() {
    route();
    const DATA_V = '5'; // 資料更新時改這個號碼，避免瀏覽器用快取的舊資料
    const [kb, syn] = await Promise.all([fetch('data/kb.json?v=' + DATA_V).then(r => r.json()), fetch('data/synonyms.json?v=' + DATA_V).then(r => r.json())]);
    state.kb = kb; state.syn = syn;
    state.engine = new ACSearch.Engine(syn);
    try { state.manuals = await MyStore.Store.all(); } catch (e) { console.warn(e); state.manuals = []; }
    rebuildIndex();
    renderBuiltin();
    renderSelectors();
    renderKB();
    renderManuals();
    $('#planStart').value = Plan.ymd(new Date());
  }

  function rebuildIndex() {
    const docs = ACSearch.kbToDocs(state.kb);
    for (const m of state.manuals) {
      (m.chunks || []).forEach((c, i) => docs.push({
        id: `u-${m.id}-${i}`, appliance: m.name, kind: '自訂說明書', source: 'custom', manual: m, chunk: c,
        fields: { text: c.text }
      }));
    }
    state.engine.setDocs(docs);
  }

  function renderBuiltin() {
    $('#builtinList').innerHTML = state.kb.appliances.map(a =>
      `<div><b>${h(a.key)}</b>　${h(a.brand)}<br><small>型號：${h(a.model)}</small><br><small>來源：${h(a.source)}（${a.pages} 頁）・知識庫 ${state.kb.items.filter(i => i.appliance === a.key).length} 筆</small></div>`).join('');
  }

  function allApplianceNames() {
    return [...state.kb.appliances.map(a => a.key), ...state.manuals.map(m => m.name).filter((n, i, arr) => arr.indexOf(n) === i && !state.kb.appliances.some(a => a.key === n))];
  }

  function renderSelectors() {
    const names = allApplianceNames();
    $('#diagApp').innerHTML = `<option value="auto">讓系統自動判斷</option>` + names.map(n => `<option>${h(n)}</option>`).join('');
    $('#kbApp').innerHTML = `<option value="">全部</option>` + state.kb.appliances.map(a => `<option>${h(a.key)}</option>`).join('');
    // 之前取消勾選的保持取消，新加入的家電預設勾選
    const unchecked = new Set($$('#planApps input:not(:checked)').map(i => i.value));
    $('#planApps').innerHTML = names.map(n => `<label><input type="checkbox" value="${h(n)}" ${unchecked.has(n) ? '' : 'checked'}> ${h(n)}${state.kb.appliances.some(a => a.key === n) ? '' : '（我的說明書）'}</label>`).join('');
  }

  /* ───────── 1 故障診斷 ───────── */
  $('#quickForm').addEventListener('submit', e => {
    e.preventDefault();
    const q = $('#quickInput').value.trim();
    if (!q) return;
    $('#diagText').value = q; $('#diagApp').value = 'auto';
    location.hash = '#diagnose';
    runDiagnose();
  });
  $('#diagForm').addEventListener('submit', e => { e.preventDefault(); runDiagnose(); });
  $$('#diagForm .chip').forEach(b => b.addEventListener('click', () => { $('#diagText').value = b.textContent; runDiagnose(); }));

  function pageRef(it) {
    const name = it.appliance === '冷氣機' ? '日立冷氣說明書' : it.appliance === '洗衣機' ? 'Panasonic 洗衣機說明書' : it.appliance;
    const p = it.appliance === '洗衣機' ? `P.${it.page}` : `第 ${it.page} 頁`;
    return `📖 ${name} ${p}（PDF 第 ${it.pdfPage} 頁）`;
  }

  function solCard(r, n) {
    const d = r.doc;
    if (d.source === 'custom') {
      const m = d.manual;
      let text = h(d.chunk.text);
      for (const t of new Set(ACSearch.bigrams(lastQuery).filter(t => t.length >= 2))) text = text.split(h(t)).join(`<mark>${h(t)}</mark>`);
      return `<article class="sol">
        <div class="sol-head"><span class="sol-no">方案 ${n}</span><span class="tag">我的說明書</span><span class="tag">${h(m.name)}</span>${m.brand || m.model ? `<span class="tag">${h([m.brand, m.model].filter(Boolean).join(' '))}</span>` : ''}</div>
        <div class="sol-body">
          <h3>說明書中相符的段落</h3>
          <div class="snippet">${text}</div>
          <span class="page-ref">📖 ${h(m.fileName || m.name)}　PDF 第 ${d.chunk.page} 頁</span>
          <div class="stop"><p class="stop-t">■ 什麼時候要停止自行處理</p><ul><li>這段文字直接取自你上傳的說明書，系統沒有另外整理步驟。請以原文為準；說明書要求聯絡維修、或你不確定怎麼處理時，請停止自行處理並聯絡原廠。</li></ul></div>
        </div></article>`;
    }
    const it = d.item;
    const isNormal = it.kind === '非故障現象';
    return `<article class="sol">
      <div class="sol-head"><span class="sol-no">方案 ${n}</span><span class="tag">${h(it.appliance)}</span><span class="tag">${h(it.category)}</span><span class="tag ${isNormal ? 'tag-ok' : ''}">${h(it.kind)}</span></div>
      <div class="sol-body">
        <h3>${h(it.symptom)}</h3>
        ${isNormal ? '<p><b>說明書把這種情況列為「不是故障」。</b></p>' : ''}
        ${it.causes.length ? `<h4>可能原因</h4><ul>${it.causes.map(c => `<li>${h(c)}</li>`).join('')}</ul>` : ''}
        ${it.steps.length ? `<h4>處理步驟</h4><ol class="steps">${it.steps.map(s => `<li>${h(s)}</li>`).join('')}</ol>` : ''}
        ${it.warnings.length ? `<div class="warn" role="note"><p class="warn-t">⚠ 安全警告</p><ul>${it.warnings.map(w => `<li>${h(w)}</li>`).join('')}</ul></div>` : ''}
        <div class="stop"><p class="stop-t">■ 遇到以下情況，請停止自行處理並聯絡維修</p>
          ${it.callService.length ? `<ul>${it.callService.map(w => `<li>${h(w)}</li>`).join('')}</ul>` : '<ul><li>說明書這一段沒有特別寫聯絡維修的條件；照步驟處理後仍沒有改善，請聯絡原廠服務站或購買的經銷商。</li></ul>'}
        </div>
        <span class="page-ref">${h(pageRef(it))}</span>
      </div></article>`;
  }

  let lastQuery = '';
  function runDiagnose() {
    const q = $('#diagText').value.trim();
    const out = $('#diagResult');
    if (!q) { out.innerHTML = '<p class="note">請先輸入狀況描述。</p>'; return; }
    lastQuery = q;
    const choice = $('#diagApp').value;
    const r = state.engine.diagnose(q, choice);
    const appText = choice !== 'auto' ? `你選擇的是：<b>${h(choice)}</b>` : r.appliances.length ? `系統判斷是：<b>${h(r.appliances.join('、'))}</b>` : '描述中沒有提到哪台家電，所以全部說明書都找了一遍';
    if (r.notFound) {
      out.innerHTML = `<div class="summary">${appText}</div>
        <div class="notfound"><h3>說明書裡找不到相符的內容</h3>
        <p>「${h(q)}」在目前的說明書中沒有找到對應的段落。系統不會用猜的給答案。</p>
        <ul><li>建議直接聯絡原廠客服或購買的經銷商詢問。</li><li>也可以換個說法，例如寫出看到的現象（滴水、不冷、顯示 U11）。</li><li>如果這台家電還沒加入，可以到「我的說明書」上傳它的 PDF。</li></ul></div>`;
      return;
    }
    const found = r.groups.filter(g => g.results.length);
    let html = `<div class="summary">${appText}。${r.groups.length > 1 ? `你的描述裡有 <b>${r.groups.length}</b> 個問題，分開找了對應的方案。` : ''}</div>`;
    let n = 0;
    r.groups.forEach((g, gi) => {
      if (r.groups.length > 1) html += `<h2 class="issue-h">問題 ${gi + 1}：<q>${h(g.clause)}</q></h2>`;
      if (!g.results.length) {
        html += `<div class="notfound"><h3>這一段找不到相符內容</h3><p>「${h(g.clause)}」在說明書中沒有找到對應的段落，建議聯絡原廠詢問。</p></div>`;
        return;
      }
      g.results.forEach(x => { n++; html += solCard(x, n); });
    });
    out.innerHTML = html;
    if (found.length) out.querySelector('.summary').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /* ───────── 2 保養計畫 ───────── */
  const SRC = { manual: '<span class="src src-manual">說明書</span>', site: '<span class="src src-site">網站建議・非說明書內容</span>', user: '<span class="src src-user">自行輸入</span>', mine: '<span class="src src-user">我的說明書（已確認）</span>' };
  function pageText(e) {
    if (e.page) return pageRef(e);
    if (e.pdfPage) return `📖 我的說明書 PDF 第 ${e.pdfPage} 頁`;
    return '';
  }
  $('#planForm').addEventListener('submit', e => {
    e.preventDefault();
    const apps = $$('#planApps input:checked').map(i => i.value);
    const out = $('#planResult');
    if (!apps.length) { out.innerHTML = '<p class="note">請至少選一台家電。</p>'; return; }
    const sv = $('#planStart').value;
    const start = sv ? new Date(sv + 'T00:00:00') : new Date();
    const plan = Plan.build(state.kb, state.manuals, { start, appliances: apps, acHours: $('#acHours').value, wmRuns: $('#wmRuns').value, wmDry: $('#wmDry').value });
    state.lastPlan = plan;
    const months = Plan.byMonth(plan);
    const fmt = d => `${d.getMonth() + 1}/${d.getDate()}`;
    let html = `<h2 class="sub">${Plan.ymd(plan.start)} 起，未來 12 個月的保養計畫</h2>
      <div class="actions row"><button type="button" class="btn btn-red" id="icsBtn">匯出 .ics 加入手機行事曆</button><button type="button" class="btn" id="printBtn">列印</button></div>
      <div class="legend">標示說明：${SRC.manual}照說明書　${SRC.site}說明書沒寫，網站提供的建議　${SRC.user}你自己填的　${SRC.mine}從你上傳的說明書找到、你按過確認的</div>
      <p class="note">共 ${plan.schedules.length} 個定期項目、${plan.events.length} 次保養。</p>`;
    if (plan.perUse.length) html += `<div class="boxlist"><h3>■ 每次使用時要做（不排進月曆）</h3><ul>${plan.perUse.map(p => `<li><b>【${h(p.appliance)}】${h(p.item)}</b>：${h(p.interval)}${p.freqNote ? `（${h(p.freqNote)}）` : ''}　<small>${h(pageText(p))}</small></li>`).join('')}</ul></div>`;
    if (plan.asNeeded.length) html += `<div class="boxlist"><h3>■ 視情況處理（說明書沒有固定週期）</h3><ul>${plan.asNeeded.map(p => `<li><b>【${h(p.appliance)}】${h(p.item)}</b>：${h(p.why || p.interval)}　<small>${h(pageText(p))}</small></li>`).join('')}</ul></div>`;
    for (const [key, items] of months) {
      const [y, m] = key.split('-');
      html += `<section class="month"><h3>${y} 年 ${Number(m)} 月</h3>`;
      for (const it of items.values()) {
        html += `<div class="ev"><div class="ev-date">${it.dates.map(fmt).join('、')}</div>
          <div class="ev-item"><b>【${h(it.appliance)}】${h(it.item)}</b> ${SRC[it.source]}
          <div class="note">${h(it.rule)}</div>
          ${it.siteNote ? `<div class="site-note">${h(it.siteNote)}</div>` : ''}
          <details><summary>做法與頁碼</summary>${it.steps.length ? `<ol class="steps">${it.steps.map(s => `<li>${h(s)}</li>`).join('')}</ol>` : ''}
          ${it.warnings && it.warnings.length ? `<div class="warn"><p class="warn-t">⚠ 注意</p><ul>${it.warnings.map(w => `<li>${h(w)}</li>`).join('')}</ul></div>` : ''}
          <span class="page-ref">${h(pageText(it))}</span></details></div></div>`;
      }
      html += `</section>`;
    }
    out.innerHTML = html;
    $('#icsBtn').addEventListener('click', () => download('家電保養計畫.ics', Plan.toICS(plan), 'text/calendar'));
    $('#printBtn').addEventListener('click', () => { $$('#planResult details').forEach(d => d.open = true); window.print(); });
  });

  function download(name, text, type) {
    const blob = new Blob([text], { type: type + ';charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* ───────── 3 我的說明書 ───────── */
  let pdfjsReady = null, pdfCMapUrl = null;
  function loadPdfJs() {
    if (pdfjsReady) return pdfjsReady;
    // pdf.js 3.11.174：先從 jsDelivr 載入，失敗再試 cdnjs
    const CDNS = [
      'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/',
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/'
    ];
    // 中文 PDF 常用沒有內嵌的字型，需要 CMap 才能把字讀出來
    const CMAPS = [
      'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/cmaps/',
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/cmaps/'
    ];
    const tryLoad = i => new Promise((resolve, reject) => {
      if (i >= CDNS.length) return reject(new Error('pdf.js 載入失敗，請確認網路連線'));
      const s = document.createElement('script');
      s.src = CDNS[i] + 'pdf.min.js';
      s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = CDNS[i] + 'pdf.worker.min.js'; pdfCMapUrl = CMAPS[i]; resolve(window.pdfjsLib); };
      s.onerror = () => { s.remove(); tryLoad(i + 1).then(resolve, reject); };
      document.head.appendChild(s);
    });
    pdfjsReady = tryLoad(0).catch(err => { pdfjsReady = null; throw err; });
    return pdfjsReady;
  }

  async function readPdf(file, onProgress) {
    const lib = await loadPdfJs();
    const buf = await file.arrayBuffer();
    const pdf = await lib.getDocument({ data: buf, cMapUrl: pdfCMapUrl, cMapPacked: true }).promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const tc = await page.getTextContent();
      let text = '';
      for (const it of tc.items) { text += it.str; if (it.hasEOL) text += '\n'; }
      pages.push(text);
      onProgress && onProgress(i, pdf.numPages);
    }
    return pages;
  }

  $('#uploadForm').addEventListener('submit', async e => {
    e.preventDefault();
    const f = $('#pdfFile').files[0], st = $('#uploadStatus');
    const name = $('#mName').value.trim();
    if (!f) { st.textContent = '請選擇 PDF 檔。'; return; }
    if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') { st.textContent = '只支援 PDF 檔。'; return; }
    if (!name) { st.textContent = '請填寫家電名稱。'; return; }
    try {
      st.textContent = '讀取 PDF 中…';
      const pages = await readPdf(f, (i, n) => { st.textContent = `解析中：第 ${i} / ${n} 頁`; });
      const chunks = MyStore.chunkPages(pages);
      if (!chunks.length) { st.textContent = '這份 PDF 讀不到文字（可能是掃描圖片檔），目前無法建立索引。'; return; }
      const m = { id: Date.now().toString(36), name, brand: $('#mBrand').value.trim(), model: $('#mModel').value.trim(), fileName: f.name, pages: pages.length, chunks, maint: [], candidates: MyStore.findMaintCandidates(chunks), createdAt: new Date().toISOString() };
      await MyStore.Store.put(m);
      state.manuals.push(m);
      rebuildIndex(); renderSelectors(); renderManuals();
      st.textContent = `已加入「${name}」：${pages.length} 頁，切成 ${chunks.length} 個段落${m.candidates.length ? `，另外找到 ${m.candidates.length} 個可能的保養週期，請在下方確認` : ''}。`;
      $('#uploadForm').reset();
    } catch (err) {
      console.error(err);
      st.textContent = '解析失敗：' + err.message;
    }
  });

  function renderManuals() {
    const box = $('#myManuals');
    if (!state.manuals.length) { box.innerHTML = '<p class="note">還沒有加入任何說明書。</p>'; return; }
    box.innerHTML = '<h2 class="sub">我加入的說明書</h2>' + state.manuals.map(m => `
      <div class="manual" data-id="${h(m.id)}">
        <h3>${h(m.name)}</h3>
        <p class="note">${h([m.brand, m.model].filter(Boolean).join('　') || '未填品牌型號')}　｜　${h(m.fileName)}　｜　${m.pages} 頁、${m.chunks.length} 個段落</p>
        ${(m.candidates || []).length ? `<h4>從 PDF 找到的保養週期（確認後才會排進計畫）</h4>${m.candidates.map((c, i) => `
          <div class="cand"><span>「${h(c.sentence || '…' + c.context + '…')}」<br><small>PDF 第 ${c.page} 頁・${h(c.phrase)} ≈ 每 ${c.intervalDays} 天</small></span>
          <button type="button" class="btn btn-sm" data-act="addcand" data-i="${i}">加入保養計畫</button></div>`).join('')}` : ''}
        <h4>保養項目</h4>
        ${(m.maint || []).length ? `<table class="mt"><tr><th>項目</th><th>週期</th><th>頁碼</th><th></th></tr>${m.maint.map(x => `<tr><td>${h(x.item)}${x.note ? `<br><small>${h(x.note)}</small>` : ''}</td><td>每 ${x.intervalDays} 天</td><td>${x.page ? 'PDF 第 ' + x.page + ' 頁' : '—'}</td><td><button type="button" class="btn btn-sm" data-act="delmaint" data-mid="${h(x.id)}">刪除</button></td></tr>`).join('')}</table>` : '<p class="note">尚未設定。</p>'}
        <form class="grid3 maint-form">
          <label>保養項目<input type="text" name="item" required placeholder="例如：清洗濾網"></label>
          <label>每隔<span class="row" style="margin:0"><input type="number" name="n" min="1" value="1" required style="width:5em"><select name="unit"><option value="1">天</option><option value="7">週</option><option value="30" selected>個月</option><option value="365">年</option></select></span></label>
          <label>說明書頁碼（選填）<input type="number" name="page" min="1"></label>
          <label style="grid-column:1/-1">做法備註（選填）<input type="text" name="note"></label>
          <div><button type="submit" class="btn">手動新增保養項目</button></div>
        </form>
        <div class="row"><button type="button" class="btn" data-act="del">刪除這份說明書</button></div>
      </div>`).join('');
    $$('.manual', box).forEach(el => {
      const m = state.manuals.find(x => x.id === el.dataset.id);
      el.querySelector('.maint-form').addEventListener('submit', async ev => {
        ev.preventDefault();
        const fd = new FormData(ev.target);
        const days = Math.round(Number(fd.get('n')) * Number(fd.get('unit')));
        m.maint.push({ id: Date.now().toString(36), item: fd.get('item').trim(), intervalDays: days, page: Number(fd.get('page')) || null, note: (fd.get('note') || '').trim() });
        await saveManual(m);
      });
      el.addEventListener('click', async ev => {
        const b = ev.target.closest('button[data-act]'); if (!b) return;
        if (b.dataset.act === 'del') {
          if (!confirm(`確定刪除「${m.name}」？刪除後無法復原（建議先匯出備份）。`)) return;
          await MyStore.Store.remove(m.id);
          state.manuals = state.manuals.filter(x => x.id !== m.id);
          rebuildIndex(); renderSelectors(); renderManuals();
        } else if (b.dataset.act === 'addcand') {
          const c = m.candidates[Number(b.dataset.i)];
          const item = prompt('保養項目名稱（可修改）', (c.sentence || c.context).replace(/\s+/g, '').slice(0, 30));
          if (!item) return;
          m.maint.push({ id: Date.now().toString(36), item, intervalDays: c.intervalDays, page: c.page, note: `說明書原文：${c.sentence || c.context}`, fromPdf: true });
          await saveManual(m);
        } else if (b.dataset.act === 'delmaint') {
          m.maint = m.maint.filter(x => x.id !== b.dataset.mid);
          await saveManual(m);
        }
      });
    });
  }
  async function saveManual(m) { await MyStore.Store.put(m); renderManuals(); renderSelectors(); }

  $('#exportBtn').addEventListener('click', () => {
    if (!state.manuals.length) { $('#ioStatus').textContent = '目前沒有可以匯出的說明書。'; return; }
    download('我的說明書知識庫.json', JSON.stringify({ app: 'appliance-care-helper', version: 1, exportedAt: new Date().toISOString(), manuals: state.manuals }, null, 1), 'application/json');
    $('#ioStatus').textContent = `已匯出 ${state.manuals.length} 份說明書。`;
  });
  $('#importFile').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      const list = (data.manuals || []).filter(m => m && m.id && m.name && Array.isArray(m.chunks));
      if (!list.length) throw new Error('檔案裡沒有可匯入的說明書');
      await MyStore.Store.clearAndPutMany(list);
      state.manuals = await MyStore.Store.all();
      rebuildIndex(); renderSelectors(); renderManuals();
      $('#ioStatus').textContent = `已匯入 ${list.length} 份說明書（同 id 的會被更新）。`;
    } catch (err) { $('#ioStatus').textContent = '匯入失敗：' + err.message; }
    e.target.value = '';
  });

  /* ───────── 附 知識庫瀏覽 ───────── */
  ['#kbApp', '#kbKind'].forEach(s => $(s).addEventListener('change', renderKB));
  $('#kbFilter').addEventListener('input', renderKB);
  function renderKB() {
    const app = $('#kbApp').value, kind = $('#kbKind').value, kw = ACSearch.norm($('#kbFilter').value);
    const list = state.kb.items.filter(i => (!app || i.appliance === app) && (!kind || i.kind === kind) && (!kw || ACSearch.norm(JSON.stringify(i)).includes(kw)));
    $('#kbCount').textContent = `共 ${list.length} 筆（全部 ${state.kb.items.length} 筆，每筆都標註說明書頁碼）`;
    const row = (k, v) => v && (!Array.isArray(v) || v.length) ? `<dt>${k}</dt><dd>${Array.isArray(v) ? '<ol>' + v.map(x => `<li>${h(x)}</li>`).join('') + '</ol>' : h(v)}</dd>` : '';
    $('#kbList').innerHTML = list.map(i => `<details class="kb-item"><summary><span class="tag">${h(i.appliance)}</span><span class="tag">${h(i.kind)}</span><b>${h(i.symptom)}</b><small>${h(i.appliance === '洗衣機' ? 'P.' + i.page : '第' + i.page + '頁')}</small></summary>
      <div class="kb-body"><dl>${row('家電', i.appliance)}${row('品牌', i.brand)}${row('型號', i.model)}${row('分類', i.category)}${row('故障現象', i.kind === '保養' ? '' : i.symptom)}${row('保養項目', i.maintItem)}${row('保養週期', i.interval)}${row('可能原因', i.causes)}${row('處理步驟', i.steps)}${row('安全警告', i.warnings)}${row('需聯絡維修', i.callService)}${row('說明書頁碼', pageRef(i))}</dl></div></details>`).join('');
  }

  init().catch(err => { console.error(err); document.querySelector('main').insertAdjacentHTML('afterbegin', `<p class="warn">資料載入失敗：${h(err.message)}</p>`); });
})();
