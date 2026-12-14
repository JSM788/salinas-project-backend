CREATE TABLE IF NOT EXISTS "close_reasons" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "close_reasons_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "close_reasons_company_id_id_key" ON "close_reasons"("company_id", "id");
CREATE UNIQUE INDEX IF NOT EXISTS "close_reasons_company_id_name_key" ON "close_reasons"("company_id", "name");

DO $$ BEGIN
  ALTER TABLE "close_reasons" ADD CONSTRAINT "close_reasons_company_id_fkey"
    FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

INSERT INTO "close_reasons" ("id", "company_id", "name", "active")
SELECT
  gen_random_uuid(),
  c."id",
  r."name",
  true
FROM "companies" c
CROSS JOIN (
  VALUES
    ('Cliente ausente / Local cerrado'),
    ('Tráfico pesado / Bloqueo en ruta'),
    ('Falla mecánica / Transporte'),
    ('Emergencia médica / Familiar'),
    ('Límite de horario / Desconexión digital')
) AS r("name")
ON CONFLICT ("company_id", "name") DO NOTHING;
