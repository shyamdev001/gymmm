import React, { useState } from 'react';
import { Copy, Check, MessageCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import { useBrand } from '../hooks/useBrand';

interface Props {
  memberName: string;
}

const MemberReferCard: React.FC<Props> = ({ memberName }) => {
  const brand = useBrand();
  const [copied, setCopied] = useState(false);

  const joinUrl = `${window.location.origin}/join?ref=${encodeURIComponent(memberName.split(' ')[0] || 'member')}`;
  const shareText = `Hey! I'm training at ${brand.name}${brand.city ? ` (${brand.city})` : ''} and loving it. Join using my link: ${joinUrl}`;
  const waUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopied(true);
      toast.success('Invite link copied!');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Could not copy link');
    }
  };

  return (
    <section aria-labelledby="refer-h">
      <h2 id="refer-h" className="border-b border-foil/50 pb-2 text-[16px] font-semibold text-slate-900">Bring a friend</h2>
      <p className="py-3 text-[14px] text-slate-600">Send your friends your link to join {brand.name}.</p>
      <div className="flex gap-2">
        <a href={waUrl} target="_blank" rel="noopener noreferrer" className="btn-outline min-h-11 flex-1 px-4">
          <MessageCircle size={16} aria-hidden="true" /> Share on WhatsApp
        </a>
        <button type="button" onClick={copyLink} className="btn-outline min-h-11 px-4">
          {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
          {copied ? 'Copied' : 'Copy link'}
        </button>
      </div>
    </section>
  );
};

export default MemberReferCard;
