
-- Persistent idempotency for WhatsApp docket requests.

CREATE TABLE assistant_requests (
    request_id TEXT PRIMARY KEY NOT NULL,
    user_id INTEGER NOT NULL,
    payload_hash TEXT NOT NULL,

    status TEXT NOT NULL DEFAULT 'processing'
        CHECK (status IN (
            'processing',
            'created',
            'needs_review'
        )),

    work_order TEXT UNIQUE,

    created_at TEXT NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    updated_at TEXT NOT NULL
        DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_assistant_requests_status
ON assistant_requests (status, updated_at);
