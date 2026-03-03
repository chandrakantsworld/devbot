import OpenAI from "openai";
import { logDebug } from "../logger.js";

export interface LLMOptions {
  apiKey: string;
  model?: string;
  baseURL?: string;
}


export interface LLMResponse {
  content: string | null;
  toolCalls: Array<{ id: string; name: string; arguments: string }>;
  finishReason: string;
}

export function createLLMClient(options: LLMOptions): OpenAI {
  const { apiKey, baseURL } = options;
  logDebug("llm: createClient", { baseURL: baseURL ?? "default", hasApiKey: !!apiKey });
  return new OpenAI({
    apiKey,
    ...(baseURL ? { baseURL } : {}),
  });
}

export async function chatWithTools(
  client: OpenAI,
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  tools: OpenAI.Chat.Completions.ChatCompletionTool[],
  options: { model?: string } = {},
): Promise<LLMResponse> {
  const model = options.model ?? "gpt-4o-mini";
  logDebug("llm: chatWithTools", { model, messageCount: messages.length, toolsCount: tools.length });
  const response = await client.chat.completions.create({
    model,
    messages: messages as OpenAI.Chat.Completions.ChatCompletionMessageParam[],
    tools: tools.length > 0 ? tools : undefined,
    tool_choice: tools.length > 0 ? "auto" : undefined,
  });

  const choice = response.choices?.[0];
  if (!choice) {
    logDebug("llm: chatWithTools", { error: "No response choice" });
    throw new Error("No response choice from LLM");
  }

  const msg = choice.message;
  const toolCalls = (msg.tool_calls ?? []).map((tc) => ({
    id: tc.id!,
    name: tc.function?.name ?? "",
    arguments: tc.function?.arguments ?? "{}",
  }));

  const usage = response.usage;
  logDebug("llm: response", {
    model,
    finishReason: choice.finish_reason ?? "stop",
    toolCallsCount: toolCalls.length,
    contentLength: msg.content?.length ?? 0,
    usage: usage ? { promptTokens: usage.prompt_tokens, completionTokens: usage.completion_tokens } : undefined,
  });
  return {
    content: msg.content ?? null,
    toolCalls,
    finishReason: choice.finish_reason ?? "stop",
  };
}

/** Simple chat completion (no tools). Returns assistant content or null. */
export async function chatCompletion(
  client: OpenAI,
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[],
  options: { model?: string } = {},
): Promise<string | null> {
  const model = options.model ?? "gpt-4o-mini";
  const response = await client.chat.completions.create({
    model,
    messages,
  });
  const content = response.choices?.[0]?.message?.content ?? null;
  return content;
}
