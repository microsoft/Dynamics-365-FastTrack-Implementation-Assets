import { actionFailure, actionSuccess } from '../../core/result.mjs';
import { escapeMarkdownCell } from '../../core/text.mjs';

const COMMAND_PATTERN = /new|create|refresh|show|chart|assist|follow|remote|save|discard|close|command|menu|more|actions|search|delete|activate|deactivate|assign|share|email|flow|process/i;
export const LIST_COMMAND_TARGETS = ['Search', 'New', 'Refresh', 'Show As'];
export const FORM_COMMAND_TARGETS = ['Save', 'Save & Close', 'Refresh', 'Remote Assist'];

export async function readCommandSurface(page, { requestedContext = null } = {}) {
  return page.evaluate(({ requestedContext, commandPattern }) => {
    const pattern = new RegExp(commandPattern, 'i');
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const x = rect.x + rect.width / 2;
      const y = rect.y + rect.height / 2;
      return rect.width > 2 && rect.height > 2 &&
        x >= 0 && y >= 0 && x < window.innerWidth && y < window.innerHeight;
    };
    const textOf = (element) =>
      String(element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim();
    const identityOf = (element) => [
      element.getAttribute('data-id'),
      element.getAttribute('aria-label'),
      element.getAttribute('title'),
      textOf(element),
    ].filter(Boolean).join(' ');
    const gridRoots = [...document.querySelectorAll(
      '[data-id^="dataSetRoot_"],[data-id$="_container"][data-lp-id*="Grid"]'
    )];
    const selectedRoot = gridRoots.find((root) =>
      root.querySelector(
        'input[type="checkbox"]:checked,[role="checkbox"][aria-checked="true"],[role="row"][aria-selected="true"],[aria-label*="Deselect" i]'
      )
    ) || null;
    const checked = selectedRoot
      ? [...selectedRoot.querySelectorAll(
        'input[type="checkbox"]:checked,[role="checkbox"][aria-checked="true"],[role="row"][aria-selected="true"],[aria-label*="Deselect" i]'
      )].filter(visible)
      : [];
    const selectedScope = selectedRoot?.getAttribute('data-id') || null;

    let form = null;
    try {
      const entity = window.Xrm?.Page?.data?.entity;
      form = {
        entity: entity?.getEntityName?.() || null,
        id: String(entity?.getId?.() || '').replace(/[{}]/g, '').toLowerCase() || null,
        dirty: entity?.getIsDirty?.() ?? null,
      };
    } catch {}

    const formRoot = [...document.querySelectorAll('[data-id="editFormRoot"]')].some(visible);
    const contextReady = requestedContext === 'form'
      ? formRoot
      : requestedContext === 'list'
        ? !formRoot
        : requestedContext === 'selected'
          ? checked.length > 0
          : true;
    const route = requestedContext === 'form'
      ? 'form-command-bar'
      : requestedContext === 'selected'
        ? 'selected-command-bar'
        : requestedContext === 'list'
          ? 'list-command-bar'
          : formRoot
            ? 'form-command-bar'
            : checked.length
              ? 'selected-command-bar'
              : 'list-command-bar';
    const family = route === 'form-command-bar'
      ? 'model-driven-form-commands'
      : route === 'selected-command-bar'
        ? 'model-driven-selected-commands'
        : 'model-driven-list-commands';

    const observedCommands = [...document.querySelectorAll('button,[role="button"],[role="menuitem"],a[role="button"]')]
      .filter(visible)
      .filter((element) => {
        const identity = identityOf(element);
        const inCommandContainer = Boolean(element.closest(
          '[role="toolbar"],[role="menu"],[data-id*="command" i],[class*="commandBar" i],[class*="CommandBar" i]'
        ));
        return inCommandContainer || pattern.test(identity);
      })
      .map((element, index) => {
        const rect = element.getBoundingClientRect();
        const dataId = element.getAttribute('data-id');
        const aria = element.getAttribute('aria-label');
        const title = element.getAttribute('title');
        const text = textOf(element).slice(0, 160);
        const label = aria || title || text || dataId || `command-${index + 1}`;
        return {
          key: dataId || `${element.getAttribute('role') || element.tagName.toLowerCase()}:${label}`,
          label,
          dataId,
          aria,
          title,
          text,
          role: element.getAttribute('role') || element.tagName.toLowerCase(),
          enabled: !element.disabled && element.getAttribute('aria-disabled') !== 'true',
          expanded: element.getAttribute('aria-expanded'),
          selected: element.getAttribute('aria-selected') === 'true' ||
            element.getAttribute('aria-checked') === 'true',
          scopeDataId: element.closest(
            '[data-id^="dataSetRoot_"],[data-id$="_container"][data-lp-id*="Grid"]'
          )?.getAttribute('data-id') || null,
          rect: {
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            cx: Math.round(rect.x + rect.width / 2),
            cy: Math.round(rect.y + rect.height / 2),
          },
        };
      });
    const distinctCommands = observedCommands.filter((command, index) =>
      observedCommands.findIndex((candidate) =>
        candidate.key === command.key &&
        candidate.rect.cx === command.rect.cx &&
        candidate.rect.cy === command.rect.cy
      ) === index
    );
    const commands = route === 'form-command-bar'
      ? distinctCommands.filter((command) =>
        command.role === 'menuitem' ||
        command.rect.cy > 44 ||
        /actions|save|discard|refresh|remote assist|follow-up|close/i.test(
          [command.dataId, command.aria, command.title, command.text].filter(Boolean).join(' ')
        )
      )
      : route === 'selected-command-bar'
        ? distinctCommands.filter((command) =>
          command.role === 'menuitem' ||
          Boolean(selectedScope && command.scopeDataId === selectedScope)
        )
        : distinctCommands;

    return {
      ok: contextReady && commands.length > 0,
      reason: !contextReady ? 'command-context-not-ready' :
        commands.length ? null : 'command-surface-empty',
      route,
      family,
      formRoot,
      contextReady,
      form,
      selectionCount: checked.length,
      selectedScope,
      title: document.title,
      commands,
    };
  }, {
    requestedContext,
    commandPattern: COMMAND_PATTERN.source,
  });
}

export class CommandSurfaceHandler {
  constructor({ page, controls, surface, router }) {
    this.page = page;
    this.controls = controls;
    this.surface = surface;
    this.router = router;
  }

  inventory() {
    return readCommandSurface(this.page, {
      requestedContext: routeContext(this.route),
    });
  }

  async execute(match, {
    openOverflow = true,
    timeoutMs = 10_000,
    waitAfterMs = 750,
  } = {}) {
    const requestedContext = routeContext(this.route);
    let found = await findCommand(this.page, match, { requestedContext });
    let overflow = null;
    if (!found.ok && openOverflow) {
      overflow = await this.openOverflow();
      if (overflow.ok) found = await findCommand(this.page, match, { requestedContext });
    }
    if (!found.ok) return actionFailure(found.reason, { match: String(match), overflow, found });
    if (!found.command.enabled) {
      return actionFailure('command-disabled', { match: String(match), command: found.command });
    }

    await tapCommand(this.page, this.controls, found.command);
    await this.page.waitForTimeout(Math.min(waitAfterMs, timeoutMs));
    return actionSuccess({
      command: found.command,
      overflow,
      after: await this.inventory().catch(() => null),
    });
  }

  async openOverflow() {
    const found = await findCommand(this.page, /more commands|more options|command menu|actions/i, {
      requestedContext: routeContext(this.route),
    });
    if (!found.ok) return actionFailure('command-overflow-unavailable', { found });
    if (!found.command.enabled) {
      return actionFailure('command-overflow-disabled', { command: found.command });
    }
    await tapCommand(this.page, this.controls, found.command);
    let inventory = await waitForOpenMenu(this, 2_000);
    let retried = false;
    if (!inventory.commands.some((command) => command.role === 'menuitem')) {
      retried = await clickCommandElement(this.page, found.command);
      if (retried) inventory = await waitForOpenMenu(this, 2_000);
    }
    if (!inventory.commands.some((command) => command.role === 'menuitem')) {
      return actionFailure('command-menu-not-open', {
        trigger: found.command,
        retried,
        inventory,
      });
    }
    return actionSuccess({ trigger: found.command, retried, inventory });
  }

  async dismissMenu() {
    const target = await this.page.evaluate(() => {
      const visible = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.width > 2 && rect.height > 2 &&
          rect.right > 0 && rect.bottom > 0 &&
          rect.left < window.innerWidth && rect.top < window.innerHeight;
      };
      const backdrop = [...document.querySelectorAll(
        '.fui-OverlayDrawer__backdrop,[class*="backdrop" i],[data-is-scrollable="false"]'
      )].find(visible);
      if (!backdrop) return null;
      const rect = backdrop.getBoundingClientRect();
      return {
        x: Math.max(2, Math.round(rect.x + Math.min(rect.width / 2, 20))),
        y: Math.max(2, Math.round(rect.y + Math.min(rect.height / 2, 20))),
      };
    });
    if (!target) return actionFailure('command-menu-backdrop-unavailable');
    if (this.controls?.tapCoordinates) {
      await this.controls.tapCoordinates(target.x, target.y);
    } else {
      await this.page.mouse.click(target.x, target.y);
    }
    await this.page.waitForTimeout(400);
    return actionSuccess({ target });
  }
}

export function commandMatches(command, match) {
  const identities = [command.dataId, command.aria, command.title, command.text, command.label]
    .filter(Boolean)
    .map(String);
  const identity = identities.join(' ');
  if (match instanceof RegExp) {
    return identities.some((value) => {
      match.lastIndex = 0;
      return match.test(value);
    });
  }
  const needle = String(match || '').trim().toLowerCase();
  return Boolean(needle) && identity.toLowerCase().includes(needle);
}

export function renderCommandInventoryMarkdown(sections) {
  const lines = ['# Field Service Mobile command surface inventory', ''];
  for (const section of sections) {
    lines.push(`## ${section.route}`, '');
    lines.push(`Family: \`${section.family}\``, '');
    lines.push('| Enabled | data-id | aria | title | text |');
    lines.push('|---:|---|---|---|---|');
    for (const command of section.commands || []) {
      lines.push(`| ${command.enabled} | ${cell(command.dataId)} | ${cell(command.aria)} | ${cell(command.title)} | ${cell(command.text)} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

async function findCommand(page, match, options = {}) {
  const surface = await readCommandSurface(page, options);
  if (!surface.ok) return actionFailure(surface.reason, { surface });
  const matches = surface.commands.filter((command) => commandMatches(command, match));
  if (!matches.length) return actionFailure('command-not-found', { surface });
  const exact = matches.find((command) =>
    [command.aria, command.title, command.text, command.dataId]
      .some((value) => String(value || '').trim().toLowerCase() === String(match || '').trim().toLowerCase())
  );
  return actionSuccess({ command: exact || matches[0], matches, surface });
}

async function tapCommand(page, controls, command) {
  if (controls?.tapCoordinates) {
    await controls.tapCoordinates(command.rect.cx, command.rect.cy);
    return;
  }
  await page.mouse.click(command.rect.cx, command.rect.cy);
}

async function clickCommandElement(page, command) {
  return page.evaluate((target) => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 2 && rect.height > 2 &&
        rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight;
    };
    const root = target.scopeDataId
      ? document.querySelector(`[data-id="${CSS.escape(target.scopeDataId)}"]`)
      : document;
    if (!root) return false;
    const elements = [...root.querySelectorAll('button,[role="button"],[role="menuitem"],a[role="button"]')]
      .filter(visible);
    const element = elements.find((candidate) =>
      (target.dataId && candidate.getAttribute('data-id') === target.dataId) ||
      (target.aria && candidate.getAttribute('aria-label') === target.aria) ||
      (target.title && candidate.getAttribute('title') === target.title)
    );
    if (!element) return false;
    element.click();
    return true;
  }, command);
}

async function waitForOpenMenu(handler, timeoutMs) {
  const started = Date.now();
  let inventory = await handler.inventory();
  while (
    Date.now() - started < timeoutMs &&
    !inventory.commands.some((command) => command.role === 'menuitem')
  ) {
    await handler.page.waitForTimeout(200);
    inventory = await handler.inventory();
  }
  return inventory;
}

function routeContext(route) {
  if (route === 'form-command-bar') return 'form';
  if (route === 'selected-command-bar') return 'selected';
  return 'list';
}

function cell(value) {
  return escapeMarkdownCell(value || '');
}
