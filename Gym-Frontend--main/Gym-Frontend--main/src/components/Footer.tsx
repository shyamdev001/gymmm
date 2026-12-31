import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Instagram, Facebook, Youtube, MessageCircle } from 'lucide-react';
import { useGymInfoStore } from '../store/useGymInfoStore';
import { useBrand } from '../hooks/useBrand';
import { useFeatures } from '../hooks/useFeatures';
import { useSiteHours } from './website/useSiteHours';
import { initialsOf, mapsHref, phoneLabel, telHref, whatsappHref } from './website/siteData';

export default function Footer() {
    const { gymInfo, fetchGymInfo } = useGymInfoStore();
    const brand = useBrand();
    const features = useFeatures();
    const hours = useSiteHours();

    useEffect(() => {
        fetchGymInfo();
    }, [fetchGymInfo]);

    const SOCIAL_LINKS = [
        { Icon: Instagram, label: `${brand.name} on Instagram`, url: brand.social.instagram },
        { Icon: Facebook, label: `${brand.name} on Facebook`, url: brand.social.facebook },
        { Icon: Youtube, label: `${brand.name} on YouTube`, url: brand.social.youtube },
        { Icon: MessageCircle, label: `Chat with ${brand.name} on WhatsApp`, url: whatsappHref(brand.social.whatsapp) },
    ].filter((s) => s.url);

    const contactPhone = gymInfo?.footer?.contactPhone || brand.phone;
    const contactEmail = gymInfo?.footer?.contactEmail || brand.email;
    const address = gymInfo?.address || '';
    const paymentMethods = (gymInfo?.footer?.paymentMethods || '').split(',').map((m) => m.trim()).filter(Boolean);
    const maps = mapsHref(brand.name, address);
    const joinPath = features.onlineJoin ? '/join' : '/contact';

    const gymLinks = [
        { to: '/#membership-plans', label: 'Plans' },
        { to: '/about', label: 'About' },
        { to: '/gallery', label: 'Gallery' },
        ...(features.store ? [{ to: '/store', label: 'Store' }] : []),
        { to: '/contact', label: 'Contact' },
    ];
    const memberLinks = [
        { to: '/member', label: 'Member app' },
        ...(features.onlineJoin ? [{ to: joinPath, label: 'Join online' }] : []),
    ];

    return (
        <footer className="site-footer mt-auto">
            <div className="site-wrap grid gap-10 py-12 sm:py-14 md:grid-cols-[1.6fr_1fr_1fr_1.3fr]">
                <div>
                    <div className="flex items-center gap-2.5 text-[18px] font-bold text-white">
                        {brand.logoUrl ? (
                            <img src={brand.logoUrl} alt="" width={36} height={36} className="h-9 w-9 rounded-[9px] bg-white object-contain p-0.5" />
                        ) : (
                            <span aria-hidden="true" className="site-logo-mark">{initialsOf(brand.name)}</span>
                        )}
                        {brand.name}
                    </div>
                    {(brand.tagline || brand.city) && (
                        <p className="mt-3 max-w-[320px] leading-relaxed">{brand.tagline || `Gym in ${brand.city}.`}</p>
                    )}
                    {SOCIAL_LINKS.length > 0 && (
                        <div className="mt-5 flex gap-2">
                            {SOCIAL_LINKS.map(({ Icon, label, url }) => (
                                <a key={label} href={url} target="_blank" rel="noopener noreferrer" aria-label={label}
                                    className="grid h-11 w-11 place-items-center rounded-[10px] border border-white/15 hover:border-white/40">
                                    <Icon size={17} aria-hidden="true" />
                                </a>
                            ))}
                        </div>
                    )}
                </div>

                <nav aria-label="Gym">
                    <h3>Gym</h3>
                    <ul>
                        {gymLinks.map((l) => <li key={l.label}><Link to={l.to} className="site-footer-link">{l.label}</Link></li>)}
                    </ul>
                </nav>

                <nav aria-label="Members">
                    <h3>Members</h3>
                    <ul>
                        {memberLinks.map((l) => <li key={l.label}><Link to={l.to} className="site-footer-link">{l.label}</Link></li>)}
                    </ul>
                </nav>

                <div>
                    <h3>Visit</h3>
                    <ul className="space-y-1.5">
                        {address && (
                            <li className="whitespace-pre-line leading-relaxed">
                                {maps ? <a href={maps} target="_blank" rel="noopener noreferrer">{address}</a> : address}
                            </li>
                        )}
                        {hours.summary && <li className="tabular-nums">{hours.summary}</li>}
                        {contactPhone && <li><a href={telHref(contactPhone)} className="site-footer-link tabular-nums">{phoneLabel(contactPhone)}</a></li>}
                        {contactEmail && <li><a href={`mailto:${contactEmail}`} className="site-footer-link break-all">{contactEmail}</a></li>}
                        {paymentMethods.length > 0 && <li className="pt-1">We accept: {paymentMethods.join(', ')}</li>}
                    </ul>
                </div>
            </div>
            <div className="border-t border-white/10">
                <div className="site-wrap flex flex-col gap-2 py-5 text-[13px] text-[#8b919c] sm:flex-row sm:items-center sm:justify-between">
                    <p>© {new Date().getFullYear()} {brand.name}. All rights reserved.</p>
                    {brand.city && <p>{brand.city}</p>}
                </div>
            </div>
        </footer>
    );
}
