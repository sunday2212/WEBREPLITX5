// ============================================================================
// Quiz Game - Configuration
// Fill in your Supabase project details below. Until you do, the game runs in
// DEMO MODE (single machine + 3 simulated players) so you can try it instantly.
// ============================================================================

export const CONFIG = {
  // --- Supabase (from your supabase-config.js) ---
  SUPABASE_URL: 'https://txhxgmryxsebqfxoocos.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_Rp_naWKL3nPS-6nlOx1LHw_40Rc4T1M',

  // --- Game room ---
  ROOM_ID: 'main',           // change to run multiple independent rooms
  ROUND_SECONDS: 60,         // answering window
  RESULTS_SECONDS: 8,        // how long the results popup stays before next turn
  BASE_POINTS: 99,           // max points for an instant correct answer
  MIN_CORRECT_POINTS: 1,     // floor points for a correct (but slow) answer
  SETTER_BONUS: 0,           // points the question setter gets per round

  // --- AI (question auto-generate) ---
  // Groq is the default. Existing keys for the other providers remain available and are
  // never overwritten unless the user explicitly saves a new Groq key.
  DEFAULT_AI_PROVIDER: 'groq',   // 'groq' | 'openai' | 'gemini'

  // --- File-based Question Bank / Bookmarks ---
  // Your bookmarks + question bank are JSON files served from your domain.
  // Base URL where those JSON files live. Empty = same origin as this page
  // (e.g. https://yourdomain.com/). file_path from quiz_bookmarks is resolved
  // relative to this. Set it if your JSONs live under a sub-path or CDN.
  // Question JSON files are served from Cloudflare R2. The URL is read from
// ../Brain/brain-r2.js (single place to change it); the literal is a fallback.
QUESTION_FILE_BASE: ((typeof globalThis !== 'undefined' && globalThis.BRAIN_R2_BASE_URL) || 'https://questions.afrahtafreeh.site') + '/',
  // URL of your file manifest / website metadata JSON that lists the question
  // bank folders + files (used to build the "Question Bank Folder" dropdown).
  // Leave empty to hide that source until configured.
  MANIFEST_URL: '/quizx/Brain/file-manifest.json',

};

// Keep every correct-answer award to one or two digits. Faster answers score
// closer to 99, while a correct answer at the end of the timer still earns 1.
export function calculateCorrectPoints(answeredAt, endTs) {
  const remaining = Math.max(0, Number(endTs || 0) - Number(answeredAt || 0));
  const roundMs = CONFIG.ROUND_SECONDS * 1000;
  const speed = roundMs ? Math.min(1, remaining / roundMs) : 0;
  return Math.max(
    CONFIG.MIN_CORRECT_POINTS,
    Math.min(CONFIG.BASE_POINTS,
      Math.round(CONFIG.MIN_CORRECT_POINTS
        + (CONFIG.BASE_POINTS - CONFIG.MIN_CORRECT_POINTS) * speed))
  );
}

export function isSupabaseConfigured() {
  return (
    !!CONFIG.SUPABASE_URL &&
    !CONFIG.SUPABASE_URL.includes('YOUR_') &&
    !!CONFIG.SUPABASE_ANON_KEY &&
    !CONFIG.SUPABASE_ANON_KEY.includes('YOUR_')
  );
}

export const DEMO_MODE =
  (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('demo'))
  || !isSupabaseConfigured();
