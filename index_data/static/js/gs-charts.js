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
            xAxis: buildCategoryAxis(tokens, options.categories, options.categoryFormatter, false),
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
