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

  /* ==========================================================================
   * IMAGE + REFERENCE HELPERS (NEET SS / Some New Q banks question format)
   * Only changes how questions are DISPLAYED; the JSON data is not modified.
   * Images that fail to load are hidden - no broken icon and no URL is shown.
   * ========================================================================*/

  var ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/g;

  function escAttr(s) {
    return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;')
      .replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /** Clean one image URL; relative paths are resolved next to the JSON file on R2. */
  function brainImageUrl(src, jsonPath) {
    if (typeof src !== 'string') return '';
    var s = src.replace(ZERO_WIDTH, '').trim().replace(/^['"]+|['"]+$/g, '').trim();
    if (!s) return '';
    if (/^data:image\//i.test(s) || /^blob:/i.test(s)) return s;
    var compact = s.replace(/\s+/g, '');
    // "https:/ / host/x.jpg" -> "https://host/x.jpg"
    if (/^https?:\/+/i.test(compact)) return compact.replace(/^(https?):\/+/i, '$1://');
    if (/^\/\//.test(compact)) return 'https:' + compact;
    // Relative path (e.g. "explanation_images/exp_1.png") -> same folder as the JSON on R2
    var dir = String(jsonPath || '').replace(/\\/g, '/').split('/').slice(0, -1).join('/');
    return brainDataUrl((dir ? dir + '/' : '') + s);
  }

  function imgTag(url, alt) {
    return '<img src="' + escAttr(url) + '" alt="" data-alt="' + escAttr(alt) + '" loading="lazy" ' +
      'referrerpolicy="no-referrer" onerror="this.style.display=\'none\'">';
  }

  /** List of image URLs -> HTML (skips empty, duplicate and already-present images). */
  function brainImagesHtml(list, jsonPath, existingHtml, alt) {
    if (!list) return '';
    if (!Array.isArray(list)) list = [list];
    var seen = {}, out = [];
    list.forEach(function (raw) {
      var url = brainImageUrl(raw, jsonPath);
      if (!url || seen[url]) return;
      seen[url] = true;
      if (existingHtml && url.indexOf('data:') !== 0 && existingHtml.indexOf(url) !== -1) return;
      out.push(imgTag(url, alt || 'Image'));
    });
    return out.length ? '<div class="brain-img-gallery">' + out.join('') + '</div>' : '';
  }

  /** "&lt; img src=&quot;...&quot;&gt;" (escaped tag, often with hidden characters) -> real <img>. */
  function brainFixEscapedImages(html) {
    if (typeof html !== 'string' || html.indexOf('&lt;') === -1) return html || '';

    function toImg(whole, inner) {
      var clean = inner.replace(ZERO_WIDTH, '').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
      if (!/^\s*img\b/i.test(clean)) return whole;
      var m = clean.match(/src\s*=\s*["']([^"']+)["']/i) ||
              clean.match(/src\s*=\s*["']?([^\s>"']+)/i);
      if (!m) return ''; // broken tag: hide it
      var url = brainImageUrl(m[1], '');
      return url ? imgTag(url, 'Question image') : '';
    }

    return html
      .replace(/&lt;([\s\S]{0,1500}?)&gt;/g, toImg)
      // tag cut off at the end of the text (no closing "&gt;")
      .replace(/&lt;((?:(?!&lt;|&gt;)[\s\S]){0,1500})$/, toImg);
  }

  /** Image URLs written as plain text (not inside a tag) -> <img>, so the raw link is never shown. */
  var BARE_IMG_URL = /(^|[^"=(\w\/])(https?:\/\/[^\s"<>]+?\.(?:jpe?g|png|gif|webp|svg|bmp)(?:\?[^\s"'<>]*)?)(?=$|[\s<"')\],.;])/gi;

  // Left-over pieces of a broken <img> tag shown as text, e.g.
  //   img class="w-100" style="..." src="https://x/y.png"&gt;
  var BROKEN_IMG_SRC = /\bsrc\s*=\s*["']?\s*(https?:\/\/[^"'\s<>]+?)["']?(?=[\s\/]|&gt;|$)[^<]*?(?:&gt;|$)/i;

  function fixBrokenImgText(part) {
    var done = '', rest = part, guard = 0, m;
    while ((m = BROKEN_IMG_SRC.exec(rest)) && guard++ < 20) {
      var before = rest.slice(0, m.index);
      // cut the broken attributes that come before src= (img ..., alt text", class="...")
      var cut = before.search(/(?:^|\s)img\s[\s\S]*$/i);
      if (cut === -1) cut = before.search(/["']\s*[\w:-]+\s*=\s*["'][\s\S]*$/);
      if (cut === -1) cut = before.search(/\s[\w:-]+\s*=\s*["'][\s\S]*$/);
      if (cut === -1) cut = before.length;
      done += before.slice(0, cut) + imgTag(brainImageUrl(m[1], ''), 'Image');
      rest = rest.slice(m.index + m[0].length);
    }
    return done + rest;
  }

  function brainBareImageUrls(html) {
    if (typeof html !== 'string' || html.indexOf('http') === -1) return html || '';
    // only touch the text between tags, never real tag attributes
    return html.split(/(<[^>]*>)/).map(function (part) {
      if (!part || part.charAt(0) === '<') return part;
      if (/\bsrc\s*=/i.test(part)) part = fixBrokenImgText(part);
      return part.split(/(<[^>]*>)/).map(function (p) {
        if (!p || p.charAt(0) === '<') return p;
        return p.replace(BARE_IMG_URL, function (all, pre, url) {
          return pre + imgTag(brainImageUrl(url, ''), 'Image');
        });
      }).join('');
    }).join('');
  }

  // Tiny parser for Python-style literals: [{'image': '...', 'text': "..."}]
  function parsePyLiteral(s, i) {
    function ws() { while (i < s.length && /\s/.test(s[i])) i++; }
    function str() {
      var q = s[i++], out = '';
      while (i < s.length && s[i] !== q) {
        if (s[i] === '\\' && i + 1 < s.length) {
          var c = s[i + 1]; i += 2;
          if (c === 'n') out += '\n';
          else if (c === 't') out += '\t';
          else if (c === 'r') out += '';
          else if (c === 'x') { out += String.fromCharCode(parseInt(s.substr(i, 2), 16)); i += 2; }
          else if (c === 'u') { out += String.fromCharCode(parseInt(s.substr(i, 4), 16)); i += 4; }
          else out += c;
        } else out += s[i++];
      }
      if (s[i] !== q) throw new Error('unterminated string');
      i++; return out;
    }
    function val() {
      ws(); var c = s[i];
      if (c === "'" || c === '"') return str();
      if (c === '[') {
        i++; var arr = []; ws();
        if (s[i] === ']') { i++; return arr; }
        while (true) {
          arr.push(val()); ws();
          if (s[i] === ',') { i++; ws(); if (s[i] === ']') { i++; return arr; } continue; }
          if (s[i] === ']') { i++; return arr; }
          throw new Error('bad list');
        }
      }
      if (c === '{') {
        i++; var obj = {}; ws();
        if (s[i] === '}') { i++; return obj; }
        while (true) {
          ws(); var k = val(); ws();
          if (s[i] !== ':') throw new Error('bad dict');
          i++; obj[k] = val(); ws();
          if (s[i] === ',') { i++; ws(); if (s[i] === '}') { i++; return obj; } continue; }
          if (s[i] === '}') { i++; return obj; }
          throw new Error('bad dict');
        }
      }
      var m = s.slice(i).match(/^(None|True|False|-?\d+(?:\.\d+)?)/);
      if (m) {
        i += m[0].length;
        return m[0] === 'None' ? null : m[0] === 'True' ? true : m[0] === 'False' ? false : Number(m[0]);
      }
      throw new Error('bad value');
    }
    var v = val();
    return { value: v, end: i };
  }

  /** "Reference: [{'image':..,'heroImage':..,'text':..}]" -> book cards with cover image. */
  function brainRenderReferences(html) {
    if (typeof html !== 'string' || (html.indexOf("[{'") === -1 && html.indexOf('[{"') === -1)) return html || '';
    var out = '', pos = 0, re = /\[\s*\{\s*['"](?:image|heroImage|text)['"]\s*:/g, m;
    while ((m = re.exec(html))) {
      var parsed;
      try { parsed = parsePyLiteral(html, m.index); } catch (e) { continue; }
      if (!Array.isArray(parsed.value)) continue;
      var cards = parsed.value.map(function (ref) {
        if (!ref || typeof ref !== 'object') return '';
        var img = brainImageUrl(ref.image || ref.heroImage || '', '');
        return '<div class="brain-ref-card" style="display:flex;gap:0.75rem;align-items:center;margin:0.5rem 0;">' +
          (img ? '<img src="' + escAttr(img) + '" alt="" loading="lazy" referrerpolicy="no-referrer" ' +
                 'style="width:56px;max-width:56px;height:auto;margin:0;border-radius:4px;flex-shrink:0;" ' +
                 'onerror="this.style.display=\'none\'">' : '') +
          '<div>' + (ref.text || '') + '</div></div>';
      }).join('');
      out += html.slice(pos, m.index) + '<div class="brain-ref-list">' + cards + '</div>';
      pos = parsed.end;
      re.lastIndex = parsed.end;
    }
    return out + html.slice(pos);
  }

  /** Question HTML = text + all question images. */
  function brainQuestionHtml(q, jsonPath) {
    var text = brainBareImageUrls(brainFixEscapedImages(q.text || q.raw_text || ''));
    return text + brainImagesHtml(q.question_images, jsonPath, text, 'Question image');
  }

  /** Explanation HTML = text + all explanation images (before "Reference:") + reference cards. */
  function brainExplanationHtml(q, jsonPath) {
    var expl = brainBareImageUrls(brainRenderReferences(brainFixEscapedImages(q.explanation || '')));
    var imgs = brainImagesHtml(q.explanation_images, jsonPath, expl, 'Explanation image');
    if (!imgs) return expl;
    var refAt = expl.search(/<strong>\s*Reference\s*:?\s*<\/strong>/i);
    return refAt === -1 ? expl + imgs : expl.slice(0, refAt) + imgs + expl.slice(refAt);
  }

  global.brainImageUrl = brainImageUrl;
  global.brainImagesHtml = brainImagesHtml;
  global.brainFixEscapedImages = brainFixEscapedImages;
  global.brainBareImageUrls = brainBareImageUrls;
  global.brainRenderReferences = brainRenderReferences;
  global.brainQuestionHtml = brainQuestionHtml;
  global.brainExplanationHtml = brainExplanationHtml;
  global.BRAIN_R2_BASE_URL = trimBase(R2_BASE_URL);
  global.BRAIN_R2_FALLBACK_BASE_URL = trimBase(R2_FALLBACK_BASE_URL);
  global.brainDataUrl = brainDataUrl;
  global.brainFetch = brainFetch;
  global.brainFetchJson = brainFetchJson;
  global.brainParseJson = brainParseJson;
})(typeof window !== 'undefined' ? window : this);
