
import { WorkerEntrypoint } from "cloudflare:workers";
import type { Env } from "../env";
import { loadUser } from "../auth/sessions";
import { userCodes } from "../users/codes";
import { emptyForm } from "../../shared/docketForm";
import { createDocket } from "../dockets/service";
import { ServiceError } from "../dockets/errors";
import { sha256Hex } from "../sheet/mapRows";
import { flushCardSheet } from "../cards/sheetSync";

// ==========================================
// USER AUTHORIZATION
// ==========================================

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

// ==========================================
// DOCKET REQUEST VALIDATION
// ==========================================

type AssistantDocketRequest = {
  requestId: string;
  customer?: string;
  project: string;
  order_date: string;
  due_date?: string | null;
  address?: string;
};

function cleanText(
  value: unknown,
  maxLength: number,
  field: string
): string {
  if (value === undefined || value === null) {
    return "";
  }

  if (typeof value !== "string") {
    throw new ServiceError(
      400,
      `Invalid ${field}.`
    );
  }

  const text = value.trim();

  if (text.length > maxLength) {
    throw new ServiceError(
      400,
      `${field} is too long.`
    );
  }

  return text;
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(
    `${value}T00:00:00.000Z`
  );

  return (
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

// ==========================================
// DOCKET CREATION
// ==========================================

export async function createAssistantDocket(
  env: Env,
  phone: string,
  input: AssistantDocketRequest
): Promise<{ workOrder: string }> {

  const identity = await resolveAssistantUser(
    env,
    phone
  );

  if (!identity) {
    throw new ServiceError(
      403,
      "You are not authorized to create dockets."
    );
  }

  if (!input || typeof input !== "object") {
    throw new ServiceError(
      400,
      "Invalid docket request."
    );
  }

  const requestId = cleanText(
    input.requestId, 128, "request ID"
  );

  const customer = cleanText(
    input.customer, 300, "customer"
  );

  const project = cleanText(
    input.project, 3500, "project"
  );

  const orderDate = cleanText(
    input.order_date, 10, "order date"
  );

  const dueDate = cleanText(
    input.due_date, 10, "due date"
  );

  const address = cleanText(
    input.address, 500, "address"
  );

  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(requestId)) {
    throw new ServiceError(
      400,
      "Invalid request ID."
    );
  }

  if (!project) {
    throw new ServiceError(
      400,
      "Project information is required."
    );
  }

  if (!isValidDate(orderDate)) {
    throw new ServiceError(
      400,
      "Invalid order date."
    );
  }

  const isUrgent =
    dueDate === "RUSH" ||
    dueDate === "ASAP" ||
    dueDate === "NOW";

  if (dueDate && !isUrgent && !isValidDate(dueDate)) {
    throw new ServiceError(
      400,
      "Invalid due date."
    );
  }

  const payloadHash = await sha256Hex(
    JSON.stringify({
      customer,
      project,
      orderDate,
      dueDate,
      address
    })
  );

  const db = env.DB;

  // Atomically reserve the request ID.

  const reservation = await db.prepare(`
    INSERT INTO assistant_requests (
      request_id,
      user_id,
      payload_hash,
      status
    )
    VALUES (?, ?, ?, 'processing')
    ON CONFLICT(request_id) DO NOTHING
  `).bind(
    requestId,
    identity.user.id,
    payloadHash
  ).run();

  // Existing request: never create another docket.

  if (reservation.meta.changes === 0) {

    const previous = await db.prepare(`
      SELECT
        user_id,
        payload_hash,
        status,
        work_order
      FROM assistant_requests
      WHERE request_id = ?
    `).bind(requestId).first<{
      user_id: number;
      payload_hash: string;
      status: string;
      work_order: string | null;
    }>();

    if (
      !previous ||
      previous.user_id !== identity.user.id ||
      previous.payload_hash !== payloadHash
    ) {
      throw new ServiceError(
        409,
        "Request ID conflict."
      );
    }

    if (
      previous.status === "created" &&
      previous.work_order
    ) {
      return {
        workOrder: previous.work_order
      };
    }

    if (previous.status === "needs_review") {
      throw new ServiceError(
        409,
        "This request requires manual review. Do not submit it again."
      );
    }

    throw new ServiceError(
      409,
      "This request is already being processed."
    );
  }

  // Build the existing Dashboard docket form.

  try {

    const form = emptyForm(
      orderDate,
      identity.user.fullName
    );

    form.forName = customer;
    form.body = project;
    form.address = address;
    form.salesperson = identity.accountManager;

    if (
      dueDate === "RUSH" ||
      dueDate === "ASAP" ||
      dueDate === "NOW"
    ) {
      // The old urgent words are all Rush now.
      form.required = {
        kind: "text",
        text: "Rush"
      };
    } else if (dueDate) {
      form.required = {
        kind: "date",
        date: dueDate
      };
    }

    // Use the original Dashboard creation engine.

    
    const docket = await createDocket(
      env,
      identity.user,
      {
        form,
        newOrder: true
      },
      {
        allowMissingCustomer: true,

        onWorkOrderReserved: async (workOrder) => {
          const result = await db.prepare(`
            UPDATE assistant_requests
            SET work_order = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE request_id = ?
              AND status = 'processing'
          `).bind(
            workOrder,
            requestId
          ).run();

          if (result.meta.changes !== 1) {
            throw new ServiceError(
              409,
              "Could not register the reserved work order."
            );
          }
        }
      }
    );


    // Persist the completed request.

    await db.prepare(`
      UPDATE assistant_requests
      SET status = 'created',
          work_order = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE request_id = ?
    `).bind(
      docket.workOrder,
      requestId
    ).run();

    return {
      workOrder: docket.workOrder
    };

  } catch (error) {

    // Fail safely when the outcome is uncertain.
    // Never automatically create a second docket.

    await db.prepare(`
      UPDATE assistant_requests
      SET status = 'needs_review',
          updated_at = CURRENT_TIMESTAMP
      WHERE request_id = ?
        AND status = 'processing'
    `).bind(requestId).run().catch(() => {
      console.error(
        "Could not update assistant request status."
      );
    });

    console.error("Assistant docket creation requires review.", error);

    throw new ServiceError(
      409,
      "The work order could not be verified. Manual review is required. Do not submit it again."
    );
  }
}

// ==========================================
// PRIVATE WORKER SERVICE
// ==========================================

export class AssistantService
  extends WorkerEntrypoint<Env> {

  async health() {
    return {
      ok: true,
      service: "Contempra Assistant",
      version: "0.5",
      writeEnabled: this.env.ASSISTANT_WRITE_ENABLED === "true"
    };
  }


  async createDocket(
    phone: string,
    input: AssistantDocketRequest
  ) {
    if (this.env.ASSISTANT_WRITE_ENABLED !== "true") {
      return {
        ok: false as const,
        status: 403,
        message: "Docket creation is currently disabled."
      };
    }

    try {
      const result = await createAssistantDocket(
        this.env,
        phone,
        input
      );

      await flushCardSheet(
        this.env,
        result.workOrder
      ).catch(() => {
        console.error("Assistant sheet sync pending.");
      });

      return {
        ok: true as const,
        workOrder: result.workOrder
      };

    } catch (error) {
      if (error instanceof ServiceError) {
        return {
          ok: false as const,
          status: error.status,
          message: error.message
        };
      }

      console.error("Unexpected assistant service error.");

      return {
        ok: false as const,
        status: 500,
        message: "Manual review is required. Do not submit the request again."
      };
    }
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
