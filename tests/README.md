# 可重复测试

请获取完整 Git 历史和标签。升级测试使用社区版 v1.1.0 与 v1.2.0 两个固定提交，独立部署检查会在临时目录重新启动当前提交可达的最新稳定标签。

使用 Node 24、Python 3.14、JDK 17、Android SDK 35、Build Tools 35.0.0、Playwright 1.62.1 及 Chromium。设置 JAVA_HOME、ANDROID_HOME、ANDROID_BUILD_TOOLS 并安装中文字体。测试使用临时账号和数据库，无需模拟器、正式账号或签名私钥。

```sh
npm install --no-save --package-lock=false --ignore-scripts playwright@1.62.1
npx playwright install --with-deps chromium
node tests/run.mjs all
node tests/run.mjs deployed
```

| 分组 | 检查范围 |
| --- | --- |
| unit | 社区版域名与包名、导入、账号、本地记录、计划、历史、服务校验、发布规则 |
| integration | 账号隔离、同步、冲突、兼容和备份 |
| smoke | 手机交互与候选版本的匿名访问限制 |
| android | 签名、包名、权限、源码编译及 JVM 桥接 |
| upgrade | 联网升级、离线补传、旧预览复核、断网重开 |
| edge | 边界输入、错误数据拒绝与重连交互 |
| deployed | 隔离运行最新稳定版，检查登录入口、会话与数据、私有模块、静态文件、APK 和二维码 |
| live | 在自己的可信环境显式设置 FITNESS_PUBLIC_HOST 后，匿名访问对应 HTTPS 服务，按当前检出的版本比对文件 |

使用 `node tests/run.mjs 分组名` 运行单组。公开 CI 运行 all 和 deployed，避免将外部贡献代码指向实际用户的服务器。live 需在自托管环境使用与部署相同的文件。测试日志在 tests/.results，失败或跳过将返回非零退出码。
