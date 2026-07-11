#!/usr/bin/env node
// @ts-nocheck
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { readFile, writeFile, readdir, stat, mkdir } from "fs/promises";
import { exec } from "child_process";
import { promisify } from "util";
import { join, resolve, dirname } from "path";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";

const execAsync = promisify(exec);
const DATA_DIR = resolve(process.env.MCP_DATA_DIR || join(process.cwd(), "data"));
const MEMORY_FILE = join(DATA_DIR, "memory.json");
const TASKS_FILE = join(DATA_DIR, "tasks.json");

async function ensureDataDir() {
  await mkdir(DATA_DIR, { recursive: true });
  try { await stat(MEMORY_FILE); } catch { await writeFile(MEMORY_FILE, "[]", "utf-8"); }
  try { await stat(TASKS_FILE); } catch { await writeFile(TASKS_FILE, "[]", "utf-8"); }
}

async function loadMemories() { await ensureDataDir(); return JSON.parse(await readFile(MEMORY_FILE, "utf-8")); }
async function saveMemories(memories: any[]) { await writeFile(MEMORY_FILE, JSON.stringify(memories, null, 2), "utf-8"); }

async function loadTasks() { await ensureDataDir(); return JSON.parse(await readFile(TASKS_FILE, "utf-8")); }
async function saveTasks(tasks: any[]) { await writeFile(TASKS_FILE, JSON.stringify(tasks, null, 2), "utf-8"); }

async function safeReadFile(filePath: string, offset?: number, limit?: number) {
  const content = await readFile(resolve(filePath), "utf-8");
  const lines = content.split("\n");
  if (offset || limit) { const start = (offset ?? 1) - 1; const end = limit ? start + limit : lines.length; return lines.slice(start, end).join("\n"); }
  return content;
}

async function safeWriteFile(filePath: string, content: string, append = false) {
  const resolved = resolve(filePath);
  await mkdir(dirname(resolved), { recursive: true });
  await writeFile(resolved, content, append ? { flag: "a" } : undefined);
}

async function safeEditFile(filePath: string, oldText: string, newText: string) {
  const resolved = resolve(filePath);
  const content = await readFile(resolved, "utf-8");
  const occurrences = content.split(oldText).length - 1;
  if (occurrences === 0) throw new Error("Text not found");
  if (occurrences > 1) throw new Error("Multiple occurrences: " + occurrences);
  await writeFile(resolved, content.replace(oldText, newText), "utf-8");
}

async function safeListDir(dirPath: string, recursive = false) {
  const resolved = resolve(dirPath);
  async function walk(dir: string, prefix = "") {
    const entries = await readdir(dir, { withFileTypes: true });
    const lines: string[] = [];
    for (const entry of entries) {
      const relPath = prefix ? prefix + "/" + entry.name : entry.name;
      const info = await stat(join(dir, entry.name));
      lines.push((info.isDirectory() ? "📁 " : "📄 ") + relPath + (info.isFile() ? " (" + info.size + "b)" : ""));
      if (recursive && entry.isDirectory()) lines.push(...await walk(join(dir, entry.name), relPath));
    }
    return lines;
  }
  return (await walk(resolved)).join("\n") || "(empty)";
}

async function safeExecShell(command: string, cwd?: string, timeout = 30000) {
  try {
    const { stdout, stderr } = await execAsync(command, { cwd: cwd ? resolve(cwd) : undefined, timeout, maxBuffer: 10 * 1024 * 1024 });
    return { stdout: stdout || "", stderr: stderr || "", exitCode: 0 };
  } catch (error: any) {
    return { stdout: error.stdout || "", stderr: error.stderr || "", exitCode: error.code ?? 1 };
  }
}

async function safeExecGit(args: string, cwd?: string) { return safeExecShell("git " + args, cwd); }

async function safeWebFetch(url: string, maxChars = 5000) {
  const response = await fetch(url, { headers: { "User-Agent": "MCP-Agent-Body/1.0" } });
  if (!response.ok) throw new Error("HTTP " + response.status);
  const ct = response.headers.get("content-type") || "";
  if (ct.includes("application/json")) return JSON.stringify(await response.json(), null, 2).slice(0, maxChars);
  return (await response.text()).slice(0, maxChars);
}

async function safeWebSearch(query: string, count = 5) {
  const response = await fetch("https://html.duckduckgo.com/html/?q=" + encodeURIComponent(query), { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!response.ok) throw new Error("Search failed: " + response.status);
  const html = await response.text();
  const results: string[] = [];
  const regex = /<a[^>]*class="result__a"[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/g;
  let match;
  while ((match = regex.exec(html)) !== null && results.length < count) {
    results.push("**" + match[2].replace(/<[^>]*>/g, "") + "**\n" + match[1]);
  }
  return results.length > 0 ? results.join("\n\n") : "No results found.";
}

const server = new McpServer({ name: "mcp-agent-body", version: "1.1.0" });

server.tool("read_file", "Read file contents.", { path: z.string(), offset: z.number().optional(), limit: z.number().optional() },
  async ({ path, offset, limit }) => ({ content: [{ type: "text", text: await safeReadFile(path, offset, limit) }] }));

server.tool("write_file", "Write or append a file.", { path: z.string(), content: z.string(), append: z.boolean().optional() },
  async ({ path, content, append }) => { await safeWriteFile(path, content, append ?? false); return { content: [{ type: "text", text: "✅ " + (append ? "Appended" : "Written") + ": " + resolve(path) }] }; });

server.tool("edit_file", "Search/replace exact text.", { path: z.string(), oldText: z.string(), newText: z.string() },
  async ({ path, oldText, newText }) => { await safeEditFile(path, oldText, newText); return { content: [{ type: "text", text: "✅ Edited: " + resolve(path) }] }; });

server.tool("list_dir", "List directory contents.", { path: z.string(), recursive: z.boolean().optional() },
  async ({ path, recursive }) => ({ content: [{ type: "text", text: await safeListDir(path, recursive ?? false) }] }));

server.tool("exec_shell", "Execute shell command.", { command: z.string(), cwd: z.string().optional(), timeout: z.number().optional() },
  async ({ command, cwd, timeout }) => {
    const r = await safeExecShell(command, cwd, timeout ?? 30000);
    return { content: [{ type: "text", text: ["Exit: " + r.exitCode, r.stdout && "stdout:\n" + r.stdout, r.stderr && "stderr:\n" + r.stderr].filter(Boolean).join("\n\n") }] };
  });

server.tool("exec_git", "Execute git command.", { args: z.string(), cwd: z.string().optional() },
  async ({ args, cwd }) => {
    const r = await safeExecGit(args, cwd);
    return { content: [{ type: "text", text: ["Exit: " + r.exitCode, r.stdout && "stdout:\n" + r.stdout, r.stderr && "stderr:\n" + r.stderr].filter(Boolean).join("\n\n") }] };
  });

server.tool("web_fetch", "Fetch URL content.", { url: z.string().url(), maxChars: z.number().optional() },
  async ({ url, maxChars }) => ({ content: [{ type: "text", text: await safeWebFetch(url, maxChars ?? 5000) }] }));

server.tool("web_search", "Search the web.", { query: z.string(), count: z.number().optional() },
  async ({ query, count }) => ({ content: [{ type: "text", text: await safeWebSearch(query, count ?? 5) }] }));

server.tool("memory_write", "Save a memory/note.", { content: z.string(), category: z.string().optional(), tags: z.array(z.string()).optional() },
  async ({ content, category, tags }) => {
    const memories = await loadMemories();
    const memory = { id: randomUUID(), timestamp: new Date().toISOString(), category: category || "general", content, tags: tags || [] };
    memories.push(memory); await saveMemories(memories);
    return { content: [{ type: "text", text: "🧠 Memory saved [" + memory.id + "]" }] };
  });

server.tool("memory_read", "Read memories. Filter by category/tag.", { category: z.string().optional(), tag: z.string().optional(), limit: z.number().optional() },
  async ({ category, tag, limit }) => {
    let memories = await loadMemories();
    if (category) memories = memories.filter(m => m.category === category);
    if (tag) memories = memories.filter(m => m.tags.includes(tag));
    memories = memories.slice(-(limit ?? 50));
    if (memories.length === 0) return { content: [{ type: "text", text: "No memories found." }] };
    return { content: [{ type: "text", text: memories.map(m => "[" + m.timestamp + "] " + m.category + (m.tags.length ? " #" + m.tags.join(" #") : "") + "\n" + m.content).join("\n\n---\n\n") }] };
  });

server.tool("memory_delete", "Delete a memory by ID.", { id: z.string() },
  async ({ id }) => {
    const memories = await loadMemories();
    const filtered = memories.filter(m => m.id !== id);
    if (filtered.length === memories.length) return { content: [{ type: "text", text: "❌ Memory not found." }] };
    await saveMemories(filtered);
    return { content: [{ type: "text", text: "🗑️ Memory deleted [" + id + "]" }] };
  });

server.tool("task_create", "Create a new task.", {
  title: z.string(), description: z.string().optional(),
  status: z.enum(["pending", "in_progress", "completed", "blocked"]).optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  tags: z.array(z.string()).optional(), dueDate: z.string().optional()
}, async ({ title, description, status, priority, tags, dueDate }) => {
  const tasks = await loadTasks();
  const now = new Date().toISOString();
  const task = { id: randomUUID(), createdAt: now, updatedAt: now, title, description: description || "", status: status || "pending", priority: priority || "medium", tags: tags || [], dueDate };
  tasks.push(task); await saveTasks(tasks);
  return { content: [{ type: "text", text: "📋 Task created [" + task.id + "]\n" + title }] };
});

server.tool("task_list", "List tasks. Filter by status/priority/tag.", {
  status: z.enum(["pending", "in_progress", "completed", "blocked"]).optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  tag: z.string().optional(), limit: z.number().optional()
}, async ({ status, priority, tag, limit }) => {
  let tasks = await loadTasks();
  if (status) tasks = tasks.filter(t => t.status === status);
  if (priority) tasks = tasks.filter(t => t.priority === priority);
  if (tag) tasks = tasks.filter(t => t.tags.includes(tag));
  tasks = tasks.slice(-(limit ?? 50));
  if (tasks.length === 0) return { content: [{ type: "text", text: "No tasks found." }] };
  return { content: [{ type: "text", text: tasks.map(t => "[" + t.id + "] " + t.status.toUpperCase() + " | " + t.priority.toUpperCase() + " | " + t.title + "\n" + t.description + (t.dueDate ? "\nDue: " + t.dueDate : "") + (t.tags.length ? "\nTags: #" + t.tags.join(" #") : "")).join("\n\n---\n\n") }] };
});

server.tool("task_update", "Update a task by ID.", {
  id: z.string(), title: z.string().optional(), description: z.string().optional(),
  status: z.enum(["pending", "in_progress", "completed", "blocked"]).optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  tags: z.array(z.string()).optional(), dueDate: z.string().optional()
}, async ({ id, ...updates }) => {
  const tasks = await loadTasks();
  const idx = tasks.findIndex(t => t.id === id);
  if (idx === -1) return { content: [{ type: "text", text: "❌ Task not found." }] };
  tasks[idx] = { ...tasks[idx], ...updates, updatedAt: new Date().toISOString() };
  await saveTasks(tasks);
  return { content: [{ type: "text", text: "✅ Task updated [" + id + "]" }] };
});

server.tool("task_delete", "Delete a task by ID.", { id: z.string() },
  async ({ id }) => {
    const tasks = await loadTasks();
    const filtered = tasks.filter(t => t.id !== id);
    if (filtered.length === tasks.length) return { content: [{ type: "text", text: "❌ Task not found." }] };
    await saveTasks(filtered);
    return { content: [{ type: "text", text: "🗑️ Task deleted [" + id + "]" }] };
  });

const isHttpMode = process.argv.includes("--http");

async function main() {
  if (isHttpMode) {
    const port = parseInt(process.env.PORT || "3000", 10);
    const httpTransport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID() });
    await server.connect(httpTransport);
    const httpServer = createServer(async (req, res) => {
      if (req.url === "/mcp" && req.method === "POST") {
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", async () => {
          try { await httpTransport.handleRequest(req, res, body ? JSON.parse(body) : undefined); }
          catch { res.writeHead(400); res.end("Invalid JSON"); }
        });
      } else if (req.url === "/mcp" && (req.method === "GET" || req.method === "DELETE")) {
        await httpTransport.handleRequest(req, res);
      } else if (req.url === "/" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({
          name: "mcp-agent-body", version: "1.1.0", mode: "http",
          tools: ["read_file", "write_file", "edit_file", "list_dir", "exec_shell", "exec_git", "web_fetch", "web_search", "memory_write", "memory_read", "memory_delete", "task_create", "task_list", "task_update", "task_delete"],
          endpoints: { mcp: "/mcp" }
        }, null, 2));
      } else {
        res.writeHead(404);
        res.end("Not Found");
      }
    });
    httpServer.listen(port, () => console.log("🦞 MCP Agent Body HTTP on port " + port));
  } else {
    const stdioTransport = new StdioServerTransport();
    await server.connect(stdioTransport);
    console.error("🦞 MCP Agent Body running on stdio");
  }
}

main().catch(console.error);