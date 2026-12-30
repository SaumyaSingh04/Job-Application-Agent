import { Queue, type ConnectionOptions } from "bullmq";

export const QUEUE = "agents";

export interface AgentJob {
  runId: string;
}

export function redisConnection(url: string): ConnectionOptions {
  const { hostname, port, username, password, protocol, pathname } = new URL(url);
  return {
    host: hostname,
    port: Number(port || 6379),
    username: decodeURIComponent(username) || undefined,
    password: decodeURIComponent(password) || undefined,
    db: Number(pathname.slice(1) || 0),
    ...(protocol === "rediss:" ? { tls: {} } : {}),
  };
}

export function createQueue(redisUrl: string, name = QUEUE) {
  return new Queue<AgentJob>(name, {
    connection: { ...redisConnection(redisUrl), enableOfflineQueue: false },
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: { age: 24 * 3600, count: 1000 },
      removeOnFail: { age: 7 * 24 * 3600 },
    },
  });
}

export type AgentQueue = Pick<Queue<AgentJob>, "add">;
