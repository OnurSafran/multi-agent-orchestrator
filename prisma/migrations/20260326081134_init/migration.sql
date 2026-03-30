-- CreateTable
CREATE TABLE "Run" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectName" TEXT NOT NULL,
    "originalPrompt" TEXT NOT NULL,
    "gitRepo" TEXT,
    "status" TEXT NOT NULL DEFAULT 'running',
    "currentStep" TEXT NOT NULL DEFAULT 'idle',
    "context" JSONB NOT NULL,
    "activeAttemptId" TEXT,
    "baseCommitHash" TEXT,
    "latestCommitHash" TEXT,
    "hitlPayload" JSONB,
    "errorMessage" TEXT,
    "workspacePath" TEXT NOT NULL,
    "lastSnapshot" JSONB,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "runId" TEXT NOT NULL,
    "stepId" TEXT NOT NULL,
    "agentRole" TEXT NOT NULL,
    "actionSummary" TEXT NOT NULL,
    "userAction" TEXT,
    "artifactsModified" JSONB NOT NULL,
    "timestamp" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AuditLog_runId_fkey" FOREIGN KEY ("runId") REFERENCES "Run" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "RunSnapshot" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "runId" TEXT NOT NULL,
    "stepId" TEXT NOT NULL,
    "context" JSONB NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RunSnapshot_runId_fkey" FOREIGN KEY ("runId") REFERENCES "Run" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ProjectMemory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "projectName" TEXT NOT NULL,
    "techStack" JSONB NOT NULL,
    "globalRules" JSONB NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "RunSnapshot_stepId_key" ON "RunSnapshot"("stepId");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectMemory_projectName_key" ON "ProjectMemory"("projectName");
