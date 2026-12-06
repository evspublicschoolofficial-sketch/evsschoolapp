// Student Photo Compression + Google Drive Upload Helper (Vikalp 2)
// Compresses camera/gallery images in two tiers:
// 1) HD Drive tier (~420px JPEG, ~18-35 KB) uploaded to Google Drive folder "EVS_Student_Photos"
// 2) Guaranteed Compact Sheet Fallback (<=220px JPEG, <=15 KB / <=22,000 chars) safe for Google Sheet cells

export interface CompressedStudentPhoto {
  driveDataUrl: string;
  compactDataUrl: string;
  driveKb: number;
  compactKb: number;
  compactChars: number;
}

export interface PhotoUploadResult {
  mode: 'drive' | 'sheet_compact';
  url: string;
  sizeKb: number;
  driveError?: string;
}

const estimateBase64Kb = (dataUrl: string): number => {
  const commaIdx = dataUrl.indexOf(',');
  const base64Len = commaIdx >= 0 ? dataUrl.length - commaIdx - 1 : dataUrl.length;
  return Math.max(1, Math.round((base64Len * 0.75) / 1024));
};

const renderResizedJpeg = (
  img: HTMLImageElement,
  maxDim: number,
  quality: number
): string => {
  let width = img.naturalWidth || img.width || maxDim;
  let height = img.naturalHeight || img.height || maxDim;

  if (width > height) {
    if (width > maxDim) {
      height = Math.max(1, Math.round((height * maxDim) / width));
      width = maxDim;
    }
  } else {
    if (height > maxDim) {
      width = Math.max(1, Math.round((width * maxDim) / height));
      height = maxDim;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas context unavailable');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return canvas.toDataURL('image/jpeg', quality);
};

export const compressStudentPhotoForUpload = (
  file: File
): Promise<CompressedStudentPhoto> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      if (!src) {
        reject(new Error('फ़ोटो पढ़ने में समस्या आई।'));
        return;
      }

      const img = new Image();
      img.onload = () => {
        try {
          // Tier 1: crisp portrait for Google Drive storage (~420px, q=0.84)
          const driveDataUrl = renderResizedJpeg(img, 420, 0.84);

          // Tier 2: guaranteed compact JPEG under 22,000 chars for Google Sheet fallback
          let compactDataUrl = renderResizedJpeg(img, 220, 0.78);
          const qualitySteps = [0.64, 0.5, 0.38];
          for (const q of qualitySteps) {
            if (compactDataUrl.length <= 22000) break;
            compactDataUrl = renderResizedJpeg(img, 220, q);
          }
          if (compactDataUrl.length > 22000) {
            compactDataUrl = renderResizedJpeg(img, 160, 0.45);
          }

          resolve({
            driveDataUrl,
            compactDataUrl,
            driveKb: estimateBase64Kb(driveDataUrl),
            compactKb: estimateBase64Kb(compactDataUrl),
            compactChars: compactDataUrl.length,
          });
        } catch (err: any) {
          reject(new Error(err?.message || 'फ़ोटो कंप्रेस करने में त्रुटि।'));
        }
      };
      img.onerror = () => reject(new Error('चयनित फ़ाइल वैध इमेज नहीं है।'));
      img.src = src;
    };
    reader.onerror = () => reject(new Error('फ़ोटो फ़ाइल लोड नहीं हो सकी।'));
    reader.readAsDataURL(file);
  });
};

const extractDriveUrlFromPayload = (raw: any): { photoUrl: string; errorMsg?: string } => {
  let parsed = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{')) {
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        return { photoUrl: '', errorMsg: 'Apps Script ने अमान्य उत्तर दिया' };
      }
    } else {
      return { photoUrl: '', errorMsg: 'Apps Script अपडेट या परमिशन लंबित है' };
    }
  }

  if (!parsed || typeof parsed !== 'object') {
    return { photoUrl: '' };
  }

  const candidate = String(
    parsed.photoUrl || parsed.photo_url || parsed.url || ''
  ).trim();
  if (
    candidate &&
    (candidate.includes('drive.google.com') || candidate.includes('googleusercontent.com'))
  ) {
    return { photoUrl: candidate };
  }

  const msg = parsed.message || parsed.error || '';
  return { photoUrl: '', errorMsg: msg ? String(msg) : undefined };
};

export const uploadStudentPhotoToDrive = async (params: {
  compressed: CompressedStudentPhoto;
  studentId: string;
  studentName?: string;
  appsScriptUrl: string;
}): Promise<PhotoUploadResult> => {
  const { compressed, studentId, studentName, appsScriptUrl } = params;
  const payload = {
    appsScriptUrl,
    action: 'uploadStudentPhoto',
    student_id: studentId || `S-${Date.now()}`,
    student_name: studentName || '',
    photo_base64: compressed.driveDataUrl,
  };

  let driveError = '';

  // Channel 1: Server-side forward proxy (handles CORS & Apps Script redirects cleanly)
  try {
    const res = await fetch('/api/forward-apps-script', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => null);
    if (res.ok && json?.success) {
      const { photoUrl, errorMsg } = extractDriveUrlFromPayload(json.data);
      if (photoUrl) {
        return {
          mode: 'drive',
          url: photoUrl,
          sizeKb: compressed.driveKb,
        };
      }
      if (errorMsg) driveError = errorMsg;
    } else if (json?.error) {
      driveError = String(json.error);
    }
  } catch (err: any) {
    driveError = err?.message || 'Proxy error';
  }

  // Channel 2: Direct Apps Script fallback
  if (appsScriptUrl && appsScriptUrl.startsWith('https://')) {
    try {
      const directRes = await fetch(appsScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
      });
      if (directRes.ok) {
        const text = await directRes.text();
        const { photoUrl, errorMsg } = extractDriveUrlFromPayload(text);
        if (photoUrl) {
          return {
            mode: 'drive',
            url: photoUrl,
            sizeKb: compressed.driveKb,
          };
        }
        if (errorMsg && !driveError) driveError = errorMsg;
      }
    } catch (directErr: any) {
      if (!driveError) driveError = directErr?.message || 'Network error';
    }
  }

  // Automatic guaranteed compact fallback for Google Sheet cell
  return {
    mode: 'sheet_compact',
    url: compressed.compactDataUrl,
    sizeKb: compressed.compactKb,
    driveError:
      driveError ||
      'Google Apps Script अपडेट करें और Drive परमिशन दें (फ़िलहाल कॉम्पैक्ट फ़ोटो उपयोग की गई है)।',
  };
};
