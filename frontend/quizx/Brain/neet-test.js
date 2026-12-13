/* ════════════════════════════════════════════════════════════════════
   neet-test.js — NEET-pattern Test Mode
   (shared by quiz.html + custom-quiz.html + results.html).

   Marking: +4 correct · −1 incorrect · 0 skipped / unattempted.

   Question states (like the real NEET exam):
     not-visited     → never opened (Unattempted)
     skipped         → opened, no answer, not marked (Skipped)
     marked          → no answer, marked for review (Marked for Review)
     answered        → answered (Attempted)
     answered-marked → answered + marked for review
                       (Attempted + Marked, IS evaluated)
   ════════════════════════════════════════════════════════════════════ */
(function () {
  const MARK_CORRECT = 4, MARK_WRONG = -1;

  const CSS = `
    .neet-nav{display:grid;grid-template-columns:1fr 1fr;gap:.6rem;padding:1rem 0 .25rem;margin-top:1rem}
    .neet-nav button{padding:.75rem .6rem;border:none;border-radius:10px;cursor:pointer;font-weight:600;font-size:.88rem;display:flex;align-items:center;justify-content:center;gap:.4rem}
    .neet-nav button:disabled{opacity:.45;cursor:not-allowed}
    .neet-nav .nn-prev,.neet-nav .nn-clear{background:#e2e8f0;color:#2d3748}
    .neet-nav .nn-mark{background:#805ad5;color:#fff}
    .neet-nav .nn-mark.on{background:#553c9a}
    .neet-nav .nn-next{background:#2c5282;color:#fff}
    .neet-nav .nn-submit{grid-column:1/-1;background:#e53e3e;color:#fff}
    .neet-nav .nn-palette{grid-column:1/-1;background:transparent;color:#3182ce;border:1.5px solid #3182ce}
    .neet-marking-chip{display:flex;width:fit-content;gap:.5rem;align-items:center;font-size:.78rem;font-weight:700;padding:.3rem .65rem;border-radius:999px;background:#ebf8ff;color:#2c5282;margin-top:.8rem}
    html:not([data-theme="light"]) .neet-marking-chip{background:#1a2844;color:#63b3ed}
    html:not([data-theme="light"]) .neet-nav .nn-prev,html:not([data-theme="light"]) .neet-nav .nn-clear{background:#252b3b;color:#e2e8f0}
    .neet-mark-toggle{display:inline-flex;align-items:center;gap:.45rem;margin:.75rem 0 .25rem;padding:.5rem .9rem;border-radius:999px;border:1.5px solid #805ad5;background:transparent;color:#805ad5;font-weight:600;font-size:.85rem;cursor:pointer}
    .neet-mark-toggle.on{background:#805ad5;color:#fff}
    .neet-overlay{position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:10050;display:flex;align-items:center;justify-content:center;padding:1rem}
    .neet-modal{background:#fff;color:#2d3748;border-radius:16px;max-width:480px;width:100%;max-height:88vh;overflow:auto;padding:1.25rem;box-shadow:0 20px 50px rgba(0,0,0,.35)}
    .neet-modal h3{margin:0 0 .9rem;font-size:1.1rem;display:flex;align-items:center;gap:.5rem}
    .neet-modal .nm-actions{display:flex;gap:.6rem;margin-top:1rem}
    .neet-modal .nm-actions button{flex:1;padding:.8rem;border-radius:10px;border:none;font-weight:700;cursor:pointer;font-size:.95rem}
    .neet-modal .nm-cancel{background:#e2e8f0;color:#2d3748}
    .neet-modal .nm-ok{background:#e53e3e;color:#fff}
    html:not([data-theme="light"]) .neet-modal{background:#1a1d2e;color:#e2e8f0}
    html:not([data-theme="light"]) .neet-modal .nm-cancel{background:#252b3b;color:#e2e8f0}
    .neet-pal-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(44px,1fr));gap:.45rem}
    .neet-pal-grid button{height:44px;border-radius:10px;border:2px solid transparent;font-weight:700;cursor:pointer;position:relative}
    .neet-pal-grid button.cur{outline:3px solid #f6ad55;outline-offset:1px}
    .nst-not-visited{background:#e2e8f0;color:#4a5568}
    .nst-skipped{background:#e53e3e;color:#fff}
    .nst-answered{background:#38a169;color:#fff}
    .nst-marked{background:#805ad5;color:#fff}
    .nst-answered-marked{background:#805ad5;color:#fff;box-shadow:inset 0 -5px 0 #48bb78}
    html:not([data-theme="light"]) .nst-not-visited{background:#252b3b;color:#94a3b8}
    .neet-legend{display:grid;grid-template-columns:1fr 1fr;gap:.4rem .8rem;margin:.9rem 0 .2rem;font-size:.78rem}
    .neet-legend span{display:flex;align-items:center;gap:.4rem}
    .neet-legend i{width:16px;height:16px;border-radius:4px;display:inline-block;flex-shrink:0}
    .neet-summary{border-radius:14px;padding:1rem;margin:1rem 0;background:#f7fafc;border:1px solid #e2e8f0;text-align:left}
    .neet-summary .ns-marks{display:flex;align-items:baseline;justify-content:space-between;gap:.5rem;margin-bottom:.8rem;flex-wrap:wrap}
    .neet-summary .ns-marks b{font-size:2rem;color:#2c5282}
    .neet-summary .ns-marks small{color:#718096;font-size:.8rem}
    .neet-summary .ns-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(135px,1fr));gap:.55rem}
    @media (max-width:340px){.neet-summary .ns-grid{grid-template-columns:1fr 1fr}.neet-summary .ns-cell{padding:.5rem}}
    @media (max-width:380px){.neet-nav button{font-size:.8rem;padding:.7rem .4rem}}
    .neet-summary .ns-cell{border-radius:10px;padding:.65rem .75rem;background:#fff;border:1px solid #e2e8f0;display:flex;align-items:center;gap:.6rem}
    .neet-summary .ns-cell .dot{width:12px;height:12px;border-radius:4px;flex-shrink:0}
    .neet-summary .ns-cell b{font-size:1.15rem;display:block;line-height:1.1}
    .neet-summary .ns-cell span{font-size:.75rem;color:#718096}
    .neet-summary .ns-foot{margin-top:.75rem;font-size:.8rem;color:#718096;display:flex;justify-content:space-between;flex-wrap:wrap;gap:.4rem}
    html:not([data-theme="light"]) .neet-summary:not(.ns-light){background:#1e2235;border-color:#2a3045}
    html:not([data-theme="light"]) .neet-summary:not(.ns-light) .ns-cell{background:#1a1d2e;border-color:#2a3045}
    html:not([data-theme="light"]) .neet-summary:not(.ns-light) .ns-marks b{color:#63b3ed}
    html:not([data-theme="light"]) .neet-summary:not(.ns-light) .ns-cell span,html:not([data-theme="light"]) .neet-summary:not(.ns-light) .ns-foot,html:not([data-theme="light"]) .neet-summary:not(.ns-light) .ns-marks small{color:#8892a4}
  `;

  function injectCss() {
    if (document.getElementById('neet-test-css')) return;
    const s = document.createElement('style');
    s.id = 'neet-test-css';
    s.textContent = CSS;
    document.head.appendChild(s);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', injectCss);
  else injectCss();

  const has = (a) => a !== null && a !== undefined && a !== '';

  const STATE_LABEL = {
    'answered': 'Attempted',
    'answered-marked': 'Attempted + Marked for Review',
    'marked': 'Marked for Review',
    'skipped': 'Skipped',
    'not-visited': 'Unattempted (not visited)'
  };

  const NeetTest = {
    MARK_CORRECT,
    MARK_WRONG,

    visited: [],
    marked: [],

    reset(n) {
      this.visited = new Array(n).fill(false);
      this.marked = new Array(n).fill(false);
    },

    restore(visited, marked, n) {
      this.reset(n);
      if (Array.isArray(visited)) visited.slice(0, n).forEach((v, i) => { this.visited[i] = !!v; });
      if (Array.isArray(marked)) marked.slice(0, n).forEach((v, i) => { this.marked[i] = !!v; });
    },

    visit(i) {
      if (i >= 0) this.visited[i] = true;
    },

    isMarked(i) {
      return !!this.marked[i];
    },

    toggleMark(i) {
      this.marked[i] = !this.marked[i];
      return this.marked[i];
    },

    status(i, answers) {
      const a = has(answers[i]);
      if (a && this.marked[i]) return 'answered-marked';
      if (a) return 'answered';
      if (this.marked[i]) return 'marked';
      if (this.visited[i]) return 'skipped';
      return 'not-visited';
    },

    summary(questions, answers) {
      const s = {
        total: questions.length,
        attempted: 0, correct: 0, incorrect: 0,
        unattempted: 0, skipped: 0, marked: 0, answeredMarked: 0, answeredOnly: 0,
        marks: 0, maxMarks: questions.length * MARK_CORRECT
      };
      questions.forEach((q, i) => {
        const st = this.status(i, answers);
        if (st === 'answered' || st === 'answered-marked') {
          s.attempted++;
          if (st === 'answered-marked') s.answeredMarked++;
          else s.answeredOnly++;
          if (answers[i] === q.correct_answer) {
            s.correct++;
            s.marks += MARK_CORRECT;
          } else {
            s.incorrect++;
            s.marks += MARK_WRONG;
          }
        } else if (st === 'marked') s.marked++;
        else if (st === 'skipped') s.skipped++;
        else s.unattempted++;
      });
      s.notAnswered = s.total - s.attempted;
      s.accuracy = s.attempted ? Math.round((s.correct / s.attempted) * 1000) / 10 : 0;
      return s;
    },

    // opts.light = true → always light colours (for pages whose card stays white)
    summaryHtml(s, title, opts) {
      const cell = (color, val, label) =>
        `<div class="ns-cell"><i class="dot" style="background:${color}"></i><div><b>${val}</b><span>${label}</span></div></div>`;
      return `
        <div class="neet-summary${opts && opts.light ? ' ns-light' : ''}" data-testid="neet-summary">
          <div class="ns-marks">
            <div><small>${title || 'NEET Score'}</small><br><b data-testid="neet-marks">${s.marks}</b> <small>/ ${s.maxMarks}</small></div>
            <small>+4 correct · −1 wrong · 0 skipped</small>
          </div>
          <div class="ns-grid">
            ${cell('#38a169', s.attempted, 'Attempted')}
            ${cell('#a0aec0', s.unattempted, 'Unattempted')}
            ${cell('#e53e3e', s.skipped, 'Skipped')}
            ${cell('#805ad5', s.marked, 'Marked for Review')}
            ${cell('linear-gradient(135deg,#805ad5 50%,#48bb78 50%)', s.answeredMarked, 'Attempted + Marked')}
            ${cell('#3182ce', s.total, 'Total Questions')}
            ${cell('#38a169', s.correct + ' <small style="font-size:.75rem">(+' + (s.correct * MARK_CORRECT) + ')</small>', 'Correct')}
            ${cell('#e53e3e', s.incorrect + ' <small style="font-size:.75rem">(' + (s.incorrect * MARK_WRONG) + ')</small>', 'Incorrect')}
          </div>
          <div class="ns-foot"><span>Accuracy: <b>${s.accuracy}%</b></span><span>Not answered: <b>${s.notAnswered}</b> (0 marks)</span></div>
        </div>`;
    },

    _modal(innerHtml) {
      injectCss();
      const ov = document.createElement('div');
      ov.className = 'neet-overlay';
      ov.innerHTML = `<div class="neet-modal">${innerHtml}</div>`;
      document.body.appendChild(ov);
      return ov;
    },

    // Returns Promise<boolean>
    confirmSubmit(questions, answers) {
      const s = this.summary(questions, answers);
      return new Promise((resolve) => {
        const ov = this._modal(`
          <h3><i class="fas fa-flag-checkered" style="color:#e53e3e"></i> Submit Test?</h3>
          ${this.summaryHtml(s, 'Marks if you submit now').replace(/<div class="ns-foot">[\s\S]*?<\/div>/, '')}
          <p style="font-size:.85rem;opacity:.8;margin:0">After submitting you cannot change your answers.</p>
          <div class="nm-actions">
            <button class="nm-cancel" data-testid="neet-submit-cancel">Continue Test</button>
            <button class="nm-ok" data-testid="neet-submit-confirm">Submit</button>
          </div>`);
        ov.querySelector('.nm-cancel').onclick = () => { ov.remove(); resolve(false); };
        ov.querySelector('.nm-ok').onclick = () => { ov.remove(); resolve(true); };
        ov.onclick = (e) => { if (e.target === ov) { ov.remove(); resolve(false); } };
      });
    },

    legendHtml() {
      const item = (cls, label) => `<span><i class="${cls}"></i>${label}</span>`;
      return `<div class="neet-legend">
        ${item('nst-answered', 'Attempted')}
        ${item('nst-skipped', 'Skipped')}
        ${item('nst-not-visited', 'Not visited')}
        ${item('nst-marked', 'Marked for Review')}
        ${item('nst-answered-marked', 'Attempted + Marked')}
      </div>`;
    },

    openPalette(total, currentIndex, answers, onPick) {
      let btns = '';
      for (let i = 0; i < total; i++) {
        const st = this.status(i, answers);
        btns += `<button class="nst-${st}${i === currentIndex ? ' cur' : ''}" data-i="${i}" title="${STATE_LABEL[st]}">${i + 1}</button>`;
      }
      const ov = this._modal(`
        <h3><i class="fas fa-th" style="color:#3182ce"></i> Question Palette <button class="nm-close" style="margin-left:auto;background:none;border:none;font-size:1.2rem;cursor:pointer;color:inherit"><i class="fas fa-times"></i></button></h3>
        <div class="neet-pal-grid">${btns}</div>
        ${this.legendHtml()}`);
      ov.querySelector('.nm-close').onclick = () => ov.remove();
      ov.onclick = (e) => { if (e.target === ov) ov.remove(); };
      ov.querySelectorAll('.neet-pal-grid button').forEach(b => {
        b.onclick = () => {
          ov.remove();
          onPick(parseInt(b.dataset.i, 10));
        };
      });
    },

    /* opts: { index, total, onPrev, onClear, onMarkNext, onSaveNext, onSubmit, onPalette } */
    renderNav(container, opts) {
      injectCss();
      if (!container) return;
      const old = container.querySelector('.neet-nav');
      if (old) old.remove();

      const last = opts.index >= opts.total - 1;
      const marked = this.isMarked(opts.index);

      const nav = document.createElement('div');
      nav.className = 'neet-nav';
      nav.innerHTML = `
        <button class="nn-prev" data-testid="neet-prev-btn" ${opts.index === 0 ? 'disabled' : ''}><i class="fas fa-chevron-left"></i> Previous</button>
        <button class="nn-clear" data-testid="neet-clear-btn"><i class="fas fa-eraser"></i> Clear Response</button>
        <button class="nn-mark${marked ? ' on' : ''}" data-testid="neet-mark-btn"><i class="fas fa-flag"></i> ${marked ? 'Unmark' : (last ? 'Mark for Review' : 'Mark & Next')}</button>
        <button class="nn-next" data-testid="neet-next-btn">${last ? '<i class="fas fa-save"></i> Save' : 'Save & Next <i class="fas fa-chevron-right"></i>'}</button>
        <button class="nn-palette" data-testid="neet-palette-btn"><i class="fas fa-th"></i> Question Palette</button>
        <button class="nn-submit" data-testid="neet-submit-btn"><i class="fas fa-flag-checkered"></i> Submit Test</button>`;

      nav.querySelector('.nn-prev').onclick = opts.onPrev;
      nav.querySelector('.nn-clear').onclick = opts.onClear;
      nav.querySelector('.nn-mark').onclick = opts.onMarkNext;
      nav.querySelector('.nn-next').onclick = opts.onSaveNext;
      nav.querySelector('.nn-palette').onclick = opts.onPalette;
      nav.querySelector('.nn-submit').onclick = opts.onSubmit;

      container.appendChild(nav);
    },

    /* Normal mode: small "Mark for Review" toggle shown under the options.
       Pass afterEl = the options container. Pass show=false to hide it. */
    renderMarkToggle(afterEl, index, show) {
      injectCss();
      if (!afterEl) return;
      let holder = document.getElementById('neetMarkHolder');
      if (!holder) {
        holder = document.createElement('div');
        holder.id = 'neetMarkHolder';
        afterEl.parentNode.insertBefore(holder, afterEl.nextSibling);
      }
      if (show === false) { holder.innerHTML = ''; return; }
      const on = this.isMarked(index);
      holder.innerHTML = `<button type="button" class="neet-mark-toggle${on ? ' on' : ''}" data-testid="normal-mark-review-btn">
        <i class="${on ? 'fas' : 'far'} fa-flag"></i> ${on ? 'Marked for Review' : 'Mark for Review'}</button>`;
      holder.firstElementChild.onclick = () => {
        this.toggleMark(index);
        this.renderMarkToggle(afterEl, index);
      };
    },

    markingChipHtml() {
      return '<div class="neet-marking-chip"><i class="fas fa-balance-scale"></i> NEET pattern: +4 correct · −1 wrong · 0 skipped</div>';
    }
  };

  window.NeetTest = NeetTest;
})();
