
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createUser, resetAuthTables } from "./helpers";
import { resolveAssistantUser } from "../../src/worker/assistant/service";

const PHONE = "12045550101";

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM assistant_users").run();
  await resetAuthTables();
});

async function linkPhone(
  userId: number,
  enabled = 1
) {
  await env.DB.prepare(`
    INSERT INTO assistant_users (phone, user_id, enabled)
    VALUES (?, ?, ?)
  `).bind(PHONE, userId, enabled).run();
}

describe("WhatsApp Assistant authorization", () => {

  it("authorizes an active admin", async () => {
    const id = await createUser("admin", "admin");
    await linkPhone(id);

    const result = await resolveAssistantUser(env, PHONE);

    expect(result?.user.id).toBe(id);
    expect(result?.accountManager).toBe("ADMIN");
  });

  it("authorizes an active manager", async () => {
    const id = await createUser("manager", "manager");
    await linkPhone(id);

    const result = await resolveAssistantUser(env, PHONE);

    expect(result?.user.id).toBe(id);
    expect(result?.accountManager).toBe("MANAGER");
  });

  it("rejects an unknown phone number", async () => {
    expect(
      await resolveAssistantUser(env, PHONE)
    ).toBeNull();
  });

  it("rejects a disabled phone number", async () => {
    const id = await createUser("admin", "admin");
    await linkPhone(id, 0);

    expect(
      await resolveAssistantUser(env, PHONE)
    ).toBeNull();
  });

  it("rejects an inactive user", async () => {
    const id = await createUser("admin", "admin");
    await linkPhone(id);

    await env.DB.prepare(
      "UPDATE users SET active = 0 WHERE id = ?"
    ).bind(id).run();

    expect(
      await resolveAssistantUser(env, PHONE)
    ).toBeNull();
  });

  it("rejects staff without permission", async () => {
    const id = await createUser("employee", "staff");
    await linkPhone(id);

    expect(
      await resolveAssistantUser(env, PHONE)
    ).toBeNull();
  });

  it("rejects a user without account manager initials", async () => {
    const id = await createUser("admin", "admin");
    await linkPhone(id);

    await env.DB.prepare(
      "DELETE FROM user_codes WHERE user_id = ?"
    ).bind(id).run();

    expect(
      await resolveAssistantUser(env, PHONE)
    ).toBeNull();
  });

  it("rejects a user who must change their password", async () => {
    const id = await createUser("admin", "admin");
    await linkPhone(id);

    await env.DB.prepare(
      "UPDATE users SET must_change_password = 1 WHERE id = ?"
    ).bind(id).run();

    expect(
      await resolveAssistantUser(env, PHONE)
    ).toBeNull();
  });

  it("rejects an invalid phone number", async () => {
    expect(
      await resolveAssistantUser(env, "invalid")
    ).toBeNull();
  });

});
