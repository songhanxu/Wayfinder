# 路书 · Wayfinder · 把目标走到终点

设定一个有截止日的目标，比如考一场试、跑一场比赛、完成一个作品、存一笔钱。路书会把它拆成每周做得到的计划，每天陪你说两句、对一次账。当工作或生活打乱了节奏，它会帮你：

1. **找出落后的真正原因**：是时间不够、任务太难、不想做，还是出了意外。
2. **重排一个还能完成的计划**：截止日能改就顺延，不能改就缩小范围、保住最核心的部分。
3. **看到重排之后是否真的有效**：下一周的完成情况会和上一周放在一起对比。

主打的宣传场景是在职备考（例如“12 周后考雅思，工作忙到打乱计划”），但不限于备考：任何有截止日的个人目标都适用。

> 工程目录与 Xcode 工程名为 `Wayfinder`，产品中文名称是「路书」（服务器目录统一为 `/root/Wayfinder`，仅绑定 `127.0.0.1:8787` 并接入共享网络 `app_gateway`，域名 `lushu.space` 与数据库 `data/lushu.db` 保持不变）。

- `server/`：Node.js 后端（零依赖），所有 AI 能力和数据都在这里
- `src/`：Web 端（React + Vite），iOS / 微信风格的移动优先界面
- `ios/`：iOS 原生 App（SwiftUI，iOS 17+），和 Web 端共用同一套后端 API
- `site/`：官网（首页、我的记录），后端直接提供，地址是服务器根路径 `/` 和 `/records.html`
- `miniprogram/`：微信小程序（原生 WXML/WXSS/JS，无需构建），沿用 iOS 端的界面和交互

## 本地运行

使用 Node.js 22.13 或更高版本。项目独立存放，本地预览不需要短信或模型密钥。

```bash
npm ci
npm run build
npm start
```

打开 [官网](http://127.0.0.1:8787/)、[Web 应用](http://127.0.0.1:8787/app/) 或 [我的记录](http://127.0.0.1:8787/records.html)。开发 Web 时分两个终端运行 `npm run server` 和 `npm run dev`，访问 http://127.0.0.1:5173/app/ 。开发服务器只监听本机。配置可从 `.env.example` 复制到 `.env`，外部环境变量优先。

## 账号、数据与云端 AI

- 初次打开会取得独立的访客会话，同意当前版本协议后可开始记录。访客凭证保存在设备上。清除本机存储前请用新手机号绑定，登录已有手机号会切换到已有账号。
- 未配置腾讯云短信时，本地开发环境模拟发码并回填。生产环境强制会话校验，缺少短信配置时拒绝发码。不要将本地开发服务暴露在公网。
- 默认使用服务器上的规则分析。配置模型后，用户还需要在“我的”中单独授权。财务资料默认不参与分析。更改政策时同步更新 `server/store/accounts.ts` 的协议版本与两份协议正文。
- 数据库默认在 `data/lushu.db`，由 Node 内置 SQLite 自动建表、迁移。主数据和示例数据分别存放。老版 JSON 迁移到旧默认账号，生产环境不会自动把它分配给任意访客。迁移前先保留原始文件。
- 见 [表结构](server/store/schema.ts)、[账号与会话](server/store/accounts.ts)、[数据空间](server/store/spaces.ts) 和 [模型配额](server/ai-access.ts)。

## iOS 与小程序

- Xcode 打开 `ios/Wayfinder.xcodeproj`，Debug 模拟器默认连接本机 8787 端口。语音复盘首次使用时请求麦克风和语音识别权限。内测版 Release 暂用 `https://hanxusong.asia/wayfinder`，待新域名和 HTTPS 验证通过后再切换至 `https://api.lushu.space`。
- 在 Signing & Capabilities 核对 Team 和 Bundle ID `space.lushu.app`。签名后进行真机录音、拒绝权限、退后台、换账号、导出和注销测试，再准备 TestFlight。
- 微信开发者工具导入 `miniprogram/`，核对项目 AppID。开发版可切换调试地址。体验版和正式版使用 `https://api.lushu.space`，需将其配置为 request 合法域名。协议正文走同域 JSON。小程序复盘使用文字输入。

## 验证与发布

```bash
npm test
npm run smoke
npm run db:check
npm run build
```

前三条使用临时数据，覆盖会话、隐私、模型限额、备份恢复、小程序配置、核心业务流程与 SQLite 往返。单独的 `npm run llm-check` 可能调用真实模型并产生费用。

服务器准备、启用 HTTPS、回滚和备份步骤见 [部署说明](ops/README.md)。
