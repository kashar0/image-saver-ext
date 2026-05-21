// background.js — Service Worker
// Handles download orchestration and format conversion

const ALLOWED_SCHEMES = ['https:', 'http:'];
const ALLOWED_FORMATS = ['original', 'jpg', 'jpeg', 'png', 'webp'];
const MAX_BATCH_SIZE = 50;
const MAX_CANVAS_DIMENSION = 8192;
const MAX_QUALITY = 1.0;
const MIN_QUALITY = 0.1;

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Only accept messages from our own extension pages (popup), never from web pages.
  // Messages originating from a tab (content scripts / web pages) have sender.tab defined.
  if (sender.tab) {
    sendResponse({ error: 'Unauthorized sender' });
    return false;
  }

  if (msg.action === 'downloadImage') {
    handleDownload(msg).then(sendResponse).catch(() => sendResponse({ error: 'Download failed' }));
    return true;
  }

  if (msg.action === 'downloadAll') {
    handleBatchDownload(msg).then(sendResponse).catch(() => sendResponse({ error: 'Batch download failed' }));
    return true;
  }
});

async function handleDownload({ url, filename, format, quality }) {
  if (!isAllowedUrl(url)) return { error: 'Invalid or disallowed URL' };

  const safeFormat   = ALLOWED_FORMATS.includes(format) ? format : 'original';
  const safeQuality  = Math.min(MAX_QUALITY, Math.max(MIN_QUALITY, Number(quality) || 0.92));
  const safeFilename = sanitizeFilename(filename || 'image');

  try {
    if (safeFormat === 'original') {
      const ext = getExtFromUrl(url);
      const id = await chrome.downloads.download({
        url,
        filename: `ImageHarvester/${safeFilename}.${ext}`,
        saveAs: false
      });
      return { success: true, downloadId: id };
    }

    const response = await fetch(url);
    if (!response.ok) throw new Error('Fetch failed');

    const blob = await response.blob();
    if (!blob.type.startsWith('image/')) return { error: 'Response is not an image' };

    const dataUrl   = await blobToDataUrl(blob);
    const converted = await convertImageFormat(dataUrl, safeFormat, safeQuality);
    const ext       = safeFormat === 'jpeg' ? 'jpg' : safeFormat;

    const id = await chrome.downloads.download({
      url: converted,
      filename: `ImageHarvester/${safeFilename}.${ext}`,
      saveAs: false
    });
    return { success: true, downloadId: id };

  } catch {
    return { error: 'Download failed' };
  }
}

async function handleBatchDownload({ images, format, quality }) {
  if (!Array.isArray(images)) return { error: 'Invalid images payload' };

  const batch   = images.slice(0, MAX_BATCH_SIZE);
  const results = [];

  for (let i = 0; i < batch.length; i++) {
    const img = batch[i];
    if (!isAllowedUrl(img?.src)) { results.push({ error: 'Skipped: invalid URL' }); continue; }

    const result = await handleDownload({
      url: img.src,
      filename: `image_${String(i + 1).padStart(3, '0')}`,
      format,
      quality
    });
    results.push(result);
    await sleep(120);
  }

  return { success: true, count: results.filter(r => r.success).length, total: batch.length };
}

async function convertImageFormat(dataUrl, format, quality) {
  const response    = await fetch(dataUrl);
  const blob        = await response.blob();
  const imageBitmap = await createImageBitmap(blob);

  // Clamp dimensions to avoid crashing the service worker on huge images
  const w = Math.min(imageBitmap.width,  MAX_CANVAS_DIMENSION);
  const h = Math.min(imageBitmap.height, MAX_CANVAS_DIMENSION);

  const canvas = new OffscreenCanvas(w, h);
  const ctx    = canvas.getContext('2d');
  ctx.drawImage(imageBitmap, 0, 0, w, h);

  const mimeType   = getMimeType(format);
  const outputBlob = await canvas.convertToBlob({ type: mimeType, quality });
  return blobToDataUrl(outputBlob);
}

function isAllowedUrl(url) {
  if (typeof url !== 'string' || !url) return false;
  try {
    const { protocol } = new URL(url);
    return ALLOWED_SCHEMES.includes(protocol);
  } catch {
    return false;
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader    = new FileReader();
    reader.onload  = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('FileReader failed'));
    reader.readAsDataURL(blob);
  });
}

function getMimeType(format) {
  const types = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
  return types[format] || 'image/png';
}

function getExtFromUrl(url) {
  try {
    const ext  = new URL(url).pathname.split('.').pop().toLowerCase().split('?')[0];
    const safe = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp'];
    return safe.includes(ext) ? ext : 'jpg';
  } catch {
    return 'jpg';
  }
}

function sanitizeFilename(name) {
  return String(name)
    .replace(/[^a-z0-9_\-]/gi, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^_+|_+$/g, '')
    .substring(0, 60) || 'image';
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
