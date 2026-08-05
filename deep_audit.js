const fs = require('fs');

const indexHtml = fs.readFileSync('index.html', 'utf8');
const detailHtml = fs.readFileSync('stock-detail.html', 'utf8');
const appJs = fs.readFileSync('app.js', 'utf8');
const detailJs = fs.readFileSync('stock-detail.js', 'utf8');
const watchlistJs = fs.readFileSync('watchlist.js', 'utf8');

console.log('=============== DEEP CODE ANALYSIS & AUDIT ===============');

// 1. Audit getElementById calls against index.html
function getElementIdsFromHtml(html) {
    const ids = new Set();
    const regex = /id=["']([^"']+)["']/g;
    let match;
    while ((match = regex.exec(html)) !== null) {
        ids.add(match[1]);
    }
    return ids;
}

const indexIds = getElementIdsFromHtml(indexHtml);
const detailIds = getElementIdsFromHtml(detailHtml);

console.log('\n1. Missing IDs referenced in JS files:');
const appGetIdMatches = [...appJs.matchAll(/document\.getElementById\(['"]([^'"]+)['"]\)/g)].map(m => m[1]);
const missingAppIds = [...new Set(appGetIdMatches.filter(id => !indexIds.has(id)))];
console.log('-> Missing in index.html for app.js:', missingAppIds);

const watchlistGetIdMatches = [...watchlistJs.matchAll(/document\.getElementById\(['"]([^'"]+)['"]\)/g)].map(m => m[1]);
const missingWatchlistIds = [...new Set(watchlistGetIdMatches.filter(id => !indexIds.has(id)))];
console.log('-> Missing in index.html for watchlist.js:', missingWatchlistIds);

const detailGetIdMatches = [...detailJs.matchAll(/document\.getElementById\(['"]([^'"]+)['"]\)/g)].map(m => m[1]);
const missingDetailIds = [...new Set(detailGetIdMatches.filter(id => !detailIds.has(id)))];
console.log('-> Missing in stock-detail.html for stock-detail.js:', missingDetailIds);


// 2. Audit onclick attributes in index.html vs defined global functions in JS
console.log('\n2. Onclick functions in HTML vs defined functions:');
const onclickRegex = /onclick=["']([^"']+)["']/g;
let match;
const indexOnclicks = [];
while ((match = onclickRegex.exec(indexHtml)) !== null) {
    indexOnclicks.push(match[1]);
}
indexOnclicks.forEach(expr => {
    const fnName = expr.split('(')[0].replace('return ', '').trim();
    if (fnName === 'false' || fnName === 'event.key') return; // inline logic
    const inApp = appJs.includes(`function ${fnName}`) || appJs.includes(`window.${fnName}`) || appJs.includes(`${fnName} =`);
    const inWatchlist = watchlistJs.includes(`function ${fnName}`) || watchlistJs.includes(`window.${fnName}`) || watchlistJs.includes(`${fnName} =`);
    if (!inApp && !inWatchlist) {
        console.log(`❌ BUG: index.html has onclick="${expr}" but function "${fnName}" is NOT found in app.js or watchlist.js!`);
    }
});

// 3. Audit querySelector and querySelectorAll in app.js vs index.html
console.log('\n3. QuerySelector audit for app.js:');
const queryRegex = /document\.querySelector(?:All)?\(['"]([^'"]+)['"]\)/g;
while ((match = queryRegex.exec(appJs)) !== null) {
    const sel = match[1];
    if (sel.startsWith('#')) {
        const id = sel.substring(1).split(' ')[0].split('.')[0];
        if (!indexIds.has(id)) {
            console.log(`❌ BUG: app.js queries "${sel}" but ID #${id} is missing in index.html!`);
        }
    }
}

// 4. Audit stock-detail.html onclicks
const detailOnclicks = [];
while ((match = onclickRegex.exec(detailHtml)) !== null) {
    detailOnclicks.push(match[1]);
}
detailOnclicks.forEach(expr => {
    const fnName = expr.split('(')[0].replace('return ', '').trim();
    const inDetail = detailJs.includes(`function ${fnName}`) || detailJs.includes(`window.${fnName}`) || detailJs.includes(`${fnName} =`);
    if (!inDetail) {
        console.log(`❌ BUG: stock-detail.html has onclick="${expr}" but function "${fnName}" is NOT found in stock-detail.js!`);
    }
});

