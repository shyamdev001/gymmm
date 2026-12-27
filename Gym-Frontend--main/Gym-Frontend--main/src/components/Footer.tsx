import { useState, useEffect } from 'react';
import { Calendar, CreditCard, Dumbbell, MapPin, Mail, Phone, Instagram, Facebook, Youtube, MessageCircle } from 'lucide-react';
import { useGymInfoStore } from '../store/useGymInfoStore';
import { useBrand } from '../hooks/useBrand';

export default function Footer() {
    const { gymInfo, fetchGymInfo } = useGymInfoStore();
    const brand = useBrand();
    const waDigits = brand.social.whatsapp.replace(/\D/g, '');
    const SOCIAL_LINKS = [
        { Icon: Instagram, label: `${brand.name} on Instagram`, url: brand.social.instagram },
        { Icon: Facebook, label: `${brand.name} on Facebook`, url: brand.social.facebook },
        { Icon: Youtube, label: `${brand.name} on YouTube`, url: brand.social.youtube },
        { Icon: MessageCircle, label: `Chat with ${brand.name} on WhatsApp`, url: waDigits ? `https://wa.me/${waDigits.length === 10 ? '91' + waDigits : waDigits}` : '' },
    ];

    const [footerData, setFooterData] = useState({
        openingHours: { days: '', morningHours: '', eveningHours: '' },
        paymentMethods: 'Cash, Online Payment',
        contactEmail: '',
        contactPhone: '',
        address: '',
        gymName: brand.name,
    });

    useEffect(() => {
        fetchGymInfo();
    }, [fetchGymInfo]);

    useEffect(() => {
        if (gymInfo) {
            setFooterData({
                openingHours: gymInfo.footer?.openingHours || footerData.openingHours,
                paymentMethods: gymInfo.footer?.paymentMethods || footerData.paymentMethods,
                contactEmail: gymInfo.footer?.contactEmail || footerData.contactEmail,
                contactPhone: gymInfo.footer?.contactPhone || footerData.contactPhone,
                address: gymInfo.address || footerData.address,
                gymName: brand.name,
            });
        }
    }, [gymInfo]);

    const oh = footerData.openingHours;
    const dayLabel = (part: string) => (oh.days ? `${oh.days} (${part})` : part);
    const hourRows = [
        ...(oh.morningHours ? [{ label: dayLabel('Morning'), value: oh.morningHours }] : []),
        ...(oh.eveningHours ? [{ label: dayLabel('Evening'), value: oh.eveningHours }] : []),
        ...(!oh.morningHours && !oh.eveningHours && gymInfo?.businessHours ? [{ label: oh.days || 'Open', value: gymInfo.businessHours }] : []),
    ];
    const hasContact = Boolean(footerData.address || footerData.contactEmail || footerData.contactPhone);
    const paymentMethodsList = footerData.paymentMethods.split(',').map((method) => method.trim()).filter(Boolean);

    return (
        <footer className="knit text-slate-600 py-14 sm:py-16 mt-auto">
            <div className="container mx-auto px-4 sm:px-6 max-w-7xl">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-10 lg:gap-12 mb-12">
                    {/* Brand & Socials */}
                    <div className="space-y-5">
                        <div className="flex items-center gap-2.5">
                            {brand.logoUrl ? (
                                <img src={brand.logoUrl} alt="" className="h-8 w-8 rounded-md object-contain" />
                            ) : (
                                <span className="woven-tab is-dye !h-9 !w-9 !min-h-0 !justify-center !p-0">
                                    <Dumbbell size={17} aria-hidden="true" />
                                </span>
                            )}
                            <span className="text-[21px] font-[820] tracking-[-0.025em] [font-stretch:78%] text-slate-900 leading-none">
                                {footerData.gymName}
                            </span>
                        </div>
                        <p className="text-sm leading-relaxed max-w-xs text-slate-600">
                            {brand.tagline || 'Structured strength training, modern equipment, and dedicated floor coaching.'}
                        </p>
                        {SOCIAL_LINKS.some((s) => s.url) && (
                            <div className="flex gap-2.5">
                                {SOCIAL_LINKS.filter((s) => s.url).map(({ Icon, label, url }, i) => (
                                    <a
                                        key={i}
                                        href={url}
                                        target="_blank"
                                        aria-label={label}
                                        rel="noopener noreferrer"
                                        className="p-2.5 bg-white border border-slate-200 rounded-lg text-slate-700 hover:bg-brand-500 hover:text-brand-contrast hover:border-brand-500 transition-colors"
                                    >
                                        <Icon size={16} />
                                    </a>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Opening Hours: shown only when the gym has set them */}
                    {hourRows.length > 0 && <div className="space-y-5">
                        <h3 className="text-[17px] font-bold [font-stretch:78%] tracking-[-0.01em] text-slate-900 flex items-center gap-2">
                            <Calendar className="text-brand-500" size={16} />
                            Opening hours
                        </h3>
                        <div className="space-y-3 text-sm">
                            {hourRows.map((row) => (
                                <div key={row.label} className="flex justify-between items-center gap-4 pb-2.5 border-b border-slate-200 last:border-0">
                                    <span>{row.label}</span>
                                    <span className="tabular-nums text-slate-800">{row.value}</span>
                                </div>
                            ))}
                        </div>
                    </div>}

                    {/* Contact Info: the heading only when there is a way to reach the gym; payments under their own label */}
                    <div className="space-y-5">
                        {hasContact && <h3 className="text-[17px] font-bold [font-stretch:78%] tracking-[-0.01em] text-slate-900 flex items-center gap-2">
                            <MapPin className="text-brand-500" size={16} />
                            Contact
                        </h3>}
                        <ul className="space-y-3.5 text-sm">
                            {footerData.address && (
                                <li className="flex items-start gap-3">
                                    <MapPin className="text-brand-500 shrink-0 mt-1" size={15} />
                                    <span className="hover:text-slate-900 transition-colors">{footerData.address}</span>
                                </li>
                            )}
                            {footerData.contactEmail && (
                                <li className="flex items-start gap-3">
                                    <Mail className="text-brand-500 shrink-0 mt-1" size={15} />
                                    <a href={`mailto:${footerData.contactEmail}`} className="hover:text-slate-900 transition-colors break-all">
                                        {footerData.contactEmail}
                                    </a>
                                </li>
                            )}
                            {footerData.contactPhone && (
                                <li className="flex items-start gap-3">
                                    <Phone className="text-brand-500 shrink-0 mt-1" size={15} />
                                    <a href={`tel:${footerData.contactPhone}`} className="hover:text-slate-900 transition-colors">
                                        +91 {footerData.contactPhone}
                                    </a>
                                </li>
                            )}
                            {paymentMethodsList.length > 0 && <li className={`space-y-2.5 ${hasContact ? 'pt-3 border-t border-slate-200' : ''}`}>
                                <p className="flex items-center gap-2 text-[15px] font-bold text-slate-900"><CreditCard className="text-brand-500 shrink-0" size={15} aria-hidden="true" />We accept</p>
                                <div className="flex flex-wrap gap-2">
                                    {paymentMethodsList.map((method, i) => (
                                        <span key={i} className="text-xs bg-white px-2.5 py-1 rounded-[3px] text-slate-700 border border-slate-300">
                                            {method}
                                        </span>
                                    ))}
                                </div>
                            </li>}
                        </ul>
                    </div>
                </div>

                <div className="pt-8 border-t border-slate-200 text-center text-xs font-medium text-slate-500">
                    <p>© {new Date().getFullYear()} {footerData.gymName}. All rights reserved.</p>
                </div>
            </div>
        </footer>
    );
}
