import { request, requestBlob, uploadWithProgress } from './api.js';

export const DOCUMENT_TYPE_OPTIONS = [
  { value: 'passport', label: 'Passport' },
  { value: 'national_id', label: 'National ID' },
  { value: 'drivers_license', label: "Driver's License" },
  { value: 'proof_of_address', label: 'Proof of Address' },
  { value: 'other', label: 'Other Identity Document' },
];

export const ALLOWED_MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
];

export const MAX_DOCUMENT_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export function validateDocumentFile(file) {
  if (!file) {
    return 'Select a document file to upload.';
  }
  if (file.size === 0) {
    return 'Selected file is empty.';
  }
  if (file.size > MAX_DOCUMENT_SIZE_BYTES) {
    return 'File size exceeds the 5 MB maximum limit.';
  }
  const mime = String(file.type || '').toLowerCase().trim();
  if (!ALLOWED_MIME_TYPES.includes(mime)) {
    return 'Unsupported file format. Allowed formats: PDF, PNG, JPEG, WEBP.';
  }
  return null;
}

export function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function triggerBrowserDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename || 'document';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const documentService = {
  uploadDocument: (file, documentType, { onProgress } = {}) => {
    const formData = new FormData();
    formData.append('documentType', documentType);
    formData.append('file', file);
    return uploadWithProgress('/documents/upload', formData, { auth: true, onProgress });
  },

  getMyDocuments: () => request('/documents/mine', { auth: true }),

  getUserDocuments: (identityId) =>
    request(`/documents/user/${encodeURIComponent(identityId)}`, { auth: true }),

  verifyDocument: (documentId) =>
    request(`/documents/${encodeURIComponent(documentId)}/verify`, { auth: true }),

  downloadDocument: (documentId) =>
    requestBlob(`/documents/${encodeURIComponent(documentId)}/download`, { auth: true }),

  deleteDocument: (documentId) =>
    request(`/documents/${encodeURIComponent(documentId)}`, { method: 'DELETE', auth: true }),
};
