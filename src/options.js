// Document options: pagination, overflow, validation, missing fonts —
// and the named presets that bundle them. Pure, no engine import.
// Identical names/values to the builder (js/doc-options.js) and the PHP
// port: all three must agree.
//
//   pagination:  'auto' | 'off'          (default 'auto')
//   onOverflow:  'error' | 'warn' | 'clip'
//   validation:  'strict' | 'lenient'    (default 'strict')
//   missingFont: 'error' | 'warn'
//
// Presets (an explicitly passed option always overrides the preset):
//   strict      { validation:'strict',  pagination:'auto', onOverflow:'error', missingFont:'error' }  — production default
//   lenient     { validation:'lenient', pagination:'auto', onOverflow:'warn',  missingFont:'warn' }
//   single-page { validation:'strict',  pagination:'off',  onOverflow:'error', missingFont:'error' }  — certificates, ID cards
//   draft       { validation:'lenient', pagination:'off',  onOverflow:'clip',  missingFont:'warn' }
export const DOC_PRESETS = {
  strict: { validation: 'strict', pagination: 'auto', onOverflow: 'error', missingFont: 'error' },
  lenient: { validation: 'lenient', pagination: 'auto', onOverflow: 'warn', missingFont: 'warn' },
  'single-page': { validation: 'strict', pagination: 'off', onOverflow: 'error', missingFont: 'error' },
  draft: { validation: 'lenient', pagination: 'off', onOverflow: 'clip', missingFont: 'warn' }
};
export const PRESET_NAMES = Object.keys(DOC_PRESETS);
export const DEFAULT_PRESET = 'strict';

const ENUMS = {
  pagination: ['auto', 'off'],
  onOverflow: ['error', 'warn', 'clip'],
  validation: ['strict', 'lenient'],
  missingFont: ['error', 'warn']
};

/** Named error so callers can tell a document problem from a code bug.
 *  `code` is one of 'validation' | 'overflow' | 'missing-font' |
 *  'project' | 'xml' | 'image' | 'font'. */
export class FolioDocError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'FolioDocError';
    this.code = code;
  }
}
/** Shorthand: a validation error naming the bad input. */
export const validationError = (message) => new FolioDocError('validation', message);
/** Shorthand: an overflow error (content past the page, pagination off or unbreakable). */
export const overflowError = (message) => new FolioDocError('overflow', message);
/** Shorthand: a missing-font error. */
export const missingFontError = (message) => new FolioDocError('missing-font', message);

/**
 * Resolve the effective document options.
 * Sources, in increasing priority: the named preset, a project's stored
 * `docOptions`, then the explicit `overrides` argument. Unknown preset
 * names and out-of-range values throw a FolioDocError.
 * Accepts either a project object ({ preset, docOptions }) or a plain
 * options object; `overrides.preset` selects the preset.
 */
export function resolveDocOptions(projectOrOpts = {}, overrides = {}) {
  const src = projectOrOpts || {};
  const presetName = overrides.preset ?? src.preset ?? DEFAULT_PRESET;
  if (!DOC_PRESETS[presetName]) {
    throw new FolioDocError('validation', `Unknown document preset "${presetName}". Known presets: ${PRESET_NAMES.join(', ')}`);
  }
  const merged = { ...DOC_PRESETS[presetName], ...(src.docOptions || {}), ...overrides };
  delete merged.preset;
  for (const [key, values] of Object.entries(ENUMS)) {
    if (merged[key] !== undefined && !values.includes(merged[key])) {
      throw new FolioDocError('validation', `Invalid document option ${key}="${merged[key]}". Expected one of: ${values.join(', ')}`);
    }
  }
  return { preset: presetName, ...merged };
}
