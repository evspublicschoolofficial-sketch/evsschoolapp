import React from 'react';
import { getLocalDateYMD } from '../utils/localTime';
import { Student, FeeCollectionRecord } from '../types';
import { useSchoolConfig } from '../hooks/useSchoolConfig';
import { useLanguage } from '../contexts/LanguageContext';

interface OfficialFeeReceiptModalProps {
  isOpen: boolean;
  onClose: () => void;
  student: Student | null | undefined;
  feeRecord: FeeCollectionRecord | null | undefined;
  schoolName?: string;
  managerName?: string;
}

// Convert amount number to words for authentic receipt
function numberToWordsINR(amount: number, isEn: boolean): string {
  if (!amount || isNaN(amount) || amount <= 0) {
    return isEn ? 'Zero Rupees Only' : 'शून्य रुपये मात्र';
  }

  const single = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
  const double = ['Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  const formatTens = (num: number): string => {
    if (num === 0) return '';
    if (num < 10) return single[num];
    if (num < 20) return double[num - 10];
    return tens[Math.floor(num / 10)] + (num % 10 !== 0 ? ' ' + single[num % 10] : '');
  };

  let num = Math.floor(amount);
  let words = '';

  if (num >= 10000000) {
    words += formatTens(Math.floor(num / 10000000)) + ' Crore ';
    num %= 10000000;
  }
  if (num >= 100000) {
    words += formatTens(Math.floor(num / 100000)) + ' Lakh ';
    num %= 100000;
  }
  if (num >= 1000) {
    words += formatTens(Math.floor(num / 1000)) + ' Thousand ';
    num %= 1000;
  }
  if (num >= 100) {
    words += formatTens(Math.floor(num / 100)) + ' Hundred ';
    num %= 100;
  }
  if (num > 0) {
    words += (words !== '' ? 'and ' : '') + formatTens(num) + ' ';
  }

  return isEn ? words.trim() + ' Rupees Only' : `${words.trim()} रुपये मात्र`;
}

export const OfficialFeeReceiptModal: React.FC<OfficialFeeReceiptModalProps> = ({
  isOpen,
  onClose,
  student,
  feeRecord,
  schoolName: schoolNameProp,
  managerName = 'School Office',
}) => {
  const schoolCfg = useSchoolConfig();
  const { bi, isEn } = useLanguage();
  const schoolName = schoolNameProp || schoolCfg.schoolName;
  const watermarkShort = schoolCfg.schoolShortName || schoolCfg.schoolCode || 'SCHOOL';
  if (!isOpen || !student || !feeRecord) return null;

  const receiptNo = feeRecord.Receipt_Number || 'REC-' + Date.now().toString().slice(-6);
  const paidAmount = Number(feeRecord.Amount_Paid || 0);
  const totalAmount = Number(feeRecord.Total_Amount !== undefined && feeRecord.Total_Amount !== null ? feeRecord.Total_Amount : paidAmount);
  const discountAmount = Number((feeRecord as any).Discount_Amount || 0);
  const netPayable = (feeRecord as any).Net_Payable !== undefined && (feeRecord as any).Net_Payable !== null
    ? Number((feeRecord as any).Net_Payable)
    : Math.max(0, totalAmount - discountAmount);

  const calculatedBal = netPayable - paidAmount;
  const rawBalance = feeRecord.Balance_Amount !== null && feeRecord.Balance_Amount !== undefined
    ? Number(feeRecord.Balance_Amount)
    : calculatedBal;
  const balanceAmount = (paidAmount > netPayable && rawBalance >= 0)
    ? calculatedBal
    : rawBalance;

  const receiptDate = feeRecord.Date || getLocalDateYMD();
  const paymentMode = feeRecord.Payment_Mode || 'Cash';
  const feeHead = feeRecord.Fee_Type || feeRecord.Month || bi('School Tuition Fee', 'शैक्षणिक शुल्क');
  const receiver = feeRecord.Received_By || managerName;
  const allocationsSummary = (feeRecord as any).Allocations_Summary || '';
  const notes = (feeRecord as any).Notes || '';

  const isFree = student && (
    student.Is_Free_Student === true ||
    String(student.Is_Free_Student).toLowerCase() === 'true' ||
    String(student.Fee_Waiver || '').toLowerCase().includes('true') ||
    String(student.Fee_Waiver || '').toLowerCase().includes('yes') ||
    String(student.Fee_Waiver || '').toLowerCase().includes('100') ||
    String(student.Fee_Waiver || '').toLowerCase().includes('माफ') ||
    String(notes).toLowerCase().includes('100% fee waived')
  );

  const amountInWords = numberToWordsINR(paidAmount, isEn);

  const handlePrint = () => {
    window.print();
  };

  const handleWhatsAppShare = () => {
    const parentMobile = String(student.Parent_Mobile || '').replace(/\D/g, '');
    const fmt = (n: number) => `₹${n.toLocaleString('en-IN')}`;
    const balLine = balanceAmount < 0 ? `-${fmt(Math.abs(balanceAmount))}` : fmt(balanceAmount);

    const message = isEn
      ? `*🏛️ ${schoolName}*\n` +
        `*Official Digital Fee Receipt*\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `📄 *Receipt #:* #${receiptNo}\n` +
        `📅 *Date:* ${receiptDate}\n` +
        `👤 *Student:* ${student.Student_Name}\n` +
        `🆔 *Student ID:* ${student.Student_ID} | *Class:* ${student.Class}\n` +
        `🔢 *Roll No:* ${student.Roll_Number || '1'} | *Admission No:* ${student.Admission_Number || '—'}\n` +
        `👨‍👦 *Father's Name:* ${student.Father_Name || '—'}\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `🏷️ *Fee Head:* ${feeHead}\n` +
        (discountAmount > 0
          ? `💵 *Standard Fee:* ${fmt(totalAmount)}\n🎁 *Concession:* -${fmt(discountAmount)}\n💰 *Net Payable:* ${fmt(netPayable)}\n`
          : `💵 *Total Payable:* ${fmt(totalAmount)}\n`) +
        `✅ *Amount Paid:* ${fmt(paidAmount)}\n` +
        `⚠️ *${balanceAmount < 0 ? 'Advance Balance' : 'Due Balance'}:* ${balLine}\n` +
        (allocationsSummary ? `📋 *Covered Period:* ${allocationsSummary}\n` : '') +
        `💳 *Payment Mode:* ${paymentMode}\n` +
        `✍️ *Received By:* ${receiver}\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `_Thank you! Official digital fee receipt._`
      : `*🏛️ ${schoolName}*\n` +
        `*आधिकारिक डिजिटल फीस रसीद*\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `📄 *रसीद सं.:* #${receiptNo}\n` +
        `📅 *दिनांक:* ${receiptDate}\n` +
        `👤 *विद्यार्थी:* ${student.Student_Name}\n` +
        `🆔 *छात्र आईडी:* ${student.Student_ID} | *कक्षा:* ${student.Class}\n` +
        `🔢 *रोल नंबर:* ${student.Roll_Number || '1'} | *प्रवेश सं.:* ${student.Admission_Number || '—'}\n` +
        `👨‍👦 *पिता का नाम:* ${student.Father_Name || '—'}\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `🏷️ *शुल्क विवरण:* ${feeHead}\n` +
        (discountAmount > 0
          ? `💵 *मानक शुल्क:* ${fmt(totalAmount)}\n🎁 *छूट / रियायत:* -${fmt(discountAmount)}\n💰 *शुद्ध देय राशि:* ${fmt(netPayable)}\n`
          : `💵 *कुल देय शुल्क:* ${fmt(totalAmount)}\n`) +
        `✅ *जमा की गई राशि:* ${fmt(paidAmount)}\n` +
        `⚠️ *${balanceAmount < 0 ? 'अग्रिम जमा राशि' : 'शेष बकाया राशि'}:* ${balLine}\n` +
        (allocationsSummary ? `📋 *शामिल माह/अवधि:* ${allocationsSummary}\n` : '') +
        `💳 *भुगतान माध्यम:* ${paymentMode}\n` +
        `✍️ *प्राप्तकर्ता:* ${receiver}\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
        `_धन्यवाद! शुल्क जमा की आधिकारिक डिजिटल रसीद।_`;

    const encoded = encodeURIComponent(message);
    const waUrl = parentMobile.length >= 10
      ? `https://wa.me/91${parentMobile.slice(-10)}?text=${encoded}`
      : `https://wa.me/?text=${encoded}`;
    window.open(waUrl, '_blank');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-5 bg-slate-950/80 backdrop-blur-sm overflow-y-auto animate-fadeIn">
      {/* Printable Receipt Container */}
      <div className="relative w-full max-w-2xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden my-auto max-h-[92vh] flex flex-col">
        {/* Top Control Bar (Hidden on print) */}
        <div className="print:hidden bg-gradient-to-r from-[#0c2340] via-[#10316b] to-[#0c2340] px-5 py-3.5 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center font-black text-sm shadow-md">
              <i className="fa-solid fa-receipt"></i>
            </span>
            <div>
              <h3 className="font-extrabold text-sm sm:text-base text-amber-300">
                {bi('Official Fee Receipt', 'आधिकारिक फीस रसीद')}
              </h3>
              <p className="text-[11px] text-blue-200">
                {bi('Receipt No:', 'रसीद क्रमांक:')} #{receiptNo} • {receiptDate}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="px-3.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs flex items-center gap-1.5 shadow-md cursor-pointer transition-transform active:scale-95"
            >
              <i className="fa-solid fa-print"></i>
              <span className="hidden sm:inline">{bi('Print / PDF', 'प्रिंट / PDF')}</span>
            </button>
            <button
              type="button"
              onClick={handleWhatsAppShare}
              className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs flex items-center gap-1.5 shadow-md cursor-pointer transition-transform active:scale-95"
            >
              <i className="fa-brands fa-whatsapp text-sm"></i>
              <span className="hidden sm:inline">{bi('Share', 'शेयर')}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer transition-colors"
              title={bi('Close', 'बंद करें')}
            >
              ✕
            </button>
          </div>
        </div>

        {/* The Official Receipt Body (Print Target) */}
        <div id="school-official-receipt-print-area" className="p-6 sm:p-8 bg-white text-slate-900 font-sans relative flex-1 overflow-y-auto">
          {/* Subtle Watermark Stamp */}
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none opacity-4 select-none">
            <div className="text-center transform -rotate-12 border-8 border-slate-900 rounded-3xl p-8">
              <span className="text-6xl sm:text-7xl font-black tracking-widest block">{watermarkShort}</span>
              <span className="text-2xl font-bold tracking-wider uppercase block">
                {bi('PAID & VERIFIED', 'भुगतान सत्यापित')}
              </span>
            </div>
          </div>

          {/* School Header */}
          <div className="text-center pb-5 border-b-2 border-slate-900">
            <div className="inline-block p-1 bg-amber-400 rounded-2xl mb-2 shadow-xs">
              <div className="w-12 h-12 bg-[#0c2340] rounded-xl flex items-center justify-center text-amber-300 font-black text-xl border border-amber-300">
                <i className="fa-solid fa-graduation-cap"></i>
              </div>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black text-[#0c2340] tracking-tight uppercase">
              {schoolName}
            </h1>
            <p className="text-xs sm:text-sm font-semibold text-slate-600 mt-0.5">
              {bi('Knowledge • Discipline • Character Building', 'ज्ञान • अनुशासन • चरित्र निर्माण')}
            </p>
            <div className="mt-2 inline-flex items-center gap-2 px-3 py-1 bg-slate-100 rounded-full text-[11px] font-bold text-slate-700 border border-slate-300">
              <span>{bi('STUDENT FEE RECEIPT', 'आधिकारिक छात्र फीस रसीद')}</span>
            </div>
          </div>

          {/* Receipt Meta & Student Info Grid */}
          <div className="mt-5 grid grid-cols-2 gap-4 text-xs">
            <div className="space-y-1.5">
              <div>
                <span className="text-slate-500 font-medium">{bi('Receipt No:', 'रसीद सं.:')}</span>{' '}
                <strong className="font-mono text-blue-900 font-bold">#{receiptNo}</strong>
              </div>
              <div>
                <span className="text-slate-500 font-medium">{bi('Date:', 'दिनांक:')}</span>{' '}
                <strong className="text-slate-900">{receiptDate}</strong>
              </div>
              <div>
                <span className="text-slate-500 font-medium">{bi('Payment Mode:', 'भुगतान माध्यम:')}</span>{' '}
                <span className="px-2 py-0.5 rounded bg-slate-100 font-bold text-slate-800 border border-slate-300">
                  {paymentMode}
                </span>
              </div>
            </div>

            <div className="space-y-1.5 text-right sm:text-left">
              <div>
                <span className="text-slate-500 font-medium">{bi('Student:', 'छात्र का नाम:')}</span>{' '}
                <strong className="text-slate-900 text-sm font-black">{student.Student_Name}</strong>
              </div>
              <div>
                <span className="text-slate-500 font-medium">{bi('Class:', 'कक्षा:')}</span>{' '}
                <strong className="text-blue-900 font-bold">{student.Class}</strong>
                {student.Roll_Number && (
                  <span className="text-slate-600 ml-1">
                    • {bi('Roll No:', 'रोल नं:')} <strong>{student.Roll_Number}</strong>
                  </span>
                )}
              </div>
              <div>
                <span className="text-slate-500 font-medium">{bi('Student ID:', 'छात्र आईडी:')}</span>{' '}
                <strong className="font-mono text-slate-800">{student.Student_ID}</strong>
                {student.Admission_Number && (
                  <span className="text-slate-600 ml-1">
                    • {bi('Adm No:', 'प्रवेश सं.:')} <strong>{student.Admission_Number}</strong>
                  </span>
                )}
              </div>
              <div>
                <span className="text-slate-500 font-medium">{bi("Father's Name:", 'पिता का नाम:')}</span>{' '}
                <strong className="text-slate-800">{student.Father_Name || '—'}</strong>
              </div>
            </div>
          </div>

          {/* 100% Fee Waiver Ribbon / Badge */}
          {isFree && (
            <div className="mt-4 p-2.5 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs font-bold flex items-center justify-between">
              <span className="flex items-center gap-2">
                <i className="fa-solid fa-graduation-cap text-emerald-600"></i>
                <span>{bi('100% FEE WAIVED - CONCESSION APPROVED', '100% शुल्क माफी - स्वीकृत छूट')}</span>
              </span>
              <span className="text-[10px] bg-emerald-200 px-2 py-0.5 rounded text-emerald-950 font-black">
                {bi('FREE STUDENT', 'निःशुल्क छात्र')}
              </span>
            </div>
          )}

          {/* Breakdown Table */}
          <div className="mt-5 border border-slate-300 rounded-2xl overflow-hidden shadow-2xs">
            <table className="w-full text-xs text-left">
              <thead className="bg-[#0c2340] text-white">
                <tr>
                  <th className="p-3 font-bold">{bi('S.No.', 'क्र.')}</th>
                  <th className="p-3 font-bold">{bi('Fee Description', 'शुल्क विवरण')}</th>
                  <th className="p-3 font-bold">{bi('Period', 'अवधि')}</th>
                  <th className="p-3 font-bold text-right">{bi('Total', 'कुल शुल्क')}</th>
                  <th className="p-3 font-bold text-right">{bi('Paid', 'जमा राशि')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                <tr className="bg-white">
                  <td className="p-3 font-medium text-slate-600">1.</td>
                  <td className="p-3 font-bold text-slate-900">
                    <div>{feeHead}</div>
                    {allocationsSummary && (
                      <div className="text-[11px] text-blue-900 font-semibold mt-1 bg-blue-50/80 p-1.5 rounded border border-blue-200">
                        <span className="font-bold">{bi('Allocation Details: ', 'आवंटन विवरण: ')}</span>
                        {allocationsSummary}
                      </div>
                    )}
                  </td>
                  <td className="p-3 text-slate-600">
                    {feeRecord.Month || bi('Current Academic Session', 'वर्तमान शैक्षणिक सत्र')}
                  </td>
                  <td className="p-3 text-right font-medium text-slate-700">
                    ₹{totalAmount.toLocaleString('en-IN')}
                  </td>
                  <td className="p-3 text-right font-black text-emerald-800 text-sm">
                    ₹{paidAmount.toLocaleString('en-IN')}
                  </td>
                </tr>
              </tbody>
              <tfoot className="bg-slate-50 divide-y divide-slate-200 font-bold">
                {discountAmount > 0 && (
                  <>
                    <tr>
                      <td colSpan={4} className="p-2 text-right text-slate-600">
                        {bi('Standard Amount:', 'मानक शुल्क:')}
                      </td>
                      <td className="p-2 text-right text-slate-800">
                        ₹{totalAmount.toLocaleString('en-IN')}
                      </td>
                    </tr>
                    <tr>
                      <td colSpan={4} className="p-2 text-right text-amber-800">
                        {bi('Discount / Concession:', 'विशेष छूट / रियायत:')}
                      </td>
                      <td className="p-2 text-right text-amber-800 font-bold">
                        -₹{discountAmount.toLocaleString('en-IN')}
                      </td>
                    </tr>
                    <tr>
                      <td colSpan={4} className="p-2 text-right text-blue-900 font-extrabold">
                        {bi('Net Payable Amount:', 'शुद्ध देय राशि:')}
                      </td>
                      <td className="p-2 text-right text-blue-950 font-extrabold">
                        ₹{netPayable.toLocaleString('en-IN')}
                      </td>
                    </tr>
                  </>
                )}
                <tr>
                  <td colSpan={4} className="p-2.5 text-right text-slate-700">
                    {bi('Total Amount Paid:', 'जमा की गई राशि:')}
                  </td>
                  <td className="p-2.5 text-right text-emerald-900 font-black text-base">
                    ₹{paidAmount.toLocaleString('en-IN')}
                  </td>
                </tr>
                <tr>
                  <td colSpan={4} className="p-2.5 text-right text-slate-700">
                    {balanceAmount < 0
                      ? bi('Advance Paid Balance:', 'अग्रिम जमा राशि:')
                      : bi('Remaining Due Balance:', 'शेष बकाया राशि:')}
                  </td>
                  <td className={`p-2.5 text-right font-black text-sm ${balanceAmount < 0 ? 'text-purple-700' : balanceAmount > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                    {balanceAmount < 0
                      ? `-₹${Math.abs(balanceAmount).toLocaleString('en-IN')}`
                      : `₹${balanceAmount.toLocaleString('en-IN')}`}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Amount In Words */}
          <div className="mt-4 p-3 bg-amber-50/80 rounded-xl border border-amber-200 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <span className="font-bold text-amber-900">{bi('Amount in words: ', 'शब्दों में: ')}</span>
              <span className="italic font-semibold">{amountInWords}</span>
            </div>
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-600 text-white font-extrabold text-[10px] uppercase shrink-0 self-start sm:self-auto">
              ✓ {bi('PAID', 'शुल्क प्राप्त')}
            </span>
          </div>

          {/* Footer & Signature Box */}
          <div className="mt-8 pt-6 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-6 text-xs text-slate-600">
            <div className="space-y-1 text-center sm:text-left">
              <p className="font-semibold text-slate-800">
                {bi('Received By:', 'प्राप्तकर्ता:')} <span className="font-bold text-blue-900">{receiver}</span>
              </p>
              <p className="text-[10px] text-slate-500">
                {bi(
                  'This is a computer-generated receipt. Contact the school office for any queries.',
                  'यह एक कम्प्यूटरीकृत रसीद है। किसी भी प्रश्न के लिए स्कूल कार्यालय से संपर्क करें।'
                )}
              </p>
            </div>

            <div className="text-center shrink-0">
              <div className="w-36 border-b border-dashed border-slate-400 mb-1"></div>
              <span className="font-bold text-[11px] text-slate-900 uppercase tracking-wider block">
                {bi('Authorized Signatory', 'अधिकृत हस्ताक्षर')}
              </span>
              <span className="text-[9px] text-slate-500 block">
                {bi('School Office Stamp', 'विद्यालय कार्यालय मुहर')}
              </span>
            </div>
          </div>
        </div>

        {/* Bottom Actions Bar (Hidden on print) */}
        <div className="print:hidden bg-slate-50 px-6 py-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-500 flex items-center gap-1.5">
            <i className="fa-solid fa-circle-info text-blue-900"></i>
            <span>
              {bi(
                'Use the Print button to print directly or save this receipt as a PDF.',
                'प्रिंट बटन से आप इस रसीद को सीधे प्रिंट या PDF में सेव कर सकते हैं।'
              )}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleWhatsAppShare}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <i className="fa-brands fa-whatsapp text-sm"></i>
              <span>{bi('Send on WhatsApp', 'WhatsApp पर भेजें')}</span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="px-4 py-2 bg-blue-900 hover:bg-blue-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <i className="fa-solid fa-print"></i>
              <span>{bi('Print / Save PDF', 'प्रिंट / PDF सेव करें')}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-xl text-xs font-bold cursor-pointer"
            >
              {bi('Close', 'बंद करें')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
