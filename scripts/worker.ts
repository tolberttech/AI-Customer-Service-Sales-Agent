import "dotenv/config";
import { startWorker } from "../src/server/jobs/loop";

startWorker(2000);
console.log("Worker started.");
