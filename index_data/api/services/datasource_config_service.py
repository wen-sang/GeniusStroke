"""数据源 API Key 配置管理服务层（严格不直接发起外部网络调用，探测收口在 data_provider）。"""
from __future__ import annotations

from typing import Any

from core.datasource_credentials import (
    DatasourceConfigValidationError,
    datasource_credential_store,
    sanitize_secret_text,
)
from core.sync_runtime import sync_runtime
from data_provider import connectivity_probe


class DatasourceConfigService:
    """编排数据源凭据脱敏视图、保存与保存前草稿试连。"""

    def get_overview(self) -> dict[str, Any]:
        overview = datasource_credential_store.get_sanitized_overview()
        overview["sync_running"] = bool(sync_runtime.get_status().get("running"))
        return overview

    def update_datasource(
        self,
        source_id: str,
        payload: dict[str, Any],
    ) -> dict[str, Any]:
        if not isinstance(payload, dict):
            raise DatasourceConfigValidationError(
                "INVALID_PAYLOAD",
                "body",
                "请求体必须为 JSON 对象",
            )
        mode = payload.get("mode")
        if mode is None:
            raise DatasourceConfigValidationError(
                "MISSING_MODE",
                "mode",
                "缺少必填字段 mode",
            )
        sanitized = datasource_credential_store.update_datasource(
            source_id,
            mode=mode,
            global_key=payload.get("global_key"),
            interfaces=payload.get("interfaces"),
        )
        return {
            "success": True,
            "message": "配置已保存并生效",
            "config_version": datasource_credential_store.version,
            "sync_running": bool(sync_runtime.get_status().get("running")),
            "datasource": sanitized,
        }

    def test_connection(
        self,
        source_id: str,
        payload: dict[str, Any] | None,
    ) -> dict[str, Any]:
        body = payload if isinstance(payload, dict) else {}
        target_slot = str(body.get("target_slot") or "global").strip()
        draft = body.get("draft")

        resolved, is_draft = datasource_credential_store.resolve_with_draft(
            source_id,
            target_slot,
            draft,
        )
        probe_result = connectivity_probe.probe_datasource_slot(
            resolved.source_id,
            target_slot,
            resolved.token_value,
        )
        safe_message = sanitize_secret_text(
            probe_result.get("message", ""),
            extra_secrets=[resolved.token_value],
        )
        return {
            "ok": bool(probe_result.get("ok")),
            "source_id": resolved.source_id,
            "target_slot": target_slot,
            "is_draft": is_draft,
            "effective_mode": probe_result.get(
                "effective_mode",
                "key" if resolved.token_value else "free",
            ),
            "probe_scope": probe_result.get("probe_scope", target_slot),
            "latency_ms": int(probe_result.get("latency_ms") or 0),
            "error_code": probe_result.get("error_code"),
            "message": safe_message,
        }


datasource_config_service = DatasourceConfigService()
