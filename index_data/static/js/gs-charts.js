// gs-charts.js
// 全站唯一的图表入口：只有本文件可以调用 echarts.init / echarts.registerTheme。
// 规则见《GeniusStroke UI/UX 视觉设计规范》§29 图表；test/test_chart_library_contract.py 会拦截绕开本文件的写法。
// 业务代码只调用 GSCharts.trend / GSCharts.bars / GSCharts.dispose，不直接拼 ECharts option，不手写 SVG/Canvas 图表。

(function () {
    const THEME_NAME = 'geniusstroke';
    const charts = new Map(); // 容器元素 -> ECharts 实例
    let themeTokens = null;

    // 容器尺寸一变（窗口缩放、断点换列、Tab 由隐藏变可见）就重排；宽度为 0（隐藏中）时跳过
    const resizeObserver = new ResizeObserver((entries) => {
        entries.forEach((entry) => {
            const chart = charts.get(entry.target);
            if (chart && entry.contentRect.width > 0) chart.resize();
        });
    });

    // 读取 CSS token；去空格、转小写后再交给 ECharts（base.css 里有 HSL(...) 大写写法）
    function readToken(name, fallback) {
        const value = getComputedStyle(document.documentElement).getPropertyValue(name);
        const normalized = String(value || '').trim().toLowerCase();
        return normalized || fallback;
    }

    // 从 rgba token 取透明度，面积填充与 --up-red-light / --down-green-light 保持一致
    function readTokenAlpha(name, fallback) {
        const match = readToken(name, '').match(/rgba\([^)]*,\s*([\d.]+)\s*\)/);
        const alpha = match ? Number(match[1]) : NaN;
        return Number.isFinite(alpha) ? alpha : fallback;
    }

    function getThemeTokens() {
        if (themeTokens) return themeTokens;
        themeTokens = {
            up: readToken('--up-red', '#e03c48'),
            down: readToken('--down-green', '#17a06e'),
            areaAlpha: readTokenAlpha('--up-red-light', 0.08),
            grid: readToken('--tv-bg-muted', '#f0f3fa'),
            zeroLine: readToken('--border-strong', '#e0e3eb'),
            axisLine: readToken('--border', '#e5e7eb'),
            axisText: readToken('--tv-text-muted', '#787b86'),
            crosshair: readToken('--text-tertiary', '#9ca3af'),
            tooltipBg: readToken('--ink-deep', '#111827'),
            tooltipText: readToken('--bg-card', '#ffffff'),
            fontFamily: getComputedStyle(document.body).fontFamily
        };
        echarts.registerTheme(THEME_NAME, {
            backgroundColor: 'transparent',
            textStyle: { fontFamily: themeTokens.fontFamily },
            color: [themeTokens.up, themeTokens.down]
        });
        return themeTokens;
    }

    // 复用容器上的实例；已有实例先按当前尺寸 resize 再画
    function getChart(el) {
        let chart = charts.get(el);
        if (!chart) {
            getThemeTokens();
            chart = echarts.init(el, THEME_NAME, { renderer: 'svg' });
            charts.set(el, chart);
            resizeObserver.observe(el);
        } else {
            chart.resize();
        }
        return chart;
    }

    function dispose(el) {
        const chart = charts.get(el);
        if (!chart) return;
        resizeObserver.unobserve(el);
        chart.dispose();
        charts.delete(el);
    }

    // 提示气泡：标题 + 若干「标签 / 值」行，全部转义后拼 HTML
    function buildTooltipHtml(title, lines) {
        const rows = (lines || []).map((line) => (
            '<div style="display:flex;justify-content:space-between;gap:16px;">'
            + `<span>${escapeHtml(line.label)}</span>`
            + `<span style="font-variant-numeric:tabular-nums;">${escapeHtml(line.value)}</span>`
            + '</div>'
        )).join('');
        return `<div style="font-weight:600;margin-bottom:4px;">${escapeHtml(title)}</div>${rows}`;
    }

    function buildTooltip(tokens, pointerType, titleOf, linesOf) {
        return {
            trigger: 'axis',
            confine: true,
            transitionDuration: 0, // 气泡跟手不做缓动（视觉规范 §18 动效克制）
            backgroundColor: tokens.tooltipBg,
            borderWidth: 0,
            padding: [8, 10],
            textStyle: { color: tokens.tooltipText, fontSize: 12, lineHeight: 18 },
            extraCssText: 'border-radius: 8px; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.08);',
            axisPointer: pointerType === 'shadow'
                ? { type: 'shadow', shadowStyle: { color: tokens.grid } }
                : { type: 'line', lineStyle: { color: tokens.crosshair, type: 'dashed', width: 1 } },
            formatter: (params) => {
                const first = Array.isArray(params) ? params[0] : params;
                if (!first) return '';
                const index = first.dataIndex;
                return buildTooltipHtml(titleOf(index), linesOf(index));
            }
        };
    }

    function buildCategoryAxis(tokens, categories, labelFormatter, boundaryGap) {
        return {
            type: 'category',
            data: categories,
            boundaryGap,
            axisLine: { lineStyle: { color: tokens.axisLine } },
            axisTick: { show: false },
            axisLabel: {
                color: tokens.axisText,
                fontSize: 12,
                hideOverlap: true,
                formatter: labelFormatter || ((value) => value)
            }
        };
    }

    // 走势图横轴（交易日）的标签规则，见视觉规范 §29.3：
    // 跨度超过 200 天按月标注（年-月），标签只放在每月第一个交易日；否则按交易日标注（月-日）。
    // 都从最右边往前每隔 step 个取一个，step 取相邻标签不挤的最小值。
    // step 按容器宽度估算，不用实际绘图区宽度：绘图区随纵轴标签变宽变窄，按它算的话切换指标时标签会跟着变。
    const DATE_AXIS_LONG_SPAN_DAYS = 200;
    const DATE_AXIS_MONTH_STEPS = [1, 2, 3, 6, 12, 24, 60, 120];
    const DATE_AXIS_DAY_STEPS = [1, 2, 5, 10, 20, 40, 60];
    const DATE_AXIS_MIN_GAP_PX = { month: 56, day: 44 }; // 相邻标签中心的最小距离：标签宽度（年-月约 44px、月-日约 32px）加 12px 留白
    const DATE_AXIS_RESERVED_PX = 72; // 纵轴标签与网格左右边距大约占去的宽度

    function pickDateLabelIndexes(dates, byMonth, plotWidth) {
        const unitPx = plotWidth / Math.max(dates.length - 1, 1);
        const candidates = [];
        dates.forEach((date, index) => {
            if (!byMonth || (index > 0 && date.slice(0, 7) !== dates[index - 1].slice(0, 7))) candidates.push(index);
        });
        const minGap = byMonth ? DATE_AXIS_MIN_GAP_PX.month : DATE_AXIS_MIN_GAP_PX.day;
        let picked = [];
        for (const step of byMonth ? DATE_AXIS_MONTH_STEPS : DATE_AXIS_DAY_STEPS) {
            picked = candidates.filter((_, order) => (candidates.length - 1 - order) % step === 0);
            const gaps = picked.slice(1).map((index, order) => index - picked[order]);
            if (!gaps.length || Math.min(...gaps) * unitPx >= minGap) break;
        }
        return picked;
    }

    function buildDateAxis(tokens, el, dates) {
        const spanDays = (Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / 86400000;
        const byMonth = spanDays > DATE_AXIS_LONG_SPAN_DAYS;
        const axis = buildCategoryAxis(tokens, dates, (value) => (byMonth ? value.slice(0, 7) : value.slice(5)), false);
        let pickedWidth = null;
        let picked = new Set();
        // ECharts 每次排版（包括容器缩放后）都会逐个下标询问是否显示；容器宽度变了才重新挑
        axis.axisLabel.interval = (index) => {
            if (el.clientWidth !== pickedWidth) {
                pickedWidth = el.clientWidth;
                picked = new Set(pickDateLabelIndexes(dates, byMonth, pickedWidth - DATE_AXIS_RESERVED_PX));
            }
            return picked.has(index);
        };
        return axis;
    }

    function buildValueAxis(tokens, valueFormatter) {
        return {
            type: 'value',
            scale: false, // 纵轴始终包含 0，正负一目了然
            splitNumber: 4,
            axisLine: { show: false },
            axisTick: { show: false },
            axisLabel: { color: tokens.axisText, fontSize: 12, formatter: valueFormatter },
            splitLine: { lineStyle: { color: tokens.grid, width: 1 } }
        };
    }

    function buildZeroLine(tokens) {
        return {
            silent: true,
            symbol: 'none',
            label: { show: false },
            lineStyle: { color: tokens.zeroLine, type: 'dashed', width: 1 },
            data: [{ yAxis: 0 }]
        };
    }

    /**
     * 面积折线（收益走势）。
     * options.dates: 交易日 'YYYY-MM-DD'，升序；横轴标签由本文件按日历规则生成，业务不传格式化函数。
     * options.colorMode: 'sign' 按 0 轴分色（上方 --up-red、下方 --down-green）；'down' 全程 --down-green（回撤）。
     */
    function trend(el, options) {
        const tokens = getThemeTokens();
        const chart = getChart(el);
        const colorMode = options.colorMode || 'sign';
        const option = {
            animation: false,
            aria: { enabled: true, label: { description: options.ariaLabel || '' } },
            grid: { left: 8, right: 16, top: 16, bottom: 8, containLabel: true },
            tooltip: buildTooltip(tokens, 'line', options.tooltipTitle, options.tooltipLines),
            xAxis: buildDateAxis(tokens, el, options.dates),
            yAxis: buildValueAxis(tokens, options.valueFormatter),
            series: [{
                type: 'line',
                data: options.values,
                showSymbol: false,
                symbolSize: 6,
                lineStyle: { width: 1.5 },
                areaStyle: { origin: 0, opacity: tokens.areaAlpha },
                emphasis: { disabled: true },
                markLine: buildZeroLine(tokens)
            }]
        };
        if (colorMode === 'sign') {
            // 分段上下界要取有限值：两段都无界时 ECharts 算不出渐变色标，折线渲染会报错
            const finiteValues = options.values.filter(Number.isFinite);
            const lowerBound = Math.min(0, ...finiteValues) - 1;
            const upperBound = Math.max(0, ...finiteValues) + 1;
            option.visualMap = {
                show: false,
                type: 'piecewise',
                dimension: 1,
                seriesIndex: 0,
                pieces: [
                    { gte: lowerBound, lt: 0, color: tokens.down },
                    { gte: 0, lte: upperBound, color: tokens.up }
                ]
            };
        } else {
            option.series[0].color = tokens.down;
        }
        chart.setOption(option, { notMerge: true });
        return chart;
    }

    /** 红绿柱（月度收益）：正值 --up-red，负值 --down-green。 */
    function bars(el, options) {
        const tokens = getThemeTokens();
        const chart = getChart(el);
        const data = options.values.map((value) => ({
            value,
            itemStyle: {
                color: value < 0 ? tokens.down : tokens.up,
                borderRadius: value < 0 ? [0, 0, 2, 2] : [2, 2, 0, 0]
            }
        }));
        chart.setOption({
            animation: false,
            aria: { enabled: true, label: { description: options.ariaLabel || '' } },
            grid: { left: 8, right: 16, top: 16, bottom: 8, containLabel: true },
            tooltip: buildTooltip(tokens, 'shadow', options.tooltipTitle, options.tooltipLines),
            xAxis: buildCategoryAxis(tokens, options.categories, options.categoryFormatter, true),
            yAxis: buildValueAxis(tokens, options.valueFormatter),
            series: [{
                type: 'bar',
                data,
                barMaxWidth: 32,
                emphasis: { disabled: true },
                markLine: buildZeroLine(tokens)
            }]
        }, { notMerge: true });
        return chart;
    }

    window.GSCharts = { trend, bars, dispose };
})();
