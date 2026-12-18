// control-capability.mjs — non-destructive control inventory/focus helpers.

import { classifyControlRoute, readDomControlIdentities } from '../routers/control-routing.mjs';
import { escapeMarkdownCell } from '../core/text.mjs';

const TYPE_ORDER = ['string', 'memo', 'integer', 'double', 'decimal', 'money', 'boolean', 'datetime', 'optionset', 'lookup'];

export async function readControlCapabilities({ form, controls, native }) {
  const structure = await form.structure();
  if (!structure.ok) return { ok: false, reason: 'no-form', structure };

  const rows = [];
  const controlByName = new Map((structure.controls || []).map((c) => [c.name, c]));
  const domIdentities = await readDomControlIdentities(controls.page).catch(() => []);
  const domByName = new Map();
  for (const ident of domIdentities) {
    if (!ident.controlName || domByName.has(ident.controlName)) continue;
    domByName.set(ident.controlName, ident);
  }
  for (const attr of structure.attrs) {
    const mode = await native.detectMode(attr.name).catch((e) => ({ present: false, error: String(e.message || e) }));
    const controlNames = attr.controlNames || [];
    const clientApiControls = controlNames.map((name) => controlByName.get(name)).filter(Boolean);
    const clientApiControlTypes = [...new Set(clientApiControls.map((c) => c.type).filter(Boolean))];
    const primaryControlType = clientApiControlTypes[0] || null;
    const domIdentity = domByName.get(attr.name) || null;
    const routeDetails = classifyControlRoute({
      clientApiType: primaryControlType,
      attributeType: attr.type,
      domIdentity,
      fallback: mode.present ? (mode.native ? `native-${mode.kind}` : 'standard-control-helper') : `${attr.type}-dom-fallback`,
    });
    rows.push({
      name: attr.name,
      type: attr.type,
      required: attr.required,
      controlCount: attr.controlCount,
      controlNames,
      clientApiControlTypes,
      domIdentity,
      rendered: Boolean(mode.present),
      route: routeDetails.route,
      routeDetails,
      mode,
    });
  }

  const unboundControls = (structure.controls || [])
    .filter((c) => c.name && !rows.some((r) => r.controlNames.includes(c.name)))
    .map((c) => {
      const domIdentity = domByName.get(c.name) || null;
      const routeDetails = classifyControlRoute({ clientApiType: c.type, domIdentity });
      return { ...c, domIdentity, route: routeDetails.route, routeDetails };
    });
  const unboundDomControls = domIdentities
    .filter((d) => d.controlName && !rows.some((r) => r.name === d.controlName) && !unboundControls.some((c) => c.name === d.controlName))
    .map((d) => {
      const routeDetails = classifyControlRoute({ domIdentity: d });
      return { ...d, route: routeDetails.route, routeDetails };
    });

  return {
    ok: true,
    entity: structure.entity,
    tabs: structure.tabs.map((t) => ({ name: t.name, label: t.label, visible: t.visible, sections: t.sections })),
    controls: rows,
    unboundControls,
    unboundDomControls,
    byType: Object.fromEntries(TYPE_ORDER.map((type) => [type, rows.filter((r) => r.type === type).length])),
    byClientApiControlType: Object.fromEntries(
      [...new Set([...(structure.controls || []).map((c) => c.type).filter(Boolean)])]
        .sort()
        .map((type) => [type, (structure.controls || []).filter((c) => c.type === type).length])
    ),
  };
}

export async function focusRepresentativeControls({ form, controls, native }, capabilities, maxPerType = 1) {
  const focused = [];
  const seen = new Set();
  const skipped = [];

  for (const type of TYPE_ORDER) {
    if (seen.has(type)) continue;
    const candidates = capabilities.controls.filter((c) => c.type === type && c.controlCount > 0);
    let count = 0;
    for (const c of candidates) {
      if (count >= maxPerType) break;
      const mode = await native.detectMode(c.name).catch(() => ({ present: false }));
      if (!mode.present) continue;
      if (c.type === 'datetime' || c.type === 'optionset' || c.type === 'lookup' || mode.hasDate || mode.hasTime) {
        skipped.push({ name: c.name, type: c.type, route: mode.native ? `native-${mode.kind}` : 'standard', reason: 'focus-would-open-picker-or-flyout' });
        count++;
        continue;
      }
      const res = await controls.focusField(c.name).catch((e) => ({ ok: false, reason: String(e.message || e) }));
      await cleanupOpenOverlays({ controls, native });
      focused.push({ name: c.name, type: c.type, route: mode.native ? `native-${mode.kind}` : 'standard', focus: res });
      count++;
    }
    seen.add(type);
  }

  const notifications = await form.notifications().catch((e) => ({ error: String(e.message || e) }));
  await cleanupOpenOverlays({ controls, native });
  return { focused, skipped, notifications };
}

export async function cleanupOpenOverlays({ controls, native }) {
  await native.cancel().catch(() => {});
  await controls.page.keyboard.press('Escape').catch(() => {});
  await controls.page.waitForTimeout(300).catch(() => {});
}

export function renderControlCapabilitiesMarkdown(capabilities, focusResult = null) {
  const lines = [
    '# Field Service Mobile control capability matrix',
    '',
    `Entity: \`${capabilities.entity || '(unknown)'}\``,
    '',
    '## Attribute type counts',
    '',
    '| Type | Count |',
    '|---|---:|',
  ];
  for (const [type, count] of Object.entries(capabilities.byType || {})) {
    if (count) lines.push(`| ${type} | ${count} |`);
  }
  lines.push('', '## Client API control type counts', '');
  lines.push('| getControlType() | Count |');
  lines.push('|---|---:|');
  for (const [type, count] of Object.entries(capabilities.byClientApiControlType || {})) {
    if (count) lines.push(`| ${type} | ${count} |`);
  }
  lines.push('', '## Controls', '');
  lines.push('| Name | Attribute type | getControlType() | Category | DOM identity | Required | Rendered | Helper route |');
  lines.push('|---|---|---|---|---|---|---:|---|');
  for (const c of capabilities.controls || []) {
    lines.push(`| ${c.name} | ${c.type || ''} | ${(c.clientApiControlTypes || []).join(', ') || ''} | ${c.routeDetails?.category || ''} | ${c.domIdentity?.source || ''}:${c.domIdentity?.dataId || ''} | ${c.required || ''} | ${c.rendered} | ${c.route || ''} |`);
  }
  if (capabilities.unboundControls?.length) {
    lines.push('', '## Unbound / non-attribute controls', '');
    lines.push('| Name | getControlType() | Category | Custom identity | Label | Helper route |');
    lines.push('|---|---|---|---|---|---|');
    for (const c of capabilities.unboundControls) {
      const custom = c.routeDetails?.custom;
      const customText = custom ? `${custom.namespace || ''}.${custom.constructor || ''}`.replace(/^\./, '') : '';
      lines.push(`| ${c.name || ''} | ${c.type || ''} | ${c.routeDetails?.category || ''} | ${customText} | ${c.label || ''} | ${c.route || ''} |`);
    }
    if (capabilities.unboundDomControls?.length) {
      lines.push('', '## DOM-only controls', '');
      lines.push('| Control name | Source | Category | data-id | data-lp-id | Helper route |');
      lines.push('|---|---|---|---|---|---|');
      for (const c of capabilities.unboundDomControls) {
        lines.push(`| ${c.controlName || ''} | ${c.source || ''} | ${c.routeDetails?.category || ''} | ${c.dataId || ''} | ${escapeMarkdownCell(c.lp)} | ${c.route || ''} |`);
      }
    }
  }
  if (focusResult) {
    lines.push('', '## Focus smoke', '');
    lines.push('| Field | Type | Route | OK | Detail |');
    lines.push('|---|---|---|---:|---|');
    for (const f of focusResult.focused || []) {
      lines.push(`| ${f.name} | ${f.type} | ${f.route} | ${Boolean(f.focus?.ok)} | ${escapeMarkdownCell(f.focus?.focusedDataId || f.focus?.reason)} |`);
    }
    if (focusResult.skipped?.length) {
      lines.push('', '## Skipped picker/flyout controls', '');
      lines.push('| Field | Type | Route | Reason |');
      lines.push('|---|---|---|---|');
      for (const s of focusResult.skipped) {
        lines.push(`| ${s.name} | ${s.type} | ${s.route} | ${s.reason} |`);
      }
    }
    lines.push('', '## Notifications after focus smoke', '');
    lines.push('```json');
    lines.push(JSON.stringify(focusResult.notifications || {}, null, 2));
    lines.push('```');
  }
  return lines.join('\n');
}
