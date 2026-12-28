import { apiRequest } from './api';

export const backupService = {
  exportFullBackup: async () => {
    return apiRequest('/backup/export', 'GET');
  },

  importFullBackup: async (payload) => {
    return apiRequest('/backup/import', 'POST', payload);
  }
};

export const downloadCrmBackupWorkbook = async (snapshot) => {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();

  const metaRows = [
    {
      Field: 'Exported At (IST)',
      Value: snapshot.exportedAtIST || snapshot.exportedAt || new Date().toISOString()
    },
    { Field: 'Customers Count', Value: (snapshot.customers || []).length },
    { Field: 'Followups Count', Value: (snapshot.followups || []).length },
    { Field: 'Ledger Accounts Count', Value: (snapshot.ledgers || []).length },
    { Field: 'Tasks Count', Value: (snapshot.tasks || []).length },
    {
      Field: 'Restore Safety Note',
      Value: 'Keep recordId, historyJson, and instalmentsJson columns intact for lossless zero-duplicate restore.'
    }
  ];

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(metaRows), 'Backup_Info');
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(snapshot.customers?.length ? snapshot.customers : [{ customerName: '', phone: '' }]),
    'Customers'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(snapshot.followups?.length ? snapshot.followups : [{ customerName: '', phone: '' }]),
    'Followups'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(snapshot.ledgers?.length ? snapshot.ledgers : [{ clientId: '', projectName: '' }]),
    'Ledger_Khata'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(snapshot.tasks?.length ? snapshot.tasks : [{ title: '' }]),
    'Tasks'
  );
  if (Array.isArray(snapshot.usersReference) && snapshot.usersReference.length > 0) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(snapshot.usersReference), 'Users_Reference');
  }

  const istDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  XLSX.writeFile(wb, `Sanmora_CRM_Full_Backup_${istDate}.xlsx`);
};

export const parseCrmBackupWorkbook = async (arrayBuffer) => {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(arrayBuffer, { type: 'array' });

  const readSheet = (sheetName) => {
    if (!wb.SheetNames.includes(sheetName)) return [];
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: '' });
    return rows.filter((r) =>
      Object.values(r).some((v) => v !== null && v !== undefined && String(v).trim() !== '')
    );
  };

  return {
    customers: readSheet('Customers'),
    followups: readSheet('Followups'),
    ledgers: readSheet('Ledger_Khata'),
    tasks: readSheet('Tasks')
  };
};

