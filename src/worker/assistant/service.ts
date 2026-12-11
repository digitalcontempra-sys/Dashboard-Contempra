import { WorkerEntrypoint } from "cloudflare:workers";
import type { Env } from "../env";

export class AssistantService extends WorkerEntrypoint<Env> {
  async health() {
    return {
      ok: true,
      service: "Contempra Assistant",
      version: "0.5",
      writeEnabled: false
    };
  }
}
