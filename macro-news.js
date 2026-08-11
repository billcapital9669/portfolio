// ===== MACRO NEWS MODULE - Thông tin Vĩ mô (Apple TV Style) =====
// Fetches macro news data from Google Sheets and renders Apple TV-style layout

const MACRO_SHEET_ID = '1zxy7acrUM4MwmKkxfo2LUR-dlrwhETU_2cBhDQO3tUU';
const MACRO_GID = '0';

// Google Apps Script Web App — runs on Google's infrastructure (not this
// laptop), pre-warms column G images into a public Drive folder on an
// hourly trigger and hands back direct lh3.googleusercontent.com URLs (a
// small, fast response — the base64-through-Apps-Script approach this
// replaced was often 10+ seconds per image just to transmit the payload).
// See apps-script-macro-images.gs for the server code.
const MACRO_APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbzu4WjAdSHEncibxTLViN6JSnLKNACYsqIkX3nrRbf_-kBevFzpSd_OSZF7bWu81fUtMg/exec';

let macroNewsData = [];
let macroNewsLoaded = false;
let macroLightboxItems = [];
let macroAppsScriptKeys = new Set();
let macroImageCacheHydrated = false;
// Kicked off in parallel with the news-text fetch (instead of only starting
// after it finishes) so the two independent network round trips overlap
// instead of stacking — see renderMacroNewsPage / ensureMacroImagesFromAppsScript.
let macroAppsScriptListPromise = null;

// ===== Persistent image cache (IndexedDB) =====
// localStorage caps out around 5-10MB total — nowhere near enough for 100+
// base64 images (100-200+ MB combined), so images are persisted in
// IndexedDB instead, which has no such practical limit. This is what makes
// images appear instantly on repeat visits instead of re-fetching live from
// Apps Script (~5-6s each) every single time the page is opened.
const MACRO_IDB_NAME = 'MacroImageCache';
const MACRO_IDB_STORE = 'images';

function openMacroImageDB() {
    return new Promise((resolve, reject) => {
        if (!('indexedDB' in window)) { reject(new Error('IndexedDB not available')); return; }
        const req = indexedDB.open(MACRO_IDB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(MACRO_IDB_STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

// Walks the cache via a cursor — NOT getAll(), which pulls every cached
// image (100+ MB once the cache has grown) into memory in one go and stalls
// the page — and patches each item/DOM element as it's read. Runs after the
// page has already painted, so a big cache makes images fill in over a
// second or two rather than delaying the first render itself.
function applyMacroImagesFromIDB(items, onDone) {
    const byKey = {};
    items.forEach(item => { byKey[macroAppsScriptKey(item.date, item.session)] = item; });

    openMacroImageDB().then(db => {
        const store = db.transaction(MACRO_IDB_STORE, 'readonly').objectStore(MACRO_IDB_STORE);
        const req = store.openCursor();
        window.MACRO_IMG_CACHE = window.MACRO_IMG_CACHE || {};
        req.onsuccess = (e) => {
            const cursor = e.target.result;
            if (!cursor) { if (onDone) onDone(); return; }
            const key = cursor.key;
            const dataUri = cursor.value;
            window.MACRO_IMG_CACHE[key] = dataUri;
            const item = byKey[key];
            if (item && !isRealMacroImage(item.image)) {
                item.image = dataUri;
                applyMacroImageToDom(key, dataUri);
            }
            cursor.continue();
        };
        req.onerror = () => { if (onDone) onDone(); };
    }).catch(() => { if (onDone) onDone(); });
}

function saveMacroImageToIDB(key, dataUri) {
    openMacroImageDB()
        .then(db => db.transaction(MACRO_IDB_STORE, 'readwrite').objectStore(MACRO_IDB_STORE).put(dataUri, key))
        .catch(() => {}); // best-effort — a failed write just means no cache next time
}

function registerMacroItem(item) {
    macroLightboxItems.push(item);
    return macroLightboxItems.length - 1;
}

function openMacroLightbox(idx) {
    const item = macroLightboxItems[idx];
    if (!item) return;
    let overlay = document.getElementById('macro-lightbox-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'macro-lightbox-overlay';
        overlay.className = 'macro-lightbox-overlay';
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) closeMacroLightbox();
        });
        document.body.appendChild(overlay);
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') closeMacroLightbox();
        });
    }
    const linkValid = item.link && item.link.toLowerCase() !== 'link' && item.link.trim().length > 5;
    const key = macroAppsScriptKey(item.date, item.session);
    // An item can reach here before its image has finished loading (e.g.
    // clicked right after switching the Timeline's month, or right after
    // page load) — if the Apps Script list says an image exists for it,
    // show a loading state and fetch it now instead of silently showing no
    // image at all.
    const hasRealImage = isRealMacroImage(item.image);
    const mayHaveImage = hasRealImage || macroAppsScriptKeys.has(key);
    overlay.innerHTML = `
        <div class="macro-lightbox-content">
            <button class="macro-lightbox-close" onclick="closeMacroLightbox()">&times;</button>
            ${mayHaveImage ? `<div class="macro-lightbox-imgwrap" id="macro-lightbox-imgwrap" onclick="toggleMacroZoom(event)">
                ${hasRealImage
                    ? `<img class="macro-lightbox-img" src="${escapeHtmlMacro(item.image)}" alt="${escapeHtmlMacro(item.title)}">`
                    : `<div class="macro-lightbox-loading"><div class="macro-loading-spinner"></div><p>Đang tải ảnh...</p></div>`}
            </div>
            <div class="macro-lightbox-zoom-hint">🔍 Bấm vào ảnh để phóng to</div>` : ''}
            <div class="macro-lightbox-caption">
                <div class="macro-lightbox-date">${SESSION_ICONS[item.session] || '📰'} ${formatDateDisplay(item.date)} · ${item.session}</div>
                <h3 class="macro-lightbox-title">${escapeHtmlMacro(item.title)}</h3>
                ${linkValid ? `<a href="${escapeHtmlMacro(item.link)}" target="_blank" rel="noopener" class="macro-hero-cta">Đọc thêm <span class="macro-cta-arrow">→</span></a>` : ''}
            </div>
        </div>`;
    overlay.classList.add('open');
    document.body.style.overflow = 'hidden';

    if (!hasRealImage && mayHaveImage) {
        const directUrl = macroAppsScriptDirectUrls[key];
        const imgPromise = directUrl ? Promise.resolve(directUrl) : fetchMacroImageFromAppsScript(key);
        imgPromise.then(url => {
            if (!url) return;
            item.image = url;
            applyMacroImageToDom(key, url);
            saveMacroImageToIDB(key, url);
            // Only inject if the lightbox is still open on this same item.
            const wrap = document.getElementById('macro-lightbox-imgwrap');
            if (wrap && overlay.classList.contains('open')) {
                wrap.innerHTML = `<img class="macro-lightbox-img" src="${escapeHtmlMacro(url)}" alt="${escapeHtmlMacro(item.title)}">`;
            }
        });
    }
}

// Click the image to toggle between "fit to screen" and native full
// resolution (scrollable) — the source infographics are dense with small
// text that "contain"-fit alone can't show legibly.
function toggleMacroZoom(e) {
    e.stopPropagation();
    const wrap = e.currentTarget;
    wrap.classList.toggle('zoomed');
    if (wrap.classList.contains('zoomed')) {
        wrap.scrollTop = 0;
        wrap.scrollLeft = (wrap.scrollWidth - wrap.clientWidth) / 2;
    }
}

function closeMacroLightbox() {
    const overlay = document.getElementById('macro-lightbox-overlay');
    if (overlay) overlay.classList.remove('open');
    document.body.style.overflow = '';
}

// ===== Color Palettes for gradient cards =====
const MACRO_GRADIENTS = [
    ['#1a1a2e', '#16213e', '#0f3460'],
    ['#0f0c29', '#302b63', '#24243e'],
    ['#141e30', '#243b55', '#2c5364'],
    ['#1f1c2c', '#928DAB', '#1f1c2c'],
    ['#0F2027', '#203A43', '#2C5364'],
    ['#200122', '#6f0000', '#200122'],
    ['#1e3c72', '#2a5298', '#1e3c72'],
    ['#0B486B', '#F56217', '#0B486B'],
    ['#1D2B64', '#F8CDDA', '#1D2B64'],
    ['#4e54c8', '#8f94fb', '#4e54c8'],
    ['#134E5E', '#71B280', '#134E5E'],
    ['#373B44', '#4286f4', '#373B44'],
    ['#403A3E', '#BE5869', '#403A3E'],
    ['#2C3E50', '#FD746C', '#2C3E50'],
    ['#1A2980', '#26D0CE', '#1A2980'],
];

const MACRO_HERO_GRADIENTS = [
    'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
    'linear-gradient(135deg, #f093fb 0%, #f5576c 100%)',
    'linear-gradient(135deg, #4facfe 0%, #00f2fe 100%)',
    'linear-gradient(135deg, #43e97b 0%, #38f9d7 100%)',
    'linear-gradient(135deg, #fa709a 0%, #fee140 100%)',
    'linear-gradient(135deg, #a18cd1 0%, #fbc2eb 100%)',
    'linear-gradient(135deg, #fccb90 0%, #d57eeb 100%)',
    'linear-gradient(135deg, #e0c3fc 0%, #8ec5fc 100%)',
];

// Category icons for visual variety
const SESSION_ICONS = {
    'Sáng': '🌅',
    'Chiều': '🌆',
};

// ===== Topic auto-tagging (keyword match against the title — the sheet =====
// ===== has no dedicated "chủ đề" column, so this is an approximation, =====
// ===== not a curated taxonomy) =====
const MACRO_TOPICS = [
    { id: 'bds', name: 'Bất động sản', icon: '🏢', keywords: ['bất động sản', 'chung cư', 'đất nền', 'nhà ở', 'condotel'] },
    { id: 'bank', name: 'Ngân hàng - Tín dụng', icon: '🏦', keywords: ['ngân hàng', 'tín dụng', 'nhnn', 'cho vay', 'tiền gửi', 'nợ xấu'] },
    { id: 'stock', name: 'Chứng khoán', icon: '📈', keywords: ['chứng khoán', 'cổ phiếu', 'vn-index', 'vnindex', 'hose', 'hnx', 'upcom', 'khối ngoại', 'thanh khoản'] },
    { id: 'rate', name: 'Lãi suất - Tỷ giá', icon: '💱', keywords: ['lãi suất', 'tỷ giá', 'ngoại tệ', 'usd', 'lạm phát', 'fed'] },
    { id: 'invest', name: 'Đầu tư công - Hạ tầng', icon: '🏗️', keywords: ['đầu tư công', 'giải ngân', 'hạ tầng', 'cao tốc', 'sân bay'] },
    { id: 'trade', name: 'Xuất nhập khẩu', icon: '🚢', keywords: ['xuất khẩu', 'nhập khẩu', 'thương mại', 'thuế quan'] },
    { id: 'biz', name: 'Doanh nghiệp - Lợi nhuận', icon: '💼', keywords: ['doanh nghiệp', 'lợi nhuận', 'báo cáo tài chính', 'kết quả kinh doanh'] },
    { id: 'energy', name: 'Năng lượng - Dầu khí', icon: '⚡', keywords: ['dầu', 'xăng', 'điện', 'năng lượng', 'opec'] },
    { id: 'global', name: 'Quốc tế', icon: '🌍', keywords: ['mỹ', 'trung quốc', 'châu âu', 'quốc tế', 'toàn cầu', 'ecb'] },
];
const MACRO_TOPIC_OTHER = { id: 'other', name: 'Khác', icon: '📰' };

function getMacroTopic(title) {
    const t = (title || '').toLowerCase();
    for (const topic of MACRO_TOPICS) {
        if (topic.keywords.some(k => t.includes(k))) return topic;
    }
    return MACRO_TOPIC_OTHER;
}

// ===== Image lookup =====
// Checks, in order: (1) the Apps Script live cache (window.MACRO_IMG_CACHE,
// populated by fetchMacroImageFromAppsScript — the primary path, works from
// any machine with no laptop dependency), (2) the local macro-images-data.js
// snapshot (fallback, in case the Apps Script is ever unreachable).
function macroAppsScriptKey(date, session) {
    return date.replace(/\//g, '-') + '_' + (session === 'Sáng' ? 'sang' : 'chieu');
}

// A truthy item.image can be a stale/broken local snapshot path
// (macro-images-data.js), not a real loaded image — only a data: URI or an
// https: URL (IndexedDB cache, or a live/pre-warmed Apps Script result)
// means we actually have a real image already.
function isRealMacroImage(url) {
    return !!url && (url.startsWith('data:') || url.startsWith('https:'));
}

function getMacroImage(date, session) {
    const key = macroAppsScriptKey(date, session);
    if (typeof window.MACRO_IMG_CACHE !== 'undefined' && window.MACRO_IMG_CACHE[key]) {
        return window.MACRO_IMG_CACHE[key];
    }
    const data = (typeof MACRO_IMAGES_DATA !== 'undefined') ? MACRO_IMAGES_DATA : {};
    const entry = data[`${date}|${session}`];
    return entry ? entry.image : null;
}

// ===== Apps Script fetch helpers (script-tag injection — like the gviz =====
// ===== JSONP fetch above, this bypasses CORS since <script src> isn't    =====
// ===== subject to it, unlike fetch()/XHR) =====
function loadMacroScriptTag(url, timeoutMs) {
    return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        let done = false;
        const finish = (ok) => {
            if (done) return;
            done = true;
            script.remove();
            ok ? resolve() : reject(new Error('script load failed: ' + url));
        };
        script.onload = () => finish(true);
        script.onerror = () => finish(false);
        setTimeout(() => finish(false), timeoutMs || 20000);
        script.src = url;
        document.head.appendChild(script);
    });
}

// macroAppsScriptDirectUrls: key -> direct image URL (lh3.googleusercontent.com),
// for whichever items the server has already pre-warmed. Populated fresh on
// every call so a newly-warmed image shows up on the next periodic refresh
// without needing a full page reload.
let macroAppsScriptDirectUrls = {};

async function fetchMacroAppsScriptList() {
    try {
        await loadMacroScriptTag(`${MACRO_APPS_SCRIPT_URL}?action=list&t=${Date.now()}`, 15000);
        const list = window.MACRO_NEWS_LIST || [];
        macroAppsScriptKeys = new Set(list.filter(i => i.key).map(i => i.key));
        macroAppsScriptDirectUrls = {};
        list.forEach(i => { if (i.key && i.directUrl) macroAppsScriptDirectUrls[i.key] = i.directUrl; });
    } catch (e) {
        console.warn('[MacroNews] Apps Script list fetch failed:', e.message);
    }
}

function fetchMacroImageFromAppsScript(key) {
    return loadMacroScriptTag(`${MACRO_APPS_SCRIPT_URL}?action=img&key=${encodeURIComponent(key)}&t=${Date.now()}`, 25000)
        .then(() => window.MACRO_IMG_CACHE && window.MACRO_IMG_CACHE[key])
        .catch(() => null);
}

// Patches an already-rendered card in place once its image arrives — no
// full re-render needed (which would jank: reset scroll, restart the
// marquee, discard lightbox state). Every element for a given item (a card
// can appear twice — the carousel duplicates each item for the seamless
// marquee loop) carries the same data-macro-key, so one lookup covers all
// copies; every card type uses a full-bleed background-image now.
function applyMacroImageToDom(key, dataUri) {
    document.querySelectorAll(`[data-macro-key="${key}"]`).forEach(el => {
        el.style.background = `url('${dataUri}') center/cover no-repeat`;
    });
}

// The list response already carries a direct image URL for every item the
// server has pre-warmed (see apps-script-macro-images.gs) — one small
// request covers every image at once, no per-image round trip needed for
// anything already warmed. Only items missing a directUrl (e.g. a brand new
// image the hourly warm job hasn't reached yet) fall back to the slower
// one-at-a-time live-fetch path, with limited concurrency.
async function ensureMacroImagesFromAppsScript(items, concurrency) {
    // Reuse the list fetch kicked off in parallel with the news-text
    // request on first load, if there is one in flight; otherwise (periodic
    // refresh calls, timeline month-switch, etc.) just fetch it fresh.
    await (macroAppsScriptListPromise || fetchMacroAppsScriptList());
    macroAppsScriptListPromise = null;

    const stillPending = [];
    items.forEach(item => {
        if (isRealMacroImage(item.image)) return;
        const key = macroAppsScriptKey(item.date, item.session);
        const directUrl = macroAppsScriptDirectUrls[key];
        if (directUrl) {
            item.image = directUrl;
            applyMacroImageToDom(key, directUrl);
            saveMacroImageToIDB(key, directUrl);
        } else if (macroAppsScriptKeys.has(key)) {
            stillPending.push(item);
        }
    });
    if (stillPending.length === 0) return;

    let idx = 0;
    async function worker() {
        while (idx < stillPending.length) {
            const item = stillPending[idx++];
            const key = macroAppsScriptKey(item.date, item.session);
            const url = await fetchMacroImageFromAppsScript(key);
            if (url) {
                item.image = url;
                applyMacroImageToDom(key, url);
                saveMacroImageToIDB(key, url);
            }
        }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency || 6, stillPending.length) }, worker));
}

// ===== Fetch Macro News via JSONP (works from file:// protocol) =====
function fetchMacroViaJSONP() {
    return new Promise((resolve, reject) => {
        const callbackName = 'macroCallback_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
        const script = document.createElement('script');
        const url = `https://docs.google.com/spreadsheets/d/${MACRO_SHEET_ID}/gviz/tq?tqx=out:json;responseHandler:${callbackName}&gid=${MACRO_GID}`;

        window[callbackName] = function (response) {
            delete window[callbackName];
            script.remove();
            if (response && response.table) {
                resolve(response.table);
            } else {
                reject(new Error('Invalid JSONP response'));
            }
        };

        script.onerror = () => {
            delete window[callbackName];
            script.remove();
            reject(new Error('JSONP script load failed'));
        };

        setTimeout(() => {
            if (window[callbackName]) {
                delete window[callbackName];
                script.remove();
                reject(new Error('JSONP timeout'));
            }
        }, 8000);

        script.src = url;
        document.head.appendChild(script);
    });
}

// ===== Parse JSONP gviz table into rows =====
function parseMacroGvizTable(table) {
    const rows = [];
    if (!table || !table.rows) return rows;
    for (const row of table.rows) {
        const cells = row.c || [];
        const rowData = cells.map(cell => {
            if (!cell) return '';
            if (cell.f) return cell.f;
            if (cell.v !== null && cell.v !== undefined) return String(cell.v);
            return '';
        });
        rows.push(rowData);
    }
    return rows;
}

// ===== Fetch with JSONP first, CSV fallback =====
async function fetchMacroNews() {
    try {
        console.log('[MacroNews] Fetching via JSONP...');
        const table = await fetchMacroViaJSONP();
        const rows = parseMacroGvizTable(table);
        console.log('[MacroNews] JSONP success, rows:', rows.length);
        return parseMacroRows(rows);
    } catch (e1) {
        console.warn('[MacroNews] JSONP failed:', e1.message, '- trying CSV fetch...');
        try {
            const csvUrl = `https://docs.google.com/spreadsheets/d/${MACRO_SHEET_ID}/gviz/tq?tqx=out:csv&gid=${MACRO_GID}`;
            const resp = await fetch(csvUrl);
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const text = await resp.text();
            const rows = parseMacroCSV(text);
            console.log('[MacroNews] CSV success, rows:', rows.length);
            return parseMacroRows(rows);
        } catch (e2) {
            console.error('[MacroNews] All fetch methods failed:', e2.message);
            return [];
        }
    }
}

// ===== Parse rows (from either JSONP or CSV) into structured news items =====
function parseMacroRows(rows) {
    const results = [];
    let currentDate = '';

    for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row.length < 5) continue;

        const col1 = (row[1] || '').toString().trim();
        const col2 = (row[2] || '').toString().trim();
        const col3 = (row[3] || '').toString().trim();
        const col4 = (row[4] || '').toString().trim();
        const col5 = (row[5] || '').toString().trim();

        // Skip header rows
        if (col1.includes('THỢ SĂN') || col1.includes('AIS') || col1.includes('Ngày')) continue;
        if (col2.includes('Thời gian') || col2.includes('thời gian')) continue;

        // Get date (if present in this row, otherwise use previous)
        if (col1 && /\d{2}\/\d{2}\/\d{4}/.test(col1)) {
            currentDate = col1.match(/\d{2}\/\d{2}\/\d{4}/)[0];
        }

        // Must have session and title
        if (!currentDate) continue;
        const session = col2;
        if (session !== 'Sáng' && session !== 'Chiều') continue;

        const title = col4.replace(/\r?\n/g, ' ').trim();
        if (!title) continue;

        const author = col3.trim();
        const linkRaw = col5.replace(/\r?\n/g, ' ').trim();
        const topic = getMacroTopic(title);

        results.push({
            date: currentDate,
            session: session,
            author: author,
            title: title,
            link: linkRaw,
            image: getMacroImage(currentDate, session),
            dateObj: parseDateVN(currentDate),
            topicId: topic.id,
            topicName: topic.name,
            topicIcon: topic.icon,
        });
    }

    // Sort by date descending (newest first), then Sáng before Chiều
    results.sort((a, b) => {
        const diff = b.dateObj - a.dateObj;
        if (diff !== 0) return diff;
        if (a.session === 'Chiều' && b.session === 'Sáng') return -1;
        if (a.session === 'Sáng' && b.session === 'Chiều') return 1;
        return 0;
    });

    console.log('[MacroNews] Parsed news items:', results.length);
    return results;
}

// ===== CSV Parser (fallback) =====
function parseMacroCSV(text) {
    const rows = [];
    let current = '';
    let inQuotes = false;
    let row = [];

    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (char === '"') {
            if (inQuotes && text[i + 1] === '"') {
                current += '"';
                i++;
            } else {
                inQuotes = !inQuotes;
            }
        } else if (char === ',' && !inQuotes) {
            row.push(current.trim());
            current = '';
        } else if ((char === '\n' || char === '\r') && !inQuotes) {
            if (char === '\r' && text[i + 1] === '\n') i++;
            row.push(current.trim());
            if (row.some(cell => cell !== '')) rows.push(row);
            row = [];
            current = '';
        } else {
            current += char;
        }
    }
    if (current || row.length) {
        row.push(current.trim());
        if (row.some(cell => cell !== '')) rows.push(row);
    }
    return rows;
}

function parseDateVN(dateStr) {
    if (!dateStr) return new Date(0);
    const parts = dateStr.split('/');
    if (parts.length !== 3) return new Date(0);
    return new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0]));
}

function formatDateDisplay(dateStr) {
    if (!dateStr) return '';
    const parts = dateStr.split('/');
    if (parts.length !== 3) return dateStr;
    const months = ['', 'Tháng 1', 'Tháng 2', 'Tháng 3', 'Tháng 4', 'Tháng 5', 'Tháng 6',
        'Tháng 7', 'Tháng 8', 'Tháng 9', 'Tháng 10', 'Tháng 11', 'Tháng 12'];
    const days = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
    const d = new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0]));
    return `${days[d.getDay()]}, ${parts[0]} ${months[parseInt(parts[1])]} ${parts[2]}`;
}

// ===== Render the full Macro News Page =====
async function renderMacroNewsPage() {
    const page = document.getElementById('macro-news-page');
    if (!page) return;
    const container = page.querySelector('.macro-news-container') || page;

    // A refresh (auto-refresh detected new text) vs the very first load —
    // on a refresh, don't wipe the page down to a spinner (that collapses
    // the page height and kicks scroll back to the top) and restore the
    // reader's scroll position afterward instead of leaving it wherever
    // the browser happened to clamp it during the swap.
    const isRefresh = macroNewsLoaded;
    const savedScrollY = isRefresh ? window.scrollY : 0;

    if (!isRefresh) {
        container.innerHTML = `
            <div class="macro-loading">
                <div class="macro-loading-spinner"></div>
                <p>Đang tải Thông tin Vĩ mô...</p>
            </div>
        `;
    }

    if (!macroNewsLoaded) {
        // These two round trips are independent (the image-URL list doesn't
        // need macroNewsData) — fire both now instead of waiting for the
        // news text to resolve before even starting the image list fetch.
        macroAppsScriptListPromise = fetchMacroAppsScriptList();
        macroNewsData = await fetchMacroNews();
        macroNewsLoaded = true;
    }

    macroLightboxItems = [];

    if (!macroNewsData || macroNewsData.length === 0) {
        container.innerHTML = `
            <div class="macro-empty">
                <div class="macro-empty-icon">📰</div>
                <h2>Chưa có dữ liệu tin tức</h2>
                <p>Dữ liệu sẽ được tải tự động từ Google Sheets</p>
                <p style="color:rgba(255,255,255,0.3); margin-top:12px; font-size:0.8rem;">Kiểm tra Console (F12) để xem chi tiết lỗi</p>
            </div>
        `;
        return;
    }

    // "Latest" = the 2 most recent items overall (not just "today"'s Sáng,
    // which used to hide a same-day Chiều that was actually the more
    // recently-edited one). The Sáng/Chiều carousels below still show the
    // FULL history including these same 2 — "latest" is a highlighted
    // preview, not a removal from the browsable carousels.
    const latestItems = macroNewsData.slice(0, 2);

    // Group by session for carousel sections
    const morningItems = macroNewsData.filter(n => n.session === 'Sáng');
    const afternoonItems = macroNewsData.filter(n => n.session === 'Chiều');

    let html = '';

    // ===== INTRO SECTION (alone, full width) =====
    html += `<section class="macro-intro-section macro-fade-section">${renderMacroInfoPanel()}</section>`;

    // ===== LATEST NEWS SECTION (2 full-width posters) =====
    html += renderLatestSection(latestItems);

    // ===== CAROUSEL SECTIONS =====
    if (morningItems.length > 0) {
        html += renderCarouselSection('🌅 Tin tức Buổi Sáng', morningItems, 'morning');
    }

    if (afternoonItems.length > 0) {
        html += renderCarouselSection('🌆 Tin tức Buổi Chiều', afternoonItems, 'afternoon');
    }

    // ===== TOPIC SECTION (browse by chủ đề) — sits right above the =====
    // ===== timeline, since both are "browse the full history" tools =====
    html += renderTopicSection(macroNewsData);

    // All news timeline
    html += renderTimelineSection(macroNewsData);

    container.innerHTML = html;

    if (isRefresh) {
        window.scrollTo(0, savedScrollY);
    }

    // Initialize carousel drag-to-scroll
    initCarouselScroll();

    // Wire up the fade-in/fade-out observer for the freshly-rendered
    // sections (see initMacroFadeSections below).
    initMacroFadeSections();

    // Fill in from the local IndexedDB cache first (fast, no network), then
    // fall back to live Apps Script fetches for whatever's still missing.
    // Neither of these blocks the page, which is already shown above.
    if (!macroImageCacheHydrated) {
        macroImageCacheHydrated = true;
        applyMacroImagesFromIDB(macroNewsData, () => ensureMacroImagesFromAppsScript(macroNewsData));
    } else {
        ensureMacroImagesFromAppsScript(macroNewsData);
    }
}

// ===== Section fade in/out — native IntersectionObserver, not a =====
// ===== hand-rolled scroll-position calculation =====
// A hand-rolled "opacity = f(getBoundingClientRect())" computed on every
// 'scroll' event went through several revisions this session and kept
// coming back reversed/one-directional in practice, likely from some
// interaction between the per-tick math and the browser's own scroll/
// layout timing that don't show up just reading the formula. Instead of
// re-deriving that by hand again, this uses IntersectionObserver — the
// browser's own primitive for exactly this question, and one that is
// inherently and reliably bidirectional (isIntersecting flips true/false
// symmetrically whichever way the target crosses the observed region,
// verified across all browsers, not something this app has to get right
// itself).
//
// rootMargin '-25% 0px -50% 0px' shrinks the observed region down to a
// thin band from 25% to 50% of the viewport height. A section counts as
// "in" only while some part of it overlaps that band, "out" once it's
// either still below the band (hidden until scrolled to) or has scrolled
// entirely above it. That's a much narrower window than "anywhere in the
// top half" — with a wide band, a short section (e.g. the intro panel)
// could still be sitting in the lower part of the top half, still
// "intersecting" and fully visible, at the same time the next section's
// top had already climbed into the SAME wide band from below and started
// showing too — both fully opaque together instead of one taking over
// from the other. The band only applies to sections short enough to
// realistically clear it while still readable — see the Timeline section
// (renderTimelineSection), which deliberately opts out of this fade
// entirely since it can grow arbitrarily tall.
//
// Toggles .macro-fade-visible, which is a plain CSS opacity transition
// (see index.css) — no per-frame inline style writes, so there's nothing
// here for a transition to fight/lag behind.
function initMacroFadeSections() {
    const sections = document.querySelectorAll('.macro-fade-section');
    if (!('IntersectionObserver' in window)) {
        sections.forEach(el => el.classList.add('macro-fade-visible'));
        return;
    }
    const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            entry.target.classList.toggle('macro-fade-visible', entry.isIntersecting);
        });
    }, { rootMargin: '-25% 0px -50% 0px', threshold: 0 });
    sections.forEach(el => observer.observe(el));
}

// ===== Latest News Section (2 most recent items, full width) =====
// The 2 most recent items overall — could be today's Sáng+Chiều, or the
// latest item plus whatever came right before it if today only has one so
// far. Full-bleed posters that slide in from the sides on reveal (see
// .macro-latest-poster CSS) — deliberately separate from the intro panel
// above, which is its own standalone section now.
function renderLatestSection(items) {
    const date = items.length > 0 ? items[0].date : '';
    let html = `
    <section class="macro-latest-section macro-fade-section">
        <div class="macro-hero-header">
            <span class="macro-hero-badge">
                <span class="macro-hero-badge-dot"></span>
                MỚI NHẤT
            </span>
            <span class="macro-hero-header-date">${formatDateDisplay(date)}</span>
        </div>
        <div class="macro-latest-row">`;

    items.forEach((item, idx) => {
        const gradIdx = Math.abs(hashStr(item.title + item.date)) % MACRO_GRADIENTS.length;
        const grad = MACRO_GRADIENTS[gradIdx];
        const gradStyle = `linear-gradient(145deg, ${grad[0]}, ${grad[1]}, ${grad[2]})`;
        const bgStyle = item.image
            ? `url('${item.image}') center/cover no-repeat, ${gradStyle}`
            : gradStyle;
        html += renderNewsCard(item, bgStyle, idx, 'macro-card-latest');
    });

    html += `
        </div>
    </section>`;

    return html;
}

// ===== Topic Section (browse by chủ đề — click a chip to expand its =====
// ===== suggested images below it) =====
// Topics are auto-tagged from the title (see getMacroTopic), not a
// curated field, so this groups by that approximation rather than a
// guaranteed-accurate taxonomy.
// null = no chip expanded yet (nothing shown until the user picks one).
let macroSelectedTopic = null;

function macroGroupByTopic(items) {
    const groups = {};
    items.forEach(item => {
        const id = item.topicId;
        if (!groups[id]) groups[id] = { name: item.topicName, icon: item.topicIcon, items: [] };
        groups[id].items.push(item);
    });
    return groups;
}

// 'other' (catch-all, no keyword matched) sorts last regardless of count —
// it's the least specific bucket, so it reads better as the fallback at the
// bottom of the list than mixed in among the real topics by size.
function macroSortTopicIds(groups) {
    return Object.keys(groups).sort((a, b) => {
        if (a === 'other') return 1;
        if (b === 'other') return -1;
        return groups[b].items.length - groups[a].items.length;
    });
}

function renderTopicSection(items) {
    const groups = macroGroupByTopic(items);
    const topicIds = macroSortTopicIds(groups);
    if (topicIds.length === 0) return '';

    // Keep the current selection only if that topic still exists (e.g.
    // after a refresh) — otherwise stay collapsed rather than guessing one.
    if (macroSelectedTopic && !groups[macroSelectedTopic]) {
        macroSelectedTopic = null;
    }

    let html = `
    <section class="macro-topic-section macro-fade-section">
        <h2 class="macro-section-title">🏷️ Phân chia theo chủ đề</h2>
        <div class="macro-topic-chips">`;

    topicIds.forEach(id => {
        const g = groups[id];
        html += `<button type="button" class="macro-topic-chip${id === macroSelectedTopic ? ' active' : ''}" data-topic="${id}" onclick="toggleMacroTopic('${id}')">${g.icon} ${g.name} <span class="macro-topic-count">${g.items.length}</span></button>`;
    });

    html += `
        </div>
        <div class="macro-topic-grid-wrap${macroSelectedTopic ? ' open' : ''}" id="macro-topic-grid-wrap">
            <div class="macro-topic-panel">
                <div class="macro-topic-nav-row">
                    <div class="macro-carousel-nav">
                        <button type="button" class="macro-carousel-btn" onclick="scrollMacroTopicGrid(-1)">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="15 18 9 12 15 6"/></svg>
                        </button>
                        <button type="button" class="macro-carousel-btn" onclick="scrollMacroTopicGrid(1)">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"/></svg>
                        </button>
                    </div>
                </div>
                <div class="macro-carousel-track macro-topic-track" id="macro-topic-grid">${macroSelectedTopic ? renderMacroTopicGrid(groups[macroSelectedTopic].items) : ''}</div>
            </div>
        </div>
    </section>`;

    return html;
}

function renderMacroTopicGrid(items) {
    if (items.length === 0) return `<p class="macro-timeline-empty">Không có tin thuộc chủ đề này.</p>`;
    // Plain 'macro-card' — same size as the Sáng/Chiều carousel cards
    // (flex: 0 0 200px, 9:16). Renders every item in the topic (not just a
    // preview) since the prev/next arrows are the whole point of scrolling
    // through it — capping the list was what made them dead-end after one
    // click with more images left unreachable.
    return items.map((item, idx) => {
        const gradIdx = Math.abs(hashStr(item.title + item.date)) % MACRO_GRADIENTS.length;
        const grad = MACRO_GRADIENTS[gradIdx];
        const gradStyle = `linear-gradient(145deg, ${grad[0]}, ${grad[1]}, ${grad[2]})`;
        const bgStyle = item.image
            ? `url('${item.image}') center/cover no-repeat, ${gradStyle}`
            : gradStyle;
        return renderNewsCard(item, bgStyle, idx);
    }).join('');
}

// Prev/next buttons above the topic track — same step logic as
// scrollMacroCarousel, minus the marquee-pause handling (this track has no
// ambient auto-scroll to fight with).
function scrollMacroTopicGrid(direction) {
    const track = document.getElementById('macro-topic-grid');
    if (!track) return;
    const cardWidth = track.querySelector('.macro-card')?.offsetWidth || 200;
    const scrollAmount = cardWidth * 2 + 32;
    track.scrollBy({ left: direction * scrollAmount, behavior: 'smooth' });
}

// Clicking a chip pops the suggested images open below the chip row;
// clicking the already-active chip again collapses it back. The wrap
// element (id=macro-topic-grid-wrap) drives the springy open/close
// animation (see .macro-topic-grid-wrap in index.css); the inner grid
// (id=macro-topic-grid) just holds the card markup.
function toggleMacroTopic(topicId) {
    macroSelectedTopic = (macroSelectedTopic === topicId) ? null : topicId;

    document.querySelectorAll('.macro-topic-chip').forEach(el => {
        el.classList.toggle('active', el.dataset.topic === macroSelectedTopic);
    });

    const wrap = document.getElementById('macro-topic-grid-wrap');
    const grid = document.getElementById('macro-topic-grid');
    if (!wrap || !grid) return;

    if (!macroSelectedTopic) {
        wrap.classList.remove('open');
        return;
    }

    const groups = macroGroupByTopic(macroNewsData);
    const g = groups[macroSelectedTopic];
    if (!g) return;

    grid.innerHTML = renderMacroTopicGrid(g.items);
    wrap.classList.add('open');
    // Same on-demand image fetch as everywhere else — a topic expanded into
    // view for the first time may include items never scrolled to before.
    ensureMacroImagesFromAppsScript(g.items);
}

// Static "about" panel — 2-column layout (now that it's a full-width
// section on its own): narrative + CTA badge on the left, the 2 feature
// points as their own elevated cards on the right, instead of everything
// stacked in one narrow column.
function renderMacroInfoPanel() {
    return `
    <div class="macro-info-panel">
        <div class="macro-info-col-left">
            <div class="macro-info-kicker">Giới thiệu sản phẩm</div>
            <h3 class="macro-info-title">"Thông tin Vĩ mô"</h3>
            <p class="macro-info-lead">
                Góc nhìn toàn diện và kịp thời về các chuyển động quan trọng nhất của nền
                kinh tế trong nước cũng như thị trường tài chính quốc tế hàng ngày.
            </p>
            <p class="macro-info-quote">
                Nguồn tham khảo thiết yếu giúp nhà đầu tư nắm bắt nhanh mạch đập kinh tế,
                chủ động xây dựng chiến lược giao dịch hiệu quả và tối ưu hóa danh mục đầu tư.
            </p>
            <div class="macro-info-badge">
                <span class="macro-info-badge-icon">🗓️</span>
                <span><strong>2 tin/ngày</strong> · Lịch phát hành</span>
            </div>
        </div>
        <div class="macro-info-col-right">
            <div class="macro-info-feature-card">
                <span class="macro-info-feature-icon">📡</span>
                <div class="macro-info-feature-title">Cập nhật liên tục</div>
                <div class="macro-info-feature-desc">Xu hướng lãi suất, chính sách tiền tệ, tiến độ giải ngân đầu tư công, chỉ số sản xuất và dòng vốn ngoại...</div>
            </div>
            <div class="macro-info-feature-card">
                <span class="macro-info-feature-icon">🎯</span>
                <div class="macro-info-feature-title">Đánh giá chuyên sâu</div>
                <div class="macro-info-feature-desc">Mức độ tác động cụ thể đến từng nhóm ngành và các mã cổ phiếu liên quan — không chỉ dừng ở tổng hợp sự kiện.</div>
            </div>
        </div>
    </div>`;
}

// ===== Carousel Section (Older News) =====
function renderCarouselSection(title, items, id) {
    let html = `
    <section class="macro-carousel-section macro-fade-section">
        <div class="macro-carousel-header">
            <h2 class="macro-carousel-title">${title}</h2>
            <div class="macro-carousel-nav">
                <button class="macro-carousel-btn macro-carousel-prev" onclick="scrollMacroCarousel('${id}', -1)">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="15 18 9 12 15 6"/></svg>
                </button>
                <button class="macro-carousel-btn macro-carousel-next" onclick="scrollMacroCarousel('${id}', 1)">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"/></svg>
                </button>
            </div>
        </div>
        <div class="macro-carousel-track" id="macro-carousel-${id}">`;

    // Render the list twice back-to-back so the auto-scroll marquee can loop
    // seamlessly (reset scrollLeft by exactly one copy's width with no jump).
    const renderPass = () => {
        items.forEach((item, idx) => {
            const gradIdx = Math.abs(hashStr(item.title + item.date)) % MACRO_GRADIENTS.length;
            const grad = MACRO_GRADIENTS[gradIdx];
            const gradStyle = `linear-gradient(145deg, ${grad[0]}, ${grad[1]}, ${grad[2]})`;
            const bgStyle = item.image
                ? `url('${item.image}') center/cover no-repeat, ${gradStyle}`
                : gradStyle;
            html += renderNewsCard(item, bgStyle, idx);
        });
    };
    renderPass();
    renderPass();

    html += `
        </div>
    </section>`;

    return html;
}

function renderNewsCard(item, bgStyle, idx, extraClass) {
    const linkValid = item.link && item.link.toLowerCase() !== 'link' && item.link.trim().length > 5;
    const itemIdx = registerMacroItem(item);
    const cls = extraClass ? `macro-card ${extraClass}` : 'macro-card';
    const macroKey = macroAppsScriptKey(item.date, item.session);
    return `
    <div class="${cls}" style="--card-bg: ${bgStyle}; --delay: ${idx * 0.05}s" onclick="openMacroLightbox(${itemIdx})" title="Xem ảnh đầy đủ">
        <div class="macro-card-inner">
            <div class="macro-card-bg" data-macro-key="${macroKey}" style="background: ${bgStyle}"></div>
            <div class="macro-card-content">
                <div class="macro-card-date-badge">
                    <span class="macro-card-session-icon">${SESSION_ICONS[item.session] || '📰'}</span>
                    <span>${item.date}</span>
                </div>
                <h3 class="macro-card-title">${escapeHtmlMacro(item.title)}</h3>
                <div class="macro-card-footer">
                    ${linkValid ? `<a href="${escapeHtmlMacro(item.link)}" target="_blank" rel="noopener" class="macro-card-link" onclick="event.stopPropagation()">Đọc →</a>` : ''}
                </div>
            </div>
        </div>
    </div>`;
}

// ===== Timeline Section (all history, filterable by month) =====
let macroTimelineSelectedMonth = null; // 'MM/YYYY', null = default to the latest month present

function macroMonthKey(dateStr) {
    const parts = dateStr.split('/');
    return parts.length === 3 ? `${parts[1]}/${parts[2]}` : '';
}

function macroMonthLabel(monthKey) {
    const months = ['', 'Tháng 1', 'Tháng 2', 'Tháng 3', 'Tháng 4', 'Tháng 5', 'Tháng 6',
        'Tháng 7', 'Tháng 8', 'Tháng 9', 'Tháng 10', 'Tháng 11', 'Tháng 12'];
    const [mm, yyyy] = monthKey.split('/');
    return `${months[parseInt(mm)]}/${yyyy}`;
}

function renderTimelineSection(items) {
    const monthKeys = Array.from(new Set(items.map(i => macroMonthKey(i.date))))
        .filter(Boolean)
        .sort((a, b) => {
            const [am, ay] = a.split('/').map(Number);
            const [bm, by] = b.split('/').map(Number);
            return (by - ay) || (bm - am);
        });

    if (!macroTimelineSelectedMonth || !monthKeys.includes(macroTimelineSelectedMonth)) {
        macroTimelineSelectedMonth = monthKeys[0] || '';
    }

    // No .macro-fade-section on the SECTION itself on purpose — it can
    // grow arbitrarily tall (every date group, all history) and it's the
    // last thing on the page, so fading the whole thing as one block would
    // either trigger while the user is still reading further down inside
    // it, or never trigger at all since there's nothing after it to scroll
    // to. Instead: the header (title + month picker) gets its own fade;
    // the #macro-timeline-body wrapper (id stays stable across month
    // switches, only its innerHTML is replaced) also gets one — mainly so
    // .macro-timeline::before, the connecting vertical line, fades in/out
    // together with it instead of always sitting there at full opacity
    // regardless of which date groups are currently shown; and each
    // individual .macro-timeline-group (one per date, bounded height)
    // gets its own fade too — see renderMacroTimelineBody. So the
    // reveal-as-you-scroll effect still applies throughout, just piece by
    // piece rather than to the whole history at once.
    return `
    <section class="macro-timeline-section">
        <div class="macro-timeline-header macro-fade-section">
            <div class="macro-timeline-title-group">
                <h2 class="macro-section-title">📅 Dòng thời gian tin tức</h2>
                <div class="macro-month-dropdown">
                    <button type="button" class="macro-month-btn" onclick="toggleMacroMonthDropdown(event)">
                        <span id="macro-month-current">${macroMonthLabel(macroTimelineSelectedMonth)}</span>
                        <svg width="12" height="8" viewBox="0 0 12 8" fill="none"><path d="M1 1l5 5 5-5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
                    </button>
                    <div class="macro-month-panel" id="macro-month-panel">
                        ${monthKeys.map(mk => `<div class="macro-month-option${mk === macroTimelineSelectedMonth ? ' active' : ''}" data-month="${mk}" onclick="selectMacroMonth('${mk}')">${macroMonthLabel(mk)}</div>`).join('')}
                    </div>
                </div>
            </div>
        </div>
        <div class="macro-timeline macro-fade-section" id="macro-timeline-body">${renderMacroTimelineBody(items, macroTimelineSelectedMonth)}</div>
    </section>`;
}

// Custom dropdown (not a native <select>) — needed because the native
// options popup can't be styled (no border-radius control in Chrome/Edge).
function toggleMacroMonthDropdown(e) {
    e.stopPropagation();
    document.getElementById('macro-month-panel')?.classList.toggle('open');
}

function selectMacroMonth(monthKey) {
    document.getElementById('macro-month-panel')?.classList.remove('open');
    const label = document.getElementById('macro-month-current');
    if (label) label.textContent = macroMonthLabel(monthKey);
    document.querySelectorAll('.macro-month-option').forEach(el => {
        el.classList.toggle('active', el.dataset.month === monthKey);
    });
    onMacroMonthChange(monthKey);
}

document.addEventListener('click', () => {
    document.getElementById('macro-month-panel')?.classList.remove('open');
});

// Full-bleed poster cards (image fills the whole card, title overlaid) —
// same visual language as the carousel/latest cards, instead of the old
// small-thumbnail-beside-text list rows.
function renderMacroTimelineBody(items, monthKey) {
    const filtered = items.filter(item => macroMonthKey(item.date) === monthKey);
    const grouped = {};
    filtered.forEach(item => {
        if (!grouped[item.date]) grouped[item.date] = [];
        grouped[item.date].push(item);
    });
    const dates = Object.keys(grouped).sort((a, b) => parseDateVN(b) - parseDateVN(a));

    if (dates.length === 0) {
        return `<p class="macro-timeline-empty">Không có tin tức trong tháng này.</p>`;
    }

    let html = '';
    dates.forEach((date) => {
        const dayItems = grouped[date].slice().sort((a, b) => {
            if (a.session === b.session) return 0;
            return a.session === 'Sáng' ? -1 : 1;
        });
        html += `
            <div class="macro-timeline-group macro-fade-section">
                <div class="macro-timeline-date">
                    <div class="macro-timeline-dot"></div>
                    <span>${formatDateDisplay(date)}</span>
                </div>
                <div class="macro-timeline-items">`;

        dayItems.forEach((item) => {
            const itemIdx = registerMacroItem(item);
            const macroKey = macroAppsScriptKey(item.date, item.session);
            const gradIdx = Math.abs(hashStr(item.title + item.date)) % MACRO_GRADIENTS.length;
            const grad = MACRO_GRADIENTS[gradIdx];
            const gradStyle = `linear-gradient(145deg, ${grad[0]}, ${grad[1]}, ${grad[2]})`;
            const bgStyle = item.image
                ? `url('${item.image}') center/cover no-repeat, ${gradStyle}`
                : gradStyle;
            html += `
                    <div class="macro-timeline-item" data-macro-key="${macroKey}" style="background: ${bgStyle}" onclick="openMacroLightbox(${itemIdx})" title="Xem ảnh đầy đủ">
                        <div class="macro-tl-overlay"></div>
                        <div class="macro-tl-badge ${item.session === 'Sáng' ? 'morning' : 'afternoon'}">
                            ${SESSION_ICONS[item.session]} ${item.session}
                        </div>
                        <p class="macro-tl-title">${escapeHtmlMacro(item.title)}</p>
                    </div>`;
        });

        html += `
                </div>
            </div>`;
    });

    return html;
}

function onMacroMonthChange(monthKey) {
    macroTimelineSelectedMonth = monthKey;
    const body = document.getElementById('macro-timeline-body');
    if (!body) return;
    body.innerHTML = renderMacroTimelineBody(macroNewsData, monthKey);
    // The freshly-created .macro-timeline-group divs need their own
    // IntersectionObserver entries — initMacroFadeSections() re-queries
    // .macro-fade-section fresh each call, so this just picks up the new
    // ones (existing sections elsewhere on the page get harmlessly
    // re-observed too).
    initMacroFadeSections();
    // Newly-shown items may still be missing an image (e.g. never scrolled
    // to before) — same live-fetch/DOM-patch path as everywhere else.
    ensureMacroImagesFromAppsScript(macroNewsData);
}

// ===== Carousel Scroll Controls =====
function scrollMacroCarousel(id, direction) {
    const track = document.getElementById(`macro-carousel-${id}`);
    if (!track) return;
    const cardWidth = track.querySelector('.macro-card')?.offsetWidth || 320;
    const scrollAmount = cardWidth * 2 + 24;

    // The ambient marquee (startMacroMarquees) writes track.scrollLeft on
    // every animation frame, which fights a smooth scrollBy() and cancels
    // it out almost instantly — the prev/next buttons otherwise appear to
    // do nothing. Pause it for the scroll, then resume (unless the mouse
    // is now hovering the track, which already pauses it via mouseenter).
    track.__macroPaused = true;
    track.scrollBy({ left: direction * scrollAmount, behavior: 'smooth' });
    const resume = () => {
        if (!track.matches(':hover')) track.__macroPaused = false;
    };
    track.addEventListener('scrollend', resume, { once: true });
    setTimeout(resume, 1000); // fallback for browsers without 'scrollend'
}

const MACRO_DRAG_THRESHOLD = 6; // px of movement before a click becomes a drag

function initCarouselScroll() {
    document.querySelectorAll('.macro-carousel-track').forEach(track => {
        let isDown = false;
        let hasDragged = false; // only true once movement exceeds the threshold
        let startX;
        let scrollLeft;

        track.addEventListener('mousedown', (e) => {
            isDown = true;
            hasDragged = false;
            startX = e.pageX - track.offsetLeft;
            scrollLeft = track.scrollLeft;
        });

        track.addEventListener('mouseleave', () => {
            isDown = false;
            track.classList.remove('dragging');
            track.__macroPaused = false;
        });

        track.addEventListener('mouseenter', () => {
            track.__macroPaused = true;
        });

        track.addEventListener('mouseup', () => {
            isDown = false;
            // Defer clearing 'dragging' so the pointer-events:none it applies
            // to .macro-card outlives the click event this mouseup produces —
            // that's what actually suppresses the click after a real drag.
            // For a plain click (hasDragged stays false) 'dragging' was never
            // added, so the card's onclick fires normally.
            if (hasDragged) requestAnimationFrame(() => track.classList.remove('dragging'));
        });

        track.addEventListener('mousemove', (e) => {
            if (!isDown) return;
            const x = e.pageX - track.offsetLeft;
            const walk = (x - startX) * 1.5;
            if (!hasDragged && Math.abs(walk) > MACRO_DRAG_THRESHOLD) {
                hasDragged = true;
                track.classList.add('dragging');
            }
            if (!hasDragged) return;
            e.preventDefault();
            track.scrollLeft = scrollLeft - walk;
        });

        // Touch support
        let touchStartX = 0;
        let touchScrollLeft = 0;
        track.addEventListener('touchstart', (e) => {
            touchStartX = e.touches[0].pageX;
            touchScrollLeft = track.scrollLeft;
            track.__macroPaused = true;
        }, { passive: true });

        track.addEventListener('touchmove', (e) => {
            const x = e.touches[0].pageX;
            const walk = (touchStartX - x) * 1.2;
            track.scrollLeft = touchScrollLeft + walk;
        }, { passive: true });

        track.addEventListener('touchend', () => {
            track.__macroPaused = false;
        }, { passive: true });
    });

    startMacroMarquees();
}

// ===== Ambient auto-scroll: "Buổi Sáng" drifts one way, "Buổi Chiều" the =====
// ===== other, like a conveyor belt — pauses on hover/drag/touch so users =====
// ===== can read and click normally. =====
function startMacroMarquees() {
    const configs = [
        { id: 'macro-carousel-morning', direction: 1 },
        { id: 'macro-carousel-afternoon', direction: -1 },
    ];

    configs.forEach(({ id, direction }) => {
        const track = document.getElementById(id);
        if (!track) return;

        const halfWidth = track.scrollWidth / 2;
        if (halfWidth <= 0) return;

        // Track position in an independent float accumulator — reading
        // scrollLeft back each frame and adding a sub-pixel delta to it
        // rounds to the same integer forever (never visibly moves), since
        // the DOM property truncates fractional values on read.
        let pos = direction === -1 ? halfWidth : 0;
        track.scrollLeft = pos;

        const speed = 0.4; // px per frame, slow ambient drift
        let wasPaused = false;
        function step() {
            if (!document.body.contains(track)) return; // page re-rendered, stop this loop
            if (track.__macroPaused) {
                wasPaused = true;
            } else {
                // Re-sync from the actual scroll position on every
                // pause→resume transition — drag-scroll, touch, and the
                // prev/next buttons all move track.scrollLeft while
                // paused, but never touch this accumulator. Resuming
                // without re-syncing snaps straight back to the stale
                // pre-pause value, undoing whatever the user just did.
                if (wasPaused) {
                    pos = track.scrollLeft;
                    wasPaused = false;
                }
                pos += direction * speed;
                if (direction === 1 && pos >= halfWidth) {
                    pos -= halfWidth;
                } else if (direction === -1 && pos <= 0) {
                    pos += halfWidth;
                }
                track.scrollLeft = pos;
            }
            requestAnimationFrame(step);
        }
        requestAnimationFrame(step);
    });
}

// ===== Utility =====
function escapeHtmlMacro(text) {
    if (!text) return '';
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return text.replace(/[&<>"']/g, m => map[m]);
}

// Simple string hash for deterministic gradient selection
function hashStr(str) {
    let hash = 0;
    for (let i = 0; i < (str || '').length; i++) {
        hash = ((hash << 5) - hash) + str.charCodeAt(i);
        hash |= 0;
    }
    return hash;
}

// ===== Auto-refresh macro data =====
function startMacroAutoRefresh() {
    setInterval(async () => {
        try {
            const newData = await fetchMacroNews();
            if (newData && newData.length > 0) {
                const oldLatest = macroNewsData.length > 0 ? macroNewsData[0].date + macroNewsData[0].title : '';
                macroNewsData = newData;
                const newLatest = newData[0].date + newData[0].title;
                if (oldLatest !== newLatest && document.getElementById('macro-news-page')?.style.display !== 'none') {
                    macroNewsLoaded = true;
                    renderMacroNewsPage();
                }
            }
        } catch (e) {
            console.warn('[MacroNews] Auto-refresh error:', e.message);
        }
    }, 60000);
}

// ===== Auto-reload macro-images-data.js (picks up images downloaded in the =====
// ===== background by fetch-macro-images.ps1, e.g. via a scheduled task,   =====
// ===== without needing a manual page refresh) =====
function reloadMacroImagesData() {
    return new Promise((resolve) => {
        const prevKeys = (typeof MACRO_IMAGES_DATA !== 'undefined') ? Object.keys(MACRO_IMAGES_DATA).length : 0;
        const script = document.createElement('script');
        script.src = `macro-images-data.js?t=${Date.now()}`;
        script.onload = () => {
            script.remove();
            const newKeys = (typeof MACRO_IMAGES_DATA !== 'undefined') ? Object.keys(MACRO_IMAGES_DATA).length : 0;
            resolve(newKeys !== prevKeys);
        };
        script.onerror = () => {
            script.remove();
            resolve(false);
        };
        document.head.appendChild(script);
    });
}

function startMacroImagesAutoRefresh() {
    setInterval(async () => {
        const pageVisible = document.getElementById('macro-news-page')?.style.display !== 'none';
        if (!pageVisible || macroNewsData.length === 0) return;

        try {
            // Primary path: ask the Apps Script whether any currently-shown
            // item now has an image it didn't before (covers both "image
            // added after the news text" and any row the local snapshot
            // hasn't caught up on yet). Patches the DOM per-item as each
            // arrives — no re-render needed.
            ensureMacroImagesFromAppsScript(macroNewsData);

            // Fallback: pick up whatever the local scraper (if still running
            // on a schedule) has downloaded, same DOM-patch approach.
            const localFileChanged = await reloadMacroImagesData();
            if (localFileChanged) {
                macroNewsData.forEach(item => {
                    if (item.image) return;
                    const image = getMacroImage(item.date, item.session);
                    if (image) {
                        item.image = image;
                        applyMacroImageToDom(macroAppsScriptKey(item.date, item.session), image);
                    }
                });
            }
        } catch (e) {
            console.warn('[MacroNews] Images auto-refresh error:', e.message);
        }
    }, 60 * 1000); // check every 60 seconds, same cadence as the text refresh
}

// Start auto-refresh on load
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        startMacroAutoRefresh();
        startMacroImagesAutoRefresh();
    });
} else {
    startMacroAutoRefresh();
    startMacroImagesAutoRefresh();
}
