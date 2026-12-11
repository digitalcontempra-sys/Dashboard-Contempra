
import { WorkerEntrypoint } from "cloudflare:workers";
import type { Env } from "../env";
import { loadUser } from "../auth/sessions";
import { userCodes } from "../users/codes";

export async function resolveAssistantUser(
  env: Env,
  phone: string
) {
  if (
    typeof phone !== "string" ||
    !/^[1-9]\d{7,14}$/.test(phone)
  ) {
    return null;
  }

  const mapping = await env.DB.prepare(`
    SELECT user_id
    FROM assistant_users
    WHERE phone = ?
      AND enabled = 1
  `).bind(phone).first<{ user_id: number }>();

  if (!mapping) {
    return null;
  }

  const user = await loadUser(
    env.DB,
    mapping.user_id
  );

  if (!user || user.mustChangePassword) {
    return null;
  }

  if (
    user.accessLevel !== "admin" &&
    user.accessLevel !== "manager"
  ) {
    return null;
  }

  const [accountManager] = await userCodes(
    env.DB,
    user.id
  );

  if (!accountManager) {
    return null;
  }

  return {
    user,
    accountManager
  };
}

export class AssistantService
  extends WorkerEntrypoint<Env> {

  async health() {
    return {
      ok: true,
      service: "Contempra Assistant",
      version: "0.5",
      writeEnabled: false
    };
  }

  async authorize(phone: string) {
    const identity = await resolveAssistantUser(
      this.env,
      phone
    );

    if (!identity) {
      return {
        authorized: false,
        message: "You are not authorized to create dockets."
      };
    }

    return {
      authorized: true,
      fullName: identity.user.fullName,
      accountManager: identity.accountManager
    };
  }
}
