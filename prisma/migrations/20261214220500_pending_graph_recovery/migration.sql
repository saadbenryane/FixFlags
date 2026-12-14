-- A finished audit may still need a finalizer or repair instructions. The
-- recovery sweep looks for both every ten seconds, even when the queue is empty.
CREATE INDEX CONCURRENTLY "audit_pending_graph_recovery_idx"
  ON "audit_execution_tasks" ("workKind", "auditId")
  WHERE "workKind" IN ('finalize', 'prescription')
    AND "workState" NOT IN ('COMPLETED', 'BLOCKED', 'EXHAUSTED');
