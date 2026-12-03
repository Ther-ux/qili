export const LANDING_PATH = '/';
export const APP_PATH = '/app';

const APP_VIEWS = new Set(['training', 'import', 'endgames', 'games', 'coach', 'mistakes', 'knowledge']);

export function isAppPath(pathname) {
  return pathname === APP_PATH || pathname === `${APP_PATH}/`;
}

export function viewFromHash(hash) {
  const view = hash.slice(1);
  return APP_VIEWS.has(view) ? view : null;
}
