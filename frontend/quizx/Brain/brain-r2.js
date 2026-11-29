/* ============================================================================
 * brain-r2.js - Single place that decides WHERE Brain question-bank JSON
 * files are downloaded from (Cloudflare R2).
 *
 * The rest of the app keeps using the SAME relative paths it always used,
 * e.g. "./NEET SS/NEET_SS_-_Medical_Group/neurology.json". Those strings are
 * still used for bookmarks, saved progress keys, results, etc. (so nothing
 * that users already saved breaks). Only at the moment of downloading is the
 * relative path turned into an R2 URL by brainDataUrl().
 *
 * file-manifest.json and website_metadata.json are still loaded from the
 * website itself (they are small and deployed with the Pages build).
 *
 * NEVER put R2 access keys / API tokens here. Public read only.
 * ==========================================================================*/
(function (global) {
  'use strict';

  // ── CONFIG ────────────────────────────────────────────────────────────────
  // Main public URL of the R2 bucket "brain-questions" (custom domain).
  var R2_BASE_URL = 'https://questions.afrahtafreeh.site';

  // Backup URL of the SAME bucket (R2 public dev URL). Used only when the
  // custom domain cannot be reached (network/DNS error or 5xx). Set to '' to
  // disable. It never falls back to the old Cloudflare Pages copy.
  var R2_FALLBACK_BASE_URL = 'https://pub-b7373c039b1244c58ff46adb4a100c94.r2.dev';

  // ──────────────────────────────────────────────────────────────────────────

  function trimBase(url) {
    return String(url || '').trim().replace(/\/+$/, '');
  }

  function safeDecode(segment) {
    // Avoid double-encoding if a segment was already encoded ("NEET%20SS").
    try { return decodeURIComponent(segment); } catch (e) { return segment; }
  }

  function isAbsoluteUrl(path) {
    return /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(path) || /^(?:data|blob):/i.test(path);
  }

  /**
   * "./NEET SS/NEET_SS_-_Medical_Group/neurology.json"
   * -> "NEET%20SS/NEET_SS_-_Medical_Group/neurology.json"
   * Each folder/file name is encoded; "/" separators are kept; empty and "."
   * segments are dropped, so there are never double slashes.
   */
  function encodeBrainPath(relativePath) {
    var clean = String(relativePath == null ? '' : relativePath).trim()
      .replace(/\\/g, '/')
      .split('#')[0]
      // Paths saved as full site paths ("/quizx/Brain/...") are made relative.
      .replace(/^\/+/, '')
      .replace(/^(?:dist\/)?quizx\/Brain\//i, '');

    return clean.split('/')
      .filter(function (seg) { return seg !== '' && seg !== '.'; })
      .map(function (seg) { return encodeURIComponent(safeDecode(seg)); })
      .join('/');
  }

  function buildUrl(base, relativePath) {
    var b = trimBase(base);
    var p = encodeBrainPath(relativePath);
    if (!b) return p;
    return p ? b + '/' + p : b + '/';
  }

  /** Relative Brain path -> full R2 URL (absolute URLs are returned as-is). */
  function brainDataUrl(relativePath) {
    var raw = String(relativePath == null ? '' : relativePath).trim();
    if (!raw) return '';
    if (isAbsoluteUrl(raw)) return raw;
    try {
      return buildUrl(R2_BASE_URL, raw);
    } catch (e) {
      console.error('[brain-r2] Could not build URL for', relativePath, e);
      return '';
    }
  }

  /**
   * Same JSON parsing as response.json(), but also repairs the small syntax
   * slip found in some article files ("title": "x" "type": "article" with the
   * comma missing). The file content itself is not changed.
   */
  function brainParseJson(text) {
    try {
      return JSON.parse(text);
    } catch (err) {
      var repaired = String(text).replace(
        /("title"\s*:\s*"(?:[^"\\]|\\.)*")(\s*[\r\n]\s*")/,
        '$1,$2'
      );
      if (repaired !== text) {
        try { return JSON.parse(repaired); } catch (e2) { /* fall through */ }
      }
      throw err;
    }
  }

  function withTolerantJson(response) {
    try {
      response.json = function () {
        return response.text().then(brainParseJson);
      };
    } catch (e) { /* keep native json() */ }
    return response;
  }

  /**
   * fetch() replacement for question-bank files.
   * Usage is identical to fetch(relativePath, options).
   */
  function brainFetch(relativePath, options) {
    var primary = brainDataUrl(relativePath);
    if (!primary) {
      return Promise.reject(new Error('[brain-r2] Invalid question-bank path: ' + relativePath));
    }

    var raw = String(relativePath).trim();
    var fallback = (!isAbsoluteUrl(raw) && trimBase(R2_FALLBACK_BASE_URL))
      ? buildUrl(R2_FALLBACK_BASE_URL, raw)
      : '';

    function tryFallback(reason) {
      if (!fallback || fallback === primary) {
        return reason instanceof Response ? reason : Promise.reject(reason);
      }
      console.warn('[brain-r2] Primary R2 URL failed, trying R2 dev URL:', primary);
      return fetch(fallback, options).then(withTolerantJson);
    }

    return fetch(primary, options).then(function (res) {
      if (res.status >= 500) return tryFallback(res);
      return withTolerantJson(res);
    }, function (networkError) {
      return tryFallback(networkError);
    });
  }

  /** Convenience: fetch + parse JSON (throws on HTTP errors). */
  function brainFetchJson(relativePath, options) {
    return brainFetch(relativePath, options).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status + ' for ' + relativePath);
      return res.json();
    });
  }

  global.BRAIN_R2_BASE_URL = trimBase(R2_BASE_URL);
  global.BRAIN_R2_FALLBACK_BASE_URL = trimBase(R2_FALLBACK_BASE_URL);
  global.brainDataUrl = brainDataUrl;
  global.brainFetch = brainFetch;
  global.brainFetchJson = brainFetchJson;
  global.brainParseJson = brainParseJson;
})(typeof window !== 'undefined' ? window : this);
