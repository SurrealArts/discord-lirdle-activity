-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "currentStreak" INTEGER NOT NULL DEFAULT 0,
    "maxStreak" INTEGER NOT NULL DEFAULT 0,
    "gamesPlayed" INTEGER NOT NULL DEFAULT 0,
    "wins" INTEGER NOT NULL DEFAULT 0,
    "seed" TEXT NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserGuild" (
    "userId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,

    CONSTRAINT "UserGuild_pkey" PRIMARY KEY ("userId","guildId")
);

-- CreateTable
CREATE TABLE "DailyWord" (
    "date" TEXT NOT NULL,
    "word" TEXT NOT NULL,

    CONSTRAINT "DailyWord_pkey" PRIMARY KEY ("date")
);

-- CreateTable
CREATE TABLE "GuildConfig" (
    "guildId" TEXT NOT NULL,
    "activeChannelId" TEXT NOT NULL,
    "leaderboardChannelId" TEXT,
    "monthlyStatsEnabled" BOOLEAN NOT NULL DEFAULT false,
    "leaderboardPing" BOOLEAN NOT NULL DEFAULT false,
    "activeMessageId" TEXT,
    "dashboardDate" TEXT,
    "dashboardLeaseOwner" TEXT,
    "dashboardLeaseUntil" TIMESTAMPTZ(3),

    CONSTRAINT "GuildConfig_pkey" PRIMARY KEY ("guildId")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "guildId" TEXT,
    "date" TEXT NOT NULL,
    "guesses" TEXT NOT NULL,
    "tries" INTEGER NOT NULL DEFAULT 0,
    "won" BOOLEAN NOT NULL DEFAULT false,
    "completedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "UserGuild_guildId_idx" ON "UserGuild"("guildId");

-- CreateIndex
CREATE INDEX "Session_guildId_date_idx" ON "Session"("guildId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "Session_userId_date_key" ON "Session"("userId", "date");

-- AddForeignKey
ALTER TABLE "UserGuild" ADD CONSTRAINT "UserGuild_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_date_fkey" FOREIGN KEY ("date") REFERENCES "DailyWord"("date") ON DELETE RESTRICT ON UPDATE CASCADE;
