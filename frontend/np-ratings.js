/**
 * np-ratings.js
 * NextPulse lecture ratings (1-5 stars) + subject likes.
 * Shared by stream-player.html, searchx.html and every page that loads stream-player-utils.js.
 */
(function () {
  'use strict';
  if (window.NPRatings) return;

  var SUPABASE_CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2';
  var PRIOR_VOTES = 5;      // m: votes needed before a lecture's own average dominates
  var FALLBACK_MEAN = 3.5;  // C when nobody has rated anything yet
  var PLAYER_HOSTS = window.NP_PLAYER_HOSTS || ['afrahtafreeh.site']; // origins allowed to send "lecture complete"
  var LABELS = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

  var STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z"/></svg>';
  var HEART_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7.5-4.6-9.6-9.3C.9 8.2 3 4.5 6.6 4.5c2.1 0 3.6 1.2 4.4 2.5.8-1.3 2.3-2.5 4.4-2.5 3.6 0 5.7 3.7 4.2 7.2C19.5 16.4 12 21 12 21z"/></svg>';

  var BASE = (function () {
    var s = document.currentScript && document.currentScript.src;
    return s ? s.replace(/[^/]*$/, '') : '/';
  })();

  var ratingStats = {};
  var fetchedKeys = {};
  var globalMean = FALLBACK_MEAN;
  var allStatsPromise = null;
  var clientPromise = null;

  /* ── Supabase ── */
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  function getClient() {
    if (clientPromise) return clientPromise;
    clientPromise = (async function () {
      if (window._supabase) return window._supabase;
      if (window._npSupabase) return window._npSupabase;
      if (!window.supabase || !window.supabase.createClient) await loadScript(SUPABASE_CDN);
      if (!window.SUPABASE_URL && typeof SUPABASE_URL === 'undefined') await loadScript(BASE + 'supabase-config.js');
      var url = window.SUPABASE_URL || (typeof SUPABASE_URL !== 'undefined' ? SUPABASE_URL : '');
      var key = window.SUPABASE_KEY || (typeof SUPABASE_KEY !== 'undefined' ? SUPABASE_KEY : '');
      if (!url || !key) throw new Error('Supabase config missing');
      window._npSupabase = window.supabase.createClient(url, key);
      return window._npSupabase;
    })().catch(function (e) {
      console.warn('[NPRatings] Supabase unavailable:', e);
      clientPromise = null;
      return null;
    });
    return clientPromise;
  }

  async function getUser() {
    var client = await getClient();
    if (!client) return null;
    try {
      var res = await client.auth.getSession();
      return (res && res.data && res.data.session && res.data.session.user) || null;
    } catch (_) { return null; }
  }

  /* ── Keys ── */
  // Stable lecture id = the file id in the S1 stream link (/prepare/<id>).
  function lectureKey(streamUrl) {
    if (!streamUrl) return '';
    try {
      var u = new URL(String(streamUrl).trim(), location.href);
      var m = u.pathname.match(/\/prepare\/([^/?#]+)/i);
      if (m) return 'tg:' + decodeURIComponent(m[1]).slice(0, 190);
      return ('url:' + u.hostname + u.pathname).toLowerCase().slice(0, 200);
    } catch (_) { return ''; }
  }

  // Subject id = target page path, e.g. "1234xxx/BTR/Core BTR".
  function subjectKeyFromCard(card) {
    var href = card.getAttribute('data-href') || card.getAttribute('href') || '';
    if (!href) {
      var oc = card.getAttribute('onclick') || '';
      var m = oc.match(/location\.href\s*=\s*(['"])(.*?)\1/);
      href = m ? m[2] : '';
    }
    if (!href) return '';
    try {
      var p = decodeURIComponent(new URL(href, location.href).pathname);
      return p.replace(/^\/+/, '').replace(/\.html?$/i, '').slice(0, 200);
    } catch (_) { return ''; }
  }

  /* ── Rating stats ── */
  function storeRows(rows) {
    (rows || []).forEach(function (r) {
      ratingStats[r.lecture_key] = { count: r.rating_count || 0, sum: r.rating_sum || 0 };
    });
  }

  function recomputeMean() {
    var c = 0, s = 0;
    Object.keys(ratingStats).forEach(function (k) {
      c += ratingStats[k].count;
      s += ratingStats[k].sum;
    });
    globalMean = c > 0 ? s / c : FALLBACK_MEAN;
  }

  async function fetchStats(keys) {
    var todo = (keys || []).filter(function (k) { return k && !fetchedKeys[k]; });
    if (!todo.length) return;
    todo.forEach(function (k) { fetchedKeys[k] = true; });
    var client = await getClient();
    if (!client) return;
    for (var i = 0; i < todo.length; i += 100) {
      try {
        var res = await client.from('lecture_rating_stats')
          .select('lecture_key,rating_count,rating_sum')
          .in('lecture_key', todo.slice(i, i + 100));
        if (!res.error) storeRows(res.data);
      } catch (e) { console.warn('[NPRatings] stats error', e); }
    }
  }

  // Loads every rated lecture once (used by SearchX ranking).
  function loadAllStats() {
    if (allStatsPromise) return allStatsPromise;
    allStatsPromise = (async function () {
      var client = await getClient();
      if (!client) return;
      var page = 1000;
      for (var from = 0; from < 200000; from += page) {
        var res = await client.from('lecture_rating_stats')
          .select('lecture_key,rating_count,rating_sum')
          .gt('rating_count', 0)
          .order('lecture_key', { ascending: true })
          .range(from, from + page - 1);
        if (res.error) { console.warn('[NPRatings] stats error', res.error); break; }
        storeRows(res.data);
        (res.data || []).forEach(function (r) { fetchedKeys[r.lecture_key] = true; });
        if (!res.data || res.data.length < page) break;
      }
      recomputeMean();
    })().catch(function (e) { console.warn('[NPRatings] loadAllStats failed', e); });
    return allStatsPromise;
  }

  function ratingCount(key) {
    return (ratingStats[key] && ratingStats[key].count) || 0;
  }

  function averageRating(key) {
    var s = ratingStats[key];
    return s && s.count ? s.sum / s.count : 0;
  }

  // Bayesian weighted rating: WR = (v/(v+m))*R + (m/(v+m))*C
  function weightedRating(key) {
    var v = ratingCount(key);
    var R = averageRating(key);
    return (v / (v + PRIOR_VOTES)) * R + (PRIOR_VOTES / (v + PRIOR_VOTES)) * globalMean;
  }

  function badgeHtml(key) {
    var n = ratingCount(key);
    if (!n) return '<span class="np-star np-star--empty">' + STAR_SVG + '</span><span class="np-rate-text">No ratings</span>';
    return '<span class="np-star">' + STAR_SVG + '</span><span class="np-rate-avg">' + averageRating(key).toFixed(1) + '</span><span class="np-rate-count">(' + n + ')</span>';
  }

  function paint(root) {
    (root || document).querySelectorAll('[data-np-rating-key]').forEach(function (el) {
      var key = el.getAttribute('data-np-rating-key');
      el.innerHTML = badgeHtml(key);
      var n = ratingCount(key);
      el.title = n
        ? averageRating(key).toFixed(2) + ' out of 5 from ' + n + ' rating' + (n === 1 ? '' : 's')
        : 'No ratings yet';
    });
  }

  /* ── Lecture cards (subject pages) ── */
  function decorateLectureCards(lectures) {
    injectStyles();
    var list = document.getElementById('lectureList');
    if (list && Array.isArray(lectures)) {
      var cards = list.querySelectorAll('.lecture-card');
      lectures.forEach(function (lec, i) {
        var card = cards[i];
        var url = lec && (lec.streamingUrl || lec.streamUrl);
        if (card && url && !lec.pdf_downloadUrl) card.setAttribute('data-np-stream-url', url);
      });
    }

    var keys = [];
    document.querySelectorAll('.lecture-card[data-np-stream-url]').forEach(function (card) {
      var key = lectureKey(card.getAttribute('data-np-stream-url'));
      var box = card.querySelector('.button-container');
      if (!key || !box || card.classList.contains('pdf-card')) return;
      var badge = box.querySelector('.np-rating-badge');
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'np-rating-badge';
        badge.setAttribute('data-testid', 'lecture-rating-badge');
        box.appendChild(badge);
      }
      badge.setAttribute('data-np-rating-key', key);
      keys.push(key);
    });

    paint();
    if (keys.length) fetchStats(keys).then(function () { paint(); });
  }

  /* ── Subject likes ── */
  var likeCounts = {};
  var myLikes = {};

  function paintLike(btn) {
    var key = btn.getAttribute('data-np-like-key');
    var liked = !!myLikes[key];
    btn.classList.toggle('is-liked', liked);
    btn.setAttribute('aria-pressed', liked ? 'true' : 'false');
    btn.title = liked ? 'You liked this' : 'Like this subject';
    btn.querySelector('.np-like-count').textContent = String(likeCounts[key] || 0);
  }

  function paintAllLikes() {
    document.querySelectorAll('.np-like-btn').forEach(paintLike);
  }

  async function onLikeClick(e) {
    e.preventDefault();
    e.stopPropagation();
    var btn = e.currentTarget;
    var key = btn.getAttribute('data-np-like-key');
    if (myLikes[key] || btn.disabled) return;

    var user = await getUser();
    if (!user) { toast('Please sign in to like subjects'); return; }

    var client = await getClient();
    btn.disabled = true;
    myLikes[key] = true;
    likeCounts[key] = (likeCounts[key] || 0) + 1;
    paintAllLikes();
    btn.classList.add('np-pop');
    setTimeout(function () { btn.classList.remove('np-pop'); }, 400);

    var res = await client.from('subject_likes').insert({ user_id: user.id, subject_key: key });
    if (res.error) {
      likeCounts[key] = Math.max(0, (likeCounts[key] || 1) - 1);
      if (res.error.code !== '23505') {
        myLikes[key] = false;
        toast('Could not save your like. Please try again.');
      }
      paintAllLikes();
    }
    btn.disabled = false;
  }

  async function initSubjectLikes() {
    var cards = document.querySelectorAll('.subject-card');
    if (!cards.length) return;
    injectStyles();

    var keys = [];
    cards.forEach(function (card) {
      if (card.querySelector('.np-like-btn')) return;
      var key = subjectKeyFromCard(card);
      if (!key) return;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'np-like-btn';
      btn.setAttribute('data-np-like-key', key);
      btn.setAttribute('data-testid', 'subject-like-button');
      btn.setAttribute('aria-label', 'Like subject');
      btn.innerHTML = HEART_SVG + '<span class="np-like-count" data-testid="subject-like-count">0</span>';
      btn.addEventListener('click', onLikeClick);
      card.classList.add('np-has-like');
      card.appendChild(btn);
      keys.push(key);
    });

    paintAllLikes();
    if (!keys.length) return;

    var client = await getClient();
    if (!client) return;

    for (var i = 0; i < keys.length; i += 100) {
      var chunk = keys.slice(i, i + 100);
      var st = await client.from('subject_like_stats').select('subject_key,like_count').in('subject_key', chunk);
      if (!st.error) (st.data || []).forEach(function (r) { likeCounts[r.subject_key] = r.like_count || 0; });
    }

    var user = await getUser();
    if (user) {
      for (var j = 0; j < keys.length; j += 100) {
        var mine = await client.from('subject_likes').select('subject_key').eq('user_id', user.id).in('subject_key', keys.slice(j, j + 100));
        if (!mine.error) (mine.data || []).forEach(function (r) { myLikes[r.subject_key] = true; });
      }
    }
    paintAllLikes();
  }

  /* ── Rating popup (stream-player.html) ── */
  function isAllowedOrigin(origin) {
    try {
      var h = new URL(origin).hostname;
      return PLAYER_HOSTS.some(function (d) {
        return h === d || h.slice(-(d.length + 1)) === '.' + d;
      });
    } catch (_) { return false; }
  }

  function initPlayerRating(opts) {
    opts = opts || {};
    if (opts.isPdf) return;
    var key = lectureKey(opts.streamUrl);
    if (!key) return;
    injectStyles();

    var state = { shown: false, busy: false, waitingFs: false };

    function fsElement() {
      return document.fullscreenElement || document.webkitFullscreenElement;
    }

    function onFsChange() {
      if (!fsElement() && state.waitingFs) {
        state.waitingFs = false;
        maybeShow('fs_exit');
      }
    }
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);

    async function maybeShow(reason) {
      if (state.shown || state.busy) return;
      if (fsElement()) {
        state.waitingFs = true;
        if (reason === 'ended') {
          try { (document.exitFullscreen || document.webkitExitFullscreen).call(document); } catch (_) {}
        }
        return;
      }
      try { if (sessionStorage.getItem('np_rate_skip_' + key)) return; } catch (_) {}

      state.busy = true;
      try {
        var user = await getUser();
        if (!user) return;
        var client = await getClient();
        var res = await client.from('lecture_ratings')
          .select('rating')
          .eq('user_id', user.id)
          .eq('lecture_key', key)
          .limit(1);
        if (res.error || (res.data && res.data.length)) return;
        state.shown = true;
        openRatingModal(key, opts.title || 'this lecture', user);
      } finally {
        state.busy = false;
      }
    }

    window.addEventListener('message', function (ev) {
      var d = ev.data;
      if (!d || typeof d !== 'object' || d.type !== 'nextpulse:lecture-complete') return;
      if (!isAllowedOrigin(ev.origin)) return;
      maybeShow(d.reason);
    });

    window.NPRatings._showRatingPopup = function () {
      state.shown = true;
      openRatingModal(key, opts.title || 'this lecture', null);
    };
  }

  function openRatingModal(key, title, user) {
    var old = document.getElementById('np-rate-overlay');
    if (old) old.remove();

    var overlay = document.createElement('div');
    overlay.id = 'np-rate-overlay';
    overlay.className = 'np-rate-overlay';
    overlay.setAttribute('data-testid', 'rating-popup');
    overlay.innerHTML =
      '<div class="np-rate-card" role="dialog" aria-modal="true" aria-labelledby="np-rate-title">' +
        '<button type="button" class="np-rate-close" aria-label="Close" data-testid="rating-popup-close">&times;</button>' +
        '<div class="np-rate-icon">' + STAR_SVG + '</div>' +
        '<h3 id="np-rate-title" class="np-rate-title">How was this lecture?</h3>' +
        '<p class="np-rate-sub"></p>' +
        '<div class="np-rate-stars" role="radiogroup" aria-label="Rating">' +
          [1, 2, 3, 4, 5].map(function (n) {
            return '<button type="button" class="np-rate-star" role="radio" aria-checked="false" aria-label="' + n + ' star' + (n > 1 ? 's' : '') + '" data-value="' + n + '" data-testid="rating-star-' + n + '">' + STAR_SVG + '</button>';
          }).join('') +
        '</div>' +
        '<div class="np-rate-label" data-testid="rating-label">Tap a star to rate</div>' +
        '<div class="np-rate-actions">' +
          '<button type="button" class="np-rate-btn np-rate-btn--ghost" data-testid="rating-not-now">Not now</button>' +
          '<button type="button" class="np-rate-btn np-rate-btn--primary" data-testid="rating-submit" disabled>Submit</button>' +
        '</div>' +
      '</div>';
    overlay.querySelector('.np-rate-sub').textContent = title;
    document.body.appendChild(overlay);
    requestAnimationFrame(function () { overlay.classList.add('is-open'); });

    var selected = 0;
    var stars = overlay.querySelectorAll('.np-rate-star');
    var label = overlay.querySelector('.np-rate-label');
    var submit = overlay.querySelector('[data-testid="rating-submit"]');

    function paintStars(n) {
      stars.forEach(function (s) {
        var v = Number(s.getAttribute('data-value'));
        s.classList.toggle('is-on', v <= n);
        s.setAttribute('aria-checked', v === selected ? 'true' : 'false');
      });
      label.textContent = n ? LABELS[n] : 'Tap a star to rate';
    }

    stars.forEach(function (s) {
      var v = Number(s.getAttribute('data-value'));
      s.addEventListener('mouseenter', function () { paintStars(v); });
      s.addEventListener('mouseleave', function () { paintStars(selected); });
      s.addEventListener('click', function () {
        selected = v;
        submit.disabled = false;
        paintStars(v);
      });
    });

    function close(skip) {
      if (skip) { try { sessionStorage.setItem('np_rate_skip_' + key, '1'); } catch (_) {} }
      overlay.classList.remove('is-open');
      document.removeEventListener('keydown', onKey);
      setTimeout(function () { overlay.remove(); }, 220);
    }
    function onKey(e) { if (e.key === 'Escape') close(true); }
    document.addEventListener('keydown', onKey);

    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(true); });
    overlay.querySelector('.np-rate-close').addEventListener('click', function () { close(true); });
    overlay.querySelector('[data-testid="rating-not-now"]').addEventListener('click', function () { close(true); });

    submit.addEventListener('click', async function () {
      if (!selected) return;
      submit.disabled = true;
      submit.textContent = 'Saving...';

      var u = user || await getUser();
      var client = await getClient();
      if (!u || !client) {
        label.textContent = 'Please sign in to rate.';
        submit.textContent = 'Submit';
        submit.disabled = false;
        return;
      }

      var res = await client.from('lecture_ratings').insert({
        user_id: u.id,
        lecture_key: key,
        lecture_title: String(title || '').slice(0, 300),
        rating: selected
      });

      if (res.error && res.error.code !== '23505') {
        console.warn('[NPRatings] save failed', res.error);
        label.textContent = 'Could not save. Please try again.';
        submit.textContent = 'Submit';
        submit.disabled = false;
        return;
      }

      if (!res.error) {
        var s = ratingStats[key] || { count: 0, sum: 0 };
        ratingStats[key] = { count: s.count + 1, sum: s.sum + selected };
        paint();
      }

      overlay.querySelector('.np-rate-card').classList.add('is-done');
      overlay.querySelector('.np-rate-title').textContent = 'Thanks for rating!';
      label.textContent = res.error
        ? 'You have already rated this lecture.'
        : 'Your ' + selected + '-star rating helps other students.';
      overlay.querySelector('.np-rate-actions').style.display = 'none';
      setTimeout(function () { close(false); }, 1600);
    });
  }

  /* ── Toast ── */
  function toast(msg) {
    injectStyles();
    var t = document.getElementById('np-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'np-toast';
      t.className = 'np-toast';
      t.setAttribute('data-testid', 'np-toast');
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('is-on');
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.classList.remove('is-on'); }, 2800);
  }

  /* ── Styles ── */
  function injectStyles() {
    if (document.getElementById('np-ratings-styles')) return;
    var css = [
      '.button-container:has(.np-rating-badge){display:flex;align-items:center;gap:10px;flex-wrap:nowrap}',
      '.np-rating-badge{display:inline-flex;align-items:center;gap:4px;flex:0 0 auto;padding:6px 10px;border-radius:999px;font-size:.85rem;font-weight:600;line-height:1;white-space:nowrap;background:rgba(245,158,11,.12);border:1px solid rgba(245,158,11,.35);color:inherit;font-variant-numeric:tabular-nums}',
      '.np-rating-badge .np-rate-count,.np-rating-inline .np-rate-count{opacity:.7;font-weight:500}',
      '.np-rating-badge .np-rate-text,.np-rating-inline .np-rate-text{opacity:.7;font-weight:500}',
      '.np-star{display:inline-flex;width:15px;height:15px;color:#f59e0b}',
      '.np-star svg{width:100%;height:100%;fill:currentColor}',
      '.np-star--empty{color:#9ca3af}',
      '.np-rating-inline{display:inline-flex;align-items:center;gap:3px;font-variant-numeric:tabular-nums}',
      '@media (max-width:768px){.button-container:has(.np-rating-badge) .open-button{width:auto;flex:1 1 auto;min-width:0}}',
      '@media (min-width:769px){.lecture-card:has(.completion-toggle) .button-container:has(.np-rating-badge){padding-right:44px}}',
      '@media (max-width:360px){.np-rating-badge{padding:5px 8px;font-size:.78rem}.np-star{width:13px;height:13px}}',
      '.subject-card.np-has-like{position:relative}',
      '.np-like-btn{position:absolute;top:8px;right:8px;display:inline-flex;align-items:center;gap:5px;padding:5px 10px;border-radius:999px;border:1px solid rgba(148,163,184,.45);background:rgba(255,255,255,.85);color:#475569;font:600 .8rem/1 system-ui,-apple-system,"Segoe UI",sans-serif;cursor:pointer;z-index:2;transition:transform .15s ease,background-color .15s ease,color .15s ease,border-color .15s ease;-webkit-tap-highlight-color:transparent}',
      '.np-like-btn svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:2}',
      '.np-like-btn:hover{transform:scale(1.05)}',
      '.np-like-btn.is-liked{color:#e11d48;border-color:rgba(225,29,72,.45);background:rgba(255,241,242,.95);cursor:default}',
      '.np-like-btn.is-liked svg{fill:currentColor}',
      '.np-like-btn.np-pop svg{animation:npPop .4s ease}',
      '@keyframes npPop{0%{transform:scale(1)}40%{transform:scale(1.45)}100%{transform:scale(1)}}',
      'html:not([data-theme="light"]) .np-like-btn{background:rgba(15,23,42,.75);color:#cbd5e1;border-color:rgba(148,163,184,.35)}',
      'html:not([data-theme="light"]) .np-like-btn.is-liked{background:rgba(76,5,25,.8);color:#fb7185;border-color:rgba(251,113,133,.5)}',
      '.subject-card .np-like-btn i{display:none}',
      '@media (max-width:480px){.np-like-btn{top:6px;right:6px;padding:4px 8px;font-size:.74rem}.np-like-btn svg{width:13px;height:13px}}',
      '.np-rate-overlay{position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(2,6,23,.6);opacity:0;transition:opacity .2s ease;-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px)}',
      '.np-rate-overlay.is-open{opacity:1}',
      '.np-rate-card{position:relative;width:min(100%,400px);padding:26px 22px 20px;border-radius:20px;background:#111827;color:#f9fafb;text-align:center;box-shadow:0 24px 60px rgba(0,0,0,.45);transform:translateY(16px) scale(.97);transition:transform .25s cubic-bezier(.2,.8,.2,1);font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}',
      '.np-rate-overlay.is-open .np-rate-card{transform:none}',
      'html[data-theme="light"] .np-rate-card{background:#fff;color:#0f172a}',
      '.np-rate-close{position:absolute;top:8px;right:10px;width:36px;height:36px;border:0;border-radius:50%;background:transparent;color:inherit;font-size:24px;line-height:1;opacity:.6;cursor:pointer}',
      '.np-rate-close:hover{opacity:1}',
      '.np-rate-icon{width:52px;height:52px;margin:0 auto 10px;padding:12px;border-radius:50%;background:rgba(245,158,11,.15);color:#f59e0b}',
      '.np-rate-icon svg{width:100%;height:100%;fill:currentColor}',
      '.np-rate-title{margin:0 0 4px;font-size:1.2rem;font-weight:700}',
      '.np-rate-sub{margin:0 0 16px;font-size:.9rem;opacity:.7;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}',
      '.np-rate-stars{display:flex;justify-content:center;gap:6px}',
      '.np-rate-star{width:46px;height:46px;padding:4px;border:0;background:transparent;color:#4b5563;cursor:pointer;transition:transform .12s ease,color .12s ease;-webkit-tap-highlight-color:transparent}',
      'html[data-theme="light"] .np-rate-star{color:#cbd5e1}',
      '.np-rate-star svg{width:100%;height:100%;fill:currentColor}',
      '.np-rate-star.is-on{color:#f59e0b}',
      '.np-rate-star:hover{transform:scale(1.12)}',
      '.np-rate-star:active{transform:scale(.92)}',
      '.np-rate-label{min-height:22px;margin:8px 0 16px;font-size:.95rem;font-weight:600}',
      '.np-rate-actions{display:flex;gap:10px}',
      '.np-rate-btn{flex:1;height:44px;border-radius:12px;border:0;font:600 .95rem/1 inherit;font-family:inherit;cursor:pointer;transition:opacity .15s ease,transform .12s ease}',
      '.np-rate-btn:active{transform:scale(.97)}',
      '.np-rate-btn--ghost{background:rgba(148,163,184,.15);color:inherit}',
      '.np-rate-btn--primary{background:#f59e0b;color:#111827}',
      '.np-rate-btn--primary:disabled{opacity:.45;cursor:not-allowed}',
      '.np-rate-card.is-done .np-rate-star{pointer-events:none}',
      '@media (max-width:360px){.np-rate-card{padding:22px 14px 16px}.np-rate-star{width:40px;height:40px}}',
      '@media (max-height:420px){.np-rate-card{padding:14px 18px 12px}.np-rate-icon{display:none}.np-rate-sub{margin-bottom:8px}.np-rate-label{margin:4px 0 10px}}',
      '.np-toast{position:fixed;left:50%;bottom:84px;z-index:100001;max-width:90vw;padding:10px 16px;border-radius:10px;background:#111827;color:#fff;font:500 .9rem/1.3 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.3);transform:translate(-50%,20px);opacity:0;pointer-events:none;transition:opacity .2s ease,transform .2s ease}',
      '.np-toast.is-on{opacity:1;transform:translate(-50%,0)}'
    ].join('\n');

    var style = document.createElement('style');
    style.id = 'np-ratings-styles';
    style.textContent = css;
    document.head.appendChild(style);
  }

  window.NPRatings = {
    lectureKey: lectureKey,
    subjectKeyFromCard: subjectKeyFromCard,
    loadAllStats: loadAllStats,
    fetchStats: fetchStats,
    ratingCount: ratingCount,
    averageRating: averageRating,
    weightedRating: weightedRating,
    paint: paint,
    injectStyles: injectStyles,
    decorateLectureCards: decorateLectureCards,
    initSubjectLikes: initSubjectLikes,
    initPlayerRating: initPlayerRating
  };
})();
