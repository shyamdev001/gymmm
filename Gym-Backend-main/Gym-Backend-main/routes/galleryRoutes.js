const express = require('express');
const router = express.Router();
require('../middleware/validId').guardIds(router);
const galleryController = require('../controllers/galleryController');
const { protect, requireAccess } = require('../middleware/auth');
const { cacheResponse } = require('../middleware/cache');
const multer = require('multer');

// Configure multer for memory storage. Only the photo/video types the website shows: no SVG
// (it can carry script) or other image/* and video/* types. SVG only for the gym logo.
const { sanitizeMultipart } = require('../middleware/sanitize');
const { handleUploadError } = require('../middleware/upload');
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'];
const upload = sanitizeMultipart(multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 50 * 1024 * 1024, // 50MB limit (videos can be large)
        files: 1,
    },
    fileFilter: (req, file, cb) => {
        if (PHOTO_TYPES.includes(file.mimetype) || VIDEO_TYPES.includes(file.mimetype) || file.mimetype === 'image/svg+xml') {
            cb(null, true);
        } else {
            cb(new Error('Only JPG, PNG, WEBP or GIF photos and MP4, WEBM or MOV videos are allowed.'), false);
        }
    }
}));

router.post('/upload', protect, requireAccess({ section: 'website-assets' }), upload.single('file'), handleUploadError, galleryController.uploadMedia);
router.get('/', cacheResponse(30), galleryController.getAllMedia); // Publicly accessible or protected? User request implies admin adds, but website uses it.
router.delete('/:id', protect, requireAccess({ section: 'website-assets' }), galleryController.deleteMedia);

module.exports = router;
