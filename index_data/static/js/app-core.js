// app-core.js

const API_BASE = '/api';
const API_TIMEOUT_MS = 12000;
const SOURCE_AKSHARE = 'akshare';
const SOURCE_LIXINREN = 'lixinren';
const SOURCE_TICKFLOW = 'tickflow';
const DEFAULT_PAGE_SIZE = 60;

function formatCorporateActionQuantity(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '--';
    return Math.round(number).toLocaleString('zh-CN', {
        maximumFractionDigits: 0,
    });
}

function formatCorporateActionAmount(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '--';
    return number.toFixed(2);
}

function isLixinrenSource(sourceId) {
    return sourceId === SOURCE_LIXINREN;
}

function getTodayDateString() {
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function initializeTradeDateDefault() {
    const tradeDateInput = document.getElementById('tradeDate');
    if (!tradeDateInput) return;
    tradeDateInput.value = getTodayDateString();
}

// 状态管理
const state = {
    currentTab: 'overview', // overview, positions, transactions, analysis, performance
    currentAccount: null,
    currentAccountName: '',
    currentAccountSummary: null,
    accountList: [],
    isAccountMenuOpen: false,
    isEmptyAccountState: false,
    accountModalMode: null,
    tradeSide: 'buy', // buy, sell
    tradeAssetType: null,
    tradeAvailableVolume: null,
    tradeAvailabilitySeq: 0,
    editTradeAssetType: null,
    currentStock: null,
    summaryLoadSeq: 0,
    contentLoadSeq: 0,
    currentCashBalance: 0,
    currentPositionCodes: [],
    positionsQuoteLoading: false,
    tradeIdempotencyKey: null,
    tradeOrders: [],
    tradeOrderSideFilter: 'BUY',
    tradeOrdersLoadSeq: 0,
    corporateActions: [],
    cashFlows: [],
    cashFlowTypeFilter: 'ALL',
    cashFlowsLoadSeq: 0,
    transactionSubTab: 'trade_orders',
};

const corporateActionState = {
    mode: 'create', // create, edit
    actionId: null,
    actionType: 'SPLIT',
    status: 'PENDING',
    preview: null,
    assetCodeLocked: false,
};

const stockCorporateActionState = {
    mode: 'create',
    bundleRefId: null,
};

const dividendTaxModalState = {
    mode: 'create',
    flowId: null,
    originalAmount: 0,
    lookupSeq: 0,
    cachedStockDividendActions: [],
};


function createPaginationState() {
    return {
        page: 0,
        pageSize: DEFAULT_PAGE_SIZE,
        total: 0,
        totalPages: 0,
        items: [],
        loading: false
    };
}
const listPaginationState = {
    positions: createPaginationState(),
    transaction_orders: createPaginationState(),
    transaction_actions: createPaginationState(),
    transaction_cash_flows: createPaginationState(),
    market_trading: createPaginationState(),
    market_technical: createPaginationState(),
    market_fundamental: createPaginationState(),
    asset_manager: createPaginationState()
};

function loadPageData({ summary = true, content = true } = {}) {
    if (!state.currentAccount || state.isEmptyAccountState) return;
    if (summary) loadAccountSummaryData();
    if (content) loadCurrentTabData();
}

function loadAccountSummaryData() {
    if (!state.currentAccount || state.isEmptyAccountState) return;
    const loadContext = {
        seq: ++state.summaryLoadSeq,
        accountId: state.currentAccount
    };
    loadAccountSummary(loadContext);
}

function loadCurrentTabData() {
    if (!state.currentAccount || state.isEmptyAccountState) return;
    const loadContext = {
        seq: ++state.contentLoadSeq,
        accountId: state.currentAccount,
        tab: state.currentTab
    };

    const tab = state.currentTab;
    if (tab === 'overview') loadOverview(loadContext);
    if (tab === 'positions') loadPositions(loadContext);
    if (tab === 'transactions') loadTransactions(loadContext);
    if (tab === 'analysis') loadAnalysis(loadContext);
    if (tab === 'performance') loadPerformanceTabData(loadContext);
}

function isStaleSummaryLoad(loadContext) {
    if (!loadContext) return false;
    if (loadContext.seq !== state.summaryLoadSeq) return true;
    if (loadContext.accountId !== state.currentAccount) return true;
    return false;
}

function isStaleContentLoad(loadContext, expectedTab = null) {
    if (!loadContext) return false;
    if (loadContext.seq !== state.contentLoadSeq) return true;
    if (loadContext.accountId !== state.currentAccount) return true;
    if (expectedTab && state.currentTab !== expectedTab) return true;
    return false;
}

function createCurrentContentLoadContext(tab = state.currentTab) {
    return {
        seq: state.contentLoadSeq,
        accountId: state.currentAccount,
        tab
    };
}

function getPaginationElements(key) {
    const container = document.querySelector(`[data-list-pagination="${key}"]`);
    if (!container) return {};
    return {
        container,
        loading: container.querySelector('.list-pagination-loading'),
        button: container.querySelector('.list-pagination-button'),
        end: container.querySelector('.list-pagination-end')
    };
}

function resetPaginationState(key) {
    listPaginationState[key] = createPaginationState();
    updatePaginationUI(key);
}

function updatePaginationUI(key) {
    const pagination = listPaginationState[key];
    const { container, loading, button, end } = getPaginationElements(key);
    if (!container) return;

    const loadedCount = pagination.items.length;
    const hasItems = loadedCount > 0;
    const hasMore = pagination.total > loadedCount;

    container.classList.toggle('hidden', !hasItems && !pagination.loading);

    if (loading) {
        loading.textContent = pagination.loading ? '加载中...' : '';
        loading.classList.toggle('hidden', !pagination.loading);
    }

    if (button) {
        button.disabled = pagination.loading;
        button.classList.toggle('hidden', !hasItems || pagination.loading || !hasMore);
    }

    if (end) {
        end.classList.toggle('hidden', !hasItems || hasMore || pagination.loading);
    }
}

function applyPaginatedResult(key, result, append) {
    const pagination = listPaginationState[key];
    const items = Array.isArray(result?.items) ? result.items : [];
    pagination.page = Number(result?.page || (append ? pagination.page + 1 : 1));
    pagination.pageSize = Number(result?.page_size || DEFAULT_PAGE_SIZE);
    pagination.total = Number(result?.total || items.length);
    pagination.totalPages = Number(result?.total_pages || (pagination.total ? Math.ceil(pagination.total / pagination.pageSize) : 0));
    pagination.items = append ? pagination.items.concat(items) : items.slice();
    pagination.loading = false;
    updatePaginationUI(key);
    return items;
}

function setPaginationLoading(key, loading) {
    listPaginationState[key].loading = loading;
    updatePaginationUI(key);
}

async function loadMoreList(key) {
    const loadContext = createCurrentContentLoadContext(key.startsWith('market_') ? 'analysis' : state.currentTab);
    if (key === 'positions') return loadPositions(loadContext, true);
    if (key === 'transaction_orders') return loadTradeOrders(loadContext, true);
    if (key === 'transaction_actions') return loadCorporateActionRows(loadContext, true);
    if (key === 'transaction_cash_flows') return loadCashFlowRows(loadContext, true);
    if (key === 'market_trading') return loadMarketRows(loadContext, true);
    if (key === 'market_technical') return loadTechnicalRows(loadContext, true);
    if (key === 'market_fundamental') return loadFundamentalRows(loadContext, true);
    if (key === 'asset_manager') return loadAssetManagerList(null, true);
}

window.loadMoreList = loadMoreList;

// 滚动接近分页容器时自动加载下一页；按钮保留为降级入口（观察器不可用或 JS 异常时仍可点击）
function initListPaginationAutoLoad() {
    if (!('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
            if (!entry.isIntersecting) return;
            const key = entry.target.getAttribute('data-list-pagination');
            const pagination = listPaginationState[key];
            const { button } = getPaginationElements(key);
            if (!pagination || pagination.loading) return;
            if (!button || button.classList.contains('hidden')) return;
            loadMoreList(key);
        });
    }, { rootMargin: '200px 0px' });
    document.querySelectorAll('[data-list-pagination]').forEach((el) => observer.observe(el));
}

document.addEventListener('DOMContentLoaded', initListPaginationAutoLoad);

// ==================== API 交互 ====================

function createRequestSignal(externalSignal, timeoutMs = API_TIMEOUT_MS) {
    const controller = new AbortController();
    let timeoutId = null;

    const abortWithReason = (reason) => {
        if (!controller.signal.aborted) {
            controller.abort(reason);
        }
    };

    if (externalSignal) {
        if (externalSignal.aborted) {
            abortWithReason(externalSignal.reason || 'external_abort');
        } else {
            externalSignal.addEventListener(
                'abort',
                () => abortWithReason(externalSignal.reason || 'external_abort'),
                { once: true }
            );
        }
    }

    if (timeoutMs > 0) {
        timeoutId = setTimeout(() => {
            abortWithReason('timeout');
        }, timeoutMs);
    }

    return {
        signal: controller.signal,
        cleanup: () => {
            if (timeoutId) clearTimeout(timeoutId);
        }
    };
}

// 仅用于总览与绩效共享的只读结果，endpoint 已含账户和全部查询参数。
const apiReadCache = (() => {
    const entries = new Map();
    let dataRevision = 0;

    function get(endpoint) {
        const cached = entries.get(endpoint);
        if (cached && Date.now() < cached.expires) return cached.promise;

        const revision = dataRevision;
        const promise = fetchApi(endpoint).then(data => {
            if (revision !== dataRevision) return null;
            if (!data && entries.get(endpoint)?.promise === promise) entries.delete(endpoint);
            return data;
        });
        entries.set(endpoint, { promise, expires: Date.now() + 60000 });
        return promise;
    }

    function invalidateAll() {
        dataRevision++;
        entries.clear();
    }

    return { get, invalidateAll };
})();

async function fetchApi(endpoint, options = {}) {
    const { timeoutMs = API_TIMEOUT_MS, signal: externalSignal, ...fetchOptions } = options;
    const { signal, cleanup } = createRequestSignal(externalSignal, timeoutMs);

    try {
        const response = await fetch(`${API_BASE}${endpoint}`, {
            ...fetchOptions,
            signal
        });
        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.detail || 'API request failed');
        }
        if (fetchOptions.method && fetchOptions.method !== 'GET') apiReadCache.invalidateAll();
        return await response.json();
    } catch (error) {
        if (error && error.name === 'AbortError') {
            console.error('API Error: request aborted', endpoint);
            return null;
        }
        console.error('API Error:', error);
        // 这里可以添加 Toast 提示
        // alert(`操作失败: ${error.message}`);
        return null;
    } finally {
        cleanup();
    }
}
window.fetchApi = fetchApi;

async function fetchApiOrThrow(endpoint, options = {}) {
    const { timeoutMs = API_TIMEOUT_MS, signal: externalSignal, ...fetchOptions } = options;
    const { signal, cleanup } = createRequestSignal(externalSignal, timeoutMs);

    try {
        const response = await fetch(`${API_BASE}${endpoint}`, {
            ...fetchOptions,
            signal
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
            throw new Error(result.detail || 'API request failed');
        }
        if (fetchOptions.method && fetchOptions.method !== 'GET') apiReadCache.invalidateAll();
        return result;
    } finally {
        cleanup();
    }
}

// ==================== 页面逻辑: 账户上下文 ====================

function renderTableStatusRow(tbody, colspan, message, { padded = false } = {}) {
    if (!tbody) return;
    const row = document.createElement('tr');
    row.className = 'table-status-row';
    const cell = document.createElement('td');
    cell.colSpan = colspan;
    cell.className = padded ? 'table-status-cell table-status-cell-padded' : 'table-status-cell';
    cell.textContent = message;
    row.appendChild(cell);
    tbody.replaceChildren(row);
}

// 首屏加载骨架屏：生成 rows 行灰条占位（shimmer 动画见 components.css .skeleton-bar）
function renderTableSkeletonRows(tbody, columns, rows = 6) {
    if (!tbody) return;
    const cells = Array.from({ length: columns }, () => '<td><span class="skeleton-bar"></span></td>').join('');
    tbody.innerHTML = Array.from({ length: rows }, () => `<tr class="skeleton-row">${cells}</tr>`).join('');
}

function renderTableRows(tbody, rowsHtml, append = false) {
    if (!tbody) return;
    if (append) {
        tbody.insertAdjacentHTML('beforeend', rowsHtml);
        return;
    }
    tbody.innerHTML = rowsHtml;
}

// ==================== 页面逻辑: 持仓列表 ====================
