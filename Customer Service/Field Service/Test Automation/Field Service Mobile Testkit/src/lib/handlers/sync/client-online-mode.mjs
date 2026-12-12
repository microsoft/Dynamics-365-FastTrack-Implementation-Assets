export async function setClientOnlineMode(fsm, desired, { timeoutMs = 60_000 } = {}) {
  const before = await readClientOnlineMode(fsm.page);
  if (!before.ok) return before;
  if (before.onlineMode === desired) {
    return { ok: true, changed: false, desired, before, after: before };
  }

  await fsm.controls.tapCoordinates(before.rect.cx, before.rect.cy);
  const started = Date.now();
  let after = null;
  while (Date.now() - started < timeoutMs) {
    if (fsm.page.isClosed?.()) {
      await fsm.reacquire({ timeoutMs: 60_000 });
    }
    after = await readClientOnlineMode(fsm.page).catch(() => null);
    if (after?.ok && after.onlineMode === desired) {
      return {
        ok: true,
        changed: true,
        desired,
        before,
        after,
        elapsedMs: Date.now() - started,
      };
    }
    await fsm.page.waitForTimeout(500);
  }
  return {
    ok: false,
    reason: 'online-mode-toggle-timeout',
    desired,
    before,
    after,
    elapsedMs: Date.now() - started,
  };
}

export async function readClientOnlineMode(page) {
  return page.evaluate(() => {
    const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim();
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const cx = rect.x + rect.width / 2;
      const cy = rect.y + rect.height / 2;
      if (!(rect.width > 2 && rect.height > 2 &&
        cx >= 0 && cy >= 0 && cx < window.innerWidth && cy < window.innerHeight)) {
        return false;
      }
      const hit = document.elementFromPoint(cx, cy);
      return hit === element || element.contains(hit);
    };
    const candidates = [...document.querySelectorAll(
      '[role="switch"],[role="checkbox"],input[type="checkbox"],[aria-checked]',
    )]
      .filter(visible)
      .map((element) => {
        const rect = element.getBoundingClientRect();
        const context = norm([
          element.getAttribute('aria-label'),
          element.getAttribute('title'),
          element.closest('label')?.innerText,
          element.parentElement?.innerText,
          element.parentElement?.parentElement?.innerText,
        ].filter(Boolean).join(' ')).slice(0, 300);
        const checkedValue =
          element.getAttribute('aria-checked') ??
          (typeof element.checked === 'boolean' ? String(element.checked) : null);
        if (checkedValue == null) return null;
        const checked = checkedValue === 'true';
        const workOfflineSemantics = /work offline/i.test(context);
        return {
          element,
          context,
          checked,
          onlineMode: workOfflineSemantics ? !checked : checked,
          semantics: workOfflineSemantics ? 'work-offline' : 'online-mode',
          rect: {
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            cx: Math.round(rect.x + rect.width / 2),
            cy: Math.round(rect.y + rect.height / 2),
          },
        };
      })
      .filter(Boolean);
    const match =
      candidates.find((candidate) => /^online mode toggle$/i.test(candidate.element.getAttribute('aria-label') || '')) ||
      candidates.find((candidate) => /\bonline mode\b|\bwork offline\b/i.test(candidate.context));
    if (!match) {
      return {
        ok: false,
        reason: 'online-mode-toggle-unavailable',
        candidates: candidates.map(({ context, checked, onlineMode, semantics, rect }) => ({
          context,
          checked,
          onlineMode,
          semantics,
          rect,
        })),
      };
    }
    const { context, checked, onlineMode, semantics, rect } = match;
    return { ok: true, context, checked, onlineMode, semantics, rect };
  });
}
