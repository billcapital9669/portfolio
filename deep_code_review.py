import re, sys

sys.stdout.reconfigure(encoding='utf-8')

app_js = open('app.js', 'r', encoding='utf-8').read()
detail_js = open('stock-detail.js', 'r', encoding='utf-8').read()
watchlist_js = open('watchlist.js', 'r', encoding='utf-8').read()
index_html = open('index.html', 'r', encoding='utf-8').read()
detail_html = open('stock-detail.html', 'r', encoding='utf-8').read()
index_css = open('index.css', 'r', encoding='utf-8').read()

bugs = []

# 1. Missing DOM IDs
missing_ids = [
    ('app.js', 'btn-refresh', 'btn-refresh handler attached in JS but element missing in HTML'),
    ('app.js', 'table-title-text', 'table-title-text referenced in updateCategory UI but element missing in HTML'),
    ('app.js', 'copilot-close-btn', 'copilot-close-btn referenced in app.js setupAICopilot but element has no id in index.html'),
    ('watchlist.js', 'toast-container', 'toast-container referenced for showing toast notifications but missing in HTML')
]
for file_src, element_id, desc in missing_ids:
    if element_id not in index_html and element_id not in detail_html:
        bugs.append(f"MISSING ID: [{file_src}] #{element_id} -> {desc}")

# 2. Check handleGeminiNavClick
if 'handleGeminiNavClick' in index_html and 'handleGeminiNavClick' not in app_js:
    bugs.append("MISSING FUNCTION: handleGeminiNavClick is called in index.html line 690 but not implemented in app.js!")
else:
    # check implementation
    if 'function handleGeminiNavClick' in app_js or 'handleGeminiNavClick =' in app_js:
        print("handleGeminiNavClick is defined in app.js")

# 3. Check stock-detail.js ticker case sensitivity
if 'ticker.toUpperCase()' not in detail_js:
    bugs.append("URL PARSING BUG: stock-detail.js might not upper-case URL ticker param (e.g. ?ticker=hpg)")

# 4. Check watchlist sync between app.js and watchlist.js
if 'updateWatchlistTab' in app_js and 'renderWatchlistTab' in watchlist_js:
    print("Watchlist functions found in app.js and watchlist.js")

# 5. Check CSS variables and theme toggle
print(f"Theme toggle setup in app.js: {'setupTheme' in app_js or 'theme-toggle' in app_js}")

# 6. Check Chart destruction before re-rendering
charts = ['chartProfit', 'chartSector', 'chartPriceCompare', 'chartRiskReward', 'chartHoldingDays', 'chartWaterfall', 'chartRadar', 'chartStatus', 'chartVnindexCompare', 'chartRiskAlloc', 'chartRiskAllocAdv', 'chartMatrixAdv', 'chartMatrixFs']
print(f"Checking chart variables in app.js...")

# 7. Check alert modal trigger and save logic
print(f"Alert modal setup in app.js: {'alert-modal' in app_js}")

# Print discovered bugs so far
print(f"\n--- DISCOVERED BUGS ({len(bugs)}) ---")
for b in bugs:
    print("  *", b)
