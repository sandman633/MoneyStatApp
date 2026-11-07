ALTER TABLE financial_states ADD COLUMN entry_authors jsonb NOT NULL DEFAULT '{}';

-- A serialized family aggregate keeps role changes, invitations, and cross-space
-- moves in one transaction. Memberships are separate records inside the document;
-- cardinality limits are business rules, not a user-level family_id column.
CREATE TABLE family_registry (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  data jsonb NOT NULL
);
