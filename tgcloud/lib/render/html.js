export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function b(value) {
  return `<b>${escapeHtml(value)}</b>`;
}

export function i(value) {
  return `<i>${escapeHtml(value)}</i>`;
}

export function code(value) {
  return `<code>${escapeHtml(value)}</code>`;
}

export function u(value) {
  return `<u>${escapeHtml(value)}</u>`;
}

export function spoiler(value) {
  return `<tg-spoiler>${escapeHtml(value)}</tg-spoiler>`;
}

export function safeUserName(user) {
  const name = user?.first_name || user?.username || 'Player';
  return escapeHtml(name).slice(0, 64);
}

export function visibleLen(text) {
  // Approximation: Telegram limits by characters; HTML tags count toward message length.
  return String(text ?? '').length;
}

export function splitHtml(text, max = 4096) {
  const chunks = [];
  let remaining = String(text ?? '');
  while (remaining.length > max) {
    let cut = remaining.lastIndexOf('\n', max);
    if (cut < Math.floor(max * 0.5)) cut = max;
    chunks.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut).trimStart();
  }
  if (remaining.length) chunks.push(remaining);
  return chunks.length ? chunks : [''];
}
