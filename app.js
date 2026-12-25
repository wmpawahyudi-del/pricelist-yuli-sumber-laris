/* ==========================================================================
   Pricelist Storefront & Protected Admin Panel
   ========================================================================== */

const STORAGE_KEYS = {
  LOCAL_DATA: 'ysl_pricelist_override_v1',
  PIN_HASH: 'ysl_admin_pin_hash_v1',
  GH_CONFIG: 'ysl_gh_publish_cfg_v1'
};

// Default PIN: "123456" (SHA-256)
const DEFAULT_PIN_HASH = '8d969eef6ecad3c29a3a629280e686cf0c3f5d5a86aff3ca12020c923adc6c92';

const state = {
  liveData: null,
  activeData: null,
  isLocalPreview: false,
  viewMode: 'grid', // 'grid' | 'table'
  filters: {
    search: '',
    category: 'ALL',
    priceRange: 'ALL',
    warranty: 'ALL',
    promoOnly: false,
    sort: 'DEFAULT'
  },
  // Tracks selected SKU id per model group key ("Kategori::Model")
  selectedSkuByGroup: {},
  // Admin state
  adminUnlocked: false,
  pendingUploadData: null
};

/* ==========================================================================
   Utilities
   ========================================================================== */
function formatRupiah(num) {
  if (!Number.isFinite(num)) return 'Rp 0';
  return 'Rp ' + num.toLocaleString('id-ID');
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeText(str) {
  return String(str ?? '').toLowerCase().trim();
}

function isOfficialWarranty(garansi) {
  const g = normalizeText(garansi);
  if (!g) return false;
  if (g.includes('internasional') || g.includes('inter ')) return false;
  return g.includes('resmi') || g.includes('ibox') || g.includes('sein') || g.includes('tam') || g.includes('garansi');
}

function isInternationalWarranty(garansi) {
  const g = normalizeText(garansi);
  return g.includes('internasional') || g.includes('inter');
}

function getColorHex(colorName) {
  const c = normalizeText(colorName);
  if (!c || c.includes('all')) return 'linear-gradient(135deg, #3b82f6, #ec4899, #f59e0b)';
  if (c.includes('burgundy') || c.includes('wine') || c.includes('maroon')) return '#7f1d1d';
  if (c.includes('glacier') || c.includes('ice') || c.includes('sky')) return '#bae6fd';
  if (c.includes('black') || c.includes('hitam') || c.includes('midnight') || c.includes('graphite')) return '#1e293b';
  if (c.includes('white') || c.includes('putih') || c.includes('starlight') || c.includes('cream')) return '#f8fafc';
  if (c.includes('silver') || c.includes('grey') || c.includes('gray') || c.includes('titanium')) return '#94a3b8';
  if (c.includes('gold') || c.includes('desert') || c.includes('sand')) return '#d97706';
  if (c.includes('blue') || c.includes('biru') || c.includes('navy') || c.includes('teal')) return '#2563eb';
  if (c.includes('green') || c.includes('hijau') || c.includes('mint') || c.includes('sage')) return '#10b981';
  if (c.includes('pink') || c.includes('rose') || c.includes('lavender') || c.includes('purple')) return '#ec4899';
  if (c.includes('orange') || c.includes('coral') || c.includes('peach')) return '#f97316';
  if (c.includes('yellow') || c.includes('kuning')) return '#eab308';
  return '#cbd5e1';
}

let toastTimer = null;
function showToast(message) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.add('hidden');
  }, 2400);
}

async function sha256Hex(text) {
  if (window.crypto && window.crypto.subtle) {
    const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  // Fallback simple hash if crypto.subtle unavailable
  let h = 0;
  for (let i = 0; i < text.length; i++) {
    h = ((h << 5) - h) + text.charCodeAt(i);
    h |= 0;
  }
  return 'fallback_' + h.toString(16);
}

async function copyProductInfo(sku) {
  const parts = [sku.model];
  if (sku.varian) parts.push(sku.varian);
  if (sku.warna) parts.push(`(${sku.warna})`);
  let text = parts.join(' ');
  if (sku.garansi) text += ` — ${sku.garansi}`;
  text += `: ${formatRupiah(sku.harga)}`;
  if (sku.keterangan) text += ` [${sku.keterangan}]`;

  try {
    await navigator.clipboard.writeText(text);
    showToast('Info produk disalin ke clipboard');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    showToast('Info produk disalin');
  }
}

/* ==========================================================================
   Data Initialization
   ========================================================================== */
async function loadCatalogData() {
  try {
    const res = await fetch(`./data/pricelist.json?t=${Date.now()}`);
    if (!res.ok) throw new Error('Gagal memuat pricelist.json');
    state.liveData = await res.json();
  } catch (err) {
    console.error(err);
    state.liveData = {
      meta: { storeName: 'Pricelist Produk', updatedAt: new Date().toISOString(), notes: [] },
      items: []
    };
  }

  const localRaw = localStorage.getItem(STORAGE_KEYS.LOCAL_DATA);
  if (localRaw) {
    try {
      state.activeData = JSON.parse(localRaw);
      state.isLocalPreview = true;
    } catch {
      state.activeData = state.liveData;
      state.isLocalPreview = false;
    }
  } else {
    state.activeData = state.liveData;
    state.isLocalPreview = false;
  }

  renderAll();
}

/* ==========================================================================
   Filtering & Grouping
   ========================================================================== */
function matchesPriceRange(price, range) {
  if (range === 'ALL') return true;
  if (range === 'UNDER_3M') return price < 3000000;
  if (range === '3M_10M') return price >= 3000000 && price <= 10000000;
  if (range === '10M_20M') return price > 10000000 && price <= 20000000;
  if (range === 'OVER_20M') return price > 20000000;
  return true;
}

function getFilteredSkus() {
  const items = state.activeData?.items || [];
  const tokens = normalizeText(state.filters.search).split(/\s+/).filter(Boolean);

  return items.filter(sku => {
    if (state.filters.category !== 'ALL' && sku.kategori !== state.filters.category) return false;
    if (!matchesPriceRange(sku.harga, state.filters.priceRange)) return false;

    if (state.filters.warranty === 'RESMI' && !isOfficialWarranty(sku.garansi)) return false;
    if (state.filters.warranty === 'INTER' && !isInternationalWarranty(sku.garansi)) return false;

    if (state.filters.promoOnly && !sku.keterangan) return false;

    if (tokens.length > 0) {
      const haystack = normalizeText(
        `${sku.kategori} ${sku.model} ${sku.varian} ${sku.warna} ${sku.garansi} ${sku.keterangan}`
      );
      for (const tok of tokens) {
        if (!haystack.includes(tok)) return false;
      }
    }
    return true;
  });
}

function groupSkusByModel(skus) {
  const map = new Map();
  for (const sku of skus) {
    const key = `${sku.kategori}::${sku.model}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        kategori: sku.kategori,
        model: sku.model,
        skus: [],
        minPrice: sku.harga,
        maxPrice: sku.harga
      });
    }
    const group = map.get(key);
    group.skus.push(sku);
    if (sku.harga < group.minPrice) group.minPrice = sku.harga;
    if (sku.harga > group.maxPrice) group.maxPrice = sku.harga;
  }

  const groups = Array.from(map.values());
  const sort = state.filters.sort;
  if (sort === 'PRICE_ASC') {
    groups.sort((a, b) => a.minPrice - b.minPrice);
  } else if (sort === 'PRICE_DESC') {
    groups.sort((a, b) => b.minPrice - a.minPrice);
  } else if (sort === 'NAME_ASC') {
    groups.sort((a, b) => a.model.localeCompare(b.model, 'id'));
  }
  return groups;
}

/* ==========================================================================
   Rendering Storefront
   ========================================================================== */
function renderMetaAndNotes() {
  const meta = state.activeData?.meta || {};
  const items = state.activeData?.items || [];

  document.getElementById('store-title').textContent = meta.storeName || 'Pricelist Produk';
  document.getElementById('catalog-meta').textContent = `Pricelist Terbaru • ${items.length} SKU`;

  const updatedDate = meta.updatedAt
    ? new Date(meta.updatedAt).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })
    : '-';
  document.getElementById('footer-updated').textContent = `Pembaruan terakhir: ${updatedDate}`;

  const notesEl = document.getElementById('promo-notes-list');
  const stripEl = document.getElementById('promo-strip');
  const notes = meta.notes || [];
  if (notes.length === 0) {
    stripEl.classList.add('hidden');
  } else {
    stripEl.classList.remove('hidden');
    notesEl.innerHTML = notes.map(n => `
      <span class="promo-note-item">
        <span class="promo-note-dot" aria-hidden="true"></span>
        <span>${escapeHtml(n)}</span>
      </span>
    `).join('');
  }

  const previewBanner = document.getElementById('preview-banner');
  previewBanner.classList.toggle('hidden', !state.isLocalPreview);
}

function renderCategoryTabs() {
  const items = state.activeData?.items || [];
  const counts = new Map();
  for (const item of items) {
    counts.set(item.kategori, (counts.get(item.kategori) || 0) + 1);
  }

  const container = document.getElementById('category-tabs');
  const categories = ['ALL', ...Array.from(counts.keys())];

  container.innerHTML = categories.map(cat => {
    const label = cat === 'ALL' ? 'Semua' : cat;
    const count = cat === 'ALL' ? items.length : counts.get(cat);
    const active = state.filters.category === cat ? 'active' : '';
    return `
      <button type="button" class="cat-pill ${active}" data-cat="${escapeHtml(cat)}">
        <span>${escapeHtml(label)}</span>
        <span class="cat-count">${count}</span>
      </button>
    `;
  }).join('');

  container.querySelectorAll('.cat-pill').forEach(btn => {
    btn.addEventListener('click', () => {
      state.filters.category = btn.dataset.cat;
      renderCatalog();
      renderCategoryTabs();
    });
  });
}

function renderCatalog() {
  const filteredSkus = getFilteredSkus();
  const groups = groupSkusByModel(filteredSkus);

  const hasActiveFilter =
    state.filters.search !== '' ||
    state.filters.category !== 'ALL' ||
    state.filters.priceRange !== 'ALL' ||
    state.filters.warranty !== 'ALL' ||
    state.filters.promoOnly;

  document.getElementById('btn-reset-filters').classList.toggle('hidden', !hasActiveFilter);
  document.getElementById('result-count').textContent = `${groups.length} model (${filteredSkus.length} SKU)`;

  const gridEl = document.getElementById('catalog-grid');
  const tableWrapEl = document.getElementById('catalog-table-wrap');
  const emptyEl = document.getElementById('empty-state');

  if (filteredSkus.length === 0) {
    gridEl.classList.add('hidden');
    tableWrapEl.classList.add('hidden');
    emptyEl.classList.remove('hidden');
    return;
  }

  emptyEl.classList.add('hidden');

  if (state.viewMode === 'grid') {
    gridEl.classList.remove('hidden');
    tableWrapEl.classList.add('hidden');
    renderGridCards(groups, gridEl);
  } else {
    gridEl.classList.add('hidden');
    tableWrapEl.classList.remove('hidden');
    renderTableRows(filteredSkus);
  }
}

function renderGridCards(groups, container) {
  container.innerHTML = '';
  const fragment = document.createDocumentFragment();

  for (const group of groups) {
    // Ensure selected SKU belongs to currently filtered skus
    let selectedSku = group.skus.find(s => s.id === state.selectedSkuByGroup[group.key]) || group.skus[0];
    state.selectedSkuByGroup[group.key] = selectedSku.id;

    const card = document.createElement('article');
    card.className = 'product-card';

    const updateCardContent = () => {
      selectedSku = group.skus.find(s => s.id === state.selectedSkuByGroup[group.key]) || group.skus[0];

      // Unique variants in order
      const variants = [...new Set(group.skus.map(s => s.varian).filter(Boolean))];
      // Colors available for selected variant (or all if no variant)
      const matchingByVar = selectedSku.varian
        ? group.skus.filter(s => s.varian === selectedSku.varian)
        : group.skus;
      const colors = [...new Set(matchingByVar.map(s => s.warna).filter(Boolean))];

      const warrantyClass = isInternationalWarranty(selectedSku.garansi) ? 'inter' : 'resmi';

      card.innerHTML = `
        <div class="card-top">
          <span class="badge-cat">${escapeHtml(group.kategori)}</span>
          ${selectedSku.garansi ? `<span class="badge-warranty ${warrantyClass}">${escapeHtml(selectedSku.garansi)}</span>` : ''}
        </div>
        <h3 class="card-title">${escapeHtml(group.model)}</h3>
        <div class="card-price-row">
          <span class="card-price">${formatRupiah(selectedSku.harga)}</span>
          <span class="card-sku-count">${group.skus.length} varian</span>
        </div>

        ${(variants.length > 0 || colors.length > 0) ? `
          <div class="card-selectors-grid">
            ${variants.length > 0 ? `
              <div class="selector-block">
                <label class="selector-label" for="var-${escapeHtml(selectedSku.id)}">Varian / Kapasitas</label>
                <select id="var-${escapeHtml(selectedSku.id)}" class="card-select" data-varian-select>
                  ${variants.map(v => `
                    <option value="${escapeHtml(v)}" ${v === selectedSku.varian ? 'selected' : ''}>${escapeHtml(v)}</option>
                  `).join('')}
                </select>
              </div>
            ` : ''}

            ${colors.length > 0 ? `
              <div class="selector-block">
                <label class="selector-label" for="col-${escapeHtml(selectedSku.id)}">Warna</label>
                <div class="card-select-color-wrap">
                  <span class="color-dot" style="background: ${getColorHex(selectedSku.warna)};"></span>
                  <select id="col-${escapeHtml(selectedSku.id)}" class="card-select" data-warna-select>
                    ${colors.map(c => `
                      <option value="${escapeHtml(c)}" ${c === selectedSku.warna ? 'selected' : ''}>${escapeHtml(c)}</option>
                    `).join('')}
                  </select>
                </div>
              </div>
            ` : ''}
          </div>
        ` : ''}

        ${selectedSku.keterangan ? `<div class="card-promo">${escapeHtml(selectedSku.keterangan)}</div>` : ''}

        <div class="card-footer">
          <button type="button" class="btn-copy">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>
            Salin Info Produk
          </button>
        </div>
      `;

      const varSelect = card.querySelector('[data-varian-select]');
      if (varSelect) {
        varSelect.addEventListener('change', (e) => {
          const targetVar = e.target.value;
          const matchSameColor = group.skus.find(s => s.varian === targetVar && s.warna === selectedSku.warna);
          const nextSku = matchSameColor || group.skus.find(s => s.varian === targetVar) || group.skus[0];
          state.selectedSkuByGroup[group.key] = nextSku.id;
          updateCardContent();
        });
      }

      const colSelect = card.querySelector('[data-warna-select]');
      if (colSelect) {
        colSelect.addEventListener('change', (e) => {
          const targetColor = e.target.value;
          const nextSku = group.skus.find(s =>
            (selectedSku.varian ? s.varian === selectedSku.varian : true) && s.warna === targetColor
          ) || group.skus[0];
          state.selectedSkuByGroup[group.key] = nextSku.id;
          updateCardContent();
        });
      }

      card.querySelector('.btn-copy').addEventListener('click', () => copyProductInfo(selectedSku));
    };

    updateCardContent();
    fragment.appendChild(card);
  }

  container.appendChild(fragment);
}

function renderTableRows(skus) {
  const sorted = [...skus];
  const sort = state.filters.sort;
  if (sort === 'PRICE_ASC') sorted.sort((a, b) => a.harga - b.harga);
  else if (sort === 'PRICE_DESC') sorted.sort((a, b) => b.harga - a.harga);
  else if (sort === 'NAME_ASC') sorted.sort((a, b) => a.model.localeCompare(b.model, 'id'));

  const tbody = document.getElementById('catalog-table-body');
  tbody.innerHTML = sorted.map(sku => `
    <tr>
      <td><span class="badge-cat">${escapeHtml(sku.kategori)}</span></td>
      <td><strong>${escapeHtml(sku.model)}</strong></td>
      <td>${escapeHtml(sku.varian || '-')}</td>
      <td>${escapeHtml(sku.warna || '-')}</td>
      <td>${escapeHtml(sku.garansi || '-')}</td>
      <td class="text-right price-cell">${formatRupiah(sku.harga)}</td>
      <td>${sku.keterangan ? `<span class="card-promo" style="display:inline-block;padding:0.15rem 0.45rem;">${escapeHtml(sku.keterangan)}</span>` : '-'}</td>
      <td class="text-center">
        <button type="button" class="btn btn-sm btn-outline table-copy-btn" data-id="${escapeHtml(sku.id)}">Salin</button>
      </td>
    </tr>
  `).join('');

  tbody.querySelectorAll('.table-copy-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const sku = sorted.find(s => s.id === btn.dataset.id);
      if (sku) copyProductInfo(sku);
    });
  });
}

function renderAll() {
  renderMetaAndNotes();
  renderCategoryTabs();
  renderCatalog();
}

/* ==========================================================================
   Admin Panel: Authentication & Sheet Parsing
   ========================================================================== */
function openAdminModal() {
  document.getElementById('admin-modal').classList.remove('hidden');
  if (state.adminUnlocked) {
    showAdminWorkspace();
  } else {
    document.getElementById('admin-login-view').classList.remove('hidden');
    document.getElementById('admin-workspace-view').classList.add('hidden');
    document.getElementById('admin-login-error').classList.add('hidden');
    const pinInput = document.getElementById('admin-pin-input');
    pinInput.value = '';
    setTimeout(() => pinInput.focus(), 50);
  }
}

function closeAdminModal() {
  document.getElementById('admin-modal').classList.add('hidden');
}

function showAdminWorkspace() {
  document.getElementById('admin-login-view').classList.add('hidden');
  document.getElementById('admin-workspace-view').classList.remove('hidden');

  const meta = state.activeData?.meta || {};
  document.getElementById('setting-store-name').value = meta.storeName || '';
  document.getElementById('setting-notes').value = (meta.notes || []).join('\n');

  // Load saved GitHub config
  try {
    const cfg = JSON.parse(localStorage.getItem(STORAGE_KEYS.GH_CONFIG) || '{}');
    if (cfg.repo) document.getElementById('gh-repo').value = cfg.repo;
    if (cfg.branch) document.getElementById('gh-branch').value = cfg.branch;
    if (cfg.path) document.getElementById('gh-path').value = cfg.path;
    if (cfg.token) {
      document.getElementById('gh-token').value = cfg.token;
      document.getElementById('gh-remember-token').checked = true;
    }
  } catch { /* ignore */ }
}

function parseSheetRowsToCatalog(rows, sourceName) {
  if (!rows || rows.length < 2) {
    throw new Error('File tidak memiliki data yang cukup.');
  }

  // Find header row index
  let headerIdx = 0;
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const joined = rows[i].map(c => normalizeText(c)).join(' ');
    if (joined.includes('kategori') && (joined.includes('model') || joined.includes('produk')) && joined.includes('harga')) {
      headerIdx = i;
      break;
    }
  }

  const headers = rows[headerIdx].map(h => normalizeText(h));
  const findCol = (keywords) => headers.findIndex(h => keywords.some(k => h.includes(k)));

  const colIdx = {
    kategori: findCol(['kategori', 'brand']),
    model: findCol(['model', 'produk', 'nama']),
    varian: findCol(['kapasitas', 'varian', 'ukuran', 'ram']),
    warna: findCol(['warna', 'color']),
    garansi: findCol(['garansi', 'warranty']),
    harga: findCol(['harga']),
    keterangan: findCol(['keterangan', 'promo', 'catatan'])
  };

  if (colIdx.kategori === -1 || colIdx.model === -1 || colIdx.harga === -1) {
    throw new Error('Format kolom tidak dikenali. Pastikan ada kolom Kategori, Model / Produk, dan Harga.');
  }

  const items = [];
  const notes = [];
  let inNotes = false;

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i] || [];
    const getVal = (idx) => idx >= 0 && row[idx] !== undefined && row[idx] !== null ? String(row[idx]).trim() : '';

    const kat = getVal(colIdx.kategori);
    const model = getVal(colIdx.model);

    if (kat.toLowerCase().includes('catatan & promo')) {
      inNotes = true;
      continue;
    }
    if (inNotes && kat) {
      notes.push(kat.replace(/^[•\-]\s*/, '').trim());
      continue;
    }

    if (!kat || kat === 'Kategori' || kat === 'Total SKU' || !model) continue;

    let rawHarga = row[colIdx.harga];
    if (typeof rawHarga === 'string') {
      rawHarga = rawHarga.replace(/[^\d.,]/g, '').replace(/\./g, '').replace(',', '.');
    }
    const price = Math.round(Number(rawHarga));
    if (!Number.isFinite(price) || price <= 0) continue;

    items.push({
      id: `sku-${items.length + 1}`,
      kategori: kat,
      model,
      varian: getVal(colIdx.varian),
      warna: getVal(colIdx.warna),
      garansi: getVal(colIdx.garansi),
      harga: price,
      keterangan: getVal(colIdx.keterangan)
    });
  }

  if (items.length === 0) {
    throw new Error('Tidak ada baris produk valid yang ditemukan.');
  }

  const currentMeta = state.activeData?.meta || {};
  return {
    meta: {
      storeName: currentMeta.storeName || 'Yuli Sumber Laris',
      title: 'Pricelist Produk Terbaru',
      updatedAt: new Date().toISOString(),
      sourceFile: sourceName,
      totalSku: items.length,
      notes: notes.length > 0 ? notes : (currentMeta.notes || [])
    },
    items
  };
}

function computeDiff(oldItems, newItems) {
  const skuKey = (s) => `${normalizeText(s.kategori)}|${normalizeText(s.model)}|${normalizeText(s.varian)}|${normalizeText(s.warna)}`;
  const oldMap = new Map(oldItems.map(s => [skuKey(s), s]));

  let added = 0, up = 0, down = 0, same = 0;
  const annotated = newItems.map(s => {
    const prev = oldMap.get(skuKey(s));
    let status = 'BARU';
    if (prev) {
      if (s.harga > prev.harga) { status = 'NAIK'; up++; }
      else if (s.harga < prev.harga) { status = 'TURUN'; down++; }
      else { status = 'SAMA'; same++; }
    } else {
      added++;
    }
    return { ...s, _diff: status };
  });

  return { added, up, down, same, annotated };
}

function showUploadPreview(newCatalog) {
  state.pendingUploadData = newCatalog;
  const diff = computeDiff(state.activeData?.items || [], newCatalog.items);

  document.getElementById('upload-preview-box').classList.remove('hidden');
  document.getElementById('preview-source-name').textContent = `Preview: ${newCatalog.meta.sourceFile}`;
  document.getElementById('preview-diff-summary').textContent = `${newCatalog.items.length} SKU valid terbaca, ${newCatalog.meta.notes.length} catatan promo.`;

  document.getElementById('preview-diff-badges').innerHTML = `
    <span class="diff-badge new">+${diff.added} Baru</span>
    <span class="diff-badge up">${diff.up} Harga Naik</span>
    <span class="diff-badge down">${diff.down} Harga Turun</span>
    <span class="diff-badge same">${diff.same} Tetap</span>
  `;

  const tbody = document.getElementById('preview-table-body');
  tbody.innerHTML = diff.annotated.slice(0, 15).map(s => `
    <tr>
      <td>${escapeHtml(s.kategori)}</td>
      <td>${escapeHtml(s.model)}</td>
      <td>${escapeHtml(s.varian || '-')}</td>
      <td>${escapeHtml(s.warna || '-')}</td>
      <td>${formatRupiah(s.harga)}</td>
      <td><strong>${s._diff}</strong></td>
    </tr>
  `).join('');
}

async function handleSheetFile(file) {
  if (!file) return;
  if (typeof XLSX === 'undefined') {
    showToast('Library SheetJS belum siap. Periksa koneksi internet.');
    return;
  }
  try {
    const buffer = await file.arrayBuffer();
    const wb = XLSX.read(buffer, { type: 'array' });
    const firstSheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' });
    const catalog = parseSheetRowsToCatalog(rows, file.name);
    showUploadPreview(catalog);
    showToast(`Berhasil membaca ${catalog.items.length} SKU`);
  } catch (err) {
    alert('Gagal membaca file: ' + err.message);
  }
}

async function handleGoogleSheetUrl() {
  const url = document.getElementById('gsheet-url-input').value.trim();
  if (!url) {
    showToast('Masukkan link CSV Google Sheets terlebih dahulu.');
    return;
  }
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const csvText = await res.text();
    const wb = XLSX.read(csvText, { type: 'string' });
    const firstSheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' });
    const catalog = parseSheetRowsToCatalog(rows, 'Google Sheets Live CSV');
    showUploadPreview(catalog);
    showToast(`Berhasil mengambil ${catalog.items.length} SKU dari Google Sheets`);
  } catch (err) {
    alert('Gagal mengambil data dari Google Sheets. Pastikan link sudah di-Publish to web sebagai CSV.\nDetail: ' + err.message);
  }
}

/* ==========================================================================
   Publish to GitHub & Export Helpers
   ========================================================================== */
function encodeUtf8Base64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin);
}

async function publishToGitHub() {
  const dataToPublish = state.pendingUploadData || state.activeData;
  const repo = document.getElementById('gh-repo').value.trim();
  const branch = document.getElementById('gh-branch').value.trim() || 'main';
  const path = document.getElementById('gh-path').value.trim() || 'data/pricelist.json';
  const token = document.getElementById('gh-token').value.trim();
  const remember = document.getElementById('gh-remember-token').checked;
  const statusEl = document.getElementById('gh-publish-status');

  const setStatus = (msg, type) => {
    statusEl.textContent = msg;
    statusEl.className = `status-msg ${type}`;
    statusEl.classList.remove('hidden');
  };

  if (!repo || !token) {
    setStatus('Repository (owner/repo) dan GitHub Token wajib diisi.', 'error');
    return;
  }

  localStorage.setItem(STORAGE_KEYS.GH_CONFIG, JSON.stringify({
    repo,
    branch,
    path,
    token: remember ? token : ''
  }));

  setStatus('Mengunggah data ke GitHub...', 'success');

  try {
    const apiUrl = `https://api.github.com/repos/${repo}/contents/${path}`;
    const headers = {
      'Authorization': `Bearer ${token}`,
      'Accept': 'application/vnd.github+json',
      'Content-Type': 'application/json'
    };

    let existingSha = undefined;
    const getRes = await fetch(`${apiUrl}?ref=${encodeURIComponent(branch)}`, { headers });
    if (getRes.ok) {
      const existing = await getRes.json();
      existingSha = existing.sha;
    }

    const contentJson = JSON.stringify(dataToPublish, null, 2);
    const putRes = await fetch(apiUrl, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        message: `Update pricelist (${dataToPublish.items.length} SKU)`,
        content: encodeUtf8Base64(contentJson),
        branch,
        ...(existingSha ? { sha: existingSha } : {})
      })
    });

    if (!putRes.ok) {
      const errData = await putRes.json().catch(() => ({}));
      throw new Error(errData.message || `HTTP ${putRes.status}`);
    }

    state.liveData = dataToPublish;
    state.activeData = dataToPublish;
    state.pendingUploadData = null;
    state.isLocalPreview = false;
    localStorage.removeItem(STORAGE_KEYS.LOCAL_DATA);
    renderAll();

    setStatus('Berhasil dipublikasikan ke GitHub! Perubahan akan tayang dalam beberapa saat.', 'success');
  } catch (err) {
    setStatus('Gagal publish ke GitHub: ' + err.message, 'error');
  }
}

function downloadFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function exportSpreadsheet(format) {
  if (typeof XLSX === 'undefined') return;
  const data = state.pendingUploadData || state.activeData;
  const rows = [
    ['Kategori', 'Model / Produk', 'Kapasitas / Ukuran / Varian', 'Warna', 'Garansi', 'Harga Jual (Rp)', 'Keterangan / Promo'],
    ...data.items.map(s => [s.kategori, s.model, s.varian, s.warna, s.garansi, s.harga, s.keterangan])
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Pricelist');
  XLSX.writeFile(wb, `pricelist_export.${format}`);
}

/* ==========================================================================
   Event Listeners
   ========================================================================== */
function bindEvents() {
  const searchInput = document.getElementById('search-input');
  const searchClear = document.getElementById('search-clear');

  searchInput.addEventListener('input', () => {
    state.filters.search = searchInput.value;
    searchClear.classList.toggle('hidden', !searchInput.value);
    renderCatalog();
  });

  searchClear.addEventListener('click', () => {
    searchInput.value = '';
    state.filters.search = '';
    searchClear.classList.add('hidden');
    renderCatalog();
    searchInput.focus();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA') {
      e.preventDefault();
      searchInput.focus();
    } else if (e.key === 'Escape') {
      closeAdminModal();
    }
  });

  document.getElementById('btn-view-grid').addEventListener('click', () => {
    state.viewMode = 'grid';
    document.getElementById('btn-view-grid').classList.add('active');
    document.getElementById('btn-view-table').classList.remove('active');
    renderCatalog();
  });

  document.getElementById('btn-view-table').addEventListener('click', () => {
    state.viewMode = 'table';
    document.getElementById('btn-view-table').classList.add('active');
    document.getElementById('btn-view-grid').classList.remove('active');
    renderCatalog();
  });

  document.getElementById('filter-price').addEventListener('change', (e) => {
    state.filters.priceRange = e.target.value;
    renderCatalog();
  });

  document.getElementById('filter-warranty').addEventListener('change', (e) => {
    state.filters.warranty = e.target.value;
    renderCatalog();
  });

  const promoBtn = document.getElementById('filter-promo');
  promoBtn.addEventListener('click', () => {
    state.filters.promoOnly = !state.filters.promoOnly;
    promoBtn.setAttribute('aria-pressed', String(state.filters.promoOnly));
    renderCatalog();
  });

  document.getElementById('sort-select').addEventListener('change', (e) => {
    state.filters.sort = e.target.value;
    renderCatalog();
  });

  const resetAllFilters = () => {
    state.filters = { search: '', category: 'ALL', priceRange: 'ALL', warranty: 'ALL', promoOnly: false, sort: 'DEFAULT' };
    searchInput.value = '';
    searchClear.classList.add('hidden');
    document.getElementById('filter-price').value = 'ALL';
    document.getElementById('filter-warranty').value = 'ALL';
    document.getElementById('sort-select').value = 'DEFAULT';
    promoBtn.setAttribute('aria-pressed', 'false');
    renderCategoryTabs();
    renderCatalog();
  };

  document.getElementById('btn-reset-filters').addEventListener('click', resetAllFilters);
  document.getElementById('btn-empty-reset').addEventListener('click', resetAllFilters);

  // Admin access triggers
  document.getElementById('btn-admin-access').addEventListener('click', openAdminModal);
  document.getElementById('btn-open-admin-from-banner').addEventListener('click', openAdminModal);
  document.getElementById('btn-close-admin').addEventListener('click', closeAdminModal);

  document.getElementById('btn-exit-preview').addEventListener('click', () => {
    localStorage.removeItem(STORAGE_KEYS.LOCAL_DATA);
    state.activeData = state.liveData;
    state.isLocalPreview = false;
    renderAll();
    showToast('Kembali ke data live');
  });

  if (window.location.hash === '#admin') {
    openAdminModal();
  }

  // Admin PIN login
  document.getElementById('admin-login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = document.getElementById('admin-pin-input').value;
    const hash = await sha256Hex(pin);
    const storedHash = localStorage.getItem(STORAGE_KEYS.PIN_HASH) || DEFAULT_PIN_HASH;

    if (hash === storedHash || (storedHash === DEFAULT_PIN_HASH && pin === '123456')) {
      state.adminUnlocked = true;
      showAdminWorkspace();
    } else {
      document.getElementById('admin-login-error').classList.remove('hidden');
    }
  });

  // Admin tabs
  document.querySelectorAll('.admin-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.admin-tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.admin-tab-panel').forEach(p => p.classList.add('hidden'));
      tab.classList.add('active');
      document.getElementById(tab.dataset.tab).classList.remove('hidden');
    });
  });

  // Dropzone & File Input
  const dropzone = document.getElementById('sheet-dropzone');
  const fileInput = document.getElementById('sheet-file-input');

  document.getElementById('btn-pick-file').addEventListener('click', (e) => {
    e.stopPropagation();
    fileInput.click();
  });
  dropzone.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', (e) => handleSheetFile(e.target.files[0]));

  dropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropzone.classList.add('drag-over');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
  dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzone.classList.remove('drag-over');
    handleSheetFile(e.dataTransfer.files[0]);
  });

  document.getElementById('btn-fetch-gsheet').addEventListener('click', handleGoogleSheetUrl);

  document.getElementById('btn-apply-local').addEventListener('click', () => {
    if (!state.pendingUploadData) return;
    localStorage.setItem(STORAGE_KEYS.LOCAL_DATA, JSON.stringify(state.pendingUploadData));
    state.activeData = state.pendingUploadData;
    state.isLocalPreview = true;
    renderAll();
    closeAdminModal();
    showToast('Preview lokal diterapkan!');
  });

  document.getElementById('btn-go-publish').addEventListener('click', () => {
    document.querySelector('[data-tab="tab-publish"]').click();
  });

  document.getElementById('btn-publish-github').addEventListener('click', publishToGitHub);

  document.getElementById('btn-download-json').addEventListener('click', () => {
    const data = state.pendingUploadData || state.activeData;
    downloadFile(JSON.stringify(data, null, 2), 'pricelist.json', 'application/json');
  });

  document.getElementById('btn-export-xlsx').addEventListener('click', () => exportSpreadsheet('xlsx'));
  document.getElementById('btn-export-csv').addEventListener('click', () => exportSpreadsheet('csv'));

  document.getElementById('btn-clear-local-override').addEventListener('click', () => {
    localStorage.removeItem(STORAGE_KEYS.LOCAL_DATA);
    state.activeData = state.liveData;
    state.pendingUploadData = null;
    state.isLocalPreview = false;
    renderAll();
    showToast('Preview lokal dihapus, memuat data live');
  });

  document.getElementById('btn-save-store-info').addEventListener('click', () => {
    const storeName = document.getElementById('setting-store-name').value.trim();
    const notes = document.getElementById('setting-notes').value.split('\n').map(s => s.trim()).filter(Boolean);
    const updated = {
      ...state.activeData,
      meta: { ...state.activeData.meta, storeName: storeName || 'Pricelist Produk', notes, updatedAt: new Date().toISOString() }
    };
    localStorage.setItem(STORAGE_KEYS.LOCAL_DATA, JSON.stringify(updated));
    state.activeData = updated;
    state.isLocalPreview = true;
    renderAll();
    showToast('Info toko disimpan di preview lokal');
  });

  document.getElementById('btn-change-pin').addEventListener('click', async () => {
    const newPin = document.getElementById('setting-new-pin').value.trim();
    const statusEl = document.getElementById('pin-change-status');
    if (newPin.length < 4) {
      statusEl.textContent = 'PIN minimal 4 karakter.';
      statusEl.className = 'status-msg error';
      statusEl.classList.remove('hidden');
      return;
    }
    const hash = await sha256Hex(newPin);
    localStorage.setItem(STORAGE_KEYS.PIN_HASH, hash);
    document.getElementById('setting-new-pin').value = '';
    statusEl.textContent = 'PIN Admin berhasil diperbarui untuk browser ini.';
    statusEl.className = 'status-msg success';
    statusEl.classList.remove('hidden');
  });

  document.getElementById('btn-admin-logout').addEventListener('click', () => {
    state.adminUnlocked = false;
    closeAdminModal();
    showToast('Admin Panel dikunci');
  });
}

document.addEventListener('DOMContentLoaded', () => {
  bindEvents();
  loadCatalogData();
});
