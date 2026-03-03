/**
 * Workflow states: DISCOVERED → TRIAGED → … → MR_OPENED → DONE | BLOCKED.
 */
export const WORKFLOW_STATES = [
  "DISCOVERED",
  "TRIAGED",
  "REPRODUCING",
  "TEST_AUTHORED",
  "FIXING",
  "REVIEW_PENDING",
  "READY_TO_MR",
  "MR_OPENED",
  "DONE",
  "BLOCKED",
] as const;

export type WorkflowState = (typeof WORKFLOW_STATES)[number];

export interface Issue {
  key: string;
  summary: string;
  description: string;
  url?: string;
  source: "jira" | "github" | "gitlab";
}

export interface ResolverRun {
  id: string;
  issueKey: string;
  state: WorkflowState;
  repoPath: string;
  baseBranch: string;
  branchName?: string;
  prUrl?: string;
  createdAtMs: number;
  updatedAtMs: number;
  error?: string;
  meta?: Record<string, unknown>;
}

export interface DevIssueFixerConfig {
  repoPath: string;
  baseBranch: string;
  /** Extra directories to load skills from (each can contain skills/ or .agents/skills/). */
  skillsDirs?: string[];
  jira?: {
    baseUrl: string;
    email: string;
    apiToken: string;
    jql: string;
  };
  github?: {
    token: string;
    owner: string;
    repo: string;
    /** API base URL (default https://api.github.com; set for GitHub Enterprise). */
    apiBaseUrl?: string;
    issuesLabels?: string[];
  };
  gitlab?: {
    host: string;
    token: string;
    projectId: string;
    issuesLabels?: string[];
  };
}
