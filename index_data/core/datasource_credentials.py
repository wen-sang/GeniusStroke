"""数据源 API Key 凭据注册、本地原子持久化、进程内存缓存与脱敏中心。"""
from __future__ import annotations

import copy
import datetime
import hashlib
import json
import os
import tempfile
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Iterable

from config import settings
from config.constants import DataInterface, DataSource
from config.lixinren_endpoints import (
    LIXINREN_ENDPOINT_CN_COMPANY_CATALOG,
    LIXINREN_ENDPOINT_CN_COMPANY_DAILY_BAR,
    LIXINREN_ENDPOINT_CN_COMPANY_FUNDAMENTAL_NON_FINANCIAL,
    LIXINREN_ENDPOINT_CN_FUND_CATALOG,
    LIXINREN_ENDPOINT_CN_FUND_DAILY_BAR,
    LIXINREN_ENDPOINT_CN_FUND_NET_VALUE,
    LIXINREN_ENDPOINT_CN_FUND_TOTAL_NET_VALUE,
    LIXINREN_ENDPOINT_CN_INDEX_CATALOG,
    LIXINREN_ENDPOINT_CN_INDEX_DAILY_BAR,
    LIXINREN_ENDPOINT_CN_INDEX_FUNDAMENTAL,
    LIXINREN_ENDPOINT_HK_INDEX_CATALOG,
    LIXINREN_ENDPOINT_HK_INDEX_DAILY_BAR,
    LIXINREN_ENDPOINT_HK_INDEX_FUNDAMENTAL,
)
from utils.logger import logger

CREDENTIAL_SCHEMA_VERSION = 1
CREDENTIAL_MODE_GLOBAL = "global"
CREDENTIAL_MODE_PERSONALIZED = "personalized"
VALID_MODES = (CREDENTIAL_MODE_GLOBAL, CREDENTIAL_MODE_PERSONALIZED)

SLOT_STATE_INHERIT = "inherit"
SLOT_STATE_SET = "set"
SLOT_STATE_EMPTY = "empty"
VALID_SLOT_STATES = (SLOT_STATE_INHERIT, SLOT_STATE_SET, SLOT_STATE_EMPTY)

ACTION_KEEP = "keep"
ACTION_SET = "set"
ACTION_EMPTY = "empty"
ACTION_INHERIT = "inherit"
VALID_ACTIONS = (ACTION_KEEP, ACTION_SET, ACTION_EMPTY, ACTION_INHERIT)

MAX_CREDENTIAL_LENGTH = 512


class DatasourceConfigValidationError(ValueError):
    """数据源凭据配置输入校验错误（错误信息绝不包含明文密钥）。"""

    def __init__(self, error_code: str, field: str, message: str) -> None:
        super().__init__(message)
        self.error_code = error_code
        self.field = field
        self.message = message

    def to_detail(self) -> dict[str, str]:
        return {
            "error_code": self.error_code,
            "field": self.field,
            "message": self.message,
        }


@dataclass(frozen=True)
class SlotSpec:
    slot_key: str
    label: str
    description: str
    env_var: str | None
    token_slot_name: str
    requires_key: bool
    readonly_endpoints: tuple[str, ...] = ()
    group_key: str = ""
    group_label: str = ""


# 旧版 4 个理杏仁大类槽位 -> 13 个细粒度独立接口槽位（用于无损兼容 v2.23.0 已落盘配置与旧调用别名）
LIXINREN_LEGACY_SLOT_EXPANSION: dict[str, tuple[str, ...]] = {
    DataInterface.DAILY_BAR: (
        LIXINREN_ENDPOINT_CN_INDEX_DAILY_BAR,
        LIXINREN_ENDPOINT_CN_FUND_DAILY_BAR,
        LIXINREN_ENDPOINT_CN_COMPANY_DAILY_BAR,
        LIXINREN_ENDPOINT_HK_INDEX_DAILY_BAR,
    ),
    DataInterface.FUNDAMENTAL: (
        LIXINREN_ENDPOINT_CN_INDEX_FUNDAMENTAL,
        LIXINREN_ENDPOINT_HK_INDEX_FUNDAMENTAL,
        LIXINREN_ENDPOINT_CN_COMPANY_FUNDAMENTAL_NON_FINANCIAL,
    ),
    DataInterface.NET_VALUE: (
        LIXINREN_ENDPOINT_CN_FUND_NET_VALUE,
        LIXINREN_ENDPOINT_CN_FUND_TOTAL_NET_VALUE,
    ),
    "asset_catalog": (
        LIXINREN_ENDPOINT_CN_INDEX_CATALOG,
        LIXINREN_ENDPOINT_CN_FUND_CATALOG,
        LIXINREN_ENDPOINT_CN_COMPANY_CATALOG,
        LIXINREN_ENDPOINT_HK_INDEX_CATALOG,
    ),
}

LIXINREN_LEGACY_SLOT_DEFAULT_TARGET: dict[str, str] = {
    legacy_key: children[0]
    for legacy_key, children in LIXINREN_LEGACY_SLOT_EXPANSION.items()
}


@dataclass(frozen=True)
class DatasourceSpec:
    source_id: str
    display_name: str
    description: str
    supports_free_mode: bool
    mode_env_var: str | None
    global_slot: SlotSpec
    interface_slots: tuple[SlotSpec, ...]

    def get_interface_slot(self, slot_key: str) -> SlotSpec | None:
        for slot in self.interface_slots:
            if slot.slot_key == slot_key:
                return slot
        return None


@dataclass(frozen=True)
class ResolvedCredential:
    source_id: str
    interface_type: str
    mode: str
    token_slot_name: str
    token_value: str
    effective_source: str
    fingerprint: str


DATASOURCE_DEFINITIONS: tuple[DatasourceSpec, ...] = (
    DatasourceSpec(
        source_id=DataSource.LIXINREN,
        display_name="理杏仁",
        description="用于指数/基金/股票日线、基本面、基金净值与外部标的目录同步",
        supports_free_mode=False,
        mode_env_var="LIXINREN_MODE",
        global_slot=SlotSpec(
            slot_key="global",
            label="全局 API Key",
            description="理杏仁所有接口默认共用的 API Token",
            env_var="LIXINREN_TOKEN",
            token_slot_name="LIXINREN_TOKEN",
            requires_key=True,
        ),
        interface_slots=(
            SlotSpec(
                slot_key=LIXINREN_ENDPOINT_CN_INDEX_DAILY_BAR,
                label="A 股指数日线行情",
                description="A 股指数历史日线 K 线（如沪深300、中证500 等）",
                env_var="LIXINREN_TOKEN_DAILY_BAR",
                token_slot_name="LIXINREN_TOKEN_CN_INDEX_DAILY_BAR",
                requires_key=True,
                readonly_endpoints=("cn/index/candlestick",),
                group_key=DataInterface.DAILY_BAR,
                group_label="日线行情",
            ),
            SlotSpec(
                slot_key=LIXINREN_ENDPOINT_CN_FUND_DAILY_BAR,
                label="A 股基金日线行情",
                description="场内 ETF / LOF / 基金历史日线 K 线",
                env_var="LIXINREN_TOKEN_DAILY_BAR",
                token_slot_name="LIXINREN_TOKEN_CN_FUND_DAILY_BAR",
                requires_key=True,
                readonly_endpoints=("cn/fund/candlestick",),
                group_key=DataInterface.DAILY_BAR,
                group_label="日线行情",
            ),
            SlotSpec(
                slot_key=LIXINREN_ENDPOINT_CN_COMPANY_DAILY_BAR,
                label="A 股股票日线行情",
                description="沪深京 A 股个股历史日线 K 线（除权/复权）",
                env_var="LIXINREN_TOKEN_DAILY_BAR",
                token_slot_name="LIXINREN_TOKEN_CN_COMPANY_DAILY_BAR",
                requires_key=True,
                readonly_endpoints=("cn/company/candlestick",),
                group_key=DataInterface.DAILY_BAR,
                group_label="日线行情",
            ),
            SlotSpec(
                slot_key=LIXINREN_ENDPOINT_HK_INDEX_DAILY_BAR,
                label="港股指数日线行情",
                description="恒生指数、恒生科技等港股指数历史日线 K 线",
                env_var="LIXINREN_TOKEN_DAILY_BAR",
                token_slot_name="LIXINREN_TOKEN_HK_INDEX_DAILY_BAR",
                requires_key=True,
                readonly_endpoints=("hk/index/candlestick",),
                group_key=DataInterface.DAILY_BAR,
                group_label="日线行情",
            ),
            SlotSpec(
                slot_key=LIXINREN_ENDPOINT_CN_INDEX_FUNDAMENTAL,
                label="A 股指数基本面",
                description="A 股指数 PE / PB / 股息率等估值指标",
                env_var="LIXINREN_TOKEN_FUNDAMENTAL",
                token_slot_name="LIXINREN_TOKEN_CN_INDEX_FUNDAMENTAL",
                requires_key=True,
                readonly_endpoints=("cn/index/fundamental",),
                group_key=DataInterface.FUNDAMENTAL,
                group_label="估值基本面",
            ),
            SlotSpec(
                slot_key=LIXINREN_ENDPOINT_HK_INDEX_FUNDAMENTAL,
                label="港股指数基本面",
                description="港股指数 PE / PB / 股息率等估值指标",
                env_var="LIXINREN_TOKEN_FUNDAMENTAL",
                token_slot_name="LIXINREN_TOKEN_HK_INDEX_FUNDAMENTAL",
                requires_key=True,
                readonly_endpoints=("hk/index/fundamental",),
                group_key=DataInterface.FUNDAMENTAL,
                group_label="估值基本面",
            ),
            SlotSpec(
                slot_key=LIXINREN_ENDPOINT_CN_COMPANY_FUNDAMENTAL_NON_FINANCIAL,
                label="A 股股票基本面（非金融）",
                description="A 股非金融公司 PE-TTM / PB 等估值指标",
                env_var="LIXINREN_TOKEN_FUNDAMENTAL",
                token_slot_name="LIXINREN_TOKEN_CN_COMPANY_FUNDAMENTAL_NON_FINANCIAL",
                requires_key=True,
                readonly_endpoints=("cn/company/fundamental/non_financial",),
                group_key=DataInterface.FUNDAMENTAL,
                group_label="估值基本面",
            ),
            SlotSpec(
                slot_key=LIXINREN_ENDPOINT_CN_FUND_NET_VALUE,
                label="A 股基金单位净值",
                description="基金每日单位净值采集",
                env_var="LIXINREN_TOKEN_NET_VALUE",
                token_slot_name="LIXINREN_TOKEN_CN_FUND_NET_VALUE",
                requires_key=True,
                readonly_endpoints=("cn/fund/net-value",),
                group_key=DataInterface.NET_VALUE,
                group_label="基金净值",
            ),
            SlotSpec(
                slot_key=LIXINREN_ENDPOINT_CN_FUND_TOTAL_NET_VALUE,
                label="A 股基金累计净值",
                description="基金每日累计净值采集",
                env_var="LIXINREN_TOKEN_NET_VALUE",
                token_slot_name="LIXINREN_TOKEN_CN_FUND_TOTAL_NET_VALUE",
                requires_key=True,
                readonly_endpoints=("cn/fund/total-net-value",),
                group_key=DataInterface.NET_VALUE,
                group_label="基金净值",
            ),
            SlotSpec(
                slot_key=LIXINREN_ENDPOINT_CN_INDEX_CATALOG,
                label="A 股指数标的目录",
                description="同步 A 股指数列表（用于搜索与自动补全）",
                env_var=None,
                token_slot_name="LIXINREN_TOKEN_CN_INDEX_CATALOG",
                requires_key=True,
                readonly_endpoints=("cn/index",),
                group_key="asset_catalog",
                group_label="标的目录同步",
            ),
            SlotSpec(
                slot_key=LIXINREN_ENDPOINT_CN_FUND_CATALOG,
                label="A 股基金标的目录",
                description="同步 A 股基金列表（用于搜索与自动补全）",
                env_var=None,
                token_slot_name="LIXINREN_TOKEN_CN_FUND_CATALOG",
                requires_key=True,
                readonly_endpoints=("cn/fund",),
                group_key="asset_catalog",
                group_label="标的目录同步",
            ),
            SlotSpec(
                slot_key=LIXINREN_ENDPOINT_CN_COMPANY_CATALOG,
                label="A 股股票标的目录",
                description="同步 A 股股票列表（用于搜索与自动补全）",
                env_var=None,
                token_slot_name="LIXINREN_TOKEN_CN_COMPANY_CATALOG",
                requires_key=True,
                readonly_endpoints=("cn/company",),
                group_key="asset_catalog",
                group_label="标的目录同步",
            ),
            SlotSpec(
                slot_key=LIXINREN_ENDPOINT_HK_INDEX_CATALOG,
                label="港股指数标的目录",
                description="同步港股指数列表（用于搜索与自动补全）",
                env_var=None,
                token_slot_name="LIXINREN_TOKEN_HK_INDEX_CATALOG",
                requires_key=True,
                readonly_endpoints=("hk/index",),
                group_key="asset_catalog",
                group_label="标的目录同步",
            ),
        ),
    ),
    DatasourceSpec(
        source_id=DataSource.TICKFLOW,
        display_name="TickFlow",
        description="用于 A 股日线、持仓实时行情、历史缺口补采与交易所标的目录同步",
        supports_free_mode=True,
        mode_env_var=None,
        global_slot=SlotSpec(
            slot_key="global",
            label="全局 API Key",
            description="留空或置空时自动使用 TickFlow 匿名免费模式（实时行情除外）",
            env_var="TICKFLOW_API_KEY",
            token_slot_name="TICKFLOW_API_KEY",
            requires_key=False,
        ),
        interface_slots=(
            SlotSpec(
                slot_key=DataInterface.DAILY_BAR,
                label="日线行情",
                description="A股/ETF 历史日线 K 线采集",
                env_var=None,
                token_slot_name="TICKFLOW_API_KEY_DAILY_BAR",
                requires_key=False,
                readonly_endpoints=("klines.get(period=1d)",),
            ),
            SlotSpec(
                slot_key="realtime",
                label="持仓实时行情",
                description="持仓页实时报价刷新（免费模式不支持）",
                env_var=None,
                token_slot_name="TICKFLOW_API_KEY_REALTIME",
                requires_key=True,
                readonly_endpoints=("quotes.get",),
            ),
            SlotSpec(
                slot_key="gap_fill",
                label="历史缺口补采",
                description="历史交易日缺口回补、历史发现与审计",
                env_var=None,
                token_slot_name="TICKFLOW_API_KEY_GAP_FILL",
                requires_key=False,
                readonly_endpoints=("klines.get(gap_fill)",),
            ),
            SlotSpec(
                slot_key="asset_catalog",
                label="标的目录同步",
                description="交易所标的清单拉取（SH/SZ/BJ/HK）",
                env_var=None,
                token_slot_name="TICKFLOW_API_KEY_ASSET_CATALOG",
                requires_key=False,
                readonly_endpoints=("exchanges.get_instruments",),
            ),
        ),
    ),
)

DATASOURCE_SPEC_MAP: dict[str, DatasourceSpec] = {
    spec.source_id: spec for spec in DATASOURCE_DEFINITIONS
}


def mask_secret(value: str | None) -> str:
    """将敏感密钥转为脱敏掩码。"""
    text = (value or "").strip()
    if not text:
        return ""
    if len(text) <= 8:
        return "****"
    if len(text) <= 12:
        return f"{text[:2]}****{text[-2:]}"
    return f"{text[:4]}****{text[-4:]}"


def key_fingerprint(value: str | None) -> str:
    """生成不可逆密钥指纹（空值返回 free，非空返回 key:<sha256前12位>）。"""
    text = (value or "").strip()
    if not text:
        return "free"
    digest = hashlib.sha256(text.encode("utf-8")).hexdigest()[:12]
    return f"key:{digest}"


def _read_env_stripped(env_var: str | None) -> str:
    if not env_var:
        return ""
    raw = os.getenv(env_var)
    return raw.strip() if raw is not None else ""


def _validate_secret_value(value: Any, field: str) -> str:
    if not isinstance(value, str):
        raise DatasourceConfigValidationError(
            "INVALID_CREDENTIAL_VALUE",
            field,
            "API Key 必须为非空字符串",
        )
    # 先校验原始字符串中的控制字符（如换行/回车/空字节），避免 strip 吞掉末尾换行
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in value):
        raise DatasourceConfigValidationError(
            "INVALID_CREDENTIAL_VALUE",
            field,
            "API Key 不能包含换行符或控制字符",
        )
    cleaned = value.strip()
    if not cleaned:
        raise DatasourceConfigValidationError(
            "EMPTY_CREDENTIAL_VALUE",
            field,
            "设置 API Key 时不能为空",
        )
    if len(cleaned) > MAX_CREDENTIAL_LENGTH:
        raise DatasourceConfigValidationError(
            "CREDENTIAL_TOO_LONG",
            field,
            f"API Key 长度不能超过 {MAX_CREDENTIAL_LENGTH} 个字符",
        )
    return cleaned


def _empty_file_config() -> dict[str, Any]:
    return {
        "schema_version": CREDENTIAL_SCHEMA_VERSION,
        "updated_at": None,
        "datasources": {},
    }


def _normalize_slot_entry(raw: Any) -> dict[str, str]:
    if not isinstance(raw, dict):
        return {"state": SLOT_STATE_INHERIT, "value": ""}
    state = str(raw.get("state") or SLOT_STATE_INHERIT).strip().lower()
    if state not in VALID_SLOT_STATES:
        return {"state": SLOT_STATE_INHERIT, "value": ""}
    if state == SLOT_STATE_SET:
        val = str(raw.get("value") or "").strip()
        if not val:
            return {"state": SLOT_STATE_INHERIT, "value": ""}
        return {"state": SLOT_STATE_SET, "value": val}
    return {"state": state, "value": ""}


def _apply_slot_action(
    existing: dict[str, str],
    action_payload: Any,
    *,
    field: str,
) -> dict[str, str]:
    if action_payload is None:
        return dict(existing)
    if not isinstance(action_payload, dict):
        raise DatasourceConfigValidationError(
            "INVALID_SLOT_ACTION",
            field,
            "槽位配置格式非法",
        )
    action = str(action_payload.get("action") or "").strip().lower()
    if action not in VALID_ACTIONS:
        raise DatasourceConfigValidationError(
            "INVALID_SLOT_ACTION",
            field,
            "槽位操作仅允许 keep、set、empty 或 inherit",
        )
    if action == ACTION_KEEP:
        return dict(existing)
    if action == ACTION_EMPTY:
        return {"state": SLOT_STATE_EMPTY, "value": ""}
    if action == ACTION_INHERIT:
        return {"state": SLOT_STATE_INHERIT, "value": ""}
    validated_val = _validate_secret_value(action_payload.get("value"), field)
    return {"state": SLOT_STATE_SET, "value": validated_val}


class DatasourceCredentialStore:
    """数据源 API Key 凭据存储与进程内存缓存。"""

    def __init__(self, file_path: Path | None = None) -> None:
        self._lock = threading.RLock()
        self._file_path: Path = Path(file_path) if file_path is not None else settings.DATASOURCE_CREDENTIALS_FILE
        self._file_loaded: bool = False
        self._file_config: dict[str, Any] = _empty_file_config()
        self._file_warning: str | None = None
        self._version: int = 0
        self._invalidation_hooks: list[Callable[[], None]] = []

    @property
    def file_path(self) -> Path:
        with self._lock:
            return self._file_path

    @property
    def version(self) -> int:
        with self._lock:
            return self._version

    def set_file_path(self, path: Path | str) -> None:
        """切换凭据文件路径并重置内存缓存（仅用于测试隔离）。"""
        with self._lock:
            self._file_path = Path(path)
            self._file_loaded = False
            self._file_config = _empty_file_config()
            self._file_warning = None

    def reload(self) -> None:
        """显式从磁盘重新加载凭据文件。"""
        with self._lock:
            self._file_loaded = False
            self._load_from_disk_locked()

    def register_invalidation_hook(self, callback: Callable[[], None]) -> None:
        """注册配置保存成功后的失效回调（例如清理适配器缓存）。"""
        with self._lock:
            if callback not in self._invalidation_hooks:
                self._invalidation_hooks.append(callback)

    def _load_from_disk_locked(self) -> None:
        if self._file_loaded:
            return
        self._file_loaded = True
        self._file_warning = None
        if not self._file_path.exists():
            self._file_config = _empty_file_config()
            return
        try:
            raw_text = self._file_path.read_text(encoding="utf-8")
            parsed = json.loads(raw_text)
            if not isinstance(parsed, dict):
                raise ValueError("top-level JSON must be an object")
            raw_datasources = parsed.get("datasources")
            if raw_datasources is None:
                raw_datasources = {}
            if not isinstance(raw_datasources, dict):
                raise ValueError("datasources field must be an object")
            normalized = _empty_file_config()
            normalized["updated_at"] = parsed.get("updated_at")
            for source_id, src_data in raw_datasources.items():
                if source_id not in DATASOURCE_SPEC_MAP or not isinstance(src_data, dict):
                    continue
                src_entry: dict[str, Any] = {}
                mode_val = src_data.get("mode")
                if isinstance(mode_val, str) and mode_val.strip().lower() in VALID_MODES:
                    src_entry["mode"] = mode_val.strip().lower()
                src_entry["global_key"] = _normalize_slot_entry(src_data.get("global_key"))
                raw_ifaces = src_data.get("interfaces")
                iface_entries: dict[str, dict[str, str]] = {}
                if isinstance(raw_ifaces, dict):
                    spec = DATASOURCE_SPEC_MAP[source_id]
                    # 兼容 v2.23.0 已落盘的理杏仁 4 槽位旧配置：先展开旧大类键，再由显式细粒度键覆盖
                    if source_id == DataSource.LIXINREN:
                        for legacy_key, child_keys in LIXINREN_LEGACY_SLOT_EXPANSION.items():
                            if legacy_key in raw_ifaces:
                                normalized_legacy = _normalize_slot_entry(raw_ifaces[legacy_key])
                                for child_key in child_keys:
                                    iface_entries[child_key] = dict(normalized_legacy)
                    for iface_spec in spec.interface_slots:
                        if iface_spec.slot_key in raw_ifaces:
                            iface_entries[iface_spec.slot_key] = _normalize_slot_entry(
                                raw_ifaces[iface_spec.slot_key]
                            )
                src_entry["interfaces"] = iface_entries
                normalized["datasources"][source_id] = src_entry
            self._file_config = normalized
        except Exception:
            logger.error(
                "读取本地数据源凭据文件失败（JSON 结构损坏或不可读），已回退使用环境变量配置"
            )
            self._file_config = _empty_file_config()
            self._file_warning = (
                "本地凭据配置文件内容损坏，当前已自动回退环境变量配置；重新保存任意数据源配置将自动修复文件。"
            )

    def _get_spec(self, source_id: str) -> DatasourceSpec:
        normalized = str(source_id or "").strip().lower()
        spec = DATASOURCE_SPEC_MAP.get(normalized)
        if spec is None:
            raise DatasourceConfigValidationError(
                "UNKNOWN_DATASOURCE",
                "source_id",
                f"不支持的数据源: {source_id}",
            )
        return spec

    def _get_source_config_locked(self, source_id: str) -> dict[str, Any]:
        self._load_from_disk_locked()
        raw = self._file_config.get("datasources", {}).get(source_id)
        if not isinstance(raw, dict):
            return {
                "global_key": {"state": SLOT_STATE_INHERIT, "value": ""},
                "interfaces": {},
            }
        return raw

    @staticmethod
    def _resolve_mode(spec: DatasourceSpec, source_cfg: dict[str, Any]) -> tuple[str, str]:
        ui_mode = source_cfg.get("mode")
        if isinstance(ui_mode, str) and ui_mode in VALID_MODES:
            return ui_mode, "ui"
        if spec.mode_env_var:
            env_mode = _read_env_stripped(spec.mode_env_var).lower()
            if env_mode:
                if env_mode not in VALID_MODES:
                    raise ValueError(
                        f"{spec.mode_env_var} 配置非法，仅允许 global 或 personalized"
                    )
                return env_mode, "env"
        return CREDENTIAL_MODE_GLOBAL, "default"

    @staticmethod
    def _resolve_raw_slot(
        slot_entry: dict[str, str],
        slot_spec: SlotSpec,
    ) -> tuple[str, str]:
        state = slot_entry.get("state", SLOT_STATE_INHERIT)
        if state == SLOT_STATE_SET:
            val = slot_entry.get("value", "").strip()
            return (val, "ui") if val else ("", "none")
        if state == SLOT_STATE_EMPTY:
            return "", "none"
        env_val = _read_env_stripped(slot_spec.env_var)
        return (env_val, "env") if env_val else ("", "none")

    def _resolve_from_source_cfg(
        self,
        spec: DatasourceSpec,
        source_cfg: dict[str, Any],
        interface_type: str,
        *,
        required: bool = False,
    ) -> ResolvedCredential:
        mode, _ = self._resolve_mode(spec, source_cfg)
        global_entry = _normalize_slot_entry(source_cfg.get("global_key"))
        global_val, global_source = self._resolve_raw_slot(global_entry, spec.global_slot)

        if interface_type == "global":
            token_slot_name = spec.global_slot.token_slot_name
            token_value = global_val
            effective_source = global_source
        else:
            effective_slot_key = interface_type
            if (
                spec.source_id == DataSource.LIXINREN
                and effective_slot_key in LIXINREN_LEGACY_SLOT_DEFAULT_TARGET
            ):
                effective_slot_key = LIXINREN_LEGACY_SLOT_DEFAULT_TARGET[effective_slot_key]
            iface_spec = spec.get_interface_slot(effective_slot_key)
            if iface_spec is None:
                raise DatasourceConfigValidationError(
                    "UNKNOWN_INTERFACE_SLOT",
                    "target_slot",
                    f"数据源 {spec.source_id} 不支持接口槽位: {interface_type}",
                )
            if mode == CREDENTIAL_MODE_GLOBAL:
                token_slot_name = spec.global_slot.token_slot_name
                token_value = global_val
                effective_source = global_source
            else:
                iface_entries = source_cfg.get("interfaces") or {}
                iface_entry = _normalize_slot_entry(iface_entries.get(iface_spec.slot_key))
                iface_val, iface_source = self._resolve_raw_slot(iface_entry, iface_spec)
                if iface_val:
                    token_slot_name = (
                        iface_spec.env_var
                        if (iface_source == "env" and iface_spec.env_var)
                        else iface_spec.token_slot_name
                    )
                    token_value = iface_val
                    effective_source = iface_source
                elif global_val:
                    # D3(2.2A): personalized 模式下接口槽位为空或显式置空时，自动回退该数据源全局 Key
                    token_slot_name = spec.global_slot.token_slot_name
                    token_value = global_val
                    effective_source = "fallback_global"
                else:
                    token_slot_name = iface_spec.token_slot_name
                    token_value = ""
                    effective_source = "none"

        if required and not token_value:
            raise ValueError(f"{token_slot_name} 未配置，无法初始化{spec.display_name}数据源")

        return ResolvedCredential(
            source_id=spec.source_id,
            interface_type=interface_type,
            mode=mode,
            token_slot_name=token_slot_name,
            token_value=token_value,
            effective_source=effective_source,
            fingerprint=key_fingerprint(token_value),
        )

    def _merge_source_update(
        self,
        spec: DatasourceSpec,
        current_src: dict[str, Any],
        *,
        mode: str | None,
        global_key: Any,
        interfaces: Any,
    ) -> dict[str, Any]:
        merged = copy.deepcopy(current_src)
        if mode is not None:
            normalized_mode = str(mode).strip().lower()
            if normalized_mode not in VALID_MODES:
                raise DatasourceConfigValidationError(
                    "INVALID_MODE",
                    "mode",
                    "运行模式仅允许 global 或 personalized",
                )
            merged["mode"] = normalized_mode

        existing_global = _normalize_slot_entry(merged.get("global_key"))
        merged["global_key"] = _apply_slot_action(
            existing_global,
            global_key,
            field="global_key",
        )

        if interfaces is None:
            interfaces = {}
        if not isinstance(interfaces, dict):
            raise DatasourceConfigValidationError(
                "INVALID_INTERFACES",
                "interfaces",
                "interfaces 必须为对象映射",
            )

        existing_ifaces = dict(merged.get("interfaces") or {})
        legacy_items: list[tuple[str, Any]] = []
        direct_items: list[tuple[str, Any]] = []
        for slot_key, action_payload in interfaces.items():
            if (
                spec.source_id == DataSource.LIXINREN
                and slot_key in LIXINREN_LEGACY_SLOT_EXPANSION
            ):
                legacy_items.append((slot_key, action_payload))
            else:
                direct_items.append((slot_key, action_payload))

        for legacy_key, action_payload in legacy_items:
            for child_key in LIXINREN_LEGACY_SLOT_EXPANSION[legacy_key]:
                existing_slot = _normalize_slot_entry(existing_ifaces.get(child_key))
                existing_ifaces[child_key] = _apply_slot_action(
                    existing_slot,
                    action_payload,
                    field=f"interfaces.{legacy_key}",
                )

        for slot_key, action_payload in direct_items:
            iface_spec = spec.get_interface_slot(slot_key)
            if iface_spec is None:
                raise DatasourceConfigValidationError(
                    "UNKNOWN_INTERFACE_SLOT",
                    f"interfaces.{slot_key}",
                    f"数据源 {spec.source_id} 不支持接口槽位: {slot_key}",
                )
            existing_slot = _normalize_slot_entry(existing_ifaces.get(slot_key))
            existing_ifaces[slot_key] = _apply_slot_action(
                existing_slot,
                action_payload,
                field=f"interfaces.{slot_key}",
            )
        merged["interfaces"] = existing_ifaces
        return merged

    def resolve(
        self,
        source_id: str,
        interface_type: str,
        *,
        required: bool = False,
    ) -> ResolvedCredential:
        """解析指定数据源和接口槽位的当前有效凭据（预热后纯内存查找，0 磁盘/DB IO）。"""
        spec = self._get_spec(source_id)
        with self._lock:
            source_cfg = self._get_source_config_locked(spec.source_id)
            return self._resolve_from_source_cfg(
                spec,
                source_cfg,
                interface_type,
                required=required,
            )

    def resolve_with_draft(
        self,
        source_id: str,
        target_slot: str,
        draft: dict[str, Any] | None = None,
    ) -> tuple[ResolvedCredential, bool]:
        """在内存中合并草稿并解析目标槽位将使用的凭据（绝不落盘、绝不改正式缓存）。"""
        spec = self._get_spec(source_id)
        normalized_target = target_slot
        if (
            spec.source_id == DataSource.LIXINREN
            and normalized_target in LIXINREN_LEGACY_SLOT_DEFAULT_TARGET
        ):
            normalized_target = LIXINREN_LEGACY_SLOT_DEFAULT_TARGET[normalized_target]
        if normalized_target != "global" and spec.get_interface_slot(normalized_target) is None:
            raise DatasourceConfigValidationError(
                "UNKNOWN_INTERFACE_SLOT",
                "target_slot",
                f"数据源 {spec.source_id} 不支持测试槽位: {target_slot}",
            )
        with self._lock:
            current_src = self._get_source_config_locked(spec.source_id)
            saved_resolved = self._resolve_from_source_cfg(
                spec,
                current_src,
                target_slot,
                required=False,
            )
            if draft is None:
                return saved_resolved, False
            if not isinstance(draft, dict):
                raise DatasourceConfigValidationError(
                    "INVALID_DRAFT",
                    "draft",
                    "草稿配置格式非法",
                )
            merged_src = self._merge_source_update(
                spec,
                current_src,
                mode=draft.get("mode"),
                global_key=draft.get("global_key"),
                interfaces=draft.get("interfaces"),
            )
            draft_resolved = self._resolve_from_source_cfg(
                spec,
                merged_src,
                target_slot,
                required=False,
            )
            is_draft = (
                draft_resolved.mode != saved_resolved.mode
                or draft_resolved.token_value != saved_resolved.token_value
                or draft_resolved.effective_source != saved_resolved.effective_source
            )
            return draft_resolved, is_draft

    def get_key_fingerprint(self, source_id: str, interface_type: str) -> str:
        """获取指定数据源与接口槽位当前有效 Key 的不可逆指纹。"""
        return self.resolve(source_id, interface_type, required=False).fingerprint

    def _build_sanitized_datasource_locked(self, spec: DatasourceSpec) -> dict[str, Any]:
        source_cfg = self._get_source_config_locked(spec.source_id)
        mode, mode_origin = self._resolve_mode(spec, source_cfg)

        global_entry = _normalize_slot_entry(source_cfg.get("global_key"))
        global_val, global_source = self._resolve_raw_slot(global_entry, spec.global_slot)
        global_env_has_val = bool(_read_env_stripped(spec.global_slot.env_var))

        global_view = {
            "slot_key": "global",
            "label": spec.global_slot.label,
            "description": spec.global_slot.description,
            "env_var": spec.global_slot.env_var,
            "override_state": global_entry["state"],
            "effective_source": global_source,
            "configured": bool(global_val),
            "masked_value": mask_secret(global_val),
            "env_has_value": global_env_has_val,
            "requires_key": spec.global_slot.requires_key,
        }

        iface_entries = source_cfg.get("interfaces") or {}
        interfaces_view: list[dict[str, Any]] = []
        for iface_spec in spec.interface_slots:
            iface_entry = _normalize_slot_entry(iface_entries.get(iface_spec.slot_key))
            resolved = self._resolve_from_source_cfg(
                spec,
                source_cfg,
                iface_spec.slot_key,
                required=False,
            )
            env_has_val = bool(_read_env_stripped(iface_spec.env_var))
            interfaces_view.append(
                {
                    "slot_key": iface_spec.slot_key,
                    "label": iface_spec.label,
                    "description": iface_spec.description,
                    "env_var": iface_spec.env_var,
                    "override_state": iface_entry["state"],
                    "effective_source": resolved.effective_source,
                    "configured": bool(resolved.token_value),
                    "masked_value": mask_secret(resolved.token_value),
                    "env_has_value": env_has_val,
                    "requires_key": iface_spec.requires_key,
                    "readonly_endpoints": list(iface_spec.readonly_endpoints),
                    "group_key": iface_spec.group_key,
                    "group_label": iface_spec.group_label,
                }
            )

        return {
            "source_id": spec.source_id,
            "display_name": spec.display_name,
            "description": spec.description,
            "supports_free_mode": spec.supports_free_mode,
            "mode": mode,
            "mode_origin": mode_origin,
            "global_key": global_view,
            "interfaces": interfaces_view,
        }

    def get_sanitized_datasource(self, source_id: str) -> dict[str, Any]:
        spec = self._get_spec(source_id)
        with self._lock:
            return self._build_sanitized_datasource_locked(spec)

    def get_sanitized_overview(self) -> dict[str, Any]:
        with self._lock:
            self._load_from_disk_locked()
            return {
                "config_version": self._version,
                "file_warning": self._file_warning,
                "datasources": [
                    self._build_sanitized_datasource_locked(spec)
                    for spec in DATASOURCE_DEFINITIONS
                ],
            }

    def update_datasource(
        self,
        source_id: str,
        *,
        mode: str,
        global_key: dict[str, Any] | None = None,
        interfaces: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """校验并原子保存指定数据源配置；仅在写盘成功后切换内存快照并触发失效钩子。"""
        spec = self._get_spec(source_id)
        hooks_to_run: list[Callable[[], None]] = []
        with self._lock:
            self._load_from_disk_locked()
            current_src = self._get_source_config_locked(spec.source_id)
            merged_src = self._merge_source_update(
                spec,
                current_src,
                mode=mode,
                global_key=global_key,
                interfaces=interfaces,
            )

            next_config = copy.deepcopy(self._file_config)
            next_config["schema_version"] = CREDENTIAL_SCHEMA_VERSION
            next_config["updated_at"] = datetime.datetime.now().astimezone().isoformat(
                timespec="seconds"
            )
            next_config.setdefault("datasources", {})[spec.source_id] = merged_src

            self._write_atomic_locked(next_config)

            self._file_config = next_config
            self._file_loaded = True
            self._file_warning = None
            self._version += 1
            hooks_to_run = list(self._invalidation_hooks)
            sanitized = self._build_sanitized_datasource_locked(spec)

        for hook in hooks_to_run:
            try:
                hook()
            except Exception as exc:  # pragma: no cover - defensive hook guard
                logger.warning("数据源凭据失效钩子执行失败: %s", exc)

        return sanitized

    def _write_atomic_locked(self, payload: dict[str, Any]) -> None:
        target = self._file_path
        target.parent.mkdir(parents=True, exist_ok=True)
        serialized = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
        fd, tmp_name = tempfile.mkstemp(
            prefix=".datasource_credentials_",
            suffix=".tmp",
            dir=str(target.parent),
        )
        tmp_path = Path(tmp_name)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as handle:
                handle.write(serialized)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(tmp_path, target)
        except Exception:
            try:
                tmp_path.unlink(missing_ok=True)
            except Exception:
                pass
            raise

    def _collect_known_secrets(self) -> list[str]:
        secrets: set[str] = set()
        with self._lock:
            self._load_from_disk_locked()
            for src_data in self._file_config.get("datasources", {}).values():
                if not isinstance(src_data, dict):
                    continue
                gk = src_data.get("global_key")
                if isinstance(gk, dict) and gk.get("state") == SLOT_STATE_SET:
                    val = str(gk.get("value") or "").strip()
                    if val:
                        secrets.add(val)
                ifaces = src_data.get("interfaces")
                if isinstance(ifaces, dict):
                    for entry in ifaces.values():
                        if isinstance(entry, dict) and entry.get("state") == SLOT_STATE_SET:
                            val = str(entry.get("value") or "").strip()
                            if val:
                                secrets.add(val)
        for spec in DATASOURCE_DEFINITIONS:
            for env_var in [spec.global_slot.env_var, *(s.env_var for s in spec.interface_slots)]:
                env_val = _read_env_stripped(env_var)
                if env_val:
                    secrets.add(env_val)
        return sorted((s for s in secrets if len(s) >= 4), key=len, reverse=True)

    def sanitize_text(
        self,
        text: Any,
        *,
        extra_secrets: Iterable[str] = (),
    ) -> str:
        """清洗文本中可能出现的所有已知或候选明文密钥。"""
        result = "" if text is None else str(text)
        if not result:
            return result
        candidates = set(self._collect_known_secrets())
        for item in extra_secrets:
            if item:
                cleaned = str(item).strip()
                if len(cleaned) >= 4:
                    candidates.add(cleaned)
        for secret in sorted(candidates, key=len, reverse=True):
            if secret in result:
                result = result.replace(secret, "******")
        return result


datasource_credential_store = DatasourceCredentialStore()


def sanitize_secret_text(text: Any, extra_secrets: Iterable[str] = ()) -> str:
    """便捷函数：使用全局凭据存储对任意文本做全链路脱敏。"""
    return datasource_credential_store.sanitize_text(text, extra_secrets=extra_secrets)
