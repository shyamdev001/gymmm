import { useState } from 'react';
import { Send, Loader2, CheckCircle, AlertCircle } from 'lucide-react';
import { submitContactForm } from '../utils/apiClient';
import { useScrollReveal } from '../hooks/useScrollReveal';
import { useSEO } from '../hooks/useSEO';
import { useBrand } from '../hooks/useBrand';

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

    const { ref: headerRef, isVisible: headerVisible } = useScrollReveal({ threshold: 0.2 });
    const { ref: infoRef, isVisible: infoVisible } = useScrollReveal();
    const { ref: formRef, isVisible: formVisible } = useScrollReveal();

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        const { name, value } = e.target;
        setFormData((prev) => ({
            ...prev,
            [name]: value,
        }));
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setStatus('loading');
        setErrorMessage('');

        try {
            await submitContactForm({
                name: `${formData.firstName} ${formData.lastName}`.trim(),
                email: formData.email,
                phone: formData.phone,
                subject: formData.subject,
                message: formData.message,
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
            setErrorMessage(error.message || 'Failed to send message. Please try again.');
        }
    };

    return (
        <div className="min-h-screen bg-[rgb(var(--paper))] text-slate-900 pt-28 pb-20">
            <div className="container mx-auto px-4 sm:px-6 max-w-7xl">
                <div
                    ref={headerRef}
                    className={`pb-10 mb-12 border-b border-slate-200 reveal ${headerVisible ? 'is-visible' : ''}`}
                >
                    <h1 className="font-display font-[850] [font-stretch:78%] tracking-[-0.03em] leading-[0.92] text-[2.75rem] sm:text-[4rem] text-slate-900">
                        Visit or ask us anything.
                    </h1>
                    <p className="text-slate-600 text-sm sm:text-base max-w-xl mt-3">
                        Book a facility walkthrough, inquire about membership tiers, or speak directly with {brand.name}.
                    </p>
                </div>

                <div className="grid md:grid-cols-12 gap-8 lg:gap-10 items-start">
                    {/* Direct Contact Cards & Map */}
                    <div ref={infoRef} className={`md:col-span-5 space-y-4 reveal reveal-left ${infoVisible ? 'is-visible' : ''}`}>
                        <div className="leaf rounded-[4px] p-5 pt-6">
                            <div className="flex items-center justify-between mb-2.5">
                                <h2 className="text-[13px] font-bold [font-stretch:78%] text-slate-700">Where we are</h2>
                                <span className="seam ml-3 flex-1" />
                            </div>
                            <p className="text-sm text-slate-700 whitespace-pre-line leading-relaxed">{brand.address || brand.city || "Ask the front desk for directions."}</p>
                        </div>

                        <div className="leaf rounded-[4px] p-5 pt-6">
                            <div className="flex items-center justify-between mb-2.5">
                                <h2 className="text-[13px] font-bold [font-stretch:78%] text-slate-700">Call the desk</h2>
                                <span className="seam ml-3 flex-1" />
                            </div>
                            <p className="font-display text-2xl font-medium text-slate-900 ">
                                {brand.phone ? `+91 ${brand.phone}` : 'Contact Desk'}
                            </p>
                            <p className="text-xs text-slate-500 mt-0.5">Mon–Sat · 9:00 AM to 6:00 PM</p>
                        </div>

                        <div className="leaf rounded-[4px] p-5 pt-6">
                            <div className="flex items-center justify-between mb-2.5">
                                <h2 className="text-[13px] font-bold [font-stretch:78%] text-slate-700">Email</h2>
                                <span className="seam ml-3 flex-1" />
                            </div>
                            <p className="text-sm text-slate-700 break-all">{brand.email}</p>
                        </div>

                        <div className="h-60 bg-white rounded-xl border border-slate-200 overflow-hidden relative">
                            <iframe
                                title={`${brand.fullName} location on Google Maps`}
                                src={`https://maps.google.com/maps?q=${encodeURIComponent(brand.address || brand.fullName)}&t=&z=15&ie=UTF8&iwloc=&output=embed`}
                                width="100%"
                                height="100%"
                                style={{ border: 0, filter: 'grayscale(.35) contrast(.95)' }}
                                allowFullScreen
                                loading="lazy"
                            />
                        </div>
                    </div>

                    {/* Inquiry Form */}
                    <div
                        ref={formRef}
                        className={`md:col-span-7 rounded-xl bg-white border border-slate-200 p-6 sm:p-8 reveal reveal-right ${
                            formVisible ? 'is-visible' : ''
                        }`}
                    >
                        <h2 className="font-display text-2xl sm:text-3xl font-medium tracking-[-0.03em] text-slate-900 mb-1 ">
                            Send an Inquiry
                        </h2>
                        <p className="text-xs text-slate-600 mb-6">Our desk team typically responds within a few hours.</p>

                        {status === 'success' ? (
                            <div className="bg-emerald-500/10 border border-emerald-500/25 rounded-xl p-6 text-center">
                                <CheckCircle size={32} className="mx-auto mb-3 text-emerald-400" />
                                <h3 className="text-lg font-bold text-emerald-400 mb-2">Inquiry Received</h3>
                                <p className="text-sm text-slate-700 mb-6">
                                    Thank you for reaching out. Our team will get back to you shortly.
                                </p>
                                <button
                                    type="button"
                                    onClick={() => setStatus('idle')}
                                    className="px-6 py-2.5 bg-slate-100 hover:bg-slate-100 border border-slate-200 rounded-lg text-slate-900 text-sm font-semibold transition-colors"
                                >
                                    Send Another Inquiry
                                </button>
                            </div>
                        ) : (
                            <form onSubmit={handleSubmit} className="space-y-4">
                                {status === 'error' && (
                                    <div className="p-4 bg-rose-500/10 border border-rose-500/25 rounded-lg flex items-center gap-3 text-rose-400 text-sm">
                                        <AlertCircle size={18} />
                                        <p>{errorMessage}</p>
                                    </div>
                                )}

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    <div>
                                        <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                                            First Name
                                        </label>
                                        <input
                                            type="text"
                                            name="firstName"
                                            required
                                            value={formData.firstName}
                                            onChange={handleChange}
                                            className="input-dark"
                                            placeholder="First name"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                                            Last Name
                                        </label>
                                        <input
                                            type="text"
                                            name="lastName"
                                            required
                                            value={formData.lastName}
                                            onChange={handleChange}
                                            className="input-dark"
                                            placeholder="Last name"
                                        />
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    <div>
                                        <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                                            Email
                                        </label>
                                        <input
                                            type="email"
                                            name="email"
                                            required
                                            value={formData.email}
                                            onChange={handleChange}
                                            className="input-dark"
                                            placeholder="you@example.com"
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                                            Phone
                                        </label>
                                        <input
                                            type="tel"
                                            name="phone"
                                            required
                                            value={formData.phone}
                                            onChange={handleChange}
                                            className="input-dark"
                                            placeholder="+91"
                                        />
                                    </div>
                                </div>

                                <div>
                                    <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                                        Subject
                                    </label>
                                    <input
                                        type="text"
                                        name="subject"
                                        required
                                        value={formData.subject}
                                        onChange={handleChange}
                                        className="input-dark"
                                        placeholder="Membership, Personal Training, or Tour"
                                    />
                                </div>

                                <div>
                                    <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                                        Message
                                    </label>
                                    <textarea
                                        rows={4}
                                        name="message"
                                        required
                                        value={formData.message}
                                        onChange={handleChange}
                                        className="input-dark resize-none"
                                        placeholder="Tell us what you are looking for..."
                                    />
                                </div>

                                <button
                                    type="submit"
                                    disabled={status === 'loading'}
                                    className="press-effect w-full bg-brand-500 hover:bg-brand-hover active:bg-brand-press text-brand-contrast font-bold py-3.5 rounded-lg transition flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {status === 'loading' ? (
                                        <>
                                            Sending... <Loader2 className="animate-spin" size={18} />
                                        </>
                                    ) : (
                                        <>
                                            Submit Inquiry <Send size={16} />
                                        </>
                                    )}
                                </button>
                            </form>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
