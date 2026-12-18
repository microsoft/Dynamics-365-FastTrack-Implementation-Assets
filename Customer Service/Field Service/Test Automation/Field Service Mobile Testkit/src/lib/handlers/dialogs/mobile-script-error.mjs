// mobile-script-error.mjs — capture Dynamics/FSM mobile script-error dialogs.

import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export async function readMobileScriptErrorDialog(page) {
  return page.evaluate(() => {
    const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();
    const rect = (e) => {
      const r = e.getBoundingClientRect();
      return {
        x: Math.round(r.x),
        y: Math.round(r.y),
        w: Math.round(r.width),
        h: Math.round(r.height),
        right: Math.round(r.right),
        bottom: Math.round(r.bottom),
      };
    };
    const dialog =
      document.querySelector('[data-id="errorDialogdialog"]') ||
      [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')]
        .find((e) => /script error|download the log file/i.test(norm(e.innerText || e.textContent)));
    if (!dialog) return { present: false };

    const details = [...document.querySelectorAll('[data-id^="errorDetail_"]')]
      .map((e) => ({
        dataId: e.getAttribute('data-id'),
        text: norm(e.innerText || e.textContent),
        rect: rect(e),
      }))
      .filter((d) => d.text);
    const buttons = [...dialog.querySelectorAll('button,[role="button"]')]
      .map((e) => ({
        dataId: e.getAttribute('data-id'),
        aria: e.getAttribute('aria-label'),
        text: norm(e.innerText || e.textContent),
        rect: rect(e),
      }))
      .filter((b) => b.dataId || b.aria || b.text);
    const title = norm(dialog.querySelector('[data-id*="title"],[role="heading"]')?.innerText || dialog.querySelector('[data-id*="title"],[role="heading"]')?.textContent || '');
    const message = norm(dialog.querySelector('[data-id="errorDialog_subtitle"]')?.innerText || dialog.querySelector('[data-id="errorDialog_subtitle"]')?.textContent || dialog.innerText || dialog.textContent);
    return {
      present: true,
      kind: 'script-error',
      title: title || 'Script Error',
      message,
      dataId: dialog.getAttribute('data-id'),
      rect: rect(dialog),
      details,
      buttons,
      page: {
        title: document.title,
        href: location.href,
      },
      form: (() => {
        try {
          const P = window.Xrm?.Page;
          return {
            entity: P?.data?.entity?.getEntityName?.() || null,
            id: (P?.data?.entity?.getId?.() || '').replace(/[{}]/g, '').toLowerCase(),
            dirty: P?.data?.entity?.getIsDirty?.() ?? null,
          };
        } catch (e) {
          return { error: String(e?.message || e) };
        }
      })(),
    };
  });
}

export async function captureMobileScriptErrorDialog(page, {
  outDir = null,
  showDetails = true,
  downloadLog = true,
  downloadTimeoutMs = 15000,
} = {}) {
  const dir = outDir ? path.resolve(outDir) : null;
  if (dir) mkdirSync(dir, { recursive: true });

  const before = await readMobileScriptErrorDialog(page);
  if (dir) writeJson(path.join(dir, 'script-error-before-details.json'), before);
  if (!before.present) return { ok: false, reason: 'script-error-dialog-not-present', before, outDir: dir };

  let showDetailsResult = { ok: false, skipped: !showDetails };
  if (showDetails) {
    showDetailsResult = await page.locator('[data-id="dialogErrorViewlink"]').click({ force: true, timeout: 5000 })
      .then(() => ({ ok: true }))
      .catch((e) => ({ ok: false, error: String(e?.message || e) }));
    await page.waitForTimeout(750);
  }

  const afterDetails = await readMobileScriptErrorDialog(page);
  if (dir) writeJson(path.join(dir, 'script-error-after-details.json'), afterDetails);

  let downloadResult = { ok: false, skipped: !downloadLog };
  if (downloadLog) {
    downloadResult = await tryDownloadLog(page, dir, downloadTimeoutMs);
    if (dir) writeJson(path.join(dir, 'script-error-download-result.json'), downloadResult);
  }

  const finalState = await readMobileScriptErrorDialog(page).catch((e) => ({ present: false, error: String(e?.message || e) }));
  if (dir) {
    writeJson(path.join(dir, 'script-error-final-state.json'), finalState);
    writeFallbackMarkdown(path.join(dir, 'script-error-log-fallback.md'), {
      state: afterDetails.present ? afterDetails : before,
      downloadResult,
    });
  }

  return {
    ok: true,
    outDir: dir,
    before,
    afterDetails,
    showDetailsResult,
    downloadResult,
    finalState,
  };
}

async function tryDownloadLog(page, outDir, timeoutMs) {
  const waitForDownload = page.waitForEvent('download', { timeout: timeoutMs })
    .then((download) => ({ ok: true, download }))
    .catch((e) => ({ ok: false, error: String(e?.message || e) }));
  const click = await page.locator('[data-id="dialogErrorTextbutton"]').click({ force: true, timeout: 5000 })
    .then(() => ({ ok: true }))
    .catch((e) => ({ ok: false, error: String(e?.message || e) }));
  if (!click.ok) return { ok: false, click };

  const waited = await waitForDownload;
  if (!waited.ok) {
    return {
      ok: false,
      click,
      error: waited.error,
      note: 'Android System WebView may handle this action without emitting a Playwright download event; use the fallback details artifact.',
    };
  }

  const suggestedFilename = waited.download.suggestedFilename() || 'script-error-log.txt';
  const savedPath = outDir ? path.join(outDir, sanitizeFilename(suggestedFilename)) : null;
  if (savedPath) await waited.download.saveAs(savedPath);
  return { ok: true, click, suggestedFilename, savedPath };
}

function writeJson(filePath, value) {
  writeFileSync(filePath, JSON.stringify(value, null, 2));
}

function writeFallbackMarkdown(filePath, { state, downloadResult }) {
  const details = state.details?.length ? state.details : [];
  const lines = [
    '# Field Service Mobile script error capture',
    '',
    `Page: ${state.page?.title || ''}`,
    `URL: ${state.page?.href || ''}`,
    '',
    '## Dialog',
    '',
    `Title: ${state.title || ''}`,
    `Message: ${state.message || ''}`,
    '',
    '## Details',
    '',
    ...(details.length ? details.map((d) => `- ${d.text}`) : ['_No errorDetail_* entries were found._']),
    '',
    '## Download Log File result',
    '',
    '```json',
    JSON.stringify(downloadResult, null, 2),
    '```',
    '',
  ];
  writeFileSync(filePath, lines.join('\n'));
}

function sanitizeFilename(value) {
  return String(value || 'script-error-log.txt').replace(/[\\/:*?"<>|]/g, '_');
}
