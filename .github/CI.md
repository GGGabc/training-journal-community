# 合并与发布

每次推送和 PR 更新会触发 [Training journal CI](https://github.com/GGGabc/training-journal-community/actions/workflows/quality.yml)。合并要求 PR 包含最新主分支，并通过 Training journal checks。测试失败、取消或跳过时，汇总检查不会放行。日志保留七天，不要在日志和测试里放入真实资料。

[Verified merge or release](https://github.com/GGGabc/training-journal-community/actions/workflows/promote.yml) 从 main 手动启动。默认为预演。合并操作填写同仓库的非草稿 PR 编号。发布操作填写与应用版本一致、尚未发布的语义版本号。正式执行前需取消预演。

工作流锁定候选提交，使用只读权限重跑测试，再核对主分支与候选提交是否变化。正式版还需 Verified release candidate 检查。发布时标签直接指向通过检查的提交，版本说明保存在 GitHub Release。写入任务仅运行主分支内的发布脚本，测试任务不接收部署凭据。

仓库规则由 GitHub 保存。其他仓库复制工作流后还需要自行配置主分支和标签规则。公开源码发布不操作任何自托管服务器。

正式发布分两步。发布复检通过后，独立任务使用 GitHub Actions 令牌向该次 main 提交写入 Verified release candidate 状态并附上复检链接。预演和合并均不写入这个状态。授权工作流结束后，[Publish verified release](https://github.com/GGGabc/training-journal-community/actions/workflows/publish.yml) 只接受本仓库 main 的已成功授权，按同一运行与尝试编号检查明细和提交。
