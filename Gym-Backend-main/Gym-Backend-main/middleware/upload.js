const multer = require('multer');
const path = require('path');
const fs = require('fs');
const os = require('os');

// Pick a writable directory (serverless platforms only allow /tmp)
const uploadDir =
  process.env.UPLOAD_DIR || path.join(os.tmpdir(), 'uploads');

// Lazily create the directory when needed; ignore failures on read-only FS
const ensureUploadDir = () => {
  try {
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
      console.log('Created uploads directory:', uploadDir);
    }

    // Quick write test to surface permissions issues early
    const testFile = path.join(uploadDir, '.test');
    fs.writeFileSync(testFile, 'test');
    fs.unlinkSync(testFile);
  } catch (error) {
    console.warn(
      'Uploads directory not writable; continuing with memory storage only:',
      error.message
    );
  }
};

ensureUploadDir();

const IMAGE_EXT = { 'image/jpeg': '.jpg', 'image/jpg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

// Configure multer for memory storage
const storage = multer.memoryStorage();

const upload = multer({
  storage: storage,
  limits: {
    fileSize: 20 * 1024 * 1024, // 20MB max safeguard (photos compressed client-side to <100KB)
    files: 1
  },
  fileFilter: function (req, file, cb) {
    console.log('Processing file upload:', {
      originalname: file.originalname,
      mimetype: file.mimetype,
      size: file.size
    });

    // Exact types (a /png/ test let "text/html;png" through); webp too: AddUserModal/camera pickers offer it
    const extname = /^\.(jpe?g|png|webp)$/.test(path.extname(file.originalname || '').toLowerCase());
    const mimetype = Object.prototype.hasOwnProperty.call(IMAGE_EXT, file.mimetype);

    if (mimetype && extname) {
      console.log('File accepted:', file.originalname);
      return cb(null, true);
    } else {
      console.log('Invalid file type:', file.originalname);
      cb(new Error('Only .jpg, .jpeg, .png and .webp files are allowed!'));
    }
  }
});

// Error handling middleware
const handleUploadError = (err, req, res, next) => {
  console.error('Upload error:', err);
  
  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      status: 'error',
      message: err.message || 'Error uploading file'
    });
  } else if (err) {
    return res.status(400).json({
      status: 'error',
      message: err.message || 'Error uploading file'
    });
  }
  next();
};

const { sanitizeMultipart } = require('./sanitize');
const { looksValid } = require('./docUpload');

/**
 * After multer: the picture's first bytes must match its type, so a renamed file (an HTML
 * page or a PDF called photo.jpg) is refused. The error goes to handleUploadError (400).
 */
const withImageCheck = (wrapped) => ({
  ...wrapped,
  single: (name) => {
    const mw = wrapped.single(name);
    return (req, res, next) => mw(req, res, (err) => {
      if (err) return next(err);
      if (req.file && !looksValid(req.file.buffer, IMAGE_EXT[req.file.mimetype] || '')) {
        return next(new Error('This file is not a real JPG, PNG or WEBP picture.'));
      }
      next();
    });
  }
});

// Wrapped so multipart text fields get NoSQL-sanitized after multer parses them
module.exports = { upload: withImageCheck(sanitizeMultipart(upload)), handleUploadError, withImageCheck, IMAGE_EXT };
