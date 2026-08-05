import re
import sys

# Ensure stdout uses UTF-8
sys.stdout.reconfigure(encoding='utf-8')

def read_file(path):
    with open(path, 'r', encoding='utf-8') as f:
        return f.read()

app_js = read_file('app.js')
detail_js = read_file('stock-detail.js')
watchlist_js = read_file('watchlist.js')
index_html = read_file('index.html')
detail_html = read_file('stock-detail.html')
index_css = read_file('index.css')

print("=== DETAILED BUG DISCOVERY REPORT ===")

# Bug 1: Check btn-refresh, last-update, table-title-text, copilot-close-btn in app.js
for target_id in ['btn-refresh', 'last-update', 'table-title-text', 'copilot-close-btn', 'toast-container']:
    lines = [i+1 for i, line in enumerate(app_js.split('\n')) if target_id in line]
    lines_w = [i+1 for i, line in enumerate(watchlist_js.split('\n')) if target_id in line]
    print(f"\nTarget ID '{target_id}':")
    if lines:
        print(f"  In app.js at lines: {lines}")
    if lines_w:
        print(f"  In watchlist.js at lines: {lines_w}")
    if target_id not in index_html and target_id not in detail_html:
        print(f"  [BUG]: '{target_id}' is missing in HTML files!")

# Bug 2: Check null dereferences in app.js
print("\n=== POTENTIAL NULL DEREFERENCES IN APP.JS ===")
null_checks = []
for i, line in enumerate(app_js.split('\n')):
    if 'document.getElementById(' in line and '.' in line.split('document.getElementById(')[1]:
        part = line.split('document.getElementById(')[1]
        id_name = part.split(')')[0].strip("'\"")
        rest = ')'.join(part.split(')')[1:]).strip()
        if rest.startswith('.') and not any(k in line for k in ['if (', 'if(', '?', '&&', 'let ', 'const ', 'var ']):
            null_checks.append((i+1, id_name, line.strip()))

print(f"Found {len(null_checks)} direct property accesses on getElementById without null-checks:")
for line_no, id_name, line_str in null_checks:
    # Check if id_name is in index.html
    exists = id_name in index_html
    status = "EXISTS" if exists else "MISSING IN HTML -> WILL THROW RUNTIME ERROR!"
    print(f"  L{line_no} [ID: {id_name}] ({status}): {line_str[:90]}")

# Bug 3: Check null dereferences in stock-detail.js
print("\n=== POTENTIAL NULL DEREFERENCES IN STOCK-DETAIL.JS ===")
null_checks_detail = []
for i, line in enumerate(detail_js.split('\n')):
    if 'document.getElementById(' in line and '.' in line.split('document.getElementById(')[1]:
        part = line.split('document.getElementById(')[1]
        id_name = part.split(')')[0].strip("'\"")
        rest = ')'.join(part.split(')')[1:]).strip()
        if rest.startswith('.') and not any(k in line for k in ['if (', 'if(', '?', '&&', 'let ', 'const ', 'var ']):
            null_checks_detail.append((i+1, id_name, line.strip()))

print(f"Found {len(null_checks_detail)} direct property accesses on getElementById in stock-detail.js:")
for line_no, id_name, line_str in null_checks_detail:
    exists = id_name in detail_html
    status = "EXISTS" if exists else "MISSING IN HTML -> WILL THROW RUNTIME ERROR!"
    print(f"  L{line_no} [ID: {id_name}] ({status}): {line_str[:90]}")

