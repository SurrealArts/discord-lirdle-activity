import test from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;

test('postgres round-trip preserves ids, booleans, and timestamps', { skip: !url }, async () => {
  process.env.DATABASE_URL = url;
  const { db } = await import('../index.js');
  const date = '2099-12-03';
  const userId = `it-user-${Date.now()}`;
  const guildId = `it-guild-${Date.now()}`;

  try {
    await db.dailyWord.create({ data: { date, word: 'crane' } });
    await db.user.create({ data: { id: userId } });
    await db.guildConfig.create({
      data: { guildId, activeChannelId: 'test-channel' },
    });

    const saved = await db.session.create({
      data: {
        id: `it-session-${Date.now()}`,
        userId,
        guildId,
        date,
        guesses: '[]',
        tries: 4,
        won: true,
        completedAt: new Date('2099-12-03T10:00:00Z'),
      },
    });

    assert.equal(saved.userId, userId);
    assert.equal(saved.date, date);
    assert.equal(saved.won, true);
    assert.equal(saved.completedAt.toISOString(), '2099-12-03T10:00:00.000Z');

    const config = await db.guildConfig.findUnique({ where: { guildId } });
    assert.equal(config.monthlyStatsEnabled, false);

    await assert.rejects(
      db.session.create({
        data: {
          id: `it-duplicate-${Date.now()}`,
          userId,
          date,
          guesses: '[]',
        },
      }),
      (error) => error.code === 'P2002',
    );
  } finally {
    await db.session.deleteMany({ where: { userId } });
    await db.guildConfig.deleteMany({ where: { guildId } });
    await db.user.deleteMany({ where: { id: userId } });
    await db.dailyWord.deleteMany({ where: { date } });
    await db.$disconnect();
  }
});
