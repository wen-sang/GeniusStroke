// app-cash-modals.js
// 资金弹窗：入金 / 出金 / 股息红利税（新增、修改、作废） / 现金调整

function getRequiredCurrentAccountId() {
    const accountId = Number(state.currentAccount);
    if (!Number.isInteger(accountId) || accountId <= 0) {
        throw new Error("请先选择账户");
    }
    return accountId;
}

function openDepositModal() {
    const modal = document.getElementById("depositModal");
    if (!modal) return;
    document.getElementById("form-deposit-date").value = getTodayDateString();
    document.getElementById("form-deposit-amount").value = "";
    document.getElementById("form-deposit-remark").value = "";
    document.getElementById("err-deposit-date").classList.add("hidden");
    document.getElementById("err-deposit-amount").classList.add("hidden");
    modal.classList.add("active");
    setTimeout(() => {
        const input = document.getElementById("form-deposit-amount");
        if (input) input.focus();
    }, 100);
}

function closeDepositModal() {
    const modal = document.getElementById("depositModal");
    if (modal) modal.classList.remove("active");
}

async function submitDeposit() {
    const dateInput = document.getElementById("form-deposit-date");
    const amountInput = document.getElementById("form-deposit-amount");
    const remarkInput = document.getElementById("form-deposit-remark");
    const errDateSpan = document.getElementById("err-deposit-date");
    const errSpan = document.getElementById("err-deposit-amount");
    const btnSubmit = document.getElementById("btn-save-deposit");

    const amount = parseFloat(amountInput.value);

    errDateSpan.classList.add("hidden");
    errSpan.classList.add("hidden");

    if (!dateInput.value) {
        errDateSpan.textContent = "请选择入金时间";
        errDateSpan.classList.remove("hidden");
        return;
    }
    if (isNaN(amount) || amount <= 0) {
        errSpan.textContent = "金额必须大于0，请输入合法金额";
        errSpan.classList.remove("hidden");
        return;
    }

    btnSubmit.disabled = true;
    const oldText = btnSubmit.textContent;
    btnSubmit.textContent = "提交中...";

    try {
        const accountId = getRequiredCurrentAccountId();
        const payload = {
            amount: amount,
            biz_date: dateInput.value,
            remark: remarkInput.value || "入金"
        };

        await fetchApiOrThrow(`/account/deposit?account_id=${accountId}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });

        closeDepositModal();
        showToast("success", "入金成功");

        loadPageData();
    } catch (err) {
        showToast("error", `入金失败: ${err.message}`);
    } finally {
        if (btnSubmit) {
            btnSubmit.disabled = false;
            btnSubmit.textContent = oldText;
        }
    }
}

/* ==================== 出金弹窗 ==================== */
function openWithdrawModal() {
    const modal = document.getElementById("withdrawModal");
    if (!modal) return;
    document.getElementById("form-withdraw-date").value = getTodayDateString();
    document.getElementById("form-withdraw-amount").value = "";
    document.getElementById("form-withdraw-remark").value = "";
    document.getElementById("err-withdraw-date").classList.add("hidden");
    document.getElementById("err-withdraw-amount").classList.add("hidden");
    modal.classList.add("active");
    setTimeout(() => {
        const input = document.getElementById("form-withdraw-amount");
        if (input) input.focus();
    }, 100);
}

function closeWithdrawModal() {
    const modal = document.getElementById("withdrawModal");
    if (modal) modal.classList.remove("active");
}

async function submitWithdraw() {
    const dateInput = document.getElementById("form-withdraw-date");
    const amountInput = document.getElementById("form-withdraw-amount");
    const remarkInput = document.getElementById("form-withdraw-remark");
    const errDateSpan = document.getElementById("err-withdraw-date");
    const errSpan = document.getElementById("err-withdraw-amount");
    const btnSubmit = document.getElementById("btn-save-withdraw");

    const amount = parseFloat(amountInput.value);

    errDateSpan.classList.add("hidden");
    errSpan.classList.add("hidden");

    if (!dateInput.value) {
        errDateSpan.textContent = "请选择出金时间";
        errDateSpan.classList.remove("hidden");
        return;
    }
    if (isNaN(amount) || amount <= 0) {
        errSpan.textContent = "金额必须大于0，请输入合法金额";
        errSpan.classList.remove("hidden");
        return;
    }

    btnSubmit.disabled = true;
    const oldText = btnSubmit.textContent;
    btnSubmit.textContent = "提交中...";

    try {
        const accountId = getRequiredCurrentAccountId();
        const payload = {
            amount: amount,
            biz_date: dateInput.value,
            remark: remarkInput.value || "出金"
        };

        await fetchApiOrThrow(`/account/withdraw?account_id=${accountId}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });

        closeWithdrawModal();
        showToast("success", "出金成功");

        loadPageData();
    } catch (err) {
        showToast("error", `出金失败: ${err.message}`);
    } finally {
        if (btnSubmit) {
            btnSubmit.disabled = false;
            btnSubmit.textContent = oldText;
        }
    }
}

/* ==================== 股息红利税弹窗 ==================== */
function ensureDividendTaxModalBindings() {
    const codeInput = document.getElementById("form-dividend-tax-code");
    const actionSelect = document.getElementById("form-dividend-tax-related-action-id");

    if (codeInput && codeInput.dataset.bound !== "true") {
        codeInput.addEventListener("blur", () => {
            const code = codeInput.value.trim();
            syncDividendTaxAssetAndActions(code);
        });
        codeInput.dataset.bound = "true";
    }

    if (actionSelect && actionSelect.dataset.bound !== "true") {
        actionSelect.addEventListener("change", () => {
            const selectedOption = actionSelect.options[actionSelect.selectedIndex];
            if (!selectedOption || !selectedOption.value) return;
            const optionCode = selectedOption.dataset.code || "";
            const optionName = selectedOption.dataset.name || "";
            const currentCodeInput = document.getElementById("form-dividend-tax-code");
            const currentNameInput = document.getElementById("form-dividend-tax-name");
            if (optionCode && currentCodeInput && !currentCodeInput.value.trim()) {
                currentCodeInput.value = optionCode;
                if (currentNameInput) currentNameInput.value = optionName;
            }
        });
        actionSelect.dataset.bound = "true";
    }
}

function formatDividendActionOptionLabel(action, includeAssetPrefix = false) {
    const dateText = action.effective_date || action.biz_date || "--";
    let cashText = "现金分红";
    if (action.cash_amount !== null && action.cash_amount !== undefined) {
        const unitText = action.cash_base_unit === "PER_SHARE"
            ? "每股"
            : `每${formatNumber(action.cash_base_qty || 10, 0)}股`;
        cashText = `${unitText}派 ${formatNumber(action.cash_amount, 4)} 元`;
    }
    const prefix = includeAssetPrefix
        ? `${action.asset_code} ${action.asset_name || ""}｜`.trim()
        : "";
    return `${prefix}${dateText}｜${cashText}（#${action.action_id || action.row_id}）`;
}

function renderDividendTaxActionOptions(actions, filterAssetCode = "", selectedActionId = null) {
    const select = document.getElementById("form-dividend-tax-related-action-id");
    if (!select) return;

    const normalizedFilter = String(filterAssetCode || "").trim();
    const filtered = (actions || []).filter((item) => {
        if ((item.action_type || "").toUpperCase() !== "CASH_DIVIDEND") return false;
        if ((item.status || "").toUpperCase() !== "CONFIRMED") return false;
        const isStockDividend = item.tax_mode === "DEFERRED_STOCK_DIVIDEND" || Boolean(item.ex_date);
        if (!normalizedFilter && !isStockDividend) return false;
        if (normalizedFilter && item.asset_code !== normalizedFilter) return false;
        return true;
    });

    select.innerHTML = "";
    const defaultOpt = document.createElement("option");
    defaultOpt.value = "";
    defaultOpt.textContent = "不指定具体分红批次";
    select.appendChild(defaultOpt);

    const includePrefix = !normalizedFilter;
    filtered.forEach((item) => {
        const actionId = String(item.action_id || item.row_id || "");
        if (!actionId) return;
        const opt = document.createElement("option");
        opt.value = actionId;
        opt.textContent = formatDividendActionOptionLabel(item, includePrefix);
        opt.dataset.code = item.asset_code || "";
        opt.dataset.name = item.asset_name || "";
        select.appendChild(opt);
    });

    if (selectedActionId !== null && selectedActionId !== undefined && String(selectedActionId) !== "") {
        const targetVal = String(selectedActionId);
        const exists = Array.from(select.options).some((opt) => opt.value === targetVal);
        if (!exists) {
            const fallbackOpt = document.createElement("option");
            fallbackOpt.value = targetVal;
            fallbackOpt.textContent = `关联分红事件 #${targetVal}`;
            select.appendChild(fallbackOpt);
        }
        select.value = targetVal;
    } else {
        select.value = "";
    }
}

async function loadConfirmedCashDividendsForAccount(accountId) {
    const result = await fetchApi(`/corporate-actions?account_id=${accountId}&status=CONFIRMED&page=1&page_size=100`);
    const items = Array.isArray(result?.items) ? result.items : [];
    dividendTaxModalState.cachedStockDividendActions = items;
    return items;
}

async function syncDividendTaxAssetAndActions(code, preferredName = "", selectedActionId = null) {
    const lookupSeq = ++dividendTaxModalState.lookupSeq;
    const codeInput = document.getElementById("form-dividend-tax-code");
    const nameInput = document.getElementById("form-dividend-tax-name");
    const codeErr = document.getElementById("err-dividend-tax-code");
    const normalizedCode = String(code || "").trim();

    if (codeInput) codeInput.classList.remove("has-error");
    if (codeErr) codeErr.classList.add("hidden");

    const accountId = Number(state.currentAccount);
    if (!Number.isInteger(accountId) || accountId <= 0) return;

    if (!normalizedCode) {
        if (nameInput) {
            nameInput.value = "";
            nameInput.placeholder = "自动带出";
        }
        const actions = await loadConfirmedCashDividendsForAccount(accountId);
        if (lookupSeq !== dividendTaxModalState.lookupSeq) return;
        renderDividendTaxActionOptions(actions, "", selectedActionId);
        return;
    }

    if (nameInput && preferredName) {
        nameInput.value = preferredName;
    }

    try {
        const [asset, actions] = await Promise.all([
            typeof fetchAssetMetaByCode === "function" ? fetchAssetMetaByCode(normalizedCode) : Promise.resolve(null),
            loadConfirmedCashDividendsForAccount(accountId),
        ]);
        if (lookupSeq !== dividendTaxModalState.lookupSeq) return;

        if (!asset) {
            if (nameInput) {
                nameInput.value = preferredName || "";
                nameInput.placeholder = "未找到标的档案";
            }
            showFieldError("form-dividend-tax-code", "err-dividend-tax-code", `资产档案不存在: ${normalizedCode}`);
            renderDividendTaxActionOptions([], normalizedCode, null);
            return;
        }

        if (nameInput) {
            nameInput.value = asset.asset_name || preferredName || "";
        }

        if (String(asset.asset_type || "").toUpperCase() !== "STOCK") {
            showFieldError("form-dividend-tax-code", "err-dividend-tax-code", "股息红利税仅适用于股票资产");
            renderDividendTaxActionOptions([], normalizedCode, null);
            return;
        }

        renderDividendTaxActionOptions(actions, normalizedCode, selectedActionId);
    } catch (err) {
        if (lookupSeq !== dividendTaxModalState.lookupSeq) return;
        if (nameInput) nameInput.value = preferredName || "";
        showFieldError("form-dividend-tax-code", "err-dividend-tax-code", err.message || "股票档案查询失败");
    }
}

function openDividendTaxModal(options = {}) {
    const modal = document.getElementById("dividendTaxModal");
    if (!modal) return;
    ensureDividendTaxModalBindings();
    clearFormErrors("dividendTaxModal");

    const isEdit = options.mode === "edit" && Number(options.flowId) > 0;
    dividendTaxModalState.mode = isEdit ? "edit" : "create";
    dividendTaxModalState.flowId = isEdit ? Number(options.flowId) : null;
    dividendTaxModalState.originalAmount = isEdit ? (Number(options.amount) || 0) : 0;

    const titleEl = document.getElementById("dividendTaxModalTitle");
    const submitBtn = document.getElementById("btn-save-dividend-tax");
    if (titleEl) titleEl.textContent = isEdit ? "修改股息红利税" : "股息红利税";
    if (submitBtn) submitBtn.textContent = isEdit ? "确认修改" : "确定扣税";

    const dateInput = document.getElementById("form-dividend-tax-date");
    const amountInput = document.getElementById("form-dividend-tax-amount");
    const codeInput = document.getElementById("form-dividend-tax-code");
    const nameInput = document.getElementById("form-dividend-tax-name");
    const remarkInput = document.getElementById("form-dividend-tax-remark");

    if (dateInput) dateInput.value = options.bizDate || getTodayDateString();
    if (amountInput) amountInput.value = options.amount !== undefined && options.amount !== null ? String(options.amount) : "";
    if (codeInput) codeInput.value = options.assetCode || "";
    if (nameInput) {
        nameInput.value = options.assetName || "";
        nameInput.placeholder = "自动带出";
    }
    if (remarkInput) remarkInput.value = options.remark || "";

    renderDividendTaxActionOptions([], options.assetCode || "", options.relatedActionId ?? null);
    syncDividendTaxAssetAndActions(
        options.assetCode || "",
        options.assetName || "",
        options.relatedActionId ?? null
    );

    modal.classList.add("active");
    setTimeout(() => {
        if (amountInput) amountInput.focus();
    }, 100);
}

function closeDividendTaxModal() {
    const modal = document.getElementById("dividendTaxModal");
    if (modal) modal.classList.remove("active");
    dividendTaxModalState.mode = "create";
    dividendTaxModalState.flowId = null;
    dividendTaxModalState.originalAmount = 0;
    dividendTaxModalState.lookupSeq += 1;
    clearFormErrors("dividendTaxModal");
}

function openDividendTaxEditModal(flowId) {
    const normalizedId = Number(flowId);
    const target = (state.cashFlows || []).find((item) => Number(item.flow_id || item.row_id) === normalizedId);
    if (!target) {
        showToast("error", "未找到该条股息红利税记录");
        return;
    }
    openDividendTaxModal({
        mode: "edit",
        flowId: normalizedId,
        bizDate: target.biz_date,
        amount: target.amount,
        assetCode: target.asset_code || "",
        assetName: target.asset_name || "",
        relatedActionId: target.related_action_id ?? null,
        remark: target.remark || "",
    });
}

async function cancelDividendTaxFlow(flowId) {
    const normalizedId = Number(flowId);
    if (!Number.isInteger(normalizedId) || normalizedId <= 0) return;

    const target = (state.cashFlows || []).find((item) => Number(item.flow_id || item.row_id) === normalizedId);
    const assetLabel = target?.asset_code
        ? `${target.asset_code}${target.asset_name ? " " + target.asset_name : ""} `
        : "";
    const targetLabel = target
        ? `股息红利税 ${assetLabel}${formatCurrency(target.amount)}（${target.biz_date}）`
        : `股息红利税 #${normalizedId}`;

    if (!await confirmWithModal({
        title: '确认作废股息红利税', message: `确认作废 ${targetLabel} 吗？`,
        warningText: '此操作会同步重建账户状态。', confirmText: '确认作废', confirmVariant: 'danger'
    })) {
        return;
    }

    try {
        const accountId = getRequiredCurrentAccountId();
        await fetchApiOrThrow(`/account/cash-flows/${normalizedId}/cancel?account_id=${accountId}`, {
            method: "POST",
        });
        showToast("success", "股息红利税已作废");
        loadPageData();
    } catch (err) {
        showToast("error", `作废股息红利税失败: ${err.message}`);
    }
}

async function submitDividendTax() {
    const dateInput = document.getElementById("form-dividend-tax-date");
    const amountInput = document.getElementById("form-dividend-tax-amount");
    const codeInput = document.getElementById("form-dividend-tax-code");
    const relatedActionInput = document.getElementById("form-dividend-tax-related-action-id");
    const remarkInput = document.getElementById("form-dividend-tax-remark");
    const btnSubmit = document.getElementById("btn-save-dividend-tax");

    clearFormErrors("dividendTaxModal");

    const bizDate = dateInput ? dateInput.value.trim() : "";
    const amount = parseFloat(amountInput ? amountInput.value : "");
    const assetCode = codeInput ? codeInput.value.trim() : "";
    const relatedActionVal = relatedActionInput ? relatedActionInput.value.trim() : "";
    const remark = remarkInput ? remarkInput.value.trim() : "";

    if (!bizDate) {
        showFieldError("form-dividend-tax-date", "err-dividend-tax-date", "请选择扣税日期");
        return;
    }
    if (isNaN(amount) || amount <= 0) {
        showFieldError("form-dividend-tax-amount", "err-dividend-tax-amount", "金额必须大于0，请输入合法金额");
        return;
    }

    if (assetCode && typeof fetchAssetMetaByCode === "function") {
        try {
            const asset = await fetchAssetMetaByCode(assetCode);
            if (!asset) {
                showFieldError("form-dividend-tax-code", "err-dividend-tax-code", `资产档案不存在: ${assetCode}`);
                return;
            }
            if (String(asset.asset_type || "").toUpperCase() !== "STOCK") {
                showFieldError("form-dividend-tax-code", "err-dividend-tax-code", "股息红利税仅适用于股票资产");
                return;
            }
        } catch (err) {
            showFieldError("form-dividend-tax-code", "err-dividend-tax-code", err.message || "股票档案查询失败");
            return;
        }
    }

    const isEdit = dividendTaxModalState.mode === "edit" && Number(dividendTaxModalState.flowId) > 0;
    const cashDeductionDelta = isEdit
        ? amount - (dividendTaxModalState.originalAmount || 0)
        : amount;
    const afterCash = (state.currentCashBalance || 0) - cashDeductionDelta;
    if (cashDeductionDelta > 0 && afterCash < 0 && !await confirmWithModal({
        title: '可用现金不足提示', message: `扣税后可用现金将为 ${formatCurrency(afterCash)}，确认继续吗？`,
        warningText: '确认后可用现金将变为负数，请核对资金记录。', confirmText: '继续保存', confirmVariant: 'primary'
    })) {
        return;
    }

    btnSubmit.disabled = true;
    const oldText = btnSubmit.textContent;
    btnSubmit.textContent = "提交中...";

    try {
        const accountId = getRequiredCurrentAccountId();
        const relatedActionId = Number(relatedActionVal);
        const validRelatedActionId = Number.isInteger(relatedActionId) && relatedActionId > 0
            ? relatedActionId
            : null;

        if (isEdit) {
            const updatePayload = {
                biz_date: bizDate,
                amount,
                asset_code: assetCode || null,
                related_action_id: validRelatedActionId,
                remark: remark || "股息红利税",
            };
            await fetchApiOrThrow(`/account/cash-flows/${dividendTaxModalState.flowId}?account_id=${accountId}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(updatePayload),
            });
            closeDividendTaxModal();
            showToast("success", "股息红利税已修改");
        } else {
            const createPayload = {
                flow_type: "DIVIDEND_TAX",
                amount,
                biz_date: bizDate,
                remark: remark || "股息红利税",
            };
            if (assetCode) {
                createPayload.asset_code = assetCode;
            }
            if (validRelatedActionId) {
                createPayload.related_action_id = validRelatedActionId;
            }
            await fetchApiOrThrow(`/account/cash-flows?account_id=${accountId}`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(createPayload),
            });
            closeDividendTaxModal();
            showToast("success", "红利税已记录");
        }

        loadPageData();
    } catch (err) {
        showToast("error", `红利税记录失败: ${err.message}`);
    } finally {
        btnSubmit.disabled = false;
        btnSubmit.textContent = oldText;
    }
}


/* ==================== 调账弹窗 ==================== */
function openCashAdjustModal() {
    const modal = document.getElementById("cashAdjustModal");
    if (!modal) return;

    document.getElementById("form-cash-amount").value = state.currentCashBalance || 0;
    document.getElementById("err-cash-amount").classList.add("hidden");

    modal.classList.add("active");
    setTimeout(() => {
        document.getElementById("form-cash-amount").focus();
    }, 100);
}

function closeCashAdjustModal() {
    const modal = document.getElementById("cashAdjustModal");
    if (modal) modal.classList.remove("active");
}

async function saveCashAdjust() {
    const amountInput = document.getElementById("form-cash-amount");
    const errSpan = document.getElementById("err-cash-amount");
    const btnSubmit = document.getElementById("btn-save-cash");

    const newVal = parseFloat(amountInput.value);

    if (isNaN(newVal) || newVal < 0) {
        errSpan.textContent = "可用现金不能为负数，请输入合法金额";
        errSpan.classList.remove("hidden");
        return;
    }

    const diff = newVal - (state.currentCashBalance || 0);

    if (Math.abs(diff) < 0.01) {
        closeCashAdjustModal();
        showToast("info", "金额无变化");
        return;
    }

    const direction = diff > 0 ? "IN" : "OUT";
    const amount = Math.abs(diff);

    errSpan.classList.add("hidden");
    btnSubmit.disabled = true;
    const oldText = btnSubmit.textContent;
    btnSubmit.textContent = "提交中...";

    try {
        const accountId = getRequiredCurrentAccountId();
        const payload = {
            amount: amount,
            direction: direction,
            remark: "前端手工校准可用现金"
        };

        await fetchApi(`/account/adjust?account_id=${accountId}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });

        closeCashAdjustModal();
        showToast("success", "可用现金修正成功");

        loadAccountSummaryData();
    } catch (err) {
        showToast("error", `修正失败: ${err.message}`);
    } finally {
        btnSubmit.disabled = false;
        btnSubmit.textContent = oldText;
    }
}
