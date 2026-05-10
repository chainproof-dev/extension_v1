/**
 * HEIC to JPG — Popup
 * Tokyo Night themed, on-device HEIC conversion via WASM in a module Worker.
 */

const els = {
  app: document.getElementById('app'),
  emptyView: document.getElementById('emptyView'),
  queueWrap: document.getElementById('queueWrap'),
  dropzone: document.getElementById('dropzone'),
  fileInput: document.getElementById('fileInput'),
  filelist: document.getElementById('filelist'),
  queueCount: document.getElementById('queueCount'),
  queueLabel: document.getElementById('queueLabel'),
  queueSub: document.getElementById('queueSub'),
  clearBtn: document.getElementById('clearBtn'),
  addMoreBtn: document.getElementById('addMoreBtn'),
  downloadAllBtn: document.getElementById('downloadAllBtn'),
  downloadAllText: document.getElementById('downloadAllText'),
  themeToggle: document.getElementById('themeToggle'),
  qualityNum: document.getElementById('qualityNum'),
  modeBtns: document.querySelectorAll('.mode-btn'),
  tpl: document.getElementById('fileItemTpl'),
};

// ---------- State ----------
const state = {
  quality: 95,
  mode: 'maximum',
  files: new Map(),
  worker: null,
  jobs: new Map(),
  jobSeq: 0,
};

// ---------- Theme ----------
els.themeToggle.addEventListener('click', () => {
  const cur = document.documentElement.getAttribute('data-theme') || 'dark';
  const next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem('h2j.theme', next); } catch {}
});

// ---------- Quality mode ----------
try {
  const savedMode = localStorage.getItem('h2j.mode');
  if (savedMode === 'balanced' || savedMode === 'maximum') state.mode = savedMode;
} catch {}
applyMode(state.mode, false);

els.modeBtns.forEach((btn) => {
  btn.addEventListener('click', () => applyMode(btn.dataset.mode, true));
});

function applyMode(mode, persist) {
  state.mode = mode;
  state.quality = mode === 'balanced' ? 85 : 95;
  els.qualityNum.textContent = state.quality;
  els.modeBtns.forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  if (persist) { try { localStorage.setItem('h2j.mode', mode); } catch {} }
}

// ---------- Worker ----------
function getWorker() {
  if (state.worker) return state.worker;
  state.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  state.worker.onmessage = (e) => {
    const { id, type } = e.data;
    const job = state.jobs.get(id);
    if (!job) return;
    if (type === 'progress') job.onProgress?.(e.data.progress);
    else if (type === 'done') { state.jobs.delete(id); job.resolve(e.data.buffer); }
    else if (type === 'error') { state.jobs.delete(id); job.reject(new Error(e.data.error)); }
    else if (type === 'ready') { state.jobs.delete(id); job.resolve(); }
  };
  state.worker.onerror = (err) => console.error('Worker error', err);
  postJob({ type: 'warmup' }).catch((e) => console.warn('Warmup failed', e));
  return state.worker;
}

function postJob(message, transfers = [], onProgress) {
  const w = state.worker || getWorker();
  const id = ++state.jobSeq;
  return new Promise((resolve, reject) => {
    state.jobs.set(id, { resolve, reject, onProgress });
    w.postMessage({ id, ...message }, transfers);
  });
}

// ---------- File handling ----------
const HEIC_EXT = /\.(heic|heif)$/i;
function isHeic(file) {
  if (HEIC_EXT.test(file.name)) return true;
  const t = (file.type || '').toLowerCase();
  return t === 'image/heic' || t === 'image/heif' || t === 'image/heic-sequence' || t === 'image/heif-sequence';
}
function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}
function jpgName(name) {
  return name.replace(HEIC_EXT, '.jpg').replace(/\.(jpe?g)$/i, '.jpg') || (name + '.jpg');
}

function addFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  let added = 0, skipped = 0;
  for (const f of files) {
    if (!isHeic(f)) { skipped++; continue; }
    const id = crypto.randomUUID ? crypto.randomUUID() : String(Math.random());
    const item = { id, file: f, name: f.name, sizeIn: f.size, sizeOut: 0, status: 'queued', blobUrl: null, el: null, error: null };
    state.files.set(id, item);
    renderItem(item);
    added++;
  }
  if (added > 0) {
    els.emptyView.hidden = true;
    els.queueWrap.hidden = false;
    updateHeader();
    queueMicrotask(processQueue);
  } else if (skipped > 0) {
    flashDropzoneError('Only .heic / .heif files are supported');
  }
}

function flashDropzoneError(msg) {
  const t = els.dropzone.querySelector('.dz-title');
  const s = els.dropzone.querySelector('.dz-sub');
  const orig = t.textContent, sOrig = s.textContent;
  t.textContent = msg;
  t.style.color = 'var(--accent-coral)';
  s.textContent = 'Try selecting HEIC/HEIF files only';
  els.dropzone.style.borderColor = 'var(--accent-coral)';
  setTimeout(() => {
    t.textContent = orig; t.style.color = '';
    s.textContent = sOrig;
    els.dropzone.style.borderColor = '';
  }, 2400);
}

function renderItem(item) {
  const node = els.tpl.content.firstElementChild.cloneNode(true);
  node.dataset.id = item.id;
  const nameEl = node.querySelector('.file-name');
  nameEl.textContent = item.name;
  nameEl.title = item.name;
  node.querySelector('.file-meta').textContent = formatBytes(item.sizeIn) + ' · queued';
  node.querySelector('.remove-btn').addEventListener('click', () => removeItem(item.id));
  node.querySelector('.download-btn').addEventListener('click', () => downloadOne(item.id));
  els.filelist.appendChild(node);
  item.el = node;
}

function setItemStatus(item, status, metaText) {
  item.status = status;
  if (item.el) {
    item.el.dataset.status = status;
    if (metaText !== undefined) item.el.querySelector('.file-meta').textContent = metaText;
    const progress = item.el.querySelector('.progress');
    if (status === 'processing') {
      progress.hidden = false;
      progress.querySelector('.progress-bar').style.width = '40%';
    } else {
      progress.hidden = true;
    }
    item.el.querySelector('.download-btn').hidden = status !== 'done';
  }
  updateHeader();
}

function updateHeader() {
  const total = state.files.size;
  const done = [...state.files.values()].filter(f => f.status === 'done').length;
  const errors = [...state.files.values()].filter(f => f.status === 'error').length;
  const processing = [...state.files.values()].filter(f => f.status === 'processing').length;

  els.queueCount.textContent = total;
  els.queueLabel.textContent = ` ${total === 1 ? 'file' : 'files'}`;
  let sub;
  if (processing > 0) sub = `Converting… ${done}/${total}`;
  else if (done === total && total > 0) sub = errors > 0 ? `${done} converted · ${errors} failed` : 'All converted ✓';
  else if (errors > 0 && done + errors === total) sub = `${errors} failed`;
  else sub = `${done}/${total} converted`;
  els.queueSub.textContent = sub;

  els.downloadAllBtn.disabled = done === 0;
  els.downloadAllText.textContent = done > 1 ? `Download all (${done})` : 'Download all';
}

function removeItem(id) {
  const item = state.files.get(id);
  if (!item) return;
  if (item.blobUrl) URL.revokeObjectURL(item.blobUrl);
  item.el?.remove();
  state.files.delete(id);
  if (state.files.size === 0) {
    els.queueWrap.hidden = true;
    els.emptyView.hidden = false;
  }
  updateHeader();
}

els.clearBtn.addEventListener('click', () => {
  for (const item of state.files.values()) if (item.blobUrl) URL.revokeObjectURL(item.blobUrl);
  state.files.clear();
  els.filelist.innerHTML = '';
  els.queueWrap.hidden = true;
  els.emptyView.hidden = false;
  updateHeader();
});

els.addMoreBtn.addEventListener('click', () => els.fileInput.click());

// ---------- Conversion queue ----------
let processing = false;
async function processQueue() {
  if (processing) return;
  processing = true;
  try {
    for (const item of state.files.values()) {
      if (item.status !== 'queued') continue;
      await processOne(item);
    }
  } finally { processing = false; }
}

async function processOne(item) {
  setItemStatus(item, 'processing', formatBytes(item.sizeIn) + ' · converting…');
  try {
    const buffer = await item.file.arrayBuffer();
    const out = await postJob(
      { type: 'convert', data: { buffer, quality: state.quality, fastMode: false } },
      [buffer],
      (p) => {
        const bar = item.el?.querySelector('.progress-bar');
        if (bar) bar.style.width = Math.max(40, p) + '%';
      }
    );
    const blob = new Blob([out], { type: 'image/jpeg' });
    item.blobUrl = URL.createObjectURL(blob);
    item.sizeOut = blob.size;
    try {
      const thumb = item.el?.querySelector('.file-thumb');
      if (thumb) {
        thumb.innerHTML = '';
        const img = document.createElement('img');
        img.src = item.blobUrl; img.alt = '';
        thumb.appendChild(img);
      }
    } catch {}
    const saved = item.sizeIn > 0 ? Math.max(0, Math.round((1 - item.sizeOut / item.sizeIn) * 100)) : 0;
    const meta = saved > 0
      ? `${formatBytes(item.sizeOut)} · −${saved}%`
      : `${formatBytes(item.sizeOut)} · ready`;
    setItemStatus(item, 'done', meta);
  } catch (err) {
    item.error = err?.message || String(err);
    setItemStatus(item, 'error', truncate(item.error, 60));
  }
}
function truncate(s, n) { return s.length > n ? s.slice(0, n - 1) + '…' : s; }

// ---------- Downloads ----------
function downloadOne(id) {
  const item = state.files.get(id);
  if (!item || !item.blobUrl) return;
  triggerDownload(item.blobUrl, jpgName(item.name));
}
function triggerDownload(url, filename) {
  if (typeof chrome !== 'undefined' && chrome.downloads?.download) {
    chrome.downloads.download({ url, filename, saveAs: false }, () => {
      if (chrome.runtime.lastError) anchorDownload(url, filename);
    });
  } else anchorDownload(url, filename);
}
function anchorDownload(url, filename) {
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
}

els.downloadAllBtn.addEventListener('click', () => {
  for (const item of state.files.values()) if (item.status === 'done') downloadOne(item.id);
});

// ---------- Drop zone ----------
els.dropzone.addEventListener('click', () => els.fileInput.click());
els.dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); els.fileInput.click(); }
});
els.fileInput.addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });

['dragenter', 'dragover'].forEach(ev => {
  document.addEventListener(ev, (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    els.dropzone.classList.add('is-dragover');
  });
});
['dragleave', 'drop'].forEach(ev => {
  document.addEventListener(ev, (e) => {
    e.preventDefault();
    if (ev === 'dragleave' && e.relatedTarget) return;
    els.dropzone.classList.remove('is-dragover');
  });
});
document.addEventListener('drop', (e) => {
  if (!e.dataTransfer?.files?.length) return;
  e.preventDefault();
  addFiles(e.dataTransfer.files);
});
function hasFiles(e) {
  return e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
}

// Pre-warm worker
getWorker();
