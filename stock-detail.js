// ===== stock-detail.js =====
// Trang chi tiết cổ phiếu với dữ liệu từ Google Sheets (danh mục tư vấn) + Simplize / VNDirect / SSI API (dữ liệu thị trường real-time)

// ===== Config =====
const SHEET_ID = '1sl21x_EG38ItwBV9Un2bgVSx4mduh5tl1cvgH-qMDfU';
const ADVISORY_GID = '0';

let currentTicker = '';
let candlestickChart = null;
let volumeChart = null;
let currentPeriod = 30;
let ohlcvData = [];

// ===== URL Param =====
function getUrlParam(name) {
    return new URLSearchParams(window.location.search).get(name) || '';
}

// ===== Format Helpers =====
function fmt(num, decimals = 2) {
    if (num === null || num === undefined || isNaN(num)) return '--';
    return Number(num).toLocaleString('vi-VN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}
function fmtPrice(num) { return fmt(num, 2); }
function fmtBigNum(num) {
    if (!num || isNaN(num)) return '--';
    const n = Math.abs(Number(num));
    if (n >= 1e12) return (num / 1e12).toFixed(2) + ' nghìn tỷ';
    if (n >= 1e9) return (num / 1e9).toFixed(2) + ' tỷ';
    if (n >= 1e6) return (num / 1e6).toFixed(2) + ' triệu';
    return num.toLocaleString('vi-VN');
}

function parseVNum(val) {
    if (val === null || val === undefined) return null;
    const str = String(val).trim();
    if (!str || str === '--') return null;
    let cleaned = str.replace(/[^\d,.-]/g, '');
    if (cleaned.includes(',') && !cleaned.includes('.')) {
        cleaned = cleaned.replace(',', '.');
    } else if (cleaned.includes('.') && cleaned.includes(',')) {
        cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    }
    const n = parseFloat(cleaned);
    return isNaN(n) ? null : n;
}

function parseVPercent(val) {
    if (val === null || val === undefined) return null;
    const str = String(val).trim();
    if (!str || str === '--') return null;
    let n = parseVNum(str);
    if (n !== null && Math.abs(n) < 1 && str.includes('%')) {
        n = n * 100;
    }
    return n;
}

// ===== CSV Parser =====
function parseCSVFull(csv) {
    if (!csv || csv.trim() === '') return [];
    const lines = csv.trim().split('\n');
    const result = [];
    for (let i = 0; i < lines.length; i++) {
        const cols = parseCSVLine(lines[i]);
        const cleaned = cols.map(c => c.replace(/^"|"$/g, '').trim());
        result.push(cleaned);
    }
    return result;
}

function parseCSVLine(line) {
    const result = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
            if (inQuotes && line[i + 1] === '"') { current += '"'; i++; }
            else { inQuotes = !inQuotes; }
        } else if (ch === ',' && !inQuotes) {
            result.push(current); current = '';
        } else {
            current += ch;
        }
    }
    result.push(current);
    return result;
}

// ===== Google Sheets Fetching (JSONP + CSV Fallback) =====
function fetchSheetJSONP(gid) {
    return new Promise((resolve, reject) => {
        const callbackName = 'gvizDetail_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
        const script = document.createElement('script');
        const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:json;responseHandler:${callbackName}&gid=${gid}`;

        window[callbackName] = function(response) {
            delete window[callbackName];
            script.remove();
            if (response && response.table && response.table.rows) {
                const rows = response.table.rows.map(r => (r.c || []).map(cell => cell ? (cell.f || cell.v || '') : ''));
                resolve(rows);
            } else {
                reject(new Error('Invalid GViz response'));
            }
        };

        script.onerror = () => {
            delete window[callbackName];
            script.remove();
            reject(new Error('JSONP error'));
        };

        setTimeout(() => {
            if (window[callbackName]) {
                delete window[callbackName];
                script.remove();
                reject(new Error('JSONP timeout'));
            }
        }, 10000);

        script.src = url;
        document.head.appendChild(script);
    });
}

async function fetchSheetCSV(gid) {
    const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&gid=${gid}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('CSV fetch HTTP ' + res.status);
    const text = await res.text();
    return parseCSVFull(text);
}

const HOT_ADVISORY_GID = '0';
const WEALTH_ADVISORY_GID = '1418765392';

async function fetchRowsForGid(gid) {
    try {
        return await fetchSheetJSONP(gid);
    } catch (e1) {
        console.warn(`JSONP failed for GID ${gid}, trying CSV fallback...`, e1);
        try {
            return await fetchSheetCSV(gid);
        } catch (e2) {
            console.error(`CSV fetch failed for GID ${gid}:`, e2);
            return [];
        }
    }
}

async function getSheetAdvisoryRows() {
    const [rows1, rows2] = await Promise.all([
        fetchRowsForGid(HOT_ADVISORY_GID),
        fetchRowsForGid(WEALTH_ADVISORY_GID)
    ]);
    return [...rows1, ...rows2];
}

// ===== Find stock row in sheet =====
function findStockInRows(rows, targetTicker) {
    if (!rows || rows.length === 0) return null;
    const tickerUpper = targetTicker.trim().toUpperCase();

    let advisoryDate = '';
    // Extract date from top rows
    for (const r of rows) {
        if (!r) continue;
        for (const cell of r) {
            const str = String(cell || '').trim();
            if (/^\d{2}\/\d{2}\/\d{4}$/.test(str)) {
                advisoryDate = str;
                break;
            }
        }
        if (advisoryDate) break;
    }

    for (const row of rows) {
        if (!row || row.length < 3) continue;

        let tickerColIdx = -1;
        for (let c = 0; c < Math.min(row.length, 5); c++) {
            const val = String(row[c] || '').replace(/"/g, '').trim().toUpperCase();
            if (val === tickerUpper) {
                tickerColIdx = c;
                break;
            }
        }

        if (tickerColIdx >= 0) {
            const base = tickerColIdx === 2 ? 0 : (tickerColIdx - 2);

            const getVal = (i) => {
                const idx = i + base;
                return idx >= 0 && idx < row.length ? String(row[idx] || '').trim() : '';
            };

            const sector = getVal(3);
            const recommendation = getVal(4);
            const trend = getVal(5);
            const buyPriceRaw = getVal(6);
            const stopLossRaw = getVal(7);
            const targetPriceRaw = getVal(8);
            const returnRaw = getVal(9);
            const analysis = getVal(10);
            const pt = getVal(11);

            return {
                ticker: tickerUpper,
                sector: sector || '--',
                recommendation: recommendation || '--',
                trend: trend || '--',
                buyPrice: parseVNum(buyPriceRaw),
                stopLoss: parseVNum(stopLossRaw),
                stopLossStr: stopLossRaw,
                targetPrice: parseVNum(targetPriceRaw),
                expectedReturn: parseVPercent(returnRaw),
                analysis: analysis,
                priceTarget: pt,
                advisoryDate: advisoryDate || '--'
            };
        }
    }
    return null;
}

// ===== Market Data Fetching (Simplize + VNDirect + SSI) =====
async function fetchMarketData(ticker) {
    let quote = null;
    let history = null;

    // 1. Try Simplize API for Price, P/E, EPS, ROE, Market Cap, Exchange
    try {
        const res = await fetch(`https://api.simplize.vn/api/company/summary/${ticker}`, { signal: AbortSignal.timeout(6000) });
        if (res.ok) {
            const json = await res.json();
            const data = json && json.data ? json.data : null;
            if (data) {
                const priceRaw = data.priceClose || data.priceReferrance;
                const price = priceRaw > 1000 ? priceRaw / 1000 : priceRaw;
                const ref = data.priceReferrance ? (data.priceReferrance > 1000 ? data.priceReferrance / 1000 : data.priceReferrance) : null;
                const chg = data.netChange !== undefined && data.netChange !== null ? (Math.abs(data.netChange) > 500 ? data.netChange / 1000 : data.netChange) : (ref && price ? price - ref : 0);
                const chgPct = data.pctChange !== undefined && data.pctChange !== null ? data.pctChange : (ref && price ? (chg / ref * 100) : 0);

                quote = {
                    source: 'Simplize / FireAnt',
                    price: price,
                    refPrice: ref,
                    change: chg,
                    changePct: chgPct,
                    high: data.priceHigh > 1000 ? data.priceHigh / 1000 : data.priceHigh,
                    low: data.priceLow > 1000 ? data.priceLow / 1000 : data.priceLow,
                    volume: data.volume || data.volume10dAvg,
                    marketCap: data.marketCap,
                    pe: data.peRatio,
                    eps: data.epsRatio,
                    roe: data.roe,
                    exchange: data.stockExchange || 'HOSE/HNX'
                };
            }
        }
    } catch (e) {
        console.warn('Simplize quote fetch failed:', e.message);
    }

    // 2. Try VNDirect DChart for OHLCV History
    try {
        const toTs = Math.floor(Date.now() / 1000);
        const fromTs = toTs - 365 * 86400;
        const res = await fetch(`https://dchart-api.vndirect.com.vn/dchart/history?symbol=${ticker}&resolution=D&from=${fromTs}&to=${toTs}`, { signal: AbortSignal.timeout(8000) });
        if (res.ok) {
            const data = await res.json();
            if (data && data.s === 'ok' && data.c && data.c.length > 0) {
                const len = data.c.length;
                history = [];
                for (let i = 0; i < len; i++) {
                    const o = data.o[i] > 1000 ? data.o[i] / 1000 : data.o[i];
                    const h = data.h[i] > 1000 ? data.h[i] / 1000 : data.h[i];
                    const l = data.l[i] > 1000 ? data.l[i] / 1000 : data.l[i];
                    const c = data.c[i] > 1000 ? data.c[i] / 1000 : data.c[i];
                    const ts = data.t[i];
                    const dateStr = new Date(ts * 1000).toISOString().slice(0, 10);
                    history.push({
                        tradingDate: dateStr,
                        open: o,
                        high: h,
                        low: l,
                        close: c,
                        volume: data.v[i] || 0
                    });
                }

                if (!quote && history.length > 0) {
                    const last = history[history.length - 1];
                    const prev = history.length > 1 ? history[history.length - 2] : last;
                    const chg = last.close - prev.close;
                    const chgPct = prev.close ? (chg / prev.close * 100) : 0;
                    quote = {
                        source: 'VNDirect',
                        price: last.close,
                        refPrice: prev.close,
                        change: chg,
                        changePct: chgPct,
                        high: last.high,
                        low: last.low,
                        volume: last.volume,
                        marketCap: null,
                        pe: null,
                        eps: null,
                        roe: null,
                        exchange: 'HOSE/HNX'
                    };
                }
            }
        }
    } catch (e) {
        console.warn('VNDirect DChart fetch failed:', e.message);
    }

    // 3. Try SSI DChart Fallback for OHLCV History
    if (!history || history.length === 0) {
        try {
            const toTs = Math.floor(Date.now() / 1000);
            const fromTs = toTs - 365 * 86400;
            const res = await fetch(`https://iboard-api.ssi.com.vn/dchart/api/history?symbol=${ticker}&resolution=D&from=${fromTs}&to=${toTs}`, { signal: AbortSignal.timeout(8000) });
            if (res.ok) {
                const data = await res.json();
                if (data && data.s === 'ok' && data.c && data.c.length > 0) {
                    const len = data.c.length;
                    history = [];
                    for (let i = 0; i < len; i++) {
                        const o = data.o[i] > 1000 ? data.o[i] / 1000 : data.o[i];
                        const h = data.h[i] > 1000 ? data.h[i] / 1000 : data.h[i];
                        const l = data.l[i] > 1000 ? data.l[i] / 1000 : data.l[i];
                        const c = data.c[i] > 1000 ? data.c[i] / 1000 : data.c[i];
                        const ts = data.t[i];
                        const dateStr = new Date(ts * 1000).toISOString().slice(0, 10);
                        history.push({
                            tradingDate: dateStr,
                            open: o,
                            high: h,
                            low: l,
                            close: c,
                            volume: data.v[i] || 0
                        });
                    }

                    if (!quote && history.length > 0) {
                        const last = history[history.length - 1];
                        const prev = history.length > 1 ? history[history.length - 2] : last;
                        const chg = last.close - prev.close;
                        const chgPct = prev.close ? (chg / prev.close * 100) : 0;
                        quote = {
                            source: 'SSI iBoard',
                            price: last.close,
                            refPrice: prev.close,
                            change: chg,
                            changePct: chgPct,
                            high: last.high,
                            low: last.low,
                            volume: last.volume,
                            marketCap: null,
                            pe: null,
                            eps: null,
                            roe: null,
                            exchange: 'HOSE/HNX'
                        };
                    }
                }
            }
        } catch (e) {
            console.warn('SSI DChart fetch failed:', e.message);
        }
    }

    return { quote, history };
}

// ===== Render Candlestick (ECharts) =====
function renderCandlestick(data, period) {
    const el = document.getElementById('candlestick-chart');
    if (!el) return;

    const sliced = data.slice(-period);
    if (sliced.length === 0) {
        el.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:300px;color:var(--text-muted);font-size:14px;">Không đủ dữ liệu cho khoảng thời gian này.</div>';
        return;
    }

    const dates = sliced.map(d => {
        const dateStr = d.tradingDate || d.date || '';
        if (dateStr.includes('-')) {
            const parts = dateStr.split('-');
            return parts.length === 3 ? `${parts[2]}/${parts[1]}` : dateStr;
        }
        return dateStr;
    });

    const ohlc = sliced.map(d => [d.open, d.close, d.low, d.high]);
    const volumes = sliced.map(d => d.volume || 0);

    const isDark = document.body.classList.contains('dark-theme');
    const textColor = isDark ? '#cbd5e1' : '#475569';
    const lineColor = isDark ? '#334155' : '#e2e8f0';
    const upColor = '#10b981';
    const downColor = '#ef4444';

    if (!candlestickChart) {
        candlestickChart = echarts.init(el, null, { renderer: 'canvas' });
    }

    const option = {
        backgroundColor: 'transparent',
        animation: true,
        animationDuration: 800,
        tooltip: {
            trigger: 'axis',
            axisPointer: { type: 'cross' },
            backgroundColor: isDark ? '#1e293b' : '#fff',
            borderColor: isDark ? '#334155' : '#e2e8f0',
            textStyle: { color: textColor, fontSize: 12, fontFamily: 'Inter' },
            formatter: function(params) {
                const c = params[0];
                if (!c) return '';
                const [open, close, low, high] = c.value;
                const color = close >= open ? upColor : downColor;
                return `<div style="font-weight:700;margin-bottom:6px;">${c.name}</div>
                    <div>Mở cửa: <strong style="color:${color}">${fmtPrice(open)}</strong></div>
                    <div>Đóng cửa: <strong style="color:${color}">${fmtPrice(close)}</strong></div>
                    <div>Cao nhất: <strong style="color:${upColor}">${fmtPrice(high)}</strong></div>
                    <div>Thấp nhất: <strong style="color:${downColor}">${fmtPrice(low)}</strong></div>`;
            }
        },
        grid: { left: 65, right: 20, top: 20, bottom: 80 },
        xAxis: {
            type: 'category',
            data: dates,
            axisLine: { lineStyle: { color: lineColor } },
            axisLabel: { color: textColor, fontSize: 11, rotate: 40 },
            splitLine: { show: false }
        },
        yAxis: {
            type: 'value',
            position: 'left',
            scale: true,
            axisLine: { show: false },
            axisTick: { show: false },
            axisLabel: {
                color: textColor, fontSize: 11, fontFamily: 'JetBrains Mono',
                formatter: v => fmtPrice(v)
            },
            splitLine: { lineStyle: { color: lineColor, type: 'dashed' } }
        },
        dataZoom: [
            { type: 'inside', start: 0, end: 100 },
            {
                type: 'slider', bottom: 0, height: 28,
                borderColor: lineColor,
                textStyle: { color: textColor },
                handleStyle: { color: '#4f46e5' },
                dataBackground: { areaStyle: { color: 'rgba(79,70,229,0.1)' } }
            }
        ],
        series: [{
            type: 'candlestick',
            data: ohlc,
            itemStyle: {
                color: upColor,
                color0: downColor,
                borderColor: upColor,
                borderColor0: downColor,
                borderWidth: 1.5
            }
        }]
    };

    candlestickChart.setOption(option, true);
    window.addEventListener('resize', () => candlestickChart?.resize());

    renderVolumeChart(dates, volumes, ohlc, isDark);
}

function renderVolumeChart(dates, volumes, ohlc, isDark) {
    const ctx = document.getElementById('volume-chart-canvas');
    if (!ctx) return;
    if (volumeChart) { volumeChart.destroy(); volumeChart = null; }

    const upColor = 'rgba(16,185,129,0.55)';
    const downColor = 'rgba(239,68,68,0.55)';
    const barColors = ohlc.map(([open, close]) => close >= open ? upColor : downColor);

    volumeChart = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: dates,
            datasets: [{
                data: volumes,
                backgroundColor: barColors,
                borderRadius: 2,
                borderSkipped: false
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: ctx => 'KL: ' + Number(ctx.raw).toLocaleString('vi-VN')
                    }
                }
            },
            scales: {
                x: { display: false },
                y: {
                    display: true,
                    position: 'left',
                    ticks: {
                        color: isDark ? '#94a3b8' : '#94a3b8',
                        font: { size: 10 },
                        callback: v => v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : (v / 1000).toFixed(0) + 'K'
                    },
                    grid: { display: false }
                }
            }
        }
    });
}

// ===== Render Price Levels =====
function renderPriceLevels(buyPrice, currentPrice, targetPrice, stopLoss) {
    const container = document.getElementById('price-levels-content');
    if (!container) return;

    const allPrices = [buyPrice, currentPrice, targetPrice, stopLoss].filter(p => p !== null && p !== undefined && !isNaN(p) && p > 0);
    if (allPrices.length === 0) {
        container.innerHTML = '<p style="color:var(--text-muted);font-size:13px;padding:10px 0;">Chưa có dữ liệu mức giá.</p>';
        return;
    }

    const minP = Math.min(...allPrices) * 0.92;
    const maxP = Math.max(...allPrices) * 1.08;
    const range = maxP - minP;

    function getPct(price) {
        if (!price || range <= 0) return 0;
        return Math.max(10, Math.min(100, ((price - minP) / range) * 100));
    }

    const levels = [
        { label: 'Giá Mục Tiêu', price: targetPrice, color: 'linear-gradient(90deg,#10b981,#34d399)', icon: '🎯' },
        { label: 'Giá Hiện Tại', price: currentPrice, color: 'linear-gradient(90deg,#4f46e5,#818cf8)', icon: '📍' },
        { label: 'Giá Mua Vào', price: buyPrice, color: 'linear-gradient(90deg,#06b6d4,#67e8f9)', icon: '💰' },
        { label: 'Stop Loss', price: stopLoss, color: 'linear-gradient(90deg,#ef4444,#f87171)', icon: '🛑' },
    ].filter(l => l.price !== null && l.price !== undefined && !isNaN(l.price) && l.price > 0);

    container.innerHTML = levels.map(l => `
        <div style="margin-bottom:18px;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                <span style="font-size:11px;font-weight:700;color:var(--text-muted);">${l.icon} ${l.label}</span>
                <span style="font-family:var(--font-mono);font-size:14px;font-weight:800;color:var(--text-primary);">${fmtPrice(l.price)}</span>
            </div>
            <div style="height:8px;background:var(--bg-secondary);border-radius:4px;overflow:hidden;">
                <div style="width:${getPct(l.price)}%;height:100%;background:${l.color};border-radius:4px;transition:width 1.2s cubic-bezier(0.4,0,0.2,1);"></div>
            </div>
        </div>
    `).join('');
}

// ===== Render Market Stats =====
function renderMarketStats(quote, history) {
    const setEl = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };

    let high52 = quote?.high || 0;
    let low52 = quote?.low || 0;
    let avgVol = 0;

    if (history && history.length > 0) {
        const yearData = history.slice(-252);
        const highs = yearData.map(d => d.high).filter(Boolean);
        const lows = yearData.map(d => d.low).filter(Boolean);
        const vols = yearData.slice(-30).map(d => d.volume).filter(Boolean);

        if (highs.length > 0) high52 = Math.max(...highs);
        if (lows.length > 0) low52 = Math.min(...lows);
        if (vols.length > 0) avgVol = vols.reduce((a, b) => a + b, 0) / vols.length;
    }

    setEl('stat-high52', high52 > 0 ? fmtPrice(high52) : '--');
    setEl('stat-low52', low52 > 0 ? fmtPrice(low52) : '--');
    setEl('stat-avgvol', avgVol > 0 ? fmtBigNum(Math.round(avgVol)) : (quote?.volume ? fmtBigNum(quote.volume) : '--'));

    if (quote) {
        setEl('stat-mktcap', quote.marketCap ? fmtBigNum(quote.marketCap) : '--');
        setEl('stat-pe', quote.pe ? fmt(quote.pe, 1) + 'x' : '--');
        setEl('stat-eps', quote.eps ? fmt(quote.eps, 0) : '--');
        setEl('stat-roe', quote.roe ? fmt(quote.roe > 1 ? quote.roe : quote.roe * 100, 1) + '%' : '--');
        setEl('stat-exchange', quote.exchange || 'HOSE/HNX');
    }
}

// ===== Render Analysis =====
function renderAnalysis(analysisText) {
    const container = document.getElementById('analysis-content');
    if (!container) return;

    if (!analysisText || analysisText.trim() === '') {
        container.innerHTML = '<p style="color:var(--text-muted);font-size:14px;padding:20px 0;">Chưa có nội dung phân tích cho mã cổ phiếu này trong Google Sheets.</p>';
        return;
    }

    const paragraphs = analysisText
        .split(/\n+/)
        .map(p => p.trim())
        .filter(p => p.length > 0)
        .map(p => {
            let formatted = p.replace(/(I{1,3}V?\.?\s*[A-ZÀ-Ỹa-zà-ỹ\s,\-\/\&]+)/g, '<strong>$1</strong>');
            formatted = formatted.replace(/(\d+\.\s*[A-ZÀ-Ỹ][A-ZÀ-Ỹa-zà-ỹ\s,\-\/\&\(\)]+)/g, '<strong>$1</strong>');
            formatted = formatted.replace(/\b(Mua|Bán|Nắm giữ|Stop Loss|Mục tiêu|PT\d+|MUA|BÁN|NẮM GIỮ)\b/g, '<strong>$1</strong>');
            return `<p>${formatted}</p>`;
        })
        .join('');

    container.innerHTML = paragraphs;
}

// ===== Render Recommendation Badge =====
function renderRecBadge(rec) {
    const el = document.getElementById('detail-rec-badge');
    if (!el) return;
    if (!rec || rec === '--') {
        el.style.display = 'none';
        return;
    }
    el.style.display = 'inline-block';
    const r = rec.toUpperCase();
    if (r.includes('MUA') || r.includes('NẮM GIỮ') || r.includes('GIỮ')) {
        el.style.cssText = 'background:rgba(16,185,129,0.25);color:#34d399;border:1px solid rgba(16,185,129,0.4);padding:8px 18px;border-radius:12px;font-size:13px;font-weight:800;backdrop-filter:blur(8px);';
        el.textContent = '🟢 ' + rec;
    } else if (r.includes('BÁN') || r.includes('BAN')) {
        el.style.cssText = 'background:rgba(239,68,68,0.25);color:#f87171;border:1px solid rgba(239,68,68,0.4);padding:8px 18px;border-radius:12px;font-size:13px;font-weight:800;backdrop-filter:blur(8px);';
        el.textContent = '🔴 ' + rec;
    } else {
        el.style.cssText = 'background:rgba(245,158,11,0.25);color:#fbbf24;border:1px solid rgba(245,158,11,0.4);padding:8px 18px;border-radius:12px;font-size:13px;font-weight:800;backdrop-filter:blur(8px);';
        el.textContent = '🟡 ' + rec;
    }
}

// ===== Main Initialization =====
async function init() {
    // Theme toggle persistence
    const isDarkStored = localStorage.getItem('theme') === 'dark';
    if (isDarkStored) {
        document.body.classList.add('dark-theme');
        const tb = document.getElementById('theme-toggle');
        if (tb) tb.querySelector('.theme-icon').textContent = '☀️';
    }

    document.getElementById('theme-toggle')?.addEventListener('click', () => {
        const dark = document.body.classList.toggle('dark-theme');
        localStorage.setItem('theme', dark ? 'dark' : 'light');
        const tb = document.getElementById('theme-toggle');
        if (tb) tb.querySelector('.theme-icon').textContent = dark ? '☀️' : '🌙';
        if (ohlcvData.length > 0) renderCandlestick(ohlcvData, currentPeriod);
    });

    // Scroll to top
    const scrollBtn = document.getElementById('scroll-top-btn');
    if (scrollBtn) {
        window.addEventListener('scroll', () => scrollBtn.classList.toggle('visible', window.scrollY > 300));
        scrollBtn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
    }

    // Get Ticker from URL
    currentTicker = getUrlParam('ticker').trim().toUpperCase();
    if (!currentTicker) {
        const loaderText = document.getElementById('loader-text');
        if (loaderText) loaderText.textContent = 'Không tìm thấy mã cổ phiếu!';
        setTimeout(() => { window.location.href = 'index.html'; }, 1500);
        return;
    }

    document.title = `${currentTicker} | Stock Analytics Pro`;
    const detailTicker = document.getElementById('detail-ticker');
    if (detailTicker) detailTicker.textContent = currentTicker;
    const loaderText = document.getElementById('loader-text');
    if (loaderText) loaderText.textContent = `Đang tải dữ liệu cho ${currentTicker}...`;

    // Fetch Google Sheets Advisory Data and Simplize / VNDirect Market Data in Parallel
    const [sheetRows, marketResult] = await Promise.all([
        getSheetAdvisoryRows(),
        fetchMarketData(currentTicker)
    ]);

    const sheetStock = findStockInRows(sheetRows, currentTicker) || {
        ticker: currentTicker,
        sector: '--',
        recommendation: '--',
        trend: '--',
        buyPrice: null,
        stopLoss: null,
        stopLossStr: '--',
        targetPrice: null,
        expectedReturn: null,
        analysis: '',
        priceTarget: '--',
        advisoryDate: '--'
    };

    const quote = marketResult?.quote;
    const history = marketResult?.history;

    // Header info
    const sectorEl = document.getElementById('detail-sector');
    if (sectorEl) sectorEl.textContent = sheetStock.sector !== '--' ? sheetStock.sector : (quote?.exchange || 'HOSE/HNX');
    renderRecBadge(sheetStock.recommendation);

    // Live Price Display
    let currentLivePrice = quote?.price || sheetStock.buyPrice;
    const livePriceEl = document.getElementById('live-price');
    const priceChangeRow = document.getElementById('price-change-row');
    const priceChangeVal = document.getElementById('price-change-val');
    const priceChangePct = document.getElementById('price-change-pct');
    const priceSourceEl = document.getElementById('price-source');
    const priceTimeEl = document.getElementById('price-time');

    if (currentLivePrice && livePriceEl) {
        livePriceEl.textContent = fmtPrice(currentLivePrice);
    } else if (livePriceEl) {
        livePriceEl.textContent = '--';
    }

    if (quote && quote.change !== undefined && quote.change !== null) {
        const isUp = quote.change >= 0;
        if (priceChangeRow) priceChangeRow.className = `price-change ${isUp ? 'up' : 'down'}`;
        if (priceChangeVal) priceChangeVal.textContent = `${isUp ? '+' : ''}${fmtPrice(quote.change)}`;
        if (priceChangePct) priceChangePct.textContent = `(${isUp ? '+' : ''}${fmt(quote.changePct, 2)}%)`;
        if (priceSourceEl) priceSourceEl.textContent = `Nguồn: ${quote.source} · Real-time`;
        if (priceTimeEl) priceTimeEl.textContent = `Cập nhật lúc: ${new Date().toLocaleTimeString('vi-VN')}`;
    } else if (sheetStock.buyPrice && livePriceEl) {
        if (priceSourceEl) priceSourceEl.textContent = 'Nguồn: Google Sheets (Danh mục tư vấn)';
    }

    // KPI Cards from Google Sheets + Real Volume from Simplize / VNDirect
    const setEl = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };

    setEl('kpi-buy', sheetStock.buyPrice ? fmtPrice(sheetStock.buyPrice) : '--');
    setEl('kpi-target', sheetStock.targetPrice ? fmtPrice(sheetStock.targetPrice) : '--');
    setEl('kpi-stoploss', sheetStock.stopLossStr || (sheetStock.stopLoss ? fmtPrice(sheetStock.stopLoss) : '--'));
    setEl('kpi-recdate', sheetStock.advisoryDate || '--');

    const kpiExp = document.getElementById('kpi-expected');
    if (kpiExp) {
        if (sheetStock.expectedReturn !== null) {
            kpiExp.textContent = `${sheetStock.expectedReturn > 0 ? '+' : ''}${fmt(sheetStock.expectedReturn, 1)}%`;
            kpiExp.className = 'dkpi-value ' + (sheetStock.expectedReturn >= 0 ? 'profit' : 'loss');
        } else {
            kpiExp.textContent = '--';
        }
    }

    setEl('kpi-volume', quote?.volume ? fmtBigNum(quote.volume) : '--');

    // Candlestick Chart
    if (history && history.length > 0) {
        ohlcvData = history;
        renderCandlestick(ohlcvData, currentPeriod);
        renderMarketStats(quote, ohlcvData);
    } else {
        const chartEl = document.getElementById('candlestick-chart');
        if (chartEl) {
            chartEl.innerHTML = `
                <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:300px;color:var(--text-muted);gap:12px;">
                    <span style="font-size:40px;">📉</span>
                    <p style="font-size:14px;font-weight:600;text-align:center;">
                        Không thể kết nối biểu đồ nến cho mã <strong>${currentTicker}</strong>.<br>
                        <span style="font-size:12px;color:var(--text-muted);">Vui lòng kiểm tra lại kết nối mạng hoặc biểu tượng mã cổ phiếu.</span>
                    </p>
                </div>`;
        }
        renderMarketStats(quote, null);
    }

    // Price Levels Visual Bars (from Sheet)
    renderPriceLevels(sheetStock.buyPrice, currentLivePrice, sheetStock.targetPrice, sheetStock.stopLoss);

    // Analysis Text (from Sheet)
    renderAnalysis(sheetStock.analysis);

    // Last Update Time
    const lastUpdate = document.getElementById('last-update');
    if (lastUpdate) lastUpdate.textContent = `Cập nhật: ${new Date().toLocaleTimeString('vi-VN')}`;

    // Period Filter Buttons
    document.querySelectorAll('.period-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.period-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            currentPeriod = parseInt(btn.dataset.period);
            if (ohlcvData.length > 0) renderCandlestick(ohlcvData, currentPeriod);
        });
    });

    // Watchlist Button
    const wlBtn = document.getElementById('btn-watchlist-detail');
    if (wlBtn) {
        const isInWL = window.watchlistManager?.has(currentTicker);
        wlBtn.textContent = isInWL ? '⭐ Đã trong Yêu thích' : '⭐ Thêm vào Yêu thích';
        if (isInWL) wlBtn.classList.add('active');
        wlBtn.addEventListener('click', () => {
            const added = window.watchlistManager?.toggle(currentTicker);
            wlBtn.textContent = added ? '⭐ Đã trong Yêu thích' : '⭐ Thêm vào Yêu thích';
            wlBtn.classList.toggle('active', added);
            window.toastManager?.show(
                added ? `⭐ Đã thêm ${currentTicker} vào Yêu thích` : `Đã xóa ${currentTicker} khỏi Yêu thích`,
                added ? 'success' : 'info'
            );
        });
    }

    // Alert Button
    document.getElementById('btn-alert-detail')?.addEventListener('click', () => {
        if (typeof openAlertModal === 'function') {
            openAlertModal(currentTicker, currentLivePrice || 0);
        }
    });

    // Hide Loading Screen
    setTimeout(() => {
        const ls = document.getElementById('loading-screen');
        if (ls) {
            ls.classList.add('hidden');
            setTimeout(() => { try { ls.remove(); } catch(e) {} }, 600);
        }
    }, 400);
}

document.addEventListener('DOMContentLoaded', init);
