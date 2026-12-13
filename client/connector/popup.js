const $ = (id) => document.getElementById(id);
const call = (type, args = {}) => chrome.runtime.sendMessage({ type, ...args });
let recent = [];
async function render() {
  const state = await call('status');
  $('workspace').textContent = state.workspace || 'Connect a workspace';
  $('sync').textContent = [
    state.error ||
      (state.paired
        ? state.lastSync
          ? 'Last synced ' + new Date(state.lastSync).toLocaleTimeString()
          : 'Ready to collect on enabled sites.'
        : 'Open Data sources in your dashboard to pair.'),
    state.pending ? state.pending + ' queued.' : '',
    state.dropped
      ? state.dropped + ' old records exceeded the offline limit.'
      : '',
  ]
    .filter(Boolean)
    .join(' ');
  $('capture').disabled = !state.paired;
  $('history').disabled = !state.paired;
  $('disconnect').hidden = !state.workspace;
  for (const name of ['ChatGPT', 'Claude'])
    $(name).checked = !!state.sites?.[name];
  $('history').checked = !!state.history;
  const selected = $('source').value;
  recent = state.recent || [];
  $('source').replaceChildren(new Option('Current chat draft', ''));
  recent.forEach((row, i) =>
    $('source').add(
      new Option(row.provider + ' · ' + row.text.slice(0, 48), String(i)),
    ),
  );
  $('source').value = selected;
}
for (const provider of ['ChatGPT', 'Claude'])
  $(provider).onchange = async (event) => {
    await call('site', { provider, enabled: event.target.checked });
    await render();
  };
$('history').onchange = async (event) => {
  await call('history', { enabled: event.target.checked });
  await render();
};
$('disconnect').onclick = async () => {
  if (
    !confirm(
      'Disconnect this browser and erase its saved prompts and any unsynced counts?',
    )
  )
    return;
  await call('disconnect');
  $('result').hidden = true;
  $('suggestion').value = '';
  await render();
};
$('origin').textContent = location.origin;
$('improve').onclick = async () => {
  $('improve').disabled = true;
  $('result').hidden = true;
  try {
    let original;
    if ($('source').value !== '')
      original = recent[Number($('source').value)]?.text;
    else {
      const [tab] = await chrome.tabs.query({
        active: true,
        currentWindow: true,
      });
      const draft = await chrome.tabs
        .sendMessage(tab.id, { type: 'draft' })
        .catch(() => null);
      original = draft?.text;
    }
    if (!original)
      throw Error(
        'Open a ChatGPT or Claude tab and write a draft, or select a saved prompt. Reload chat tabs opened before installation.',
      );
    if (original.length > 8000)
      throw Error(
        'Choose an excerpt of up to 8,000 characters so the model can review the full request.',
      );
    $('feedback').textContent = 'Rewriting locally… Keep this panel open.';
    const res = await fetch('http://127.0.0.1:11434/api/generate', {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(90000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'qwen2.5:1.5b',
        stream: false,
        system:
          'You edit prompts. Rewrite the user text as a concise standalone prompt in its original language. Preserve every constraint, fact, code identifier and requested output. Do not answer the task or invent requirements. Return only the rewritten prompt.',
        prompt: [
          'Shorten the wording of each quoted request. Output one request for another assistant to follow.',
          'Original: "I was wondering if you could please tell me what the difference between a queue and a stack is in two sentences."',
          'Rewrite: "Explain queues versus stacks in two sentences."',
          'Original: "Could you help me by giving me a SQL query that counts new users by month? Please use PostgreSQL."',
          'Rewrite: "Write a PostgreSQL query counting new users by month."',
          'Original: ' + JSON.stringify(original),
          'Rewrite:',
        ].join('\n'),
        options: { temperature: 0, seed: 7, num_ctx: 16384, num_predict: 2048 },
      }),
    }).catch(() => {
      throw Error(
        'Could not reach local Ollama. Check the setup below, then try again.',
      );
    });
    if (!res.ok)
      throw Error(
        res.status === 404
          ? 'Download the model first with ollama pull qwen2.5:1.5b.'
          : 'Local Ollama returned ' +
              res.status +
              '. Check its extension origin setting.',
      );
    const data = await res.json();
    if (!data.done || data.done_reason === 'length' || !data.response?.trim())
      throw Error(
        'The local model did not finish a rewrite. Try a shorter excerpt.',
      );
    const suggestion = data.response
      .trim()
      .replace(/^["“]([\s\S]*)["”]$/u, '$1');
    if ([...suggestion].length >= [...original].length) {
      $('feedback').textContent =
        'The model did not find a shorter version. Keep your draft, or narrow the context and try again.';
      return;
    }
    $('suggestion').value = suggestion;
    $('result').hidden = false;
    $('feedback').textContent =
      [...original].length +
      ' → ' +
      [...suggestion].length +
      ' characters. Review meaning and constraints before using. Billed savings depend on the model and plan.';
  } catch (error) {
    $('feedback').textContent = error.message;
  } finally {
    $('improve').disabled = false;
  }
};
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('suggestion').value);
    $('feedback').textContent = 'Copied. Paste into your chat when ready.';
  } catch {
    $('suggestion').select();
    $('feedback').textContent =
      'Selection ready. Use your usual copy shortcut.';
  }
};
render().catch(() => {
  $('sync').textContent = 'Connector unavailable. Reopen this panel.';
});
