// content.js — Injected into every page
// Scans for visible images and reports them to the popup

(function () {
  'use strict';

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    // Only accept messages from our own extension (no sender.tab = from extension page)
    // In content scripts sender is always the extension itself, so we validate the extensionId.
    if (sender.id !== chrome.runtime.id) return false;

    if (msg.action === 'scanImages') {
      const minSize = typeof msg.minSize === 'number' && msg.minSize > 0 ? msg.minSize : 50;
      const images  = scanVisibleImages(minSize);
      sendResponse({ images });
      return false;
    }

    if (msg.action === 'highlightImage') {
      // Validate src is a non-empty string before doing any DOM work
      if (typeof msg.src === 'string' && msg.src.length > 0 && msg.src.length < 2048) {
        highlightImage(msg.src);
      }
      sendResponse({ ok: true });
      return false;
    }
  });

  function scanVisibleImages(minSize) {
    const results = [];
    const seen    = new Set();

    // 1. <img> tags
    document.querySelectorAll('img').forEach(el => {
      const src = el.currentSrc || el.src;
      // Fix operator precedence bug: wrap data: check in parens
      if (!src || (src.startsWith('data:') && src.length < 200)) return;
      if (seen.has(src)) return;

      const rect       = el.getBoundingClientRect();
      const inViewport = rect.width > minSize && rect.height > minSize;
      const onPage     = rect.top < window.innerHeight * 3;

      if ((inViewport || onPage) && el.naturalWidth >= minSize) {
        seen.add(src);
        results.push({
          src,
          width:  el.naturalWidth  || Math.round(rect.width),
          height: el.naturalHeight || Math.round(rect.height),
          alt:    sanitizeAlt(el.alt),
          type:   'img'
        });
      }
    });

    // 2. CSS background images
    document.querySelectorAll('*').forEach(el => {
      const bg = window.getComputedStyle(el).backgroundImage;
      if (!bg || bg === 'none') return;

      const match = bg.match(/url\(["']?([^"')]+)["']?\)/);
      if (!match) return;

      const src = resolveUrl(match[1]);
      if (!src || seen.has(src)) return;

      const rect = el.getBoundingClientRect();
      if (rect.width >= minSize && rect.height >= minSize) {
        seen.add(src);
        results.push({
          src,
          width:  Math.round(rect.width),
          height: Math.round(rect.height),
          alt:    sanitizeAlt(el.getAttribute('aria-label') || el.title || ''),
          type:   'bg'
        });
      }
    });

    // 3. <picture> sources
    document.querySelectorAll('picture source').forEach(el => {
      const srcset = el.srcset;
      if (!srcset) return;
      const src = resolveUrl(srcset.split(',')[0].trim().split(' ')[0]);
      if (src && !seen.has(src)) {
        seen.add(src);
        results.push({ src, width: 0, height: 0, alt: '', type: 'picture' });
      }
    });

    return results.sort((a, b) => (b.width * b.height) - (a.width * a.height));
  }

  function resolveUrl(url) {
    try {
      const resolved  = new URL(url, document.baseURI).href;
      const { protocol } = new URL(resolved);
      // Only return http/https URLs — block data:, blob:, javascript:, etc from bg scan
      return (protocol === 'https:' || protocol === 'http:') ? resolved : null;
    } catch {
      return null;
    }
  }

  function highlightImage(src) {
    document.querySelectorAll('img').forEach(el => {
      if ((el.currentSrc || el.src) === src) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.style.outline       = '3px solid #6366f1';
        el.style.outlineOffset = '2px';
        setTimeout(() => {
          el.style.outline       = '';
          el.style.outlineOffset = '';
        }, 2000);
      }
    });
  }

  // Cap alt text length so it can never become an absurd filename
  function sanitizeAlt(str) {
    return String(str || '').substring(0, 80);
  }

})();
