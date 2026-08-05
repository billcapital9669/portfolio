const fs = require('fs');

const appJs = fs.readFileSync('app.js', 'utf8');
const detailJs = fs.readFileSync('stock-detail.js', 'utf8');

console.log('=== APP.JS CONSTANTS & FETCH LOGIC ===');
// Extract Sheet IDs and GIDs
const sheetMatches = appJs.match(/SHEET_ID\s*=\s*['"]([^'"]+)['"]/g);
console.log('Sheet ID matches:', sheetMatches);

const gidMatches = appJs.match(/GID[A-Z_]*\s*=\s*['"]?([0-9]+)['"]?/g);
console.log('GID matches:', gidMatches);

// Find all document.getElementById calls in app.js
const appGetIdMatches = [...appJs.matchAll(/document\.getElementById\(['"]([^'"]+)['"]\)/g)].map(m => m[1]);
console.log('\nAll getElementById in app.js:', Array.from(new Set(appGetIdMatches)));

// Find all querySelector in app.js
const appQueryMatches = [...appJs.matchAll(/document\.querySelector(?:All)?\(['"]([^'"]+)['"]\)/g)].map(m => m[1]);
console.log('\nAll querySelector in app.js:', Array.from(new Set(appQueryMatches)));
