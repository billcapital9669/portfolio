const fs = require('fs');

const indexHtml = fs.readFileSync('index.html', 'utf8');
const detailHtml = fs.readFileSync('stock-detail.html', 'utf8');
const appJs = fs.readFileSync('app.js', 'utf8');
const detailJs = fs.readFileSync('stock-detail.js', 'utf8');
const watchlistJs = fs.readFileSync('watchlist.js', 'utf8');

console.log('=== CHECK 1: Missing getElementById references ===');
function checkMissingIds(jsContent, htmlContent, jsName, htmlName) {
    const idRegex = /getElementById\(['"]([^'"]+)['"]\)/g;
    let match;
    const missing = [];
    while ((match = idRegex.exec(jsContent)) !== null) {
        const id = match[1];
        if (!htmlContent.includes(`id="${id}"`) && !htmlContent.includes(`id='${id}'`)) {
            missing.push(id);
        }
    }
    console.log(`[${jsName} -> ${htmlName}] Missing IDs:`, missing);
}

checkMissingIds(appJs, indexHtml, 'app.js', 'index.html');
checkMissingIds(detailJs, detailHtml, 'stock-detail.js', 'stock-detail.html');
checkMissingIds(watchlistJs, indexHtml, 'watchlist.js', 'index.html');

console.log('\n=== CHECK 2: onclick handlers in HTML missing in JS ===');
function checkOnClick(htmlContent, jsContents, htmlName) {
    const onclickRegex = /onclick=["']([^"']+)["']/g;
    let match;
    while ((match = onclickRegex.exec(htmlContent)) !== null) {
        const fnExpr = match[1];
        const fnName = fnExpr.split('(')[0].replace('return ', '').trim();
        const exists = jsContents.some(js => js.includes(`function ${fnName}`) || js.includes(`${fnName} =`) || js.includes(`${fnName}(`));
        if (!exists) {
            console.log(`[${htmlName}] onclick handler function "${fnName}" might be missing in JS! Full expr: ${fnExpr}`);
        }
    }
}
checkOnClick(indexHtml, [appJs, watchlistJs], 'index.html');
checkOnClick(detailHtml, [detailJs], 'stock-detail.html');

console.log('\n=== CHECK 3: Inspecting data sources and endpoints ===');
const urlRegex = /https?:\/\/[^\s'"`<>]+/g;
const urlsInApp = appJs.match(urlRegex) || [];
const urlsInDetail = detailJs.match(urlRegex) || [];
console.log('URLs in app.js:', Array.from(new Set(urlsInApp)));
console.log('URLs in detail.js:', Array.from(new Set(urlsInDetail)));
