import { createApp } from "./app.js";

export interface WorkerEnv {
  PAY_TO_ADDRESS?: string;
  X402_NETWORK?: string;
  FACILITATOR_URL?: string;
  BASE_PUBLIC_URL?: string;
}

const DEFAULT_NETWORK = "eip155:8453";
const DEFAULT_FACILITATOR_URL = "https://facilitator.payai.network";
const PLACEHOLDER_ADDRESS = "0x0000000000000000000000000000000000000000";

let cachedKey = "";
let cachedApp: ReturnType<typeof createApp> | null = null;

function getOrCreateWorkerApp(env: WorkerEnv): ReturnType<typeof createApp> {
  const payToAddress = (env.PAY_TO_ADDRESS ?? PLACEHOLDER_ADDRESS).trim();
  const network = (env.X402_NETWORK ?? DEFAULT_NETWORK).trim();
  const facilitatorUrl = (env.FACILITATOR_URL ?? DEFAULT_FACILITATOR_URL).trim();
  const basePublicUrl = env.BASE_PUBLIC_URL?.trim() || undefined;

  const key = `${payToAddress}|${network}|${facilitatorUrl}|${basePublicUrl ?? ""}`;
  if (!cachedApp || cachedKey !== key) {
    cachedApp = createApp({
      payToAddress,
      network,
      facilitatorUrl,
      basePublicUrl,
    });
    cachedKey = key;
  }
  return cachedApp;
}

export default {
  fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    const app = getOrCreateWorkerApp(env);
    return Promise.resolve(app.fetch(request, env, ctx));
  },
};
