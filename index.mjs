import {guidance as present, normalize} from './model.mjs';

export {createDiagnostics} from './store.mjs';
export {showAlert, hadIssue, cacheTotals, report} from './model.mjs';
export {mountDiagnostics} from './view.mjs';

export function guidance(run, canQuery = false) {
  return present(normalize(run), canQuery === true);
}
