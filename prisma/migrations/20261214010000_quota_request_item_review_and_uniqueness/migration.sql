-- Add per-item reviewer tracking and membership_id for unique pending constraint
ALTER TABLE "visit_quota_request_items"
  ADD COLUMN "membership_id" UUID,
  ADD COLUMN "reviewed_by_membership_id" UUID,
  ADD COLUMN "reviewed_at" TIMESTAMPTZ(6),
  ADD COLUMN "review_notes" TEXT;

-- Backfill from parent visit_quota_requests
UPDATE "visit_quota_request_items" AS i
SET
  "membership_id" = r."membership_id",
  "reviewed_by_membership_id" = CASE WHEN i."status" <> 'pending' THEN r."reviewed_by_membership_id" ELSE NULL END,
  "reviewed_at" = CASE WHEN i."status" <> 'pending' THEN r."reviewed_at" ELSE NULL END,
  "review_notes" = CASE WHEN i."status" <> 'pending' THEN r."review_notes" ELSE NULL END
FROM "visit_quota_requests" AS r
WHERE r."id" = i."request_id";

ALTER TABLE "visit_quota_request_items"
  ALTER COLUMN "membership_id" SET NOT NULL;

-- Close older duplicate pending items (if any exist) before creating partial unique index
WITH ranked_pending AS (
  SELECT
    i."id",
    ROW_NUMBER() OVER (
      PARTITION BY i."company_id", i."membership_id", i."branch_id"
      ORDER BY r."created_at" DESC, i."id" DESC
    ) AS rn
  FROM "visit_quota_request_items" i
  JOIN "visit_quota_requests" r ON r."id" = i."request_id"
  WHERE i."status" = 'pending'
)
UPDATE "visit_quota_request_items" i
SET
  "status" = 'rejected',
  "reviewed_at" = COALESCE(i."reviewed_at", NOW()),
  "review_notes" = COALESCE(i."review_notes", 'Cerrada automáticamente por duplicidad previa')
FROM ranked_pending rp
WHERE i."id" = rp."id" AND rp."rn" > 1;

ALTER TABLE "visit_quota_request_items"
  ADD CONSTRAINT "visit_quota_request_items_company_id_reviewed_by_membership_fkey"
  FOREIGN KEY ("company_id", "reviewed_by_membership_id")
  REFERENCES "memberships"("company_id", "id")
  ON DELETE NO ACTION ON UPDATE NO ACTION;

CREATE INDEX "visit_quota_request_items_company_id_status_request_id_idx"
  ON "visit_quota_request_items"("company_id", "status", "request_id");

CREATE UNIQUE INDEX "one_pending_quota_request_per_branch_member"
  ON "visit_quota_request_items"("company_id", "membership_id", "branch_id")
  WHERE ("status" = 'pending');
