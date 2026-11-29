# Security Summary

**Reviewed Files**: 14
**Issues Resolved**: 5

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Public Config Key Exposure | `server/routes/auth.ts` | 49 | `/api/public/config` returned `supabaseUrl` and `supabaseAnonKey` to every unauthenticated visitor even though the frontend makes zero direct Supabase SDK calls. | Low | Fixed | Removed `supabaseUrl` and `supabaseAnonKey` from the `/api/public/config` JSON payload and `PublicConfig` type; only storage mode and admin bootstrap flags are exposed. |
| Unsafe Service-Role Key Fallback in Auth Client | `server/services/supabaseAdmin.ts` | 31 | `createSupabaseAuthClient()` previously fell back to `SUPABASE_SERVICE_ROLE_KEY` when `SUPABASE_ANON_KEY` was omitted or shared, risking elevated privilege usage in user-facing Auth calls and masking key-swap misconfigurations. | High | Fixed | Removed the fallback completely, added JWT/prefix role inspection (`inspectSupabaseKeyRole`), and rejected identical or swapped keys between `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`. |
| Production Ephemeral SQLite Fallback | `server/services/db.ts` | 29 | `isSupabaseConfigured()` did not enforce `SUPABASE_ANON_KEY` and `getStore()` fell back to local `.data/yesilpuan.db` in production, allowing user registrations to land on ephemeral disk and vanish on restart. | High | Fixed | Enforced fail-closed production mode: `getStorageMode()` returns `'unconfigured'` and `getStore()` throws `SUPABASE_AUTH_NOT_CONFIGURED` in production unless valid, distinct Supabase URL and keys are configured; `/api/health` reports HTTP `503`. |
| Unconfirmed Re-Registration Account Ambiguity | `server/services/supabaseStore.ts` | 150 | Calling Supabase `auth.signUp()` with an existing unconfirmed email returns HTTP 200 without updating the stored password, leaving a user believing a new password was saved and failing subsequent logins. | Medium | Fixed | Added a pre-check on `public.profiles` + `auth.admin.getUserById()` before `signUp()` to reject existing confirmed (`409 EMAIL_EXISTS`) and unconfirmed (`409 EMAIL_EXISTS_UNCONFIRMED`) accounts with resend guidance. |
| CSV Formula Injection in Admin Export | `server/routes/admin.ts` | 513 | Student names or class names starting with `=`, `+`, `-`, `@`, tab, or carriage return were exported verbatim into semicolon-delimited CSV cells, enabling spreadsheet formula evaluation when opened by an administrator. | Medium | Fixed | Neutralized leading formula-trigger characters (`^[=+\-@\t\r]`) in `escapeCsv` by prefixing a single quote before CSV quoting. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Admin & Student Session Cookies / Tokens | `server/middleware/auth.ts` | Uses HMAC-SHA256 signed tokens verified with `crypto.timingSafeEqual`; admin cookies set `httpOnly`, `sameSite` (`none` + `partitioned` on HTTPS, `lax` locally), and mutating requests enforce origin / `X-Requested-With` CSRF checks. |
| Role-Based Access Control (RBAC) | `server/routes/admin.ts` | `adminRouter.use(requireAdmin)` gates all administrative endpoints including `/api/admin/diagnostics/auth` and `/api/admin/export`. |
| Masked Diagnostics & Non-PII Auth Logging | `server/services/authDiagnostics.ts` | Stores only `requestId`, `timestamp`, `operation`, `storageMode`, `httpStatus`, `supabaseErrorCode`, `errorCategory`, and `success` in an in-memory bounded buffer (100 entries); never logs passwords, tokens, emails, or RFID UIDs. |
| Client Bundle Secret Hygiene | `vite.config.ts` / `dist/assets/` | Verified built JS/CSS assets contain no Supabase service keys, Gemini API keys, or admin secrets (`GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `ADMIN_PASSWORD` remain strictly server-side). |
| Parameterized Database Queries | `server/services/sqliteStore.ts` | Uses prepared statements (`db.prepare(...).get/all/run(...)`) across all SQLite queries and `supabase-js` query builders for PostgreSQL queries. |
| Dependency Audit | `bun.lock` | `bun audit` checked 310 packages with 0 vulnerabilities found. |

## PoC Verification

### Unconfigured Production Fail-Closed Guard
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Production Persistence Guard |
| Impact | High |
| Affected File | `server/services/db.ts:29` |
| Test Scenario | `NODE_ENV=production` boot/request with `SUPABASE_ANON_KEY` omitted or swapped with `SUPABASE_SERVICE_ROLE_KEY`. |

#### How It Was Fixed
`evaluateSupabaseConfig()` validates HTTPS URL format, checks `SUPABASE_ANON_KEY` vs `SUPABASE_SERVICE_ROLE_KEY` JWT roles, ensures keys are distinct, and `getStore()` refuses to initialize `SqliteStore` when `env.isProd` is true.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `POST /api/auth/student-register` enters `server/routes/auth.ts` and calls `getStore()`. | Enters DB store resolution |
| 2 | `getStore()` in `server/services/db.ts:27-30` evaluates `isSupabaseConfigured()` (`false`) and checks `env.isProd` (`true`). | Throws `SUPABASE_AUTH_NOT_CONFIGURED` |
| 3 | Route handler catches `SUPABASE_AUTH_NOT_CONFIGURED` and returns HTTP `503` without writing to ephemeral SQLite; `/api/health` also returns `503` with `criticalConfigError: true`. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Production environments can no longer silently accept student registrations into ephemeral SQLite storage when Supabase configuration is incomplete or invalid.

---

### Admin Diagnostics RBAC & Secret Masking
#### Summary
| Field | Value |
|---|---|
| Issue Type | Unauthenticated Access / Sensitive Key Exposure |
| Impact | High |
| Affected File | `server/routes/admin.ts:11-23` |
| Test Scenario | Unauthenticated `GET /api/admin/diagnostics/auth` and authenticated read checking for raw keys, emails, passwords, or RFID UIDs. |

#### How It Was Fixed
`adminRouter.use(requireAdmin)` runs before `GET /diagnostics/auth`, and `authDiagnostics.ts` only emits boolean/status checks and anonymized attempt metadata.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unauthenticated `GET /api/admin/diagnostics/auth` arrives at `adminRouter`. | Reaches `requireAdmin` at `server/routes/admin.ts:11` |
| 2 | `readAdminFromRequest(req)` finds no valid signed admin session cookie. | Returns HTTP `401` (`ADMIN_AUTH_REQUIRED`) |
| 3 | Authenticated admin request passes `requireAdmin` and invokes `runAuthSystemDiagnostics()`. Automated route test asserts response body omits passwords, JWTs, service keys, and RFID UIDs. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Diagnostic telemetry is strictly limited to authenticated administrators and never exposes credentials, session tokens, or student PII.

---

### CSV Export Formula Injection
#### Summary
| Field | Value |
|---|---|
| Issue Type | Spreadsheet Formula Injection |
| Impact | Medium |
| Affected File | `server/routes/admin.ts:511-515` |
| Test Scenario | Exporting a recycling event where `student_name` begins with `=HYPERLINK("http://evil.example","click")` or `+1+1`. |

#### How It Was Fixed
`escapeCsv` detects leading `=`, `+`, `-`, `@`, `\t`, or `\r` characters and prepends `'` inside the quoted cell.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Admin triggers `GET /api/admin/export?format=csv` (`server/routes/admin.ts:516`). | Event row reaches `escapeCsv` |
| 2 | `escapeCsv` at `server/routes/admin.ts:513` matches `/^[=+\-@\t\r]/` on `=HYPERLINK(...)`. | Prefixes leading single quote `'=HYPERLINK(...)` |
| 3 | Quotes and wraps value as `"'=HYPERLINK(...)"` in the UTF-8 CSV stream. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Leading formula trigger characters in exported CSV fields are neutralized before reaching spreadsheet clients.
