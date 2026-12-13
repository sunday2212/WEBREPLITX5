/* ════════════════════════════════════════════════════════════════════
   qbank-tracker.js — records every answered Q-Bank question to Supabase
   (table public.qbank_attempts) for the "Your Daily Goal" dashboard.

   • Only works when the user is signed in (nothing is tracked otherwise).
   • Measures time spent per question.
   • Failed inserts (offline etc.) are queued in localStorage and retried.
   ════════════════════════════════════════════════════════════════════ */
(function () {
  const PENDING_KEY = 'qb_pending_attempts';

  let _sb = null, _uid = null;
  let _curIdx = -1, _curStart = 0, _spent = {};

  function client() {
    if (_sb) return _sb;
    if (window._supabase) { _sb = window._supabase; return _sb; }
    try {
      if (window.supabase && window.SUPABASE_URL && window.SUPABASE_KEY) {
        _sb = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_KEY);
      }
    } catch (e) { _sb = null; }
    return _sb;
  }

  async function userId() {
    if (_uid) return _uid;
    const c = client();
    if (!c) return null;
    try {
      const { data } = await c.auth.getSession();
      _uid = data && data.session ? data.session.user.id : null;
    } catch (e) { _uid = null; }
    return _uid;
  }

  // Call every time a question is shown
  function enter(i) {
    const now = Date.now();
    if (_curIdx >= 0) _spent[_curIdx] = (_spent[_curIdx] || 0) + (now - _curStart);
    _curIdx = i;
    _curStart = now;
  }

  function timeOf(i) {
    let ms = _spent[i] || 0;
    if (i === _curIdx) ms += Date.now() - _curStart;
    return Math.max(0, Math.min(3600, Math.round(ms / 1000)));
  }

  function reset() {
    _curIdx = -1;
    _curStart = 0;
    _spent = {};
  }

  function platformOf(filePath) {
    const p = String(filePath || '').replace(/^\.\//, '').split('/');
    return (p.length > 1 ? p[0] : '') || 'Other';
  }

  function topicOf(filePath) {
    const p = String(filePath || '').split('/');
    return (p[p.length - 1] || '').replace(/\.json$/i, '').replace(/_/g, ' ') || null;
  }

  function readPending() {
    try { return JSON.parse(localStorage.getItem(PENDING_KEY) || '[]'); }
    catch (e) { return []; }
  }

  function writePending(rows) {
    try { localStorage.setItem(PENDING_KEY, JSON.stringify(rows.slice(-2000))); }
    catch (e) {}
  }

  /* items: [{ mode:'normal'|'test', isCorrect:bool, marks:int|null,
              timeSec:int, filePath:string, questionIndex:int,
              platform?:string, topic?:string }] */
  async function record(items) {
    if (!items || !items.length) return;
    const uid = await userId();
    if (!uid) return; // not signed in → not tracked

    const now = new Date().toISOString();
    const rows = items.map(it => ({
      user_id: uid,
      answered_at: now,
      mode: it.mode === 'test' ? 'test' : 'normal',
      is_correct: !!it.isCorrect,
      marks: it.mode === 'test'
        ? (it.marks == null ? (it.isCorrect ? 4 : -1) : it.marks)
        : null,
      time_spent_sec: Math.max(0, Math.min(3600, parseInt(it.timeSec, 10) || 0)),
      platform: (it.platform || platformOf(it.filePath)).slice(0, 120),
      topic: (it.topic || topicOf(it.filePath) || '').slice(0, 200) || null,
      file_path: it.filePath ? String(it.filePath).slice(0, 500) : null,
      question_index: Number.isInteger(it.questionIndex) ? it.questionIndex : null
    }));

    const pending = readPending().filter(r => r.user_id === uid);
    const all = pending.concat(rows);

    try {
      const { error } = await client().from('qbank_attempts').insert(all);
      if (error) throw error;
      writePending(readPending().filter(r => r.user_id !== uid));
    } catch (e) {
      writePending(readPending().filter(r => r.user_id !== uid).concat(all));
    }
  }

  async function flush() {
    const uid = await userId();
    if (!uid) return;
    const mine = readPending().filter(r => r.user_id === uid);
    if (!mine.length) return;
    try {
      const { error } = await client().from('qbank_attempts').insert(mine);
      if (!error) writePending(readPending().filter(r => r.user_id !== uid));
    } catch (e) {}
  }

  window.QBTrack = { enter, timeOf, reset, record, flush, platformOf, topicOf };

  window.addEventListener('load', () => setTimeout(flush, 4000));
})();
