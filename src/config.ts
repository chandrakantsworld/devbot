import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { logDebug, logInfo } from "./logger.js";
import type { DevIssueFixerConfig } from "./types.js";

function env(key: string): string | undefined {
  return process.env[key]?.trim() || undefined;
}

function getDefaultStateDir(): string {
  return path.join(os.homedir(), ".devbot");
}

function getStateDir(): string {
  return env("DEV_ISSUE_FIXER_STATE_DIR") ?? getDefaultStateDir();
}

export function getDevIssueFixerStorePath(): string {
  return path.join(getStateDir(), "runs.json");
}

/** Path to persisted config file. Env vars override file when loading. */
export function getDevIssueFixerConfigPath(): string {
  return path.join(getStateDir(), "config.json");
}

/** Read config from file. Returns null if file missing or invalid. */
export async function readConfigFromFile(
  configPath: string,
): Promise<Partial<DevIssueFixerConfig> | null> {
  try {
    const raw = await fs.readFile(configPath, "utf-8");
    const parsed = JSON.parse(raw) as unknown;
    if (parsed != null && typeof parsed === "object") return parsed as Partial<DevIssueFixerConfig>;
  } catch {
    // file missing or invalid
  }
  return null;
}

/** Write config to file. Creates state dir if needed. */
export async function writeConfigToFile(
  configPath: string,
  config: DevIssueFixerConfig,
): Promise<void> {
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  await fs.writeFile(configPath, JSON.stringify(config, null, 2), "utf-8");
  logInfo("config: written", { path: configPath });
}

/** Agent workspace dir (AGENTS.md, MEMORY.md, memory/*.md). Default: ~/.devbot/workspace */
export function getDevIssueFixerWorkspacePath(): string {
  const custom = env("DEV_ISSUE_FIXER_WORKSPACE");
  if (custom) return path.resolve(custom);
  const stateDir = env("DEV_ISSUE_FIXER_STATE_DIR") ?? getDefaultStateDir();
  return path.join(stateDir, "workspace");
}

/** Build config from file (if present) then apply env overrides. Options override both. */
export async function loadDevIssueFixerConfig(options?: {
  workspaceDir?: string;
  repoPath?: string;
  baseBranch?: string;
  configPath?: string;
}): Promise<DevIssueFixerConfig> {
  const configPath = options?.configPath ?? getDevIssueFixerConfigPath();
  const fromFile = await readConfigFromFile(configPath);

  const repoPath =
    options?.repoPath ??
    options?.workspaceDir ??
    env("REPO_PATH") ??
    (fromFile?.repoPath as string | undefined) ??
    ".";
  const baseBranch =
    options?.baseBranch ?? env("BASE_BRANCH") ?? (fromFile?.baseBranch as string | undefined) ?? "main";
  const skillsDirsEnv = env("DEV_ISSUE_FIXER_SKILLS_DIRS")?.split(",").map((s) => s.trim()).filter(Boolean);
  const skillsDirsFile = fromFile?.skillsDirs as string[] | undefined;
  const skillsDirs = skillsDirsEnv?.length ? skillsDirsEnv : skillsDirsFile;

  const config: DevIssueFixerConfig = {
    repoPath: path.resolve(repoPath),
    baseBranch,
    ...(skillsDirs?.length ? { skillsDirs } : {}),
  };

  const jiraBaseUrl = env("JIRA_BASE_URL") ?? (fromFile?.jira as { baseUrl?: string } | undefined)?.baseUrl;
  const jiraToken = env("JIRA_API_TOKEN") ?? (fromFile?.jira as { apiToken?: string } | undefined)?.apiToken;
  const defaultJql = env("JIRA_JQL_DEFAULT") ?? "status != Done";
  if (jiraBaseUrl && jiraToken) {
    const fromJira = fromFile?.jira as { email?: string; jql?: string } | undefined;
    config.jira = {
      baseUrl: jiraBaseUrl.replace(/\/$/, ""),
      email: env("JIRA_EMAIL") ?? fromJira?.email ?? "",
      apiToken: jiraToken,
      jql: env("JIRA_JQL") ?? fromJira?.jql ?? defaultJql,
    };
  }

  const githubToken = env("GITHUB_TOKEN") ?? (fromFile?.github as { token?: string } | undefined)?.token;
  const githubOwner = env("GITHUB_OWNER") ?? (fromFile?.github as { owner?: string } | undefined)?.owner;
  const githubRepo = env("GITHUB_REPO") ?? (fromFile?.github as { repo?: string } | undefined)?.repo;
  const githubApiBaseUrl =
    env("GITHUB_API_URL") ?? (fromFile?.github as { apiBaseUrl?: string } | undefined)?.apiBaseUrl;
  if (githubToken && githubOwner && githubRepo) {
    const labelsEnv = env("GITHUB_ISSUES_LABELS")?.split(",").map((s) => s.trim()).filter(Boolean);
    const labelsFile = (fromFile?.github as { issuesLabels?: string[] } | undefined)?.issuesLabels;
    config.github = {
      token: githubToken,
      owner: githubOwner,
      repo: githubRepo,
      ...(githubApiBaseUrl ? { apiBaseUrl: githubApiBaseUrl.replace(/\/$/, "") } : {}),
      issuesLabels: labelsEnv?.length ? labelsEnv : labelsFile,
    };
  }

  const gitlabHost =
    env("GITLAB_HOST") ?? (fromFile?.gitlab as { host?: string } | undefined)?.host ?? "https://gitlab.com";
  const gitlabToken = env("GITLAB_TOKEN") ?? (fromFile?.gitlab as { token?: string } | undefined)?.token;
  const gitlabProjectId =
    env("GITLAB_PROJECT_ID") ?? (fromFile?.gitlab as { projectId?: string } | undefined)?.projectId;
  if (gitlabToken && gitlabProjectId) {
    const labelsEnv = env("GITLAB_ISSUES_LABELS")?.split(",").map((s) => s.trim()).filter(Boolean);
    const labelsFile = (fromFile?.gitlab as { issuesLabels?: string[] } | undefined)?.issuesLabels;
    config.gitlab = {
      host: gitlabHost.replace(/\/$/, ""),
      token: gitlabToken,
      projectId: gitlabProjectId,
      issuesLabels: labelsEnv?.length ? labelsEnv : labelsFile,
    };
  }

  const sources = [
    config.jira && "jira",
    config.github && "github",
    config.gitlab && "gitlab",
  ].filter(Boolean) as string[];
  logDebug("config: load", { repoPath: config.repoPath, baseBranch: config.baseBranch, sources });
  return config;
}
