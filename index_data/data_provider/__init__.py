# data_provider/__init__.py
import threading

from config.constants import DataSource
from config.lixinren_endpoints import get_lixinren_endpoints
from core.datasource_credentials import datasource_credential_store
from .akshare_adapter import AkShareAdapter
from .lixinren_adapter import LixinrenAdapter
from .lixinren_resolver import resolve_lixinren_route
from .efinance_adapter import EfinanceAdapter, efinance_adapter
from .tickflow_adapter import TickFlowAdapter

# 1. 注册适配器类
# 注意：lixinren_hk 及其逻辑已合并入 lixinren，通过 exchange 参数区分
ADAPTER_REGISTRY = {
    DataSource.AKSHARE: AkShareAdapter,
    DataSource.LIXINREN: LixinrenAdapter,
    DataSource.TICKFLOW: TickFlowAdapter,
    DataSource.EFINANCE: EfinanceAdapter,  # v2.4.5 新增
}

_LIXINREN_ADAPTER_CACHE = {}
_LIXINREN_CACHE_LOCK = threading.RLock()


def clear_data_provider_cache() -> None:
    """线程安全地清空 provider 缓存，便于配置热生效与测试刷新。"""
    with _LIXINREN_CACHE_LOCK:
        _LIXINREN_ADAPTER_CACHE.clear()


datasource_credential_store.register_invalidation_hook(clear_data_provider_cache)


def get_data_provider(
    source_id: str,
    *,
    interface_type: str | None = None,
    exchange: str | None = None,
    asset_type: str | None = None,
):
    """
    工厂模式：根据 source_id 实例化对应的数据适配器
    """
    if source_id == "lixingren":
        raise ValueError("数据源标识已统一为 lixinren，请使用 lixinren (Use lixinren)")
    normalized_source_id = DataSource.validate(source_id)
    adapter_cls = ADAPTER_REGISTRY.get(normalized_source_id)
    
    if not adapter_cls:
        raise ValueError(f"Unknown data source_id: {source_id}")
    
    # 2. 根据不同类，注入不同的依赖参数
    if normalized_source_id == DataSource.LIXINREN:
        if not interface_type:
            raise ValueError("source_id=lixinren 时必须显式传入 interface_type")
        resolution = resolve_lixinren_route(
            interface_type=interface_type,
            exchange=exchange,
            asset_type=asset_type,
        )
        cache_key = (
            normalized_source_id,
            resolution.interface_type,
            resolution.token_slot_name,
            resolution.token_fingerprint,
            tuple(resolution.endpoint_keys),
        )
        with _LIXINREN_CACHE_LOCK:
            adapter = _LIXINREN_ADAPTER_CACHE.get(cache_key)
            if adapter is None:
                adapter = adapter_cls(
                    token=resolution.token_value,
                    interface_type=resolution.interface_type,
                    token_slot_name=resolution.token_slot_name,
                    endpoint_urls=get_lixinren_endpoints(resolution.endpoint_keys),
                    endpoint_keys=resolution.endpoint_keys,
                    mode=resolution.mode,
                    endpoint_tokens=resolution.endpoint_tokens,
                    endpoint_token_slots=resolution.endpoint_token_slots,
                )
                _LIXINREN_ADAPTER_CACHE[cache_key] = adapter
            return adapter

    # AkShare / efinance / TickFlow(内部支持热切换)
    return adapter_cls()

# 导出 efinance 单例以便直接使用
__all__ = [
    'AkShareAdapter', 'LixinrenAdapter', 'TickFlowAdapter', 'EfinanceAdapter',
    'efinance_adapter', 'get_data_provider', 'clear_data_provider_cache',
    'ADAPTER_REGISTRY'
]
