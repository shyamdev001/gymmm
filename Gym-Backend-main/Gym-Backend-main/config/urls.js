/**
 * URL Configuration Utility
 * Centralizes all backend, frontend, and asset URLs.
 */

// Every address comes from THIS gym's env (never another deployment's). config/env.js makes
// production refuse to start without them; outside production they fall back to localhost.
const isProd = process.env.NODE_ENV === 'production';
const withScheme = (u) => (u && !/^https?:\/\//i.test(u) ? `https://${u}` : u);

const getUrls = () => {
    // This API's public address. Render sets RENDER_EXTERNAL_URL automatically.
    const baseUrl = withScheme(process.env.BASE_URL || process.env.RENDER_EXTERNAL_URL)
        || (isProd ? '' : `http://localhost:${process.env.PORT || 5000}`);

    // Uploaded-file host (same server unless a separate one is configured)
    const imageBaseUrl = withScheme(process.env.IMAGE_BASE_URL) || baseUrl;

    // The gym's website
    const frontendUrl = withScheme(process.env.FRONTEND_URL) || (isProd ? '' : 'http://localhost:5173');

    return {
        baseUrl: baseUrl.replace(/\/+$/, ''),
        imageBaseUrl: imageBaseUrl.replace(/\/+$/, ''),
        frontendUrl: frontendUrl.replace(/\/+$/, '')
    };
};

const urls = getUrls();

module.exports = {
    ...urls,

    // Members without a photo get the app's built-in avatar (served by the website)
    DEFAULT_MEMBER_PHOTO: '/images/default-avatar.svg',

    /**
     * Helper to get a full URL with fallback logic if needed
     */
    getBackendUrl: (path = '') => {
        const normalizedPath = path.startsWith('/') ? path : `/${path}`;
        return `${urls.baseUrl}${normalizedPath}`;
    },

    /**
     * Helper to get a full asset URL (Render)
     */
    getAssetUrl: (path = '') => {
        const normalizedPath = path.startsWith('/') ? path : `/${path}`;
        return `${urls.imageBaseUrl}${normalizedPath}`;
    },

    /**
     * Helper to get a full frontend URL
     */
    getFrontendUrl: (path = '') => {
        const normalizedPath = path.startsWith('/') ? path : `/${path}`;
        return `${urls.frontendUrl}${normalizedPath}`;
    }
};
