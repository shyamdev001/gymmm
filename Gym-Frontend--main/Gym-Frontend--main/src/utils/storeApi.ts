import { apiClient } from './apiClient';
import { fieldErrorFrom } from './validate';

// --- TYPES ---

export interface Product {
    _id: string;
    name: string;
    category: { _id: string; name: string } | string;
    description?: string;
    price: number;
    discount?: number;
    stockQuantity: number;
    minStockAlert: number;
    image?: string;
    status: 'active' | 'inactive';
    rating?: number | null;
    ratingCount?: number;
    totalSold?: number;
}

export interface ProductCategory {
    _id: string;
    name: string;
    description?: string;
}

export interface StoreSale {
    _id: string;
    member?: { _id: string; name: string; email: string };
    guestDetails?: { name: string; email: string; phone: string };
    items: {
        product: { _id: string; name: string } | string;
        productName: string;
        categoryId?: string;
        categoryName?: string;
        quantity: number;
        priceAtSale: number;
        originalPrice?: number;
        discount?: number;
    }[];
    totalAmount: number;
    paidAmount: number;
    balanceAmount: number;
    paymentMode: 'cash' | 'online';
    paymentStatus: 'paid' | 'partial' | 'unpaid';
    orderStatus: 'pending' | 'confirmed' | 'completed' | 'cancelled';
    createdAt: string;
    /** Only in view=revenue: each payment received for this sale */
    payments?: { amount: number; paymentMode: 'cash' | 'online'; paymentDate: string }[];
}

/**
 * Money actually received for a sale, each dated when it was received (so partial
 * payments land in the right month). Older sales without payment rows fall back to
 * paidAmount on the order date. Cancelled sales contribute nothing.
 */
export const saleReceipts = (sale: StoreSale): { amount: number; mode: 'cash' | 'online'; date: string }[] => {
    if (sale.orderStatus === 'cancelled') return [];
    if (sale.payments && sale.payments.length > 0) {
        return sale.payments.map(p => ({ amount: Number(p.amount) || 0, mode: p.paymentMode, date: p.paymentDate }));
    }
    return (sale.paidAmount || 0) > 0
        ? [{ amount: sale.paidAmount, mode: sale.paymentMode, date: sale.createdAt }]
        : [];
};

// --- PUBLIC FUNCTIONS ---

export const getProducts = async (includeInactive: boolean = false): Promise<Product[]> => {
    // Hidden products come from the staff-only list (needs sign-in)
    const url = includeInactive ? `/api/store/products/all` : `/api/store/products`;
    const response = await apiClient(url, {
        method: 'GET',
        requireAuth: includeInactive,
    });
    const data = await response.json();
    if (!data.success) throw new Error(data.error);
    return data.data;
};

export const getCategories = async (): Promise<ProductCategory[]> => {
    const response = await apiClient('/api/store/categories', {
        method: 'GET',
        requireAuth: false,
    });
    const data = await response.json();
    if (!data.success) throw new Error(data.error);
    return data.data;
};

export const createSale = async (saleData: any): Promise<StoreSale> => {
    const response = await apiClient('/api/store/sales', {
        method: 'POST',
        requireAuth: false,
        body: JSON.stringify(saleData)
    });
    const data = await response.json();
    if (!data.success) throw new Error(data.error);
    return data.data;
};

// --- ADMIN FUNCTIONS (Auth Required) ---

export const createProduct = async (productData: Partial<Product> | FormData): Promise<Product> => {
    const response = await apiClient('/api/store/products', {
        method: 'POST',
        body: productData instanceof FormData ? productData : JSON.stringify(productData)
    });
    const data = await response.json();
    // Keeps the server's `field` so the product form can show it next to that input
    if (!data.success) throw fieldErrorFrom(data, 'Couldn’t save the product.');
    return data.data;
};

export const updateProduct = async (id: string, productData: Partial<Product> | FormData): Promise<Product> => {
    const response = await apiClient(`/api/store/products/${id}`, {
        method: 'PUT',
        body: productData instanceof FormData ? productData : JSON.stringify(productData)
    });
    const data = await response.json();
    // Keeps the server's `field` so the product form can show it next to that input
    if (!data.success) throw fieldErrorFrom(data, 'Couldn’t save the product.');
    return data.data;
};

export const deleteProduct = async (id: string): Promise<void> => {
    const response = await apiClient(`/api/store/products/${id}`, {
        method: 'DELETE'
    });
    const data = await response.json();
    if (!data.success) throw new Error(data.error);
};

export const createCategory = async (categoryData: Partial<ProductCategory>): Promise<ProductCategory> => {
    const response = await apiClient('/api/store/categories', {
        method: 'POST',
        body: JSON.stringify(categoryData)
    });
    const data = await response.json();
    if (!data.success) throw new Error(data.error);
    return data.data;
};

/**
 * lightweight: totals only (createdAt, amounts, statuses) — Reports / header stats.
 * view 'revenue': totals + paymentMode + items, unpopulated — Store Revenue.
 * neither: full records with member and product names — Sales History table.
 */
export const getSales = async (options?: SalesQuery): Promise<StoreSale[]> => (await getSalesPage(options)).data;

export interface SalesQuery { year?: number; page?: number; limit?: number; lightweight?: boolean; view?: 'revenue' }
export interface SalesPage { data: StoreSale[]; pagination: { total: number; page: number; limit: number; pages: number } }

/** One page of sales with the server's paging info. The full (populated) list is always paged. */
export const getSalesPage = async (options?: SalesQuery): Promise<SalesPage> => {
    const params = new URLSearchParams();
    if (options?.year) params.set('year', String(options.year));
    if (options?.page) params.set('page', String(options.page));
    if (options?.limit) params.set('limit', String(options.limit));
    if (options?.lightweight) params.set('lightweight', String(options.lightweight));
    if (options?.view) params.set('view', options.view);
    const query = params.toString() ? `?${params.toString()}` : '';
    const response = await apiClient(`/api/store/sales${query}`, { method: 'GET' });
    const data = await response.json();
    if (!data.success) throw new Error(data.error || data.message);
    const rows: StoreSale[] = data.data || [];
    return {
        data: rows,
        pagination: data.pagination || { total: rows.length, page: 1, limit: 0, pages: 1 },
    };
};

/** Rows per page for the full Orders list (the server's cap). */
export const SALES_PAGE_SIZE = 200;
/** Never more than this many pages for one year's Orders list. */
export const SALES_MAX_PAGES = 10;

/**
 * The year's full Orders list, fetched page by page (newest first) instead of one unbounded
 * answer. Stops at SALES_MAX_PAGES; the first page tells how many there are.
 */
export const getAllSalesPaged = async (year: number, pageSize = SALES_PAGE_SIZE): Promise<StoreSale[]> => {
    const first = await getSalesPage({ year, page: 1, limit: pageSize });
    const pages = Math.min(first.pagination.pages || 1, SALES_MAX_PAGES);
    if (pages <= 1) return first.data;
    const rest = await Promise.all(
        Array.from({ length: pages - 1 }, (_, i) => getSalesPage({ year, page: i + 2, limit: pageSize }))
    );
    // A sale created while paging shifts rows by one: never list one twice
    const seen = new Set<string>();
    return [first, ...rest].flatMap((p) => p.data).filter((s) => (seen.has(s._id) ? false : (seen.add(s._id), true)));
};

export const addStorePayment = async (data: { saleId: string; amount: number; paymentMode: string; notes?: string }): Promise<void> => {
    const response = await apiClient('/api/store/payments', {
        method: 'POST',
        body: JSON.stringify(data)
    });
    const resData = await response.json();
    if (!resData.success) throw new Error(resData.error);
};

export const approveSale = async (id: string): Promise<void> => {
    const response = await apiClient(`/api/store/sales/${id}/approve`, { method: 'PUT' });
    const data = await response.json();
    if (!data.success) throw new Error(data.error);
};

export const rejectSale = async (id: string): Promise<void> => {
    const response = await apiClient(`/api/store/sales/${id}/reject`, { method: 'PUT' });
    const data = await response.json();
    if (!data.success) throw new Error(data.error);
};
