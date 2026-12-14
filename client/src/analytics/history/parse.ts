import { countTokens } from 'gpt-tokenizer/encoding/o200k_base';
import { Unzip, UnzipInflate } from 'fflate';

export type Source = 'ChatGPT' | 'Claude';
export interface HistoryRow {
  collection?: 'exchange';
  provider: Source;
  conversationId: string;
  id: string;
  title: string;
  time: string;
  input: number;
  output: number;
  role: 'user' | 'assistant';
}

const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const encoding = { disallowedSpecial: new Set<string>() };
const mib = 1024 * 1024;
const jsonLimit = 64 * mib;

export async function readExports(files: File[]) {
  const rows = new Map<string, HistoryRow>();
  let skipped = 0,
    recognized = 0,
    jsonBytes = 0;
  function account(bytes: number) {
    jsonBytes += bytes;
    if (jsonBytes > jsonLimit)
      throw Error(
        'Conversation JSON exceeds 64 MiB. Select fewer or smaller JSON shards.',
      );
  }
  function parse(json: string) {
    let value: unknown;
    try {
      value = JSON.parse(json);
    } catch {
      throw Error('The conversation JSON is incomplete or invalid.');
    }
    if (!Array.isArray(value))
      throw Error('Choose the conversations JSON or the original export ZIP.');
    for (const raw of value) {
      const chat = object(raw);
      const claude = Array.isArray(chat.chat_messages);
      if (
        !claude &&
        (!chat.mapping ||
          typeof chat.mapping !== 'object' ||
          Array.isArray(chat.mapping))
      )
        continue;
      recognized++;
      const provider = claude ? 'Claude' : 'ChatGPT';
      const conversationId = claude
        ? str(chat.uuid)
        : str(chat.conversation_id) || str(chat.id);
      const title =
        str(claude ? chat.name : chat.title)
          .trim()
          .slice(0, 240) || 'Untitled conversation';
      const messages = claude
        ? (chat.chat_messages as unknown[]).map((v) => ['', object(v)] as const)
        : Object.entries(object(chat.mapping)).map(
            ([key, v]) => [key, object(object(v).message)] as const,
          );
      for (const [key, m] of messages) {
        const role = claude
          ? m.sender === 'human'
            ? 'user'
            : m.sender
          : object(m.author).role;
        const meta = object(m.metadata),
          body = object(m.content);
        if (
          (role !== 'user' && role !== 'assistant') ||
          meta.is_visually_hidden_from_conversation ||
          meta.is_user_system_message ||
          (m.recipient && m.recipient !== 'all')
        ) {
          skipped++;
          continue;
        }
        let parts: string[] = [];
        if (claude) {
          parts =
            Array.isArray(m.content) && m.content.length
              ? m.content
                  .filter((v) => object(v).type === 'text')
                  .map((v) => str(object(v).text))
              : [str(m.text)];
        } else if (
          ['text', 'multimodal_text'].includes(str(body.content_type)) &&
          Array.isArray(body.parts)
        ) {
          parts = body.parts.filter((v): v is string => typeof v === 'string');
        }
        const id = (claude ? str(m.uuid) : str(m.id)) || key;
        const ms = claude
          ? Date.parse(str(m.created_at))
          : typeof m.create_time === 'number'
            ? m.create_time * 1000
            : NaN;
        const date = new Date(ms);
        const text = parts.filter(Boolean).join('\n');
        if (!id || !conversationId || !text.trim() || !Number.isFinite(+date)) {
          skipped++;
          continue;
        }
        const tokens = countTokens(text, encoding);
        rows.set(JSON.stringify([provider, conversationId, id]), {
          provider,
          conversationId,
          id,
          title,
          time: date.toISOString(),
          role,
          input: role === 'user' ? tokens : 0,
          output: role === 'assistant' ? tokens : 0,
        });
      }
    }
  }
  if (files.reduce((n, f) => n + f.size, 0) > 256 * mib)
    throw Error('Choose up to 256 MiB of export files at a time.');
  for (const file of files) {
    if (/\.json$/i.test(file.name)) {
      account(file.size);
      parse(await file.text());
      continue;
    }
    if (!/\.zip$/i.test(file.name))
      throw Error('Select a ZIP archive or conversations JSON.');
    const tail = new Uint8Array(await file.slice(-65557).arrayBuffer());
    const end = new DataView(tail.buffer);
    let complete = false;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (
        end.getUint32(i, true) === 0x06054b50 &&
        i + 22 + end.getUint16(i + 20, true) === tail.length
      ) {
        complete = true;
        break;
      }
    }
    if (!complete)
      throw Error('This ZIP appears incomplete. Download the export again.');
    let found = 0,
      finished = 0;
    const zip = new Unzip((entry) => {
      if (!/(?:^|\/)conversations(?:[-_]\d+)?\.json$/i.test(entry.name)) return;
      found++;
      const decoder = new TextDecoder();
      const chunks: string[] = [];
      entry.ondata = (error, bytes, final) => {
        if (error) throw Error('Could not decompress the conversation file.');
        account(bytes.length);
        chunks.push(decoder.decode(bytes, { stream: !final }));
        if (final) {
          parse(chunks.join(''));
          finished++;
        }
      };
      entry.start();
    });
    zip.register(UnzipInflate);
    for (let offset = 0; offset < file.size; offset += 256 * 1024) {
      const block = new Uint8Array(
        await file.slice(offset, offset + 256 * 1024).arrayBuffer(),
      );
      for (let i = 0; i < block.length; i += 8192) {
        const slice = block.subarray(i, i + 8192);
        zip.push(slice, offset + i + slice.length === file.size);
      }
    }
    if (!found || finished !== found)
      throw Error('No complete conversations JSON was found in this ZIP.');
  }
  if (!recognized || !rows.size)
    throw Error(
      'No dated, visible ChatGPT or Claude messages were found in these files.',
    );
  return { rows: Array.from(rows.values()), skipped };
}
