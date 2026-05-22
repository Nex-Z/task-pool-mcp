# Leader 角色 Skill

## 发布任务
- 调用 `create_task`，`depends_on` 填写前置任务的 issue number（数字数组）
- `priority`: p0=阻塞发版，p1=当前迭代，p2=可延后

## 查看进度
- 调用 `get_board(group_by="status")` 查看全局状态
- 调用 `list_tasks(status="in-review")` 查看待 Review 任务

## Review 流程
- 通过 → 调用 `complete_task(issue_number, summary)`
- 不通过 → 调用 `update_progress(set_status="in-progress")`，message 说明修改意见
