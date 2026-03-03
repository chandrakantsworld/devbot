import type { DevIssueFixerConfig } from "../types.js";
import type { Issue } from "../types.js";
import { logInfo, logDebug } from "../logger.js";

export async function fetchJiraIssues(config: DevIssueFixerConfig): Promise<Issue[]> {
  const { jira } = config;
  if (!jira) return [];

  const url = `${jira.baseUrl}/rest/api/3/search/jql`;
  logDebug("jira: requesting", { url: `${jira.baseUrl}/rest/api/3/search/jql`, jql: jira.jql });
  const auth = Buffer.from(`${jira.email}:${jira.apiToken}`).toString("base64");
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: `Basic ${auth}`,
    },
    body: JSON.stringify({
      jql: jira.jql,
      maxResults: 20,
      fields: ["summary", "description", "status"],
    }),
  });

  if (!res.ok) {
    throw new Error(`Jira API error ${res.status}: ${await res.text()}`);
  }

  const data = (await res.json()) as {
    issues?: Array<{
      key: string;
      fields?: { summary?: string; description?: string };
      self?: string;
    }>;
  };

  const issues = (data.issues ?? []).map((i) => ({
    key: i.key,
    summary: i.fields?.summary ?? "",
    description: typeof i.fields?.description === "string" ? i.fields.description : "",
    url: i.self ? `${jira.baseUrl}/browse/${i.key}` : undefined,
    source: "jira" as const,
  }));
  logInfo("jira: fetched", { count: issues.length, keys: issues.map((i) => i.key) });
  return issues;
}
