// Safe default env so the full app can boot under e2e tests. Never put real secrets here;
// real environments (CI/prod) set these as actual environment variables, which take precedence.
process.env.DATABASE_URL ||= 'postgresql://test:test@localhost:5432/fluentbd_test';
process.env.JWT_SECRET ||= 'test-jwt-secret-0123456789-0123456789-abcdef';
process.env.PROVIDERS ||= 'dev';
