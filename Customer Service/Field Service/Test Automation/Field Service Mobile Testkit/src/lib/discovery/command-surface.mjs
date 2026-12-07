import { escapeMarkdownCell } from '../core/text.mjs';

const COMMAND_PATTERN = /new|create|refresh|show|chart|assist|follow|remote|save|discard|close|command|menu|more|actions|search|delete|activate|deactivate|assign|share|email|flow|process/i;

export const LIST_COMMAND_TARGETS = ['New', 'Refresh', 'Show As', 'Show Chart', 'Remote Assist'];
export const FORM_COMMAND_TARGETS = ['Save', 'Save & Close', 'New', 'Follow-up', 'Refresh', 'Remote Assist'];

export async function readCommandInventory(page, contextLabel = 'unknown') {
  const inventory = await page.evaluate(({ requestedContext, commandPattern }) => {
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
        const labelText = aria || title || text || dataId || `command-${index + 1}`;
        return {
          key: dataId || `${element.getAttribute('role') || element.tagName.toLowerCase()}:${labelText}`,
          label: labelText,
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
    requestedContext: contextLabel,
    commandPattern: COMMAND_PATTERN.source,
  });

  return {
    ...inventory,
    context: contextLabel,
    targets: contextLabel === 'form' ? FORM_COMMAND_TARGETS : LIST_COMMAND_TARGETS,
    coverage: targetCoverage(inventory.commands, contextLabel === 'form' ? FORM_COMMAND_TARGETS : LIST_COMMAND_TARGETS),
  };
}

export function targetCoverage(commands, targets) {
  const commandList = Array.isArray(commands) ? commands : [];
  return targets.map((target) => {
    const re = new RegExp(target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*'), 'i');
    const match = commandList.find((c) => re.test([c.dataId, c.aria, c.title, c.text].join(' ')));
    return {
      target,
      present: Boolean(match),
      matched: match ? { dataId: match.dataId, aria: match.aria, title: match.title, text: match.text } : null,
    };
  });
}

export function renderCommandInventoryMarkdown(sections) {
  const lines = ['# Field Service Mobile command surface inventory', ''];
  for (const section of sections) {
    lines.push(`## ${section.context || section.route || 'unknown'}`, '');
    lines.push(`Title: \`${section.title || ''}\``, '');
    lines.push('### Target coverage', '');
    lines.push('| Target | Present | Match |');
    lines.push('|---|---:|---|');
    for (const c of section.coverage || []) {
      const match = c.matched ? [c.matched.dataId, c.matched.aria, c.matched.title, c.matched.text].filter(Boolean).join(' / ') : '';
      lines.push(`| ${escapeMarkdownCell(c.target)} | ${c.present} | ${escapeMarkdownCell(match)} |`);
    }
    lines.push('', '### Observed command-like elements', '');
    lines.push('| data-id | aria | role | title | text |');
    lines.push('|---|---|---|---|---|');
    for (const cmd of section.commands || []) {
      lines.push(`| ${escapeMarkdownCell(cmd.dataId)} | ${escapeMarkdownCell(cmd.aria)} | ${escapeMarkdownCell(cmd.role)} | ${escapeMarkdownCell(cmd.title)} | ${escapeMarkdownCell(cmd.text)} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}
