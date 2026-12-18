export function escapeMarkdownCell(value) {
  return String(value ?? '').replace(/[\\|]/g, '\\$&').replace(/[\r\n]+/g, ' ');
}

export function trimTrailingSlashes(value) {
  let end = value.length;
  while (end > 0 && value[end - 1] === '/') end--;
  return value.slice(0, end);
}
