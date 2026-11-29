// Small DOM helpers for buttons built as <svg class="ic"><use href="#i-..."/></svg><span class="lbl">text</span>.
// Only the label span's text changes, so the icon stays (textContent is never set on the button).
export function setLabel(btn, text) {
  if (!btn) return;
  const l = btn.querySelector('.lbl');
  if (l) { if (l.textContent !== text) l.textContent = text; } else if (btn.textContent !== text) btn.textContent = text;
}
export function setIcon(btn, id) {
  const u = btn && btn.querySelector('svg.ic use');
  if (u && u.getAttribute('href') !== '#' + id) u.setAttribute('href', '#' + id);
}
