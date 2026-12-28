#!/usr/bin/env node
// MCP server that lets Claude ask OpenAI models for answers.
// stdout carries the MCP protocol, so log only with console.error.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import OpenAI from "openai";
import { z } from "zod";

const DEFAULT_MODEL = process.env.OPENAI_MODEL || "gpt-6.3-astra";
const TIMEOUT_MS = 5 * 60 * 1000;

let client;
function openai() {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error("OPENAI_API_KEY is not set. Add it to this server's env settings and restart.");
  }
  // One retry only: a timed-out request may already have been billed.
  client ??= new OpenAI({ timeout: TIMEOUT_MS, maxRetries: 1 });
  return client;
}

async function ask({ prompt, model, instructions, effort, web_search, previous_response_id }, signal) {
  const response = await openai().responses.create(
    {
      model: model || DEFAULT_MODEL,
      input: prompt,
      ...(instructions && { instructions }),
      ...(effort && { reasoning: { effort } }),
      ...(web_search && { tools: [{ type: "web_search" }] }),
      ...(previous_response_id && { previous_response_id }),
    },
    { signal },
  );
  if (response.status === "failed") {
    throw new Error(response.error?.message ?? "OpenAI reported that the response failed.");
  }

  const parts = response.output.filter((o) => o.type === "message").flatMap((m) => m.content);
  const refusal = parts.filter((p) => p.type === "refusal").map((p) => p.refusal).join("\n");
  const urls = new Set(
    parts.flatMap((p) => p.annotations ?? []).filter((a) => a.type === "url_citation").map((a) => a.url),
  );

  let text = response.output_text || (refusal ? `[Refused] ${refusal}` : "[No text returned]");
  if (response.status === "incomplete") {
    text += `\n\n[Answer cut short: ${response.incomplete_details?.reason ?? "unknown reason"}]`;
  }
  if (urls.size) text += `\n\nSources:\n${[...urls].map((u) => `- ${u}`).join("\n")}`;
  const usage = response.usage;
  const tokens = usage ? ` | tokens: ${usage.input_tokens} in, ${usage.output_tokens} out` : "";
  return `${text}\n\n---\nmodel: ${response.model}${tokens} | response_id: ${response.id}`;
}

const text = (value) => ({ content: [{ type: "text", text: value }] });

const server = new McpServer({ name: "chatgpt", version: "0.1.0" });

const common = {
  prompt: z.string().min(1).describe("The full question. The model sees nothing else from this conversation, so include all needed context."),
  instructions: z.string().optional().describe("Optional system-style instructions, such as a role or output format."),
  effort: z.enum(["none", "minimal", "low", "medium", "high", "xhigh", "max"]).optional()
    .describe("Reasoning effort. Higher is slower and costs more. Not every model accepts every value; omit for the model's default."),
  web_search: z.boolean().optional().describe("Let the model search the web. May add cost."),
};
const paid = { readOnlyHint: true, openWorldHint: true };

server.registerTool(
  "ask_chatgpt",
  {
    title: "Ask ChatGPT",
    description: "Send a prompt to an OpenAI model and return its answer. Use when the user asks for ChatGPT, GPT, OpenAI or a second opinion. Each call is billed to the user's OpenAI account.",
    inputSchema: {
      ...common,
      model: z.string().optional().describe(`OpenAI model ID. Defaults to ${DEFAULT_MODEL}.`),
      previous_response_id: z.string().optional().describe("response_id from an earlier answer, to continue that conversation."),
    },
    annotations: paid,
  },
  async (args, { signal }) => text(await ask(args, signal)),
);

server.registerTool(
  "compare_models",
  {
    title: "Compare OpenAI models",
    description: "Send the same prompt to 2-4 OpenAI models and return the answers side by side. Bills one request per model.",
    inputSchema: {
      ...common,
      models: z.array(z.string()).min(2).max(4).describe("OpenAI model IDs to compare."),
    },
    annotations: paid,
  },
  async ({ models, ...args }, { signal }) => {
    const results = await Promise.allSettled(models.map((model) => ask({ ...args, model }, signal)));
    const body = results.map((r, i) =>
      `## ${models[i]}\n\n${r.status === "fulfilled" ? r.value : `[Error] ${r.reason.message}`}`);
    return { ...text(body.join("\n\n")), isError: results.every((r) => r.status === "rejected") };
  },
);

server.registerTool(
  "list_openai_models",
  {
    title: "List OpenAI models",
    description: "List the model IDs the user's OpenAI key can use, newest first. Not all of them answer text prompts.",
    inputSchema: {},
    annotations: paid,
  },
  async (_args, { signal }) => {
    const { data } = await openai().models.list({ signal });
    return text(data.sort((a, b) => b.created - a.created).map((m) => m.id).join("\n"));
  },
);

// EXAMPLE TOOL: copy this block to add your own.
// 1. Change the name.  2. Describe when Claude should use it.
// 3. List its inputs.  4. Return text(...). Thrown errors are reported to Claude.
server.registerTool(
  "count_words",
  {
    title: "Count words",
    description: "Count the words and characters in a piece of text.",
    inputSchema: { content: z.string().describe("The text to count.") },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ content }) => {
    const words = content.trim() ? content.trim().split(/\s+/).length : 0;
    return text(`${words} words, ${content.length} characters`);
  },
);

await server.connect(new StdioServerTransport());
