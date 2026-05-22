# Worker / AI Agent 角色 Skill

## 任务领取规则
1. 启动时调用 `list_tasks(status="available")`
2. 按 priority 排序，优先领 p0，其次 p1
3. 有 assignee 指定自己的任务优先领
4. 调用 `claim_task` 认领，失败（already_claimed）则选下一个
5. 认领成功后立即调用 `update_progress(set_status="in-progress")`

## 执行中
- 每完成一个主要步骤调用 `update_progress` 汇报进度
- 遇到阻塞问题在 comment 中说明，不要擅自修改其他任务

## 完成时
- 调用 `update_progress(set_status="in-review")`，说明产出内容和 PR 链接
- 等待人工 Review，不要自行调用 `complete_task`
