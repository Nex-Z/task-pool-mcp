import { randomUUID } from "node:crypto";
import { getProjectConfig } from "./config.js";
import { getGithubContext, type GithubContext } from "./github.js";

export class IssueLockBusyError extends Error {
  constructor(
    public readonly issueNumber: number,
    public readonly expiresAt: string | null
  ) {
    super(`Issue #${issueNumber} is locked.`);
  }
}

interface IssueLock {
  project: string;
  issueNumber: number;
  lockId: string;
  ref: string;
}

function lockRef(issueNumber: number) {
  return `tags/task-pool-locks/issue-${issueNumber}`;
}

function fullLockRef(issueNumber: number) {
  return `refs/${lockRef(issueNumber)}`;
}

function lockTag(issueNumber: number, lockId: string) {
  return `task-pool-locks/issue-${issueNumber}/${lockId}`;
}

function parseLockMessage(message: string): { created_at?: string } {
  try {
    const parsed = JSON.parse(message);
    return typeof parsed === "object" && parsed ? parsed : {};
  } catch {
    return {};
  }
}

async function getDefaultBranchSha(ctx: GithubContext) {
  const { octokit, owner, repo } = ctx;
  const { data: repository } = await octokit.rest.repos.get({ owner, repo });
  const { data: ref } = await octokit.rest.git.getRef({
    owner,
    repo,
    ref: `heads/${repository.default_branch}`,
  });
  return ref.object.sha;
}

async function getExistingLockExpiresAt(ctx: GithubContext, issueNumber: number) {
  const { octokit, owner, repo } = ctx;
  try {
    const { data: ref } = await octokit.rest.git.getRef({
      owner,
      repo,
      ref: lockRef(issueNumber),
    });
    if (ref.object.type !== "tag") return null;

    const { data: tag } = await octokit.rest.git.getTag({
      owner,
      repo,
      tag_sha: ref.object.sha,
    });
    const metadata = parseLockMessage(tag.message ?? "");
    if (!metadata.created_at) return null;

    const createdAt = Date.parse(metadata.created_at);
    if (!Number.isFinite(createdAt)) return null;
    const { lockTtlMinutes } = getProjectConfig(ctx.project);
    return new Date(
      createdAt + lockTtlMinutes * 60_000
    ).toISOString();
  } catch {
    return null;
  }
}

async function deleteLockRef(ctx: GithubContext, issueNumber: number) {
  const { octokit, owner, repo } = ctx;
  try {
    await octokit.rest.git.deleteRef({
      owner,
      repo,
      ref: lockRef(issueNumber),
    });
  } catch {
    // The lock may have already been released by another caller.
  }
}

async function acquireIssueLock(
  project: string | undefined,
  issueNumber: number,
  actor?: string,
  retryAfterStale = true
): Promise<IssueLock> {
  const ctx = getGithubContext(project);
  const { octokit, owner, repo } = ctx;
  const lockId = randomUUID();
  const now = new Date();
  const targetSha = await getDefaultBranchSha(ctx);
  const { data: tag } = await octokit.rest.git.createTag({
    owner,
    repo,
    tag: lockTag(issueNumber, lockId),
    message: JSON.stringify({
      issue_number: issueNumber,
      lock_id: lockId,
      actor: actor ?? null,
      created_at: now.toISOString(),
    }),
    object: targetSha,
    type: "commit",
    tagger: {
      name: "task-pool-mcp",
      email: "task-pool-mcp@example.invalid",
      date: now.toISOString(),
    },
  });

  try {
    await octokit.rest.git.createRef({
      owner,
      repo,
      ref: fullLockRef(issueNumber),
      sha: tag.sha,
    });
    return { project: ctx.project, issueNumber, lockId, ref: lockRef(issueNumber) };
  } catch (err: any) {
    const expiresAt = await getExistingLockExpiresAt(ctx, issueNumber);
    const expired = expiresAt ? Date.parse(expiresAt) <= Date.now() : false;
    if (retryAfterStale && expired) {
      await deleteLockRef(ctx, issueNumber);
      return acquireIssueLock(project, issueNumber, actor, false);
    }
    if (err?.status === 422) {
      throw new IssueLockBusyError(issueNumber, expiresAt);
    }
    throw err;
  }
}

export async function withIssueLock<T>(
  project: string | undefined,
  issueNumber: number,
  actor: string | undefined,
  fn: () => Promise<T>
): Promise<T> {
  const lock = await acquireIssueLock(project, issueNumber, actor);
  try {
    return await fn();
  } finally {
    await deleteLockRef(getGithubContext(lock.project), lock.issueNumber);
  }
}
