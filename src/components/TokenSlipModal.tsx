import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Check, Copy, ExternalLink, MessageCircle, Printer, X } from 'lucide-react';
import { buildTrackUrl, buildWhatsAppShareUrl } from '../lib/supabase';
import type { Doctor, Hospital, TokenRecord } from '../types/database';

interface TokenSlipModalProps {
  token: TokenRecord;
  hospital: Hospital;
  doctor?: Doctor;
  onClose: () => void;
}

export function TokenSlipModal({ token, hospital, doctor, onClose }: TokenSlipModalProps) {
  const [copied, setCopied] = useState(false);
  const trackingUrl = buildTrackUrl(token.tracking_code);
  const whatsappUrl = buildWhatsAppShareUrl({
    mobile: token.patient_mobile,
    patientName: token.patient_name,
    hospitalName: hospital.name,
    doctorName: doctor?.name || 'Doctor',
    tokenNumber: token.token_number,
    trackingUrl,
  });

  const handleCopy = async () => {
    await navigator.clipboard.writeText(trackingUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
      <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-md w-full overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div>
            <h3 className="text-base font-bold text-slate-900">Token Issued Successfully</h3>
            <p className="text-xs text-slate-500">Share the live tracking link or scan QR</p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Printable Token Slip Area */}
        <div id="printable-token-slip" className="p-6 text-center bg-white">
          <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">
            {hospital.name}
          </p>
          {hospital.city && <p className="text-[11px] text-slate-500">{hospital.city}</p>}

          <div className="my-4 inline-flex flex-col items-center justify-center px-8 py-4 rounded-2xl bg-teal-50 border border-teal-100">
            <span className="text-xs font-medium text-teal-700 uppercase tracking-wide">
              Token Number
            </span>
            <span className="text-5xl font-extrabold text-teal-900 mt-1">
              #{token.token_number}
            </span>
            {token.visit_type === 'emergency' && (
              <span className="mt-1.5 px-2 py-0.5 text-[11px] font-bold uppercase rounded bg-rose-600 text-white">
                Emergency Priority
              </span>
            )}
          </div>

          <div className="text-sm text-slate-700 space-y-1 mb-4">
            <p className="font-semibold text-slate-900">{token.patient_name}</p>
            <p className="text-slate-500">{token.patient_mobile}</p>
            {doctor && (
              <p className="text-xs font-medium text-slate-600 pt-1">
                {doctor.name} • {doctor.room_number}
              </p>
            )}
          </div>

          <div className="flex flex-col items-center justify-center p-3 bg-slate-50 rounded-xl border border-slate-200/80">
            <QRCodeSVG value={trackingUrl} size={136} level="M" />
            <p className="text-[11px] text-slate-500 mt-2">
              Scan to watch your live queue turn on mobile
            </p>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="px-5 pb-5 space-y-2.5">
          <div className="flex items-center gap-2 p-2 bg-slate-50 rounded-xl border border-slate-200">
            <input
              type="text"
              readOnly
              value={trackingUrl}
              className="w-full bg-transparent text-xs text-slate-600 outline-none px-1"
            />
            <button
              onClick={handleCopy}
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy Link
                </>
              )}
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition"
            >
              <MessageCircle className="w-4 h-4" />
              WhatsApp
            </a>
            <button
              onClick={() => window.print()}
              className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition"
            >
              <Printer className="w-4 h-4" />
              Print Slip
            </button>
            <a
              href={trackingUrl}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold transition"
            >
              <ExternalLink className="w-4 h-4" />
              Preview
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
