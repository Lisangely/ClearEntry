import { serve } from "@hono/node-server";
import type { Server } from "node:http";
import { createApp } from "./app";
import { env } from "./config";
import {
  assertProductionDatabaseReady,
  assertProductionStorageReady,
} from "./database/provider";
import { extractionJobsService } from "./modules/extractions/extraction-jobs.service";

async function start() {
  try {
    await assertProductionDatabaseReady();
    assertProductionStorageReady();
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Database configuration failed";
    console.error(`ClearEntry API startup aborted: ${message}`);
    process.exit(1);
  }

  const app = createApp();

  const server = serve(
    {
      fetch: app.fetch,
      // Render requires 0.0.0.0; local default remains 127.0.0.1 via env.
      hostname: env.host,
      port: env.port,
    },
    (info) => {
      console.log(
        `ClearEntry API listening on http://${info.address}:${info.port} (db=${env.databaseProvider}, storage=${env.storageProvider})`,
      );
      // Fail mid-flight OCR zombies left by Free restarts; resume pending only.
      void extractionJobsService.reclaimOrphanedJobsOnBoot();
      void import("./modules/hts/hts-import-classification")
        .then((mod) => mod.resumeInterruptedClassificationJobs())
        .catch(() => undefined);
    },
  );

  function shutdown(signal: string) {
    console.log(`Received ${signal}, shutting down gracefully...`);
    const httpServer = server as unknown as Server;
    if (typeof httpServer.close === "function") {
      httpServer.close((error) => {
        if (error) {
          console.error(error);
          process.exit(1);
        }
        process.exit(0);
      });
      // Force exit if connections hang (OCR jobs, etc.).
      setTimeout(() => process.exit(1), 25_000).unref();
      return;
    }
    process.exit(0);
  }

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

void start();
