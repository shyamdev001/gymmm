const mongoose = require('mongoose');

const SettingsSchema = new mongoose.Schema({
  // Membership Plan Pricing
  planPricing: {
    type: Map,
    of: Number,
    default: {
      '1month': 1500,
      '2month': 2500,
      '3month': 3500,
      '6month': 5000,
      'yearly': 8000
    }
  },
  // Audit log — every time plan prices change, a record is appended here.
  // This is append-only; records are never deleted so admins always have
  // a complete history of what price was active on any given date.
  priceHistory: [{
    changedAt: {
      type: Date,
      required: true,
      default: Date.now
    },
    // Snapshot of prices BEFORE this change
    previousPrices: {
      type: Map,
      of: Number
    },
    // Snapshot of prices AFTER this change (what became active)
    newPrices: {
      type: Map,
      of: Number
    },
    // Which specific plans changed and by how much
    changes: [{
      plan: { type: String },
      from: { type: Number },
      to: { type: Number }
    }]
  }],
  // Gym Information
  gymInfo: {
    name: {
      type: String,
      default: 'My Gym',
      trim: true
    },
    address: {
      type: String,
      default: '',
      trim: true
    },
    phone: {
      type: String,
      default: '',
      trim: true
    },
    email: {
      type: String,
      default: '',
      trim: true
    },
    website: {
      type: String,
      default: '',
      trim: true
    },
    businessHours: {
      type: String,
      default: '',
      trim: true
    },
    gymFoundedDate: {
      type: Date,
      // When this gym's settings were first made ("Using this system since")
      default: Date.now
    },
    // The year the gym opened, as the gym states it (About / Home); not shown until set
    foundedYear: { type: Number, default: null, min: 1900, max: 2100 },
    // White-label branding (editable per gym in Admin → Gym Info)
    shortName: { type: String, default: '', trim: true },   // e.g. "STAR GYM" for navbar / slips
    tagline: { type: String, default: '', trim: true },
    city: { type: String, default: '', trim: true },
    logoUrl: { type: String, default: '', trim: true },
    theme: {
      primaryHex: { type: String, default: '#265caa', trim: true }, // programme blue (Pictogram)
      surface: { type: String, enum: ['slate', 'zinc', 'stone'], default: 'slate' },
      source: { type: String, enum: ['preset', 'logo', 'custom'], default: 'preset' },
      pwaMode: { type: String, enum: ['dark', 'light', 'tinted'], default: 'dark' }
    },
    // Per-gym switches (utils/features.js): all on until the gym turns one off
    features: {
      checkinKiosk: { type: Boolean, default: true },
      checkinQr: { type: Boolean, default: true },
      checkinFingerprint: { type: Boolean, default: true },
      store: { type: Boolean, default: true },
      personalTraining: { type: Boolean, default: true },
      plans: { type: Boolean, default: true },
      memberRenewal: { type: Boolean, default: true },
      onlineJoin: { type: Boolean, default: true },
      aiCoach: { type: Boolean, default: true }
    },
    // Optional GPS geofence for mobile fingerprint check-ins
    geofence: {
      enabled: { type: Boolean, default: false },
      latitude: { type: Number, default: null },
      longitude: { type: Number, default: null },
      radiusMeters: { type: Number, default: 100, min: 20, max: 2000 }
    },
    ownerName: { type: String, default: '', trim: true },
    aboutStory: { type: String, default: '', trim: true },
    socialLinks: {
      instagram: { type: String, default: '', trim: true },
      facebook: { type: String, default: '', trim: true },
      youtube: { type: String, default: '', trim: true },
      whatsapp: { type: String, default: '', trim: true }
    },
    // Footer Information
    footer: {
      openingHours: {
        days: {
          type: String,
          default: '',
          trim: true
        },
        morningHours: {
          type: String,
          default: '',
          trim: true
        },
        eveningHours: {
          type: String,
          default: '',
          trim: true
        }
      },
      paymentMethods: {
        type: String,
        default: 'Cash, Online Payment',
        trim: true
      },
      contactEmail: {
        type: String,
        default: '',
        trim: true
      },
      contactPhone: {
        type: String,
        default: '',
        trim: true
      }
    }
  },
  // Email/SMTP Settings
  emailSettings: {
    enabled: {
      type: Boolean,
      default: true
    },
    fromEmail: {
      type: String,
      default: '',
      trim: true
    },
    fromName: {
      type: String,
      default: '',
      trim: true
    }
  },
  // UPI payment receiver (per gym). Empty → falls back to UPI_VPA / UPI_PAYEE_NAME env.
  paymentSettings: {
    upiVpa: { type: String, default: '', trim: true },
    upiPayeeName: { type: String, default: '', trim: true }
  },
  // Notification Settings
  notificationSettings: {
    emailNotifications: {
      type: Boolean,
      default: true
    },
    whatsappNotifications: {
      type: Boolean,
      default: true
    },
    renewalReminders: {
      type: Boolean,
      default: true
    },
    expiryReminders: {
      type: Boolean,
      default: true
    }
  },
  // Money the owner aims to collect each calendar month (0 = no target). Owner sets it; money staff see it.
  monthlyTarget: { type: Number, default: 0, min: 0, max: 100000000 },
  // System Preferences
  systemPreferences: {
    currency: {
      type: String,
      default: 'INR',
      enum: ['INR', 'USD', 'EUR'],
      trim: true
    },
    currencySymbol: {
      type: String,
      default: 'Rs.',
      trim: true
    },
    dateFormat: {
      type: String,
      default: 'DD/MM/YYYY',
      enum: ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'],
      trim: true
    },
    timezone: {
      type: String,
      default: 'Asia/Kolkata',
      trim: true
    }
  },
  // System Subscription (Software License)
  systemSubscription: {
    status: {
      type: String,
      enum: ['active', 'inactive', 'grace_period'],
      default: 'active'
    },
    plan: {
      type: String,
      default: 'trial'
    },
    expiryDate: {
      type: Date,
      default: () => new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) // Default 7 days trial
    },
    lastPaymentDate: {
      type: Date
    },
    transactionId: {
      type: String
    }
  },
  // Offers on Plans
  offers: [{
    name: {
      type: String,
      required: true,
      trim: true
    },
    description: { // The "basis" of the offer
      type: String,
      trim: true
    },
    discountType: {
      type: String,
      enum: ['percentage', 'fixed'],
      default: 'fixed'
    },
    discountValue: {
      type: Number,
      required: true,
      min: 0
    },
    applicablePlans: [{
      type: String
    }],
    isActive: {
      type: Boolean,
      default: true
    },
    validUntil: {
      type: Date
    }
  }],
  // Configurable default UI & action permissions per non-owner staff role
  rolePermissions: {
    receptionist: {
      sections: { type: [String], default: undefined },
      actions: { type: mongoose.Schema.Types.Mixed, default: undefined }
    },
    trainer: {
      sections: { type: [String], default: undefined },
      actions: { type: mongoose.Schema.Types.Mixed, default: undefined }
    }
  },
  // Check-in kiosk pairing (services/checkinGuard.js). Raising tokenVersion signs every
  // paired kiosk out. The pairing code is kept only as an HMAC and never sent to clients.
  kiosk: {
    tokenVersion: { type: Number, default: 1 },
    pairCodeHash: { type: String, default: null, select: false },
    pairCodeExpiresAt: { type: Date, default: null, select: false },
    pairCodeAttempts: { type: Number, default: 0, select: false },
    pairedCount: { type: Number, default: 0 },
    lastPairedAt: { type: Date, default: null }
  }
}, {
  timestamps: true
});

// Ensure only one settings document exists
SettingsSchema.statics.getSettings = async function () {
  let settings = await this.findOne();
  if (!settings) {
    settings = await this.create({});
  }
  return settings;
};

module.exports = mongoose.model('Settings', SettingsSchema);
