import express from "express";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import mongoose from "mongoose";
import { config } from "./config.js";
import { tokensEnabled } from "./db.js";
import { catalog } from "./catalog.js";
import routes from "./routes/index.js";

export function createApp() {
  catalog(); // fail fast when the JSON and the feature list disagree

  const app = express();
  app.disable("x-powered-by");
  app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
  app.use(cors({ origin: config.corsOrigin === "*" ? true : config.corsOrigin.split(","), methods: ["GET", "POST"] }));
  app.use(compression());
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  // Preview images: public/templates/<file> (served here unless CDN_BASE_URL points elsewhere).
  app.use(express.static(config.publicDir, { maxAge: "1h" }));

  app.get("/health", (req, res) => {
    const ok = !tokensEnabled() || mongoose.connection.readyState === 1;
    res.status(ok ? 200 : 503).json({ status: ok ? "ok" : "unavailable" });
  });

  app.use("/api", routes);

  app.use((req, res) => {
    res.status(404).json({ success: false, error: { code: "NOT_FOUND", message: "Route not found" } });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    const status = err.status || (err.type === "entity.parse.failed" ? 400 : 500);
    if (status === 500) console.error("Error:", err);
    // Generation routes answer {success:false,error:"..."}, catalog routes {error:{code,message}}.
    const generation = req.method === "POST";
    const message = status === 500 ? "Internal server error" : err.message;
    res.status(status).json(
      generation
        ? { success: false, error: message, ...(err.code ? { code: err.code } : {}) }
        : { error: { code: err.code || "ERROR", message } }
    );
  });

  return app;
}
