# 训练手记 · 社区版

[![自动化测试](https://github.com/GGGabc/training-journal-community/actions/workflows/quality.yml/badge.svg)](https://github.com/GGGabc/training-journal-community/actions/workflows/quality.yml) · [MIT](LICENSE) · [版本记录](CHANGELOG.md)

面向手机的自托管训练日志。可记录正式组和康复组、按天粘贴导入、套用日模板和周模板、设置休息时间、查看个人纪录与趋势。支持断网记组和同账号多设备同步。

## 试用和部署

本仓库使用保留示例域名 `fitness.example.org`。二维码和 `downloads/` 下的独立签名 APK 都是自动测试样本。它们不提供在线账号或可升级的正式客户端。

1. 准备 Python 3.10 以上版本。在仓库外安全生成一份仅本人可读的 UTF-8 JSON，顶层 `accounts` 数组需有十个对象，每个含 `username` 和 `password`，用户名从 `sample01` 到 `sample10`。分别使用独立生成的 16 到 128 位密码。切勿提交凭据或数据库。
2. 通过标准输入将 JSON 交给 `python server/serve.py --database /path/to/journal.sqlite3 --provision-accounts`。服务初始化后妥善保管凭据。
3. 将环境变量 `FITNESS_PUBLIC_ORIGIN` 设为自托管 HTTPS 站点的源，运行 `python server/serve.py --database /path/to/journal.sqlite3`。通过 HTTPS 反向代理将 `/fitness/` 和 `/api/fitness/` 转发至回环端口 8765，浏览器访问 `/fitness/`。
4. 对外提供下载前请替换入口二维码、默认服务器和应用标识，以自有密钥按 `python android-app/build.py --help` 构建 APK。测试包不能覆盖正式签名应用。个人记录、部署配置和密钥应保留在自己的环境中。

## 参与开发

新建分支提交变更，向 `main` 发起 PR。请只使用虚构的测试数据。参见[测试手册](tests/README.md)和[合并及发布说明](.github/CI.md)。

本项目采用 MIT 许可证。再分发时请保留[版权声明与许可文本](LICENSE)。
