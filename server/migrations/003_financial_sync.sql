CREATE TABLE financial_states (
  user_id uuid PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  revision bigint NOT NULL CHECK (revision > 0),
  state jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
