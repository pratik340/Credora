-- AlterTable
ALTER TABLE "Account" ADD COLUMN     "statusChangedOn" TIMESTAMP(3);

-- Written-off/settled accounts need a persisted status-change date: the P1
-- engine dates their synthetic max-severity payment event from it (blueprint
-- rev 3, §2). Nullable: only WRITTEN_OFF/SETTLED records require it, and
-- user-entered data may not have it yet (the engine emits a DQ-PH-001 trace
-- when it is absent).
