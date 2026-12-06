# MedQueue — Important Functionalities, Architecture Flow & Tech Stack

## 1. Tech Stack Summary

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend UI** | React 19 + TypeScript + Vite + Tailwind CSS v4 | Single codebase for Reception Desk, Patient Live Tracker, Doctor Console, Waiting Room TV, and QR Self Check-In |
| **Desktop App (`.exe`)** | Electron + Electron Builder (`nsis` target) | Packages the Reception App into a Windows `.exe` installer for clinics/hospitals |
| **Database & Multi-Tenancy** | Supabase PostgreSQL + Row-Level Security (RLS) | Stores hospitals, doctors, patients CRM, and tokens with strict `hospital_id` tenant isolation |
| **Real-Time Live Updates** | Supabase Realtime (`postgres_changes`) | Pushes live queue changes in `<100ms` to patient phones, reception desks, and waiting room TVs |
| **Authentication** | Supabase Auth (Email + Admin Password) | Registers hospital admins and authenticates multi-PC reception/doctor logins |
| **QR & Slip Printing** | `qrcode.react` + `@media print` CSS | Instant QR code generation and thermal/A5 paper slip printing |
| **WhatsApp Sharing** | `wa.me` deep-link builder | Zero-cost 1-click WhatsApp link sharing from Reception (upgradeable to WhatsApp Business API later) |

---

## 2. Important Functionalities (IMP)

### A. Multi-Tenant Hospital Onboarding & `.exe` Setup (`OnboardingPage`)
- **Protected by Developer Authorization Password (`register_hospital_with_dev_key` RPC):** Verifies the Developer Password against an irreversible SHA-256 hash stored in `public.app_secrets` (never exposed in client JS or Git). Prevents unauthorized users from creating hospitals.
- **Zero Email Verification / Zero SMTP Rate Limits:** Creates `hospitals`, `hospital_accounts` (salted SHA-256 hospital password), initial `doctors`, and a 30-day `hospital_sessions` token immediately without sending any confirmation emails.
- **Existing Hospital Login (`login_hospital_account` RPC):** Allows multiple reception PCs or doctors at the same hospital to sign in using their Hospital Login ID / Email and Hospital Password.

### B. Reception Token Desk (`ReceptionDashboard` -> Token Desk)
- **Smart Mobile Auto-Lookup:** Typing a patient's mobile number automatically checks the `patients` CRM table and pre-fills their Name, Age, Gender, and shows their past visit count.
- **Race-Condition-Free Sequential Tokens (`issue_token` RPC):** Uses PostgreSQL `pg_advisory_xact_lock` per `(hospital_id, doctor_id, queue_date)` so multiple reception counters can never issue duplicate token numbers.
- **Instant Share & Print Modal (`TokenSlipModal`):**
  - Generates an unguessable tracking link (`/track/tk-xxxxxxxxxx`).
  - 1-click **Copy Link**, 1-click **WhatsApp Share**, scannable **QR Code**, and **Print Token Slip**.
- **Live Queue Controls:** Call patient, Mark Completed (with optional Visit Notes & Next Follow-Up date), Hold/Skip, Re-queue, and 1-click **Call Next Patient**.

### C. Patient Live Tracking & Thank You Screen (`/track/:trackingCode`)
- **Zero-Login Mobile View:** Patients open the link directly in any phone browser (no app install required).
- **Real-Time Status:** Displays `Your Token #`, `Now Serving #`, `Patients Ahead`, `Estimated Wait Time`, and Doctor status (`Available` / `On Break` / `Closed`).
- **Turn Alert:** Flashes a prominent **"It's Your Turn Now! Proceed to Room X"** banner when status becomes `called` or `in_consultation`.
- **Automatic Thank You Screen (`status === 'completed'`):** Once completed (or if the patient clicks the link afterward), the page switches to a **Thank You Screen** showing visit summary notes, suggested follow-up date, and a **1–5 Star Feedback** form (`submit_patient_feedback` RPC).

### D. Patient CRM by Mobile Number (`ReceptionDashboard` -> Patient CRM)
- Search any patient by mobile number or name.
- View their complete historical visit timeline across doctors, dates, token numbers, consultation notes, follow-up dates, and feedback ratings.

### E. Doctor Console (`/doctor`)
- Distraction-free browser view for doctors inside their cabin.
- Shows current patient + past CRM visits, **Complete & Call Next Patient** 1-click button, Skip/Hold, and Availability toggle (`Available` / `On Break` / `Closed`).

### F. Waiting Room TV (`/tv/:hospitalSlug`) & QR Self Check-In (`/checkin/:hospitalSlug`)
- **TV Display:** High-contrast dark display showing all doctors' `Now Serving` numbers and `Next in Queue` tokens, with an optional Web Audio announcement chime.
- **Self Check-In:** Printable clinic wall QR code so walk-in patients can select a doctor, enter name & mobile, and jump straight to their live tracking screen.

### G. SaaS Freemium Plan & Usage Control
- Each hospital defaults to `plan_tier = 'free'` with `monthly_token_limit = 100`.
- `issue_token_v2` and `self_checkin_token` count tokens issued in the current calendar month and block new tokens once the free quota is hit (`FREE_LIMIT_REACHED`), prompting an upgrade to `pro` / `enterprise`.

### H. Developer Super Admin Panel (`/dev`)
- Protected by the Developer Password (`login_developer_panel` RPC).
- Displays global SaaS metrics: total active hospitals, patients served today/month, approximate daily patients per hospital (`avg_patients_per_day`), and total monthly recurring SaaS revenue.
- Allows editing any hospital's details, plan tier, monthly token limit, monthly subscription revenue, active/suspended state, login ID, and password reset (`dev_update_hospital`), plus managing OPD doctors (`dev_add_hospital_doctor`, `dev_update_doctor`).

### I. Multi-Doctor OPD Queues & Respective Patient Links
- Hospitals can add, edit, and manage multiple doctors (`add_doctor_v2`, `update_doctor_v2`) with independent token counters per doctor.
- Token Desk shows live per-doctor queue summary cards with 1-click **Next** per doctor, and each doctor has a dedicated check-in link (`/checkin/:slug?doctor=:id`) alongside patient-specific live tracking links (`/track/:code`).

### J. Zero-PII Public Security Model
- `patients` and `tokens` tables are locked behind strict **Row-Level Security (RLS)** so anonymous users can **never** list patient names or phone numbers.
- Live updates for `/track/...` and `/tv/...` subscribe to `public_doctor_queues`, a trigger-maintained table holding **only** token numbers and waiting counts (zero PII).

---

## 3. End-to-End Flow

```text
[1] Hospital installs Electron .exe (or opens web app)
        │
        ▼
[2] Setup Wizard: Registers Hospital + Admin Password ──► Supabase Auth + register_hospital_admin()
        │
        ▼
[3] Reception enters Patient Mobile # ──► Auto-fills returning patient from CRM
        │
        ▼
[4] Clicks "Issue Token" ──► issue_token() checks Free Plan limit & generates #Token + tracking_code
        │
        ▼
[5] Patient receives Live Link (WhatsApp / QR / Printed Slip) ──► Opens /track/:code
        │
        ▼
[6] Doctor / Reception clicks "Call Next" / "Complete"
        │   ├──► Trigger updates public_doctor_queues
        │   ├──► Waiting Room TV updates + chimes
        │   └──► Patient phone updates in real time
        │
        ▼
[7] Slot marked "completed" ──► Patient link shows Thank You Screen + Visit Notes + 1-5★ Feedback
                                 & Visit is permanently logged in Patient CRM!
```

---

## 4. How to Shift / Migrate to Another Supabase Project

1. Create a new Supabase project.
2. Open **SQL Editor -> New Query** in the new Supabase dashboard.
3. Copy the entire contents of `supabase_migrations.sql` and click **Run**.
4. *(Optional)* To rotate your Developer Registration Password, run:
   ```sql
   UPDATE public.app_secrets
   SET value = encode(sha256(('medqueue_dev_salt:' || 'NEW_PASSWORD')::bytea), 'hex')
   WHERE key = 'dev_registration_hash';
   ```
5. Replace the credentials in `.env.local`:
   ```env
   VITE_SUPABASE_URL=https://YOUR_NEW_PROJECT_ID.supabase.co
   VITE_SUPABASE_ANON_KEY=YOUR_NEW_PUBLISHABLE_OR_ANON_KEY
   VITE_PUBLIC_APP_URL=https://your-deployed-frontend-url.pages.dev
   ```
6. Rebuild the web app (`npm run build`) and Windows installer (`npm run electron:build`).

---

## 5. Run & Deployment Commands

- **Run Web App locally:** `npm run dev`
- **Run Electron Desktop App locally:** `npm run electron:dev`
- **Build Production Web App (for Cloudflare Pages / Vercel):** `npm run build` (outputs to `dist/`)
- **Build Windows `.exe` Installer (NSIS):** `npm run electron:build` (outputs to `dist-electron/`)
