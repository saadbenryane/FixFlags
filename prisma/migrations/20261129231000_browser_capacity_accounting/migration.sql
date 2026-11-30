ALTER TABLE "audit_execution_tasks"
ADD COLUMN "browserCapacityMs" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "browserMeteredGenerations" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "audit_run_costs"
ADD COLUMN "browserCapacityMs" INTEGER,
ADD COLUMN "browserCapacityComplete" BOOLEAN NOT NULL DEFAULT false;
