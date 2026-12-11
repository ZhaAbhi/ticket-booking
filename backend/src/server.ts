import "dotenv/config";
import { createApp } from "./app.js";
import { expireReservations } from "./services/worker.js";

const port = Number(process.env.PORT ?? 4000);
const app = createApp();

app.listen(port, () => {
  console.log(`Ticket booking API listening on http://localhost:${port}`);
  setInterval(() => {
    expireReservations().catch((error) => console.error("Reservation expiration failed", error));
  }, 20_000);
});
