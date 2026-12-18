import { actionFailure, actionSuccess } from '../../core/result.mjs';

export function normalizeInspectionText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

export function summarizeInspectionSurveyState({
  pageTitle = null,
  questions = [],
  navigation = [],
} = {}) {
  const compactEvidence = questions
    .filter((question) => question?.inputRect && question?.titleRect)
    .map((question) => Math.abs(question.titleRect.y - question.inputRect.y))
    .filter(Number.isFinite);
  return {
    ok: true,
    pageTitle: normalizeInspectionText(pageTitle) || null,
    currentQuestion:
      questions.find((question) => question?.focused)?.title ||
      questions[0]?.title ||
      null,
    questions,
    questionNumbersVisible: questions.some((question) => Boolean(question?.questionNumber)),
    density: compactEvidence.some((delta) => delta < 20) ? 'compact' : 'comfortable',
    navigation,
  };
}

export async function readInspectionSurveyState(page) {
  const snapshot = await page.evaluate(() => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return (
        rect.width > 2 &&
        rect.height > 2 &&
        style.display !== 'none' &&
        style.visibility !== 'hidden'
      );
    };
    const norm = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
    const root =
      document.querySelector('[aria-label="InspectionFormSection"]') ||
      [...document.querySelectorAll('section,div')].find((element) =>
        element.querySelector('.sv_q_title') && element.querySelector('.sv_next_btn,.sv_complete_btn')
      );
    if (!root) return { ok: false, reason: 'inspection-root-not-found' };
    const pageTitle = [...root.querySelectorAll('h4')].find(visible);
    const questions = [...root.querySelectorAll('h5.sv_q_title,[aria-label].sv_q_title')]
      .filter(visible)
      .map((title) => {
        const question = title.closest('.sv_q') || title.parentElement;
        const input = question?.querySelector('input,textarea,select,button,[role="radio"],[role="checkbox"]');
        const titleRect = title.getBoundingClientRect();
        const inputRect = input?.getBoundingClientRect?.() || null;
        const renderedTitle = norm(title.textContent || title.getAttribute('aria-label'))
          .replace(/\s+\*$/, '');
        const questionNumber = renderedTitle.match(/^(\d+)\.\s/)?.[1] || null;
        return {
          title: renderedTitle.replace(/^\d+\.\s*/, ''),
          renderedTitle,
          questionNumber,
          required:
            /\*\s*$/.test(norm(title.textContent)) ||
            Boolean(question?.querySelector('[aria-required="true"],input[required],textarea[required],select[required]')),
          focused: Boolean(input && (input === document.activeElement || input.contains?.(document.activeElement))),
          titleRect: {
            x: Math.round(titleRect.x),
            y: Math.round(titleRect.y),
            width: Math.round(titleRect.width),
            height: Math.round(titleRect.height),
          },
          inputRect: inputRect ? {
            x: Math.round(inputRect.x),
            y: Math.round(inputRect.y),
            width: Math.round(inputRect.width),
            height: Math.round(inputRect.height),
          } : null,
        };
      });
    const navigation = [...root.querySelectorAll(
      'input.sv_prev_btn,input.sv_next_btn,input.sv_complete_btn,button',
    )].map((element) => {
      const className = typeof element.className === 'string' ? element.className : '';
      const kind = className.includes('sv_prev_btn')
        ? 'previous'
        : className.includes('sv_next_btn')
          ? 'next'
          : className.includes('sv_complete_btn')
            ? 'complete'
            : null;
      return {
        kind,
        label: norm(element.getAttribute('aria-label') || element.value || element.textContent),
        disabled: Boolean(element.disabled || element.getAttribute('aria-disabled') === 'true'),
        visible: visible(element),
        className: className || null,
      };
    }).filter((item) => item.kind || /previous|next|complete/i.test(item.label));
    return {
      ok: true,
      pageTitle: norm(pageTitle?.textContent) || null,
      questions,
      navigation,
    };
  });
  if (!snapshot.ok) return snapshot;
  return summarizeInspectionSurveyState(snapshot);
}

export async function waitForInspectionSurveyState(page, {
  timeoutMs = 60_000,
  intervalMs = 250,
} = {}) {
  const started = Date.now();
  let state = null;
  while (Date.now() - started < timeoutMs) {
    state = await readInspectionSurveyState(page);
    if (state.ok && state.pageTitle && state.questions.length > 0) {
      return actionSuccess({
        state,
        elapsedMs: Date.now() - started,
      });
    }
    await page.waitForTimeout(intervalMs);
  }
  return actionFailure('inspection-survey-ready-timeout', {
    state,
    elapsedMs: Date.now() - started,
  });
}

export async function readInspectionQuestionState(page, title) {
  const state = await readInspectionSurveyState(page);
  if (!state.ok) return state;
  const question = state.questions.find((candidate) => candidate.title === title) || null;
  return actionSuccess({
    visible: Boolean(question),
    question,
    pageTitle: state.pageTitle,
    currentQuestion: state.currentQuestion,
  });
}

export async function readInspectionValidationState(page) {
  return page.evaluate(() => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return (
        rect.width > 2 &&
        rect.height > 2 &&
        style.display !== 'none' &&
        style.visibility !== 'hidden'
      );
    };
    const norm = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
    const candidates = [...document.querySelectorAll(
      '.sv_q_erbox,.sv_qstn_error_top,.sv_q_error,[role="alert"],[class*="error" i]',
    )].filter(visible);
    const errors = candidates
      .map((element) => {
        const question = element.closest('.sv_q');
        const title = question?.querySelector('h5.sv_q_title,[aria-label].sv_q_title');
        return {
          text: norm(element.innerText || element.textContent),
          question: norm(title?.textContent || title?.getAttribute('aria-label'))
            .replace(/^\d+\.\s*/, '')
            .replace(/\s+\*$/, '') || null,
          className: typeof element.className === 'string' ? element.className : null,
          role: element.getAttribute('role'),
        };
      })
      .filter((item) => item.text);
    return {
      ok: true,
      blocked: errors.length > 0,
      errors,
    };
  });
}

export async function navigateInspectionPage(page, direction, {
  timeoutMs = 30_000,
} = {}) {
  const normalized = String(direction || '').trim().toLowerCase();
  const selector = normalized === 'next'
    ? 'input.sv_next_btn'
    : normalized === 'previous'
      ? 'input.sv_prev_btn'
      : null;
  if (!selector) return actionFailure('unsupported-inspection-page-direction', { direction });
  const before = await readInspectionSurveyState(page);
  if (!before.ok) return before;
  const control = page.locator(selector).first();
  if (await control.count() === 0) {
    return actionFailure('inspection-page-command-unavailable', {
      direction: normalized,
      before,
    });
  }
  await control.scrollIntoViewIfNeeded();
  await control.click();
  const started = Date.now();
  let after = null;
  while (Date.now() - started < timeoutMs) {
    after = await readInspectionSurveyState(page);
    if (after.ok && after.pageTitle && after.pageTitle !== before.pageTitle) {
      return actionSuccess({
        direction: normalized,
        before,
        after,
        elapsedMs: Date.now() - started,
      });
    }
    await page.waitForTimeout(250);
  }
  return actionFailure('inspection-page-navigation-timeout', {
    direction: normalized,
    before,
    after,
    elapsedMs: Date.now() - started,
  });
}
