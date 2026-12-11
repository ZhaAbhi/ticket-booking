import express, { type ErrorRequestHandler } from "express";
import { ZodError } from "zod";
import { router } from "./routes.js";
import { ApiError } from "./services/errors.js";

export function createApp() {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const allowed = process.env.FRONTEND_URL ?? "http://localhost:5173";
    res.header("Access-Control-Allow-Origin", allowed);
    res.header("Access-Control-Allow-Headers", "Content-Type, Idempotency-Key");
    res.header("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    if (req.method === "OPTIONS") { res.sendStatus(204); return; }
    next();
  });
  app.use(router);
  app.use((_req, res) => res.status(404).json({ error: "Route not found" }));
  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof SyntaxError && "body" in error) {
      res.status(400).json({ error: "Malformed JSON" });
      return;
    }
    if (error instanceof ZodError) {
      res.status(400).json({ error: "Invalid request", details: error.flatten() });
      return;
    }
    if (error instanceof ApiError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    console.error(error);
    res.status(500).json({ error: "Unexpected server error" });
  };
  app.use(errorHandler);
  return app;
}
