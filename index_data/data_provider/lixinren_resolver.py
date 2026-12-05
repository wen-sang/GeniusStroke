from dataclasses import dataclass, field

from config.constants import AssetType, DataInterface, DataSource
from config.lixinren_endpoints import (
    LIXINREN_ENDPOINT_CN_COMPANY_DAILY_BAR,
    LIXINREN_ENDPOINT_CN_COMPANY_FUNDAMENTAL_NON_FINANCIAL,
    LIXINREN_ENDPOINT_CN_FUND_DAILY_BAR,
    LIXINREN_ENDPOINT_CN_FUND_NET_VALUE,
    LIXINREN_ENDPOINT_CN_FUND_TOTAL_NET_VALUE,
    LIXINREN_ENDPOINT_CN_INDEX_DAILY_BAR,
    LIXINREN_ENDPOINT_CN_INDEX_FUNDAMENTAL,
    LIXINREN_ENDPOINT_HK_INDEX_DAILY_BAR,
    LIXINREN_ENDPOINT_HK_INDEX_FUNDAMENTAL,
)
from core.datasource_credentials import datasource_credential_store


@dataclass(frozen=True)
class LixinrenRouteResolution:
    mode: str
    interface_type: str
    token_slot_name: str
    token_value: str
    endpoint_keys: list[str]
    token_fingerprint: str = ""
    endpoint_tokens: dict[str, str] = field(default_factory=dict)
    endpoint_token_slots: dict[str, str] = field(default_factory=dict)
    endpoint_fingerprints: dict[str, str] = field(default_factory=dict)


def _resolve_endpoint_keys(
    interface_type: str,
    exchange: str | None,
    asset_type: str | None,
) -> list[str]:
    normalized_exchange = (exchange or "SH").upper()
    normalized_asset_type = (asset_type or AssetType.INDEX).upper()

    if interface_type == DataInterface.DAILY_BAR:
        if normalized_exchange == "HK":
            return [LIXINREN_ENDPOINT_HK_INDEX_DAILY_BAR]
        if normalized_asset_type in (AssetType.ETF, AssetType.LOF, AssetType.FUND):
            return [LIXINREN_ENDPOINT_CN_FUND_DAILY_BAR]
        if normalized_asset_type == AssetType.STOCK:
            return [LIXINREN_ENDPOINT_CN_COMPANY_DAILY_BAR]
        return [LIXINREN_ENDPOINT_CN_INDEX_DAILY_BAR]

    if interface_type == DataInterface.FUNDAMENTAL:
        if (
            normalized_asset_type == AssetType.STOCK
            and normalized_exchange != "HK"
        ):
            return [
                LIXINREN_ENDPOINT_CN_COMPANY_FUNDAMENTAL_NON_FINANCIAL
            ]
        if normalized_exchange == "HK":
            return [LIXINREN_ENDPOINT_HK_INDEX_FUNDAMENTAL]
        return [LIXINREN_ENDPOINT_CN_INDEX_FUNDAMENTAL]

    if interface_type == DataInterface.NET_VALUE:
        return [
            LIXINREN_ENDPOINT_CN_FUND_NET_VALUE,
            LIXINREN_ENDPOINT_CN_FUND_TOTAL_NET_VALUE,
        ]

    raise ValueError(f"未知的理杏仁接口类型: {interface_type}")


def resolve_lixinren_route(
    interface_type: str,
    exchange: str | None = None,
    asset_type: str | None = None,
) -> LixinrenRouteResolution:
    """解析理杏仁独立接口级 token 与 endpoint 路由（仅允许行情/基本面/净值三类采集接口）。"""
    endpoint_keys = _resolve_endpoint_keys(interface_type, exchange, asset_type)
    endpoint_tokens: dict[str, str] = {}
    endpoint_token_slots: dict[str, str] = {}
    endpoint_fingerprints: dict[str, str] = {}
    first_cred = None

    for endpoint_key in endpoint_keys:
        cred = datasource_credential_store.resolve(
            DataSource.LIXINREN,
            endpoint_key,
            required=True,
        )
        if first_cred is None:
            first_cred = cred
        endpoint_tokens[endpoint_key] = cred.token_value
        endpoint_token_slots[endpoint_key] = cred.token_slot_name
        endpoint_fingerprints[endpoint_key] = cred.fingerprint

    assert first_cred is not None
    combined_fingerprint = "|".join(
        f"{k}:{endpoint_fingerprints[k]}" for k in endpoint_keys
    )
    return LixinrenRouteResolution(
        mode=first_cred.mode,
        interface_type=interface_type,
        token_slot_name=first_cred.token_slot_name,
        token_value=first_cred.token_value,
        endpoint_keys=endpoint_keys,
        token_fingerprint=combined_fingerprint,
        endpoint_tokens=endpoint_tokens,
        endpoint_token_slots=endpoint_token_slots,
        endpoint_fingerprints=endpoint_fingerprints,
    )
