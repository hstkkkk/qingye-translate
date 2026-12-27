# 青页翻译

**[⬇ 下载最新版插件（ZIP）](https://github.com/hstkkkk/qingye-translate/releases/latest/download/QingYe.zip)**　·　[查看最新发布说明](https://github.com/hstkkkk/qingye-translate/releases/latest)

用自己选择的大模型，把外语网页翻译成简体中文。适用于 Chrome 110 及以上版本，解压后即可加载，无需编译。

## 安装与首次使用

1. **下载并解压。** 解压 `QingYe.zip`，将 `QingYe` 文件夹放到方便长期保留的位置。安装后请不要移动或删除它。
2. **打开扩展管理页。** 在 Chrome 地址栏输入 `chrome://extensions/` 并按回车，开启右上角的「开发者模式」。
3. **加载插件。** 点击「加载已解压的扩展程序」，选择直接包含 `manifest.json` 的 **`QingYe` 文件夹**。
4. **配置翻译服务。** 选择兼容 OpenAI Chat Completions 的云端或本地服务，在自动打开的设置页填写 Base URL、API Key 和模型名称（Model ID）。点击「测试连接」，成功后点击「保存设置」。
5. **试译一个网页。** 打开或刷新外语网页，插件默认会自动翻译。也可以点击 Chrome 工具栏中的「青页翻译」，选择「翻译此页」。

> 安装包不含 API Key。请在扩展设置页填写自己的密钥，插件会将其保存在本机 Chrome 的扩展存储中。请勿将密钥写入源码或截图。测试连接和翻译会调用你配置的服务，可能产生费用。该服务会收到待翻译的文字，访问敏感网页前请关闭自动翻译或设置站点例外。

[查看接口配置示例、后缀规则、隐私说明和常见问题](QingYe/README.md)

## 主要功能

- 在浏览器本地识别网页语言，识别过程不消耗模型 Token。
- 可按域名或路径后缀自动翻译，也可单独暂停某个网站。
- 优先翻译屏幕附近的文字，滚动和网页内容变化时继续翻译。
- 在同一页面切换原文和译文时复用已有译文。刷新页面会清空缓存。

## 开发与测试

运行测试需要 Node.js 24.15 或更高的 24.x 版本，或 Node.js 26 及以上。测试使用模拟接口和临时浏览器配置，无需提供真实密钥。

```sh
git clone https://github.com/hstkkkk/qingye-translate.git
cd qingye-translate
npm ci
npm test
```

运行设置页、弹窗和网页翻译的浏览器测试前，先安装 Playwright 使用的 Chromium。

```sh
npx playwright install chromium
npm run test:browser
```

也可以通过环境变量 `CHROME_BIN` 指定支持加载未打包扩展的 Chrome for Testing 可执行文件。

## 发布新版

确保版本标签与 `QingYe/manifest.json` 中的版本号一致，标签可带 `v` 前缀。通过 GitHub 网页或 GitHub CLI 发布 Release 后，[打包工作流](.github/workflows/release-zip.yml) 会将随附的 `QingYe-<版本号>.zip` 复制为 `QingYe.zip`。如果没有随附安装包，工作流会从该标签的 `QingYe/` 目录打包。

首页下载链接始终使用最新正式版的 `QingYe.zip`。如需补传，可在 [GitHub Actions](https://github.com/hstkkkk/qingye-translate/actions/workflows/release-zip.yml) 手动运行工作流。已有的同名安装包会保留。
