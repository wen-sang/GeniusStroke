"""数据源 API Key 配置管理路由（受环境开关与本机回环校验双重保护）。"""
from __future__ import annotations

import ipaddress
import re
from typing import Any, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Request

from api.services.datasource_config_service import datasource_config_service
from core.datasource_credentials import (
    DatasourceConfigValidationError,
    sanitize_secret_text,
)
from utils.logger import logger


_FORWARDED_FOR_RE = re.compile(r'for=(?:"?\[?([^";,\]]+)\]?"?)', re.IGNORECASE)


def _is_loopback_host(host: str | None) -> bool:
    if not host:
        return False
    text = host.strip()
    if text.startswith("[") and text.endswith("]"):
        text = text[1:-1]
    # 兼容带端口的代理头项（如 127.0.0.1:54321）
    if ":" in text and text.count(":") == 1 and "." in text:
        text = text.split(":", 1)[0]
    try:
        ip = ipaddress.ip_address(text)
    except ValueError:
        return False
    if ip.is_loopback:
        return True
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        return ip.ipv4_mapped.is_loopback
    return False


def _deny_non_local() -> None:
    raise HTTPException(
        status_code=403,
        detail={
            "error_code": "LOCAL_ACCESS_ONLY",
            "message": "仅允许本机访问数据源配置接口",
        },
    )


def require_local_datasource_config_access(request: Request) -> None:
    """强制校验请求来自本机回环地址，防止 0.0.0.0 监听或反向代理暴露管理接口。"""
    client_host = request.client.host if request.client else None
    if not _is_loopback_host(client_host):
        _deny_non_local()

    xff = request.headers.get("x-forwarded-for")
    if xff:
        entries = [part.strip() for part in xff.split(",") if part.strip()]
        if not entries or any(not _is_loopback_host(item) for item in entries):
            _deny_non_local()

    forwarded = request.headers.get("forwarded")
    if forwarded:
        matches = _FORWARDED_FOR_RE.findall(forwarded)
        if not matches or any(not _is_loopback_host(item) for item in matches):
            _deny_non_local()


router = APIRouter(
    prefix="/api/v1/datasource-config",
    tags=["数据源配置管理"],
    dependencies=[Depends(require_local_datasource_config_access)],
)


@router.get("")
async def get_datasource_config_overview():
    """读取全部数据源脱敏配置视图（永不返回明文 Key）。"""
    try:
        return datasource_config_service.get_overview()
    except Exception as exc:
        logger.error("读取数据源配置失败: %s", sanitize_secret_text(str(exc)))
        raise HTTPException(status_code=500, detail="读取数据源配置失败")


@router.put("/{source_id}")
async def update_datasource_config(
    source_id: str,
    payload: dict[str, Any] = Body(...),
):
    """原子更新指定数据源配置并立即刷新内存缓存热生效。"""
    try:
        return datasource_config_service.update_datasource(source_id, payload)
    except DatasourceConfigValidationError as exc:
        raise HTTPException(status_code=400, detail=exc.to_detail())
    except OSError as exc:
        logger.error(
            "保存数据源配置写盘失败 source_id=%s err=%s",
            source_id,
            sanitize_secret_text(str(exc)),
        )
        raise HTTPException(
            status_code=500,
            detail={
                "error_code": "WRITE_FAILED",
                "message": "保存配置失败，原配置未变更，请检查目录权限后重试",
            },
        )
    except Exception as exc:
        logger.error(
            "保存数据源配置异常 source_id=%s err=%s",
            source_id,
            sanitize_secret_text(str(exc)),
        )
        raise HTTPException(status_code=500, detail="保存数据源配置失败")


@router.post("/{source_id}/test")
def test_datasource_connection(
    source_id: str,
    payload: Optional[dict[str, Any]] = Body(default=None),
):
    """手动测试指定槽位连通性（同步 def 在线程池执行，不阻塞主事件循环）。"""
    try:
        return datasource_config_service.test_connection(source_id, payload)
    except DatasourceConfigValidationError as exc:
        raise HTTPException(status_code=400, detail=exc.to_detail())
    except Exception as exc:
        logger.error(
            "测试数据源连通性异常 source_id=%s err=%s",
            source_id,
            sanitize_secret_text(str(exc)),
        )
        raise HTTPException(status_code=500, detail="测试连接服务异常")
