const CLIENT_FORM_FACTORS = Object.freeze({
  0: 'unknown',
  1: 'desktop',
  2: 'tablet',
  3: 'phone',
});

export async function readPresentationContext({ page, device }) {
  const [client, hardware] = await Promise.all([
    readClientPresentation(page),
    device.deviceContext(),
  ]);
  return {
    platform: device.platform,
    formFactor: client.formFactor !== 'unknown' ? client.formFactor : hardware.formFactor,
    orientation: client.orientation || hardware.orientation,
    viewport: client.viewport,
    inputMode: client.inputMode,
    clientFormFactor: client.clientFormFactor,
    hardwareFormFactor: hardware.formFactor,
    device: hardware,
  };
}

export async function readClientPresentation(page) {
  const result = await page.evaluate(() => {
    const rawFormFactor = globalThis.Xrm?.Utility?.getGlobalContext?.()?.client?.getFormFactor?.() ?? 0;
    const width = globalThis.innerWidth || document.documentElement?.clientWidth || 0;
    const height = globalThis.innerHeight || document.documentElement?.clientHeight || 0;
    return {
      rawFormFactor,
      width,
      height,
      coarsePointer: globalThis.matchMedia?.('(pointer: coarse)')?.matches ?? null,
    };
  });
  return {
    clientFormFactor: Number(result.rawFormFactor) || 0,
    formFactor: normalizeClientFormFactor(result.rawFormFactor),
    orientation: result.width && result.height
      ? (result.width > result.height ? 'landscape' : 'portrait')
      : null,
    viewport: {
      width: Number(result.width) || 0,
      height: Number(result.height) || 0,
    },
    inputMode: result.coarsePointer === true
      ? 'touch'
      : result.coarsePointer === false
        ? 'pointer'
        : 'unknown',
  };
}

export function normalizeClientFormFactor(value) {
  return CLIENT_FORM_FACTORS[Number(value)] || 'unknown';
}

export { CLIENT_FORM_FACTORS };
