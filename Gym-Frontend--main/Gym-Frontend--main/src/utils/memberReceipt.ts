import { toast } from 'react-hot-toast';
import { apiClient } from './apiClient';

/** Download the member's tax receipt PDF. */
export const downloadMemberReceipt = async (userId: string) => {
  try {
    const response = await apiClient(`/api/receipt/download/${userId}`);
    if (!response.ok) {
      let msg = 'Failed to download receipt';
      try {
        const errData = await response.json();
        if (errData?.message) msg = errData.message;
      } catch { /* not JSON */ }
      throw new Error(msg);
    }
    const blob = await response.blob();
    if (!blob || blob.size === 0) throw new Error('Received empty receipt PDF');
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `receipt-${userId}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
    toast.success('Receipt downloaded successfully!');
  } catch (error) {
    toast.error((error as Error).message || 'Failed to download receipt');
  }
};

/** Open the receipt preview in a new tab (tab opened synchronously so popup blockers allow it). */
export const previewMemberReceipt = async (userId: string) => {
  const win = window.open('', '_blank');
  try {
    const res = await apiClient(`/api/receipt/preview/${userId}`);
    if (!res.ok) throw new Error('Failed to load receipt preview');
    const url = URL.createObjectURL(await res.blob());
    if (win) win.location.href = url; else window.open(url, '_blank');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (err) {
    win?.close();
    toast.error((err as Error).message || 'Failed to load receipt preview');
  }
};
