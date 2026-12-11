-- Authorized WhatsApp numbers linked to Dashboard users.

CREATE TABLE assistant_users (
    phone TEXT PRIMARY KEY NOT NULL,
    user_id INTEGER NOT NULL
        REFERENCES users(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL DEFAULT 1
        CHECK (enabled IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_assistant_users_user
ON assistant_users (user_id);
