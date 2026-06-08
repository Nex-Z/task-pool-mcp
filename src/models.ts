export type TaskStatus =
  | "pending"
  | "blocked"
  | "available"
  | "assigned"
  | "in-progress"
  | "in-review"
  | "done";

export type Priority = "p0" | "p1" | "p2";

export interface Task {
  issue_number: number;
  title: string;
  description: string;
  status: TaskStatus;
  priority: Priority;
  assignee: string | null;
  assigned_to: string | null;
  required_roles: string[];
  depends_on: number[];
  claim_id: string | null;
  claimed_by: string | null;
  claimed_at: string | null;
  heartbeat_at: string | null;
  lease_expires_at: string | null;
  lease_expired: boolean;
  url: string;
}

export interface TaskMetadata {
  depends_on: number[];
  assigned_to?: string;
  required_roles?: string[];
  claim_id?: string;
  claimed_by?: string;
  claimed_at?: string;
  heartbeat_at?: string;
  lease_expires_at?: string;
}

export const STATUS_LABELS: Record<TaskStatus, string> = {
  pending: "tp:pending",
  blocked: "tp:blocked",
  available: "tp:available",
  assigned: "tp:assigned",
  "in-progress": "tp:in-progress",
  "in-review": "tp:in-review",
  done: "tp:done",
};

export const LABEL_TO_STATUS: Record<string, TaskStatus> = {
  "tp:pending": "pending",
  "tp:blocked": "blocked",
  "tp:available": "available",
  "tp:assigned": "assigned",
  "tp:in-progress": "in-progress",
  "tp:in-review": "in-review",
  "tp:done": "done",
};

export const DEFAULT_LEASE_MINUTES = 120;

const TASK_POOL_BLOCK_REGEX = /<!--\s*task-pool\s*\n([\s\S]*?)\n\s*-->/;
const METADATA_KEYS = [
  "depends_on",
  "assigned_to",
  "required_roles",
  "claim_id",
  "claimed_by",
  "claimed_at",
  "heartbeat_at",
  "lease_expires_at",
] as const;

function parseMetadataValue(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return value.trim();
  }
}

function parseOptionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function metadataLine(key: (typeof METADATA_KEYS)[number], value: unknown) {
  return `${key}: ${JSON.stringify(value)}`;
}

export function parseTaskMetadata(body: string): TaskMetadata {
  const match = body.match(TASK_POOL_BLOCK_REGEX);
  if (!match) return { depends_on: [] };

  const values: Partial<Record<(typeof METADATA_KEYS)[number], unknown>> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const lineMatch = line.match(/^\s*([a-z_]+):\s*(.*?)\s*$/);
    if (!lineMatch) continue;
    const key = lineMatch[1] as (typeof METADATA_KEYS)[number];
    if (!METADATA_KEYS.includes(key)) continue;
    values[key] = parseMetadataValue(lineMatch[2]);
  }

  const dependsOn = Array.isArray(values.depends_on)
    ? values.depends_on.filter((x): x is number => typeof x === "number")
    : [];
  const requiredRoles = Array.isArray(values.required_roles)
    ? values.required_roles.filter((x): x is string => typeof x === "string" && x.length > 0)
    : [];

  return {
    depends_on: dependsOn,
    assigned_to: parseOptionalString(values.assigned_to),
    required_roles: requiredRoles,
    claim_id: parseOptionalString(values.claim_id),
    claimed_by: parseOptionalString(values.claimed_by),
    claimed_at: parseOptionalString(values.claimed_at),
    heartbeat_at: parseOptionalString(values.heartbeat_at),
    lease_expires_at: parseOptionalString(values.lease_expires_at),
  };
}

export function injectTaskMetadata(body: string, metadata: TaskMetadata): string {
  const lines = [metadataLine("depends_on", metadata.depends_on)];

  for (const key of METADATA_KEYS) {
    if (key === "depends_on") continue;
    const value = metadata[key];
    if (value) lines.push(metadataLine(key, value));
  }

  const block = `<!-- task-pool\n${lines.join("\n")}\n-->`;
  if (TASK_POOL_BLOCK_REGEX.test(body)) {
    return body.replace(TASK_POOL_BLOCK_REGEX, block);
  }
  return body.trimEnd() + "\n\n" + block;
}

export function withTaskLease(
  metadata: TaskMetadata,
  claimed_by: string,
  claim_id: string,
  now = new Date(),
  leaseMinutes = DEFAULT_LEASE_MINUTES
): TaskMetadata {
  const timestamp = now.toISOString();
  return {
    ...metadata,
    claim_id,
    claimed_by,
    claimed_at: metadata.claimed_at ?? timestamp,
    heartbeat_at: timestamp,
    lease_expires_at: new Date(now.getTime() + leaseMinutes * 60_000).toISOString(),
  };
}

export function clearTaskLease(metadata: TaskMetadata): TaskMetadata {
  return {
    depends_on: metadata.depends_on,
    assigned_to: metadata.assigned_to,
    required_roles: metadata.required_roles,
  };
}

export function isTaskLeaseExpired(
  metadata: TaskMetadata,
  now = new Date()
): boolean {
  if (!metadata.lease_expires_at) return false;
  const expiresAt = Date.parse(metadata.lease_expires_at);
  return Number.isFinite(expiresAt) && expiresAt <= now.getTime();
}

export function parseDependsOn(body: string): number[] {
  return parseTaskMetadata(body).depends_on;
}

export function injectDependsOn(body: string, depends_on: number[]): string {
  return injectTaskMetadata(body, {
    ...parseTaskMetadata(body),
    depends_on,
  });
}
