const SECTOR_MAP = {};
const fs = require('fs');
function parseVietnamesePercent(str) {
    if (!str || str.trim() === '') return null;
    return parseFloat(str.replace('%', '').replace(/\./g, '').replace(',', '.'));
}
function parseVietnameseNumber(str) {
    if (!str || str.trim() === '') return null;
    // Vietnamese uses comma as decimal separator, dot as thousands
    return parseFloat(str.replace(/\./g, '').replace(',', '.'));
}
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
const data = JSON.parse(fs.readFileSync('temp_hot.json', 'utf8')); console.log(processRows(data));