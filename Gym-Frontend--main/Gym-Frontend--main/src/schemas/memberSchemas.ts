import { z } from 'zod';

/**
 * Shared Member Form Schema for Admin & Public registration
 */
export const memberRegistrationSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Name must be at least 2 characters')
      .max(60, 'Name cannot exceed 60 characters'),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email('Please enter a valid email address'),
    phone: z
      .string()
      .trim()
      .optional()
      .refine(
        (val) => !val || /^[0-9]{10}$/.test(val),
        'Phone number must be exactly 10 digits'
      ),
    noPhone: z.boolean(),
    gender: z.enum(['Male', 'Female', 'Other'], { error: 'Choose Male, Female or Other' }),
    dob: z
      .string()
      .optional()
      .refine((val) => !val || val <= new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10), 'The date of birth can’t be in the future'),
    // Optional: the server stores a default when it's left empty
    address: z
      .string()
      .trim()
      .refine((val) => !val || val.length >= 3, 'Address must be at least 3 characters'),
    plan: z.string().min(1, 'Please select a plan'),
    startDate: z.string().min(1, 'Please select a start date'),
    paymentMethod: z.enum(['cash', 'online']),
    paymentStatus: z.enum(['confirmed', 'pending']),
  })
  .refine(
    (data) => {
      if (!data.noPhone && (!data.phone || data.phone.length === 0)) {
        return false;
      }
      return true;
    },
    {
      message: 'Phone number is required unless "No Phone Number" is checked',
      path: ['phone'],
    }
  );

export type MemberRegistrationFormData = z.infer<typeof memberRegistrationSchema>;

/**
 * Schema for Member Edit Form
 */
export const memberEditSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters'),
  email: z.string().trim().toLowerCase().email('Please enter a valid email address'),
  phone: z
    .string()
    .trim()
    .optional()
    .refine(
      (val) => !val || /^[0-9]{10}$/.test(val),
      'Phone number must be exactly 10 digits'
    ),
  address: z.string().trim().min(3, 'Address must be at least 3 characters'),
  dob: z.string().optional(),
  plan: z.string().min(1, 'Please select a plan'),
  paymentStatus: z.enum(['confirmed', 'pending']),
  paymentMethod: z.enum(['cash', 'online']),
  startDate: z.string(),
  endDate: z.string(),
});

export type MemberEditFormData = z.infer<typeof memberEditSchema>;
