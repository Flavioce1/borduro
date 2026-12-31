import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { TOOLS } from "./tools";

const VERSION = "0.1.0";

export function createServer(): McpServer {
  const server = new McpServer({ name: "borduro", version: VERSION });
  for (const { name, title, description, input, run } of TOOLS) {
    server.registerTool(
      name,
      { title, description, inputSchema: input, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
      (args) => run(args),
    );
  }
  return server;
}
