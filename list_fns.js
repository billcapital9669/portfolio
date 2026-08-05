const fs = require('fs');

const appJs = fs.readFileSync('app.js', 'utf8');

// Find all function declarations / arrow functions in app.js
const fnRegex = /(?:function\s+([a-zA-Z0-9_$]+)|const\s+([a-zA-Z0-9_$]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>)/g;
let match;
const functions = [];
while ((match = fnRegex.exec(appJs)) !== null) {
    functions.push(match[1] || match[2]);
}
console.log('Functions in app.js (' + functions.length + '):');
console.log(functions.join(', '));
