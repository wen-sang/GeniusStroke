# 文件: api/main.py
from fastapi import FastAPI, Request, Response
from fastapi.staticfiles import StaticFiles
from starlette.middleware.gzip import GZipMiddleware
from starlette.types import Receive, Scope, Send
from pathlib import Path
import os
os.environ.setdefault("GENIUSSTROKE_LOG_TARGET", "service")

# 导入路由
from api.routers import (
    market,
    fundamental,
    indicator,
    trade,
    trade_orders,
    account,
    assets,
    asset_catalog,
    catalog,
    corporate_action,
    stock_corporate_action,
    account_ledger,
)
from config.settings import (
    APP_NAME,
    ENABLE_DATASOURCE_CONFIG_API,
    ENABLE_DATA_SYNC_API,
    ENV,
    HOST,
    PORT,
    RELOAD,
    VERSION,
)
from utils.logger import configure_uvicorn_file_logging

if ENABLE_DATA_SYNC_API:
    from api.routers import data_sync
if ENABLE_DATASOURCE_CONFIG_API:
    from api.routers import datasource_config


class AppGZipMiddleware(GZipMiddleware):
    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        # 当前 Starlette 会缓冲压缩 SSE，日志流需即时送达。
        if scope.get("path") == "/api/data-sync/logs":
            await self.app(scope, receive, send)
            return
        await super().__call__(scope, receive, send)


class CachedStaticFiles(StaticFiles):
    async def get_response(self, path: str, scope: Scope) -> Response:
        response = await super().get_response(path, scope)
        request = Request(scope)
        if request.url.path == "/":
            policy = "no-cache"
        elif request.query_params.get("v") or request.url.path.startswith("/static/vendor/echarts/6.1.0/"):
            policy = "public, max-age=31536000, immutable"
        else:
            policy = "public, max-age=300, must-revalidate"
        response.headers["Cache-Control"] = policy
        return response


# 创建 FastAPI 应用
app = FastAPI(
    title=f"{APP_NAME} 数据看板 API ({ENV.upper()})",
    description="提供行情、基本面、技术指标、交易管理的 REST API",
    version=VERSION
)
configure_uvicorn_file_logging()
app.add_middleware(AppGZipMiddleware, minimum_size=1024, compresslevel=4)

# 注册路由
app.include_router(market.router)
app.include_router(fundamental.router)
app.include_router(indicator.router)
app.include_router(trade.router)
app.include_router(trade_orders.router)
app.include_router(account.router)
app.include_router(assets.router)
app.include_router(asset_catalog.router)
app.include_router(catalog.router)
app.include_router(corporate_action.router)
app.include_router(stock_corporate_action.router)
app.include_router(account_ledger.router)
if ENABLE_DATA_SYNC_API:
    app.include_router(data_sync.router)
if ENABLE_DATASOURCE_CONFIG_API:
    app.include_router(datasource_config.router)

# 获取项目根目录
BASE_DIR = Path(__file__).resolve().parent.parent

# 挂载静态文件目录
static_files = CachedStaticFiles(directory=str(BASE_DIR / "static"))
app.mount("/static", static_files, name="static")


@app.get("/")
async def root(request: Request) -> Response:
    """返回前端首页"""
    return await static_files.get_response("index.html", request.scope)


@app.get("/health")
async def health_check():
    """健康检查端点"""
    return {
        "status": "ok",
        "message": "GeniusStroke API is running",
        "environment": ENV,
        "version": VERSION,
        "port": PORT
    }


if __name__ == "__main__":
    import uvicorn
    
    uvicorn.run(app, host=HOST, port=PORT, reload=RELOAD)
