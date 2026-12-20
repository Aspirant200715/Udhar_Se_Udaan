// Test defaults, applied before any module reads config. Real values from the environment win.
process.env.NODE_ENV ??= 'test';
process.env.JWT_SECRET ??= 'test-secret-at-least-16-chars';
process.env.LOG_LEVEL ??= 'silent';
// Tests never call a paid speech or vision provider, whatever the local .env says.
process.env.STT_PROVIDER = 'mock';
process.env.KHATA_SCAN_PROVIDER = 'mock';
