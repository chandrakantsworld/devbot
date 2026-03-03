import type { DevIssueFixerConfig } from "../types.js";
import type { Issue } from "../types.js";
import { logInfo } from "../logger.js";
import { fetchJiraIssues } from "./jira.js";
import { fetchGitHubIssues } from "./github.js";
import { fetchGitLabIssues } from "./gitlab.js";

export async function fetchIssues(config: DevIssueFixerConfig): Promise<Issue[]> {
  const [jiraIssues, githubIssues, gitlabIssues] = await Promise.all([
    fetchJiraIssues(config),
    fetchGitHubIssues(config),
    fetchGitLabIssues(config),
  ]);
  const total = jiraIssues.length + githubIssues.length + gitlabIssues.length;
  logInfo("sources: fetchIssues", {
    jira: jiraIssues.length,
    github: githubIssues.length,
    gitlab: gitlabIssues.length,
    total,
  });
  return [...jiraIssues, ...githubIssues, ...gitlabIssues];
}
