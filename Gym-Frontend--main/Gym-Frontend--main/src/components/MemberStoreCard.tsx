import React, { useEffect, useState } from 'react';
import { apiFetch } from '../utils/apiFetch';
import { API_BASE_URL } from '../config/urls';
import { formatDateDMY } from '../utils/helpers';

interface StoreOrder {
  _id: string;
  totalAmount: number;
  paidAmount: number;
  balanceAmount: number;
  paymentStatus: string;
  saleDate: string;
  items: Array<{ product?: { name?: string }; productName?: string; quantity: number }>;
}

interface Props {
  token: string;
  onUnauthorized: () => void;
}

const MemberStoreCard: React.FC<Props> = ({ token, onUnauthorized }) => {
  const [totalDue, setTotalDue] = useState(0);
  const [orders, setOrders] = useState<StoreOrder[]>([]);

  useEffect(() => {
    let cancelled = false;
    apiFetch(`${API_BASE_URL}/api/member/store-orders`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (res) => {
        if (res.status === 401) { onUnauthorized(); return; }
        const json = await res.json();
        if (!cancelled && res.ok && json.status === 'success' && json.data) {
          setTotalDue(Number(json.data.totalDue) || 0);
          setOrders(Array.isArray(json.data.orders) ? json.data.orders : []);
        }
      })
      .catch(() => { /* optional card */ });
    return () => { cancelled = true; };
  }, [token, onUnauthorized]);

  if (orders.length === 0) return null;

  const inr = (n: number) => `₹${(Math.round(n * 100) / 100).toLocaleString('en-IN')}`;
  return (
    <section aria-labelledby="store-orders-h">
      <div className="flex items-baseline justify-between gap-3 border-b border-foil/50 pb-2">
        <h2 id="store-orders-h" className="text-[16px] font-semibold text-slate-900">Store orders</h2>
        {totalDue > 0 && <p className="text-[13px] text-oxblood">{inr(totalDue)} to pay at the desk</p>}
      </div>
      <ul className="divide-y divide-slate-200">
        {orders.map((o) => {
          const title = (o.items || [])
            .map((it) => `${it.product?.name || it.productName || 'Item'}${it.quantity > 1 ? ` × ${it.quantity}` : ''}`)
            .join(', ');
          const due = Number(o.balanceAmount) || 0;
          return (
            <li key={o._id} className="flex items-start justify-between gap-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-[14px] text-slate-900">{title || 'Store order'}</p>
                <p className="font-mono text-[12.5px] text-slate-500">{formatDateDMY(o.saleDate)}</p>
              </div>
              <div className="shrink-0 text-right">
                <p className="font-mono text-[14px] text-slate-900">{inr(o.totalAmount || 0)}</p>
                <p className={`text-[12.5px] ${due > 0 ? 'text-oxblood' : 'text-slate-500'}`}>{due > 0 ? `${inr(due)} to pay` : 'Paid'}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

export default MemberStoreCard;
