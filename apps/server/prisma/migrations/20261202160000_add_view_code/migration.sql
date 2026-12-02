-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Session" (
    "code" TEXT NOT NULL PRIMARY KEY,
    "viewCode" TEXT NOT NULL,
    "title" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastActiveAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "new_Session" ("code", "viewCode", "title", "createdAt", "lastActiveAt")
SELECT
    "code",
    upper(substr(hex(randomblob(8)), 1, 6)),
    "title",
    "createdAt",
    "lastActiveAt"
FROM "Session";
-- Avoid accidental equality with the edit code on the same row.
UPDATE "new_Session"
SET "viewCode" = upper(substr(hex(randomblob(8)), 1, 6))
WHERE "viewCode" = "code";
DROP TABLE "Session";
ALTER TABLE "new_Session" RENAME TO "Session";
CREATE UNIQUE INDEX "Session_viewCode_key" ON "Session"("viewCode");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
