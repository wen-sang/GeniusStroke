// app-datasource-config.js
// 数据源 API Key 界面配置弹窗（支持多数据源、全局/按接口配置、草稿试连、内联放弃确认与完整键盘焦点管理）

const dsConfigState = {
    featureEnabled: false,
    overview: null,
    activeSourceId: 'lixinren',
    draft: null,
    testResults: {},
    testingSlots: {},
    probeSeq: 0,
    saving: false,
    pendingDiscardAction: null,
    lastFocusedBeforeDiscard: null,
    triggerButtonEl: null,
};

function _dsMaskLocal(value) {
    const text = String(value || '').trim();
    if (!text) return '';
    if (text.length <= 8) return '****';
    if (text.length <= 12) return `${text.slice(0, 2)}****${text.slice(-2)}`;
    return `${text.slice(0, 4)}****${text.slice(-4)}`;
}

function _dsGetActiveSource() {
    if (!dsConfigState.overview || !Array.isArray(dsConfigState.overview.datasources)) {
        return null;
    }
    return (
        dsConfigState.overview.datasources.find(
            (item) => item.source_id === dsConfigState.activeSourceId
        ) || dsConfigState.overview.datasources[0] || null
    );
}

function _dsCreateDraftFromSource(ds) {
    const interfaces = {};
    (ds.interfaces || []).forEach((slot) => {
        interfaces[slot.slot_key] = {
            action: 'keep',
            input: '',
            visible: false,
            expanded: false,
        };
    });
    return {
        mode: ds.mode || 'global',
        globalAction: 'keep',
        globalInput: '',
        globalVisible: false,
        interfaces,
    };
}

function _dsIsDirty() {
    const ds = _dsGetActiveSource();
    const draft = dsConfigState.draft;
    if (!ds || !draft) return false;
    if (draft.mode !== ds.mode) return true;
    if (draft.globalAction !== 'keep') return true;
    return Object.values(draft.interfaces).some((item) => item.action !== 'keep');
}

function _dsInvalidateProbes(slotKey = null) {
    dsConfigState.probeSeq += 1;
    if (slotKey === null) {
        dsConfigState.testResults = {};
    } else {
        delete dsConfigState.testResults[slotKey];
    }
    _dsRenderAllTestResults();
}

function _dsBuildDraftPayload() {
    const draft = dsConfigState.draft;
    if (!draft) return null;
    const interfaces = {};
    Object.entries(draft.interfaces).forEach(([slotKey, entry]) => {
        interfaces[slotKey] =
            entry.action === 'set'
                ? { action: 'set', value: entry.input }
                : { action: entry.action };
    });
    return {
        mode: draft.mode,
        global_key:
            draft.globalAction === 'set'
                ? { action: 'set', value: draft.globalInput }
                : { action: draft.globalAction },
        interfaces,
    };
}

function _dsComputeGlobalPreview(ds, draft) {
    const gk = ds.global_key;
    const supportsFree = Boolean(ds.supports_free_mode);
    if (draft.globalAction === 'set') {
        const mask = _dsMaskLocal(draft.globalInput);
        return {
            configured: Boolean(draft.globalInput.trim()),
            mask,
            text: `当前生效：待保存（新输入 Key · ${mask}）`,
            dirty: true,
        };
    }
    if (draft.globalAction === 'empty') {
        return {
            configured: false,
            mask: '',
            text: supportsFree
                ? '待保存：保存后将置空并切换为免费模式'
                : '待保存：保存后将置空（未配置）',
            dirty: true,
        };
    }
    if (draft.globalAction === 'inherit') {
        return {
            configured: Boolean(gk.env_has_value),
            mask: gk.env_has_value ? '环境变量' : '',
            text: gk.env_has_value
                ? '待保存：保存后将恢复默认（使用环境配置）'
                : '待保存：保存后将恢复默认（未配置）',
            dirty: true,
        };
    }
    if (gk.override_state === 'set' && gk.configured) {
        return {
            configured: true,
            mask: gk.masked_value,
            text: `当前生效：界面配置 · ${gk.masked_value}`,
            dirty: false,
        };
    }
    if (gk.override_state === 'empty') {
        return {
            configured: false,
            mask: '',
            text: supportsFree ? '当前生效：已置空（免费模式）' : '当前生效：已置空（未配置）',
            dirty: false,
        };
    }
    if (gk.configured && gk.effective_source === 'env') {
        return {
            configured: true,
            mask: gk.masked_value,
            text: `当前生效：环境配置（.env） · ${gk.masked_value}`,
            dirty: false,
        };
    }
    return {
        configured: false,
        mask: '',
        text: supportsFree ? '当前生效：未配置（免费模式）' : '当前生效：未配置',
        dirty: false,
    };
}

function _dsEmptyFallbackLabel(ds, slot) {
    if (ds.supports_free_mode) {
        return slot.requires_key ? '需要 Key（免费模式不支持）' : '免费模式';
    }
    return '未配置';
}

function _dsComputeInterfaceStatusText(ds, slot, slotDraft, globalPreview) {
    const mode = dsConfigState.draft ? dsConfigState.draft.mode : ds.mode;
    const modeChanged = mode !== ds.mode;

    if (mode === 'global') {
        const prefix = modeChanged || globalPreview.dirty ? '待保存：' : '';
        if (globalPreview.configured) {
            return `${prefix}跟随全局 Key · ${globalPreview.mask}`;
        }
        return `${prefix}${_dsEmptyFallbackLabel(ds, slot)}`;
    }

    if (slotDraft.action === 'set') {
        return `待保存：独立配置 · ${_dsMaskLocal(slotDraft.input)}`;
    }
    if (slotDraft.action === 'empty') {
        if (globalPreview.configured) {
            return `待保存：保存后将使用全局 Key · ${globalPreview.mask}`;
        }
        return `待保存：${_dsEmptyFallbackLabel(ds, slot)}`;
    }
    if (slotDraft.action === 'inherit') {
        if (slot.env_has_value) {
            return '待保存：恢复默认（使用环境配置）';
        }
        if (globalPreview.configured) {
            return `待保存：保存后将使用全局 Key · ${globalPreview.mask}`;
        }
        return `待保存：${_dsEmptyFallbackLabel(ds, slot)}`;
    }

    // slotDraft.action === 'keep'
    if (slot.override_state === 'set' && slot.configured) {
        return `界面独立配置 · ${slot.masked_value}`;
    }
    if (slot.override_state === 'inherit' && slot.env_has_value && slot.effective_source === 'env') {
        return `环境配置（.env） · ${slot.masked_value}`;
    }
    if (globalPreview.configured) {
        const prefix = modeChanged || globalPreview.dirty ? '待保存：' : '';
        return `${prefix}跟随全局 Key · ${globalPreview.mask}`;
    }
    return _dsEmptyFallbackLabel(ds, slot);
}

async function initDatasourceConfigUI() {
    const navBtn = document.getElementById('navDatasourceConfigBtn');
    const modal = document.getElementById('datasourceConfigModal');
    if (!navBtn || !modal) {
        return;
    }

    navBtn.addEventListener('click', () => {
        dsConfigState.triggerButtonEl = navBtn;
        openDatasourceConfigModal();
    });
    document.getElementById('dsConfigCloseBtn')?.addEventListener('click', () => {
        requestCloseDatasourceConfigModal();
    });
    document.getElementById('dsConfigCancelBtn')?.addEventListener('click', () => {
        requestCloseDatasourceConfigModal();
    });
    document.getElementById('dsConfigSaveBtn')?.addEventListener('click', () => {
        saveDatasourceConfig();
    });
    document.getElementById('dsConfigDiscardKeepBtn')?.addEventListener('click', () => {
        dismissDatasourceDiscardBanner(true);
    });
    document.getElementById('dsConfigDiscardConfirmBtn')?.addEventListener('click', () => {
        confirmDatasourceDiscardAction();
    });

    // 全局 Key 输入与按钮事件
    const globalInput = document.getElementById('dsGlobalInput');
    globalInput?.addEventListener('input', (event) => {
        if (!dsConfigState.draft) return;
        const val = event.target.value;
        dsConfigState.draft.globalInput = val;
        if (val.trim()) {
            dsConfigState.draft.globalAction = 'set';
        } else if (dsConfigState.draft.globalAction === 'set') {
            dsConfigState.draft.globalAction = 'keep';
        }
        _dsInvalidateProbes(null);
        _dsUpdateDynamicTextOnly();
    });

    document.getElementById('dsGlobalToggleVisBtn')?.addEventListener('click', () => {
        if (!dsConfigState.draft || !globalInput) return;
        dsConfigState.draft.globalVisible = !dsConfigState.draft.globalVisible;
        globalInput.type = dsConfigState.draft.globalVisible ? 'text' : 'password';
        const btn = document.getElementById('dsGlobalToggleVisBtn');
        if (btn) {
            btn.textContent = dsConfigState.draft.globalVisible ? '隐藏' : '显示';
            btn.setAttribute('aria-pressed', dsConfigState.draft.globalVisible ? 'true' : 'false');
        }
    });

    document.getElementById('dsGlobalTestBtn')?.addEventListener('click', () => {
        runDatasourceSlotTest('global');
    });

    document.getElementById('dsGlobalEmptyBtn')?.addEventListener('click', () => {
        if (!dsConfigState.draft) return;
        dsConfigState.draft.globalAction = 'empty';
        dsConfigState.draft.globalInput = '';
        if (globalInput) globalInput.value = '';
        _dsInvalidateProbes(null);
        _dsUpdateDynamicTextOnly();
    });

    document.getElementById('dsGlobalInheritBtn')?.addEventListener('click', () => {
        if (!dsConfigState.draft) return;
        dsConfigState.draft.globalAction = 'inherit';
        dsConfigState.draft.globalInput = '';
        if (globalInput) globalInput.value = '';
        _dsInvalidateProbes(null);
        _dsUpdateDynamicTextOnly();
    });

    // 模式按钮切换
    modal.querySelectorAll('[data-ds-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
            if (!dsConfigState.draft) return;
            const nextMode = btn.getAttribute('data-ds-mode');
            if (!nextMode || nextMode === dsConfigState.draft.mode) return;
            dsConfigState.draft.mode = nextMode;
            _dsInvalidateProbes(null);
            renderDatasourceConfigModal();
        });
    });

    const probe = await probeDatasourceConfigAvailability();
    if (!probe.available) {
        return;
    }
    dsConfigState.featureEnabled = true;
    dsConfigState.overview = probe.overview;
    if (probe.overview?.datasources?.length) {
        dsConfigState.activeSourceId = probe.overview.datasources[0].source_id;
    }
    navBtn.hidden = false;
}

async function probeDatasourceConfigAvailability() {
    try {
        const response = await fetch(`${API_BASE}/v1/datasource-config`, {
            headers: { Accept: 'application/json' },
        });
        if (response.status === 404 || response.status === 403) {
            return { available: false, overview: null };
        }
        if (!response.ok) {
            return { available: false, overview: null };
        }
        return {
            available: true,
            overview: await response.json(),
        };
    } catch (_error) {
        return { available: false, overview: null };
    }
}

async function openDatasourceConfigModal() {
    const modal = document.getElementById('datasourceConfigModal');
    if (!modal) return;

    const latest = await probeDatasourceConfigAvailability();
    if (!latest.available || !latest.overview) {
        showToast('error', '无法读取数据源配置（仅限本机访问）');
        return;
    }
    dsConfigState.overview = latest.overview;
    if (
        !dsConfigState.overview.datasources.some(
            (item) => item.source_id === dsConfigState.activeSourceId
        ) &&
        dsConfigState.overview.datasources.length > 0
    ) {
        dsConfigState.activeSourceId = dsConfigState.overview.datasources[0].source_id;
    }
    const active = _dsGetActiveSource();
    dsConfigState.draft = active ? _dsCreateDraftFromSource(active) : null;
    dsConfigState.testResults = {};
    dsConfigState.testingSlots = {};
    dsConfigState.probeSeq += 1;
    dismissDatasourceDiscardBanner(false);

    renderDatasourceConfigModal();
    modal.classList.add('active');
}

function closeDatasourceConfigModal() {
    const modal = document.getElementById('datasourceConfigModal');
    if (!modal) return;
    dismissDatasourceDiscardBanner(false);
    dsConfigState.testResults = {};
    dsConfigState.testingSlots = {};
    dsConfigState.probeSeq += 1;
    modal.classList.remove('active');
    const target = dsConfigState.triggerButtonEl || document.getElementById('navDatasourceConfigBtn');
    if (target && typeof target.focus === 'function') {
        target.focus();
    }
}

function showDatasourceDiscardBanner(action) {
    const banner = document.getElementById('dsConfigDiscardBanner');
    const modal = document.getElementById('datasourceConfigModal');
    if (!banner || !modal) return;
    const activeEl = document.activeElement;
    if (activeEl && modal.contains(activeEl) && !banner.contains(activeEl)) {
        dsConfigState.lastFocusedBeforeDiscard = activeEl;
    }
    dsConfigState.pendingDiscardAction = action;
    banner.hidden = false;
    document.getElementById('dsConfigDiscardKeepBtn')?.focus();
}

function dismissDatasourceDiscardBanner(restoreFocus) {
    const banner = document.getElementById('dsConfigDiscardBanner');
    if (banner) {
        banner.hidden = true;
    }
    dsConfigState.pendingDiscardAction = null;
    if (restoreFocus && dsConfigState.lastFocusedBeforeDiscard) {
        const el = dsConfigState.lastFocusedBeforeDiscard;
        dsConfigState.lastFocusedBeforeDiscard = null;
        if (document.contains(el) && typeof el.focus === 'function') {
            el.focus();
        }
    } else {
        dsConfigState.lastFocusedBeforeDiscard = null;
    }
}

function confirmDatasourceDiscardAction() {
    const pending = dsConfigState.pendingDiscardAction;
    dismissDatasourceDiscardBanner(false);
    if (!pending || pending.type === 'close') {
        closeDatasourceConfigModal();
        return;
    }
    if (pending.type === 'switch-source') {
        dsConfigState.activeSourceId = pending.sourceId;
        const active = _dsGetActiveSource();
        dsConfigState.draft = active ? _dsCreateDraftFromSource(active) : null;
        dsConfigState.testResults = {};
        dsConfigState.testingSlots = {};
        dsConfigState.probeSeq += 1;
        renderDatasourceConfigModal();
    }
}

function requestCloseDatasourceConfigModal() {
    if (_dsIsDirty()) {
        showDatasourceDiscardBanner({ type: 'close' });
        return;
    }
    closeDatasourceConfigModal();
}

function handleDatasourceConfigEscape() {
    const banner = document.getElementById('dsConfigDiscardBanner');
    if (banner && !banner.hidden) {
        dismissDatasourceDiscardBanner(true);
        return;
    }
    requestCloseDatasourceConfigModal();
}

function switchDatasourceConfigTab(sourceId) {
    if (!sourceId || sourceId === dsConfigState.activeSourceId) return;
    if (_dsIsDirty()) {
        showDatasourceDiscardBanner({ type: 'switch-source', sourceId });
        return;
    }
    dsConfigState.activeSourceId = sourceId;
    const active = _dsGetActiveSource();
    dsConfigState.draft = active ? _dsCreateDraftFromSource(active) : null;
    dsConfigState.testResults = {};
    dsConfigState.testingSlots = {};
    dsConfigState.probeSeq += 1;
    renderDatasourceConfigModal();
}

function _dsRenderSourceTabs() {
    const container = document.getElementById('dsConfigSourceTabs');
    if (!container || !dsConfigState.overview) return;
    container.innerHTML = '';
    const dirty = _dsIsDirty();
    dsConfigState.overview.datasources.forEach((ds) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.role = 'tab';
        const isActive = ds.source_id === dsConfigState.activeSourceId;
        btn.className = `sub-tab-item${isActive ? ' active' : ''}`;
        btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
        btn.setAttribute('data-ds-source', ds.source_id);
        btn.textContent = isActive && dirty ? `${ds.display_name}（待保存）` : ds.display_name;
        btn.addEventListener('click', () => switchDatasourceConfigTab(ds.source_id));
        container.appendChild(btn);
    });
}

function _dsRenderNotices() {
    const area = document.getElementById('dsConfigNoticeArea');
    if (!area || !dsConfigState.overview) return;
    const notices = [];
    if (dsConfigState.overview.file_warning) {
        notices.push(dsConfigState.overview.file_warning);
    }
    if (dsConfigState.overview.sync_running) {
        notices.push('当前正在执行数据更新，在途的单次请求可能继续用原 Key 完成，后续请求将切换为新配置。');
    }
    if (notices.length === 0) {
        area.hidden = true;
        area.textContent = '';
        return;
    }
    area.hidden = false;
    area.textContent = notices.join(' ');
}

function _dsUpdateDynamicTextOnly() {
    const ds = _dsGetActiveSource();
    const draft = dsConfigState.draft;
    if (!ds || !draft) return;

    _dsRenderSourceTabs();

    const globalPreview = _dsComputeGlobalPreview(ds, draft);
    const statusEl = document.getElementById('dsGlobalStatus');
    if (statusEl) statusEl.textContent = globalPreview.text;

    const dirtyBadge = document.getElementById('dsGlobalDirtyBadge');
    if (dirtyBadge) dirtyBadge.hidden = !globalPreview.dirty;

    const emptyBtn = document.getElementById('dsGlobalEmptyBtn');
    if (emptyBtn) {
        emptyBtn.textContent = ds.supports_free_mode ? '切为免费模式（置空）' : '置空';
    }

    const inheritBtn = document.getElementById('dsGlobalInheritBtn');
    if (inheritBtn) {
        const canRestore = ds.global_key.override_state !== 'inherit' || draft.globalAction !== 'keep';
        inheritBtn.hidden = !canRestore;
        inheritBtn.textContent = ds.global_key.env_has_value
            ? '恢复默认（使用环境配置）'
            : '恢复默认';
    }

    // 同步更新接口摘要文案
    (ds.interfaces || []).forEach((slot) => {
        const row = document.querySelector(`[data-ds-slot="${slot.slot_key}"]`);
        if (!row) return;
        const slotDraft = draft.interfaces[slot.slot_key];
        const slotStatusEl = row.querySelector('[data-ds-slot-status]');
        if (slotStatusEl) {
            slotStatusEl.textContent = _dsComputeInterfaceStatusText(
                ds,
                slot,
                slotDraft,
                globalPreview
            );
        }
        const slotDirty = row.querySelector('[data-ds-slot-dirty]');
        if (slotDirty) {
            slotDirty.hidden = slotDraft.action === 'keep';
        }
        const slotInheritBtn = row.querySelector('[data-ds-slot-inherit]');
        if (slotInheritBtn) {
            const canRestoreSlot = slot.override_state !== 'inherit' || slotDraft.action !== 'keep';
            slotInheritBtn.hidden = !canRestoreSlot;
            slotInheritBtn.textContent = slot.env_has_value
                ? '恢复默认（使用环境配置）'
                : '恢复默认';
        }
    });

    // 同步更新各分组「已独立配置 X/Y」计数
    document.querySelectorAll('[data-ds-group-count]').forEach((badge) => {
        const groupKey = badge.getAttribute('data-ds-group-count');
        const groupSlots = (ds.interfaces || []).filter(
            (item) => (item.group_key || '') === groupKey
        );
        if (draft.mode !== 'personalized') {
            badge.hidden = true;
            return;
        }
        badge.hidden = false;
        const customCount = groupSlots.filter((item) => {
            const sd = draft.interfaces[item.slot_key];
            if (!sd) return false;
            if (sd.action === 'set') return Boolean(sd.input.trim());
            if (sd.action === 'empty') return false;
            if (sd.action === 'inherit') return Boolean(item.env_has_value);
            return (
                item.override_state === 'set' ||
                (item.override_state === 'inherit' && Boolean(item.env_has_value))
            );
        }).length;
        badge.textContent = `已独立配置 ${customCount}/${groupSlots.length}`;
    });
}

function _dsRenderAllTestResults() {
    const ds = _dsGetActiveSource();
    if (!ds) return;
    _dsRenderSingleTestResult('global', document.getElementById('dsGlobalTestResult'), '全局 API Key');
    (ds.interfaces || []).forEach((slot) => {
        const row = document.querySelector(`[data-ds-slot="${slot.slot_key}"]`);
        if (!row) return;
        _dsRenderSingleTestResult(
            slot.slot_key,
            row.querySelector('[data-ds-slot-test-result]'),
            slot.label
        );
    });
}

function _dsRenderSingleTestResult(slotKey, el, label) {
    if (!el) return;
    const res = dsConfigState.testResults[slotKey];
    if (!res) {
        el.hidden = true;
        el.textContent = '';
        el.classList.remove('is-ok', 'is-fail');
        return;
    }
    const draftTag = res.is_draft ? '[草稿]' : '[已生效]';
    const statusWord = res.ok ? '测试通过' : '测试失败';
    const scopePart = res.probe_scope ? ` · ${res.probe_scope}` : '';
    const latencyPart = typeof res.latency_ms === 'number' && res.latency_ms > 0 ? ` · ${res.latency_ms}ms` : '';
    const detailPart = res.message ? ` · ${res.message}` : '';
    el.hidden = false;
    el.classList.toggle('is-ok', Boolean(res.ok));
    el.classList.toggle('is-fail', !res.ok);
    el.textContent = `${statusWord} · ${label} ${draftTag}${scopePart}${latencyPart}${detailPart}`;
}

function renderDatasourceConfigModal() {
    const ds = _dsGetActiveSource();
    const draft = dsConfigState.draft;
    if (!ds || !draft) return;

    _dsRenderNotices();
    _dsRenderSourceTabs();

    const descEl = document.getElementById('dsSourceDesc');
    if (descEl) descEl.textContent = ds.description || '';

    const modal = document.getElementById('datasourceConfigModal');
    modal?.querySelectorAll('[data-ds-mode]').forEach((btn) => {
        const isCurrent = btn.getAttribute('data-ds-mode') === draft.mode;
        btn.classList.toggle('is-active', isCurrent);
        btn.setAttribute('aria-pressed', isCurrent ? 'true' : 'false');
    });

    const globalInput = document.getElementById('dsGlobalInput');
    if (globalInput) {
        globalInput.value = draft.globalInput;
        globalInput.type = draft.globalVisible ? 'text' : 'password';
    }
    const visBtn = document.getElementById('dsGlobalToggleVisBtn');
    if (visBtn) {
        visBtn.textContent = draft.globalVisible ? '隐藏' : '显示';
        visBtn.setAttribute('aria-pressed', draft.globalVisible ? 'true' : 'false');
    }

    const modeHint = document.getElementById('dsInterfacesModeHint');
    if (modeHint) {
        const totalSlots = (ds.interfaces || []).length;
        modeHint.textContent =
            draft.mode === 'global'
                ? `全局模式下，下方全部 ${totalSlots} 个接口共用上方全局 API Key（可展开查看接口路径或单测连通性）`
                : '按接口配置模式：可为各独立接口分别设置专用 API Key，留空将自动回退使用上方全局 API Key';
    }

    const listEl = document.getElementById('dsInterfaceList');
    if (listEl) {
        listEl.innerHTML = '';
        const globalPreview = _dsComputeGlobalPreview(ds, draft);
        const allSlots = ds.interfaces || [];
        const hasGroups = allSlots.some((slot) => Boolean(slot.group_label));

        const buildSlotRow = (slot) => {
            const slotDraft = draft.interfaces[slot.slot_key];
            const row = document.createElement('div');
            row.className = 'ds-interface-row';
            row.setAttribute('data-ds-slot', slot.slot_key);

            const summary = document.createElement('div');
            summary.className = 'ds-interface-summary';

            const info = document.createElement('div');
            info.className = 'ds-interface-info';

            const titleLine = document.createElement('div');
            titleLine.className = 'ds-interface-title-line';
            const nameSpan = document.createElement('span');
            nameSpan.className = 'ds-interface-name';
            nameSpan.textContent = slot.label;
            const dirtyPill = document.createElement('span');
            dirtyPill.className = 'ds-dirty-pill';
            dirtyPill.setAttribute('data-ds-slot-dirty', 'true');
            dirtyPill.textContent = '待保存';
            dirtyPill.hidden = slotDraft.action === 'keep';
            titleLine.appendChild(nameSpan);
            titleLine.appendChild(dirtyPill);

            info.appendChild(titleLine);

            const subtitleParts = [];
            if (slot.description) subtitleParts.push(slot.description);
            if (Array.isArray(slot.readonly_endpoints) && slot.readonly_endpoints.length > 0) {
                subtitleParts.push(slot.readonly_endpoints.join('、'));
            }
            if (subtitleParts.length > 0) {
                const subLine = document.createElement('p');
                subLine.className = 'ds-interface-subtitle';
                subLine.textContent = subtitleParts.join(' · ');
                info.appendChild(subLine);
            }

            const statusLine = document.createElement('p');
            statusLine.className = 'ds-status-line';
            statusLine.setAttribute('data-ds-slot-status', 'true');
            statusLine.textContent = _dsComputeInterfaceStatusText(
                ds,
                slot,
                slotDraft,
                globalPreview
            );

            info.appendChild(statusLine);

            const actions = document.createElement('div');
            actions.className = 'ds-interface-actions';

            const testBtn = document.createElement('button');
            testBtn.type = 'button';
            testBtn.className = 'ds-slot-mini-btn';
            testBtn.setAttribute('data-ds-slot-test', 'true');
            testBtn.textContent = dsConfigState.testingSlots[slot.slot_key] ? '测试中...' : '测试';
            testBtn.disabled = Boolean(dsConfigState.testingSlots[slot.slot_key]);
            testBtn.addEventListener('click', () => runDatasourceSlotTest(slot.slot_key));

            const toggleBtn = document.createElement('button');
            toggleBtn.type = 'button';
            toggleBtn.className = 'ds-slot-mini-btn';
            toggleBtn.setAttribute('data-ds-slot-toggle', 'true');
            toggleBtn.setAttribute('aria-expanded', slotDraft.expanded ? 'true' : 'false');
            toggleBtn.textContent = slotDraft.expanded
                ? '收起'
                : draft.mode === 'personalized'
                    ? '配置'
                    : '详情';
            toggleBtn.addEventListener('click', () => {
                slotDraft.expanded = !slotDraft.expanded;
                renderDatasourceConfigModal();
            });

            actions.appendChild(testBtn);
            actions.appendChild(toggleBtn);
            summary.appendChild(info);
            summary.appendChild(actions);
            row.appendChild(summary);

            // 展开详情区
            const detail = document.createElement('div');
            detail.className = 'ds-interface-detail';
            detail.setAttribute('data-ds-slot-detail', 'true');
            detail.hidden = !slotDraft.expanded;

            if (draft.mode === 'personalized') {
                const inputRow = document.createElement('div');
                inputRow.className = 'ds-input-row';

                const secretField = document.createElement('div');
                secretField.className = 'ds-secret-field';

                const input = document.createElement('input');
                input.type = slotDraft.visible ? 'text' : 'password';
                input.className = 'form-input ds-secret-input';
                input.autocomplete = 'off';
                input.spellcheck = false;
                input.placeholder = '输入本接口专用 API Key（留空自动回退使用全局 API Key）';
                input.value = slotDraft.input;
                input.setAttribute('data-ds-slot-input', 'true');
                input.addEventListener('input', (event) => {
                    const val = event.target.value;
                    slotDraft.input = val;
                    if (val.trim()) {
                        slotDraft.action = 'set';
                    } else if (slotDraft.action === 'set') {
                        slotDraft.action = 'keep';
                    }
                    _dsInvalidateProbes(slot.slot_key);
                    _dsUpdateDynamicTextOnly();
                });

                const slotVisBtn = document.createElement('button');
                slotVisBtn.type = 'button';
                slotVisBtn.className = 'ds-vis-btn';
                slotVisBtn.setAttribute('data-ds-slot-vis', 'true');
                slotVisBtn.textContent = slotDraft.visible ? '隐藏' : '显示';
                slotVisBtn.addEventListener('click', () => {
                    slotDraft.visible = !slotDraft.visible;
                    input.type = slotDraft.visible ? 'text' : 'password';
                    slotVisBtn.textContent = slotDraft.visible ? '隐藏' : '显示';
                });

                secretField.appendChild(input);
                secretField.appendChild(slotVisBtn);
                inputRow.appendChild(secretField);
                detail.appendChild(inputRow);

                const quickActions = document.createElement('div');
                quickActions.className = 'ds-slot-quick-actions';

                const useGlobalBtn = document.createElement('button');
                useGlobalBtn.type = 'button';
                useGlobalBtn.className = 'ds-link-btn';
                useGlobalBtn.setAttribute('data-ds-slot-empty', 'true');
                useGlobalBtn.textContent = '改用全局 Key';
                useGlobalBtn.addEventListener('click', () => {
                    slotDraft.action = 'empty';
                    slotDraft.input = '';
                    input.value = '';
                    _dsInvalidateProbes(slot.slot_key);
                    _dsUpdateDynamicTextOnly();
                });

                const restoreBtn = document.createElement('button');
                restoreBtn.type = 'button';
                restoreBtn.className = 'ds-link-btn';
                restoreBtn.setAttribute('data-ds-slot-inherit', 'true');
                const canRestoreSlot = slot.override_state !== 'inherit' || slotDraft.action !== 'keep';
                restoreBtn.hidden = !canRestoreSlot;
                restoreBtn.textContent = slot.env_has_value
                    ? '恢复默认（使用环境配置）'
                    : '恢复默认';
                restoreBtn.addEventListener('click', () => {
                    slotDraft.action = 'inherit';
                    slotDraft.input = '';
                    input.value = '';
                    _dsInvalidateProbes(slot.slot_key);
                    _dsUpdateDynamicTextOnly();
                });

                quickActions.appendChild(useGlobalBtn);
                quickActions.appendChild(restoreBtn);
                detail.appendChild(quickActions);
            }

            if (Array.isArray(slot.readonly_endpoints) && slot.readonly_endpoints.length > 0) {
                const epEl = document.createElement('p');
                epEl.className = 'ds-readonly-endpoints';
                epEl.setAttribute('data-ds-slot-endpoints', 'true');
                epEl.textContent = `只读接口路径：${slot.readonly_endpoints.join('、')}`;
                detail.appendChild(epEl);
            }

            row.appendChild(detail);

            const testResEl = document.createElement('div');
            testResEl.className = 'ds-test-result';
            testResEl.setAttribute('data-ds-slot-test-result', 'true');
            testResEl.setAttribute('role', 'status');
            testResEl.setAttribute('aria-live', 'polite');
            testResEl.hidden = true;
            row.appendChild(testResEl);

            return row;
        };

        if (hasGroups) {
            const grouped = [];
            const groupMap = new Map();
            allSlots.forEach((slot) => {
                const gKey = slot.group_key || '_other';
                const gLabel = slot.group_label || '其他接口';
                if (!groupMap.has(gKey)) {
                    const entry = { key: gKey, label: gLabel, slots: [] };
                    groupMap.set(gKey, entry);
                    grouped.push(entry);
                }
                groupMap.get(gKey).slots.push(slot);
            });

            grouped.forEach((group) => {
                const groupEl = document.createElement('div');
                groupEl.className = 'ds-interface-group';
                groupEl.setAttribute('data-ds-group', group.key);

                const headEl = document.createElement('div');
                headEl.className = 'ds-interface-group-head';

                const titleEl = document.createElement('span');
                titleEl.className = 'ds-interface-group-title';
                titleEl.textContent = `${group.label}（${group.slots.length} 个接口）`;

                const countEl = document.createElement('span');
                countEl.className = 'ds-interface-group-count';
                countEl.setAttribute('data-ds-group-count', group.key);
                countEl.hidden = draft.mode !== 'personalized';

                headEl.appendChild(titleEl);
                headEl.appendChild(countEl);
                groupEl.appendChild(headEl);

                const groupListEl = document.createElement('div');
                groupListEl.className = 'ds-interface-group-list';
                group.slots.forEach((slot) => {
                    groupListEl.appendChild(buildSlotRow(slot));
                });
                groupEl.appendChild(groupListEl);
                listEl.appendChild(groupEl);
            });
        } else {
            allSlots.forEach((slot) => {
                listEl.appendChild(buildSlotRow(slot));
            });
        }
    }

    _dsUpdateDynamicTextOnly();
    _dsRenderAllTestResults();
}

async function runDatasourceSlotTest(targetSlot) {
    const ds = _dsGetActiveSource();
    if (!ds || !dsConfigState.draft) return;
    const sourceId = ds.source_id;
    const reqSeq = ++dsConfigState.probeSeq;

    dsConfigState.testingSlots[targetSlot] = true;
    const globalBtn = document.getElementById('dsGlobalTestBtn');
    if (targetSlot === 'global' && globalBtn) {
        globalBtn.disabled = true;
        globalBtn.textContent = '测试中...';
    } else {
        const slotBtn = document.querySelector(`[data-ds-slot="${targetSlot}"] [data-ds-slot-test]`);
        if (slotBtn) {
            slotBtn.disabled = true;
            slotBtn.textContent = '测试中...';
        }
    }

    try {
        const response = await fetch(`${API_BASE}/v1/datasource-config/${sourceId}/test`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
                target_slot: targetSlot,
                draft: _dsBuildDraftPayload(),
            }),
        });
        const data = await response.json();
        // 丢弃过期或切换数据源后的迟到响应
        if (reqSeq !== dsConfigState.probeSeq || dsConfigState.activeSourceId !== sourceId) {
            return;
        }
        if (!response.ok) {
            const msg =
                (data?.detail && typeof data.detail === 'object' ? data.detail.message : data?.detail) ||
                '测试连接请求失败';
            dsConfigState.testResults[targetSlot] = {
                ok: false,
                is_draft: _dsIsDirty(),
                probe_scope: '',
                latency_ms: 0,
                message: msg,
            };
        } else {
            dsConfigState.testResults[targetSlot] = data;
        }
        _dsRenderAllTestResults();
    } catch (_error) {
        if (reqSeq !== dsConfigState.probeSeq || dsConfigState.activeSourceId !== sourceId) {
            return;
        }
        dsConfigState.testResults[targetSlot] = {
            ok: false,
            is_draft: _dsIsDirty(),
            probe_scope: '',
            latency_ms: 0,
            message: '测试连接网络异常',
        };
        _dsRenderAllTestResults();
    } finally {
        delete dsConfigState.testingSlots[targetSlot];
        if (targetSlot === 'global' && globalBtn) {
            globalBtn.disabled = false;
            globalBtn.textContent = '测试连接';
        } else {
            const slotBtn = document.querySelector(`[data-ds-slot="${targetSlot}"] [data-ds-slot-test]`);
            if (slotBtn) {
                slotBtn.disabled = false;
                slotBtn.textContent = '测试';
            }
        }
    }
}

async function saveDatasourceConfig() {
    const ds = _dsGetActiveSource();
    if (!ds || !dsConfigState.draft || dsConfigState.saving) return;

    const saveBtn = document.getElementById('dsConfigSaveBtn');
    dsConfigState.saving = true;
    if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.classList.add('is-loading');
    }

    try {
        const response = await fetch(`${API_BASE}/v1/datasource-config/${ds.source_id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify(_dsBuildDraftPayload()),
        });
        const data = await response.json();
        if (!response.ok) {
            const msg =
                (data?.detail && typeof data.detail === 'object' ? data.detail.message : data?.detail) ||
                '保存配置失败';
            showToast('error', msg);
            return;
        }

        // 保存成功：用服务端脱敏视图刷新状态、清空所有输入明文并保持弹窗展示最新掩码
        if (dsConfigState.overview && Array.isArray(dsConfigState.overview.datasources) && data.datasource) {
            dsConfigState.overview.datasources = dsConfigState.overview.datasources.map((item) =>
                item.source_id === ds.source_id ? data.datasource : item
            );
            dsConfigState.overview.config_version = data.config_version;
            dsConfigState.overview.sync_running = Boolean(data.sync_running);
            dsConfigState.overview.file_warning = null;
        }
        const updated = _dsGetActiveSource();
        dsConfigState.draft = updated ? _dsCreateDraftFromSource(updated) : null;
        dsConfigState.testResults = {};
        dsConfigState.probeSeq += 1;
        dismissDatasourceDiscardBanner(false);
        renderDatasourceConfigModal();
        showToast('success', data.message || '配置已保存并生效');
    } catch (_error) {
        showToast('error', '保存配置失败，请重试');
    } finally {
        dsConfigState.saving = false;
        if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.classList.remove('is-loading');
        }
    }
}
