// Run only in the top frame of supported chat sites. Keep drafts on the page
// until a user asks for coaching or explicitly enables local history.
(() => {
  const chatGPT = location.hostname === 'chatgpt.com';
  const composer = chatGPT
    ? '#prompt-textarea'
    : '[contenteditable="true"].ProseMirror, [data-testid="chat-input"][contenteditable="true"]';
  const send = chatGPT
    ? '[data-testid="send-button"]'
    : 'button[data-testid="send-button"],button[aria-label="Send message"]';
  const message = chatGPT
    ? '[data-message-author-role="user"]'
    : '[data-testid="user-message"]';
  const normalize = (text) => text.replace(/\s+/gu, ' ').trim();
  const editor = () =>
    [...document.querySelectorAll(composer)].find(
      (e) => e.getClientRects().length,
    );
  const draft = (e) => (e?.value ?? e?.innerText ?? '').trim();
  let config, pending, timer, observer;
  function reset() {
    observer?.disconnect();
    clearTimeout(timer);
    pending = undefined;
  }
  function configure(next) {
    reset();
    config = next?.sites
      ? {
          ...next,
          enabled: next.paired && next.sites[chatGPT ? 'ChatGPT' : 'Claude'],
        }
      : next;
  }
  chrome.runtime
    .sendMessage({ type: 'config' })
    .then(configure)
    .catch(() => {});
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg.type === 'configChanged') configure(msg.config);
    if (msg.type === 'draft') reply({ text: draft(editor()) });
  });
  function arm(event) {
    if (!config?.enabled || !event.isTrusted) return;
    const field = editor();
    if (!field) return;
    if (event.type === 'keydown') {
      if (
        event.key !== 'Enter' ||
        event.shiftKey ||
        event.isComposing ||
        event.repeat ||
        !field.contains(event.target)
      )
        return;
    } else if (!event.target.closest?.(send)) return;
    const text = draft(field);
    if (!text) return;
    reset();
    const existing = new WeakSet(document.querySelectorAll(message));
    pending = { text, normalized: normalize(text), scope: config.scope };
    observer = new MutationObserver(() => {
      if (!pending) return;
      for (const node of document.querySelectorAll(message)) {
        if (
          existing.has(node) ||
          normalize(node.innerText) !== pending.normalized
        )
          continue;
        const { scope, text } = pending;
        reset();
        chrome.runtime
          .sendMessage({
            type: 'submitted',
            scope,
            characters: [...text].length,
            ...(config.history && { text: text.slice(0, 8000) }),
          })
          .catch(() => {});
        break;
      }
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    timer = setTimeout(reset, 15000);
  }
  document.addEventListener('keydown', arm, true);
  document.addEventListener('click', arm, true);
  window.addEventListener('pagehide', reset);
})();
