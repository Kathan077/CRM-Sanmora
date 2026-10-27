/**
 * Centralized Date Formatting Utilities for CRM Sanmora
 * Standard display format: DD-MM-YYYY (e.g. 27-10-2026)
 */

export function formatDateDMY(dateVal) {
  if (!dateVal || dateVal === '—' || dateVal === '-' || dateVal === 'null' || dateVal === 'undefined') {
    return '—';
  }

  try {
    // If string in YYYY-MM-DD or YYYY-MM-DDTHH:mm:ss format
    if (typeof dateVal === 'string') {
      const trimmed = dateVal.trim();
      // Already in DD-MM-YYYY or DD/MM/YYYY
      if (/^\d{2}[-/]\d{2}[-/]\d{4}$/.test(trimmed)) {
        return trimmed.replace(/\//g, '-');
      }

      // Standard ISO YYYY-MM-DD
      const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (isoMatch) {
        const [, year, month, day] = isoMatch;
        return `${day}-${month}-${year}`;
      }
    }

    const d = new Date(dateVal);
    if (isNaN(d.getTime())) {
      return String(dateVal);
    }

    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();
    return `${day}-${month}-${year}`;
  } catch {
    return String(dateVal || '—');
  }
}

export function formatDateTimeDMY(dateVal) {
  if (!dateVal || dateVal === '—' || dateVal === '-' || dateVal === 'null' || dateVal === 'undefined') {
    return '—';
  }

  try {
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) {
      return formatDateDMY(dateVal);
    }

    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = d.getFullYear();

    let hours = d.getHours();
    const minutes = String(d.getMinutes()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    hours = hours ? hours : 12;
    const formattedHours = String(hours).padStart(2, '0');

    return `${day}-${month}-${year}, ${formattedHours}:${minutes} ${ampm}`;
  } catch {
    return formatDateDMY(dateVal);
  }
}
