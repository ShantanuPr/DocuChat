import express from "express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { authRouter } from "./auth/routes.js";
import { documentsRouter } from "./documents/routes.js";
import { chatRouter } from "./chat/routes.js";
import { errorHandler } from "./lib/http.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(helmet());
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });
  app.use("/api/auth", authRouter);
  app.use("/api/documents", documentsRouter);
  app.use("/api/chat", chatRouter);

  app.use(errorHandler);
  return app;
}
