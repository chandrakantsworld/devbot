import type { DevIssueFixerConfig } from "../types.js";
import type { Issue } from "../types.js";
import { logInfo, logDebug } from "../logger.js";

export async function fetchGitLabIssues(config: DevIssueFixerConfig): Promise<Issue[]> {
  const { gitlab } = config;
  if (!gitlab) return [];

  const baseUrl = gitlab.host.replace(/\/$/, "");
  logDebug("gitlab: requesting", { host: baseUrl, projectId: gitlab.projectId });
  const projectId = encodeURIComponent(gitlab.projectId);
  const labelsParam =
    gitlab.issuesLabels?.length
      ? `&labels[]=${gitlab.issuesLabels.map(encodeURIComponent).join("&labels[]=")}`
      : "";
  const url = `${baseUrl}/api/v4/projects/${projectId}/issues?state=opened&per_page=20${labelsParam}`;

  const res = await fetch(url, {
    headers: {
      "PRIVATE-TOKEN": gitlab.token,
    },
  });

  if (!res.ok) {
    throw new Error(`GitLab API error ${res.status}: ${await res.text()}`);
  }

  const data = (await res.json()) as Array<{
    iid: number;
    title: string;
    description: string | null;
    web_url?: string;
  }>;

  logInfo("gitlab: fetched", { count: data.length, keys: data.map((i) => `#${i.iid}`) });
  return data.map((i) => ({
    key: `#${i.iid}`,
    summary: i.title,
    description: i.description ?? "",
    url: i.web_url,
    source: "gitlab" as const,
  }));
}
