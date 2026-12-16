import test from 'node:test';
import assert from 'node:assert/strict';
import { AttachmentBuilder, EmbedBuilder } from 'discord.js';
import { retireDashboard, snowflakeTime, isBuried, dashboardLatestAttachment } from './lirdle.js';

const DISCORD_EPOCH_MS = 1420070400000;
const HOUR_MS = 60 * 60 * 1000;
const MIN_MS = 60 * 1000;

function makeSnowflake(unixMs) {
  return (BigInt(unixMs - DISCORD_EPOCH_MS) << 22n).toString();
}

function makeMockEnv({ messageId, title = '🔴 December 16, 2026', attachment = undefined }) {
  let deletedIds = [];
  let editPayloads = [];

  const embed = new EmbedBuilder()
    .setColor('#ef4444')
    .setTitle(title)
    .setImage('attachment://lirdle-live.png')
    .setFooter({ text: '🔴 LIVE • Updates automatically' });

  const message = {
    id: messageId,
    embeds: [embed],
    attachments: {
      first: () => attachment,
    },
    edit: async (payload) => {
      editPayloads.push(payload);
      return message;
    },
  };

  const channel = {
    isTextBased: () => true,
    messages: {
      delete: async (id) => {
        deletedIds.push(id);
      },
      fetch: async (id) => (id === messageId ? message : null),
    },
  };

  const client = {
    channels: {
      fetch: async () => channel,
    },
  };

  return { client, deletedIds, editPayloads };
}

test('snowflakeTime converts Discord snowflakes to Unix timestamps and rejects malformed input', () => {
  const ts = Date.UTC(2026, 11, 16, 12, 0, 0);
  const id = makeSnowflake(ts);
  assert.equal(snowflakeTime(id), ts);
  assert.equal(snowflakeTime('not-a-snowflake'), 0);
});

test('isBuried enforces the 6-hour age gate and 30-minute activity threshold', () => {
  const now = Date.now();

  const youngDashboard = makeSnowflake(now - 2 * HOUR_MS);
  const newerMessage = makeSnowflake(now - 10 * MIN_MS);
  assert.equal(isBuried({ lastMessageId: newerMessage }, youngDashboard), false);

  const oldDashboard = makeSnowflake(now - 7 * HOUR_MS);
  const buriedNewest = makeSnowflake(now - 1 * HOUR_MS);
  assert.equal(isBuried({ lastMessageId: buriedNewest }, oldDashboard), true);

  assert.equal(isBuried({ lastMessageId: oldDashboard }, oldDashboard), false);

  const within30Min = makeSnowflake(now - 7 * HOUR_MS + 20 * MIN_MS);
  assert.equal(isBuried({ lastMessageId: within30Min }, oldDashboard), false);
});

test('retireDashboard marks superseded dashboards grey and OUTDATED without deleting', async () => {
  const messageId = makeSnowflake(Date.now() - 7 * HOUR_MS);
  const cached = new AttachmentBuilder(Buffer.from('png-bytes'), { name: 'lirdle-live.png' });
  dashboardLatestAttachment.set(messageId, cached);

  const { client, deletedIds, editPayloads } = makeMockEnv({ messageId });
  await retireDashboard(client, '111111111111111111', messageId, 'superseded');

  assert.deepEqual(deletedIds, []);
  assert.equal(editPayloads.length, 1);

  const payload = editPayloads[0];
  const embedJson = payload.embeds[0].toJSON();
  assert.equal(embedJson.color, 0x6b7280);
  assert.equal(embedJson.title, 'December 16, 2026');
  assert.equal(embedJson.footer.text, 'OUTDATED • Scroll down for updated dashboard');
  assert.equal(embedJson.image.url, 'attachment://lirdle-live.png');
  assert.deepEqual(payload.files, [cached]);
  assert.deepEqual(payload.attachments, []);
  assert.equal(dashboardLatestAttachment.has(messageId), false);
});

test('retireDashboard marks ended dashboards grey and preserves existing or uncached attachments', async () => {
  const messageIdNoAttach = makeSnowflake(Date.now() - 8 * HOUR_MS);
  const envNoAttach = makeMockEnv({ messageId: messageIdNoAttach });
  await retireDashboard(envNoAttach.client, '111111111111111111', messageIdNoAttach, 'ended');

  assert.deepEqual(envNoAttach.deletedIds, []);
  assert.equal(envNoAttach.editPayloads.length, 1);

  const payloadNoAttach = envNoAttach.editPayloads[0];
  const embedNoAttach = payloadNoAttach.embeds[0].toJSON();
  assert.equal(embedNoAttach.color, 0x6b7280);
  assert.equal(embedNoAttach.title, 'December 16, 2026');
  assert.equal(embedNoAttach.footer.text, "DAY ENDED • Check out today's leaderboard");
  assert.equal('attachments' in payloadNoAttach, false);

  const messageIdWithAttach = makeSnowflake(Date.now() - 8 * HOUR_MS);
  const envWithAttach = makeMockEnv({
    messageId: messageIdWithAttach,
    attachment: { id: '999', name: 'lirdle-live.png' },
  });
  await retireDashboard(envWithAttach.client, '111111111111111111', messageIdWithAttach, 'ended');

  assert.deepEqual(envWithAttach.deletedIds, []);
  assert.equal(envWithAttach.editPayloads.length, 1);

  const payloadWithAttach = envWithAttach.editPayloads[0];
  assert.equal(payloadWithAttach.embeds[0].toJSON().image.url, 'attachment://lirdle-live.png');
  assert.deepEqual(payloadWithAttach.attachments, [{ id: '999', filename: 'lirdle-live.png' }]);
});
