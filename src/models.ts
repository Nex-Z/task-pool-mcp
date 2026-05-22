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
  depends_on: number[];
  url: string;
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

const DEPENDS_ON_REGEX = /<!--\s*task-pool\s*\n\s*depends_on:\s*(\[[^\]]*\])\s*\n\s*-->/;

export function parseDependsOn(body: string): number[] {
  const match = body.match(DEPENDS_ON_REGEX);
  if (!match) return [];
  try {
    const parsed = JSON.parse(match[1]);
    if (Array.isArray(parsed)) {
      return parsed.filter((x): x is number => typeof x === "number");
    }
  } catch {
    // ignore parse errors
  }
  return [];
}

export function injectDependsOn(body: string, depends_on: number[]): string {
  const block = `<!-- task-pool\ndepends_on: ${JSON.stringify(depends_on)}\n-->`;
  if (DEPENDS_ON_REGEX.test(body)) {
    return body.replace(DEPENDS_ON_REGEX, block);
  }
  return body.trimEnd() + "\n\n" + block;
}
