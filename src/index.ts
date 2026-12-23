import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./server.js";

const home = process.env.JOB_HUNT_HOME || process.env.CLAUDE_PROJECT_DIR || process.cwd();
// stdout carries the protocol, so logs must go to stderr.
await createServer({ home }).connect(new StdioServerTransport());
