/**
 * Public configuration. Site keys are public by design; secrets live only in the backend runtime.
 * Leave a key empty to hide that check ("未配置") without affecting the score.
 */
export const API_BASE = 'https://egress-observatory-api.egress-observatory-backend.workers.dev';

// Cloudflare Turnstile site key (dash.cloudflare.com → Turnstile → Add widget, hostnames below).
export const TURNSTILE_SITE_KEY = '0x4AAAAAAFzvPT8E7AAeJIDi';

// Google reCAPTCHA v3 site key (www.google.com/recaptcha/admin → v3, same hostnames).
export const RECAPTCHA_SITE_KEY = '6LcHbBAuAAAAAPZnTQiTzy68BDFtjwmBM6eqshjo';

// Hostnames to register for both keys: harukili0321.github.io, 127.0.0.1, localhost

// The local launcher's loopback lookup service. Hosted pages reach browser lookups through API_BASE.
export const PAGE_LOOKUP_BASE = ['localhost', '127.0.0.1'].includes(location.hostname) ? 'http://127.0.0.1:4188' : null;
