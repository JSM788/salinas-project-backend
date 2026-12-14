ALTER TABLE "companies"
  ADD COLUMN IF NOT EXISTS "visit_limit_period" TEXT NOT NULL DEFAULT 'monthly',
  ADD COLUMN IF NOT EXISTS "visit_limit_default" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "visit_limit_mode" TEXT NOT NULL DEFAULT 'approval';

ALTER TABLE "memberships"
  ADD COLUMN IF NOT EXISTS "visit_limit_override" INTEGER;

ALTER TABLE "customer_assignments"
  ADD COLUMN IF NOT EXISTS "monthly_visit_limit" INTEGER;

CREATE TABLE IF NOT EXISTS "visit_quota_requests" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "membership_id" UUID NOT NULL,
  "requested_limit" INTEGER NOT NULL,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "reviewed_by_membership_id" UUID,
  "reviewed_at" TIMESTAMPTZ(6),
  "review_notes" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT "visit_quota_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "visit_quota_requests_company_id_fkey"
    FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE NO ACTION ON UPDATE NO ACTION,
  CONSTRAINT "visit_quota_requests_requester_fkey"
    FOREIGN KEY ("company_id", "membership_id") REFERENCES "memberships"("company_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION,
  CONSTRAINT "visit_quota_requests_reviewer_fkey"
    FOREIGN KEY ("company_id", "reviewed_by_membership_id") REFERENCES "memberships"("company_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION
);

CREATE INDEX IF NOT EXISTS "visit_quota_requests_company_status_idx"
  ON "visit_quota_requests"("company_id", "status", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "visit_quota_requests_company_member_status_idx"
  ON "visit_quota_requests"("company_id", "membership_id", "status");

CREATE TABLE IF NOT EXISTS "visit_quota_request_items" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "company_id" UUID NOT NULL,
  "request_id" UUID NOT NULL,
  "customer_id" UUID NOT NULL,
  "branch_id" UUID NOT NULL,
  "previous_limit" INTEGER NOT NULL,
  "approved_limit" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'pending',
  CONSTRAINT "visit_quota_request_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "visit_quota_request_items_request_fkey"
    FOREIGN KEY ("request_id") REFERENCES "visit_quota_requests"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT "visit_quota_request_items_branch_fkey"
    FOREIGN KEY ("company_id", "branch_id") REFERENCES "customer_branches"("company_id", "id") ON DELETE NO ACTION ON UPDATE NO ACTION
);

CREATE UNIQUE INDEX IF NOT EXISTS "visit_quota_request_items_request_branch_key"
  ON "visit_quota_request_items"("request_id", "branch_id");

CREATE INDEX IF NOT EXISTS "visit_quota_request_items_company_branch_status_idx"
  ON "visit_quota_request_items"("company_id", "branch_id", "status");
