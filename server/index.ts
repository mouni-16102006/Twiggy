import cors from "cors";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import { seedDatabase } from "./db/seed.js";
import { handleMcpRequest } from "./mcp/server.js";
import { createApiRouter } from "./routes/api.js";
import { startOrderSimulator } from "./services/orderSimulator.js";

export function createApp(): express.Express {
  seedDatabase(false);

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "2mb" }));

  // REST Commerce & Genie API
  app.use("/api", createApiRouter());

  // Streamable HTTP MCP Server at /mcp
  app.all("/mcp", (req, res) => {
    handleMcpRequest(req, res).catch((err) => {
      console.error("[MCP] unhandled error:", err);
      if (!res.headersSent) res.status(500).json({ error: "Internal MCP error" });
    });
  });

  // Serve built React frontend if present
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const clientDist = path.resolve(__dirname, "../../dist/client");
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get("/{*splat}", (req, res, next) => {
      if (req.path.startsWith("/api") || req.path.startsWith("/mcp")) return next();
      res.sendFile(path.join(clientDist, "index.html"));
    });
  }

  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = createApp();
  startOrderSimulator();
  app.listen(config.port, () => {
    console.log(`Twiggy Commerce + MCP + Genie server listening on http://localhost:${config.port}`);
    console.log(`  REST API: http://localhost:${config.port}/api`);
    console.log(`  MCP HTTP: http://localhost:${config.port}/mcp`);
  });
}
