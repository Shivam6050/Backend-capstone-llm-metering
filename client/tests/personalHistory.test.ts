import { expect, it } from 'vitest';
import { readExports } from '../src/analytics/history/parse';

const date = '2026-01-12T15:00:00.000Z';
function node(
  id: string,
  role: string,
  parts: unknown[],
  changes: Record<string, unknown> = {},
) {
  return {
    message: {
      id,
      author: { role },
      create_time: Date.parse(date) / 1000,
      content: { content_type: 'multimodal_text', parts },
      ...changes,
    },
  };
}
const gpt = [
  {
    id: 'thread',
    title: 'Test',
    mapping: {
      a: node('a', 'user', ['hello', { asset_pointer: 'image' }]),
      b: node('b', 'assistant', ['world']),
      c: node('c', 'assistant', ['Hi']),
      d: node('d', 'assistant', ['invisible'], {
        metadata: { is_visually_hidden_from_conversation: true },
      }),
      e: node('e', 'tool', ['private']),
      f: node('f', 'assistant', ['call'], { recipient: 'tool' }),
      g: node('g', 'user', ['invalid'], { create_time: null }),
    },
  },
];
const claude = [
  {
    uuid: 'thread',
    name: 'Claude chat',
    chat_messages: [
      {
        uuid: 'a',
        sender: 'human',
        created_at: date,
        text: 'do not count twice',
        content: [{ type: 'text', text: 'hello' }],
      },
      {
        uuid: 'b',
        sender: 'assistant',
        created_at: date,
        text: 'fallback reply',
      },
      {
        uuid: 'c',
        sender: 'assistant',
        created_at: date,
        content: [{ type: 'thinking', text: 'private reasoning' }],
        text: 'hidden',
      },
    ],
  },
];
const file = (name: string, value: unknown) =>
  new File([JSON.stringify(value)], name);
it('counts visible dated messages by role, removes duplicate shards and isolates provider ids', async () => {
  const { rows, skipped } = await readExports([
    file('conversations.json', gpt),
    file('conversations-001.json', gpt),
    file('conversations.json', claude),
  ]);
  expect(rows).toHaveLength(5);
  expect(skipped).toBe(9);
  expect(rows[0]).toEqual({
    provider: 'ChatGPT',
    conversationId: 'thread',
    id: 'a',
    title: 'Test',
    time: date,
    role: 'user',
    input: 1,
    output: 0,
  });
  expect(rows.find((r) => r.provider === 'Claude' && r.id === 'a')?.input).toBe(
    1,
  );
  expect(
    rows
      .filter((r) => r.role === 'assistant')
      .every((r) => r.input === 0 && r.output > 0),
  ).toBe(true);
  expect(JSON.stringify(rows)).not.toContain('fallback reply');
});
it('accepts literal token markers and Unicode', async () => {
  const { rows } = await readExports([
    file('conversations.json', [
      { id: 't', mapping: { a: node('a', 'user', ['नमस्ते <|endoftext|> 🙂']) } },
    ]),
  ]);
  expect(rows[0].input).toBeGreaterThan(1);
});
it('reads nested ZIP shards while ignoring unrelated files, rejects truncated ZIPs', async () => {
  const { zipSync, strToU8 } = await import('fflate');
  const bytes = zipSync({
    'account/conversations-000.json': strToU8(JSON.stringify(gpt)),
    'images/photo.png': new Uint8Array(200),
    'settings.json': strToU8('invalid'),
  });
  expect(
    (await readExports([new File([bytes], 'export.zip')])).rows,
  ).toHaveLength(3);
  await expect(
    readExports([new File([bytes.slice(0, -12)], 'export.zip')]),
  ).rejects.toThrow(/incomplete/);
});
it('rejects unsupported JSON, empty history and incomplete files without quoting their contents', async () => {
  for (const f of [
    file('settings.json', { private: 'sentinel' }),
    file('empty.json', []),
    new File(['sentinel'], 'broken.json'),
  ]) {
    await expect(readExports([f])).rejects.toThrow(/JSON|messages/);
  }
});
