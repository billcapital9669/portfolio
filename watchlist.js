// ===== WATCHLIST MANAGER =====
class WatchlistManager {
    getStorageKey(category) {
        const cat = (category || (typeof currentCategory !== 'undefined' ? currentCategory : 'hot')).toLowerCase();
        return `hotstock_watchlist_${cat}`;
    }

    getAll(category) {
        try {
            const key = this.getStorageKey(category);
            return JSON.parse(localStorage.getItem(key) || '[]');
        } catch { return []; }
    }

    getAllCombined() {
        try {
            const hot = JSON.parse(localStorage.getItem('hotstock_watchlist_hot') || '[]');
            const wealth = JSON.parse(localStorage.getItem('hotstock_watchlist_wealth') || '[]');
            const legacy = JSON.parse(localStorage.getItem('hotstock_watchlist') || '[]');
            return Array.from(new Set([...hot, ...wealth, ...legacy]));
        } catch { return []; }
    }

    add(ticker, category) {
        const cat = category || (typeof currentCategory !== 'undefined' ? currentCategory : 'hot');
        const key = this.getStorageKey(cat);
        const list = this.getAll(cat);
        if (!list.includes(ticker)) {
            list.push(ticker);
            localStorage.setItem(key, JSON.stringify(list));
            window.dispatchEvent(new CustomEvent('watchlistChanged', { detail: { ticker, action: 'add', category: cat } }));
        }
    }

    remove(ticker, category) {
        const cat = category || (typeof currentCategory !== 'undefined' ? currentCategory : 'hot');
        const key = this.getStorageKey(cat);
        const list = this.getAll(cat).filter(t => t !== ticker);
        localStorage.setItem(key, JSON.stringify(list));

        // Also clean up from other keys if category isn't explicit
        if (!category) {
            ['hot', 'wealth'].forEach(c => {
                const k = this.getStorageKey(c);
                const l = this.getAll(c).filter(t => t !== ticker);
                localStorage.setItem(k, JSON.stringify(l));
            });
        }
        window.dispatchEvent(new CustomEvent('watchlistChanged', { detail: { ticker, action: 'remove', category: cat } }));
    }

    toggle(ticker, category) {
        const cat = category || (typeof currentCategory !== 'undefined' ? currentCategory : 'hot');
        if (this.has(ticker, cat)) {
            this.remove(ticker, cat);
            return false;
        } else {
            this.add(ticker, cat);
            return true;
        }
    }

    has(ticker, category) {
        if (category) {
            return this.getAll(category).includes(ticker);
        }
        return this.getAllCombined().includes(ticker);
    }

    count(category) {
        if (category) return this.getAll(category).length;
        return this.getAllCombined().length;
    }
}

// ===== PRICE ALERT MANAGER =====
class PriceAlertManager {
    constructor() {
        this.STORAGE_KEY = 'hotstock_alerts';
    }

    getAll() {
        try {
            return JSON.parse(localStorage.getItem(this.STORAGE_KEY) || '{}');
        } catch { return {}; }
    }

    setAlert(ticker, price, type = 'above') {
        // type: 'above' = báo khi giá VƯỢT ngưỡng, 'below' = báo khi giá XUỐNG dưới
        const alerts = this.getAll();
        alerts[ticker] = { price: parseFloat(price), type, createdAt: Date.now(), triggered: false };
        localStorage.setItem(this.STORAGE_KEY, JSON.stringify(alerts));
    }

    removeAlert(ticker) {
        const alerts = this.getAll();
        delete alerts[ticker];
        localStorage.setItem(this.STORAGE_KEY, JSON.stringify(alerts));
    }

    getAlert(ticker) {
        return this.getAll()[ticker] || null;
    }

    hasAlert(ticker) {
        return !!this.getAlert(ticker);
    }

    checkAlerts(stockDataArray) {
        const alerts = this.getAll();
        const triggered = [];

        stockDataArray.forEach(stock => {
            const alert = alerts[stock.ticker];
            if (!alert || alert.triggered) return;
            const currentPrice = parseFloat(stock.currentPrice);
            if (isNaN(currentPrice)) return;

            const threshold = alert.price;
            let shouldTrigger = false;

            if (alert.type === 'above' && currentPrice >= threshold) shouldTrigger = true;
            if (alert.type === 'below' && currentPrice <= threshold) shouldTrigger = true;

            if (shouldTrigger) {
                triggered.push({ ticker: stock.ticker, currentPrice, threshold, type: alert.type });
                alerts[stock.ticker].triggered = true;
            }
        });

        if (triggered.length > 0) {
            localStorage.setItem(this.STORAGE_KEY, JSON.stringify(alerts));
        }
        return triggered;
    }

    resetTriggered(ticker) {
        const alerts = this.getAll();
        if (alerts[ticker]) {
            alerts[ticker].triggered = false;
            localStorage.setItem(this.STORAGE_KEY, JSON.stringify(alerts));
        }
    }
}

// ===== TOAST NOTIFICATION SYSTEM =====
class ToastManager {
    constructor() {
        this.container = null;
        this.init();
    }

    init() {
        this.container = document.getElementById('toast-container');
        if (!this.container) {
            this.container = document.createElement('div');
            this.container.id = 'toast-container';
            this.container.style.cssText = `
                position: fixed; bottom: 90px; right: 24px;
                z-index: 99998; display: flex; flex-direction: column;
                gap: 10px; max-width: 360px; pointer-events: none;
            `;
            if (document.body) document.body.appendChild(this.container);
        }
    }

    show(message, type = 'info', duration = 4000) {
        const toast = document.createElement('div');
        const icons = { success: '✅', error: '❌', warning: '⚠️', info: 'ℹ️', alert: '🔔' };
        const colors = {
            success: 'linear-gradient(135deg, #10b981, #059669)',
            error: 'linear-gradient(135deg, #ef4444, #dc2626)',
            warning: 'linear-gradient(135deg, #f59e0b, #d97706)',
            info: 'linear-gradient(135deg, #4f46e5, #4338ca)',
            alert: 'linear-gradient(135deg, #8b5cf6, #7c3aed)'
        };

        toast.style.cssText = `
            background: ${colors[type] || colors.info};
            color: white; padding: 14px 18px; border-radius: 14px;
            font-family: 'Inter', sans-serif; font-size: 13px; font-weight: 600;
            box-shadow: 0 8px 24px rgba(0,0,0,0.25); display: flex; align-items: flex-start;
            gap: 10px; pointer-events: all; cursor: pointer;
            transform: translateX(120%); transition: transform 0.4s cubic-bezier(0.34,1.56,0.64,1);
            max-width: 360px; line-height: 1.5;
        `;

        toast.innerHTML = `<span style="font-size:18px;flex-shrink:0;">${icons[type] || '💬'}</span><span>${message}</span>`;
        toast.onclick = () => this.dismiss(toast);

        this.container.appendChild(toast);
        requestAnimationFrame(() => {
            requestAnimationFrame(() => { toast.style.transform = 'translateX(0)'; });
        });

        setTimeout(() => this.dismiss(toast), duration);
    }

    dismiss(toast) {
        toast.style.transform = 'translateX(130%)';
        setTimeout(() => toast.remove(), 400);
    }

    priceAlert(ticker, currentPrice, threshold, type) {
        const arrow = type === 'above' ? '⬆️' : '⬇️';
        const msg = `${arrow} <strong>${ticker}</strong> đã ${type === 'above' ? 'vượt' : 'xuống dưới'} ngưỡng cảnh báo!<br>Giá hiện tại: <strong>${Number(currentPrice).toLocaleString('vi-VN')}</strong> (Ngưỡng: ${Number(threshold).toLocaleString('vi-VN')})`;
        this.show(msg, 'alert', 8000);
    }
}

// ===== BROWSER NOTIFICATION HELPER =====
async function requestNotificationPermission() {
    if (!('Notification' in window)) return false;
    if (Notification.permission === 'granted') return true;
    if (Notification.permission === 'denied') return false;
    const perm = await Notification.requestPermission();
    return perm === 'granted';
}

function sendBrowserNotification(title, body, icon = '/favicon.ico') {
    if (Notification.permission !== 'granted') return;
    new Notification(title, { body, icon, badge: '/favicon.ico' });
}

// ===== ALERT MODAL HANDLER =====
function openAlertModal(ticker, currentPrice) {
    const existingAlert = window.alertManager?.getAlert(ticker);
    const modal = document.getElementById('alert-modal');
    if (!modal) return;

    document.getElementById('alert-modal-ticker').textContent = ticker;
    document.getElementById('alert-modal-current-price').textContent =
        Number(currentPrice).toLocaleString('vi-VN', { minimumFractionDigits: 2 });

    const priceInput = document.getElementById('alert-price-input');
    const typeSelect = document.getElementById('alert-type-select');
    const saveBtn = document.getElementById('alert-save-btn');
    const removeBtn = document.getElementById('alert-remove-btn');

    if (existingAlert) {
        priceInput.value = existingAlert.price;
        typeSelect.value = existingAlert.type;
        removeBtn.style.display = 'inline-flex';
    } else {
        priceInput.value = currentPrice || '';
        typeSelect.value = 'above';
        removeBtn.style.display = 'none';
    }

    modal.classList.add('active');

    saveBtn.onclick = () => {
        const price = parseFloat(priceInput.value);
        if (isNaN(price) || price <= 0) {
            window.toastManager?.show('Vui lòng nhập giá hợp lệ!', 'error');
            return;
        }
        window.alertManager?.setAlert(ticker, price, typeSelect.value);
        window.toastManager?.show(`🔔 Đã đặt cảnh báo cho <strong>${ticker}</strong> tại giá ${price.toLocaleString('vi-VN')}`, 'success');
        modal.classList.remove('active');
        // Update bell icon
        document.querySelectorAll(`.btn-alert[data-ticker="${ticker}"]`).forEach(btn => {
            btn.classList.add('has-alert');
            btn.title = `Cảnh báo đặt tại ${price}`;
        });
        requestNotificationPermission();
    };

    removeBtn.onclick = () => {
        window.alertManager.removeAlert(ticker);
        window.toastManager?.show(`Đã xóa cảnh báo cho ${ticker}`, 'info');
        modal.classList.remove('active');
        document.querySelectorAll(`.btn-alert[data-ticker="${ticker}"]`).forEach(btn => {
            btn.classList.remove('has-alert');
            btn.title = 'Đặt cảnh báo giá';
        });
    };

    document.getElementById('alert-modal-close').onclick = () => modal.classList.remove('active');
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.remove('active'); });
}

// ===== GLOBAL INSTANCES =====
window.watchlistManager = new WatchlistManager();
window.alertManager = new PriceAlertManager();
window.toastManager = new ToastManager();
