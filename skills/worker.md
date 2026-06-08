# Worker / AI Agent 角色 Skill

## 任务领取规则
1. 启动时先调用 `list_tasks(status="assigned", assigned_to="<自己>")` 查看直接指派给自己的任务
2. 若无直接指派，再调用 `list_tasks(status="available", roles=["<职位>"])`
3. 按 priority 排序，优先领 p0，其次 p1
4. 对 `available` 任务调用 `claim_task(actor="<自己>", roles=["<职位>"])` 认领，失败（already_claimed / claim_conflict / lock_busy / missing_required_role）则选下一个
5. 开始执行时立即调用 `update_progress(actor="<自己>", set_status="in-progress")`

## 执行中
- 每完成一个主要步骤调用 `update_progress(actor="<自己>")` 汇报进度并刷新 heartbeat
- 遇到阻塞问题在 comment 中说明，不要擅自修改其他任务

## 完成时
- 调用 `update_progress(actor="<自己>", set_status="in-review")`，说明产出内容和 PR 链接
- 等待人工 Review，不要自行调用 `complete_task`
