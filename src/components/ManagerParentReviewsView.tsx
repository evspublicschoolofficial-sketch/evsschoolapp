import React, { useEffect, useMemo, useState } from 'react';
import { Student } from '../types';
import {
  buildSocialMarketingCaption,
  buildWhatsappReviewInviteMessage,
  compressReviewPhoto,
  deleteParentReviewOnServer,
  downloadTestimonialPosterPng,
  generateTestimonialPosterDataUrl,
  loadGoogleReviewLink,
  ParentReviewRecord,
  PosterThemeId,
  REVIEW_CATEGORIES,
  ReviewSource,
  saveGoogleReviewLink,
  submitParentReviewToServer,
  updateParentReviewOnServer,
} from '../utils/parentReviewHelper';
import { useLanguage } from '../contexts/LanguageContext';

interface ManagerParentReviewsViewProps {
  reviews: ParentReviewRecord[];
  onReviewsChange: (updated: ParentReviewRecord[]) => void;
  onRefreshReviews: () => Promise<void>;
  students: Student[];
  getClassName: (raw?: string) => string;
  getStudentPhoto: (student: Student) => string | undefined;
}

type FilterMode = 'all' | 'pending' | 'approved' | 'featured' | 'marketing_ready';

export const ManagerParentReviewsView: React.FC<ManagerParentReviewsViewProps> = ({
  reviews,
  onReviewsChange,
  onRefreshReviews,
  students,
  getClassName,
  getStudentPhoto,
}) => {
  const { isEn } = useLanguage();
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedSurveyId, setExpandedSurveyId] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Manual / PTM / WhatsApp Review Modal
  const [addModalOpen, setAddModalOpen] = useState<boolean>(false);
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [manualParentName, setManualParentName] = useState<string>('');
  const [manualStudentName, setManualStudentName] = useState<string>('');
  const [manualClassName, setManualClassName] = useState<string>('');
  const [manualMobile, setManualMobile] = useState<string>('');
  const [manualRating, setManualRating] = useState<number>(5);
  const [manualCategory, setManualCategory] = useState<string>(REVIEW_CATEGORIES[0]);
  const [manualSource, setManualSource] = useState<ReviewSource>('whatsapp');
  const [manualText, setManualText] = useState<string>('');
  const [manualPhotoUrl, setManualPhotoUrl] = useState<string>('');
  const [manualConsent, setManualConsent] = useState<boolean>(true);
  const [manualSaving, setManualSaving] = useState<boolean>(false);

  // WhatsApp Invite & Google Maps Link Modal
  const [inviteModalOpen, setInviteModalOpen] = useState<boolean>(false);
  const [googleReviewLink, setGoogleReviewLink] = useState<string>(() => loadGoogleReviewLink());
  const [inviteSearch, setInviteSearch] = useState<string>('');
  const [inviteClassFilter, setInviteClassFilter] = useState<string>('all');

  // Marketing Poster Studio Modal
  const [posterReview, setPosterReview] = useState<ParentReviewRecord | null>(null);
  const [posterTheme, setPosterTheme] = useState<PosterThemeId>('royal_navy');
  const [posterHeadline, setPosterHeadline] = useState<string>(
    isEn ? 'Trusted Parent Message' : 'अभिभावक विश्वास संदेश'
  );
  const [posterBanner, setPosterBanner] = useState<string>(
    isEn
      ? 'Admissions Open 2026–27 · Play Group to 8th'
      : 'प्रवेश प्रारंभ 2026–27 · Play Group से 8th तक'
  );
  const [posterSchoolPhone, setPosterSchoolPhone] = useState<string>('');
  const [posterPreviewUrl, setPosterPreviewUrl] = useState<string>('');
  const [generatingPoster, setGeneratingPoster] = useState<boolean>(false);
  const [captionCopied, setCaptionCopied] = useState<boolean>(false);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3500);
  };

  const stats = useMemo(() => {
    const total = reviews.length;
    const pending = reviews.filter((r) => r.status === 'pending').length;
    const approved = reviews.filter((r) => r.status === 'approved').length;
    const marketingReady = reviews.filter(
      (r) => r.status === 'approved' && r.marketingConsent
    ).length;
    const avg =
      total > 0
        ? (reviews.reduce((sum, r) => sum + (Number(r.rating) || 5), 0) / total).toFixed(1)
        : '5.0';
    const surveyReviews = reviews.filter((r) => typeof r.satisfactionPct === 'number' && (r.totalQuestions || 0) > 0);
    const avgSatisfaction =
      surveyReviews.length > 0
        ? Math.round(
            surveyReviews.reduce((sum, r) => sum + (Number(r.satisfactionPct) || 0), 0) / surveyReviews.length
          )
        : null;
    return { total, pending, approved, marketingReady, avg, avgSatisfaction, surveyCount: surveyReviews.length };
  }, [reviews]);

  const filteredReviews = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return reviews.filter((r) => {
      if (filterMode === 'pending' && r.status !== 'pending') return false;
      if (filterMode === 'approved' && r.status !== 'approved') return false;
      if (filterMode === 'featured' && !r.featured) return false;
      if (filterMode === 'marketing_ready' && !(r.status === 'approved' && r.marketingConsent)) {
        return false;
      }
      if (!q) return true;
      return (
        r.parentName.toLowerCase().includes(q) ||
        r.studentName.toLowerCase().includes(q) ||
        r.className.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        r.reviewText.toLowerCase().includes(q)
      );
    });
  }, [reviews, filterMode, searchTerm]);

  const findStudentFallbackPhoto = (rev: ParentReviewRecord): string | undefined => {
    if (!rev.studentId) return undefined;
    const match = students.find(
      (s) => String(s.Student_ID || '').trim().toLowerCase() === rev.studentId.trim().toLowerCase()
    );
    return match ? getStudentPhoto(match) : undefined;
  };

  useEffect(() => {
    if (!posterReview) {
      setPosterPreviewUrl('');
      return;
    }
    let cancelled = false;
    setGeneratingPoster(true);
    generateTestimonialPosterDataUrl(posterReview, {
      theme: posterTheme,
      headline: posterHeadline,
      admissionBanner: posterBanner,
      schoolPhone: posterSchoolPhone,
      studentPhotoFallback: findStudentFallbackPhoto(posterReview),
    })
      .then((url) => {
        if (!cancelled) setPosterPreviewUrl(url);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setGeneratingPoster(false);
      });
    return () => {
      cancelled = true;
    };
  }, [posterReview, posterTheme, posterHeadline, posterBanner, posterSchoolPhone]);

  const handleStatusPatch = async (
    rev: ParentReviewRecord,
    patch: Partial<Pick<ParentReviewRecord, 'status' | 'featured' | 'marketingConsent'>>,
    feedbackText: string
  ) => {
    setBusyId(rev.id);
    try {
      const res = await updateParentReviewOnServer(rev, patch);
      onReviewsChange(res.reviews);
      showToast(feedbackText + (res.sheetSynced ? (isEn ? ' (Sheet Synced)' : ' (शीट सिंक हो गई)') : ''));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (rev: ParentReviewRecord) => {
    setBusyId(rev.id);
    try {
      const res = await deleteParentReviewOnServer(rev.id);
      onReviewsChange(res.reviews);
      showToast(isEn ? 'Review deleted.' : 'रिव्यू हटा दिया गया।');
    } finally {
      setBusyId(null);
    }
  };

  const handleStudentPick = (sid: string) => {
    setSelectedStudentId(sid);
    const st = students.find((s) => String(s.Student_ID) === sid);
    if (st) {
      setManualStudentName(st.Student_Name || '');
      setManualClassName(getClassName(st.Class));
      setManualParentName(st.Father_Name ? (isEn ? `Mr. ${st.Father_Name}` : `श्री ${st.Father_Name}`) : '');
      setManualMobile(String(st.Parent_Mobile || ''));
    }
  };

  const handleManualSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualParentName.trim() || !manualText.trim()) return;
    setManualSaving(true);
    try {
      const selectedStudent = students.find((s) => String(s.Student_ID) === selectedStudentId);
      const res = await submitParentReviewToServer({
        studentId: selectedStudentId || '',
        studentName: manualStudentName.trim(),
        className: manualClassName.trim(),
        parentName: manualParentName.trim(),
        fatherName: selectedStudent?.Father_Name || manualParentName.trim(),
        parentMobile: manualMobile.trim(),
        rating: manualRating,
        category: manualCategory,
        reviewText: manualText.trim(),
        photoUrl: manualPhotoUrl,
        marketingConsent: manualConsent,
        status: 'approved',
        featured: false,
        source: manualSource,
      });
      onReviewsChange(res.reviews);
      setAddModalOpen(false);
      setSelectedStudentId('');
      setManualParentName('');
      setManualStudentName('');
      setManualClassName('');
      setManualMobile('');
      setManualText('');
      setManualPhotoUrl('');
      showToast(
        res.sheetSynced
          ? (isEn
              ? 'Review added and saved to Google Sheet (Parent_Reviews).'
              : 'रिव्यू जोड़ा गया व Google Sheet (Parent_Reviews) में सेव हुआ!')
          : (isEn
              ? 'Review added successfully.'
              : 'रिव्यू सफलतापूर्वक जोड़ दिया गया!')
      );
    } finally {
      setManualSaving(false);
    }
  };

  const inviteStudentsList = useMemo(() => {
    const q = inviteSearch.trim().toLowerCase();
    return students
      .filter((s) => {
        const mob = String(s.Parent_Mobile || '').replace(/\D/g, '');
        if (mob.length < 10) return false;
        if (inviteClassFilter !== 'all' && getClassName(s.Class) !== inviteClassFilter) return false;
        if (!q) return true;
        return (
          String(s.Student_Name || '').toLowerCase().includes(q) ||
          String(s.Father_Name || '').toLowerCase().includes(q) ||
          mob.includes(q)
        );
      })
      .slice(0, 40);
  }, [students, inviteSearch, inviteClassFilter, getClassName]);

  const classOptions = useMemo(() => {
    const set = new Set<string>();
    students.forEach((s) => {
      const c = getClassName(s.Class);
      if (c) set.add(c);
    });
    return Array.from(set);
  }, [students, getClassName]);

  const handleOpenWhatsAppInvite = (st?: Student) => {
    const msg = buildWhatsappReviewInviteMessage(
      st?.Father_Name ? (isEn ? `Mr. ${st.Father_Name}` : `श्री ${st.Father_Name}`) : undefined,
      st?.Student_Name,
      googleReviewLink
    );
    const digits = String(st?.Parent_Mobile || '').replace(/\D/g, '').slice(-10);
    const url = digits
      ? `https://wa.me/91${digits}?text=${encodeURIComponent(msg)}`
      : `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="space-y-5">
      {/* Top Action Header */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h3 className="text-lg sm:text-xl font-black text-[#0c2340] flex items-center gap-2">
            <i className="fa-solid fa-bullhorn text-amber-500"></i>
            <span>{isEn ? 'Parent Reviews & Admission Marketing Studio' : 'पैरेंट रिव्यू व एडमिशन मार्केटिंग स्टूडियो'}</span>
          </h3>
          <p className="text-xs text-slate-600 mt-1">
            {isEn
              ? 'Approve parent feedback, add WhatsApp/PTM reviews, and download admission posters (PNG) in one click.'
              : 'अभिभावकों से प्राप्त अनुभवों को मंज़ूरी दें, WhatsApp/PTM रिव्यू जोड़ें और 1-क्लिक में एडमिशन पोस्टर (PNG) डाउनलोड करें।'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={async () => {
              setRefreshing(true);
              await onRefreshReviews();
              setRefreshing(false);
              showToast(isEn ? 'Parent_Reviews data synced.' : 'Parent_Reviews डेटा सिंक हो गया।');
            }}
            disabled={refreshing}
            className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <i className={`fa-solid fa-arrows-rotate ${refreshing ? 'fa-spin' : ''}`}></i>
            <span>{isEn ? 'Sync' : 'सिंक करें'}</span>
          </button>

          <button
            type="button"
            onClick={() => setInviteModalOpen(true)}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <i className="fa-brands fa-whatsapp text-sm"></i>
            <span>{isEn ? 'Request Review on WhatsApp' : 'WhatsApp पर रिव्यू मांगें'}</span>
          </button>

          <button
            type="button"
            onClick={() => setAddModalOpen(true)}
            className="px-4 py-2 rounded-xl bg-[#0c2340] hover:bg-[#13315c] text-amber-300 text-xs font-black flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <i className="fa-solid fa-plus"></i>
            <span>{isEn ? 'Add Review (PTM / WhatsApp)' : 'नया रिव्यू जोड़ें (PTM / WhatsApp)'}</span>
          </button>
        </div>
      </div>

      {toastMsg && (
        <div className="px-4 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex items-center gap-2">
          <i className="fa-solid fa-circle-check text-emerald-600"></i>
          <span>{toastMsg}</span>
        </div>
      )}

      {/* 4-Metric KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
            {isEn ? 'Total Reviews' : 'कुल समीक्षाएं'}
          </div>
          <div className="text-2xl font-black text-[#0c2340] mt-1 tabular-nums">{stats.total}</div>
          <div className="text-xs text-slate-500 mt-0.5">
            {isEn ? 'Parent_Reviews Sheet' : 'Parent_Reviews शीट'}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
            {isEn ? 'Average Rating' : 'औसत रेटिंग'}
          </div>
          <div className="text-2xl font-black text-amber-600 mt-1 tabular-nums">
            {stats.avg} ★
          </div>
          <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {stats.avgSatisfaction !== null
              ? (isEn
                  ? `${stats.avgSatisfaction}% satisfied · ${stats.surveyCount} surveys`
                  : `${stats.avgSatisfaction}% संतुष्ट · ${stats.surveyCount} सर्वे`)
              : (isEn ? 'Parent score out of 5.0' : '5.0 में से अभिभावक स्कोर')}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
            {isEn ? 'Marketing Ready' : 'मार्केटिंग तैयार'}
          </div>
          <div className="text-2xl font-black text-emerald-700 mt-1 tabular-nums">{stats.marketingReady}</div>
          <div className="text-xs text-slate-500 mt-0.5">
            {isEn ? 'Approved + Consent' : 'स्वीकृत + प्रचार सहमति'}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
            {isEn ? 'Pending Approval' : 'लंबित मंज़ूरी'}
          </div>
          <div className="text-2xl font-black text-rose-700 mt-1 tabular-nums">{stats.pending}</div>
          <div className="text-xs text-slate-500 mt-0.5">
            {isEn ? 'Awaiting review' : 'मंज़ूरी की प्रतीक्षा'}
          </div>
        </div>
      </div>

      {/* Filter Tabs + Search */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: isEn ? `All (${reviews.length})` : `सभी (${reviews.length})` },
              { id: 'pending', label: isEn ? `Pending (${stats.pending})` : `लंबित (${stats.pending})` },
              { id: 'approved', label: isEn ? `Approved (${stats.approved})` : `स्वीकृत (${stats.approved})` },
              { id: 'featured', label: isEn ? 'Featured' : 'फ़ीचर्ड' },
              { id: 'marketing_ready', label: isEn ? `Marketing Ready (${stats.marketingReady})` : `मार्केटिंग रेडी (${stats.marketingReady})` },
            ] as Array<{ id: FilterMode; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterMode(tab.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filterMode === tab.id
                  ? 'bg-[#0c2340] text-amber-300'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <i className="fa-solid fa-magnifying-glass text-slate-400 text-xs absolute left-3 top-1/2 -translate-y-1/2"></i>
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder={isEn ? 'Search parent, student, or keyword...' : 'अभिभावक, छात्र या शब्द खोजें...'}
            className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 text-xs focus:border-[#0c2340] focus:outline-none"
          />
        </div>
      </div>

      {/* Reviews List */}
      {filteredReviews.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-3">
          <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center text-2xl mx-auto">
            <i className="fa-solid fa-comments"></i>
          </div>
          <h4 className="text-base font-black text-slate-900">
            {isEn ? 'No parent reviews available yet' : 'अभी कोई अभिभावक समीक्षा उपलब्ध नहीं है'}
          </h4>
          <p className="text-xs text-slate-600 max-w-md mx-auto leading-relaxed">
            {isEn
              ? 'Send a WhatsApp invite to parents, or record reviews received during PTM / WhatsApp chats using "Add Review".'
              : 'अभिभावकों को WhatsApp पर आमंत्रण भेजें या PTM / WhatsApp चैट पर मिले रिव्यू को सीधे "नया रिव्यू जोड़ें" बटन से यहाँ दर्ज करें।'}
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => setInviteModalOpen(true)}
              className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-extrabold cursor-pointer whitespace-nowrap shrink-0"
            >
              {isEn ? 'Send WhatsApp Invite' : 'WhatsApp आमंत्रण भेजें'}
            </button>
            <button
              type="button"
              onClick={() => setAddModalOpen(true)}
              className="px-4 py-2 rounded-xl bg-[#0c2340] text-amber-300 text-xs font-extrabold cursor-pointer whitespace-nowrap shrink-0"
            >
              {isEn ? 'Add PTM / WhatsApp Review' : 'PTM / WhatsApp रिव्यू जोड़ें'}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {filteredReviews.map((rev) => {
            const fallbackPhoto = findStudentFallbackPhoto(rev);
            const displayPhoto = rev.photoUrl || fallbackPhoto;
            const isBusy = busyId === rev.id;
            const sourceLabel =
              rev.source === 'whatsapp'
                ? 'WhatsApp'
                : rev.source === 'ptm'
                ? 'PTM'
                : rev.source === 'manual'
                ? (isEn ? 'Manual' : 'मैन्युअल')
                : (isEn ? 'Parent App' : 'पेरेंट ऐप');

            return (
              <div
                key={rev.id}
                className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  {/* Top metadata row without pill clutter */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {displayPhoto ? (
                        <img
                          src={displayPhoto}
                          alt={rev.parentName}
                          referrerPolicy="no-referrer"
                          className="w-11 h-11 rounded-xl object-cover border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="w-11 h-11 rounded-xl bg-[#0c2340] text-amber-300 font-black text-sm flex items-center justify-center shrink-0">
                          {(rev.parentName || rev.studentName || 'EV').slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <h5 className="text-sm font-black text-slate-900 truncate">
                          {rev.parentName || (rev.fatherName ? (isEn ? `Mr. ${rev.fatherName}` : `श्री ${rev.fatherName}`) : (isEn ? 'Parent' : 'अभिभावक'))}
                        </h5>
                        <p className="text-xs text-slate-500 truncate">
                          {[rev.studentName, rev.className, sourceLabel].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-amber-500 text-sm font-black tabular-nums">
                        {'★'.repeat(rev.rating)}
                        <span className="text-slate-200">{'★'.repeat(5 - rev.rating)}</span>
                      </div>
                      <div
                        className={`text-[11px] font-black mt-0.5 ${
                          rev.status === 'approved'
                            ? 'text-emerald-700'
                            : rev.status === 'hidden'
                            ? 'text-slate-500'
                            : 'text-amber-700'
                        }`}
                      >
                        {rev.status === 'approved'
                          ? rev.featured
                            ? (isEn ? '★ Featured & Approved' : '★ फ़ीचर्ड व स्वीकृत')
                            : (isEn ? 'Approved' : 'स्वीकृत')
                          : rev.status === 'hidden'
                          ? (isEn ? 'Hidden' : 'छिपाया गया')
                          : (isEn ? 'Pending' : 'लंबित')}
                      </div>
                    </div>
                  </div>

                  {/* Quote */}
                  <p className="text-sm text-slate-800 leading-relaxed bg-slate-50 rounded-xl p-3 border border-slate-100">
                    “{rev.reviewText}”
                  </p>

                  {/* Yes/No + Star Survey Breakdown (if captured) */}
                  {Array.isArray(rev.surveyAnswers) && rev.surveyAnswers.length > 0 && (
                    <div className="border border-slate-200 rounded-xl p-3 bg-white space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="font-bold text-slate-800 tabular-nums">
                          {isEn ? 'Survey Score:' : 'सर्वे स्कोर:'}{' '}
                          <span className="text-emerald-700">
                            {rev.yesCount ?? 0}/{rev.totalQuestions ?? rev.surveyAnswers.length} {isEn ? 'Yes' : 'हाँ'}
                          </span>
                          <span aria-hidden="true"> · </span>
                          <span className="text-[#0c2340]">
                            {rev.satisfactionPct ?? 100}% {isEn ? 'satisfied' : 'संतुष्ट'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setExpandedSurveyId(expandedSurveyId === rev.id ? null : rev.id)}
                          className="text-xs font-bold text-blue-800 hover:text-blue-950 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          {expandedSurveyId === rev.id
                            ? (isEn ? 'Hide Details ▲' : 'विवरण छुपाएं ▲')
                            : (isEn ? 'View Q&A Details ▼' : 'सवाल-जवाब विवरण देखें ▼')}
                        </button>
                      </div>

                      {expandedSurveyId === rev.id && (
                        <div className="divide-y divide-slate-100 pt-1 border-t border-slate-100">
                          {rev.surveyAnswers.map((ans) => (
                            <div
                              key={ans.questionId}
                              className="py-1.5 flex items-center justify-between gap-2 text-xs"
                            >
                              <span className="text-slate-700 font-semibold truncate">
                                {ans.topic}
                              </span>
                              <div className="flex items-center gap-2.5 shrink-0 tabular-nums">
                                <span
                                  className={`font-extrabold ${
                                    ans.yesNo === 'yes' ? 'text-emerald-700' : 'text-rose-700'
                                  }`}
                                >
                                  {ans.yesNo === 'yes'
                                    ? (isEn ? 'Yes' : 'हाँ')
                                    : (isEn ? 'No' : 'नहीं')}
                                </span>
                                <span className="text-amber-500 font-black">
                                  {'★'.repeat(Math.min(5, Math.max(1, ans.stars || 5)))}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Category & Consent Status */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                    <span>
                      {isEn ? 'Category:' : 'श्रेणी:'} <strong className="text-slate-800">{rev.category}</strong>
                    </span>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        handleStatusPatch(
                          rev,
                          { marketingConsent: !rev.marketingConsent },
                          !rev.marketingConsent
                            ? (isEn ? 'Marketing consent enabled' : 'मार्केटिंग सहमति चालू की गई')
                            : (isEn ? 'Marketing consent turned off' : 'मार्केटिंग सहमति बंद की गई')
                        )
                      }
                      className={`text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 ${
                        rev.marketingConsent ? 'text-emerald-700' : 'text-amber-700'
                      }`}
                    >
                      {rev.marketingConsent
                        ? (isEn ? 'Marketing Consent Given' : 'प्रचार सहमति प्राप्त')
                        : (isEn ? 'No Marketing Consent' : 'प्रचार सहमति नहीं')}
                    </button>
                  </div>
                </div>

                {/* Actions Row */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {rev.status !== 'approved' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          handleStatusPatch(
                            rev,
                            { status: 'approved' },
                            isEn ? 'Review approved' : 'समीक्षा स्वीकृत हुई'
                          )
                        }
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {isEn ? 'Approve' : 'स्वीकृत करें'}
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        handleStatusPatch(
                          rev,
                          { featured: !rev.featured, status: !rev.featured ? 'approved' : rev.status },
                          !rev.featured
                            ? (isEn ? 'Review marked Featured' : 'समीक्षा फ़ीचर्ड की गई')
                            : (isEn ? 'Removed from Featured' : 'फ़ीचर्ड से हटाया गया')
                        )
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border whitespace-nowrap shrink-0 cursor-pointer ${
                        rev.featured
                          ? 'bg-amber-50 border-amber-300 text-amber-900'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {rev.featured
                        ? (isEn ? '★ Featured' : '★ फ़ीचर्ड')
                        : (isEn ? '☆ Feature' : '☆ फ़ीचर करें')}
                    </button>

                    {rev.status !== 'hidden' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          handleStatusPatch(
                            rev,
                            { status: 'hidden', featured: false },
                            isEn ? 'Review hidden' : 'समीक्षा छिपाई गई'
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {isEn ? 'Hide' : 'छिपाएं'}
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDelete(rev)}
                      className="px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold whitespace-nowrap shrink-0 cursor-pointer"
                      title={isEn ? 'Delete Review' : 'रिव्यू हटाएं'}
                    >
                      <i className="fa-solid fa-trash-can"></i>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setPosterReview(rev)}
                    className="px-3.5 py-1.5 rounded-xl bg-[#0c2340] hover:bg-[#13315c] text-amber-300 text-xs font-black flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <i className="fa-solid fa-image"></i>
                    <span>{isEn ? 'Create Poster (PNG)' : 'पोस्टर बनाएं (PNG)'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* MODAL 1: ADD PTM / WHATSAPP / MANUAL REVIEW */}
      {addModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-xl w-full max-h-[90vh] overflow-y-auto border border-slate-200 shadow-2xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h4 className="text-base font-black text-[#0c2340]">
                {isEn
                  ? 'Add Parent Review from WhatsApp / PTM'
                  : 'WhatsApp / PTM से मिला अभिभावक रिव्यू जोड़ें'}
              </h4>
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer"
                aria-label={isEn ? 'Close' : 'बंद करें'}
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <form onSubmit={handleManualSave} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {isEn
                    ? 'Select Student (Optional — auto-fills details)'
                    : 'छात्र चुनें (वैकल्पिक — विवरण अपने-आप भर जाएगा)'}
                </label>
                <select
                  value={selectedStudentId}
                  onChange={(e) => handleStudentPick(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold bg-white"
                >
                  <option value="">
                    {isEn ? '-- Enter manually or select a student --' : '-- मैन्युअल दर्ज करें या छात्र चुनें --'}
                  </option>
                  {students.map((st) => (
                    <option key={st.Student_ID} value={st.Student_ID}>
                      {st.Student_Name} ({getClassName(st.Class)}) — {st.Father_Name || st.Student_ID}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isEn ? 'Parent Name *' : 'अभिभावक का नाम *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={manualParentName}
                    onChange={(e) => setManualParentName(e.target.value)}
                    placeholder={isEn ? 'e.g. Mr. Rakesh Kumar' : 'उदा. श्री राकेश कुमार'}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isEn ? 'Student Name' : 'छात्र का नाम'}
                  </label>
                  <input
                    type="text"
                    value={manualStudentName}
                    onChange={(e) => setManualStudentName(e.target.value)}
                    placeholder={isEn ? 'e.g. Aarav Sharma' : 'उदा. आरव शर्मा'}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isEn ? 'Class' : 'कक्षा'}
                  </label>
                  <input
                    type="text"
                    value={manualClassName}
                    onChange={(e) => setManualClassName(e.target.value)}
                    placeholder={isEn ? 'e.g. Class 4th' : 'उदा. कक्षा 4'}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isEn ? 'Source' : 'स्रोत'}
                  </label>
                  <select
                    value={manualSource}
                    onChange={(e) => setManualSource(e.target.value as ReviewSource)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold bg-white"
                  >
                    <option value="whatsapp">{isEn ? 'WhatsApp Message' : 'WhatsApp संदेश'}</option>
                    <option value="ptm">{isEn ? 'PTM Meeting Feedback' : 'PTM मीटिंग फीडबैक'}</option>
                    <option value="manual">{isEn ? 'Offline / Written' : 'ऑफलाइन / लिखित'}</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isEn ? 'Rating' : 'रेटिंग'}
                  </label>
                  <div className="flex items-center gap-1">
                    {[1, 2, 3, 4, 5].map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setManualRating(st)}
                        className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center cursor-pointer"
                      >
                        <i className={`fa-solid fa-star text-sm ${st <= manualRating ? 'text-amber-400' : 'text-slate-200'}`}></i>
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isEn ? 'Main Topic' : 'मुख्य विषय'}
                  </label>
                  <select
                    value={manualCategory}
                    onChange={(e) => setManualCategory(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold bg-white"
                  >
                    {REVIEW_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {isEn ? 'Parent Message / Review *' : 'अभिभावक का संदेश / रिव्यू *'}
                </label>
                <textarea
                  rows={3}
                  required
                  value={manualText}
                  onChange={(e) => setManualText(e.target.value)}
                  placeholder={isEn ? 'Write what the parent shared about the school on WhatsApp or during PTM...' : 'WhatsApp या PTM में अभिभावक ने स्कूल के बारे में जो कहा वह यहाँ लिखें...'}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-bold text-slate-800 cursor-pointer flex items-center gap-2">
                  <i className="fa-solid fa-camera text-blue-900"></i>
                  <span>
                    {manualPhotoUrl
                      ? (isEn ? 'Photo selected' : 'फ़ोटो चुनी गई')
                      : (isEn ? 'Add Photo (Optional)' : 'फ़ोटो जोड़ें (वैकल्पिक)')}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const url = await compressReviewPhoto(f, 360, 0.72);
                      setManualPhotoUrl(url);
                    }}
                  />
                </label>

                <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={manualConsent}
                    onChange={(e) => setManualConsent(e.target.checked)}
                    className="w-4 h-4 accent-[#0c2340]"
                  />
                  <span>{isEn ? 'Marketing Consent Obtained' : 'प्रचार सहमति प्राप्त'}</span>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setAddModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  {isEn ? 'Cancel' : 'रद्द करें'}
                </button>
                <button
                  type="submit"
                  disabled={manualSaving}
                  className="px-5 py-2 rounded-xl bg-[#0c2340] text-amber-300 text-xs font-black cursor-pointer disabled:opacity-60"
                >
                  {manualSaving
                    ? (isEn ? 'Saving...' : 'सेव हो रहा है...')
                    : (isEn ? 'Approve & Save' : 'स्वीकृत कर सेव करें')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: WHATSAPP REVIEW INVITE BUILDER */}
      {inviteModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[90vh] flex flex-col border border-slate-200 shadow-2xl overflow-hidden">
            <div className="p-4 sm:p-5 bg-[#0c2340] text-white flex items-center justify-between">
              <div>
                <h4 className="text-sm sm:text-base font-black text-amber-300">
                  {isEn
                    ? 'Invite Parents to Leave a Review on WhatsApp'
                    : 'WhatsApp पर अभिभावकों से रिव्यू आमंत्रित करें'}
                </h4>
                <p className="text-[11px] text-blue-100">
                  {isEn
                    ? 'Send a ready 3-question feedback message and Google Maps review link in one click'
                    : '3 आसान सवालों वाला तैयार संदेश व Google Maps रिव्यू लिंक 1-क्लिक में भेजें'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInviteModalOpen(false)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
                aria-label={isEn ? 'Close' : 'बंद करें'}
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
              {/* Google Maps Review Link setting */}
              <div className="p-3.5 rounded-2xl bg-blue-50 border border-blue-200 space-y-2">
                <label className="block text-xs font-black text-blue-950">
                  {isEn
                    ? 'Google Maps Review Link (Optional — included in message & Parent App):'
                    : 'Google Maps रिव्यू लिंक (वैकल्पिक — मैसेज व पेरेंट ऐप में जुड़ जाएगा):'}
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="url"
                    value={googleReviewLink}
                    onChange={(e) => {
                      setGoogleReviewLink(e.target.value);
                      saveGoogleReviewLink(e.target.value);
                    }}
                    placeholder="https://g.page/r/..."
                    className="flex-1 min-w-[200px] rounded-xl border border-blue-200 bg-white px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => handleOpenWhatsAppInvite()}
                    className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {isEn ? 'Share to WhatsApp Group →' : 'WhatsApp ग्रुप में भेजें →'}
                  </button>
                </div>
              </div>

              {/* Filter Students */}
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={inviteSearch}
                  onChange={(e) => setInviteSearch(e.target.value)}
                  placeholder={isEn ? 'Search by student, father, or mobile...' : 'छात्र, पिता या मोबाइल से खोजें...'}
                  className="flex-1 min-w-[180px] rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
                <select
                  value={inviteClassFilter}
                  onChange={(e) => setInviteClassFilter(e.target.value)}
                  className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold bg-white"
                >
                  <option value="all">{isEn ? 'All Classes' : 'सभी कक्षाएं'}</option>
                  {classOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl max-h-72 overflow-y-auto">
                {inviteStudentsList.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    {isEn ? 'No students with a valid mobile number found.' : 'मोबाइल नंबर वाला कोई छात्र नहीं मिला।'}
                  </div>
                ) : (
                  inviteStudentsList.map((st) => (
                    <div
                      key={st.Student_ID}
                      className="p-3 flex items-center justify-between gap-3 hover:bg-slate-50"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-black text-slate-900 truncate">
                          {st.Student_Name} · {getClassName(st.Class)}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {st.Father_Name ? (isEn ? `Mr. ${st.Father_Name}` : `श्री ${st.Father_Name}`) : (isEn ? 'Parent' : 'अभिभावक')} · {st.Parent_Mobile}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleOpenWhatsAppInvite(st)}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <i className="fa-brands fa-whatsapp"></i>
                        <span>{isEn ? 'Send Invite' : 'आमंत्रण भेजें'}</span>
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: 1-CLICK MARKETING POSTER STUDIO (1080x1080 PNG) */}
      {posterReview && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <div className="bg-white rounded-3xl max-w-4xl w-full max-h-[92vh] flex flex-col border border-slate-200 shadow-2xl overflow-hidden">
            <div className="p-4 sm:p-5 bg-[#0c2340] text-white flex items-center justify-between shrink-0">
              <div>
                <h4 className="text-sm sm:text-base font-black text-amber-300 flex items-center gap-2">
                  <i className="fa-solid fa-wand-magic-sparkles"></i>
                  <span>
                    {isEn
                      ? 'Admission Marketing Poster Studio (1080×1080 HD PNG)'
                      : 'एडमिशन मार्केटिंग पोस्टर स्टूडियो (1080×1080 HD PNG)'}
                  </span>
                </h4>
                <p className="text-[11px] text-blue-100">
                  {isEn
                    ? 'Ready poster for WhatsApp Status, Facebook, Instagram, and print brochures'
                    : 'WhatsApp Status, Facebook, Instagram व प्रिंट ब्रोशर के लिए तैयार पोस्टर'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPosterReview(null)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
                aria-label={isEn ? 'Close' : 'बंद करें'}
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>

            <div className="p-4 sm:p-6 overflow-y-auto grid grid-cols-1 md:grid-cols-12 gap-6">
              {/* Live Poster Canvas Preview */}
              <div className="md:col-span-6 flex flex-col items-center justify-center bg-slate-100 rounded-2xl p-3 border border-slate-200">
                {posterPreviewUrl ? (
                  <img
                    src={posterPreviewUrl}
                    alt={isEn ? 'Testimonial Marketing Poster' : 'अभिभावक संदेश मार्केटिंग पोस्टर'}
                    className="w-full max-w-[380px] aspect-square rounded-xl shadow-lg border border-slate-300"
                  />
                ) : (
                  <div className="w-full max-w-[380px] aspect-square rounded-xl bg-slate-200 flex items-center justify-center text-xs font-bold text-slate-600">
                    {generatingPoster
                      ? (isEn ? 'Generating poster...' : 'पोस्टर तैयार हो रहा है...')
                      : (isEn ? 'Preview unavailable' : 'प्रीव्यू उपलब्ध नहीं')}
                  </div>
                )}
              </div>

              {/* Studio Controls & Share Actions */}
              <div className="md:col-span-6 space-y-4">
                <div>
                  <label className="block text-xs font-black text-slate-800 mb-1.5">
                    {isEn ? 'Select Poster Theme' : 'पोस्टर थीम चुनें'}
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPosterTheme('royal_navy')}
                      className={`p-2.5 rounded-xl border text-xs font-bold cursor-pointer ${
                        posterTheme === 'royal_navy'
                          ? 'bg-[#0c2340] text-amber-300 border-[#0c2340]'
                          : 'bg-white text-slate-800 border-slate-300'
                      }`}
                    >
                      {isEn ? 'Royal Navy & Gold' : 'रॉयल नेवी व गोल्ड'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPosterTheme('warm_editorial')}
                      className={`p-2.5 rounded-xl border text-xs font-bold cursor-pointer ${
                        posterTheme === 'warm_editorial'
                          ? 'bg-amber-100 text-[#0c2340] border-amber-500'
                          : 'bg-white text-slate-800 border-slate-300'
                      }`}
                    >
                      {isEn ? 'Warm Cream Editorial' : 'वॉर्म क्रीम एडिटोरियल'}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isEn ? 'Top Headline' : 'शीर्ष लेबल'}
                  </label>
                  <input
                    type="text"
                    value={posterHeadline}
                    onChange={(e) => setPosterHeadline(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isEn ? 'Bottom Banner (Admission CTA)' : 'नीचे की पट्टी (एडमिशन संदेश)'}
                  </label>
                  <input
                    type="text"
                    value={posterBanner}
                    onChange={(e) => setPosterBanner(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isEn
                      ? 'School Contact Number (Optional — shown on poster)'
                      : 'स्कूल संपर्क नंबर (वैकल्पिक — पोस्टर पर दिखेगा)'}
                  </label>
                  <input
                    type="text"
                    value={posterSchoolPhone}
                    onChange={(e) => setPosterSchoolPhone(e.target.value)}
                    placeholder={isEn ? 'e.g. 9897XXXXXX' : 'उदा. 9897XXXXXX'}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold"
                  />
                </div>

                {!posterReview.marketingConsent && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-900">
                    {isEn
                      ? 'Note: Marketing consent is not marked on this review. Please confirm verbal or written permission before posting.'
                      : 'नोट: इस समीक्षा पर अभिभावक की प्रचार सहमति चिह्नित नहीं है। पोस्ट करने से पहले मौखिक/लिखित सहमति सुनिश्चित करें।'}
                  </div>
                )}

                <div className="space-y-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() =>
                      downloadTestimonialPosterPng(posterReview, {
                        theme: posterTheme,
                        headline: posterHeadline,
                        admissionBanner: posterBanner,
                        schoolPhone: posterSchoolPhone,
                        studentPhotoFallback: findStudentFallbackPhoto(posterReview),
                      })
                    }
                    className="w-full py-2.5 px-4 rounded-xl bg-[#0c2340] hover:bg-[#13315c] text-amber-300 font-black text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <i className="fa-solid fa-download"></i>
                    <span>{isEn ? 'Download HD PNG Poster' : 'HD PNG पोस्टर डाउनलोड करें'}</span>
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const caption = buildSocialMarketingCaption(posterReview);
                        navigator.clipboard?.writeText(caption);
                        setCaptionCopied(true);
                        setTimeout(() => setCaptionCopied(false), 2500);
                      }}
                      className="py-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <i className={`fa-solid ${captionCopied ? 'fa-check text-emerald-600' : 'fa-copy'}`}></i>
                      <span>
                        {captionCopied
                          ? (isEn ? 'Caption Copied' : 'कैप्शन कॉपी हुआ')
                          : (isEn ? 'Copy Social Caption' : 'सोशल कैप्शन कॉपी')}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const caption = buildSocialMarketingCaption(posterReview);
                        window.open(
                          `https://wa.me/?text=${encodeURIComponent(caption)}`,
                          '_blank',
                          'noopener,noreferrer'
                        );
                      }}
                      className="py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <i className="fa-brands fa-whatsapp"></i>
                      <span>{isEn ? 'Share on WhatsApp' : 'WhatsApp पर शेयर'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
