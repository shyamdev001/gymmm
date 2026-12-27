import { useSEO } from '../hooks/useSEO';
import React, { useState, useEffect, useRef } from 'react';
import { refName } from '../utils/refs';
import { ShoppingCart, Plus, Minus, Search, X, Loader2, QrCode, CheckCircle2, ShoppingBag, Banknote, TrendingUp, Tag } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { API_BASE_URL } from '../config/urls';
import { getProducts, getCategories, createSale, Product, ProductCategory } from '../utils/storeApi';
import PageLoader from './PageLoader';
import { apiFetch } from '../utils/apiFetch';
import { useBrand } from '../hooks/useBrand';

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
        if (!customerPhone && !customerEmail) {
            toast.error('Please provide Email or Phone');
            return;
        }

        try {
            setIsProcessing(true);

            const payload = {
                items: cart.map(item => ({
                    productId: item.product._id,
                    quantity: item.quantity
                })),
                customerEmail,
                customerName,
                customerPhone,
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
                    navigate(`/payment/${paymentData.data.orderId}`);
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
        <div className="min-h-screen bg-[rgb(var(--paper))] flex items-center justify-center">
            <PageLoader message="Loading Store..." />
        </div>
    );

    return (
        <div className="min-h-screen bg-[rgb(var(--paper))] font-sans text-slate-900 flex flex-col">
            {/* Sub-header Search & Categories */}
            <header className="bg-white/95 backdrop-blur-md text-slate-900 sticky top-16 z-40 border-b border-slate-200">
                <div className="container mx-auto px-4 sm:px-6 max-w-7xl py-3.5">
                    <div className="flex md:flex-row items-center gap-4 justify-between">
                        {/* Search Bar */}
                        <div className="flex-1 w-full max-w-2xl relative">
                            <div className="flex w-full">
                                <div className="relative w-full">
                                    <input
                                        type="text"
                                        placeholder="Search supplements, gear, and accessories..."
                                        value={searchTerm}
                                        onChange={(e) => setSearchTerm(e.target.value)}
                                        className="w-full h-10 pl-4 pr-10 rounded-l-lg border border-r-0 border-slate-200 focus:border-brand-500 text-slate-900 placeholder:text-slate-500 bg-white transition-colors outline-none text-sm"
                                    />
                                </div>
                                <button
                                    type="button"
                                    aria-label="Search store"
                                    className="bg-brand-500 hover:bg-brand-hover text-brand-contrast px-5 rounded-r-lg flex items-center justify-center transition-colors"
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
                                className="flex items-center gap-2.5 px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-100 border border-slate-200 text-slate-900 transition group relative"
                            >
                                <div className="relative">
                                    <ShoppingCart className="w-4 h-4 text-brand-400" />
                                    {cart.length > 0 && (
                                        <span className="absolute -top-2.5 -right-2.5 bg-brand-500 text-brand-contrast text-[10px] font-black w-4 h-4 flex items-center justify-center rounded-full tabular-nums">
                                            {cart.reduce((a, b) => a + b.quantity, 0)}
                                        </span>
                                    )}
                                </div>
                                <span className="text-xs font-bold hidden sm:block">Cart</span>
                            </button>
                        </div>
                    </div>

                    {/* Category Navigation Bar */}
                    <div className="flex gap-5 mt-3.5 overflow-x-auto pb-1 no-scrollbar text-xs font-bold border-t border-slate-200 pt-3">
                        {['All', ...categories.map(c => c.name)].map(cat => (
                            <button
                                key={cat}
                                type="button"
                                onClick={() => setActiveCategory(cat)}
                                className={`whitespace-nowrap pb-1.5 border-b-2 transition-colors ${activeCategory === cat
                                    ? 'border-brand-500 text-brand-400'
                                    : 'border-transparent text-slate-600 hover:text-slate-900'
                                    }`}
                            >
                                {cat}
                            </button>
                        ))}
                    </div>
                </div>
            </header>

            {/* Main Content */}
            <div className="container mx-auto px-4 sm:px-6 max-w-7xl py-10 flex-grow">
                <div className="mb-8 pb-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                    <div>
                        <h1 className="font-display text-3xl sm:text-4xl font-medium tracking-[-0.03em] text-slate-900 ">
                            {activeCategory === 'All' ? 'Featured Gear & Nutrition' : activeCategory}
                        </h1>
                    </div>
                    <span className="text-xs font-mono text-slate-600 tabular-nums">{filteredProducts.length} items</span>
                </div>

                {/* Product Grid */}
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-5">
                    {filteredProducts.map(product => (
                        <div key={product._id} className="bg-white rounded-xl border border-slate-200 hover:border-brand-500/40 overflow-hidden transition-colors flex flex-col h-full group relative">
                            {product.stockQuantity === 0 && (
                                <div className="absolute top-5 left-5 bg-rose-700 text-white text-[12px] font-bold px-2.5 py-1 z-10 rounded-md">
                                    Out of Stock
                                </div>
                            )}

                            {/* Clean Studio Frame for Product Photos */}
                            <div className="p-3 pb-0">
                                <div className="h-52 p-4 bg-white rounded-lg flex items-center justify-center relative overflow-hidden">
                                    <img
                                        src={product.image || 'https://placehold.co/600x400?text=Product'}
                                        alt={product.name}
                                        className={`max-h-full max-w-full object-contain transition-transform duration-500 group-hover:scale-105 ${product.stockQuantity === 0 ? 'opacity-50 grayscale' : ''}`}
                                    />
                                </div>
                            </div>

                            {/* Content */}
                            <div className="p-5 flex flex-col flex-1">
                                <div className="mb-1 text-[10px] text-brand-400 font-semibold font-bold">
                                    {refName(product.category as any, 'General')}
                                </div>
                                <h3 className="font-bold text-slate-900 text-base leading-snug mb-2 line-clamp-2" title={product.name}>
                                    {product.name}
                                </h3>

                                {product.totalSold && product.totalSold > 0 ? (
                                    <div className="flex items-center mb-2">
                                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-brand-500/15 text-brand-400 border border-brand-500/25">
                                            <TrendingUp className="w-3 h-3" />
                                            {product.totalSold} sold
                                        </span>
                                    </div>
                                ) : (
                                    <div className="flex items-center mb-2">
                                        <span className="text-[11px] font-medium text-slate-500">
                                            In Stock
                                        </span>
                                    </div>
                                )}

                                <div className="mt-auto pt-4 flex flex-col gap-3">
                                    <div className="flex items-baseline gap-2 flex-wrap">
                                        <span className="font-display text-2xl font-medium text-slate-900 tabular-nums ">
                                            ₹{(product.discount && product.discount > 0
                                                ? Math.round(product.price - (product.price * product.discount / 100))
                                                : product.price).toLocaleString()}
                                        </span>
                                        {product.discount && product.discount > 0 ? (
                                            <>
                                                <span className="text-xs text-slate-500 line-through tabular-nums">₹{product.price.toLocaleString()}</span>
                                                <span className="text-xs text-emerald-400 font-semibold whitespace-nowrap">Save {product.discount}%</span>
                                            </>
                                        ) : null}
                                    </div>

                                    <button
                                        type="button"
                                        onClick={() => addToCart(product)}
                                        disabled={product.stockQuantity === 0}
                                        className="w-full py-2.5 rounded-lg font-bold text-xs transition-colors bg-brand-500 hover:bg-brand-hover text-brand-contrast disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
                                    >
                                        {product.stockQuantity === 0 ? 'Out of Stock' : 'Add to Cart'}
                                    </button>
                                </div>
                            </div>
                        </div>
                    ))}
                </div>

                {filteredProducts.length === 0 && (
                    <div className="knit text-center py-16 rounded-[6px] border border-[rgb(var(--heather-deep))] mt-6">
                        <span aria-hidden="true" className="mx-auto mb-6 flex justify-center gap-3">{[0, 1, 2].map((n) => <span key={n} className="h-16 w-12 rounded-[3px] border-[1.5px] border-dashed border-[rgb(var(--surface-500))] [clip-path:polygon(8px_0,calc(100%-8px)_0,100%_8px,100%_100%,0_100%,0_8px)]" />)}</span>
                        <h3 className="font-display text-2xl font-[800] [font-stretch:78%] text-slate-900">No products on the rack</h3>
                        <p className="text-slate-600 text-sm mt-1">Try adjusting your search or category filter.</p>
                        <button
                            type="button"
                            onClick={() => { setSearchTerm(''); setActiveCategory('All'); }}
                            className="mt-4 text-xs font-bold text-brand-400 hover:underline"
                        >
                            Clear all filters
                        </button>
                    </div>
                )}
            </div>

            {/* Cart Drawer */}
            {isCartOpen && (
                <div className="fixed inset-0 z-50 flex justify-end transition-opacity duration-300">
                    <div className="absolute inset-0 bg-ink/75 backdrop-blur-sm" onClick={() => setIsCartOpen(false)} />
                    <div className="relative w-full max-w-md bg-white border-l border-slate-200 shadow-2xl h-full flex flex-col animate-slideInRight text-slate-900">
                        <div className="p-5 border-b border-slate-200 flex justify-between items-center bg-white">
                            <h2 className="font-display text-xl font-medium text-slate-900 flex items-center gap-2 ">
                                <ShoppingCart className="w-5 h-5 text-brand-400" /> Shopping Cart
                            </h2>
                            <button onClick={() => setIsCartOpen(false)} className="text-slate-600 hover:text-slate-900 p-1.5 hover:bg-slate-100 rounded-lg transition">
                                <X className="w-5 h-5" />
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
                                        onClick={() => setIsCartOpen(false)}
                                        className="text-brand-400 text-xs font-bold hover:underline"
                                    >
                                        Continue Shopping
                                    </button>
                                </div>
                            ) : (
                                cart.map(item => (
                                    <div key={item.product._id} className="flex gap-4 p-3.5 border border-slate-200 rounded-xl bg-white">
                                        <div className="w-20 h-20 bg-white rounded-lg flex items-center justify-center p-2 flex-shrink-0">
                                            <img src={item.product.image} className="w-full h-full object-contain" alt={item.product.name} />
                                        </div>
                                        <div className="flex-1 flex flex-col justify-between min-w-0">
                                            <div>
                                                <h4 className="font-semibold text-sm text-slate-900 line-clamp-1">{item.product.name}</h4>
                                                <div className="flex items-center gap-2 mt-1">
                                                    <span className="text-sm font-bold text-slate-900 tabular-nums">₹{calculateItemPrice(item.product).toLocaleString()}</span>
                                                    {item.quantity > 1 && <span className="text-xs text-slate-500">Each</span>}
                                                    {item.product.discount && item.product.discount > 0 && (
                                                        <span className="text-[11px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/25 px-1.5 rounded font-medium">-{item.product.discount}%</span>
                                                    )}
                                                </div>
                                            </div>
                                            <div className="flex justify-between items-center mt-3">
                                                <div className="flex items-center border border-slate-200 rounded-lg bg-white">
                                                    <button onClick={() => updateQuantity(item.product._id, -1)} className="p-1.5 px-2.5 hover:bg-slate-100 text-slate-700 rounded-l-lg transition"><Minus className="w-3 h-3" /></button>
                                                    <span className="text-xs font-bold w-8 text-center tabular-nums">{item.quantity}</span>
                                                    <button onClick={() => updateQuantity(item.product._id, 1)} className="p-1.5 px-2.5 hover:bg-slate-100 text-slate-700 rounded-r-lg transition"><Plus className="w-3 h-3" /></button>
                                                </div>
                                                <span className="font-bold text-sm text-brand-400 tabular-nums">₹{(calculateItemPrice(item.product) * item.quantity).toLocaleString()}</span>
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
                                        <span className="tabular-nums">₹{cartTotal.toLocaleString()}</span>
                                    </div>
                                    <div className="flex justify-between text-lg font-bold text-slate-900 pt-3 border-t border-slate-200">
                                        <span>Total</span>
                                        <span className="text-xl text-brand-400 tabular-nums">₹{cartTotal.toLocaleString()}</span>
                                    </div>
                                    <p className="text-[11px] text-emerald-400 text-center font-medium">Zero delivery fees · Counter pickup available</p>
                                </div>
                                <button
                                    onClick={() => { setIsCartOpen(false); setIsCheckoutOpen(true); }}
                                    className="w-full py-3.5 rounded-lg bg-brand-500 hover:bg-brand-hover text-brand-contrast font-bold text-sm transition-colors"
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
                    <div className="absolute inset-0 bg-ink/80 backdrop-blur-sm" onClick={() => setIsCheckoutOpen(false)} />
                    <div className="relative bg-white sm:rounded-xl w-full max-w-4xl h-full sm:h-auto sm:max-h-[90vh] overflow-hidden shadow-2xl border border-slate-200 flex flex-col text-slate-900">
                        <div className="px-6 py-4 border-b border-slate-200 flex justify-between items-center bg-white sticky top-0 z-20">
                            <h2 className="font-display text-2xl font-medium text-slate-900 flex items-center gap-2 ">
                                <ShoppingBag className="w-5 h-5 text-brand-400" /> Checkout
                            </h2>
                            <button onClick={() => setIsCheckoutOpen(false)} className="p-2 hover:bg-slate-100 rounded-lg text-slate-600 hover:text-slate-900 transition-colors">
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        <div className="flex-1 overflow-y-auto custom-scrollbar flex flex-col md:flex-row">
                            <div className="w-full md:w-3/5 p-6 md:p-8 space-y-8">
                                <div className="space-y-6">
                                    <section>
                                        <h3 className="text-xs font-bold text-brand-400 font-semibold mb-4 flex items-center gap-2">
                                            <span>Customer Details</span>
                                        </h3>
                                        <div className="grid gap-4">
                                            <div>
                                                {pendingSaleId && (
                                                    <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg p-3 mb-3">
                                                        Order {pendingSaleId.slice(-6).toUpperCase()} is already created with these details. Retry payment, switch to cash, or ask the gym desk to update them.
                                                    </p>
                                                )}
                                                <label className="block text-[11px] font-bold text-slate-600 mb-1.5">Email</label>
                                                <input
                                                    type="email"
                                                    placeholder="you@example.com"
                                                    value={customerEmail}
                                                    disabled={Boolean(pendingSaleId)}
                                                    onChange={e => setCustomerEmail(e.target.value)}
                                                    className="input-dark disabled:opacity-60"
                                                />
                                                <p className="text-[11px] text-slate-500 mt-1">Email or phone is required for order updates.</p>
                                            </div>
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                                <div>
                                                    <label className="block text-[11px] font-bold text-slate-600 mb-1.5">Full Name</label>
                                                    <input
                                                        type="text"
                                                        placeholder="Full Name"
                                                        value={customerName}
                                                        disabled={Boolean(pendingSaleId)}
                                                        onChange={e => setCustomerName(e.target.value)}
                                                        className="input-dark disabled:opacity-60"
                                                    />
                                                </div>
                                                <div>
                                                    <label className="block text-[11px] font-bold text-slate-600 mb-1.5">Phone</label>
                                                    <input
                                                        type="tel"
                                                        placeholder="+91..."
                                                        value={customerPhone}
                                                        disabled={Boolean(pendingSaleId)}
                                                        onChange={e => setCustomerPhone(e.target.value)}
                                                        className="input-dark disabled:opacity-60"
                                                    />
                                                </div>
                                            </div>
                                        </div>
                                    </section>

                                    <section>
                                        <h3 className="text-xs font-bold text-brand-400 font-semibold mb-4 flex items-center gap-2">
                                            <span>Payment Method</span>
                                        </h3>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                            <button
                                                type="button"
                                                onClick={() => setPaymentMode('online')}
                                                className={`p-4 rounded-xl border flex flex-col items-center gap-2.5 transition-colors ${paymentMode === 'online'
                                                    ? 'border-brand-500 bg-brand-500/10 text-brand-400'
                                                    : 'border-slate-200 hover:border-slate-400 text-slate-700 bg-white'
                                                    }`}
                                            >
                                                <QrCode className="w-6 h-6" />
                                                <span className="font-bold text-xs">UPI / QR Code</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setPaymentMode('cash')}
                                                className={`p-4 rounded-xl border flex flex-col items-center gap-2.5 transition-colors ${paymentMode === 'cash'
                                                    ? 'border-emerald-500 bg-emerald-500/10 text-emerald-400'
                                                    : 'border-slate-200 hover:border-slate-400 text-slate-700 bg-white'
                                                    }`}
                                            >
                                                <Banknote className="w-6 h-6" />
                                                <span className="font-bold text-xs">Pay at Counter</span>
                                            </button>
                                        </div>
                                    </section>
                                </div>
                            </div>

                            <div className="w-full md:w-2/5 bg-white border-t md:border-t-0 md:border-l border-slate-200 p-6 md:p-8 flex flex-col">
                                <div className="flex-1">
                                    <h3 className="font-display text-lg font-medium text-slate-900 mb-5 ">Order Summary</h3>
                                    <div className="space-y-3.5 mb-6 max-h-48 md:max-h-none overflow-y-auto pr-2 custom-scrollbar">
                                        {cart.map(item => {
                                            const originalItemTotal = item.product.price * item.quantity;
                                            const finalItemTotal = calculateItemPrice(item.product) * item.quantity;
                                            const hasDiscount = item.product.discount && item.product.discount > 0;

                                            return (
                                                <div key={item.product._id} className="flex justify-between items-start text-sm">
                                                    <div className="flex flex-col flex-1 pr-4">
                                                        <span className="text-slate-800 font-medium">
                                                            {item.quantity}x {item.product.name}
                                                        </span>
                                                        {hasDiscount && (
                                                            <span className="text-xs text-emerald-400">
                                                                -{item.product.discount}% applied
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div className="flex flex-col items-end">
                                                        <span className="font-bold text-slate-900 tabular-nums">₹{finalItemTotal.toLocaleString()}</span>
                                                        {hasDiscount && (
                                                            <span className="text-xs text-slate-500 line-through tabular-nums">₹{originalItemTotal.toLocaleString()}</span>
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>

                                    <div className="border-t border-slate-200 pt-4 space-y-2">
                                        <div className="flex justify-between text-xs text-slate-600">
                                            <span>Subtotal</span>
                                            <span className="tabular-nums">₹{originalTotal.toLocaleString()}</span>
                                        </div>
                                        {totalSavings > 0 && (
                                            <div className="flex justify-between text-xs text-emerald-400 font-medium">
                                                <span>Savings</span>
                                                <span className="tabular-nums">-₹{totalSavings.toLocaleString()}</span>
                                            </div>
                                        )}
                                        <div className="flex justify-between text-lg font-bold text-slate-900 pt-3 border-t border-slate-200 mt-2">
                                            <span>Total Amount</span>
                                            <span className="text-brand-400 tabular-nums">₹{cartTotal.toLocaleString()}</span>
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
                                                    <p className="text-emerald-400 font-semibold text-xs">Pay at Reception Counter</p>
                                                    <p className="text-slate-600 text-[11px] mt-0.5">Complete cash payment upon collection.</p>
                                                </>
                                            )}
                                        </div>

                                        <button
                                            type="button"
                                            onClick={handleCheckout}
                                            disabled={isProcessing}
                                            className="w-full py-3.5 rounded-lg bg-brand-500 hover:bg-brand-hover text-brand-contrast font-bold text-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                                        >
                                            {isProcessing ? <Loader2 className="animate-spin w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
                                            {paymentMode === 'online' ? 'Confirm & Pay' : 'Place Cash Order'}
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Special Offer Popup */}
            {showOfferPopup && offerProduct && (
                <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 animate-fadeIn">
                    <div className="absolute inset-0 bg-ink/80 backdrop-blur-sm" onClick={() => setShowOfferPopup(false)} />
                    <div className="relative bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-md overflow-hidden animate-scaleIn text-slate-900">
                        <div className="bg-brand-500 p-4 text-center relative">
                            <h3 className="font-display text-2xl font-medium text-brand-contrast flex items-center justify-center gap-2 ">
                                <Tag className="w-5 h-5" />
                                Featured Offer
                            </h3>
                            <button
                                onClick={() => setShowOfferPopup(false)}
                                className="absolute top-3 right-3 text-brand-contrast/70 hover:text-brand-contrast p-1 rounded-full transition"
                                aria-label="Close"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        <div className="p-6 text-center">
                            <div className="w-32 h-32 mx-auto mb-4 bg-white rounded-lg p-2 flex items-center justify-center">
                                <img
                                    src={offerProduct.image}
                                    alt={offerProduct.name}
                                    className="max-w-full max-h-full object-contain"
                                />
                            </div>

                            <h4 className="text-lg font-bold text-slate-900 mb-2 line-clamp-2">{offerProduct.name}</h4>
                            <p className="text-slate-600 text-xs mb-4">Exclusive club offer available while stocks last.</p>

                            <div className="bg-white rounded-lg p-3 mb-6 border border-slate-200">
                                <div className="flex items-center justify-center gap-3">
                                    <span className="text-slate-500 line-through text-base tabular-nums">₹{offerProduct.price.toLocaleString()}</span>
                                    <span className="font-display text-3xl font-medium text-brand-400 tabular-nums ">
                                        ₹{(offerProduct.price - (offerProduct.price * (offerProduct.discount || 0) / 100)).toLocaleString()}
                                    </span>
                                </div>
                                <div className="text-emerald-400 font-bold text-xs mt-1">
                                    Save {offerProduct.discount}% Today
                                </div>
                            </div>

                            <div className="space-y-3">
                                <button
                                    onClick={() => {
                                        addToCart(offerProduct);
                                        setShowOfferPopup(false);
                                    }}
                                    className="w-full bg-brand-500 hover:bg-brand-hover text-brand-contrast py-3 rounded-lg font-bold text-sm transition-colors flex items-center justify-center gap-2"
                                >
                                    <ShoppingCart className="w-4 h-4" />
                                    Add to Cart
                                </button>
                                <button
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
