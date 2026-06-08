import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

interface RawProjectConfig {
  repo?: string;
  token?: string;
  leaders?: string[];
  lockTtlMinutes?: number;
}

interface RawActorConfig {
  roles?: string[];
  githubAssignee?: string;
  displayName?: string;
}

interface RawTaskPoolConfig {
  defaultProject?: string;
  defaultActor?: string;
  projects?: Record<string, RawProjectConfig>;
  actors?: Record<string, RawActorConfig>;
}

export interface ProjectConfig {
  key: string;
  repo: string;
  token: string;
  leaders: string[];
  lockTtlMinutes: number;
}

export interface ActorProfile {
  id: string;
  roles: string[];
  githubAssignee?: string;
  displayName?: string;
}

function parseList(value: string | undefined) {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function positiveInt(value: unknown, fallback: number) {
  const parsed = typeof value === "number"
    ? value
    : Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function loadRawConfig(): RawTaskPoolConfig {
  const value = process.env.TASK_POOL_CONFIG;
  if (!value) return {};

  try {
    if (value.trim().startsWith("{")) {
      return JSON.parse(value) as RawTaskPoolConfig;
    }

    const filePath = resolve(value);
    if (!existsSync(filePath)) return {};
    return JSON.parse(readFileSync(filePath, "utf8")) as RawTaskPoolConfig;
  } catch (err: any) {
    throw new Error(`Invalid TASK_POOL_CONFIG: ${err?.message ?? String(err)}`);
  }
}

const rawConfig = loadRawConfig();
const envProject = process.env.TASK_POOL_PROJECT;
const envActor = process.env.TASK_POOL_ACTOR;
const envLockTtl = positiveInt(process.env.TASK_POOL_LOCK_TTL_MINUTES, 10);
const envLeaders = parseList(process.env.TASK_POOL_LEADERS);

const defaultProject =
  envProject ?? rawConfig.defaultProject ?? (process.env.GITHUB_REPO ? "default" : undefined);

const projects: Record<string, RawProjectConfig> = {
  ...(rawConfig.projects ?? {}),
};

if (defaultProject && process.env.GITHUB_REPO && !projects[defaultProject]) {
  projects[defaultProject] = {
    repo: process.env.GITHUB_REPO,
    token: process.env.GITHUB_TOKEN,
    leaders: envLeaders,
    lockTtlMinutes: envLockTtl,
  };
}

const actors = rawConfig.actors ?? {};

export const taskPoolConfig = {
  defaultProject,
  defaultActor: envActor ?? rawConfig.defaultActor,
  projects,
  actors,
};

export function resolveProjectKey(project?: string) {
  const key = project ?? taskPoolConfig.defaultProject;
  if (!key) {
    throw new Error("Missing project. Set TASK_POOL_PROJECT, GITHUB_REPO, or pass project.");
  }
  return key;
}

export function getProjectConfig(project?: string): ProjectConfig {
  const key = resolveProjectKey(project);
  const config = taskPoolConfig.projects[key];
  if (!config?.repo) {
    throw new Error(`Unknown task-pool project: ${key}`);
  }

  const token = config.token ?? process.env.GITHUB_TOKEN;
  if (!token) {
    throw new Error(`Missing GitHub token for project: ${key}`);
  }

  return {
    key,
    repo: config.repo,
    token,
    leaders: config.leaders ?? envLeaders,
    lockTtlMinutes: positiveInt(config.lockTtlMinutes, envLockTtl),
  };
}

export function resolveActor(actor?: string) {
  return actor ?? taskPoolConfig.defaultActor;
}

export function getActorProfile(actor?: string): ActorProfile | null {
  const id = resolveActor(actor);
  if (!id) return null;
  const config = taskPoolConfig.actors[id] ?? {};
  return {
    id,
    roles: config.roles ?? [],
    githubAssignee: config.githubAssignee,
    displayName: config.displayName,
  };
}

export function getActorRoles(actor: string | undefined, roles?: string[]) {
  return [...new Set([...(getActorProfile(actor)?.roles ?? []), ...(roles ?? [])])];
}

export function assertLeader(
  actor: string | undefined,
  action: string,
  project?: string
) {
  const config = getProjectConfig(project);
  if (config.leaders.length === 0) return;
  const resolvedActor = resolveActor(actor);
  if (!resolvedActor) {
    throw new Error(`${action} requires actor when project leaders are configured.`);
  }
  if (!config.leaders.includes(resolvedActor)) {
    throw new Error(`${resolvedActor} is not allowed to ${action} in project ${config.key}.`);
  }
}
