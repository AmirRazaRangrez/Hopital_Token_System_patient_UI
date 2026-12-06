import { useState } from 'react';
import { CheckCircle2, X } from 'lucide-react';
import type { TokenRecord } from '../types/database';

interface CompleteVisitModalProps {
  token: TokenRecord;
  onConfirm: (visitNotes: string, nextVisitDate: string) => Promise<void>;
  onClose: () => void;
}

export function CompleteVisitModal({ token, onConfirm, onClose }: CompleteVisitModalProps) {
  const [visitNotes, setVisitNotes] = useState(token.visit_notes || '');
  const [nextVisitDate, setNextVisitDate] = useState(token.next_visit_date || '');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onConfirm(visitNotes, nextVisitDate);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
      <div className="bg-white rounded-2xl shadow-xl border border-slate-200 max-w-md w-full overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Complete Token #{token.token_number}
            </h3>
            <p className="text-xs text-slate-500">
              {token.patient_name} ({token.patient_mobile})
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Visit Summary / Notes (Optional — saved to Patient CRM & Thank You screen)
            </label>
            <textarea
              rows={3}
              value={visitNotes}
              onChange={(e) => setVisitNotes(e.target.value)}
              placeholder="e.g., Follow up after 5 days, take prescribed medicines after meals"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Next Follow-Up Date (Optional)
            </label>
            <input
              type="date"
              value={nextVisitDate}
              onChange={(e) => setNextVisitDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold disabled:opacity-60"
            >
              <CheckCircle2 className="w-4 h-4" />
              {submitting ? 'Completing...' : 'Mark Completed'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
