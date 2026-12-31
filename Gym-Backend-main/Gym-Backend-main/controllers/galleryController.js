const Gallery = require('../models/Gallery');
const { uploadToCloudinary, deleteFromCloudinary } = require('../services/cloudinaryService');
const { clearCache } = require('../middleware/cache');

// Where the website and gym info read media from (frontend WebsiteAssets / GymInfoSection),
// plus the older section names already in use
const ALLOWED_FOLDERS = ['home', 'about', 'about-owner', 'about-trainer', 'gallery', 'gallery-images', 'gallery-videos', 'gym-logo', 'gym-website-assets'];

exports.uploadMedia = async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ status: 'error', message: 'No file uploaded' });
        }

        const start = Date.now();
        console.log(`[Upload] Starting upload for ${req.file.originalname} (${req.file.mimetype})`);

        // Determine type based on mimetype
        const type = req.file.mimetype.startsWith('video') ? 'video' : 'image';

        // Only the places the website reads from (any string used to become a Cloudinary folder)
        let folder = req.body.folder || 'gym-website-assets';
        if (typeof folder !== 'string' || !ALLOWED_FOLDERS.includes(folder)) {
            return res.status(400).json({ status: 'error', field: 'folder', message: 'Please choose where this photo or video goes.' });
        }
        // SVG logos can carry script: only for the gym logo, and the 2 MB the logo form allows
        if (req.file.mimetype === 'image/svg+xml' && folder !== 'gym-logo') {
            return res.status(400).json({ status: 'error', field: 'file', message: 'SVG files are only allowed for the gym logo.' });
        }
        if (folder === 'gym-logo' && (type !== 'image' || req.file.size > 2 * 1024 * 1024)) {
            return res.status(400).json({ status: 'error', field: 'file', message: 'The logo must be a picture under 2 MB.' });
        }

        // The first bytes must match the type, so a renamed file is refused
        const { looksValid } = require('../middleware/docUpload');
        const IMG_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
        const buf = req.file.buffer;
        const head = buf ? buf.subarray(0, 4096).toString('latin1') : '';
        const contentOk = IMG_EXT[req.file.mimetype] ? looksValid(buf, IMG_EXT[req.file.mimetype])
            : req.file.mimetype === 'image/gif' ? head.startsWith('GIF8')
            : req.file.mimetype === 'image/svg+xml' ? (/<svg[\s>]/i.test(buf.toString('utf8')) && !/<script|\son\w+\s*=|javascript:/i.test(buf.toString('utf8')))
            : Boolean(buf && buf.length); // videos: Cloudinary checks them
        if (!contentOk) {
            return res.status(400).json({ status: 'error', field: 'file', message: 'This file looks damaged or is not really the type it says.' });
        }

        const url = await uploadToCloudinary(req.file.buffer, req.file.mimetype, folder);

        // Extract public_id for storage (or just store URL and extract later)
        // Cloudinary URLs usually look like: .../upload/v1234/folder/filename.ext
        const parts = url.split('/upload/');
        const versionAndPath = parts[1]; // v123/gym-website-assets/filename.jpg
        const pathParts = versionAndPath.split('/').slice(1); // ['gym-website-assets', 'filename.jpg']
        const publicIdWithExt = pathParts.join('/'); // gym-website-assets/filename.jpg
        const publicId = publicIdWithExt.substring(0, publicIdWithExt.lastIndexOf('.')); // gym-website-assets/filename

        const media = await Gallery.create({
            url,
            publicId,
            type,
            folder
        });

        clearCache('/api/gallery');
        console.log(`[Upload] Completed in ${Date.now() - start}ms`);

        res.status(201).json({
            status: 'success',
            data: media
        });
    } catch (error) {
        console.error('Upload error:', error);
        res.status(500).json({
            status: 'error',
            message: 'Error uploading media'
        });
    }
};

exports.getAllMedia = async (req, res) => {
    try {
        const { folder } = req.query;
        let query = {};

        if (folder !== undefined && typeof folder !== 'string') {
            return res.status(400).json({ status: 'error', message: 'Invalid folder' });
        }
        if (folder && folder !== 'all') {
            query.folder = folder;
        }

        const media = await Gallery.find(query).sort({ uploadedAt: -1 }).lean();
        res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
        res.status(200).json({
            status: 'success',
            data: media
        });
    } catch (error) {
        console.error('galleryController failed:', error);
        res.status(500).json({
            status: 'error',
            message: 'Something went wrong. Please try again.'
        });
    }
};

exports.deleteMedia = async (req, res) => {
    try {
        const { id } = req.params;
        const media = await Gallery.findById(id);

        if (!media) {
            return res.status(404).json({ status: 'error', message: 'Media not found' });
        }

        // Delete from Cloudinary with proper resource_type for videos
        try {
            const resourceType = media.type === 'video' ? 'video' : 'image';
            await deleteFromCloudinary(media.publicId, resourceType);
        } catch (err) {
            console.error('Cloudinary delete error (continuing with DB delete):', err);
        }

        // Delete from DB
        await Gallery.findByIdAndDelete(id);
        clearCache('/api/gallery');

        res.status(200).json({
            status: 'success',
            message: 'Media deleted successfully'
        });
    } catch (error) {
        console.error('galleryController failed:', error);
        res.status(500).json({
            status: 'error',
            message: 'Something went wrong. Please try again.'
        });
    }
};
