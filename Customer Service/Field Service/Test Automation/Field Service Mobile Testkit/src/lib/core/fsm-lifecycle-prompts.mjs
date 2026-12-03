const CONFIGURATION_RELOAD = /there are configuration changes,\s*please reload/i;
const OFFLINE_READY = /(?:this|the) app can now be used without an internet connection/i;
const DATAVERSE_CAPACITY_WARNING = /less than\s*15%\s*dataverse capacity remaining/i;
const DATA_REFRESH = /your data is up to date\.\s*please refresh to see updates/i;

export function classifyLifecyclePrompt({ text = '', buttons = [] } = {}) {
  const labels = buttons.map((button) => button.label || '').filter(Boolean);
  if (CONFIGURATION_RELOAD.test(text) && labels.some((label) => /^reload$/i.test(label))) {
    return { type: 'configuration-reload', action: 'Reload' };
  }
  if (OFFLINE_READY.test(text)) {
    const action = labels.find((label) => /^(?:ok|got it|close|dismiss|continue)$/i.test(label));
    return action ? { type: 'offline-ready', action } : null;
  }
  if (DATAVERSE_CAPACITY_WARNING.test(text) && labels.some((label) => /^close$/i.test(label))) {
    return { type: 'dataverse-capacity-warning', action: 'Close' };
  }
  if (DATA_REFRESH.test(text) && labels.some((label) => /^refresh$/i.test(label))) {
    return { type: 'data-refresh', action: 'Refresh' };
  }
  return null;
}

export async function readLifecyclePrompt(page) {
  return page.evaluate(() => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    const norm = (value) => (value || '').replace(/\s+/g, ' ').trim();
    const buttons = [...document.querySelectorAll('button,[role="button"]')]
      .filter(visible)
      .map((button) => ({
        label: norm(button.getAttribute('aria-label') || button.textContent),
        dataId: button.getAttribute('data-id') || null,
      }))
      .filter((button) => button.label);
    return {
      text: norm(document.body?.innerText || document.body?.textContent || ''),
      buttons,
    };
  });
}

export async function clickLifecyclePrompt(page, label) {
  const clicked = await page.evaluate((expected) => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    const norm = (value) => (value || '').replace(/\s+/g, ' ').trim();
    const button = [...document.querySelectorAll('button,[role="button"]')]
      .filter(visible)
      .find((candidate) => norm(candidate.getAttribute('aria-label') || candidate.textContent).toLowerCase() === expected.toLowerCase());
    if (!button) return false;
    button.click();
    return true;
  }, label);
  if (!clicked) throw new Error(`Expected lifecycle prompt button "${label}" was not available`);
}

async function acquireLivePage(context, currentPage, timeoutMs) {
  if (currentPage && !currentPage.isClosed()) return currentPage;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const pages = context.pages();
    const live =
      pages.find((candidate) => !candidate.isClosed() && /nga\/main\.htm/i.test(candidate.url())) ||
      pages.find((candidate) => !candidate.isClosed());
    if (live) return live;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('FSM lifecycle prompt closed the WebView page and no replacement page became available');
}

export async function settleFsmLifecyclePrompts({
  context,
  page,
  timeoutMs = 30000,
  quietMs = 1500,
  dismissTypes = null,
} = {}) {
  if (!context || !page) throw new Error('settleFsmLifecyclePrompts requires context and page');

  const events = [];
  const deadline = Date.now() + timeoutMs;
  let livePage = page;
  let quietSince = null;

  while (Date.now() < deadline) {
    livePage = await acquireLivePage(context, livePage, Math.min(5000, Math.max(1, deadline - Date.now())));
    let snapshot;
    try {
      snapshot = await readLifecyclePrompt(livePage);
    } catch (error) {
      if (livePage.isClosed()) {
        livePage = null;
        continue;
      }
      throw error;
    }

    const prompt = classifyLifecyclePrompt(snapshot);
    if (!prompt) {
      quietSince ??= Date.now();
      if (Date.now() - quietSince >= quietMs) return { page: livePage, events };
      await livePage.waitForTimeout(250);
      continue;
    }

    quietSince = null;
    const event = {
      type: prompt.type,
      message: {
        'configuration-reload': 'There are configuration changes, please reload.',
        'offline-ready': 'This app can now be used without an internet connection.',
        'dataverse-capacity-warning': 'Less than 15% Dataverse capacity remaining.',
        'data-refresh': 'Your data is up to date. Please refresh to see updates.',
      }[prompt.type],
      action: prompt.action,
      disposition: dismissTypes && !dismissTypes.includes(prompt.type) ? 'preserved' : 'dismissed',
      handledAt: new Date().toISOString(),
    };
    events.push(event);
    if (event.disposition === 'preserved') return { page: livePage, events };
    await clickLifecyclePrompt(livePage, prompt.action);
    await livePage.waitForTimeout(750).catch(() => {});
  }

  throw new Error(`FSM lifecycle prompts did not settle within ${timeoutMs}ms`);
}
