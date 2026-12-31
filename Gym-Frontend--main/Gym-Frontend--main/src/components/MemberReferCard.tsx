import React, { useState } from 'react';
import { Copy, Check, Gift, MessageCircle } from 'lucide-react';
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
    <section aria-labelledby="refer-h" className="m-card">
      <div className="flex items-start gap-3">
        <span className="m-ico is-brand"><Gift size={18} aria-hidden="true" /></span>
        <div className="min-w-0">
          <h2 id="refer-h" className="m-title">Bring a friend</h2>
          <p className="mt-0.5 text-[13.5px] text-slate-500">Send your friends your link to join {brand.name}.</p>
        </div>
      </div>
      <div className="mt-4 flex gap-2">
        <a href={waUrl} target="_blank" rel="noopener noreferrer" className="btn-primary press min-h-11 flex-1 px-4">
          <MessageCircle size={16} aria-hidden="true" /> Share on WhatsApp
        </a>
        <button type="button" onClick={copyLink} className="btn-outline press min-h-11 px-4">
          {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
          {copied ? 'Copied' : 'Copy link'}
        </button>
      </div>
    </section>
  );
};

export default MemberReferCard;
