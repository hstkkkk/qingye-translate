# 青页翻译

用自己选择的大模型，把外语网页翻译成简体中文。支持兼容 OpenAI Chat Completions 的云端服务和本地模型。

- 在浏览器本地识别网页语言，识别过程不消耗模型 Token。
- 可按域名或路径后缀自动翻译，也可单独暂停某个网站。
- 优先翻译屏幕附近的文字，滚动和网页内容变化时继续翻译。
- 在同一页面切换原文和译文时复用已有译文。刷新页面会清空缓存。

## 在 Chrome 中使用

1. 下载并解压仓库，或运行 `git clone https://github.com/hstkkkk/qingye-translate.git`。
2. 打开 `chrome://extensions`，开启「开发者模式」，点击「加载已解压的扩展程序」，选择仓库中的 **`QingYe/`** 文件夹。无需编译。
3. 在扩展设置页填写 Base URL、API Key 和模型名称。测试连接并保存后，打开或刷新外语网页。

API Key 只需在扩展设置页填写，保存在 Chrome 的本机扩展存储中。请勿将密钥写入源码、提交到 Git 或放进截图。测试连接和翻译网页会调用所配置的服务，可能产生费用。翻译时，服务会收到待翻译的文字，访问含有隐私信息的网页前请关闭自动翻译或设置站点例外。

[查看详细配置、后缀示例、隐私说明和常见问题](QingYe/README.md)

## 开发与测试

运行测试需要 Node.js 24.15 或更高的 24.x 版本，或 Node.js 26 及以上。测试使用模拟接口和临时浏览器配置，无需提供真实密钥。

```sh
npm ci
npm test
```

运行设置页、弹窗和网页翻译的浏览器测试前，先安装 Playwright 使用的 Chromium。

```sh
npx playwright install chromium
npm run test:browser
```

也可以通过环境变量 `CHROME_BIN` 指定支持加载未打包扩展的 Chrome for Testing 可执行文件。
