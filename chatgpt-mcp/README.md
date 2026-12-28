# ChatGPT MCP server

Lets Claude ask OpenAI's models for answers.

| Tool | What it does |
| --- | --- |
| `ask_chatgpt` | Sends a prompt to an OpenAI model. Can search the web and continue an earlier answer. |
| `compare_models` | Sends one prompt to 2-4 OpenAI models. |
| `list_openai_models` | Lists the models your key can use. |
| `count_words` | Example tool. Copy it to add your own. |

## Set up

You need [Node.js](https://nodejs.org) 22 or later and an API key from
[platform.openai.com](https://platform.openai.com/api-keys). API use is billed
separately from a ChatGPT subscription.

1. In this folder, run `npm install`.
2. Connect it to Claude, using the full path to `server.js` on your computer.

**Claude Desktop:** open Settings > Developer > Edit Config, add this, then restart Claude:

```json
{
  "mcpServers": {
    "chatgpt": {
      "command": "node",
      "args": ["/full/path/to/chatgpt-mcp/server.js"],
      "env": { "OPENAI_API_KEY": "your-key" }
    }
  }
}
```

On Windows, write the path with double backslashes: `C:\\Users\\you\\chatgpt-mcp\\server.js`.

**Claude Code:**

```sh
claude mcp add chatgpt --scope user --env OPENAI_API_KEY=your-key -- node /full/path/to/chatgpt-mcp/server.js
```

Then ask Claude: "Ask ChatGPT what it thinks of this headline."

## Good to know

- Never commit your API key.
- The default model is `gpt-6.3-astra`. To change it, set `OPENAI_MODEL` next to the key.
- Prompts go to OpenAI. OpenAI also stores responses by default, which is what
  lets `ask_chatgpt` continue an earlier answer.
- The server runs on your computer, so it works in Claude Desktop and Claude Code,
  not on claude.ai in a browser or in the mobile app.
- An answer can take up to 5 minutes. If Claude gives up sooner, ask for lower effort.

Run the tests with `npm test`. They use a stand-in for OpenAI, so they need no key and cost nothing.
