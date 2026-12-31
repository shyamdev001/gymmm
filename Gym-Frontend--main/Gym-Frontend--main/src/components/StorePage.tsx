import { useSEO } from '../hooks/useSEO';
import React, { useState, useEffect, useRef } from 'react';
import { refName } from '../utils/refs';
import { ShoppingCart, Plus, Minus, Search, X, QrCode, CheckCircle2, ShoppingBag, Banknote, TrendingUp, Tag } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { API_BASE_URL } from '../config/urls';
import { getProducts, getCategories, createSale, Product, ProductCategory } from '../utils/storeApi';
import { apiFetch } from '../utils/apiFetch';
import { useBrand } from '../hooks/useBrand';
import { formatINR } from '../utils/money';
import { validateCheckoutContact } from '../utils/storeCheckout';
import { CHECKOUT_MAX_UNITS, LIMITS, normalizeEmail } from '../utils/memberValidate';
import ProductImage from './ProductImage';
import { typePhone } from '../utils/helpers';

/** Shown when the cart would go over the online order limit (the server turns those down). */
const UNIT_LIMIT_MESSAGE = `You can order up to ${CHECKOUT_MAX_UNITS} items online. For more, please order at the front desk.`;

const StorePage: React.FC = () => {
  const brand = useBrand();
  useSEO({ canonicalPath: '/store' });
    const navigate = useNavigate();
    const [products, setProducts] = useState<Product[]>([]);
    const [categories, setCategories] = useState<ProductCategory[]>([]);
    const [loading, setLoading] = useState(true);
    const [activeCategory, setActiveCategory] = useState<string>('All');
    const [cart, setCart] = useState<{ product: Product; quantity: number }[]>([]);
    const [isCartOpen, setIsCartOpen] = useState(false);
    const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');

    // Offer Popup State
    const [showOfferPopup, setShowOfferPopup] = useState(false);
    const [offerProduct, setOfferProduct] = useState<Product | null>(null);

    // Checkout State
    const [customerEmail, setCustomerEmail] = useState('');
    const [customerName, setCustomerName] = useState('');
    const [customerPhone, setCustomerPhone] = useState('');
    const [paymentMode, setPaymentMode] = useState<'online' | 'cash'>('online');
    const [isProcessing, setIsProcessing] = useState(false);
    const [contactError, setContactError] = useState<{ field: 'phone' | 'email'; message: string } | null>(null);

    useEffect(() => {
        document.title = `${brand.name} Store | Buy Supplements & Gym Gear Online${brand.city ? ` | ${brand.city}` : ''}`;
        fetchData();
    }, []);

    const fetchData = async () => {
        try {
            const [prodData, catData] = await Promise.all([getProducts(), getCategories()]);
            setProducts(prodData);
            setCategories(catData);

            // Check for offers
            const discountedProducts = prodData.filter(p => (p.discount || 0) > 0 && p.stockQuantity > 0);
            if (discountedProducts.length > 0) {
                // Find highest discount
                const bestOffer = discountedProducts.reduce((prev, current) =>
                    (prev.discount || 0) > (current.discount || 0) ? prev : current
                );

                // transform session storage check to local component for now to ensure it works directly
                const hasSeen = sessionStorage.getItem('hasSeenOffer');
                if (!hasSeen) {
                    setOfferProduct(bestOffer);
                    setShowOfferPopup(true);
                    sessionStorage.setItem('hasSeenOffer', 'true');
                }
            }
        } catch (error: any) {
            toast.error('Failed to load store data');
        } finally {
            setLoading(false);
        }
    };

    const addToCart = (product: Product) => {
        setCart(prev => {
            const existing = prev.find(item => item.product._id === product._id);
            if (prev.reduce((n, item) => n + item.quantity, 0) >= CHECKOUT_MAX_UNITS) {
                toast.error(UNIT_LIMIT_MESSAGE, { id: 'store-unit-limit' });
                return prev;
            }
            if (existing) {
                if (existing.quantity >= product.stockQuantity) {
                    toast.error('Max stock reached');
                    return prev;
                }
                return prev.map(item =>
                    item.product._id === product._id
                        ? { ...item, quantity: item.quantity + 1 }
                        : item
                );
            }
            return [...prev, { product, quantity: 1 }];
        });
        toast.success('Added to cart');
    };

    const updateQuantity = (productId: string, delta: number) => {
        setCart(prev => prev.map(item => {
            if (item.product._id === productId) {
                const newQty = item.quantity + delta;
                if (delta > 0 && prev.reduce((n, it) => n + it.quantity, 0) + delta > CHECKOUT_MAX_UNITS) {
                    toast.error(UNIT_LIMIT_MESSAGE, { id: 'store-unit-limit' });
                    return item;
                }
                if (newQty > item.product.stockQuantity) {
                    toast.error('Max stock reached');
                    return item;
                }
                return { ...item, quantity: Math.max(0, newQty) };
            }
            return item;
        }).filter(item => item.quantity > 0));
    };

    const calculateItemPrice = (product: Product) => {
        if (product.discount && product.discount > 0) {
            // Rounded to whole rupees — must match server storeController
            return Math.round(product.price - (product.price * product.discount / 100));
        }
        return product.price;
    };

    const cartCount = cart.reduce((a, b) => a + b.quantity, 0);
    const cartTotal = cart.reduce((sum, item) => sum + (calculateItemPrice(item.product) * item.quantity), 0);
    const originalTotal = cart.reduce((sum, item) => sum + (item.product.price * item.quantity), 0);
    const totalSavings = originalTotal - cartTotal;

    // Sale created but payment setup failed: { saleId, signature of the cart it was for }.
    // Also mirrored in state so the form can lock contact details while it exists.
    const pendingSaleRef = useRef<{ saleId: string; signature: string } | null>(null);
    const [pendingSaleId, setPendingSaleId] = useState<string | null>(null);
    const setPendingSale = (v: { saleId: string; signature: string } | null) => {
        pendingSaleRef.current = v;
        setPendingSaleId(v?.saleId ?? null);
    };

    const handleCheckout = async (e: React.FormEvent) => {
        e.preventDefault();
        if (isProcessing) return;
        if (cart.length === 0) { toast.error('Your cart is empty.'); return; }
        if (cart.reduce((n, item) => n + item.quantity, 0) > CHECKOUT_MAX_UNITS) { toast.error(UNIT_LIMIT_MESSAGE); return; }
        const contact = validateCheckoutContact(customerPhone, customerEmail);
        if (!contact.ok) {
            setContactError({ field: contact.field, message: contact.message });
            document.getElementById(`checkout-${contact.field}`)?.focus();
            return;
        }
        setContactError(null);

        try {
            setIsProcessing(true);

            const payload = {
                items: cart.map(item => ({
                    productId: item.product._id,
                    quantity: item.quantity
                })),
                customerEmail: normalizeEmail(contact.email),
                customerName: customerName.trim().slice(0, 80),
                customerPhone: contact.phone,
                paymentMode,
                paidAmount: 0 // Payment is recorded via Payment system if online
            };

            // If the last attempt created the sale (stock already deducted) but payment setup
            // failed, reuse THAT sale instead of placing a duplicate order. The signature is the
            // cart only: switching to cash (or retrying online) must not create a second order.
            // Contact details are locked in the form while a pending sale exists, because the
            // public checkout has no endpoint to edit an already-created order.
            const cartSignature = JSON.stringify(payload.items);
            const pending = pendingSaleRef.current;
            let saleId: string;
            if (pending && pending.signature === cartSignature) {
                saleId = pending.saleId;
            } else {
                if (pending) {
                    // Cart changed after a failed payment: the old order stays reserved for the desk
                    toast(`Previous order ${pending.saleId.slice(-6).toUpperCase()} is kept for the gym desk; placing a new order for the updated cart.`, { duration: 6000 });
                    setPendingSale(null);
                }
                const saleResponse = await createSale(payload);
                saleId = saleResponse._id;
            }

            // If online payment, create payment record and redirect
            if (paymentMode === 'online' && saleId) {
                try {
                    const paymentResponse = await apiFetch(`${API_BASE_URL}/api/payments/create-store`, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                        },
                        body: JSON.stringify({
                            saleId: saleId,
                            amount: cartTotal,
                            customerName: customerName || 'Store Customer'
                        }),
                    });

                    const paymentData = await paymentResponse.json();

                    if (!paymentResponse.ok || paymentData.status !== 'success') {
                        throw new Error(paymentData.message || 'Failed to create payment');
                    }

                    // Store payment data in localStorage for the payment page
                    localStorage.setItem(`payment_${paymentData.data.orderId}`, JSON.stringify(paymentData.data));

                    setPendingSale(null);
                    toast.success('Order created! Please complete your payment.');
                    setCart([]);
                    setIsCheckoutOpen(false);
                    navigate(`/payment/${paymentData.data.orderId}`, { state: { emailReceipt: Boolean(payload.customerEmail) } });
                    return;
                } catch (paymentError: any) {
                    console.error('Error creating store payment:', paymentError);
                    // Do NOT fall through to "Order placed successfully!" / clearing the cart.
                    // Remember the sale so "Place Order" again only retries the payment step.
                    setPendingSale({ saleId, signature: cartSignature });
                    toast.error(
                        `Payment setup failed (order ref ${String(saleId).slice(-6).toUpperCase()}). ` +
                        'Tap Place Order again to retry, or contact the gym desk.',
                        { duration: 8000 }
                    );
                    return;
                }
            }

            const wasPending = pendingSaleRef.current?.saleId === saleId;
            setPendingSale(null);
            toast.success(wasPending
                ? `Order ${String(saleId).slice(-6).toUpperCase()} confirmed — please pay at the gym counter.`
                : 'Order placed successfully!');
            setCart([]);
            setIsCheckoutOpen(false);
            setIsCartOpen(false);
            // Wait a bit to refresh stock
            setTimeout(fetchData, 1000);

        } catch (error: any) {
            toast.error(error.message || 'Checkout failed');
        } finally {
            setIsProcessing(false);
        }
    };

    const filteredProducts = products.filter(p => {
        const matchesSearch = p.name.toLowerCase().includes(searchTerm.toLowerCase());
        const matchCategory = activeCategory === 'All' ||
            (p.category && typeof p.category === 'object' ? refName(p.category as any) === activeCategory : p.category === activeCategory);
        return matchesSearch && matchCategory;
    });

    if (loading) return (
        <div className="site-wrap py-10" role="status" aria-label="Loading the store">
            <div className="skeleton h-9 w-56" />
            <div className="mt-8 grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
                {Array.from({ length: 8 }, (_, n) => (
                    <div key={n} className="site-card overflow-hidden"><div className="skeleton aspect-square !rounded-none" /><div className="space-y-2 p-4"><div className="skeleton h-4 w-3/4" /><div className="skeleton h-6 w-20" /><div className="skeleton mt-3 h-11 w-full" /></div></div>
                ))}
            </div>
        </div>
    );

    return (
        <div className="min-h-screen bg-[rgb(var(--paper))] font-sans text-slate-900 flex flex-col">
            {/* Sub-header Search & Categories */}
            <header className="sticky top-16 z-40 border-b border-slate-200 bg-white/95 text-slate-900 backdrop-blur-md md:top-[68px]">
                <div className="site-wrap pt-3">
                    <div className="flex md:flex-row items-center gap-4 justify-between">
                        {/* Search Bar */}
                        <div className="flex-1 w-full max-w-2xl relative">
                            <div className="flex w-full">
                                <div className="relative w-full">
                                    <input
                                        type="search"
                                        aria-label="Search the store"
                                        placeholder="Search products"
                                        value={searchTerm}
                                        onChange={(e) => setSearchTerm(e.target.value)}
                                        className="site-input !rounded-r-none !border-r-0 !min-h-[44px]"
                                    />
                                </div>
                                <button
                                    type="button"
                                    aria-label="Search store"
                                    className="flex min-w-[48px] items-center justify-center rounded-r-[10px] border border-slate-300 bg-slate-50 px-4 text-slate-600 hover:bg-slate-100"
                                >
                                    <Search className="w-4 h-4" />
                                </button>
                            </div>
                        </div>

                        {/* Cart Action */}
                        <div className="flex items-center gap-4 min-w-max ml-auto">
                            <button
                                type="button"
                                onClick={() => setIsCartOpen(true)}
                                aria-label={`Cart, ${cartCount} item${cartCount === 1 ? '' : 's'}`}
                                className="site-btn site-btn-line site-btn-sm relative"
                            >
                                <div className="relative">
                                    <ShoppingCart className="h-[18px] w-[18px]" aria-hidden="true" />
                                    {cart.length > 0 && (
                                        <span className="absolute -right-2.5 -top-2.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-brand-500 px-1 text-[11px] font-bold tabular-nums text-brand-contrast">
                                            {cart.reduce((a, b) => a + b.quantity, 0)}
                                        </span>
                                    )}
                                </div>
                                <span className="hidden sm:inline">Cart</span>
                            </button>
                        </div>
                    </div>

                    {/* Category Navigation Bar */}
                    <div className={`no-scrollbar gap-2 overflow-x-auto pb-3 ${categories.length ? 'mt-2 flex' : 'hidden'}`}>
                        {['All', ...categories.map(c => c.name)].map(cat => (
                            <button
                                key={cat}
                                type="button"
                                onClick={() => setActiveCategory(cat)}
                                aria-pressed={activeCategory === cat}
                                className={`inline-flex min-h-[40px] shrink-0 items-center whitespace-nowrap rounded-full border px-4 text-[14px] font-medium transition-colors ${activeCategory === cat
                                    ? 'border-slate-900 bg-slate-900 text-white'
                                    : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400'
                                    }`}
                            >
                                {cat}
                            </button>
                        ))}
                    </div>
                </div>
            </header>

            {/* Main Content */}
            <div className="site-wrap flex-grow py-8 sm:py-10">
                <div className="mb-6 flex items-end justify-between gap-3">
                    <div>
                        <h1 className="text-[26px] font-bold tracking-[-0.02em] sm:text-[32px]">
                            {activeCategory === 'All' ? 'Store' : activeCategory}
                        </h1>
                    </div>
                    <span className="shrink-0 text-[14px] tabular-nums text-slate-500">{filteredProducts.length} {filteredProducts.length === 1 ? 'item' : 'items'}</span>
                </div>

                {/* Product Grid */}
                <div className="enter-stagger grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
                    {filteredProducts.map(product => (
                        <div key={product._id} className="lift group relative flex h-full flex-col overflow-hidden rounded-[16px] border border-slate-200 bg-white">
                            {product.stockQuantity === 0 && (
                                <div className="chip chip-bad absolute left-3 top-3 z-10">
                                    Out of Stock
                                </div>
                            )}

                            {/* Clean Studio Frame for Product Photos */}
                            <div className="p-2 pb-0 sm:p-3 sm:pb-0">
                                <div className="relative flex aspect-square items-center justify-center overflow-hidden rounded-[12px] bg-slate-50 p-3 sm:p-4">
                                    <ProductImage
                                        src={product.image}
                                        alt={product.name}
                                        className={`max-h-full max-w-full object-contain transition-transform duration-500 group-hover:scale-105 ${product.stockQuantity === 0 ? 'opacity-50 grayscale' : ''}`}
                                        fallbackClassName="h-full w-full rounded-lg"
                                    />
                                </div>
                            </div>

                            {/* Content */}
                            <div className="flex flex-1 flex-col p-3 sm:p-4">
                                <div className="mb-1 text-[12px] font-medium text-slate-500">
                                    {refName(product.category as any, 'General')}
                                </div>
                                <h3 className="mb-1.5 line-clamp-2 text-[14.5px] font-semibold leading-snug text-slate-900 sm:text-[15.5px]" title={product.name}>
                                    {product.name}
                                </h3>

                                {product.stockQuantity > 0 && (product.totalSold ?? 0) > 0 ? (
                                    <div className="flex items-center mb-2">
                                        <span className="chip chip-brand">
                                            <TrendingUp className="w-3 h-3" />
                                            {product.totalSold} sold
                                        </span>
                                    </div>
                                ) : (
                                    <div className="flex items-center mb-2">
                                        <span className={`text-[11px] font-medium ${product.stockQuantity > 0 ? 'text-slate-500' : 'text-rose-700'}`}>
                                            {product.stockQuantity > 0 ? 'In Stock' : 'Sold out'}
                                        </span>
                                    </div>
                                )}

                                <div className="mt-auto flex flex-col gap-3 pt-3">
                                    <div className="flex items-baseline gap-2 flex-wrap">
                                        <span className="font-numeral text-[20px] sm:text-[22px]">
                                            {formatINR(calculateItemPrice(product))}
                                        </span>
                                        {(product.discount ?? 0) > 0 ? (
                                            <>
                                                <span className="text-xs text-slate-500 line-through tabular-nums">{formatINR(product.price)}</span>
                                                <span className="whitespace-nowrap text-[12px] font-semibold text-emerald-600">Save {product.discount}%</span>
                                            </>
                                        ) : null}
                                    </div>

                                    <button
                                        type="button"
                                        onClick={() => addToCart(product)}
                                        disabled={product.stockQuantity === 0}
                                        className="site-btn site-btn-primary site-btn-sm w-full disabled:!bg-slate-100 disabled:!text-slate-500 disabled:!opacity-100"
                                    >
                                        {product.stockQuantity === 0 ? 'Out of Stock' : 'Add to Cart'}
                                    </button>
                                </div>
                            </div>
                        </div>
                    ))}
                </div>

                {filteredProducts.length === 0 && (
                    <div className="site-card empty mt-6">
                        <span className="empty-icon"><ShoppingBag size={20} aria-hidden="true" /></span>
                        {products.length === 0 ? (
                            <>
                                <b>Nothing in the store yet</b>
                                <p className="text-[14px]">Ask at the front desk about supplements and gear.</p>
                            </>
                        ) : (
                            <>
                                <b>No products found</b>
                                <p className="text-[14px]">Try adjusting your search or category filter.</p>
                                <button
                                    type="button"
                                    onClick={() => { setSearchTerm(''); setActiveCategory('All'); }}
                                    className="site-btn site-btn-line site-btn-sm mt-3"
                                >
                                    Clear all filters
                                </button>
                            </>
                        )}
                    </div>
                )}
            </div>

            {/* Cart Drawer */}
            {isCartOpen && (
                <div className="fixed inset-0 z-50 flex justify-end transition-opacity duration-300">
                    <div aria-hidden="true" className="modal-backdrop absolute inset-0" onClick={() => setIsCartOpen(false)} />
                    <div role="dialog" aria-modal="true" aria-labelledby="store-cart-title" className="relative w-full max-w-md bg-white border-l border-slate-200 shadow-2xl h-full flex flex-col animate-slideInRight text-slate-900">
                        <div className="p-5 border-b border-slate-200 flex justify-between items-center bg-white">
                            <h2 id="store-cart-title" className="flex items-center gap-2 text-[19px] font-semibold">
                                <ShoppingCart className="h-5 w-5 text-slate-500" aria-hidden="true" /> Shopping Cart
                            </h2>
                            <button type="button" onClick={() => setIsCartOpen(false)} aria-label="Close cart" className="text-slate-600 hover:text-slate-900 w-11 h-11 flex items-center justify-center hover:bg-slate-100 rounded-lg transition">
                                <X className="w-5 h-5" aria-hidden="true" />
                            </button>
                        </div>

                        <div className="flex-1 overflow-y-auto custom-scrollbar p-5 space-y-3">
                            {cart.length === 0 ? (
                                <div className="flex flex-col items-center justify-center h-64 text-center">
                                    <div className="bg-slate-100 border border-slate-200 p-5 rounded-full mb-4">
                                        <ShoppingCart className="w-9 h-9 text-slate-500" />
                                    </div>
                                    <h3 className="text-base font-bold text-slate-900">Your cart is empty</h3>
                                    <p className="text-slate-600 text-xs mt-1 mb-5">Browse supplements and gear to add items.</p>
                                    <button
                                        type="button"
                                        onClick={() => setIsCartOpen(false)}
                                        className="site-btn site-btn-line site-btn-sm"
                                    >
                                        Continue Shopping
                                    </button>
                                </div>
                            ) : (
                                cart.map(item => (
                                    <div key={item.product._id} className="flex gap-4 p-3.5 border border-slate-200 rounded-xl bg-white">
                                        <div className="w-20 h-20 bg-white rounded-lg flex items-center justify-center p-2 flex-shrink-0">
                                            <ProductImage src={item.product.image} className="w-full h-full object-contain" alt={item.product.name} fallbackClassName="h-full w-full rounded-md" />
                                        </div>
                                        <div className="flex-1 flex flex-col justify-between min-w-0">
                                            <div>
                                                <h4 className="font-semibold text-sm text-slate-900 line-clamp-1">{item.product.name}</h4>
                                                <div className="flex items-center gap-2 mt-1">
                                                    <span className="text-sm font-bold text-slate-900 tabular-nums">{formatINR(calculateItemPrice(item.product))}</span>
                                                    {item.quantity > 1 && <span className="text-xs text-slate-500">Each</span>}
                                                    {(item.product.discount ?? 0) > 0 && (
                                                        <span className="chip chip-ok">-{item.product.discount}%</span>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="flex justify-between items-center mt-3">
                                                <div className="flex items-center border border-slate-200 rounded-lg bg-white">
                                                    <button type="button" onClick={() => updateQuantity(item.product._id, -1)} aria-label={item.quantity === 1 ? `Remove ${item.product.name}` : `One less ${item.product.name}`} className="w-11 h-11 flex items-center justify-center hover:bg-slate-100 text-slate-700 rounded-l-lg transition"><Minus className="w-4 h-4" aria-hidden="true" /></button>
                                                    <span className="text-sm font-bold w-8 text-center tabular-nums" aria-live="polite">{item.quantity}</span>
                                                    <button type="button" onClick={() => updateQuantity(item.product._id, 1)} aria-label={`One more ${item.product.name}`} className="w-11 h-11 flex items-center justify-center hover:bg-slate-100 text-slate-700 rounded-r-lg transition"><Plus className="w-4 h-4" aria-hidden="true" /></button>
                                                </div>
                                                <span className="text-[14px] font-semibold tabular-nums">{formatINR(calculateItemPrice(item.product) * item.quantity)}</span>
                                            </div>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>

                        {cart.length > 0 && (
                            <div className="p-5 border-t border-slate-200 bg-white">
                                <div className="space-y-2.5 mb-5 text-sm">
                                    <div className="flex justify-between text-slate-600">
                                        <span>Subtotal ({cart.reduce((a, b) => a + b.quantity, 0)} items)</span>
                                        <span className="tabular-nums">{formatINR(cartTotal)}</span>
                                    </div>
                                    <div className="flex justify-between text-lg font-bold text-slate-900 pt-3 border-t border-slate-200">
                                        <span>Total</span>
                                        <span className="text-xl tabular-nums">{formatINR(cartTotal)}</span>
                                    </div>
                                    <p className="text-center text-[12.5px] text-slate-500">Collect your order at the front desk.</p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => { setIsCartOpen(false); setIsCheckoutOpen(true); }}
                                    className="site-btn site-btn-primary w-full"
                                >
                                    Proceed to Checkout
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Checkout Modal */}
            {isCheckoutOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4">
                    <div aria-hidden="true" className="modal-backdrop absolute inset-0" onClick={() => setIsCheckoutOpen(false)} />
                    <form
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="store-checkout-title"
                        noValidate
                        onSubmit={handleCheckout}
                        className="relative bg-white sm:rounded-xl w-full max-w-4xl h-full sm:h-auto sm:max-h-[90vh] overflow-hidden shadow-2xl border border-slate-200 flex flex-col text-slate-900"
                    >
                        <div className="px-6 py-4 border-b border-slate-200 flex justify-between items-center bg-white sticky top-0 z-20">
                            <h2 id="store-checkout-title" className="flex items-center gap-2 text-[20px] font-semibold">
                                <ShoppingBag className="h-5 w-5 text-slate-500" aria-hidden="true" /> Checkout
                            </h2>
                            <button type="button" onClick={() => setIsCheckoutOpen(false)} aria-label="Close checkout" className="w-11 h-11 flex items-center justify-center hover:bg-slate-100 rounded-lg text-slate-600 hover:text-slate-900 transition-colors">
                                <X className="w-5 h-5" aria-hidden="true" />
                            </button>
                        </div>

                        <div className="flex-1 overflow-y-auto custom-scrollbar flex flex-col md:flex-row">
                            <div className="w-full md:w-3/5 p-6 md:p-8 space-y-8">
                                <div className="space-y-6">
                                    <section>
                                        <h3 className="mb-4 flex items-center gap-2 text-[16px] font-semibold text-slate-900">
                                            <span>Customer Details</span>
                                        </h3>
                                        <div className="grid gap-4">
                                            <div>
                                                {pendingSaleId && (
                                                    <p className="site-note site-note-warn mb-3">
                                                        Order {pendingSaleId.slice(-6).toUpperCase()} is already created with these details. Retry payment, switch to cash, or ask the gym desk to update them.
                                                    </p>
                                                )}
                                                <label htmlFor="checkout-email" className="site-label">Email</label>
                                                <input
                                                    id="checkout-email"
                                                    type="email"
                                                    autoComplete="email"
                                                    inputMode="email"
                                                    autoCapitalize="none"
                                                    spellCheck={false}
                                                    maxLength={LIMITS.email}
                                                    placeholder="you@example.com"
                                                    value={customerEmail}
                                                    disabled={Boolean(pendingSaleId)}
                                                    onChange={e => { setCustomerEmail(e.target.value); if (contactError) setContactError(null); }}
                                                    aria-invalid={contactError?.field === 'email' || undefined}
                                                    aria-describedby={contactError?.field === 'email' ? 'checkout-contact-hint checkout-contact-error' : 'checkout-contact-hint'}
                                                    className="site-input disabled:opacity-60"
                                                />
                                                <p id="checkout-contact-hint" className="text-[11px] text-slate-500 mt-1">Add your email or mobile number for order updates.</p>
                                                {contactError?.field === 'email' && (
                                                    <p id="checkout-contact-error" role="alert" className="text-xs text-rose-700 mt-1">{contactError.message}</p>
                                                )}
                                            </div>
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                                <div>
                                                    <label htmlFor="checkout-name" className="site-label">Full Name</label>
                                                    <input
                                                        id="checkout-name"
                                                        autoComplete="name"
                                                        type="text"
                                                        maxLength={80}
                                                        placeholder="Full Name"
                                                        value={customerName}
                                                        disabled={Boolean(pendingSaleId)}
                                                        onChange={e => setCustomerName(e.target.value)}
                                                        className="site-input disabled:opacity-60"
                                                    />
                                                </div>
                                                <div>
                                                    <label htmlFor="checkout-phone" className="site-label">Mobile</label>
                                                    <input
                                                        id="checkout-phone"
                                                        type="tel"
                                                        autoComplete="tel"
                                                        inputMode="tel"
                                                        maxLength={LIMITS.phoneInput}
                                                        placeholder="10 digits"
                                                        value={customerPhone}
                                                        disabled={Boolean(pendingSaleId)}
                                                        onChange={e => { setCustomerPhone(typePhone(e.target.value)); if (contactError) setContactError(null); }}
                                                        aria-invalid={contactError?.field === 'phone' || undefined}
                                                        aria-describedby={contactError?.field === 'phone' ? 'checkout-phone-error checkout-contact-hint' : 'checkout-contact-hint'}
                                                        className="site-input disabled:opacity-60"
                                                    />
                                                    {contactError?.field === 'phone' && (
                                                        <p id="checkout-phone-error" role="alert" className="text-xs text-rose-700 mt-1">{contactError.message}</p>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    </section>

                                    <section>
                                        <h3 className="mb-4 flex items-center gap-2 text-[16px] font-semibold text-slate-900">
                                            <span>Payment Method</span>
                                        </h3>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                            <button
                                                type="button"
                                                aria-pressed={paymentMode === 'online'}
                                                onClick={() => setPaymentMode('online')}
                                                className="site-choice !min-h-[56px]"
                                            >
                                                <QrCode className="h-5 w-5" aria-hidden="true" />
                                                <span>UPI / QR Code</span>
                                            </button>
                                            <button
                                                type="button"
                                                aria-pressed={paymentMode === 'cash'}
                                                onClick={() => setPaymentMode('cash')}
                                                className="site-choice !min-h-[56px]"
                                            >
                                                <Banknote className="h-5 w-5" aria-hidden="true" />
                                                <span>Pay at Counter</span>
                                            </button>
                                        </div>
                                    </section>
                                </div>
                            </div>

                            <div className="w-full md:w-2/5 bg-white border-t md:border-t-0 md:border-l border-slate-200 p-6 md:p-8 flex flex-col">
                                <div className="flex-1">
                                    <h3 className="mb-4 text-[17px] font-semibold">Order Summary</h3>
                                    <div className="space-y-3.5 mb-6 max-h-48 md:max-h-none overflow-y-auto pr-2 custom-scrollbar">
                                        {cart.map(item => {
                                            const originalItemTotal = item.product.price * item.quantity;
                                            const finalItemTotal = calculateItemPrice(item.product) * item.quantity;
                                            const hasDiscount = (item.product.discount ?? 0) > 0;

                                            return (
                                                <div key={item.product._id} className="flex justify-between items-start text-sm">
                                                    <div className="flex flex-col flex-1 pr-4">
                                                        <span className="text-slate-800 font-medium">
                                                            {item.quantity}x {item.product.name}
                                                        </span>
                                                        {hasDiscount && (
                                                            <span className="text-xs text-emerald-600">
                                                                -{item.product.discount}% applied
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="flex flex-col items-end">
                                                        <span className="font-bold text-slate-900 tabular-nums">{formatINR(finalItemTotal)}</span>
                                                        {hasDiscount && (
                                                            <span className="text-xs text-slate-500 line-through tabular-nums">{formatINR(originalItemTotal)}</span>
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>

                                    <div className="border-t border-slate-200 pt-4 space-y-2">
                                        <div className="flex justify-between text-xs text-slate-600">
                                            <span>Subtotal</span>
                                            <span className="tabular-nums">{formatINR(originalTotal)}</span>
                                        </div>
                                        {totalSavings > 0 && (
                                            <div className="flex justify-between text-xs font-medium text-emerald-600">
                                                <span>Savings</span>
                                                <span className="tabular-nums">-{formatINR(totalSavings)}</span>
                                            </div>
                                        )}
                                        <div className="flex justify-between text-lg font-bold text-slate-900 pt-3 border-t border-slate-200 mt-2">
                                            <span>Total Amount</span>
                                            <span className="tabular-nums">{formatINR(cartTotal)}</span>
                                        </div>
                                    </div>

                                    <div className="mt-6">
                                        <div className="bg-white p-3.5 rounded-lg border border-slate-200 mb-5 text-center">
                                            {paymentMode === 'online' ? (
                                                <>
                                                    <p className="font-semibold text-slate-900 text-xs">UPI QR generated next</p>
                                                    <p className="text-slate-600 text-[11px] mt-0.5">Exact order QR displays after placing order.</p>
                                                </>
                                            ) : (
                                                <>
                                                    <p className="text-xs font-semibold text-emerald-700">Pay at Reception Counter</p>
                                                    <p className="text-slate-600 text-[11px] mt-0.5">Complete cash payment upon collection.</p>
                                                </>
                                            )}
                                        </div>

                                        <button
                                            type="submit"
                                            disabled={isProcessing}
                                            className="site-btn site-btn-primary w-full"
                                        >
                                            {isProcessing ? <span className="btn-spinner" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4" aria-hidden="true" />}
                                            {paymentMode === 'online' ? 'Confirm & Pay' : 'Place Cash Order'}
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </form>
                </div>
            )}

            {/* Special Offer Popup */}
            {showOfferPopup && offerProduct && (
                <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 animate-fadeIn">
                    <div className="modal-backdrop absolute inset-0" onClick={() => setShowOfferPopup(false)} />
                    <div className="modal-card enter w-full max-w-md overflow-hidden text-slate-900">
                        <div className="relative border-b border-slate-200 p-4 text-center">
                            <h3 className="flex items-center justify-center gap-2 text-[19px] font-semibold">
                                <Tag className="w-5 h-5" />
                                Featured Offer
                            </h3>
                            <button
                                type="button"
                                onClick={() => setShowOfferPopup(false)}
                                className="absolute right-1.5 top-1.5 flex h-11 w-11 items-center justify-center rounded-[10px] text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                                aria-label="Close offer"
                            >
                                <X className="w-5 h-5" aria-hidden="true" />
                            </button>
                        </div>

                        <div className="p-6 text-center">
                            <div className="w-32 h-32 mx-auto mb-4 bg-white rounded-lg p-2 flex items-center justify-center">
                                <ProductImage
                                    src={offerProduct.image}
                                    alt={offerProduct.name}
                                    className="max-w-full max-h-full object-contain"
                                    fallbackClassName="h-full w-full rounded-md"
                                />
                            </div>

                            <h4 className="text-lg font-bold text-slate-900 mb-2 line-clamp-2">{offerProduct.name}</h4>
                            <p className="text-slate-600 text-xs mb-4">Exclusive club offer available while stocks last.</p>

                            <div className="bg-white rounded-lg p-3 mb-6 border border-slate-200">
                                <div className="flex items-center justify-center gap-3">
                                    <span className="text-slate-500 line-through text-base tabular-nums">{formatINR(offerProduct.price)}</span>
                                    <span className="font-numeral text-[30px]">
                                        {formatINR(calculateItemPrice(offerProduct))}
                                    </span>
                                </div>
                                <div className="mt-1 text-xs font-bold text-emerald-600">
                                    Save {offerProduct.discount}% Today
                                </div>
                            </div>

                            <div className="space-y-3">
                                <button
                                    type="button"
                                    onClick={() => {
                                        addToCart(offerProduct);
                                        setShowOfferPopup(false);
                                    }}
                                    className="site-btn site-btn-primary w-full"
                                >
                                    <ShoppingCart className="w-4 h-4" />
                                    Add to Cart
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setShowOfferPopup(false)}
                                    className="text-slate-600 hover:text-slate-900 text-xs font-medium transition"
                                >
                                    Dismiss
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default StorePage;
