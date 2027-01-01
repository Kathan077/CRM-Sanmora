const mongoose = require('mongoose');

const customerSchema = new mongoose.Schema(
  {
    inquiryNo: {
      type: String,
      trim: true
    },
    customerName: {
      type: String,
      required: [true, 'Customer name is required'],
      trim: true
    },
    contactPerson: {
      type: String,
      trim: true
    },
    company: {
      type: String,
      trim: true,
      default: 'Enterprise Account'
    },
    companyName: {
      type: String,
      trim: true
    },
    phone: {
      type: String,
      trim: true,
      default: ''
    },
    primaryContact: {
      type: String,
      trim: true
    },
    alternateContact: {
      type: String,
      trim: true,
      default: ''
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      default: ''
    },
    industry: {
      type: String,
      trim: true,
      default: ''
    },
    leadSource: {
      type: String,
      trim: true,
      default: ''
    },
    leadDate: {
      type: String,
      trim: true,
      default: ''
    },
    address: {
      type: String,
      trim: true,
      default: ''
    },
    country: {
      type: String,
      trim: true,
      default: ''
    },
    state: {
      type: String,
      trim: true,
      default: ''
    },
    city: {
      type: String,
      trim: true,
      default: ''
    },
    area: {
      type: String,
      trim: true,
      default: ''
    },
    pincode: {
      type: String,
      trim: true,
      default: ''
    },
    disqualifiedReason: {
      type: String,
      trim: true,
      default: ''
    },
    disqualifiedRemarks: {
      type: String,
      trim: true,
      default: ''
    },
    followupNotes: {
      type: String,
      trim: true,
      default: ''
    },
    nextFollowupDate: {
      type: String,
      trim: true,
      default: ''
    },
    preferredTime: {
      type: String,
      trim: true,
      default: ''
    },
    followupType: {
      type: String,
      trim: true,
      default: ''
    },
    productInquiry: {
      type: String,
      trim: true,
      default: ''
    },
    requirementDetails: {
      type: String,
      trim: true,
      default: ''
    },
    leadStatus: {
      type: String,
      default: 'Warm'
    },
    status: {
      type: String,
      default: 'Active'
    },
    leadValue: {
      type: Number,
      default: 0
    },
    dealAmount: {
      type: Number,
      default: 0
    },
    advanceAmount: {
      type: Number,
      default: 0
    },
    wasEverDealDone: {
      type: Boolean,
      default: false
    },
    assignedTo: {
      type: String,
      default: 'Staff'
    },
    assignedToId: {
      type: String,
      default: ''
    },
    createdBy: {
      type: String,
      default: 'Staff'
    },
    createdById: {
      type: String,
      default: ''
    },
    originalAssignerName: {
      type: String,
      default: ''
    },
    originalAssignerId: {
      type: String,
      default: ''
    },
    assignedUntilDate: {
      type: String,
      default: ''
    },
    isTransferredLead: {
      type: Boolean,
      default: false
    },
    transferredFrom: {
      type: String,
      default: ''
    },
    transferredFromId: {
      type: String,
      default: ''
    },
    transferSplit: {
      type: mongoose.Schema.Types.Mixed,
      default: null
    },
    googleContactMappings: [
      {
        userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
        resourceName: { type: String, required: true },
        etag: { type: String, default: '' },
        syncedAt: { type: Date, default: Date.now }
      }
    ]
  },
  {
    timestamps: true
  }
);

// High-performance compound indexes for 100,000+ scaling
customerSchema.index({ assignedToId: 1, status: 1, createdAt: -1 });
customerSchema.index({ createdById: 1, status: 1, createdAt: -1 });
customerSchema.index({ originalAssignerId: 1 });
customerSchema.index({ phone: 1, email: 1 });
customerSchema.index({ inquiryNo: 1 });
customerSchema.index({ createdAt: -1 });
customerSchema.index({ customerName: 1 });

module.exports = mongoose.model('Customer', customerSchema);
