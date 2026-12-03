import { actionFailure, actionSuccess } from '../../core/result.mjs';

export async function probeNotToExceedControl(page, {
  percentField,
  estimateField,
  percent,
  estimate = 100,
  applyValues = true,
} = {}) {
  if (!percentField || !estimateField || !Number.isFinite(percent) || !Number.isFinite(estimate)) {
    return actionFailure('invalid-not-to-exceed-probe');
  }
  const changed = applyValues
    ? await setFormValues(page, {
        [percentField]: percent,
        [estimateField]: estimate,
      })
    : actionSuccess({ skipped: 'values-already-applied' });
  if (!changed.ok) return actionFailure('not-to-exceed-values-unavailable', { changed });
  await page.waitForTimeout(750);
  const rendered = await readFirstPartyFieldControl(page, percentField);
  const expectedWarning = percent >= 95;
  const expectedState =
    rendered.controlType === 'customcontrol:MscrmControls.FieldService.NotToExceed' &&
    rendered.warningVisible === expectedWarning;
  return expectedState
    ? actionSuccess({
        percentField,
        estimateField,
        percent,
        estimate,
        expectedWarning,
        changed,
        rendered,
      })
    : actionFailure('not-to-exceed-warning-state-mismatch', {
        percentField,
        estimateField,
        percent,
        estimate,
        expectedWarning,
        changed,
        rendered,
      });
}

export async function probeMapControl(page, {
  fieldName = 'msdyn_mapcontrol',
  latitude,
  longitude,
  applyValues = true,
} = {}) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return actionFailure('invalid-map-coordinate-probe', { latitude, longitude });
  }
  const changed = applyValues
    ? await setFormValues(page, {
        msdyn_latitude: latitude,
        msdyn_longitude: longitude,
      })
    : actionSuccess({ skipped: 'values-already-applied' });
  if (!changed.ok) return actionFailure('map-coordinate-values-unavailable', { changed });
  await page.waitForTimeout(1_000);
  const rendered = await readFirstPartyFieldControl(page, fieldName);
  const coordinates = await readMapCoordinateSurface(page);
  const hasMapSurface = rendered.ok && (
    rendered.canvasCount > 0 ||
    rendered.iframeCount > 0 ||
    rendered.imageCount > 0 ||
    rendered.buttonCount > 0 ||
    /map|directions|location|road|satellite/i.test(rendered.text)
  );
  const hasCoordinateSurface =
    rendered.controlType === 'customcontrol:MscrmControls.Map.MapControl' &&
    coordinates.ok;
  return hasMapSurface || hasCoordinateSurface
    ? actionSuccess({
        fieldName,
        latitude,
        longitude,
        presentation: hasMapSurface ? 'visual-map' : 'coordinate-fields',
        changed,
        rendered,
        coordinates,
      })
    : actionFailure('map-control-surface-not-rendered', {
        fieldName,
        latitude,
        longitude,
        changed,
        rendered,
        coordinates,
      });
}

async function readMapCoordinateSurface(page) {
  return page.evaluate(() => {
    const visible = (element) => {
      const rect = element?.getBoundingClientRect?.();
      return !!rect && rect.width > 2 && rect.height > 2 &&
        rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight;
    };
    const read = (controlName, attributeName) => {
      const root =
        document.querySelector(`[data-id="${controlName}-FieldSectionItemContainer"]`) ||
        document.querySelector(`[data-id="${controlName}"]`);
      return {
        controlName,
        attributeName,
        visible: !!root && visible(root),
        value: window.Xrm?.Page?.getAttribute?.(attributeName)?.getValue?.() ?? null,
        text: String(root?.innerText || root?.textContent || '')
          .replace(/\s+/g, ' ')
          .trim(),
      };
    };
    const latitude = read('msdyn_latitude1', 'msdyn_latitude');
    const longitude = read('msdyn_longitude1', 'msdyn_longitude');
    return {
      ok:
        latitude.visible &&
        longitude.visible &&
        Number.isFinite(latitude.value) &&
        Number.isFinite(longitude.value),
      latitude,
      longitude,
    };
  });
}

export async function readFirstPartyFieldControl(page, fieldName) {
  return page.evaluate((field) => {
    const visible = (element) => {
      const rect = element?.getBoundingClientRect?.();
      return !!rect && rect.width > 2 && rect.height > 2 &&
        rect.right > 0 && rect.bottom > 0 &&
        rect.left < window.innerWidth && rect.top < window.innerHeight;
    };
    const candidates = [
      document.querySelector(`[data-id="${field}-FieldSectionItemContainer"]`),
      document.querySelector(`[data-id="${field}"]`),
      ...document.querySelectorAll(`[data-id*="${field}"],[data-lp-id*="${field}"]`),
    ].filter(Boolean);
    const root = candidates.find(visible) || candidates[0] || null;
    root?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
    const rect = root?.getBoundingClientRect?.();
    const formControl = window.Xrm?.Page?.getControl?.(field) || null;
    const attribute = window.Xrm?.Page?.getAttribute?.(field) || null;
    const visibleVisuals = [...(root?.querySelectorAll?.('img,svg') || [])]
      .filter(visible)
      .map((element) => ({
        tag: element.tagName,
        aria: element.getAttribute?.('aria-label') || null,
        title: element.getAttribute?.('title') || element.querySelector?.('title')?.textContent || null,
        parentAria: element.closest?.('button,[role="button"]')?.getAttribute?.('aria-label') || null,
        testId: element.closest?.('[data-testid]')?.getAttribute?.('data-testid') || null,
        className: typeof element.className === 'string'
          ? element.className
          : element.className?.baseVal || null,
      }));
    const warningVisuals = visibleVisuals.filter((visual) =>
      !/reset|close fullscreen/i.test(`${visual.parentAria || ''} ${visual.testId || ''}`)
    );
    const rootText = String(root?.innerText || root?.textContent || '')
      .replace(/\s+/g, ' ')
      .trim();
    const diagnosticCandidates = [...document.querySelectorAll('*')]
      .map((element) => {
        const dataId = element.getAttribute?.('data-id') || '';
        const lpId = element.getAttribute?.('data-lp-id') || '';
        const aria = element.getAttribute?.('aria-label') || '';
        const title = element.getAttribute?.('title') || '';
        const className = typeof element.className === 'string' ? element.className : '';
        const text = String(element.innerText || element.textContent || '')
          .replace(/\s+/g, ' ')
          .trim();
        return {
          element,
          hay: `${dataId} ${lpId} ${aria} ${title} ${className} ${text}`,
          dataId,
          lpId,
          aria,
          title,
          className,
          text: text.slice(0, 240),
        };
      })
      .filter((candidate) => /not.?to.?exceed|\bnte\b|mapcontrol|bing map|directions/i.test(candidate.hay))
      .slice(0, 40)
      .map(({ element, hay, ...candidate }) => ({
        ...candidate,
        tag: element.tagName,
        visible: visible(element),
      }));
    return {
      ok: !!root && visible(root),
      fieldName: field,
      controlType: formControl?.getControlType?.() || null,
      value: attribute?.getValue?.() ?? null,
      text: rootText.slice(0, 1000),
      dataId: root?.getAttribute?.('data-id') || null,
      className: root?.className || null,
      rect: rect ? {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      } : null,
      buttonCount: root?.querySelectorAll?.('button,[role="button"],a')?.length || 0,
      canvasCount: root?.querySelectorAll?.('canvas')?.length || 0,
      iframeCount: root?.querySelectorAll?.('iframe')?.length || 0,
      imageCount: root?.querySelectorAll?.('img,svg')?.length || 0,
      visibleVisuals,
      warningVisuals,
      warningVisible:
        warningVisuals.length > 0 ||
        /\bwarning\b|estimate is \d+% of not.?to.?exceed|near(?:ing)? the not.?to.?exceed|not.?to.?exceed.*(?:reached|exceeded)/i.test(rootText),
      diagnosticCandidates,
    };
  }, fieldName).catch((error) => actionFailure('first-party-control-read-failed', {
    fieldName,
    error: String(error?.message || error),
  }));
}

export async function readFormValues(page, fieldNames) {
  return page.evaluate((names) => {
    const values = {};
    const missing = [];
    for (const name of names) {
      const attribute = window.Xrm?.Page?.getAttribute?.(name);
      if (!attribute) missing.push(name);
      else values[name] = attribute.getValue();
    }
    return missing.length
      ? { ok: false, reason: 'form-attributes-unavailable', missing, values }
      : { ok: true, values };
  }, fieldNames);
}

export async function persistFormValues(page, values) {
  const changed = await setFormValues(page, values);
  if (!changed.ok) return changed;
  const persisted = await page.evaluate(async () => {
    try {
      await window.Xrm?.Page?.data?.save?.();
      await window.Xrm?.Page?.data?.refresh?.(false);
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        reason: 'form-save-refresh-failed',
        error: String(error?.message || error),
      };
    }
  });
  await page.waitForTimeout(1_500);
  return persisted.ok
    ? actionSuccess({ changed, persisted })
    : actionFailure('form-values-not-persisted', { changed, persisted });
}

export async function setFormValues(page, values) {
  return page.evaluate((next) => {
    const before = {};
    const missing = [];
    for (const [name, value] of Object.entries(next)) {
      const attribute = window.Xrm?.Page?.getAttribute?.(name);
      if (!attribute) {
        missing.push(name);
        continue;
      }
      before[name] = attribute.getValue();
      attribute.setValue(value);
      attribute.fireOnChange?.();
    }
    return missing.length
      ? { ok: false, reason: 'form-attributes-unavailable', missing, before }
      : { ok: true, before, after: next };
  }, values);
}
