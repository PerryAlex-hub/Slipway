import { config } from "./config.js";
import { buildServer } from "./server.js";

const app = await buildServer({ config });

try {
  await app.listen({ host: config.host, port: config.port });
} catch (error) {
  app.log.error({ err: error }, "Failed to start");
  process.exit(1);
}

// Render sends SIGTERM on deploy and when idling a free service. Close
// cleanly so clients see a proper close frame and reconnect rather than
// hanging on a dead socket.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    app.log.info({ signal }, "Shutting down");
    void app.close().then(() => process.exit(0));
  });
}
