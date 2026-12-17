# GeniusStroke

<p align="center">
  <strong>本地运行的个人多资产投资组合看板与行情分析系统</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Python-3.12-3776AB?style=flat-square&logo=python&logoColor=white" alt="Python 3.12">
  <img src="https://img.shields.io/badge/FastAPI-0.111+-009688?style=flat-square&logo=fastapi&logoColor=white" alt="FastAPI">
  <img src="https://img.shields.io/badge/SQLite-WAL%20%2B%20Alembic-003B57?style=flat-square&logo=sqlite&logoColor=white" alt="SQLite + Alembic">
  <img src="https://img.shields.io/badge/ECharts-6.1.0-AA344D?style=flat-square" alt="Apache ECharts 6.1.0">
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20PowerShell-0078D6?style=flat-square" alt="Windows">
  <img src="https://img.shields.io/badge/License-MIT-222222?style=flat-square" alt="MIT License">
</p>

**GeniusStroke** 是一个面向个人投资者的本地投资组合管理、行情估值分析与专业绩效复盘系统。数据完全保存在本地 SQLite 数据库中，默认仅监听 `127.0.0.1:8002`，不上传云端、不依赖外部账户托管，适合长期记录与复盘 A 股、ETF、LOF、场外基金与市场指数。

![GeniusStroke 总览看板](docs/screenshots/overview.png)

> 说明：文中所有界面截图均基于脱敏模拟数据生成，仅用于功能展示。

---

## 核心特性

### 1. 多账户资产总览与收益可视化
* **多账户切换与核算**：支持维护多个独立资金账户，实时汇总账户总资产、仓位比例、持仓市值、可用现金、当日收益、持仓收益、历史累计收益率与账户年化收益率（XIRR）。
* **交互式收益看板**：首页内置收益走势图（支持收益率 / 收益额 / 回撤切换，覆盖本月、近 1 月、近 3 月、近 6 月、今年、近 1 年与全部区间）、绩效速览与近 12 个月月度收益柱状图。

### 2. 多资产持仓与全闭环交易记账
* **多品类统一管理**：覆盖 A 股股票、场内 ETF、LOF、基金及宽基/行业指数。
* **先进先出（FIFO）自动核销**：卖出时直接填写数量及实际佣金、过户费、印花税，系统自动按 FIFO 顺序跨批次核销持仓与成本，同时向后兼容指定批次卖出。
* **企业事件与股息红利税**：支持股票除权除息组合事件（现金派息、送转股、预览/确认/作废）、ETF/LOF 企业事件以及股息红利税记录与补缴管理，收益口径与资金流水完整对齐。
* **完整资金流水**：支持入金、出金、现金分红、股息红利税与现金校准，历史净值与收益自动重算。

### 3. 多源行情采集、技术指标与估值分位
* **多数据源协同**：内置理杏仁（Lixinger）、TickFlow、AkShare、efinance 等多源数据适配与统一标的目录搜索，支持新增标的档案时快速检索回填。
* **行情与估值分析**：支持交易品种与指数双视图切换，自动计算近 22 日 / 60 日 / 6 个月 / 1 年区间涨幅、常用技术指标，以及指数/股票的 PE-TTM、PB、5 年历史分位与低估/中位/高估参考区间。
* **历史行情缺口治理**：内置交易日历校验与历史缺口多源回补队列，回补后自动重建指标、收益快照与受影响账户历史。

### 4. 机构级个人绩效复盘
* **全维度绩效指标**：提供单位净值（份额法）、时间加权收益率（TWR）、资金加权收益率（MWR / XIRR）、最大回撤及修复周期、年化波动率、胜率、盈亏比与平均持有天数。
* **周期视图**：支持按日、周（ISO 自然周）、月、年及自定义起止日期查看阶段绩效对比。

### 5. 本地隐私优先与界面热配置
* **本机闭环运行**：默认绑定 `127.0.0.1:8002`，不向公网暴露服务；管理与导入重建接口默认关闭。
* **零凭据冷启动**：不填任何外部 API Key 即可初始化空库并启动使用完整记账与看板功能。
* **数据源 Key 界面热生效**：点击页面右上角「数据源配置」即可管理理杏仁（全局 Key 或 13 个独立接口逐一配置）与 TickFlow 的 API Key，保存后立即在内存热生效，密钥仅保存在本机 `data/datasource_credentials.json`（已被 `.gitignore` 忽略，不进入数据库与代码仓库），并支持单接口手动测试连通性。

---

## 界面预览

### 持仓管理与实时行情
多品类持仓明细、最新价与涨跌幅、持仓盈亏、历史累计收益以及快捷交易/除权除息/红利税操作入口：

![持仓管理](docs/screenshots/positions.png)

### 行情分析与指数估值分位
按交易品种查看区间涨幅与成交量额，或切换至指数视图追踪 PE-TTM / PB 与 5 年历史估值分位：

![行情分析-交易品种](docs/screenshots/analysis-market.png)

![行情分析-指数估值](docs/screenshots/analysis-fundamental.png)

### 绩效分析 · 周期视图
按自然日 / 周 / 月 / 年或自定义日期区间拆解阶段收益率、收益额、最大回撤、波动率与持仓天数：

![绩效周期视图](docs/screenshots/performance-period.png)

### 数据源配置（界面热生效）
支持理杏仁全部 13 个独立接口分组配置与单接口验活，未独立配置的接口自动回退全局 Key：

![数据源配置](docs/screenshots/datasource-config.png)

---

## 快速开始

> 当前公开版已验证运行环境：**Windows + Python 3.12 + PowerShell**。

在仓库根目录依次执行：

```powershell
# 1. 创建并初始化 Python 3.12 虚拟环境
py -3.12 -m venv .venv
.\.venv\Scripts\python -m pip install --upgrade pip

# 2. 安装运行依赖（请在仓库根目录执行）
.\.venv\Scripts\pip install -r requirements.txt

# 3. 生成本地配置文件
Copy-Item .env.example .env

# 4. 初始化本地空数据库（执行 Alembic 迁移并创建默认零余额账户）
.\.venv\Scripts\python scripts\init_empty_db.py

# 5. 启动本地服务
.\scripts\run_local.ps1
```

启动后在浏览器打开：

* Web 看板：`http://127.0.0.1:8002`
* 健康检查：`http://127.0.0.1:8002/health`

可选本地自检（检查配置、数据库与服务状态）：

```powershell
.\scripts\check_local.ps1
```

---

## 配置与文档

* **推荐配置方式**：启动服务后点击页面右上角 **「数据源配置」** 填写并测试理杏仁 / TickFlow API Key（热生效、无需重启）。
* **环境变量回退**：`.env` 中的外部数据源 token 默认留空，详见 [配置说明](docs/configuration.md)。
* **更多文档**：
  * [快速开始](docs/quickstart.md)
  * [配置说明](docs/configuration.md)
  * [变更记录](CHANGELOG.md)

---

## 技术栈与项目结构

* **后端**：Python 3.12 · FastAPI · Uvicorn · SQLAlchemy 2 · Alembic · SQLite（WAL） · Pandas / pandas-ta
* **前端**：原生 HTML / CSS / 模块化 ES JavaScript · Apache ECharts 6.1.0（本地静态随附，零外部 CDN 依赖）

```text
GeniusStroke/
├── index_data/              # 核心应用代码
│   ├── api/                 # FastAPI 路由与业务服务层
│   ├── config/              # 配置读取与常量定义
│   ├── core/                # 交易核算、企业事件、指标计算、行情采集与迁移元数据
│   ├── dao/                 # SQLite 数据访问层
│   ├── data_provider/       # 理杏仁 / TickFlow / AkShare / efinance 适配器
│   ├── migrations/          # Alembic 数据库迁移脚本
│   └── static/              # 前端静态页面、样式、脚本与 ECharts 静态资源
├── scripts/                 # 本地初始化、启动与自检脚本
├── docs/                    # 快速开始、配置说明与界面截图
├── .env.example             # 安全默认配置模板
├── requirements.txt         # 公开版运行依赖
└── CHANGELOG.md             # 公开版变更记录
```

---

## 许可证与致谢

* 本项目基于 **MIT License** 开源，详见 [LICENSE](LICENSE)。
* 前端图表采用 [Apache ECharts](https://echarts.apache.org/) 6.1.0（Apache License 2.0），随附于 `index_data/static/vendor/echarts/6.1.0/`，对应许可证与版权声明见同目录下的 `LICENSE` 与 `NOTICE`。
