"""外部数据源连通性最小探测模块（位于 data_provider/ 层，10s 超时、0 重试、全链路脱敏）。"""
from __future__ import annotations

import datetime
import time
from typing import Any

import requests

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
    get_lixinren_endpoint,
)
from core.datasource_credentials import sanitize_secret_text
from data_provider import tickflow_adapter

LIXINREN_CATALOG_PROBE_URL = get_lixinren_endpoint(LIXINREN_ENDPOINT_HK_INDEX_CATALOG)
DEFAULT_PROBE_TIMEOUT_SECONDS = 10.0


def _recent_date_window(days: int = 10) -> tuple[str, str]:
    today = datetime.date.today()
    start = today - datetime.timedelta(days=days)
    return start.isoformat(), today.isoformat()


def _probe_lixinren(
    target_slot: str,
    token_value: str,
    *,
    timeout_seconds: float,
) -> dict[str, Any]:
    start_date, end_date = _recent_date_window(10)
    # 兼容旧 4 个大类测试槽位名称，同时支持全部 13 个细粒度独立接口
    legacy_alias_map = {
        DataInterface.DAILY_BAR: LIXINREN_ENDPOINT_CN_INDEX_DAILY_BAR,
        DataInterface.FUNDAMENTAL: LIXINREN_ENDPOINT_CN_INDEX_FUNDAMENTAL,
        DataInterface.NET_VALUE: LIXINREN_ENDPOINT_CN_FUND_NET_VALUE,
        "asset_catalog": LIXINREN_ENDPOINT_HK_INDEX_CATALOG,
    }
    effective_slot = legacy_alias_map.get(target_slot, target_slot)

    scope_map = {
        "global": "代表接口：A 股指数日线（验证全局 Key 鉴权与连通）",
        LIXINREN_ENDPOINT_CN_INDEX_DAILY_BAR: "A 股指数日线行情（cn/index/candlestick）",
        LIXINREN_ENDPOINT_CN_FUND_DAILY_BAR: "A 股基金日线行情（cn/fund/candlestick）",
        LIXINREN_ENDPOINT_CN_COMPANY_DAILY_BAR: "A 股股票日线行情（cn/company/candlestick）",
        LIXINREN_ENDPOINT_HK_INDEX_DAILY_BAR: "港股指数日线行情（hk/index/candlestick）",
        LIXINREN_ENDPOINT_CN_INDEX_FUNDAMENTAL: "A 股指数基本面（cn/index/fundamental）",
        LIXINREN_ENDPOINT_HK_INDEX_FUNDAMENTAL: "港股指数基本面（hk/index/fundamental）",
        LIXINREN_ENDPOINT_CN_COMPANY_FUNDAMENTAL_NON_FINANCIAL: (
            "A 股股票基本面·非金融（cn/company/fundamental/non_financial）"
        ),
        LIXINREN_ENDPOINT_CN_FUND_NET_VALUE: "A 股基金单位净值（cn/fund/net-value）",
        LIXINREN_ENDPOINT_CN_FUND_TOTAL_NET_VALUE: "A 股基金累计净值（cn/fund/total-net-value）",
        LIXINREN_ENDPOINT_CN_INDEX_CATALOG: "A 股指数标的目录（cn/index）",
        LIXINREN_ENDPOINT_CN_FUND_CATALOG: "A 股基金标的目录（cn/fund）",
        LIXINREN_ENDPOINT_CN_COMPANY_CATALOG: "A 股股票标的目录（cn/company）",
        LIXINREN_ENDPOINT_HK_INDEX_CATALOG: "港股指数标的目录（hk/index）",
    }
    probe_scope = scope_map.get(effective_slot, target_slot)

    cleaned_token = (token_value or "").strip()
    if not cleaned_token:
        return {
            "ok": False,
            "effective_mode": "key",
            "probe_scope": probe_scope,
            "latency_ms": 0,
            "error_code": "API_KEY_REQUIRED",
            "message": "理杏仁未配置有效 API Key，无法测试连接",
        }

    if effective_slot in ("global", LIXINREN_ENDPOINT_CN_INDEX_DAILY_BAR):
        url = get_lixinren_endpoint(LIXINREN_ENDPOINT_CN_INDEX_DAILY_BAR)
        payload = {
            "token": cleaned_token,
            "stockCode": "000001",
            "type": "normal",
            "startDate": start_date,
            "endDate": end_date,
        }
    elif effective_slot == LIXINREN_ENDPOINT_CN_FUND_DAILY_BAR:
        url = get_lixinren_endpoint(LIXINREN_ENDPOINT_CN_FUND_DAILY_BAR)
        payload = {
            "token": cleaned_token,
            "stockCode": "510300",
            "type": "normal",
            "startDate": start_date,
            "endDate": end_date,
        }
    elif effective_slot == LIXINREN_ENDPOINT_CN_COMPANY_DAILY_BAR:
        url = get_lixinren_endpoint(LIXINREN_ENDPOINT_CN_COMPANY_DAILY_BAR)
        payload = {
            "token": cleaned_token,
            "stockCode": "600519",
            "type": "ex_rights",
            "startDate": start_date,
            "endDate": end_date,
        }
    elif effective_slot == LIXINREN_ENDPOINT_HK_INDEX_DAILY_BAR:
        url = get_lixinren_endpoint(LIXINREN_ENDPOINT_HK_INDEX_DAILY_BAR)
        payload = {
            "token": cleaned_token,
            "stockCode": "HSI",
            "type": "normal",
            "startDate": start_date,
            "endDate": end_date,
        }
    elif effective_slot == LIXINREN_ENDPOINT_CN_INDEX_FUNDAMENTAL:
        url = get_lixinren_endpoint(LIXINREN_ENDPOINT_CN_INDEX_FUNDAMENTAL)
        payload = {
            "token": cleaned_token,
            "stockCodes": ["000001"],
            "metricsList": ["pe_ttm.mcw"],
            "startDate": start_date,
            "endDate": end_date,
        }
    elif effective_slot == LIXINREN_ENDPOINT_HK_INDEX_FUNDAMENTAL:
        url = get_lixinren_endpoint(LIXINREN_ENDPOINT_HK_INDEX_FUNDAMENTAL)
        payload = {
            "token": cleaned_token,
            "stockCodes": ["HSI"],
            "metricsList": ["pe_ttm.mcw"],
            "startDate": start_date,
            "endDate": end_date,
        }
    elif effective_slot == LIXINREN_ENDPOINT_CN_COMPANY_FUNDAMENTAL_NON_FINANCIAL:
        url = get_lixinren_endpoint(LIXINREN_ENDPOINT_CN_COMPANY_FUNDAMENTAL_NON_FINANCIAL)
        payload = {
            "token": cleaned_token,
            "stockCodes": ["600519"],
            "metricsList": ["pe_ttm"],
            "startDate": start_date,
            "endDate": end_date,
        }
    elif effective_slot == LIXINREN_ENDPOINT_CN_FUND_NET_VALUE:
        url = get_lixinren_endpoint(LIXINREN_ENDPOINT_CN_FUND_NET_VALUE)
        payload = {
            "token": cleaned_token,
            "stockCode": "510300",
            "startDate": start_date,
            "endDate": end_date,
        }
    elif effective_slot == LIXINREN_ENDPOINT_CN_FUND_TOTAL_NET_VALUE:
        url = get_lixinren_endpoint(LIXINREN_ENDPOINT_CN_FUND_TOTAL_NET_VALUE)
        payload = {
            "token": cleaned_token,
            "stockCode": "510300",
            "startDate": start_date,
            "endDate": end_date,
        }
    elif effective_slot == LIXINREN_ENDPOINT_CN_INDEX_CATALOG:
        url = get_lixinren_endpoint(LIXINREN_ENDPOINT_CN_INDEX_CATALOG)
        payload = {"token": cleaned_token}
    elif effective_slot == LIXINREN_ENDPOINT_CN_FUND_CATALOG:
        url = get_lixinren_endpoint(LIXINREN_ENDPOINT_CN_FUND_CATALOG)
        payload = {"token": cleaned_token, "pageIndex": 1}
    elif effective_slot == LIXINREN_ENDPOINT_CN_COMPANY_CATALOG:
        url = get_lixinren_endpoint(LIXINREN_ENDPOINT_CN_COMPANY_CATALOG)
        payload = {"token": cleaned_token, "pageIndex": 0}
    elif effective_slot == LIXINREN_ENDPOINT_HK_INDEX_CATALOG:
        url = get_lixinren_endpoint(LIXINREN_ENDPOINT_HK_INDEX_CATALOG)
        payload = {"token": cleaned_token}
    else:
        return {
            "ok": False,
            "effective_mode": "key",
            "probe_scope": probe_scope,
            "latency_ms": 0,
            "error_code": "UNKNOWN_SLOT",
            "message": f"不支持的理杏仁测试槽位: {target_slot}",
        }

    t0 = time.perf_counter()
    try:
        resp = requests.post(url, json=payload, timeout=timeout_seconds)
    except requests.Timeout:
        return {
            "ok": False,
            "effective_mode": "key",
            "probe_scope": probe_scope,
            "latency_ms": round((time.perf_counter() - t0) * 1000),
            "error_code": "TIMEOUT",
            "message": "连接超时，请检查网络或稍后重试",
        }
    except Exception as exc:
        safe_err = sanitize_secret_text(str(exc), extra_secrets=[cleaned_token])
        return {
            "ok": False,
            "effective_mode": "key",
            "probe_scope": probe_scope,
            "latency_ms": round((time.perf_counter() - t0) * 1000),
            "error_code": "CONNECTION_ERROR",
            "message": f"网络请求失败：{safe_err}",
        }

    latency_ms = round((time.perf_counter() - t0) * 1000)
    if resp.status_code != 200:
        safe_body = sanitize_secret_text(
            (resp.text or "")[:200],
            extra_secrets=[cleaned_token],
        )
        err_code = "AUTH_ERROR" if resp.status_code in (401, 403) else f"HTTP_{resp.status_code}"
        return {
            "ok": False,
            "effective_mode": "key",
            "probe_scope": probe_scope,
            "latency_ms": latency_ms,
            "error_code": err_code,
            "message": f"接口返回 HTTP {resp.status_code}：{safe_body or '鉴权或请求失败'}",
        }

    try:
        res_json = resp.json()
    except Exception:
        return {
            "ok": False,
            "effective_mode": "key",
            "probe_scope": probe_scope,
            "latency_ms": latency_ms,
            "error_code": "INVALID_RESPONSE",
            "message": "接口返回非 JSON 响应",
        }

    code_val = str(res_json.get("code"))
    if code_val not in {"0", "1", "200"}:
        safe_msg = sanitize_secret_text(
            str(res_json.get("message") or "接口返回业务失败"),
            extra_secrets=[cleaned_token],
        )
        return {
            "ok": False,
            "effective_mode": "key",
            "probe_scope": probe_scope,
            "latency_ms": latency_ms,
            "error_code": "API_ERROR",
            "message": f"理杏仁返回错误：{safe_msg}",
        }

    return {
        "ok": True,
        "effective_mode": "key",
        "probe_scope": probe_scope,
        "latency_ms": latency_ms,
        "error_code": None,
        "message": "连接正常",
    }


def _tickflow_error_message(category: str) -> str:
    mapping = {
        "AUTH_ERROR": "鉴权失败，请检查 API Key 是否有效",
        "PERMISSION_ERROR": "当前 Key 无该接口访问权限",
        "QUOTA_EXHAUSTED": "接口调用额度已耗尽",
        "RATE_LIMITED": "触发请求限流，请稍后再试",
        "TIMEOUT": "连接超时，请检查网络或稍后重试",
        "CONNECTION_ERROR": "网络连接失败",
        "SERVER_ERROR": "TickFlow 服务端暂时不可用",
    }
    return mapping.get(category, "TickFlow 测试连接失败")


def _probe_tickflow(
    target_slot: str,
    token_value: str,
    *,
    timeout_seconds: float,
) -> dict[str, Any]:
    cleaned_key = (token_value or "").strip()
    effective_mode = "key" if cleaned_key else "free"
    scope_map = {
        "global": "代表接口：A股日线 K 线（验证 Key/免费端连通）",
        DataInterface.DAILY_BAR: "日线行情接口（K 线查询）",
        "gap_fill": "历史缺口补采接口（K 线查询）",
        "realtime": "持仓实时行情接口（实时报价）",
        "asset_catalog": "标的目录接口（交易所标的清单 HK）",
    }
    probe_scope = scope_map.get(target_slot, target_slot)

    if target_slot == "realtime" and not cleaned_key:
        return {
            "ok": False,
            "effective_mode": "free",
            "probe_scope": probe_scope,
            "latency_ms": 0,
            "error_code": "API_KEY_REQUIRED",
            "message": "实时行情接口需要配置 TickFlow API Key（免费模式不支持）",
        }

    client = None
    t0 = time.perf_counter()
    try:
        client = tickflow_adapter.create_tickflow_client(
            cleaned_key,
            timeout_seconds=timeout_seconds,
            max_retries=0,
        )
        if target_slot == "realtime":
            client.quotes.get(symbols=["000001.SH"], as_dataframe=False)
        elif target_slot == "asset_catalog":
            client.exchanges.get_instruments("HK")
        elif target_slot in ("global", DataInterface.DAILY_BAR, "gap_fill"):
            client.klines.get(
                "000001.SH",
                period="1d",
                count=1,
                adjust="none",
                as_dataframe=False,
            )
        else:
            return {
                "ok": False,
                "effective_mode": effective_mode,
                "probe_scope": probe_scope,
                "latency_ms": 0,
                "error_code": "UNKNOWN_SLOT",
                "message": f"不支持的 TickFlow 测试槽位: {target_slot}",
            }
        return {
            "ok": True,
            "effective_mode": effective_mode,
            "probe_scope": probe_scope,
            "latency_ms": round((time.perf_counter() - t0) * 1000),
            "error_code": None,
            "message": "连接正常（免费模式）" if effective_mode == "free" else "连接正常",
        }
    except Exception as exc:
        latency_ms = round((time.perf_counter() - t0) * 1000)
        category = tickflow_adapter.TickFlowAdapter.classify_gap_fill_error(exc)
        base_msg = _tickflow_error_message(category)
        safe_detail = sanitize_secret_text(str(exc), extra_secrets=[cleaned_key])
        msg = base_msg if not safe_detail else f"{base_msg}（{safe_detail[:120]}）"
        return {
            "ok": False,
            "effective_mode": effective_mode,
            "probe_scope": probe_scope,
            "latency_ms": latency_ms,
            "error_code": category,
            "message": msg,
        }
    finally:
        if client is not None and hasattr(client, "close"):
            try:
                client.close()
            except Exception:
                pass


def probe_datasource_slot(
    source_id: str,
    target_slot: str,
    token_value: str,
    *,
    timeout_seconds: float = DEFAULT_PROBE_TIMEOUT_SECONDS,
) -> dict[str, Any]:
    """针对单个数据源与目标槽位执行单次轻量连通性探测（10s 超时，0 重试）。"""
    if source_id == DataSource.LIXINREN:
        return _probe_lixinren(target_slot, token_value, timeout_seconds=timeout_seconds)
    if source_id == DataSource.TICKFLOW:
        return _probe_tickflow(target_slot, token_value, timeout_seconds=timeout_seconds)
    return {
        "ok": False,
        "effective_mode": "key",
        "probe_scope": target_slot,
        "latency_ms": 0,
        "error_code": "UNKNOWN_DATASOURCE",
        "message": f"不支持测试数据源: {source_id}",
    }
