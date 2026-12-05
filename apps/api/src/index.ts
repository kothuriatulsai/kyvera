import "dotenv/config";
import { createApp } from "./app";
import { assertAuthConfig, getBusinessTimezone, getDeliveryReconfirmationIntervalDays } from "./config";

// Fail on boot, not on the first login, if auth is misconfigured.
assertAuthConfig();
// Same reasoning, for the other env-configurable values with a validity
// check of their own (ADR 0015) - fail on boot, not on the first
// `GET /me/tasks` a Merchandiser happens to call, or the first delivery
// date a PMO/Merchandiser tries to confirm (U4).
getDeliveryReconfirmationIntervalDays();
getBusinessTimezone();

const port = process.env.PORT ? Number(process.env.PORT) : 4000;
const app = createApp();

app.listen(port, () => {
  console.log(`Kyvera API listening on port ${port}`);
});
