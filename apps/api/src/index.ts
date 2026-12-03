import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { env } from "./config";

const app = createApp();

serve(
  {
    fetch: app.fetch,
    hostname: env.host,
    port: env.port,
  },
  (info) => {
    console.log(
      `ClearEntry API listening on http://${info.address}:${info.port}`,
    );
  },
);
