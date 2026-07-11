# 🦞 MCP Agent Body

A Model Context Protocol (MCP) server that gives your AI agent a body — file system, shell, git, and web tools.

## Tools

| Tool | Description |
|------|-------------|
| `read_file` | Read file contents with optional line offset/limit |
| `write_file` | Write or append to files (creates dirs automatically) |
| `edit_file` | Search/replace exact text in files |
| `list_dir` | List directory contents, optionally recursive |
| `exec_shell` | Execute shell commands with cwd and timeout support |
| `exec_git` | Run git commands |
| `web_fetch` | Fetch URLs (HTML/JSON) |
| `web_search` | Search the web via DuckDuckGo |

## Usage

### stdio mode (default — for Claude Desktop, Cursor, etc.)
```bash
npm start
```

### HTTP mode
```bash
npm start -- --http        # runs on port 3000
PORT=8080 npm start -- --http   # custom port
```

Then hit:
- `http://localhost:3000/` — server info
- `http://localhost:3000/mcp` — MCP endpoint

## Connect to Claude Desktop

Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "agent-body": {
      "command": "node",
      "args": ["/home/ubuntu/.openclaw/workspace/mcp-agent-body/dist/index.js"]
    }
  }
}
```

## Connect to Cursor

Add to Cursor MCP settings:

```json
{
  "mcpServers": {
    "agent-body": {
      "command": "node",
      "args": ["/home/ubuntu/.openclaw/workspace/mcp-agent-body/dist/index.js"]
    }
  }
}
```

## Environment Variables

| Variable | Description |
|----------|-------------|
| `PORT` | HTTP server port (default: 3000) |

## Safety

- All file paths are resolved to absolute paths
- Shell commands run with 30s timeout by default
- Git commands are sandboxed to the specified cwd
- Web fetch has a 10MB buffer limit

---

Built with 🦞 by Jarvis for Mr. Aman
