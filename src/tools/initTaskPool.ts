import { randomUUID } from "node:crypto";
import { z } from "zod";
import { assertLeader, resolveActor } from "../config.js";
import { getGithubContext } from "../github.js";
import { STATUS_LABELS } from "../models.js";

const REQUIRED_LABELS = [
  ...Object.values(STATUS_LABELS).map((name) => ({
    name,
    color: "0969da",
    description: "task-pool status",
  })),
  { name: "p0", color: "cf222e", description: "task-pool priority: release blocker" },
  { name: "p1", color: "bf8700", description: "task-pool priority: current iteration" },
  { name: "p2", color: "6e7781", description: "task-pool priority: deferrable" },
];

export const initTaskPoolSchema = z.object({
  project: z.string().min(1).optional(),
  actor: z.string().min(1).optional(),
  check_lock: z.boolean().optional().default(true),
});

export type InitTaskPoolInput = z.infer<typeof initTaskPoolSchema>;

async function checkGitRefLockPermission(project?: string) {
  const { octokit, owner, repo } = getGithubContext(project);
  const { data: repository } = await octokit.rest.repos.get({ owner, repo });
  const { data: defaultRef } = await octokit.rest.git.getRef({
    owner,
    repo,
    ref: `heads/${repository.default_branch}`,
  });

  const ref = `tags/task-pool-init-check/${randomUUID()}`;
  await octokit.rest.git.createRef({
    owner,
    repo,
    ref: `refs/${ref}`,
    sha: defaultRef.object.sha,
  });
  await octokit.rest.git.deleteRef({ owner, repo, ref });
}

export async function initTaskPool(input: InitTaskPoolInput) {
  const { project, actor, check_lock } = input;
  const resolvedActor = resolveActor(actor);
  const { octokit, owner, repo, project: projectKey } = getGithubContext(project);

  assertLeader(resolvedActor, "init_task_pool", project);

  const labels = await octokit.paginate(octokit.rest.issues.listLabelsForRepo, {
    owner,
    repo,
    per_page: 100,
  });
  const existing = new Set(labels.map((label) => label.name));
  const created: string[] = [];
  const already_exists: string[] = [];

  for (const label of REQUIRED_LABELS) {
    if (existing.has(label.name)) {
      already_exists.push(label.name);
      continue;
    }
    await octokit.rest.issues.createLabel({
      owner,
      repo,
      name: label.name,
      color: label.color,
      description: label.description,
    });
    created.push(label.name);
  }

  let lock_check: "skipped" | "ok" | "failed" = "skipped";
  let lock_error: string | null = null;
  if (check_lock) {
    try {
      await checkGitRefLockPermission(project);
      lock_check = "ok";
    } catch (err: any) {
      lock_check = "failed";
      lock_error = err?.message ?? String(err);
    }
  }

  return {
    project: projectKey,
    repo: `${owner}/${repo}`,
    labels: {
      created,
      already_exists,
    },
    lock_check,
    lock_error,
    ready: lock_check !== "failed",
  };
}
