// Runs the real server over stdio against a stand-in for the OpenAI API.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const serverPath = fileURLToPath(new URL("./server.js", import.meta.url));
const requests = [];
let api, mcp;

async function connect(env) {
  const client = new Client({ name: "test", version: "0" });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [serverPath], env: { PATH: process.env.PATH, ...env },
  }));
  return client;
}
const call = async (client, name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  return { text: r.content[0].text, isError: !!r.isError };
};

before(async () => {
  api = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    res.setHeader("content-type", "application/json");
    if (req.url === "/v1/models") {
      return res.end(JSON.stringify({ object: "list", data: [{ id: "old", created: 1 }, { id: "new", created: 2 }] }));
    }
    const body = JSON.parse(raw);
    requests.push(body);
    if (body.model === "bad") {
      res.statusCode = 404;
      return res.end(JSON.stringify({ error: { message: "model not found" } }));
    }
    const annotations = body.tools ? [{ type: "url_citation", url: "https://example.com/a" }] : [];
    res.end(JSON.stringify({
      id: "resp_1", object: "response", model: body.model,
      status: body.model === "short" ? "incomplete" : "completed",
      incomplete_details: body.model === "short" ? { reason: "max_output_tokens" } : null,
      output: [{ type: "message", content: [{ type: "output_text", text: `echo ${body.input}`, annotations }] }],
      usage: { input_tokens: 3, output_tokens: 4 },
    }));
  });
  await new Promise((r) => api.listen(0, "127.0.0.1", r));
  mcp = await connect({ OPENAI_API_KEY: "test", OPENAI_BASE_URL: `http://127.0.0.1:${api.address().port}/v1` });
});
after(async () => { await mcp.close(); api.close(); });

test("lists the tools", async () => {
  const { tools } = await mcp.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ["ask_chatgpt", "compare_models", "count_words", "list_openai_models"]);
});
test("ask sends only the prompt and default model when no options are given", async () => {
  const r = await call(mcp, "ask_chatgpt", { prompt: "hi" });
  assert.match(r.text, /^echo hi/);
  assert.match(r.text, /response_id: resp_1/);
  assert.deepEqual(requests.at(-1), { model: "gpt-6.3-astra", input: "hi" });
});
test("ask passes options through and lists sources", async () => {
  const r = await call(mcp, "ask_chatgpt", {
    prompt: "hi", model: "m", instructions: "be brief", effort: "low", web_search: true, previous_response_id: "resp_0",
  });
  assert.match(r.text, /Sources:\n- https:\/\/example.com\/a/);
  assert.deepEqual(requests.at(-1), {
    model: "m", input: "hi", instructions: "be brief", reasoning: { effort: "low" },
    tools: [{ type: "web_search" }], previous_response_id: "resp_0",
  });
});
test("flags truncated answers", async () => {
  assert.match((await call(mcp, "ask_chatgpt", { prompt: "x", model: "short" })).text, /cut short: max_output_tokens/);
});
test("API errors reach Claude as tool errors", async () => {
  const r = await call(mcp, "ask_chatgpt", { prompt: "x", model: "bad" });
  assert.ok(r.isError);
  assert.match(r.text, /model not found/);
});
test("compare keeps good answers when one model fails", async () => {
  const r = await call(mcp, "compare_models", { prompt: "x", models: ["good", "bad"] });
  assert.ok(!r.isError);
  assert.match(r.text, /## good\n\necho x/);
  assert.match(r.text, /## bad\n\n\[Error\]/);
});
test("lists models newest first", async () => {
  assert.equal((await call(mcp, "list_openai_models")).text, "new\nold");
});
test("without a key, the server starts and explains what is missing", async () => {
  const client = await connect({});
  const r = await call(client, "ask_chatgpt", { prompt: "x" });
  assert.ok(r.isError);
  assert.match(r.text, /OPENAI_API_KEY is not set/);
  assert.equal((await call(client, "count_words", { content: "one two" })).text, "2 words, 7 characters");
  await client.close();
});
