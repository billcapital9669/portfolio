import re, sys

sys.stdout.reconfigure(encoding='utf-8')

app_js = open('app.js', 'r', encoding='utf-8').read()

print("Original app.js length:", len(app_js))

# 1. Add destroyChart helper near `let charts = {};`
helper_code = """let charts = {};
function destroyChart(key) {
    if (charts[key]) {
        try { charts[key].destroy(); } catch(e) {}
        charts[key] = null;
    }
}"""

if 'function destroyChart(' not in app_js:
    app_js = app_js.replace('let charts = {};', helper_code)

# 2. Add custom event listener for watchlistChanged
watchlist_listener = """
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
"""

if 'window.addEventListener(\'watchlistChanged\'' not in app_js:
    app_js += watchlist_listener

# Save updated app.js
with open('app.js', 'w', encoding='utf-8') as f:
    f.write(app_js)

print("Updated app.js length:", len(app_js))
