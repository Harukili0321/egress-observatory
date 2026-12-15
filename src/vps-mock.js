/**
 * Local-only offline mode for vps.html: ?mock=1 on localhost or 127.0.0.1 answers the backend, Globalping and
 * exchange-rate requests from vps-fixtures.js. Any other host ignores the parameter and never loads the fixtures.
 */
const isLocal = ['127.0.0.1', 'localhost'].includes(location.hostname);
const enabled = isLocal && new URLSearchParams(location.search).get('mock') === '1';

// Top-level await: vps-main.js starts its first request only after window.fetch has been replaced.
export const mock = enabled ? (await import('./vps-fixtures.js')).install() : null;
