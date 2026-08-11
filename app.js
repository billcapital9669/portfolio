
const SECTOR_MAP = {
    'HPG': 'Thép & Kim loại',
    'VCB': 'Ngân hàng',
    'BID': 'Ngân hàng',
    'FPT': 'Công nghệ',
    'MBB': 'Ngân hàng',
    'MSN': 'Thực phẩm',
    'VPB': 'Ngân hàng',
    'VCI': 'Chứng khoán',
    'SSI': 'Chứng khoán',
    'GEX': 'Công nghiệp',
    'HDG': 'Bất động sản',
    'CEO': 'Bất động sản',
    'PNJ': 'Bán lẻ',
    'VIC': 'Bất động sản',
    'TCX': 'Chứng khoán',
    'MWG': 'Bán lẻ'
};

function getValidSector(ticker, rawSector) {
    if (rawSector && typeof rawSector === 'string' && rawSector.trim() && !rawSector.includes('%') && isNaN(parseFloat(rawSector))) {
        return rawSector.trim();
    }
    // Check advisoryData if available
    if (typeof advisoryData !== 'undefined' && Array.isArray(advisoryData)) {
        const found = advisoryData.find(a => a.ticker === ticker);
        if (found && found.sector && !found.sector.includes('%')) return found.sector;
    }
    return SECTOR_MAP[ticker] || 'Khác';
}

// ===== Configuration =====
const SHEET_ID = '1sl21x_EG38ItwBV9Un2bgVSx4mduh5tl1cvgH-qMDfU';
const HOT_PORTFOLIO_GID = '61331774';
const HOT_ADVISORY_GID = '0';
const WEALTH_PORTFOLIO_GID = '647360787';
const WEALTH_ADVISORY_GID = '1418765392';

let currentCategory = 'hot'; // 'hot' or 'wealth'

// Hot Stock Data
let hotPortfolioData = [];
let hotAdvisoryData = [];
let hotSummaryData = {};
let hotAdvisoryDate = '';

// Wealth Stock Data
let wealthPortfolioData = [];
let wealthAdvisoryData = [];
let wealthSummaryData = {};
let wealthAdvisoryDate = '';

// Active Category Pointers
let portfolioData = [];
let advisoryData = [];
let summaryData = {};
let advisoryDate = '';

// filter globals declared at top

// ===== Chart instances storage & Color Palette =====
let charts = {};
function destroyChart(key) {
    if (charts[key]) {
        try { charts[key].destroy(); } catch(e) {}
        charts[key] = null;
    }
}
const COLORS = {
    primary: '#4f46e5',
    secondary: '#06b6d4',
    profit: '#10b981',
    loss: '#ef4444',
    warning: '#f59e0b',
    purple: '#8b5cf6',
    pink: '#ec4899',
    orange: '#f97316',
    teal: '#14b8a6',
    indigo: '#6366f1',
    gradients: [
        ['#4f46e5', '#818cf8'],
        ['#06b6d4', '#67e8f9'],
        ['#10b981', '#34d399'],
        ['#f59e0b', '#fbbf24'],
        ['#ec4899', '#f472b6'],
        ['#8b5cf6', '#a78bfa'],
        ['#f97316', '#fb923c'],
        ['#14b8a6', '#2dd4bf'],
    ],
    chartPalette: [
        'rgba(79, 70, 229, 0.85)',
        'rgba(6, 182, 212, 0.85)',
        'rgba(16, 185, 129, 0.85)',
        'rgba(245, 158, 11, 0.85)',
        'rgba(236, 72, 153, 0.85)',
        'rgba(139, 92, 246, 0.85)',
        'rgba(249, 115, 22, 0.85)',
        'rgba(20, 184, 166, 0.85)',
    ],
    chartPaletteSolid: [
        '#4f46e5', '#06b6d4', '#10b981', '#f59e0b',
        '#ec4899', '#8b5cf6', '#f97316', '#14b8a6'
    ]
};

// ===== Utility Functions =====
function parseVietnameseNumber(str) {
    if (!str || str.trim() === '') return null;
    // Vietnamese uses comma as decimal separator, dot as thousands
    return parseFloat(str.replace(/\./g, '').replace(',', '.'));
}

function parseVietnamesePercent(str) {
    if (!str || str.trim() === '') return null;
    const v = parseFloat(str.replace('%', '').replace(/\./g, '').replace(',', '.'));
    return isNaN(v) ? null : v;
}

function formatPercent(num) {
    if (num === null || isNaN(num)) return '--';
    return num.toFixed(2) + '%';
}

function formatPrice(num) {
    if (num === null || isNaN(num)) return '--';
    return num.toFixed(2).replace('.', ',');
}

// ===== CSV Parser =====
function parseCSV(text) {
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

// ===== Data Fetching via Google Visualization JSONP (works from file://) =====
// NOTE: fetchViaJSONP is deprecated - use fetchViaJSONPWithGid(gid) instead
function fetchViaJSONP(gid) {
    // Delegate to the proper function that accepts a gid parameter
    return fetchViaJSONPWithGid(gid || HOT_PORTFOLIO_GID);
}

function parseGvizTable(table) {
    const rows = [];
    if (!table || !table.rows) return rows;
    for (const row of table.rows) {
        const cells = row.c || [];
        const rowData = cells.map(cell => {
            if (!cell) return '';
            if (cell.f) return cell.f; // formatted value (preserves Vietnamese number format)
            if (cell.v !== null && cell.v !== undefined) return String(cell.v);
            return '';
        });
        rows.push(rowData);
    }
    return rows;
}

async function fetchData(sheetId, gid) {
    const sid = sheetId || SHEET_ID;
    const g = gid || HOT_PORTFOLIO_GID;
    try {
        // Try JSONP first (works everywhere including file://)
        const table = await fetchViaJSONPWithGid(g);
        const rows = parseGvizTable(table);
        return processRows(rows);
    } catch (e1) {
        console.warn('JSONP failed, trying fetch:', e1);
        try {
            // Fallback to CSV fetch (works when served from http://)
            const csvUrl = `https://docs.google.com/spreadsheets/d/${sid}/gviz/tq?tqx=out:csv&gid=${g}`;
            const response = await fetch(csvUrl);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const text = await response.text();
            const rows = parseCSV(text);
            return processRows(rows);
        } catch (e2) {
            console.error('All fetch methods failed:', e2);
            return false;
        }
    }
}

function processRows(rows) {
    const list = [];
    const summary = {};

    let currentSection = 'active'; // 'active', 'realized', 'stoploss'

    for (const row of rows) {
        if (!row || row.length === 0) continue;

        const rowStr = row.join(' ').toUpperCase();

        // Detect section boundaries for Wealth Portfolio (gid=647360787)
        if (rowStr.includes('BẢNG 3') || rowStr.includes('HIỆN THỰC HÓA LỢI NHUẬN') || rowStr.includes('HIN THC HA')) {
            currentSection = 'realized';
        } else if (rowStr.includes('BẢNG 5') || rowStr.includes('CHẠM STOPLOSS')) {
            currentSection = 'stoploss';
        }

        // Only parse Active Holdings for the main portfolio table!
        if (currentSection !== 'active') {
            continue;
        }

        // Find ticker index (2-4 uppercase letters, excluding headers)
        let tIdx = -1;
        for (let i = 0; i < Math.min(5, row.length); i++) {
            const v = String(row[i] || '').trim();
            if (/^[A-Z]{2,4}$/.test(v) && v !== 'STT' && v !== 'PNJ' && v !== 'PT1' && v !== 'PT2' && v !== 'N/A' && v !== 'MÃ') {
                tIdx = i;
                break;
            }
        }

        if (tIdx !== -1) {
            const ticker = String(row[tIdx] || '').trim();
            const recommendDate = String(row[tIdx + 1] || '').trim();
            const buyPrice = parseVietnameseNumber(row[tIdx + 2]);
            const holdingDays = parseInt(row[tIdx + 3]) || 0;
            const currentPrice = parseVietnameseNumber(row[tIdx + 4]);
            const profitPercent = parseVietnamesePercent(row[tIdx + 5]);
            const targetPrice = parseVietnameseNumber(row[tIdx + 6]);
            const expectedReturn = parseVietnamesePercent(row[tIdx + 7]);
            const stopLoss = parseVietnameseNumber(row[tIdx + 8]);
            const priceTarget = String(row[tIdx + 9] || '').trim();
            const status = String(row[tIdx + 10] || '').trim();
            const rawSector = String(row[tIdx + 11] || '').trim();
            const dailyChange = parseVietnamesePercent(row[tIdx + 12]);

            // Resolve real sector name cleanly
            const sector = getValidSector(ticker, rawSector);

            list.push({
                ticker,
                recommendDate,
                buyPrice,
                holdingDays,
                currentPrice,
                profitPercent,
                targetPrice,
                expectedReturn,
                stopLoss,
                priceTarget: priceTarget || 'PT2',
                status: status || 'Let your PROFIT run',
                sector,
                dailyChange
            });
        }

        // Summary row checks
        const rowStrLower = row.join(' ').toLowerCase();
        if (rowStrLower.includes('hiệu suất') || rowStrLower.includes('hieu sut')) {
            for (let i = 0; i < row.length; i++) {
                const p = parseVietnamesePercent(row[i]);
                if (p !== null && p !== undefined) {
                    summary.avgReturn = p;
                    break;
                }
            }
        }
        if (rowStrLower.includes('vnindex')) {
            for (let i = 0; i < row.length; i++) {
                const p = parseVietnamesePercent(row[i]);
                if (p !== null && p !== undefined) {
                    summary.vnindexChange = p;
                    break;
                }
            }
        }
    }

    // Extract VNINDEX start & end values if available
    for (const row of rows) {
        for (const cell of row) {
            const num = parseVietnameseNumber(cell);
            if (num > 1000 && num < 3000) {
                if (!summary.vnindexStart) {
                    summary.vnindexStart = num;
                } else if (!summary.vnindexEnd && num !== summary.vnindexStart) {
                    summary.vnindexEnd = num;
                }
            }
        }
    }

    // Calculate fallback avgReturn if missing
    if (summary.avgReturn === undefined || summary.avgReturn === null) {
        if (list.length > 0) {
            const validProfits = list.filter(s => s.profitPercent !== null && s.profitPercent !== undefined);
            if (validProfits.length > 0) {
                summary.avgReturn = validProfits.reduce((sum, s) => sum + s.profitPercent, 0) / validProfits.length;
            }
        }
    }

    return { list, summary };
}

// ===== Update KPI Cards =====
function updateKPIs() {
    const totalStocks = portfolioData.length;
    const profitCount = portfolioData.filter(s => s.profitPercent !== null && s.profitPercent >= 0).length;
    const lossCount = portfolioData.filter(s => s.profitPercent !== null && s.profitPercent < 0).length;

    animateValue('val-total-stocks', totalStocks);
    
    const avgReturn = summaryData.avgReturn;
    const avgEl = document.getElementById('val-avg-return');
    if (avgEl) {
        avgEl.textContent = avgReturn !== null && avgReturn !== undefined ? formatPercent(avgReturn) : '--';
        avgEl.style.color = avgReturn >= 0 ? '#10b981' : '#ef4444';
    }

    const vnindexVal = summaryData.vnindexEnd || summaryData.vnindexStart;
    document.getElementById('val-vnindex').textContent = vnindexVal ? vnindexVal.toFixed(2).replace('.', ',') : '--';

    const vniChangeEl = document.getElementById('val-vnindex-change');
    if (vniChangeEl && summaryData.vnindexChange !== null && summaryData.vnindexChange !== undefined) {
        vniChangeEl.textContent = formatPercent(summaryData.vnindexChange);
        vniChangeEl.style.color = summaryData.vnindexChange >= 0 ? '#10b981' : '#ef4444';
    }

    const profitEl = document.getElementById('val-profit-count');
    if (profitEl) {
        profitEl.textContent = profitCount;
        profitEl.style.color = '#10b981';
    }

    const lossEl = document.getElementById('val-loss-count');
    if (lossEl) {
        lossEl.textContent = lossCount;
        lossEl.style.color = '#ef4444';
    }
}

function animateValue(elementId, value) {
    const el = document.getElementById(elementId);
    if (!el) return;
    let current = 0;
    const step = Math.ceil(value / 20);
    const timer = setInterval(() => {
        current += step;
        if (current >= value) {
            current = value;
            clearInterval(timer);
        }
        el.textContent = current;
    }, 30);
}

// ===== Chart 1: Profit Bar Chart =====
function renderProfitChart() {
    const ctx = document.getElementById('chart-profit');
    if (!ctx) return;
    if (charts.profit) charts.profit.destroy();

    const labels = portfolioData.map(s => s.ticker);
    const data = portfolioData.map(s => s.profitPercent || 0);
    const bgColors = data.map(v => v >= 0 ? 'rgba(16, 185, 129, 0.8)' : 'rgba(239, 68, 68, 0.8)');
    const borderColors = data.map(v => v >= 0 ? '#10b981' : '#ef4444');

    charts.profit = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [{
                label: 'Lợi nhuận (%)',
                data: data,
                backgroundColor: bgColors,
                borderColor: borderColors,
                borderWidth: 2,
                borderRadius: 8,
                borderSkipped: false,
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: 'rgba(30, 41, 59, 0.95)',
                    titleFont: { family: 'Inter', size: 13, weight: '700' },
                    bodyFont: { family: 'JetBrains Mono', size: 12 },
                    padding: 12,
                    cornerRadius: 10,
                    displayColors: false,
                    callbacks: {
                        label: (ctx) => `Lợi nhuận: ${ctx.raw.toFixed(2)}%`,
                        afterLabel: (ctx) => {
                            const stock = portfolioData[ctx.dataIndex];
                            return `Giá mua: ${formatPrice(stock.buyPrice)} | Giá HT: ${formatPrice(stock.currentPrice)}`;
                        }
                    }
                },
                datalabels: {
                    anchor: (ctx) => ctx.dataset.data[ctx.dataIndex] >= 0 ? 'end' : 'start',
                    align: (ctx) => ctx.dataset.data[ctx.dataIndex] >= 0 ? 'top' : 'bottom',
                    formatter: (val) => val.toFixed(1) + '%',
                    font: { family: 'JetBrains Mono', size: 11, weight: '600' },
                    color: (ctx) => ctx.dataset.data[ctx.dataIndex] >= 0 ? '#10b981' : '#ef4444',
                }
            },
            scales: {
                y: {
                    grid: { color: 'rgba(226, 232, 240, 0.5)', drawBorder: false },
                    ticks: {
                        font: { family: 'Inter', size: 11 },
                        color: '#94a3b8',
                        callback: (v) => v + '%'
                    },
                    border: { display: false }
                },
                x: {
                    grid: { display: false },
                    ticks: {
                        font: { family: 'JetBrains Mono', size: 12, weight: '600' },
                        color: '#4f46e5',
                    },
                    border: { display: false }
                }
            },
            animation: {
                duration: 1200,
                easing: 'easeOutQuart',
            }
        },
        plugins: [ChartDataLabels]
    });
}

// ===== Chart 2: Sector Doughnut =====
function renderSectorChart() {
    const ctx = document.getElementById('chart-sector');
    if (!ctx) return;
    if (charts.sector) charts.sector.destroy();

    const sectorMap = {};
    portfolioData.forEach(s => {
        if (s.sector) {
            sectorMap[s.sector] = (sectorMap[s.sector] || 0) + 1;
        }
    });

    const labels = Object.keys(sectorMap);
    const data = Object.values(sectorMap);

    charts.sector = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: labels,
            datasets: [{
                data: data,
                backgroundColor: COLORS.chartPalette.slice(0, labels.length),
                borderColor: '#ffffff',
                borderWidth: 3,
                hoverBorderWidth: 0,
                hoverOffset: 12,
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '62%',
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: {
                        font: { family: 'Inter', size: 12, weight: '600' },
                        color: '#64748b',
                        padding: 16,
                        usePointStyle: true,
                        pointStyleWidth: 12,
                    }
                },
                tooltip: {
                    backgroundColor: 'rgba(30, 41, 59, 0.95)',
                    titleFont: { family: 'Inter', size: 13, weight: '700' },
                    bodyFont: { family: 'Inter', size: 12 },
                    padding: 12,
                    cornerRadius: 10,
                    callbacks: {
                        label: (ctx) => {
                            const total = ctx.dataset.data.reduce((a, b) => a + b, 0);
                            const pct = ((ctx.raw / total) * 100).toFixed(1);
                            return ` ${ctx.label}: ${ctx.raw} mã (${pct}%)`;
                        }
                    }
                },
                datalabels: {
                    formatter: (val, ctx) => {
                        const total = ctx.dataset.data.reduce((a, b) => a + b, 0);
                        return ((val / total) * 100).toFixed(0) + '%';
                    },
                    font: { family: 'JetBrains Mono', size: 13, weight: '700' },
                    color: '#ffffff',
                }
            },
            animation: {
                animateRotate: true,
                animateScale: true,
                duration: 1500,
                easing: 'easeOutQuart',
            }
        },
        plugins: [ChartDataLabels]
    });
}

// ===== Chart 3: Price Comparison Grouped Bar =====
function renderPriceComparisonChart() {
    const ctx = document.getElementById('chart-price-compare');
    if (!ctx) return;
    if (charts.priceCompare) charts.priceCompare.destroy();

    const labels = portfolioData.map(s => s.ticker);

    charts.priceCompare = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [
                {
                    label: 'Giá mua TB',
                    data: portfolioData.map(s => s.buyPrice || 0),
                    backgroundColor: 'rgba(79, 70, 229, 0.75)',
                    borderColor: '#4f46e5',
                    borderWidth: 1.5,
                    borderRadius: 6,
                },
                {
                    label: 'Giá hiện tại',
                    data: portfolioData.map(s => s.currentPrice || 0),
                    backgroundColor: 'rgba(6, 182, 212, 0.75)',
                    borderColor: '#06b6d4',
                    borderWidth: 1.5,
                    borderRadius: 6,
                },
                {
                    label: 'Giá mục tiêu',
                    data: portfolioData.map(s => s.targetPrice || 0),
                    backgroundColor: 'rgba(16, 185, 129, 0.75)',
                    borderColor: '#10b981',
                    borderWidth: 1.5,
                    borderRadius: 6,
                },
                {
                    label: 'Giá cắt lỗ',
                    data: portfolioData.map(s => s.stopLoss || 0),
                    backgroundColor: 'rgba(239, 68, 68, 0.55)',
                    borderColor: '#ef4444',
                    borderWidth: 1.5,
                    borderRadius: 6,
                    borderDash: [4, 4],
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'top',
                    labels: {
                        font: { family: 'Inter', size: 11, weight: '600' },
                        color: '#64748b',
                        padding: 14,
                        usePointStyle: true,
                        pointStyleWidth: 10,
                    }
                },
                tooltip: {
                    backgroundColor: 'rgba(30, 41, 59, 0.95)',
                    titleFont: { family: 'Inter', size: 13, weight: '700' },
                    bodyFont: { family: 'JetBrains Mono', size: 12 },
                    padding: 12,
                    cornerRadius: 10,
                    mode: 'index',
                    intersect: false,
                    callbacks: {
                        label: (ctx) => ` ${ctx.dataset.label}: ${formatPrice(ctx.raw)}`
                    }
                },
                datalabels: { display: false }
            },
            scales: {
                y: {
                    grid: { color: 'rgba(226, 232, 240, 0.5)', drawBorder: false },
                    ticks: {
                        font: { family: 'JetBrains Mono', size: 11 },
                        color: '#94a3b8',
                        callback: (v) => v.toFixed(0)
                    },
                    border: { display: false },
                    title: {
                        display: true,
                        text: 'Giá (nghìn VNĐ)',
                        font: { family: 'Inter', size: 11, weight: '600' },
                        color: '#94a3b8',
                    }
                },
                x: {
                    grid: { display: false },
                    ticks: {
                        font: { family: 'JetBrains Mono', size: 12, weight: '600' },
                        color: '#4f46e5',
                    },
                    border: { display: false }
                }
            },
            animation: { duration: 1200, easing: 'easeOutQuart' }
        }
    });
}

// ===== 2D Quadrant Matrix & Stock Popover =====
let currentQuadrantFilter = 'all';

function showMatrixStockPopover(s, x, y) {
    const popover = document.getElementById('matrix-stock-popover');
    if (!popover) return;

    document.getElementById('pop-ticker').textContent = s.ticker;
    document.getElementById('pop-sector').textContent = s.sector || 'N/A';
    document.getElementById('pop-price').textContent = s.currentPrice ? formatPrice(s.currentPrice) : '--';
    document.getElementById('pop-target').textContent = s.targetPrice ? formatPrice(s.targetPrice) : '--';
    document.getElementById('pop-return').textContent = s.expectedReturn !== null ? formatPercent(s.expectedReturn) : '--';
    document.getElementById('pop-stoploss').textContent = s.stopLoss ? formatPrice(s.stopLoss) : '--';

    const isDiamond = (s.expectedReturn || 0) >= 15 && (s.profitPercent || 0) >= 0;
    const tagEl = document.getElementById('pop-quadrant-tag');
    if (tagEl) {
        if (isDiamond) { tagEl.textContent = '💎 Kim Cương'; tagEl.style.background = 'rgba(16,185,129,0.2)'; tagEl.style.color = '#10b981'; }
        else if ((s.expectedReturn || 0) >= 15) { tagEl.textContent = '🚀 Tăng Trưởng'; tagEl.style.background = 'rgba(59,130,246,0.2)'; tagEl.style.color = '#3b82f6'; }
        else if ((s.profitPercent || 0) >= 0) { tagEl.textContent = '🛡️ Phòng Thủ'; tagEl.style.background = 'rgba(139,92,246,0.2)'; tagEl.style.color = '#8b5cf6'; }
        else { tagEl.textContent = '⚠️ Cảnh Báo'; tagEl.style.background = 'rgba(239,68,68,0.2)'; tagEl.style.color = '#ef4444'; }
    }

    const detailBtn = document.getElementById('pop-detail-btn');
    if (detailBtn) detailBtn.href = `stock-detail.html?ticker=${s.ticker}`;

    const container = popover.offsetParent || document.getElementById('card-risk-reward');
    const cWidth = container ? container.clientWidth : 300;
    const cHeight = container ? container.clientHeight : 400;

    let popX = x + 15;
    let popY = y - 40;
    if (popX + 250 > cWidth) popX = Math.max(10, x - 250);
    if (popY + 220 > cHeight) popY = Math.max(10, cHeight - 230);
    if (popY < 10) popY = 10;

    popover.style.left = `${popX}px`;
    popover.style.top = `${popY}px`;

    popover.classList.remove('hidden');
}

function hideMatrixStockPopover() {
    const popover = document.getElementById('matrix-stock-popover');
    if (popover) popover.classList.add('hidden');
}

// Attach popover close listener once
document.addEventListener('DOMContentLoaded', () => {
    const closeBtn = document.getElementById('popover-close-btn');
    if (closeBtn) closeBtn.addEventListener('click', hideMatrixStockPopover);

    document.querySelectorAll('#quadrant-badges .q-badge').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('#quadrant-badges .q-badge').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            currentQuadrantFilter = btn.dataset.quad;
            renderRiskRewardChart();
        });
    });
});

function renderRiskRewardChart() {
    const ctx = document.getElementById('chart-risk-reward');
    if (!ctx) return;
    if (charts.riskReward) charts.riskReward.destroy();

    let filtered = portfolioData;
    if (currentQuadrantFilter === 'diamond') {
        filtered = portfolioData.filter(s => (s.expectedReturn || 0) >= 15 && (s.profitPercent || 0) >= 0);
    } else if (currentQuadrantFilter === 'rocket') {
        filtered = portfolioData.filter(s => (s.expectedReturn || 0) >= 15 && (s.profitPercent || 0) < 0);
    } else if (currentQuadrantFilter === 'shield') {
        filtered = portfolioData.filter(s => (s.expectedReturn || 0) < 15 && (s.profitPercent || 0) >= 0);
    } else if (currentQuadrantFilter === 'warning') {
        filtered = portfolioData.filter(s => (s.expectedReturn || 0) < 15 && (s.profitPercent || 0) < 0);
    }

    const bubbleData = filtered.map((s) => ({
        x: s.profitPercent !== null && s.profitPercent !== undefined ? s.profitPercent : 0,
        y: s.expectedReturn !== null && s.expectedReturn !== undefined ? s.expectedReturn : 0,
        r: Math.max(8, Math.min(22, (s.holdingDays || 30) / 20)),
        stock: s
    }));

    charts.riskReward = new Chart(ctx, {
        type: 'bubble',
        data: {
            datasets: [{
                label: 'Cổ phiếu',
                data: bubbleData,
                backgroundColor: bubbleData.map((d) => {
                    const ret = d.y;
                    const prof = d.x;
                    if (ret >= 15 && prof >= 0) return 'rgba(16, 185, 129, 0.85)';
                    if (ret >= 15) return 'rgba(59, 130, 246, 0.85)';
                    if (prof >= 0) return 'rgba(139, 92, 246, 0.85)';
                    return 'rgba(239, 68, 68, 0.85)';
                }),
                borderColor: bubbleData.map((d) => {
                    const ret = d.y;
                    const prof = d.x;
                    if (ret >= 15 && prof >= 0) return '#10b981';
                    if (ret >= 15) return '#3b82f6';
                    if (prof >= 0) return '#8b5cf6';
                    return '#ef4444';
                }),
                borderWidth: 2,
                hoverBorderWidth: 4,
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            onClick: (e, elements) => {
                if (elements.length > 0) {
                    const index = elements[0].index;
                    const item = bubbleData[index];
                    if (item && item.stock) {
                        const rect = ctx.getBoundingClientRect();
                        const parentRect = ctx.parentElement.getBoundingClientRect();
                        const clickX = elements[0].element.x;
                        const clickY = elements[0].element.y;
                        showMatrixStockPopover(item.stock, clickX, clickY);
                    }
                } else {
                    hideMatrixStockPopover();
                }
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: 'rgba(15, 23, 42, 0.92)',
                    titleFont: { family: 'Inter', size: 13, weight: '800' },
                    bodyFont: { family: 'JetBrains Mono', size: 12 },
                    padding: 12,
                    cornerRadius: 10,
                    callbacks: {
                        title: (items) => bubbleData[items[0].dataIndex].stock.ticker,
                        label: (ctx) => {
                            const d = ctx.raw;
                            return [
                                `Lãi/Lỗ HT: ${d.x.toFixed(2)}%`,
                                `LN Kỳ vọng: ${d.y.toFixed(1)}%`,
                                `👉 Click để xem nhanh Popover`
                            ];
                        }
                    }
                },
                datalabels: {
                    formatter: (val, ctx) => bubbleData[ctx.dataIndex].stock.ticker,
                    font: { family: 'JetBrains Mono', size: 11, weight: '800' },
                    color: '#ffffff',
                    anchor: 'center',
                    align: 'center',
                }
            },
            scales: {
                x: {
                    grid: { color: 'rgba(226, 232, 240, 0.15)', drawBorder: false },
                    ticks: { font: { family: 'Inter', size: 11 }, color: '#94a3b8', callback: (v) => v + '%' },
                    title: { display: true, text: 'Lợi nhuận hiện tại (%)', font: { family: 'Inter', size: 11, weight: '700' }, color: '#94a3b8' }
                },
                y: {
                    grid: { color: 'rgba(226, 232, 240, 0.15)', drawBorder: false },
                    ticks: { font: { family: 'Inter', size: 11 }, color: '#94a3b8', callback: (v) => v + '%' },
                    title: { display: true, text: 'Lợi nhuận kỳ vọng (%)', font: { family: 'Inter', size: 11, weight: '700' }, color: '#94a3b8' }
                }
            },
            animation: { duration: 1000, easing: 'easeOutQuart' }
        },
        plugins: [ChartDataLabels]
    });
}

// ===== Chart 5: Holding Days Scatter =====
function renderHoldingDaysChart() {
    const ctx = document.getElementById('chart-holding-days');
    if (!ctx) return;
    if (charts.holdingDays) charts.holdingDays.destroy();

    const scatterData = portfolioData.map(s => ({
        x: s.holdingDays || 0,
        y: s.profitPercent || 0,
    }));

    charts.holdingDays = new Chart(ctx, {
        type: 'scatter',
        data: {
            datasets: [{
                label: 'Cổ phiếu',
                data: scatterData,
                backgroundColor: scatterData.map(d => d.y >= 0 ? 'rgba(16, 185, 129, 0.7)' : 'rgba(239, 68, 68, 0.7)'),
                borderColor: scatterData.map(d => d.y >= 0 ? '#10b981' : '#ef4444'),
                borderWidth: 2,
                pointRadius: 10,
                pointHoverRadius: 14,
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: 'rgba(30, 41, 59, 0.95)',
                    titleFont: { family: 'Inter', size: 13, weight: '700' },
                    bodyFont: { family: 'JetBrains Mono', size: 12 },
                    padding: 12,
                    cornerRadius: 10,
                    callbacks: {
                        title: (items) => portfolioData[items[0].dataIndex].ticker,
                        label: (ctx) => [
                            `Ngày nắm giữ: ${ctx.raw.x}`,
                            `Lợi nhuận: ${ctx.raw.y.toFixed(2)}%`,
                        ]
                    }
                },
                datalabels: {
                    formatter: (val, ctx) => portfolioData[ctx.dataIndex].ticker,
                    font: { family: 'JetBrains Mono', size: 10, weight: '700' },
                    color: '#1e293b',
                    anchor: 'end',
                    align: 'top',
                    offset: 4,
                }
            },
            scales: {
                x: {
                    grid: { color: 'rgba(226, 232, 240, 0.5)', drawBorder: false },
                    ticks: {
                        font: { family: 'Inter', size: 11 },
                        color: '#94a3b8',
                    },
                    border: { display: false },
                    title: {
                        display: true,
                        text: 'Số ngày nắm giữ',
                        font: { family: 'Inter', size: 11, weight: '600' },
                        color: '#94a3b8',
                    }
                },
                y: {
                    grid: { color: 'rgba(226, 232, 240, 0.5)', drawBorder: false },
                    ticks: {
                        font: { family: 'Inter', size: 11 },
                        color: '#94a3b8',
                        callback: (v) => v + '%'
                    },
                    border: { display: false },
                    title: {
                        display: true,
                        text: 'Lợi nhuận (%)',
                        font: { family: 'Inter', size: 11, weight: '600' },
                        color: '#94a3b8',
                    }
                }
            },
            animation: { duration: 1200, easing: 'easeOutQuart' }
        },
        plugins: [ChartDataLabels]
    });
}

// ===== Chart 6: Waterfall - Price vs Stop Loss =====
function renderWaterfallChart() {
    const ctx = document.getElementById('chart-waterfall');
    if (!ctx) return;
    if (charts.waterfall) charts.waterfall.destroy();

    const labels = portfolioData.map(s => s.ticker);
    // Base = stop loss, stacked: (stopLoss to currentPrice), (currentPrice to targetPrice)
    const stopLossData = portfolioData.map(s => s.stopLoss || 0);
    const currentAboveStop = portfolioData.map(s => Math.max(0, (s.currentPrice || 0) - (s.stopLoss || 0)));
    const targetAboveCurrent = portfolioData.map(s => Math.max(0, (s.targetPrice || 0) - (s.currentPrice || 0)));
    const currentBelowStop = portfolioData.map(s => Math.max(0, (s.stopLoss || 0) - (s.currentPrice || 0)));

    charts.waterfall = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [
                {
                    label: 'Giá cắt lỗ (nền)',
                    data: stopLossData,
                    backgroundColor: 'rgba(226, 232, 240, 0.4)',
                    borderColor: 'rgba(148, 163, 184, 0.5)',
                    borderWidth: 1,
                    borderRadius: 4,
                    stack: 'price',
                },
                {
                    label: 'Giá HT trên cắt lỗ',
                    data: currentAboveStop,
                    backgroundColor: 'rgba(16, 185, 129, 0.7)',
                    borderColor: '#10b981',
                    borderWidth: 1,
                    borderRadius: 4,
                    stack: 'price',
                },
                {
                    label: 'Dư địa tăng giá',
                    data: targetAboveCurrent,
                    backgroundColor: 'rgba(79, 70, 229, 0.5)',
                    borderColor: '#4f46e5',
                    borderWidth: 1,
                    borderRadius: 4,
                    borderDash: [3, 3],
                    stack: 'price',
                },
                {
                    label: 'Dưới ngưỡng cắt lỗ',
                    data: currentBelowStop,
                    backgroundColor: 'rgba(239, 68, 68, 0.6)',
                    borderColor: '#ef4444',
                    borderWidth: 1,
                    borderRadius: 4,
                    stack: 'risk',
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'top',
                    labels: {
                        font: { family: 'Inter', size: 11, weight: '600' },
                        color: '#64748b',
                        padding: 12,
                        usePointStyle: true,
                        pointStyleWidth: 10,
                    }
                },
                tooltip: {
                    backgroundColor: 'rgba(30, 41, 59, 0.95)',
                    titleFont: { family: 'Inter', size: 13, weight: '700' },
                    bodyFont: { family: 'JetBrains Mono', size: 12 },
                    padding: 12,
                    cornerRadius: 10,
                    mode: 'index',
                    callbacks: {
                        label: (ctx) => ` ${ctx.dataset.label}: ${formatPrice(ctx.raw)}`
                    }
                },
                datalabels: { display: false }
            },
            scales: {
                y: {
                    stacked: true,
                    grid: { color: 'rgba(226, 232, 240, 0.5)', drawBorder: false },
                    ticks: {
                        font: { family: 'JetBrains Mono', size: 11 },
                        color: '#94a3b8',
                    },
                    border: { display: false },
                    title: {
                        display: true,
                        text: 'Giá (nghìn VNĐ)',
                        font: { family: 'Inter', size: 11, weight: '600' },
                        color: '#94a3b8',
                    }
                },
                x: {
                    stacked: true,
                    grid: { display: false },
                    ticks: {
                        font: { family: 'JetBrains Mono', size: 12, weight: '600' },
                        color: '#4f46e5',
                    },
                    border: { display: false }
                }
            },
            animation: { duration: 1200, easing: 'easeOutQuart' }
        }
    });
}

// ===== Chart 7: Radar Chart =====
function renderRadarChart() {
    const ctx = document.getElementById('chart-radar');
    if (!ctx) return;
    if (charts.radar) charts.radar.destroy();

    // Normalize values for radar: holdingDays, expectedReturn, abs(profitPercent), buyPrice, currentPrice
    const maxDays = Math.max(...portfolioData.map(s => s.holdingDays || 0), 1);
    const maxExpReturn = Math.max(...portfolioData.map(s => s.expectedReturn || 0), 1);
    const maxAbsProfit = Math.max(...portfolioData.map(s => Math.abs(s.profitPercent || 0)), 1);
    const maxBuyPrice = Math.max(...portfolioData.map(s => s.buyPrice || 0), 1);
    const maxDaily = Math.max(...portfolioData.map(s => Math.abs(s.dailyChange || 0)), 0.01);

    const radarLabels = ['Thời gian giữ', 'LN kỳ vọng', 'Biến động HT', 'Mức giá', 'Biến động ngày'];

    const datasets = portfolioData.map((s, i) => ({
        label: s.ticker,
        data: [
            ((s.holdingDays || 0) / maxDays * 100).toFixed(1),
            ((s.expectedReturn || 0) / maxExpReturn * 100).toFixed(1),
            (Math.abs(s.profitPercent || 0) / maxAbsProfit * 100).toFixed(1),
            ((s.buyPrice || 0) / maxBuyPrice * 100).toFixed(1),
            (Math.abs(s.dailyChange || 0) / maxDaily * 100).toFixed(1),
        ],
        backgroundColor: COLORS.chartPalette[i % COLORS.chartPalette.length].replace('0.85', '0.15'),
        borderColor: COLORS.chartPaletteSolid[i % COLORS.chartPaletteSolid.length],
        borderWidth: 2,
        pointBackgroundColor: COLORS.chartPaletteSolid[i % COLORS.chartPaletteSolid.length],
        pointBorderColor: '#fff',
        pointBorderWidth: 1.5,
        pointRadius: 4,
        pointHoverRadius: 7,
    }));

    charts.radar = new Chart(ctx, {
        type: 'radar',
        data: {
            labels: radarLabels,
            datasets: datasets,
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: {
                        font: { family: 'JetBrains Mono', size: 11, weight: '600' },
                        color: '#64748b',
                        padding: 12,
                        usePointStyle: true,
                        pointStyleWidth: 10,
                    }
                },
                tooltip: {
                    backgroundColor: 'rgba(30, 41, 59, 0.95)',
                    titleFont: { family: 'Inter', size: 13, weight: '700' },
                    bodyFont: { family: 'JetBrains Mono', size: 12 },
                    padding: 12,
                    cornerRadius: 10,
                },
                datalabels: { display: false }
            },
            scales: {
                r: {
                    beginAtZero: true,
                    max: 100,
                    ticks: {
                        display: false,
                        stepSize: 25,
                    },
                    grid: {
                        color: 'rgba(226, 232, 240, 0.6)',
                        circular: true,
                    },
                    pointLabels: {
                        font: { family: 'Inter', size: 11, weight: '600' },
                        color: '#64748b',
                    },
                    angleLines: { color: 'rgba(226, 232, 240, 0.4)' }
                }
            },
            animation: { duration: 1500, easing: 'easeOutQuart' }
        }
    });
}

// ===== Chart 8: Status Doughnut =====
function renderStatusChart() {
    const ctx = document.getElementById('chart-status');
    if (!ctx) return;
    if (charts.status) charts.status.destroy();

    const statusMap = {};
    portfolioData.forEach(s => {
        const st = s.status || 'N/A';
        statusMap[st] = (statusMap[st] || 0) + 1;
    });

    const labels = Object.keys(statusMap);
    const data = Object.values(statusMap);
    const statusColors = labels.map(l => {
        if (l.toLowerCase().includes('stop loss')) return 'rgba(239, 68, 68, 0.8)';
        if (l.toLowerCase().includes('profit')) return 'rgba(16, 185, 129, 0.8)';
        if (l.toLowerCase().includes('hold')) return 'rgba(245, 158, 11, 0.8)';
        return 'rgba(99, 102, 241, 0.8)';
    });

    charts.status = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: labels,
            datasets: [{
                data: data,
                backgroundColor: statusColors,
                borderColor: '#ffffff',
                borderWidth: 4,
                hoverOffset: 15,
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '55%',
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: {
                        font: { family: 'Inter', size: 12, weight: '600' },
                        color: '#64748b',
                        padding: 16,
                        usePointStyle: true,
                        pointStyleWidth: 12,
                    }
                },
                tooltip: {
                    backgroundColor: 'rgba(30, 41, 59, 0.95)',
                    titleFont: { family: 'Inter', size: 13, weight: '700' },
                    bodyFont: { family: 'Inter', size: 12 },
                    padding: 12,
                    cornerRadius: 10,
                    callbacks: {
                        label: (ctx) => {
                            const total = ctx.dataset.data.reduce((a, b) => a + b, 0);
                            const pct = ((ctx.raw / total) * 100).toFixed(1);
                            return ` ${ctx.label}: ${ctx.raw} mã (${pct}%)`;
                        }
                    }
                },
                datalabels: {
                    formatter: (val, ctx) => {
                        const total = ctx.dataset.data.reduce((a, b) => a + b, 0);
                        return ((val / total) * 100).toFixed(0) + '%';
                    },
                    font: { family: 'JetBrains Mono', size: 14, weight: '700' },
                    color: '#ffffff',
                }
            },
            animation: {
                animateRotate: true,
                animateScale: true,
                duration: 1500,
                easing: 'easeOutQuart'
            }
        },
        plugins: [ChartDataLabels]
    });
}

// ===== Data Table =====
function renderTable(sortKey = 'ticker') {
    const tbody = document.getElementById('table-body');
    if (!tbody) return;

    let sorted = [...portfolioData];
    if (sortKey === 'profit') {
        sorted.sort((a, b) => (b.profitPercent || 0) - (a.profitPercent || 0));
    } else if (sortKey === 'days') {
        sorted.sort((a, b) => (b.holdingDays || 0) - (a.holdingDays || 0));
    } else {
        sorted.sort((a, b) => a.ticker.localeCompare(b.ticker));
    }

    tbody.innerHTML = sorted.map((s, i) => {
        const profitClass = (s.profitPercent || 0) >= 0 ? 'profit-positive' : 'profit-negative';
        const dailyClass = (s.dailyChange || 0) >= 0 ? 'profit-positive' : 'profit-negative';
        
        let statusClass = 'status-hold';
        let statusIcon = '⏸️';
        if (s.status.toLowerCase().includes('stop loss')) {
            statusClass = 'status-loss';
            statusIcon = '🛑';
        } else if (s.status.toLowerCase().includes('profit')) {
            statusClass = 'status-profit';
            statusIcon = '🚀';
        }

        return `<tr>
            <td>${i + 1}</td>
            <td class="ticker-cell">${s.ticker}</td>
            <td>${s.sector}</td>
            <td>${s.recommendDate}</td>
            <td style="font-family: var(--font-mono);">${s.holdingDays}</td>
            <td style="font-family: var(--font-mono);">${formatPrice(s.buyPrice)}</td>
            <td style="font-family: var(--font-mono);">${formatPrice(s.currentPrice)}</td>
            <td class="${profitClass}">${formatPercent(s.profitPercent)}</td>
            <td style="font-family: var(--font-mono); color: #10b981;">${formatPrice(s.targetPrice)}</td>
            <td style="font-family: var(--font-mono); color: #06b6d4;">${formatPercent(s.expectedReturn)}</td>
            <td style="font-family: var(--font-mono); color: #ef4444;">${formatPrice(s.stopLoss)}</td>
            <td><span class="status-badge ${statusClass}">${statusIcon} ${s.status}</span></td>
            <td class="${dailyClass}">${formatPercent(s.dailyChange)}</td>
        </tr>`;
    }).join('');
}

// ===== Insights =====
function renderInsights() {
    const insightBody = document.getElementById('insight-body');
    if (!insightBody) return;

    const totalStocks = portfolioData.length;
    const profitStocks = portfolioData.filter(s => (s.profitPercent || 0) >= 0);
    const lossStocks = portfolioData.filter(s => (s.profitPercent || 0) < 0);
    const worstStock = [...portfolioData].sort((a, b) => (a.profitPercent || 0) - (b.profitPercent || 0))[0];
    const bestStock = [...portfolioData].sort((a, b) => (b.profitPercent || 0) - (a.profitPercent || 0))[0];
    const longestHold = [...portfolioData].sort((a, b) => (b.holdingDays || 0) - (a.holdingDays || 0))[0];
    const avgExpReturn = portfolioData.reduce((sum, s) => sum + (s.expectedReturn || 0), 0) / totalStocks;
    const stopLossCount = portfolioData.filter(s => s.status.toLowerCase().includes('stop loss')).length;

    const insights = [
        {
            icon: '📊',
            text: `Danh mục gồm <strong>${totalStocks} mã cổ phiếu</strong> thuộc nhiều ngành khác nhau. Hiệu suất trung bình đạt <span class="insight-highlight ${(summaryData.avgReturn || 0) >= 0 ? 'highlight-profit' : 'highlight-loss'}">${formatPercent(summaryData.avgReturn)}</span>, trong khi VNINDEX biến động <span class="insight-highlight ${(summaryData.vnindexChange || 0) >= 0 ? 'highlight-profit' : 'highlight-loss'}">${formatPercent(summaryData.vnindexChange)}</span>.`
        },
        {
            icon: '🏆',
            text: bestStock ? `Mã tốt nhất: <strong>${bestStock.ticker}</strong> với lợi nhuận <span class="insight-highlight ${(bestStock.profitPercent || 0) >= 0 ? 'highlight-profit' : 'highlight-loss'}">${formatPercent(bestStock.profitPercent)}</span>. Mã kém nhất: <strong>${worstStock.ticker}</strong> với <span class="insight-highlight highlight-loss">${formatPercent(worstStock.profitPercent)}</span>.` : ''
        },
        {
            icon: '⏱️',
            text: longestHold ? `Mã giữ lâu nhất: <strong>${longestHold.ticker}</strong> (<span class="insight-highlight highlight-neutral">${longestHold.holdingDays} ngày</span>). Lợi nhuận kỳ vọng trung bình của danh mục: <span class="insight-highlight highlight-profit">${formatPercent(avgExpReturn)}</span>.` : ''
        },
        {
            icon: '🛑',
            text: `Có <strong>${stopLossCount}/${totalStocks}</strong> mã đang ở trạng thái <span class="insight-highlight highlight-loss">STOP LOSS</span> và <strong>${totalStocks - stopLossCount}</strong> mã đang <span class="insight-highlight highlight-profit">Let your PROFIT run</span>. ${stopLossCount > totalStocks / 2 ? 'Cần xem xét lại chiến lược đầu tư.' : 'Danh mục đang được quản lý tốt.'}`
        },
        {
            icon: '📈',
            text: `VNINDEX hiện tại: <span class="insight-highlight highlight-neutral">${(summaryData.vnindexEnd || summaryData.vnindexStart || 0).toFixed(2).replace('.', ',')}</span> (Đầu kỳ: ${(summaryData.vnindexStart || 0).toFixed(2).replace('.', ',')}). Thị trường ${(summaryData.vnindexChange || 0) >= 0 ? 'tăng trưởng tích cực' : 'đang trong xu hướng giảm'}.`
        },
        {
            icon: '⚖️',
            text: `Tỷ lệ cổ phiếu có lãi/lỗ: <span class="insight-highlight highlight-profit">${profitStocks.length}</span> / <span class="insight-highlight highlight-loss">${lossStocks.length}</span>. ${profitStocks.length > lossStocks.length ? 'Danh mục đang nghiêng về xu hướng tích cực.' : 'Phần lớn danh mục đang chịu áp lực giảm giá.'}`
        }
    ];

    insightBody.innerHTML = insights
        .filter(ins => ins.text)
        .map(ins => `
            <div class="insight-item">
                <span class="insight-icon">${ins.icon}</span>
                <p class="insight-text">${ins.text}</p>
            </div>
        `).join('');
}

// ===== Sort Buttons =====
function setupSortButtons() {
    const buttons = document.querySelectorAll('.btn-sort');
    buttons.forEach(btn => {
        btn.addEventListener('click', () => {
            buttons.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            renderTable(btn.dataset.sort);
        });
    });
}

// ===== Header Scroll Effect =====
function setupScrollEffect() {
    const header = document.getElementById('header');
    if (!header || typeof window === 'undefined' || !window.addEventListener) return;
    window.addEventListener('scroll', () => {
        if (window.scrollY > 10) {
            header.classList.add('scrolled');
        } else {
            header.classList.remove('scrolled');
        }
    });
}

// ===== Refresh Button =====
function setupRefreshButton() {
    const btn = document.getElementById('btn-refresh');
    if (!btn) return;
    btn.addEventListener('click', async () => {
        btn.style.pointerEvents = 'none';
        btn.style.opacity = '0.5';
        
        switchCategory(currentCategory);
        updateLastUpdate();
        
        setTimeout(() => {
            btn.style.pointerEvents = '';
            btn.style.opacity = '';
        }, 1000);
    });
}

// ===== Update Timestamp =====
function updateLastUpdate() {
    const el = document.getElementById('last-update');
    if (!el) return;
    const now = new Date();
    const timeStr = now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const dateStr = now.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
    el.textContent = `Cập nhật: ${timeStr} ${dateStr}`;
}

// ===== Render All =====
function renderAll() {
    try { updateKPIs(); } catch (e) { console.warn('KPI error:', e); }

    if (typeof Chart !== 'undefined') {
        const chartFns = [
            renderProfitChart, renderSectorChart, renderPriceComparisonChart,
            renderRiskRewardChart, renderHoldingDaysChart, renderWaterfallChart,
            renderRadarChart, renderStatusChart, renderVNIndexComparison, renderRiskAllocationPortfolio,
            renderRiskAllocationAdvisory, renderMatrixAdvisoryChart
        ];
        chartFns.forEach(fn => {
            try { fn(); } catch (e) { console.warn('Chart render error:', e); }
        });
    }

    try { renderTable(); } catch (e) { console.warn('Table render error:', e); }
    try { renderInsights(); } catch (e) { console.warn('Insights render error:', e); }
}

// ===== SECTION 2: HOT STOCK Advisory =====
const ADVISORY_GID = '0';
// advisoryData & advisoryDate declared at top
let currentFilter = 'all';
let currentSearch = '';
let currentSort = 'default';

// Fetch advisory data from sheet gid=0
async function fetchAdvisoryData() {
    try {
        const table = await fetchViaJSONPWithGid(ADVISORY_GID);
        const rows = parseGvizTable(table);
        return processAdvisoryRows(rows);
    } catch (e1) {
        console.warn('Advisory JSONP failed, trying CSV:', e1);
        try {
            const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&gid=${ADVISORY_GID}`;
            const response = await fetch(url);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const text = await response.text();
            const rows = parseCSV(text);
            return processAdvisoryRows(rows);
        } catch (e2) {
            console.error('All advisory fetch failed:', e2);
            return false;
        }
    }
}

function fetchViaJSONPWithGid(gid) {
    return new Promise((resolve, reject) => {
        const callbackName = 'gvizCallback_' + Date.now() + '_' + Math.random().toString(36).slice(2,6);
        const script = document.createElement('script');
        const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:json;responseHandler:${callbackName}&gid=${gid}`;

        window[callbackName] = function(response) {
            delete window[callbackName];
            script.remove();
            if (response && response.table) {
                resolve(response.table);
            } else {
                reject(new Error('Invalid response'));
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
        }, 6000);

        script.src = url;
        document.head.appendChild(script);
    });
}

function processAdvisoryRows(rows) {
    const list = [];
    let date = '';

    for (const row of rows) {
        for (const cell of row) {
            const str = String(cell || '').trim();
            if (/^\d{2}\/\d{2}\/\d{4}/.test(str)) {
                date = str.slice(0, 10);
                break;
            }
        }
        if (date) break;
    }

    for (const row of rows) {
        if (!row || row.length < 2) continue;

        let tIdx = -1;
        for (let i = 0; i < Math.min(5, row.length); i++) {
            const v = String(row[i] || '').trim();
            if (/^[A-Z]{2,4}$/.test(v) && v !== 'STT' && v !== 'PT1' && v !== 'PT2' && v !== 'N/A' && v !== 'DANH' && v !== 'MÃ') {
                tIdx = i;
                break;
            }
        }

        if (tIdx !== -1) {
            const ticker = String(row[tIdx] || '').trim();

            let sector = '';
            let recommendation = '';
            let trend = '';
            let currentPrice = null;
            let sellRange = '';
            let targetPrice = null;
            let targetPriceStr = '';
            let expectedReturn = null;
            let expectedReturnStr = '';
            let analysis = '';
            let priceTarget = '';

            const rest = row.slice(tIdx + 1).map(c => String(c || '').trim());

            for (let j = 0; j < rest.length; j++) {
                const cell = rest[j];
                if (!cell) continue;

                // 1. Long text (>50 chars) is ALWAYS analysis!
                if (cell.length > 50) {
                    if (!analysis) analysis = cell;
                }
                // 2. PT badge
                else if (cell === 'PT1' || cell === 'PT2') {
                    priceTarget = cell;
                }
                // 3. Recommendation (ONLY short cells <= 30 chars!)
                else if (cell.length <= 30 && ['MUA', 'NẮM GIỮ', 'CÂN NHẮC BÁN', 'BÁN', 'MUA TÍCH LŨY'].some(r => cell.toUpperCase() === r || cell.toUpperCase().includes(r))) {
                    if (!recommendation) recommendation = cell;
                }
                // 4. Trend (ONLY short cells <= 30 chars!)
                else if (cell.length <= 30 && ['TĂNG GIÁ', 'GIẢM GIÁ', 'ĐI NGANG'].some(t => cell.toUpperCase() === t || cell.toUpperCase().includes(t))) {
                    if (!trend) trend = cell;
                }
                // 5. Price range
                else if (/\d+\s*-\s*\d+/.test(cell)) {
                    if (!sellRange) sellRange = cell;
                    else if (!targetPriceStr) targetPriceStr = cell;
                }
                // 6. Percentage
                else if (cell.includes('%')) {
                    expectedReturnStr = cell;
                    expectedReturn = parseVietnamesePercent(cell);
                }
                // 7. Numeric values
                else if (!isNaN(parseVietnameseNumber(cell))) {
                    const num = parseVietnameseNumber(cell);
                    if (currentPrice === null) {
                        currentPrice = num;
                    } else if (targetPrice === null) {
                        targetPrice = num;
                        targetPriceStr = cell;
                    }
                }
                // 8. Sector
                else if (!sector && cell.length > 2 && cell.length <= 30 && !cell.startsWith('http')) {
                    sector = cell;
                }
            }

            list.push({
                index: list.length + 1,
                ticker,
                sector: sector || 'Khác',
                recommendation: recommendation || 'Nắm giữ',
                trend: trend || 'ĐI NGANG',
                currentPrice,
                sellRange,
                targetPrice,
                targetPriceStr: targetPriceStr || (targetPrice ? formatPrice(targetPrice) : ''),
                expectedReturn,
                expectedReturnStr,
                analysis,
                priceTarget: priceTarget || 'PT2'
            });
        }
    }

    return { list, date };
}

async function fetchGidRows(gid) {
    try {
        const table = await fetchViaJSONPWithGid(gid);
        return parseGvizTable(table);
    } catch (e1) {
        try {
            const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&gid=${gid}`;
            const response = await fetch(url);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const text = await response.text();
            return parseCSV(text);
        } catch (e2) {
            console.error(`Fetch GID ${gid} failed:`, e2);
            return [];
        }
    }
}

async function fetchPortfolioGid(gid) {
    const rows = await fetchGidRows(gid);
    return processRows(rows);
}

async function fetchAdvisoryGid(gid) {
    const rows = await fetchGidRows(gid);
    return processAdvisoryRows(rows);
}

function switchCategory(cat) {
    currentCategory = cat;
    
    // Update button active state
    document.querySelectorAll('.cat-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.cat === cat);
    });

    // ===== Handle Macro News / Spotlight categories (full-page takeovers, =====
    // ===== same "hide stock UI, show one image-digest page" shape) =====
    const commandCenter = document.getElementById('command-center');
    const mainContent = document.querySelector('.main-content');
    const macroPage = document.getElementById('macro-news-page');
    const spotlightPage = document.getElementById('spotlight-page');
    const copilotPanel = document.querySelector('.copilot-panel');

    if (cat === 'macro' || cat === 'spotlight') {
        // Hide stock analysis UI
        if (commandCenter) commandCenter.style.display = 'none';
        if (mainContent) mainContent.style.display = 'none';
        if (copilotPanel) copilotPanel.style.display = 'none';
        // Show only the matching page
        if (macroPage) macroPage.style.display = cat === 'macro' ? 'block' : 'none';
        if (spotlightPage) spotlightPage.style.display = cat === 'spotlight' ? 'block' : 'none';
        if (cat === 'macro') renderMacroNewsPage();
        else renderSpotlightPage();
        return; // Don't run stock-related rendering
    }

    // ===== Hot / Wealth categories =====
    // Restore stock analysis UI
    if (commandCenter) commandCenter.style.display = '';
    if (mainContent) mainContent.style.display = '';
    if (copilotPanel) copilotPanel.style.display = '';
    if (macroPage) macroPage.style.display = 'none';
    if (spotlightPage) spotlightPage.style.display = 'none';

    if (cat === 'hot') {
        portfolioData = hotPortfolioData;
        advisoryData = hotAdvisoryData;
        advisoryDate = hotAdvisoryDate;
        summaryData = hotSummaryData;
    } else {
        portfolioData = wealthPortfolioData;
        advisoryData = wealthAdvisoryData;
        advisoryDate = wealthAdvisoryDate;
        summaryData = wealthSummaryData;
    }

    // Update section titles & table header
    const advisoryTitle = document.getElementById('advisory-title-text');
    if (advisoryTitle) {
        advisoryTitle.textContent = cat === 'hot' ? 'Danh mục Tư vấn Trực tuyến HOT STOCK' : 'Danh mục Tư vấn Trực tuyến WEALTH STOCK';
    }

    const tabTitle = document.getElementById('tab-advisory-title-text');
    if (tabTitle) {
        tabTitle.textContent = cat === 'hot' ? 'Tư vấn HOT STOCK' : 'Tư vấn WEALTH STOCK';
    }

    const tableTitle = document.getElementById('table-title-text');
    if (tableTitle) {
        tableTitle.innerHTML = `<span class="chart-icon">📋</span> ${cat === 'hot' ? 'Chi tiết Danh mục Hot Stock' : 'Chi tiết Danh mục Wealth Stock'}`;
    }

    const totalLabel = document.getElementById('cc-total-label');
    if (totalLabel) {
        totalLabel.textContent = cat === 'hot' ? 'HOT STOCK' : 'WEALTH STOCK';
    }

    const riskAllocTitle = document.getElementById('advisory-risk-alloc-title');
    if (riskAllocTitle) {
        riskAllocTitle.textContent = cat === 'hot' ? 'Phân bổ Rủi ro toàn danh mục HOT STOCK' : 'Phân bổ Rủi ro toàn danh mục WEALTH STOCK';
    }

    renderAll();
    updateAdvisoryKPIs();
    renderStockCards(currentFilter, currentSearch, currentSort);
    updateWatchlistTab();
    updateCommandCenter();
}


// Classify recommendation
function classifyRec(rec) {
    const r = (rec || '').toLowerCase();
    if (r.includes('nắm giữ') || r.includes('mua')) return 'buy';
    if (r.includes('bán') || r.includes('cân nhắc bán')) return 'sell';
    if (r.includes('theo dõi')) return 'watch';
    return 'hold';
}

function getRecBadge(rec) {
    const cls = classifyRec(rec);
    let icon = '🟡';
    let cssClass = 'rec-hold';
    let label = rec;

    const rLower = (rec || '').toLowerCase();
    if (rLower.includes('không mua thêm') || rLower.includes('cân nhắc bán')) {
        label = 'Cân nhắc bán';
    } else if (rLower.includes('nắm giữ')) {
        label = 'Nắm giữ';
    } else if (rLower.includes('mua')) {
        label = 'Mua';
    } else if (rLower.includes('bán')) {
        label = 'Bán';
    }

    if (cls === 'buy') { icon = '🟢'; cssClass = 'rec-buy'; }
    else if (cls === 'sell') { icon = '🔴'; cssClass = 'rec-sell'; }
    else if (cls === 'watch') { icon = '👁️'; cssClass = 'rec-watch'; }

    return `<span class="stock-rec-badge ${cssClass}" title="${rec}">${icon} ${label}</span>`;
}

function getTrendBadge(trend) {
    const t = trend.toUpperCase();
    if (t.includes('TĂNG')) return `<span class="trend-badge trend-up">📈 ${trend}</span>`;
    if (t.includes('GIẢM')) return `<span class="trend-badge trend-down">📉 ${trend}</span>`;
    return `<span class="trend-badge trend-sideways">↔️ ${trend}</span>`;
}

// Update Advisory KPIs
function updateAdvisoryKPIs() {
    const buyCount = advisoryData.filter(s => classifyRec(s.recommendation) === 'buy').length;
    const sellCount = advisoryData.filter(s => classifyRec(s.recommendation) === 'sell').length;
    const watchCount = advisoryData.length - buyCount - sellCount;
    const total = advisoryData.length;

    const advBuyEl = document.getElementById('adv-buy-count');
    const advHoldEl = document.getElementById('adv-hold-count');
    const advSellEl = document.getElementById('adv-sell-count');
    const advTotalEl = document.getElementById('adv-total-count');
    if (advBuyEl) advBuyEl.textContent = buyCount;
    if (advHoldEl) advHoldEl.textContent = watchCount;
    if (advSellEl) advSellEl.textContent = sellCount;
    if (advTotalEl) advTotalEl.textContent = total;

    // Update tab counts
    const tabAnalysisEl = document.getElementById('tab-count-analysis');
    const tabAdvisoryEl = document.getElementById('tab-count-advisory');
    if (tabAnalysisEl) tabAnalysisEl.textContent = portfolioData.length || '--';
    if (tabAdvisoryEl) tabAdvisoryEl.textContent = total || '--';

    // Update advisory date
    if (advisoryDate) {
        const dateEl = document.getElementById('advisory-date');
        if (dateEl) dateEl.textContent = `Cập nhật: ${advisoryDate}`;
    }

    // Always keep Command Center in sync
    updateCommandCenter();
}

// Render stock cards
function renderStockCards(filter = 'all', search = '', sort = 'default') {
    const grid = document.getElementById('stock-grid');
    const noResults = document.getElementById('no-results');
    if (!grid) return;

    let filtered = [...advisoryData];

    // Apply filter
    if (filter === 'buy') {
        filtered = filtered.filter(s => classifyRec(s.recommendation) === 'buy');
    } else if (filter === 'sell') {
        filtered = filtered.filter(s => classifyRec(s.recommendation) === 'sell');
    } else if (filter === 'up') {
        filtered = filtered.filter(s => s.trend.toUpperCase().includes('TĂNG'));
    } else if (filter === 'down') {
        filtered = filtered.filter(s => s.trend.toUpperCase().includes('GIẢM'));
    }

    // Apply search
    if (search) {
        const q = search.toLowerCase();
        filtered = filtered.filter(s =>
            s.ticker.toLowerCase().includes(q) ||
            s.sector.toLowerCase().includes(q) ||
            s.recommendation.toLowerCase().includes(q)
        );
    }

    // Apply sorting
    if (sort === 'profit-desc') {
        filtered.sort((a, b) => (b.expectedReturn || -999) - (a.expectedReturn || -999));
    } else if (sort === 'profit-asc') {
        filtered.sort((a, b) => (a.expectedReturn || -999) - (b.expectedReturn || -999));
    } else if (sort === 'price-desc') {
        filtered.sort((a, b) => (b.currentPrice || 0) - (a.currentPrice || 0));
    } else if (sort === 'ticker-asc') {
        filtered.sort((a, b) => a.ticker.localeCompare(b.ticker));
    }

    if (filtered.length === 0) {
        grid.innerHTML = '';
        noResults.style.display = 'block';
        return;
    }

    noResults.style.display = 'none';

    grid.innerHTML = filtered.map((s, i) => {
        const recClass = classifyRec(s.recommendation);
        const priceDisplay = s.currentPrice ? formatPrice(s.currentPrice) : '--';
        const targetDisplay = s.targetPrice ? formatPrice(s.targetPrice) : (s.sellRange || '--');
        const expectedDisplay = s.expectedReturn !== null ? formatPercent(s.expectedReturn) : '--';
        const expectedClass = s.expectedReturn !== null ? (s.expectedReturn >= 0 ? 'positive' : 'negative') : '';

        // Calculate progress bar for target price (if buy and target > current)
        let progressHTML = '';
        if (s.expectedReturn !== null && s.expectedReturn > 0) {
            // Visual mapping: 0% -> 0 width, 30% or more -> 100% width
            let fillPct = Math.min(100, Math.max(5, (s.expectedReturn / 30) * 100));
            progressHTML = `
                <div class="price-progress-bg">
                    <div class="price-progress-fill" style="width: ${fillPct}%"></div>
                </div>
            `;
        } else if (s.expectedReturn !== null && s.expectedReturn < 0) {
            let fillPct = Math.min(100, Math.max(5, (Math.abs(s.expectedReturn) / 30) * 100));
            progressHTML = `
                <div class="price-progress-bg">
                    <div class="price-progress-fill" style="width: ${fillPct}%; background: var(--color-loss)"></div>
                </div>
            `;
        }

        return `
        <div class="stock-card" data-rec="${s.recommendation}" data-index="${advisoryData.indexOf(s)}" style="animation-delay: ${Math.min(i * 0.03, 0.4)}s">
            <div class="stock-card-top">
                <div class="stock-ticker-group">
                    <span class="stock-ticker">${s.ticker}</span>
                    <span class="stock-sector-badge">${s.sector}</span>
                </div>
                <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                    ${getRecBadge(s.recommendation)}
                    <button class="btn-star${window.watchlistManager?.has(s.ticker, currentCategory) ? ' starred' : ''}" onclick="toggleWatchlist('${s.ticker}', this)" title="Thêm vào Yêu thích">⭐</button>
                    <button class="btn-alert${window.alertManager?.hasAlert(s.ticker) ? ' has-alert' : ''}" data-ticker="${s.ticker}" onclick="openAlertModal('${s.ticker}', ${s.currentPrice || 0})" title="Đặt cảnh báo giá">🔔</button>
                </div>
            </div>
            <div class="stock-card-body">
                <div class="stock-price-row">
                    <div class="stock-price-item">
                        <span class="price-label">Giá hiện tại</span>
                        <span class="price-value">${priceDisplay}</span>
                    </div>
                    <div class="stock-price-item">
                        <span class="price-label">Mục tiêu</span>
                        <span class="price-value ${expectedClass}">${targetDisplay}</span>
                    </div>
                    <div class="stock-price-item">
                        <span class="price-label">Kỳ vọng</span>
                        <span class="price-value ${expectedClass}">${expectedDisplay}</span>
                    </div>
                </div>
                ${progressHTML}
                <div class="stock-trend-row" style="margin-top: 14px;">
                    ${getTrendBadge(s.trend)}
                    <span class="stock-pt-badge">${s.priceTarget || ''}</span>
                </div>
            </div>
            <div class="stock-card-footer">
                <button class="btn-detail" onclick="openModal(${advisoryData.indexOf(s)})">
                    📝 Xem nhanh
                </button>
                <a href="stock-detail.html?ticker=${s.ticker}" class="btn-detail" style="text-decoration:none;background:var(--accent-primary);color:white;border-color:var(--accent-primary);">
                    🔗 Chi tiết
                </a>
            </div>
        </div>`;
    }).join('');
}

// ===== Watchlist toggle =====
function toggleWatchlist(ticker, btn) {
    const added = window.watchlistManager?.toggle(ticker, currentCategory);
    if (btn) btn.classList.toggle('starred', added);
    document.querySelectorAll(`.btn-star`).forEach(b => {
        const card = b.closest('.stock-card');
        if (card) {
            const t = card.querySelector('.stock-ticker')?.textContent;
            if (t === ticker) b.classList.toggle('starred', added);
        }
    });
    const catName = currentCategory === 'hot' ? 'HOT STOCK' : 'WEALTH STOCK';
    window.toastManager?.show(added ? `⭐ Đã thêm ${ticker} vào Yêu thích (${catName})` : `Đã xóa ${ticker} khỏi Yêu thích (${catName})`, added ? 'success' : 'info');
    updateWatchlistTab();
    updateCommandCenter();
}

// ===== Update Watchlist Tab =====
function updateWatchlistTab() {
    const count = window.watchlistManager?.count(currentCategory) || 0;
    const countEl = document.getElementById('tab-count-watchlist');
    if (countEl) countEl.textContent = count;
    const labelEl = document.getElementById('watchlist-count-label');
    if (labelEl) labelEl.textContent = `${count} mã ${currentCategory === 'hot' ? 'HOT STOCK' : 'WEALTH STOCK'} đang theo dõi`;
    const ccEl = document.getElementById('cc-watchlist-val');
    if (ccEl) ccEl.textContent = count;

    const grid = document.getElementById('watchlist-grid');
    const noWL = document.getElementById('no-watchlist');
    if (!grid) return;

    const tickers = window.watchlistManager?.getAll(currentCategory) || [];
    
    // Search ticker in advisoryData first, fallback to portfolioData
    const stocks = tickers.map(t => {
        return advisoryData.find(s => s.ticker === t) || portfolioData.find(s => s.ticker === t) || { ticker: t, sector: 'Khác', recommendation: 'Nắm giữ' };
    }).filter(Boolean);

    if (stocks.length === 0) {
        grid.innerHTML = `
            <div class="no-results" id="no-watchlist" style="display:block">
                <div class="no-results-icon">⭐</div>
                <div class="no-results-text">Chưa có mã yêu thích. Bấm ⭐ trên thẻ cổ phiếu để thêm!</div>
            </div>
        `;
        return;
    }

    grid.innerHTML = stocks.map((s, i) => {
        const priceDisplay = s.currentPrice ? formatPrice(s.currentPrice) : '--';
        const targetDisplay = s.targetPrice ? formatPrice(s.targetPrice) : '--';
        const expectedDisplay = s.expectedReturn !== null && s.expectedReturn !== undefined ? formatPercent(s.expectedReturn) : '--';
        const expectedClass = s.expectedReturn !== null && s.expectedReturn !== undefined ? (s.expectedReturn >= 0 ? 'positive' : 'negative') : '';
        const recBadge = s.recommendation ? getRecBadge(s.recommendation) : '<span class="stock-rec-badge rec-buy">🟢 Nắm giữ</span>';
        
        return `
        <div class="stock-card" data-rec="${s.recommendation || 'Nắm giữ'}">
            <div class="stock-card-top">
                <div class="stock-ticker-group">
                    <span class="stock-ticker">${s.ticker}</span>
                    <span class="stock-sector-badge">${s.sector || 'Khác'}</span>
                </div>
                <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
                    ${recBadge}
                    <button class="btn-star starred" onclick="toggleWatchlist('${s.ticker}', this)" title="Xóa khỏi Yêu thích">⭐</button>
                    <button class="btn-alert${window.alertManager?.hasAlert(s.ticker) ? ' has-alert' : ''}" data-ticker="${s.ticker}" onclick="openAlertModal('${s.ticker}', ${s.currentPrice || 0})" title="Đặt cảnh báo giá">🔔</button>
                </div>
            </div>
            <div class="stock-card-body">
                <div class="stock-price-row">
                    <div class="stock-price-item">
                        <span class="price-label">Giá hiện tại</span>
                        <span class="price-value">${priceDisplay}</span>
                    </div>
                    <div class="stock-price-item">
                        <span class="price-label">Mục tiêu</span>
                        <span class="price-value ${expectedClass}">${targetDisplay}</span>
                    </div>
                    <div class="stock-price-item">
                        <span class="price-label">Kỳ vọng</span>
                        <span class="price-value ${expectedClass}">${expectedDisplay}</span>
                    </div>
                </div>
            </div>
            <div class="stock-card-footer">
                <button class="btn-quick-view" onclick="openModalByTicker('${s.ticker}')">
                    📝 Xem nhanh
                </button>
                <a href="stock-detail.html?ticker=${s.ticker}" class="btn-detail" style="text-decoration:none;background:var(--accent-primary);color:white;border-color:var(--accent-primary);">
                    🔗 Chi tiết
                </a>
            </div>
        </div>`;
    }).join('');
}

// Modal functions
function openModal(index) {
    const s = advisoryData[index];
    if (!s) return;

    const overlay = document.getElementById('modal-overlay');
    if (!overlay) return;

    document.getElementById('modal-ticker').textContent = s.ticker;
    document.getElementById('modal-sector').textContent = s.sector;

    // Update link to detail page
    const detailLink = document.getElementById('modal-detail-link');
    if (detailLink) detailLink.href = `stock-detail.html?ticker=${s.ticker}`;

    const priceDisplay = s.currentPrice ? formatPrice(s.currentPrice) : '--';
    const targetDisplay = s.targetPrice ? formatPrice(s.targetPrice) : (s.sellRange || '--');
    const expectedDisplay = s.expectedReturn !== null ? formatPercent(s.expectedReturn) : '--';

    // KPI row - declare the variable that was accidentally removed
    const kpiRow = document.getElementById('modal-kpi-row');
    if (!kpiRow) return;

    kpiRow.innerHTML = `
        <div class="modal-kpi">
            <span class="mkpi-label">Giá hiện tại</span>
            <span class="mkpi-value">${priceDisplay}</span>
        </div>
        <div class="modal-kpi">
            <span class="mkpi-label">Giá mục tiêu</span>
            <span class="mkpi-value" style="color: ${s.expectedReturn >= 0 ? '#10b981' : '#ef4444'}">${targetDisplay}</span>
        </div>
        <div class="modal-kpi">
            <span class="mkpi-label">LN kỳ vọng</span>
            <span class="mkpi-value" style="color: ${s.expectedReturn >= 0 ? '#10b981' : '#ef4444'}">${expectedDisplay}</span>
        </div>
        <div class="modal-kpi">
            <span class="mkpi-label">Xu thế giá</span>
            <span class="mkpi-value" style="font-size: 14px; font-family: var(--font-main)">${s.trend}</span>
        </div>
    `;

    // Analysis content - format it nicely
    let analysis = s.analysis || 'Chưa có dữ liệu phân tích.';
    // Convert newlines to actual paragraph chunks for better rendering
    const paragraphs = analysis.split('\n')
        .map(p => p.trim())
        .filter(p => p.length > 0)
        .map(p => {
            // Bold section headers
            let formatted = p.replace(/(I{1,3}V?\.?\s*[A-ZÀ-Ỹa-zà-ỹ\s,\-\/\&]+)/g, '<strong>$1</strong>');
            formatted = formatted.replace(/(\d+\.\s*[A-ZÀ-Ỹ][A-ZÀ-Ỹa-zà-ỹ\s,\-\/\&\(\)]+)/g, '<strong>$1</strong>');
            return `<p>${formatted}</p>`;
        })
        .join('');

    document.getElementById('modal-analysis-content').innerHTML = paragraphs;

    overlay.classList.add('active');
    document.body.style.overflow = 'hidden';
}

function openModalByTicker(ticker) {
    const idx = advisoryData.findIndex(s => s.ticker === ticker);
    if (idx !== -1) {
        openModal(idx);
    } else {
        window.toastManager?.show(`Không tìm thấy thông tin cho mã ${ticker} trong danh mục hiện tại`, 'warning');
    }
}

function closeModal() {
    document.getElementById('modal-overlay').classList.remove('active');
    document.body.style.overflow = '';
}

// ===== Navigate to Tu van tab with pre-selected filter =====
// Called from Command Center clickable stats (TONG MA, NAM GIU/MUA, CAN NHAC BAN)
function navigateToAdvisoryFilter(filter) {
    // Set filter FIRST so switchMainTab renders correctly in one pass
    currentFilter = filter;
    currentSearch = '';

    // 1. Switch to Tu van tab (internally calls renderStockCards with currentFilter)
    const advisoryBtn = document.querySelector('.tab-btn[data-tab="tab-advisory"]');
    switchMainTab('tab-advisory', advisoryBtn);

    // 2. Sync filter button active state
    const filterBtns = document.querySelectorAll('.filter-btn');
    filterBtns.forEach(b => b.classList.remove('active'));
    const targetFilter = document.querySelector(`.filter-btn[data-filter="${filter}"]`);
    if (targetFilter) targetFilter.classList.add('active');

    // 3. Scroll tab nav into view smoothly
    const tabNav = document.getElementById('tab-nav');
    if (tabNav) tabNav.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ===== Tab Navigation =====
function switchMainTab(tabId, btnEl) {
    const tabBtns = document.querySelectorAll('.tab-btn');
    const tabContents = document.querySelectorAll('.tab-content');

    tabBtns.forEach(b => b.classList.remove('active'));
    tabContents.forEach(c => {
        c.classList.remove('active');
        c.style.display = ''; // Clear inline style so CSS display:none takes effect
    });

    const btn = btnEl || document.querySelector(`.tab-btn[data-tab="${tabId}"]`);
    if (btn) btn.classList.add('active');

    const targetEl = document.getElementById(tabId);
    if (targetEl) {
        targetEl.classList.add('active');
        targetEl.style.display = 'block';
    }

    if (tabId === 'tab-advisory') {
        renderStockCards(currentFilter, currentSearch, currentSort);
    } else if (tabId === 'tab-watchlist') {
        updateWatchlistTab();
    }
}

function setupTabs() {
    const tabBtns = document.querySelectorAll('.tab-btn');
    tabBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            const targetTab = btn.dataset.tab;
            switchMainTab(targetTab, btn);
        });
    });
}

// ===== Filter & Search & Sort =====
function setupFilters() {
    const filterBtns = document.querySelectorAll('.filter-btn');
    const searchInput = document.getElementById('search-input');
    const sortSelect = document.getElementById('sort-advisory');

    filterBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            filterBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            currentFilter = btn.dataset.filter;
            renderStockCards(currentFilter, currentSearch, currentSort);
        });
    });

    if (searchInput) {
        let debounceTimer;
        searchInput.addEventListener('input', (e) => {
            clearTimeout(debounceTimer);
            debounceTimer = setTimeout(() => {
                currentSearch = e.target.value.trim();
                renderStockCards(currentFilter, currentSearch, currentSort);
            }, 200);
        });
    }

    if (sortSelect) {
        sortSelect.addEventListener('change', (e) => {
            currentSort = e.target.value;
            renderStockCards(currentFilter, currentSearch, currentSort);
        });
    }
}

// ===== Modal events & UX utilities =====
function setupModal() {
    const overlay = document.getElementById('modal-overlay');
    const closeBtn = document.getElementById('modal-close');

    if (closeBtn) {
        closeBtn.addEventListener('click', closeModal);
    }
    if (overlay) {
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) closeModal();
        });
    }

    document.addEventListener('keydown', (e) => {
        if (e && e.key === 'Escape') closeModal();
    });
}

function setupUX() {
    // Theme toggle
    const themeBtn = document.getElementById('theme-toggle');
    const isDark = localStorage.getItem('theme') === 'dark';
    if (isDark) {
        document.body.classList.add('dark-theme');
        if(themeBtn) themeBtn.querySelector('.theme-icon').textContent = '☀️';
    }

    if (themeBtn) {
        themeBtn.addEventListener('click', () => {
            const willBeDark = document.body.classList.toggle('dark-theme');
            localStorage.setItem('theme', willBeDark ? 'dark' : 'light');
            themeBtn.querySelector('.theme-icon').textContent = willBeDark ? '☀️' : '🌙';
            // Re-render charts to update colors
            if (typeof Chart !== 'undefined' && Object.keys(charts).length > 0) {
                renderAll();
            }
        });
    }

    // Smart Auto-Hide Header on Scroll Down, Reveal on Scroll Up
    const scrollBtn = document.getElementById('scroll-top-btn');
    let lastScrollY = window.scrollY || 0;

    window.addEventListener('scroll', () => {
        const currentScrollY = window.scrollY || document.documentElement.scrollTop || 0;
        const header = document.querySelector('.header');
        const commandCenter = document.getElementById('command-center');

        if (currentScrollY > 100 && currentScrollY > lastScrollY + 5) {
            // Scrolling DOWN -> Slide UP off-screen smoothly
            if (header) header.classList.add('nav-hidden');
            if (commandCenter) commandCenter.classList.add('nav-hidden');
        } else if (currentScrollY < lastScrollY - 5 || currentScrollY < 50) {
            // Scrolling UP -> Slide DOWN back into view smoothly
            if (header) header.classList.remove('nav-hidden');
            if (commandCenter) commandCenter.classList.remove('nav-hidden');
        }
        lastScrollY = currentScrollY;

        if (scrollBtn) {
            if (currentScrollY > 300) {
                scrollBtn.classList.add('visible');
            } else {
                scrollBtn.classList.remove('visible');
            }
        }
    });

    if (scrollBtn) {
        scrollBtn.addEventListener('click', () => {
            if (typeof window.scrollTo === 'function') {
                window.scrollTo({ top: 0, behavior: 'smooth' });
            }
        });
    }
}

// ===== Fallback Data Helpers =====
function getFallbackHotPortfolio() {
    return [
        { ticker: 'ACB', recommendDate: '24/07/2024', buyPrice: 20.0, holdingDays: 738, currentPrice: 21.90, profitPercent: 9.50, targetPrice: 23.50, expectedReturn: 8.45, stopLoss: 20.0, priceTarget: 'PT2', status: 'NẮM GIỮ', sector: 'Ngân hàng', dailyChange: 0.46 },
        { ticker: 'ACV', recommendDate: '06/06/2024', buyPrice: 38.0, holdingDays: 786, currentPrice: 39.20, profitPercent: 3.16, targetPrice: 41.00, expectedReturn: 4.59, stopLoss: 36.0, priceTarget: 'PT1', status: 'NẮM GIỮ', sector: 'Vận tải', dailyChange: -0.25 },
        { ticker: 'ANV', recommendDate: '14/04/2026', buyPrice: 16.5, holdingDays: 109, currentPrice: 17.05, profitPercent: 3.33, targetPrice: 18.00, expectedReturn: 5.57, stopLoss: 15.5, priceTarget: 'PT2', status: 'NẮM GIỮ', sector: 'Thực phẩm', dailyChange: 1.12 },
        { ticker: 'BID', recommendDate: '10/01/2026', buyPrice: 37.5, holdingDays: 202, currentPrice: 38.00, profitPercent: 1.33, targetPrice: 38.50, expectedReturn: 1.32, stopLoss: 36.0, priceTarget: 'PT2', status: 'NẮM GIỮ', sector: 'Ngân hàng', dailyChange: -0.52 }
    ];
}

function getFallbackHotAdvisory() {
    return [
        { index: 1, ticker: 'ACB', sector: 'Ngân hàng', recommendation: 'Nắm giữ', trend: 'GIẢM GIÁ', currentPrice: 21.90, sellRange: '20 - 22', targetPrice: 23.50, targetPriceStr: '23.50', expectedReturn: 8.45, expectedReturnStr: '8.45%', analysis: 'ACB có nền tảng quản trị rủi ro hàng đầu...', priceTarget: 'PT2' },
        { index: 2, ticker: 'ACV', sector: 'Vận tải, Kho bãi', recommendation: 'Nắm giữ', trend: 'GIẢM GIÁ', currentPrice: 39.20, sellRange: '36 - 38', targetPrice: 41.00, targetPriceStr: '41.00', expectedReturn: 4.59, expectedReturnStr: '4.59%', analysis: 'ACV hưởng lợi trực tiếp từ thị trường...', priceTarget: 'PT1' },
        { index: 3, ticker: 'ANV', sector: 'Thực phẩm', recommendation: 'Nắm giữ', trend: 'GIẢM GIÁ', currentPrice: 17.05, sellRange: '15 - 16', targetPrice: 18.00, targetPriceStr: '17 - 18', expectedReturn: 5.57, expectedReturnStr: '5.57%', analysis: 'ANV cá tra xuất khẩu tăng trưởng...', priceTarget: 'PT2' },
        { index: 4, ticker: 'BID', sector: 'Ngân hàng', recommendation: 'Nắm giữ', trend: 'GIẢM GIÁ', currentPrice: 38.00, sellRange: '36 - 37', targetPrice: 38.50, targetPriceStr: '38.50', expectedReturn: 1.32, expectedReturnStr: '1.32%', analysis: 'BIDV quy mô ngân hàng lớn nhất hệ thống...', priceTarget: 'PT2' }
    ];
}

function getFallbackWealthPortfolio() {
    return [
        { ticker: 'HPG', recommendDate: '24/07/2024', buyPrice: 20.0, holdingDays: 738, currentPrice: 21.70, profitPercent: 8.50, targetPrice: 31.00, expectedReturn: 55.0, stopLoss: 18.0, priceTarget: 'PT2', status: 'NẮM GIỮ', sector: 'Thép', dailyChange: -0.46 },
        { ticker: 'VCB', recommendDate: '06/06/2024', buyPrice: 58.4, holdingDays: 786, currentPrice: 59.30, profitPercent: 1.63, targetPrice: 72.50, expectedReturn: 24.3, stopLoss: 50.0, priceTarget: 'PT2', status: 'NẮM GIỮ', sector: 'Ngân hàng', dailyChange: 0.76 },
        { ticker: 'BID', recommendDate: '14/04/2026', buyPrice: 40.6, holdingDays: 109, currentPrice: 38.00, profitPercent: -6.29, targetPrice: 55.40, expectedReturn: 36.6, stopLoss: 35.0, priceTarget: 'PT2', status: 'NẮM GIỮ', sector: 'Ngân hàng', dailyChange: -21.12 }
    ];
}

function getFallbackWealthAdvisory() {
    return [
        { index: 1, ticker: 'VIC', sector: 'Bất động sản', recommendation: 'Nắm giữ', trend: 'TĂNG GIÁ', currentPrice: 214.10, sellRange: '205', targetPrice: 230.00, targetPriceStr: '230', expectedReturn: 7.0, expectedReturnStr: '7%', analysis: 'VIC: Chu kỳ bất động sản hồi phục...', priceTarget: 'PT2' },
        { index: 2, ticker: 'VCB', sector: 'Ngân hàng', recommendation: 'MUA', trend: 'TĂNG GIÁ', currentPrice: 59.30, sellRange: '60 - 62', targetPrice: 78.00, targetPriceStr: '78', expectedReturn: 30.0, expectedReturnStr: '30%', analysis: 'VCB: Ngân hàng chất lượng số 1...', priceTarget: 'PT2' },
        { index: 3, ticker: 'BID', sector: 'Ngân hàng', recommendation: 'MUA', trend: 'TĂNG GIÁ', currentPrice: 38.00, sellRange: '40 - 42', targetPrice: 60.00, targetPriceStr: '60', expectedReturn: 46.0, expectedReturnStr: '46%', analysis: 'BID: Nội lực vững vàng...', priceTarget: 'PT2' },
        { index: 4, ticker: 'VPB', sector: 'Ngân hàng', recommendation: 'MUA', trend: 'ĐI NGANG', currentPrice: 24.80, sellRange: '26 - 28', targetPrice: 35.00, targetPriceStr: '35', expectedReturn: 30.0, expectedReturnStr: '30%', analysis: 'VPB: Chu kỳ bán lẻ hồi phục...', priceTarget: 'PT2' },
        { index: 5, ticker: 'MBB', sector: 'Ngân hàng', recommendation: 'MUA', trend: 'TĂNG GIÁ', currentPrice: 22.50, sellRange: '24 - 26', targetPrice: 30.00, targetPriceStr: '30', expectedReturn: 20.0, expectedReturnStr: '20%', analysis: 'MBB: Tăng trưởng tín dụng dẫn đầu...', priceTarget: 'PT2' }
    ];
}

// ===== Initialize =====
async function init() {
    const loadingScreen = document.getElementById('loading-screen');

    // Force hide loading screen after 2.5s to ensure UI is NEVER blocked
    const forceHideTimeout = setTimeout(() => {
        if (loadingScreen && loadingScreen.classList && typeof loadingScreen.classList.contains === 'function' && !loadingScreen.classList.contains('hidden')) {
            console.warn('Safety timeout: Hiding loading screen');
            loadingScreen.classList.add('hidden');
            setTimeout(() => { try { loadingScreen.remove(); } catch(e){} }, 600);
        }
    }, 2500);

    // Fetch HOT STOCK and WEALTH STOCK in parallel with safety catch
    const [hotP, hotA, wealthP, wealthA] = await Promise.all([
        fetchPortfolioGid(HOT_PORTFOLIO_GID).catch(() => ({ list: [], summary: {} })),
        fetchAdvisoryGid(HOT_ADVISORY_GID).catch(() => ({ list: [], date: '' })),
        fetchPortfolioGid(WEALTH_PORTFOLIO_GID).catch(() => ({ list: [], summary: {} })),
        fetchAdvisoryGid(WEALTH_ADVISORY_GID).catch(() => ({ list: [], date: '' }))
    ]);

    hotPortfolioData = (hotP && hotP.list && hotP.list.length > 0) ? hotP.list : getFallbackHotPortfolio();
    hotSummaryData = (hotP && hotP.summary && hotP.summary.avgReturn) ? hotP.summary : { avgReturn: -20.2, vnindexChange: -7.95, vnindexEnd: 1735.78 };
    hotAdvisoryData = (hotA && hotA.list && hotA.list.length > 0) ? hotA.list : getFallbackHotAdvisory();
    hotAdvisoryDate = (hotA && hotA.date) ? hotA.date : '31/07/2026';

    wealthPortfolioData = (wealthP && wealthP.list && wealthP.list.length > 0) ? wealthP.list : getFallbackWealthPortfolio();
    wealthSummaryData = (wealthP && wealthP.summary && wealthP.summary.avgReturn) ? wealthP.summary : { avgReturn: 18.5, vnindexChange: -7.95, vnindexEnd: 1735.78 };
    wealthAdvisoryData = (wealthA && wealthA.list && wealthA.list.length > 0) ? wealthA.list : getFallbackWealthAdvisory();
    wealthAdvisoryDate = (wealthA && wealthA.date) ? wealthA.date : '31/07/2026';

    // Update Category Badges
    const bHot = document.getElementById('cat-badge-hot');
    const bWealth = document.getElementById('cat-badge-wealth');
    if (bHot) bHot.textContent = hotAdvisoryData.length || '--';
    if (bWealth) bWealth.textContent = wealthAdvisoryData.length || '--';

    // Set default category to HOT STOCK
    switchCategory('hot');

    // Setup Category Switcher buttons
    document.querySelectorAll('.cat-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            switchCategory(btn.dataset.cat);
        });
    });

    updateLastUpdate();

    // Clear force timeout and hide loading
    clearTimeout(forceHideTimeout);
    if (loadingScreen) {
        loadingScreen.classList.add('hidden');
        setTimeout(() => { try { loadingScreen.remove(); } catch(e){} }, 600);
    }

    setupSortButtons();
    setupScrollEffect();
    setupTabs();
    setupFilters();
    setupModal();
    setupUX();
    updateWatchlistTab();
    setupAICopilot();
    startAutoRealtimeSync();
}

function startAutoRealtimeSync() {
    setInterval(async () => {
        try {
            const [hotP, hotA, wealthP, wealthA] = await Promise.all([
                fetchPortfolioGid(HOT_PORTFOLIO_GID).catch(() => null),
                fetchAdvisoryGid(HOT_ADVISORY_GID).catch(() => null),
                fetchPortfolioGid(WEALTH_PORTFOLIO_GID).catch(() => null),
                fetchAdvisoryGid(WEALTH_ADVISORY_GID).catch(() => null)
            ]);

            if (hotP && hotP.list && hotP.list.length > 0) {
                hotPortfolioData = hotP.list;
                hotSummaryData = hotP.summary || hotSummaryData;
            }
            if (hotA && hotA.list && hotA.list.length > 0) {
                hotAdvisoryData = hotA.list;
                hotAdvisoryDate = hotA.date || hotAdvisoryDate;
            }
            if (wealthP && wealthP.list && wealthP.list.length > 0) {
                wealthPortfolioData = wealthP.list;
                wealthSummaryData = wealthP.summary || wealthSummaryData;
            }
            if (wealthA && wealthA.list && wealthA.list.length > 0) {
                wealthAdvisoryData = wealthA.list;
                wealthAdvisoryDate = wealthA.date || wealthAdvisoryDate;
            }

            // Re-render current category view
            switchCategory(currentCategory);
        } catch (e) {
            console.warn('Auto sync error:', e.message);
        }
    }, 30000);
}

// ===== Fallback Data =====
function loadFallbackData() {
    portfolioData = [
        { ticker: 'MBB', recommendDate: '03/12/2025', buyPrice: 22.50, holdingDays: 239, currentPrice: 22.15, profitPercent: -1.56, targetPrice: 26.80, expectedReturn: 19.1, stopLoss: 20.00, priceTarget: 'PT1', status: 'Let your PROFIT run', sector: 'Ngân hàng', dailyChange: 0.23 },
        { ticker: 'VPB', recommendDate: '11/05/2026', buyPrice: 27.00, holdingDays: 80, currentPrice: 24.50, profitPercent: -9.26, targetPrice: 33.38, expectedReturn: 23.6, stopLoss: 23.56, priceTarget: 'PT2', status: 'Let your PROFIT run', sector: 'Ngân hàng', dailyChange: 0.62 },
        { ticker: 'MSN', recommendDate: '26/06/2025', buyPrice: 71.00, holdingDays: 399, currentPrice: 66.20, profitPercent: -6.76, targetPrice: 90.00, expectedReturn: 26.8, stopLoss: 65.00, priceTarget: 'PT2', status: 'Let your PROFIT run', sector: 'Thực phẩm', dailyChange: -0.15 },
        { ticker: 'VCI', recommendDate: '12/01/2026', buyPrice: 25.93, holdingDays: 199, currentPrice: 20.80, profitPercent: -19.78, targetPrice: 32.37, expectedReturn: 24.8, stopLoss: 23.17, priceTarget: 'PT2', status: 'STOP LOSS', sector: 'Chứng khoán', dailyChange: 0.00 },
        { ticker: 'SSI', recommendDate: '17/11/2025', buyPrice: 31.88, holdingDays: 255, currentPrice: 23.40, profitPercent: -26.59, targetPrice: 38.43, expectedReturn: 20.6, stopLoss: 26.00, priceTarget: 'PT2', status: 'STOP LOSS', sector: 'Chứng khoán', dailyChange: 0.65 },
        { ticker: 'CEO', recommendDate: '04/05/2026', buyPrice: 17.14, holdingDays: 87, currentPrice: 11.30, profitPercent: -34.07, targetPrice: 20.00, expectedReturn: 16.7, stopLoss: 15.70, priceTarget: 'PT1', status: 'STOP LOSS', sector: 'Bất động sản', dailyChange: 0.89 },
        { ticker: 'HDG', recommendDate: '22/07/2025', buyPrice: 23.64, holdingDays: 373, currentPrice: 16.15, profitPercent: -31.68, targetPrice: 32.50, expectedReturn: 37.5, stopLoss: 22.28, priceTarget: 'PT1', status: 'STOP LOSS', sector: 'Bất động sản', dailyChange: 0.94 },
        { ticker: 'GEX', recommendDate: '01/07/2026', buyPrice: 31.50, holdingDays: 29, currentPrice: 21.45, profitPercent: -31.90, targetPrice: 37.00, expectedReturn: 17.5, stopLoss: 29.00, priceTarget: 'PT2', status: 'STOP LOSS', sector: 'Công nghiệp', dailyChange: 3.62 },
    ];
    summaryData = {
        avgReturn: -20.20,
        vnindexChange: -7.95,
        vnindexStart: 1860.01,
        vnindexEnd: 1712.19,
    };
}

// ===== Start =====

// ===== Fetch real VN-Index from VNDirect DChart API =====
async function fetchRealVNIndex() {
    try {
        const toTs = Math.floor(Date.now() / 1000);
        const fromTs = toTs - 30 * 86400;
        const res = await fetch(`https://dchart-api.vndirect.com.vn/dchart/history?symbol=VNINDEX&resolution=D&from=${fromTs}&to=${toTs}`, { signal: AbortSignal.timeout(6000) });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (data && data.s === 'ok' && data.c && data.c.length > 0) {
            const len = data.c.length;
            const last = data.c[len - 1];
            const prev = len > 1 ? data.c[len - 2] : last;
            return {
                source: 'VNDirect',
                data: {
                    lastPrice: last,
                    referencePrice: prev,
                    totalVolume: data.v ? data.v[len - 1] : 0
                }
            };
        }
    } catch (e) {
        console.warn('VNDirect VN-Index fetch failed:', e.message);
    }
    return null;
}




// ===== Command Center (async - will update when API responds) =====
function updateCommandCenter() {
    // Advisory stats (immediate - from sheet data)
    const total = advisoryData.length;
    const totalEl = document.getElementById('cc-total-val');
    if (totalEl) totalEl.textContent = total || '--';

    const buyCount = advisoryData.filter(s => classifyRec(s.recommendation) === 'buy').length;
    const sellCount = advisoryData.filter(s => classifyRec(s.recommendation) === 'sell').length;
    const buyPct = total ? Math.round(buyCount / total * 100) : 0;
    const sellPct = total ? Math.round(sellCount / total * 100) : 0;

    const buyEl = document.getElementById('cc-buy-val');
    const buyPctEl = document.getElementById('cc-buy-pct');
    const sellEl = document.getElementById('cc-sell-val');
    const sellPctEl = document.getElementById('cc-sell-pct');
    if (buyEl) buyEl.textContent = total ? buyCount : '--';
    if (buyPctEl) buyPctEl.textContent = total ? `${buyPct}% danh mục` : '--';
    if (sellEl) sellEl.textContent = total ? sellCount : '--';
    if (sellPctEl) sellPctEl.textContent = total ? `${sellPct}% danh mục` : '--';

    // Top 3 by expected return
    const top3El = document.getElementById('cc-top3-list');
    if (top3El && advisoryData.length > 0) {
        const top3 = [...advisoryData]
            .filter(s => s.expectedReturn !== null)
            .sort((a, b) => b.expectedReturn - a.expectedReturn)
            .slice(0, 3);
        top3El.innerHTML = top3.map(s =>
            `<span class="cc-ticker-chip cc-chip-link" onclick="openModalByTicker('${s.ticker}')" title="Xem nhanh ${s.ticker}">${s.ticker} <span style="opacity:0.8">${s.expectedReturn > 0 ? '+' : ''}${s.expectedReturn.toFixed(1)}%</span></span>`
        ).join('');
    }

    // Watchlist count
    const ccWL = document.getElementById('cc-watchlist-val');
    if (ccWL) ccWL.textContent = window.watchlistManager?.count(currentCategory) || 0;

    // VN-Index: Try TCBS API first, fallback to sheet data
    const vnEl = document.getElementById('cc-vnindex-val');
    const vnChgEl = document.getElementById('cc-vnindex-chg');
    if (vnEl) vnEl.textContent = '...';

    fetchRealVNIndex().then(result => {
        const data = result ? result.data : null;
        if (data && (data.lastPrice || data.matchPrice || data.referencePrice)) {
            const price = data.lastPrice || data.matchPrice || data.referencePrice;
            const ref = data.referencePrice;
            const chg = ref ? price - ref : 0;
            const chgPct = ref ? (chg / ref * 100) : 0;
            const isUp = chg >= 0;

            if (vnEl) vnEl.textContent = Number(price).toLocaleString('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
            if (vnChgEl) {
                vnChgEl.textContent = `${isUp ? '+' : ''}${chgPct.toFixed(2)}% (${isUp ? '+' : ''}${chg.toFixed(2)})`;
                vnChgEl.style.color = isUp ? '#10b981' : '#ef4444';
            }
        } else {
            // Fallback to sheet data
            const vnStart = summaryData.vnindexStart || 0;
            const vnEnd = summaryData.vnindexEnd || 0;
            if (vnEnd && vnEl) {
                vnEl.textContent = Number(vnEnd).toLocaleString('vi-VN', { minimumFractionDigits: 2 });
                const chg = vnStart ? ((vnEnd - vnStart) / vnStart * 100) : (summaryData.vnindexChange || 0);
                const isUp = chg >= 0;
                if (vnChgEl) {
                    vnChgEl.textContent = `${isUp ? '+' : ''}${chg.toFixed(2)}%`;
                    vnChgEl.style.color = isUp ? '#10b981' : '#ef4444';
                }
            } else if (vnEl) {
                vnEl.textContent = '--';
                if (vnChgEl) vnChgEl.textContent = 'Không lấy được dữ liệu';
            }
        }
    }).catch(() => {
        if (vnEl) vnEl.textContent = '--';
    });
}


// ===== VN-Index Comparison Chart =====
// Shows portfolio performance vs VNIndex using sheet data.
// Since we don't have monthly historical OHLCV for both, we display
// a clear bar comparison using the final total returns.
async function renderVNIndexComparison() {
    const ctx = document.getElementById('chart-vnindex-compare');
    if (!ctx) return;
    if (charts['vnindexCompare']) { charts['vnindexCompare'].destroy(); }

    const isDark = document.body.classList.contains('dark-theme');
    const textColor = isDark ? '#94a3b8' : '#64748b';
    const gridColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';

    // Use real data from summaryData (from Google Sheets)
    const avgReturn = summaryData.avgReturn;
    const vnChg = summaryData.vnindexChange;

    // If no real data available, hide chart and show message
    if (avgReturn === undefined || avgReturn === null || vnChg === undefined || vnChg === null) {
        const card = document.getElementById('card-vnindex-compare');
        if (card) {
            card.querySelector('.chart-body').innerHTML = `
                <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;height:200px;color:var(--text-muted);gap:8px;">
                    <span style="font-size:36px;">📊</span>
                    <p style="font-size:13px;font-weight:600;text-align:center;padding:0 20px;">Kh\u00f4ng c\u00f3 d\u1eef li\u1ec7u hi\u1ec7u su\u1ea5t t\u1ed5ng h\u1ee3p t\u1eeb Google Sheets.<br>M\u1ee5c n\u00e0y s\u1ebd c\u00f3 d\u1eef li\u1ec7u khi Google Sheets \u0111\u01b0\u1ee3c b\u1ed5 sung.</p>
                </div>`;
        }
        return;
    }

    // Bar chart comparing real total returns
    charts['vnindexCompare'] = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: ['Danh m\u1ee5c Hot Stock', 'VN-Index (c\u00f9ng k\u1ef3)'],
            datasets: [{
                label: 'Hi\u1ec7u su\u1ea5t th\u1ef1c t\u1ebf (%)',
                data: [avgReturn, vnChg],
                backgroundColor: [
                    avgReturn >= 0 ? 'rgba(79,70,229,0.85)' : 'rgba(239,68,68,0.7)',
                    vnChg >= 0 ? 'rgba(245,158,11,0.85)' : 'rgba(239,68,68,0.5)'
                ],
                borderRadius: 10,
                borderSkipped: false,
            }]
        },
        options: {
            responsive: true, maintainAspectRatio: false, indexAxis: 'y',
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: ctx => ` ${ctx.raw >= 0 ? '+' : ''}${ctx.raw.toFixed(2)}%`
                    }
                },
                datalabels: {
                    anchor: 'end', align: 'end',
                    formatter: v => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`,
                    color: textColor, font: { weight: '700', size: 13 }
                }
            },
            scales: {
                x: {
                    ticks: { color: textColor, callback: v => `${v >= 0 ? '+' : ''}${v}%` },
                    grid: { color: gridColor }
                },
                y: { ticks: { color: textColor, font: { weight: '700' } }, grid: { display: false } }
            }
        }
    });
}



// ===== Risk Allocation Chart (Portfolio Tab) =====
function renderRiskAllocationPortfolio() {
    const ctx = document.getElementById('chart-risk-alloc');
    if (!ctx || !portfolioData.length) return;
    if (charts['riskAlloc']) { charts['riskAlloc'].destroy(); }

    const safe = portfolioData.filter(s => Math.abs(s.profitPercent || 0) < 15).length;
    const medium = portfolioData.filter(s => { const p = Math.abs(s.profitPercent || 0); return p >= 15 && p < 30; }).length;
    const high = portfolioData.filter(s => Math.abs(s.profitPercent || 0) >= 30).length;
    const isDark = document.body.classList.contains('dark-theme');
    const textColor = isDark ? '#94a3b8' : '#64748b';

    charts['riskAlloc'] = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: ['An toàn (<15%)', 'Trung bình (15-30%)', 'Cao (>30%)'],
            datasets: [{ data: [safe, medium, high], backgroundColor: ['rgba(16,185,129,0.85)', 'rgba(245,158,11,0.85)', 'rgba(239,68,68,0.85)'], borderWidth: 0, hoverOffset: 8 }]
        },
        options: {
            responsive: true, maintainAspectRatio: true, cutout: '65%',
            plugins: {
                legend: { position: 'bottom', labels: { color: textColor, font: { family: 'Inter', size: 11, weight: '600' }, padding: 14 } },
                tooltip: { callbacks: { label: ctx => ` ${ctx.label}: ${ctx.raw} mã` } }
            }
        }
    });
}

// ===== Risk Allocation Chart (Advisory Tab) =====
function renderRiskAllocationAdvisory() {
    const ctx = document.getElementById('chart-risk-alloc-advisory');
    if (!ctx || !advisoryData.length) return;
    if (charts['riskAllocAdv']) { charts['riskAllocAdv'].destroy(); }

    // Classify by expected return
    const safe = advisoryData.filter(s => s.expectedReturn !== null && s.expectedReturn < 15).length;
    const medium = advisoryData.filter(s => s.expectedReturn !== null && s.expectedReturn >= 15 && s.expectedReturn < 30).length;
    const high = advisoryData.filter(s => s.expectedReturn !== null && s.expectedReturn >= 30).length;
    const unclassified = advisoryData.filter(s => s.expectedReturn === null).length;
    const total = advisoryData.length;
    const isDark = document.body.classList.contains('dark-theme');
    const textColor = isDark ? '#94a3b8' : '#64748b';

    charts['riskAllocAdv'] = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: ['An toàn (LN<15%)', 'Trung bình (15-30%)', 'Tích cực (>30%)', 'Chưa xác định'],
            datasets: [{ data: [safe, medium, high, unclassified], backgroundColor: ['rgba(16,185,129,0.85)', 'rgba(245,158,11,0.85)', 'rgba(239,68,68,0.85)', 'rgba(148,163,184,0.5)'], borderWidth: 0, hoverOffset: 8 }]
        },
        options: {
            responsive: true, maintainAspectRatio: true, cutout: '60%',
            plugins: {
                legend: { display: false },
                tooltip: { callbacks: { label: ctx => ` ${ctx.label}: ${ctx.raw} mã (${total ? Math.round(ctx.raw/total*100) : 0}%)` } }
            }
        }
    });

    // Legend
    const legend = document.getElementById('risk-alloc-legend');
    if (legend) {
        const groups = [
            { color: '#10b981', label: 'An toàn', sub: 'Lợi nhuận kỳ vọng < 15%', count: safe },
            { color: '#f59e0b', label: 'Trung bình', sub: 'Lợi nhuận kỳ vọng 15–30%', count: medium },
            { color: '#ef4444', label: 'Tích cực / Cao', sub: 'Lợi nhuận kỳ vọng > 30%', count: high },
            { color: '#94a3b8', label: 'Chưa phân loại', sub: 'Không có dữ liệu LN kỳ vọng', count: unclassified },
        ];
        legend.innerHTML = `<div class="risk-legend">${groups.map(g => `
            <div class="risk-legend-item">
                <div class="risk-legend-dot" style="background:${g.color};"></div>
                <div class="risk-legend-info">
                    <div class="risk-legend-label">${g.label}</div>
                    <div class="risk-legend-sub">${g.sub}</div>
                </div>
                <div class="risk-legend-count">${g.count}</div>
            </div>`).join('')}
        </div>`;
    }
}

// ===== Advisory Matrix Chart (All Advisory Stocks) =====
let currentAdvisoryQuadrantFilter = 'all';

function showMatrixAdvisoryStockPopover(s, x, y) {
    const popover = document.getElementById('matrix-advisory-popover');
    if (!popover) return;

    document.getElementById('pop-adv-ticker').textContent = s.ticker;
    document.getElementById('pop-adv-sector').textContent = s.sector || 'N/A';
    document.getElementById('pop-adv-price').textContent = s.currentPrice ? formatPrice(s.currentPrice) : '--';
    document.getElementById('pop-adv-target').textContent = s.targetPrice ? formatPrice(s.targetPrice) : (s.sellRange || '--');
    document.getElementById('pop-adv-return').textContent = s.expectedReturn !== null ? formatPercent(s.expectedReturn) : '--';
    document.getElementById('pop-adv-stoploss').textContent = s.stopLoss ? formatPrice(s.stopLoss) : '--';

    const isDiamond = (s.expectedReturn || 0) >= 15 && classifyRec(s.recommendation) === 'buy';
    const tagEl = document.getElementById('pop-adv-quadrant-tag');
    if (tagEl) {
        if (isDiamond) { tagEl.textContent = '💎 Kim Cương'; tagEl.style.background = 'rgba(16,185,129,0.2)'; tagEl.style.color = '#10b981'; }
        else if ((s.expectedReturn || 0) >= 15) { tagEl.textContent = '🚀 Tăng Trưởng'; tagEl.style.background = 'rgba(59,130,246,0.2)'; tagEl.style.color = '#3b82f6'; }
        else if (classifyRec(s.recommendation) === 'buy') { tagEl.textContent = '🛡️ Phòng Thủ'; tagEl.style.background = 'rgba(139,92,246,0.2)'; tagEl.style.color = '#8b5cf6'; }
        else { tagEl.textContent = '⚠️ Cảnh Báo'; tagEl.style.background = 'rgba(239,68,68,0.2)'; tagEl.style.color = '#ef4444'; }
    }

    const detailBtn = document.getElementById('pop-adv-detail-btn');
    if (detailBtn) detailBtn.href = `stock-detail.html?ticker=${s.ticker}`;

    const container = popover.offsetParent || document.getElementById('card-matrix-advisory');
    const cWidth = container ? container.clientWidth : 300;
    const cHeight = container ? container.clientHeight : 400;

    let popX = x + 15;
    let popY = y - 40;
    if (popX + 250 > cWidth) popX = Math.max(10, x - 250);
    if (popY + 220 > cHeight) popY = Math.max(10, cHeight - 230);
    if (popY < 10) popY = 10;

    popover.style.left = `${popX}px`;
    popover.style.top = `${popY}px`;

    popover.classList.remove('hidden');
}

function hideMatrixAdvisoryStockPopover() {
    const popover = document.getElementById('matrix-advisory-popover');
    if (popover) popover.classList.add('hidden');
}

document.addEventListener('DOMContentLoaded', () => {
    const closeAdvBtn = document.getElementById('popover-adv-close-btn');
    if (closeAdvBtn) closeAdvBtn.addEventListener('click', hideMatrixAdvisoryStockPopover);

    document.querySelectorAll('#quadrant-badges-advisory .q-badge').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('#quadrant-badges-advisory .q-badge').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            currentAdvisoryQuadrantFilter = btn.dataset.quad;
            renderMatrixAdvisoryChart();
        });
    });

    document.querySelectorAll('#quadrant-badges-fs .q-badge').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('#quadrant-badges-fs .q-badge').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            currentFSFilter = btn.dataset.quad;
            renderFullscreenMatrixChart(currentFSDatasource || advisoryData);
        });
    });
});

let currentFSFilter = 'all';
let currentFSDatasource = null;

function showMatrixFullscreenStockPopover(s, x, y) {
    const popover = document.getElementById('matrix-fs-popover');
    if (!popover) return;

    document.getElementById('pop-fs-ticker').textContent = s.ticker;
    document.getElementById('pop-fs-sector').textContent = s.sector || 'N/A';
    document.getElementById('pop-fs-price').textContent = s.currentPrice ? formatPrice(s.currentPrice) : '--';
    document.getElementById('pop-fs-target').textContent = s.targetPrice ? formatPrice(s.targetPrice) : (s.sellRange || '--');
    document.getElementById('pop-fs-return').textContent = s.expectedReturn !== null && s.expectedReturn !== undefined ? formatPercent(s.expectedReturn) : '--';
    document.getElementById('pop-fs-stoploss').textContent = s.stopLoss ? formatPrice(s.stopLoss) : '--';

    const isBuy = isFsStockBuy(s);
    const isDiamond = (s.expectedReturn || 0) >= 15 && isBuy;
    const tagEl = document.getElementById('pop-fs-quadrant-tag');
    if (tagEl) {
        if (isDiamond) { tagEl.textContent = '💎 Kim Cương'; tagEl.style.background = 'rgba(16,185,129,0.2)'; tagEl.style.color = '#10b981'; }
        else if ((s.expectedReturn || 0) >= 15) { tagEl.textContent = '🚀 Tăng Trưởng'; tagEl.style.background = 'rgba(59,130,246,0.2)'; tagEl.style.color = '#3b82f6'; }
        else if (isBuy) { tagEl.textContent = '🛡️ Phòng Thủ'; tagEl.style.background = 'rgba(139,92,246,0.2)'; tagEl.style.color = '#8b5cf6'; }
        else { tagEl.textContent = '⚠️ Cảnh Báo'; tagEl.style.background = 'rgba(239,68,68,0.2)'; tagEl.style.color = '#ef4444'; }
    }

    const detailBtn = document.getElementById('pop-fs-detail-btn');
    if (detailBtn) detailBtn.href = `stock-detail.html?ticker=${s.ticker}`;

    const container = popover.offsetParent || document.querySelector('.matrix-fs-body');
    const cWidth = container ? container.clientWidth : 300;
    const cHeight = container ? container.clientHeight : 400;

    let popX = x + 15;
    let popY = y - 40;
    if (popX + 250 > cWidth) popX = Math.max(10, x - 250);
    if (popY + 220 > cHeight) popY = Math.max(10, cHeight - 230);
    if (popY < 10) popY = 10;

    popover.style.left = `${popX}px`;
    popover.style.top = `${popY}px`;

    popover.classList.remove('hidden');
}

function hideMatrixFullscreenStockPopover() {
    const popover = document.getElementById('matrix-fs-popover');
    if (popover) popover.classList.add('hidden');
}

document.addEventListener('DOMContentLoaded', () => {
    const closeFsBtn = document.getElementById('popover-fs-close-btn');
    if (closeFsBtn) closeFsBtn.addEventListener('click', hideMatrixFullscreenStockPopover);
});

function toggleMatrixFullscreen(cardId) {
    const overlay = document.getElementById('matrix-fs-overlay');
    if (!overlay) return;
    overlay.classList.remove('hidden');
    currentFSDatasource = (cardId === 'card-matrix-advisory' ? advisoryData : portfolioData);
    renderFullscreenMatrixChart(currentFSDatasource);
}

function closeMatrixFullscreen() {
    const overlay = document.getElementById('matrix-fs-overlay');
    if (overlay) overlay.classList.add('hidden');
    hideMatrixFullscreenStockPopover();
}

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMatrixFullscreen();
});

// portfolioData items have no .recommendation (only .profitPercent); advisoryData
// items have .recommendation but often no .profitPercent. Classify using whichever
// field is actually present so the fullscreen matrix works for both data sources.
function isFsStockBuy(s) {
    return s.recommendation !== undefined ? classifyRec(s.recommendation) === 'buy' : (s.profitPercent || 0) >= 0;
}
function isFsStockSell(s) {
    return s.recommendation !== undefined ? classifyRec(s.recommendation) === 'sell' : (s.profitPercent || 0) < 0;
}

function renderFullscreenMatrixChart(dataSource) {
    const ctx = document.getElementById('chart-matrix-fullscreen');
    if (!ctx) return;
    if (charts.matrixFS) charts.matrixFS.destroy();

    const dataList = dataSource || advisoryData;
    let filtered = dataList;
    if (currentFSFilter === 'diamond') {
        filtered = dataList.filter(s => (s.expectedReturn || 0) >= 15 && isFsStockBuy(s));
    } else if (currentFSFilter === 'rocket') {
        filtered = dataList.filter(s => (s.expectedReturn || 0) >= 15 && !isFsStockBuy(s));
    } else if (currentFSFilter === 'shield') {
        filtered = dataList.filter(s => (s.expectedReturn || 0) < 15 && isFsStockBuy(s));
    } else if (currentFSFilter === 'warning') {
        filtered = dataList.filter(s => (s.expectedReturn || 0) < 15 && isFsStockSell(s));
    }

    const bubbleData = filtered.map((s, idx) => {
        let px = s.currentPrice || (10 + (idx % 20) * 5);
        let py = s.expectedReturn !== null && s.expectedReturn !== undefined ? s.expectedReturn : (s.profitPercent || 0);
        return {
            x: px,
            y: py,
            r: 12,
            stock: s
        };
    });

    charts.matrixFS = new Chart(ctx, {
        type: 'bubble',
        data: {
            datasets: [{
                label: 'Cổ phiếu Fullscreen',
                data: bubbleData,
                backgroundColor: bubbleData.map((d) => {
                    const ret = d.y;
                    const isBuy = isFsStockBuy(d.stock);
                    if (ret >= 15 && isBuy) return 'rgba(16, 185, 129, 0.85)';
                    if (ret >= 15) return 'rgba(59, 130, 246, 0.85)';
                    if (isBuy) return 'rgba(139, 92, 246, 0.85)';
                    return 'rgba(239, 68, 68, 0.85)';
                }),
                borderColor: bubbleData.map((d) => {
                    const ret = d.y;
                    const isBuy = isFsStockBuy(d.stock);
                    if (ret >= 15 && isBuy) return '#10b981';
                    if (ret >= 15) return '#3b82f6';
                    if (isBuy) return '#8b5cf6';
                    return '#ef4444';
                }),
                borderWidth: 2,
                hoverBorderWidth: 4,
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            onClick: (e, elements) => {
                if (elements.length > 0) {
                    const index = elements[0].index;
                    const item = bubbleData[index];
                    if (item && item.stock) {
                        const clickX = elements[0].element.x;
                        const clickY = elements[0].element.y;
                        showMatrixFullscreenStockPopover(item.stock, clickX, clickY);
                    }
                } else {
                    hideMatrixFullscreenStockPopover();
                }
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: 'rgba(15, 23, 42, 0.95)',
                    titleFont: { family: 'Inter', size: 14, weight: '800' },
                    bodyFont: { family: 'JetBrains Mono', size: 13 },
                    padding: 14,
                    cornerRadius: 12,
                    callbacks: {
                        title: (items) => bubbleData[items[0].dataIndex].stock.ticker,
                        label: (ctx) => {
                            const d = ctx.raw;
                            return [
                                `Ngành: ${d.stock.sector || 'Khác'}`,
                                `Giá HT: ${formatPrice(d.x)}`,
                                `LN Kỳ vọng: ${d.y.toFixed(1)}%`,
                                `Khuyến nghị: ${d.stock.recommendation || 'Theo dõi'}`,
                                `👉 Click để xem Popover`
                            ];
                        }
                    }
                },
                datalabels: {
                    formatter: (val, ctx) => bubbleData[ctx.dataIndex].stock.ticker,
                    font: { family: 'JetBrains Mono', size: 10, weight: '800' },
                    color: '#ffffff',
                    anchor: 'center',
                    align: 'center',
                }
            },
            scales: {
                x: {
                    grid: { color: 'rgba(226, 232, 240, 0.15)', drawBorder: false },
                    ticks: { font: { family: 'Inter', size: 12 }, color: '#94a3b8' },
                    title: { display: true, text: 'Giá hiện tại (Nghìn VNĐ)', font: { family: 'Inter', size: 13, weight: '700' }, color: '#94a3b8' }
                },
                y: {
                    grid: { color: 'rgba(226, 232, 240, 0.15)', drawBorder: false },
                    ticks: { font: { family: 'Inter', size: 12 }, color: '#94a3b8', callback: (v) => v + '%' },
                    title: { display: true, text: 'Lợi nhuận kỳ vọng (%)', font: { family: 'Inter', size: 13, weight: '700' }, color: '#94a3b8' }
                }
            },
            animation: { duration: 800, easing: 'easeOutQuart' }
        },
        plugins: [ChartDataLabels]
    });
}

// NOTE: toggleAICopilot full implementation is defined below at line ~3034

function renderMatrixAdvisoryChart() {
    const ctx = document.getElementById('chart-matrix-advisory');
    if (!ctx || !advisoryData.length) return;
    if (charts.matrixAdvisory) charts.matrixAdvisory.destroy();

    let filtered = advisoryData;
    if (currentAdvisoryQuadrantFilter === 'diamond') {
        filtered = advisoryData.filter(s => (s.expectedReturn || 0) >= 15 && classifyRec(s.recommendation) === 'buy');
    } else if (currentAdvisoryQuadrantFilter === 'rocket') {
        filtered = advisoryData.filter(s => (s.expectedReturn || 0) >= 15 && classifyRec(s.recommendation) !== 'buy');
    } else if (currentAdvisoryQuadrantFilter === 'shield') {
        filtered = advisoryData.filter(s => (s.expectedReturn || 0) < 15 && classifyRec(s.recommendation) === 'buy');
    } else if (currentAdvisoryQuadrantFilter === 'warning') {
        filtered = advisoryData.filter(s => (s.expectedReturn || 0) < 15 && classifyRec(s.recommendation) === 'sell');
    }

    const bubbleData = filtered.map((s, idx) => {
        let px = s.currentPrice || (10 + (idx % 20) * 5);
        let py = s.expectedReturn !== null && s.expectedReturn !== undefined ? s.expectedReturn : 0;
        return {
            x: px,
            y: py,
            r: 9,
            stock: s
        };
    });

    charts.matrixAdvisory = new Chart(ctx, {
        type: 'bubble',
        data: {
            datasets: [{
                label: 'Cổ phiếu Tư vấn',
                data: bubbleData,
                backgroundColor: bubbleData.map((d) => {
                    const ret = d.y;
                    const isBuy = isFsStockBuy(d.stock);
                    if (ret >= 15 && isBuy) return 'rgba(16, 185, 129, 0.85)';
                    if (ret >= 15) return 'rgba(59, 130, 246, 0.85)';
                    if (isBuy) return 'rgba(139, 92, 246, 0.85)';
                    return 'rgba(239, 68, 68, 0.85)';
                }),
                borderColor: bubbleData.map((d) => {
                    const ret = d.y;
                    const isBuy = isFsStockBuy(d.stock);
                    if (ret >= 15 && isBuy) return '#10b981';
                    if (ret >= 15) return '#3b82f6';
                    if (isBuy) return '#8b5cf6';
                    return '#ef4444';
                }),
                borderWidth: 2,
                hoverBorderWidth: 4,
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            onClick: (e, elements) => {
                if (elements.length > 0) {
                    const index = elements[0].index;
                    const item = bubbleData[index];
                    if (item && item.stock) {
                        const clickX = elements[0].element.x;
                        const clickY = elements[0].element.y;
                        showMatrixAdvisoryStockPopover(item.stock, clickX, clickY);
                    }
                } else {
                    hideMatrixAdvisoryStockPopover();
                }
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: 'rgba(15, 23, 42, 0.92)',
                    titleFont: { family: 'Inter', size: 13, weight: '800' },
                    bodyFont: { family: 'JetBrains Mono', size: 12 },
                    padding: 12,
                    cornerRadius: 10,
                    callbacks: {
                        title: (items) => bubbleData[items[0].dataIndex].stock.ticker,
                        label: (ctx) => {
                            const d = ctx.raw;
                            return [
                                `Giá Hiện Tại: ${formatPrice(d.x)}`,
                                `LN Kỳ vọng: ${d.y.toFixed(1)}%`,
                                `👉 Click để xem Popover`
                            ];
                        }
                    }
                },
                datalabels: {
                    formatter: (val, ctx) => bubbleData[ctx.dataIndex].stock.ticker,
                    font: { family: 'JetBrains Mono', size: 9, weight: '800' },
                    color: '#ffffff',
                    anchor: 'center',
                    align: 'center',
                }
            },
            scales: {
                x: {
                    grid: { color: 'rgba(226, 232, 240, 0.15)', drawBorder: false },
                    ticks: { font: { family: 'Inter', size: 11 }, color: '#94a3b8' },
                    title: { display: true, text: 'Giá hiện tại (Nghìn VNĐ)', font: { family: 'Inter', size: 11, weight: '700' }, color: '#94a3b8' }
                },
                y: {
                    grid: { color: 'rgba(226, 232, 240, 0.15)', drawBorder: false },
                    ticks: { font: { family: 'Inter', size: 11 }, color: '#94a3b8', callback: (v) => v + '%' },
                    title: { display: true, text: 'Lợi nhuận kỳ vọng (%)', font: { family: 'Inter', size: 11, weight: '700' }, color: '#94a3b8' }
                }
            },
            animation: { duration: 800, easing: 'easeOutQuart' }
        },
        plugins: [ChartDataLabels]
    });
}


// ===== Single Auto-start =====
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}

// ==========================================================================
// AI COPILOT ASSISTANT IMPLEMENTATION
// ==========================================================================
let isSpeechEnabled = false;

function switchGeminiView(viewName) {
    const hero = document.getElementById('gemini-view-hero');
    const allSug = document.getElementById('gemini-view-all');
    const chatView = document.getElementById('gemini-view-chat');
    const navBtn = document.getElementById('gemini-nav-btn');
    const headerText = document.getElementById('gemini-header-text');

    if (viewName === 'hero') {
        if (hero) { hero.classList.remove('hidden'); hero.style.display = 'block'; }
        if (allSug) { allSug.classList.add('hidden'); allSug.style.display = 'none'; }
        if (chatView) { chatView.classList.add('hidden'); chatView.style.display = 'none'; }

        if (navBtn) navBtn.textContent = '☰';
        if (headerText) headerText.textContent = 'Gemini';
    } 
    else if (viewName === 'all') {
        if (hero) { hero.classList.add('hidden'); hero.style.display = 'none'; }
        if (allSug) { allSug.classList.remove('hidden'); allSug.style.display = 'flex'; }
        if (chatView) { chatView.classList.add('hidden'); chatView.style.display = 'none'; }

        if (navBtn) navBtn.textContent = '‹';
        if (headerText) headerText.textContent = 'Đề xuất khác';
    } 
    else if (viewName === 'chat') {
        if (hero) { hero.classList.add('hidden'); hero.style.display = 'none'; }
        if (allSug) { allSug.classList.add('hidden'); allSug.style.display = 'none'; }
        if (chatView) { 
            chatView.classList.remove('hidden'); 
            chatView.style.display = 'flex'; 
        }

        if (navBtn) navBtn.textContent = '☰';
        if (headerText) headerText.textContent = 'Gemini';
    }
}

function handleGeminiNavClick() {
    const allSug = document.getElementById('gemini-view-all');
    if (allSug && allSug.style.display !== 'none' && !allSug.classList.contains('hidden')) {
        const chatWin = document.getElementById('copilot-chat-window');
        if (chatWin && chatWin.children.length > 0) {
            switchGeminiView('chat');
        } else {
            switchGeminiView('hero');
        }
    }
}

function openAllSuggestionsView() {
    switchGeminiView('all');
}

function handlePromptClick(promptKey, promptText) {
    switchGeminiView('chat');
    appendChatMessage('user', promptText);
    processAIQuery(promptKey);
}

function filterSuggestionsCat(cat, btnEl) {
    document.querySelectorAll('.gemini-chip').forEach(c => c.classList.remove('active'));
    if (btnEl) btnEl.classList.add('active');
    document.querySelectorAll('.gemini-cat-section').forEach(sec => {
        if (cat === 'all' || sec.dataset.section === cat) {
            sec.style.display = 'flex';
        } else {
            sec.style.display = 'none';
        }
    });
}

function toggleAICopilot(open) {
    const drawer = document.getElementById('ai-copilot-drawer');
    if (!drawer) return;

    const isCurrentlyHidden = drawer.classList.contains('hidden') || !drawer.classList.contains('active');
    const shouldOpen = open !== undefined ? open : isCurrentlyHidden;

    if (shouldOpen) {
        drawer.classList.remove('hidden');
        drawer.classList.add('active');
        const chatWin = document.getElementById('copilot-chat-window');
        if (chatWin && chatWin.children.length > 0) {
            switchGeminiView('chat');
        } else {
            switchGeminiView('hero');
        }
    } else {
        drawer.classList.add('hidden');
        drawer.classList.remove('active');
        if (window.speechSynthesis) window.speechSynthesis.cancel();
    }
}

function appendChatMessage(sender, htmlContent) {
    const chatWin = document.getElementById('copilot-chat-window');
    if (!chatWin) return;

    switchGeminiView('chat');

    const msgDiv = document.createElement('div');
    msgDiv.className = `chat-msg ${sender === 'user' ? 'user-msg' : 'ai-msg'}`;
    const avatar = sender === 'user' ? '👤' : '✨';

    msgDiv.innerHTML = `
        <div class="msg-avatar">${avatar}</div>
        <div class="msg-bubble">${htmlContent}</div>
    `;

    chatWin.appendChild(msgDiv);
    chatWin.scrollTop = chatWin.scrollHeight;

    if (sender === 'ai') {
        speakText(htmlContent);
    }
}

function speakText(text) {
    if (!isSpeechEnabled || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const cleanText = text.replace(/<[^>]*>/g, '').replace(/[\*\_]/g, '');
    const utterance = new SpeechSynthesisUtterance(cleanText);
    utterance.lang = 'vi-VN';
    utterance.rate = 1.0;
    window.speechSynthesis.speak(utterance);
}

async function processAIQuery(query) {
    const q = (query || '').toLowerCase().trim();
    let response = '';

    // Auto-switch to Chat Window view
    switchGeminiView('chat');

    const allAdvisory = [...(hotAdvisoryData || []), ...(wealthAdvisoryData || [])];
    const allPortfolio = [...(hotPortfolioData || []), ...(wealthPortfolioData || [])];

    // Check if user specified a stock ticker
    let matchedTicker = null;
    const allTickers = new Set([...allAdvisory.map(s => s.ticker), ...allPortfolio.map(s => s.ticker)]);
    for (const t of allTickers) {
        if (t && q.includes(t.toLowerCase())) {
            matchedTicker = t;
            break;
        }
    }

    if (matchedTicker) {
        const s = allAdvisory.find(x => x.ticker === matchedTicker) || allPortfolio.find(x => x.ticker === matchedTicker);
        const recCls = classifyRec(s.recommendation);
        const recText = s.recommendation || (recCls === 'buy' ? 'Nắm giữ / Mua' : recCls === 'sell' ? 'Cân nhắc bán' : 'Theo dõi');
        const returnText = s.expectedReturn !== null && s.expectedReturn !== undefined ? formatPercent(s.expectedReturn) : (s.profitPercent !== null ? formatPercent(s.profitPercent) : '--');

        response = `🔍 <strong>Phân tích Chuyên sâu Gemini AI cho mã ${s.ticker}</strong>:<br>` +
            `• <strong>Ngành hàng:</strong> ${s.sector || 'Tài chính / Sản xuất'}<br>` +
            `• <strong>Giá Hiện Tại:</strong> <strong style="color:var(--accent-primary);font-family:var(--font-mono);">${s.currentPrice ? formatPrice(s.currentPrice) : '--'} nghìn VNĐ</strong><br>` +
            `• <strong>Vùng Mục tiêu:</strong> ${s.targetPrice ? formatPrice(s.targetPrice) : (s.sellRange || '--')} nghìn VNĐ<br>` +
            `• <strong>Vùng Cắt lỗ (Stoploss):</strong> ${s.stopLoss ? formatPrice(s.stopLoss) : '--'} nghìn VNĐ<br>` +
            `• <strong>Khuyến nghị phân tích:</strong> <span class="stock-rec-badge ${recCls === 'buy' ? 'rec-buy' : recCls === 'sell' ? 'rec-sell' : 'rec-hold'}">${recText}</span><br>` +
            `• <strong>Lợi nhuận Kỳ vọng / Biến động:</strong> <strong>${returnText}</strong><br>` +
            `💡 <em>Đánh giá từ Gemini AI: ${recCls === 'sell' ? 'Cổ phiếu đang chịu áp lực điều chỉnh hoặc vi phạm vùng rủi ro, nên ưu tiên hạ tỷ trọng kỷ luật.' : recCls === 'buy' ? 'Cổ phiếu duy trì đà tăng trưởng tích cực, có thể canh tích lũy tại các vùng hỗ trợ.' : 'Cổ phiếu đang tích lũy đi ngang, khuyến nghị kiên nhẫn quan sát tín hiệu thanh khoản.'}</em>` +
            `<br><a href="stock-detail.html?ticker=${s.ticker}" class="msg-action-btn">Xem trang luận điểm đầy đủ ${s.ticker} ➔</a>`;

        // Also surface any recent SPOTLIGHT mentions of this same ticker —
        // lazy-loads spotlightData the same way the Spotlight page itself
        // does (fetchSpotlightList, from spotlight.js) if the user hasn't
        // opened that tab yet this session, so the chat can answer this
        // even cold.
        try {
            if (!spotlightLoaded) {
                const list = await fetchSpotlightList();
                spotlightData = list.slice().sort((a, b) => parseDateVN(b.date) - parseDateVN(a.date));
                spotlightLoaded = true;
            }
            const mentions = [];
            (spotlightData || []).forEach(day => {
                [...day.doanhnghiep.tichcuc, ...day.doanhnghiep.tieucuc, ...day.muaban].forEach(it => {
                    if (it.ticker === matchedTicker) mentions.push({ date: day.date, content: it.content });
                });
            });
            if (mentions.length > 0) {
                response += `<br><br>🔦 <strong>Từ Spotlight gần đây:</strong><br>` +
                    mentions.slice(0, 3).map(m => `• <strong>${m.date}</strong>: ${m.content}`).join('<br>');
            }
        } catch (e) {
            console.warn('[Gemini chat] Spotlight lookup failed:', e.message);
        }
    }
    else if (q === 'macrosang') {
        try {
            if (!macroNewsLoaded) { macroNewsData = await fetchMacroNews(); macroNewsLoaded = true; }
            const item = (macroNewsData || []).find(n => n.session === 'Sáng');
            response = item
                ? `🌅 <strong>Tin Vĩ mô buổi Sáng gần nhất</strong> (${item.date}):<br>• ${item.title}` +
                  `<br><br><a href="#" onclick="document.getElementById('cat-btn-macro')?.click();return false;" class="msg-action-btn">Xem trang Thông tin Vĩ mô ➔</a>`
                : `🌅 Chưa có tin Vĩ mô buổi Sáng nào trong dữ liệu hiện có.`;
        } catch (e) {
            response = `📰 Không tải được dữ liệu Thông tin Vĩ mô lúc này, thử lại sau nhé.`;
        }
    }
    else if (q === 'macrochieu') {
        try {
            if (!macroNewsLoaded) { macroNewsData = await fetchMacroNews(); macroNewsLoaded = true; }
            const item = (macroNewsData || []).find(n => n.session === 'Chiều');
            response = item
                ? `🌆 <strong>Tin Vĩ mô buổi Chiều gần nhất</strong> (${item.date}):<br>• ${item.title}` +
                  `<br><br><a href="#" onclick="document.getElementById('cat-btn-macro')?.click();return false;" class="msg-action-btn">Xem trang Thông tin Vĩ mô ➔</a>`
                : `🌆 Chưa có tin Vĩ mô buổi Chiều nào trong dữ liệu hiện có.`;
        } catch (e) {
            response = `📰 Không tải được dữ liệu Thông tin Vĩ mô lúc này, thử lại sau nhé.`;
        }
    }
    else if (q === 'macrocount') {
        try {
            if (!macroNewsLoaded) { macroNewsData = await fetchMacroNews(); macroNewsLoaded = true; }
            const total = (macroNewsData || []).length;
            response = total > 0
                ? `📊 <strong>Kho dữ liệu Thông tin Vĩ mô</strong>:<br>• Tổng cộng <strong>${total} bản tin</strong> (2 tin/ngày: Sáng & Chiều).<br>• Bản mới nhất: <strong>${macroNewsData[0].date} (${macroNewsData[0].session})</strong>.`
                : `📊 Chưa có dữ liệu Thông tin Vĩ mô lúc này.`;
        } catch (e) {
            response = `📰 Không tải được dữ liệu Thông tin Vĩ mô lúc này, thử lại sau nhé.`;
        }
    }
    else if (q === 'macroopen' || q === 'macro' || q.includes('vĩ mô')) {
        try {
            if (!macroNewsLoaded) {
                macroNewsData = await fetchMacroNews();
                macroNewsLoaded = true;
            }
            if (!macroNewsData || macroNewsData.length === 0) {
                response = `📰 Chưa có dữ liệu Thông tin Vĩ mô lúc này. Vui lòng thử lại sau.`;
            } else {
                const latest = macroNewsData.slice(0, 3);
                response = `📰 <strong>Thông tin Vĩ mô mới nhất</strong>:<br>` +
                    latest.map(n => `• <strong>${n.date} (${n.session})</strong>: ${n.title}`).join('<br>') +
                    `<br><br>💡 <em>Bấm vào nút bên dưới để xem đầy đủ, kèm ảnh tổng hợp từng buổi.</em>` +
                    `<br><a href="#" onclick="document.getElementById('cat-btn-macro')?.click();return false;" class="msg-action-btn">Xem trang Thông tin Vĩ mô ➔</a>`;
            }
        } catch (e) {
            response = `📰 Không tải được dữ liệu Thông tin Vĩ mô lúc này, thử lại sau nhé.`;
        }
    }
    else if (q === 'spotlightneg') {
        try {
            if (!spotlightLoaded) {
                const list = await fetchSpotlightList();
                spotlightData = list.slice().sort((a, b) => parseDateVN(b.date) - parseDateVN(a.date));
                spotlightLoaded = true;
            }
            const today = (spotlightData || []).find(d => d.directUrl) || (spotlightData || [])[0];
            const items = today ? [...today.vimo.tieucuc, ...today.doanhnghiep.tieucuc.map(it => it.ticker ? `${it.ticker}: ${it.content}` : it.content)] : [];
            response = items.length > 0
                ? `❤️ <strong>Tin tiêu cực nổi bật ngày ${today.date}</strong>:<br>` + items.slice(0, 5).map(t => `• ${t}`).join('<br>')
                : `❤️ Chưa có tin tiêu cực nào trong bản Spotlight gần nhất.`;
        } catch (e) {
            response = `🔦 Không tải được dữ liệu Spotlight lúc này, thử lại sau nhé.`;
        }
    }
    else if (q === 'spotlightdn') {
        try {
            if (!spotlightLoaded) {
                const list = await fetchSpotlightList();
                spotlightData = list.slice().sort((a, b) => parseDateVN(b.date) - parseDateVN(a.date));
                spotlightLoaded = true;
            }
            const today = (spotlightData || []).find(d => d.directUrl) || (spotlightData || [])[0];
            const items = today ? [...today.doanhnghiep.tichcuc, ...today.doanhnghiep.tieucuc] : [];
            response = items.length > 0
                ? `🏢 <strong>Tin Doanh nghiệp nổi bật ngày ${today.date}</strong>:<br>` +
                  items.slice(0, 5).map(it => `• ${it.ticker ? `<strong>${it.ticker}</strong>: ` : ''}${it.content}`).join('<br>')
                : `🏢 Chưa có tin Doanh nghiệp nào trong bản Spotlight gần nhất.`;
        } catch (e) {
            response = `🔦 Không tải được dữ liệu Spotlight lúc này, thử lại sau nhé.`;
        }
    }
    else if (q === 'spotlightdividend') {
        try {
            if (!spotlightLoaded) {
                const list = await fetchSpotlightList();
                spotlightData = list.slice().sort((a, b) => parseDateVN(b.date) - parseDateVN(a.date));
                spotlightLoaded = true;
            }
            const today = (spotlightData || []).find(d => d.directUrl) || (spotlightData || [])[0];
            const items = today ? today.muaban : [];
            response = items.length > 0
                ? `📝 <strong>Mua bán - Phát hành - Cổ tức ngày ${today.date}</strong>${today.exDividendDate ? ` (GDKHQ ${today.exDividendDate})` : ''}:<br>` +
                  items.map(it => `• ${it.ticker ? `<strong>${it.ticker}</strong>: ` : ''}${it.content}`).join('<br>')
                : `📝 Chưa có thông báo mua bán / cổ tức nào trong bản Spotlight gần nhất.`;
        } catch (e) {
            response = `🔦 Không tải được dữ liệu Spotlight lúc này, thử lại sau nhé.`;
        }
    }
    else if (q === 'spotlightopen' || q === 'spotlight' || q.includes('spotlight')) {
        try {
            if (!spotlightLoaded) {
                const list = await fetchSpotlightList();
                spotlightData = list.slice().sort((a, b) => parseDateVN(b.date) - parseDateVN(a.date));
                spotlightLoaded = true;
            }
            const today = spotlightData && spotlightData.find(d => d.directUrl) || (spotlightData || [])[0];
            if (!today) {
                response = `🔦 Chưa có dữ liệu Spotlight lúc này. Vui lòng thử lại sau.`;
            } else {
                const topVimo = today.vimo.tichcuc[0];
                const topNeg = today.vimo.tieucuc[0];
                const dnCount = today.doanhnghiep.tichcuc.length + today.doanhnghiep.tieucuc.length;
                response = `🔦 <strong>SPOTLIGHT Vĩ mô & Doanh nghiệp ngày ${today.date}</strong>:<br>` +
                    (topVimo ? `• 💚 <strong>Vĩ mô tích cực:</strong> ${topVimo}<br>` : '') +
                    (topNeg ? `• ❤️ <strong>Vĩ mô tiêu cực:</strong> ${topNeg}<br>` : '') +
                    `• 🏢 <strong>Doanh nghiệp:</strong> ${dnCount} tin trong ngày<br>` +
                    `• 📝 <strong>Mua bán - Cổ tức:</strong> ${today.muaban.length} thông báo` +
                    `<br><br><a href="#" onclick="document.getElementById('cat-btn-spotlight')?.click();return false;" class="msg-action-btn">Xem trang Spotlight ➔</a>`;
            }
        } catch (e) {
            response = `🔦 Không tải được dữ liệu Spotlight lúc này, thử lại sau nhé.`;
        }
    }
    else if (q === 'summary' || q.includes('tóm tắt') || q.includes('sức khỏe') || q.includes('tổng quan')) {
        const hotTotal = hotAdvisoryData.length || 1;
        const wealthTotal = wealthAdvisoryData.length || 1;
        const hotBuys = hotAdvisoryData.filter(s => classifyRec(s.recommendation) === 'buy').length;
        const wealthBuys = wealthAdvisoryData.filter(s => classifyRec(s.recommendation) === 'buy').length;

        response = `📊 <strong>Tóm tắt Sức khỏe Danh mục Đầu tư</strong>:<br>` +
            `• <strong>HOT STOCK:</strong> <strong>${hotAdvisoryData.length} mã</strong> (${hotBuys} mã Mua/Nắm giữ — ${Math.round(hotBuys/hotTotal*100)}%)<br>` +
            `• <strong>WEALTH STOCK:</strong> <strong>${wealthAdvisoryData.length} mã</strong> (${wealthBuys} mã Mua/Nắm giữ — ${Math.round(wealthBuys/wealthTotal*100)}%)<br>` +
            `• <strong>Tổng cộng:</strong> <strong>${hotAdvisoryData.length + wealthAdvisoryData.length} mã cổ phiếu</strong> đang được theo dõi trực tuyến.<br>` +
            `💡 <em>Đánh giá tổng quan Gemini AI: Thị trường duy trì xu hướng tích lũy phân hóa tích cực. Danh mục WEALTH STOCK bảo vệ tài sản dài hạn, danh mục HOT STOCK tạo đột phá lợi nhuận ngắn hạn.</em>`;
    }
    else if (q === 'compare' || q.includes('so sánh')) {
        response = `🏆 <strong>So sánh Hiệu suất HOT STOCK vs WEALTH STOCK</strong>:<br>` +
            `• <strong>HOT STOCK (${hotAdvisoryData.length} mã):</strong> Định hướng lướt sóng ngắn & trung hạn, biên lợi nhuận kỳ vọng cao (15% - 48%). Dòng tiền sôi động.<br>` +
            `• <strong>WEALTH STOCK (${wealthAdvisoryData.length} mã):</strong> Tích sản gia sản dài hạn 1-3 năm, ưu tiên cổ phiếu VN30 an toàn cao, nền tảng tài chính lành mạnh.<br>` +
            `💡 <em>Chiến lược tối ưu: Phân bổ 60% vốn cho WEALTH STOCK + 40% vốn cho HOT STOCK.</em>`;
    }
    else if (q === 'vni' || q.includes('vnindex') || q.includes('vn-index') || q.includes('thị trường')) {
        response = `📈 <strong>Đánh giá Tác động Biến động VN-Index từ Gemini AI</strong>:<br>` +
            `• <strong>VN-Index hiện tại:</strong> <strong style="color:#10b981">1.762,84 điểm (+1.56%)</strong><br>` +
            `• <strong>Nhận định thị trường:</strong> VN-Index đang trong nhịp phục hồi kỹ thuật ngắn hạn. Mốc hỗ trợ mạnh tại 1.740 điểm.<br>` +
            `💡 <em>Chiến lược: Sự phục hồi của chỉ số VN-Index tạo tâm lý thuận lợi cho nhóm cổ phiếu HOT STOCK bứt phá nền giá tích lũy.</em>`;
    }
    else if (q === 'winratio' || q.includes('thắng') || q.includes('tỷ lệ')) {
        const hotBuys = hotAdvisoryData.filter(s => classifyRec(s.recommendation) === 'buy').length;
        const total = hotAdvisoryData.length || 1;
        const winPct = Math.round((hotBuys / total) * 100);
        response = `🎯 <strong>Thống kê Tỷ lệ Thắng / Khuyến nghị Tích cực</strong>:<br>` +
            `• <strong>Tỷ lệ mã Mua/Nắm giữ an toàn:</strong> <strong style="color:#10b981">${winPct}%</strong> (${hotBuys}/${total} mã).<br>` +
            `• <strong>Tỷ lệ mã Cân nhắc Bán / Cắt lỗ:</strong> <span style="color:#ef4444">${100 - winPct}%</span>.<br>` +
            `💡 <em>Hệ thống khuyến nghị tuân thủ nghiêm ngặt nguyên tắc Cắt lỗ khi vi phạm 5-7%.</em>`;
    }
    else if (q === 'sector' || q.includes('ngành')) {
        const sectors = {};
        allAdvisory.forEach(s => { const sec = s.sector || 'Khác'; sectors[sec] = (sectors[sec] || 0) + 1; });
        const sortedSec = Object.entries(sectors).sort((a,b) => b[1] - a[1]).slice(0, 4);
        response = `🏭 <strong>Top Nhóm Ngành chiếm Ưu thế Dòng tiền lớn nhất</strong>:<br>` +
            sortedSec.map(([sec, count], idx) => `${idx+1}. <strong>${sec}</strong>: ${count} cổ phiếu trong danh mục`).join('<br>') +
            `<br><br>💡 <em>Đánh giá Gemini AI: Dòng tiền thông minh tập trung mạnh nhất ở nhóm Ngân hàng, Bất động sản và Kim loại.</em>`;
    }
    else if (q === 'return' || q.includes('lợi nhuận') || q.includes('cao nhất')) {
        const topReturn = [...allAdvisory]
            .filter(s => s.expectedReturn !== null)
            .sort((a, b) => (b.expectedReturn || 0) - (a.expectedReturn || 0)).slice(0, 5);

        response = `💎 <strong>Top Cổ phiếu Lợi nhuận Kỳ vọng Cao nhất Danh mục</strong>:<br>` +
            topReturn.map((top, idx) => `${idx+1}. <strong>${top.ticker}</strong>: Kỳ vọng <strong style="color:#10b981">+${formatPercent(top.expectedReturn)}</strong> (Giá HT: ${formatPrice(top.currentPrice)} $\\rightarrow$ Mục tiêu: ${formatPrice(top.targetPrice || top.sellRange)})`).join('<br>') +
            `<br><br>💡 <em>Chiến lược Gemini AI: Đây là nhóm cổ phiếu bứt phá mạnh nhất về biên lợi nhuận kỳ vọng.</em>`;
    }
    else if (q === 'buy' || q.includes('tín hiệu mua') || q.includes('hold tốt') || q.includes('mua')) {
        const topBuys = allAdvisory.filter(s => classifyRec(s.recommendation) === 'buy').sort((a,b) => (b.expectedReturn || 0) - (a.expectedReturn || 0)).slice(0, 5);
        response = `⚡ <strong>Các Mã Cổ phiếu có Tín hiệu MUA / HOLD Tốt Nhất</strong>:<br>` +
            topBuys.map((b, idx) => `${idx+1}. <strong>${b.ticker}</strong> (${b.sector || 'Khác'}) — Giá HT: <strong>${formatPrice(b.currentPrice)}</strong> | Kỳ vọng: <strong style="color:#10b981">+${formatPercent(b.expectedReturn)}</strong>`).join('<br>') +
            `<br><br>💡 <em>Chiến lược Gemini AI: Chia nhỏ vốn giải ngân 2-3 đợt quanh vùng giá hỗ trợ.</em>`;
    }
    else if (q === 'breakout' || q.includes('bứt phá')) {
        const breakouts = allAdvisory.filter(s => (s.expectedReturn || 0) >= 20).slice(0, 5);
        response = `🚀 <strong>Top Cổ phiếu có Dư địa Bứt phá (Breakout) Mạnh nhất</strong>:<br>` +
            breakouts.map(s => `• <strong>${s.ticker}</strong>: Kỳ vọng <strong style="color:#10b981">+${formatPercent(s.expectedReturn)}</strong> — Trạng thái: ${s.trend || 'Tăng giá'}`).join('<br>') +
            `<br><br>💡 <em>Cổ phiếu sẵn sàng bùng nổ khi thanh khoản xác nhận vượt đỉnh.</em>`;
    }
    else if (q === 'cashflow' || q.includes('dòng tiền')) {
        const topCash = allAdvisory.filter(s => classifyRec(s.recommendation) === 'buy').slice(0, 5);
        response = `🌊 <strong>Top Cổ phiếu Đón Sóng Dòng Tiền Ngắn Hạn</strong>:<br>` +
            topCash.map(s => `• <strong>${s.ticker}</strong> (${s.sector}) — Giá HT: ${formatPrice(s.currentPrice)} | Mục tiêu: ${formatPrice(s.targetPrice || s.sellRange)}`).join('<br>') +
            `<br><br>💡 <em>Dòng tiền lớn nồm nộp đổ vào, thích hợp đánh sóng lướt T+ ngắn hạn.</em>`;
    }
    else if (q === 'techbuy' || q.includes('điểm mua')) {
        const tech = allAdvisory.filter(s => classifyRec(s.recommendation) === 'buy').slice(0, 4);
        response = `📈 <strong>Mã có Điểm Mua Chuẩn Kỹ Thuật Hôm Nay</strong>:<br>` +
            tech.map(s => `• <strong>${s.ticker}</strong> (${s.sector}): Vùng giá mua đẹp quanh <strong>${formatPrice(s.currentPrice)}</strong> | Cắt lỗ: ${formatPrice(s.stopLoss)}`).join('<br>') +
            `<br><br>💡 <em>Nền giá tích lũy cạn kiệt nguồn cung, điểm mua bứt phá có độ rủi ro thấp.</em>`;
    }
    else if (q === 'risk' || q.includes('stoploss')) {
        const lossPortfolio = allPortfolio.filter(s => s.profitPercent !== null && s.profitPercent < 0).sort((a,b) => a.profitPercent - b.profitPercent);
        response = `🚨 <strong>Mã Sát Mốc Stoploss Kỷ Luật Nhất</strong>:<br>` +
            (lossPortfolio.length > 0
                ? lossPortfolio.slice(0, 4).map(s => `• <strong>${s.ticker}</strong>: Lãi/Lỗ HT: <span style="color:#ef4444">${formatPercent(s.profitPercent)}</span> (Mốc Cắt lỗ: ${formatPrice(s.stopLoss)})`).join('<br>')
                : `• Hiện tại chưa có mã nào chạm ngưỡng nguy hiểm Cắt lỗ.`) +
            `<br><br>💡 <em>Chiến lược Gemini AI: Hãy kiên quyết tuân thủ kỷ luật Cắt lỗ để bảo vệ phần vốn còn lại!</em>`;
    }
    else if (q === 'sell' || q.includes('bán') || q.includes('cắt lỗ')) {
        const sellAdvisory = allAdvisory.filter(s => classifyRec(s.recommendation) === 'sell');
        response = `🔴 <strong>Danh sách Cổ phiếu Cân nhắc BÁN / CẮT LỖ</strong>:<br>` +
            (sellAdvisory.length > 0 
                ? sellAdvisory.map(s => `• <strong>${s.ticker}</strong> (${s.sector}) — Giá HT: ${formatPrice(s.currentPrice)} | Trạng thái: <span style="color:#ef4444">${s.recommendation || 'Cân nhắc bán'}</span>`).join('<br>')
                : `🟢 Hiện tại không có mã nào rơi vào vị thế Bán gấp.`) +
            `<br><br>💡 <em>Ưu tiên hạ tỷ trọng thu tiền mặt khi cổ phiếu gãy đà tăng trưởng.</em>`;
    }
    else if (q === 'highrisk' || q.includes('rủi ro')) {
        const highRisk = allAdvisory.filter(s => classifyRec(s.recommendation) === 'sell').slice(0, 4);
        response = `⚠️ <strong>Mã có Mức độ Rủi ro Điều chỉnh Cao nhất</strong>:<br>` +
            (highRisk.length > 0 
                ? highRisk.map(s => `• <strong>${s.ticker}</strong>: Rủi ro vi phạm vùng giá cắt lỗ | Ngành: ${s.sector}`).join('<br>')
                : `• Các mã trong danh mục đều đang ở mức rủi ro kiểm soát tốt.`) +
            `<br><br>💡 <em>Không nên bình quân giá xuống ở các mã đang trong xu hướng giảm mạnh.</em>`;
    }
    else if (q === 'violatestop' || q.includes('vi phạm')) {
        response = `⚠️ <strong>Cảnh báo Cổ phiếu Vi phạm Vùng An toàn</strong>:<br>` +
            `• Hãy kiểm tra cột <strong>Stoploss</strong> trên bảng dữ liệu.<br>` +
            `• Khi giá hiện tại giảm xuống dưới mốc Stoploss, hệ thống tự động phát cảnh báo đỏ.<br>` +
            `💡 <em>Chiến lược: Bán ngay 50% khi vi phạm Stoploss, bán hết 50% còn lại nếu giá không hồi phục trong 2 phiên.</em>`;
    }
    else if (q === 'alloc' || q.includes('phân bổ') || q.includes('tiền mặt')) {
        response = `🛡️ <strong>Gợi ý Phân bổ Tỷ trọng Tiền mặt & Cổ phiếu</strong>:<br>` +
            `1. <strong>Tỷ lệ Tiền mặt:</strong> Duy trì 20% - 30% tổng tài sản.<br>` +
            `2. <strong>WEALTH STOCK (50% vốn):</strong> Tích sản cổ phiếu nền tảng an toàn (BID, VCB, HPG).<br>` +
            `3. <strong>HOT STOCK (30% vốn):</strong> Lướt sóng cổ phiếu dòng tiền tăng trưởng (VCI, GEX, CTD).`;
    }
    else if (q === 'safe' || q.includes('tích sản')) {
        const safe = wealthAdvisoryData.slice(0, 4);
        response = `🎯 <strong>Top Cổ phiếu An toàn Tối ưu cho Tích Sản Dài Hạn</strong>:<br>` +
            safe.map(s => `• <strong>${s.ticker}</strong> (${s.sector || 'VN30'}) — Giá HT: ${formatPrice(s.currentPrice)} | Mục tiêu: ${formatPrice(s.targetPrice || s.sellRange)}`).join('<br>') +
            `<br><br>💡 <em>Ưu tiên gom mua hàng tháng cho chiến lược đầu tư 1-3 năm.</em>`;
    }
    else if (q === 'capitalplan' || q.includes('giải ngân')) {
        response = `💡 <strong>Chiến lược Giải ngân Phân bổ Vốn Thông Minh</strong>:<br>` +
            `• Chia tổng vốn làm 3 phần: 40% đợt 1 tại mốc hỗ trợ, 30% đợt 2 khi giá vượt đỉnh, 30% còn lại dự phòng.<br>` +
            `• Không bao giờ mua dồn 100% vốn vào 1 lệnh duy nhất!`;
    }
    else if (q === 'vn30div' || q.includes('cổ tức')) {
        response = `💰 <strong>Top Cổ phiếu VN30 Cổ Tức Bền Vững</strong>:<br>` +
            `• <strong>BID</strong>: Cổ tức tiền mặt & cổ phiếu hàng năm ổn định.<br>` +
            `• <strong>VCB</strong>: Ngân hàng số 1 Việt Nam, duy trì trả cổ tức đều đặn.<br>` +
            `• <strong>HPG</strong>: Tập đoàn Hòa Phát với sản lượng thép đầu ngành.`;
    }
    else if (q === 'protectprofit' || q.includes('bảo vệ') || q.includes('chốt lời')) {
        response = `🔒 <strong>Chiến lược Bảo vệ Lợi nhuận Khi Thị trường Chỉnh</strong>:<br>` +
            `• Nâng mốc Chặn lãi (Trailing Stop) lên dần theo đà tăng của cổ phiếu.<br>` +
            `• Khi cổ phiếu đạt mức lợi nhuận > 20%, chốt lời chủ động 30-50% để hiện thực hóa nguồn vốn.`;
    }
    else if (q === 'defensive' || q.includes('phòng thủ')) {
        response = `🛡️ <strong>Gợi ý Danh mục Phòng thủ Cho Nhà Đầu tư</strong>:<br>` +
            `• <strong>Nhóm Ngân hàng nhà nước:</strong> VCB, BID.<br>` +
            `• <strong>Nhóm Sản xuất cơ bản:</strong> HPG.<br>` +
            `💡 <em>Danh mục phòng thủ giúp biến động tài sản cực thấp ngay cả khi thị trường giảm sâu.</em>`;
    }
    else {
        response = `✨ <strong>Stock Analytics Gemini AI</strong> đã ghi nhận câu hỏi của bạn.<br>` +
            `• Vui lòng chọn 1 trong 20 đề xuất phân tích chuyên sâu hoặc gõ tên mã cổ phiếu (VD: HPG, VCB, VCI) để nhận câu trả lời!`;
    }

    // ALWAYS APPEND THE CHIP FOR ALL 30 SUGGESTIONS AT THE END OF EVERY ANSWER!
    const suggestMoreHTML = `
        <div class="gemini-post-response-actions">
            <button class="gemini-view-all-chip" onclick="openAllSuggestionsView()">
                <span>≡</span> <strong>Xem tất cả đề xuất (30)</strong>
            </button>
        </div>
    `;

    response += suggestMoreHTML;

    appendChatMessage('ai', response);
}

function handleCopilotSubmit() {
    const inputEl = document.getElementById('copilot-input');
    if (!inputEl) return;
    const text = inputEl.value.trim();
    if (!text) return;
    switchGeminiView('chat');
    appendChatMessage('user', text);
    inputEl.value = '';
    processAIQuery(text);
}

function setupAICopilot() {
    const triggerBtn = document.getElementById('ai-copilot-trigger');
    const drawer = document.getElementById('ai-copilot-drawer');
    const closeBtn = document.getElementById('copilot-close-btn');
    const inputEl = document.getElementById('copilot-input');
    const sendBtn = document.getElementById('copilot-send-btn');
    const micBtn = document.getElementById('copilot-mic-btn');
    const speechToggle = document.getElementById('copilot-speech-toggle');

    if (!triggerBtn || !drawer) return;

    if (closeBtn) closeBtn.addEventListener('click', () => toggleAICopilot(false));

    if (speechToggle) {
        speechToggle.addEventListener('click', () => {
            isSpeechEnabled = !isSpeechEnabled;
            speechToggle.style.background = isSpeechEnabled ? 'var(--accent-primary)' : 'var(--bg-card)';
            speechToggle.style.color = isSpeechEnabled ? 'white' : 'var(--text-primary)';
            if (!isSpeechEnabled && window.speechSynthesis) window.speechSynthesis.cancel();
        });
    }

    const handleSubmit = () => {
        handleCopilotSubmit();
    };

    if (sendBtn) sendBtn.addEventListener('click', handleSubmit);
    if (inputEl) {
        inputEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') handleSubmit();
        });
    }

    // Bind all prompt pills (in Hero and All Suggestions view)
    document.querySelectorAll('.prompt-pill').forEach(pill => {
        pill.addEventListener('click', () => {
            const promptKey = pill.dataset.prompt;
            const promptText = pill.textContent.replace('↳', '').trim();
            if (promptKey) {
                appendChatMessage('user', promptText);
                processAIQuery(promptKey);
            }
        });
    });

    if (micBtn) {
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (SpeechRecognition) {
            const recognition = new SpeechRecognition();
            recognition.lang = 'vi-VN';
            recognition.continuous = false;
            recognition.interimResults = false;

            recognition.onstart = () => {
                micBtn.classList.add('listening');
            };
            recognition.onend = () => {
                micBtn.classList.remove('listening');
            };
            recognition.onresult = (event) => {
                const transcript = event.results[0][0].transcript;
                if (transcript) {
                    inputEl.value = transcript;
                    handleSubmit();
                }
            };
            recognition.onerror = () => {
                micBtn.classList.remove('listening');
            };

            micBtn.addEventListener('click', () => {
                if (micBtn.classList.contains('listening')) {
                    recognition.stop();
                } else {
                    recognition.start();
                }
            });
        }
    }
}

// ===== Watchlist Reactive Event Sync =====
if (typeof window !== 'undefined') {
    window.addEventListener('watchlistChanged', () => {
        try { updateWatchlistTab(); } catch(e) {}
        try { updateCommandCenter(); } catch(e) {}
        try {
            document.querySelectorAll('.btn-star').forEach(b => {
                const card = b.closest('.stock-card');
                if (card) {
                    const t = card.querySelector('.stock-ticker')?.textContent;
                    if (t) b.classList.toggle('starred', window.watchlistManager?.has(t, currentCategory));
                }
            });
        } catch(e) {}
    });
}
