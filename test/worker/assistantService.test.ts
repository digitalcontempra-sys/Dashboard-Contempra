
import { env, exports as workerExports } from "cloudflare:workers";
import { createExecutionContext } from "cloudflare:test";
import { afterEach, describe, expect, it } from "vitest";

import { AssistantService }
  from "../../src/worker/assistant/service";

import { __setTestGateways }
  from "../../src/worker/google/gateways";

import { fakeGateways } from "./fakeGoogle";
import { row } from "./fixtures";
import { createUser, resetAuthTables } from "./helpers";

const service = (
  workerExports as unknown as {
    AssistantService: Pick<
      AssistantService,
      "health" | "createDocket" | "authorize"
    >;
  }
).AssistantService;

const PHONE = "12045550101";

const request = {
  requestId: "assistant-enabled-test",
  customer: "CONTEMPRA TEST",
  project: "20 Coroplast signs",
  order_date: "2026-12-11"
};

function enabledService() {
  return new AssistantService(
    createExecutionContext(),
    {
      ...env,
      ASSISTANT_WRITE_ENABLED: "true"
    }
  );
}

async function setupTestUser() {

  const g = fakeGateways();

  g.sheet.rows.push(
    row(91487, { 6: "Existing customer" })
  );

  __setTestGateways(g);

  await env.DB.batch([
    env.DB.prepare("DELETE FROM assistant_requests"),
    env.DB.prepare("DELETE FROM assistant_users"),
    env.DB.prepare("DELETE FROM job_steps"),
    env.DB.prepare("DELETE FROM docket_jobs"),
    env.DB.prepare("DELETE FROM virtual_dockets"),
    env.DB.prepare("DELETE FROM dockets")
  ]);

  await resetAuthTables();

  const userId = await createUser(
    "manager",
    "manager"
  );

  await env.DB.prepare(`
    INSERT INTO assistant_users
    (phone, user_id, enabled)
    VALUES (?, ?, 1)
  `).bind(PHONE, userId).run();

  return g;
}

afterEach(() => {
  __setTestGateways(null);
});

describe("Private WhatsApp Assistant service", () => {

  it("reports that writing is disabled by default", async () => {

    const result = await service.health();

    expect(result.ok).toBe(true);
    expect(result.writeEnabled).toBe(false);
  });

  it("blocks docket creation when writing is disabled", async () => {

    const requestId = "assistant-disabled-test";

    const result = await service.createDocket(
      PHONE,
      {
        ...request,
        requestId
      }
    );

    expect(result).toMatchObject({
      ok: false,
      status: 403,
      message: "Docket creation is currently disabled."
    });

    const saved = await env.DB.prepare(`
      SELECT request_id
      FROM assistant_requests
      WHERE request_id = ?
    `).bind(requestId).first();

    expect(saved).toBeNull();
  });

  it("reports that writing is enabled when configured", async () => {

    const enabled = enabledService();

    const result = await enabled.health();

    expect(result.ok).toBe(true);
    expect(result.writeEnabled).toBe(true);
  });

  it("creates a docket and prevents duplicate creation when enabled", async () => {

    const g = await setupTestUser();

    const enabled = enabledService();

    const first = await enabled.createDocket(
      PHONE,
      request
    );

    expect(first).toMatchObject({
      ok: true,
      workOrder: "91488"
    });

    const repeated = await enabled.createDocket(
      PHONE,
      request
    );

    expect(repeated).toMatchObject({
      ok: true,
      workOrder: "91488"
    });

    expect(g.sheet.rows).toHaveLength(3);

    expect(
      g.sheet.rowOf("91488")?.[6]
    ).toBe("CONTEMPRA TEST");

    expect(
      g.sheet.rowOf("91488")?.[9]
    ).toBe("MANAGER");
  });

  it("rejects unauthorized users even when writing is enabled", async () => {

    const g = await setupTestUser();

    const enabled = enabledService();

    const result = await enabled.createDocket(
      "12045550102",
      request
    );

    expect(result).toMatchObject({
      ok: false,
      status: 403
    });

    expect(g.sheet.rows).toHaveLength(2);
  });

  it.each(["RUSH", "ASAP", "NOW"])(
    "creates a docket with urgent due date %s, written as Rush",
    async (urgency) => {

      const g = await setupTestUser();

      const enabled = enabledService();

      const result = await enabled.createDocket(
        PHONE,
        {
          ...request,
          requestId: `urgent-${urgency}`,
          due_date: urgency
        }
      );

      expect(result).toMatchObject({
        ok: true,
        workOrder: "91488"
      });

      expect(
        g.sheet.rowOf("91488")?.[1]
      ).toBe("Rush");

      expect(g.sheet.rows).toHaveLength(3);
    }
  );


});
