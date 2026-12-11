
import { env } from "cloudflare:workers";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it
} from "vitest";

import { createAssistantDocket }
  from "../../src/worker/assistant/service";

import { __setTestGateways }
  from "../../src/worker/google/gateways";

import { fakeGateways } from "./fakeGoogle";
import { row } from "./fixtures";
import { createUser, resetAuthTables } from "./helpers";

const PHONE = "12045550101";

let g: ReturnType<typeof fakeGateways>;

const request = (
  overrides: Record<string, string> = {}
) => ({
  requestId: "550e8400-e29b-41d4-a716-446655440000",
  customer: "CONTEMPRA TEST",
  project: "20 Coroplast signs, 4 x 8 feet",
  order_date: "2026-12-11",
  due_date: "2026-12-18",
  address: "180 Portage Avenue",
  ...overrides
});

beforeEach(async () => {
  g = fakeGateways();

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
});

afterEach(() => {
  __setTestGateways(null);
});

describe("WhatsApp Assistant docket creation", () => {

  it("creates a docket using the existing Dashboard sequence", async () => {
    const result = await createAssistantDocket(
      env, PHONE, request()
    );

    expect(result.workOrder).toBe("91488");

    const saved = g.sheet.rowOf("91488");

    expect(saved?.[2]).toBe(91488);
    expect(saved?.[6]).toBe("CONTEMPRA TEST");
    expect(saved?.[7]).toBe(
      "20 Coroplast signs, 4 x 8 feet"
    );
    expect(saved?.[8]).toBe("180 Portage Avenue");
    expect(saved?.[9]).toBe("MANAGER");

    const mirror = await env.DB.prepare(`
      SELECT customer, project, account_manager
      FROM dockets
      WHERE work_order = ?
    `).bind("91488").first();

    expect(mirror).toMatchObject({
      customer: "CONTEMPRA TEST",
      project: "20 Coroplast signs, 4 x 8 feet",
      account_manager: "MANAGER"
    });
  });

  it("allows a docket without a customer", async () => {
    const result = await createAssistantDocket(
      env,
      PHONE,
      request({ customer: "" })
    );

    expect(result.workOrder).toBe("91488");
    expect(g.sheet.rowOf("91488")?.[6]).toBe("");
  });

  it("rejects a docket without a project", async () => {
    await expect(
      createAssistantDocket(
        env,
        PHONE,
        request({ project: " " })
      )
    ).rejects.toThrow();

    expect(g.sheet.rows).toHaveLength(2);
  });

  it("rejects unauthorized phone numbers", async () => {
    await expect(
      createAssistantDocket(
        env,
        "12045550102",
        request()
      )
    ).rejects.toThrow();

    expect(g.sheet.rows).toHaveLength(2);
  });

  it("returns the same work order for duplicate requests", async () => {
    const first = await createAssistantDocket(
      env, PHONE, request()
    );

    const second = await createAssistantDocket(
      env, PHONE, request()
    );

    expect(first.workOrder).toBe(second.workOrder);
    expect(g.sheet.rows).toHaveLength(3);
  });

  it("prevents duplicate simultaneous confirmations", async () => {
    const results = await Promise.allSettled([
      createAssistantDocket(env, PHONE, request()),
      createAssistantDocket(env, PHONE, request())
    ]);

    expect(
      results.some(r => r.status === "fulfilled")
    ).toBe(true);

    expect(g.sheet.rows).toHaveLength(3);
  });

  it("rejects reuse of a request ID with different information", async () => {
    await createAssistantDocket(
      env, PHONE, request()
    );

    await expect(
      createAssistantDocket(
        env,
        PHONE,
        request({ project: "50 aluminum signs" })
      )
    ).rejects.toThrow();

    expect(g.sheet.rows).toHaveLength(3);
  });

  it("rejects invalid calendar dates", async () => {
    await expect(
      createAssistantDocket(
        env,
        PHONE,
        request({ due_date: "2026-02-30" })
      )
    ).rejects.toThrow();

    expect(g.sheet.rows).toHaveLength(2);
  });

  it("does not confirm creation when Google Sheets fails", async () => {

    g.sheet.failNext("insertTopRow");

    await expect(
      createAssistantDocket(env, PHONE, request())
    ).rejects.toThrow();

    expect(g.sheet.rows).toHaveLength(2);

    const saved = await env.DB.prepare(`
      SELECT status, work_order
      FROM assistant_requests
      WHERE request_id = ?
    `).bind(request().requestId).first();

    expect(saved).toMatchObject({
      status: "needs_review",
      work_order: "91488"
    });

    await expect(
      createAssistantDocket(env, PHONE, request())
    ).rejects.toThrow("manual review");

    expect(g.sheet.rows).toHaveLength(2);
  });

  it("recovers the work order when Google saves but loses the response", async () => {

    g.sheet.applyThenFail("insertTopRow");

    const result = await createAssistantDocket(
      env, PHONE, request()
    );

    expect(result.workOrder).toBe("91488");

    expect(g.sheet.rows).toHaveLength(3);

    expect(
      g.sheet.rowOf(result.workOrder)
    ).toBeDefined();

    const repeated = await createAssistantDocket(
      env, PHONE, request()
    );

    expect(repeated.workOrder).toBe(
      result.workOrder
    );

    expect(g.sheet.rows).toHaveLength(3);
  });

  it("blocks duplicate creation when the Google Sheets outcome is uncertain", async () => {

    g.sheet.applyThenFail("insertTopRow");
    g.sheet.failNext("findRow");

    await expect(
      createAssistantDocket(env, PHONE, request())
    ).rejects.toThrow();

    expect(g.sheet.rows).toHaveLength(3);

    const saved = await env.DB.prepare(`
      SELECT status, work_order
      FROM assistant_requests
      WHERE request_id = ?
    `).bind(request().requestId).first();


    expect(saved).toMatchObject({
      status: "needs_review",
      work_order: "91488"
    });

    const reserved = await env.DB.prepare(`
      SELECT state
      FROM virtual_dockets
      WHERE work_order = ?
    `).bind("91488").first();

    expect(reserved).toMatchObject({
      state: "saving"
    });


    await expect(
      createAssistantDocket(env, PHONE, request())
    ).rejects.toThrow("manual review");

    expect(g.sheet.rows).toHaveLength(3);
  });


  it("does not reuse a reserved work order after a failed request", async () => {

    g.sheet.failNext("insertTopRow");

    await expect(
      createAssistantDocket(env, PHONE, request())
    ).rejects.toThrow("Manual review");

    expect(g.sheet.rows).toHaveLength(2);

    const second = await createAssistantDocket(
      env,
      PHONE,
      request({
        requestId: "550e8400-e29b-41d4-a716-446655440001",
        project: "10 Aluminum signs"
      })
    );

    expect(second.workOrder).toBe("91489");

    expect(g.sheet.rowOf("91488")).toBeUndefined();
    expect(g.sheet.rowOf("91489")).toBeDefined();

    expect(g.sheet.rows).toHaveLength(3);

    const reserved = await env.DB.prepare(`
      SELECT state
      FROM virtual_dockets
      WHERE work_order = ?
    `).bind("91488").first();

    expect(reserved).toMatchObject({
      state: "saving"
    });
  });


});
