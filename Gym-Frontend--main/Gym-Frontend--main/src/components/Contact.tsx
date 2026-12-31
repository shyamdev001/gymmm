import { useState } from 'react';
import { CheckCircle2, AlertCircle, MapPin, Phone, Mail, MessageCircle, Clock } from 'lucide-react';
import { useSiteHours } from './website/useSiteHours';
import { mapsHref, phoneLabel, whatsappHref } from './website/siteData';
import { submitContactForm } from '../utils/apiClient';
import { useSEO } from '../hooks/useSEO';
import { useBrand } from '../hooks/useBrand';
import { LIMITS, emailError, focusFirstError, normalizeEmail, normalizePhone, phoneError, textError, type FieldErrors } from '../utils/memberValidate';
import { typePhone } from '../utils/helpers';

const CONTACT_FIELDS = ['firstName', 'lastName', 'email', 'phone', 'subject', 'message'] as const;
type ContactField = typeof CONTACT_FIELDS[number];
type ContactForm = Record<ContactField, string>;
/** Server keeps the full name up to 100 characters */
const NAME_PART_MAX = 49;

const checkContactField = (key: ContactField, d: ContactForm): string => {
    switch (key) {
        case 'firstName': return textError(d.firstName, { label: 'your first name', max: NAME_PART_MAX });
        case 'lastName': return textError(d.lastName, { label: 'your last name', max: NAME_PART_MAX, required: false });
        case 'email': return emailError(d.email);
        case 'phone': return phoneError(d.phone);
        case 'subject': return textError(d.subject, { label: 'a subject', max: LIMITS.contactSubject });
        case 'message': return textError(d.message, { label: 'your message', max: LIMITS.contactMessage, min: 10 });
        default: return '';
    }
};

export default function Contact() {
    const brand = useBrand();
    useSEO({ canonicalPath: '/contact' });

    const [formData, setFormData] = useState({
        firstName: '',
        lastName: '',
        email: '',
        phone: '',
        subject: '',
        message: '',
    });
    const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
    const [errorMessage, setErrorMessage] = useState('');
    const [errors, setErrors] = useState<FieldErrors<ContactField>>({});

    const hours = useSiteHours();
    const maps = mapsHref(brand.name, brand.address);
    const whatsapp = whatsappHref(brand.social.whatsapp);

    // tel: link from the saved number (10 digits get India's +91)
    const phoneDigits = brand.phone.replace(/\D/g, '');
    const telHref = phoneDigits ? `tel:+${phoneDigits.length === 10 ? `91${phoneDigits}` : phoneDigits}` : '';

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const { name } = e.target;
        const key = name as ContactField;
        const value = key === 'phone' ? typePhone(e.target.value) : e.target.value;
        const next = { ...formData, [key]: value };
        setFormData(next);
        // an error already shown clears as soon as the value is right
        if (errors[key]) setErrors((prev) => ({ ...prev, [key]: checkContactField(key, next) || undefined }));
    };

    /** Shows a field's problem when the person leaves it (not for a field just tabbed past). */
    const handleBlur = (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const key = e.target.name as ContactField;
        let next = formData;
        if (key === 'phone') {
            const clean = normalizePhone(formData.phone);
            if (/^\d{10}$/.test(clean) && clean !== formData.phone) {
                next = { ...formData, phone: clean };
                setFormData(next);
            }
        }
        if (!next[key].trim() && !errors[key]) return;
        setErrors((prev) => ({ ...prev, [key]: checkContactField(key, next) || undefined }));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (status === 'loading') return; // a double tap must not send the inquiry twice
        const found: FieldErrors<ContactField> = {};
        CONTACT_FIELDS.forEach((k) => { const m = checkContactField(k, formData); if (m) found[k] = m; });
        setErrors(found);
        if (focusFirstError(CONTACT_FIELDS, found, (k) => `contact-${k}`)) return;
        setStatus('loading');
        setErrorMessage('');

        try {
            await submitContactForm({
                name: `${formData.firstName.trim()} ${formData.lastName.trim()}`.trim(),
                email: normalizeEmail(formData.email),
                phone: normalizePhone(formData.phone),
                subject: formData.subject.trim(),
                message: formData.message.trim(),
            });
            setStatus('success');
            setFormData({
                firstName: '',
                lastName: '',
                email: '',
                phone: '',
                subject: '',
                message: '',
            });
        } catch (error: any) {
            setStatus('error');
            setErrorMessage(error?.message && error.message !== 'undefined' ? error.message : 'We couldn’t send your message. Please check your internet and try again.');
        }
    };

    const req = <span aria-hidden="true" className="text-rose-600"> *</span>;
    const aria = (k: ContactField) => ({
        'aria-invalid': errors[k] ? (true as const) : undefined,
        'aria-describedby': errors[k] ? `contact-${k}-error` : undefined,
    });
    const errText = (k: ContactField) =>
        errors[k] ? <p id={`contact-${k}-error`} className="site-error">{errors[k]}</p> : null;
    const common = (k: ContactField) => ({
        id: `contact-${k}`, name: k, value: formData[k], onChange: handleChange, onBlur: handleBlur, ...aria(k), className: 'site-input',
    });

    const Row = ({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) => (
        <div className="flex gap-3.5 border-t border-slate-200 py-4 first:border-t-0 first:pt-0 last:pb-0">
            <span aria-hidden="true" className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-[10px] bg-slate-100 text-slate-600">{icon}</span>
            <div className="min-w-0 flex-1">
                <h2 className="text-[13px] font-semibold text-slate-500">{title}</h2>
                <div className="mt-0.5 text-[15.5px] text-slate-900">{children}</div>
            </div>
        </div>
    );

    return (
        <div className="bg-[rgb(var(--paper))] pb-20 pt-10 text-slate-900 sm:pt-14">
            <div className="site-wrap">
                <header className="enter">
                    <h1 className="site-h1">Contact {brand.name}</h1>
                    <p className="site-sub">Ask about plans, personal training or a visit. The front desk replies to every message.</p>
                </header>

                <div className="mt-8 grid items-start gap-5 lg:grid-cols-[5fr_7fr]">
                    <div className="space-y-5">
                        <div className="site-card p-6">
                            {(brand.address || brand.city) && (
                                <Row icon={<MapPin size={17} />} title={brand.address ? "Address" : "Where we are"}>
                                    <p className="whitespace-pre-line leading-relaxed">{brand.address || brand.city}</p>
                                    {maps && <a href={maps} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex min-h-[36px] items-center text-[14.5px] font-semibold text-brand-700 hover:underline">Get directions</a>}
                                </Row>
                            )}
                            {brand.phone && (
                                <Row icon={<Phone size={17} />} title="Front desk">
                                    <a href={telHref} className="font-semibold tabular-nums hover:text-brand-700">{phoneLabel(brand.phone)}</a>
                                </Row>
                            )}
                            {whatsapp && (
                                <Row icon={<MessageCircle size={17} />} title="WhatsApp">
                                    <a href={whatsapp} target="_blank" rel="noopener noreferrer" className="font-semibold hover:text-brand-700">Chat with the desk</a>
                                </Row>
                            )}
                            {brand.email && (
                                <Row icon={<Mail size={17} />} title="Email">
                                    <a href={`mailto:${brand.email}`} className="break-all hover:text-brand-700">{brand.email}</a>
                                </Row>
                            )}
                            {hours.summary && (
                                <Row icon={<Clock size={17} />} title="Opening hours">
                                    {hours.status && (
                                        <span className={`chip mb-1 ${hours.status.open ? 'chip-ok' : 'chip-mute'}`}>{hours.status.label}{hours.status.detail ? ` · ${hours.status.detail}` : ''}</span>
                                    )}
                                    <p className="tabular-nums">{hours.summary}</p>
                                </Row>
                            )}
                            {!brand.address && !brand.city && !brand.phone && !brand.email && !hours.summary && (
                                <p className="text-[15px] text-slate-600">Send a message and the front desk will get back to you.</p>
                            )}
                        </div>

                        {brand.address && (
                            <div className="site-map !min-h-[260px]">
                                <iframe
                                    title={`${brand.fullName} location on Google Maps`}
                                    src={`https://maps.google.com/maps?q=${encodeURIComponent(`${brand.name} ${brand.address}`)}&z=15&output=embed`}
                                    loading="lazy"
                                    referrerPolicy="no-referrer-when-downgrade"
                                />
                            </div>
                        )}
                    </div>

                    <div className="site-card p-6 sm:p-8">
                        {status === 'success' ? (
                            <div role="status" className="flex flex-col items-start py-4">
                                <span className="site-mark"><CheckCircle2 size={26} aria-hidden="true" /></span>
                                <h2 className="mt-4 text-[22px] font-semibold">Message sent</h2>
                                <p className="mt-1.5 max-w-md text-[15px] leading-relaxed text-slate-600">
                                    Thank you for writing to {brand.name}. The desk will reply to you by email or phone, and a copy is on its way to your inbox.
                                </p>
                                <button type="button" onClick={() => setStatus('idle')} className="site-btn site-btn-line mt-6">
                                    Send another message
                                </button>
                            </div>
                        ) : (
                            <form onSubmit={handleSubmit} noValidate className="space-y-4">
                                <div>
                                    <h2 className="text-[22px] font-semibold">Send a message</h2>
                                    <p className="mt-1 text-[14px] text-slate-500">Fields marked <span aria-hidden="true" className="text-rose-600">*</span><span className="sr-only">with a star</span> are needed.</p>
                                </div>
                                {status === 'error' && (
                                    <div role="alert" className="site-note site-note-bad">
                                        <AlertCircle size={18} aria-hidden="true" />
                                        <p>{errorMessage}</p>
                                    </div>
                                )}

                                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                    <div>
                                        <label htmlFor="contact-firstName" className="site-label">First name{req}</label>
                                        <input {...common('firstName')} autoComplete="given-name" autoCapitalize="words" type="text" required maxLength={NAME_PART_MAX} placeholder="First name" />
                                        {errText('firstName')}
                                    </div>
                                    <div>
                                        <label htmlFor="contact-lastName" className="site-label">Last name <span className="font-normal text-slate-500">(optional)</span></label>
                                        <input {...common('lastName')} autoComplete="family-name" autoCapitalize="words" type="text" maxLength={NAME_PART_MAX} placeholder="Last name" />
                                        {errText('lastName')}
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                                    <div>
                                        <label htmlFor="contact-email" className="site-label">Email{req}</label>
                                        <input {...common('email')} autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} type="email" required maxLength={LIMITS.email} placeholder="you@example.com" />
                                        {errText('email')}
                                    </div>
                                    <div>
                                        <label htmlFor="contact-phone" className="site-label">Phone{req}</label>
                                        <input {...common('phone')} autoComplete="tel" inputMode="numeric" type="tel" required maxLength={LIMITS.phoneInput} placeholder="10-digit mobile" />
                                        {errText('phone')}
                                    </div>
                                </div>

                                <div>
                                    <label htmlFor="contact-subject" className="site-label">Subject{req}</label>
                                    <input {...common('subject')} autoComplete="off" type="text" required maxLength={LIMITS.contactSubject} placeholder="Membership, personal training or a visit" />
                                    {errText('subject')}
                                </div>

                                <div>
                                    <label htmlFor="contact-message" className="site-label">Message{req}</label>
                                    <textarea {...common('message')} rows={5} required maxLength={LIMITS.contactMessage} className="site-input resize-y" placeholder="Tell us what you are looking for" />
                                    <div className="flex items-start justify-between gap-3">
                                        <div>{errText('message')}</div>
                                        {formData.message.length > LIMITS.contactMessage - 200 && (
                                            <p className="site-hint shrink-0 tabular-nums">{formData.message.length}/{LIMITS.contactMessage}</p>
                                        )}
                                    </div>
                                </div>

                                <button type="submit" disabled={status === 'loading'} className="site-btn site-btn-primary w-full sm:w-auto sm:min-w-[200px]">
                                    {status === 'loading' ? <><span className="btn-spinner" aria-hidden="true" />Sending…</> : 'Send message'}
                                </button>
                            </form>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
