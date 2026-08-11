// ===== SPOTLIGHT MODULE - "SPOTLIGHT Vĩ mô & Doanh nghiệp" =====
// Fetches the daily digest (parsed from a Google Doc + matched to a Drive
// image folder by apps-script-spotlight.gs) and renders the page.
//
// Much simpler data flow than macro-news.js: the Apps Script already
// resolves every day's direct image URL server-side in a single response,
// so there's no separate IndexedDB/warm-cache dance needed here — a day's
// image is either already a ready-to-use https URL or it isn't (not yet
// uploaded/renamed by the user), never "pending".
//
// Reuses macro-news.js's generic helpers directly (both files load on
// every page, regardless of which category is showing): MACRO_GRADIENTS,
// hashStr, escapeHtmlMacro, formatDateDisplay, parseDateVN, macroMonthKey,
// macroMonthLabel, registerMacroItem/openMacroLightbox (the lightbox
// doesn't care which page registered an item), initCarouselScroll,
// initMacroFadeSections, scrollMacroCarousel. Where an element needs its
// own class for a document-wide querySelectorAll (chips, month-picker
// options), it carries a spotlight-only class alongside the shared
// macro-* one — shared class for free CSS, unique class so this page's
// JS never touches macro-news.js's (or vice versa) hidden DOM.

const SPOTLIGHT_APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbwH_RZkA8u1t0HDTNk9gbbKnmd9f4FDgMy2aUoiE1u7vU4K06AT6D-jzfZCChGxvzw-/exec';

let spotlightData = []; // newest first
let spotlightLoaded = false;
let spotlightSelectedGroup = null; // null = no chip expanded
let spotlightTimelineMonth = null; // 'MM/YYYY', null = default to latest month present

const SPOTLIGHT_GROUPS = [
    { id: 'vimo_tichcuc', label: 'Vĩ mô - Tích cực', icon: '💚' },
    { id: 'vimo_tieucuc', label: 'Vĩ mô - Tiêu cực', icon: '❤️' },
    { id: 'dn_tichcuc', label: 'Doanh nghiệp - Tích cực', icon: '💚' },
    { id: 'dn_tieucuc', label: 'Doanh nghiệp - Tiêu cực', icon: '❤️' },
    { id: 'muaban', label: 'Mua bán - Cổ tức', icon: '📝' },
];

// ===== Fetch (script-tag injection, same CORS-bypass approach as macro-news.js) =====
function loadSpotlightScriptTag(url, timeoutMs) {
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

async function fetchSpotlightList() {
    try {
        // Generous timeout — normally the Apps Script side reads a
        // pre-warmed cache file (fast), but a cold cache (warm trigger not
        // installed yet, or its very first run hasn't landed) falls back to
        // parsing the whole Doc + Drive folder live, which can take a while
        // with 100+ days of history.
        await loadSpotlightScriptTag(`${SPOTLIGHT_APPS_SCRIPT_URL}?action=list&t=${Date.now()}`, 45000);
        return window.SPOTLIGHT_LIST || [];
    } catch (e) {
        console.warn('[Spotlight] fetch failed:', e.message);
        return [];
    }
}

// ===== Render the full Spotlight page =====
async function renderSpotlightPage() {
    const page = document.getElementById('spotlight-page');
    if (!page) return;
    const container = page.querySelector('.macro-news-container') || page;

    if (!spotlightLoaded) {
        container.innerHTML = `
            <div class="macro-loading">
                <div class="macro-loading-spinner"></div>
                <p>Đang tải Spotlight...</p>
            </div>
        `;
        const list = await fetchSpotlightList();
        spotlightData = list.slice().sort((a, b) => parseDateVN(b.date) - parseDateVN(a.date));
        spotlightLoaded = true;
    }

    if (!spotlightData || spotlightData.length === 0) {
        container.innerHTML = `
            <div class="macro-empty">
                <div class="macro-empty-icon">🔦</div>
                <h2>Chưa có dữ liệu Spotlight</h2>
                <p>Dữ liệu sẽ được tải tự động</p>
            </div>
        `;
        return;
    }

    // Fresh registration for this render — same pattern macro-news.js uses
    // for its own lightbox items (shared array, reset at the top of each
    // full page render).
    macroLightboxItems = [];

    // The Doc's text history goes back to March, but the dd-mm-yyyy.jpg
    // naming convention that links an image to a day only started in
    // August — most older days have no matching image at all. The
    // image-driven sections (hero, carousel, timeline) only make sense for
    // days that actually have one; falls back to the full list if none do
    // at all (e.g. before any image has been uploaded/renamed yet), so
    // those sections aren't just silently empty.
    const imaged = spotlightData.filter(d => d.directUrl);
    const imagedOrAll = imaged.length > 0 ? imaged : spotlightData;

    let html = '';
    html += `<section class="macro-intro-section macro-fade-section">${renderSpotlightInfoPanel()}</section>`;
    html += renderSpotlightTodaySection(imagedOrAll[0]);
    html += renderSpotlightCarousel(imagedOrAll);
    html += renderSpotlightGroupSection(spotlightData);
    html += renderSpotlightTickerSection();
    html += renderSpotlightTimelineSection(imagedOrAll);

    container.innerHTML = html;

    initCarouselScroll();
    initMacroFadeSections();
}

// ===== Intro panel — same 2-column layout as the macro-news one, but its
// ===== own indigo palette (see .spotlight-info-panel in index.css) so it
// ===== doesn't read as just another copy of the macro-news intro. =====
function renderSpotlightInfoPanel() {
    return `
    <div class="macro-info-panel spotlight-info-panel">
        <div class="macro-info-col-left">
            <div class="macro-info-kicker">Giới thiệu sản phẩm</div>
            <h3 class="macro-info-title">"SPOTLIGHT Vĩ mô & Doanh nghiệp"</h3>
            <p class="macro-info-lead">
                Spotlight Vĩ mô và Doanh nghiệp không chỉ là một bản tin. Đây là la bàn
                giúp Quý Khách vững tay chèo mỗi ngày.
            </p>
            <div class="macro-info-badge">
                <span class="macro-info-badge-icon">🔦</span>
                <span>Phát hành lúc <strong>17h30</strong> hằng ngày</span>
            </div>
        </div>
        <div class="macro-info-col-right">
            <div class="macro-info-feature-card">
                <span class="macro-info-feature-icon">🎯</span>
                <div class="macro-info-feature-body">
                    <div class="macro-info-feature-title">Nhận diện tin chính thống Tốt - Xấu</div>
                    <div class="macro-info-feature-desc">Phân loại rõ ràng đâu là tin Tốt, đâu là tin Xấu. Nhìn thấu ngay cơ hội và rủi ro tiềm ẩn.</div>
                </div>
            </div>
            <div class="macro-info-feature-card">
                <span class="macro-info-feature-icon">💡</span>
                <div class="macro-info-feature-body">
                    <div class="macro-info-feature-title">Từ vĩ mô đến cổ phiếu</div>
                    <div class="macro-info-feature-desc">Không chỉ đọc lướt, mà là thấu hiểu tác động của tin tức đến từng doanh nghiệp trong danh mục của mình.</div>
                </div>
            </div>
            <div class="macro-info-feature-card">
                <span class="macro-info-feature-icon">🚨</span>
                <div class="macro-info-feature-body">
                    <div class="macro-info-feature-title">Không bỏ lỡ sự kiện quan trọng</div>
                    <div class="macro-info-feature-desc">Từ chia cổ tức, tăng vốn đến các giao dịch "tiền tỷ"...</div>
                </div>
            </div>
        </div>
    </div>`;
}

// ===== Today's Spotlight — hero image + quick-read text summary beside it =====
function renderSpotlightTodaySection(day) {
    const itemIdx = registerSpotlightLightboxItem(day);
    const bgStyle = spotlightBgStyle_(day);

    return `
    <section class="macro-latest-section macro-fade-section">
        <div class="macro-hero-header">
            <span class="macro-hero-badge">
                <span class="macro-hero-badge-dot"></span>
                MỚI NHẤT
            </span>
            <span class="macro-hero-header-date">${formatDateDisplay(day.date)}</span>
        </div>
        <div class="spotlight-today-row">
            <div class="spotlight-today-card" style="background: ${bgStyle}" onclick="openMacroLightbox(${itemIdx})" title="Xem ảnh đầy đủ">
                <div class="macro-card-bg"></div>
                <div class="spotlight-today-date-badge">📅 ${day.date}</div>
            </div>
            <div class="spotlight-today-summary">${renderSpotlightQuickSummary(day)}</div>
        </div>
    </section>`;
}

function renderSpotlightQuickSummary(day) {
    const groups = [
        { label: 'Vĩ mô - Tích cực', icon: '💚', cls: 'positive', items: day.vimo.tichcuc },
        { label: 'Vĩ mô - Tiêu cực', icon: '❤️', cls: 'negative', items: day.vimo.tieucuc },
        { label: 'Doanh nghiệp - Tích cực', icon: '💚', cls: 'positive', items: day.doanhnghiep.tichcuc.map(spotlightItemText_) },
        { label: 'Doanh nghiệp - Tiêu cực', icon: '❤️', cls: 'negative', items: day.doanhnghiep.tieucuc.map(spotlightItemText_) },
    ];
    const html = groups.filter(g => g.items.length > 0).map(g => `
        <div class="spotlight-summary-group">
            <div class="spotlight-summary-label ${g.cls}">${g.icon} ${g.label}</div>
            <ul class="spotlight-summary-list">
                ${g.items.slice(0, 3).map(t => `<li>${escapeHtmlMacro(t)}</li>`).join('')}
            </ul>
        </div>`).join('');
    return html || `<p class="macro-timeline-empty">Chưa có dữ liệu chi tiết cho ngày này.</p>`;
}

// "VNM: Vinamilk ..." -> "VNM: Vinamilk ..." (already formatted server-side
// as {ticker, content} — this just re-joins it for display).
function spotlightItemText_(item) {
    return item.ticker ? `${item.ticker}: ${item.content}` : item.content;
}

function spotlightBgStyle_(day) {
    const gradIdx = Math.abs(hashStr(day.date)) % MACRO_GRADIENTS.length;
    const grad = MACRO_GRADIENTS[gradIdx];
    const gradStyle = `linear-gradient(145deg, ${grad[0]}, ${grad[1]}, ${grad[2]})`;
    return day.directUrl ? `url('${day.directUrl}') center/cover no-repeat, ${gradStyle}` : gradStyle;
}

function registerSpotlightLightboxItem(day) {
    return registerMacroItem({
        date: day.date,
        session: 'Spotlight',
        title: `SPOTLIGHT Vĩ mô & Doanh nghiệp ngày ${day.date}`,
        image: day.directUrl,
        link: '',
    });
}

// ===== Carousel of recent days (everything except today, already shown above) =====
function renderSpotlightCarousel(days) {
    const rest = days.slice(1);
    if (rest.length === 0) return '';

    let html = `
    <section class="macro-carousel-section macro-fade-section">
        <div class="macro-carousel-header">
            <h2 class="macro-carousel-title">🗓️ Các ngày gần đây</h2>
            <div class="macro-carousel-nav">
                <button class="macro-carousel-btn macro-carousel-prev" onclick="scrollMacroCarousel('spotlight', -1)">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="15 18 9 12 15 6"/></svg>
                </button>
                <button class="macro-carousel-btn macro-carousel-next" onclick="scrollMacroCarousel('spotlight', 1)">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="9 18 15 12 9 6"/></svg>
                </button>
            </div>
        </div>
        <div class="macro-carousel-track" id="macro-carousel-spotlight">`;

    rest.forEach((day, idx) => { html += renderSpotlightCard(day, idx); });

    html += `
        </div>
    </section>`;
    return html;
}

function renderSpotlightCard(day, idx) {
    const bgStyle = spotlightBgStyle_(day);
    const itemIdx = registerSpotlightLightboxItem(day);
    return `
    <div class="macro-card" style="--card-bg: ${bgStyle}; --delay: ${idx * 0.05}s" onclick="openMacroLightbox(${itemIdx})" title="Xem ảnh đầy đủ">
        <div class="macro-card-inner">
            <div class="macro-card-bg" style="background: ${bgStyle}"></div>
            <div class="macro-card-content">
                <div class="macro-card-date-badge"><span>📅</span><span>${day.date}</span></div>
                <h3 class="macro-card-title">${escapeHtmlMacro(spotlightHighlight_(day))}</h3>
            </div>
        </div>
    </div>`;
}

// One representative headline for a card — first positive macro item, else
// first positive business item, else a generic fallback.
function spotlightHighlight_(day) {
    if (day.vimo.tichcuc[0]) return day.vimo.tichcuc[0];
    if (day.doanhnghiep.tichcuc[0]) return spotlightItemText_(day.doanhnghiep.tichcuc[0]);
    return 'Xem chi tiết bản tin';
}

// ===== Group filter (chips) — real text data, not keyword-guessed like =====
// ===== the macro-news Topic section, since this content already comes   =====
// ===== pre-tagged by mảng/sentiment from the Doc. =====
function spotlightGroupItems(days, groupId) {
    const out = [];
    days.forEach(day => {
        let items = [];
        if (groupId === 'vimo_tichcuc') items = day.vimo.tichcuc.map(t => ({ ticker: null, content: t }));
        else if (groupId === 'vimo_tieucuc') items = day.vimo.tieucuc.map(t => ({ ticker: null, content: t }));
        else if (groupId === 'dn_tichcuc') items = day.doanhnghiep.tichcuc;
        else if (groupId === 'dn_tieucuc') items = day.doanhnghiep.tieucuc;
        else if (groupId === 'muaban') items = day.muaban;
        items.forEach(it => out.push({ date: it.date || day.date, ticker: it.ticker, content: it.content }));
    });
    return out; // already newest-first, since `days` is newest-first
}

function renderSpotlightGroupSection(days) {
    let html = `
    <section class="macro-topic-section macro-fade-section">
        <h2 class="macro-section-title">🏷️ Lọc theo nhóm tin</h2>
        <div class="macro-topic-chips">`;

    SPOTLIGHT_GROUPS.forEach(g => {
        const count = spotlightGroupItems(days, g.id).length;
        html += `<button type="button" class="macro-topic-chip spotlight-chip${g.id === spotlightSelectedGroup ? ' active' : ''}" data-group="${g.id}" onclick="toggleSpotlightGroup('${g.id}')">${g.icon} ${g.label} <span class="macro-topic-count">${count}</span></button>`;
    });

    html += `
        </div>
        <div class="macro-topic-grid-wrap${spotlightSelectedGroup ? ' open' : ''}" id="spotlight-group-wrap">
            <div class="macro-topic-panel">
                <div class="spotlight-list" id="spotlight-group-list">${spotlightSelectedGroup ? renderSpotlightList(spotlightGroupItems(days, spotlightSelectedGroup)) : ''}</div>
            </div>
        </div>
    </section>`;
    return html;
}

function renderSpotlightList(items) {
    if (items.length === 0) return `<p class="macro-timeline-empty">Chưa có tin thuộc nhóm này.</p>`;
    return items.map(it => `
        <div class="spotlight-list-item" onclick="openSpotlightDayByDate('${it.date}')" title="Xem ảnh ngày ${it.date}">
            <span class="spotlight-list-date">${it.date}</span>
            ${it.ticker ? `<span class="spotlight-list-ticker">${escapeHtmlMacro(it.ticker)}</span>` : ''}
            <span class="spotlight-list-content">${escapeHtmlMacro(it.content)}</span>
        </div>`).join('');
}

function openSpotlightDayByDate(date) {
    const day = spotlightData.find(d => d.date === date);
    if (!day) return;
    openMacroLightbox(registerSpotlightLightboxItem(day));
}

// Clicking a chip pops the list open below the chip row; clicking the
// already-active chip again collapses it back — same interaction as the
// macro-news Topic section's toggleMacroTopic.
function toggleSpotlightGroup(groupId) {
    spotlightSelectedGroup = (spotlightSelectedGroup === groupId) ? null : groupId;

    document.querySelectorAll('.spotlight-chip').forEach(el => {
        el.classList.toggle('active', el.dataset.group === spotlightSelectedGroup);
    });

    const wrap = document.getElementById('spotlight-group-wrap');
    const list = document.getElementById('spotlight-group-list');
    if (!wrap || !list) return;

    if (!spotlightSelectedGroup) {
        wrap.classList.remove('open');
        return;
    }

    list.innerHTML = renderSpotlightList(spotlightGroupItems(spotlightData, spotlightSelectedGroup));
    wrap.classList.add('open');
}

// ===== Ticker search — client-side filter over Doanh nghiệp + Mua bán =====
// ===== items, the two buckets that actually carry ticker prefixes. =====
function renderSpotlightTickerSection() {
    return `
    <section class="macro-topic-section macro-fade-section">
        <h2 class="macro-section-title">🔍 Tìm theo mã cổ phiếu</h2>
        <input type="text" id="spotlight-ticker-input" class="spotlight-ticker-input"
            placeholder="Nhập mã CP, ví dụ: VNM..." maxlength="10"
            oninput="onSpotlightTickerInput(this.value)">
        <div class="spotlight-list" id="spotlight-ticker-results"></div>
    </section>`;
}

function onSpotlightTickerInput(raw) {
    const results = document.getElementById('spotlight-ticker-results');
    if (!results) return;
    const ticker = raw.trim().toUpperCase();
    if (!ticker) { results.innerHTML = ''; return; }

    const matches = [];
    spotlightData.forEach(day => {
        [...day.doanhnghiep.tichcuc, ...day.doanhnghiep.tieucuc, ...day.muaban].forEach(it => {
            if (it.ticker === ticker) matches.push({ date: day.date, ticker: it.ticker, content: it.content });
        });
    });

    results.innerHTML = matches.length
        ? renderSpotlightList(matches)
        : `<p class="macro-timeline-empty">Không tìm thấy mã "${escapeHtmlMacro(ticker)}" trong dữ liệu hiện có.</p>`;
}

// ===== Timeline (all history, filterable by month) — reuses every =====
// ===== macro-timeline-* CSS class from macro-news.js as-is. =====
function renderSpotlightTimelineSection(days) {
    const monthKeys = Array.from(new Set(days.map(d => macroMonthKey(d.date))))
        .filter(Boolean)
        .sort((a, b) => {
            const [am, ay] = a.split('/').map(Number);
            const [bm, by] = b.split('/').map(Number);
            return (by - ay) || (bm - am);
        });

    if (!spotlightTimelineMonth || !monthKeys.includes(spotlightTimelineMonth)) {
        spotlightTimelineMonth = monthKeys[0] || '';
    }

    return `
    <section class="macro-timeline-section">
        <div class="macro-timeline-header macro-fade-section">
            <div class="macro-timeline-title-group">
                <h2 class="macro-section-title">📅 Dòng thời gian Spotlight</h2>
                <div class="macro-month-dropdown">
                    <button type="button" class="macro-month-btn" onclick="toggleSpotlightMonthDropdown(event)">
                        <span id="spotlight-month-current">${macroMonthLabel(spotlightTimelineMonth)}</span>
                        <svg width="12" height="8" viewBox="0 0 12 8" fill="none"><path d="M1 1l5 5 5-5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
                    </button>
                    <div class="macro-month-panel" id="spotlight-month-panel">
                        ${monthKeys.map(mk => `<div class="macro-month-option spotlight-month-option${mk === spotlightTimelineMonth ? ' active' : ''}" data-month="${mk}" onclick="selectSpotlightMonth('${mk}')">${macroMonthLabel(mk)}</div>`).join('')}
                    </div>
                </div>
            </div>
        </div>
        <div class="macro-timeline macro-fade-section" id="spotlight-timeline-body">${renderSpotlightTimelineBody(days, spotlightTimelineMonth)}</div>
    </section>`;
}

function toggleSpotlightMonthDropdown(e) {
    e.stopPropagation();
    document.getElementById('spotlight-month-panel')?.classList.toggle('open');
}

function selectSpotlightMonth(monthKey) {
    document.getElementById('spotlight-month-panel')?.classList.remove('open');
    const label = document.getElementById('spotlight-month-current');
    if (label) label.textContent = macroMonthLabel(monthKey);
    document.querySelectorAll('.spotlight-month-option').forEach(el => {
        el.classList.toggle('active', el.dataset.month === monthKey);
    });
    onSpotlightMonthChange(monthKey);
}

document.addEventListener('click', () => {
    document.getElementById('spotlight-month-panel')?.classList.remove('open');
});

function onSpotlightMonthChange(monthKey) {
    spotlightTimelineMonth = monthKey;
    const body = document.getElementById('spotlight-timeline-body');
    if (!body) return;
    body.innerHTML = renderSpotlightTimelineBody(spotlightData, monthKey);
    // Newly-created .macro-timeline-group divs need their own observer
    // entries — same re-observe pattern macro-news.js uses on month change.
    initMacroFadeSections();
}

function renderSpotlightTimelineBody(days, monthKey) {
    const filtered = days.filter(d => macroMonthKey(d.date) === monthKey);
    if (filtered.length === 0) {
        return `<p class="macro-timeline-empty">Không có Spotlight trong tháng này.</p>`;
    }

    let html = '';
    filtered.forEach(day => {
        const itemIdx = registerSpotlightLightboxItem(day);
        const bgStyle = spotlightBgStyle_(day);
        html += `
            <div class="macro-timeline-group macro-fade-section">
                <div class="macro-timeline-date">
                    <div class="macro-timeline-dot"></div>
                    <span>${formatDateDisplay(day.date)}</span>
                </div>
                <div class="macro-timeline-items">
                    <div class="macro-timeline-item" style="background: ${bgStyle}" onclick="openMacroLightbox(${itemIdx})" title="Xem ảnh đầy đủ">
                        <div class="macro-tl-overlay"></div>
                        <p class="macro-tl-title">${escapeHtmlMacro(spotlightHighlight_(day))}</p>
                    </div>
                </div>
            </div>`;
    });
    return html;
}
