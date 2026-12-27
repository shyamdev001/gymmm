import { describe, expect, it } from 'vitest';
import { memberRegistrationSchema } from './memberSchemas';

const base = {
  name: 'Asha Rao',
  email: 'asha@demo.test',
  phone: '9876543210',
  noPhone: false,
  gender: 'Female',
  dob: '',
  address: '',
  plan: '1month',
  startDate: '2026-12-22',
  paymentMethod: 'cash',
  paymentStatus: 'confirmed',
};

const messageFor = (data: object, field: string) => {
  const r = memberRegistrationSchema.safeParse(data);
  return r.success ? undefined : r.error.issues.find((i) => i.path[0] === field)?.message;
};

describe('memberRegistrationSchema', () => {
  it('accepts an empty address (the server fills in a default)', () => {
    expect(memberRegistrationSchema.safeParse(base).success).toBe(true);
  });
  it('still rejects a too-short address', () => {
    expect(messageFor({ ...base, address: 'ab' }, 'address')).toMatch(/at least 3/);
  });
  it('asks for a gender instead of assuming one', () => {
    expect(messageFor({ ...base, gender: '' }, 'gender')).toBe('Choose Male, Female or Other');
  });
  it('needs a phone unless "no phone" is ticked', () => {
    expect(messageFor({ ...base, phone: '' }, 'phone')).toBeTruthy();
    expect(memberRegistrationSchema.safeParse({ ...base, phone: '', noPhone: true }).success).toBe(true);
  });
});

describe('memberRegistrationSchema date of birth', () => {
  it('rejects a date of birth in the future', () => {
    expect(messageFor({ ...base, dob: '2999-01-01' }, 'dob')).toBe('The date of birth can’t be in the future');
  });
  it('accepts a past date of birth', () => {
    expect(memberRegistrationSchema.safeParse({ ...base, dob: '1995-06-15' }).success).toBe(true);
  });
});
