import { Queue } from "bullmq";
import IORedis from "ioredis";
import { env } from "./env";

let _conn: IORedis | null = null;
export function redis() {
  if (!_conn) _conn = new IORedis(env.redisUrl(), { maxRetriesPerRequest: null });
  return _conn;
}

let _queue: Queue | null = null;
export function queue() {
  if (!_queue) _queue = new Queue("hub", { connection: redis() });
  return _queue;
}

export type JobName = "tick" | "send-scheduled" | "winback" | "sync-groups" | "daily-report" | "command" | "broadcast" | "poll-link" | "lead-welcome" | "recovery-scan" | "assistant" | "funnel-event" | "waitlist-notify" | "club-msg" | "club-launch" | "amb-msg" | "health";

export async function enqueue(name: JobName, data: Record<string, unknown> = {}, opts: { delayMs?: number; jobId?: string } = {}) {
  return queue().add(name, data, {
    delay: opts.delayMs,
    jobId: opts.jobId,
    removeOnComplete: 500,
    removeOnFail: 1000,
    // sincronizar grupos não repete sozinho: insistir com o WhatsApp é o que faz ele limitar o número
    attempts: name === "sync-groups" ? 1 : 3,
    backoff: { type: "exponential", delay: 10_000 },
  });
}
