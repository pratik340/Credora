-- P3a: persist the engine's action-item outputs (exact pay-down, trace-rule
-- link) and give items one resolution timestamp; add the explicit
-- outstanding-obligation resolution field on Payment (locked decision 1).
ALTER TABLE "ActionItem" ADD COLUMN "payDownPaise" BIGINT;
ALTER TABLE "ActionItem" ADD COLUMN "ruleId" TEXT;
ALTER TABLE "ActionItem" ADD COLUMN "resolvedAt" TIMESTAMP(3);

ALTER TABLE "Payment" ADD COLUMN "resolvedAt" TIMESTAMP(3);
