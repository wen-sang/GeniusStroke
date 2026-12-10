// app-ui.js

// 全站共享内联 SVG 图标（stroke: currentColor，颜色由外层 CSS 控制）
const GS_ICONS = {
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>',
    warning: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
    crossCircle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',
    cross: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>'
};

// Tooltip 点击切换（兼顾触屏），点击他处关闭
document.addEventListener('click', (e) => {
    const trigger = e.target.closest('.tooltip-trigger');
    document.querySelectorAll('.tooltip-trigger.is-open').forEach((el) => {
        if (el !== trigger) el.classList.remove('is-open');
    });
    if (trigger) trigger.classList.toggle('is-open');
});

// ==================== 弹窗焦点圈定与归还 ====================
// 通过 MutationObserver 监听 .modal-overlay 的 active 类变化统一挂接，
// 避免逐个改动分散的 openXxxModal/closeXxxModal 开关函数。
const modalFocusState = {
    activeModal: null
};

function getModalFocusables(overlay) {
    const selector = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
    return Array.from(overlay.querySelectorAll(selector)).filter((el) => {
        if (el.disabled || el.getAttribute('aria-hidden') === 'true') return false;
        return el.offsetParent !== null; // 过滤 display:none 的元素
    });
}

function handleModalFocusTrapKeydown(e) {
    if (e.key !== 'Tab' || !modalFocusState.activeModal) return;
    const focusables = getModalFocusables(modalFocusState.activeModal);
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const current = document.activeElement;
    if (e.shiftKey) {
        if (current === first || !modalFocusState.activeModal.contains(current)) {
            e.preventDefault();
            last.focus();
        }
    } else if (current === last || !modalFocusState.activeModal.contains(current)) {
        e.preventDefault();
        first.focus();
    }
}

function trapModalFocus(overlay) {
    modalFocusState.activeModal = overlay;
    overlay.returnFocusEl = document.activeElement;
    const focusables = getModalFocusables(overlay);
    if (focusables.length > 0) focusables[0].focus();
}

function releaseModalFocus(overlay) {
    modalFocusState.activeModal = null;
    const target = overlay.returnFocusEl;
    overlay.returnFocusEl = null;
    modalFocusState.activeModal = target?.closest('.modal-overlay.active') ?? null;
    if (target && document.contains(target) && typeof target.focus === 'function') {
        target.focus();
    }
}

// 全局弹窗滚动锁定器：由下方 Observer 统一调用，任一弹窗打开即锁定，全部关闭才解锁
const ModalScrollController = {
    lock() {
        document.body.classList.add('modal-open');
    },
    unlock() {
        document.body.classList.remove('modal-open');
    }
};

function syncModalScrollLock() {
    if (document.querySelector('.modal-overlay.active')) {
        ModalScrollController.lock();
    } else {
        ModalScrollController.unlock();
    }
}

function initModalFocusManagement() {
    document.addEventListener('keydown', handleModalFocusTrapKeydown);
    const observer = new MutationObserver((mutations) => {
        mutations.forEach((mutation) => {
            const overlay = mutation.target;
            const isActive = overlay.classList.contains('active');
            if (isActive && modalFocusState.activeModal !== overlay) {
                trapModalFocus(overlay);
            } else if (!isActive && modalFocusState.activeModal === overlay) {
                releaseModalFocus(overlay);
            }
        });
        syncModalScrollLock();
    });
    document.querySelectorAll('.modal-overlay').forEach((overlay) => {
        observer.observe(overlay, { attributes: true, attributeFilter: ['class'] });
    });
}

document.addEventListener('DOMContentLoaded', initModalFocusManagement);

function showToast(type, message) {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const icons = {
        success: GS_ICONS.check,
        error: GS_ICONS.cross,
        warning: GS_ICONS.warning,
        info: GS_ICONS.info
    };
    const durations = {
        success: 3000,
        error: 5000,
        warning: 4000,
        info: 3000
    };

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    const icon = document.createElement('span');
    icon.className = 'toast-icon';
    // 固定图标集用 innerHTML 注入 SVG；消息文本仍走 textContent 保证安全
    icon.innerHTML = icons[type] || GS_ICONS.info;

    const messageNode = document.createElement('span');
    messageNode.className = 'toast-message';
    messageNode.textContent = message;

    const closeButton = document.createElement('button');
    closeButton.className = 'toast-close';
    closeButton.setAttribute('aria-label', '关闭');
    closeButton.textContent = '×';

    toast.appendChild(icon);
    toast.appendChild(messageNode);
    toast.appendChild(closeButton);

    // 退场动画：加 is-leaving 播放滑出过渡后再移除（transitionend + 定时器兜底）
    const dismissToast = (target) => {
        if (!target || !target.parentNode || target.classList.contains('is-leaving')) return;
        target.classList.add('is-leaving');
        const removeNow = () => target.remove();
        target.addEventListener('transitionend', removeNow, { once: true });
        setTimeout(removeNow, 300);
    };

    // 关闭按钮
    closeButton.addEventListener('click', () => {
        dismissToast(toast);
    });

    container.appendChild(toast);

    // 最多同时显示 3 条（超量的同样走退场）
    const activeToasts = Array.from(container.children).filter((el) => !el.classList.contains('is-leaving'));
    while (activeToasts.length > 3) {
        dismissToast(activeToasts.shift());
    }

    // 自动消失
    setTimeout(() => {
        dismissToast(toast);
    }, durations[type] || 3000);
}

// 确认弹窗
let confirmCancelHandler = null;

function openConfirmModal(targetText, onConfirm, successMessage = '已删除', options = {}) {
    const modal = document.getElementById('confirmModal');
    const ok = document.getElementById('confirmOkBtn');
    const cancel = document.getElementById('confirmCancelBtn');
    if (modal.classList.contains('active')) return false;
    setText('confirmModalTitle', options.title ?? '确认删除');
    setText('confirmPrefix', options.message ?? options.prefixText ?? '确定要删除档案 ');
    setText('confirmTarget', options.message ? '' : targetText);
    setText('confirmSuffix', options.message ? '' : (options.suffixText ?? ' 吗？'));
    const warning = modal.querySelector('.confirm-warning');
    warning.textContent = options.warningText ?? '此操作不可撤销，如存在关联交易记录将无法删除。';
    warning.hidden = !warning.textContent;
    ok.textContent = options.confirmText ?? '确认删除';
    ok.className = options.confirmVariant === 'primary' ? 'modal-btn-confirm' : 'modal-btn-danger';
    confirmCancelHandler = options.onCancel;
    cancel.onclick = closeConfirmModal;
    ok.onclick = async () => {
        if (ok.disabled) return;
        ok.disabled = true;
        ok.classList.add('is-loading');
        try {
            await onConfirm();
            ok.disabled = false;
            confirmCancelHandler = null;
            closeConfirmModal();
            if (successMessage !== null) showToast('success', successMessage);
        } catch (err) {
            ok.disabled = false;
            ok.classList.remove('is-loading');
            showToast('error', `${options.errorPrefix ?? '操作失败'}：${err.message}`);
        }
    };
    modal.classList.add('active');
    return true;
}

function closeConfirmModal() {
    const ok = document.getElementById('confirmOkBtn');
    if (ok.disabled) return;
    document.getElementById('confirmModal').classList.remove('active');
    ok.className = 'modal-btn-danger';
    confirmCancelHandler?.();
    confirmCancelHandler = null;
}

function confirmWithModal(options) {
    return new Promise(resolve => {
        const opened = openConfirmModal('', () => resolve(true), null, {
            ...options, onCancel: () => resolve(false)
        });
        if (!opened) resolve(false);
    });
}

// 加载弹窗
let loadingTimer = null;

function showLoadingModal(text = '处理中，请稍候...') {
    const modal = document.getElementById('loadingModal');
    document.getElementById('loadingText').textContent = text;
    modal.classList.add('active');

    // 超时保护：15s 自动关闭
    loadingTimer = setTimeout(() => {
        hideLoadingModal();
        showToast('error', '操作超时，请重试');
    }, 15000);
}

function hideLoadingModal() {
    if (loadingTimer) { clearTimeout(loadingTimer); loadingTimer = null; }
    const modal = document.getElementById('loadingModal');
    modal.classList.remove('active');
}

// 表单校验辅助
function showFieldError(inputId, errorId, message) {
    const input = document.getElementById(inputId);
    const error = document.getElementById(errorId);
    if (input) input.classList.add('has-error');
    if (error) { error.textContent = message; error.classList.remove('hidden'); }
}

function clearFormErrors(modalId) {
    const modal = document.getElementById(modalId);
    if (!modal) return;
    modal.querySelectorAll('.form-input, .form-select').forEach(el => el.classList.remove('has-error'));
    modal.querySelectorAll('.form-error').forEach(el => el.classList.add('hidden'));
}

// 全局 Escape 键关闭弹窗/侧边栏
document.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
        closeAccountMenu();
        closePositionActionMenus();
        closeTransactionMenu();
        // 按优先级关闭
        const accountDeleteModal = document.getElementById('accountDeleteModal');
        if (accountDeleteModal && accountDeleteModal.classList.contains('active')) {
            closeAccountDeleteModal();
            return;
        }
        const accountModal = document.getElementById('accountModal');
        if (accountModal && accountModal.classList.contains('active')) {
            closeAccountModal();
            return;
        }
        const confirmModal = document.getElementById('confirmModal');
        if (confirmModal && confirmModal.classList.contains('active')) {
            closeConfirmModal();
            return;
        }
        const leaveConfirmModal = document.getElementById('leaveConfirmModal');
        if (leaveConfirmModal && leaveConfirmModal.classList.contains('active')) {
            closeLeaveConfirmModal();
            return;
        }
        const assetManagerModal = document.getElementById('assetManagerModal');
        if (assetManagerModal && assetManagerModal.classList.contains('active')) {
            if (typeof assetManagerState !== 'undefined' && assetManagerState.mode === 'form') {
                requestLeaveForm('close', document.getElementById('assetManagerCloseX'));
            } else {
                closeAssetManagerModal();
            }
            return;
        }
        const corporateActionModal = document.getElementById('corporateActionModal');
        if (corporateActionModal && corporateActionModal.classList.contains('active')) {
            closeCorporateActionModal();
            return;
        }
        const txModal = document.getElementById('transactionEditModal');
        if (txModal && txModal.classList.contains('active')) {
            closeTransactionEditModal();
            return;
        }
        const escClosableModals = [
            ['datasourceConfigModal', handleDatasourceConfigEscape],
            ['stockCorporateActionModal', closeStockCorporateActionModal],
            ['depositModal', closeDepositModal],
            ['withdrawModal', closeWithdrawModal],
            ['dividendTaxModal', closeDividendTaxModal],
            ['cashAdjustModal', closeCashAdjustModal]
        ];
        for (const [modalId, closeModal] of escClosableModals) {
            const modal = document.getElementById(modalId);
            if (modal && modal.classList.contains('active')) {
                closeModal();
                return;
            }
        }
        const tradeModal = document.getElementById('tradeModal');
        if (tradeModal && tradeModal.classList.contains('active')) {
            closeTradeModal();
            return;
        }
    }
});

document.addEventListener('click', () => {
    closeAccountMenu();
    closePositionActionMenus();
    closeTransactionMenu();
});


function toggleTransactionMenu(event) {
    if (event) event.stopPropagation();
    const menu = document.getElementById('transactionMenu');
    if (!menu) return;
    closeAccountMenu();
    closePositionActionMenus();
    menu.classList.toggle('hidden');
}

function closeTransactionMenu() {
    const menu = document.getElementById('transactionMenu');
    if (menu) menu.classList.add('hidden');
}
