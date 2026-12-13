/* ════════════════════════════════════════════════════════════════════
   result-review.js — "Analyse your answers" panel for the result screen.
   Works for Normal + Test mode, Question Bank Latest + Custom Module.

   Filters: All · Correct · Incorrect · Skipped · Marked for Review · Bookmarked
   Each question expands to show options (your answer / correct answer),
   explanation and a Bookmark button.

   ResultReview.render(container, data, opts)
     data = { questions, userAnswers, marked?: bool[], mode?: 'normal'|'test' }
     opts = {
       bookmarkKey(q, i) -> string id used in localStorage 'qbkmarks' (required for bookmarks)
       bookmarkRef(q, i) -> object saved into 'qbkmarks' when bookmarking
       onBookmark(ref, added) -> optional (e.g. sync to Supabase)
       onOpen(i) -> optional: "Open in quiz" button
     }
   ════════════════════════════════════════════════════════════════════ */
(function () {
  const CSS = `
    .rr-wrap{margin-top:1.5rem;text-align:left;color:#2d3748}
    .rr-title{display:flex;align-items:center;justify-content:space-between;gap:.5rem;flex-wrap:wrap;margin:0 0 .75rem}
    .rr-title h3{margin:0;font-size:1.15rem;color:inherit;display:flex;align-items:center;gap:.5rem}
    .rr-tabs{display:flex;gap:.45rem;overflow-x:auto;padding:.15rem .1rem .55rem;scrollbar-width:thin;-webkit-overflow-scrolling:touch}
    .rr-tab{flex:0 0 auto;border:1.5px solid #e2e8f0;background:#fff;color:#4a5568;border-radius:999px;padding:.45rem .8rem;font-size:.82rem;font-weight:600;cursor:pointer;display:flex;align-items:center;gap:.4rem;white-space:nowrap}
    .rr-tab b{font-size:.78rem;background:#edf2f7;border-radius:999px;padding:.05rem .45rem;color:#2d3748}
    .rr-tab.on{border-color:#3182ce;color:#2c5282;background:#ebf8ff}
    .rr-tab.on b{background:#3182ce;color:#fff}
    .rr-list{display:flex;flex-direction:column;gap:.55rem;margin-top:.4rem}
    .rr-item{background:#fff;border:1px solid #e2e8f0;border-left:4px solid #a0aec0;border-radius:12px;overflow:hidden}
    .rr-item.correct{border-left-color:#38a169}
    .rr-item.incorrect{border-left-color:#e53e3e}
    .rr-item.skipped{border-left-color:#a0aec0}
    .rr-head{display:flex;align-items:center;gap:.6rem;padding:.75rem .8rem;cursor:pointer;min-height:48px}
    .rr-num{font-weight:700;font-size:.85rem;min-width:2.4rem}
    .rr-ico{font-size:1.05rem;flex-shrink:0}
    .rr-ico.correct{color:#38a169}.rr-ico.incorrect{color:#e53e3e}.rr-ico.skipped{color:#a0aec0}
    .rr-prev{flex:1;min-width:0;font-size:.88rem;color:#4a5568;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .rr-flag{color:#805ad5;font-size:.85rem;flex-shrink:0}
    .rr-bm{background:none;border:none;cursor:pointer;color:#a0aec0;font-size:1.05rem;padding:.35rem;flex-shrink:0;border-radius:8px}
    .rr-bm.on{color:#d69e2e}
    .rr-chev{color:#a0aec0;transition:transform .2s;flex-shrink:0}
    .rr-item.open .rr-chev{transform:rotate(180deg)}
    .rr-body{display:none;padding:0 .9rem 1rem;border-top:1px solid #edf2f7}
    .rr-item.open .rr-body{display:block}
    .rr-q{margin:.85rem 0;font-size:.95rem;line-height:1.55;word-wrap:break-word;overflow-wrap:anywhere}
    .rr-body img{max-width:100%;height:auto;border-radius:10px;margin:.4rem 0}
    .rr-opt{display:flex;gap:.6rem;align-items:flex-start;padding:.6rem .7rem;border:1.5px solid #e2e8f0;border-radius:10px;margin-bottom:.45rem;font-size:.9rem;line-height:1.45;overflow-wrap:anywhere}
    .rr-opt .l{font-weight:700;min-width:1.3rem}
    .rr-opt .tag{margin-left:auto;font-size:.72rem;font-weight:700;white-space:nowrap;padding-left:.4rem}
    .rr-opt.ok{border-color:#38a169;background:#f0fff4}
    .rr-opt.bad{border-color:#e53e3e;background:#fff5f5}
    .rr-ans{display:flex;flex-wrap:wrap;gap:.5rem 1rem;font-size:.85rem;margin:.6rem 0}
    .rr-exp{background:#f7fafc;border-radius:10px;padding:.8rem .9rem;font-size:.9rem;line-height:1.55;margin-top:.6rem;overflow-wrap:anywhere}
    .rr-exp h4{margin:0 0 .4rem;font-size:.9rem;color:#2c5282}
    .rr-actions{display:flex;flex-wrap:wrap;gap:.5rem;margin-top:.8rem}
    .rr-actions button{flex:1 1 140px;padding:.6rem .8rem;border-radius:10px;border:1.5px solid #e2e8f0;background:#fff;color:#2d3748;font-weight:600;cursor:pointer;font-size:.85rem}
    .rr-actions button.on{border-color:#d69e2e;color:#b7791f}
    .rr-empty{text-align:center;padding:1.5rem;color:#718096;font-size:.9rem;background:#fff;border:1px dashed #e2e8f0;border-radius:12px}
    html:not([data-theme="light"]) .rr-wrap{color:#e2e8f0}
    html:not([data-theme="light"]) .rr-tab{background:#1a1d2e;border-color:#2a3045;color:#cbd5e0}
    html:not([data-theme="light"]) .rr-tab b{background:#252b3b;color:#e2e8f0}
    html:not([data-theme="light"]) .rr-tab.on{background:#1a2844;border-color:#63b3ed;color:#63b3ed}
    html:not([data-theme="light"]) .rr-tab.on b{background:#3182ce;color:#fff}
    html:not([data-theme="light"]) .rr-item,html:not([data-theme="light"]) .rr-empty{background:#1a1d2e;border-color:#2a3045}
    html:not([data-theme="light"]) .rr-body{border-top-color:#2a3045}
    html:not([data-theme="light"]) .rr-prev{color:#a0aec0}
    html:not([data-theme="light"]) .rr-opt{border-color:#2a3045}
    html:not([data-theme="light"]) .rr-opt.ok{background:#12301f;border-color:#38a169}
    html:not([data-theme="light"]) .rr-opt.bad{background:#3a1717;border-color:#e53e3e}
    html:not([data-theme="light"]) .rr-exp{background:#1e2235}
    html:not([data-theme="light"]) .rr-exp h4{color:#63b3ed}
    html:not([data-theme="light"]) .rr-actions button{background:#1e2235;border-color:#2a3045;color:#e2e8f0}
    @media (max-width:480px){
      .rr-head{padding:.65rem .6rem;gap:.45rem}
      .rr-num{min-width:2rem;font-size:.8rem}
      .rr-prev{font-size:.82rem}
      .rr-body{padding:0 .7rem .9rem}
      .rr-tab{padding:.4rem .65rem;font-size:.78rem}
    }
  `;

  function injectCss() {
    if (document.getElementById('result-review-css')) return;
    const s = document.createElement('style');
    s.id = 'result-review-css';
    s.textContent = CSS;
    document.head.appendChild(s);
  }

  const has = (a) => a !== null && a !== undefined && a !== '';
  const strip = (h) => { const d = document.createElement('div'); d.innerHTML = h || ''; return (d.textContent || '').trim(); };
  const esc = (t) => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function getBookmarks() {
    try { return JSON.parse(localStorage.getItem('qbkmarks') || '[]'); }
    catch (e) { return []; }
  }
  function saveBookmarks(b) {
    try { localStorage.setItem('qbkmarks', JSON.stringify(b)); }
    catch (e) {}
  }

  const FILTERS = [
    ['all', 'All', 'fa-list'],
    ['correct', 'Correct', 'fa-check-circle'],
    ['incorrect', 'Incorrect', 'fa-times-circle'],
    ['skipped', 'Skipped', 'fa-minus-circle'],
    ['marked', 'Marked for Review', 'fa-flag'],
    ['bookmarked', 'Bookmarked', 'fa-bookmark']
  ];

  const ResultReview = {
    render(container, data, opts) {
      injectCss();
      if (!container || !data || !Array.isArray(data.questions)) return;
      opts = opts || {};

      const st = { filter: 'all', open: {} };
      const qs = data.questions;
      const ans = data.userAnswers || [];
      const marked = data.marked || [];
      const canBm = typeof opts.bookmarkKey === 'function';

      const statusOf = (i) => !has(ans[i]) ? 'skipped'
        : (ans[i] === qs[i].correct_answer ? 'correct' : 'incorrect');

      const isBm = (i, list) => canBm && list.some(b =>
        b.id === opts.bookmarkKey(qs[i], i) || b._customKey === opts.bookmarkKey(qs[i], i));

      function matches(i, f, list) {
        if (f === 'all') return true;
        if (f === 'marked') return !!marked[i];
        if (f === 'bookmarked') return isBm(i, list);
        return statusOf(i) === f;
      }

      function toggleBm(i) {
        if (!canBm) return;
        const list = getBookmarks();
        const key = opts.bookmarkKey(qs[i], i);
        const idx = list.findIndex(b => b.id === key || b._customKey === key);
        let ref, added;
        if (idx > -1) {
          ref = list[idx];
          list.splice(idx, 1);
          added = false;
        } else {
          ref = Object.assign({ id: key, bookmarkedAt: new Date().toISOString() },
            opts.bookmarkRef ? opts.bookmarkRef(qs[i], i) : {});
          ref.id = key;
          list.push(ref);
          added = true;
        }
        saveBookmarks(list);
        if (opts.onBookmark) { try { opts.onBookmark(ref, added); } catch (e) {} }
        draw();
      }

      function itemHtml(i, list) {
        const q = qs[i];
        const s = statusOf(i);
        const icon = s === 'correct' ? 'fa-check-circle'
          : (s === 'incorrect' ? 'fa-times-circle' : 'fa-minus-circle');
        const bm = isBm(i, list);
        const open = !!st.open[i];
        let body = '';

        if (open) {
          const opts2 = q.options ? Object.entries(q.options).map(([k, v]) => {
            const ok = k === q.correct_answer, mine = k === ans[i];
            const cls = ok ? 'ok' : (mine ? 'bad' : '');
            const tag = ok && mine ? '✓ Your answer' : ok ? '✓ Correct' : mine ? '✗ Your answer' : '';
            return `<div class="rr-opt ${cls}"><span class="l">${esc(k)}</span><span>${v}</span>${tag ? `<span class="tag">${tag}</span>` : ''}</div>`;
          }).join('') : '';

          body = `
            <div class="rr-body">
              <div class="rr-q"><strong>Q${q.q_no || (i + 1)}.</strong> ${q.question || ''}</div>
              ${q.image ? `<img src="${esc(q.image)}" alt="Question image" loading="lazy">` : ''}
              ${opts2}
              <div class="rr-ans">
                <span>Your answer: <b>${has(ans[i]) ? esc(ans[i]) : 'Not answered'}</b></span>
                <span>Correct: <b style="color:#38a169">${esc(q.correct_answer || '-')}</b></span>
                ${data.mode === 'test' ? `<span>Marks: <b>${s === 'correct' ? '+4' : s === 'incorrect' ? '−1' : '0'}</b></span>` : ''}
                ${marked[i] ? '<span style="color:#805ad5"><i class="fas fa-flag"></i> Marked for review</span>' : ''}
              </div>
              <div class="rr-exp"><h4><i class="fas fa-lightbulb"></i> Explanation</h4>${q.explanation || 'No explanation available.'} ${q.explanation_image ? `<img src="${esc(q.explanation_image)}" alt="Explanation image" loading="lazy">` : ''}</div>
              <div class="rr-actions">
                ${canBm ? `<button class="${bm ? 'on' : ''}" data-act="bm" data-i="${i}"><i class="${bm ? 'fas' : 'far'} fa-bookmark"></i> ${bm ? 'Bookmarked' : 'Bookmark'}</button>` : ''}
                ${opts.onOpen ? `<button data-act="open" data-i="${i}"><i class="fas fa-external-link-alt"></i> Open in Quiz</button>` : ''}
              </div>
            </div>`;
        }

        return `
          <div class="rr-item ${s}${open ? ' open' : ''}" data-testid="rr-item-${i}">
            <div class="rr-head" data-act="toggle" data-i="${i}">
              <span class="rr-num">Q${i + 1}</span>
              <i class="fas ${icon} rr-ico ${s}"></i>
              <span class="rr-prev">${esc(strip(q.question).slice(0, 120))}</span>
              ${marked[i] ? '<i class="fas fa-flag rr-flag" title="Marked for review"></i>' : ''}
              ${canBm ? `<button class="rr-bm${bm ? ' on' : ''}" data-act="bm" data-i="${i}" title="${bm ? 'Remove bookmark' : 'Bookmark'}" data-testid="rr-bookmark-${i}"><i class="${bm ? 'fas' : 'far'} fa-bookmark"></i></button>` : ''}
              <i class="fas fa-chevron-down rr-chev"></i>
            </div>
            ${body}
          </div>`;
      }

      function draw() {
        const list = canBm ? getBookmarks() : [];
        const counts = {};
        FILTERS.forEach(([f]) => {
          counts[f] = qs.reduce((n, _, i) => n + (matches(i, f, list) ? 1 : 0), 0);
        });
        const visible = qs.map((_, i) => i).filter(i => matches(i, st.filter, list));

        container.innerHTML = `
          <div class="rr-wrap" data-testid="result-review">
            <div class="rr-title"><h3><i class="fas fa-search"></i> Analyse Your Answers</h3></div>
            <div class="rr-tabs">
              ${FILTERS.filter(([f]) => f !== 'bookmarked' || canBm).map(([f, label, ic]) =>
                `<button class="rr-tab${st.filter === f ? ' on' : ''}" data-act="filter" data-f="${f}" data-testid="rr-filter-${f}"><i class="fas ${ic}"></i>${label} <b>${counts[f]}</b></button>`
              ).join('')}
            </div>
            <div class="rr-list">
              ${visible.length ? visible.map(i => itemHtml(i, list)).join('') : '<div class="rr-empty">No questions in this list.</div>'}
            </div>
          </div>`;
      }

      container.onclick = (e) => {
        const el = e.target.closest('[data-act]');
        if (!el || !container.contains(el)) return;
        const act = el.dataset.act;
        if (act === 'filter') { st.filter = el.dataset.f; draw(); return; }
        const i = parseInt(el.dataset.i, 10);
        if (act === 'bm') { e.stopPropagation(); toggleBm(i); return; }
        if (act === 'open') { e.stopPropagation(); opts.onOpen(i); return; }
        if (act === 'toggle') { st.open[i] = !st.open[i]; draw(); }
      };

      draw();
    }
  };

  window.ResultReview = ResultReview;
})();
