# Leader 角色 Skill

## 初始化
- 新项目先调用 `init_task_pool(actor="<自己>")` 创建缺失 labels 并检查 Git ref lock 权限

## 发布任务
- 调用 `create_task(actor="<自己>")`，`depends_on` 填写前置任务的 issue number（数字数组）
- 指定个人/agent → `assigned_to="<actor-id>"`
- 指定职位可领 → `required_roles=["frontend"]`
- `priority`: p0=阻塞发版，p1=当前迭代，p2=可延后

## 查看进度
- 调用 `get_board(group_by="status")` 查看全局状态
- 调用 `list_tasks(status="in-review")` 查看待 Review 任务
- 关注返回中的 `lease_expired=true` 任务；确认无进展后调用 `reclaim_task`

## Review 流程
- 通过 → 调用 `complete_task(actor="<自己>", issue_number, summary)`
- 不通过 → 调用 `update_progress(set_status="in-progress")`，message 说明修改意见

## 异常恢复
- 批量检查 → 调用 `sweep_stale_tasks(actor="<自己>", dry_run=true)` 预览过期任务
- 批量回收 → 调用 `sweep_stale_tasks(actor="<自己>")`
- 单个 lease 过期 → 调用 `reclaim_task(actor="<自己>", issue_number, reason)` 释放回 `available`
- 需要直接交给其他人 → 调用 `reclaim_task(actor="<自己>", issue_number, assigned_to="<actor-id>", reason)`
- 明确确认 agent 中断但 lease 未过期 → 调用 `reclaim_task(actor="<自己>", force=true, reason)`
