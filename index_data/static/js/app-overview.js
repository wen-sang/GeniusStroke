// app-overview.js
// 首页「总览」Tab：收益走势、绩效速览、月度收益（方案见 docs/首页看板/首页看板方案.md）。
// 图表一律经 GSCharts（gs-charts.js）绘制；数值格式复用 app-performance.js，与绩效 Tab 显示一致。

const OVERVIEW_MONTHLY_COUNT = 12;
const OVERVIEW_LONG_SPAN_DAYS = 200; // 走势跨度超过该天数时横轴显示年月，否则显示月日

const OVERVIEW_RANGE_LABELS = {
    '1m': '近1月',
    '3m': '近3月',
    '6m': '近6月',
    ytd: '今年',
    '1y': '近1年',
    all: '全部'
};

// 收益率、收益额按 0 轴红绿分色；回撤恒 ≤ 0，全程跌色
const OVERVIEW_TREND_METRICS = {
    return: {
        label: '收益率 TWR', // 时间加权口径，同绩效 Tab；区别于顶部“累计收益率”（累计收益 ÷ 净投入）
        colorMode: 'sign',
        pick: (point) => point.cum_return_rate,
        format: (value) => formatPercent(value),
        axis: formatOverviewAxisPercent
    },
    pnl: {
        label: '收益额',
        colorMode: 'sign',
        pick: (point) => point.cum_pnl,
        format: formatOverviewSignedAmount,
        axis: formatOverviewAxisAmount
    },
    drawdown: {
        label: '回撤',
        colorMode: 'down',
        pick: (point) => point.drawdown,
        format: (value) => formatPercent(value, false),
        axis: formatOverviewAxisPercent
    }
};

const OVERVIEW_PERFORMANCE_VALUE_IDS = [
    'overview-cumulative-twr',
    'overview-annualized-twr',
    'overview-max-drawdown',
    'overview-annualized-volatility',
    'overview-win-rate',
    'overview-profit-loss-ratio'
];

const overviewState = {
    metric: 'return',
    range: 'all',
    series: null,
    trendSeq: 0
};

async function loadOverview(loadContext = null) {
    if (!state.currentAccount || state.isEmptyAccountState) return;
    if (isStaleContentLoad(loadContext, 'overview')) return;

    await Promise.all([
        loadOverviewTrend(loadContext, { initial: true }),
        loadOverviewPerformance(loadContext),
        loadOverviewMonthly(loadContext)
    ]);
}

// ==================== 收益走势 ====================

async function loadOverviewTrend(loadContext = null, { initial = false } = {}) {
    const seq = ++overviewState.trendSeq;
    if (initial) {
        // 首次进入或换账户：清掉旧数据，显示骨架
        overviewState.series = null;
        setOverviewChartRefreshing('trend', false);
        renderOverviewTrendSummary([], null);
        setOverviewChartStatus('trend', 'loading');
    } else {
        // 已有图时切区间：保留旧图并磨砂（视觉规范 §23.2）
        setOverviewChartRefreshing('trend', true);
    }

    const data = await fetchApi(
        `/account/performance/series?account_id=${state.currentAccount}&range=${overviewState.range}`
    );
    if (seq !== overviewState.trendSeq || isStaleContentLoad(loadContext, 'overview')) return;
    setOverviewChartRefreshing('trend', false);

    if (!data) {
        overviewState.series = null;
        GSCharts.dispose(document.getElementById('overview-trend-chart'));
        renderOverviewTrendSummary([], null);
        setOverviewChartStatus('trend', 'error', '加载失败，请稍后重试');
        return;
    }
    overviewState.series = data;
    renderOverviewTrend();
}

function renderOverviewTrend() {
    const chartEl = document.getElementById('overview-trend-chart');
    const series = overviewState.series;
    const points = series && Array.isArray(series.points) ? series.points : [];
    renderOverviewTrendSummary(points, series);

    if (!points.length) {
        GSCharts.dispose(chartEl);
        setOverviewChartStatus('trend', 'empty', '暂无正式净值历史，完成入金并更新收盘数据后显示');
        return;
    }

    setOverviewChartStatus('trend', 'ready');
    const metric = OVERVIEW_TREND_METRICS[overviewState.metric];
    const values = points.map(metric.pick);
    const longSpan = isOverviewLongSpan(points);
    GSCharts.trend(chartEl, {
        categories: points.map((point) => point.trade_date),
        values,
        colorMode: metric.colorMode,
        categoryFormatter: (value) => formatOverviewAxisDate(value, longSpan),
        valueFormatter: metric.axis,
        tooltipTitle: (index) => points[index].trade_date,
        tooltipLines: (index) => [
            { label: metric.label, value: metric.format(values[index]) },
            { label: '总资产', value: formatCurrency(points[index].total_asset) }
        ],
        ariaLabel: `${OVERVIEW_RANGE_LABELS[overviewState.range]}${metric.label}走势`
    });
}

function renderOverviewTrendSummary(points, series) {
    const last = points.length ? points[points.length - 1] : null;
    const maxDrawdown = points.length ? -Math.min(...points.map((point) => point.drawdown)) : null;

    setText('overview-trend-return', last ? formatPercent(last.cum_return_rate) : '--');
    setColor('overview-trend-return', last ? last.cum_return_rate : 0);
    setText('overview-trend-pnl', last ? formatOverviewSignedAmount(last.cum_pnl) : '--');
    setColor('overview-trend-pnl', last ? last.cum_pnl : 0);
    setText('overview-trend-drawdown', last ? formatPercent(maxDrawdown, false) : '--');
    setColor('overview-trend-drawdown', maxDrawdown ? -maxDrawdown : 0);

    const hasPeriod = series && series.start_date && series.end_date;
    setText(
        'overview-trend-period',
        hasPeriod
            ? `${formatPerformanceDateCompact(series.start_date)} ~ ${formatPerformanceDateCompact(series.end_date)}`
            : ''
    );
}

// ==================== 绩效速览 ====================

function resetOverviewPerformance() {
    OVERVIEW_PERFORMANCE_VALUE_IDS.forEach((id) => {
        setText(id, '--');
        setColor(id, 0);
    });
    setText('overview-drawdown-period', '--');
    setOverviewNote('performance', '');
}

async function loadOverviewPerformance(loadContext = null) {
    resetOverviewPerformance();
    const data = await fetchApi(`/account/performance?account_id=${state.currentAccount}`);
    if (isStaleContentLoad(loadContext, 'overview')) return;
    if (!data) {
        setOverviewNote('performance', '加载失败，请稍后重试');
        return;
    }
    renderOverviewPerformance(data);
}

function renderOverviewPerformance(data) {
    setPerformanceValue('overview-cumulative-twr', formatPerformancePercent(data.cumulative_twr), data.cumulative_twr);
    setPerformanceValue('overview-annualized-twr', formatPerformancePercent(data.annualized_twr), data.annualized_twr);
    setPerformanceValue(
        'overview-max-drawdown',
        formatPerformancePercent(data.max_drawdown, false),
        data.max_drawdown ? -data.max_drawdown : null
    );
    // 与绩效 Tab 同一段文字，在“ / ”处断成两行：回撤起止一行、修复日一行（指标块较窄）
    setText('overview-drawdown-period', buildDrawdownPeriodText(data).replace(' / ', '\n'));
    setText('overview-annualized-volatility', formatPerformancePercent(data.annualized_volatility, false));
    setText('overview-win-rate', formatPerformancePercent(data.win_rate, false));
    setText(
        'overview-profit-loss-ratio',
        data.profit_loss_ratio_is_infinite ? '∞' : formatPerformanceNumber(data.profit_loss_ratio, 2)
    );

    const quality = data.data_quality || {};
    const messages = Array.isArray(quality.messages) ? quality.messages : [];
    setOverviewNote('performance', quality.is_complete === false ? messages.join('；') : '');
}

// ==================== 月度收益 ====================

async function loadOverviewMonthly(loadContext = null) {
    const chartEl = document.getElementById('overview-monthly-chart');
    setOverviewChartStatus('monthly', 'loading');
    const data = await fetchApi(
        `/account/performance/periods?account_id=${state.currentAccount}&granularity=month`
    );
    if (isStaleContentLoad(loadContext, 'overview')) return;
    if (!data) {
        GSCharts.dispose(chartEl);
        setOverviewChartStatus('monthly', 'error', '加载失败，请稍后重试');
        return;
    }
    renderOverviewMonthly((data.items || []).slice(-OVERVIEW_MONTHLY_COUNT));
}

function renderOverviewMonthly(items) {
    const chartEl = document.getElementById('overview-monthly-chart');
    if (!items.length) {
        GSCharts.dispose(chartEl);
        setOverviewChartStatus('monthly', 'empty', '暂无月度收益数据');
        return;
    }

    setOverviewChartStatus('monthly', 'ready');
    GSCharts.bars(chartEl, {
        categories: items.map((item) => item.period_label),
        values: items.map((item) => Number(item.period_pnl) || 0),
        valueFormatter: formatOverviewAxisAmount,
        tooltipTitle: (index) => items[index].period_label,
        tooltipLines: (index) => [
            { label: '收益额', value: formatOverviewSignedAmount(items[index].period_pnl) },
            { label: '收益率', value: formatPerformancePercent(items[index].cumulative_twr) },
            {
                label: '区间',
                value: `${formatPerformanceDateCompact(items[index].period_start)} ~ ${formatPerformanceDateCompact(items[index].period_end)}`
            }
        ],
        ariaLabel: `近 ${items.length} 个月每月收益额`
    });
}

// ==================== 卡片状态与格式 ====================

// status: loading（骨架）/ empty / error（文字）/ ready（隐藏遮罩，露出图表）
function setOverviewChartStatus(name, status, message = '') {
    const el = document.getElementById(`overview-${name}-status`);
    if (!el) return;
    el.classList.toggle('hidden', status === 'ready');
    el.classList.toggle('is-loading', status === 'loading');
    if (status === 'loading') {
        el.innerHTML = '<span class="skeleton-bar"></span><span class="skeleton-bar"></span><span class="skeleton-bar"></span>';
        return;
    }
    el.textContent = message;
}

function setOverviewChartRefreshing(name, refreshing) {
    document.getElementById(`overview-${name}-chart`)?.classList.toggle('table-fade-loading', refreshing);
}

function setOverviewNote(name, message) {
    const el = document.getElementById(`overview-${name}-note`);
    if (!el) return;
    el.textContent = message;
    el.classList.toggle('hidden', !message);
}

function setOverviewPillActive(container, activeButton) {
    container.querySelectorAll('.sub-tab-item').forEach((button) => {
        const isActive = button === activeButton;
        button.classList.toggle('active', isActive);
        button.setAttribute('aria-selected', isActive ? 'true' : 'false');
    });
}

function isOverviewLongSpan(points) {
    const first = new Date(points[0].trade_date);
    const last = new Date(points[points.length - 1].trade_date);
    return (last - first) / 86400000 > OVERVIEW_LONG_SPAN_DAYS;
}

function formatOverviewAxisDate(value, longSpan) {
    const text = String(value || '');
    return longSpan ? text.slice(0, 7) : text.slice(5);
}

function formatOverviewSignedAmount(value) {
    if (value === null || value === undefined || isNaN(value)) return '--';
    return `${value > 0 ? '+' : ''}${formatCurrency(value)}`;
}

function formatOverviewAxisPercent(value) {
    return `${Number((value * 100).toFixed(2))}%`;
}

function formatOverviewAxisAmount(value) {
    if (Math.abs(value) >= 10000) return `${Number((value / 10000).toFixed(2))}万`;
    return formatNumber(value, 0);
}

// ==================== 交互 ====================

function openOverviewTarget(tab, subTab) {
    // 先切绩效子 Tab 但不取数，再切主 Tab，由主 Tab 切换统一加载一次
    if (tab === 'performance' && subTab && typeof switchPerformanceTab === 'function') {
        switchPerformanceTab(subTab, null, { reload: false });
    }
    document.querySelector(`.main-tab-item[data-tab="${tab}"]`)?.click();
}

function initOverviewView() {
    const metricSwitcher = document.getElementById('overview-trend-metric');
    metricSwitcher?.addEventListener('click', (event) => {
        const button = event.target.closest('[data-metric]');
        if (!button || button.dataset.metric === overviewState.metric) return;
        overviewState.metric = button.dataset.metric;
        setOverviewPillActive(metricSwitcher, button);
        if (overviewState.series) renderOverviewTrend();
    });

    const rangeSwitcher = document.getElementById('overview-trend-range');
    rangeSwitcher?.addEventListener('click', (event) => {
        const button = event.target.closest('[data-range]');
        if (!button || button.dataset.range === overviewState.range) return;
        overviewState.range = button.dataset.range;
        setOverviewPillActive(rangeSwitcher, button);
        if (!state.currentAccount || state.isEmptyAccountState) return;
        loadOverviewTrend(createCurrentContentLoadContext('overview'));
    });

    document.getElementById('view-overview')?.addEventListener('click', (event) => {
        const link = event.target.closest('[data-overview-goto]');
        if (!link) return;
        openOverviewTarget(link.dataset.overviewGoto, link.dataset.overviewSubTab);
    });
}

document.addEventListener('DOMContentLoaded', initOverviewView);
