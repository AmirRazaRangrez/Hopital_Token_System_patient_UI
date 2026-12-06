import type { DoctorStatus, TokenStatus } from '../types/database';

const TOKEN_STYLES: Record<TokenStatus, { label: string; classes: string }> = {
  waiting: {
    label: 'Waiting',
    classes: 'bg-amber-50 text-amber-700 border-amber-200',
  },
  called: {
    label: 'Called',
    classes: 'bg-sky-50 text-sky-700 border-sky-200 animate-pulse',
  },
  in_consultation: {
    label: 'In Cabin',
    classes: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  },
  completed: {
    label: 'Completed',
    classes: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  skipped: {
    label: 'On Hold',
    classes: 'bg-slate-100 text-slate-600 border-slate-200',
  },
  cancelled: {
    label: 'Cancelled',
    classes: 'bg-rose-50 text-rose-700 border-rose-200',
  },
};

const DOCTOR_STYLES: Record<DoctorStatus, { label: string; classes: string }> = {
  available: {
    label: 'Available',
    classes: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  on_break: {
    label: 'On Break',
    classes: 'bg-amber-50 text-amber-700 border-amber-200',
  },
  closed: {
    label: 'OPD Closed',
    classes: 'bg-slate-100 text-slate-600 border-slate-200',
  },
};

export function TokenStatusBadge({ status }: { status: TokenStatus }) {
  const cfg = TOKEN_STYLES[status] || TOKEN_STYLES.waiting;
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${cfg.classes}`}
    >
      {cfg.label}
    </span>
  );
}

export function DoctorStatusBadge({ status }: { status: DoctorStatus }) {
  const cfg = DOCTOR_STYLES[status] || DOCTOR_STYLES.available;
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${cfg.classes}`}
    >
      {cfg.label}
    </span>
  );
}
