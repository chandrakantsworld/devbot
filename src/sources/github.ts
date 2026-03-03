import type { DevIssueFixerConfig } from "../types.js";
import type { Issue } from "../types.js";
import { logInfo, logDebug } from "../logger.js";

export async function fetchGitHubIssues(config: DevIssueFixerConfig): Promise<Issue[]> {
  const { github } = config;
  if (!github) return [];

  const baseUrl = github.apiBaseUrl ?? "https://api.github.com";
  const labels = github.issuesLabels?.length
    ? `&labels=${github.issuesLabels.map(encodeURIComponent).join(",")}`
    : "";
  const url = `${baseUrl}/repos/${github.owner}/${github.repo}/issues?state=open&per_page=20${labels}`;

  const res = await fetch(url, {
    headers: {
      Accept: "application/vnd.github.v3+json",
      Authorization: `Bearer ${github.token}`,
    },
  });

  if (!res.ok) {
    throw new Error(`GitHub API error ${res.status}: ${await res.text()}`);
  }

  const data = (await res.json()) as Array<{
    number: number;
    title: string;
    body: string | null;
    html_url?: string;
  }>;

  logInfo("github: fetched", { count: data.length, keys: data.map((i) => `#${i.number}`) });
  logDebug("github: requested", { owner: github.owner, repo: github.repo, labels: github.issuesLabels });
  return data.map((i) => ({
    key: `#${i.number}`,
    summary: i.title,
    description: i.body ?? "",
    url: i.html_url,
    source: "github" as const,
  }));
}
