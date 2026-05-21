// popup.js — Image Harvester UI Logic

let images        = [];
let selected      = new Set();
let currentFormat = 'original';
let minSize       = 50;
let quality       = 92;

// DOM refs
const scanBtn      = document.getElementById('scanBtn');
const imageGrid    = document.getElementById('imageGrid');
const emptyState   = document.getElementById('emptyState');
const countBadge   = document.getElementById('countBadge');
const selectAllBtn = document.getElementById('selectAllBtn');
const dlSelectedBtn= document.getElementById('dlSelectedBtn');
const qualityWrap  = document.getElementById('qualityWrap');
const qualitySlider= document.getElementById('qualitySlider');
const qualityVal   = document.getElementById('qualityVal');
const toast        = document.getElementById('toast');

// Format buttons
document.querySelectorAll('.fmt-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.fmt-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    currentFormat = btn.dataset.fmt;
    qualityWrap.style.display = ['jpg', 'webp'].includes(currentFormat) ? 'flex' : 'none';
  });
});

// Quality slider
qualitySlider.addEventListener('input', () => {
  quality = parseInt(qualitySlider.value, 10);
  qualityVal.textContent = quality + '%';
});

// Size filter buttons
document.querySelectorAll('.size-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.size-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    minSize = parseInt(btn.dataset.size, 10);
  });
});

// Scan button
scanBtn.addEventListener('click', async () => {
  scanBtn.disabled    = true;
  scanBtn.textContent = '⏳ Scanning…';
  showLoading();

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('No active tab');

    const response = await chrome.tabs.sendMessage(tab.id, { action: 'scanImages', minSize });
    images = Array.isArray(response?.images) ? response.images : [];
    selected.clear();
    renderGrid();
    updateBadge();
    updateFooter();
    if (images.length === 0) showEmpty('No images found matching your filter.');
  } catch {
    showEmpty('Could not scan this page. Try refreshing it.');
    showToast('Scan failed — reload the page and try again.', 'error');
  }

  scanBtn.disabled    = false;
  scanBtn.textContent = '🔍 Scan';
});

// Select All / Deselect All
selectAllBtn.addEventListener('click', () => {
  if (selected.size === images.length) {
    selected.clear();
    selectAllBtn.textContent = 'Select All';
  } else {
    images.forEach((_, i) => selected.add(i));
    selectAllBtn.textContent = 'Deselect All';
  }
  document.querySelectorAll('.img-card').forEach((card, i) => {
    card.classList.toggle('selected', selected.has(i));
    card.querySelector('.select-check').textContent = selected.has(i) ? '✓' : '';
  });
  updateFooter();
});

// Download selected
dlSelectedBtn.addEventListener('click', async () => {
  if (selected.size === 0) return;
  dlSelectedBtn.disabled    = true;
  dlSelectedBtn.textContent = '⏳ Downloading…';

  const toDownload = [...selected].map(i => images[i]);
  try {
    const response = await chrome.runtime.sendMessage({
      action:  'downloadAll',
      images:  toDownload,
      format:  currentFormat,
      quality: quality / 100
    });
    if (response?.error) throw new Error(response.error);
    showToast(`✅ Downloaded ${response.count} image${response.count !== 1 ? 's' : ''}!`, 'success');
  } catch {
    showToast('Download failed. Check permissions.', 'error');
  }

  dlSelectedBtn.disabled    = false;
  dlSelectedBtn.textContent = '⬇ Download Selected';
});

// Render image grid
function renderGrid() {
  if (images.length === 0) { showEmpty('No images found matching your filter.'); return; }

  // Clear safely — no innerHTML with external data
  while (imageGrid.firstChild) imageGrid.removeChild(imageGrid.firstChild);
  imageGrid.style.display = 'grid';
  emptyState.style.display = 'none';

  images.forEach((img, i) => {
    const card = document.createElement('div');
    card.className    = 'img-card';
    card.dataset.index = String(i);

    const thumb    = document.createElement('img');
    thumb.src      = img.src;
    // Use textContent for alt — never inject alt into innerHTML
    thumb.alt      = img.alt || 'image';
    thumb.loading  = 'lazy';
    thumb.onerror  = () => { thumb.removeAttribute('src'); card.style.background = 'rgba(255,255,255,0.04)'; };

    const sizeBadge = document.createElement('div');
    sizeBadge.className   = 'img-size-badge';
    // textContent only — never innerHTML for data from the page
    sizeBadge.textContent = (img.width && img.height) ? `${img.width}×${img.height}` : img.type;

    const check = document.createElement('div');
    check.className = 'select-check';

    const overlay = document.createElement('div');
    overlay.className = 'overlay';

    const dlBtn       = document.createElement('button');
    dlBtn.className   = 'overlay-dl';
    dlBtn.textContent = '⬇ Save';
    dlBtn.addEventListener('click', e => { e.stopPropagation(); downloadSingle(i); });

    const peekBtn       = document.createElement('button');
    peekBtn.className   = 'overlay-peek';
    peekBtn.textContent = '👁 Locate';
    peekBtn.addEventListener('click', e => { e.stopPropagation(); highlightOnPage(img.src); });

    overlay.appendChild(dlBtn);
    overlay.appendChild(peekBtn);
    card.appendChild(thumb);
    card.appendChild(sizeBadge);
    card.appendChild(check);
    card.appendChild(overlay);
    card.addEventListener('click', () => toggleSelect(i, card, check));
    imageGrid.appendChild(card);
  });
}

function toggleSelect(i, card, check) {
  if (selected.has(i)) {
    selected.delete(i);
    card.classList.remove('selected');
    check.textContent = '';
  } else {
    selected.add(i);
    card.classList.add('selected');
    check.textContent = '✓';
  }
  updateFooter();
  selectAllBtn.textContent = (selected.size === images.length) ? 'Deselect All' : 'Select All';
}

async function downloadSingle(i) {
  const img = images[i];
  if (!img) return;

  // Use index-based name if alt is empty; cap at 60 chars to match backend sanitizer
  const rawName = img.alt
    ? img.alt.replace(/\s+/g, '_').substring(0, 60)
    : `image_${i + 1}`;

  try {
    const res = await chrome.runtime.sendMessage({
      action:   'downloadImage',
      url:      img.src,
      filename: rawName,
      format:   currentFormat,
      quality:  quality / 100
    });
    if (res?.error) throw new Error(res.error);
    showToast('✅ Saved!', 'success');
  } catch {
    showToast('Save failed.', 'error');
  }
}

async function highlightOnPage(src) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    await chrome.tabs.sendMessage(tab.id, { action: 'highlightImage', src });
  } catch {
    // Non-critical — ignore silently
  }
}

// Safe loading state — no external strings, static markup only
function showLoading() {
  imageGrid.style.display   = 'none';
  emptyState.style.display  = 'flex';

  const spinner = document.createElement('div');
  spinner.className = 'spinner';
  const label   = document.createElement('span');
  label.textContent = 'Scanning images…';

  while (emptyState.firstChild) emptyState.removeChild(emptyState.firstChild);
  emptyState.appendChild(spinner);
  emptyState.appendChild(label);
}

// Safe empty state — message from a fixed allowlist, never from page data
function showEmpty(msg) {
  const SAFE_MESSAGES = {
    filter:  'No images found matching your filter.',
    scan:    'Press Scan to find images',
    error:   'Could not scan this page. Try refreshing it.'
  };
  // Resolve to a known-safe string — fall back to generic if unknown
  const safeMsg = Object.values(SAFE_MESSAGES).includes(msg) ? msg : 'No images found.';

  imageGrid.style.display  = 'none';
  emptyState.style.display = 'flex';

  const icon  = document.createElement('div');
  icon.className   = 'state-icon';
  icon.textContent = '🔍';
  const label = document.createElement('span');
  label.textContent = safeMsg;

  while (emptyState.firstChild) emptyState.removeChild(emptyState.firstChild);
  emptyState.appendChild(icon);
  emptyState.appendChild(label);
}

function updateBadge() {
  const n = images.length;
  countBadge.textContent = `${n} image${n !== 1 ? 's' : ''}`;
  countBadge.className   = n > 0 ? 'badge found' : 'badge';
}

function updateFooter() {
  const n = selected.size;
  dlSelectedBtn.disabled    = n === 0;
  dlSelectedBtn.textContent = n > 0
    ? `⬇ Download ${n} image${n !== 1 ? 's' : ''}`
    : '⬇ Download Selected';
}

let toastTimer;
function showToast(msg, type = '') {
  // Toast messages are always from our own code — safe to use textContent
  toast.textContent = msg;
  toast.className   = `toast show ${type}`.trim();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.className = 'toast'; }, 2500);
}

// Initialise empty state on load
showEmpty('Press Scan to find images');
